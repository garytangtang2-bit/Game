import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, Points, ShaderMaterial,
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
  float dist = max(1.5, -mv.z);
  gl_PointSize = clamp(aSize * (280.0 / dist), 1.5, 42.0);
}
`;

const FRAG = /* glsl */ `
varying float vAlpha;
varying vec3 vColor;

void main() {
  if (vAlpha <= 0.005) discard;
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(p, p);
  if (r2 > 1.0) discard;
  float soft = pow(1.0 - r2, 1.7);
  gl_FragColor = vec4(vColor * (1.2 + soft * 0.9), soft * vAlpha);
}
`;

/**
 * 共用程序化發光粒子物件池（單一 Points，1 draw call，零每幀 GC）。
 * 供火龍捲火星／餘燼／小火苗與冰川突刺細冰碎共用。
 */
export class SparkParticlePool {
  readonly points: Points;
  private readonly max: number;
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly col: Float32Array;
  private readonly size: Float32Array;
  private readonly alpha: Float32Array;
  private readonly age: Float32Array;
  private readonly life: Float32Array;
  private readonly grav: Float32Array;
  private readonly drag: Float32Array;
  private cursor = 0;
  private activeCount = 0;

  constructor(maxParticles = 560) {
    this.max = maxParticles;
    this.pos = new Float32Array(maxParticles * 3);
    this.vel = new Float32Array(maxParticles * 3);
    this.col = new Float32Array(maxParticles * 3);
    this.size = new Float32Array(maxParticles);
    this.alpha = new Float32Array(maxParticles);
    this.age = new Float32Array(maxParticles);
    this.life = new Float32Array(maxParticles);
    this.grav = new Float32Array(maxParticles);
    this.drag = new Float32Array(maxParticles);

    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(this.pos, 3));
    geo.setAttribute('aColor', new BufferAttribute(this.col, 3));
    geo.setAttribute('aSize', new BufferAttribute(this.size, 1));
    geo.setAttribute('aAlpha', new BufferAttribute(this.alpha, 1));

    const mat = new ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    });
    this.points = new Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
  }

  /** 發射一粒粒子（環形覆寫池，永不分配新記憶體） */
  spawn(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    color: Color, sizeVal: number, lifeSec: number, gravity = 0, dragVal = 1.2,
  ): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;
    const i3 = i * 3;
    this.pos[i3] = x; this.pos[i3 + 1] = y; this.pos[i3 + 2] = z;
    this.vel[i3] = vx; this.vel[i3 + 1] = vy; this.vel[i3 + 2] = vz;
    this.col[i3] = color.r; this.col[i3 + 1] = color.g; this.col[i3 + 2] = color.b;
    this.size[i] = sizeVal;
    this.alpha[i] = 1;
    this.age[i] = 0;
    this.life[i] = Math.max(0.05, lifeSec);
    this.grav[i] = gravity;
    this.drag[i] = dragVal;
  }

  update(dt: number): void {
    if (dt <= 0) return;
    let alive = 0;
    for (let i = 0; i < this.max; i++) {
      const lf = this.life[i]!;
      if (lf <= 0) continue;
      const a = this.age[i]! + dt;
      if (a >= lf) {
        this.life[i] = 0;
        this.alpha[i] = 0;
        continue;
      }
      this.age[i] = a;
      const i3 = i * 3;
      const d = Math.max(0, 1 - this.drag[i]! * dt);
      this.vel[i3] = this.vel[i3]! * d;
      this.vel[i3 + 1] = this.vel[i3 + 1]! * d - this.grav[i]! * dt;
      this.vel[i3 + 2] = this.vel[i3 + 2]! * d;
      this.pos[i3] = this.pos[i3]! + this.vel[i3]! * dt;
      this.pos[i3 + 1] = this.pos[i3 + 1]! + this.vel[i3 + 1]! * dt;
      this.pos[i3 + 2] = this.pos[i3 + 2]! + this.vel[i3 + 2]! * dt;
      const p = a / lf;
      this.alpha[i] = (1 - p) * (1 - p * 0.4);
      alive++;
    }
    this.activeCount = alive;
    const geo = this.points.geometry;
    geo.attributes['position']!.needsUpdate = true;
    geo.attributes['aColor']!.needsUpdate = true;
    geo.attributes['aSize']!.needsUpdate = true;
    geo.attributes['aAlpha']!.needsUpdate = true;
  }

  get count(): number { return this.activeCount; }

  reset(): void {
    this.life.fill(0);
    this.alpha.fill(0);
    this.activeCount = 0;
    this.points.geometry.attributes['aAlpha']!.needsUpdate = true;
  }

  dispose(): void {
    this.points.geometry.dispose();
    (this.points.material as ShaderMaterial).dispose();
  }
}
