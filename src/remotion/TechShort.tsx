import React, { useMemo } from 'react';
import {
  Sequence,
  Audio,
  useCurrentFrame,
  interpolate,
  spring,
  useVideoConfig,
  AbsoluteFill,
} from 'remotion';
import { DynamicBackground } from './DynamicBackground.js';

interface VisualCard {
  id: string;
  label: string;
  left_value: number;
  right_value: number;
  unit: string;
  left_label: string;
  right_label: string;
}

interface WordTimestamp {
  word: string;
  startSec: number;
  endSec: number;
}

interface SfxSources {
  whoosh: string;
  pop: string;
  verdict: string;
  bed: string;
}

interface TechShortProps {
  bgTheme: 'cyber_grid' | 'benchmark_arena' | 'terminal_matrix' | 'neural_mesh' | 'editorial_light';
  accentHex: string;
  audioPath: string;
  sfx?: SfxSources;
  durationInFrames: number;
  visualCards: VisualCard[];
  wordTimestamps: WordTimestamp[];
  fps: number;
}

function formatValue(value: number, unit: string): string {
  const u = unit.trim();
  if (u === 'ms') return `${value.toFixed(0)} ms`;
  if (u === 'tokens/s' || u === 'tok/s') {
    return value >= 1000 ? `${(value / 1000).toFixed(1)}k tok/s` : `${value.toFixed(0)} tok/s`;
  }
  if (u === '$/1k' || u === '$/1M') return `$${value.toFixed(value < 0.1 ? 4 : 2)}`;
  if (u === 'GB/s') return `${value.toFixed(1)} GB/s`;
  if (u === 'FPS') return `${value.toFixed(0)} FPS`;
  if (u === '%') return `${value.toFixed(1)}%`;
  if (u === 'MB') return `${value.toFixed(0)} MB`;
  if (u === 's' || u === 'sec' || u === 'seconds') return `${value.toFixed(1)}s`;
  return `${value.toLocaleString()} ${u}`;
}

function evaluateWinner(card: VisualCard): { leftIsWinner: boolean; rightIsWinner: boolean } {
  const unitLower = card.unit.trim().toLowerCase();
  const labelLower = card.label.toLowerCase();

  const lowerIsBetterUnits = ['ms', 's', 'sec', 'seconds', '$/1k', '$/1m', 'latency'];
  const lowerIsBetterLabel = /lower is better|faster|cheaper|latency|response time|ttft/.test(labelLower);
  const higherIsBetterLabel = /higher is better|accuracy|throughput|speed|score/.test(labelLower);

  const isLowerBetter =
    lowerIsBetterLabel || (!higherIsBetterLabel && lowerIsBetterUnits.includes(unitLower));

  if (card.left_value === card.right_value) {
    return { leftIsWinner: false, rightIsWinner: false };
  }

  const leftWins = isLowerBetter
    ? card.left_value < card.right_value
    : card.left_value > card.right_value;

  return {
    leftIsWinner: leftWins,
    rightIsWinner: !leftWins,
  };
}

/**
 * Aligns intro hook, each comparison card, and the final verdict to actual spoken cues
 */
