import {
  ConstantAlphaFactor,
  CustomBlending,
  Mesh,
  OneMinusConstantAlphaFactor,
  ShaderMaterial,
  type Object3D,
} from 'three';

/**
 * R7-7（第 7 次面試官評審：火龍捲火柱遮晒 Boss）：
 * standalone/hellfire-pillar 嘅內核（實心、寫深度）同主火柱（cel 火焰，alpha 幾乎全 1）
 * 會將 Boss 完全蓋住。改用固定透明度混合（CustomBlending＋ConstantAlpha），
 * 令內核、主火柱、外圈火舌只蓋 alpha 份量、Boss 輪廓透出嚟；螺旋火帶、底部火冠、火星保持原樣。
 * 只改 blend 狀態同 transparent／depthWrite，唔改 shader → 唔會編譯新 program。
 * 可以重複呼叫（同一個池內實例每次施放都會再套一次）。
 */
export function applyHellfireSeeThrough(root: Object3D, alpha: number, outerAlpha: number): void {
  root.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const m = o.material;
    if (!(m instanceof ShaderMaterial)) return;
    const u = m.uniforms;
    // 內核：有 uCoreHot、冇 uIsOuter；主火柱：uIsOuter=0 且 renderOrder 6（底部火冠 renderOrder 8 唔改）
    const isCore = 'uCoreHot' in u && !('uIsOuter' in u);
    const isMainPillar = 'uIsOuter' in u && u.uIsOuter!.value === 0 && o.renderOrder === 6;
    // 外圈火舌（uIsOuter=1）：第一版淨改內核＋主火柱，Boss 中間仍被火舌疊實 → 都改半透明
    const isOuterTongues = 'uIsOuter' in u && u.uIsOuter!.value === 1;
    if (!isCore && !isMainPillar && !isOuterTongues) return;
    m.transparent = true;
    m.depthWrite = false;
    m.blending = CustomBlending;
    m.blendSrc = ConstantAlphaFactor;
    m.blendDst = OneMinusConstantAlphaFactor;
    m.blendAlpha = isOuterTongues ? outerAlpha : alpha;
  });
}
