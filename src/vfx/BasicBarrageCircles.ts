import {
  AdditiveBlending, Color, DoubleSide, Group, Mesh, PlaneGeometry, ShaderMaterial, Vector3,
  type IUniform,
} from 'three';
import { CAST_CHARGE_SPECS, setHexColor, type CastChargeKind } from './CastChargeConfig';
import { TARGET_SIGIL_FRAG, TARGET_SIGIL_VERT } from './CastChargeSigilShader';

/**
 * 普攻長按「法陣齊射」（Gary 12-11）：
 * 長按左鍵唔再係聚一粒大彈，而係喺主角身邊一個接一個展開細法陣（最多 12 個），
 * 放手時每個法陣按出現次序各自射出一發普攻。
 * 法陣用蓄力目標法陣同款著色器（雙鎖定環＋36 符文＋元素徽紋），面向準星方向。
 */

/** 法陣槽位：r＝距離胸口半徑（m）；deg＝喺「右—上」平面嘅角度（0＝頭頂正上，正數向右）；size＝法陣半徑 */
interface SlotSpec {
  readonly r: number;
  readonly deg: number;
  readonly size: number;
  /** 向前（準星方向）推出距離（m），外圈推前啲避免喺鏡頭同主角之間 */
  readonly fwd: number;
}

/**
 * 出現次序：兩側肩膀高度開始，左右交替向外、向上下展開。
 * 頭頂正上方 ±32° 留空——第三身鏡頭喺主角後面，Boss 通常就喺主角頭頂位置，唔可以遮住佢。
 */
const SLOTS: readonly SlotSpec[] = [
  { r: 1.3, deg: 62, size: 0.4, fwd: 0.25 },
  { r: 1.3, deg: -62, size: 0.4, fwd: 0.25 },
  { r: 2.25, deg: 50, size: 0.46, fwd: 0.45 },
  { r: 2.25, deg: -50, size: 0.46, fwd: 0.45 },
  { r: 1.3, deg: 98, size: 0.4, fwd: 0.25 },
  { r: 1.3, deg: -98, size: 0.4, fwd: 0.25 },
  { r: 2.25, deg: 80, size: 0.46, fwd: 0.45 },
  { r: 2.25, deg: -80, size: 0.46, fwd: 0.45 },
  { r: 2.25, deg: 110, size: 0.46, fwd: 0.45 },
  { r: 2.25, deg: -110, size: 0.46, fwd: 0.45 },
  { r: 2.9, deg: 36, size: 0.42, fwd: 0.6 },
  { r: 2.9, deg: -36, size: 0.42, fwd: 0.6 },
];

export const BARRAGE_MAX_CIRCLES = SLOTS.length;

/** 每個法陣由出現到完全展開（秒） */
const OPEN_SEC = 0.22;
/** 射出後收縮淡出（秒） */
const FIRE_FADE_SEC = 0.26;
/** 取消（未射）淡出（秒） */
const CANCEL_FADE_SEC = 0.18;

type CircleState = 'idle' | 'opening' | 'fired' | 'cancel';

interface Circle {
  readonly mesh: Mesh;
  readonly u: Record<string, IUniform>;
  state: CircleState;
  age: number;
  /** 射出／取消後經過秒數 */
  outAge: number;
}

const WORLD_UP = new Vector3(0, 1, 0);
const PLANE_NORMAL = new Vector3(0, 1, 0);

export class BasicBarrageCircles {
  readonly group = new Group();
  private readonly circles: Circle[] = [];
  private readonly shared = {
    uTime: { value: 0 },
    uElement: { value: 1 },
    uPrimary: { value: new Color('#ff5e18') },
    uInlay: { value: new Color('#ffd466') },
    uHotCore: { value: new Color('#fff6d8') },
  };
  private readonly center = new Vector3();
  private readonly fwd = new Vector3(0, 0, -1);
  private readonly right = new Vector3(1, 0, 0);
  private readonly up = new Vector3(0, 1, 0);
  private readonly tmp = new Vector3();

  constructor() {
    this.group.name = 'basicBarrageCircles';
    const geo = new PlaneGeometry(2, 2);
    for (let i = 0; i < SLOTS.length; i++) {
      const u: Record<string, IUniform> = {
        ...this.shared,
        uProgress: { value: 0 },
        uBeat: { value: 0 },
        uCompress: { value: 0 },
        uAlpha: { value: 0 },
        uRadius: { value: SLOTS[i]!.size },
      };
      const mat = new ShaderMaterial({
        uniforms: u,
        vertexShader: TARGET_SIGIL_VERT,
        fragmentShader: TARGET_SIGIL_FRAG,
        transparent: true, depthWrite: false, blending: AdditiveBlending,
        side: DoubleSide, forceSinglePass: true, toneMapped: false,
      });
      const mesh = new Mesh(geo, mat);
      mesh.name = `barrage-circle-${i}`;
      mesh.frustumCulled = false;
      mesh.renderOrder = 4;
      mesh.visible = false;
      this.group.add(mesh);
      this.circles.push({ mesh, u, state: 'idle', age: 0, outAge: 0 });
    }
  }