function computeSectionTimeline(
  cards: VisualCard[],
  words: WordTimestamp[],
  durationInFrames: number,
  fps: number
): {
  hookEndFrame: number;
  cardWindows: Array<{ startFrame: number; endFrame: number }>;
  verdictStartFrame: number;
} {
  const totalSec = durationInFrames / fps;
  const fallbackOutroStart = Math.max(3, totalSec - Math.min(6.5, totalSec * 0.2));

  if (cards.length === 0) {
    return {
      hookEndFrame: Math.round(fallbackOutroStart * fps),
      cardWindows: [],
      verdictStartFrame: Math.round(fallbackOutroStart * fps),
    };
  }

  const normalizedWords = words.map((w) => ({
    clean: w.word.toLowerCase().replace(/[^a-z0-9.]/g, ''),
    startSec: w.startSec,
  }));

  const ordinalPatterns = [
    ['first', 'test1', 'round1', 'one'],
    ['second', 'next', 'test2', 'round2', 'two'],
    ['third', 'finally', 'lastly', 'test3', 'round3', 'three'],
    ['fourth', 'test4', 'four'],
  ];

  const cardStartSecs: number[] = [];
  let searchFromIdx = 0;

  for (let c = 0; c < cards.length; c++) {
    const patterns = ordinalPatterns[c] || [];
    const labelTokens = cards[c].label
      .toLowerCase()
      .split(/\s+/)
      .map((t) => t.replace(/[^a-z0-9]/g, ''))
      .filter((t) => t.length > 3 && !['lower', 'higher', 'better'].includes(t));

    let foundSec: number | null = null;

    for (let i = searchFromIdx; i < normalizedWords.length; i++) {
      const w = normalizedWords[i];
      if (w.startSec < 1.5) continue;
      if (patterns.includes(w.clean)) {
        foundSec = Math.max(1.5, w.startSec - 0.15);
        searchFromIdx = i + 1;
        break;
      }
    }

    if (foundSec === null && labelTokens.length > 0) {
      for (let i = searchFromIdx; i < normalizedWords.length; i++) {
        const w = normalizedWords[i];
        if (w.startSec < 2.0) continue;
        if (labelTokens.includes(w.clean)) {
          foundSec = Math.max(2.0, w.startSec - 0.25);
          searchFromIdx = i + 1;
          break;
        }
      }
    }

    if (foundSec !== null) {
      cardStartSecs.push(foundSec);
    }
  }

  let verdictSec = fallbackOutroStart;
  const lastCardWordIdx = Math.max(searchFromIdx, Math.floor(normalizedWords.length * 0.65));
  for (let i = lastCardWordIdx; i < normalizedWords.length; i++) {
    const w = normalizedWords[i];
    if (['overall', 'verdict', 'winner', 'summary', 'follow', 'faster', 'conclusion'].includes(w.clean)) {
      if (w.startSec > (cardStartSecs[cardStartSecs.length - 1] ?? 6) + 2.5) {
        verdictSec = Math.min(totalSec - 3.5, Math.max(3, w.startSec - 0.15));
        break;
      }
    }
  }

  if (cardStartSecs.length !== cards.length) {
    const hookSec = Math.min(4.8, totalSec * 0.16);
    const usableSec = Math.max(3, verdictSec - hookSec);
    const step = usableSec / cards.length;
    cardStartSecs.length = 0;
    for (let c = 0; c < cards.length; c++) {
      cardStartSecs.push(hookSec + c * step);
    }
  }

  const hookEndFrame = Math.max(0, Math.round(cardStartSecs[0] * fps));
  const verdictStartFrame = Math.min(
    durationInFrames - Math.round(fps * 2.5),
    Math.round(verdictSec * fps)
  );

  const cardWindows = cardStartSecs.map((startSec, idx) => {
    const startFrame = Math.round(startSec * fps);
    const endFrame =
      idx < cardStartSecs.length - 1
        ? Math.round(cardStartSecs[idx + 1] * fps)
        : verdictStartFrame;
    return { startFrame, endFrame: Math.max(startFrame + fps, endFrame) };
  });

  return { hookEndFrame, cardWindows, verdictStartFrame };
}

function TopHeader({
  leftName,
  rightName,
  accentHex,
  isDarkTheme,
}: {
  leftName: string;
  rightName: string;
  accentHex: string;
  isDarkTheme: boolean;
}) {
  const surface = isDarkTheme ? 'rgba(15, 23, 42, 0.88)' : 'rgba(255, 255, 255, 0.94)';
  const border = isDarkTheme ? 'rgba(148, 163, 184, 0.25)' : 'rgba(15, 23, 42, 0.12)';
  const text = isDarkTheme ? '#F8FAFC' : '#0F172A';

  return (
    <div
      style={{
        position: 'absolute',
        top: '105px',
        left: '50%',
        transform: 'translateX(-50%)',
        width: '88%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: '16px',
        zIndex: 8,
      }}
    >
      <div
        style={{
          padding: '10px 26px',
          borderRadius: '999px',
          background: accentHex,
          color: '#FFFFFF',
          fontSize: '23px',
          fontWeight: 800,
          letterSpacing: '2px',
          textTransform: 'uppercase',
          boxShadow: `0 8px 24px ${accentHex}55`,
        }}
      >
        MetricRun Benchmark
      </div>

      {leftName && rightName && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '20px',
            padding: '16px 34px',
            borderRadius: '20px',
            background: surface,
            border: `2px solid ${border}`,
            boxShadow: '0 12px 32px rgba(0,0,0,0.16)',
          }}
        >
          <span style={{ fontSize: '36px', fontWeight: 800, color: text }}>{leftName}</span>
          <span
            style={{
              padding: '6px 14px',
              borderRadius: '10px',
              background: `${accentHex}28`,
              color: accentHex,
              fontSize: '26px',
              fontWeight: 900,
            }}
          >
            VS
          </span>
          <span style={{ fontSize: '36px', fontWeight: 800, color: text }}>{rightName}</span>
        </div>
      )}
    </div>
  );
}

