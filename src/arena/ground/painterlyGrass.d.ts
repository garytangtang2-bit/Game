declare module '*/vfx/lib/presets/painterly-grass.js' {
  import type { Group } from 'three';

  export interface PainterlyGrassOptions {
    speed?: number;
    detail?: number;
    color?: string;
    size?: number;
    density?: number;
    seed?: number;
  }

  export interface PainterlyGrassInstance {
    readonly group: Group;
    readonly phase: string;
    readonly finished: boolean;
    update: (deltaSeconds: number) => void;
    setOptions: (opts: PainterlyGrassOptions) => void;
    reset: () => void;
    stop: () => void;
    dispose: () => void;
  }

  export const defaultOptions: Required<Omit<PainterlyGrassOptions, 'seed'>>;
  export default function createPainterlyGrass(
    options?: PainterlyGrassOptions,
  ): PainterlyGrassInstance;
}
