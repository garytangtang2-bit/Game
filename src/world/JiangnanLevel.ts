import { Color, Group, Matrix4, MeshBasicMaterial, PointLight, Quaternion, Vector3, type Material, type Mesh, type Scene, type WebGLRenderer } from 'three';
import data from '../data/jiangnan.json';
import { CollisionGroups } from '../physics/Groups';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { LAYER_DETAIL, LAYER_REFLECT, LAYER_SHADOW, LAYER_SHARED } from '../render/Layers';
import { CanalWater } from '../render/Water';
import { buildBoat } from './kit/Boat';
import { buildBridge, type OrientedBox } from './kit/Bridge';
import { addMooringStone, buildEmbankment, buildPaving, buildRailing, buildWaterSteps } from './kit/Canal';
import { buildGateWall } from './kit/Gate';
import { chamferBox, GeoBatch, ShadowProxyBatch, TeeSink, trs, type GeoSink } from './kit/Geo';
import { buildHouse, type HouseSpec, type Ornament } from './kit/House';
import { createKitMaterials, KIT_TILES, WATER_LEVEL, type KitMatKey } from './kit/KitMaterials';
import { loadTextureLibrary } from './kit/TextureLibrary';
import { buildWillow } from './kit/Willow';
import { dressPlaza, type PlazaFront } from './props/Dressing';
import { dressFront, type KeyedFront, type SignageColliders } from './props/Shopfronts';
import { loadPropLibrary, type PropLibrary } from './props/PropLibrary';
import { PropSet } from './props/PropSet';
import { mulberry32 } from './Noise';

/**
 * 黃昏江南水鄉：橋頭廣場（Boss 戰場地）。
 *
 * 佈局（北 = −Z、東 = +X）：
 *  - 西側一條南北向運河（水面 x ∈ [−26, −14]），兩岸條石駁岸
 *  - 廣場 x ∈ [−14, 16]、z ∈ [−34, 18]：東、北、南三面是店鋪民居，西面是臨河石欄杆
 *  - 廣場西北角一座單孔石拱橋跨河，橋西落腳處是對岸的小巷，巷底一道關著的門樓
 *  - 運河往北、往南延伸，兩岸枕河人家漸入暮靄；北面遠處第二座拱橋，河道盡頭以橫街屋封住
 * 場地邊界全部是看得見的實體（房屋、欄杆、門樓），沒有隱形牆。
 *
 * 繪製批次以「區域」劃分：同一區域同材質合併為一個網格，
 * 區域是視錐剔除與陰影級聯剔除的單位（太細 draw call 多，太粗剔除無效）。
 *
 * 廣場三排與對岸的建築另建一份低模版（見 render/Layers.ts）：
 *  主相機 → 精細版；水面反射 → 低模版；陰影 → 每區一個合併投影體（低模、只有頂點位置）。
 */

const CANAL_E = -14;
const CANAL_W = -26;
const CANAL_Z0 = -150;
const CANAL_Z1 = 110;
const ARENA = { x0: -14, x1: 16, z0: -34, z1: 18 };
const BRIDGE_Z = -24;
const BRIDGE2_Z = -100;
const BRIDGE_W = 3.6;

/** 不投射陰影的材質：發光體、窗紙平面、細小構件 */
/** 房屋版面（精細度由區域決定） */
type HouseLayout = Omit<HouseSpec, 'detail'>;

const NO_CAST = new Set<string>(['glow', 'lattice', 'iron', 'ceramic', 'sign']);
/** 會在 shader 裡擺動的材質：靜態投影體跟不上動畫，保留各自網格投影 */
const ANIMATED = new Set<string>(['willow', 'boatWood', 'mat', 'cloth']);

type RegionName = 'ground' | 'arenaE' | 'arenaN' | 'arenaS' | 'farBank' | 'vistaN' | 'vistaS';

/**
 * 區域設定。
 *  cast：是否投影（遠景兩區在陰影範圍外，不投影）
 *  dual：建築是否分精細版 + 低模版（主相機會近看的區域）
 */
