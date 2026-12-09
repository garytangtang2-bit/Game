import {
  AdditiveBlending, BufferAttribute, BufferGeometry, ConeGeometry, DoubleSide, Group, LineSegments,
  Mesh, ShaderMaterial, SphereGeometry, Vector3,
} from 'three';

/** 龍身：沿脊骨嘅環數同每環頂點數 */
const SEG = 72;
const RAD = 12;
/** 龍身長度（m）同頭部半徑（m） */
const BODY_LEN = 30;
const HEAD_R = 2.0;
/** 身邊電弧：條數 × 每條段數 */
const ARCS = 12;
const ARC_SEGS = 9;

const BODY_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vN;
varying vec3 vV;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vN = normalize(mat3(modelMatrix) * normal);
  vV = cameraPosition - wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

/** 龍身（不透明層）：深靛鱗身俾出剪影，青紫電紋沿身向尾流動，邊緣亮光；夕陽天空前都睇得清輪廓 */
const BODY_FRAG = /* glsl */ `
uniform float uTime;
uniform float uAlpha;
uniform vec3 uCore;
uniform vec3 uGlow;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vV;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  float u = vUv.x;
  vec3 N = normalize(vN);
  vec3 V = normalize(vV);
  float fres = pow(1.0 - abs(dot(N, V)), 2.6);
  float n1 = vnoise(vec2(u * 40.0 - uTime * 9.0, vUv.y * 6.0 + uTime * 1.5));
  float n2 = vnoise(vec2(u * 110.0 - uTime * 21.0, vUv.y * 12.0));
  float bolt = smoothstep(0.06, 0.0, abs(n1 - 0.5)) + 0.7 * smoothstep(0.04, 0.0, abs(n2 - 0.5));
  // 鱗片：錯位半圓排列，鱗邊微亮
  vec2 sc = vec2(u * 150.0, vUv.y * 10.0);
  sc.y += floor(sc.x) * 0.5;
  float d = length(fract(sc) - vec2(0.5, 0.0));
  float scaleEdge = smoothstep(0.42, 0.5, d) * (1.0 - smoothstep(0.5, 0.58, d));
  float tail = smoothstep(1.0, 0.6, u);
  vec3 deep = vec3(0.07, 0.05, 0.22);
  vec3 col = deep * (0.8 + 0.4 * scaleEdge) + uGlow * scaleEdge * 0.35;
  col += uGlow * fres * 2.2;
  col += uCore * bolt * 3.4 * (0.85 + 0.15 * sin(uTime * 57.0 + u * 25.0));
  gl_FragColor = vec4(col, uAlpha * tail);
}`;

