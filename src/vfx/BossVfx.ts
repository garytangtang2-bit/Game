import { Vector3, type Camera, type Scene, type WebGLRenderer } from 'three';
import type { VfxHandle, VfxId } from './types';
import type { PrewarmBatch, VfxManager } from './VfxManager';
import { SimpleBossBeam } from './SimpleBossBeam';
import { BossEnergyOrbs } from './BossEnergyOrbs';

/** 全部 Boss 專用特效 ID（預警＋攻擊＋狂暴＋登場＋死亡） */
export const BOSS_VFX_IDS: readonly VfxId[] = [
  'standalone/spell-indicator-circle',
  'standalone/spell-indicator-sector',
  'standalone/spell-indicator-rectangle',
  'presets/magma-fissure',
  'standalone/hellfire-pillar',
  'standalone/thousand-slashes',
  'standalone/dark-gravity-sphere',
  'standalone/dark-annihilation-beam',
  'standalone/dark-lightning',
  'standalone/dark-pillar-burst',
  'standalone/colorful-big-explosion',
];

/**
 * 每個 Boss 特效的深度預熱時間點（涵蓋成形、蓄力、撞擊爆點、持續與收尾換材階段），
 * 確保如 hellfire-pillar 延遲建構、colorful-big-explosion 雲團換材等路徑於載入期全部編譯完畢。
 */
const BOSS_PREWARM_SAMPLES: Readonly<Partial<Record<VfxId, readonly number[]>>> = {
  'standalone/spell-indicator-circle': [0.25, 0.85],
  'standalone/spell-indicator-sector': [0.25, 0.85],
  'standalone/spell-indicator-rectangle': [0.25, 0.85],
  'presets/magma-fissure': [0.08, 0.35, 0.95],
  'standalone/hellfire-pillar': [0.15, 0.75, 1.55, 2.55, 3.65],
  'standalone/thousand-slashes': [0.08, 0.45, 1.15, 2.05],
  'standalone/dark-gravity-sphere': [0.45, 2.1, 4.12, 4.95],
  'standalone/dark-annihilation-beam': [0.45, 1.85, 2.22, 4.2, 6.45],
  'standalone/dark-lightning': [0.35, 1.58, 3.55],
  'standalone/dark-pillar-burst': [0.55, 1.35, 3.8, 12.5],
  'standalone/colorful-big-explosion': [0.15, 0.38, 0.85, 1.75],
};

/**
 * Boss 特效的關鍵時間點（視覺秒數，speed=1；speed≠1 時除以 speed）。
 * Boss 任務應在這些時刻結算傷害，畫面同判定才會對齊。
 */
export const BOSS_VFX_TIMING = {
  /** dark-gravity-sphere 落地撞擊 */
  rockThrowImpact: 4.07,
  rockThrowDuration: 5.5,
  /** dark-annihilation-beam：0–2.0 蓄力，2.16–2.18 擊中地面，持續到 6.0，7.0 收完 */
  coreBeamImpact: 2.16,
  coreBeamSustainEnd: 6.0,
  coreBeamDuration: 7.0,
  /** dark-lightning 落雷 */
  enrageImpact: 1.52,
  enrageDuration: 4.85,
  /** dark-pillar-burst 全長（可用 speed 加快） */
  riseDuration: 17.84,
  /** colorful-big-explosion 爆點 */
  deathImpact: 0.31,
  deathDuration: 2.65,
  /** hellfire-pillar 全長（火柱沿本地 +Z 前進） */
  smashPillarDuration: 4.2,
} as const;

const TELEGRAPH_RED = '#ff303e';

/** 只取水平方向；長度為零時退回 +X */
function flatDir(direction: Vector3): Vector3 {
  const flat = new Vector3(direction.x, 0, direction.z);
  if (flat.lengthSq() < 1e-6) flat.set(1, 0, 0);
  return flat.normalize();
}

/**
 * Boss 特效門面（Facade）：Boss 任務只呼叫語意函式，不直接接觸特效 ID。
 * Boss 一系：岩石、熔岩、暗紫重力、暗紅光束；與玩家元素魔法完全不共用任何特效 ID。
 * 所有位置皆為世界座標、放在地面（特效本地 y=0 為地面）。
 */
export class BossVfx {
  /** 自製簡單核心光束（I3，取代 dark-annihilation-beam） */
  readonly beam = new SimpleBossBeam();
  /** G14：胸口射出嘅慢速熔岩能量球（取代光束發射段，蓄力瞄準線保留） */
  readonly orbs = new BossEnergyOrbs();

  constructor(private readonly vfx: VfxManager) {
    this.vfx.group.add(this.beam.group, this.orbs.group);
  }

  /**
   * 載入期深度預熱全部 Boss 特效（預警圈＋4 招攻擊＋狂暴＋登場＋死亡）：
   * 透過 VfxManager.prewarmIds 於多階段時間點＋全子網格強制可見下完成著色器編譯與 GPU PSO 連結。
   */
  /** Boss 特效預熱批次（交俾 VfxManager.prewarmBatches 同玩家特效一齊平行編譯） */
  get prewarmBatch(): PrewarmBatch {
    return { ids: BOSS_VFX_IDS, overrideTimes: BOSS_PREWARM_SAMPLES };
  }

  async prewarm(renderer: WebGLRenderer, camera: Camera, scene: Scene): Promise<void> {
    await this.vfx.prewarmIds(BOSS_VFX_IDS, renderer, camera, scene, BOSS_PREWARM_SAMPLES);
    this.beam.prewarm(renderer, camera, scene);
  }

