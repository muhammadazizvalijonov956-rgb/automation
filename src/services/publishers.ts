import { google } from 'googleapis';
import { config } from '../config/env.js';
import { uploadToR2, deleteFromR2, generateR2Key } from './r2.js';
import fs from 'fs';

// Must match authYoutube.ts redirect URI to avoid invalid_client
const YT_REDIRECT_URI = 'http://localhost:3000/oauth2callback';

interface YouTubeUploadResult {
  videoId: string;
  status: string;
}

interface InstagramPublishResult {
  containerId: string;
  mediaId: string;
  status: string;
}

/**
 * Uploads video to YouTube (schedules if >2m in the future, publishes immediately if due now)
 */
export async function publishToYouTube(
  videoPath: string,
  title: string,
  description: string,
  tags: string[],
  publishAtIso: string
): Promise<YouTubeUploadResult> {
  console.log(`📺 Uploading to YouTube: ${title}`);

  const publishDate = new Date(publishAtIso);
  const isFutureSchedule =
    !Number.isNaN(publishDate.getTime()) && publishDate.getTime() > Date.now() + 2 * 60 * 1000;

  console.log(
    isFutureSchedule
      ? `   Scheduled for: ${publishDate.toISOString()}`
      : '   Publishing immediately (scheduled time reached)'
  );

  const oauth2Client = new google.auth.OAuth2(
    config.YT_CLIENT_ID,
    config.YT_CLIENT_SECRET,
    YT_REDIRECT_URI
  );

  oauth2Client.setCredentials({
    refresh_token: config.YT_REFRESH_TOKEN,
  });

  const youtube = google.youtube({ version: 'v3', auth: oauth2Client });

  const fileSize = fs.statSync(videoPath).size;
  console.log(`   File size: ${(fileSize / 1024 / 1024).toFixed(1)} MB`);

  const response = await youtube.videos.insert({
    part: ['snippet', 'status'],
    requestBody: {
      snippet: {
        title: title.slice(0, 100),
        description: description.slice(0, 5000),
        tags: tags.slice(0, 15),
        categoryId: '28', // Science & Technology
        defaultLanguage: 'en',
        defaultAudioLanguage: 'en',
      },
      status: isFutureSchedule
        ? {
            privacyStatus: 'private',
            publishAt: publishDate.toISOString(),
            selfDeclaredMadeForKids: false,
          }
        : {
            privacyStatus: 'public',
            selfDeclaredMadeForKids: false,
          },
    },
    media: {
      body: fs.createReadStream(videoPath),
      mimeType: 'video/mp4',
    },
  });

  const videoId = response.data.id!;
  console.log(`✅ YouTube upload complete: https://youtube.com/shorts/${videoId}`);

  return {
    videoId,
    status: isFutureSchedule ? 'scheduled' : 'published',
  };
}

/**
 * Updates YouTube video metadata after publish
 */
export async function updateYouTubeVideo(
  videoId: string,
  updates: { title?: string; description?: string; tags?: string[] }
): Promise<void> {
  const oauth2Client = new google.auth.OAuth2(
    config.YT_CLIENT_ID,
    config.YT_CLIENT_SECRET,
    YT_REDIRECT_URI
  );

  oauth2Client.setCredentials({
    refresh_token: config.YT_REFRESH_TOKEN,
  });

  const youtube = google.youtube({ version: 'v3', auth: oauth2Client });

  await youtube.videos.update({
    part: ['snippet'],
    requestBody: {
      id: videoId,
      snippet: {
        title: updates.title,
        description: updates.description,
        tags: updates.tags,
        categoryId: '28',
      },
    },
  });

  console.log(`📝 Updated YouTube video: ${videoId}`);
}

/**
 * Gets YouTube video analytics
 */
export async function getYouTubeAnalytics(
  videoId: string
): Promise<{ views: number; likes: number; comments: number } | null> {
  const oauth2Client = new google.auth.OAuth2(
    config.YT_CLIENT_ID,
    config.YT_CLIENT_SECRET,
    YT_REDIRECT_URI
  );

  oauth2Client.setCredentials({
    refresh_token: config.YT_REFRESH_TOKEN,
  });

  const youtube = google.youtube({ version: 'v3', auth: oauth2Client });

  try {
    const response = await youtube.videos.list({
      part: ['statistics'],
      id: [videoId],
    });

    const stats = response.data.items?.[0]?.statistics;
    if (!stats) return null;

    return {
      views: parseInt(stats.viewCount || '0'),
      likes: parseInt(stats.likeCount || '0'),
      comments: parseInt(stats.commentCount || '0'),
    };
  } catch (error) {
    console.error(`Failed to get YouTube analytics for ${videoId}:`, error);
    return null;
  }
}

