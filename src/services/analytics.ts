import { google } from 'googleapis';
import { config } from '../config/env.js';
import { getRecentPublishedVideos, getChannelStats } from './database.js';

export interface YouTubeVideoStats {
  videoId: string;
  title: string;
  publishedAt: string;
  viewCount: number;
  likeCount: number;
  commentCount: number;
  duration: string;
}

export interface InstagramReelStats {
  id: string;
  caption: string;
  mediaType: string;
  timestamp: string;
  likeCount: number;
  commentsCount: number;
  views: number;
  reach: number;
}

export interface AnalyticsResult {
  bestPostingHourUtc: number;
  topFormats: string[];
  recentTopics: string[];
  coldStart: boolean;
  youtubeStats: YouTubeVideoStats[];
  instagramStats: InstagramReelStats[];
  channelStats: ReturnType<typeof getChannelStats>;
  scheduleReason: string;
}

/**
 * Fetches the last 15 videos from YouTube Data API v3
 */
async function fetchYouTubeVideos(): Promise<YouTubeVideoStats[]> {
  // Use same redirect URI as authYoutube.ts to avoid invalid_client
  const REDIRECT_URI = 'http://localhost:3000/oauth2callback';

  const oauth2Client = new google.auth.OAuth2(
    config.YT_CLIENT_ID,
    config.YT_CLIENT_SECRET,
    REDIRECT_URI
  );

  oauth2Client.setCredentials({
    refresh_token: config.YT_REFRESH_TOKEN,
  });

  const youtube = google.youtube({ version: 'v3', auth: oauth2Client });

  // Search for channel's videos
  const searchResponse = await youtube.search.list({
    channelId: config.YT_CHANNEL_ID,
    part: ['id', 'snippet'],
    order: 'date',
    maxResults: 15,
    type: ['video'],
  });

  const videoIds = searchResponse.data.items
    ?.map(item => item.id?.videoId)
    .filter((id): id is string => Boolean(id)) || [];

  if (videoIds.length === 0) return [];

  // Get detailed stats for each video
  const videosResponse = await youtube.videos.list({
    part: ['statistics', 'snippet', 'contentDetails'],
    id: videoIds,
  });

  return videosResponse.data.items?.map(item => ({
    videoId: item.id!,
    title: item.snippet?.title || '',
    publishedAt: item.snippet?.publishedAt || '',
    viewCount: parseInt(item.statistics?.viewCount || '0'),
    likeCount: parseInt(item.statistics?.likeCount || '0'),
    commentCount: parseInt(item.statistics?.commentCount || '0'),
    duration: item.contentDetails?.duration || '',
  })) || [];
}

/**
 * Fetches recent Reels from Instagram Graph API
 */
async function fetchInstagramReels(): Promise<InstagramReelStats[]> {
  const url = `https://graph.facebook.com/v19.0/${config.IG_USER_ID}/media?fields=id,caption,media_type,timestamp,like_count,comments_count,views,reach&limit=15&access_token=${config.IG_ACCESS_TOKEN}`;

  const response = await fetch(url);

  if (!response.ok) {
    const error = await response.text();
    console.error('Instagram API error:', error);
    return [];
  }

  const data = await response.json() as { data: any[] };

  return data.data
    ?.filter(item => item.media_type === 'REELS' || item.media_type === 'VIDEO')
    .map(item => ({
      id: item.id,
      caption: item.caption || '',
      mediaType: item.media_type,
      timestamp: item.timestamp,
      likeCount: item.like_count || 0,
      commentsCount: item.comments_count || 0,
      views: item.views || 0,
      reach: item.reach || 0,
    })) || [];
}

/**
 * Calculates the best posting hour based on historical performance
 */
function calculateBestPostingHour(
  youtubeStats: YouTubeVideoStats[],
  instagramStats: InstagramReelStats[]
): number {
  const hourPerformance: Map<number, { views: number; count: number }> = new Map();

  // Process YouTube videos
  for (const video of youtubeStats) {
    const date = new Date(video.publishedAt);
    const hour = date.getUTCHours();
    const current = hourPerformance.get(hour) || { views: 0, count: 0 };
    current.views += video.viewCount;
    current.count += 1;
    hourPerformance.set(hour, current);
  }

  // Process Instagram Reels
  for (const reel of instagramStats) {
    const date = new Date(reel.timestamp);
    const hour = date.getUTCHours();
    const current = hourPerformance.get(hour) || { views: 0, count: 0 };
    current.views += reel.views;
    current.count += 1;
    hourPerformance.set(hour, current);
  }

  // Calculate average views per hour
  let bestHour = 14; // Default to 14:00 UTC (peak global tech hours)
  let bestAvgViews = 0;

  for (const [hour, stats] of hourPerformance.entries()) {
    const avgViews = stats.views / stats.count;
    if (avgViews > bestAvgViews) {
      bestAvgViews = avgViews;
      bestHour = hour;
    }
  }

  return bestHour;
}

/**
 * Identifies top performing video formats/archetypes
 */
