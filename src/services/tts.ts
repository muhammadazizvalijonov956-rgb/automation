import fs from 'fs';
import path from 'path';
import { config } from '../config/env.js';
import { WordTimestamp } from './database.js';

export interface TTSResult {
  audioPath: string;
  duration: number;
  wordTimestamps: WordTimestamp[];
}

interface ElevenLabsAlignment {
  characters: string[];
  character_start_times_seconds: number[];
  character_end_times_seconds: number[];
}

interface ElevenLabsResponse {
  audio_base64: string;
  alignment?: ElevenLabsAlignment | null;
  normalized_alignment?: ElevenLabsAlignment | null;
}

/**
 * Normalizes tech terms for natural ElevenLabs pronunciation and breathing pauses
 */
function prepareScriptForSpeech(script: string): string {
  return script
    .replace(/\bMetricRun\b/gi, 'Metric Run')
    .replace(/\bSonnet\b/g, 'Sawn-it')
    .replace(/\bSWE-bench\b/gi, 'S-W-E Bench')
    .replace(/\btok\/s\b/gi, 'tokens per second')
    .replace(/\bms\b/g, 'milliseconds')
    .replace(/—/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
}

function charactersToWords(alignment: ElevenLabsAlignment): WordTimestamp[] {
  const { characters, character_start_times_seconds, character_end_times_seconds } = alignment;

  const words: WordTimestamp[] = [];
  let currentWord = '';
  let wordStart = 0;
  let wordEnd = 0;
  let inWord = false;

  const pushCleanWord = () => {
    const cleaned = currentWord
      .replace(/^[.,!?;:"'()[\]{}]+|[.,!?;:"'()[\]{}]+$/g, '')
      .replace(/Sawn-it/gi, 'Sonnet');
    if (cleaned.length > 0 && wordEnd >= wordStart) {
      words.push({
        word: cleaned,
        startSec: wordStart,
        endSec: Math.max(wordEnd, wordStart + 0.05),
      });
    }
    currentWord = '';
    inWord = false;
  };

  for (let i = 0; i < characters.length; i++) {
    const char = characters[i];
    const start = character_start_times_seconds[i] ?? 0;
    const end = character_end_times_seconds[i] ?? start;

    if (!/\s/.test(char)) {
      if (!inWord) {
        wordStart = start;
        inWord = true;
      }
      currentWord += char;
      wordEnd = end;
    } else if (inWord) {
      pushCleanWord();
    }
  }

  if (inWord) {
    pushCleanWord();
  }

  return words;
}

export async function generateTTS(narrationScript: string, jobId: number): Promise<TTSResult> {
  const url = `https://api.elevenlabs.io/v1/text-to-speech/${config.ELEVENLABS_VOICE_ID}/with-timestamps?output_format=mp3_44100_128`;
  const speechText = prepareScriptForSpeech(narrationScript);

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      'xi-api-key': config.ELEVENLABS_API_KEY,
    },
    body: JSON.stringify({
      text: speechText,
      model_id: 'eleven_multilingual_v2',
      voice_settings: {
        stability: 0.3,
        similarity_boost: 0.78,
        style: 0.52,
        speed: 1.06,
        use_speaker_boost: true,
      },
    }),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`ElevenLabs API error (${response.status}): ${error}`);
  }

  const contentType = response.headers.get('content-type') || '';

  let audioBuffer: Buffer;
  let alignment: ElevenLabsAlignment;

  if (contentType.includes('application/json')) {
    const data = (await response.json()) as ElevenLabsResponse;
    if (!data.audio_base64) {
      throw new Error('ElevenLabs response missing audio_base64 field');
    }
    audioBuffer = Buffer.from(data.audio_base64, 'base64');
    alignment =
      data.alignment ||
      data.normalized_alignment ||
      generateApproximateAlignment(narrationScript, audioBuffer.length);
  } else {
    audioBuffer = Buffer.from(await response.arrayBuffer());
    alignment = generateApproximateAlignment(narrationScript, audioBuffer.length);
  }

  const audioDir = path.join(process.cwd(), 'output', 'audio');
  fs.mkdirSync(audioDir, { recursive: true });

  const audioPath = path.join(audioDir, `job_${jobId}_${Date.now()}.mp3`);
  fs.writeFileSync(audioPath, audioBuffer);

  const wordTimestamps = charactersToWords(alignment);

  const duration =
    wordTimestamps.length > 0
      ? wordTimestamps[wordTimestamps.length - 1].endSec + 0.4
      : estimateDurationFromMp3(audioBuffer);

  console.log(`🎙️ TTS generated: ${audioPath} (${duration.toFixed(1)}s, ${wordTimestamps.length} words)`);

  return {
    audioPath,
    duration,
    wordTimestamps,
  };
}

function generateApproximateAlignment(text: string, audioSize: number): ElevenLabsAlignment {
  const estimatedDuration = Math.max(audioSize / 16000, 1);
  const chars = text.split('');

  const characters: string[] = [];
  const character_start_times_seconds: number[] = [];
  const character_end_times_seconds: number[] = [];

  let currentTime = 0;
  const timePerChar = estimatedDuration / Math.max(chars.length, 1);

  for (const char of chars) {
    characters.push(char);
    character_start_times_seconds.push(currentTime);
    currentTime += timePerChar;
    character_end_times_seconds.push(currentTime);
  }

  return { characters, character_start_times_seconds, character_end_times_seconds };
}

function estimateDurationFromMp3(buffer: Buffer): number {
  return buffer.length / 16000;
}