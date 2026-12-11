import React from 'react';
import { useCurrentFrame } from 'remotion';

type BGTheme = 'cyber_grid' | 'benchmark_arena' | 'terminal_matrix' | 'neural_mesh' | 'editorial_light';

interface DynamicBackgroundProps {
  theme: BGTheme;
  accentHex: string;
  durationInFrames: number;
  fps: number;
}

export function CyberGrid({ accentHex, progress }: { accentHex: string; progress: number }) {
  const gridSize = 60;
  const cols = Math.ceil(1080 / gridSize) + 2;
  const rows = Math.ceil(1920 / gridSize) + 2;
  const offset = progress * gridSize * 2;

  return (
    <svg width="1080" height="1920" style={{ position: 'absolute', top: 0, left: 0 }}>
      <defs>
        <radialGradient id="cyberGlow" cx="50%" cy="45%" r="65%">
          <stop offset="0%" stopColor={accentHex} stopOpacity="0.18" />
          <stop offset="100%" stopColor="#070B14" stopOpacity="1" />
        </radialGradient>
      </defs>
      <rect width="1080" height="1920" fill="#070B14" />
      <rect width="1080" height="1920" fill="url(#cyberGlow)" />

      {Array.from({ length: cols }).map((_, i) => (
        <line
          key={`v${i}`}
          x1={i * gridSize - (offset % gridSize)}
          y1={0}
          x2={i * gridSize - (offset % gridSize)}
          y2={1920}
          stroke={accentHex}
          strokeWidth={1}
          strokeOpacity={0.16}
        />
      ))}

      {Array.from({ length: rows }).map((_, i) => (
        <line
          key={`h${i}`}
          x1={0}
          y1={i * gridSize - (offset % gridSize)}
          x2={1080}
          y2={i * gridSize - (offset % gridSize)}
          stroke={accentHex}
          strokeWidth={1}
          strokeOpacity={0.14}
        />
      ))}

      {Array.from({ length: 16 }).map((_, i) => (
        <circle
          key={`glow${i}`}
          cx={(i * 67 + offset * 0.6) % 1080}
          cy={(i * 113 + offset * 1.1) % 1920}
          r={3 + Math.sin(progress * 8 + i) * 1.5}
          fill={accentHex}
          fillOpacity={0.35 + Math.sin(progress * 6 + i) * 0.2}
        />
      ))}
    </svg>
  );
}

export function BenchmarkArena({ accentHex, progress }: { accentHex: string; progress: number }) {
  return (
    <svg width="1080" height="1920" style={{ position: 'absolute', top: 0, left: 0 }}>
      <defs>
        <radialGradient id="arenaGrad" cx="50%" cy="46%" r="65%">
          <stop offset="0%" stopColor={accentHex} stopOpacity="0.22" />
          <stop offset="55%" stopColor="#0D111C" stopOpacity="0.96" />
          <stop offset="100%" stopColor="#06080F" stopOpacity="1" />
        </radialGradient>
      </defs>
      <rect width="1080" height="1920" fill="#06080F" />
      <rect width="1080" height="1920" fill="url(#arenaGrad)" />

      {Array.from({ length: 7 }).map((_, i) => (
        <ellipse
          key={`ring${i}`}
          cx={540}
          cy={880}
          rx={140 + i * 85 + Math.sin(progress * 3 + i) * 16}
          ry={90 + i * 55 + Math.sin(progress * 3 + i) * 12}
          fill="none"
          stroke={accentHex}
          strokeWidth={1.5}
          strokeOpacity={Math.max(0.04, 0.24 - i * 0.03)}
        />
      ))}

      {Array.from({ length: 32 }).map((_, i) => {
        const angle = (i / 32) * Math.PI * 2 + progress * 0.6;
        const radius = 220 + (i % 5) * 95 + Math.sin(progress * 4 + i) * 35;
        return (
          <circle
            key={`particle${i}`}
            cx={540 + Math.cos(angle) * radius}
            cy={880 + Math.sin(angle) * radius * 0.65}
            r={2.5 + Math.sin(progress * 8 + i) * 1.2}
            fill={accentHex}
            fillOpacity={0.4 + Math.sin(progress * 5 + i) * 0.25}
          />
        );
      })}
    </svg>
  );
}

