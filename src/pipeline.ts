import { Bot, InlineKeyboard, InputFile } from 'grammy';
import { config } from './config/env.js';
import { runAnalytics, getNextScheduledTime } from './services/analytics.js';
import { generateVideoPlan } from './services/llmRouter.js';
import { generateTTS } from './services/tts.js';
import { renderVideo } from './remotion/index.js';
import {
  createJob,
  getJob,
  updateJobStatus,
  updateJobAudio,
  updateJobVideo,
  updateJobTelegramMessageId,
  updateJobSchedule,
  getJobsByStatus,
  Job,
  VisualCard,
  WordTimestamp,
} from './services/database.js';
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';

const bot = new Bot(config.TELEGRAM_BOT_TOKEN);

// Store pending approvals in memory for callback handling
const pendingApprovals = new Map<number, Job>();

function findLatestJob(targetJobId?: number, requireAudio = true): Job {
  if (targetJobId) {
    const job = getJob(targetJobId);
    if (!job) {
      throw new Error(`Job #${targetJobId} not found in SQLite database.`);
    }
    return job;
  }

  const candidates = [
    ...getJobsByStatus('draft'),
    ...getJobsByStatus('approved'),
    ...getJobsByStatus('rejected'),
  ]
    .filter((j) => (!requireAudio || Boolean(j.audio_path)))
    .sort((a, b) => (b.id ?? 0) - (a.id ?? 0));

  if (!candidates[0]) {
    throw new Error('No existing job found in SQLite database.');
  }
  return candidates[0];
}

/**
 * Main pipeline function - generates a complete video draft
 */
export async function runPipeline(customTopic?: string): Promise<Job> {
  console.log('\n🚀 Starting video generation pipeline...');

  // Step 1: Run analytics & topic selection
  console.log('\n📊 Step 1/6: Running analytics & topic selection...');
  const analytics = await runAnalytics();

  // Step 2: Generate video plan / narration script via LLM failover
  console.log('\n🤖 Step 2/6: Generating video plan & narration script via LLM...');
  const plan = await generateVideoPlan(analytics, customTopic);
  console.log(`   Topic: "${plan.topicSlug}" (${plan.videoArchetype})`);
  console.log(`   Theme: ${plan.bgTheme} | Accent: ${plan.accentHex}`);

  // Calculate scheduled time
  const scheduledPublishIso =
    plan.scheduledPublishIso || (await getNextScheduledTime(analytics.bestPostingHourUtc));

  // Step 3: Create job in SQLite queue (draft status)
  console.log('\n💾 Step 3/6: Storing draft job in SQLite database...');
  const jobId = createJob({
    topic_slug: plan.topicSlug,
    video_archetype: plan.videoArchetype,
    bg_theme: plan.bgTheme,
    accent_hex: plan.accentHex,
    narration_script: plan.narrationScript,
    visual_cards: plan.visualCards,
    youtube_title: plan.youtube.title,
    youtube_description: plan.youtube.description,
    youtube_tags: plan.youtube.tags,
    instagram_caption: plan.instagram.caption,
    instagram_hashtags: plan.instagram.hashtags,
    scheduled_publish_iso: scheduledPublishIso,
    schedule_reason: plan.scheduleReason,
    status: 'draft',
  });

  console.log(`   Job #${jobId} created with status 'draft'`);

  // Step 4: Generate TTS audio with ElevenLabs
  console.log('\n🎙️ Step 4/6: Generating TTS audio with word timestamps (ElevenLabs)...');
  const ttsResult = await generateTTS(plan.narrationScript, jobId);
  console.log(
    `   Audio generated: ${ttsResult.audioPath} (${ttsResult.duration.toFixed(1)}s, ${ttsResult.wordTimestamps.length} words)`
  );

  // Update job with audio info
  updateJobAudio(jobId, ttsResult.audioPath, ttsResult.duration, ttsResult.wordTimestamps);

  // Step 5: Render video with Remotion
  console.log('\n🎬 Step 5/6: Rendering 9:16 procedural video with Remotion...');
  const outputDir = path.join(process.cwd(), 'output', 'videos');
  fs.mkdirSync(outputDir, { recursive: true });
  const videoPath = path.join(outputDir, `job_${jobId}_${Date.now()}.mp4`);

  const fps = 30;
  const durationInFrames = Math.ceil(ttsResult.duration * fps);

  await renderVideo({
    bgTheme: plan.bgTheme,
    accentHex: plan.accentHex,
    audioPath: ttsResult.audioPath,
    durationInFrames,
    visualCards: plan.visualCards,
    wordTimestamps: ttsResult.wordTimestamps,
    fps,
    outputPath: videoPath,
  });
  console.log(`   Video rendered successfully: ${videoPath}`);

  // Update job with video path
  updateJobVideo(jobId, videoPath, '');

  // Step 6: Send to Telegram for approval
  console.log('\n📱 Step 6/6: Uploading video & sending Telegram approval request...');
  const job = getJob(jobId)!;
  await sendToTelegramForApproval(job);

  console.log('\n✅ Pipeline complete! Draft queued and waiting for approval on Telegram.');
  return job;
}

