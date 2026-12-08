import type { QualityLevel } from '../../render/Quality';
import { SATELLITE_ISLANDS } from '../destruction/arenaBuildings';
import { DISTANT_ISLAND_CONFIGS } from '../distant/DistantIslandLayout';
import { islandEdgeRadius, sampleBaseIslandHeight } from '../islandGeo';
import type { BridgeWaterSpillSpec, WaterfallInstanceSpec } from './types';

interface MainCliffDef {
  readonly id: string;
  readonly label: string;
  readonly angle: number;
  readonly width: number;
  readonly height: number;
  readonly archOut: number;
  readonly minQuality: QualityLevel;
}

/**
 * 主浮空島 5 條崖邊瀑布（精準設於各建築與拱橋之間的乾淨崖唇，從島中心 (0, 1, 0) 望北／西北／東可見多條）：
 * 參考島內草坡高度使起點貼齊島頂崖唇（y ≈ +0.35..+0.85 m），雲海以上清晰可見長度達 9–12 m。
 */
const MAIN_CLIFF_WATERFALLS: readonly MainCliffDef[] = [
  { id: 'wf-main-nw', label: '主島西北崖瀑布', angle: -2.35, width: 3.5, height: 23.0, archOut: 3.8, minQuality: 'low' },
  { id: 'wf-main-ne', label: '主島東北崖瀑布', angle: -0.78, width: 3.6, height: 23.5, archOut: 3.8, minQuality: 'low' },
  { id: 'wf-main-n', label: '主島正北豁口巨瀑', angle: -1.58, width: 4.2, height: 24.0, archOut: 4.0, minQuality: 'low' },
  { id: 'wf-main-sw', label: '主島西南落日瀑', angle: 2.68, width: 3.1, height: 22.0, archOut: 3.6, minQuality: 'medium' },
  { id: 'wf-main-se', label: '主島東南崖瀑布', angle: 0.40, width: 3.1, height: 22.0, archOut: 3.6, minQuality: 'high' },
];

const QUALITY_ORDER: Readonly<Record<QualityLevel, number>> = { low: 0, medium: 1, high: 2 };