function identifyTopFormats(
  youtubeStats: YouTubeVideoStats[],
  instagramStats: InstagramReelStats[]
): string[] {
  const formatPerformance: Map<string, { views: number; count: number }> = new Map();

  // Simple heuristic: categorize by title/caption keywords
  const categorizeFormat = (text: string): string => {
    const lower = text.toLowerCase();
    if (lower.includes('vs') || lower.includes('versus') || lower.includes('comparison')) return 'versus';
    if (lower.includes('benchmark') || lower.includes('speed test') || lower.includes('performance')) return 'benchmark';
    if (lower.includes('how to') || lower.includes('tutorial') || lower.includes('guide')) return 'tutorial';
    if (lower.includes('review') || lower.includes('tested') || lower.includes('honest')) return 'review';
    if (lower.includes('mistake') || lower.includes('wrong') || lower.includes('avoid')) return 'mistakes';
    if (lower.includes('tip') || lower.includes('trick') || lower.includes('hack')) return 'tips';
    return 'general';
  };

  for (const video of youtubeStats) {
    const format = categorizeFormat(video.title);
    const current = formatPerformance.get(format) || { views: 0, count: 0 };
    current.views += video.viewCount;
    current.count += 1;
    formatPerformance.set(format, current);
  }

  for (const reel of instagramStats) {
    const format = categorizeFormat(reel.caption);
    const current = formatPerformance.get(format) || { views: 0, count: 0 };
    current.views += reel.views;
    current.count += 1;
    formatPerformance.set(format, current);
  }

  // Sort by average views
  return Array.from(formatPerformance.entries())
    .map(([format, stats]) => ({ format, avgViews: stats.views / stats.count }))
    .sort((a, b) => b.avgViews - a.avgViews)
    .map(f => f.format);
}

/**
 * Gets recent topics to avoid repetition
 */
function getRecentTopics(
  youtubeStats: YouTubeVideoStats[],
  instagramStats: InstagramReelStats[]
): string[] {
  const topics: string[] = [];

  for (const video of youtubeStats) {
    // Extract topic from title (simple heuristic)
    const topic = video.title
      .replace(/^(I Tested|Review:|Benchmark:|vs\.?|Comparison:?)\s*/i, '')
      .split(/[:|]/)[0]
      .trim()
      .slice(0, 80);
    if (topic) topics.push(topic);
  }

  for (const reel of instagramStats) {
    const topic = reel.caption
      .split('\n')[0]
      .replace(/^.*?[:|]\s*/, '')
      .trim()
      .slice(0, 80);
    if (topic) topics.push(topic);
  }

  return [...new Set(topics)].slice(0, 10);
}

/**
 * Main analytics function
 */
export async function runAnalytics(): Promise<AnalyticsResult> {
  console.log('📊 Running analytics...');

  const [youtubeStats, instagramStats] = await Promise.all([
    fetchYouTubeVideos().catch(err => {
      console.error('YouTube fetch failed:', err.message);
      return [] as YouTubeVideoStats[];
    }),
    fetchInstagramReels().catch(err => {
      console.error('Instagram fetch failed:', err.message);
      return [] as InstagramReelStats[];
    }),
  ]);

  const channelStats = getChannelStats();
  const totalVideos = youtubeStats.length + instagramStats.length;
  const coldStart = totalVideos < 5;

  let bestPostingHourUtc: number;
  let scheduleReason: string;

  if (coldStart) {
    // Cold start: default to peak global tech Shorts hours
    // 14:00 UTC = 10am EST / 7am PST / 3pm BST / 11pm JST - captures US morning, EU afternoon, Asia evening
    bestPostingHourUtc = 14;
    scheduleReason = 'Cold start: defaulting to 14:00 UTC (peak global tech Shorts window: 10am EST / 7am PST / 3pm BST / 11pm JST)';
  } else {
    bestPostingHourUtc = calculateBestPostingHour(youtubeStats, instagramStats);
    scheduleReason = `Data-driven: ${bestPostingHourUtc}:00 UTC shows highest avg views across ${totalVideos} recent videos`;
  }

  const topFormats = identifyTopFormats(youtubeStats, instagramStats);
  const recentTopics = getRecentTopics(youtubeStats, instagramStats);

  console.log(`✅ Analytics complete: bestHour=${bestPostingHourUtc}:00 UTC, coldStart=${coldStart}, formats=${topFormats.join(', ')}`);

  return {
    bestPostingHourUtc,
    topFormats: topFormats.length > 0 ? topFormats : ['benchmark', 'versus', 'review'],
    recentTopics,
    coldStart,
    youtubeStats,
    instagramStats,
    channelStats,
    scheduleReason,
  };
}

export async function getNextScheduledTime(bestHourUtc: number): Promise<string> {
  const now = new Date();
  const scheduled = new Date(now);

  // Set to the best hour today
  scheduled.setUTCHours(bestHourUtc, 0, 0, 0);

  // If that time has passed, schedule for tomorrow
  if (scheduled <= now) {
    scheduled.setUTCDate(scheduled.getUTCDate() + 1);
  }

  return scheduled.toISOString();
}