function HookIntroCard({
  leftName,
  rightName,
  cardCount,
  localFrame,
  durationFrames,
  fps,
  accentHex,
  isDarkTheme,
}: {
  leftName: string;
  rightName: string;
  cardCount: number;
  localFrame: number;
  durationFrames: number;
  fps: number;
  accentHex: string;
  isDarkTheme: boolean;
}) {
  const enter = spring({
    frame: localFrame,
    fps,
    config: { stiffness: 150, damping: 18 },
  });

  const exitStart = Math.max(0, durationFrames - 10);
  const exit = interpolate(localFrame, [exitStart, durationFrames], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const pulse = 1 + Math.sin((localFrame / fps) * 4) * 0.015;
  const translateY = interpolate(enter, [0, 1], [60, 0]) - exit * 70;
  const opacity = Math.min(1, enter * 1.5) * (1 - exit);

  const cardBg = isDarkTheme ? 'rgba(15, 23, 42, 0.94)' : '#FFFFFF';
  const textColor = isDarkTheme ? '#F8FAFC' : '#0F172A';
  const subText = isDarkTheme ? '#94A3B8' : '#475569';

  return (
    <div
      style={{
        position: 'absolute',
        left: '50%',
        top: '46%',
        width: '88%',
        background: cardBg,
        borderRadius: '30px',
        border: `3px solid ${accentHex}`,
        padding: '52px 42px',
        textAlign: 'center',
        boxShadow: isDarkTheme
          ? `0 24px 70px rgba(0,0,0,0.7), 0 0 48px ${accentHex}40`
          : '0 24px 60px rgba(15, 23, 42, 0.14)',
        opacity,
        transform: `translate(-50%, calc(-50% + ${translateY}px)) scale(${interpolate(enter, [0, 1], [0.9, 1]) * pulse})`,
      }}
    >
      <div
        style={{
          fontSize: '24px',
          fontWeight: 800,
          color: accentHex,
          letterSpacing: '2.5px',
          textTransform: 'uppercase',
          marginBottom: '22px',
        }}
      >
        Head-To-Head Benchmark
      </div>

      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '16px',
          marginBottom: '28px',
        }}
      >
        <div style={{ fontSize: '58px', fontWeight: 900, color: textColor, lineHeight: 1.1 }}>
          {leftName}
        </div>
        <div
          style={{
            padding: '8px 24px',
            borderRadius: '999px',
            background: accentHex,
            color: '#FFFFFF',
            fontSize: '28px',
            fontWeight: 900,
            letterSpacing: '2px',
          }}
        >
          VS
        </div>
        <div style={{ fontSize: '58px', fontWeight: 900, color: textColor, lineHeight: 1.1 }}>
          {rightName}
        </div>
      </div>

      <div
        style={{
          fontSize: '28px',
          fontWeight: 700,
          color: subText,
        }}
      >
        {cardCount} Real Engineering Tests
      </div>
    </div>
  );
}