/** 生成主島、橋面水道、衛星島與遠景浮空島所有瀑布規格，並按畫質由低至高排序 */
export function buildWaterfallLayout(bridgeSpills: readonly BridgeWaterSpillSpec[]): {
  readonly specs: readonly WaterfallInstanceSpec[];
  readonly counts: Readonly<Record<QualityLevel, number>>;
} {
  const all: WaterfallInstanceSpec[] = [];
  let idx = 0;

  // 1) 主島懸崖 5 條瀑布（由島頂草坡崖唇流出，外拋越過上層懸崖岩簷後垂落雲海）
  for (const def of MAIN_CLIFF_WATERFALLS) {
    const r = islandEdgeRadius(def.angle);
    const ca = Math.cos(def.angle);
    const sa = Math.sin(def.angle);
    const ex = ca * (r - 1.55);
    const ez = sa * (r - 1.55);
    const inH = sampleBaseIslandHeight(ca * (r - 6.0), sa * (r - 6.0));
    const ey = Math.max(0.35, inH - 0.10);
    // 本地 +Z 經 rotationY(yaw) 指向 (sin(yaw), 0, cos(yaw))，故取 atan2(cos(a), sin(a))
    const yaw = Math.atan2(ca, sa);
    all.push({
      id: def.id,
      label: def.label,
      groupKind: 'main',
      x: ex,
      y: ey,
      z: ez,
      yaw,
      width: def.width,
      height: def.height,
      archOut: def.archOut,
      speed: 1.0 + (idx % 3) * 0.09,
      seed: 0.17 + idx * 0.29,
      bobPhase: 0,
      bobAmp: 0,
      minQuality: def.minQuality,
    });
    idx++;
  }

  // 2) 石拱水道橋面溢流細瀑布
  for (const sp of bridgeSpills) {
    all.push({
      id: sp.id,
      label: sp.label,
      groupKind: 'bridge',
      x: sp.x,
      y: sp.y,
      z: sp.z,
      yaw: sp.yaw,
      width: sp.width,
      height: sp.height,
      archOut: sp.archOut,
      speed: 1.18,
      seed: 0.41 + idx * 0.23,
      bobPhase: 0,
      bobAmp: 0,
      minQuality: sp.minQuality,
    });
    idx++;
  }

  // 3) 3 座衛星浮空島各 1–2 條瀑布（全部外推至 r = 0.96 * radius 淨空崖唇，絕不觸及島上塔樓與城牆）
  const satPrimaryAngles: readonly number[] = [0.92, 1.98, 2.28];
  const satSecondaryAngles: readonly number[] = [1.85, 1.12, 1.32];
  SATELLITE_ISLANDS.forEach((sat, si) => {
    const a1 = satPrimaryAngles[si] ?? 1.2;
    const rLip = sat.radius * 0.96;
    all.push({
      id: `wf-${sat.id}-a`,
      label: `衛星島 ${sat.id} 主瀑`,
      groupKind: 'satellite',
      x: sat.x + Math.cos(a1) * rLip,
      y: sat.topY + 0.05,
      z: sat.z + Math.sin(a1) * rLip,
      yaw: Math.atan2(Math.cos(a1), Math.sin(a1)),
      width: sat.waterfall.width,
      height: 22.0,
      archOut: 2.2,
      speed: 0.95 + si * 0.07,
      seed: 0.63 + idx * 0.19,
      bobPhase: 0,
      bobAmp: 0,
      minQuality: 'low',
    });
    idx++;
    const a2 = satSecondaryAngles[si] ?? (a1 + 0.95);
    all.push({
      id: `wf-${sat.id}-b`,
      label: `衛星島 ${sat.id} 副瀑`,
      groupKind: 'satellite',
      x: sat.x + Math.cos(a2) * rLip,
      y: sat.topY - 0.05,
      z: sat.z + Math.sin(a2) * rLip,
      yaw: Math.atan2(Math.cos(a2), Math.sin(a2)),
      width: 1.55,
      height: 20.0,
      archOut: 1.75,
      speed: 1.12,
      seed: 0.33 + idx * 0.27,
      bobPhase: 0,
      bobAmp: 0,
      minQuality: 'high',
    });
    idx++;
  });

  // 4) 遠景浮空島各 1–2 條細瀑布（一律置於 radius * 0.96 崖唇外緣且低於城基 y - 0.25，杜絕由城牆頂流落）
  for (const cfg of DISTANT_ISLAND_CONFIGS) {
    if (cfg.detail === 'low') continue;
    const wf = cfg.waterfall;
    const primaryAngle = wf ? Math.atan2(wf.offsetZ, wf.offsetX) : Math.atan2(-cfg.z, -cfg.x);
    const rLip = cfg.radius * 0.96;
    const px = cfg.x + Math.cos(primaryAngle) * rLip;
    const pz = cfg.z + Math.sin(primaryAngle) * rLip;
    const pyaw = Math.atan2(Math.cos(primaryAngle), Math.sin(primaryAngle));
    all.push({
      id: `wf-dist-${cfg.id}-a`,
      label: `遠島 ${cfg.id} 瀑布`,
      groupKind: 'distant',
      x: px,
      y: cfg.y - 0.25,
      z: pz,
      yaw: pyaw,
      width: wf ? wf.width : 2.2,
      height: wf ? Math.min(36, wf.height * 0.84) : 30,
      archOut: 2.2,
      speed: 0.88 + (idx % 4) * 0.08,
      seed: 0.21 + idx * 0.17,
      bobPhase: cfg.phase,
      bobAmp: 0.65,
      minQuality: cfg.detail === 'high' ? 'medium' : 'high',
    });
    idx++;

    // 高細節遠景主角島再加第二條細流（設於另一淨空崖緣，遠離古堡外牆）
    if (cfg.detail === 'high') {
      const a2 = primaryAngle - 0.88;
      all.push({
        id: `wf-dist-${cfg.id}-b`,
        label: `遠島 ${cfg.id} 細瀑`,
        groupKind: 'distant',
        x: cfg.x + Math.cos(a2) * rLip,
        y: cfg.y - 0.30,
        z: cfg.z + Math.sin(a2) * rLip,
        yaw: Math.atan2(Math.cos(a2), Math.sin(a2)),
        width: 1.65,
        height: 30,
        archOut: 1.85,
        speed: 1.05,
        seed: 0.51 + idx * 0.23,
        bobPhase: cfg.phase,
        bobAmp: 0.65,
        minQuality: 'high',
      });
      idx++;
    }
  }

  all.sort((a, b) => QUALITY_ORDER[a.minQuality] - QUALITY_ORDER[b.minQuality]);
  let low = 0;
  let medium = 0;
  for (const s of all) {
    if (s.minQuality === 'low') low++;
    if (s.minQuality !== 'high') medium++;
  }
  return { specs: all, counts: { low, medium, high: all.length } };
}