export function TerminalMatrix({ accentHex, progress }: { accentHex: string; progress: number }) {
  const cols = 32;
  const rows = 56;
  const charWidth = 1080 / cols;
  const charHeight = 1920 / rows;
  const chars = '01{}[]()<>/=;:+*-_#$%&@ABCDEFGHIJKLMNOPQRSTUVWXYZ';

  return (
    <svg width="1080" height="1920" style={{ position: 'absolute', top: 0, left: 0 }}>
      <defs>
        <radialGradient id="matrixGlow" cx="50%" cy="46%" r="68%">
          <stop offset="0%" stopColor={accentHex} stopOpacity="0.14" />
          <stop offset="100%" stopColor="#060A12" stopOpacity="1" />
        </radialGradient>
      </defs>
      <rect width="1080" height="1920" fill="#060A12" />
      <rect width="1080" height="1920" fill="url(#matrixGlow)" />

      {Array.from({ length: cols }).map((_, col) => {
        const columnSpeed = 0.25 + ((col * 7.3) % 1) * 0.55;
        const columnDelay = (col * 11) % 100;
        return (
          <g key={`col${col}`}>
            {Array.from({ length: 12 }).map((_, row) => {
              const charIndex = Math.floor(
                (progress * 45 + row + col * 13 + columnDelay) % chars.length
              );
              const char = chars[charIndex];
              const y =
                ((row * charHeight * 3.5 + progress * 1920 * columnSpeed) %
                  (1920 + charHeight * 12)) -
                charHeight * 12;
              const fade = Math.max(0, 1 - Math.abs(y - 960) / 1050);
              const isHead = row === 0;

              return (
                <text
                  key={`char${row}`}
                  x={col * charWidth + charWidth / 2}
                  y={y}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fontFamily="'JetBrains Mono', 'Fira Code', monospace"
                  fontSize={charHeight * 0.68}
                  fill={isHead ? '#E2E8F0' : accentHex}
                  fillOpacity={isHead ? 0.55 : fade * 0.35}
                >
                  {char}
                </text>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}

export function NeuralMesh({ accentHex, progress }: { accentHex: string; progress: number }) {
  const nodeCount = 26;
  const nodes = Array.from({ length: nodeCount }).map((_, i) => ({
    x: 110 + ((i * 43) % 860),
    y: 140 + ((i * 79) % 1640),
    phase: i * 0.55,
  }));

  return (
    <svg width="1080" height="1920" style={{ position: 'absolute', top: 0, left: 0 }}>
      <defs>
        <radialGradient id="neuralGrad" cx="50%" cy="46%" r="65%">
          <stop offset="0%" stopColor={accentHex} stopOpacity="0.16" />
          <stop offset="100%" stopColor="#070913" stopOpacity="1" />
        </radialGradient>
      </defs>
      <rect width="1080" height="1920" fill="#070913" />
      <rect width="1080" height="1920" fill="url(#neuralGrad)" />

      <g stroke={accentHex} strokeWidth={1.2}>
        {nodes.map((nodeA, i) =>
          nodes.slice(i + 1).map((nodeB, j) => {
            const dist = Math.hypot(nodeA.x - nodeB.x, nodeA.y - nodeB.y);
            if (dist > 310) return null;
            const opacity = 0.2 * (1 - dist / 310) * (0.6 + Math.sin(progress * 3 + i + j) * 0.3);
            return (
              <line
                key={`conn${i}-${j}`}
                x1={nodeA.x + Math.sin(progress * 3 + nodeA.phase) * 12}
                y1={nodeA.y + Math.cos(progress * 3 + nodeA.phase) * 12}
                x2={nodeB.x + Math.sin(progress * 3 + nodeB.phase) * 12}
                y2={nodeB.y + Math.cos(progress * 3 + nodeB.phase) * 12}
                strokeOpacity={opacity}
              />
            );
          })
        )}
      </g>

      {nodes.map((node, i) => (
        <circle
          key={`node${i}`}
          cx={node.x + Math.sin(progress * 2.5 + node.phase) * 14}
          cy={node.y + Math.cos(progress * 2.5 + node.phase) * 14}
          r={4 + Math.sin(progress * 4 + i) * 2}
          fill={accentHex}
          fillOpacity={0.45 + Math.sin(progress * 3 + i) * 0.25}
        />
      ))}
    </svg>
  );
}

export function EditorialLight({ accentHex, progress }: { accentHex: string; progress: number }) {
  return (
    <svg width="1080" height="1920" style={{ position: 'absolute', top: 0, left: 0 }}>
      <defs>
        <linearGradient id="editorialGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#F8FAFC" />
          <stop offset="50%" stopColor="#F1F5F9" />
          <stop offset="100%" stopColor="#E2E8F0" />
        </linearGradient>
        <radialGradient id="editorialAccent" cx="50%" cy="45%" r="60%">
          <stop offset="0%" stopColor={accentHex} stopOpacity="0.08" />
          <stop offset="100%" stopColor={accentHex} stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="1080" height="1920" fill="url(#editorialGrad)" />
      <rect width="1080" height="1920" fill="url(#editorialAccent)" />

      {/* Subtle architectural dot matrix */}
      {Array.from({ length: 18 }).map((_, i) =>
        Array.from({ length: 10 }).map((_, j) => (
          <circle
            key={`dot${i}-${j}`}
            cx={90 + j * 100 + Math.sin(progress * 1.5 + i + j) * 4}
            cy={160 + i * 95 + Math.cos(progress * 1.5 + i + j) * 4}
            r={2}
            fill={accentHex}
            fillOpacity={0.14}
          />
        ))
      )}
    </svg>
  );
}

export function DynamicBackground({ theme, accentHex, durationInFrames }: DynamicBackgroundProps) {
  const frame = useCurrentFrame();
  const progress = frame / Math.max(durationInFrames, 1);

  switch (theme) {
    case 'cyber_grid':
      return <CyberGrid accentHex={accentHex} progress={progress} />;
    case 'benchmark_arena':
      return <BenchmarkArena accentHex={accentHex} progress={progress} />;
    case 'terminal_matrix':
      return <TerminalMatrix accentHex={accentHex} progress={progress} />;
    case 'neural_mesh':
      return <NeuralMesh accentHex={accentHex} progress={progress} />;
    case 'editorial_light':
      return <EditorialLight accentHex={accentHex} progress={progress} />;
    default:
      return <CyberGrid accentHex={accentHex} progress={progress} />;
  }
}