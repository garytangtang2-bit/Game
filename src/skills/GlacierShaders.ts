import {
  AdditiveBlending, BufferGeometry, ConeGeometry, DoubleSide, IcosahedronGeometry, InstancedMesh,
  Matrix4, Quaternion, ShaderMaterial, Vector3,
} from 'three';

const ICE_VERT = /* glsl */ `
varying vec3 vNormalW;
varying vec3 vViewDir;
varying float vHeight;

void main() {
  vHeight = clamp(position.y, 0.0, 1.0);
  mat4 modelMat = modelMatrix * instanceMatrix;
  vec4 wp = modelMat * vec4(position, 1.0);
  vNormalW = normalize(mat3(modelMat) * normal);
  vViewDir = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const ICE_FRAG = /* glsl */ `
uniform float uTime;
varying vec3 vNormalW;
varying vec3 vViewDir;
varying float vHeight;

void main() {
  vec3 n = normalize(vNormalW);
  vec3 v = normalize(vViewDir);
  float ndv = clamp(abs(dot(n, v)), 0.0, 1.0);
  float fresnel = pow(1.0 - ndv, 2.6);
  float facet = 0.58 + 0.42 * max(0.0, dot(n, normalize(vec3(0.45, 0.85, 0.3))));
  float pulse = 0.88 + 0.12 * sin(uTime * 5.5 + vHeight * 5.0);

  // 目標圖冰晶配色：飽和深冰藍本體 + 內部青藍發光 + 邊緣白光 Fresnel（控制 HDR 防過曝變白）
  vec3 deepIce = vec3(0.03, 0.28, 0.78) * facet;
  vec3 innerGlow = vec3(0.12, 0.76, 1.18) * (0.42 + vHeight * 0.58) * pulse;
  vec3 rimWhite = vec3(1.38, 1.68, 1.98) * fresnel;
  vec3 col = mix(deepIce, innerGlow, 0.44 + (1.0 - ndv) * 0.16) + rimWhite;
  float alpha = clamp(0.68 + fresnel * 0.28, 0.0, 0.94);
  gl_FragColor = vec4(col, alpha);
}
`;

const FROST_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}
`;

const FROST_FRAG = /* glsl */ `
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float a = atan(p.y, p.x);
  float crystal = 0.82 + 0.18 * cos(a * 6.0) + 0.1 * sin(a * 12.0 + r * 8.0);
  float mask = smoothstep(crystal, crystal * 0.35, r);
  float rim = smoothstep(0.08, 0.0, abs(r - crystal * 0.72));
  vec3 col = mix(vec3(0.55, 0.92, 1.35), vec3(1.5, 2.0, 2.5), rim + exp(-r * 3.0) * 0.6);
  gl_FragColor = vec4(col, mask * 0.68);
}
`;

/** 建立低多邊形 6 面冰晶柱幾何（原點在底部，高 1 m，便於依實例縮放 2–5 m） */
export function buildCrystalGeometry(): BufferGeometry {
  const geo = new ConeGeometry(0.46, 1.0, 6, 1);
  geo.translate(0, 0.5, 0);
  const nonIdx = geo.toNonIndexed();
  geo.dispose();
  nonIdx.computeVertexNormals();
  return nonIdx;
}

export function createIceCrystalMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: ICE_VERT,
    fragmentShader: ICE_FRAG,
    transparent: true,
    depthWrite: true,
    side: DoubleSide,
    uniforms: { uTime: { value: 0 } },
  });
}

export function createFrostDecalMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: FROST_VERT,
    fragmentShader: FROST_FRAG,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
  });
}

interface ShardItem {
  active: boolean;
  pos: Vector3;
  vel: Vector3;
  rot: Vector3;
  spin: Vector3;
  baseScale: number;
  age: number;
  life: number;
}

const MAX_SHARDS = 380;

/** 冰柱碎裂後的立體多面體碎冰塊物件池（1 draw call InstancedMesh） */
export class IceShardPool {
  readonly mesh: InstancedMesh;
  private readonly items: ShardItem[] = [];
  private cursor = 0;
  private readonly mat = new Matrix4();
  private readonly zeroMat = new Matrix4().makeScale(0, 0, 0);
  private readonly quat = new Quaternion();
  private readonly scale = new Vector3();
  private readonly eulerAxis = new Vector3(1, 0.6, 0.3).normalize();

  constructor(mat: ShaderMaterial) {
    const geo = new IcosahedronGeometry(0.28, 0);
    this.mesh = new InstancedMesh(geo, mat, MAX_SHARDS);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    for (let i = 0; i < MAX_SHARDS; i++) {
      this.items.push({
        active: false, pos: new Vector3(), vel: new Vector3(),
        rot: new Vector3(), spin: new Vector3(), baseScale: 1, age: 0, life: 0.9,
      });
      this.mesh.setMatrixAt(i, this.zeroMat);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  spawn(origin: Vector3, height: number): void {
    const it = this.items[this.cursor]!;
    this.cursor = (this.cursor + 1) % MAX_SHARDS;
    it.active = true;
    it.pos.set(
      origin.x + (Math.random() - 0.5) * 0.8,
      origin.y + Math.random() * height * 0.9,
      origin.z + (Math.random() - 0.5) * 0.8,
    );
    const a = Math.random() * Math.PI * 2;
    const spd = 3.2 + Math.random() * 5.8;
    it.vel.set(Math.cos(a) * spd, 2.5 + Math.random() * 5.2, Math.sin(a) * spd);
    it.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    it.spin.set((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10);
    it.baseScale = 0.6 + Math.random() * 1.1;
    it.age = 0;
    it.life = 0.7 + Math.random() * 0.45;
  }

  update(dt: number): void {
    let dirty = false;
    for (let i = 0; i < MAX_SHARDS; i++) {
      const it = this.items[i]!;
      if (!it.active) continue;
      dirty = true;
      it.age += dt;
      if (it.age >= it.life) {
        it.active = false;
        this.mesh.setMatrixAt(i, this.zeroMat);
        continue;
      }
      it.vel.y -= 18 * dt;
      it.pos.addScaledVector(it.vel, dt);
      it.rot.addScaledVector(it.spin, dt);
      const p = it.age / it.life;
      const s = it.baseScale * (1 - p * p);
      this.quat.setFromAxisAngle(this.eulerAxis, it.rot.x + it.rot.y);
      this.scale.set(s, s * 1.35, s * 0.85);
      this.mat.compose(it.pos, this.quat, this.scale);
      this.mesh.setMatrixAt(i, this.mat);
    }
    if (dirty) this.mesh.instanceMatrix.needsUpdate = true;
  }

  reset(): void {
    for (let i = 0; i < MAX_SHARDS; i++) {
      this.items[i]!.active = false;
      this.mesh.setMatrixAt(i, this.zeroMat);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
  }
}
