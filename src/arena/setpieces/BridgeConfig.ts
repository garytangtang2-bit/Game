import { Color, DoubleSide, MeshStandardMaterial, ShaderMaterial, Vector2, Vector3 } from 'three';
import { applyPainterlyDetailShader, applyStandardStoneShader } from '../destruction/StoneSurfacePatch';
import { islandEdgeRadius, sampleBaseIslandHeight } from '../islandGeo';
import { getStoneTextures } from '../ProceduralStoneTex';
import { AQUEDUCT_WATER_FRAG, AQUEDUCT_WATER_VERT } from './AqueductWaterShader';
import type { BridgeBucketRole } from './BridgeAssembler';

export interface StoneBridgeConfig {
  readonly id: string;
  readonly label: string;
  /** 主島懸崖起點方位角（rad） */
  readonly cliffAngle: number;
  /** 橋軸延伸偏航微調（rad） */
  readonly yawOffset: number;
  /** 完整石拱孔數（另加末端 1 座殘破懸空斷拱） */
  readonly intactArches: number;
  readonly segLen: number;
  readonly width: number;
  readonly pierDrop: number;
  /** 是否含橋面水道石槽與溢流細瀑布 */
  readonly hasAqueduct: boolean;
  /** 側槽溢流缺口所在側（+1 或 -1，與欄杆缺口嚴格對齊，避免水從牆身穿出） */
  readonly spillSide: 1 | -1;
  readonly seed: number;
}

/**
 * 兩座從主島草地邊緣平順延伸而出的多拱石橋／水道（避開原有 3 條衛星島橋與全部古堡建築）：
 * 1) 西北多拱石水道斷橋：位於西牆與西北衛星橋間開闊豁口，由主島中心可直接見到橋口與 5 拱剪影；
 * 2) 東側殘破四拱石橋：位於東牆與東北衛星橋間豁口，拱洞與橋墩高出雲海清晰可見。
 */
export const STONE_BRIDGE_CONFIGS: readonly StoneBridgeConfig[] = [
  {
    id: 'bridge-west-aqueduct',
    label: '西北多拱石水道斷橋',
    cliffAngle: -2.52,
    yawOffset: 0.06,
    intactArches: 4,
    segLen: 7.4,
    width: 4.5,
    pierDrop: 25.5,
    hasAqueduct: true,
    spillSide: 1,
    seed: 1031,
  },
  {
    id: 'bridge-east-viaduct',
    label: '東側殘破四拱石橋',
    cliffAngle: -0.58,
    yawOffset: -0.10,
    intactArches: 3,
    segLen: 7.2,
    width: 4.2,
    pierDrop: 24.5,
    hasAqueduct: true,
    spillSide: -1,
    seed: 2089,
  },
];

/**
 * 依主島懸崖角度計算橋頭錨點：
 * 取樣島內草坡邊緣高度（r = edge - 6.5）並確保橋面與主島草地平齊（y >= 0.75 m），
 * 使整座拱橋與拱洞完全懸於雲海之上（y = -4.6..-11 m 以下），玩家在島上可見清晰橋口。
 */
export function resolveBridgeAnchor(cfg: StoneBridgeConfig): {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly rotY: number;
  readonly dirX: number;
  readonly dirZ: number;
} {
  const edgeR = islandEdgeRadius(cfg.cliffAngle);
  const startR = edgeR - 4.6;
  const x = Math.cos(cfg.cliffAngle) * startR;
  const z = Math.sin(cfg.cliffAngle) * startR;
  const innerR = edgeR - 7.0;
  const innerH = sampleBaseIslandHeight(Math.cos(cfg.cliffAngle) * innerR, Math.sin(cfg.cliffAngle) * innerR);
  const y = Math.max(0.75, innerH + 0.25);
  const outAngle = cfg.cliffAngle + cfg.yawOffset;
  const dirX = Math.cos(outAngle);
  const dirZ = Math.sin(outAngle);
  // Three.js Euler(0, rotY, 0) 令本地 +X 指向 (cos(rotY), 0, -sin(rotY))，故取 -atan2(dirZ, dirX)
  const rotY = -Math.atan2(dirZ, dirX);
  return { x, y, z, rotY, dirX, dirZ };
}

