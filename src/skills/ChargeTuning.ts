import type GUI from 'lil-gui';
import rawCharge from '../data/skillCharge.json';
import type { CastChargeKind } from '../vfx/CastChargeConfig';

/** 玩家法術蓄力與前搖調參（來源：src/data/skillCharge.json，可於 lil-gui「技能與打擊感」即時修改） */
export interface ChargeTuning {
  /** 普攻手心閃光時長（s，不延遲出彈） */
  basicFlashSec: number;
  /** 火龍捲蓄力時長（s） */
  fireChargeSec: number;
  /** 冰川突刺蓄力時長（s） */
  iceChargeSec: number;
  /** 雷龍蓄力時長（s） */
  lightningChargeSec: number;
  /** 風刃旋風蓄力時長（s） */
  windChargeSec: number;
  /** 土系隕石蓄力時長（s） */
  earthChargeSec: number;
  /** F 大招星劍蓄力時長（s） */
  ultimateChargeSec: number;
  /** 釋放後收招過渡時長（s，供角色姿勢回正） */
  recoverSec: number;
  /** 蓄力期間移動速度倍率（預設 0.40 = 40%，仍允許飛行） */
  chargeMoveSpeedMul: number;
  /** 蓄力環境壓暗上限（0..1） */
  chargeEnvDarkenMax: number;
  /** 蓄力尾段鏡頭推近上限（m） */
  chargeCameraPushIn: number;
  /** 蓄力尾段 FOV 收緊度數上限（°） */
  chargeFovSqueezeDeg: number;
}

/** 複製一份可即時修改的蓄力調參物件 */
export function createChargeTuning(): ChargeTuning {
  return {
    basicFlashSec: rawCharge.basicFlashSec,
    fireChargeSec: rawCharge.fireChargeSec,
    iceChargeSec: rawCharge.iceChargeSec,
    lightningChargeSec: rawCharge.lightningChargeSec,
    windChargeSec: rawCharge.windChargeSec,
    earthChargeSec: rawCharge.earthChargeSec,
    ultimateChargeSec: rawCharge.ultimateChargeSec,
    recoverSec: rawCharge.recoverSec,
    chargeMoveSpeedMul: rawCharge.chargeMoveSpeedMul,
    chargeEnvDarkenMax: rawCharge.chargeEnvDarkenMax,
    chargeCameraPushIn: rawCharge.chargeCameraPushIn,
    chargeFovSqueezeDeg: rawCharge.chargeFovSqueezeDeg,
  };
}

/** 依施法種類查詢對應蓄力秒數 */
export function getChargeDuration(t: ChargeTuning, kind: CastChargeKind): number {
  switch (kind) {
    case 'basic': return t.basicFlashSec;
    case 'fire': return t.fireChargeSec;
    case 'ice': return t.iceChargeSec;
    case 'lightning': return t.lightningChargeSec;
    case 'wind': return t.windChargeSec;
    case 'earth': return t.earthChargeSec;
    case 'ultimate': return t.ultimateChargeSec;
  }
}

/** 在既有 lil-gui「技能與打擊感」資料夾掛入全法術蓄力時長與鏡頭反應參數 */
export function bindChargeDebugGui(
  gui: GUI,
  tuning: ChargeTuning,
  onDebugCharge?: (kind: CastChargeKind) => void,
): void {
  const existing = gui.folders.find((f) => f._title === '技能與打擊感');
  const folder = existing ?? gui.addFolder('技能與打擊感');
  folder.add(tuning, 'basicFlashSec', 0.04, 0.20, 0.01).name('普攻手閃 (s)');
  folder.add(tuning, 'fireChargeSec', 0.15, 1.00, 0.02).name('火蓄力 (s)');
  folder.add(tuning, 'iceChargeSec', 0.15, 1.00, 0.02).name('冰蓄力 (s)');
  folder.add(tuning, 'lightningChargeSec', 0.15, 1.20, 0.02).name('雷蓄力 (s)');
  folder.add(tuning, 'windChargeSec', 0.15, 1.00, 0.02).name('風蓄力 (s)');
  folder.add(tuning, 'earthChargeSec', 0.20, 2.00, 0.05).name('隕石蓄力 (s)');
  folder.add(tuning, 'ultimateChargeSec', 0.60, 2.50, 0.05).name('大招蓄力 (s)');
  folder.add(tuning, 'recoverSec', 0.08, 0.50, 0.02).name('收招過渡 (s)');
  folder.add(tuning, 'chargeMoveSpeedMul', 0.15, 1.00, 0.05).name('蓄力移速倍率');
  folder.add(tuning, 'chargeEnvDarkenMax', 0.0, 1.00, 0.04).name('蓄力環境壓暗');
  folder.add(tuning, 'chargeCameraPushIn', 0.0, 1.20, 0.04).name('蓄力鏡頭推近 (m)');
  folder.add(tuning, 'chargeFovSqueezeDeg', 0.0, 10.0, 0.25).name('蓄力 FOV 收緊 (°)');
  if (onDebugCharge) {
    const actions = {
      previewKind: 'ultimate' as CastChargeKind,
      playPreview: () => onDebugCharge(actions.previewKind),
    };
    folder.add(actions, 'previewKind', {
      普攻: 'basic', 火: 'fire', 冰: 'ice', 雷: 'lightning', 風: 'wind', 土隕石: 'earth', 大招: 'ultimate',
    }).name('預覽蓄力類型');
    folder.add(actions, 'playPreview').name('原地預覽蓄力');
  }
}
