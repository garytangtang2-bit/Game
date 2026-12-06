import type { Material, WebGLProgramParametersWithUniforms } from 'three';

export type ShaderPatch = (shader: WebGLProgramParametersWithUniforms) => void;

/**
 * 材質的額外 shader 修補（例如竹林風動）。
 * CSM 的 setupMaterial 會覆寫 onBeforeCompile，因此修補統一登記在這裡，
 * 由 Atmosphere 在套用 CSM 後再串接，畫質切換重建 CSM 時也不會遺失。
 */
const patches = new WeakMap<Material, ShaderPatch[]>();

export function addShaderPatch(m: Material, patch: ShaderPatch, cacheKey: string): void {
  const list = patches.get(m) ?? [];
  list.push(patch);
  patches.set(m, list);
  const prevKey = m.customProgramCacheKey.bind(m);
  m.customProgramCacheKey = () => `${prevKey()}|${cacheKey}`;
  // 實際串接於 Atmosphere.registerMaterial（CSM 套用之後）
}

/** 把已登記的修補串接到目前的 onBeforeCompile 之後 */
export function chainPatches(m: Material): void {
  const list = patches.get(m);
  if (!list) return;
  const base = m.onBeforeCompile;
  m.onBeforeCompile = (shader, renderer) => {
    base.call(m, shader, renderer);
    for (const p of list) p(shader);
  };
}
