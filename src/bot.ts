import cron from 'node-cron';
import { config } from './config/env.js';
import { bot } from './pipeline.js';
import { getApprovedJobs, updateJobStatus, recordPublishedVideo } from './services/database.js';
import { publishToYouTube, publishToInstagram } from './services/publishers.js';

console.log('🤖 Starting MediaFactory Bot...');

let isPublishing = false;

/**
 * Checks for approved jobs that are due for publishing
 */
export async function checkAndPublishDueJobs(): Promise<void> {
  if (isPublishing) return;
  isPublishing = true;

  try {
    const now = new Date();
    const approvedJobs = getApprovedJobs();

    for (const job of approvedJobs) {
      const scheduledTime = new Date(job.scheduled_publish_iso);

      if (scheduledTime <= now && job.status === 'approved') {
        console.log(`📅 Publishing job ${job.id}: ${job.topic_slug}`);

        try {
          if (!job.video_path) {
            throw new Error(`Job #${job.id} has no video_path`);
          }

          // Lock status so duplicate runs never re-upload
          updateJobStatus(job.id!, 'scheduled');

          await bot.api.sendMessage(
            config.TELEGRAM_ADMIN_CHAT_ID,
            `🚀 <b>Uploading Job #${job.id} (${job.topic_slug})</b> to YouTube Shorts & Instagram Reels...`,
            { parse_mode: 'HTML' }
          );

          // Publish to YouTube
          const ytResult = await publishToYouTube(
            job.video_path,
            job.youtube_title,
            job.youtube_description,
            job.youtube_tags,
            job.scheduled_publish_iso
          );

          // Publish to Instagram
          const igResult = await publishToInstagram(
            job.video_path,
            job.instagram_caption,
            job.instagram_hashtags
          );

          // Update status to published
          updateJobStatus(job.id!, 'published');

          recordPublishedVideo({
            job_id: job.id!,
            platform: 'youtube',
            external_id: ytResult.videoId,
          });

          recordPublishedVideo({
            job_id: job.id!,
            platform: 'instagram',
            external_id: igResult.mediaId,
          });

          // Notify Telegram with live links
          await bot.api.sendMessage(
            config.TELEGRAM_ADMIN_CHAT_ID,
            `✅ <b>Published Successfully!</b>\n\n` +
              `<b>${job.topic_slug}</b> (Job #${job.id})\n` +
              `📺 YouTube: https://youtube.com/shorts/${ytResult.videoId}\n` +
              `📱 Instagram Media ID: <code>${igResult.mediaId}</code>`,
            { parse_mode: 'HTML' }
          );

          console.log(`✅ Job ${job.id} published successfully`);
        } catch (error) {
          console.error(`❌ Failed to publish job ${job.id}:`, error);

          // Revert back to approved so it can retry or be inspected
          updateJobStatus(job.id!, 'approved');

          await bot.api.sendMessage(
            config.TELEGRAM_ADMIN_CHAT_ID,
            `❌ <b>Publish Failed</b>\n\n` +
              `<b>${job.topic_slug}</b> (Job #${job.id})\n` +
              `Error: ${error instanceof Error ? error.message : 'Unknown error'}`,
            { parse_mode: 'HTML' }
          );
        }
      }
    }
  } finally {
    isPublishing = false;
  }
}

/**
 * Daily cron to generate a new draft (runs at 02:00 UTC)
 */
function scheduleDailyGeneration(): void {
  cron.schedule(
    '0 2 * * *',
    async () => {
      console.log('⏰ Daily generation cron triggered');
      try {
        const { runPipeline } = await import('./pipeline.js');
        await runPipeline();
      } catch (error) {
        console.error('Daily generation failed:', error);
        await bot.api.sendMessage(
          config.TELEGRAM_ADMIN_CHAT_ID,
          `⚠️ Daily generation failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
          { parse_mode: 'HTML' }
        );
      }
    },
    { timezone: 'UTC' }
  );

  console.log('📅 Daily generation scheduled for 02:00 UTC');
}

/**
 * 6-hour analytics refresh
 */
function scheduleAnalyticsRefresh(): void {
  cron.schedule(
    '0 */6 * * *',
    async () => {
      console.log('📊 Analytics refresh cron triggered');
      try {
        const { runAnalytics } = await import('./services/analytics.js');
        await runAnalytics();
      } catch (error) {
        console.error('Analytics refresh failed:', error);
      }
    },
    { timezone: 'UTC' }
  );

  console.log('📊 Analytics refresh scheduled every 6 hours');
}

// Start the minute-level publishing checker
cron.schedule('* * * * *', () => {
  checkAndPublishDueJobs().catch(console.error);
});
console.log('⏰ Minute-level publishing checker started');

// Schedule daily generation & analytics
scheduleDailyGeneration();
scheduleAnalyticsRefresh();

// Start the Telegram bot
bot.start({
  onStart: () => {
    console.log('✅ Bot is online! Ready for Telegram approvals & scheduled uploads.');
    checkAndPublishDueJobs().catch(console.error);
  },
});

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\n🛑 Shutting down...');
  bot.stop();
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('\n🛑 Shutting down...');
  bot.stop();
  process.exit(0);
});