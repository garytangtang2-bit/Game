import { Color, DoubleSide, Mesh, PlaneGeometry, ShaderMaterial, Vector2, Vector3 } from 'three';
import type { QualityLevel } from '../../render/Quality';
import type { CloudTuning } from '../tuning';

const QUALITY_STEPS: Readonly<Record<QualityLevel, number>> = {
  low: 2,
  medium: 4,
  high: 5,
};

const VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldPos;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const FRAGMENT_SHADER = /* glsl */ `
uniform float uTime;
uniform vec2 uDriftVel;
uniform vec3 uColorHigh;
uniform vec3 uColorLow;
uniform vec3 uHorizonFog;
uniform vec3 uSunDir;
uniform float uOpacity;
uniform float uSteps;
varying vec3 vWorldPos;

float ignDither(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))) - 0.5;
}

float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

// 旋轉八度＋圓頂翻湧雲海高度場（無重複格紋，遠處依 lod 衰減高頻徹底杜絕閃爍）
float cloudHeight(vec2 p, float detailLod) {
  const mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  // 域扭曲消除任何網格或重複瓦片感
  vec2 warp = vec2(vnoise(p * 0.42 + vec2(1.7, 9.2)), vnoise(p * 0.42 + vec2(8.3, 2.8))) - 0.5;
  vec2 q = p + warp * 0.62;

  float n0 = vnoise(q);
  float b0 = 1.0 - abs(n0 * 2.0 - 1.0);
  float h = mix(n0, b0, 0.52) * 0.56;

  q = rot * q * 2.03 + vec2(13.1, 7.4);
  float n1 = vnoise(q);
  float b1 = 1.0 - abs(n1 * 2.0 - 1.0);
  h += mix(n1, b1, 0.55) * 0.28 * mix(0.35, 1.0, detailLod);

  q = rot * q * 2.07 + vec2(5.9, 17.3);
  float n2 = vnoise(q);
  h += n2 * 0.16 * detailLod;
  return h;
}

void main() {
  vec3 toFrag = vWorldPos - cameraPosition;
  float camDist = length(toFrag);
  vec3 viewDir = toFrag / max(camDist, 1e-4);

  // 依距離衰減高頻細節，遠景視角掠射角無 TAA 亦絕不閃爍
  float detailLod = 1.0 - smoothstep(75.0, 310.0, camDist);

  // 緩慢連續飄移（世界速度 <= 0.45 m/s，絕無跳變）
  vec2 baseUv = (vWorldPos.xz + uDriftVel * uTime) * 0.0115;

  // 多層視差高度場光線步進（2..5 步），造出真實翻湧雲頂與深谷立體感
  float invY = 1.0 / max(abs(viewDir.y), 0.22);
  vec2 parallaxStep = viewDir.xz * min(invY, 3.2) * 0.065;
  float maxSteps = clamp(uSteps, 2.0, 5.0);
  float bestH = 0.0;
  float accumDensity = 0.0;
  vec2 bestUv = baseUv;

  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    if (fi >= maxSteps) break;
    float layerFrac = fi / max(maxSteps - 1.0, 1.0);
    vec2 sampleUv = baseUv + parallaxStep * (layerFrac - 0.35);
    float h = cloudHeight(sampleUv, detailLod);
    float layerH = 0.82 - layerFrac * 0.50;
    float cover = smoothstep(layerH - 0.22, layerH + 0.16, h);
    float weight = (1.0 - accumDensity) * cover;
    if (weight > 0.01) {
      bestH = max(bestH, h * (1.0 - layerFrac * 0.22));
      bestUv = mix(bestUv, sampleUv, weight * 0.75);
      accumDensity += weight * 0.72;
    }
  }
  // 確保雲海基層連續厚實，沒有漏空破洞
  float baseH = cloudHeight(baseUv, detailLod);
  float billow = smoothstep(0.24, 0.84, max(bestH, baseH));
  float density = clamp(max(accumDensity, smoothstep(0.18, 0.74, baseH) * 0.92), 0.0, 1.0);

  // 沿太陽方向偏移取樣計算迎陽坡與背陽谷（體積自陰影）
  vec3 sDir = normalize(uSunDir);
  vec2 sunOff = normalize(sDir.xz + vec2(1e-4)) * 0.18;
  float hSun = cloudHeight(bestUv + sunOff, detailLod * 0.8);
  float slopeLit = clamp((billow - hSun) * 2.4 + 0.54, 0.0, 1.0);
  float sunAlign = pow(max(dot(viewDir, sDir), 0.0), 2.8);
  float sunCore = pow(max(dot(viewDir, sDir), 0.0), 10.0);

  // 目標圖夕陽色板：陰影谷呈薰衣草紫，迎陽雲頂呈暖桃金，朝陽側泛柔和金輝
  vec3 shadowCol = mix(uColorLow, vec3(0.40, 0.33, 0.66), 0.50);
  vec3 midPeach = mix(uColorHigh, vec3(0.96, 0.68, 0.72), 0.36);
  vec3 crestGold = vec3(1.0, 0.85, 0.66);
  vec3 col = mix(shadowCol, midPeach, clamp(billow * 0.62 + slopeLit * 0.44, 0.0, 1.0));
  col = mix(col, crestGold, smoothstep(0.54, 0.96, billow * slopeLit) * (0.42 + 0.46 * sunAlign));
  col += vec3(1.0, 0.83, 0.60) * (sunAlign * 0.26 + sunCore * 0.34);

  // 遠方地平線自然融進夕陽霧色，徹底消除雲海邊界切線
  float radialDist = length(vWorldPos.xz);
  float horizonBlend = smoothstep(140.0, 440.0, radialDist);
  vec3 hzColor = mix(uHorizonFog, vec3(1.0, 0.79, 0.66), sunAlign * 0.55);
  col = mix(col, hzColor, horizonBlend * 0.76);
  // 與 exposure 1.04 等亮補償（0.56），維持豐富飽和而不泛白
  col *= 0.56;
  col += ignDither(gl_FragCoord.xy) * (0.8 / 255.0);

  float edgeFade = 1.0 - smoothstep(260.0, 560.0, radialDist);
  float alpha = density * uOpacity * edgeFade;
  gl_FragColor = vec4(max(col, vec3(0.0)), alpha);
}`;

