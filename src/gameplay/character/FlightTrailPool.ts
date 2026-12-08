import {
  AdditiveBlending, BufferAttribute, BufferGeometry, DoubleSide,
  DynamicDrawUsage, Mesh, ShaderMaterial, Vector3,
} from 'three';

const TRAIL_COUNT = 4; // 左手、右手、左腳、右腳
const SEGMENTS = 18;
const VERTS_PER_TRAIL = SEGMENTS * 2;
const TOTAL_VERTS = TRAIL_COUNT * VERTS_PER_TRAIL;

const TRAIL_VERT = /* glsl */ `
attribute vec2 aTrailUv;
varying vec2 vUv;
void main() {
  vUv = aTrailUv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const TRAIL_FRAG = /* glsl */ `
uniform float uTime;
uniform float uAlpha;
varying vec2 vUv;
void main() {
  if (uAlpha <= 0.005) discard;
  // 參照 00GameDevs spiral-gale：縱向風絲波紋＋頭尾平滑淡出，邊緣柔化
  float headFade = smoothstep(0.0, 0.08, vUv.x);
  float tailFade = pow(1.0 - vUv.x, 1.65);
  float edge = 1.0 - abs(vUv.y * 2.0 - 1.0);
  float softEdge = smoothstep(0.0, 0.72, edge);
  float streak = 0.72 + 0.28 * sin(vUv.x * 22.0 - uTime * 18.0 + vUv.y * 6.0);
  float alpha = headFade * tailFade * softEdge * streak * uAlpha;
  if (alpha < 0.008) discard;
  vec3 col = mix(vec3(0.86, 0.93, 1.0), vec3(1.0, 0.98, 0.92), softEdge);
  gl_FragColor = vec4(col, alpha);
}
`;

interface RibbonSlot {
  readonly history: Float32Array;
  readonly baseWidth: number;
  initialized: boolean;
}

/**
 * 飛行風痕拖尾物件池（雙手＋雙腳共 4 條 ribbon，合併為單一 Mesh 1 draw call，零每幀配置）。
 * 依飛行速度動態調整尾跡長度與淡白色強度，停止飛行或重置時平滑收斂。
 */
export class FlightTrailPool {
  readonly mesh: Mesh;
  private readonly geo: BufferGeometry;
  private readonly mat: ShaderMaterial;
  private readonly posArr: Float32Array;
  private readonly posAttr: BufferAttribute;
  private readonly slots: RibbonSlot[];
  private readonly uTime = { value: 0 };
  private readonly uAlpha = { value: 0 };
  private smoothAlpha = 0;
  private sampleAcc = 0;
  private readonly tmpDir = new Vector3();
  private readonly tmpSide = new Vector3();
  private readonly up = new Vector3(0, 1, 0);

  constructor() {
    this.posArr = new Float32Array(TOTAL_VERTS * 3);
    const uvArr = new Float32Array(TOTAL_VERTS * 2);
    const indices: number[] = [];

    for (let t = 0; t < TRAIL_COUNT; t++) {
      const baseV = t * VERTS_PER_TRAIL;
      for (let s = 0; s < SEGMENTS; s++) {
        const u = s / (SEGMENTS - 1);
        const vi = (baseV + s * 2) * 2;
        uvArr[vi] = u;
        uvArr[vi + 1] = 0;
        uvArr[vi + 2] = u;
        uvArr[vi + 3] = 1;
        if (s < SEGMENTS - 1) {
          const a = baseV + s * 2;
          const b = a + 1;
          const c = a + 2;
          const d = a + 3;
          indices.push(a, b, c, b, d, c);
        }
      }
    }

    this.geo = new BufferGeometry();
    this.posAttr = new BufferAttribute(this.posArr, 3);
    this.posAttr.setUsage(DynamicDrawUsage);
    this.geo.setAttribute('position', this.posAttr);
    this.geo.setAttribute('aTrailUv', new BufferAttribute(uvArr, 2));
    this.geo.setIndex(indices);

    this.mat = new ShaderMaterial({
      vertexShader: TRAIL_VERT,
      fragmentShader: TRAIL_FRAG,
      uniforms: { uTime: this.uTime, uAlpha: this.uAlpha },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      side: DoubleSide,
    });

    this.mesh = new Mesh(this.geo, this.mat);
    this.mesh.name = 'flightWindTrails';
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;

    this.slots = [
      { history: new Float32Array(SEGMENTS * 3), baseWidth: 0.055, initialized: false },
      { history: new Float32Array(SEGMENTS * 3), baseWidth: 0.055, initialized: false },
      { history: new Float32Array(SEGMENTS * 3), baseWidth: 0.075, initialized: false },
      { history: new Float32Array(SEGMENTS * 3), baseWidth: 0.075, initialized: false },
    ];
  }

  /** 每幀更新 4 個錨點世界座標（左手、右手、左腳、右腳）與速度 */
  update(dt: number, anchors: readonly [Vector3, Vector3, Vector3, Vector3], speed: number, flying: boolean, boosting: boolean): void {
    if (dt <= 0) return;
    this.uTime.value += dt;
    const targetAlpha = flying && speed > 1.8
      ? Math.min(boosting ? 0.68 : 0.42, (speed - 1.5) * (boosting ? 0.035 : 0.028))
      : 0;
    this.smoothAlpha += (targetAlpha - this.smoothAlpha) * Math.min(1, dt * (targetAlpha > this.smoothAlpha ? 10 : 7));
    this.uAlpha.value = this.smoothAlpha;
    if (this.smoothAlpha < 0.006) {
      this.mesh.visible = false;
      for (const s of this.slots) s.initialized = false;
      return;
    }
    this.mesh.visible = true;

    // 速度越快取樣間隔越短，拖尾自然越長
    const sampleStep = boosting ? 0.012 : 0.018;
    this.sampleAcc += dt;
    const shift = this.sampleAcc >= sampleStep;
    if (shift) this.sampleAcc = 0;

    for (let t = 0; t < TRAIL_COUNT; t++) {
      const slot = this.slots[t]!;
      const anc = anchors[t]!;
      const hist = slot.history;
      if (!slot.initialized) {
        for (let s = 0; s < SEGMENTS; s++) {
          hist[s * 3] = anc.x;
          hist[s * 3 + 1] = anc.y;
          hist[s * 3 + 2] = anc.z;
        }
        slot.initialized = true;
      } else if (shift) {
        hist.copyWithin(3, 0, (SEGMENTS - 1) * 3);
      }
      hist[0] = anc.x;
      hist[1] = anc.y;
      hist[2] = anc.z;

      const baseV = t * VERTS_PER_TRAIL;
      const widthScale = boosting ? 1.35 : 1.0;
      for (let s = 0; s < SEGMENTS; s++) {
        const i3 = s * 3;
        const next3 = Math.min(SEGMENTS - 1, s + 1) * 3;
        const prev3 = Math.max(0, s - 1) * 3;
        this.tmpDir.set(hist[prev3]! - hist[next3]!, hist[prev3 + 1]! - hist[next3 + 1]!, hist[prev3 + 2]! - hist[next3 + 2]!);
        if (this.tmpDir.lengthSq() < 1e-6) this.tmpDir.set(0, 0, -1);
        else this.tmpDir.normalize();
        this.tmpSide.crossVectors(this.tmpDir, this.up);
        if (this.tmpSide.lengthSq() < 1e-4) this.tmpSide.set(1, 0, 0);
        else this.tmpSide.normalize();

        const taper = (1 - s / (SEGMENTS - 1)) * slot.baseWidth * widthScale;
        const vIdx = (baseV + s * 2) * 3;
        this.posArr[vIdx] = hist[i3]! + this.tmpSide.x * taper;
        this.posArr[vIdx + 1] = hist[i3 + 1]! + this.tmpSide.y * taper;
        this.posArr[vIdx + 2] = hist[i3 + 2]! + this.tmpSide.z * taper;
        this.posArr[vIdx + 3] = hist[i3]! - this.tmpSide.x * taper;
        this.posArr[vIdx + 4] = hist[i3 + 1]! - this.tmpSide.y * taper;
        this.posArr[vIdx + 5] = hist[i3 + 2]! - this.tmpSide.z * taper;
      }
    }
    this.posAttr.needsUpdate = true;
  }

  reset(): void {
    this.smoothAlpha = 0;
    this.uAlpha.value = 0;
    this.sampleAcc = 0;
    this.mesh.visible = false;
    for (const s of this.slots) s.initialized = false;
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
  }
}
