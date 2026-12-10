import { Box3, type Camera, Group, InstancedMesh, Matrix4, Quaternion, Vector3 } from 'three';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { CollisionGroups } from '../physics/Groups';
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
  /**
   * Gary 12-11「有啲建築會穿模」：木箱、木桶、木欄、石燈籠以前冇碰撞體，人同法術直穿。
   * 而家每個實例一個固定 cuboid 碰撞體（PROP 組：擋人擋彈、唔擋鏡頭），爆破範圍掃到就打碎。
   */
  private readonly solids: SolidProp[] = [];
  /** 已打碎道具位置（deformGroupMeshes 按位置隱藏；剔除重排實例次序都唔會錯） */
  private readonly brokenPoints: { x: number; z: number }[] = [];
  private physics: PhysicsWorld | null = null;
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

    // 碰撞體尺寸：每種道具模型本地包圍盒 × 實例矩陣（位置、旋轉、縮放）
    const woodLists: [InstancedLibraryProp, readonly { matrix: Matrix4 }[]][] = [
      [crates, layout.crates], [barrels, layout.barrels], [fences, layout.fences],
    ];
    let woodIdx = 0;
    for (const [prop, list] of woodLists) {
      const box = localBoundsOf(prop.group);
      for (const it of list) this.solids.push(makeSolid(it.matrix, box, 'wood', woodIdx++));
    }
    const lanternBox = localBoundsOf(this.lanterns.group);
    for (const m of this.lanternBaseMats) this.solids.push(makeSolid(m, lanternBox, 'stone', -1));

    this.banners = new InstancedBannerPosts();
    for (const item of layout.banners) this.banners.add(item.matrix);
    this.banners.build();

    for (const prop of this.libProps) this.group.add(prop.group);
    this.group.add(this.bushes.group, this.lanterns.group, this.banners.group);

    // 保留舊 plazaSlabs 掛載（由 T9b2r 的 ArenaGround 自動隱藏，不更動其接線）
    this.group.add(buildPlazaSlabs(createSlabRng(20261208)));
  }

  /** 為可打碎道具建立物理碰撞體（ArenaLevel 喺物理世界準備好後呼叫；reset 會重建） */
  attachPhysics(physics: PhysicsWorld): void {
    this.physics = physics;
    for (const sp of this.solids) this.createCollider(sp);
  }

  private createCollider(sp: SolidProp): void {
    if (!this.physics || sp.colliderHandle >= 0 || sp.halfX < 0.05) return;
    const R = this.physics.R;
    const body = this.physics.world.createRigidBody(
      R.RigidBodyDesc.fixed().setTranslation(sp.cx, sp.cy, sp.cz)
        .setRotation({ x: sp.qx, y: sp.qy, z: sp.qz, w: sp.qw }),
    );
    const col = this.physics.world.createCollider(
      R.ColliderDesc.cuboid(sp.halfX, sp.halfY, sp.halfZ).setCollisionGroups(CollisionGroups.prop),
      body,
    );
    sp.bodyHandle = body.handle;
    sp.colliderHandle = col.handle;
  }

  private removeCollider(sp: SolidProp): void {
    if (!this.physics || sp.bodyHandle < 0) return;
    const body = this.physics.world.getRigidBody(sp.bodyHandle);
    if (body) this.physics.world.removeRigidBody(body);
    sp.bodyHandle = -1;
    sp.colliderHandle = -1;
  }

  /**
   * 爆破打碎（DestructionSystem.onExplode）：中心半徑 + 0.5 m 內嘅道具碎開、噴木碎、拎走碰撞體。
   * 普攻命中道具會喺命中點 explode（半徑 0.9），即係一發打碎一個。
   */
  breakNear(center: Vector3, radius: number, spawnPropDebris?: PropDebrisSpawner): number {
    let n = 0;
    const r = radius + 0.5;
    for (const sp of this.solids) {
      if (sp.broken) continue;
      const dx = sp.cx - center.x;
      const dz = sp.cz - center.z;
      if (dx * dx + dz * dz > r * r || Math.abs(sp.cy - center.y) > r + sp.halfY) continue;
      this.breakSolid(sp, spawnPropDebris, dx, dz);
      n++;
    }
    if (n > 0) {
      this.applyStampsToAllGroups();
      this.lastCamPos.set(9999, 9999, 9999);
    }
    return n;
  }

  private breakSolid(sp: SolidProp, spawnPropDebris: PropDebrisSpawner | undefined, dx: number, dz: number): void {
    sp.broken = true;
    if (sp.woodIdx >= 0) this.woodPropCoords[sp.woodIdx]!.broken = true;
    this.brokenPoints.push({ x: sp.px, z: sp.pz });
    this.removeCollider(sp);
    if (spawnPropDebris) {
      const h = Math.hypot(dx, dz) || 1;
      // 一個道具噴 2 組碎片（木箱木桶木片；燈籠都用同一套碎片，顏色偏木但細件睇唔出）
      spawnPropDebris(sp.cx, sp.cy + 0.2, sp.cz, (dx / h) * 3.2, 3.4, (dz / h) * 3.2);
      spawnPropDebris(sp.cx, sp.cy + 0.5, sp.cz, (dx / h) * 1.6 + 0.8, 4.2, (dz / h) * 1.6 - 0.8);
    }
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
          const sp = this.solids.find((q) => q.woodIdx === this.woodPropCoords.indexOf(w));
          if (sp && !sp.broken) {
            sp.broken = true;
            this.brokenPoints.push({ x: sp.px, z: sp.pz });
            this.removeCollider(sp);
          }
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
    // 重開：打碎咗嘅道具同碰撞體全部還原
    for (const sp of this.solids) {
      if (!sp.broken) continue;
      sp.broken = false;
      this.createCollider(sp);
    }
    if (this.stamps.length === 0 && this.brokenPoints.length === 0) return;
    this.brokenPoints.length = 0;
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
    if (this.stamps.length === 0 && this.brokenPoints.length === 0) return;
    const breakable = kind === 'wood' || kind === 'stoneProp';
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
        if (breakable) {
          for (const bp of this.brokenPoints) {
            const ddx = this.tmpPos.x - bp.x;
            const ddz = this.tmpPos.z - bp.z;
            if (ddx * ddx + ddz * ddz < 0.09) { removed = true; break; }
          }
        }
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
        if (this.stamps.length > 0 || this.brokenPoints.length > 0) this.applyStampsToAllGroups();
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

/** 可打碎道具：碰撞體中心（世界）、旋轉、半尺寸；px/pz＝實例原點（隱藏配對用） */
interface SolidProp {
  readonly px: number;
  readonly pz: number;
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
  readonly qx: number;
  readonly qy: number;
  readonly qz: number;
  readonly qw: number;
  readonly halfX: number;
  readonly halfY: number;
  readonly halfZ: number;
  readonly kind: 'wood' | 'stone';
  /** 對應 woodPropCoords 索引（燈籠 -1） */
  readonly woodIdx: number;
  broken: boolean;
  bodyHandle: number;
  colliderHandle: number;
}

/** 一組 InstancedMesh 嘅本地幾何包圍盒（未乘實例矩陣） */
function localBoundsOf(group: Group): Box3 {
  const box = new Box3();
  group.traverse((o) => {
    if (!(o instanceof InstancedMesh)) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    if (o.geometry.boundingBox) box.union(o.geometry.boundingBox);
  });
  return box;
}

function makeSolid(m: Matrix4, local: Box3, kind: 'wood' | 'stone', woodIdx: number): SolidProp {
  const pos = new Vector3();
  const quat = new Quaternion();
  const scl = new Vector3();
  m.decompose(pos, quat, scl);
  const c = new Vector3();
  local.getCenter(c);
  const size = new Vector3();
  local.getSize(size);
  // 包圍盒中心套返實例旋轉縮放；碰撞體收細 10% 等擦邊唔會卡住
  const centerW = c.clone().multiply(scl).applyQuaternion(quat).add(pos);
  return {
    px: pos.x, pz: pos.z,
    cx: centerW.x, cy: centerW.y, cz: centerW.z,
    qx: quat.x, qy: quat.y, qz: quat.z, qw: quat.w,
    halfX: Math.abs(size.x * scl.x) * 0.45,
    halfY: Math.abs(size.y * scl.y) * 0.45,
    halfZ: Math.abs(size.z * scl.z) * 0.45,
    kind, woodIdx, broken: false, bodyHandle: -1, colliderHandle: -1,
  };
}
