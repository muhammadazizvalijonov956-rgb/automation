import Database from 'better-sqlite3';
import { config } from '../config/env.js';

// Use type annotation to avoid TS4023
const db: Database.Database = new Database(config.DB_PATH);

// Enable WAL mode for better concurrency
db.pragma('journal_mode = WAL');

// Initialize tables
db.exec(`
  CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    topic_slug TEXT NOT NULL,
    video_archetype TEXT NOT NULL,
    bg_theme TEXT NOT NULL,
    accent_hex TEXT NOT NULL,
    narration_script TEXT NOT NULL,
    visual_cards TEXT NOT NULL, -- JSON array
    youtube_title TEXT NOT NULL,
    youtube_description TEXT NOT NULL,
    youtube_tags TEXT NOT NULL, -- JSON array
    instagram_caption TEXT NOT NULL,
    instagram_hashtags TEXT NOT NULL, -- JSON array
    scheduled_publish_iso TEXT NOT NULL,
    schedule_reason TEXT NOT NULL,
    audio_path TEXT,
    audio_duration REAL,
    word_timestamps TEXT, -- JSON array
    video_path TEXT,
    r2_key TEXT,
    status TEXT NOT NULL DEFAULT 'draft', -- draft, approved, scheduled, published, rejected
    telegram_message_id INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime(\'now\')),
    updated_at TEXT NOT NULL DEFAULT (datetime(\'now\')),
    published_at TEXT
  );

  CREATE TABLE IF NOT EXISTS bg_themes_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    theme TEXT NOT NULL UNIQUE,
    last_used_at TEXT NOT NULL DEFAULT (datetime(\'now\')),
    use_count INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS published_videos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER NOT NULL,
    platform TEXT NOT NULL, -- youtube, instagram
    external_id TEXT NOT NULL,
    published_at TEXT NOT NULL DEFAULT (datetime(\'now\')),
    views INTEGER DEFAULT 0,
    likes INTEGER DEFAULT 0,
    comments INTEGER DEFAULT 0,
    shares INTEGER DEFAULT 0,
    FOREIGN KEY (job_id) REFERENCES jobs(id)
  );

  CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
  CREATE INDEX IF NOT EXISTS idx_jobs_scheduled ON jobs(scheduled_publish_iso);
  CREATE INDEX IF NOT EXISTS idx_published_videos_job ON published_videos(job_id);
`);

export interface Job {
  id?: number;
  topic_slug: string;
  video_archetype: string;
  bg_theme: string;
  accent_hex: string;
  narration_script: string;
  visual_cards: VisualCard[];
  youtube_title: string;
  youtube_description: string;
  youtube_tags: string[];
  instagram_caption: string;
  instagram_hashtags: string[];
  scheduled_publish_iso: string;
  schedule_reason: string;
  audio_path?: string;
  audio_duration?: number;
  word_timestamps?: WordTimestamp[];
  video_path?: string;
  r2_key?: string;
  status: 'draft' | 'approved' | 'scheduled' | 'published' | 'rejected';
  telegram_message_id?: number;
  created_at?: string;
  updated_at?: string;
  published_at?: string;
}

export interface VisualCard {
  id: string;
  label: string;
  left_value: number;
  right_value: number;
  unit: string;
  left_label: string;
  right_label: string;
}

export interface WordTimestamp {
  word: string;
  startSec: number;
  endSec: number;
}

export interface PublishedVideo {
  id?: number;
  job_id: number;
  platform: 'youtube' | 'instagram';
  external_id: string;
  published_at?: string;
  views?: number;
  likes?: number;
  comments?: number;
  shares?: number;
}

