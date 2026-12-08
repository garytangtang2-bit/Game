import { type Camera, Group, Vector3 } from 'three';
import { InstancedBannerPosts } from '../objects/BannerPostProp';
import { generateIslandPropLayout, type PlacedItem } from '../objects/IslandPropLayout';
import { InstancedLibraryProp } from '../objects/ObjectLibrary';
import { InstancedStoneLanterns } from '../objects/StoneLanternProp';
import { InstancedWindBushes } from '../objects/WindBushProp';
import type { QualityLevel } from '../render/Quality';
import { buildPlazaSlabs } from './PlazaSlabs';

export interface PropExclusion {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

export interface IslandPropsStats {
  readonly drawCalls: number;
  readonly triangles: number;
}

function createSlabRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function fillLibraryProp(prop: InstancedLibraryProp, items: readonly PlacedItem[]): void {
  for (const item of items) prop.add(item.matrix, item.tint);
  prop.build();
}

/**
 * 00GameDevs 標準主浮空島道具系統（全實例化，每種材質 1 draw call）：
 * - 稜角岩群（島緣懸崖剝落岩＋草坡散岩）
 * - 風吹圓冠樹、風吹灌木、草叢、花叢（vertex shader 風場＋夕陽色調）
 * - 古堡周邊木箱、木桶、木柵欄
 * - 主視覺風格石燈（閃爍暖焰）與紅底金徽旗柱（風飄旗布）
 */
export class IslandProps {
  readonly group = new Group();
  private readonly libProps: InstancedLibraryProp[];
  private readonly rocksProp: InstancedLibraryProp;
  private readonly bushes: InstancedWindBushes;
  private readonly lanterns: InstancedStoneLanterns;
  private readonly banners: InstancedBannerPosts;
  private quality: QualityLevel = 'medium';
  private readonly tmpCamPos = new Vector3();
  private readonly tmpCamFwd = new Vector3();
  private readonly lastCamPos = new Vector3(9999, 9999, 9999);
  private readonly lastCamFwd = new Vector3();

  constructor(exclusions: readonly PropExclusion[]) {
    this.group.name = 'islandProps';
    const layout = generateIslandPropLayout(exclusions);

    // 7 種 00GameDevs 庫物件（套用夕陽浮空島暖紫灰／金綠／舊木調色盤）
    const rocks = new InstancedLibraryProp('angular-rock', {
      palette: { primary: '#8b7f92', secondary: '#b6a496', accent: '#6d7e58' },
      castShadow: true, receiveShadow: true,
    });
    const trees = new InstancedLibraryProp('round-tree', {
      palette: { primary: '#d8a33a', secondary: '#6b4938', accent: '#f2cf6c' },
      castShadow: false, receiveShadow: true,
    });
    const grass = new InstancedLibraryProp('grass-clump', {
      palette: { primary: '#79ab38', secondary: '#4f7a2c', accent: '#d4bf54' },
      castShadow: false, receiveShadow: true,
    });
    const flowers = new InstancedLibraryProp('flower-clump', {
      palette: { primary: '#f5c5a8', secondary: '#5c8e3c', accent: '#f6d86e' },
      castShadow: false, receiveShadow: true,
    });
    // 細小道具（木箱、木桶、柵欄）排除陰影投射以省 shadow map draw calls；大塊岩石保留陰影
    const crates = new InstancedLibraryProp('wooden-crate', {
      palette: { primary: '#9e724d', secondary: '#6d4c38', accent: '#5f5a68' },
      castShadow: false, receiveShadow: true,
    });
    const barrels = new InstancedLibraryProp('wooden-barrel', {
      palette: { primary: '#966945', secondary: '#684734', accent: '#55505e' },
      castShadow: false, receiveShadow: true,
    });
    const fences = new InstancedLibraryProp('wooden-fence', {
      palette: { primary: '#a47d58', secondary: '#735540', accent: '#6c7666' },
      castShadow: false, receiveShadow: true,
    });

    fillLibraryProp(rocks, layout.rocks);
    fillLibraryProp(trees, layout.trees);
    fillLibraryProp(grass, layout.grass);
    fillLibraryProp(flowers, layout.flowers);
    fillLibraryProp(crates, layout.crates);
    fillLibraryProp(barrels, layout.barrels);
    fillLibraryProp(fences, layout.fences);
    this.rocksProp = rocks;
    this.libProps = [rocks, trees, grass, flowers, crates, barrels, fences];

    this.bushes = new InstancedWindBushes(['#5aa632', '#644838', '#c6cf48']);
    for (const item of layout.bushes) this.bushes.add(item.matrix, item.tint);
    this.bushes.build();

    this.lanterns = new InstancedStoneLanterns();
    for (const item of layout.lanterns) this.lanterns.add(item.matrix);
    this.lanterns.build();

    this.banners = new InstancedBannerPosts();
    for (const item of layout.banners) this.banners.add(item.matrix);
    this.banners.build();

    for (const prop of this.libProps) this.group.add(prop.group);
    this.group.add(this.bushes.group, this.lanterns.group, this.banners.group);

    // 保留舊 plazaSlabs 掛載（由 T9b2r 的 ArenaGround 自動隱藏，不更動其接線）
    this.group.add(buildPlazaSlabs(createSlabRng(20261208)));
  }