const REGIONS: Readonly<Record<RegionName, { cast: boolean; dual: boolean }>> = {
  ground: { cast: true, dual: false },
  arenaE: { cast: true, dual: true },
  arenaN: { cast: true, dual: true },
  arenaS: { cast: true, dual: true },
  farBank: { cast: true, dual: true },
  vistaN: { cast: false, dual: false },
  vistaS: { cast: false, dual: false },
};

interface BatchEntry {
  batch: GeoBatch;
  layer: number;
  cast: (key: string) => boolean;
}

export class JiangnanLevel {
  readonly root = new Group();
  readonly playerStart = new Vector3(...(data.playerStart.position as [number, number, number]));
  readonly playerStartYaw = data.playerStart.yaw;
  readonly bossRest = new Vector3(...(data.bossRest.position as [number, number, number]));
  /** 所有燈籠位置（之後的特效、點光源挑選用） */
  readonly lanternPositions: Vector3[] = [];
  water: CanalWater | null = null;
  materials: Record<KitMatKey, Material> | null = null;
  props: PropLibrary | null = null;
  /** 廣場三排房屋的正面（佈景擺放用） */
  private readonly plazaFronts: PlazaFront[] = [];
  /** 所有精細區房屋的正面（招牌、對聯、晾衣竿） */
  private readonly keyedFronts: { region: RegionName; front: KeyedFront }[] = [];
  /** 房屋近景的雕花木構件（牛腿、雀替），由 buildProps 以道具實例擺放 */
  private readonly ornaments: Ornament[] = [];
  /** triangles：主相機可見；reflectTriangles：反射低模；shadowTriangles：陰影投影體 */
  readonly stats = { triangles: 0, reflectTriangles: 0, shadowTriangles: 0, meshes: 0, houses: 0, propTriangles: 0, propMeshes: 0 };

  private readonly batches = new Map<string, BatchEntry>();
  private readonly shadowProxies = new Map<RegionName, ShadowProxyBatch>();

  constructor(private readonly scene: Scene, private readonly physics: PhysicsWorld) {
    this.root.name = 'jiangnan';
  }

  /** 載入貼圖並建立材質（需在 build 之前完成） */
  async load(renderer: WebGLRenderer, anisotropy: number, sunDir: Vector3, sunColor: Color, onProgress: (p: number) => void): Promise<void> {
    // 場景貼圖與道具模型並行載入；進度各佔一半
    let texP = 0;
    let propP = 0;
    const report = (): void => onProgress((texP + propP) / 2);
    const [tex, props] = await Promise.all([
      loadTextureLibrary(renderer, anisotropy, (done, total) => {
        texP = done / total;
        report();
      }),
      loadPropLibrary(renderer, anisotropy, (done, total) => {
        propP = done / total;
        report();
      }),
    ]);
    this.materials = createKitMaterials(tex.sets, tex.signage, sunDir, sunColor);
    this.props = props;
  }

  private batch(name: string, layer: number, cast: (key: string) => boolean): GeoBatch {
    let e = this.batches.get(name);
    if (!e) {
      e = { batch: new GeoBatch(KIT_TILES), layer, cast };
      this.batches.set(name, e);
    }
    return e.batch;
  }

  private shadowProxy(name: RegionName): ShadowProxyBatch {
    let p = this.shadowProxies.get(name);
    if (!p) {
      p = new ShadowProxyBatch((key) => !NO_CAST.has(key) && !ANIMATED.has(key));
      this.shadowProxies.set(name, p);
    }
    return p;
  }

  /**
   * 共用幾何（所有相機都看得到）。
   * 會投影的區域：靜態部分同時送進該區的陰影投影體，網格本身只讓會擺動的材質投影。
   */
  private region(name: RegionName): GeoSink {
    if (!REGIONS[name].cast) return this.batch(name, LAYER_SHARED, () => false);
    return new TeeSink([this.batch(name, LAYER_SHARED, (key) => ANIMATED.has(key)), this.shadowProxy(name)]);
  }