function ComparisonCard({
  card,
  index,
  total,
  localFrame,
  durationFrames,
  fps,
  accentHex,
  isDarkTheme,
}: {
  card: VisualCard;
  index: number;
  total: number;
  localFrame: number;
  durationFrames: number;
  fps: number;
  accentHex: string;
  isDarkTheme: boolean;
}) {
  const enter = spring({
    frame: localFrame,
    fps,
    config: { stiffness: 155, damping: 19 },
  });

  const barProgress = interpolate(localFrame, [6, Math.round(fps * 1.25)], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const easedBars = 1 - Math.pow(1 - barProgress, 3);

  const badgePop = spring({
    frame: Math.max(0, localFrame - Math.round(fps * 1.05)),
    fps,
    config: { stiffness: 260, damping: 14 },
  });

  const floatY = Math.sin((localFrame / fps) * 2.4) * 5;
  const shimmerX = interpolate(localFrame % Math.round(fps * 2.2), [0, Math.round(fps * 2.2)], [-40, 140]);

  const exitStart = Math.max(0, durationFrames - 10);
  const exit = interpolate(localFrame, [exitStart, durationFrames], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const translateY = interpolate(enter, [0, 1], [75, 0]) - exit * 75 + floatY;
  const opacity = Math.min(1, enter * 1.5) * (1 - exit);

  const maxVal = Math.max(card.left_value, card.right_value, 1);
  const leftTargetPct = Math.max(20, (card.left_value / maxVal) * 100);
  const rightTargetPct = Math.max(20, (card.right_value / maxVal) * 100);

  const leftWidthPct = easedBars * leftTargetPct;
  const rightWidthPct = easedBars * rightTargetPct;

  const leftDisplayVal = easedBars * card.left_value;
  const rightDisplayVal = easedBars * card.right_value;

  const { leftIsWinner, rightIsWinner } = evaluateWinner(card);

  const cardBg = isDarkTheme ? 'rgba(15, 23, 42, 0.94)' : '#FFFFFF';
  const trackBg = isDarkTheme ? 'rgba(255, 255, 255, 0.08)' : '#E2E8F0';
  const textColor = isDarkTheme ? '#F8FAFC' : '#0F172A';
  const mutedBar = isDarkTheme ? '#475569' : '#94A3B8';

  return (
    <div
      style={{
        position: 'absolute',
        left: '50%',
        top: '46%',
        width: '88%',
        background: cardBg,
        borderRadius: '28px',
        border: `3px solid ${accentHex}`,
        padding: '44px 42px',
        boxShadow: isDarkTheme
          ? `0 20px 60px rgba(0,0,0,0.65), 0 0 40px ${accentHex}38`
          : '0 24px 60px rgba(15, 23, 42, 0.14)',
        opacity,
        transform: `translate(-50%, calc(-50% + ${translateY}px)) scale(${interpolate(enter, [0, 1], [0.92, 1])})`,
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: '14px',
        }}
      >
        <span
          style={{
            fontSize: '22px',
            fontWeight: 700,
            color: isDarkTheme ? '#94A3B8' : '#64748B',
            letterSpacing: '1.5px',
            textTransform: 'uppercase',
          }}
        >
          Test {index + 1} of {total}
        </span>
        <span
          style={{
            fontSize: '22px',
            fontWeight: 800,
            color: accentHex,
            textTransform: 'uppercase',
          }}
        >
          {card.unit}
        </span>
      </div>

      <div
        style={{
          fontSize: '38px',
          fontWeight: 900,
          color: textColor,
          marginBottom: '36px',
          lineHeight: 1.2,
          textTransform: 'uppercase',
        }}
      >
        {card.label}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '30px' }}>
        {[
          {
            label: card.left_label,
            displayValue: leftDisplayVal,
            widthPct: leftWidthPct,
            isWinner: leftIsWinner,
          },
          {
            label: card.right_label,
            displayValue: rightDisplayVal,
            widthPct: rightWidthPct,
            isWinner: rightIsWinner,
          },
        ].map((side, idx) => (
          <div key={idx} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                <span style={{ fontSize: '32px', fontWeight: 800, color: textColor }}>
                  {side.label}
                </span>
                {side.isWinner && badgePop > 0.02 && (
                  <span
                    style={{
                      display: 'inline-block',
                      padding: '5px 15px',
                      borderRadius: '999px',
                      background: accentHex,
                      color: '#FFFFFF',
                      fontSize: '20px',
                      fontWeight: 900,
                      letterSpacing: '1px',
                      opacity: Math.min(1, badgePop * 1.4),
                      transform: `scale(${interpolate(badgePop, [0, 1], [1.65, 1])})`,
                      boxShadow: `0 4px 16px ${accentHex}88`,
                    }}
                  >
                    WINNER
                  </span>
                )}
              </div>
              <span
                style={{
                  fontSize: '34px',
                  fontWeight: 900,
                  color: side.isWinner && badgePop > 0.5 ? accentHex : textColor,
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {formatValue(side.displayValue, card.unit)}
              </span>
            </div>

            <div
              style={{
                position: 'relative',
                width: '100%',
                height: '64px',
                background: trackBg,
                borderRadius: '16px',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  position: 'relative',
                  width: `${side.widthPct}%`,
                  height: '100%',
                  background: side.isWinner
                    ? `linear-gradient(90deg, ${accentHex}, #60A5FA)`
                    : mutedBar,
                  borderRadius: '16px',
                  overflow: 'hidden',
                }}
              >
                {side.isWinner && (
                  <div
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: `${shimmerX}%`,
                      width: '30%',
                      height: '100%',
                      background:
                        'linear-gradient(90deg, transparent, rgba(255,255,255,0.35), transparent)',
                      transform: 'skewX(-20deg)',
                    }}
                  />
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function FinalScorecard({
  cards,
  localFrame,
  fps,
  accentHex,
  isDarkTheme,
}: {
  cards: VisualCard[];
  localFrame: number;
  fps: number;
  accentHex: string;
  isDarkTheme: boolean;
}) {
  if (cards.length === 0) return null;

  const enter = spring({
    frame: localFrame,
    fps,
    config: { stiffness: 150, damping: 18 },
  });

  const scoreProgress = interpolate(localFrame, [4, Math.round(fps * 0.8)], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const ctaPulse = 1 + Math.sin((localFrame / fps) * 4.5) * 0.025;

  const leftName = cards[0].left_label;
  const rightName = cards[0].right_label;

  let leftScore = 0;
  let rightScore = 0;
  for (const c of cards) {
    const { leftIsWinner, rightIsWinner } = evaluateWinner(c);
    if (leftIsWinner) leftScore++;
    if (rightIsWinner) rightScore++;
  }

  const shownLeft = Math.round(leftScore * scoreProgress);
  const shownRight = Math.round(rightScore * scoreProgress);

  const overallWinner =
    leftScore > rightScore ? leftName : rightScore > leftScore ? rightName : 'TIE';

  const cardBg = isDarkTheme ? 'rgba(15, 23, 42, 0.96)' : '#FFFFFF';
  const textColor = isDarkTheme ? '#F8FAFC' : '#0F172A';
  const subText = isDarkTheme ? '#94A3B8' : '#475569';

  return (
    <div
      style={{
        position: 'absolute',
        left: '50%',
        top: '46%',
        width: '88%',
        background: cardBg,
        borderRadius: '28px',
        border: `3px solid ${accentHex}`,
        padding: '48px 42px',
        textAlign: 'center',
        boxShadow: isDarkTheme
          ? `0 20px 60px rgba(0,0,0,0.65), 0 0 44px ${accentHex}44`
          : '0 24px 60px rgba(15, 23, 42, 0.14)',
        opacity: Math.min(1, enter * 1.4),
        transform: `translate(-50%, calc(-50% + ${interpolate(enter, [0, 1], [65, 0])}px)) scale(${interpolate(enter, [0, 1], [0.92, 1])})`,
      }}
    >
      <div
        style={{
          fontSize: '24px',
          fontWeight: 800,
          color: accentHex,
          letterSpacing: '2px',
          textTransform: 'uppercase',
          marginBottom: '12px',
        }}
      >
        Final Verdict
      </div>

      <div
        style={{
          fontSize: '52px',
          fontWeight: 900,
          color: textColor,
          marginBottom: '28px',
        }}
      >
        {overallWinner === 'TIE' ? 'Even Matchup' : `${overallWinner} Wins`}
      </div>

      <div
        style={{
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          gap: '36px',
          marginBottom: '34px',
        }}
      >
        <div>
          <div style={{ fontSize: '28px', fontWeight: 700, color: subText }}>{leftName}</div>
          <div
            style={{
              fontSize: '68px',
              fontWeight: 900,
              color: leftScore >= rightScore ? accentHex : textColor,
            }}
          >
            {shownLeft}
          </div>
        </div>
        <div style={{ fontSize: '42px', fontWeight: 800, color: subText }}>–</div>
        <div>
          <div style={{ fontSize: '28px', fontWeight: 700, color: subText }}>{rightName}</div>
          <div
            style={{
              fontSize: '68px',
              fontWeight: 900,
              color: rightScore >= leftScore ? accentHex : textColor,
            }}
          >
            {shownRight}
          </div>
        </div>
      </div>

      <div
        style={{
          padding: '18px 28px',
          borderRadius: '16px',
          background: accentHex,
          color: '#FFFFFF',
          fontSize: '28px',
          fontWeight: 800,
          transform: `scale(${ctaPulse})`,
          boxShadow: `0 10px 28px ${accentHex}55`,
        }}
      >
        Follow @metricrun for daily AI benchmarks
      </div>
    </div>
  );
}

function KineticCaptions({
  words,
  currentTime,
  accentHex,
  isDarkTheme,
}: {
  words: WordTimestamp[];
  currentTime: number;
  accentHex: string;
  isDarkTheme: boolean;
}) {
  if (words.length === 0) return null;

  let activeWordIndex = words.findIndex(
    (w) => currentTime >= w.startSec && currentTime <= w.endSec
  );

  if (activeWordIndex === -1) {
    for (let i = words.length - 1; i >= 0; i--) {
      if (currentTime > words[i].endSec) {
        activeWordIndex = i;
        break;
      }
    }
    if (activeWordIndex === -1) activeWordIndex = 0;
  }

  const windowSize = 4;
  const chunkIndex = Math.floor(activeWordIndex / windowSize);
  const startIdx = chunkIndex * windowSize;
  const endIdx = Math.min(words.length, startIdx + windowSize);
  const visibleWords = words.slice(startIdx, endIdx);

  const pillBg = isDarkTheme ? 'rgba(15, 23, 42, 0.90)' : 'rgba(255, 255, 255, 0.95)';
  const baseText = isDarkTheme ? '#F8FAFC' : '#0F172A';

  return (
    <div
      style={{
        position: 'absolute',
        bottom: '220px',
        left: '50%',
        transform: 'translateX(-50%)',
        width: '90%',
        textAlign: 'center',
        pointerEvents: 'none',
        zIndex: 10,
      }}
    >
      <div
        style={{
          display: 'inline-flex',
          flexWrap: 'wrap',
          justifyContent: 'center',
          alignItems: 'center',
          rowGap: '10px',
          columnGap: '20px',
          padding: '18px 32px',
          borderRadius: '22px',
          background: pillBg,
          boxShadow: '0 12px 32px rgba(0,0,0,0.25)',
        }}
      >
        {visibleWords.map((wordData, idx) => {
          const globalIdx = startIdx + idx;
          const isSpeakingNow =
            currentTime >= wordData.startSec && currentTime <= wordData.endSec;
          const isPast = globalIdx <= activeWordIndex;

          return (
            <span
              key={globalIdx}
              style={{
                display: 'inline-block',
                fontSize: '52px',
                fontWeight: isSpeakingNow ? 900 : 700,
                color: isSpeakingNow ? accentHex : isPast ? baseText : `${baseText}66`,
                transform: isSpeakingNow ? 'scale(1.10)' : 'scale(1)',
                transformOrigin: 'center bottom',
                lineHeight: 1.25,
                whiteSpace: 'nowrap',
              }}
            >
              {wordData.word}
            </span>
          );
        })}
      </div>
    </div>
  );
}

export function TechShort({
  bgTheme,
  accentHex,
  audioPath,
  sfx,
  durationInFrames,
  visualCards,
  wordTimestamps,
  fps,
}: TechShortProps) {
  useVideoConfig();
  const frame = useCurrentFrame();
  const currentTime = frame / fps;
  const isDarkTheme = bgTheme !== 'editorial_light';

  const { hookEndFrame, cardWindows, verdictStartFrame } = useMemo(
    () => computeSectionTimeline(visualCards, wordTimestamps, durationInFrames, fps),
    [visualCards, wordTimestamps, durationInFrames, fps]
  );

  const leftName = visualCards[0]?.left_label || '';
  const rightName = visualCards[0]?.right_label || '';
  const bedChunkFrames = fps * 4;
  const bedLoops = Math.ceil(durationInFrames / bedChunkFrames);

  return (
    <AbsoluteFill style={{ background: isDarkTheme ? '#090D16' : '#F8FAFC' }}>
      <DynamicBackground
        theme={bgTheme}
        accentHex={accentHex}
        durationInFrames={durationInFrames}
        fps={fps}
      />

      {/* Primary Narration Audio */}
      {audioPath ? <Audio src={audioPath} volume={1} /> : null}

      {/* Subtle Ambient Background Bed */}
      {sfx?.bed
        ? Array.from({ length: bedLoops }).map((_, i) => (
            <Sequence
              key={`bed-${i}`}
              from={i * bedChunkFrames}
              durationInFrames={Math.min(bedChunkFrames, durationInFrames - i * bedChunkFrames)}
            >
              <Audio src={sfx.bed} volume={0.14} />
            </Sequence>
          ))
        : null}

      {/* Opening Whoosh SFX */}
      {sfx?.whoosh ? (
        <Sequence from={0} durationInFrames={15}>
          <Audio src={sfx.whoosh} volume={0.32} />
        </Sequence>
      ) : null}

      <TopHeader
        leftName={leftName}
        rightName={rightName}
        accentHex={accentHex}
        isDarkTheme={isDarkTheme}
      />

      {/* Intro Hook Card (0:00 until first metric starts) */}
      {hookEndFrame > 0 && (
        <Sequence from={0} durationInFrames={hookEndFrame}>
          <HookIntroCard
            leftName={leftName}
            rightName={rightName}
            cardCount={visualCards.length}
            localFrame={frame}
            durationFrames={hookEndFrame}
            fps={fps}
            accentHex={accentHex}
            isDarkTheme={isDarkTheme}
          />
        </Sequence>
      )}

      {/* Speech-Synced Comparison Cards + Transition Whoosh & Winner Pop SFX */}
      {visualCards.map((card, cardIndex) => {
        const win = cardWindows[cardIndex];
        if (!win) return null;
        const duration = win.endFrame - win.startFrame;
        const popDelay = Math.round(fps * 1.05);

        return (
          <React.Fragment key={card.id || cardIndex}>
            {sfx?.whoosh ? (
              <Sequence from={win.startFrame} durationInFrames={Math.min(15, duration)}>
                <Audio src={sfx.whoosh} volume={0.35} />
              </Sequence>
            ) : null}

            {sfx?.pop && duration > popDelay + 10 ? (
              <Sequence from={win.startFrame + popDelay} durationInFrames={15}>
                <Audio src={sfx.pop} volume={0.42} />
              </Sequence>
            ) : null}

            <Sequence from={win.startFrame} durationInFrames={duration}>
              <ComparisonCard
                card={card}
                index={cardIndex}
                total={visualCards.length}
                localFrame={frame - win.startFrame}
                durationFrames={duration}
                fps={fps}
                accentHex={accentHex}
                isDarkTheme={isDarkTheme}
              />
            </Sequence>
          </React.Fragment>
        );
      })}

      {/* Final Verdict Scorecard + Impact SFX */}
      {verdictStartFrame < durationInFrames && (
        <>
          {sfx?.verdict ? (
            <Sequence
              from={verdictStartFrame}
              durationInFrames={Math.min(30, durationInFrames - verdictStartFrame)}
            >
              <Audio src={sfx.verdict} volume={0.45} />
            </Sequence>
          ) : null}

          <Sequence
            from={verdictStartFrame}
            durationInFrames={durationInFrames - verdictStartFrame}
          >
            <FinalScorecard
              cards={visualCards}
              localFrame={frame - verdictStartFrame}
              fps={fps}
              accentHex={accentHex}
              isDarkTheme={isDarkTheme}
            />
          </Sequence>
        </>
      )}

      <KineticCaptions
        words={wordTimestamps}
        currentTime={currentTime}
        accentHex={accentHex}
        isDarkTheme={isDarkTheme}
      />

      <div
        style={{
          position: 'absolute',
          bottom: '70px',
          left: '50%',
          transform: 'translateX(-50%)',
          fontSize: '26px',
          fontWeight: 800,
          color: isDarkTheme ? '#94A3B8' : '#475569',
          letterSpacing: '1px',
          zIndex: 5,
        }}
      >
        @metricrun
      </div>
    </AbsoluteFill>
  );
}