  /** 依畫質調整實例顯示比例（低畫質減半道具數，只改 count 不重建） */
  applyQuality(level: QualityLevel): void {
    this.quality = level;
    const frac = level === 'low' ? 0.42 : level === 'medium' ? 0.85 : 1.0;
    for (const prop of this.libProps) prop.applyVisibleFraction(frac);
    // 低畫質連大岩石亦停投陰影以節省 shadow pass
    this.rocksProp.setCastShadow(level !== 'low');
    this.bushes.applyVisibleFraction(frac);
    this.lanterns.applyVisibleFraction(level === 'low' ? 0.5 : 1.0);
    this.banners.applyVisibleFraction(level === 'low' ? 0.5 : 1.0);
    this.lastCamPos.set(9999, 9999, 9999);
  }

  setAtmosphere(sunDir: Vector3, fogColor: string, fogDensity: number): void {
    for (const prop of this.libProps) prop.setAtmosphere(sunDir, fogColor, fogDensity);
    this.bushes.setAtmosphere(sunDir, fogColor, fogDensity);
    this.banners.setAtmosphere(sunDir, fogColor, fogDensity);
  }

  update(dt: number, camera?: Camera): void {
    if (camera) {
      this.tmpCamPos.setFromMatrixPosition(camera.matrixWorld);
      camera.getWorldDirection(this.tmpCamFwd);
      const moved = this.tmpCamPos.distanceToSquared(this.lastCamPos) > 0.49
        || this.tmpCamFwd.dot(this.lastCamFwd) < 0.996;
      if (moved) {
        this.lastCamPos.copy(this.tmpCamPos);
        this.lastCamFwd.copy(this.tmpCamFwd);
        const low = this.quality === 'low';
        const high = this.quality === 'high';
        const smallDist = low ? 24 : high ? 62 : 38;
        const midDist = low ? 32 : high ? 75 : 48;
        const largeDist = low ? 48 : high ? 95 : 68;
        for (const prop of this.libProps) {
          const d = prop.id === 'flower-clump' || prop.id === 'grass-clump'
            ? smallDist
            : prop.id === 'wooden-crate' || prop.id === 'wooden-barrel' || prop.id === 'wooden-fence'
              ? midDist
              : largeDist;
          prop.updateCulling(this.tmpCamPos, this.tmpCamFwd, d);
        }
        this.bushes.updateCulling(
          this.tmpCamPos, this.tmpCamFwd,
          low ? 14 : high ? 40 : 22,
          low ? 36 : high ? 75 : 52,
        );
      }
    }
    for (const prop of this.libProps) prop.update(dt);
    this.bushes.update(dt);
    this.lanterns.update(dt);
    this.banners.update(dt);
  }

  getStats(): IslandPropsStats {
    let drawCalls = this.bushes.drawCalls + this.lanterns.drawCalls + this.banners.drawCalls;
    let triangles = this.bushes.visibleTriangles + this.lanterns.visibleTriangles + this.banners.visibleTriangles;
    for (const prop of this.libProps) {
      drawCalls += prop.drawCalls;
      triangles += prop.visibleTriangles;
    }
    return { drawCalls, triangles };
  }

  dispose(): void {
    for (const prop of this.libProps) prop.dispose();
    this.bushes.dispose();
    this.lanterns.dispose();
    this.banners.dispose();
    this.group.clear();
  }
}

export function buildIslandProps(exclusions: readonly PropExclusion[]): Group {
  return new IslandProps(exclusions).group;
}
