import { Bone, Matrix4, Object3D, Quaternion, Vector3 } from 'three';

/** heroRig.json 內單條彈簧鏈的設定（由 tools/blender/rigging.py 產生） */
export interface SpringChainConfig {
  bones: string[];
  /** 回復靜止方向的力（每 1/60 秒的位移量，單位 m） */
  stiffness: number;
  /** 速度衰減（每 1/60 秒保留 1 - drag） */
  drag: number;
  gravity: number;
  /** 骨尖碰撞半徑 */
  radius: number;
  colliders: string[];
}

/** 膠囊碰撞體：兩根骨頭端點（可選局部偏移，如 Head→頭頂）之間的線段加半徑 */
export interface CapsuleConfig {
  from: string;
  to: string;
  radius: number;
  /** 起點在 from 骨局部空間的偏移（省略時取骨頭原點） */
  fromOffset?: readonly number[];
  /** 終點在 to 骨局部空間的偏移（省略時取骨頭原點） */
  toOffset?: readonly number[];
}

export interface SpringRigConfig {
  chains: SpringChainConfig[];
  colliders: Record<string, CapsuleConfig>;
}

interface Joint {
  bone: Bone;
  /** 綁定姿勢的局部旋轉（模擬結果以它為基準疊加） */
  restQuat: Quaternion;
  /** 骨頭在自身局部空間指向骨尖的單位向量（glTF 匯出的骨頭沿 +Y） */
  axis: Vector3;
  length: number;
  /** 骨尖目前與上一步的世界座標（Verlet 積分） */
  tail: Vector3;
  prevTail: Vector3;
}

interface Chain {
  cfg: SpringChainConfig;
  joints: Joint[];
  capsules: Capsule[];
}

interface Capsule {
  from: Object3D;
  to: Object3D;
  fromOffset: Vector3 | null;
  toOffset: Vector3 | null;
  radius: number;
  a: Vector3;
  b: Vector3;
}

const GRAVITY_DIR = new Vector3(0, -1, 0);
/** 參數以 60Hz 調校；實際步長換算成同等效果 */
const REF_HZ = 60;

// 運算用暫存（避免每幀配置記憶體）
const _m = new Matrix4();
const _mInv = new Matrix4();
const _q = new Quaternion();
const _qInv = new Quaternion();
const _q2 = new Quaternion();
const _head = new Vector3();
const _restDir = new Vector3();
const _next = new Vector3();
const _vel = new Vector3();
const _tmp = new Vector3();
const _closest = new Vector3();
const _ab = new Vector3();
const _scale = new Vector3();
const _pos = new Vector3();

/**
 * 彈簧骨（裙擺、廣袖）：Verlet 積分的骨尖質點 + 長度約束 + 膠囊碰撞。
 *
 * 與 VRM 彈簧骨同一思路，但做了三點改良以適合高速動作遊戲：
 *  1. 角色平移完全跟隨（否則 8 m/s 衝刺時裙擺會被慣性拖成水平），
 *     改用與速度成正比的「迎風阻力」控制後擺幅度，數值可預期。
 *  2. 角色轉身只部分跟隨（followRotation），保留轉身時衣擺甩動的慣性。
 *  3. 參數以 60Hz 為準，任意幀率都換算成同等效果，120Hz 螢幕上手感一致。
 */
export class SpringBones {
  /** 轉身時骨尖跟隨角色旋轉的比例（1 = 完全跟隨、無甩動） */
  followRotation = 0.75;
  /** 迎風阻力：每 m/s 角色速度產生的後擺力 */
  airDrag = 0.045;
  /** 環境微風（世界座標，每 1/60 秒位移量） */
  readonly breeze = new Vector3(0.05, 0, 0.02);

  private readonly chains: Chain[] = [];
  /** 所有彈簧鏈共用的唯一膠囊清單（每幀統一更新一次，避免每條鏈重複轉換） */
  private readonly uniqueCapsules: Capsule[] = [];
  private readonly prevCenter = new Matrix4();
  private readonly centerQuat = new Quaternion();
  private readonly prevCenterQuat = new Quaternion();
  private hasPrev = false;
  private prevDt = 1 / REF_HZ;
  private time = 0;

