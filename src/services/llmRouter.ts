import { z } from 'zod';
import { config } from '../config/env.js';
import { getRecentBgThemes } from './database.js';
import { AnalyticsResult } from './analytics.js';

// LLM Response Schema
export const LLMResponseSchema = z.object({
  topicSlug: z.string().min(3).max(60),
  videoArchetype: z.enum(['benchmark', 'versus', 'review', 'tutorial', 'mistakes', 'tips', 'deep-dive']),
  bgTheme: z.enum(['cyber_grid', 'benchmark_arena', 'terminal_matrix', 'neural_mesh', 'editorial_light']),
  accentHex: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  narrationScript: z.string().min(200).max(800), // ~28-38 seconds spoken
  visualCards: z.array(z.object({
    id: z.string(),
    label: z.string(),
    left_value: z.number(),
    right_value: z.number(),
    unit: z.string(),
    left_label: z.string(),
    right_label: z.string(),
  })).min(2).max(4),
  youtube: z.object({
    title: z.string().min(10).max(100),
    description: z.string().min(50).max(5000),
    tags: z.array(z.string()).min(5).max(15),
  }),
  instagram: z.object({
    caption: z.string().min(50).max(2200),
    hashtags: z.array(z.string()).min(5).max(30),
  }),
  scheduledPublishIso: z.string().datetime(),
  scheduleReason: z.string().min(10).max(500),
});

export type LLMResponse = z.infer<typeof LLMResponseSchema>;

const AVAILABLE_BG_THEMES = ['cyber_grid', 'benchmark_arena', 'terminal_matrix', 'neural_mesh', 'editorial_light'] as const;
const AVAILABLE_ARCHETYPES = ['benchmark', 'versus', 'review', 'tutorial', 'mistakes', 'tips', 'deep-dive'] as const;

// Provider configuration with multiple model fallbacks
interface ProviderConfig {
  name: string;
  baseUrl: string;
  apiKey: string | undefined;
  headers: Record<string, string>;
  curatedModels: string[];
  modelsEndpoint: string;
  modelsHeaders?: Record<string, string>;
  modelsFilter: (data: any) => string[];
}

// Helper to check if an API key is valid (not empty, not "placeholder", not "test")
function isValidApiKey(key: string | undefined): boolean {
  if (!key) return false;
  const trimmed = key.trim();
  if (trimmed === '') return false;
  if (trimmed.toLowerCase() === 'placeholder') return false;
  if (trimmed.toLowerCase() === 'test') return false;
  return true;
}

// Strip <thought>/<think> blocks and markdown fences, then extract outermost JSON object
function extractAndParseJson(raw: string): Record<string, any> {
  const cleaned = raw
    .replace(/<thought>[\s\S]*?<\/thought>/gi, '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    throw new Error('No JSON object found in response');
  }

  return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
}

function clampAtWordBoundary(text: string, maxLen: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxLen) return trimmed;
  const sliced = trimmed.slice(0, maxLen - 1);
  const lastBoundary = Math.max(sliced.lastIndexOf('. '), sliced.lastIndexOf(' '));
  return (lastBoundary > maxLen * 0.6 ? sliced.slice(0, lastBoundary + 1) : sliced).trim();
}

function parseNumericValue(val: unknown): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const match = val.replace(/,/g, '').match(/-?\d+(\.\d+)?/);
    if (match) return Number(match[0]);
  }
  return 0;
}

