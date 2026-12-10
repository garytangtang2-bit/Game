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
/** 鏡頭俯仰角上下限（-60° 仰視至 +70° 俯視） */
const PITCH_MIN = (-60 * Math.PI) / 180;
const PITCH_MAX = (70 * Math.PI) / 180;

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
  /** 飛行 Shift 加速時 FOV 平滑擴闊（+8°）權重 */
  private boostWeight = 0;
  private boostTargetWeight = 0;
  private readonly baseFov = data.fov;
  /** T13b 地面閃避 FOV 微擴（+4°）權重 */
  private dodgeWeight = 0;
  private dodgeTargetWeight = 0;
  /** 普攻法陣齊射蓄力 FOV 擴闊（最多 +5°）權重：法陣愈多愈闊，等兩側法陣入鏡 */
  private barrageWeight = 0;
  private barrageTargetWeight = 0;
  /** T13b 受擊鏡頭後彈：0.06 秒向後彈出，再 ease 返原位（只會喺碰撞安全距離內後退） */
  private kickAmp = 0;
  private kickAge = 0;
  private kickDur = 0.34;
  /** 命中推近（FOV 收窄度數）同經過時間 */
  private punchDeg = 0;
  private punchAge = 99;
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
  /** 距離衰減衝擊震動（Boss 重踏最大約 0.25 m，0.25 s 衰減） */
  private impulseAmp = 0;
  private impulseTimer = 0;
  private impulseDur = 0.25;
  private readonly dir = new Vector3();
  private readonly rightVec = new Vector3();
  private readonly lookTarget = new Vector3();
  private initialized = false;
  private readonly ball;

  constructor(private readonly physics: PhysicsWorld) {
    this.camera = new PerspectiveCamera(data.fov, 1, 0.2, 2000);
    this.ball = new physics.R.Ball(data.collisionRadius);
  }

  addTrauma(amount: number): void {
    this.trauma = clamp(this.trauma + amount, 0, 1);
    // G6 運鏡（參考片）：重擊命中嗰下鏡頭向前「推一推」（FOV 收窄），0.05 秒入、0.38 秒返
    const hp = data.hitPunch;
    if (amount >= hp.threshold) {
      const deg = Math.min(hp.maxDeg, amount * hp.maxDeg * 1.6);
      if (deg >= this.punchDeg * (1 - this.punchAge / (hp.rise + hp.fall))) {
        this.punchDeg = deg;
        this.punchAge = 0;
      }
    }
  }

  /** 命中推近包絡（度）：頭 rise 秒線性收窄，之後 ease-out 放返 */
  private currentPunch(): number {
    const hp = data.hitPunch;
    if (this.punchDeg <= 0) return 0;
    if (this.punchAge < hp.rise) return this.punchDeg * (this.punchAge / hp.rise);
    const r = 1 - (this.punchAge - hp.rise) / hp.fall;
    return r <= 0 ? 0 : this.punchDeg * r * r;
  }

  /** 觸發指定世界位移振幅與衰減時長的鏡頭震動（供 Boss 步踏與重擊使用） */
  addImpulseShake(amplitudeMeters: number, durationSec = 0.25): void {
    const amp = clamp(amplitudeMeters, 0, 0.65);
    if (amp >= this.impulseAmp * (this.impulseTimer / Math.max(0.01, this.impulseDur))) {
      this.impulseAmp = amp;
      this.impulseDur = Math.max(0.08, durationSec);
      this.impulseTimer = this.impulseDur;
    }
  }

  /** 設定大招演出鏡頭拉遠與略仰目標權重（0..1） */
  setUltFraming(weight: number): void {
    this.ultTargetWeight = clamp(weight, 0, 1);
  }

  /** 設定飛行加速 FOV 擴闊目標（Shift 加速時平滑擴闊 8°） */
  setBoostActive(active: boolean): void {
    this.boostTargetWeight = active ? 1 : 0;
  }

  /** 地面閃避時 FOV 微微拉闊（+4°），完咗平滑收返 */
  setDodgeActive(active: boolean): void {
    this.dodgeTargetWeight = active ? 1 : 0;
  }

  /** 普攻法陣齊射蓄力運鏡權重（0..1）；放手設 0 會較快收返 */
  setBarrageFraming(weight: number): void {
    this.barrageTargetWeight = clamp(weight, 0, 1);
  }

  /** 受擊鏡頭後彈（米，上限 0.6）：取兩者較大值，唔會疊加到飛走 */
  addBackKick(meters: number, durationSec = 0.34): void {
    const amp = clamp(meters, 0, 0.6);
    if (amp >= this.currentKick()) {
      this.kickAmp = amp;
      this.kickAge = 0;
      this.kickDur = Math.max(0.12, durationSec);
    }
  }

  /** 目前實際鏡頭距離（米，含碰撞拉近，唔含後彈） */
  get currentDistanceM(): number {
    return this.currentDistance;
  }

  /** 後彈包絡：頭 0.06 秒線性彈出，之後二次方 ease 返 0 */
  private currentKick(): number {
    if (this.kickAmp <= 0 || this.kickAge >= this.kickDur) return 0;
    const rise = 0.06;
    if (this.kickAge < rise) return this.kickAmp * (this.kickAge / rise);
    const r = 1 - (this.kickAge - rise) / Math.max(0.01, this.kickDur - rise);
    return this.kickAmp * r * r;
  }

  /** 同步 camera.json 預設值至外部 tuning 物件（令 1.75 m 主角佔畫面約 27% 高度） */
  syncDefaultTuning(target: { shoulderOffset: number; pivotHeight: number; distance: number }): void {
    target.shoulderOffset = data.shoulderOffset;
    target.pivotHeight = data.pivotHeight;
    target.distance = data.distance;
    this.shoulderOffset = data.shoulderOffset;
    this.pivotHeight = data.pivotHeight;
    this.distance = data.distance;
  }

  /** 直接設定朝向（重新開始、過場用） */
  reset(yaw: number, pitch = data.defaultPitch): void {
    this.yaw = yaw;
    this.pitch = clamp(pitch, PITCH_MIN, PITCH_MAX);
    this.initialized = false;
    this.trauma = 0;
    this.impulseAmp = 0;
    this.impulseTimer = 0;
    this.ultWeight = 0;
    this.ultTargetWeight = 0;
    this.boostWeight = 0;
    this.boostTargetWeight = 0;
    this.dodgeWeight = 0;
    this.dodgeTargetWeight = 0;
    this.barrageWeight = 0;
    this.barrageTargetWeight = 0;
    this.kickAmp = 0;
    this.kickAge = 0;
    this.punchDeg = 0;
    this.punchAge = 99;
    if (this.camera.fov !== this.baseFov) {
      this.camera.fov = this.baseFov;
      this.camera.updateProjectionMatrix();
    }
  }

  /** 除錯直接設定鏡頭 yaw／pitch（弧度）並套用 -60° 至 +70° 限制 */
  setAim(yawRad: number, pitchRad: number): void {
    this.yaw = yawRad;
    this.pitch = clamp(pitchRad, PITCH_MIN, PITCH_MAX);
  }

  /** 取得鏡頭目前瞄準方向（單位向量，不含震屏；供 3D 飛行「望邊飛邊」使用） */
  getLookDirection(out: Vector3): Vector3 {
    const cp = Math.cos(this.pitch);
    return out.set(-Math.sin(this.yaw) * cp, -Math.sin(this.pitch), -Math.cos(this.yaw) * cp).normalize();
  }

  /**
   * @param lookDelta 本幀滑鼠位移（像素）
   * @param target 角色腳底位置（已插值）
   */
  update(realDt: number, lookDelta: { x: number; y: number }, target: Vector3): void {
    const sens = data.sensitivity * this.sensitivity;
    this.yaw -= lookDelta.x * sens;
    this.pitch += lookDelta.y * sens * (this.invertY ? -1 : 1);
    this.pitch = clamp(this.pitch, PITCH_MIN, PITCH_MAX);

    this.pivotTarget.set(target.x, target.y + this.pivotHeight, target.z);
    if (!this.initialized) {
      this.pivot.copy(this.pivotTarget);
      this.currentDistance = this.distance + this.extraDistance;
      this.initialized = true;
    } else {
      // 瞬移／閃避跟隨：參考片用「鏡頭慢半拍」，但實測我哋鏡頭近（6.6 m），飛行瞬移 75 m/s 橫閃時連原本跟隨（24）
      // 都追唔切，角色衝出畫面邊（NDC 1.02–1.28）→ 反過嚟閃緊時跟得更貼（最多 ×2.2），閃完隨 dodgeWeight 慢慢放返
      const lagMul = 1 + 1.2 * this.dodgeWeight;
      const kx = damp(data.followSharpnessXZ * lagMul, realDt);
      const ky = damp(data.followSharpnessY * lagMul, realDt);
      this.pivot.x += (this.pivotTarget.x - this.pivot.x) * kx;
      this.pivot.z += (this.pivotTarget.z - this.pivot.z) * kx;
      this.pivot.y += (this.pivotTarget.y - this.pivot.y) * ky;
    }

    // 第一段球體掃掠：由角色頭頂向右偏出過肩樞軸，確保側偏點本身不會插進牆體或磚塊
    this.shoulderPivot.copy(this.pivot);
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);
    if (Math.abs(this.shoulderOffset) > 1e-3) {
      const sign = this.shoulderOffset >= 0 ? 1 : -1;
      this.rightVec.set(rx * sign, 0, rz * sign);
      const safeShoulder = this.probeSegment(this.pivot, this.rightVec, Math.abs(this.shoulderOffset), 0);
      this.shoulderPivot.addScaledVector(this.rightVec, safeShoulder);
    }

    // 大招演出平滑拉遠 +4.2 m、略微仰角以同時收錄浮空主角與 20 m 天空法陣
    this.ultWeight += (this.ultTargetWeight - this.ultWeight) * damp(5.5, realDt);
    const effPitch = clamp(this.pitch - this.ultWeight * 0.24, PITCH_MIN, PITCH_MAX);
    const cp = Math.cos(effPitch);
    // 視線嚴格沿 (yaw, effPitch) 對齊螢幕正中準星；G6 參考片運鏡：肩偏 0.7、樞軸 2.6 m，主角落喺畫面中下、Boss 全身入鏡
    this.dir.set(Math.sin(this.yaw) * cp, Math.sin(effPitch), Math.cos(this.yaw) * cp).normalize();

    const desired = this.distance + this.extraDistance + this.ultWeight * 4.2;
    const allowed = this.probeSegment(this.shoulderPivot, this.dir, desired, data.minDistance);
    const k = allowed < this.currentDistance ? damp(data.collisionPullIn, realDt) : damp(data.collisionEaseOut, realDt);
    this.currentDistance += (allowed - this.currentDistance) * k;
    // 拉近時絕不超過允許距離，防止穿牆或陷入地面
    this.currentDistance = Math.min(this.currentDistance, allowed);

    // 受擊後彈：只用碰撞探測容許嘅剩餘距離，唔會彈入牆
    this.kickAge += realDt;
    let kick = this.currentKick();
    if (kick > 0.002) {
      const safe = this.probeSegment(this.shoulderPivot, this.dir, this.currentDistance + kick, data.minDistance);
      kick = Math.max(0, safe - this.currentDistance);
    }

    const cam = this.camera;
    cam.position.copy(this.shoulderPivot).addScaledVector(this.dir, this.currentDistance + kick);
    this.lookTarget.copy(this.shoulderPivot).addScaledVector(this.dir, -24);
    this.lookTarget.y += this.ultWeight * 2.1;
    cam.lookAt(this.lookTarget);
    // 飛行加速 FOV 平滑擴闊 +8°、地面閃避 +4°（快出慢收；僅在數值變化時更新投影矩陣，零多餘開銷）
    this.boostWeight += (this.boostTargetWeight - this.boostWeight) * damp(7.5, realDt);
    const dodgeRate = this.dodgeTargetWeight > this.dodgeWeight ? 16 : 5;
    this.dodgeWeight += (this.dodgeTargetWeight - this.dodgeWeight) * damp(dodgeRate, realDt);
    // 齊射：慢慢拉闊（跟法陣數量）、放手快啲收返（同後彈一齊）
    const barrageRate = this.barrageTargetWeight > this.barrageWeight ? 3.5 : 9;
    this.barrageWeight += (this.barrageTargetWeight - this.barrageWeight) * damp(barrageRate, realDt);
    this.punchAge += realDt;
    const targetFov = this.baseFov + this.boostWeight * 8.0 + this.dodgeWeight * 4.0 + this.barrageWeight * 5.0 - this.currentPunch();
    if (Math.abs(cam.fov - targetFov) > 0.02) {
      cam.fov = targetFov;
      cam.updateProjectionMatrix();
    }
    this.applyShake(realDt);
  }

  /**
   * 公開鏡頭碰撞探測（供大招運鏡等預設鏡頭共用同一套球體掃掠與碰撞群組）：
   * 由 origin 沿單位方向 unitDir 最遠 maxDist，回傳唔會撞牆／建築／地形嘅安全距離。
   */
  probeSafeDistance(origin: Vector3, unitDir: Vector3, maxDist: number, minDist = 0): number {
    return this.probeSegment(origin, unitDir, maxDist, minDist);
  }

  /** 球體掃掠（spherecast）：由 origin 沿單位方向 unitDir 探測牆、磚與地面，回傳安全距離 */
  private probeSegment(origin: Vector3, unitDir: Vector3, maxDist: number, minDist: number): number {
    if (maxDist <= 0.001) return 0;
    const hit = this.physics.world.castShape(
      { x: origin.x, y: origin.y, z: origin.z },
      { x: 0, y: 0, z: 0, w: 1 },
      { x: unitDir.x, y: unitDir.y, z: unitDir.z },
      this.ball,
      0,
      maxDist,
      true,
      this.physics.R.QueryFilterFlags.EXCLUDE_SENSORS,
      CollisionGroups.cameraQuery,
    );
    if (!hit) return maxDist;
    return Math.max(minDist, hit.time_of_impact - 0.08);
  }

  private applyShake(realDt: number): void {
    if (this.trauma <= 0 && this.impulseTimer <= 0) return;
    this.shakeTime += realDt;
    const s = data.shake;
    // frequency 係角頻率（rad/s）：舊值 18 → 主頻只有 2.9 Hz，似搖晃唔似震（Gemini 研究 bug C）。
    // 12-10 改 95：主頻約 15 Hz、第二分量約 35 Hz，每 1–2 格換方向，對齊參考片 15–25 Hz
    const t = this.shakeTime * s.frequency;
    const n1 = Math.sin(t * 1.0) * 0.6 + Math.sin(t * 2.3 + 1.3) * 0.4;
    const n2 = Math.sin(t * 1.3 + 4.1) * 0.6 + Math.sin(t * 2.9 + 0.7) * 0.4;
    const n3 = Math.sin(t * 0.9 + 2.2) * 0.6 + Math.sin(t * 2.1 + 5.1) * 0.4;
    if (this.trauma > 0) {
      // G15：trauma² 喺 0.1–0.4 只得 0.01–0.16，命中幾乎睇唔到震 → 改 trauma^1.5（同時 maxAngle 0.045 → 0.07、頻率 22 → 18）
      const amt = this.trauma * Math.sqrt(this.trauma) * this.shakeScale;
      this.camera.rotateX(n1 * s.maxAngle * amt);
      this.camera.rotateY(n2 * s.maxAngle * amt);
      this.camera.rotateZ(n3 * s.maxAngle * amt * 0.6);
      this.camera.position.y += n2 * s.maxOffset * amt * 0.5;
      this.trauma = Math.max(0, this.trauma - s.decay * realDt);
    }
    if (this.impulseTimer > 0) {
      const ratio = this.impulseTimer / Math.max(0.01, this.impulseDur);
      const disp = this.impulseAmp * ratio * ratio * this.shakeScale;
      this.camera.position.x += n1 * disp * 0.55;
      this.camera.position.y += n2 * disp;
      this.camera.rotateZ(n3 * disp * 0.045);
      this.impulseTimer = Math.max(0, this.impulseTimer - realDt);
    }
  }

  /** 鏡頭水平前方（供角色移動使用） */
  get forwardYaw(): number {
    return this.yaw;
  }
}
