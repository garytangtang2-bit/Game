import { Vector3 } from 'three';
import { CAST_CLIP_SPECS, type CastEmitterKind, type CastKind } from '../character/AnimConfig';
import type { MageAvatar } from './MageAvatar';

export const DEBUG_CAST_KINDS: readonly CastKind[] = [
  'basic1', 'basic2', 'basic3', 'fire', 'ice', 'lightning', 'wind', 'earth', 'ultimate',
];

export interface CastPoseCheckEntry {
  readonly kind: CastKind;
  readonly clipName: string;
  readonly emitter: CastEmitterKind;
  readonly releaseSec: number;
  readonly durationSec: number;
  readonly distanceM: number;
  readonly passed: boolean;
  readonly emitterPos: { x: number; y: number; z: number };
  readonly spawnPos: { x: number; y: number; z: number };
}

export interface CastPosesDebugReport {
  readonly passed: boolean;
  readonly thresholdM: number;
  readonly maxDistanceM: number;
  readonly standingHeightM: number;
  readonly headHeightM: number;
  readonly headToBodyRatio: number;
  readonly poses: readonly CastPoseCheckEntry[];
}

/**
 * 除錯施法動作與發射點對齊檢驗（window.__game.debugCastPoses）：
 * 依序將主角定格至全部 9 招專屬施法動作的出手幀，量測杖頭或掌心與實際發射點的距離（目標 < 0.15 m），
 * 同時回報寫實身形身高與頭身比。
 */
export function runDebugCastPoses(
  avatar: MageAvatar,
  resolveSpawnOrigin: (kind: CastKind, out: Vector3) => Vector3,
  thresholdM = 0.15,
): CastPosesDebugReport {
  const poses: CastPoseCheckEntry[] = [];
  const emitterPos = new Vector3();
  const spawnPos = new Vector3();
  let maxDist = 0;

  for (const kind of DEBUG_CAST_KINDS) {
    const sample = avatar.sampleCastPoseAtRelease(kind, emitterPos);
    resolveSpawnOrigin(kind, spawnPos);
    const dist = emitterPos.distanceTo(spawnPos);
    if (dist > maxDist) maxDist = dist;
    poses.push({
      kind,
      clipName: CAST_CLIP_SPECS[kind].clipName,
      emitter: sample.emitter,
      releaseSec: sample.releaseSec,
      durationSec: sample.durationSec,
      distanceM: Number(dist.toFixed(4)),
      passed: dist < thresholdM,
      emitterPos: {
        x: Number(emitterPos.x.toFixed(3)),
        y: Number(emitterPos.y.toFixed(3)),
        z: Number(emitterPos.z.toFixed(3)),
      },
      spawnPos: {
        x: Number(spawnPos.x.toFixed(3)),
        y: Number(spawnPos.y.toFixed(3)),
        z: Number(spawnPos.z.toFixed(3)),
      },
    });
  }

  // 檢驗完畢恢復待機姿勢
  avatar.reset();

  const prop = avatar.getProportionStats();
  const report: CastPosesDebugReport = {
    passed: poses.every((p) => p.passed),
    thresholdM,
    maxDistanceM: Number(maxDist.toFixed(4)),
    standingHeightM: prop?.standingHeightM ?? 1.75,
    headHeightM: prop?.headHeightM ?? 0.27,
    headToBodyRatio: prop?.headToBodyRatio ?? 6.5,
    poses,
  };
  console.log(
    `[debugCastPoses] ${report.passed ? 'PASS' : 'FAIL'} | maxDist=${report.maxDistanceM}m (<${thresholdM}m) | 身高=${report.standingHeightM}m | 頭身比=${report.headToBodyRatio}`,
    report,
  );
  return report;
}
