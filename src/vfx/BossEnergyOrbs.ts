import { AdditiveBlending, DoubleSide, Group, IcosahedronGeometry, Mesh, MeshBasicMaterial, RingGeometry, SphereGeometry, Vector3, type ShaderMaterial } from 'three';
import { deflectables, type Deflectable } from '../gameplay/combat/Deflectables';
import { makeBeamMat } from './SimpleBossBeam';
import { makeLavaRockMat } from './LavaRockMaterial';

/**
 * G14（Gary 2026-12-10：Boss 將光束改能量球應該好切啲，令佢飛慢啲，用戶容易啲切）：
 * Boss 胸口射出嘅熔岩能量球。
 * - 飛行：每秒 8 m，輕微追蹤（每秒最多轉 0.9 rad），最長 7 s
 * - 外觀：白熱芯＋橙紅流動熔岩殼＋外層光暈＋12 粒拖尾＋地面預警圈，半徑 1.95 m（睇到幾大就打到幾大，大啲易切）
 * - 可被破壞：飛行期間登記入 deflectables，閃避斬、技能（G11）、右鍵能量刃（G12）都可以切開
 * - 材質沿用 SimpleBossBeam 嘅同一個 shader（唔會多編 program）；閒置時縮到 0.0001 照樣參與預熱
 */
const POOL = 3;
// R5-5（第 5 次評審：熔岩球遠睇似爆炸、偏細）：拖尾 6 → 12 粒、半徑 1.4 → 1.95 m（睇到幾大就打到幾大），地面加橙色預警圈
const TRAIL = 12;
const SPEED = 8;
const TURN_RATE = 0.9;
const MAX_LIFE = 7;
// R7-4（第 7 次評審：迎面睇似一粒橙色光點）：1.95 → 2.6 m
// Gary 12-10「好醜」：GL1 加嘅錐體火舌、彗星火尾、火星同黑煙已經拆走（手砌錐體似角、似紙筒），只保留石殼同滴落熔岩
export const ORB_RADIUS = 2.6;
/** R7-4：熔岩球飛入玩家胸口呢個距離內就震一下（約 0.4 s 後撞到／擦過） */
const NEAR_DIST = 9;

export interface OrbCallbacks {
  /** 打中玩家：位置 */
  onHitPlayer(pos: Vector3): void;
  /** 撞地／超時爆開：位置 */
  onExpire(pos: Vector3): void;
  /** 被玩家切開：位置 */
  onCut(pos: Vector3): void;
  /** R7-4（第 7 次評審：熔岩球迎面要 0.15 s 輕微震屏）：第一次飛入玩家 NEAR_DIST 內，每粒一次 */
  onNear?(pos: Vector3): void;
}

class Orb implements Deflectable {
  readonly group = new Group();
  readonly position = new Vector3();
  readonly vel = new Vector3();
  active = false;
  age = 0;
  cutRequested = false;
  /** R7-4：已經觸發過迎面震屏 */
  nearFired = false;
  readonly trail: Mesh[] = [];
  readonly history: Vector3[] = [];
  /** R5-5：地面預警圈（球正下方） */
  warn: Mesh | null = null;
  constructor(
    readonly core: Mesh,
    readonly shell: Mesh,
    readonly halo: Mesh,
  ) {
    this.group.add(core, shell, halo);
  }
  deflect(): void {
    this.cutRequested = true;
  }
}

export class BossEnergyOrbs {
  readonly group = new Group();
  private readonly orbs: Orb[] = [];
  private readonly coreMat: ShaderMaterial;
  private readonly shellMat: ShaderMaterial;
  private readonly haloMat: ShaderMaterial;
  /** R5-5：地面預警圈（平放圓環，加色橙光） */
  private readonly warnGeo = new RingGeometry(0.62, 1, 48).rotateX(-Math.PI / 2);
  private readonly warnMat = new MeshBasicMaterial({
    color: '#ff7a22', transparent: true, opacity: 1.0, blending: AdditiveBlending,
    depthWrite: false, side: DoubleSide, toneMapped: false,
  });
  private readonly tmpDesired = new Vector3();
  private readonly tmpNow = new Vector3();
  private time = 0;