  /**
   * 圓形預警（size＝半徑，單位米）。progressMode:'manual'：Boss 每幀呼叫 handle.setProgress(0..1)，
   * 到 1 時邊緣閃一下自動收；取消用 handle.stop()。finished 只代表消失，不代表出招。
   */
  telegraphCircle(center: Vector3, radius: number, color = TELEGRAPH_RED): VfxHandle {
    return this.vfx.spawn('standalone/spell-indicator-circle', {
      position: center, size: radius, color, progressMode: 'manual',
    });
  }

  /** 扇形預警（apex＝扇心，direction＝扇形中線，本地 +X 對準） */
  telegraphSector(
    apex: Vector3, direction: Vector3, radius: number, angleDeg: number, color = TELEGRAPH_RED,
  ): VfxHandle {
    return this.vfx.spawn('standalone/spell-indicator-sector', {
      position: apex, direction: flatDir(direction), size: radius, angleDeg, color, progressMode: 'manual',
    });
  }

  /** 長方形預警（center＝中心，direction＝長邊方向，本地 +X 對準；length/width 為全長全寬） */
  telegraphRectangle(
    center: Vector3,
    direction: Vector3,
    length: number,
    width: number,
    fillMode: 'forward' | 'center-out' = 'forward',
    color = TELEGRAPH_RED,
  ): VfxHandle {
    return this.vfx.spawn('standalone/spell-indicator-rectangle', {
      position: center, direction: flatDir(direction), length, width, fillMode, color, progressMode: 'manual',
    });
  }

  /**
   * 重拳砸地：熔岩地裂（magma-fissure）＋細型獄炎火柱（hellfire-pillar）沿 Boss 前方推出。
   * hellfire-pillar 在 size=1 時沿本地 Z 走 ±13.8 m，故預設 size 0.4（約 ±5.5 m）。
   */
  smash(
    position: Vector3, forward: Vector3, size = 1.4, pillarSize = 0.4,
  ): { fissure: VfxHandle; pillar: VfxHandle } {
    // Gary 2026-12-10（I3）：Boss 招式極度簡化——唔再沿前方推出獄炎火柱（火牆遮晒主角），
    // 只留熔岩地裂＋一圈塵土衝擊波；forward／pillarSize 保留參數方便日後調返
    void forward; void pillarSize;
    const fissure = this.vfx.spawn('presets/magma-fissure', { position, size, color: '#ff6a2b' });
    const pillar = this.impactBurst(position, size * 4.2);
    return { fissure, pillar };
  }

  /** 手臂橫掃：一瞬千斬（thousand-slashes）以 Boss 前方地面為中心，本地 +X 對準掃擊方向 */
  sweep(center: Vector3, direction: Vector3, size = 1.6, durationSec = 1.4): VfxHandle {
    return this.vfx.spawn('standalone/thousand-slashes', {
      position: center, direction: flatDir(direction), size, duration: durationSec, color: '#ff5514',
    });
  }

  /**
   * 投石：暗黑重力球（dark-gravity-sphere）砸落目標點。
   * 視覺撞擊在 BOSS_VFX_TIMING.rockThrowImpact / speed 秒；可用 startTime 跳過前段縮短預兆。
   */
  rockThrow(target: Vector3, size = 1.0, speed = 1.0, startTime = 0): VfxHandle {
    return this.vfx.spawn('standalone/dark-gravity-sphere', { position: target, size, speed, startTime });
  }

  /**
   * 核心光束：黑暗死滅光（dark-annihilation-beam）。emitter＝胸口核心、target＝地面落點（世界座標）。
   * 掃射時每幀呼叫 handle.setAim(世界座標)；提早收招呼叫 handle.stop()。
   */
  coreBeam(emitter: Vector3, target: Vector3, size = 1.0, beamDuration = 3.8, speed = 1.0): VfxHandle {
    return this.vfx.spawn('standalone/dark-annihilation-beam', {
      position: new Vector3(target.x, target.y, target.z),
      endpoints: [emitter, target],
      size,
      beamDuration,
      speed,
    });
  }

  /**
   * 簡單落地衝擊（I3）：一圈塵土色衝擊波，大細對齊傷害半徑（米），0.5 s 內散晒（唔加煙：落點近鏡頭會遮畫面）；
   * 取代以前粉紅重力球／獄炎火柱等全畫面特效，等玩家一眼睇到「邊度被打中」
   */
  impactBurst(position: Vector3, radius: number): VfxHandle {
    return this.vfx.spawn('presets/shockwave', { position, size: Math.min(1.4, radius * 0.2), color: '#ffb070' });
  }

  /** 狂暴：暗雷風暴（dark-lightning）落在 Boss 腳下 */
  enrage(position: Vector3, size = 1.6): VfxHandle {
    return this.vfx.spawn('standalone/dark-lightning', { position, size });
  }

  /** 破土登場：黑暗光柱爆發（dark-pillar-burst）；全長 17.84 s，預設 speed 1.6 縮短為約 11 s */
  rise(position: Vector3, size = 2.0, speed = 1.6): VfxHandle {
    return this.vfx.spawn('standalone/dark-pillar-burst', { position, size, speed });
  }

  /** 擊破死亡：全元素流星大爆（colorful-big-explosion） */
  death(position: Vector3, size = 2.0): VfxHandle {
    return this.vfx.spawn('standalone/colorful-big-explosion', { position, size });
  }
}
