import { Quaternion, Vector3, type PerspectiveCamera } from 'three';
import { sampleIslandHeight } from '../../arena/islandGeo';

/**
 * 大招「星劍焚界」前搖預設運鏡（T14c）：
 * - 全程以真實時間驅動（世界慢動作唔影響鏡頭），由 UltCinematicDirector 每幀傳入經過秒數；
 * - 三個鏡頭段落：
 *   0.0–0.9 s 低角度由主角背後環繞到左前方；
 *   0.9–1.7 s 慢推近手／杖頭同面部（魔法陣亮起）；
 *   1.7–2.8 s 拉後升高到高空廣角（地面法陣全圈＋天頂雲渦＋落點同框）；
 *   2.8–3.2 s 光束落地期間 0.4 s 平滑交返第三人稱鏡頭；
 * - 關鍵幀用主角本地柱座標（方位角／半徑／高度）＋單調三次 Hermite 插值（Fritsch–Butland 切線），
 *   段與段之間速度連續、轉折位自然減速，冇硬切、冇過衝；
 * - 用 ThirdPersonCamera 同一套球體掃掠避牆，再加地形高度下限，唔會穿牆或者插入地面；
 * - 每幀零配置（全部暫存向量預先建立）。
 */

/** 鏡頭關鍵幀通道索引 */
const CH_PHI = 0;
const CH_RADIUS = 1;
const CH_HEIGHT = 2;
const CH_FLOAT = 3;
const CH_LOOK_F = 4;
const CH_LOOK_R = 5;
const CH_LOOK_U = 6;
const CH_FOCUS = 7;
const CH_TARGET = 8;
const CH_FOV = 9;
const CH_ROLL = 10;
const CH_FACE = 11;
const CH_COUNT = 12;

const DEG = Math.PI / 180;

/** 鏡頭段落時間表（秒，真實時間）；debugUltCinematic 會原樣回報 */
export const ULT_CAM_SHOTS = {
  /** 低角度環繞：背後 → 左前方 */
  orbit: [0.0, 0.9],
  /** 慢推近手／杖／面 */
  pushIn: [0.9, 1.7],
  /** 拉後升高至高空廣角 */
  wide: [1.7, 2.8],
  /** Gary 12-10「太 Hea」：釋放後唔再即刻交返——側後高位望住半空主角＋火神劍劈落 Boss，命中一刻低角度打側（Dutch） */
  strike: [2.8, 4.4],
  /** 交返第三人稱鏡頭（命中之後） */
  blendOut: [4.4, 4.9],
} as const;

/** 前搖總長（秒）＝高空廣角結束＝大招釋放時刻 */
export const ULT_CAM_WINDUP_SEC = ULT_CAM_SHOTS.wide[1];
/** 開始交返第三人稱嘅時刻（黑邊同步收起） */
export const ULT_CAM_BLEND_START_SEC = ULT_CAM_SHOTS.blendOut[0];
/** 交返第三人稱鏡頭所需秒數 */
export const ULT_CAM_BLEND_OUT_SEC = ULT_CAM_SHOTS.blendOut[1] - ULT_CAM_SHOTS.blendOut[0];

/**
 * 關鍵幀表（第 0 格喺開鏡時由當前第三人稱鏡頭換算，確保第一幀零跳動）：
 * [時間 s, 方位角°（0 = 主角正後、90 = 左側、180 = 正前）, 水平半徑 m, 鏡頭高度 m（相對腳底）,
 *  鏡頭跟隨浮空比例, 注視點前 m, 注視點右 m, 注視點高 m（相對腳底＋浮空）,
 *  注視點靠攏焦點權重, 注視點靠攏大招落點權重, FOV°, 滾轉°, 焦點由手／杖（0）移到面部（1）]
 */