const SHELL_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vN;
varying vec3 vV;
void main() {
  vUv = uv;
  // 外殼：沿法線向外撐 0.7 m（尾段收細），做出包住龍身嘅電光暈
  vec3 p = position + normal * 0.7 * (1.0 - uv.x * 0.8);
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vN = normalize(mat3(modelMatrix) * normal);
  vV = cameraPosition - wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

/** 外殼光暈（加法）：只喺邊緣發光，中間透明，令龍身周圍有一圈電光 */
const SHELL_FRAG = /* glsl */ `
uniform float uTime;
uniform float uAlpha;
uniform vec3 uGlow;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vV;
void main() {
  float fres = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 3.0);
  float pulse = 0.75 + 0.25 * sin(uTime * 13.0 - vUv.x * 40.0);
  float tail = smoothstep(1.0, 0.5, vUv.x);
  gl_FragColor = vec4(uGlow * fres * 1.6 * pulse * tail * uAlpha, 1.0);
}`;

const ARC_VERT = /* glsl */ `
attribute float aFade;
varying float vFade;
void main() {
  vFade = aFade;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const ARC_FRAG = /* glsl */ `
uniform float uAlpha;
uniform vec3 uCore;
varying float vFade;
void main() { gl_FragColor = vec4(uCore * 3.2 * vFade * uAlpha, 1.0); }`;

function makeAdditive(vert: string, frag: string, extra: Record<string, { value: unknown }>): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: vert,
    fragmentShader: frag,
    uniforms: extra,
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    toneMapped: false,
  });
}

/**
 * 雷電龍（Gary 2026-12-09：雷電攻擊要真係有一條雷電龍游動過去攻擊）。
 * 程序生成：72 環龍身（頭粗尾幼、背脊鰭刺）＋角、吻、發光眼＋身邊跳動電弧。
 * 飛行路徑係三次 Bézier：由施法手掌升上半空 → 喺目標上空兜過 → 俯衝落目標；龍身沿路徑排列，
 * 再加橫向／縱向正弦游動（波由頭傳去尾），撞擊後龍身繼續鑽入地底並淡出。
 * 物件長期留喺場景（閒置時 drawRange 0），令開場 compileAsync 一次過編譯，施放時唔會即場編譯。
 */
export class LightningDragonVfx {
  readonly group = new Group();
  private readonly bodyGeo = new BufferGeometry();
  private readonly arcGeo = new BufferGeometry();
  private readonly bodyMat: ShaderMaterial;
  private readonly arcMat: ShaderMaterial;
  private readonly eyeMat: ShaderMaterial;
  private readonly head = new Group();
  private readonly pos: Float32Array;
  private readonly nrm: Float32Array;
  private readonly arcPos: Float32Array;
  private readonly arcFade: Float32Array;
  private readonly spine: Vector3[] = [];
  private readonly ctrl = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
  private readonly tmpA = new Vector3();
  private readonly tmpB = new Vector3();
  private readonly tmpT = new Vector3();
  private readonly tmpN = new Vector3();
  private readonly tmpBn = new Vector3();
  private readonly side = new Vector3();
  private pathLen = 30;
  private flightSec = 2.4;
  private age = -1;
  private arcTimer = 0;
  private time = 0;
  private headScale = 1;

  constructor() {
    this.group.name = 'lightningDragon';
    this.group.frustumCulled = false;
    const vCount = SEG * RAD;
    this.pos = new Float32Array(vCount * 3);
    this.nrm = new Float32Array(vCount * 3);
    const uv = new Float32Array(vCount * 2);
    const idx: number[] = [];
    for (let i = 0; i < SEG; i++) {
      for (let j = 0; j < RAD; j++) {
        uv[(i * RAD + j) * 2] = i / (SEG - 1);
        uv[(i * RAD + j) * 2 + 1] = j / RAD;
        if (i < SEG - 1) {
          const a = i * RAD + j;
          const b = i * RAD + ((j + 1) % RAD);
          idx.push(a, a + RAD, b, b, a + RAD, b + RAD);
        }
      }
    }
    this.bodyGeo.setAttribute('position', new BufferAttribute(this.pos, 3));
    this.bodyGeo.setAttribute('normal', new BufferAttribute(this.nrm, 3));
    this.bodyGeo.setAttribute('uv', new BufferAttribute(uv, 2));
    this.bodyGeo.setIndex(idx);
    for (let i = 0; i < SEG; i++) this.spine.push(new Vector3());

    const core = { value: new Vector3(0.55, 0.85, 1.0) };
    const glow = { value: new Vector3(0.45, 0.30, 1.0) };
    this.bodyMat = new ShaderMaterial({
      vertexShader: BODY_VERT,
      fragmentShader: BODY_FRAG,
      uniforms: { uTime: { value: 0 }, uAlpha: { value: 0 }, uCore: core, uGlow: glow },
      transparent: true,
      depthWrite: true,
      side: DoubleSide,
      toneMapped: false,
    });
    const body = new Mesh(this.bodyGeo, this.bodyMat);
    body.frustumCulled = false;
    body.renderOrder = 1;
    const shellMat = makeAdditive(SHELL_VERT, SHELL_FRAG, { uTime: this.bodyMat.uniforms.uTime!, uAlpha: this.bodyMat.uniforms.uAlpha!, uGlow: glow });
    const shell = new Mesh(this.bodyGeo, shellMat);
    shell.frustumCulled = false;
    shell.renderOrder = 2;
    this.group.add(body, shell);

    // 電弧：每 0.045 s 重新生成鋸齒折線
    this.arcPos = new Float32Array(ARCS * ARC_SEGS * 2 * 3);
    this.arcFade = new Float32Array(ARCS * ARC_SEGS * 2);
    this.arcGeo.setAttribute('position', new BufferAttribute(this.arcPos, 3));
    this.arcGeo.setAttribute('aFade', new BufferAttribute(this.arcFade, 1));
    this.arcMat = makeAdditive(ARC_VERT, ARC_FRAG, { uAlpha: this.bodyMat.uniforms.uAlpha!, uCore: core });
    const arcs = new LineSegments(this.arcGeo, this.arcMat);
    arcs.frustumCulled = false;
    this.group.add(arcs);

    // 龍頭：吻（向前長錐）、下顎、兩支後掃龍角、兩粒白熱眼；共用龍身材質（u=0 位置最亮）
    const snout = new Mesh(new ConeGeometry(0.62, 2.6, 8).rotateX(Math.PI / 2), this.bodyMat);
    snout.position.set(0, 0.15, 1.1);
    const jaw = new Mesh(new ConeGeometry(0.45, 2.0, 7).rotateX(Math.PI / 2), this.bodyMat);
    jaw.position.set(0, -0.42, 0.85);
    jaw.rotation.x = 0.28;
    this.head.add(snout, jaw);
    for (const sx of [-1, 1]) {
      const horn = new Mesh(new ConeGeometry(0.16, 2.4, 6).rotateX(-Math.PI / 2), this.bodyMat);
      horn.position.set(0.42 * sx, 0.75, -0.55);
      horn.rotation.set(-0.55, 0.32 * sx, 0);
      this.head.add(horn);
    }
    this.eyeMat = makeAdditive(BODY_VERT, `uniform float uAlpha; void main(){ gl_FragColor = vec4(vec3(2.4, 2.6, 3.2) * uAlpha, 1.0); }`, { uAlpha: this.bodyMat.uniforms.uAlpha! });
    for (const sx of [-1, 1]) {
      const eye = new Mesh(new SphereGeometry(0.17, 8, 6), this.eyeMat);
      eye.position.set(0.5 * sx, 0.42, 0.55);
      eye.scale.setScalar(1.6);
      this.head.add(eye);
    }
    // 龍頭放大 1.8 倍：同 2 m 粗嘅龍身比例一致，遠距離都認得出角同眼
    this.headScale = 1.8;
    this.head.traverse((o) => { o.frustumCulled = false; });
    this.group.add(this.head);
    this.setIdle();
  }

  /** 閒置：唔畫任何嘢（但物件仍然喺場景，開場編譯得到） */
  private setIdle(): void {
    this.age = -1;
    this.bodyMat.uniforms.uAlpha!.value = 0;
    this.bodyGeo.setDrawRange(0, 0);
    this.arcGeo.setDrawRange(0, 0);
    // 唔用 visible=false：隱藏物件唔會喺開場 compileAsync 編譯（眼睛材質會變成施放時即場編譯）
    this.head.scale.setScalar(0.0001);
  }

  /** 預熱：喺 anchor 擺一條完整龍身畫一格，確保材質編譯同緩衝上傳 */
  warmupAt(anchor: Vector3): void {
    this.launch(anchor, this.tmpA.copy(anchor).add(new Vector3(12, 0, 0)), 2.4);
    this.update(1 / 60);
    this.age = 1.0;
    this.update(0);
  }

  get busy(): boolean {
    return this.age >= 0;
  }

  /** 由 from 飛到 to，flightSec 秒後龍頭撞落 to */
  launch(from: Vector3, to: Vector3, flightSec: number): void {
    const [p0, p1, p2, p3] = this.ctrl as [Vector3, Vector3, Vector3, Vector3];
    p0.copy(from);
    p3.copy(to);
    this.side.set(to.x - from.x, 0, to.z - from.z);
    const horiz = Math.max(1, this.side.length());
    this.side.divideScalar(horiz);
    // 升空：由手掌向一側盤出（唔好升太高，第三人稱平望鏡頭要睇到成條龍）；
    // 俯衝前喺目標前方另一側兜彎，令龍身成 S 形橫過畫面
    // 第一個彎放喺施法者前方 35%，避免龍身掃過鏡頭（鏡頭喺主角後面）
    p1.copy(from).addScaledVector(this.side, horiz * 0.35).add(this.tmpA.set(this.side.z * 9, 6.0, -this.side.x * 9));
    p2.copy(to).addScaledVector(this.side, -horiz * 0.3).add(this.tmpA.set(-this.side.z * 10, 7.5, this.side.x * 10));
    this.pathLen = p0.distanceTo(p1) + p1.distanceTo(p2) + p2.distanceTo(p3);
    this.flightSec = flightSec;
    this.age = 0;
    this.arcTimer = 0;
    this.bodyGeo.setDrawRange(0, Infinity);
    this.arcGeo.setDrawRange(0, Infinity);
    this.head.scale.setScalar(this.headScale);
  }

  /** 路徑參數 u（0 起點、1 撞擊點）；u > 1 代表鑽入地底 */
  private pathPoint(u: number, out: Vector3): Vector3 {
    const [p0, p1, p2, p3] = this.ctrl as [Vector3, Vector3, Vector3, Vector3];
    if (u <= 0) return out.copy(p0);
    if (u >= 1) return out.copy(p3).add(this.tmpB.set(0, -(u - 1) * this.pathLen, 0));
    const k = 1 - u;
    return out.copy(p0).multiplyScalar(k * k * k)
      .addScaledVector(p1, 3 * k * k * u)
      .addScaledVector(p2, 3 * k * u * u)
      .addScaledVector(p3, u * u * u);
  }

  update(dt: number): void {
    if (this.age < 0) return;
    this.age += dt;
    this.time += dt;
    const T = this.flightSec;
    const fadeOut = 0.7;
    if (this.age > T + fadeOut) {
      this.setIdle();
      return;
    }
    // 出場 0.25 s 淡入；撞擊後 0.7 s 淡出
    const alpha = Math.min(1, this.age / 0.25) * (this.age > T ? 1 - (this.age - T) / fadeOut : 1);
    this.bodyMat.uniforms.uAlpha!.value = alpha;
    this.bodyMat.uniforms.uTime!.value = this.time;

    // 龍頭位置：前段較慢（睇清楚升空盤旋），最後俯衝加速；撞擊後繼續以同速鑽入地底
    const p = this.age / T;
    const headU = p <= 1 ? p * p * (2.2 - 1.2 * p) : 1 + (p - 1) * 1.6;
    const du = BODY_LEN / this.pathLen / (SEG - 1);
    for (let i = 0; i < SEG; i++) {
      const u = headU - i * du;
      const s = this.pathPoint(u, this.spine[i]!);
      // 游動：波由頭傳去尾，越近尾擺幅越大；起點未完全離手時收細
      const w = (i / (SEG - 1)) * Math.PI * 3.2 - this.time * 7.5;
      const amp = (0.8 + 2.4 * (i / (SEG - 1))) * Math.min(1, Math.max(0, u) * 6);
      s.x += -this.side.z * Math.sin(w) * amp;
      s.z += this.side.x * Math.sin(w) * amp;
      s.y += Math.cos(w * 0.8) * amp * 0.55;
    }
    this.writeBody();
    this.placeHead();
    this.arcTimer -= dt;
    if (this.arcTimer <= 0) {
      this.arcTimer = 0.045;
      this.writeArcs();
    }
  }

  /** 由脊骨點同局部座標系建龍身環（頭粗、尾幼、背上一排鰭刺） */
  private writeBody(): void {
    for (let i = 0; i < SEG; i++) {
      const prev = this.spine[Math.max(0, i - 1)]!;
      const next = this.spine[Math.min(SEG - 1, i + 1)]!;
      this.tmpT.subVectors(prev, next);
      if (this.tmpT.lengthSq() < 1e-8) this.tmpT.set(0, 0, 1);
      this.tmpT.normalize();
      this.tmpN.set(0, 1, 0).cross(this.tmpT);
      if (this.tmpN.lengthSq() < 1e-6) this.tmpN.set(1, 0, 0);
      this.tmpN.normalize();
      this.tmpBn.crossVectors(this.tmpT, this.tmpN).normalize();
      const u = i / (SEG - 1);
      const baseR = HEAD_R * (0.92 * Math.pow(1 - u, 0.75) + 0.07) * (u < 0.05 ? 0.85 + u * 3 : 1);
      const fin = Math.pow(Math.abs(Math.sin(u * 64)), 6) * 0.65 * (1 - u);
      const c = this.spine[i]!;
      for (let j = 0; j < RAD; j++) {
        const a = (j / RAD) * Math.PI * 2;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        // sa > 0 嗰邊係背脊（tmpBn 向上），加鰭刺
        const r = baseR * (1 + fin * Math.max(0, sa) ** 4);
        const nx = this.tmpN.x * ca + this.tmpBn.x * sa;
        const ny = this.tmpN.y * ca + this.tmpBn.y * sa;
        const nz = this.tmpN.z * ca + this.tmpBn.z * sa;
        const k = (i * RAD + j) * 3;
        this.pos[k] = c.x + nx * r;
        this.pos[k + 1] = c.y + ny * r;
        this.pos[k + 2] = c.z + nz * r;
        this.nrm[k] = nx;
        this.nrm[k + 1] = ny;
        this.nrm[k + 2] = nz;
      }
    }
    this.bodyGeo.attributes.position!.needsUpdate = true;
    this.bodyGeo.attributes.normal!.needsUpdate = true;
  }

  private placeHead(): void {
    const h0 = this.spine[0]!;
    const h1 = this.spine[2]!;
    this.head.position.copy(h0);
    this.tmpA.subVectors(h0, h1);
    if (this.tmpA.lengthSq() < 1e-8) return;
    this.head.lookAt(this.tmpA.add(h0));
  }

  /** 電弧：喺龍身隨機一段，沿身體方向生出鋸齒折線，向外彈出 */
  private writeArcs(): void {
    let k = 0;
    let f = 0;
    for (let a = 0; a < ARCS; a++) {
      const i0 = Math.floor(Math.random() * (SEG - 12));
      const len = 4 + Math.floor(Math.random() * 6);
      const spread = HEAD_R * (1.3 + Math.random() * 1.2) * (1 - i0 / SEG);
      let px = 0;
      let py = 0;
      let pz = 0;
      for (let s = 0; s < ARC_SEGS; s++) {
        const i = Math.min(SEG - 1, i0 + Math.floor((s / ARC_SEGS) * len));
        const c = this.spine[i]!;
        const jx = c.x + (Math.random() - 0.5) * spread * 2;
        const jy = c.y + (Math.random() - 0.5) * spread * 2;
        const jz = c.z + (Math.random() - 0.5) * spread * 2;
        if (s === 0) { px = jx; py = jy; pz = jz; }
        this.arcPos[k] = px; this.arcPos[k + 1] = py; this.arcPos[k + 2] = pz;
        this.arcPos[k + 3] = jx; this.arcPos[k + 4] = jy; this.arcPos[k + 5] = jz;
        const fade = 1 - s / ARC_SEGS;
        this.arcFade[f] = fade;
        this.arcFade[f + 1] = fade;
        k += 6;
        f += 2;
        px = jx; py = jy; pz = jz;
      }
    }
    this.arcGeo.attributes.position!.needsUpdate = true;
    this.arcGeo.attributes.aFade!.needsUpdate = true;
  }

  stop(): void {
    this.setIdle();
  }
}
