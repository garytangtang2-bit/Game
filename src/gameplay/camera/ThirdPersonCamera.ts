import { PerspectiveCamera, Vector3 } from 'three';
import { clamp, damp } from '../../core/MathUtil';
import data from '../../data/camera.json';
import { CollisionGroups } from '../../physics/Groups';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';

/**
 * 第三人稱鏡頭。
 *  - 軌道控制：滑鼠／觸控板調整 yaw、pitch（靈敏度、反轉 Y 可調）
 *  - 阻尼跟隨：水平跟得緊（避免角色在畫面中漂移），垂直較鬆（上下台階時鏡頭不抖）
 *  - 碰撞：從樞軸向鏡頭位置做球體掃掠（shape cast），被牆或建築擋住時拉近；
 *          拉近要快（不可穿牆），恢復要慢（避免來回抽動）
 *  - 震動：trauma 模型，強度 = trauma²，可在設定中調整或關閉
 */
export class ThirdPersonCamera {
  readonly camera: PerspectiveCamera;
  yaw = 0;
  pitch = data.defaultPitch;
  sensitivity = 1;
  invertY = false;
  shakeScale = 1;
  /** 額外距離（戰鬥中依 Boss 距離拉遠，里程碑 3–4 使用） */
  extraDistance = 0;
  /** 大招鏡頭演出權重（0..1：平滑拉遠並略微仰望天空法陣與光柱） */
  private ultWeight = 0;
  private ultTargetWeight = 0;
  /** 過肩鏡頭參數（可於 ?debug 調參面板即時修改） */
  shoulderOffset = data.shoulderOffset;
  pivotHeight = data.pivotHeight;
  distance = data.distance;

  private readonly pivot = new Vector3();
  private readonly pivotTarget = new Vector3();
  private readonly shoulderPivot = new Vector3();
  private currentDistance = data.distance;
  private trauma = 0;
  private shakeTime = 0;
  private readonly dir = new Vector3();
  private initialized = false;
  private readonly ball;

  constructor(private readonly physics: PhysicsWorld) {
    this.camera = new PerspectiveCamera(data.fov, 1, 0.2, 2000);
    this.ball = new physics.R.Ball(data.collisionRadius);
  }

  addTrauma(amount: number): void {
    this.trauma = clamp(this.trauma + amount, 0, 1);
  }

  /** 設定大招演出鏡頭拉遠與略仰目標權重（0..1） */
  setUltFraming(weight: number): void {
    this.ultTargetWeight = clamp(weight, 0, 1);
  }

  /** 直接設定朝向（重新開始、過場用） */
  reset(yaw: number, pitch = data.defaultPitch): void {
    this.yaw = yaw;
    this.pitch = pitch;
    this.initialized = false;
    this.trauma = 0;
    this.ultWeight = 0;
    this.ultTargetWeight = 0;
  }

  /**
   * @param lookDelta 本幀滑鼠位移（像素）
   * @param target 角色腳底位置（已插值）
   */
  update(realDt: number, lookDelta: { x: number; y: number }, target: Vector3): void {
    const sens = data.sensitivity * this.sensitivity;
    this.yaw -= lookDelta.x * sens;
    this.pitch += lookDelta.y * sens * (this.invertY ? -1 : 1);
    this.pitch = clamp(this.pitch, data.pitchMin, data.pitchMax);

    this.pivotTarget.set(target.x, target.y + this.pivotHeight, target.z);
    if (!this.initialized) {
      this.pivot.copy(this.pivotTarget);
      this.currentDistance = this.distance + this.extraDistance;
      this.initialized = true;
    } else {
      const kx = damp(data.followSharpnessXZ, realDt);
      const ky = damp(data.followSharpnessY, realDt);
      this.pivot.x += (this.pivotTarget.x - this.pivot.x) * kx;
      this.pivot.z += (this.pivotTarget.z - this.pivot.z) * kx;
      this.pivot.y += (this.pivotTarget.y - this.pivot.y) * ky;
    }

    // 過肩斜側偏移：鏡頭比視線目標更偏右少許，令主角位於畫面左下 1/3 且呈現 3/4 側面與施法手臂
    this.shoulderPivot.copy(this.pivot);
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);
    if (this.shoulderOffset !== 0) {
      this.shoulderPivot.x += rx * this.shoulderOffset * 0.62;
      this.shoulderPivot.z += rz * this.shoulderOffset * 0.62;
    }