/**
 * Publishes video to Instagram Reels via R2 + Graph API
 */
export async function publishToInstagram(
  videoPath: string,
  caption: string,
  hashtags: string[]
): Promise<InstagramPublishResult> {
  console.log(`📱 Publishing to Instagram Reels...`);

  // Step 1: Upload to R2
  const r2Key = generateR2Key(Date.now());
  const videoUrl = await uploadToR2(videoPath, r2Key);

  try {
    // Step 2: Create media container
    const containerId = await createInstagramContainer(videoUrl, caption, hashtags);
    console.log(`   Container created: ${containerId}`);

    // Step 3: Poll for processing completion
    await pollInstagramStatus(containerId);
    console.log(`   Processing complete`);

    // Step 4: Publish the media
    const mediaId = await publishInstagramMedia(containerId);
    console.log(`✅ Instagram Reel published: ${mediaId}`);

    return {
      containerId,
      mediaId,
      status: 'published',
    };
  } finally {
    // Always clean up R2 after Instagram ingests
    await deleteFromR2(r2Key).catch((err) =>
      console.warn(`Failed to delete R2 object ${r2Key}:`, err.message)
    );
  }
}

async function createInstagramContainer(
  videoUrl: string,
  caption: string,
  hashtags: string[]
): Promise<string> {
  const cleanTags = hashtags.map((h) => (h.startsWith('#') ? h : `#${h}`)).join(' ');
  const fullCaption = `${caption}\n\n${cleanTags}`;

  const url = `https://graph.facebook.com/v19.0/${config.IG_USER_ID}/media`;
  const params = new URLSearchParams({
    media_type: 'REELS',
    video_url: videoUrl,
    caption: fullCaption.slice(0, 2200),
    access_token: config.IG_ACCESS_TOKEN,
  });

  const response = await fetch(`${url}?${params}`, { method: 'POST' });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Instagram container creation failed: ${error}`);
  }

  const data = (await response.json()) as { id: string };
  return data.id;
}

async function pollInstagramStatus(containerId: string, maxAttempts: number = 60): Promise<void> {
  const url = `https://graph.facebook.com/v19.0/${containerId}?fields=status_code&access_token=${config.IG_ACCESS_TOKEN}`;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const response = await fetch(url);

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Status poll failed: ${error}`);
    }

    const data = (await response.json()) as { status_code: string };

    if (data.status_code === 'FINISHED') {
      return;
    }

    if (data.status_code === 'ERROR' || data.status_code === 'EXPIRED') {
      throw new Error(`Instagram processing failed: ${data.status_code}`);
    }

    await new Promise((resolve) => setTimeout(resolve, 10000));
  }

  throw new Error('Instagram processing timeout');
}

async function publishInstagramMedia(containerId: string): Promise<string> {
  const url = `https://graph.facebook.com/v19.0/${config.IG_USER_ID}/media_publish`;
  const params = new URLSearchParams({
    creation_id: containerId,
    access_token: config.IG_ACCESS_TOKEN,
  });

  const response = await fetch(`${url}?${params}`, { method: 'POST' });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Instagram publish failed: ${error}`);
  }

  const data = (await response.json()) as { id: string };
  return data.id;
}

/**
 * Gets Instagram media insights
 */
export async function getInstagramInsights(
  mediaId: string
): Promise<{ views: number; likes: number; comments: number; shares: number; reach: number } | null> {
  const url = `https://graph.facebook.com/v19.0/${mediaId}/insights?metric=views,likes,comments,shares,reach&access_token=${config.IG_ACCESS_TOKEN}`;

  try {
    const response = await fetch(url);

    if (!response.ok) {
      const error = await response.text();
      console.error(`Instagram insights failed: ${error}`);
      return null;
    }

    const data = (await response.json()) as {
      data: Array<{ name: string; values: Array<{ value: number }> }>;
    };

    const metrics: Record<string, number> = {};
    for (const metric of data.data) {
      metrics[metric.name] = metric.values[0]?.value || 0;
    }

    return {
      views: metrics.views || 0,
      likes: metrics.likes || 0,
      comments: metrics.comments || 0,
      shares: metrics.shares || 0,
      reach: metrics.reach || 0,
    };
  } catch (error) {
    console.error(`Failed to get Instagram insights for ${mediaId}:`, error);
    return null;
  }
}