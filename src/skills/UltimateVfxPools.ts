import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, Points, ShaderMaterial, Vector3,
} from 'three';

const VERT = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
attribute vec3 aColor;
varying float vAlpha;
varying vec3 vColor;
void main() {
  vAlpha = aAlpha;
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float dist = max(1.6, -mv.z);
  gl_PointSize = clamp(aSize * (310.0 / dist), 2.0, 48.0);
}
`;

const FRAG = /* glsl */ `
varying float vAlpha;
varying vec3 vColor;
void main() {
  if (vAlpha <= 0.008) discard;
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  // 細長星芒上升光粒
  float core = exp(-dot(p, p) * 4.2);
  float streak = exp(-abs(p.x) * 6.5) * exp(-abs(p.y) * 1.8) * 0.7;
  float mask = clamp(core + streak, 0.0, 1.4);
  if (mask < 0.02) discard;
  gl_FragColor = vec4(vColor * (1.25 + core * 0.8), mask * vAlpha);
}
`;

const GOLD_BRIGHT = new Color(2.6, 1.85, 0.52);
const WHITE_GOLD = new Color(3.2, 3.0, 2.2);

/**
 * 大招「天降光柱」專屬上升光粒池（單一 Points = 1 draw call，零每幀 GC）：
 * 在 6 m 光柱與 12 m 熔化光圈之間螺旋上升，並於終結爆發時四散金白光雨。
 */
export class UltRisingMotesPool {
  readonly points: Points;
  private readonly max: number;
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly col: Float32Array;
  private readonly size: Float32Array;
  private readonly alpha: Float32Array;
  private readonly age: Float32Array;
  private readonly life: Float32Array;
  private readonly swirl: Float32Array;
  private cursor = 0;

  constructor(maxMotes = 260) {
    this.max = maxMotes;
    this.pos = new Float32Array(maxMotes * 3);
    this.vel = new Float32Array(maxMotes * 3);
    this.col = new Float32Array(maxMotes * 3);
    this.size = new Float32Array(maxMotes);
    this.alpha = new Float32Array(maxMotes);
    this.age = new Float32Array(maxMotes);
    this.life = new Float32Array(maxMotes);
    this.swirl = new Float32Array(maxMotes);

    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(this.pos, 3));
    geo.setAttribute('aColor', new BufferAttribute(this.col, 3));
    geo.setAttribute('aSize', new BufferAttribute(this.size, 1));
    geo.setAttribute('aAlpha', new BufferAttribute(this.alpha, 1));
    const mat = new ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG,
      transparent: true, depthWrite: false, blending: AdditiveBlending,
    });
    this.points = new Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 9;
  }

  /** 自地面光圈與光柱周圍噴出螺旋上升光粒 */
  spawnRising(center: Vector3, radius: number, count = 8): void {
    for (let k = 0; k < count; k++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % this.max;
      const i3 = i * 3;
      const a = Math.random() * Math.PI * 2;
      const r = 0.6 + Math.random() * radius;
      const c = k % 2 === 0 ? WHITE_GOLD : GOLD_BRIGHT;
      this.pos[i3] = center.x + Math.cos(a) * r;
      this.pos[i3 + 1] = center.y + 0.2 + Math.random() * 2.5;
      this.pos[i3 + 2] = center.z + Math.sin(a) * r;
      this.vel[i3] = -Math.sin(a) * (1.8 + Math.random() * 2.2);
      this.vel[i3 + 1] = 8.5 + Math.random() * 9.5;
      this.vel[i3 + 2] = Math.cos(a) * (1.8 + Math.random() * 2.2);
      this.col[i3] = c.r; this.col[i3 + 1] = c.g; this.col[i3 + 2] = c.b;
      this.size[i] = 0.34 + Math.random() * 0.42;
      this.alpha[i] = 1;
      this.age[i] = 0;
      this.life[i] = 0.75 + Math.random() * 0.65;
      this.swirl[i] = (Math.random() < 0.5 ? 1 : -1) * (1.4 + Math.random() * 1.6);
    }
  }

  update(dt: number): void {
    if (dt <= 0) return;
    let dirty = false;
    for (let i = 0; i < this.max; i++) {
      const lf = this.life[i]!;
      if (lf <= 0) continue;
      dirty = true;
      const a = this.age[i]! + dt;
      if (a >= lf) {
        this.life[i] = 0;
        this.alpha[i] = 0;
        continue;
      }
      this.age[i] = a;
      const i3 = i * 3;
      this.pos[i3] = this.pos[i3]! + this.vel[i3]! * dt;
      this.pos[i3 + 1] = this.pos[i3 + 1]! + this.vel[i3 + 1]! * dt;
      this.pos[i3 + 2] = this.pos[i3 + 2]! + this.vel[i3 + 2]! * dt;
      const p = a / lf;
      this.alpha[i] = Math.min(1, p * 6.0) * (1 - p);
    }
    if (dirty) {
      const g = this.points.geometry;
      g.attributes['position']!.needsUpdate = true;
      g.attributes['aColor']!.needsUpdate = true;
      g.attributes['aSize']!.needsUpdate = true;
      g.attributes['aAlpha']!.needsUpdate = true;
    }
  }

  reset(): void {
    this.life.fill(0);
    this.alpha.fill(0);
    this.points.geometry.attributes['aAlpha']!.needsUpdate = true;
  }

  dispose(): void {
    this.points.geometry.dispose();
    (this.points.material as ShaderMaterial).dispose();
  }
}
