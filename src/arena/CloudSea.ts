import {
  Color, DodecahedronGeometry, DoubleSide, Group, InstancedMesh, Matrix4, Mesh, PlaneGeometry, ShaderMaterial, Vector3,
} from 'three';
import type { CloudTuning } from './tuning';

interface SkyCloudSpec {
  angle: number;
  radius: number;
  y: number;
  sx: number;
  sy: number;
  sz: number;
  rotY: number;
}

/** 生成 3 層立體低多邊形夕陽雲團座標（地平線帶、中空、高空） */
function buildSkyCloudSpecs(): SkyCloudSpec[] {
  const specs: SkyCloudSpec[] = [];
  const tiers = [
    { count: 22, rMin: 170, rMax: 270, yMin: -6, yMax: 18, scale: 1.0 },
    { count: 16, rMin: 150, rMax: 260, yMin: 28, yMax: 58, scale: 1.25 },
    { count: 12, rMin: 120, rMax: 240, yMin: 66, yMax: 98, scale: 1.45 },
  ];
  let seed = 17;
  const rand = (): number => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (const tier of tiers) {
    for (let i = 0; i < tier.count; i++) {
      const baseAngle = (i / tier.count) * Math.PI * 2 + (rand() - 0.5) * 0.28;
      const radius = tier.rMin + rand() * (tier.rMax - tier.rMin);
      const y = tier.yMin + rand() * (tier.yMax - tier.yMin);
      const s = tier.scale * (11 + rand() * 14);
      // 每朵主雲配 2 個側瓣，組成柔和蓬鬆剪影
      specs.push({ angle: baseAngle, radius, y, sx: s * 1.6, sy: s * 0.52, sz: s * 1.1, rotY: rand() * Math.PI });
      specs.push({
        angle: baseAngle + 0.055, radius: radius + 4, y: y - s * 0.12,
        sx: s * 1.1, sy: s * 0.42, sz: s * 0.85, rotY: rand() * Math.PI,
      });
    }
  }
  return specs;
}

/**
 * 夕陽雲海（兩層半透明程序化噪聲平面）。
 * 不使用體積光線步進，僅需 2 個 draw call / 4 個三角形，適合 M1 維持 60 fps。
 */
export class CloudSea {
  readonly group = new Group();
  private readonly materials: ShaderMaterial[] = [];
  private readonly layers: Mesh[] = [];
  private readonly geometry: PlaneGeometry;
  private readonly skyCloudGeo: DodecahedronGeometry;
  private readonly skyCloudMat: ShaderMaterial;
  private readonly skyClouds: InstancedMesh;
  private readonly cloudSpecs: SkyCloudSpec[];
  private readonly dummy = new Matrix4();
  private readonly posVec = new Vector3();
  private speed = 0.45;
  private elapsed = 0;

  constructor(tuning: CloudTuning, sunDir: Vector3) {
    this.group.name = 'cloudSea';
    this.geometry = new PlaneGeometry(960, 960, 1, 1);
    this.geometry.rotateX(-Math.PI / 2);

    const configs = [
      { yOffset: 0, scale: 0.0095, opacityMul: 1.0, drift: [0.9, 0.4] as const },
      { yOffset: -9, scale: 0.0058, opacityMul: 0.85, drift: [-0.55, 0.3] as const },
    ];
    for (let i = 0; i < configs.length; i++) {
      const cfg = configs[i]!;
      const mat = this.createLayerMaterial(tuning, sunDir, cfg.scale, cfg.opacityMul, cfg.drift[0], cfg.drift[1]);
      const mesh = new Mesh(this.geometry, mat);
      mesh.position.y = tuning.height + cfg.yOffset;
      mesh.renderOrder = i === 0 ? 2 : 1;
      this.materials.push(mat);
      this.layers.push(mesh);
      this.group.add(mesh);
    }

    // 3 層高空與地平線立體低多邊形夕陽雲（受夕陽照出暖金邊緣）
    this.cloudSpecs = buildSkyCloudSpecs();
    this.skyCloudGeo = new DodecahedronGeometry(1, 0);
    this.skyCloudMat = this.createSkyCloudMaterial(tuning, sunDir);
    this.skyClouds = new InstancedMesh(this.skyCloudGeo, this.skyCloudMat, this.cloudSpecs.length);
    this.skyClouds.frustumCulled = false;
    this.skyClouds.name = 'skyClouds';
    this.updateSkyClouds(0);
    this.group.add(this.skyClouds);

    this.applyTuning(tuning);
  }

