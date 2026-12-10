/**
 * 00GameDevs vendor 模組型別宣告（不改動 src/vfx/lib/** 原碼，集中於此提供嚴格型別）。
 * TypeScript 對相對路徑 JS 檔僅支援含萬用字元 (*) 的 pattern ambient module 宣告。
 */
declare module './lib/presets/*' {
  import type { VfxHandle, VfxOptions } from './types';
  export const defaultOptions: Readonly<VfxOptions>;
  export default function createVFX(options?: Partial<VfxOptions>): VfxHandle;
}

declare module './lib/standalone/flame-magic-bolt*' {
  import type { Group, Vector3 } from 'three';
  import type { VfxHandle, VfxOptions } from './types';

  export interface SoulFireballLaunchOptions {
    speed?: number;
    maxRange?: number;
    castDuration?: number;
    impactDuration?: number;
    arcHeight?: number;
    groundY?: number;
    onImpact?: ((pos: Vector3) => void) | null;
    onComplete?: (() => void) | null;
  }

  export class HyperdimensionalSoulFireballVFX {
    readonly group: Group;
    state: 'idle' | 'cast' | 'flying' | 'impact' | 'done';
    progress: number;
    duration: number;
    /** 起手次元裂隙環（L05）群組；齊射彈用嚟收埋起手漩渦 */
    readonly _l05Group: Group;
    constructor(options?: { duration?: number; seed?: number; groundY?: number });
    launch(origin: Vector3, direction: Vector3, opts?: SoulFireballLaunchOptions): this;
    step(dt: number, cameraPos?: Vector3): string;
    setProgress(progress: number, cameraPos?: Vector3): void;
    setCameraPosition(localCameraPos: Vector3): void;
    getProjectilePosition(out?: Vector3): Vector3;
    triggerImpact(hitPoint?: Vector3): void;
    cancel(): void;
    reset(startPos?: Vector3, impactPos?: Vector3): void;
    dispose(): void;
  }

  export const defaultOptions: Readonly<VfxOptions>;
  export default function createVFX(options?: Partial<VfxOptions>): VfxHandle;
}

declare module './lib/standalone/impact-frame*' {
  import type { Camera, Object3D, Scene, Texture, WebGLRenderer, WebGLRenderTarget } from 'three';

  export interface ImpactFrameSequenceItem {
    pose: 'silhouette' | 'tear' | 'burst' | 'cut' | 'echo' | 'clean' | 'release' | 'detonate' | 'shock';
    mode: 'monochrome' | 'inverted' | 'original';
    durationMs: number;
    intensity: number;
  }

  export interface ImpactFrameOptions {
    threshold?: number;
    softness?: number;
    strokeLength?: number;
    inkDensity?: number;
    backgroundSuppression?: number;
    starSize?: number;
    starStrength?: number;
    sequence?: readonly ImpactFrameSequenceItem[];
  }

  type Rgb3 = readonly [number, number, number];
  /** 漫畫路線一格嘅樣（線性 HDR，喺 ToneMapping 之前） */
  export interface MangaLook {
    /** 底色；posterize > 0 時按場景三級亮度由 paper 漸變到 paper2 */
    readonly paper: Rgb3;
    readonly paper2?: Rgb3;
    readonly posterize?: number;
    /** 墨色：主體剪影、場景暗位、場景線稿都用呢隻色 */
    readonly ink: Rgb3;
    readonly inkFill?: number;
    readonly inkThreshold?: number;
    readonly line?: number;
    readonly silhouette?: number;
    /** 兩組由命中點射出嘅速度線 */
    readonly rayA?: Rgb3;
    readonly rayADensity?: number;
    readonly rayB?: Rgb3;
    readonly rayBDensity?: number;
    readonly rayInner?: number;
    readonly rayThick?: number;
    /** 鋸齒星爆、細圓圈（半徑以畫面短邊為 1） */
    readonly burst?: Rgb3;
    readonly burstRadius?: number;
    readonly ring?: Rgb3;
    readonly ringRadius?: number;
    /** 斜向排線 */
    readonly streak?: Rgb3;
    readonly streaks?: number;
    readonly seed?: number;
  }

  export interface RawImpactFramePass {
    enabled: boolean;
    needsSwap: boolean;
    renderToScreen: boolean;
    clear: boolean;
    readonly active: boolean;
    readonly elapsed: number;
    readonly duration: number;
    trigger(center?: { x: number; y: number }, direction?: { x: number; y: number }): void;
    setCenter(center: { x: number; y: number }): void;
    setDirection(direction: { x: number; y: number } | null): void;
    setSubjects(scene: Scene, camera: Camera, subjects: readonly Object3D[]): void;
    setSubjectMask(texture: Texture | null): void;
    /** 本專案追加：當前幀上色（bw 0→dark、1→light；線性 RGB） */
    setPalette(
      dark: readonly [number, number, number],
      light: readonly [number, number, number],
      sceneKeep?: number,
      streaks?: number,
      bwGain?: number,
    ): void;
    /** 本專案追加：漫畫路線（null = 返 vendor pose 路線） */
    setManga(look: MangaLook | null): void;
    update(dt: number): void;
    reset(): void;
    setOptions(options: Partial<ImpactFrameOptions>): void;
    setSize(width: number, height: number): void;
    render(
      renderer: WebGLRenderer,
      writeBuffer: WebGLRenderTarget | null,
      readBuffer: WebGLRenderTarget | null,
      deltaTime?: number,
      maskActive?: boolean,
    ): void;
    dispose(): void;
  }

  export const defaultOptions: Readonly<ImpactFrameOptions>;
  export default function createImpactFramePass(options?: Partial<ImpactFrameOptions>): RawImpactFramePass;
}

declare module './lib/standalone/*' {
  import type { VfxHandle, VfxOptions } from './types';
  export const defaultOptions: Readonly<VfxOptions>;
  export default function createVFX(options?: Partial<VfxOptions>): VfxHandle;
}