    // 大招演出平滑拉遠 +4.2 m、略微仰角以同時收錄浮空主角與 20 m 天空法陣
    this.ultWeight += (this.ultTargetWeight - this.ultWeight) * damp(5.5, realDt);
    const effPitch = clamp(this.pitch - this.ultWeight * 0.24, data.pitchMin, data.pitchMax);
    const cp = Math.cos(effPitch);
    this.dir.set(Math.sin(this.yaw) * cp, Math.sin(effPitch), Math.cos(this.yaw) * cp);
    if (this.shoulderOffset !== 0) {
      // 額外微側偏讓角色露出側面輪廓與伸出施法的手
      this.dir.x += rx * (this.shoulderOffset * 0.13);
      this.dir.z += rz * (this.shoulderOffset * 0.13);
      this.dir.normalize();
    }
    const desired = this.distance + this.extraDistance + this.ultWeight * 4.2;
    const allowed = this.probe(desired);
    const k = allowed < this.currentDistance ? damp(data.collisionPullIn, realDt) : damp(data.collisionEaseOut, realDt);
    this.currentDistance += (allowed - this.currentDistance) * k;
    // 拉近時絕不超過允許距離（避免平滑造成短暫穿牆）
    this.currentDistance = Math.min(this.currentDistance, allowed);

    const cam = this.camera;
    cam.position.copy(this.shoulderPivot).addScaledVector(this.dir, this.currentDistance);
    const lookY = this.shoulderPivot.y + this.ultWeight * 2.1;
    cam.lookAt(this.shoulderPivot.x, lookY, this.shoulderPivot.z);
    this.applyShake(realDt);
  }

  /** 球體掃掠：回傳鏡頭可到達的最遠距離 */
  private probe(maxDist: number): number {
    const hit = this.physics.world.castShape(
      { x: this.shoulderPivot.x, y: this.shoulderPivot.y, z: this.shoulderPivot.z },
      { x: 0, y: 0, z: 0, w: 1 },
      { x: this.dir.x, y: this.dir.y, z: this.dir.z },
      this.ball,
      0,
      maxDist,
      true,
      this.physics.R.QueryFilterFlags.EXCLUDE_SENSORS,
      CollisionGroups.cameraQuery,
    );
    if (!hit) return maxDist;
    return Math.max(data.minDistance, hit.time_of_impact - 0.05);
  }

  private applyShake(realDt: number): void {
    if (this.trauma <= 0) return;
    this.shakeTime += realDt;
    const s = data.shake;
    const amt = this.trauma * this.trauma * this.shakeScale;
    const t = this.shakeTime * s.frequency;
    // 多個不同頻率的正弦疊加，近似平滑噪聲
    const n1 = Math.sin(t * 1.0) * 0.6 + Math.sin(t * 2.3 + 1.3) * 0.4;
    const n2 = Math.sin(t * 1.3 + 4.1) * 0.6 + Math.sin(t * 2.9 + 0.7) * 0.4;
    const n3 = Math.sin(t * 0.9 + 2.2) * 0.6 + Math.sin(t * 2.1 + 5.1) * 0.4;
    this.camera.rotateX(n1 * s.maxAngle * amt);
    this.camera.rotateY(n2 * s.maxAngle * amt);
    this.camera.rotateZ(n3 * s.maxAngle * amt * 0.6);
    this.camera.position.y += n2 * s.maxOffset * amt * 0.5;
    this.trauma = Math.max(0, this.trauma - s.decay * realDt);
  }

  /** 鏡頭水平前方（供角色移動使用） */
  get forwardYaw(): number {
    return this.yaw;
  }
}
