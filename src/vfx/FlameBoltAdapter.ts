import { Group, MathUtils, Vector3, type Camera, type Scene, type WebGLRenderer } from 'three';
import { HyperdimensionalSoulFireballVFX } from './lib/standalone/flame-magic-bolt.js';
import type { VfxHandle, VfxOptions, VfxPhase } from './types';

const ZERO = new Vector3(0, 0, 0);
const DEFAULT_DIR = new Vector3(0, 0, -1);

/**
 * 將 standalone/flame-magic-bolt 的 HyperdimensionalSoulFireballVFX 封裝為標準 VfxHandle，
 * 支援 setDirection(dir, speed) 直飛與 hit(worldPoint) 原地觸發星爆、火雲與焦痕。
 */
export function createFlameBoltHandle(initialOptions: Partial<VfxOptions> = {}): VfxHandle {
  const group = new Group();
  group.name = 'flame-magic-bolt';

  let size = MathUtils.clamp(initialOptions.size ?? 1, 0.25, 2);
  let speedMul = MathUtils.clamp(initialOptions.speed ?? 1, 0.25, 2);
  let travelSpeed = 24;
  let groundYWorld = 0;
  let elapsed = 0;
  let disposed = false;
  let launched = false;
  /** 齊射彈：收埋起手紫紅漩渦（法陣齊射已經有自己嘅法陣做起手，再疊 12 個漩渦會變一團團粉紅） */
  let hidePortal = false;

  const dir = DEFAULT_DIR.clone();
  const localCam = new Vector3(0, 3, 9.6);
  const localHit = new Vector3();

  const inner = new HyperdimensionalSoulFireballVFX({ duration: 3.4, seed: 20261121 });
  inner.group.scale.setScalar(size);
  group.add(inner.group);

  const launchInner = (): void => {
    const localGroundY = (groundYWorld - group.position.y) / Math.max(0.25, size);
    const localSpeed = Math.max(4, travelSpeed / Math.max(0.25, size));
    inner.launch(ZERO, dir, {
      speed: localSpeed,
      maxRange: Math.max(12, 420 / Math.max(0.25, size)),
      castDuration: 0,
      impactDuration: 0.72,
      arcHeight: 0,
      groundY: localGroundY,
    });
    launched = true;
    group.visible = true;
  };

  const getPhase = (): VfxPhase => {
    if (disposed || inner.state === 'done') return 'finished';
    if (inner.state === 'impact') return 'ending';
    if (inner.state === 'cast' || inner.state === 'idle') return 'starting';
    return 'active';
  };

  const handle: VfxHandle = {
    group,
    get phase(): VfxPhase { return getPhase(); },
    get finished(): boolean { return getPhase() === 'finished'; },
    get elapsed(): number { return elapsed; },
    get duration(): number { return 3.4; },

    setDirection(nextDir: Vector3, nextSpeed = 24): void {
      if (disposed || nextDir.lengthSq() < 1e-8) return;
      dir.copy(nextDir).normalize();
      travelSpeed = Math.max(1, nextSpeed);
      elapsed = 0;
      launchInner();
    },

    setCameraPosition(worldPos: Vector3): void {
      if (disposed) return;
      inner.group.updateWorldMatrix(true, false);
      inner.group.worldToLocal(localCam.copy(worldPos));
      inner.setCameraPosition(localCam);
    },

    hit(point?: Vector3): void {
      if (disposed || inner.state === 'impact' || inner.state === 'done') return;
      if (!launched) launchInner();
      if (point) {
        inner.group.updateWorldMatrix(true, false);
        inner.group.worldToLocal(localHit.copy(point));
        inner.triggerImpact(localHit);
      } else {
        inner.triggerImpact();
      }
    },

    update(dt: number): void {
      if (disposed || !Number.isFinite(dt) || dt <= 0) return;
      if (!launched) launchInner();
      if (inner.state === 'done') {
        group.visible = false;
        return;
      }
      elapsed += dt * speedMul;
      const nextState = inner.step(dt * speedMul, localCam);
      if (hidePortal) inner._l05Group.visible = false;
      if (nextState === 'done') group.visible = false;
    },

    reset(): void {
      if (disposed) return;
      elapsed = 0;
      launched = false;
      hidePortal = false;
      inner.cancel();
      group.visible = true;
    },

    stop(): void {
      if (disposed) return;
      if (inner.state === 'flying' || inner.state === 'cast') {
        inner.triggerImpact();
      } else {
        inner.cancel();
        group.visible = false;
      }
    },

    setOptions(o: Partial<VfxOptions>): void {
      if (disposed) return;
      if (o.size !== undefined && Number.isFinite(o.size)) {
        size = MathUtils.clamp(o.size, 0.25, 2);
        inner.group.scale.setScalar(size);
      }
      if (o.speed !== undefined && Number.isFinite(o.speed)) {
        speedMul = MathUtils.clamp(o.speed, 0.25, 2);
      }
    },

    prewarm(renderer: WebGLRenderer, camera: Camera, scene?: Scene): boolean {
      if (disposed) return false;
      const wasVisible = group.visible;
      const innerVis = inner.group.visible;
      group.visible = true;
      inner.group.visible = true;
      try {
        for (const p of [0.16, 0.42, 0.56, 0.78]) {
          inner.setProgress(p, localCam);
          renderer.compile(group, camera, scene);
        }
      } finally {
        inner.cancel();
        inner.group.visible = innerVis;
        group.visible = wasVisible;
      }
      return true;
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      inner.dispose();
      group.removeFromParent();
      group.clear();
    },
  };

  // 允許 VfxManager 在不擴張公開選項介面下同步地面高度
  group.userData['setGroundY'] = (y: number): void => { groundYWorld = y; };
  group.userData['hideLaunchPortal'] = (hide: boolean): void => {
    hidePortal = hide;
    if (hide) inner._l05Group.visible = false;
  };
  return handle;
}