// Normalize key casing, types, array bounds, and string lengths before Zod validation
function normalizeLLMResponse(raw: Record<string, any>, bestHourUtc: number): Record<string, any> {
  const rawSlug = String(raw.topicSlug ?? raw.topic_slug ?? raw.slug ?? 'ai-tool-benchmark')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  const topicSlug = clampAtWordBoundary(rawSlug.length >= 3 ? rawSlug : 'ai-tool-benchmark', 60);

  const rawArchetype = String(raw.videoArchetype ?? raw.video_archetype ?? 'versus').toLowerCase();
  const videoArchetype = (AVAILABLE_ARCHETYPES as readonly string[]).includes(rawArchetype)
    ? rawArchetype
    : 'versus';

  const rawTheme = String(raw.bgTheme ?? raw.bg_theme ?? 'editorial_light').toLowerCase();
  const bgTheme = (AVAILABLE_BG_THEMES as readonly string[]).includes(rawTheme)
    ? rawTheme
    : 'editorial_light';

  const rawHex = String(raw.accentHex ?? raw.accent_hex ?? '#2563EB').trim();
  const accentHex = /^#[0-9A-Fa-f]{6}$/.test(rawHex) ? rawHex : '#2563EB';

  const narrationScript = clampAtWordBoundary(
    String(raw.narrationScript ?? raw.narration_script ?? raw.script ?? ''),
    800
  );

  const rawCards = Array.isArray(raw.visualCards ?? raw.visual_cards)
    ? (raw.visualCards ?? raw.visual_cards)
    : [];
  const visualCards = rawCards.slice(0, 4).map((card: any, index: number) => ({
    id: String(card?.id ?? `card_${index + 1}`),
    label: String(card?.label ?? card?.metric ?? card?.title ?? `Metric ${index + 1}`),
    left_value: parseNumericValue(card?.left_value ?? card?.leftValue ?? card?.left),
    right_value: parseNumericValue(card?.right_value ?? card?.rightValue ?? card?.right),
    unit: String(card?.unit ?? 'pts'),
    left_label: String(card?.left_label ?? card?.leftLabel ?? 'Option A'),
    right_label: String(card?.right_label ?? card?.rightLabel ?? 'Option B'),
  }));

  const ytRaw = raw.youtube && typeof raw.youtube === 'object' ? raw.youtube : {};
  const ytTitle = clampAtWordBoundary(
    String(ytRaw.title ?? raw.youtubeTitle ?? raw.title ?? 'AI Tool Benchmark Comparison'),
    100
  );
  let ytDesc = clampAtWordBoundary(
    String(ytRaw.description ?? raw.youtubeDescription ?? `${ytTitle} — Full quantitative benchmark breakdown across latency, throughput, and real-world cost.`),
    5000
  );
  if (ytDesc.length < 50) {
    ytDesc = `${ytDesc} — Head-to-head quantitative benchmark comparison by MetricRun.`.slice(0, 5000);
  }
  const rawYtTags = Array.isArray(ytRaw.tags) ? ytRaw.tags.map(String) : [];
  const defaultYtTags = ['AI benchmarks', 'tech comparison', 'AI tools', 'LLM benchmark', 'MetricRun'];
  const ytTags = [...new Set([...rawYtTags, ...defaultYtTags])].slice(0, 15);

  const igRaw = raw.instagram && typeof raw.instagram === 'object' ? raw.instagram : {};
  let igCaption = clampAtWordBoundary(
    String(igRaw.caption ?? raw.instagramCaption ?? `${ytTitle}\n\nWhich tool wins in your daily workflow? Drop your pick below.`),
    2200
  );
  if (igCaption.length < 50) {
    igCaption = `${igCaption}\n\nFull speed, latency, and cost breakdown in this benchmark.`.slice(0, 2200);
  }
  const rawIgTags = Array.isArray(igRaw.hashtags)
    ? igRaw.hashtags.map((h: any) => {
        const clean = String(h).trim().replace(/^#+/, '');
        return clean ? `#${clean}` : '';
      }).filter(Boolean)
    : [];
  const defaultIgTags = ['#AI', '#TechBenchmarks', '#AITools', '#LLM', '#MetricRun'];
  const igHashtags = [...new Set([...rawIgTags, ...defaultIgTags])].slice(0, 30);

  const rawIso = String(raw.scheduledPublishIso ?? raw.scheduled_publish_iso ?? '');
  const parsedDate = Date.parse(rawIso);
  const scheduledPublishIso = !Number.isNaN(parsedDate)
    ? new Date(parsedDate).toISOString()
    : calculateNextPublishTime(bestHourUtc);

  let scheduleReason = clampAtWordBoundary(
    String(raw.scheduleReason ?? raw.schedule_reason ?? `Scheduled for peak audience engagement at ${bestHourUtc}:00 UTC.`),
    500
  );
  if (scheduleReason.length < 10) {
    scheduleReason = `Scheduled for peak engagement at ${bestHourUtc}:00 UTC.`;
  }

  return {
    topicSlug,
    videoArchetype,
    bgTheme,
    accentHex,
    narrationScript,
    visualCards,
    youtube: {
      title: ytTitle.length >= 10 ? ytTitle : `${ytTitle} Benchmark`,
      description: ytDesc,
      tags: ytTags,
    },
    instagram: {
      caption: igCaption,
      hashtags: igHashtags,
    },
    scheduledPublishIso,
    scheduleReason,
  };
}

// Retry helper for 503/429 errors
async function fetchWithRetry(
  url: string,
  options: RequestInit,
  modelName: string,
  maxRetries: number = 1
): Promise<Response> {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const response = await fetch(url, options);
    if (response.status === 503 || response.status === 429) {
      if (attempt < maxRetries) {
        console.log(`   ⏳ ${modelName} returned ${response.status}, retrying in 1.5s (attempt ${attempt + 1}/${maxRetries})...`);
        await new Promise(resolve => setTimeout(resolve, 1500));
        continue;
      }
    }
    return response;
  }
  return fetch(url, options);
}

