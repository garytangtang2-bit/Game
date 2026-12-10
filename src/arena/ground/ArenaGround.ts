import { type Camera, Group, HalfFloatType, type Scene, type Vector3, WebGLRenderTarget, type WebGLRenderer } from 'three';
import type { QualityLevel } from '../../render/Quality';
import type { TerrainDeformEvent } from '../terrain/types';
import { FlagstoneFloor, type TileDebrisSpawner } from './FlagstoneFloor';
import { GroundDetailsField } from './GroundDetailsField';
import { GroundMeadowField } from './GroundMeadowField';
import { applyGroundBaseTint } from './GroundSurfaceTint';
import { PainterlyGrassField } from './PainterlyGrassField';

export interface GroundHeightMetrics {
  readonly meadowGrassMaxM: number;
  readonly painterlyGrassMaxM: number;
  readonly flowerMaxM: number;
  readonly grassOverallMaxM: number;
}

export interface GroundMemoryBreakdownKB {
  readonly meadowKB: number;
  readonly painterlyKB: number;
  readonly detailsKB: number;
  readonly flagstonesKB: number;
  readonly totalKB: number;
}

export interface GroundFieldVisibility {
  readonly meadow?: boolean;
  readonly painterly?: boolean;
  readonly details?: boolean;
  readonly flagstones?: boolean;
}

export interface GroundStats {
  readonly meadowGrass: number;
  readonly painterlyGrass: number;
  readonly painterlyPatches: number;
  readonly painterlyFlowers: number;
  readonly flowers: number;
  readonly pebbles: number;
  readonly fallenLeaves: number;
  readonly mushrooms: number;
  readonly flagstones: number;
  readonly curbs: number;
  readonly roadsideGravel: number;
  readonly moss: number;
}

/**
 * 00GameDevs 標準競技場地面：
 * - 重刷主島頂面綠草地底色與石路泥土過渡（applyGroundBaseTint，0 額外 draw call）
 * - 自然彎曲缺角倒角石板、路緣殘石與石縫青苔（FlagstoneFloor，6 draw calls）
 * - 手繪風拂草地英雄叢（PainterlyGrassField）＋ 全島手繪風草毯（GroundMeadowField，4 draw calls）
 * - 地面微觀細節散佈：細花叢（4 色）、稜角碎石、落葉、細蘑菇（GroundDetailsField，4 draw calls）
 */
export class ArenaGround {
  readonly group = new Group();
  private readonly terrainGroup?: Group;
  private readonly flagstones: FlagstoneFloor;
  private readonly grass: PainterlyGrassField;
  private readonly meadow: GroundMeadowField;
  private readonly details: GroundDetailsField;

  constructor(terrainGroup?: Group, initialQuality: QualityLevel = 'medium') {
    this.group.name = 'arenaStandardGround';
    this.terrainGroup = terrainGroup;
    if (terrainGroup) {
      this.hideLegacySlabs(terrainGroup);
      applyGroundBaseTint(terrainGroup);
    }
    this.flagstones = new FlagstoneFloor(20260409);
    this.flagstones.applyQuality(initialQuality);
    this.grass = new PainterlyGrassField(607319, initialQuality);
    this.meadow = new GroundMeadowField(20261209, initialQuality);
    this.details = new GroundDetailsField(20261211, initialQuality);
    this.group.add(this.flagstones.group, this.meadow.group, this.grass.group, this.details.group);
  }

  /** 隱藏 IslandProps 建立的舊平面石板與舊版草叢，由新地面系統完全取代
   * GR3：lib-flower-clump（00GameDevs 花叢）唔再隱藏——已縮細改做草地／石罅點綴花（GroundDetailsField 嘅幼莖花埋喺草入面睇唔到） */
  private hideLegacySlabs(terrainGroup: Group): void {
    for (const legacyName of ['plazaSlabs', 'lib-grass-clump']) {
      const legacy = terrainGroup.getObjectByName(legacyName);
      if (legacy) legacy.visible = false;
    }
  }

  setSunDirection(dir: Vector3): void {
    this.meadow.setSunDirection(dir);
    this.details.setSunDirection(dir);
  }

  applyQuality(level: QualityLevel): void {
    // 若 ArenaTerrain 切換低畫質重建了頂面幾何，補刷綠草底色
    if (this.terrainGroup) applyGroundBaseTint(this.terrainGroup);
    this.flagstones.applyQuality(level);
    this.grass.applyQuality(level);
    this.meadow.applyQuality(level);
    this.details.applyQuality(level);
  }