// Job operations
export function createJob(job: Omit<Job, 'id' | 'created_at' | 'updated_at'>): number {
  const stmt = db.prepare(`
    INSERT INTO jobs (
      topic_slug, video_archetype, bg_theme, accent_hex, narration_script,
      visual_cards, youtube_title, youtube_description, youtube_tags,
      instagram_caption, instagram_hashtags, scheduled_publish_iso,
      schedule_reason, audio_path, audio_duration, word_timestamps,
      video_path, r2_key, status, telegram_message_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const result = stmt.run(
    job.topic_slug,
    job.video_archetype,
    job.bg_theme,
    job.accent_hex,
    job.narration_script,
    JSON.stringify(job.visual_cards),
    job.youtube_title,
    job.youtube_description,
    JSON.stringify(job.youtube_tags),
    job.instagram_caption,
    JSON.stringify(job.instagram_hashtags),
    job.scheduled_publish_iso,
    job.schedule_reason,
    job.audio_path || null,
    job.audio_duration || null,
    job.word_timestamps ? JSON.stringify(job.word_timestamps) : null,
    job.video_path || null,
    job.r2_key || null,
    job.status,
    job.telegram_message_id || null
  );

  // Update bg_theme history
  updateBgThemeHistory(job.bg_theme);

  return result.lastInsertRowid as number;
}

export function getJob(id: number): Job | null {
  const row = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as any;
  if (!row) return null;
  return parseJobRow(row);
}

export function getJobByTopicSlug(topicSlug: string): Job | null {
  const row = db.prepare('SELECT * FROM jobs WHERE topic_slug = ? ORDER BY created_at DESC LIMIT 1').get(topicSlug) as any;
  if (!row) return null;
  return parseJobRow(row);
}

export function getPendingApprovalJobs(): Job[] {
  const rows = db.prepare('SELECT * FROM jobs WHERE status = ? ORDER BY created_at DESC').all('draft') as any[];
  return rows.map(parseJobRow);
}

export function getApprovedJobs(): Job[] {
  const rows = db.prepare('SELECT * FROM jobs WHERE status = ? ORDER BY scheduled_publish_iso ASC').all('approved') as any[];
  return rows.map(parseJobRow);
}

export function getJobsByStatus(status: Job['status']): Job[] {
  const rows = db.prepare('SELECT * FROM jobs WHERE status = ? ORDER BY created_at DESC').all(status) as any[];
  return rows.map(parseJobRow);
}

export function updateJobStatus(id: number, status: Job['status']): void {
  db.prepare('UPDATE jobs SET status = ?, updated_at = datetime(\'now\') WHERE id = ?').run(status, id);
}

export function updateJobTelegramMessageId(id: number, messageId: number): void {
  db.prepare('UPDATE jobs SET telegram_message_id = ?, updated_at = datetime(\'now\') WHERE id = ?').run(messageId, id);
}

export function updateJobAudio(id: number, audioPath: string, duration: number, wordTimestamps: WordTimestamp[]): void {
  db.prepare('UPDATE jobs SET audio_path = ?, audio_duration = ?, word_timestamps = ?, updated_at = datetime(\'now\') WHERE id = ?')
    .run(audioPath, duration, JSON.stringify(wordTimestamps), id);
}

export function updateJobVideo(id: number, videoPath: string, r2Key: string): void {
  db.prepare('UPDATE jobs SET video_path = ?, r2_key = ?, updated_at = datetime(\'now\') WHERE id = ?')
    .run(videoPath, r2Key, id);
}

export function updateJobSchedule(id: number, scheduledPublishIso: string): void {
  db.prepare('UPDATE jobs SET scheduled_publish_iso = ?, updated_at = datetime(\'now\') WHERE id = ?')
    .run(scheduledPublishIso, id);
}

function parseJobRow(row: any): Job {
  return {
    id: row.id,
    topic_slug: row.topic_slug,
    video_archetype: row.video_archetype,
    bg_theme: row.bg_theme,
    accent_hex: row.accent_hex,
    narration_script: row.narration_script,
    visual_cards: JSON.parse(row.visual_cards),
    youtube_title: row.youtube_title,
    youtube_description: row.youtube_description,
    youtube_tags: JSON.parse(row.youtube_tags),
    instagram_caption: row.instagram_caption,
    instagram_hashtags: JSON.parse(row.instagram_hashtags),
    scheduled_publish_iso: row.scheduled_publish_iso,
    schedule_reason: row.schedule_reason,
    audio_path: row.audio_path,
    audio_duration: row.audio_duration,
    word_timestamps: row.word_timestamps ? JSON.parse(row.word_timestamps) : undefined,
    video_path: row.video_path,
    r2_key: row.r2_key,
    status: row.status,
    telegram_message_id: row.telegram_message_id,
    created_at: row.created_at,
    updated_at: row.updated_at,
    published_at: row.published_at,
  };
}

// BG Theme history
export function updateBgThemeHistory(theme: string): void {
  db.prepare(`
    INSERT INTO bg_themes_history (theme, last_used_at, use_count)
    VALUES (?, datetime(\'now\'), 1)
    ON CONFLICT(theme) DO UPDATE SET
      last_used_at = datetime(\'now\'),
      use_count = use_count + 1
  `).run(theme);
}

export function getRecentBgThemes(limit: number = 10): string[] {
  const rows = db.prepare('SELECT theme FROM bg_themes_history ORDER BY last_used_at DESC LIMIT ?').all(limit) as { theme: string }[];
  return rows.map(r => r.theme);
}

export function getLeastUsedBgTheme(themes: string[]): string {
  const placeholders = themes.map(() => '?').join(',');
  const rows = db.prepare(`
    SELECT theme, COALESCE(use_count, 0) as use_count
    FROM bg_themes_history
    WHERE theme IN (${placeholders})
  `).all(...themes) as { theme: string; use_count: number }[];

  if (rows.length === 0) return themes[0];

  // Find theme with lowest use_count
  const sorted = rows.sort((a, b) => a.use_count - b.use_count);
  return sorted[0].theme;
}

// Published videos
export function recordPublishedVideo(video: Omit<PublishedVideo, 'id' | 'published_at'>): number {
  const stmt = db.prepare(`
    INSERT INTO published_videos (job_id, platform, external_id, views, likes, comments, shares)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const result = stmt.run(video.job_id, video.platform, video.external_id, video.views || 0, video.likes || 0, video.comments || 0, video.shares || 0);
  return result.lastInsertRowid as number;
}

export function updatePublishedVideoMetrics(externalId: string, platform: string, metrics: { views?: number; likes?: number; comments?: number; shares?: number }): void {
  const updates: string[] = [];
  const values: any[] = [];

  if (metrics.views !== undefined) { updates.push('views = ?'); values.push(metrics.views); }
  if (metrics.likes !== undefined) { updates.push('likes = ?'); values.push(metrics.likes); }
  if (metrics.comments !== undefined) { updates.push('comments = ?'); values.push(metrics.comments); }
  if (metrics.shares !== undefined) { updates.push('shares = ?'); values.push(metrics.shares); }

  if (updates.length === 0) return;

  values.push(externalId, platform);
  db.prepare(`UPDATE published_videos SET ${updates.join(', ')} WHERE external_id = ? AND platform = ?`).run(...values);
}

export function getRecentPublishedVideos(limit: number = 15): PublishedVideo[] {
  const rows = db.prepare('SELECT * FROM published_videos ORDER BY published_at DESC LIMIT ?').all(limit) as any[];
  return rows;
}

export function getChannelStats(): { totalVideos: number; totalViews: number; avgViews: number } {
  const row = db.prepare(`
    SELECT
      COUNT(*) as totalVideos,
      COALESCE(SUM(views), 0) as totalViews,
      COALESCE(AVG(views), 0) as avgViews
    FROM published_videos
  `).get() as any;

  return {
    totalVideos: row.totalVideos,
    totalViews: row.totalViews,
    avgViews: Math.round(row.avgViews),
  };
}

export default db;