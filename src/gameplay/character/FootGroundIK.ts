import { type Object3D, Quaternion, Vector3 } from 'three';
import { sampleIslandHeight } from '../../arena/islandGeo';
import { CollisionGroups } from '../../physics/Groups';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';
import { isInsideMainIslandSurface, sampleVisualGroundY } from './CharacterPhysics';

/** 腳底射線起點高於剛體原點的距離（m）與最大向下長度（對齊 1.75 m 寫實身形） */
const RAY_UP = 0.72;
const RAY_LEN = 1.45;
/** 可接受的腳底地面高度差上限（超過即視為牆頂或懸崖，不貼） */
const MAX_STEP_UP = 0.46;
const MAX_STEP_DOWN = 0.42;
/** 骨盆下沉／上抬限制（m） */
const HIP_MIN = -0.24;
const HIP_MAX = 0.08;
/** 單腳最大抬升（m） */
const LIFT_MAX = 0.32;
/** IK 重複求解次數上限與收斂門檻（5 mm 的平方） */
const IK_ITERATIONS = 4;
const IK_TOLERANCE_SQ = 0.005 * 0.005;

interface LegChain {
  readonly thigh: Object3D;
  readonly shin: Object3D;
  readonly foot: Object3D;
  /** 最近一次該腳下方地面世界高度 */
  groundY: number;
  /** 平滑後的抬腳量（m） */
  lift: number;
}

/**
 * 雙腳貼地控制器（逐腳 Rapier 向下射線＋石板表層校正＋骨盆偏移＋解析式兩骨 IK）：
 * 1. `sample()`：動畫更新後，於「每隻腳實際世界 XZ」向下射線取地面高度，
 *    以較低一腳決定骨盆下沉量（防止低腳懸空），結果經指數平滑（無突跳）。
 * 2. `solve()`：modelHolder 高度套用後，對較高地面那隻腳做兩骨 IK（大腿＋小腿），
 *    把腳掌抬上石階或斜坡（防止腳陷入磚面），並保留動畫原本的腳掌世界朝向。
 * 演算法參照 Daniel Holden 的解析式兩骨 IK（餘弦定理＋兩次軸角旋轉），與骨骼本地軸方向無關。
 */
export class FootGroundIK {
  private legs: LegChain[] = [];
  private hipOffset = 0;
  private ikWeight = 0;
  private lastMaxError = 0;
  private lowestGround = 0;

  private readonly a = new Vector3();
  private readonly b = new Vector3();
  private readonly c = new Vector3();
  private readonly t = new Vector3();
  private readonly target = new Vector3();
  private readonly v0 = new Vector3();
  private readonly v1 = new Vector3();
  private readonly axis0 = new Vector3();
  private readonly axis1 = new Vector3();
  private readonly aGr = new Quaternion();
  private readonly bGr = new Quaternion();
  private readonly footGr = new Quaternion();
  private readonly qTmp = new Quaternion();
  private readonly qInv = new Quaternion();
  private readonly rootQuat = new Quaternion();

  bind(model: Object3D): void {
    this.legs = [];
    for (const side of ['l', 'r'] as const) {
      const thigh = model.getObjectByName(`upperleg${side}`);
      const shin = model.getObjectByName(`lowerleg${side}`);
      const foot = model.getObjectByName(`foot${side}`);
      if (thigh && shin && foot) this.legs.push({ thigh, shin, foot, groundY: 0, lift: 0 });
    }
  }

  /** 目前平滑後的骨盆高度偏移（m），套用於 modelHolder.position.y */
  get hipOffsetY(): number {
    return this.hipOffset;
  }

  /** 最近一次雙腳參考平面與實際地面的最大誤差（m，供 debugClipTest 查核） */
  get maxFootErrorM(): number {
    return this.lastMaxError;
  }

  /** 最近一次取樣的最低腳下地面世界高度（供布料離地保護使用） */
  get groundWorldY(): number {
    return this.lowestGround;
  }