  /** 開局材質預熱：暫時顯示全部地面細節與手繪草層並僅編譯 ArenaGround 子樹，避免中途卡頓與重複全場編譯 */
  prewarm(renderer: WebGLRenderer, camera: Camera, scene: Scene): void {
    const savedVis: [typeof this.group.children[number], boolean][] = [];
    this.group.traverse((obj) => {
      if (!obj.visible) {
        savedVis.push([obj, false]);
        obj.visible = true;
      }
    });
    // 喺 HalfFloat render target 下 compile：正式畫面經後處理畫落 render target，
    // 直接畫去畫面嘅 shader 版本（有 tone mapping、sRGB）用唔着，編譯咗只會拖慢開場
    const scratch = new WebGLRenderTarget(16, 16, { type: HalfFloatType });
    const prevTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(scratch);
    renderer.compile(this.group, camera, scene);
    renderer.setRenderTarget(prevTarget);
    scratch.dispose();
    for (const [obj, vis] of savedVis) obj.visible = vis;
  }

  /** 逐個子場開關可見性（除錯排查用） */
  setFieldVisibility(opts: GroundFieldVisibility): void {
    if (opts.meadow !== undefined) this.meadow.group.visible = opts.meadow;
    if (opts.painterly !== undefined) this.grass.group.visible = opts.painterly;
    if (opts.details !== undefined) this.details.group.visible = opts.details;
    if (opts.flagstones !== undefined) this.flagstones.group.visible = opts.flagstones;
  }

  /** 回傳地面草叢與花叢實際最大世界高度（單位：公尺） */
  getHeightMetrics(): GroundHeightMetrics {
    const meadowGrassMaxM = Number(this.meadow.getMaxWorldHeight().toFixed(3));
    const p = this.grass.getMaxHeights();
    const painterlyGrassMaxM = Number(p.grassMaxM.toFixed(3));
    const flowerMaxM = Number(Math.max(this.details.getMaxFlowerHeight(), p.flowerMaxM).toFixed(3));
    const grassOverallMaxM = Number(Math.max(meadowGrassMaxM, painterlyGrassMaxM).toFixed(3));
    return { meadowGrassMaxM, painterlyGrassMaxM, flowerMaxM, grassOverallMaxM };
  }

  /** 回傳地面各子系統常駐 JS TypedArray 緩衝記憶體估算（KB） */
  getMemoryBreakdownKB(): GroundMemoryBreakdownKB {
    const meadowKB = Number((this.meadow.estimateHeapBytes() / 1024).toFixed(1));
    const painterlyKB = Number((this.grass.estimateHeapBytes() / 1024).toFixed(1));
    const detailsKB = Number((this.details.estimateHeapBytes() / 1024).toFixed(1));
    const flagstonesKB = Number((this.flagstones.estimateHeapBytes() / 1024).toFixed(1));
    return {
      meadowKB,
      painterlyKB,
      detailsKB,
      flagstonesKB,
      totalKB: Number((meadowKB + painterlyKB + detailsKB + flagstonesKB).toFixed(1)),
    };
  }

  /** 將地形變形套用至石板、手繪草叢、全域草毯與花／碎石／落葉／蘑菇 */
  applyDeformation(ev: TerrainDeformEvent, spawnTileDebris?: TileDebrisSpawner): void {
    this.flagstones.applyDeformation(ev, spawnTileDebris);
    this.grass.applyDeformation(ev);
    this.meadow.applyDeformation(ev);
    this.details.applyDeformation(ev);
  }

  getStats(): GroundStats {
    const f = this.flagstones.getStats();
    const p = this.grass.getInstanceStats();
    const d = this.details.getStats();
    return {
      meadowGrass: this.meadow.activeInstanceCount,
      painterlyGrass: p.grassInstances,
      painterlyPatches: p.activePatches,
      painterlyFlowers: p.flowerInstances,
      flowers: d.flowers,
      pebbles: d.pebbles,
      fallenLeaves: d.fallenLeaves,
      mushrooms: d.mushrooms,
      flagstones: f.flagstones,
      curbs: f.curbs,
      roadsideGravel: f.roadsideGravel,
      moss: f.moss,
    };
  }

  reset(): void {
    this.flagstones.reset();
    this.grass.reset();
    this.meadow.reset();
    this.details.reset();
  }

  update(dt: number, camera?: Camera, playerPos?: Vector3, bossPos?: Vector3): void {
    this.flagstones.update(camera);
    this.grass.setCharacterPositions(playerPos, bossPos);
    this.grass.update(dt, camera);
    this.meadow.setCharacterPositions(playerPos, bossPos);
    this.meadow.update(dt);
    this.details.update(dt);
  }

  dispose(): void {
    this.flagstones.dispose();
    this.grass.dispose();
    this.meadow.dispose();
    this.details.dispose();
  }
}
