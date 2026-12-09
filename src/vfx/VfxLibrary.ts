import createBillowingAirburst, { defaultOptions as billowingAirburstDefaults } from './lib/presets/billowing-airburst.js';
import createDustDevil, { defaultOptions as dustDevilDefaults } from './lib/presets/dust-devil.js';
import createElectricArrow, { defaultOptions as electricArrowDefaults } from './lib/presets/electric-magic-arrow-strike.js';
import createEnergyBurst, { defaultOptions as energyBurstDefaults } from './lib/presets/energy-burst.js';
import createFireExplosion, { defaultOptions as fireExplosionDefaults } from './lib/presets/fire-explosion.js';
import createFireVortex, { defaultOptions as fireVortexDefaults } from './lib/presets/fire-vortex.js';
import createIceShard, { defaultOptions as iceShardDefaults } from './lib/presets/ice-shard.js';
import createIceShatter, { defaultOptions as iceShatterDefaults } from './lib/presets/ice-shatter.js';
import createMagmaFissure, { defaultOptions as magmaFissureDefaults } from './lib/presets/magma-fissure.js';
import createPlasmaBolt, { defaultOptions as plasmaBoltDefaults } from './lib/presets/plasma-bolt.js';
import createPrismParry, { defaultOptions as prismParryDefaults } from './lib/presets/prism-parry.js';
import createShockwave, { defaultOptions as shockwaveDefaults } from './lib/presets/shockwave.js';
import createSmokePuff, { defaultOptions as smokePuffDefaults } from './lib/presets/smoke-puff.js';
import createSpiralGale, { defaultOptions as spiralGaleDefaults } from './lib/presets/spiral-gale.js';
// R3-5：風刃連擊每下一道月牙刀光
import createAzureSweep, { defaultOptions as azureSweepDefaults } from './lib/presets/azure-sweep.js';
import createThunderStrike, { defaultOptions as thunderStrikeDefaults } from './lib/presets/thunder-strike.js';
import createWindVortex, { defaultOptions as windVortexDefaults } from './lib/presets/wind-vortex.js';

import createColorfulBigExplosion, { defaultOptions as colorfulBigExplosionDefaults } from './lib/standalone/colorful-big-explosion.js';
import createDarkAnnihilationBeam, { defaultOptions as darkAnnihilationBeamDefaults } from './lib/standalone/dark-annihilation-beam.js';
import createDarkGravitySphere, { defaultOptions as darkGravitySphereDefaults } from './lib/standalone/dark-gravity-sphere.js';
import createDarkLightning, { defaultOptions as darkLightningDefaults } from './lib/standalone/dark-lightning.js';
import createDarkPillarBurst, { defaultOptions as darkPillarBurstDefaults } from './lib/standalone/dark-pillar-burst.js';
import { defaultOptions as flameMagicBoltDefaults } from './lib/standalone/flame-magic-bolt.js';
import createHellfirePillar, { defaultOptions as hellfirePillarDefaults } from './lib/standalone/hellfire-pillar.js';
import createIcePillarSkill, { defaultOptions as icePillarSkillDefaults } from './lib/standalone/ice-pillar-skill.js';
import createMeteorStrike, { defaultOptions as meteorStrikeDefaults } from './lib/standalone/meteor-strike.js';
import createDoomsdayMeteor, { defaultOptions as doomsdayMeteorDefaults } from './lib/standalone/doomsday-meteor.js';
import createFireGodSword, { defaultOptions as fireGodSwordDefaults } from './lib/standalone/fire-god-sword.js';
import createSpellCircle, { defaultOptions as spellCircleDefaults } from './lib/standalone/spell-indicator-circle.js';
import createSpellRect, { defaultOptions as spellRectDefaults } from './lib/standalone/spell-indicator-rectangle.js';
import createSpellSector, { defaultOptions as spellSectorDefaults } from './lib/standalone/spell-indicator-sector.js';
import createStarbladeCataclysm, { defaultOptions as starbladeCataclysmDefaults } from './lib/standalone/starblade-cataclysm.js';
import createStarbladeExplosion, { defaultOptions as starbladeExplosionDefaults } from './lib/standalone/starblade-explosion.js';
import createThousandSlashes, { defaultOptions as thousandSlashesDefaults } from './lib/standalone/thousand-slashes.js';

import { createFlameBoltHandle } from './FlameBoltAdapter';
import { withCameraRender } from './CameraRenderAdapter';
import type { VfxHandle, VfxId, VfxOptions, VfxOwner } from './types';

export type VfxCategory = 'projectile' | 'beam' | 'burst' | 'area' | 'vortex' | 'smoke' | 'shield' | 'indicator';

