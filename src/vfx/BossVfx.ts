import { Vector3 } from 'three';
import type { VfxHandle } from './types';
import type { VfxManager } from './VfxManager';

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
  constructor(private readonly vfx: VfxManager) {}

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
    const fissure = this.vfx.spawn('presets/magma-fissure', { position, size, color: '#ff6a2b' });
    const fwd = flatDir(forward);
    const pillarCenter = position.clone().addScaledVector(fwd, 13.8 * pillarSize);
    const pillar = this.vfx.spawn('standalone/hellfire-pillar', {
      position: pillarCenter, direction: fwd, size: pillarSize, speed: 1.2,
    });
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