// Discover live models from provider's /models endpoint
async function discoverModels(provider: ProviderConfig): Promise<string[]> {
  try {
    console.log(`   🔍 Discovering live models from ${provider.name}...`);
    const response = await fetch(provider.modelsEndpoint, {
      headers: provider.modelsHeaders ?? provider.headers,
    });

    if (!response.ok) {
      console.warn(`   ⚠️ Failed to fetch models from ${provider.name}: ${response.status}`);
      return [];
    }

    const data = await response.json();
    const models = provider.modelsFilter(data);
    console.log(`   🔍 Discovered ${models.length} models from ${provider.name}: ${models.slice(0, 10).join(', ')}${models.length > 10 ? '...' : ''}`);
    return models.slice(0, 5);
  } catch (error) {
    console.warn(`   ⚠️ Model discovery failed for ${provider.name}:`, error instanceof Error ? error.message : error);
    return [];
  }
}

// Try a specific model with the provider
async function tryModel(
  provider: ProviderConfig,
  model: string,
  systemPrompt: string,
  userPrompt: string,
  bestHourUtc: number
): Promise<LLMResponse | null> {
  console.log(`   🔄 Attempting ${provider.name}/${model}...`);

  try {
    const response = await fetchWithRetry(
      provider.baseUrl,
      {
        method: 'POST',
        headers: provider.headers,
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          temperature: 0.7,
          max_tokens: 4096,
          response_format: { type: 'json_object' },
        }),
      },
      model
    );

    if (!response.ok) {
      const errorText = await response.text();
      console.warn(`   ❌ ${provider.name}/${model} failed (${response.status}): ${errorText.slice(0, 200)}`);
      return null;
    }

    const data = await response.json() as { choices: { message: { content: string } }[] };
    const content = data.choices?.[0]?.message?.content;

    if (!content) {
      console.warn(`   ❌ ${provider.name}/${model}: Empty response`);
      return null;
    }

    const parsed = extractAndParseJson(content);
    const normalized = normalizeLLMResponse(parsed, bestHourUtc);
    const validated = LLMResponseSchema.parse(normalized);

    // Ensure bgTheme is not the same as recently used
    const recentThemes = getRecentBgThemes(5);
    if (recentThemes.includes(validated.bgTheme)) {
      const availableThemes = AVAILABLE_BG_THEMES.filter(t => !recentThemes.includes(t));
      validated.bgTheme = availableThemes[0] || validated.bgTheme;
    }

    console.log(`   ✅ ${provider.name}/${model} generated plan: ${validated.topicSlug} (${validated.videoArchetype}, ${validated.bgTheme})`);
    return validated;

  } catch (error) {
    console.warn(`   ❌ ${provider.name}/${model} error:`, error instanceof Error ? error.message : error);
    return null;
  }
}