const KEY_TABLE: readonly (readonly number[])[] = [
  [0.00, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  // Gary 12-10 武俠御劍：0–1.7 s 主角喺地上打馬步推掌、弓步掄杖、金雞獨立 → 舊版貼身特寫淨係見到半身同魔法陣，
  // 改成左前方 4.6–5 m 腰高中景，全身（連腳）入鏡；之後跟住主角躍起舉杖
  // 機位 1.6–1.9 m 微微俯望：腰高機位會平望地面法陣，光暈蓋過雙腳
  [0.45, 110, 5.0, 1.6, 0.1, 0.0, 0.0, 0.85, 0.0, 0.0, 50, 0, 0.0],
  [0.90, 138, 4.8, 1.6, 0.15, 0.0, 0.0, 0.85, 0.0, 0.0, 50, 0, 0.0],
  [1.30, 150, 4.6, 1.7, 0.4, 0.0, 0.0, 0.9, 0.0, 0.0, 50, -2, 0.0],
  [1.70, 156, 4.6, 1.9, 0.7, 0.0, 0.0, 1.05, 0.0, 0.0, 50, -2, 0.0],
  // 凌空舉杖（約 2.45 s）：鏡頭跟住升起、略為拉後，法杖指天同天頂魔法陣同框
  [2.20, 140, 6.0, 2.4, 0.9, 0.0, 0.0, 1.4, 0.0, 0.0, 56, 0, 0.0],
  [2.80, 34, 16.0, 12.0, 0.2, 1.0, 0.0, 2.4, 0.0, 0.38, 62, 0, 0.5],
  // 劈落：由高空降到主角左後側 7 m 高，注視點靠向落點——半空主角、天上火神劍、Boss 同框
  // R7-1（第 7 次評審：劍只係畫面頂一團橙光）：低機位向上望、FOV 加闊，劍身完整入鏡
  [3.35, 30, 13.0, 2.2, 0.6, 2.0, 0.0, 10.0, 0.0, 0.42, 76, -3, 0.5],
  // 命中（約 3.95 s）：再壓低、推近少少，鏡頭打側 −7°（Dutch tilt）加強衝擊
  // Gary 12-10：命中格主角被擠到右邊切一半、睇唔到反衝動作 → 注視點靠落點 0.42 → 0.30、FOV 加闊
  // Gary 12-10 武俠御劍：命中一刻主角收杖指向後要睇得清 → 半徑 10 → 7.5 m、注視點靠落點 0.30 → 0.22
  [3.95, 56, 7.5, 2.4, 0.8, 1.0, 0.0, 2.0, 0.0, 0.22, 66, -6, 0.5],
  // 命中後餘韻：慢慢回正
  [4.40, 52, 7.8, 2.6, 0.8, 1.0, 0.0, 2.0, 0.0, 0.22, 64, -3, 0.5],
];
const KEY_COUNT = KEY_TABLE.length;

/** 0..1 平滑 S 曲線（五次 smootherstep，首尾速度與加速度皆為 0） */
function smoother(x: number): number {
  const t = x <= 0 ? 0 : x >= 1 ? 1 : x;
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** 由 ThirdPersonCamera 提供嘅避牆探測（同一套球體掃掠與碰撞群組） */
export type CameraProbe = (origin: Vector3, unitDir: Vector3, maxDist: number, minDist: number) => number;

export class UltCinematicCamera {
  /** 各關鍵幀時間 */
  private readonly keyT = new Float64Array(KEY_COUNT);
  /** 各關鍵幀通道值（KEY_COUNT × CH_COUNT） */
  private readonly keyV = new Float64Array(KEY_COUNT * CH_COUNT);
  /** 各關鍵幀通道切線（單調三次 Hermite） */
  private readonly keyM = new Float64Array(KEY_COUNT * CH_COUNT);
  /** 本幀插值結果 */
  private readonly val = new Float64Array(CH_COUNT);

  private readonly fwd = new Vector3();
  private readonly right = new Vector3();
  private readonly targetAnchor = new Vector3();
  private readonly tmpPos = new Vector3();
  private readonly tmpLook = new Vector3();
  private readonly tmpLocalLook = new Vector3();
  private readonly tmpFocus = new Vector3();
  private readonly tmpPivot = new Vector3();
  private readonly tmpDir = new Vector3();
  private readonly gpPos = new Vector3();
  private readonly gpQuat = new Quaternion();
  private readonly cinQuat = new Quaternion();
  private static readonly UP = new Vector3(0, 1, 0);

  /** 避牆拉近量（m）：撞牆即時拉近、離牆後平滑放返，避免跳動 */
  private collisionDeficit = 0;
  private lastFov = -1;
  active = false;

  constructor(private readonly probe: CameraProbe) {
    for (let k = 0; k < KEY_COUNT; k++) {
      const row = KEY_TABLE[k]!;
      this.keyT[k] = row[0]!;
      for (let c = 0; c < CH_COUNT; c++) {
        // 角度通道（方位角、滾轉）換算為弧度
        const isAngle = c === CH_PHI || c === CH_ROLL;
        this.keyV[k * CH_COUNT + c] = row[c + 1]! * (isAngle ? DEG : 1);
      }
    }
  }

  /**
   * 開鏡：以當前第三人稱鏡頭位姿作第 0 幀，鎖定主角朝向與大招落點。
   * @param heroFeet 主角腳底（已插值）
   * @param heroYaw 主角朝向（弧度；前方 = (-sin, 0, -cos)）
   * @param targetPoint 大招落點（準星命中點）
   */
  start(cam: PerspectiveCamera, heroFeet: Vector3, heroYaw: number, targetPoint: Vector3): void {
    this.fwd.set(-Math.sin(heroYaw), 0, -Math.cos(heroYaw));
    this.right.set(Math.cos(heroYaw), 0, -Math.sin(heroYaw));
    this.targetAnchor.copy(targetPoint);
    this.targetAnchor.y += 2.0;

    // 將當前鏡頭位置換算成主角本地柱座標（方位角 0 = 正後方，逆時針經左側）
    this.tmpDir.copy(cam.position).sub(heroFeet);
    const f = this.tmpDir.dot(this.fwd);
    const r = this.tmpDir.dot(this.right);
    const base = 0;
    this.keyV[base + CH_PHI] = Math.atan2(-r, -f);
    this.keyV[base + CH_RADIUS] = Math.max(0.5, Math.hypot(f, r));
    this.keyV[base + CH_HEIGHT] = this.tmpDir.y;
    this.keyV[base + CH_FLOAT] = 0;
    // 當前注視點：鏡頭前方 12 m，同樣換算到主角本地座標
    cam.getWorldDirection(this.tmpLook);
    this.tmpLook.multiplyScalar(12).add(cam.position).sub(heroFeet);
    this.keyV[base + CH_LOOK_F] = this.tmpLook.dot(this.fwd);
    this.keyV[base + CH_LOOK_R] = this.tmpLook.dot(this.right);
    this.keyV[base + CH_LOOK_U] = this.tmpLook.y;
    this.keyV[base + CH_FOCUS] = 0;
    this.keyV[base + CH_TARGET] = 0;
    this.keyV[base + CH_FOV] = cam.fov;
    this.keyV[base + CH_ROLL] = 0;
    this.keyV[base + CH_FACE] = 0.3;

    this.computeTangents();
    this.collisionDeficit = 0;
    this.lastFov = cam.fov;
    this.active = true;
  }

  /**
   * 每幀套用預設運鏡（喺第三人稱鏡頭更新之後呼叫，會讀取當幀第三人稱位姿作交返目標）。
   * @param t 開鏡後經過嘅真實秒數
   * @param realDt 本幀真實秒數
   * @param heroFeet 主角腳底（已插值）
   * @param heroFloat 主角模型浮空偏移（m）
   * @param hands 合掌／杖頭發射點（世界座標）
   * @param face 面部位置（世界座標）
   * @returns 仍然由預設運鏡控制鏡頭時回傳 true
   */
  apply(
    cam: PerspectiveCamera, t: number, realDt: number,
    heroFeet: Vector3, heroFloat: number, hands: Vector3, face: Vector3,
  ): boolean {
    if (!this.active) return false;
    const blendStart = ULT_CAM_SHOTS.blendOut[0];
    const blendEnd = ULT_CAM_SHOTS.blendOut[1];
    if (t >= blendEnd) {
      this.active = false;
      return false;
    }

    // 1) 記低當幀第三人稱位姿（交返目標）
    this.gpPos.copy(cam.position);
    this.gpQuat.copy(cam.quaternion);
    const gpFov = cam.fov;

    // 2) 關鍵幀插值（交返期間停喺最後一格高空廣角）
    this.evaluate(Math.min(t, blendStart));
    const v = this.val;
    const phi = v[CH_PHI]!;
    const lift = heroFloat * v[CH_FLOAT]!;
    this.tmpPos.copy(heroFeet)
      .addScaledVector(this.fwd, -Math.cos(phi) * v[CH_RADIUS]!)
      .addScaledVector(this.right, -Math.sin(phi) * v[CH_RADIUS]!);
    this.tmpPos.y += v[CH_HEIGHT]! + lift;

    // 注視點：本地偏移 → 向焦點（手／杖 ↔ 面部）靠攏 → 向大招落點靠攏
    this.tmpLocalLook.copy(heroFeet)
      .addScaledVector(this.fwd, v[CH_LOOK_F]!)
      .addScaledVector(this.right, v[CH_LOOK_R]!);
    this.tmpLocalLook.y += v[CH_LOOK_U]! + heroFloat;
    this.tmpFocus.copy(hands).lerp(face, Math.max(0, Math.min(1, v[CH_FACE]!)));
    this.tmpLook.copy(this.tmpLocalLook)
      .lerp(this.tmpFocus, Math.max(0, Math.min(1, v[CH_FOCUS]!)))
      .lerp(this.targetAnchor, Math.max(0, Math.min(1, v[CH_TARGET]!)));

    // 3) 預設運鏡位姿（含輕微滾轉）
    cam.position.copy(this.tmpPos);
    cam.up.copy(UltCinematicCamera.UP);
    cam.lookAt(this.tmpLook);
    const roll = v[CH_ROLL]!;
    if (Math.abs(roll) > 1e-4) cam.rotateZ(roll);
    this.cinQuat.copy(cam.quaternion);

    // 4) 交返第三人稱：位置線性、旋轉球面插值、FOV 線性（五次曲線緩入緩出）
    const w = t > blendStart ? smoother((t - blendStart) / (blendEnd - blendStart)) : 0;
    if (w > 0) {
      cam.position.lerp(this.gpPos, w);
      cam.quaternion.copy(this.cinQuat).slerp(this.gpQuat, w);
    }

    // 5) 避牆：由主角胸口向鏡頭做球體掃掠，撞牆即時拉近、離牆後平滑放返；交返時逐步交畀第三人稱鏡頭自己處理
    this.tmpPivot.copy(heroFeet);
    this.tmpPivot.y += 1.25 + heroFloat;
    this.tmpDir.copy(cam.position).sub(this.tmpPivot);
    const dist = this.tmpDir.length();
    if (dist > 0.05) {
      this.tmpDir.divideScalar(dist);
      const safe = this.probe(this.tmpPivot, this.tmpDir, dist, 0.35);
      const want = Math.max(0, dist - safe);
      if (want > this.collisionDeficit) this.collisionDeficit = want;
      else this.collisionDeficit += (want - this.collisionDeficit) * (1 - Math.exp(-8 * realDt));
      const pull = Math.min(this.collisionDeficit, dist - 0.35) * (1 - w);
      if (pull > 0) cam.position.addScaledVector(this.tmpDir, -pull);
    }
    // 地形下限：鏡頭最低離地 0.35 m（低角度環繞時防止插入斜坡）
    const ground = sampleIslandHeight(cam.position.x, cam.position.z) + 0.35;
    if (cam.position.y < ground) cam.position.y += (ground - cam.position.y) * (1 - w);

    // 6) 微震：儲能接近爆發時逐步加強（真實時間正弦，零配置）
    const rumble = (0.01 + 0.045 * smoother((t - 2.1) / 0.7)) * (1 - w);
    if (rumble > 1e-4) {
      cam.position.x += Math.sin(t * 37.0) * rumble;
      cam.position.y += Math.sin(t * 43.0 + 1.3) * rumble * 0.8;
      cam.position.z += Math.sin(t * 31.0 + 2.6) * rumble;
    }

    // 7) FOV 呼吸（±0.6°、約 0.7 Hz）＋交返 FOV；只喺數值變動時更新投影矩陣
    const breathe = Math.sin(t * Math.PI * 2 * 0.7) * 0.6 * (1 - w);
    const fov = v[CH_FOV]! + (gpFov - v[CH_FOV]!) * w + breathe;
    if (Math.abs(fov - this.lastFov) > 0.01 || Math.abs(cam.fov - fov) > 0.01) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
      this.lastFov = fov;
    }
    cam.updateMatrixWorld(true);
    return true;
  }

  /** 立即結束預設運鏡（鏡頭控制權即刻交返第三人稱鏡頭） */
  stop(): void {
    this.active = false;
    this.collisionDeficit = 0;
  }

  /** 單調三次 Hermite 切線（Fritsch–Butland，非均勻時間）：轉折位切線為 0，杜絕過衝；首尾由靜止起步／停定 */
  private computeTangents(): void {
    for (let c = 0; c < CH_COUNT; c++) {
      this.keyM[c] = 0;
      this.keyM[(KEY_COUNT - 1) * CH_COUNT + c] = 0;
      for (let k = 1; k < KEY_COUNT - 1; k++) {
        const h0 = this.keyT[k]! - this.keyT[k - 1]!;
        const h1 = this.keyT[k + 1]! - this.keyT[k]!;
        const p0 = this.keyV[(k - 1) * CH_COUNT + c]!;
        const p1 = this.keyV[k * CH_COUNT + c]!;
        const p2 = this.keyV[(k + 1) * CH_COUNT + c]!;
        const d0 = (p1 - p0) / h0;
        const d1 = (p2 - p1) / h1;
        let m = 0;
        if (d0 * d1 > 0) m = (3 * (h0 + h1)) / ((2 * h1 + h0) / d0 + (h1 + 2 * h0) / d1);
        this.keyM[k * CH_COUNT + c] = m;
      }
    }
  }

  /** 求 t 秒時各通道值（寫入 this.val） */
  private evaluate(t: number): void {
    let k = 0;
    while (k < KEY_COUNT - 2 && t >= this.keyT[k + 1]!) k++;
    const t0 = this.keyT[k]!;
    const h = this.keyT[k + 1]! - t0;
    const s = Math.max(0, Math.min(1, (t - t0) / h));
    const s2 = s * s;
    const s3 = s2 * s;
    const h00 = 2 * s3 - 3 * s2 + 1;
    const h10 = s3 - 2 * s2 + s;
    const h01 = -2 * s3 + 3 * s2;
    const h11 = s3 - s2;
    const a = k * CH_COUNT;
    const b = (k + 1) * CH_COUNT;
    for (let c = 0; c < CH_COUNT; c++) {
      this.val[c] = h00 * this.keyV[a + c]! + h10 * h * this.keyM[a + c]!
        + h01 * this.keyV[b + c]! + h11 * h * this.keyM[b + c]!;
    }
  }
}
