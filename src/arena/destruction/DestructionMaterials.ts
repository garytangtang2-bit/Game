import {
  DoubleSide, LinearFilter, LinearMipmapLinearFilter, MeshStandardMaterial, Vector2, Vector3,
} from 'three';
import { addShaderPatch } from '../../render/ShaderPatches';
import {
  getFractureAtlasTextures, getSlateRoofTextures, getStoneTextures, getWoodGateTextures,
  type StoneTextureSet,
} from '../ProceduralStoneTex';
import { applyPainterlyDetailShader, applyStandardStoneShader, KEY_LIGHT_DIR } from './StoneSurfacePatch';
import type { ArchPartKind, BrickMaterialKind } from './types';

/** 開啟法線／粗糙度貼圖 mipmap 與三線性過濾，徹底消除磚面高光走樣白色細閃點 */
function enableSmoothMipmaps(texSet: StoneTextureSet): void {
  for (const tex of [texSet.normal, texSet.roughness]) {
    if (!tex.generateMipmaps) {
      tex.generateMipmaps = true;
      tex.minFilter = LinearMipmapLinearFilter;
      tex.magFilter = LinearFilter;
      tex.needsUpdate = true;
    }
  }
}

/**
 * T10a 石材精修著色修補（串接於 applyStandardStoneShader 之後）：
 * - 暖灰淡紫石色（亮面 ~#a8949a、暗面 ~#4a3d55）與逐磚 hash 色差，打破積木規則感；
 * - 磚縫深啡與朝上面／牆腳強化青苔；
 * - 純 fragment shader fwidth 稜線磨損高光（帶距離衰減防閃爍）；
 * - Specular anti-aliasing 粗糙度保底，消除白色細閃點；
 * - 暗面暖紫灰 wrap/bounce 反彈補光，提升陰影面亮度而亮面不過曝。
 */
function applyT10aStoneRefinement(
  mat: MeshStandardMaterial,
  cacheKey: string,
  mossBoost = 1.0,
  edgeWear = 0.24,
  bounceStrength = 0.26,
): void {
  const keyDir = KEY_LIGHT_DIR.clone().normalize();
  addShaderPatch(
    mat,
    (shader) => {
      shader.uniforms.uT10aKeyDir = { value: keyDir };
      shader.uniforms.uT10aParams = { value: new Vector3(mossBoost, edgeWear, bounceStrength) };

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec3 vT10aBrickId;`,
        )
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
#ifdef USE_INSTANCING
  vT10aBrickId = instanceMatrix[3].xyz;
#else
  vT10aBrickId = floor(vStdWorldPos * 0.65);
#endif`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform vec3 uT10aKeyDir;
uniform vec3 uT10aParams;
varying vec3 vT10aBrickId;`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
{
  vec3 wnT = normalize(vStdWorldNormal);
  float camDistT = length(cameraPosition - vStdWorldPos);
  float detailFadeT = 1.0 - smoothstep(14.0, 52.0, camDistT);

  // 1) 逐磚獨立 hash 色差（暖灰淡紫／淺暖砂／淡薰衣草石色微偏移，消除積木均勻感）
  vec3 brickCell = floor(vT10aBrickId * 1.35 + vec3(0.5));
  float bh1 = stdHash3(brickCell + vec3(3.7, 11.3, 5.1));
  float bh2 = stdHash3(brickCell + vec3(17.9, 2.3, 13.7));
  vec3 warmLilacStone = mix(vec3(0.66, 0.58, 0.61), vec3(0.73, 0.66, 0.64), bh1);
  warmLilacStone = mix(warmLilacStone, vec3(0.58, 0.52, 0.60), bh2 * 0.35);
  diffuseColor.rgb = mix(diffuseColor.rgb, warmLilacStone, 0.36);
  diffuseColor.rgb *= 0.90 + bh2 * 0.18;

  // 2) 深啡色磚縫（覆蓋過冷藍黑縫，讓每塊石磚輪廓立體自然）
  vec3 lpT = abs(vStdLocalPos);
  float maxAxisT = max(max(lpT.x, lpT.y), lpT.z);
  float seamMask = smoothstep(0.445, 0.495, maxAxisT);
  float mortarNoise = stdNoise3(vStdWorldPos * 3.8);
  vec3 brownMortar = mix(vec3(0.16, 0.11, 0.09), vec3(0.24, 0.17, 0.14), mortarNoise);
  diffuseColor.rgb = mix(diffuseColor.rgb, brownMortar, seamMask * 0.56 * detailFadeT);

  // 3) 朝上面＋磚縫＋牆腳強化青苔
  float topFace = smoothstep(0.36, 0.84, wnT.y);
  float wallFoot = 1.0 - smoothstep(-0.6, 3.6, vStdWorldPos.y);
  float mossN = stdFbm3(vStdWorldPos * 0.85 + vec3(7.1, 2.4, 15.3));
  float extraMoss = clamp((topFace * 0.68 + wallFoot * 0.58 + seamMask * 0.42) * smoothstep(0.38, 0.72, mossN) * 0.55 * uT10aParams.x, 0.0, 0.68);
  vec3 mossTone = mix(vec3(0.19, 0.29, 0.13), vec3(0.35, 0.45, 0.19), mossN);
  diffuseColor.rgb = mix(diffuseColor.rgb, mossTone, extraMoss);

  // 4) 純 fragment shader fwidth 稜線磨損高光（帶距離衰減，絕不產生遠距閃點）
  float nDeriv = length(fwidth(wnT));
  float ridgeWear = smoothstep(0.12, 0.48, nDeriv) * (1.0 - seamMask * 0.7) * detailFadeT * uT10aParams.y;
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.18 + vec3(0.08, 0.07, 0.07), clamp(ridgeWear, 0.0, 0.42));
}`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
{
  // Specular anti-aliasing：按法線螢幕導數提升粗糙度，徹底消除磚面白色細閃點
  float nVar = clamp(length(fwidth(normalize(vStdWorldNormal))) * 0.35, 0.0, 0.18);
  roughnessFactor = clamp(max(roughnessFactor, 0.89) + nVar, 0.89, 0.99);
}`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
{
  // 5) 暗面暖紫灰反彈補光（僅作用於背光／陰影面，令塔身暗面達 #3a3048–#4a3d55 而不令亮面過曝）
  vec3 wnB = normalize(vStdWorldNormal);
  float ndl = dot(wnB, uT10aKeyDir);
  float shadowSide = 1.0 - smoothstep(-0.18, 0.42, ndl);
  float hemiUp = wnB.y * 0.5 + 0.5;
  vec3 bounceCol = mix(vec3(0.26, 0.19, 0.24), vec3(0.24, 0.20, 0.30), hemiUp);
  totalEmissiveRadiance += diffuseColor.rgb * bounceCol * shadowSide * uT10aParams.z;
}`,
        );
    },
    cacheKey,
  );
}