export interface VfxRegistryEntry {
  readonly factory: (options?: Partial<VfxOptions>) => VfxHandle;
  readonly defaultOptions: Readonly<VfxOptions>;
  readonly category: VfxCategory;
  /** 屬於玩家、Boss 或場景（兩邊絕不共用同一 ID） */
  readonly owner: VfxOwner;
  /** 此 ID 同時存活實例上限（亦為池大小上限） */
  readonly maxConcurrent: number;
  /** 預熱時取樣的視覺時間點（秒） */
  readonly prewarmTimes: readonly number[];
  /** 是否支援 density / detail 參數（低畫質縮放用） */
  readonly supportsQualityScale: boolean;
  /**
   * 是否呼叫特效自帶 prewarm()。dark-annihilation-beam 的 prewarm 會額外建立一套自帶發光後處理
   * （我們不用其 render()），故改用通用 16×16 預熱。
   */
  readonly useOwnPrewarm: boolean;
}

interface EntryExtra {
  readonly quality?: boolean;
  readonly ownPrewarm?: boolean;
}

function entry(
  factory: (options?: Partial<VfxOptions>) => VfxHandle,
  defaultOptions: Readonly<VfxOptions>,
  category: VfxCategory,
  owner: VfxOwner,
  maxConcurrent: number,
  prewarmTimes: readonly number[],
  extra: EntryExtra = {},
): VfxRegistryEntry {
  return {
    factory,
    defaultOptions,
    category,
    owner,
    maxConcurrent,
    prewarmTimes,
    supportsQualityScale: extra.quality ?? true,
    useOwnPrewarm: extra.ownPrewarm ?? true,
  };
}

/**
 * 全遊戲 00GameDevs 特效註冊表。
 * - 所有 vendor JS 模組只在此檔匯入（型別由 vendor.d.ts 一次宣告），絕不修改 src/vfx/lib/**；
 * - owner 標明玩家／Boss／場景：玩家用元素魔法＋星劍，Boss 用岩石、熔岩、暗紫重力、暗紅光束一系，
 *   同一個特效 ID 不會兩邊都用（Gary 2026-12-08 指示）。
 */
