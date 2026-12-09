import {
  DoubleSide, LinearFilter, LinearMipmapLinearFilter, MeshStandardMaterial, Vector2,
} from 'three';
import {
  getFractureAtlasTextures, getSlateRoofTextures, getStoneTextures, getWoodGateTextures,
  type StoneTextureSet,
} from '../ProceduralStoneTex';
import {
  applyBuildingStoneShader, BUILDING_SHARD_CACHE_KEY, BUILDING_STONE_CACHE_KEY,
} from './BuildingStoneShader';
import { applyPainterlyDetailShader } from './StoneSurfacePatch';
import type { ArchPartKind, BrickMaterialKind } from './types';

/** 開啟貼圖 mipmap、三線性過濾與各向異性過濾，徹底消除斜角模糊與遠距磚面高光閃點 */
function enableSmoothMipmaps(texSet: StoneTextureSet): void {
  texSet.albedo.anisotropy = 4;
  for (const tex of [texSet.normal, texSet.roughness]) {
    tex.anisotropy = 4;
    if (!tex.generateMipmaps) {
      tex.generateMipmaps = true;
      tex.minFilter = LinearMipmapLinearFilter;
      tex.magFilter = LinearFilter;
      tex.needsUpdate = true;
    }
  }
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
      name: 'BuildingBrickStone',
      color: '#ffffff',
      vertexColors: true,
      normalMap: stoneTex.normal,
      normalScale: new Vector2(0.46, 0.46),
      roughnessMap: stoneTex.roughness,
      roughness: 0.92,
      metalness: 0.01,
    }),
    moss: new MeshStandardMaterial({
      name: 'BuildingBrickMoss',
      color: '#ffffff',
      vertexColors: true,
      normalMap: stoneTex.normal,
      normalScale: new Vector2(0.48, 0.48),
      roughnessMap: stoneTex.roughness,
      roughness: 0.94,
      metalness: 0.01,
    }),
    trim: new MeshStandardMaterial({
      name: 'BuildingBrickTrim',
      color: '#ffffff',
      vertexColors: true,
      normalMap: stoneTex.normal,
      normalScale: new Vector2(0.42, 0.42),
      roughnessMap: stoneTex.roughness,
      roughness: 0.90,
      metalness: 0.02,
    }),
  };

  // T15a：全部建築石磚共用單一 WebGLProgram（BUILDING_STONE_CACHE_KEY），以 uniform 調控風化／青苔／崩角
  applyBuildingStoneShader(bricks.stone, {
    cacheKey: BUILDING_STONE_CACHE_KEY,
    mossStrength: 1.0,
    wetFootStrength: 0.95,
    contactAoStrength: 0.98,
    rainStreakStrength: 0.36,
    edgeWearStrength: 0.64,
    mortarStrength: 0.88,
    triplanarMasonry: 0.88,
    sunsetRim: 0.36,
    bounceStrength: 0.26,
  });

  applyBuildingStoneShader(bricks.moss, {
    cacheKey: BUILDING_STONE_CACHE_KEY,
    mossStrength: 1.55,
    wetFootStrength: 1.05,
    contactAoStrength: 1.0,
    rainStreakStrength: 0.30,
    edgeWearStrength: 0.46,
    mortarStrength: 0.92,
    triplanarMasonry: 0.82,
    sunsetRim: 0.30,
    bounceStrength: 0.24,
  });

  applyBuildingStoneShader(bricks.trim, {
    cacheKey: BUILDING_STONE_CACHE_KEY,
    mossStrength: 0.78,
    wetFootStrength: 0.85,
    contactAoStrength: 0.94,
    rainStreakStrength: 0.32,
    edgeWearStrength: 0.78,
    mortarStrength: 0.86,
    triplanarMasonry: 0.80,
    sunsetRim: 0.40,
    bounceStrength: 0.26,
  });

  // 石塊預切割碎片材質（與完整牆共用同一套 T15a 石面，內部斷面 aInner 更淺色、粗糙且無青苔）
  const stoneShard = new MeshStandardMaterial({
    name: 'BuildingStoneShard',
    color: '#ffffff',
    map: atlasTex.albedo,
    normalMap: atlasTex.normal,
    normalScale: new Vector2(0.64, 0.64),
    roughnessMap: atlasTex.roughness,
    roughness: 0.94,
    metalness: 0.01,
  });
  applyBuildingStoneShader(stoneShard, {
    cacheKey: BUILDING_SHARD_CACHE_KEY,
    mossStrength: 0.85,
    wetFootStrength: 0.75,
    contactAoStrength: 0.70,
    rainStreakStrength: 0.24,
    edgeWearStrength: 0.60,
    mortarStrength: 0.70,
    triplanarMasonry: 0.0,
    sunsetRim: 0.34,
    bounceStrength: 0.24,
    respectInnerFace: true,
  });

  // 深石板藍尖頂與瓦片碎片材質（圓錐與八角尖頂共用同一 cacheKey 節省 program）
  const makeSlateMat = (useVertColor: boolean, key: string, name: string): MeshStandardMaterial => {
    const m = new MeshStandardMaterial({
      name,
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
  const slateConeMat = makeSlateMat(true, 'std-roof-slate', 'BuildingRoofCone');
  const slateOctMat = makeSlateMat(true, 'std-roof-slate', 'BuildingRoofOct');
  const roofShard = makeSlateMat(false, 'std-roof-shard', 'BuildingRoofShard');

  // 屋頂鍛鐵尖刺與壁掛鍛鐵支架／旗桿（共用同一 cacheKey，含金屬筆觸與夕陽暖邊）
  const finialMat = new MeshStandardMaterial({
    name: 'BuildingIronFinial',
    color: '#ffffff',
    vertexColors: true,
    roughness: 0.46,
    metalness: 0.74,
  });
  applyPainterlyDetailShader(finialMat, {
    cacheKey: 'std-iron-metal', grainScale: 2.8, washStrength: 0.18, sunsetRim: 0.50, creviceInk: 0.22,
  });

  const ironBracketMat = new MeshStandardMaterial({
    name: 'BuildingIronBracket',
    color: '#ffffff',
    vertexColors: true,
    roughness: 0.48,
    metalness: 0.72,
  });
  applyPainterlyDetailShader(ironBracketMat, {
    cacheKey: 'std-iron-metal', grainScale: 3.0, washStrength: 0.20, sunsetRim: 0.46, creviceInk: 0.26,
  });

  // 拱窗石框與石雕細部（與主磚共用同一套 T15a 石面著色器與 BUILDING_STONE_CACHE_KEY）
  const archFrameMat = new MeshStandardMaterial({
    name: 'BuildingArchFrame',
    color: '#ffffff',
    vertexColors: true,
    normalMap: stoneTex.normal,
    normalScale: new Vector2(0.42, 0.42),
    roughnessMap: stoneTex.roughness,
    roughness: 0.91,
    metalness: 0.02,
  });
  applyBuildingStoneShader(archFrameMat, {
    cacheKey: BUILDING_STONE_CACHE_KEY,
    mossStrength: 0.82,
    wetFootStrength: 0.75,
    contactAoStrength: 0.85,
    rainStreakStrength: 0.42,
    edgeWearStrength: 0.76,
    mortarStrength: 0.74,
    triplanarMasonry: 0.65,
    sunsetRim: 0.38,
    bounceStrength: 0.26,
  });

  const stoneDetailMat = new MeshStandardMaterial({
    name: 'BuildingStoneDetail',
    color: '#ffffff',
    vertexColors: true,
    normalMap: stoneTex.normal,
    normalScale: new Vector2(0.44, 0.44),
    roughnessMap: stoneTex.roughness,
    roughness: 0.92,
    metalness: 0.02,
  });
  applyBuildingStoneShader(stoneDetailMat, {
    cacheKey: BUILDING_STONE_CACHE_KEY,
    mossStrength: 1.15,
    wetFootStrength: 0.80,
    contactAoStrength: 0.85,
    rainStreakStrength: 0.40,
    edgeWearStrength: 0.72,
    mortarStrength: 0.76,
    triplanarMasonry: 0.55,
    sunsetRim: 0.38,
    bounceStrength: 0.26,
  });

  // 凹入暗窗與暖色發光窗
  const windowDarkMat = new MeshStandardMaterial({
    name: 'BuildingWindowDark',
    color: '#191a26', roughness: 0.42, metalness: 0.18,
  });
  const windowGlowMat = new MeshStandardMaterial({
    name: 'BuildingWindowGlow',
    color: '#ffcf7a', emissive: '#ff9632', emissiveIntensity: 1.85, roughness: 0.35, metalness: 0.05,
  });

  // 古堡重橡木門與劈裂木板碎片
  const makeWoodMat = (useVertColor: boolean, key: string, name: string): MeshStandardMaterial => {
    const m = new MeshStandardMaterial({
      name,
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
  const woodGateMat = makeWoodMat(true, 'std-wood-gate', 'BuildingWoodGate');
  const woodShard = makeWoodMat(false, 'std-wood-shard', 'BuildingWoodShard');

  // 懸垂常春藤葉串（雙面葉片＋水彩葉脈＋頂點著色微風擺動）
  const ivyStrandMat = new MeshStandardMaterial({
    name: 'BuildingIvyStrand',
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
