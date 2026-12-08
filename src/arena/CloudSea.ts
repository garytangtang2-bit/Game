import { Color, DoubleSide, Group, Mesh, PlaneGeometry, ShaderMaterial, Vector3 } from 'three';
import type { CloudTuning } from './tuning';

/**
 * 夕陽雲海（兩層半透明程序化噪聲平面）。
 * 不使用體積光線步進，僅需 2 個 draw call / 4 個三角形，適合 M1 維持 60 fps。
 */
export class CloudSea {
  readonly group = new Group();
  private readonly materials: ShaderMaterial[] = [];
  private readonly layers: Mesh[] = [];
  private readonly geometry: PlaneGeometry;
  private speed = 0.55;

  constructor(tuning: CloudTuning, sunDir: Vector3) {
    this.group.name = 'cloudSea';
    this.geometry = new PlaneGeometry(900, 900, 1, 1);
    this.geometry.rotateX(-Math.PI / 2);

    const configs = [
      { yOffset: 0, scale: 0.011, opacityMul: 1.0, drift: [1.0, 0.45] as const },
      { yOffset: -9, scale: 0.0065, opacityMul: 0.82, drift: [-0.6, 0.35] as const },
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
  float billow = smoothstep(0.24, 0.78, n);
  // 朝向太陽的雲海帶有一抹暖金散射
  vec3 viewDir = normalize(vWorldPos - cameraPosition);
  float sunGlow = pow(max(dot(viewDir, normalize(uSunDir)), 0.0), 4.0) * 0.35;
  vec3 col = mix(uColorLow, uColorHigh, billow) + uColorHigh * sunGlow;
  // 遠方圓形淡出，柔和融入天空地平線
  float dist = length(vWorldPos.xz);
  float edgeFade = 1.0 - smoothstep(220.0, 440.0, dist);
  float alpha = billow * uOpacity * edgeFade;
  if (alpha < 0.01) discard;
  gl_FragColor = vec4(col, alpha);
}`,
    });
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
  }

  setSunDirection(dir: Vector3): void {
    for (const mat of this.materials) {
      (mat.uniforms['uSunDir']?.value as Vector3 | undefined)?.copy(dir).normalize();
    }
  }

  update(dt: number): void {
    for (const mat of this.materials) {
      const uTime = mat.uniforms['uTime'];
      if (uTime) uTime.value = (uTime.value as number) + dt * this.speed;
    }
  }

  dispose(): void {
    this.geometry.dispose();
    for (const m of this.materials) m.dispose();
  }
}