  constructor() {
    this.group.name = 'bossEnergyOrbs';
    const geo = new SphereGeometry(1, 22, 16);
    // Gary 12-10「好唔似熔岩，好似光球」：外殼改實心熔岩石（深色玄武岩＋發光裂縫，LavaRockMaterial），
    // 光暈調暗調深、拖尾改暗紅火星，唔再係成粒加色發光
    // Gary「熔岩球太平滑」：順滑球 → 細分 3 級二十面體（1280 塊三角面），配合平面著色出一塊塊石面
    const shellGeo = new IcosahedronGeometry(1, 3);
    this.coreMat = makeBeamMat('#fff3d0', 1.6, 0.0);
    this.shellMat = makeLavaRockMat();
    this.haloMat = makeBeamMat('#ff3a0c', 2.2, 0.0);
    this.coreMat.uniforms.uOpacity!.value = 1.0;
    // 光暈罩住成粒球會洗成橙色、睇唔到黑色石殼 → 0.12，淨係邊緣有少少熱氣
    // Gary「熔岩球太平滑」：圓形橙光暈包住石殼，經 bloom 擴散後將凹凸輪廓包圓 → 關閉（0），mesh 保留照樣預熱
    this.haloMat.uniforms.uOpacity!.value = 0.0;
    for (let i = 0; i < POOL; i++) {
      const orb = new Orb(new Mesh(geo, this.coreMat), new Mesh(shellGeo, this.shellMat), new Mesh(geo, this.haloMat));
      orb.core.scale.setScalar(ORB_RADIUS * 0.55);
      orb.shell.scale.setScalar(ORB_RADIUS);
      orb.halo.scale.setScalar(ORB_RADIUS * 1.25);
      for (let k = 0; k < TRAIL; k++) {
        // Gary「仲未夠似」：拖尾由發光球改成一路滴落嘅細熔岩塊（同熔岩石材質、同一 program）
        const t = new Mesh(shellGeo, this.shellMat);
        t.rotation.set(k * 1.7, k * 2.3, k * 0.9);
        orb.trail.push(t);
        orb.history.push(new Vector3());
        this.group.add(t);
      }
      orb.warn = new Mesh(this.warnGeo, this.warnMat);
      orb.warn.name = 'boss-orb-warn';
      this.group.add(orb.warn);
      this.orbs.push(orb);
      this.group.add(orb.group);
      this.hide(orb);
    }
  }

  /** 由 from 射向 target（世界座標）；回傳 false＝池滿 */
  launch(from: Vector3, target: Vector3): boolean {
    const orb = this.orbs.find((o) => !o.active);
    if (!orb) return false;
    orb.active = true;
    orb.age = 0;
    orb.cutRequested = false;
    orb.nearFired = false;
    orb.position.copy(from);
    orb.vel.subVectors(target, from).normalize().multiplyScalar(SPEED);
    for (const h of orb.history) h.copy(from);
    orb.group.position.copy(from);
    orb.group.scale.setScalar(1);
    deflectables.add(orb);
    return true;
  }