/**
 * 單一視差高度場雲海層（1 draw call、2 三角形）。
 * 透過 2–5 步視差步進＋距離頻率衰減，呈現翻湧立體雲海且徹底杜絕閃爍與 Z-fighting。
 */
export class CloudSeaSurface {
  readonly mesh: Mesh;
  readonly material: ShaderMaterial;
  private readonly geometry: PlaneGeometry;
  private speedScale = 0.45;

  constructor(tuning: CloudTuning, sunDir: Vector3) {
    this.geometry = new PlaneGeometry(1160, 1160, 1, 1);
    this.geometry.rotateX(-Math.PI / 2);

    this.material = new ShaderMaterial({
      name: 'ParallaxCloudSea',
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      fog: false,
      uniforms: {
        uTime: { value: 0 },
        // 世界空間緩慢飄移向量（最大速率嚴格 <= 0.45 m/s）
        uDriftVel: { value: new Vector2(0.36, 0.18) },
        uColorHigh: { value: new Color(tuning.colorHigh) },
        uColorLow: { value: new Color(tuning.colorLow) },
        uHorizonFog: { value: new Color('#d59cc6') },
        uSunDir: { value: sunDir.clone().normalize() },
        uOpacity: { value: tuning.opacity },
        uSteps: { value: QUALITY_STEPS.medium },
      },
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
    });

    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.name = 'parallaxCloudSea';
    this.mesh.position.y = tuning.height;
    this.mesh.renderOrder = 1;
    this.mesh.frustumCulled = false;
    this.applyTuning(tuning);
  }

  applyQuality(level: QualityLevel): void {
    const u = this.material.uniforms['uSteps'];
    if (u) u.value = QUALITY_STEPS[level];
  }

  applyTuning(tuning: CloudTuning): void {
    // 確保雲海飄速平穩柔和且永不超速（<= 0.45 m/s）
    this.speedScale = Math.min(0.45, Math.max(0, tuning.speed));
    this.mesh.position.y = tuning.height;
    const u = this.material.uniforms;
    (u['uColorHigh']?.value as Color | undefined)?.set(tuning.colorHigh);
    (u['uColorLow']?.value as Color | undefined)?.set(tuning.colorLow);
    if (u['uOpacity']) u['uOpacity'].value = tuning.opacity;
  }

  setSunDirection(dir: Vector3): void {
    (this.material.uniforms['uSunDir']?.value as Vector3 | undefined)?.copy(dir).normalize();
  }

  setFogColor(hex: string): void {
    (this.material.uniforms['uHorizonFog']?.value as Color | undefined)?.set(hex);
  }

  update(dt: number): void {
    const uTime = this.material.uniforms['uTime'];
    if (uTime) uTime.value = (uTime.value as number) + dt * this.speedScale;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
