import { Euler, Quaternion, Vector3, type PerspectiveCamera } from 'three';
import { islandEdgeRadius, sampleIslandHeight } from '../../arena/islandGeo';
import type { Input } from '../../core/Input';
import { clamp, damp } from '../../core/MathUtil';
import data from '../../data/camera.json';

const PITCH_LIMIT = (85 * Math.PI) / 180;
/** 自由鏡頭基準移速（m/s）與按住 Shift 的 3 倍加速倍率 */
const BASE_SPEED = 10;
const BOOST_MUL = 3;
/** 加減速阻尼銳度（越高越快達到目標速度／停穩） */
const ACCEL_SHARPNESS = 10;
const DECEL_SHARPNESS = 12;
/** 鏡頭最低離地高度（m）與距離主角最大半徑（m） */
const MIN_GROUND_CLEARANCE = 0.3;
const MAX_RADIUS_FROM_PLAYER = 60;
const OUTER_MIN_Y = -20;

/**
 * 展示模式自由鏡頭（S2）：
 * - 進入時無縫接管當前鏡頭位姿，退出時完全還原原本第三人稱鏡頭狀態；
 * - 滑鼠（Pointer Lock）自由轉視角；WASD 前後左右、Space 上升、C 下降、Shift 加速 3 倍；
 * - 具順滑加減速阻尼，並約束不可穿入地面（最低離地 0.3 m）且距離主角最遠 60 m。
 */
export class PhotoCamera {
  sensitivity = 1;
  invertY = false;

  private yaw = 0;
  private pitch = 0;
  private readonly anchor = new Vector3();
  private readonly velocity = new Vector3();
  private readonly desiredVel = new Vector3();
  private readonly forward = new Vector3();
  private readonly right = new Vector3();
  private readonly offset = new Vector3();
  private readonly euler = new Euler(0, 0, 0, 'YXZ');

  private readonly savedPos = new Vector3();
  private readonly savedQuat = new Quaternion();
  private savedFov = data.fov;

  /** 記錄原本鏡頭位姿並以當前朝向無縫進入自由鏡頭 */
  enter(camera: PerspectiveCamera, playerPos: Vector3): void {
    this.savedPos.copy(camera.position);
    this.savedQuat.copy(camera.quaternion);
    this.savedFov = camera.fov;
    this.anchor.copy(playerPos);
    this.velocity.set(0, 0, 0);

    // 由目前鏡頭四元數反推出 YXZ 歐拉角，確保進入展示模式當幀畫面零跳動
    this.euler.setFromQuaternion(camera.quaternion, 'YXZ');
    this.yaw = this.euler.y;
    this.pitch = clamp(this.euler.x, -PITCH_LIMIT, PITCH_LIMIT);
    this.enforceBounds(camera.position);
    this.applyOrientation(camera);
  }

  /** 退出展示模式：完整還原進入前保存的鏡頭位置、旋轉與 FOV */
  exit(camera: PerspectiveCamera): void {
    this.velocity.set(0, 0, 0);
    camera.position.copy(this.savedPos);
    camera.quaternion.copy(this.savedQuat);
    if (camera.fov !== this.savedFov) {
      camera.fov = this.savedFov;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld(true);
  }

  /** 每幀以真實時間驅動自由鏡頭轉向、加減速位移與邊界約束 */
  update(realDt: number, input: Input, camera: PerspectiveCamera, lookDelta: { x: number; y: number }): void {
    const sens = data.sensitivity * this.sensitivity;
    this.yaw -= lookDelta.x * sens;
    this.pitch -= lookDelta.y * sens * (this.invertY ? -1 : 1);
    this.pitch = clamp(this.pitch, -PITCH_LIMIT, PITCH_LIMIT);
    this.applyOrientation(camera);

    // 計算 WASD／Space／C 合成方向（W/S 沿鏡頭 3D 朝向，A/D 沿水平右方，Space/C 沿世界 Y 軸）
    const fAxis = (input.isCodeDown('KeyW') ? 1 : 0) - (input.isCodeDown('KeyS') ? 1 : 0);
    const rAxis = (input.isCodeDown('KeyD') ? 1 : 0) - (input.isCodeDown('KeyA') ? 1 : 0);
    const uAxis = (input.isCodeDown('Space') ? 1 : 0) - (input.isCodeDown('KeyC') ? 1 : 0);

    this.forward.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
    this.right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    this.desiredVel.set(0, 0, 0);
    if (fAxis !== 0) this.desiredVel.addScaledVector(this.forward, fAxis);
    if (rAxis !== 0) this.desiredVel.addScaledVector(this.right, rAxis);
    if (uAxis !== 0) this.desiredVel.y += uAxis;

    const hasInput = this.desiredVel.lengthSq() > 1e-6;
    if (hasInput) {
      const boost = input.isCodeDown('ShiftLeft') || input.isCodeDown('ShiftRight') ? BOOST_MUL : 1;
      this.desiredVel.normalize().multiplyScalar(BASE_SPEED * boost);
    }

    // 指數阻尼平滑加減速
    const k = damp(hasInput ? ACCEL_SHARPNESS : DECEL_SHARPNESS, realDt);
    this.velocity.lerp(this.desiredVel, k);
    if (!hasInput && this.velocity.lengthSq() < 1e-5) this.velocity.set(0, 0, 0);

    camera.position.addScaledVector(this.velocity, realDt);
    this.enforceBounds(camera.position);
    camera.updateMatrixWorld(true);
  }

  private applyOrientation(camera: PerspectiveCamera): void {
    this.euler.set(this.pitch, this.yaw, 0, 'YXZ');
    camera.quaternion.setFromEuler(this.euler);
  }

  /** 約束鏡頭離主角最遠 60 m 且不可穿入地面（島內最低離地 0.3 m） */
  private enforceBounds(pos: Vector3): void {
    this.offset.subVectors(pos, this.anchor);
    const distSq = this.offset.lengthSq();
    if (distSq > MAX_RADIUS_FROM_PLAYER * MAX_RADIUS_FROM_PLAYER) {
      this.offset.multiplyScalar(MAX_RADIUS_FROM_PLAYER / Math.sqrt(distSq));
      pos.copy(this.anchor).add(this.offset);
      // 清除向外速度分量，避免貼著邊界繼續滑行累積動量
      const outward = this.velocity.dot(this.offset);
      if (outward > 0) this.velocity.addScaledVector(this.offset, -outward / (MAX_RADIUS_FROM_PLAYER * MAX_RADIUS_FROM_PLAYER));
    }

    const r = Math.hypot(pos.x, pos.z);
    const edge = islandEdgeRadius(Math.atan2(pos.z, pos.x));
    const minY = r <= edge + 1.5
      ? sampleIslandHeight(pos.x, pos.z) + MIN_GROUND_CLEARANCE
      : OUTER_MIN_Y;
    if (pos.y < minY) {
      pos.y = minY;
      if (this.velocity.y < 0) this.velocity.y = 0;
    }
  }
}
