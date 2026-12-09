import {
  AdditiveBlending,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  RingGeometry,
  Vector3,
  type Camera,
  type Scene,
  type WebGLRenderer,
} from 'three';

/**
 * Boss 核心光束（簡化版自製特效，I3）。
 *
 * Gary 2026-12-10：以前用 dark-annihilation-beam，粉紅尖刺＋紫色煙雲蓋住半個畫面，
 * 玩家完全睇唔到發生咩事。改成一條清晰實心光柱：
 * - 蓄力：一條幼身閃爍嘅瞄準線（話畀玩家知會射去邊）
 * - 發射：實心亮芯＋外層光暈，落點一個細光環
 * - 收招：0.15 s 收窄消失
 * - 配色內白外橙，同 Boss 胸口符文暖橙金（#ffb24a）一致（面試官評審：粉紅平塗似 placeholder）
 * 寬度對齊傷害判定（BOSS_CONST.beamWidth × 0.72），睇到幾闊就打幾闊。
 */
export class SimpleBossBeam {
  readonly group = new Group();
  private readonly core: Mesh;
  private readonly glow: Mesh;
  private readonly impact: Mesh;
  private readonly coreMat: MeshBasicMaterial;
  private readonly glowMat: MeshBasicMaterial;
  private readonly impactMat: MeshBasicMaterial;
  private readonly emitter = new Vector3();
  private readonly aim = new Vector3();
  private readonly tmpDir = new Vector3();
  private readonly tmpUp = new Vector3(0, 1, 0);
  private active = false;
  private age = 0;
  private windup = 1.5;
  private sustain = 2.0;
  private stopAge = -1;
  /** 傷害半徑（米）：視覺光暈半徑＝傷害半徑 */
  private radius = 1.7;

  constructor() {
    this.group.name = 'simpleBossBeam';
    // 單位高度圓柱，沿 Y 軸；每幀按兩端距離拉長
    const cyl = new CylinderGeometry(1, 1, 1, 18, 1, true);
    cyl.translate(0, 0.5, 0);
    this.coreMat = new MeshBasicMaterial({
      color: '#fff6e6', transparent: true, opacity: 1, depthWrite: false, toneMapped: false,
    });
    this.glowMat = new MeshBasicMaterial({
      color: '#ff8a2a', transparent: true, opacity: 0.45, blending: AdditiveBlending,
      depthWrite: false, toneMapped: false,
    });
    this.impactMat = new MeshBasicMaterial({
      color: '#ffb24a', transparent: true, opacity: 0.8, blending: AdditiveBlending,
      depthWrite: false, toneMapped: false, side: 2,
    });
    this.core = new Mesh(cyl, this.coreMat);
    this.core.name = 'simple-beam-core';
    this.glow = new Mesh(cyl, this.glowMat);
    this.glow.name = 'simple-beam-glow';
    this.impact = new Mesh(new RingGeometry(0.6, 1.0, 40), this.impactMat);
    this.impact.name = 'simple-beam-impact';
    this.impact.rotation.x = -Math.PI / 2;
    this.group.add(this.core, this.glow, this.impact);
    this.hideIdle();
  }

  /**
   * 閒置時唔用 visible=false，而係縮到近乎 0：開場預熱渲染一樣會編譯呢三個材質，
   * 首次出招唔會即場編 shader 卡頓（同雷龍頭部做法一樣）
   */
  private hideIdle(): void {
    this.group.visible = true;
    this.coreMat.opacity = 0;
    this.glowMat.opacity = 0;
    this.impactMat.opacity = 0;
    for (const m of [this.core, this.glow, this.impact]) m.scale.setScalar(0.0001);
  }

  /** 開始一次光束：windupSec 蓄力（瞄準線），sustainSec 發射 */
  start(emitter: Vector3, aim: Vector3, windupSec: number, sustainSec: number, radius: number): void {
    this.emitter.copy(emitter);
    this.aim.copy(aim);
    this.windup = Math.max(0.1, windupSec);
    this.sustain = Math.max(0.1, sustainSec);
    this.radius = radius;
    this.age = 0;
    this.stopAge = -1;
    this.active = true;
    this.impactMat.opacity = 0.8;
    this.layout(0.05, 0.08);
  }

  setEmitter(p: Vector3): void { this.emitter.copy(p); }
  setAim(p: Vector3): void { this.aim.copy(p); }

  /** 提早收招（被打斷／重置） */
  stop(): void {
    if (!this.active) return;
    if (this.stopAge < 0) this.stopAge = 0;
  }

  update(dt: number): void {
    if (!this.active) return;
    this.age += dt;
    let w: number;
    let glowA: number;
    if (this.stopAge >= 0 || this.age > this.windup + this.sustain) {
      // 收招：0.15 s 收窄
      this.stopAge = Math.max(0, this.stopAge) + dt;
      const k = 1 - Math.min(1, this.stopAge / 0.15);
      if (k <= 0) {
        this.active = false;
        this.hideIdle();
        return;
      }
      w = this.radius * k;
      glowA = 0.45 * k;
    } else if (this.age < this.windup) {
      // 蓄力：幼瞄準線，愈近發射閃得愈快
      const p = this.age / this.windup;
      const flick = 0.55 + 0.45 * Math.sin(this.age * (14 + p * 30));
      w = 0.06 + 0.1 * p;
      glowA = 0.25 * flick;
    } else {
      // 發射：頭 0.08 s 由幼爆闊（衝擊感），之後穩定輕微脈動
      const s = this.age - this.windup;
      const open = Math.min(1, s / 0.08);
      w = this.radius * (0.25 + 0.75 * open) * (1 + 0.06 * Math.sin(s * 40));
      glowA = 0.45;
    }
    this.glowMat.opacity = glowA;
    this.coreMat.opacity = Math.min(1, glowA * 2.2);
    this.layout(w * 0.38, w);
  }

  /** 將圓柱擺喺 emitter → aim 之間，芯半徑 coreR，光暈半徑 glowR */
  private layout(coreR: number, glowR: number): void {
    this.tmpDir.subVectors(this.aim, this.emitter);
    const len = Math.max(0.01, this.tmpDir.length());
    this.tmpDir.divideScalar(len);
    for (const m of [this.core, this.glow]) {
      m.position.copy(this.emitter);
      m.quaternion.setFromUnitVectors(this.tmpUp, this.tmpDir);
    }
    this.core.scale.set(coreR, len, coreR);
    this.glow.scale.set(glowR, len, glowR);
    this.impact.position.copy(this.aim);
    this.impact.position.y += 0.08;
    const ir = Math.max(0.3, glowR * 1.3);
    this.impact.scale.set(ir, ir, ir);
  }

  /** 額外預熱（BossVfx.prewarm 路徑）：閒置時已經常駐場景，呢度只係保險再編譯一次 */
  prewarm(renderer: WebGLRenderer, camera: Camera, scene: Scene): void {
    renderer.compile(scene, camera);
  }
}
