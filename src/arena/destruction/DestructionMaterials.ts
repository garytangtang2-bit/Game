import { DoubleSide, MeshStandardMaterial, Vector2 } from 'three';
import {
  getFractureAtlasTextures, getSlateRoofTextures, getStoneTextures, getWoodGateTextures,
} from '../ProceduralStoneTex';
import { applyPainterlyDetailShader, applyStandardStoneShader } from './StoneSurfacePatch';
import type { ArchPartKind, BrickMaterialKind } from './types';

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
  const ivyTime = { value: 0 };

  const bricks: Record<BrickMaterialKind, MeshStandardMaterial> = {
    stone: new MeshStandardMaterial({
      color: '#ffffff',
      vertexColors: true,
      map: stoneTex.albedo,
      normalMap: stoneTex.normal,
      normalScale: new Vector2(1.28, 1.28),
      roughnessMap: stoneTex.roughness,
      roughness: 0.92,
      metalness: 0.03,
    }),
    moss: new MeshStandardMaterial({
      color: '#ffffff',
      vertexColors: true,
      map: stoneTex.albedo,
      normalMap: stoneTex.normal,
      normalScale: new Vector2(1.34, 1.34),
      roughnessMap: stoneTex.roughness,
      roughness: 0.96,
      metalness: 0.02,
    }),
    trim: new MeshStandardMaterial({
      color: '#ffffff',
      vertexColors: true,
      map: stoneTex.albedo,
      normalMap: stoneTex.normal,
      normalScale: new Vector2(1.22, 1.22),
      roughnessMap: stoneTex.roughness,
      roughness: 0.86,
      metalness: 0.05,
    }),
  };

  applyStandardStoneShader(bricks.stone, {
    cacheKey: 'std-brick-stone',
    worldScale: 0.62,
    mossStrength: 0.34,
    mossHeight: 2.8,
    stainStrength: 0.36,
    edgeStrength: 0.34,
    sunsetRim: 0.42,
    creviceInk: 0.36,
  });
  applyStandardStoneShader(bricks.moss, {
    cacheKey: 'std-brick-moss',
    worldScale: 0.70,
    mossStrength: 0.68,
    mossHeight: 5.0,
    stainStrength: 0.28,
    edgeStrength: 0.24,
    sunsetRim: 0.34,
    creviceInk: 0.40,
  });
  applyStandardStoneShader(bricks.trim, {
    cacheKey: 'std-brick-trim',
    worldScale: 0.72,
    mossStrength: 0.24,
    mossHeight: 2.0,
    stainStrength: 0.30,
    edgeStrength: 0.42,
    sunsetRim: 0.48,
    creviceInk: 0.38,
  });

  // 石塊預切割碎片材質（外牆風化＋內部 aInner 淺暖新鮮石灰岩斷面）
  const stoneShard = new MeshStandardMaterial({
    color: '#ffffff',
    map: atlasTex.albedo,
    normalMap: atlasTex.normal,
    normalScale: new Vector2(1.45, 1.45),
    roughnessMap: atlasTex.roughness,
    roughness: 0.96,
    metalness: 0.02,
  });
  applyStandardStoneShader(stoneShard, {
    cacheKey: 'std-fracture-shard',
    worldScale: 0.75,
    mossStrength: 0.24,
    mossHeight: 2.4,
    stainStrength: 0.18,
    edgeStrength: 0.30,
    sunsetRim: 0.38,
    creviceInk: 0.32,
    respectInnerFace: true,
  });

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
    normalScale: new Vector2(1.24, 1.24),
    roughnessMap: stoneTex.roughness,
    roughness: 0.87,
    metalness: 0.04,
  });
  applyStandardStoneShader(archFrameMat, {
    cacheKey: 'std-arch-frame',
    worldScale: 0.80, mossStrength: 0.28, mossHeight: 3.0, stainStrength: 0.42, edgeStrength: 0.44, sunsetRim: 0.44, creviceInk: 0.42,
  });

  const stoneDetailMat = new MeshStandardMaterial({
    color: '#ffffff',
    vertexColors: true,
    map: stoneTex.albedo,
    normalMap: stoneTex.normal,
    normalScale: new Vector2(1.3, 1.3),
    roughnessMap: stoneTex.roughness,
    roughness: 0.89,
    metalness: 0.04,
  });
  applyStandardStoneShader(stoneDetailMat, {
    cacheKey: 'std-stone-detail',
    worldScale: 0.90, mossStrength: 0.42, mossHeight: 4.5, stainStrength: 0.40, edgeStrength: 0.40, sunsetRim: 0.44, creviceInk: 0.44,
  });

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