  /** 換元素顏色（開始蓄力時鎖定） */
  setElement(kind: CastChargeKind): void {
    const spec = CAST_CHARGE_SPECS[kind];
    // 細法陣墨線密，用原本 hotCore（近白）會成個變白圈 → 核心改用 inlay、inlay 改用 primary，保住元素色
    setHexColor(this.shared.uPrimary.value, spec.primary);
    setHexColor(this.shared.uInlay.value, spec.primary);
    setHexColor(this.shared.uHotCore.value, spec.inlay);
    this.shared.uElement.value = spec.index;
  }

  /** 以主角胸口同準星方向建立排列座標系（每幀呼叫，法陣跟住主角同視線） */
  setFrame(chest: Vector3, aimDir: Vector3): void {
    this.center.copy(chest);
    this.fwd.copy(aimDir);
    if (this.fwd.lengthSq() < 1e-6) this.fwd.set(0, 0, -1);
    this.fwd.normalize();
    this.right.crossVectors(this.fwd, WORLD_UP);
    if (this.right.lengthSq() < 1e-6) this.right.set(1, 0, 0);
    this.right.normalize();
    this.up.crossVectors(this.right, this.fwd).normalize();
  }

  /** 第 i 個法陣嘅世界座標 */
  slotPosition(i: number, out: Vector3): Vector3 {
    const s = SLOTS[i]!;
    const a = (s.deg * Math.PI) / 180;
    return out.copy(this.center)
      .addScaledVector(this.right, Math.sin(a) * s.r)
      .addScaledVector(this.up, Math.cos(a) * s.r)
      .addScaledVector(this.fwd, s.fwd);
  }

  /** 展開第 i 個法陣 */
  open(i: number): void {
    const c = this.circles[i];
    if (!c) return;
    c.state = 'opening';
    c.age = 0;
    c.outAge = 0;
    c.u['uBeat']!.value = 1;
    c.u['uCompress']!.value = 0;
    c.mesh.visible = true;
  }

  /** 第 i 個法陣射出：閃一下再收縮淡出 */
  fire(i: number): void {
    const c = this.circles[i];
    if (!c || c.state === 'idle') return;
    c.state = 'fired';
    c.outAge = 0;
    c.u['uBeat']!.value = 1;
  }

  /** 全部未射嘅法陣淡出（中斷蓄力） */
  cancelAll(): void {
    for (const c of this.circles) {
      if (c.state === 'opening') {
        c.state = 'cancel';
        c.outAge = 0;
      }
    }
  }

  get openCount(): number {
    let n = 0;
    for (const c of this.circles) if (c.state === 'opening') n++;
    return n;
  }

  update(dt: number): void {
    this.shared.uTime.value += dt;
    for (let i = 0; i < this.circles.length; i++) {
      const c = this.circles[i]!;
      if (c.state === 'idle') continue;
      c.age += dt;
      c.u['uBeat']!.value = Math.max(0, (c.u['uBeat']!.value as number) - dt * 5);
      // 展開：符文逐筆畫出（uProgress 0→1），之後維持 0.55–0.75 慢慢呼吸
      const openK = Math.min(1, c.age / OPEN_SEC);
      let alpha = openK;
      let progress = c.age < OPEN_SEC ? openK * 0.7 : 0.62 + 0.08 * Math.sin(c.age * 6 + i);
      // 展開時由 0.6 倍彈到 1 倍（緩出）
      let scale = 0.6 + 0.4 * (1 - (1 - openK) * (1 - openK));
      if (c.state === 'fired') {
        c.outAge += dt;
        const k = Math.min(1, c.outAge / FIRE_FADE_SEC);
        c.u['uCompress']!.value = k;
        progress = Math.min(1, progress + k);
        alpha = (1 - k) * (1 + 0.6 * (1 - k));
        // 出手：法陣向外脹 1 → 1.7 倍再淡走（似發射後坐力），唔另外疊特效（00gamedevs 閃光唔跟元素色）
        scale = 1 + 0.7 * Math.sqrt(k);
        if (k >= 1) this.hide(c);
      } else if (c.state === 'cancel') {
        c.outAge += dt;
        const k = Math.min(1, c.outAge / CANCEL_FADE_SEC);
        alpha *= 1 - k;
        if (k >= 1) this.hide(c);
      }
      c.u['uProgress']!.value = progress;
      c.u['uAlpha']!.value = alpha;
      // 位置跟住主角；法陣平面朝準星方向
      this.slotPosition(i, this.tmp);
      c.mesh.position.copy(this.tmp);
      c.mesh.scale.setScalar(scale);
      c.mesh.quaternion.setFromUnitVectors(PLANE_NORMAL, this.fwd);
    }
  }

  private hide(c: Circle): void {
    c.state = 'idle';
    c.mesh.visible = false;
    c.u['uAlpha']!.value = 0;
  }

  reset(): void {
    for (const c of this.circles) this.hide(c);
  }

  dispose(): void {
    this.reset();
    const geo = this.circles[0]?.mesh.geometry;
    for (const c of this.circles) (c.mesh.material as ShaderMaterial).dispose();
    geo?.dispose();
  }
}
