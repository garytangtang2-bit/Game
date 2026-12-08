import { type Camera, Group, InstancedMesh, Matrix4, Quaternion, Vector3 } from 'three';
import { InstancedBannerPosts } from '../objects/BannerPostProp';
import { generateIslandPropLayout, type PlacedItem } from '../objects/IslandPropLayout';
import { InstancedLibraryProp } from '../objects/ObjectLibrary';
import { InstancedStoneLanterns } from '../objects/StoneLanternProp';
import { InstancedWindBushes } from '../objects/WindBushProp';
import type { QualityLevel } from '../render/Quality';
import { islandEdgeRadius, sampleIslandHeight } from './islandGeo';
import { buildPlazaSlabs } from './PlazaSlabs';
import type { TerrainDeformEvent } from './terrain/types';

/** 彈坑內木箱／木桶／柵欄碎裂為物理木片之回呼 */
export type PropDebrisSpawner = (x: number, y: number, z: number, vx: number, vy: number, vz: number) => void;

type PropReactKind = 'rock' | 'vegetation' | 'wood' | 'stoneProp';

interface PropStampRecord {
  readonly cx: number;
  readonly cz: number;
  readonly radius: number;
  readonly depth: number;
  readonly dirX: number;
  readonly dirZ: number;
  readonly halfLen: number;
}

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
  private readonly lanternBaseMats: Matrix4[];
  private readonly bannerBaseMats: Matrix4[];
  private readonly woodPropCoords: { x: number; y: number; z: number; broken: boolean }[] = [];
  private readonly stamps: PropStampRecord[] = [];
  private quality: QualityLevel = 'medium';
  private readonly tmpCamPos = new Vector3();
  private readonly tmpCamFwd = new Vector3();
  private readonly lastCamPos = new Vector3(9999, 9999, 9999);
  private readonly lastCamFwd = new Vector3();
  private readonly tmpMat = new Matrix4();
  private readonly tmpPos = new Vector3();
  private readonly tmpQuat = new Quaternion();
  private readonly tmpScale = new Vector3();
  private readonly tmpTiltAxis = new Vector3();
  private readonly tmpTiltQ = new Quaternion();
  private readonly zeroMat = new Matrix4().makeScale(0, 0, 0);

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

    this.lanternBaseMats = layout.lanterns.map((it) => it.matrix.clone());
    this.bannerBaseMats = layout.banners.map((it) => it.matrix.clone());
    for (const list of [layout.crates, layout.barrels, layout.fences]) {
      for (const it of list) {
        this.tmpPos.setFromMatrixPosition(it.matrix);
        this.woodPropCoords.push({ x: this.tmpPos.x, y: this.tmpPos.y, z: this.tmpPos.z, broken: false });
      }
    }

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
    if (this.stamps.length > 0) this.applyStampsToAllGroups();
  }

  /** 地形變形反應：坑內植物／木箱移除或壓平、坑緣道具往外推傾並貼合新高度 */
  applyDeformation(ev: TerrainDeformEvent, spawnPropDebris?: PropDebrisSpawner): void {
    const rec: PropStampRecord = {
      cx: ev.center.x,
      cz: ev.center.z,
      radius: ev.radius,
      depth: ev.depth,
      dirX: ev.dirX,
      dirZ: ev.dirZ,
      halfLen: ev.length * 0.5,
    };
    if (this.stamps.length >= 48) this.stamps.shift();
    this.stamps.push(rec);

    // 彈坑內木箱、木桶與柵欄爆裂為物理木片
    if (spawnPropDebris && ev.depth >= 0.25) {
      const breakR = ev.radius * 0.9;
      for (const w of this.woodPropCoords) {
        if (w.broken) continue;
        const d = this.distToRecord(w.x, w.z, rec);
        if (d < breakR) {
          w.broken = true;
          const dx = w.x - rec.cx;
          const dz = w.z - rec.cz;
          const h = Math.hypot(dx, dz) || 1;
          const spd = Math.min(7.5, 2.2 + ev.depth * 1.4);
          spawnPropDebris(w.x, w.y + 0.45, w.z, (dx / h) * spd, 3.0 + ev.depth * 1.1, (dz / h) * spd);
        }
      }
    }

    // 先還原原始矩陣再套用所有印記，確保與視錐剔除完全冪等一致
    const frac = this.quality === 'low' ? 0.42 : this.quality === 'medium' ? 0.85 : 1.0;
    for (const prop of this.libProps) prop.applyVisibleFraction(frac);
    this.bushes.applyVisibleFraction(frac);
    this.applyStampsToAllGroups();
    this.lastCamPos.set(9999, 9999, 9999);
  }

  /** 對局重開時還原全部環境道具位置與可見狀態 */
  reset(): void {
    if (this.stamps.length === 0) return;
    this.stamps.length = 0;
    for (const w of this.woodPropCoords) w.broken = false;
    this.restoreStaticGroup(this.lanterns.group, this.lanternBaseMats);
    this.restoreStaticGroup(this.banners.group, this.bannerBaseMats);
    this.applyQuality(this.quality);
  }

  private distToRecord(x: number, z: number, r: PropStampRecord): number {
    const dx = x - r.cx;
    const dz = z - r.cz;
    if (r.halfLen <= 0.01) return Math.hypot(dx, dz);
    const along = Math.max(-r.halfLen, Math.min(r.halfLen, dx * r.dirX + dz * r.dirZ));
    return Math.hypot(dx - r.dirX * along, dz - r.dirZ * along);
  }

  private restoreStaticGroup(group: Group, baseMats: readonly Matrix4[]): void {
    group.traverse((o) => {
      if (!(o instanceof InstancedMesh)) return;
      const n = Math.min(o.count, baseMats.length);
      for (let i = 0; i < n; i++) o.setMatrixAt(i, baseMats[i]!);
      o.instanceMatrix.needsUpdate = true;
    });
  }

  private applyStampsToAllGroups(): void {
    for (const prop of this.libProps) {
      const kind: PropReactKind = prop.id === 'angular-rock'
        ? 'rock'
        : (prop.id === 'wooden-crate' || prop.id === 'wooden-barrel' || prop.id === 'wooden-fence')
          ? 'wood'
          : 'vegetation';
      this.deformGroupMeshes(prop.group, kind, null);
    }
    this.deformGroupMeshes(this.bushes.group, 'vegetation', null);
    this.deformGroupMeshes(this.lanterns.group, 'stoneProp', this.lanternBaseMats);
    this.deformGroupMeshes(this.banners.group, 'stoneProp', this.bannerBaseMats);
  }

  private deformGroupMeshes(group: Group, kind: PropReactKind, baseMats: readonly Matrix4[] | null): void {
    if (this.stamps.length === 0) return;
    group.traverse((o) => {
      if (!(o instanceof InstancedMesh) || o.count === 0) return;
      let dirty = false;
      for (let i = 0; i < o.count; i++) {
        if (baseMats && i < baseMats.length) this.tmpMat.copy(baseMats[i]!);
        else o.getMatrixAt(i, this.tmpMat);
        this.tmpMat.decompose(this.tmpPos, this.tmpQuat, this.tmpScale);
        if (this.tmpScale.x < 1e-4) continue;

        let removed = false;
        let modified = false;
        for (let si = 0; si < this.stamps.length; si++) {
          const st = this.stamps[si]!;
          const d = this.distToRecord(this.tmpPos.x, this.tmpPos.z, st);
          const rimOuter = st.radius * 1.48;
          if (d > rimOuter) continue;

          if (d < st.radius * 0.88) {
            if (kind === 'rock') {
              // 稜角岩滑入新坑底並微傾
              this.tmpPos.y = sampleIslandHeight(this.tmpPos.x, this.tmpPos.z) - 0.14 * this.tmpScale.y;
              modified = true;
            } else if (kind === 'vegetation' && d >= st.radius * 0.72) {
              // 內緣植物壓扁並貼合坑壁
              this.tmpScale.y *= 0.16;
              this.tmpPos.y = sampleIslandHeight(this.tmpPos.x, this.tmpPos.z) - 0.06;
              modified = true;
            } else {
              removed = true;
              break;
            }
          } else {
            // 坑緣道具受衝擊往外推開並外傾，貼齊隆起坑緣
            const t = (d - st.radius * 0.88) / Math.max(0.1, rimOuter - st.radius * 0.88);
            const dx = this.tmpPos.x - st.cx;
            const dz = this.tmpPos.z - st.cz;
            const hLen = Math.hypot(dx, dz) || 1;
            const nx = dx / hLen;
            const nz = dz / hLen;
            const push = (1 - t) * Math.min(2.2, st.depth * 0.72 + 0.55);
            let newX = this.tmpPos.x + nx * push;
            let newZ = this.tmpPos.z + nz * push;
            const rNew = Math.hypot(newX, newZ);
            const edgeLim = islandEdgeRadius(Math.atan2(newZ, newX)) - 1.4;
            if (rNew > edgeLim && rNew > 0.001) {
              const s = edgeLim / rNew;
              newX *= s;
              newZ *= s;
            }
            this.tmpPos.set(newX, sampleIslandHeight(newX, newZ) - 0.05, newZ);
            const tiltAng = (1 - t) * Math.min(0.48, 0.16 + st.depth * 0.12);
            this.tmpTiltAxis.set(-nz, 0, nx);
            this.tmpTiltQ.setFromAxisAngle(this.tmpTiltAxis, tiltAng);
            this.tmpQuat.premultiply(this.tmpTiltQ);
            modified = true;
          }
        }
        if (removed) {
          o.setMatrixAt(i, this.zeroMat);
          dirty = true;
        } else if (modified) {
          this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
          o.setMatrixAt(i, this.tmpMat);
          dirty = true;
        }
      }
      if (dirty) o.instanceMatrix.needsUpdate = true;
    });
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
        if (this.stamps.length > 0) this.applyStampsToAllGroups();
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
