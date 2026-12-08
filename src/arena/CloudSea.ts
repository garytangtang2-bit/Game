import {
  Color, DoubleSide, Group, InstancedMesh, Matrix4, Mesh, PlaneGeometry, ShaderMaterial, Vector3,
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

/** 生成 4 層立體蓬鬆夕陽雲團座標（包圍島底前景雲環、地平線帶、中空、高空） */
function buildSkyCloudSpecs(): SkyCloudSpec[] {
  const specs: SkyCloudSpec[] = [];
  const tiers = [
    // 前景厚實雲環：緊貼 36 m 主島懸崖與拱橋下方（y = -14..-2.5），一開局兩側與橋底即見翻湧雲海
    { count: 44, rMin: 34, rMax: 78, yMin: -14.5, yMax: -2.4, scale: 0.85 },
    // 中景雲海帶：連接衛星島與遠景浮空島之間
    { count: 34, rMin: 82, rMax: 155, yMin: -12.5, yMax: 2.5, scale: 1.15 },
    // 地平線霞雲帶
    { count: 24, rMin: 155, rMax: 255, yMin: 6, yMax: 34, scale: 1.32 },
    // 高空薄雲
    { count: 14, rMin: 130, rMax: 245, yMin: 46, yMax: 84, scale: 1.42 },
  ];
  let seed = 17;
  const rand = (): number => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (const tier of tiers) {
    for (let i = 0; i < tier.count; i++) {
      const baseAngle = (i / tier.count) * Math.PI * 2 + (rand() - 0.5) * 0.25;
      const radius = tier.rMin + rand() * (tier.rMax - tier.rMin);
      const y = tier.yMin + rand() * (tier.yMax - tier.yMin);
      const s = tier.scale * (11 + rand() * 13);
      // 每朵主雲配 2 個側瓣，組成柔和厚實積雲團
      specs.push({ angle: baseAngle, radius, y, sx: s * 1.7, sy: s * 0.62, sz: s * 1.1, rotY: rand() * Math.PI });
      specs.push({
        angle: baseAngle + 0.05, radius: radius + 5, y: y - s * 0.14,
        sx: s * 1.2, sy: s * 0.5, sz: s * 0.9, rotY: rand() * Math.PI,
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
  private readonly skyCloudGeo: PlaneGeometry;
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

    // 3 層高空與地平線柔邊蓬鬆 billboard 夕陽雲（受夕陽照出暖金邊緣）
    this.cloudSpecs = buildSkyCloudSpecs();
    this.skyCloudGeo = new PlaneGeometry(2.6, 1.4, 1, 1);
    this.skyCloudMat = this.createSkyCloudMaterial(tuning, sunDir);
    this.skyClouds = new InstancedMesh(this.skyCloudGeo, this.skyCloudMat, this.cloudSpecs.length);
    this.skyClouds.frustumCulled = false;
    this.skyClouds.renderOrder = 1;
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
  // 沿太陽方向偏移採樣，造出蓬鬆雲浪的迎陽亮面與粉紫陰影面（假體積光影）
  vec2 sunStep = normalize(uSunDir.xz + vec2(1e-4)) * 0.22;
  float nLit = fbm(uv + sunStep);
  float billow = smoothstep(0.18, 0.78, n);
  float crest = clamp((n - nLit) * 2.2 + 0.5, 0.0, 1.0);

  vec3 viewDir = normalize(vWorldPos - cameraPosition);
  float sunGlow = pow(max(dot(viewDir, normalize(uSunDir)), 0.0), 3.0) * 0.55;
  vec3 shadowCol = mix(uColorLow, vec3(0.42, 0.36, 0.68), 0.45);
  vec3 litCol = mix(uColorHigh, vec3(0.95, 0.72, 0.74), 0.32);
  vec3 col = mix(shadowCol, litCol, clamp(billow * 0.65 + crest * 0.45, 0.0, 1.0));
  col += vec3(1.0, 0.84, 0.66) * (sunGlow + smoothstep(0.45, 0.92, billow) * 0.16);
  // 與 exposure 1.04 等亮補償（0.55），維持夕陽雲海色調且避免泛白
  col *= 0.55;

  float dist = length(vWorldPos.xz);
  float edgeFade = 1.0 - smoothstep(240.0, 470.0, dist);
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
      side: DoubleSide,
      fog: false,
      uniforms: {
        uSunDir: { value: sunDir.clone().normalize() },
        uColorHigh: { value: new Color(tuning.colorHigh) },
        uColorLow: { value: new Color(tuning.colorLow) },
      },
      vertexShader: /* glsl */ `
varying vec2 vUv;
varying vec3 vCenterW;
varying float vSeed;
void main() {
  vUv = uv;
  // 由 instanceMatrix 取出中心與縮放（僅平移 + 縮放），在視圖空間展開為 billboard
  vec4 centerW = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  vCenterW = centerW.xyz;
  float sx = length(vec3(instanceMatrix[0].xyz));
  float sy = length(vec3(instanceMatrix[1].xyz));
  vSeed = fract(sin(dot(centerW.xz, vec2(12.9898, 78.233))) * 43758.5453);
  vec4 centerV = viewMatrix * centerW;
  centerV.xy += position.xy * vec2(sx, sy);
  gl_Position = projectionMatrix * centerV;
}`,
      fragmentShader: /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uColorHigh;
uniform vec3 uColorLow;
varying vec2 vUv;
varying vec3 vCenterW;
varying float vSeed;

// 柔和圓形雲瓣與微噪聲
float puff(vec2 p, vec2 c, vec2 r) {
  vec2 d = (p - c) / r;
  return smoothstep(1.0, 0.12, dot(d, d));
}

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float flip = vSeed > 0.5 ? 1.0 : -1.0;
  // 7 個重疊柔邊雲瓣組成厚實蓬鬆積雲輪廓（前景雲海與夕陽霞雲共用）
  float d = 0.0;
  d = max(d, puff(p, vec2(0.0, -0.04), vec2(0.60, 0.56)));
  d = max(d, puff(p, vec2(-0.48 * flip, -0.14), vec2(0.45, 0.42)));
  d = max(d, puff(p, vec2(0.50 * flip, -0.16), vec2(0.46, 0.40)));
  d = max(d, puff(p, vec2(-0.26 * flip, 0.24), vec2(0.42, 0.44)));
  d = max(d, puff(p, vec2(0.26 * flip, 0.20), vec2(0.38, 0.40)));
  d = max(d, puff(p, vec2(-0.68 * flip, -0.26), vec2(0.30, 0.28)));
  d = max(d, puff(p, vec2(0.68 * flip, -0.24), vec2(0.30, 0.28)));

  // 多頻蓬鬆雲絮邊緣，消除硬邊平板感
  float wisp = 0.08 * sin(p.x * 8.0 + vSeed * 15.0) * cos(p.y * 7.0)
             + 0.045 * cos(p.x * 16.0 - p.y * 12.0 + vSeed * 9.0);
  float alpha = smoothstep(0.06, 0.68, d + wisp) * smoothstep(-0.95, -0.32, p.y);
  if (alpha < 0.015) discard;

  vec3 viewDir = normalize(vCenterW - cameraPosition);
  float sunAlign = pow(max(dot(viewDir, normalize(uSunDir)), 0.0), 2.2);
  float topGrad = smoothstep(-0.55, 0.72, p.y);
  // 雲腹呈現粉紫色陰影、雲頂受夕陽染成暖粉金、外緣具銀金透光邊
  float rim = smoothstep(0.06, 0.42, alpha) * (1.0 - smoothstep(0.44, 0.92, alpha));
  vec3 underCol = mix(uColorLow * 1.05, vec3(0.42, 0.36, 0.68), 0.45);
  vec3 topCol = mix(uColorHigh, vec3(0.95, 0.74, 0.78), 0.32);
  vec3 base = mix(underCol, topCol, topGrad * 0.82 + 0.12);
  vec3 goldEdge = vec3(1.0, 0.84, 0.58) * (rim * (0.48 + 0.82 * sunAlign) + topGrad * sunAlign * 0.32);
  // 與 exposure 1.04 等亮補償（0.55），保持蓬鬆夕陽粉金＋紫藍雲腹而不泛白
  gl_FragColor = vec4((base + goldEdge) * 0.55, alpha * 0.84);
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