// Try all curated models for a provider, then fall back to discovered models
async function tryProviderModels(
  provider: ProviderConfig,
  systemPrompt: string,
  userPrompt: string,
  bestHourUtc: number
): Promise<LLMResponse | null> {
  for (const model of provider.curatedModels) {
    const result = await tryModel(provider, model, systemPrompt, userPrompt, bestHourUtc);
    if (result) return result;
  }

  console.log(`   🔄 All curated models failed for ${provider.name}, attempting model discovery...`);
  const discoveredModels = await discoverModels(provider);

  for (const model of discoveredModels) {
    if (provider.curatedModels.includes(model)) continue;
    const result = await tryModel(provider, model, systemPrompt, userPrompt, bestHourUtc);
    if (result) return result;
  }

  return null;
}

const EXCLUDED_MODEL_KEYWORDS = [
  'safety',
  'guard',
  'embed',
  'rerank',
  'ocr',
  'parse',
  'whisper',
  'tts',
  'asr',
  'toolcall',
  'orpheus',
];

function isTextChatModel(id: string): boolean {
  const lower = id.toLowerCase();
  return !EXCLUDED_MODEL_KEYWORDS.some(kw => lower.includes(kw));
}

// Provider configurations with curated model fallbacks
const providerConfigs: ProviderConfig[] = [
  // Google AI Studio (Gemini)
  ...(isValidApiKey(config.GOOGLE_AI_STUDIO_KEY) ? [{
    name: 'Google AI Studio',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    apiKey: config.GOOGLE_AI_STUDIO_KEY,
    headers: {
      'Authorization': `Bearer ${config.GOOGLE_AI_STUDIO_KEY}`,
      'Content-Type': 'application/json',
    },
    curatedModels: [
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash',
      'gemma-4-31b-it',
    ],
    modelsEndpoint: 'https://generativelanguage.googleapis.com/v1beta/models',
    modelsHeaders: {
      'x-goog-api-key': config.GOOGLE_AI_STUDIO_KEY!,
    },
    modelsFilter: (data: any) => {
      const models = data.models || [];
      return models
        .filter((m: any) => m.supportedGenerationMethods?.includes('generateContent'))
        .map((m: any) => m.name.replace('models/', ''))
        .filter((id: string) => isTextChatModel(id) && (id.includes('gemini') || id.includes('gemma')))
        .slice(0, 5);
    },
  }] : []),

  // Groq
  ...(isValidApiKey(config.GROQ_API_KEY) ? [{
    name: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1/chat/completions',
    apiKey: config.GROQ_API_KEY,
    headers: {
      'Authorization': `Bearer ${config.GROQ_API_KEY}`,
      'Content-Type': 'application/json',
    },
    curatedModels: [
      'openai/gpt-oss-120b',
      'qwen/qwen3.8-27b',
      'openai/gpt-oss-20b',
    ],
    modelsEndpoint: 'https://api.groq.com/openai/v1/models',
    modelsFilter: (data: any) => {
      const models = data.data || [];
      return models
        .map((m: any) => m.id as string)
        .filter((id: string) => id && isTextChatModel(id))
        .slice(0, 5);
    },
  }] : []),

  // NVIDIA NIM
  ...(isValidApiKey(config.NVIDIA_NIM_API_KEY) ? [{
    name: 'NVIDIA NIM',
    baseUrl: 'https://integrate.api.nvidia.com/v1/chat/completions',
    apiKey: config.NVIDIA_NIM_API_KEY,
    headers: {
      'Authorization': `Bearer ${config.NVIDIA_NIM_API_KEY}`,
      'Content-Type': 'application/json',
    },
    curatedModels: [
      'nvidia/nemotron-3-ultra-550b-a55b',
      'nvidia/nemotron-3.5-bolt-e4b',
      'nvidia/nemotron-3.5-super-vl-120b-a12b',
    ],
    modelsEndpoint: 'https://integrate.api.nvidia.com/v1/models',
    modelsFilter: (data: any) => {
      const models = data.data || [];
      return models
        .map((m: any) => m.id as string)
        .filter((id: string) => {
          if (!id || !isTextChatModel(id)) return false;
          const lower = id.toLowerCase();
          return lower.includes('chat') || lower.includes('instruct') || lower.includes('nemotron');
        })
        .slice(0, 5);
    },
  }] : []),

  // OpenRouter
  ...(isValidApiKey(config.OPENROUTER_API_KEY) ? [{
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1/chat/completions',
    apiKey: config.OPENROUTER_API_KEY,
    headers: {
      'Authorization': `Bearer ${config.OPENROUTER_API_KEY}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://github.com/media-factory',
      'X-Title': 'MediaFactory',
    },
    curatedModels: [
      'google/gemma-4-31b-it:free',
      'openrouter/free',
    ],
    modelsEndpoint: 'https://openrouter.ai/api/v1/models',
    modelsFilter: (data: any) => {
      const models = data.data || [];
      return models
        .map((m: any) => m.id as string)
        .filter((id: string) => id && id.endsWith(':free') && isTextChatModel(id))
        .slice(0, 5);
    },
  }] : []),
];

if (providerConfigs.length === 0) {
  throw new Error('No LLM providers configured. At least one API key is required.');
}

// Print expected .env variable names for LLM providers
console.log('🔧 LLM Provider .env variables expected:');
console.log('   GOOGLE_AI_STUDIO_KEY  - Google AI Studio (Gemini)');
console.log('   GROQ_API_KEY          - Groq (Llama, Mixtral, etc.)');
console.log('   NVIDIA_NIM_API_KEY    - NVIDIA NIM (Nemotron, Llama)');
console.log('   OPENROUTER_API_KEY    - OpenRouter (various models)');
console.log('   (At least one must be set with a real API key, not "placeholder" or "test")');

function buildSystemPrompt(analytics: AnalyticsResult, customTopic?: string): string {
  const recentThemes = getRecentBgThemes(5);
  const avoidedTheme = recentThemes[0] || 'none';
  const nextIso = calculateNextPublishTime(analytics.bestPostingHourUtc);

  const topicInstruction = customTopic
    ? `The user requested this specific topic: "${customTopic}". Build the entire video around this topic.`
    : `Pick a fresh, high-interest AI/Tech benchmark topic. Recent topics to AVOID: ${analytics.recentTopics.slice(0, 5).join(', ') || 'none'}.`;

  return `You are an expert content strategist for "MetricRun" — a YouTube Shorts and Instagram Reels channel doing quantitative 9:16 AI & tech tool comparisons.

${topicInstruction}

ANALYTICS CONTEXT:
- Best posting hour (UTC): ${analytics.bestPostingHourUtc}:00 (use "${nextIso}" for scheduledPublishIso)
- Top performing formats: ${analytics.topFormats.join(', ') || 'versus, benchmark'}
- Channel stats: ${analytics.channelStats.totalVideos} videos, ${analytics.channelStats.totalViews} total views, ${analytics.channelStats.avgViews} avg views
- Cold start mode: ${analytics.coldStart ? 'YES' : 'NO'}

STRICT SCHEMA REQUIREMENTS:
1. "topicSlug": lowercase kebab-case string, 3 to 60 characters (e.g., "claude-vs-gpt-coding-speed").
2. "videoArchetype": must be one of: ${AVAILABLE_ARCHETYPES.join(', ')}.
3. "bgTheme": must be one of: ${AVAILABLE_BG_THEMES.join(', ')}. Avoid "${avoidedTheme}" (prefer "editorial_light" when unused).
4. "accentHex": 6-digit hex color (e.g., "#2563EB" for editorial_light, "#00FFFF" for cyber_grid, "#FF6B00" for benchmark_arena).
5. "narrationScript": spoken voiceover script between 250 and 720 characters (strictly under 800 characters; ~75 to 105 words for a 30-second Short). Punchy, metric-dense, zero fluff.
6. "visualCards": array of 3 comparison objects. EVERY object MUST include ALL 7 keys: "id", "label", "left_value" (number), "right_value" (number), "unit" (string), "left_label" (string), "right_label" (string).
7. "youtube": object with "title" (10-100 chars), "description" (50-5000 chars), and "tags" (array of 6-12 strings).
8. "instagram": object with "caption" (50-2200 chars), and "hashtags" (array of 8-15 strings starting with "#").
9. "scheduledPublishIso": valid ISO 8601 UTC timestamp ("${nextIso}").
10. "scheduleReason": 10-500 character explanation.

EXACT JSON OUTPUT SHAPE (follow these exact key names):
{
  "topicSlug": "claude-sonnet-vs-gpt-coding",
  "videoArchetype": "versus",
  "bgTheme": "editorial_light",
  "accentHex": "#2563EB",
  "narrationScript": "We put Claude Sonnet and GPT head to head on three real engineering benchmarks. First, multi-file refactor latency: Claude finished in 4.2 seconds versus 6.8 seconds for GPT. Second, output throughput hit 118 tokens per second compared to 94. Finally, on SWE-bench bug resolution, Claude scored 72 percent versus 68 percent. Faster responses and higher accuracy make the difference on complex repos. Follow MetricRun for daily AI benchmarks.",
  "visualCards": [
    {
      "id": "card_1",
      "label": "Refactor Latency (Lower is Better)",
      "left_value": 4.2,
      "right_value": 6.8,
      "unit": "sec",
      "left_label": "Claude",
      "right_label": "GPT"
    },
    {
      "id": "card_2",
      "label": "Output Speed",
      "left_value": 118,
      "right_value": 94,
      "unit": "tok/s",
      "left_label": "Claude",
      "right_label": "GPT"
    },
    {
      "id": "card_3",
      "label": "SWE-Bench Accuracy",
      "left_value": 72,
      "right_value": 68,
      "unit": "%",
      "left_label": "Claude",
      "right_label": "GPT"
    }
  ],
  "youtube": {
    "title": "Claude vs GPT Coding Benchmark — Speed & Accuracy Tested",
    "description": "Head-to-head AI coding benchmark comparing latency, tokens per second, and SWE-bench accuracy.\n\n0:00 Intro\n0:08 Latency Test\n0:18 Throughput & Accuracy\n\n#AIBenchmark #CodingAI #MetricRun",
    "tags": ["AI benchmark", "Claude vs GPT", "coding AI", "LLM speed test", "developer tools", "MetricRun"]
  },
  "instagram": {
    "caption": "Claude vs GPT on real coding benchmarks.\\n\\n- Latency: 4.2s vs 6.8s\\n- Speed: 118 vs 94 tok/s\\n- Accuracy: 72% vs 68%\\n\\nWhich model is your daily driver for code?",
    "hashtags": ["#AI", "#CodingAI", "#TechBenchmarks", "#LLM", "#Developers", "#SoftwareEngineering", "#AITools", "#MetricRun"]
  },
  "scheduledPublishIso": "${nextIso}",
  "scheduleReason": "Scheduled at ${analytics.bestPostingHourUtc}:00 UTC based on peak developer audience activity."
}

Return ONLY valid JSON matching this exact structure. Do not include <thought> tags, markdown fences, or commentary.`;
}

function buildUserPrompt(customTopic?: string): string {
  return customTopic
    ? `Generate a complete video plan for: "${customTopic}". Return only the valid JSON object.`
    : 'Generate a complete video plan for a fresh AI/Tech benchmark topic. Return only the valid JSON object.';
}

export async function generateVideoPlan(analytics: AnalyticsResult, customTopic?: string): Promise<LLMResponse> {
  const systemPrompt = buildSystemPrompt(analytics, customTopic);
  const userPrompt = buildUserPrompt(customTopic);

  console.log(`🤖 Trying ${providerConfigs.length} LLM providers in order...`);

  for (const provider of providerConfigs) {
    console.log(`   📡 Provider: ${provider.name} (curated models: ${provider.curatedModels.join(', ')})`);
    const result = await tryProviderModels(provider, systemPrompt, userPrompt, analytics.bestPostingHourUtc);
    if (result) {
      return result;
    }
    console.log(`   ❌ ${provider.name} failed completely, trying next provider...`);
  }

  throw new Error('All LLM providers failed. Check API keys and quotas.');
}

// Helper to calculate next scheduled time
export function calculateNextPublishTime(bestHourUtc: number): string {
  const now = new Date();
  const scheduled = new Date(now);
  scheduled.setUTCHours(bestHourUtc, 0, 0, 0);

  if (scheduled <= now) {
    scheduled.setUTCDate(scheduled.getUTCDate() + 1);
  }

  return scheduled.toISOString();
}