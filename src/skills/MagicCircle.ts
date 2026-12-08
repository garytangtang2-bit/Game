import {
  AdditiveBlending, Color, DoubleSide, InstancedBufferAttribute, InstancedMesh,
  Matrix4, PlaneGeometry, Quaternion, ShaderMaterial, Vector3,
} from 'three';

const VERT = /* glsl */ `
attribute float aAlpha;
// 使用自訂屬性 aCircleColor 避開 three.js InstancedMesh 自動注入的 instanceColor 重覆宣告
attribute vec3 aCircleColor;
varying vec2 vUv;
varying float vAlpha;
varying vec3 vColor;
void main() {
  vUv = uv;
  vAlpha = aAlpha;
  vColor = aCircleColor;
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}
`;

const FRAG = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying float vAlpha;
varying vec3 vColor;

void main() {
  if (vAlpha <= 0.005) discard;
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float a = atan(p.y, p.x);

  // 雙重清晰發光外環、旋轉符文刻度、內環與六芒星幾何（對照目標圖發光法陣）
  float outer1 = smoothstep(0.036, 0.008, abs(r - 0.90));
  float outer2 = smoothstep(0.026, 0.006, abs(r - 0.78));
  float innerRing = smoothstep(0.028, 0.007, abs(r - 0.48));
  float runes = step(0.28, sin(a * 16.0 + uTime * 3.6)) * smoothstep(0.055, 0.01, abs(r - 0.84));
  float innerRunes = step(0.38, cos(a * 10.0 - uTime * 2.8)) * smoothstep(0.05, 0.01, abs(r - 0.62));
  float star = smoothstep(0.05, 0.008, abs(r - (0.34 + 0.13 * cos(a * 6.0 - uTime * 2.4))));
  float coreGlow = exp(-r * 3.2) * 0.65;

  float mask = clamp(outer1 + outer2 * 0.85 + innerRing * 0.85 + runes + innerRunes * 0.75 + star * 0.8 + coreGlow, 0.0, 1.8);
  float alpha = mask * vAlpha * smoothstep(1.0, 0.88, r);
  if (alpha < 0.01) discard;
  vec3 col = vColor * (1.28 + outer1 * 1.15 + runes * 0.9 + star * 0.6);
  gl_FragColor = vec4(col, alpha);
}
`;

interface CircleSlot {
  life: number;
  duration: number;
  radius: number;
  pos: Vector3;
  follow: Vector3 | null;
}

const MAX_CIRCLES = 6;

/**
 * 施法地面發光魔法陣池（單一 InstancedMesh = 1 draw call，最多同時顯示 6 個法陣）：
 * 同時支援主角／對手腳下法陣，以及技能出招位置地面展開的發光元素法陣。
 */
export class MagicCircle {
  readonly mesh: InstancedMesh;
  private readonly mat: ShaderMaterial;
  private readonly alphas = new Float32Array(MAX_CIRCLES);
  private readonly colors = new Float32Array(MAX_CIRCLES * 3);
  private readonly alphaAttr: InstancedBufferAttribute;
  private readonly colorAttr: InstancedBufferAttribute;
  private readonly slots: CircleSlot[] = [];
  private cursor = 0;
  private time = 0;
  private readonly tmpMat = new Matrix4();
  private readonly zeroMat = new Matrix4().makeScale(0, 0, 0);
  private readonly quat = new Quaternion();
  private readonly scale = new Vector3();
  private readonly color = new Color();

  constructor() {
    const geo = new PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    this.alphaAttr = new InstancedBufferAttribute(this.alphas, 1);
    this.colorAttr = new InstancedBufferAttribute(this.colors, 3);
    geo.setAttribute('aAlpha', this.alphaAttr);
    geo.setAttribute('aCircleColor', this.colorAttr);

    this.mat = new ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      side: DoubleSide,
      uniforms: { uTime: { value: 0 } },
    });
    this.mesh = new InstancedMesh(geo, this.mat, MAX_CIRCLES);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.color.set('#ff8828');
    for (let i = 0; i < MAX_CIRCLES; i++) {
      this.slots.push({ life: 0, duration: 1, radius: 3.4, pos: new Vector3(), follow: null });
      this.mesh.setMatrixAt(i, this.zeroMat);
      this.colors[i * 3] = this.color.r;
      this.colors[i * 3 + 1] = this.color.g;
      this.colors[i * 3 + 2] = this.color.b;
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.colorAttr.needsUpdate = true;
  }

  /** 在指定世界位置激發一個發光法陣（可選擇跟隨角色座標或固定於地面出招點） */
  trigger(pos: Vector3, colorHex: string, duration = 0.95, radius = 3.5, follow?: Vector3): void {
    const idx = this.cursor;
    this.cursor = (this.cursor + 1) % MAX_CIRCLES;
    const s = this.slots[idx]!;
    s.pos.set(pos.x, pos.y + 0.14, pos.z);
    s.follow = follow ?? null;
    s.duration = Math.max(0.1, duration);
    s.life = s.duration;
    s.radius = radius;
    this.color.set(colorHex);
    this.colors[idx * 3] = this.color.r;
    this.colors[idx * 3 + 1] = this.color.g;
    this.colors[idx * 3 + 2] = this.color.b;
    this.colorAttr.needsUpdate = true;
  }

  update(dt: number): void {
    this.time += dt;
    this.mat.uniforms['uTime']!.value = this.time;
    let dirty = false;
    for (let i = 0; i < MAX_CIRCLES; i++) {
      const s = this.slots[i]!;
      if (s.life <= 0) continue;
      dirty = true;
      s.life = Math.max(0, s.life - dt);
      if (s.life <= 0) {
        this.alphas[i] = 0;
        this.mesh.setMatrixAt(i, this.zeroMat);
        continue;
      }
      if (s.follow) s.pos.set(s.follow.x, s.follow.y + 0.14, s.follow.z);
      const p = 1 - s.life / s.duration;
      const fadeIn = Math.min(1, p * 7.0);
      const fadeOut = Math.min(1, (1 - p) * 2.2);
      const sc = s.radius * (0.52 + Math.min(1, p * 4.8) * 0.56);
      this.scale.set(sc, 1, sc);
      this.tmpMat.compose(s.pos, this.quat, this.scale);
      this.mesh.setMatrixAt(i, this.tmpMat);
      this.alphas[i] = fadeIn * fadeOut * 0.96;
    }
    if (dirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.alphaAttr.needsUpdate = true;
    }
  }

  reset(): void {
    for (let i = 0; i < MAX_CIRCLES; i++) {
      this.slots[i]!.life = 0;
      this.alphas[i] = 0;
      this.mesh.setMatrixAt(i, this.zeroMat);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}