  /**
   * @param root 含骨架的模型根節點
   * @param center 角色參考座標系（通常是模型外層群組），用來計算跟隨
   */
  constructor(root: Object3D, private readonly center: Object3D, cfg: SpringRigConfig) {
    const bones = new Map<string, Bone>();
    root.traverse((o) => {
      if (o instanceof Bone) bones.set(o.name, o);
    });
    const get = (name: string): Bone => {
      const b = bones.get(name);
      if (!b) throw new Error(`彈簧骨找不到骨頭：${name}`);
      return b;
    };
    const capsules = new Map<string, Capsule>();
    for (const [key, c] of Object.entries(cfg.colliders)) {
      const toVec = (arr?: readonly number[]): Vector3 | null => (arr ? new Vector3(arr[0] ?? 0, arr[1] ?? 0, arr[2] ?? 0) : null);
      capsules.set(key, {
        from: get(c.from),
        to: get(c.to),
        fromOffset: toVec(c.fromOffset),
        toOffset: toVec(c.toOffset),
        radius: c.radius,
        a: new Vector3(),
        b: new Vector3(),
      });
    }
    for (const cap of capsules.values()) this.uniqueCapsules.push(cap);
    for (const c of cfg.chains) {
      const joints: Joint[] = c.bones.map((name, i) => {
        const bone = get(name);
        const childName = c.bones[i + 1];
        const child = childName ? get(childName) : null;
        // 骨長：有子骨用子骨偏移；末端骨沿用自身相對父骨的距離（等距分段）
        const length = child ? child.position.length() : bone.position.length();
        const axis = child ? child.position.clone().normalize() : new Vector3(0, 1, 0);
        return { bone, restQuat: bone.quaternion.clone(), axis, length, tail: new Vector3(), prevTail: new Vector3() };
      });
      const caps = c.colliders.map((k) => {
        const cap = capsules.get(k);
        if (!cap) throw new Error(`彈簧骨找不到碰撞體：${k}`);
        return cap;
      });
      this.chains.push({ cfg: c, joints, capsules: caps });
    }
  }

  /** 傳送或重新開始時呼叫：骨尖回到目前姿勢的靜止位置，不帶速度 */
  reset(): void {
    this.center.updateWorldMatrix(true, true);
    for (const chain of this.chains) {
      for (const j of chain.joints) {
        j.bone.quaternion.copy(j.restQuat);
        const parent = j.bone.parent;
        if (parent) {
          j.bone.updateMatrix();
          j.bone.matrixWorld.multiplyMatrices(parent.matrixWorld, j.bone.matrix);
        } else {
          j.bone.updateMatrixWorld(true);
        }
        this.restTail(j, j.tail);
        j.prevTail.copy(j.tail);
      }
    }
    this.hasPrev = false;
  }