  /**
   * 建築類結構（房屋、門樓）。dual 區域建兩次：
   * 精細版給主相機；低模版同時給水面反射與陰影投影體。回傳精細版的結果（燈籠位置、碰撞體）。
   */
  private structure<T>(name: RegionName, build: (sink: GeoSink, detail: 'geo' | 'flat') => T): T {
    if (!REGIONS[name].dual) return build(this.region(name), 'flat');
    const result = build(this.batch(name, LAYER_DETAIL, () => false), 'geo');
    build(new TeeSink([this.batch(`${name}~lod`, LAYER_REFLECT, () => false), this.shadowProxy(name)]), 'flat');
    return result;
  }

  build(waterFallback: Color): void {
    const mats = this.materials;
    if (!mats) throw new Error('JiangnanLevel.build 前必須先 load()');
    this.buildCanal();
    this.buildArenaHouses();
    this.buildFarBank();
    this.buildVista();
    this.buildBridges();
    this.buildGreenery();
    this.buildBoats();
    this.buildGroundColliders();
    this.buildProps();
    this.buildSignage();

    for (const [name, e] of this.batches) {
      const meshes = e.batch.build(mats, (key) => ({ cast: e.cast(key), receive: key !== 'glow' }));
      for (const mesh of meshes) {
        mesh.name = `${name}:${mesh.name}`;
        mesh.layers.set(e.layer);
        this.root.add(mesh);
        this.stats.meshes++;
        if (e.layer === LAYER_REFLECT) this.stats.reflectTriangles += countTriangles(mesh);
        else this.stats.triangles += countTriangles(mesh);
      }
    }
    // 投影體只出現在陰影相機的圖層，顏色通道永遠不會畫到它；材質只為滿足 Mesh 介面
    const proxyMaterial = new MeshBasicMaterial({ colorWrite: false });
    for (const [name, p] of this.shadowProxies) {
      const mesh = p.build(proxyMaterial);
      if (!mesh) continue;
      mesh.name = `${name}:shadowProxy`;
      mesh.layers.set(LAYER_SHADOW);
      this.root.add(mesh);
      this.stats.shadowTriangles += p.triangles;
    }
    this.scene.add(this.root);

    // 水面：涵蓋整條運河（左右各伸入駁岸下 0.5m，避免縫隙）
    const w = CANAL_E - CANAL_W + 1;
    const len = CANAL_Z1 - CANAL_Z0;
    this.water = new CanalWater(w, len, new Vector3((CANAL_E + CANAL_W) / 2, WATER_LEVEL, (CANAL_Z0 + CANAL_Z1) / 2), waterFallback);
    this.water.addTo(this.scene);

    this.addLanternLights();
  }

  // ───────────────────────── 河道 ─────────────────────────

  private buildCanal(): void {
    const near = this.region('ground');
    const north = this.region('vistaN');
    const south = this.region('vistaS');
    const skipN: [number, number][] = [[BRIDGE_Z - BRIDGE_W / 2 - 0.2, BRIDGE_Z + BRIDGE_W / 2 + 0.2], [BRIDGE2_Z - BRIDGE_W / 2 - 0.2, BRIDGE2_Z + BRIDGE_W / 2 + 0.2]];
    // 駁岸分三段，各歸其區域（近段投影陰影，遠段不投影）
    const segs: [GeoSink, number, number][] = [[north, CANAL_Z0, -46], [near, -46, 30], [south, 30, CANAL_Z1]];
    for (const [i, [b, z0, z1]] of segs.entries()) {
      buildEmbankment(b, { x: CANAL_E, z0, z1, waterSide: -1, seed: 11 + i, skip: skipN });
      buildEmbankment(b, { x: CANAL_W, z0, z1, waterSide: 1, seed: 21 + i, skip: skipN });
    }
    // 廣場臨河欄杆：避開橋的引橋
    const railX = CANAL_E + 0.3;
    for (const [z0, z1] of [[ARENA.z0, BRIDGE_Z - BRIDGE_W / 2 - 0.05], [BRIDGE_Z + BRIDGE_W / 2 + 0.05, ARENA.z1]] as const) {
      const col = buildRailing(near, { x: railX, z0, z1, bay: 2.2 });
      this.fixedBox(col.center, col.half);
    }
    // 對岸河埠頭與纜船石
    buildWaterSteps(near, CANAL_W, 4.5, 1, -1, 31);
    buildWaterSteps(near, CANAL_W, -9, 1, 1, 32);
    buildWaterSteps(north, CANAL_E, -70, -1, 1, 33);
    buildWaterSteps(south, CANAL_W, 52, 1, -1, 34);
    for (const z of [-15, -4, 9, 14]) addMooringStone(near, CANAL_E, -0.75, z, -1);
    for (const z of [-2, 11, -40]) addMooringStone(near, CANAL_W, -0.8, z, 1);

    // 路面：廣場、橋西小巷
    buildPaving(near, ARENA.x0, ARENA.x1 + 1, ARENA.z0 - 0.5, ARENA.z1 + 0.5);
    buildPaving(near, -40, CANAL_W - 0.58, BRIDGE_Z - 3.4, BRIDGE_Z + 3.4, 'z');
  }

