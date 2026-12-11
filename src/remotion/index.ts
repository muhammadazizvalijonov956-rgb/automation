import { bundle } from '@remotion/bundler';
import { renderMedia, selectComposition } from '@remotion/renderer';
import fs from 'fs';
import path from 'path';
import { ensureSfxAssets, SfxPaths } from '../services/sfx.js';

interface RenderOptions {
  bgTheme: 'cyber_grid' | 'benchmark_arena' | 'terminal_matrix' | 'neural_mesh' | 'editorial_light';
  accentHex: string;
  audioPath: string;
  durationInFrames: number;
  visualCards: Array<{
    id: string;
    label: string;
    left_value: number;
    right_value: number;
    unit: string;
    left_label: string;
    right_label: string;
  }>;
  wordTimestamps: Array<{ word: string; startSec: number; endSec: number }>;
  fps: number;
  outputPath: string;
}

function resolveBrowserAudioSrc(audioPath: string): string {
  if (!audioPath) return '';
  if (/^(https?:|data:)/i.test(audioPath)) return audioPath;
  if (fs.existsSync(audioPath)) {
    const buffer = fs.readFileSync(audioPath);
    const ext = path.extname(audioPath).toLowerCase();
    const mime = ext === '.wav' ? 'audio/wav' : 'audio/mpeg';
    return `data:${mime};base64,${buffer.toString('base64')}`;
  }
  return audioPath;
}

/**
 * Renders the Remotion composition to an MP4 file
 */
export async function renderVideo(options: RenderOptions): Promise<string> {
  const { bgTheme, accentHex, audioPath, durationInFrames, visualCards, wordTimestamps, fps, outputPath } = options;

  console.log(`🎬 Starting Remotion render: ${outputPath}`);
  console.log(`   Duration: ${durationInFrames} frames (${(durationInFrames / fps).toFixed(1)}s) at ${fps}fps`);
  console.log(`   Theme: ${bgTheme}, Accent: ${accentHex}`);
  console.log(`   Audio: ${audioPath}`);
  console.log(`   Cards: ${visualCards.length}, Words: ${wordTimestamps.length}`);

  const outputDir = path.dirname(outputPath);
  fs.mkdirSync(outputDir, { recursive: true });

  const browserAudioSrc = resolveBrowserAudioSrc(audioPath);
  const sfxPaths = ensureSfxAssets();
  const sfx: SfxPaths = {
    whoosh: resolveBrowserAudioSrc(sfxPaths.whoosh),
    pop: resolveBrowserAudioSrc(sfxPaths.pop),
    verdict: resolveBrowserAudioSrc(sfxPaths.verdict),
    bed: resolveBrowserAudioSrc(sfxPaths.bed),
  };

  const inputProps = {
    bgTheme,
    accentHex,
    audioPath: browserAudioSrc,
    sfx,
    durationInFrames,
    visualCards,
    wordTimestamps,
    fps,
  };

  // Bundle Root.tsx (where registerRoot is called)
  const bundleLocation = await bundle({
    entryPoint: path.join(process.cwd(), 'src/remotion/Root.tsx'),
    webpackOverride: (config: any) => ({
      ...config,
      resolve: {
        ...config.resolve,
        extensionAlias: {
          '.js': ['.ts', '.tsx', '.js'],
          '.jsx': ['.tsx', '.jsx'],
        },
      },
    }),
  });

  // Find the composition
  const composition = await selectComposition({
    serveUrl: bundleLocation,
    id: 'TechShort',
    inputProps,
  });

  // Render the video
  await renderMedia({
    composition,
    serveUrl: bundleLocation,
    codec: 'h264',
    outputLocation: outputPath,
    inputProps,
    crf: 23,
    pixelFormat: 'yuv420p',
    concurrency: 4,
  });

  // Verify output
  const stats = fs.statSync(outputPath);
  const sizeMB = stats.size / (1024 * 1024);
  console.log(`✅ Render complete: ${outputPath} (${sizeMB.toFixed(1)} MB)`);

  if (sizeMB > 50) {
    console.warn(`⚠️ Video size (${sizeMB.toFixed(1)}MB) exceeds 50MB target`);
  }

  return outputPath;
}