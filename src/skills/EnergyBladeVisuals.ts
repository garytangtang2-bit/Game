import {
  AdditiveBlending,
  Color,
  DoubleSide,
  Group,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  CircleGeometry,
  Vector3,
} from 'three';

/**
 * G12（Gary 2026-12-10：滑鼠右鍵變成劍，可以好似參考片咁切開對方技能／劍氣攻擊）：
 * 能量刃同符文盾嘅外觀（只負責畫，判定喺 SkillManager）。
 * - 能量刃：法杖頂向前伸出 1.6 m 嘅光刃，白芯青邊、刃尖收窄，兩塊十字交叉面片（任何角度都睇到）
 * - 符文盾：撳住右鍵時身前 1.3 m 展開嘅青色符文圓盤（同心圓＋12 道輻條＋外圈刻度，慢慢轉）
 * 閒置時唔用 visible=false，而係縮到 0.0001：開場預熱一樣編譯 shader，首次揮劍唔會卡
 */
const BLADE_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const BLADE_FRAG = /* glsl */ `
uniform vec3 uCore;
uniform vec3 uEdge;
uniform float uOpacity;
uniform float uTime;
varying vec2 vUv;
void main() {
  // 刃尖收窄：越近尖端（vUv.y → 1）可見寬度越細
  float halfW = 0.5 * (1.0 - smoothstep(0.72, 1.0, vUv.y));
  float d = abs(vUv.x - 0.5) / max(halfW, 1e-3);
  if (d > 1.0) discard;
  float core = 1.0 - smoothstep(0.0, 0.35, d);
  float edge = 1.0 - smoothstep(0.35, 1.0, d);
  float flick = 0.88 + 0.12 * sin(uTime * 40.0 + vUv.y * 18.0);
  vec3 col = uCore * core * 1.6 + uEdge * edge;
  float a = (core + edge * 0.85) * uOpacity * flick;
  gl_FragColor = vec4(col * a, a);
}`;

