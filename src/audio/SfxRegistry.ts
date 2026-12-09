import { BOSS_ATTACK_SFX } from './recipes/BossAttackSfx';
import { BOSS_BODY_SFX } from './recipes/BossBodySfx';
import { BOSS_FATE_SFX } from './recipes/BossFateSfx';
import { CAST_SFX } from './recipes/CastSfx';
import { FIRE_ICE_SFX } from './recipes/PlayerFireIceSfx';
import { SKY_SFX } from './recipes/PlayerSkySfx';
import { STORM_SFX } from './recipes/PlayerStormSfx';
import { UI_SFX } from './recipes/UiSfx';
import { WORLD_SFX } from './recipes/WorldSfx';
import type { SfxDef } from './types';

/**
 * 全部音效登記表（玩家技能、施法、Boss、世界、UI）。
 * 玩家同 Boss 各自一套配方，冇任何音效 id 兩邊共用。
 */
export const SFX_REGISTRY = {
  ...FIRE_ICE_SFX,
  ...STORM_SFX,
  ...SKY_SFX,
  ...CAST_SFX,
  ...BOSS_ATTACK_SFX,
  ...BOSS_BODY_SFX,
  ...BOSS_FATE_SFX,
  ...WORLD_SFX,
  ...UI_SFX,
} satisfies Record<string, SfxDef>;

export type SfxId = keyof typeof SFX_REGISTRY;