  // ───────────────────────── 廣場三面房屋 ─────────────────────────

  private buildArenaHouses(): void {
    const rnd = mulberry32(2024);
    const style = (i: number, seed: number): Pick<HouseSpec, 'storeys' | 'upper' | 'gable' | 'waistEave' | 'seed'> => ({
      storeys: i % 4 === 3 ? 1 : 2,
      upper: i % 2 === 0 ? 'lattice' : 'wall',
      gable: i % 3 === 1 ? 'plain' : 'horse',
      waistEave: i % 2 === 0,
      seed,
    });
    // 東排：店面朝西（−X），沿 z 由北到南
    let z = ARENA.z0;
    for (const [i, w] of [9.1, 7.8, 9.8, 8.3, 9.6, 7.4].entries()) {
      const d = 9.4 + rnd() * 1.2;
      const set = (rnd() - 0.5) * 0.4;
      this.house('arenaE', { width: w, depth: d, ground: 'shop', lanterns: true, ...style(i, 100 + i) }, trs(ARENA.x1 + d / 2 + set, 0, z + w / 2, -Math.PI / 2), { row: 'E', index: i });
      z += w;
    }
    // 北排：店面朝南（+Z），由西到東（最東一間補住東北角）
    let x = ARENA.x0;
    for (const [i, w] of [8.6, 7.4, 9.2, 7.0, 7.8].entries()) {
      const d = 9 + rnd() * 1.5;
      this.house('arenaN', { width: w, depth: d, ground: i === 0 ? 'wall' : 'shop', lanterns: i !== 0, ...style(i + 1, 200 + i) }, trs(x + w / 2, 0, ARENA.z0 - d / 2, 0), { row: 'N', index: i });
      x += w;
    }
    // 南排：朝北（−Z）
    x = ARENA.x0;
    for (const [i, w] of [7.6, 9.4, 8.2, 7.0, 7.8].entries()) {
      const d = 9 + rnd() * 1.5;
      this.house('arenaS', { width: w, depth: d, ground: i % 2 === 0 ? 'shop' : 'wall', lanterns: true, ...style(i + 2, 300 + i) }, trs(x + w / 2, 0, ARENA.z1 + d / 2, Math.PI), { row: 'S', index: i });
      x += w;
    }
  }

  // ───────────────────────── 對岸 ─────────────────────────

  private buildFarBank(): void {
    const rnd = mulberry32(77);
    const front = CANAL_W - 0.4;
    // 橋西小巷（z ∈ [−27, −21]）以北、以南各一列枕河人家，正面朝東（+X）
    const rows: [number, number[]][] = [[-45, [9.4, 8.6]], [-21, [8.0, 7.2, 9.0, 6.6, 8.4, 6.0, 5.8]]];
    let idx = 0;
    for (const [z0, widths] of rows) {
      let z = z0;
      for (const w of widths) {
        const d = 8 + rnd() * 2;
        const storeys = idx % 3 === 1 ? 1 : 2;
        this.house('farBank', {
          width: w, depth: d, storeys, ground: 'wall', upper: idx % 2 === 0 ? 'lattice' : 'wall', gable: idx % 2 === 0 ? 'horse' : 'plain',
          waistEave: idx % 2 === 0, lanterns: idx % 2 === 1, seed: 400 + idx,
        }, trs(front - d / 2, 0, z + w / 2, Math.PI / 2), undefined, `F${idx}`);
        z += w;
        idx++;
      }
    }
    // 巷底門樓（關閉）＋ 巷子兩側山牆之間的地面
    const gate = this.structure('farBank', (sink, detail) => buildGateWall(sink, 6.2, 3.8, trs(-37.5, 0, BRIDGE_Z, Math.PI / 2), detail));
    this.fixedBox(new Vector3(-37.5, gate.halfY, BRIDGE_Z), new Vector3(gate.halfZ, gate.halfY, gate.halfX), new Quaternion());
  }