export interface BridgeMaterialSet {
  readonly buckets: Readonly<Record<BridgeBucketRole, MeshStandardMaterial>>;
  readonly waterMat: ShaderMaterial;
  dispose(): void;
}

/** 建立與 T10a 一致之石橋材質組（直接重用 applyStandardStoneShader 與 getStoneTextures） */
export function createBridgeMaterials(sunDir: Vector3): BridgeMaterialSet {
  const tex = getStoneTextures();
  const sun = sunDir.clone().normalize();

  const stone = new MeshStandardMaterial({
    color: '#ffffff',
    vertexColors: true,
    map: tex.albedo,
    normalMap: tex.normal,
    normalScale: new Vector2(1.30, 1.30),
    roughnessMap: tex.roughness,
    roughness: 0.91,
    metalness: 0.03,
  });
  applyStandardStoneShader(stone, {
    cacheKey: 't10c-bridge-stone',
    worldScale: 0.64,
    mossStrength: 0.36,
    mossHeight: 1.8,
    stainStrength: 0.34,
    edgeStrength: 0.36,
    sunsetRim: 0.44,
    creviceInk: 0.40,
    sunDir: sun,
  });

  const mossTrim = new MeshStandardMaterial({
    color: '#ffffff',
    vertexColors: true,
    map: tex.albedo,
    normalMap: tex.normal,
    normalScale: new Vector2(1.36, 1.36),
    roughnessMap: tex.roughness,
    roughness: 0.94,
    metalness: 0.02,
  });
  applyStandardStoneShader(mossTrim, {
    cacheKey: 't10c-bridge-moss',
    worldScale: 0.72,
    mossStrength: 0.72,
    mossHeight: 4.0,
    stainStrength: 0.28,
    edgeStrength: 0.42,
    sunsetRim: 0.42,
    creviceInk: 0.42,
    sunDir: sun,
  });

  const banner = new MeshStandardMaterial({
    color: '#ffffff',
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.06,
    side: DoubleSide,
  });
  applyPainterlyDetailShader(banner, {
    cacheKey: 't10c-bridge-banner',
    grainScale: 2.2,
    washStrength: 0.24,
    sunsetRim: 0.46,
    creviceInk: 0.22,
  });

  // 水道流水：半透明（透出槽底濕石）、唔寫深度；forceSinglePass 令 DoubleSide 透明仍然只得 1 個 draw call
  // 顏色經 Color 由 sRGB hex 轉線性，經 ACES + sRGB 輸出後接近原 hex（青藍水體，唔再係白紙）
  const waterMat = new ShaderMaterial({
    name: 'SetpieceAqueductWater',
    transparent: true,
    depthWrite: false,
    forceSinglePass: true,
    side: DoubleSide,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: sun.clone() },
      uFogColor: { value: new Color('#b892d4') },
      uFogDensity: { value: 0.0017 },
      uColDeep: { value: new Color('#1d6a80') },
      uColBody: { value: new Color('#3a9db0') },
      uColPale: { value: new Color('#8fd8d6') },
      uColFoam: { value: new Color('#eef8f5') },
      uGlintGold: { value: new Color('#ffd49a') },
      uGlintPink: { value: new Color('#ff9fb6') },
    },
    vertexShader: AQUEDUCT_WATER_VERT,
    fragmentShader: AQUEDUCT_WATER_FRAG,
  });

  return {
    buckets: { stone, mossTrim, banner },
    waterMat,
    dispose(): void {
      stone.dispose();
      mossTrim.dispose();
      banner.dispose();
      waterMat.dispose();
    },
  };
}