const SHIELD_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
uniform float uTime;
uniform float uRipple; // R5-7：格擋後波紋進度 0→1（>1＝冇波紋）
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float ang = atan(p.y, p.x) + uTime * 0.9;
  float ring = 0.0;
  ring += 1.0 - smoothstep(0.0, 0.035, abs(r - 0.95));
  ring += 1.0 - smoothstep(0.0, 0.025, abs(r - 0.78));
  ring += (1.0 - smoothstep(0.0, 0.02, abs(r - 0.45))) * 0.8;
  // 外圈刻度
  float ticks = step(0.8, r) * step(r, 0.93) * (1.0 - smoothstep(0.0, 0.06, abs(fract(ang * 36.0 / 6.2832) - 0.5) - 0.38));
  // 12 道輻條
  float spokes = step(0.45, r) * step(r, 0.78) * (1.0 - smoothstep(0.0, 0.05, abs(fract(ang * 12.0 / 6.2832) - 0.5) - 0.44));
  float fill = 0.12 + 0.18 * r;
  // R5-7：擋中由中心向外擴兩圈青白波紋，盾面同時泛白
  float live = step(uRipple, 1.0) * (1.0 - uRipple);
  float rip = (1.0 - smoothstep(0.0, 0.09, abs(r - uRipple * 1.05))) * live;
  rip += (1.0 - smoothstep(0.0, 0.06, abs(r - uRipple * 0.7))) * live * 0.6;
  float a = clamp(ring + ticks * 0.9 + spokes * 0.7 + fill + rip * 1.6, 0.0, 2.2) * uOpacity;
  vec3 col = mix(uColor, vec3(1.0), clamp(rip * 0.8 + live * 0.35, 0.0, 1.0));
  gl_FragColor = vec4(col * a, a);
}`;

export class EnergyBladeVisuals {
  /** 掛喺法杖頂嘅能量刃（由 MageAvatar.attachToStaffTip 掛上） */
  readonly blade = new Group();
  /** 世界空間符文盾（加入技能 group） */
  readonly shield: Mesh;
  private readonly bladeMat: ShaderMaterial;
  /** 外層光暈（同一 shader、另一份 uniform，唔會多編 program） */
  private readonly glowMat: ShaderMaterial;
  private readonly shieldMat: ShaderMaterial;
  private bladeLevel = 0;
  private bladeTarget = 0;
  private shieldLevel = 0;
  /** R5-7：格擋波紋進度（0→1 擴散中，>1 冇波紋） */
  private rippleT = 2;
  private shieldTarget = 0;
  private time = 0;
  private readonly tmpLook = new Vector3();

  constructor() {
    this.bladeMat = new ShaderMaterial({
      uniforms: {
        uCore: { value: new Color('#ffffff') },
        uEdge: { value: new Color('#38d8ff') },
        uOpacity: { value: 0 },
        uTime: { value: 0 },
      },
      vertexShader: BLADE_VERT,
      fragmentShader: BLADE_FRAG,
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
      side: DoubleSide,
      toneMapped: false,
    });
    // 刃長 2.0 m、闊 0.38 m（0.22 m 實測遠鏡得一條幼線），由法杖頂（本地原點）沿 +Y 伸出；外加 0.95 m 闊青色光暈
    const g = new PlaneGeometry(0.38, 2.0);
    g.translate(0, 1.0, 0);
    const a = new Mesh(g, this.bladeMat);
    const b = new Mesh(g, this.bladeMat);
    b.rotation.y = Math.PI / 2;
    a.name = 'energy-blade-a';
    b.name = 'energy-blade-b';
    this.glowMat = this.bladeMat.clone();
    this.glowMat.uniforms.uCore!.value = new Color('#3fb8ff');
    this.glowMat.uniforms.uEdge!.value = new Color('#1670ff');
    const gg = new PlaneGeometry(0.95, 2.3);
    gg.translate(0, 1.05, 0);
    const ga = new Mesh(gg, this.glowMat);
    const gb = new Mesh(gg, this.glowMat);
    gb.rotation.y = Math.PI / 2;
    ga.name = 'energy-blade-glow-a';
    gb.name = 'energy-blade-glow-b';
    this.blade.add(ga, gb, a, b);
    this.blade.name = 'energyBlade';
    this.blade.scale.setScalar(0.0001);

    this.shieldMat = new ShaderMaterial({
      uniforms: {
        uColor: { value: new Color('#5ee6ff') },
        uOpacity: { value: 0 },
        uTime: { value: 0 },
        uRipple: { value: 2 },
      },
      vertexShader: BLADE_VERT,
      fragmentShader: SHIELD_FRAG,
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
      side: DoubleSide,
      toneMapped: false,
    });
    this.shield = new Mesh(new CircleGeometry(1.25, 48), this.shieldMat);
    this.shield.name = 'rune-shield';
    this.shield.scale.setScalar(0.0001);
  }

  /** 能量刃顯示（揮劍／格擋期間 true） */
  setBladeOut(out: boolean): void { this.bladeTarget = out ? 1 : 0; }
  /** 符文盾顯示 */
  setGuard(on: boolean): void { this.shieldTarget = on ? 1 : 0; }
  /** 格擋成功：符文盾閃一下 */
  flashShield(): void { this.shieldLevel = 1.8; this.rippleT = 0; }

  /** 每幀：淡入淡出、盾擺喺主角身前 forward 1.3 m 胸口高度並面向前方 */
  update(dt: number, playerPos: Vector3, forward: Vector3): void {
    this.time += dt;
    this.bladeMat.uniforms.uTime!.value = this.time;
    this.glowMat.uniforms.uTime!.value = this.time;
    this.shieldMat.uniforms.uTime!.value = this.time;
    // 出刃快（0.06 s）、收刃慢（0.25 s）
    const kb = this.bladeTarget > this.bladeLevel ? 16 : 4;
    this.bladeLevel += (this.bladeTarget - this.bladeLevel) * Math.min(1, dt * kb);
    this.bladeMat.uniforms.uOpacity!.value = this.bladeLevel;
    this.glowMat.uniforms.uOpacity!.value = this.bladeLevel * 0.45;
    this.blade.scale.setScalar(this.bladeLevel > 0.01 ? Math.max(0.0001, Math.min(1, this.bladeLevel * 1.4)) : 0.0001);

    const ks = this.shieldTarget > this.shieldLevel ? 14 : 6;
    this.shieldLevel += (this.shieldTarget - this.shieldLevel) * Math.min(1, dt * ks);
    const sl = Math.min(1.8, this.shieldLevel);
    this.shieldMat.uniforms.uOpacity!.value = Math.min(1.2, sl);
    // R5-7：波紋 0.45 s 擴散；擋中瞬間盾脹大 15% 再收返
    this.rippleT = Math.min(2, this.rippleT + dt / 0.45);
    this.shieldMat.uniforms.uRipple!.value = this.rippleT;
    const bump = this.rippleT < 1 ? 1 + 0.15 * (1 - this.rippleT) : 1;
    if (sl > 0.01) {
      this.shield.scale.setScalar((0.55 + 0.45 * Math.min(1, sl)) * bump);
      this.shield.position.copy(playerPos).addScaledVector(forward, 1.3);
      this.shield.position.y += 1.25;
      this.tmpLook.copy(this.shield.position).add(forward);
      this.shield.lookAt(this.tmpLook);
    } else {
      this.shield.scale.setScalar(0.0001);
    }
  }
}