  private createLayerMaterial(
    tuning: CloudTuning,
    sunDir: Vector3,
    scale: number,
    opacityMul: number,
    dx: number,
    dz: number,
  ): ShaderMaterial {
    return new ShaderMaterial({
      name: 'CloudSeaLayer',
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      fog: false,
      uniforms: {
        uTime: { value: 0 },
        uScale: { value: scale },
        uDrift: { value: new Vector3(dx, 0, dz) },
        uColorHigh: { value: new Color(tuning.colorHigh) },
        uColorLow: { value: new Color(tuning.colorLow) },
        uSunDir: { value: sunDir.clone().normalize() },
        uOpacity: { value: tuning.opacity * opacityMul },
        uOpacityMul: { value: opacityMul },
      },
      vertexShader: /* glsl */ `
varying vec3 vWorldPos;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`,
      fragmentShader: /* glsl */ `
uniform float uTime;
uniform float uScale;
uniform vec3 uDrift;
uniform vec3 uColorHigh;
uniform vec3 uColorLow;
uniform vec3 uSunDir;
uniform float uOpacity;
varying vec3 vWorldPos;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.52;
  for (int i = 0; i < 3; i++) {
    v += a * noise(p);
    p = p * 2.04 + vec2(13.7, 7.1);
    a *= 0.48;
  }
  return v;
}

void main() {
  vec2 uv = vWorldPos.xz * uScale + uDrift.xz * uTime * 0.08;
  float n = fbm(uv);
  float billow = smoothstep(0.20, 0.80, n);
  // 雲海柔和暖金粉光暈（太陽方向加強散射，整體柔和）
  vec3 viewDir = normalize(vWorldPos - cameraPosition);
  float sunGlow = pow(max(dot(viewDir, normalize(uSunDir)), 0.0), 3.0) * 0.48;
  float rimMist = smoothstep(0.35, 0.9, billow) * 0.16;
  vec3 col = mix(uColorLow, uColorHigh, billow) + vec3(1.0, 0.86, 0.72) * (sunGlow + rimMist);
  // 遠方圓形淡出，柔和融入粉紫地平線
  float dist = length(vWorldPos.xz);
  float edgeFade = 1.0 - smoothstep(230.0, 460.0, dist);
  float alpha = billow * uOpacity * edgeFade;
  if (alpha < 0.01) discard;
  gl_FragColor = vec4(col, alpha);
}`,
    });
  }

  private createSkyCloudMaterial(tuning: CloudTuning, sunDir: Vector3): ShaderMaterial {
    return new ShaderMaterial({
      name: 'SkyClouds',
      transparent: true,
      depthWrite: false,
      fog: false,
      uniforms: {
        uSunDir: { value: sunDir.clone().normalize() },
        uColorHigh: { value: new Color(tuning.colorHigh) },
        uColorLow: { value: new Color(tuning.colorLow) },
      },
      vertexShader: /* glsl */ `
varying vec3 vNormalW;
varying vec3 vWorldPos;
void main() {
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`,
      fragmentShader: /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uColorHigh;
uniform vec3 uColorLow;
varying vec3 vNormalW;
varying vec3 vWorldPos;
void main() {
  vec3 n = normalize(vNormalW);
  vec3 s = normalize(uSunDir);
  vec3 v = normalize(cameraPosition - vWorldPos);
  // 頂面受暖粉光照，底部偏淡紫；太陽側加上金邊 rim 光暈
  float ndl = dot(n, s) * 0.5 + 0.5;
  float top = clamp(n.y * 0.5 + 0.5, 0.0, 1.0);
  float fresnel = pow(1.0 - max(dot(n, v), 0.0), 2.4);
  float sunFacing = pow(max(dot(-v, s), 0.0), 2.5);
  vec3 base = mix(uColorLow, uColorHigh, mix(top, ndl, 0.55));
  vec3 goldRim = vec3(1.0, 0.85, 0.58) * (fresnel * (0.45 + 0.85 * sunFacing) + pow(max(dot(n, s), 0.0), 4.0) * 0.35);
  gl_FragColor = vec4(base + goldRim, 0.86);
}`,
    });
  }

  private updateSkyClouds(elapsed: number): void {
    const rot = new Matrix4();
    const scale = new Matrix4();
    for (let i = 0; i < this.cloudSpecs.length; i++) {
      const c = this.cloudSpecs[i]!;
      const a = c.angle + elapsed * 0.004 * this.speed;
      this.posVec.set(Math.cos(a) * c.radius, c.y, Math.sin(a) * c.radius);
      rot.makeRotationY(c.rotY - a);
      scale.makeScale(c.sx, c.sy, c.sz);
      this.dummy.multiplyMatrices(rot, scale);
      this.dummy.setPosition(this.posVec);
      this.skyClouds.setMatrixAt(i, this.dummy);
    }
    this.skyClouds.instanceMatrix.needsUpdate = true;
  }

  applyTuning(tuning: CloudTuning): void {
    this.speed = tuning.speed;
    const high = new Color(tuning.colorHigh);
    const low = new Color(tuning.colorLow);
    this.layers.forEach((mesh, i) => {
      mesh.position.y = tuning.height + (i === 0 ? 0 : -9);
    });
    for (const mat of this.materials) {
      const u = mat.uniforms;
      (u['uColorHigh']?.value as Color | undefined)?.copy(high);
      (u['uColorLow']?.value as Color | undefined)?.copy(low);
      const mul = (u['uOpacityMul']?.value as number | undefined) ?? 1;
      if (u['uOpacity']) u['uOpacity'].value = tuning.opacity * mul;
    }
    (this.skyCloudMat.uniforms['uColorHigh']?.value as Color | undefined)?.copy(high);
    (this.skyCloudMat.uniforms['uColorLow']?.value as Color | undefined)?.copy(low);
  }

  setSunDirection(dir: Vector3): void {
    for (const mat of this.materials) {
      (mat.uniforms['uSunDir']?.value as Vector3 | undefined)?.copy(dir).normalize();
    }
    (this.skyCloudMat.uniforms['uSunDir']?.value as Vector3 | undefined)?.copy(dir).normalize();
  }

  update(dt: number): void {
    this.elapsed += dt;
    for (const mat of this.materials) {
      const uTime = mat.uniforms['uTime'];
      if (uTime) uTime.value = (uTime.value as number) + dt * this.speed;
    }
    this.updateSkyClouds(this.elapsed);
  }

  dispose(): void {
    this.geometry.dispose();
    this.skyCloudGeo.dispose();
    this.skyCloudMat.dispose();
    for (const m of this.materials) m.dispose();
  }
}
