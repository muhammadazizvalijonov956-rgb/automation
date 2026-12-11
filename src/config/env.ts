import { z } from 'zod';
import dotenv from 'dotenv';

dotenv.config();

const envSchema = z.object({
  // LLM API Keys (at least one required for failover)
  GOOGLE_AI_STUDIO_KEY: z.string().optional(),
  GROQ_API_KEY: z.string().optional(),
  NVIDIA_NIM_API_KEY: z.string().optional(),
  OPENROUTER_API_KEY: z.string().optional(),

  // ElevenLabs TTS
  ELEVENLABS_API_KEY: z.string().min(1, 'ELEVENLABS_API_KEY is required'),
  ELEVENLABS_VOICE_ID: z.string().min(1, 'ELEVENLABS_VOICE_ID is required'),

  // Telegram Bot
  TELEGRAM_BOT_TOKEN: z.string().min(1, 'TELEGRAM_BOT_TOKEN is required'),
  TELEGRAM_ADMIN_CHAT_ID: z.string().min(1, 'TELEGRAM_ADMIN_CHAT_ID is required'),

  // Cloudflare R2
  R2_ACCOUNT_ID: z.string().min(1, 'R2_ACCOUNT_ID is required'),
  R2_ACCESS_KEY_ID: z.string().min(1, 'R2_ACCESS_KEY_ID is required'),
  R2_SECRET_ACCESS_KEY: z.string().min(1, 'R2_SECRET_ACCESS_KEY is required'),
  R2_BUCKET_NAME: z.string().min(1, 'R2_BUCKET_NAME is required'),
  R2_PUBLIC_BASE_URL: z.string().url('R2_PUBLIC_BASE_URL must be a valid URL'),

  // YouTube API
  YT_CLIENT_ID: z.string().min(1, 'YT_CLIENT_ID is required'),
  YT_CLIENT_SECRET: z.string().min(1, 'YT_CLIENT_SECRET is required'),
  YT_REFRESH_TOKEN: z.string().min(1, 'YT_REFRESH_TOKEN is required'),
  YT_CHANNEL_ID: z.string().min(1, 'YT_CHANNEL_ID is required'),

  // Instagram Graph API
  IG_USER_ID: z.string().min(1, 'IG_USER_ID is required'),
  IG_ACCESS_TOKEN: z.string().min(1, 'IG_ACCESS_TOKEN is required'),

  // Optional
  DB_PATH: z.string().default('./automation.db'),
});

// Validate that at least one LLM API key is provided
const env = envSchema.parse(process.env);

const llmKeys = [
  env.GOOGLE_AI_STUDIO_KEY,
  env.GROQ_API_KEY,
  env.NVIDIA_NIM_API_KEY,
  env.OPENROUTER_API_KEY,
].filter(Boolean);

if (llmKeys.length === 0) {
  throw new Error('At least one LLM API key must be provided (GOOGLE_AI_STUDIO_KEY, GROQ_API_KEY, NVIDIA_NIM_API_KEY, or OPENROUTER_API_KEY)');
}

export const config = env;
export type Config = z.infer<typeof envSchema>;