  // ───────────────────────── 遠景：南北兩段運河 ─────────────────────────

  private buildVista(): void {
    const rnd = mulberry32(99);
    const north: RegionName = 'vistaN';
    const south: RegionName = 'vistaS';
    const bankRow = (b: RegionName, side: 'E' | 'W', z0: number, z1: number, gaps: [number, number][], seed: number): void => {
      let z = z0;
      let i = 0;
      while (z < z1 - 4) {
        const gap = gaps.find(([a, c]) => z + 3 > a && z < c);
        if (gap) {
          z = gap[1];
          continue;
        }
        const w = Math.min(z1 - z, 6 + rnd() * 3.5);
        const d = 8 + rnd() * 2.5;
        const spec: HouseLayout = {
          width: w, depth: d, storeys: rnd() < 0.7 ? 2 : 1, ground: 'wall', upper: rnd() < 0.55 ? 'lattice' : 'wall',
          gable: rnd() < 0.6 ? 'horse' : 'plain', waistEave: rnd() < 0.4, lanterns: rnd() < 0.35, seed: seed + i,
        };
        const m = side === 'E'
          ? trs(CANAL_E + 0.4 + d / 2, 0, z + w / 2, -Math.PI / 2)
          : trs(CANAL_W - 0.4 - d / 2, 0, z + w / 2, Math.PI / 2);
        this.house(b, spec, m);
        z += w;
        i++;
      }
    };
    const b2 = [BRIDGE2_Z - 3, BRIDGE2_Z + 3] as [number, number];
    bankRow(north, 'E', CANAL_Z0 + 8, ARENA.z0 - 10.5, [b2], 500);
    bankRow(north, 'W', CANAL_Z0 + 8, -45, [b2], 600);
    bankRow(south, 'E', ARENA.z1 + 11, CANAL_Z1 - 8, [], 700);
    bankRow(south, 'W', 30, CANAL_Z1 - 8, [], 800);
    // 河道盡頭的橫街屋（封住視線，正面朝河）
    for (const [b, zEnd, rot, seed] of [[north, CANAL_Z0, 0, 900], [south, CANAL_Z1, Math.PI, 950]] as const) {
      let x = -44;
      let i = 0;
      while (x < 6) {
        const w = 6.5 + rnd() * 2.5;
        const d = 9;
        const zc = rot === 0 ? zEnd - d / 2 + 4 : zEnd + d / 2 - 4;
        this.house(b, {
          width: w, depth: d, storeys: 2, ground: 'wall', upper: i % 2 === 0 ? 'lattice' : 'wall', gable: 'horse', waistEave: i % 2 === 1,
          lanterns: i % 3 === 0, seed: seed + i,
        }, trs(x + w / 2, 0, zc, rot));
        x += w;
        i++;
      }
    }
  }

  // ───────────────────────── 橋 ─────────────────────────

  private buildBridges(): void {
    const spec = { span: CANAL_E - CANAL_W, width: BRIDGE_W, rise: 3.4, crown: 2.95, platform: 1.3, reach: 13, steps: 20, seed: 5 };
    const cx = (CANAL_E + CANAL_W) / 2;
    const main = buildBridge(this.region('ground'), spec, trs(cx, 0, BRIDGE_Z, 0));
    for (const c of main.colliders) this.orientedBox(c);
    buildBridge(this.region('vistaN'), { ...spec, seed: 6, rise: 3.2, crown: 2.8 }, trs(cx, 0, BRIDGE2_Z, 0));
  }