/**
 * Re-renders an existing job using its saved TTS audio & LLM plan (0 LLM/TTS credits spent)
 */
export async function rerenderJob(targetJobId?: number): Promise<Job> {
  const job = findLatestJob(targetJobId, true);

  if (!job.audio_path || !fs.existsSync(job.audio_path)) {
    throw new Error(`Saved audio file missing on disk for Job #${job.id}: ${job.audio_path}`);
  }

  const rawTimestamps = (job as any).word_timestamps ?? (job as any).wordTimestamps ?? [];
  const wordTimestamps: WordTimestamp[] =
    typeof rawTimestamps === 'string' ? JSON.parse(rawTimestamps) : rawTimestamps;

  const visualCards: VisualCard[] =
    typeof job.visual_cards === 'string' ? JSON.parse(job.visual_cards) : job.visual_cards;

  const fps = 30;
  const durationSec =
    job.audio_duration ||
    (wordTimestamps.length > 0 ? wordTimestamps[wordTimestamps.length - 1].endSec + 0.4 : 30);
  const durationInFrames = Math.ceil(durationSec * fps);

  console.log(`\n♻️ Re-rendering Job #${job.id} ("${job.topic_slug}") using saved audio...`);
  console.log(`   Audio: ${job.audio_path} (${durationSec.toFixed(1)}s, ${wordTimestamps.length} words)`);
  console.log(`   Theme: ${job.bg_theme} | Accent: ${job.accent_hex} | Cards: ${visualCards.length}`);

  const outputDir = path.join(process.cwd(), 'output', 'videos');
  fs.mkdirSync(outputDir, { recursive: true });
  const videoPath = path.join(outputDir, `job_${job.id}_rerender_${Date.now()}.mp4`);

  await renderVideo({
    bgTheme: job.bg_theme as Parameters<typeof renderVideo>[0]['bgTheme'],
    accentHex: job.accent_hex,
    audioPath: job.audio_path,
    durationInFrames,
    visualCards,
    wordTimestamps,
    fps,
    outputPath: videoPath,
  });
  console.log(`   Video re-rendered successfully: ${videoPath}`);

  updateJobVideo(job.id!, videoPath, '');
  if (job.status === 'rejected') {
    updateJobStatus(job.id!, 'draft');
  }

  console.log('\n📱 Uploading re-rendered video to Telegram...');
  const updatedJob = getJob(job.id!)!;
  await sendToTelegramForApproval(updatedJob);

  console.log(`\n✅ Re-render complete for Job #${job.id}! (0 LLM/TTS credits used)`);
  return updatedJob;
}

/**
 * Re-generates ONLY the ElevenLabs voiceover for an existing job and re-renders (0 LLM credits spent)
 */
export async function revoiceJob(targetJobId?: number): Promise<Job> {
  const job = findLatestJob(targetJobId, false);
  if (!job.narration_script) {
    throw new Error(`Job #${job.id} has no saved narration script.`);
  }

  console.log(`\n🎙️ Re-voicing Job #${job.id} ("${job.topic_slug}") with updated voice settings...`);
  const ttsResult = await generateTTS(job.narration_script, job.id!);
  updateJobAudio(job.id!, ttsResult.audioPath, ttsResult.duration, ttsResult.wordTimestamps);

  return rerenderJob(job.id!);
}

/**
 * CLI entry point - runs the pipeline directly
 */
