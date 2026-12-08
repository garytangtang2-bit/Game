import { MeshStandardMaterial, Vector2 } from 'three';
import { addShaderPatch } from '../../render/ShaderPatches';
import {
  getFractureAtlasTextures, getSlateRoofTextures, getStoneTextures, getWoodGateTextures,
} from '../ProceduralStoneTex';
import type { ArchPartKind, BrickMaterialKind } from './types';

/** 破壞系統所有 PBR 材質集合（靜止磚、建築細節部件、預切割碎片） */
export interface DestructionMaterialSet {
  readonly bricks: Record<BrickMaterialKind, MeshStandardMaterial>;
  readonly archParts: Record<ArchPartKind, MeshStandardMaterial>;
  readonly stoneShard: MeshStandardMaterial;
  readonly roofShard: MeshStandardMaterial;
  readonly woodShard: MeshStandardMaterial;
  dispose: () => void;
}

/**
 * 建立破壞系統全套程序化 PBR 材質：
 * - 石塊碎片採用雙半區圖集＋頂點屬性 `aInner` 修補：外牆保留實例石色／青苔色，
 *   內部劈裂斷面自動轉為淺暖灰高粗糙新鮮石灰岩斷面，單一 Draw Call 達成雙材質效果。
 */
export function createDestructionMaterials(): DestructionMaterialSet {
  const stoneTex = getStoneTextures();
  const atlasTex = getFractureAtlasTextures();
  const slateTex = getSlateRoofTextures();
  const woodTex = getWoodGateTextures();

  const bricks: Record<BrickMaterialKind, MeshStandardMaterial> = {
    stone: new MeshStandardMaterial({
      color: '#ffffff',
      map: stoneTex.albedo,
      normalMap: stoneTex.normal,
      normalScale: new Vector2(1.25, 1.25),
      roughnessMap: stoneTex.roughness,
      roughness: 0.92,
      metalness: 0.03,
    }),
    moss: new MeshStandardMaterial({
      color: '#ffffff',
      map: stoneTex.albedo,
      normalMap: stoneTex.normal,
      normalScale: new Vector2(1.3, 1.3),
      roughnessMap: stoneTex.roughness,
      roughness: 0.96,
      metalness: 0.02,
    }),
    trim: new MeshStandardMaterial({
      color: '#ffffff',
      map: stoneTex.albedo,
      normalMap: stoneTex.normal,
      normalScale: new Vector2(1.18, 1.18),
      roughnessMap: stoneTex.roughness,
      roughness: 0.87,
      metalness: 0.05,
    }),
  };

  // 石塊預切割碎片材質（外牆面 u∈[0,0.5]，新鮮淺色粗糙斷面 u∈[0.5,1.0]）
  const stoneShard = new MeshStandardMaterial({
    color: '#ffffff',
    map: atlasTex.albedo,
    normalMap: atlasTex.normal,
    normalScale: new Vector2(1.45, 1.45),
    roughnessMap: atlasTex.roughness,
    roughness: 0.96,
    metalness: 0.02,
  });
  addShaderPatch(
    stoneShard,
    (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aInner;')
        .replace(
          '#include <color_vertex>',
          `#include <color_vertex>
#if defined( USE_COLOR ) || defined( USE_INSTANCING_COLOR )
  vColor.rgb = mix( vColor.rgb, vec3( 0.94, 0.90, 0.84 ), step( 0.5, aInner ) );
#endif`,
        );
    },
    'fracture-inner-face',
  );

  // 深石板藍尖頂與瓦片碎片共用材質
  const slateMat = new MeshStandardMaterial({
    color: '#ffffff',
    map: slateTex.albedo,
    normalMap: slateTex.normal,
    normalScale: new Vector2(1.35, 1.35),
    roughnessMap: slateTex.roughness,
    roughness: 0.80,
    metalness: 0.14,
  });
  const roofShard = slateMat.clone();

  // 屋頂鍛鐵尖刺（暗鐵金屬感）
  const finialMat = new MeshStandardMaterial({
    color: '#343a46',
    roughness: 0.46,
    metalness: 0.72,
  });

  // 拱窗石框（淺暖灰精雕窗框石）
  const archFrameMat = new MeshStandardMaterial({
    color: '#ffffff',
    map: stoneTex.albedo,
    normalMap: stoneTex.normal,
    normalScale: new Vector2(1.2, 1.2),
    roughnessMap: stoneTex.roughness,
    roughness: 0.88,
    metalness: 0.04,
  });

  // 凹入暗窗與暖色發光窗（emissive 觸發細緻 Bloom 琥珀窗光）
  const windowDarkMat = new MeshStandardMaterial({
    color: '#191a26',
    roughness: 0.42,
    metalness: 0.18,
  });
  const windowGlowMat = new MeshStandardMaterial({
    color: '#ffcf7a',
    emissive: '#ff9632',
    emissiveIntensity: 1.85,
    roughness: 0.35,
    metalness: 0.05,
  });

  // 古堡木門與劈裂木板碎片（橡木紋＋橫鍛鐵條＋鐵釘）
  const woodGateMat = new MeshStandardMaterial({
    color: '#ffffff',
    map: woodTex.albedo,
    normalMap: woodTex.normal,
    normalScale: new Vector2(1.35, 1.35),
    roughnessMap: woodTex.roughness,
    roughness: 0.84,
    metalness: 0.16,
  });
  const woodShard = woodGateMat.clone();

  const archParts: Record<ArchPartKind, MeshStandardMaterial> = {
    roofCone: slateMat,
    roofOct: slateMat.clone(),
    roofFinial: finialMat,
    archFrame: archFrameMat,
    windowDark: windowDarkMat,
    windowGlow: windowGlowMat,
    woodGate: woodGateMat,
  };

  const all: MeshStandardMaterial[] = [
    bricks.stone, bricks.moss, bricks.trim,
    stoneShard, roofShard, woodShard,
    archParts.roofCone, archParts.roofOct, archParts.roofFinial,
    archParts.archFrame, archParts.windowDark, archParts.windowGlow, archParts.woodGate,
  ];

  return {
    bricks,
    archParts,
    stoneShard,
    roofShard,
    woodShard,
    dispose: () => {
      for (const m of all) m.dispose();
    },
  };
}
