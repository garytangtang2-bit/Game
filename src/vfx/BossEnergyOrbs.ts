import { AdditiveBlending, ConeGeometry, DoubleSide, Group, IcosahedronGeometry, Mesh, MeshBasicMaterial, Quaternion, RingGeometry, SphereGeometry, Vector3, type ShaderMaterial } from 'three';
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
// R7-4（第 7 次評審：迎面睇約畫面 4%、似一粒橙色光點）：1.95 → 2.6 m（評審建議 ×1.6，
// 判定跟住變大會難閃，先放大 ×1.33；火舌、火尾、煙全部跟半徑縮放）
export const ORB_RADIUS = 2.6;
/**
 * Gary 12-10「熔岩球冇特效？」：加四層火——
 * - 火舌 8 條：由球心向後／向外噴，深度測試令石殼遮住入面嗰截，只見由石縫伸出嘅火（唔再係圓形光暈）
 * - 彗星火尾：外橙紅、內金黃兩條長錐，由球拖向飛行路徑後方
 * - 火星 14 粒、黑煙 6 團：沿飛行歷史位置留低，向上飄散（每粒用相位循環，零配置）
 * 火全部用光束 shader（同一 program），黑煙用同預警圈一樣嘅 MeshBasicMaterial（同一 program）
 */
const TONGUES = 8;
const EMBERS = 14;
// R7-5（第 7 次評審：黑煙似幾塊硬邊大圓盤貼紙）：6 團大 → 10 團細一半、啡灰色、更淡
const SMOKES = 10;

export interface OrbCallbacks {
  /** 打中玩家：位置 */
  onHitPlayer(pos: Vector3): void;
  /** 撞地／超時爆開：位置 */
  onExpire(pos: Vector3): void;
  /** 被玩家切開：位置 */
  onCut(pos: Vector3): void;
}

