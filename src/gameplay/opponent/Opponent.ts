import { Box3, Group, Vector3, type WebGLRenderer } from 'three';
import { getGltfLoader } from '../../render/Loaders';
import { CROSSFADE, type CastKind, TARGET_CHAR_HEIGHT } from '../character/AnimConfig';
import { CharacterAnimController } from '../character/CharacterAnimController';
import { FlowingCape, HandGlowRig, styleKayKitModel } from '../character/KayKitRig';

/**
 * 對手法師空殼類別（T4 負責擺位、外觀、血量與動畫介面；T6 接入 AI 行為）。
 * 使用 KayKit Rogue_Hooded 紫藍＋銀改色版本。
 */
export class Opponent {
  readonly root = new Group();
  readonly position = new Vector3();
  maxHp = 4200;
  hp = 4200;
  private anim: CharacterAnimController | null = null;
  private cape: FlowingCape | null = null;
  private handGlow: HandGlowRig | null = null;

  constructor(startPos: Vector3, facePos: Vector3) {
    this.root.name = 'opponentMage';
    this.setPosition(startPos);
    this.faceTarget(facePos);
  }

  /** 非同步載入紫藍兜帽法師模型，對齊角色高度並貼地 */
  async load(renderer: WebGLRenderer): Promise<void> {
    const gltf = await getGltfLoader(renderer).loadAsync('./assets/models/mage_opponent.glb');
    const model = gltf.scene;
    model.rotation.y = Math.PI; // KayKit 正面朝 +Z，轉向 -Z 對齊 lookAt / faceTarget
    const box = new Box3().setFromObject(model);
    const height = Math.max(0.1, box.max.y - box.min.y);
    const scale = TARGET_CHAR_HEIGHT / height;
    model.scale.setScalar(scale);
    model.position.y = -box.min.y * scale;

    styleKayKitModel(model, '#9cb8ff', 0.95);
    this.cape = new FlowingCape('#382b82', '#9cb8ff');
    (model.getObjectByName('chest') ?? model).add(this.cape.mesh);

    this.handGlow = new HandGlowRig('#5ce1ff', '#9c66ff');
    (model.getObjectByName('hand.l') ?? model).add(this.handGlow.left);
    (model.getObjectByName('hand.r') ?? model).add(this.handGlow.right);

    this.root.add(model);
    this.anim = new CharacterAnimController(model, gltf.animations);
    this.anim.play('Idle', 0);
  }

  setPosition(p: Vector3): void {
    this.position.copy(p);
    this.root.position.copy(p);
  }

  /** 面向指定世界座標（僅水平旋轉） */
  faceTarget(target: Vector3): void {
    const dx = target.x - this.position.x;
    const dz = target.z - this.position.z;
    if (dx * dx + dz * dz < 1e-6) return;
    // 模型本地正面為 -Z，因此用 (-dx, -dz) 計算 Y 軸偏航角
    this.root.rotation.y = Math.atan2(-dx, -dz);
  }

  play(clipName: string, fade: number = CROSSFADE.normal, forceRestart = false): void {
    this.anim?.play(clipName, fade, forceRestart);
  }

  cast(kind: CastKind): Promise<void> {
    if (!this.anim) return Promise.resolve();
    return this.anim.cast(kind);
  }

  takeDamage(amount: number): void {
    if (this.hp <= 0 || amount <= 0) return;
    this.hp = Math.max(0, this.hp - amount);
    if (this.hp === 0) this.play('Death_A', CROSSFADE.fast, true);
    else this.play('Hit_A', CROSSFADE.fast, true);
  }

  reset(startPos: Vector3, facePos: Vector3): void {
    this.hp = this.maxHp;
    this.setPosition(startPos);
    this.faceTarget(facePos);
    this.anim?.cancelCast();
    this.anim?.play('Idle', 0);
  }

  update(dt: number): void {
    if (dt <= 0) return;
    this.anim?.update(dt);
    this.cape?.update(dt, 0, 0, false);
    this.handGlow?.update(dt, this.anim?.isCasting ? 1.0 : 0);
  }

  get alive(): boolean {
    return this.hp > 0;
  }
}
