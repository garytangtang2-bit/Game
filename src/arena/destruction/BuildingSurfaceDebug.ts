import { Mesh, type Camera, type Material, type Object3D, type WebGLRenderer } from 'three';
import type { QualityLevel } from '../../render/Quality';
import { getBuildingCloseupSpots, type BuildingCloseupSpot } from './arenaBuildings';
import { BUILDING_SHARD_CACHE_KEY, BUILDING_STONE_CACHE_KEY } from './BuildingStoneShader';

/** window.__game.debugBuildingSurface() 回傳結構 */
export interface BuildingSurfaceDebugReport {
  readonly quality: QualityLevel;
  readonly materialCount: number;
  readonly materialBreakdown: {
    readonly bricks: number;
    readonly archParts: number;
    readonly fractureShards: number;
    readonly decorAndOther: number;
  };
  readonly materials: readonly {
    readonly name: string;
    readonly type: string;
    readonly cacheKey: string;
    readonly usesBuildingStoneShader: boolean;
  }[];
  readonly programCount: number;
  readonly buildingProgramCount: number;
  readonly uniqueBuildingCacheKeys: readonly string[];
  readonly triplanarTexture: { readonly size: number; readonly mipmapped: boolean };
  readonly closeupShots: readonly BuildingCloseupSpot[];
  readonly focusedShot: BuildingCloseupSpot | null;
}

/** 遍歷建築破壞系統群組，統計實際使用材質數、編譯 program 數與 2–6 m 近距截圖建議點位 */
export function collectBuildingSurfaceReport(opts: {
  readonly destructionGroup: Object3D;
  readonly renderer: WebGLRenderer;
  readonly camera: Camera;
  readonly quality: QualityLevel;
  readonly focus?: number | string;
  readonly renderOnce?: () => void;
}): BuildingSurfaceDebugReport {
  const { destructionGroup, renderer, camera, quality, focus, renderOnce } = opts;
  const seen = new Set<Material>();
  const brickMats = new Set<Material>();
  const archMats = new Set<Material>();
  const shardMats = new Set<Material>();
  const otherMats = new Set<Material>();
  const cacheKeys = new Set<string>();

  const registerMat = (mat: Material, meshName: string): void => {
    seen.add(mat);
    if (meshName.startsWith('bricks_')) brickMats.add(mat);
    else if (meshName.startsWith('arch_')) archMats.add(mat);
    else if (meshName.includes('Shard')) shardMats.add(mat);
    else otherMats.add(mat);
    const key = typeof mat.customProgramCacheKey === 'function' ? mat.customProgramCacheKey() : '';
    if (key) cacheKeys.add(key);
  };

  destructionGroup.traverse((obj) => {
    if (!(obj instanceof Mesh)) return;
    const mat = obj.material as Material | Material[] | undefined;
    if (!mat) return;
    if (Array.isArray(mat)) {
      for (const m of mat) registerMat(m, obj.name);
    } else {
      registerMat(mat, obj.name);
    }
  });

  const materials = Array.from(seen).map((m) => {
    const key = typeof m.customProgramCacheKey === 'function' ? m.customProgramCacheKey() : '';
    const usesStone = key.includes(BUILDING_STONE_CACHE_KEY) || key.includes(BUILDING_SHARD_CACHE_KEY);
    return {
      name: m.name || m.type,
      type: m.type,
      cacheKey: key,
      usesBuildingStoneShader: usesStone,
    };
  });

  const programs = renderer.info.programs ?? [];
  const uniqueBuildingCacheKeys = Array.from(cacheKeys);
  const buildingProgramCount = programs.filter((p) => {
    const ck = p.cacheKey ?? '';
    return ck.includes(BUILDING_STONE_CACHE_KEY) || ck.includes(BUILDING_SHARD_CACHE_KEY);
  }).length;

  const closeupShots = getBuildingCloseupSpots();
  let focusedShot: BuildingCloseupSpot | null = null;
  if (focus !== undefined) {
    focusedShot = typeof focus === 'number'
      ? (closeupShots[focus] ?? null)
      : (closeupShots.find((s) => s.id === focus) ?? null);
    if (focusedShot) {
      camera.position.set(focusedShot.cameraPos.x, focusedShot.cameraPos.y, focusedShot.cameraPos.z);
      camera.lookAt(focusedShot.lookAt.x, focusedShot.lookAt.y, focusedShot.lookAt.z);
      camera.updateMatrixWorld(true);
      renderOnce?.();
    }
  }

  return {
    quality,
    materialCount: seen.size,
    materialBreakdown: {
      bricks: brickMats.size,
      archParts: archMats.size,
      fractureShards: shardMats.size,
      decorAndOther: otherMats.size,
    },
    materials,
    programCount: programs.length,
    buildingProgramCount,
    uniqueBuildingCacheKeys,
    triplanarTexture: { size: 512, mipmapped: true },
    closeupShots,
    focusedShot,
  };
}