class Orb implements Deflectable {
  readonly group = new Group();
  readonly position = new Vector3();
  readonly vel = new Vector3();
  active = false;
  age = 0;
  cutRequested = false;
  readonly trail: Mesh[] = [];
  readonly history: Vector3[] = [];
  /** R5-5：地面預警圈（球正下方） */
  warn: Mesh | null = null;
  /** 火舌（外層橙紅＋內層金黃一對）、每條固定嘅外散方向同向後比例 */
  readonly tongues: Mesh[] = [];
  readonly tongueInner: Mesh[] = [];
  readonly tongueDir: Vector3[] = [];
  readonly tongueBack: number[] = [];
  /** 彗星火尾（外／內） */
  tailOuter: Mesh | null = null;
  tailInner: Mesh | null = null;
  readonly embers: Mesh[] = [];
  readonly smokes: Mesh[] = [];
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
  private readonly tmpBack = new Vector3();
  private readonly tmpDir = new Vector3();
  private readonly tmpQ = new Quaternion();
  private readonly up = new Vector3(0, 1, 0);
  private readonly fireOuterMat: ShaderMaterial;
  private readonly fireInnerMat: ShaderMaterial;
  private readonly emberMat: ShaderMaterial;
  /** 黑煙：同預警圈同一種 MeshBasicMaterial 設定（只改顏色／混合），唔會多編 program */
  private readonly smokeMat = new MeshBasicMaterial({
    color: '#4a3e34', transparent: true, opacity: 0.3,
    depthWrite: false, side: DoubleSide, toneMapped: false,
  });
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
    // 火：底喺原點、尖向 +y 1 m 嘅開口錐
    const coneGeo = new ConeGeometry(1, 1, 12, 1, true);
    coneGeo.translate(0, 0.5, 0); // 闊底喺原點、尖喺 +y 1 m
    // 實測：日間天空背景下 1.15 嘅加色橙光幾乎睇唔到 → 推到 HDR（toneMapped 關閉，經 bloom 發光）
    this.fireOuterMat = makeBeamMat('#ff4a0e', 0.8, 1.0);
    this.fireInnerMat = makeBeamMat('#ffc548', 1.4, 1.0);
    this.emberMat = makeBeamMat('#ffb347', 0.6, 0.0);
    this.fireOuterMat.uniforms.uOpacity!.value = 3.2;
    this.fireInnerMat.uniforms.uOpacity!.value = 3.6;
    this.emberMat.uniforms.uOpacity!.value = 4.0;
    const smokeGeo = new IcosahedronGeometry(1, 2);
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
      for (let k = 0; k < TONGUES; k++) {
        const outer = new Mesh(coneGeo, this.fireOuterMat);
        const inner = new Mesh(coneGeo, this.fireInnerMat);
        outer.frustumCulled = false;
        inner.frustumCulled = false;
        orb.tongues.push(outer);
        orb.tongueInner.push(inner);
        // 固定外散方向（黃金角均勻分佈）同向後比例
        const a = k * 2.39996;
        const yy = 1 - ((k + 0.5) / TONGUES) * 2;
        const rr = Math.sqrt(1 - yy * yy);
        orb.tongueDir.push(new Vector3(Math.cos(a) * rr, yy * 0.8 + 0.25, Math.sin(a) * rr).normalize());
        // 球係迎面飛向玩家：向後比例低啲（0.15–0.55），正面都見到火由四邊噴出
        orb.tongueBack.push(0.15 + 0.4 * ((k * 0.618) % 1));
        orb.group.add(outer, inner);
      }
      orb.tailOuter = new Mesh(coneGeo, this.fireOuterMat);
      orb.tailInner = new Mesh(coneGeo, this.fireInnerMat);
      orb.tailOuter.frustumCulled = false;
      orb.tailInner.frustumCulled = false;
      orb.group.add(orb.tailOuter, orb.tailInner);
      for (let k = 0; k < EMBERS; k++) {
        const e = new Mesh(geo, this.emberMat);
        e.frustumCulled = false;
        orb.embers.push(e);
        this.group.add(e);
      }
      for (let k = 0; k < SMOKES; k++) {
        const s = new Mesh(smokeGeo, this.smokeMat);
        s.rotation.set(k * 1.3, k * 0.7, k * 2.1);
        orb.smokes.push(s);
        this.group.add(s);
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
    for (const m of [this.coreMat, this.shellMat, this.fireOuterMat, this.fireInnerMat]) m.uniforms.uTime!.value = this.time;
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
      this.updateFire(orb);
      // 地面預警圈：貼地跟住球，脈動；球越低圈越大越亮
      if (orb.warn) {
        const gy = groundAt(orb.position.x, orb.position.z);
        const h = Math.max(0, orb.position.y - gy);
        orb.warn.position.set(orb.position.x, gy + 0.1, orb.position.z);
        orb.warn.scale.setScalar(ORB_RADIUS * (1.25 + 0.12 * Math.sin(orb.age * 10)) * (1 + 0.6 / (1 + h * 0.3)));
      }
      if (playerAlive && orb.position.distanceTo(playerChest) < ORB_RADIUS + 0.55) {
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

  /** 火舌、彗星火尾、火星、黑煙（Gary 12-10「熔岩球冇特效？」） */
  private updateFire(orb: Orb): void {
    const R = ORB_RADIUS;
    const t = orb.age;
    // 向後方向（本地＝世界方向，orb.group 冇旋轉）
    this.tmpBack.copy(orb.vel).normalize().negate();
    for (let k = 0; k < TONGUES; k++) {
      const back = orb.tongueBack[k]!;
      this.tmpDir.copy(orb.tongueDir[k]!).multiplyScalar(1 - back).addScaledVector(this.tmpBack, back);
      this.tmpDir.y += 0.35; // 火向上竄
      this.tmpDir.normalize();
      this.tmpQ.setFromUnitVectors(this.up, this.tmpDir);
      // 長度閃動：兩個唔同頻率疊埋，每條相位唔同
      const flick = 0.75 + 0.25 * Math.sin(t * 23 + k * 1.9) * Math.sin(t * 9.7 + k * 3.1);
      const len = R * (1.55 + 1.1 * back) * flick;
      const wid = R * (0.55 + 0.12 * Math.sin(t * 17 + k));
      const outer = orb.tongues[k]!;
      const inner = orb.tongueInner[k]!;
      outer.quaternion.copy(this.tmpQ);
      inner.quaternion.copy(this.tmpQ);
      outer.scale.set(wid, len, wid);
      inner.scale.set(wid * 0.55, len * 0.72, wid * 0.55);
    }
    // 彗星火尾：指向歷史最後一格（飛行路徑後方），長度約 2 倍路徑
    if (orb.tailOuter && orb.tailInner) {
      this.tmpDir.subVectors(orb.history[TRAIL - 1]!, orb.position);
      const d = this.tmpDir.length();
      if (d > 0.05) this.tmpDir.divideScalar(d);
      else this.tmpDir.copy(this.tmpBack);
      this.tmpQ.setFromUnitVectors(this.up, this.tmpDir);
      const tl = Math.max(R * 2.2, d * 2.0 + R * 1.2) * (0.9 + 0.1 * Math.sin(t * 31));
      orb.tailOuter.quaternion.copy(this.tmpQ);
      orb.tailInner.quaternion.copy(this.tmpQ);
      orb.tailOuter.scale.set(R * 0.95, tl, R * 0.95);
      orb.tailInner.scale.set(R * 0.5, tl * 0.7, R * 0.5);
    }
    // 火星：沿飛行歷史留低，向上飄、向外散，越老越細
    for (let k = 0; k < EMBERS; k++) {
      const ph = (t * 1.7 + k * 0.6180339) % 1;
      const hi = Math.min(TRAIL - 1, Math.floor(ph * TRAIL));
      const e = orb.embers[k]!;
      e.position.copy(orb.history[hi]!);
      const a = k * 2.39996;
      e.position.x += Math.cos(a) * R * (0.9 + ph * 1.6);
      e.position.z += Math.sin(a) * R * (0.9 + ph * 1.6);
      e.position.y += (k % 3 - 1) * R * 0.5 + ph * 2.6;
      e.scale.setScalar(0.16 * (1 - ph) + 0.02);
    }
    // 黑煙：由球頂後方冒出，沿路留低，上升變大，尾段縮細消失
    for (let k = 0; k < SMOKES; k++) {
      const ph = (t * 0.9 + k / SMOKES) % 1;
      const hi = Math.min(TRAIL - 1, Math.floor(ph * TRAIL));
      const s = orb.smokes[k]!;
      s.position.copy(orb.history[hi]!).addScaledVector(this.tmpBack, R * 0.6);
      s.position.y += R * 0.9 + ph * 3.2;
      s.position.x += Math.sin(k * 4.1) * 0.6;
      s.position.z += Math.cos(k * 2.7) * 0.6;
      const grow = R * (0.22 + ph * 0.42);
      s.scale.setScalar(grow * (ph < 0.75 ? 1 : (1 - ph) / 0.25));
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
    for (const m of [...orb.tongues, ...orb.tongueInner, ...orb.embers, ...orb.smokes]) m.scale.setScalar(0.0001);
    orb.tailOuter?.scale.setScalar(0.0001);
    orb.tailInner?.scale.setScalar(0.0001);
    orb.warn?.scale.setScalar(0.0001);
  }
}