  /** 每幀推進：追蹤玩家胸口、拖尾、碰撞（groundAt 回傳地面高度） */
  update(dt: number, playerChest: Vector3, playerAlive: boolean, groundAt: (x: number, z: number) => number, cb: OrbCallbacks): void {
    this.time += dt;
    for (const m of [this.coreMat, this.shellMat]) m.uniforms.uTime!.value = this.time;
    // R6-8（第 6 次評審：熔岩球預警圈淡）：4 Hz 明暗閃（亮 1.25／暗 0.4），一眼見到「要閃開」
    this.warnMat.opacity = Math.sin(this.time * Math.PI * 8) > 0 ? 1.25 : 0.4;
    for (const orb of this.orbs) {
      if (!orb.active) continue;
      orb.age += dt;
      if (orb.cutRequested) {
        cb.onCut(this.tmpNow.copy(orb.position));
        this.retire(orb);
        continue;
      }
      // 輕微追蹤：速度方向每秒最多轉 TURN_RATE 弧度，玩家側跑／飛行可以避開
      if (playerAlive) {
        this.tmpDesired.subVectors(playerChest, orb.position).normalize();
        this.tmpNow.copy(orb.vel).normalize();
        const ang = this.tmpNow.angleTo(this.tmpDesired);
        if (ang > 1e-4) {
          const k = Math.min(1, (TURN_RATE * dt) / ang);
          this.tmpNow.lerp(this.tmpDesired, k).normalize();
          orb.vel.copy(this.tmpNow).multiplyScalar(SPEED);
        }
      }
      orb.position.addScaledVector(orb.vel, dt);
      orb.group.position.copy(orb.position);
      // 熔岩殼脈動
      const pulse = 1 + 0.025 * Math.sin(orb.age * 18);
      orb.shell.scale.setScalar(ORB_RADIUS * pulse);
      // 熔岩石向前翻滾
      orb.shell.rotation.x += dt * 2.4;
      orb.shell.rotation.z += dt * 0.9;
      orb.halo.scale.setScalar(ORB_RADIUS * (1.2 + 0.08 * Math.sin(orb.age * 9)));
      // 拖尾：每 0.035 s 推一格歷史位置，越後越細（12 粒 ≈ 3.4 m 長尾焰）
      if (Math.floor(orb.age / 0.035) !== Math.floor((orb.age - dt) / 0.035)) {
        for (let k = TRAIL - 1; k > 0; k--) orb.history[k]!.copy(orb.history[k - 1]!);
        orb.history[0]!.copy(orb.position);
      }
      for (let k = 0; k < TRAIL; k++) {
        const t = orb.trail[k]!;
        // 每格歷史約 0.035 s；熔岩滴受重力向下跌（½gt²），左右少少散開
        const age = (k + 1) * 0.035;
        t.position.copy(orb.history[k]!);
        t.position.y -= 4.5 * age * age + 0.25 * k * 0.1;
        t.position.x += Math.sin(k * 12.9) * 0.12 * k;
        t.position.z += Math.cos(k * 7.3) * 0.12 * k;
        t.scale.setScalar(ORB_RADIUS * Math.max(0.05, 0.3 - k * 0.021));
      }
      // 地面預警圈：貼地跟住球，脈動；球越低圈越大越亮
      if (orb.warn) {
        const gy = groundAt(orb.position.x, orb.position.z);
        const h = Math.max(0, orb.position.y - gy);
        orb.warn.position.set(orb.position.x, gy + 0.1, orb.position.z);
        orb.warn.scale.setScalar(ORB_RADIUS * (1.25 + 0.12 * Math.sin(orb.age * 10)) * (1 + 0.6 / (1 + h * 0.3)));
      }
      const distToPlayer = orb.position.distanceTo(playerChest);
      if (playerAlive && !orb.nearFired && distToPlayer < NEAR_DIST) {
        orb.nearFired = true;
        cb.onNear?.(this.tmpNow.copy(orb.position));
      }
      if (playerAlive && distToPlayer < ORB_RADIUS + 0.55) {
        cb.onHitPlayer(this.tmpNow.copy(orb.position));
        this.retire(orb);
        continue;
      }
      if (orb.position.y < groundAt(orb.position.x, orb.position.z) + 0.3 || orb.age > MAX_LIFE) {
        cb.onExpire(this.tmpNow.copy(orb.position));
        this.retire(orb);
      }
    }
  }

  /** 全部收起（重開、Boss 死亡） */
  clear(): void {
    for (const orb of this.orbs) if (orb.active) this.retire(orb);
  }

  private retire(orb: Orb): void {
    orb.active = false;
    deflectables.remove(orb);
    this.hide(orb);
  }

  /** 閒置唔用 visible=false：縮到 0.0001，開場預熱照樣編譯 shader */
  private hide(orb: Orb): void {
    orb.group.scale.setScalar(0.0001);
    for (const t of orb.trail) t.scale.setScalar(0.0001);
    orb.warn?.scale.setScalar(0.0001);
  }
}
