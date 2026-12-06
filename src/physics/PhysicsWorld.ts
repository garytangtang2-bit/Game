import RAPIER, { type RigidBody, type World } from '@dimforge/rapier3d-compat';
import { BufferAttribute, BufferGeometry, LineBasicMaterial, LineSegments, Quaternion, Vector3, type Object3D, type Scene } from 'three';
import { FIXED_DT } from '../core/Time';

export type Rapier = typeof RAPIER;

/** 一個剛體與其顯示物件的綁定，渲染時在前後兩個物理狀態之間插值 */
interface SyncEntry {
  body: RigidBody;
  object: Object3D;
  prevPos: Vector3;
  prevRot: Quaternion;
  currPos: Vector3;
  currRot: Quaternion;
}

/**
 * Rapier 物理世界封裝。
 *  - 固定步長 1/60（由 Time 決定步數，每幀最多 3 步）
 *  - 渲染插值：記錄每步前後的剛體變換，render 時用 alpha 插值，與渲染幀率解耦
 */
export class PhysicsWorld {
  readonly world: World;
  private readonly syncs = new Map<RigidBody, SyncEntry>();
  private debugLines: LineSegments | null = null;

  private constructor(readonly R: Rapier) {
    this.world = new R.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = FIXED_DT;
    // 固定步長下，求解器迭代數 4 足夠穩定且省 CPU
    this.world.integrationParameters.numSolverIterations = 4;
  }

  static async create(): Promise<PhysicsWorld> {
    await RAPIER.init();
    return new PhysicsWorld(RAPIER);
  }

  /** 綁定剛體與顯示物件（動態或運動學剛體） */
  bind(body: RigidBody, object: Object3D): void {
    const t = body.translation();
    const r = body.rotation();
    const pos = new Vector3(t.x, t.y, t.z);
    const rot = new Quaternion(r.x, r.y, r.z, r.w);
    this.syncs.set(body, { body, object, prevPos: pos.clone(), prevRot: rot.clone(), currPos: pos, currRot: rot });
  }

  unbind(body: RigidBody): void {
    this.syncs.delete(body);
  }

  /** 傳送剛體時呼叫，避免插值產生拖影 */
  snap(body: RigidBody): void {
    const s = this.syncs.get(body);
    if (!s) return;
    const t = body.translation();
    const r = body.rotation();
    s.currPos.set(t.x, t.y, t.z);
    s.currRot.set(r.x, r.y, r.z, r.w);
    s.prevPos.copy(s.currPos);
    s.prevRot.copy(s.currRot);
  }

  step(): void {
    for (const s of this.syncs.values()) {
      s.prevPos.copy(s.currPos);
      s.prevRot.copy(s.currRot);
    }
    this.world.step();
    for (const s of this.syncs.values()) {
      const t = s.body.translation();
      const r = s.body.rotation();
      s.currPos.set(t.x, t.y, t.z);
      s.currRot.set(r.x, r.y, r.z, r.w);
    }
  }

  /** 渲染前呼叫：以 alpha 在前後狀態間插值 */
  interpolate(alpha: number): void {
    for (const s of this.syncs.values()) {
      s.object.position.lerpVectors(s.prevPos, s.currPos, alpha);
      s.object.quaternion.slerpQuaternions(s.prevRot, s.currRot, alpha);
    }
  }

  /** 活躍（未休眠）的動態剛體數，用於效能預算 */
  countActiveBodies(): number {
    let n = 0;
    this.world.forEachActiveRigidBody((b) => {
      if (b.isDynamic()) n++;
    });
    return n;
  }

  get bodyCount(): number {
    return this.world.bodies.len();
  }

  /** 碰撞體線框（除錯用） */
  setDebugVisible(scene: Scene, visible: boolean): void {
    if (visible && !this.debugLines) {
      const geo = new BufferGeometry();
      const mat = new LineBasicMaterial({ color: 0x6cf0ff, vertexColors: false, depthTest: true, transparent: true, opacity: 0.7, fog: false });
      this.debugLines = new LineSegments(geo, mat);
      this.debugLines.frustumCulled = false;
      this.debugLines.renderOrder = 10;
      scene.add(this.debugLines);
    } else if (!visible && this.debugLines) {
      scene.remove(this.debugLines);
      this.debugLines.geometry.dispose();
      (this.debugLines.material as LineBasicMaterial).dispose();
      this.debugLines = null;
    }
  }

  updateDebug(): void {
    if (!this.debugLines) return;
    const { vertices } = this.world.debugRender();
    const geo = this.debugLines.geometry;
    geo.setAttribute('position', new BufferAttribute(vertices, 3));
    geo.computeBoundingSphere();
  }
}