  // ───────────────────────── 柳樹 ─────────────────────────

  private buildGreenery(): void {
    const g = this.region('ground');
    for (const [i, [z, h]] of ([[-15.5, 7.6], [-3, 8.4], [9.5, 7.2]] as const).entries()) {
      const w = buildWillow(g, {
        base: new Vector3(CANAL_E + 1.6, 0, z), leanAngle: Math.PI + (i - 1) * 0.25, lean: 1.4, height: h, strands: 620, seed: 61 + i, minY: WATER_LEVEL + 0.4,
      });
      this.fixedCylinder(w.trunkBase.clone().setY(1.5), w.trunkRadius, 1.5);
      // 樹根處的方形樹池：四條青石圍邊
      const tx = CANAL_E + 1.6;
      for (const [dx, dz, sx, sz] of [[0, -0.75, 1.62, 0.12], [0, 0.75, 1.62, 0.12], [-0.75, 0, 0.12, 1.38], [0.75, 0, 0.12, 1.38]] as const) {
        g.add('bluestone', chamferBox(sx, 0.1, sz, 0.02), trs(tx + dx, 0.05, z + dz));
      }
    }
    // 北面第二座橋旁的巷口
    buildWillow(this.region('vistaN'), { base: new Vector3(CANAL_E + 1.4, 0, BRIDGE2_Z + 2.4), leanAngle: Math.PI, lean: 1.2, height: 7, strands: 420, seed: 71, minY: WATER_LEVEL + 0.4 });
  }

  // ───────────────────────── 船 ─────────────────────────

  private buildBoats(): void {
    const near = this.region('ground');
    const y = WATER_LEVEL;
    // 船頭朝北（−Z）：區域 +X → 世界 −Z，即繞 Y 轉 +90°
    buildBoat(near, { length: 7.2, beam: 1.35, awnings: 3, seed: 1 }, trs(CANAL_E - 1.1, y, -8.5, Math.PI / 2 + 0.03));
    buildBoat(near, { length: 6.6, beam: 1.3, awnings: 2, seed: 2 }, trs(CANAL_W + 1.0, y, 7.5, -Math.PI / 2 - 0.05));
    buildBoat(near, { length: 7.8, beam: 1.45, awnings: 3, seed: 3 }, trs(-19.2, y, -36, Math.PI / 2 + 0.12));
    buildBoat(this.region('vistaN'), { length: 9.5, beam: 1.9, awnings: 0, seed: 4 }, trs(CANAL_W + 1.3, y, -62, Math.PI / 2));
    buildBoat(this.region('vistaS'), { length: 7, beam: 1.35, awnings: 3, seed: 5 }, trs(-20.5, y, 46, -Math.PI / 2 + 0.2));
  }

  // ───────────────────────── 共用 ─────────────────────────

  // ───────────────────────── 道具佈景 ─────────────────────────

  private buildProps(): void {
    if (!this.props) throw new Error('JiangnanLevel.buildProps 前必須先 load()');
    const set = new PropSet();
    dressPlaza(this.props, this.plazaFronts, set);
    for (const o of this.ornaments) set.addMatrix(o.name, o.matrix);
    const r = set.build(this.props);
    this.root.add(r.group);
    for (const c of r.colliders) this.orientedBox(c);
    this.stats.propTriangles = r.triangles;
    this.stats.propMeshes = r.group.children.length;
  }

  /**
   * 招牌、酒旗、布篷、對聯、晾衣竿。放在共用圖層（水面倒影也看得到）；
   * 竹竿、木挑等靜態部分進該區的陰影投影體，布料隨風擺動，用自身網格投影。
   */
  private buildSignage(): void {
    const out: SignageColliders = { cylinders: [], boxes: [] };
    for (const { region, front } of this.keyedFronts) {
      const sink = new TeeSink([this.batch(`${region}~signs`, LAYER_SHARED, (key) => ANIMATED.has(key)), this.shadowProxy(region)]);
      dressFront(front, sink, out);
    }
    for (const c of out.cylinders) this.fixedCylinder(c.center, c.radius, c.halfHeight);
    for (const b of out.boxes) this.fixedBox(b.center, b.half, b.rotation);
  }

