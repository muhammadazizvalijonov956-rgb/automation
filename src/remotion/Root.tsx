import React from 'react';
import { Composition, registerRoot } from 'remotion';
import { TechShort } from './TechShort.js';

export interface TechShortProps {
  bgTheme: 'cyber_grid' | 'benchmark_arena' | 'terminal_matrix' | 'neural_mesh' | 'editorial_light';
  accentHex: string;
  audioPath: string;
  sfx?: {
    whoosh: string;
    pop: string;
    verdict: string;
    bed: string;
  };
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
}

const defaultProps: TechShortProps = {
  bgTheme: 'editorial_light',
  accentHex: '#2563EB',
  audioPath: '',
  sfx: {
    whoosh: '',
    pop: '',
    verdict: '',
    bed: '',
  },
  durationInFrames: 900,
  visualCards: [],
  wordTimestamps: [],
  fps: 30,
};

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="TechShort"
      component={TechShort as React.FC<any>}
      width={1080}
      height={1920}
      fps={30}
      durationInFrames={900}
      defaultProps={defaultProps}
      calculateMetadata={({ props }) => {
        const typedProps = props as Partial<TechShortProps>;
        return {
          durationInFrames:
            typedProps.durationInFrames && typedProps.durationInFrames > 0
              ? typedProps.durationInFrames
              : 900,
          fps:
            typedProps.fps && typedProps.fps > 0
              ? typedProps.fps
              : 30,
        };
      }}
    />
  );
};

registerRoot(RemotionRoot);