  /**
   * 每幀於動畫混合器更新之後呼叫。
   * @param dt 真實時間步長（秒）
   * @param velocity 角色世界速度（用於迎風阻力）
   */
  update(dt: number, velocity: Vector3): void {
    if (dt <= 0) return;
    dt = Math.min(dt, 1 / 30);
    this.time += dt;
    this.center.updateWorldMatrix(true, true);
    this.center.matrixWorld.decompose(_pos, this.centerQuat, _scale);
    if (!this.hasPrev) {
      this.reset();
      this.prevCenter.copy(this.center.matrixWorld);
      this.prevCenterQuat.copy(this.centerQuat);
      this.hasPrev = true;
      this.prevDt = dt;
    }
    // 跟隨矩陣：平移完全跟、旋轉部分跟（保留轉身甩動）
    _q2.slerpQuaternions(this.prevCenterQuat, this.centerQuat, this.followRotation);
    _m.compose(_pos, _q2, _scale);
    _mInv.copy(this.prevCenter).invert();
    _m.multiply(_mInv);

    const k = dt * REF_HZ; // 相對 60Hz 的步長比例
    const step = dt * k; // 「每 1/60 秒位移」換算成本步的位移（等效加速度 × dt²）
    const inertia = dt / this.prevDt;
    // 迎風阻力 + 微風（陣風以兩個不同頻率的正弦疊加）
    const gust = 0.6 + 0.4 * Math.sin(this.time * 0.9) * Math.sin(this.time * 2.3 + 1.0);
    _vel.copy(velocity).multiplyScalar(-this.airDrag).addScaledVector(this.breeze, gust);

    // 碰撞膠囊每幀於鏈迴圈之外統一更新一次，避免多條鏈重複轉換同一組膠囊端點
    for (const cap of this.uniqueCapsules) {
      if (cap.fromOffset) cap.a.copy(cap.fromOffset).applyMatrix4(cap.from.matrixWorld);
      else cap.a.setFromMatrixPosition(cap.from.matrixWorld);
      if (cap.toOffset) cap.b.copy(cap.toOffset).applyMatrix4(cap.to.matrixWorld);
      else cap.b.setFromMatrixPosition(cap.to.matrixWorld);
    }

    for (const chain of this.chains) {
      const { cfg } = chain;
      const keep = Math.pow(1 - cfg.drag, k) * inertia;
      for (const j of chain.joints) {
        // 1) 骨尖跟隨角色移動
        j.tail.applyMatrix4(_m);
        j.prevTail.applyMatrix4(_m);
        // 2) Verlet：慣性 + 回復靜止方向 + 重力 + 風
        const parent = j.bone.parent;
        if (!parent) continue;
        // 由已更新的父骨世界矩陣直接算本節骨頭位置（前節 aim 不再遞歸更新子骨）
        _head.copy(j.bone.position).applyMatrix4(parent.matrixWorld);
        this.restDirection(j, _restDir);
        _next.copy(j.tail)
          .addScaledVector(_tmp.subVectors(j.tail, j.prevTail), keep)
          .addScaledVector(_restDir, cfg.stiffness * step)
          .addScaledVector(GRAVITY_DIR, cfg.gravity * step)
          .addScaledVector(_vel, step);
        // 3) 長度約束
        this.constrain(_next, _head, j.length);
        // 4) 膠囊碰撞：骨尖被推出到膠囊表面外，再重新約束長度
        for (const cap of chain.capsules) {
          closestOnSegment(_next, cap.a, cap.b, _closest);
          const min = cap.radius + cfg.radius;
          const d = _tmp.subVectors(_next, _closest).length();
          if (d < min && d > 1e-6) {
            _next.copy(_closest).addScaledVector(_tmp, min / d);
            this.constrain(_next, _head, j.length);
          }
        }
        // 5) 地面：衣襬不可穿進地面（以角色腳底高度為準，樓梯上亦適用）
        const floor = _pos.y + cfg.radius;
        if (_next.y < floor) {
          _next.y = floor;
          this.constrain(_next, _head, j.length);
        }
        j.prevTail.copy(j.tail);
        j.tail.copy(_next);
        // 6) 由骨尖位置反推骨頭局部旋轉
        this.aim(j, _head, _next);
      }
    }
    this.prevCenter.copy(this.center.matrixWorld);
    this.prevCenterQuat.copy(this.centerQuat);
    this.prevDt = dt;
  }

  /** 靜止姿勢下的骨頭方向（世界座標，單位向量） */
  private restDirection(j: Joint, out: Vector3): Vector3 {
    const parent = j.bone.parent;
    if (!parent) return out.set(0, -1, 0);
    parent.matrixWorld.decompose(_tmp, _q, _scale);
    return out.copy(j.axis).applyQuaternion(j.restQuat).applyQuaternion(_q).normalize();
  }

  private restTail(j: Joint, out: Vector3): Vector3 {
    const head = new Vector3().setFromMatrixPosition(j.bone.matrixWorld);
    return this.restDirection(j, out).multiplyScalar(j.length).add(head);
  }

  private constrain(p: Vector3, head: Vector3, length: number): void {
    _tmp.subVectors(p, head);
    const l = _tmp.length();
    if (l < 1e-6) return;
    p.copy(head).addScaledVector(_tmp, length / l);
  }

  /** 讓骨頭指向骨尖：在父骨空間求「靜止方向 → 目前方向」的最短旋轉，疊在靜止旋轉上 */
  private aim(j: Joint, head: Vector3, tail: Vector3): void {
    const parent = j.bone.parent;
    if (!parent) return;
    parent.matrixWorld.decompose(_tmp, _q, _scale);
    _qInv.copy(_q).invert();
    const target = _tmp.subVectors(tail, head).applyQuaternion(_qInv).normalize();
    const rest = _closest.copy(j.axis).applyQuaternion(j.restQuat);
    _q2.setFromUnitVectors(rest, target);
    j.bone.quaternion.copy(_q2).multiply(j.restQuat);
    // 只更新本節骨的局部與世界矩陣（避免遞歸整條子鏈造成 O(L²) 開銷）
    j.bone.updateMatrix();
    j.bone.matrixWorld.multiplyMatrices(parent.matrixWorld, j.bone.matrix);
  }
}

/** 點 p 到線段 ab 的最近點 */
function closestOnSegment(p: Vector3, a: Vector3, b: Vector3, out: Vector3): Vector3 {
  _ab.subVectors(b, a);
  const len2 = _ab.lengthSq();
  const t = len2 > 1e-9 ? Math.min(1, Math.max(0, _tmp.subVectors(p, a).dot(_ab) / len2)) : 0;
  return out.copy(a).addScaledVector(_ab, t);
}