  private house(region: RegionName, spec: HouseLayout, m: Matrix4, plaza?: Pick<PlazaFront, 'row' | 'index'>, key?: string): void {
    const r = this.structure(region, (sink, detail) => buildHouse(sink, { ...spec, detail }, m));
    if (plaza) this.plazaFronts.push({ ...r.front, ...plaza });
    const k = key ?? (plaza ? `${plaza.row}${plaza.index}` : null);
    if (k) this.keyedFronts.push({ region, front: { ...r.front, key: k } });
    this.lanternPositions.push(...r.lights);
    this.ornaments.push(...r.ornaments);
    this.stats.houses++;
    const c = r.collider;
    this.fixedBox(c.center, c.half, new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), c.rotY));
  }

  /** 挑選最多 4 盞燈籠做真正的點光源：只取廣場周邊、彼此相隔夠遠的 */
  private addLanternLights(): void {
    const inArena = this.lanternPositions.filter((p) => p.x > ARENA.x0 - 2 && p.x < ARENA.x1 + 3 && p.z > ARENA.z0 - 3 && p.z < ARENA.z1 + 3);
    const chosen: Vector3[] = [];
    // 依距廣場中心由近到遠，貪婪挑選間距 ≥ 14m 的
    const c = new Vector3((ARENA.x0 + ARENA.x1) / 2, 0, (ARENA.z0 + ARENA.z1) / 2);
    inArena.sort((a, b) => a.distanceTo(c) - b.distanceTo(c));
    for (const p of inArena) {
      if (chosen.length >= 4) break;
      if (chosen.every((q) => q.distanceTo(p) >= 14)) chosen.push(p);
    }
    for (const p of chosen) {
      const light = new PointLight(new Color(1.0, 0.52, 0.26), 6, 11, 2);
      light.position.copy(p).add(new Vector3(0, -0.15, 0));
      light.castShadow = false;
      this.scene.add(light);
    }
  }

  private buildGroundColliders(): void {
    // 河道兩側地面（頂面 y = 0），河道本身留空；河底另有一層，防萬一掉落
    this.fixedBox(new Vector3(25, -1, -20), new Vector3(39, 1, 140));
    this.fixedBox(new Vector3(-58, -1, -20), new Vector3(32, 1, 140));
    this.fixedBox(new Vector3(-20, WATER_LEVEL - 2.4, -20), new Vector3(6, 1, 140));
  }

  private fixedBox(center: Vector3, half: Vector3, rot: Quaternion = new Quaternion()): void {
    const R = this.physics.R;
    const body = this.physics.world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(center.x, center.y, center.z).setRotation(rot));
    this.physics.world.createCollider(R.ColliderDesc.cuboid(half.x, half.y, half.z).setCollisionGroups(CollisionGroups.env).setFriction(0.9), body);
  }

  private orientedBox(b: OrientedBox): void {
    this.fixedBox(b.center, b.half, b.rotation);
  }

  private fixedCylinder(center: Vector3, radius: number, halfHeight: number): void {
    const R = this.physics.R;
    const body = this.physics.world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(center.x, center.y, center.z));
    this.physics.world.createCollider(R.ColliderDesc.cylinder(halfHeight, radius).setCollisionGroups(CollisionGroups.env), body);
  }

  /** 重試：目前場景沒有可破壞物，無需復原（里程碑 5 加入攤販、酒罈等可破壞物後在此復原） */
  reset(): void {}

  /** 品質切換：水面反射開關與解析度 */
  applyQuality(reflection: boolean, width: number, height: number): void {
    this.water?.setQuality(reflection, 0.5);
    this.water?.setSize(width, height);
  }
}

function countTriangles(mesh: Mesh): number {
  const idx = mesh.geometry.getIndex();
  return idx ? idx.count / 3 : (mesh.geometry.getAttribute('position')?.count ?? 0) / 3;
}