export const VFX_LIBRARY: Readonly<Record<VfxId, VfxRegistryEntry>> = {
  // ── 玩家：左鍵普攻彈體 ──
  'standalone/flame-magic-bolt': entry(createFlameBoltHandle, flameMagicBoltDefaults, 'projectile', 'player', 10, [0.2, 1.0], { quality: false }),
  'presets/ice-shard': entry(createIceShard, iceShardDefaults, 'projectile', 'player', 14, [0.1, 0.5]),
  'presets/plasma-bolt': entry(createPlasmaBolt, plasmaBoltDefaults, 'projectile', 'player', 14, [0.1, 0.5]),
  'presets/spiral-gale': entry(createSpiralGale, spiralGaleDefaults, 'projectile', 'player', 10, [0.1, 0.5]),
  'presets/azure-sweep': entry(createAzureSweep, azureSweepDefaults, 'burst', 'player', 6, [0.1, 0.32]),
  // ── 玩家：火 ──
  'presets/fire-vortex': entry(createFireVortex, fireVortexDefaults, 'vortex', 'player', 3, [0.3, 1.8]),
  'presets/fire-explosion': entry(createFireExplosion, fireExplosionDefaults, 'burst', 'player', 4, [0.15, 0.6]),
  'presets/billowing-airburst': entry(createBillowingAirburst, billowingAirburstDefaults, 'burst', 'player', 4, [0.15, 0.7]),
  // ── 玩家：冰 ──
  'standalone/ice-pillar-skill': entry(createIcePillarSkill, icePillarSkillDefaults, 'area', 'player', 4, [0.35, 1.6, 2.4]),
  'presets/ice-shatter': entry(createIceShatter, iceShatterDefaults, 'burst', 'player', 6, [0.15, 0.55]),
  // ── 玩家：雷 ──
  'presets/electric-magic-arrow-strike': entry(createElectricArrow, electricArrowDefaults, 'projectile', 'player', 3, [0.2, 1.0]),
  'presets/thunder-strike': entry(createThunderStrike, thunderStrikeDefaults, 'burst', 'player', 3, [0.18, 0.55]),
  'presets/energy-burst': entry(createEnergyBurst, energyBurstDefaults, 'burst', 'player', 6, [0.15, 0.55]),
  // ── 玩家：風 ──
  'presets/wind-vortex': entry(createWindVortex, windVortexDefaults, 'vortex', 'player', 3, [0.3, 1.8]),
  'presets/dust-devil': entry(createDustDevil, dustDevilDefaults, 'vortex', 'player', 3, [0.3, 1.8]),
  // ── 玩家：土 ──
  'standalone/meteor-strike': entry(createMeteorStrike, meteorStrikeDefaults, 'area', 'player', 3, [0.22, 0.985, 1.46], { quality: false }),
  // 展示級大招式（Gary 2026-12-09：要睇清楚成個釋放過程）：原速播放，預熱取樣覆蓋成條時間線，確保延遲建構嘅材質全部預先編譯
  'standalone/doomsday-meteor': entry(createDoomsdayMeteor, doomsdayMeteorDefaults, 'area', 'player', 2, [0.4, 1.5, 3.0, 4.5, 6.0, 8.0, 11.0, 14.5, 18.0], { quality: false }),
  'standalone/fire-god-sword': entry((o) => withCameraRender(createFireGodSword(o)), fireGodSwordDefaults, 'area', 'player', 2, [0.4, 1.5, 2.8, 4.0, 5.5, 7.5, 10.0], { quality: false }),
  // ── 玩家：F 大招 ──
  'standalone/starblade-cataclysm': entry(createStarbladeCataclysm, starbladeCataclysmDefaults, 'beam', 'player', 1, [11.9, 13.5, 18.0]),
  'standalone/starblade-explosion': entry(createStarbladeExplosion, starbladeExplosionDefaults, 'burst', 'player', 2, [0.08, 0.55, 1.2], { quality: false }),
  // ── 玩家：格擋／彈反 ──
  'presets/prism-parry': entry(createPrismParry, prismParryDefaults, 'shield', 'player', 3, [0.05, 0.16]),

  // ── 場景通用：建築倒塌、大碎片落地、衝刺／降落揚塵、風刃破牆 ──
  'presets/smoke-puff': entry(createSmokePuff, smokePuffDefaults, 'smoke', 'world', 8, [0.15, 0.6]),
  'presets/shockwave': entry(createShockwave, shockwaveDefaults, 'burst', 'world', 6, [0.15, 0.5]),

  // ── Boss：預警 ──
  'standalone/spell-indicator-circle': entry(createSpellCircle, spellCircleDefaults, 'indicator', 'boss', 6, [0.5]),
  'standalone/spell-indicator-sector': entry(createSpellSector, spellSectorDefaults, 'indicator', 'boss', 4, [0.5]),
  'standalone/spell-indicator-rectangle': entry(createSpellRect, spellRectDefaults, 'indicator', 'boss', 4, [0.5], { quality: false }),
  // ── Boss：攻擊 ──
  'presets/magma-fissure': entry(createMagmaFissure, magmaFissureDefaults, 'burst', 'boss', 3, [0.12, 0.45]),
  'standalone/hellfire-pillar': entry(createHellfirePillar, hellfirePillarDefaults, 'area', 'boss', 2, [0.6, 1.6, 3.0], { quality: false }),
  'standalone/thousand-slashes': entry(createThousandSlashes, thousandSlashesDefaults, 'area', 'boss', 2, [0.2, 1.0, 2.0]),
  'standalone/dark-gravity-sphere': entry(createDarkGravitySphere, darkGravitySphereDefaults, 'area', 'boss', 2, [1.0, 3.0, 4.2], { quality: false }),
  'standalone/dark-annihilation-beam': entry(createDarkAnnihilationBeam, darkAnnihilationBeamDefaults, 'beam', 'boss', 1, [1.0, 2.2, 4.0, 6.3], { ownPrewarm: false }),
  'standalone/dark-lightning': entry(createDarkLightning, darkLightningDefaults, 'area', 'boss', 1, [0.4, 1.6], { quality: false }),
  'standalone/dark-pillar-burst': entry(createDarkPillarBurst, darkPillarBurstDefaults, 'area', 'boss', 1, [0.6, 1.4, 4.0], { quality: false }),
  'standalone/colorful-big-explosion': entry(createColorfulBigExplosion, colorfulBigExplosionDefaults, 'area', 'boss', 1, [0.2, 0.55, 1.1], { quality: false }),
};

export const VFX_IDS = Object.keys(VFX_LIBRARY) as readonly VfxId[];

/** 將完整 ID（例如 presets/shockwave）或短名稱（例如 shockwave）解析為已註冊的 VfxId */
export function resolveVfxId(raw: string): VfxId | null {
  const key = raw.trim();
  if (key in VFX_LIBRARY) return key as VfxId;
  const asPreset = `presets/${key}`;
  if (asPreset in VFX_LIBRARY) return asPreset as VfxId;
  const asStandalone = `standalone/${key}`;
  if (asStandalone in VFX_LIBRARY) return asStandalone as VfxId;
  return null;
}
