import type { AnimationClip, Object3D } from 'three';
import { BASIC_CAST_DEFS } from './basicClips';
import { captureRestSkeleton, compileCastClips, createLowerBodyClip } from './CastClipBuilder';
import { ELEMENT_CAST_DEFS } from './elementClips';
import { HEAVY_CAST_DEFS } from './heavyClips';

export { createLowerBodyClip, LOWER_BODY_BONES, UPPER_BODY_BONES } from './CastClipBuilder';

/** 所有 9 招專屬施法動作定義清單（3 段普攻＋5 元素＋大招） */
export const ALL_CAST_DEFS = [
  ...BASIC_CAST_DEFS,
  ...ELEMENT_CAST_DEFS,
  ...HEAVY_CAST_DEFS,
] as const;

/**
 * 載入時一次過為 KayKit 骨骼生成全套 9 招「全身＋上半身分層」施法 AnimationClip，
 * 同時為所有移動／飛行動畫產生對應的下半身分層版本（`*_Lower`）。
 */
export function buildAllProceduralCastClips(
  model: Object3D,
  baseClips: readonly AnimationClip[],
): AnimationClip[] {
  const rest = captureRestSkeleton(model);
  const out: AnimationClip[] = [...baseClips];

  for (const clip of baseClips) {
    out.push(createLowerBodyClip(clip));
  }
  for (const def of ALL_CAST_DEFS) {
    const { full, upper } = compileCastClips(def, rest);
    out.push(full, upper);
  }
  return out;
}