async function main() {
  console.log('╔═══════════════════════════════════════════════════════════╗');
  console.log('║  MediaFactory — AI & Tech Benchmarks Video Pipeline        ║');
  console.log('╚═══════════════════════════════════════════════════════════╝');

  // Step 0A: Check environment configuration
  console.log('\n🔧 Loading environment configuration...');
  const requiredEnv = [
    'ELEVENLABS_API_KEY',
    'ELEVENLABS_VOICE_ID',
    'TELEGRAM_BOT_TOKEN',
    'TELEGRAM_ADMIN_CHAT_ID',
    'R2_ACCOUNT_ID',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
    'R2_BUCKET_NAME',
    'R2_PUBLIC_BASE_URL',
    'YT_CLIENT_ID',
    'YT_CLIENT_SECRET',
    'YT_REFRESH_TOKEN',
    'YT_CHANNEL_ID',
    'IG_USER_ID',
    'IG_ACCESS_TOKEN',
  ];

  const missingEnv = requiredEnv.filter((key) => !process.env[key]);
  if (missingEnv.length > 0) {
    console.error('❌ Missing required environment variables:');
    missingEnv.forEach((key) => console.error(`   - ${key}`));
    console.error('\n💡 Copy .env.example to .env and fill in your credentials.');
    process.exit(1);
  }
  console.log('   ✅ Environment variables verified');

  // Step 0B: Check SQLite job queue
  console.log('\n📋 Checking SQLite job queue...');
  const draftJobs = getJobsByStatus('draft');
  const approvedJobs = getJobsByStatus('approved');
  const publishedJobs = getJobsByStatus('published');

  console.log(`   Draft jobs: ${draftJobs.length}`);
  console.log(`   Approved pending publish: ${approvedJobs.length}`);
  console.log(`   Published total: ${publishedJobs.length}`);

  const args = process.argv.slice(2);

  try {
    if (args[0] === '--rerender') {
      const targetId = args[1] ? parseInt(args[1], 10) : undefined;
      await rerenderJob(Number.isNaN(targetId) ? undefined : targetId);
    } else if (args[0] === '--revoice') {
      const targetId = args[1] ? parseInt(args[1], 10) : undefined;
      await revoiceJob(Number.isNaN(targetId) ? undefined : targetId);
    } else {
      if (draftJobs.length === 0 && approvedJobs.length === 0) {
        console.log('   ℹ️ SQLite queue is empty. Pipeline will automatically generate a fresh AI benchmark topic.');
      }

      const customTopic = args.join(' ').trim() || undefined;
      if (customTopic) {
        console.log(`   🎯 CLI topic specified: "${customTopic}"`);
      } else {
        console.log(
          '   💡 Tip: Pass a topic, `--rerender` (0 credits), or `--revoice` (re-record audio only)'
        );
      }

      await runPipeline(customTopic);
    }

    console.log('\n🎉 Execution finished successfully!');
    process.exit(0);
  } catch (error) {
    console.error('\n❌ Pipeline execution failed:', error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

/**
 * Sends the rendered video to Telegram with approval buttons
 */
async function sendToTelegramForApproval(job: Job): Promise<void> {
  const keyboard = new InlineKeyboard()
    .text('✅ Approve & Schedule', `approve_${job.id}`)
    .text('⏰ Delay +3h', `delay_${job.id}`)
    .row()
    .text('🔄 Regenerate', `regenerate_${job.id}`)
    .text('❌ Reject', `reject_${job.id}`);

  const caption = `
🎬 <b>New Video Draft Ready</b>

<b>Topic:</b> ${job.topic_slug}
<b>Archetype:</b> ${job.video_archetype}
<b>Theme:</b> ${job.bg_theme} (${job.accent_hex})
<b>Duration:</b> ${job.audio_duration?.toFixed(1) || '?'}s
<b>Cards:</b> ${job.visual_cards.length} comparison cards

<b>YouTube:</b>
${job.youtube_title}
Tags: ${job.youtube_tags.slice(0, 5).join(', ')}...

<b>Instagram:</b>
${job.instagram_caption.slice(0, 100)}...
Hashtags: ${job.instagram_hashtags.slice(0, 8).join(' ')}

<b>Scheduled:</b> ${new Date(job.scheduled_publish_iso).toLocaleString()} UTC
<b>Reason:</b> ${job.schedule_reason}
  `.trim();

  try {
    const videoFile = new InputFile(fs.readFileSync(job.video_path!), 'video.mp4');

    const message = await bot.api.sendVideo(config.TELEGRAM_ADMIN_CHAT_ID, videoFile, {
      caption,
      parse_mode: 'HTML',
      reply_markup: keyboard,
      supports_streaming: true,
    });

    updateJobTelegramMessageId(job.id!, message.message_id);
    pendingApprovals.set(job.id!, job);

    console.log(`   📤 Sent video to Telegram admin chat (Message ID: ${message.message_id})`);
  } catch (error) {
    console.error('Failed to send to Telegram:', error);
    const message = await bot.api.sendMessage(config.TELEGRAM_ADMIN_CHAT_ID, caption, {
      parse_mode: 'HTML',
      reply_markup: keyboard,
    });
    updateJobTelegramMessageId(job.id!, message.message_id);
    pendingApprovals.set(job.id!, job);
  }
}

/**
 * Handles approval callback
 */
export async function handleApprove(jobId: number): Promise<void> {
  const job = getJob(jobId);
  if (!job) throw new Error(`Job ${jobId} not found`);

  updateJobStatus(jobId, 'approved');
  pendingApprovals.delete(jobId);

  const isDueNow = new Date(job.scheduled_publish_iso) <= new Date();

  await bot.api.editMessageCaption(config.TELEGRAM_ADMIN_CHAT_ID, job.telegram_message_id!, {
    caption: isDueNow
      ? `✅ <b>Approved!</b>\n\n${job.topic_slug} is due now — starting upload...`
      : `✅ <b>Approved & Scheduled</b>\n\n${job.topic_slug} will publish at ${new Date(job.scheduled_publish_iso).toLocaleString()} UTC`,
    parse_mode: 'HTML',
  });

  console.log(`✅ Job ${jobId} approved and scheduled`);

  if (isDueNow) {
    const { checkAndPublishDueJobs } = await import('./bot.js');
    checkAndPublishDueJobs().catch(console.error);
  }
}

/**
 * Handles delay callback (+3 hours)
 */
export async function handleDelay(jobId: number): Promise<void> {
  const job = getJob(jobId);
  if (!job) throw new Error(`Job ${jobId} not found`);

  const newTime = new Date(job.scheduled_publish_iso);
  newTime.setHours(newTime.getHours() + 3);
  const newIso = newTime.toISOString();

  updateJobSchedule(jobId, newIso);

  await bot.api.editMessageCaption(config.TELEGRAM_ADMIN_CHAT_ID, job.telegram_message_id!, {
    caption: `⏰ <b>Delayed +3h</b>\n\nNew publish time: ${newTime.toLocaleString()} UTC`,
    parse_mode: 'HTML',
  });

  console.log(`⏰ Job ${jobId} delayed to ${newIso}`);
}

/**
 * Handles regenerate callback
 */
export async function handleRegenerate(jobId: number): Promise<void> {
  const job = getJob(jobId);
  if (!job) throw new Error(`Job ${jobId} not found`);

  updateJobStatus(jobId, 'rejected');
  pendingApprovals.delete(jobId);

  await bot.api.editMessageCaption(config.TELEGRAM_ADMIN_CHAT_ID, job.telegram_message_id!, {
    caption: `🔄 <b>Regenerating...</b>\n\nStarting new pipeline for fresh topic.`,
    parse_mode: 'HTML',
  });

  console.log(`🔄 Job ${jobId} rejected, starting regeneration...`);
  runPipeline().catch(console.error);
}

/**
 * Handles reject callback
 */
export async function handleReject(jobId: number): Promise<void> {
  const job = getJob(jobId);
  if (!job) throw new Error(`Job ${jobId} not found`);

  updateJobStatus(jobId, 'rejected');
  pendingApprovals.delete(jobId);

  await bot.api.editMessageCaption(config.TELEGRAM_ADMIN_CHAT_ID, job.telegram_message_id!, {
    caption: `❌ <b>Rejected</b>\n\n${job.topic_slug} has been discarded.`,
    parse_mode: 'HTML',
  });

  console.log(`❌ Job ${jobId} rejected`);
}

// Register callback handlers
bot.callbackQuery(/approve_(\d+)/, async (ctx) => {
  const jobId = parseInt(ctx.match[1]);
  await ctx.answerCallbackQuery('Approved!');
  await handleApprove(jobId);
});

bot.callbackQuery(/delay_(\d+)/, async (ctx) => {
  const jobId = parseInt(ctx.match[1]);
  await ctx.answerCallbackQuery('Delayed 3 hours');
  await handleDelay(jobId);
});

bot.callbackQuery(/regenerate_(\d+)/, async (ctx) => {
  const jobId = parseInt(ctx.match[1]);
  await ctx.answerCallbackQuery('Regenerating...');
  await handleRegenerate(jobId);
});

bot.callbackQuery(/reject_(\d+)/, async (ctx) => {
  const jobId = parseInt(ctx.match[1]);
  await ctx.answerCallbackQuery('Rejected');
  await handleReject(jobId);
});

// Only allow admin chat
bot.use(async (ctx, next) => {
  if (ctx.chat?.id.toString() !== config.TELEGRAM_ADMIN_CHAT_ID) {
    return;
  }
  await next();
});

// Commands
bot.command('generate', async (ctx) => {
  const args = ctx.msg?.text?.split(' ').slice(1).join(' ') || '';
  const customTopic = args.trim() || undefined;

  await ctx.reply(`🚀 Starting pipeline${customTopic ? ` for: ${customTopic}` : ''}...`);

  try {
    await runPipeline(customTopic);
    await ctx.reply('✅ Pipeline complete! Check the video above for approval.');
  } catch (error) {
    await ctx.reply(`❌ Pipeline failed: ${error instanceof Error ? error.message : error}`);
  }
});

bot.command('rerender', async (ctx) => {
  const arg = ctx.msg?.text?.split(' ')[1];
  const jobId = arg ? parseInt(arg, 10) : undefined;

  await ctx.reply(`♻️ Re-rendering${jobId ? ` Job #${jobId}` : ' latest job'} with saved audio...`);

  try {
    await rerenderJob(jobId !== undefined && Number.isNaN(jobId) ? undefined : jobId);
    await ctx.reply('✅ Re-render complete! Check the updated video above.');
  } catch (error) {
    await ctx.reply(`❌ Re-render failed: ${error instanceof Error ? error.message : error}`);
  }
});

bot.command('revoice', async (ctx) => {
  const arg = ctx.msg?.text?.split(' ')[1];
  const jobId = arg ? parseInt(arg, 10) : undefined;

  await ctx.reply(`🎙️ Re-voicing${jobId ? ` Job #${jobId}` : ' latest job'}...`);

  try {
    await revoiceJob(jobId !== undefined && Number.isNaN(jobId) ? undefined : jobId);
    await ctx.reply('✅ Re-voice & render complete! Check the updated video above.');
  } catch (error) {
    await ctx.reply(`❌ Re-voice failed: ${error instanceof Error ? error.message : error}`);
  }
});

bot.command('status', async (ctx) => {
  const draft = getJobsByStatus('draft').length;
  const approved = getJobsByStatus('approved').length;
  const published = getJobsByStatus('published').length;
  const rejected = getJobsByStatus('rejected').length;

  await ctx.reply(
    `📊 <b>Pipeline Status</b>\n\n` +
      `Draft: ${draft}\n` +
      `Approved: ${approved}\n` +
      `Published: ${published}\n` +
      `Rejected: ${rejected}`,
    { parse_mode: 'HTML' }
  );
});

bot.command('list', async (ctx) => {
  const approvedJobs = getJobsByStatus('approved');

  if (approvedJobs.length === 0) {
    await ctx.reply('No approved jobs pending.');
    return;
  }

  let message = '📋 <b>Approved Jobs:</b>\n\n';
  for (const job of approvedJobs.slice(0, 10)) {
    message += `• <b>${job.topic_slug}</b> - ${new Date(job.scheduled_publish_iso).toLocaleString()} UTC\n`;
  }

  await ctx.reply(message, { parse_mode: 'HTML' });
});

// Cross-platform entry point detection using pathToFileURL on Windows
const currentFileUrl = import.meta.url.toLowerCase();
const entryFileUrl = pathToFileURL(process.argv[1]).href.toLowerCase();
const isMainModule = currentFileUrl === entryFileUrl;

if (isMainModule) {
  main().catch((err) => {
    console.error('Fatal error:', err);
    process.exit(1);
  });
}

export { bot };