  /**
   * 動畫更新後呼叫：逐腳取樣地面並更新骨盆偏移。
   * @param root 角色根節點（位置即剛體腳底原點）
   */
  sample(
    dt: number,
    physics: PhysicsWorld | null,
    root: Object3D,
    grounded: boolean,
    active: boolean,
  ): void {
    const want = grounded && active && physics !== null && this.legs.length === 2 ? 1 : 0;
    const blend = 1 - Math.exp(-12 * Math.max(0.001, dt));
    this.ikWeight += (want - this.ikWeight) * blend;
    const rootY = root.position.y;
    this.lowestGround = rootY;

    let targetHip = 0;
    if (physics && this.ikWeight > 0.01 && this.legs.length === 2) {
      root.updateMatrixWorld(true);
      let minD = Infinity;
      for (const leg of this.legs) {
        leg.foot.getWorldPosition(this.c);
        leg.groundY = this.sampleFootGround(physics, this.c.x, rootY, this.c.z);
        minD = Math.min(minD, leg.groundY - rootY);
      }
      // 骨盆貼合較低一腳（低腳不懸空），高腳交由兩骨 IK 抬起
      targetHip = Math.max(HIP_MIN, Math.min(HIP_MAX, minD));
      this.lowestGround = rootY + minD;
    } else {
      for (const leg of this.legs) leg.groundY = rootY;
    }
    const k = 1 - Math.exp(-16 * Math.max(0.001, dt));
    this.hipOffset += (targetHip * this.ikWeight - this.hipOffset) * k;
  }

  /**
   * modelHolder 高度已套用後呼叫：對地面較高的腳做兩骨 IK 抬升，並量度腳底誤差。
   * @param holderWorldY 動畫參考平面（modelHolder 原點）的世界高度
   */
  solve(dt: number, root: Object3D, holderWorldY: number): void {
    if (this.legs.length !== 2) return;
    const k = 1 - Math.exp(-18 * Math.max(0.001, dt));
    let maxErr = 0;
    let anyLift = false;
    for (const leg of this.legs) {
      const targetLift = Math.max(0, Math.min(LIFT_MAX, leg.groundY - holderWorldY)) * this.ikWeight;
      leg.lift += (targetLift - leg.lift) * k;
      if (leg.lift > 0.003) anyLift = true;
      if (this.ikWeight > 0.5) {
        maxErr = Math.max(maxErr, Math.abs(holderWorldY + leg.lift - leg.groundY));
      }
    }
    this.lastMaxError = maxErr;
    if (!anyLift) return;

    root.updateMatrixWorld(true);
    root.getWorldQuaternion(this.rootQuat);
    for (const leg of this.legs) {
      if (leg.lift <= 0.003) continue;
      // 大腿被 HeroProportions 非均勻拉長（Y ×2），小腿喺被拉長嘅父空間入面轉會變形，
      // 一次解析解會將屈膝角放大（實測要抬 4 cm 變咗抬 22 cm）。固定目標點重複解，直至腳踝誤差 < 5 mm
      leg.foot.getWorldPosition(this.target);
      this.target.y += leg.lift;
      for (let iter = 0; iter < IK_ITERATIONS; iter++) {
        this.solveLeg(leg, this.target);
        leg.foot.getWorldPosition(this.c);
        if (this.c.distanceToSquared(this.target) < IK_TOLERANCE_SQ) break;
      }
    }
  }