/** 破壞系統所有 PBR 材質集合（靜止磚、建築細節部件、預切割碎片） */
export interface DestructionMaterialSet {
  readonly bricks: Record<BrickMaterialKind, MeshStandardMaterial>;
  readonly archParts: Record<ArchPartKind, MeshStandardMaterial>;
  readonly stoneShard: MeshStandardMaterial;
  readonly roofShard: MeshStandardMaterial;
  readonly woodShard: MeshStandardMaterial;
  /** 更新常春藤微風等動畫 uniform */
  update: (dt: number) => void;
  dispose: () => void;
}

/**
 * 建立 00GameDevs 標準建築與破壞系統全套材質：
 * - 石磚／石框／石雕細部／碎片全面套用 onBeforeCompile 水彩石材修補（顆粒、崩角、縫隙青苔、
 *   窗下雨水煙燻污漬、倒角磨白高光、暖夕陽輪廓光與墨暗深縫），並支援逐件頂點 tone 色差。
 * - 每個材質維持單一 Draw Call（InstancedMesh），不額外增加材質切換。
 */
export function createDestructionMaterials(): DestructionMaterialSet {
  const stoneTex = getStoneTextures();
  const atlasTex = getFractureAtlasTextures();
  const slateTex = getSlateRoofTextures();
  const woodTex = getWoodGateTextures();
  enableSmoothMipmaps(stoneTex);
  enableSmoothMipmaps(atlasTex);
  enableSmoothMipmaps(slateTex);
  enableSmoothMipmaps(woodTex);
  const ivyTime = { value: 0 };

  const bricks: Record<BrickMaterialKind, MeshStandardMaterial> = {
    stone: new MeshStandardMaterial({
      color: '#ffffff',
      vertexColors: true,
      map: stoneTex.albedo,
      normalMap: stoneTex.normal,
      normalScale: new Vector2(0.52, 0.52),
      roughnessMap: stoneTex.roughness,
      roughness: 0.96,
      metalness: 0.01,
    }),
    moss: new MeshStandardMaterial({
      color: '#ffffff',
      vertexColors: true,
      map: stoneTex.albedo,
      normalMap: stoneTex.normal,
      normalScale: new Vector2(0.55, 0.55),
      roughnessMap: stoneTex.roughness,
      roughness: 0.98,
      metalness: 0.01,
    }),
    trim: new MeshStandardMaterial({
      color: '#ffffff',
      vertexColors: true,
      map: stoneTex.albedo,
      normalMap: stoneTex.normal,
      normalScale: new Vector2(0.48, 0.48),
      roughnessMap: stoneTex.roughness,
      roughness: 0.94,
      metalness: 0.02,
    }),
  };

  applyStandardStoneShader(bricks.stone, {
    cacheKey: 'std-brick-stone',
    worldScale: 0.62,
    mossStrength: 0.36,
    mossHeight: 3.2,
    stainStrength: 0.30,
    edgeStrength: 0.28,
    sunsetRim: 0.38,
    creviceInk: 0.24,
  });
  applyT10aStoneRefinement(bricks.stone, 't10a-brick-stone', 1.0, 0.26, 0.28);

  applyStandardStoneShader(bricks.moss, {
    cacheKey: 'std-brick-moss',
    worldScale: 0.70,
    mossStrength: 0.70,
    mossHeight: 5.2,
    stainStrength: 0.24,
    edgeStrength: 0.20,
    sunsetRim: 0.32,
    creviceInk: 0.26,
  });
  applyT10aStoneRefinement(bricks.moss, 't10a-brick-moss', 1.45, 0.18, 0.26);

  applyStandardStoneShader(bricks.trim, {
    cacheKey: 'std-brick-trim',
    worldScale: 0.72,
    mossStrength: 0.28,
    mossHeight: 2.4,
    stainStrength: 0.26,
    edgeStrength: 0.34,
    sunsetRim: 0.42,
    creviceInk: 0.26,
  });
  applyT10aStoneRefinement(bricks.trim, 't10a-brick-trim', 0.85, 0.32, 0.28);

  // 石塊預切割碎片材質（外牆風化＋內部 aInner 淺暖新鮮石灰岩斷面）
  const stoneShard = new MeshStandardMaterial({
    color: '#ffffff',
    map: atlasTex.albedo,
    normalMap: atlasTex.normal,
    normalScale: new Vector2(0.60, 0.60),
    roughnessMap: atlasTex.roughness,
    roughness: 0.97,
    metalness: 0.01,
  });
  applyStandardStoneShader(stoneShard, {
    cacheKey: 'std-fracture-shard',
    worldScale: 0.75,
    mossStrength: 0.24,
    mossHeight: 2.4,
    stainStrength: 0.18,
    edgeStrength: 0.26,
    sunsetRim: 0.36,
    creviceInk: 0.24,
    respectInnerFace: true,
  });
  applyT10aStoneRefinement(stoneShard, 't10a-fracture-shard', 0.65, 0.22, 0.24);

  // 深石板藍尖頂與瓦片碎片材質
  const makeSlateMat = (useVertColor: boolean, key: string): MeshStandardMaterial => {
    const m = new MeshStandardMaterial({
      color: '#ffffff',
      vertexColors: useVertColor,
      map: slateTex.albedo,
      normalMap: slateTex.normal,
      normalScale: new Vector2(1.4, 1.4),
      roughnessMap: slateTex.roughness,
      roughness: 0.78,
      metalness: 0.14,
    });
    applyPainterlyDetailShader(m, {
      cacheKey: key, grainScale: 1.5, washStrength: 0.28, sunsetRim: 0.44, creviceInk: 0.30,
    });
    return m;
  };
  const slateConeMat = makeSlateMat(true, 'std-roof-cone');
  const slateOctMat = makeSlateMat(true, 'std-roof-oct');
  const roofShard = makeSlateMat(false, 'std-roof-shard');

  // 屋頂鍛鐵尖刺與壁掛鍛鐵支架／旗桿（含金屬筆觸與夕陽暖邊）
  const finialMat = new MeshStandardMaterial({
    color: '#ffffff',
    vertexColors: true,
    roughness: 0.46,
    metalness: 0.74,
  });
  applyPainterlyDetailShader(finialMat, {
    cacheKey: 'std-iron-finial', grainScale: 2.8, washStrength: 0.18, sunsetRim: 0.50, creviceInk: 0.22,
  });

  const ironBracketMat = new MeshStandardMaterial({
    color: '#ffffff',
    vertexColors: true,
    roughness: 0.48,
    metalness: 0.72,
  });
  applyPainterlyDetailShader(ironBracketMat, {
    cacheKey: 'std-iron-bracket', grainScale: 3.0, washStrength: 0.20, sunsetRim: 0.46, creviceInk: 0.26,
  });

  // 拱窗石框與石雕細部（排水槽、托架、拱心石）
  const archFrameMat = new MeshStandardMaterial({
    color: '#ffffff',
    vertexColors: true,
    map: stoneTex.albedo,
    normalMap: stoneTex.normal,
    normalScale: new Vector2(0.50, 0.50),
    roughnessMap: stoneTex.roughness,
    roughness: 0.95,
    metalness: 0.02,
  });
  applyStandardStoneShader(archFrameMat, {
    cacheKey: 'std-arch-frame',
    worldScale: 0.80, mossStrength: 0.28, mossHeight: 3.0, stainStrength: 0.34, edgeStrength: 0.34, sunsetRim: 0.40, creviceInk: 0.28,
  });
  applyT10aStoneRefinement(archFrameMat, 't10a-arch-frame', 0.9, 0.30, 0.28);

  const stoneDetailMat = new MeshStandardMaterial({
    color: '#ffffff',
    vertexColors: true,
    map: stoneTex.albedo,
    normalMap: stoneTex.normal,
    normalScale: new Vector2(0.54, 0.54),
    roughnessMap: stoneTex.roughness,
    roughness: 0.96,
    metalness: 0.02,
  });
  applyStandardStoneShader(stoneDetailMat, {
    cacheKey: 'std-stone-detail',
    worldScale: 0.90, mossStrength: 0.42, mossHeight: 4.5, stainStrength: 0.32, edgeStrength: 0.32, sunsetRim: 0.40, creviceInk: 0.28,
  });
  applyT10aStoneRefinement(stoneDetailMat, 't10a-stone-detail', 1.15, 0.28, 0.28);

  // 凹入暗窗與暖色發光窗
  const windowDarkMat = new MeshStandardMaterial({
    color: '#191a26', roughness: 0.42, metalness: 0.18,
  });
  const windowGlowMat = new MeshStandardMaterial({
    color: '#ffcf7a', emissive: '#ff9632', emissiveIntensity: 1.85, roughness: 0.35, metalness: 0.05,
  });

  // 古堡重橡木門與劈裂木板碎片
  const makeWoodMat = (useVertColor: boolean, key: string): MeshStandardMaterial => {
    const m = new MeshStandardMaterial({
      color: '#ffffff',
      vertexColors: useVertColor,
      map: woodTex.albedo,
      normalMap: woodTex.normal,
      normalScale: new Vector2(1.38, 1.38),
      roughnessMap: woodTex.roughness,
      roughness: 0.83,
      metalness: 0.16,
    });
    applyPainterlyDetailShader(m, {
      cacheKey: key, grainScale: 2.2, washStrength: 0.24, sunsetRim: 0.34, creviceInk: 0.34,
    });
    return m;
  };
  const woodGateMat = makeWoodMat(true, 'std-wood-gate');
  const woodShard = makeWoodMat(false, 'std-wood-shard');

  // 懸垂常春藤葉串（雙面葉片＋水彩葉脈＋頂點著色微風擺動）
  const ivyStrandMat = new MeshStandardMaterial({
    color: '#ffffff',
    vertexColors: true,
    roughness: 0.76,
    metalness: 0.02,
    side: DoubleSide,
  });
  applyPainterlyDetailShader(ivyStrandMat, {
    cacheKey: 'std-ivy-strand',
    grainScale: 2.6, washStrength: 0.26, sunsetRim: 0.42, creviceInk: 0.24, windUniform: ivyTime,
  });

  const archParts: Record<ArchPartKind, MeshStandardMaterial> = {
    roofCone: slateConeMat,
    roofOct: slateOctMat,
    roofFinial: finialMat,
    archFrame: archFrameMat,
    windowDark: windowDarkMat,
    windowGlow: windowGlowMat,
    woodGate: woodGateMat,
    stoneDetail: stoneDetailMat,
    ironBracket: ironBracketMat,
    ivyStrand: ivyStrandMat,
  };

  const all: MeshStandardMaterial[] = [
    bricks.stone, bricks.moss, bricks.trim, stoneShard, roofShard, woodShard,
    archParts.roofCone, archParts.roofOct, archParts.roofFinial, archParts.archFrame,
    archParts.windowDark, archParts.windowGlow, archParts.woodGate,
    archParts.stoneDetail, archParts.ironBracket, archParts.ivyStrand,
  ];

  return {
    bricks, archParts, stoneShard, roofShard, woodShard,
    update: (dt: number) => { ivyTime.value += dt; },
    dispose: () => { for (const m of all) m.dispose(); },
  };
}