  /** 解析式兩骨 IK：把腳踝移向世界座標 target，維持動畫腳掌朝向 */
  private solveLeg(leg: LegChain, target: Vector3): void {
    const { thigh, shin, foot } = leg;
    thigh.getWorldPosition(this.a);
    shin.getWorldPosition(this.b);
    foot.getWorldPosition(this.c);
    this.t.copy(target);
    thigh.getWorldQuaternion(this.aGr);
    shin.getWorldQuaternion(this.bGr);
    foot.getWorldQuaternion(this.footGr);

    const lab = this.a.distanceTo(this.b);
    const lcb = this.b.distanceTo(this.c);
    if (lab < 1e-4 || lcb < 1e-4) return;
    const lat = Math.max(0.01, Math.min((lab + lcb) * 0.999, this.a.distanceTo(this.t)));

    const acab0 = angleBetween(this.v0.subVectors(this.c, this.a), this.v1.subVectors(this.b, this.a));
    const babc0 = angleBetween(this.v0.subVectors(this.a, this.b), this.v1.subVectors(this.c, this.b));
    const acat0 = angleBetween(this.v0.subVectors(this.c, this.a), this.v1.subVectors(this.t, this.a));
    const acab1 = Math.acos(clamp1((lcb * lcb - lab * lab - lat * lat) / (-2 * lab * lat)));
    const babc1 = Math.acos(clamp1((lat * lat - lab * lab - lcb * lcb) / (-2 * lab * lcb)));

    // 屈膝軸：腿伸直時退回角色右方向，確保膝蓋永遠向前彎
    this.axis0.crossVectors(this.v0.subVectors(this.c, this.a), this.v1.subVectors(this.b, this.a));
    if (this.axis0.lengthSq() < 1e-10) this.axis0.set(1, 0, 0).applyQuaternion(this.rootQuat);
    this.axis0.normalize();
    this.axis1.crossVectors(this.v0.subVectors(this.c, this.a), this.v1.subVectors(this.t, this.a));
    const hasAxis1 = this.axis1.lengthSq() > 1e-12;
    if (hasAxis1) this.axis1.normalize();

    // 大腿世界旋轉 = r2 * r0 * aGr，對應本地右乘順序為先 r2 後 r0；小腿修正膝角（r1）
    this.qInv.copy(this.aGr).invert();
    if (hasAxis1) {
      const r2Axis = this.v0.copy(this.axis1).applyQuaternion(this.qInv);
      this.qTmp.setFromAxisAngle(r2Axis, acat0);
      thigh.quaternion.multiply(this.qTmp);
    }
    const r0Axis = this.v0.copy(this.axis0).applyQuaternion(this.qInv);
    this.qTmp.setFromAxisAngle(r0Axis, acab1 - acab0);
    thigh.quaternion.multiply(this.qTmp);
    this.qInv.copy(this.bGr).invert();
    const r1Axis = this.v0.copy(this.axis0).applyQuaternion(this.qInv);
    this.qTmp.setFromAxisAngle(r1Axis, babc1 - babc0);
    shin.quaternion.multiply(this.qTmp);

    // 保留動畫腳掌世界朝向（腳底平貼，不隨小腿旋轉翹起）
    thigh.updateMatrixWorld(true);
    shin.getWorldQuaternion(this.qTmp);
    foot.quaternion.copy(this.qTmp.invert().multiply(this.footGr));
    foot.updateMatrixWorld(true);
  }

  private sampleFootGround(physics: PhysicsWorld, x: number, refY: number, z: number): number {
    const originY = refY + RAY_UP;
    const ray = new physics.R.Ray({ x, y: originY, z }, { x: 0, y: -1, z: 0 });
    const hit = physics.world.castRay(
      ray, RAY_LEN, true, physics.R.QueryFilterFlags.EXCLUDE_SENSORS, CollisionGroups.groundQuery,
    );
    // 射線起點已在牆體內（toi≈0）或落差過大時視為無效，退回剛體原點高度
    let y = refY;
    if (hit && hit.timeOfImpact > 0.02) {
      const hy = originY - hit.timeOfImpact;
      if (hy - refY < MAX_STEP_UP && refY - hy < MAX_STEP_DOWN) y = hy;
    }
    // 主島地形：碰撞網格較粗，補上視覺地表（含石板走道厚度）防止腳陷入石板
    if (isInsideMainIslandSurface(x, z, 1.5)) {
      const baseTerrainY = sampleIslandHeight(x, z);
      if (Math.abs(y - baseTerrainY) < 0.3) y = Math.max(y, sampleVisualGroundY(x, z));
    }
    return y;
  }

  reset(): void {
    this.hipOffset = 0;
    this.ikWeight = 0;
    this.lastMaxError = 0;
    for (const leg of this.legs) leg.lift = 0;
  }
}

function clamp1(x: number): number {
  return Math.max(-1, Math.min(1, x));
}

/** 兩向量夾角（弧度，安全處理零長度） */
function angleBetween(u: Vector3, v: Vector3): number {
  const d = u.length() * v.length();
  if (d < 1e-10) return 0;
  return Math.acos(clamp1(u.dot(v) / d));
}
