import { BackSide, BoxGeometry, Color, Mesh, ShaderMaterial, Vector3 } from 'three';

/**
 * 程序化夕陽天空球：
 * 地平線金黃 → 粉橙 → 淡紫 → 藍紫天頂，配柔和太陽圓盤與暖粉金散射。
 */
export interface SunsetSkyUniforms {
  uSunDir: { value: Vector3 };
  uSunColor: { value: Color };
  uZenith: { value: Color };
  uUpperMid: { value: Color };
  uLowerMid: { value: Color };
  uHorizon: { value: Color };
  uBelow: { value: Color };
  /** 技能（如雷龍）施放時短暫壓暗天空（0..1） */
  uDarken: { value: number };
  /** 大招「星劍焚界」天地變色權重（0..1） */
  uUltWeight: { value: number };
  /** 大招真實時間（秒），驅動天頂旋轉雲渦與電光閃爍 */
  uUltTime: { value: number };
  /** 主角上空渦流中心世界座標 */
  uUltCenter: { value: Vector3 };
}

export function createSunsetSkyMaterial(sunDir: Vector3, sunColor: Color): ShaderMaterial {
  const uniforms: SunsetSkyUniforms = {
    uSunDir: { value: sunDir.clone().normalize() },
    uSunColor: { value: sunColor.clone() },
    // 對照目標圖四段夕陽層次：地平線暖金黃 → 粉桃 → 夢幻薰衣草紫 → 高空藍紫，地平線下深冷紫藍銜接雲海
    uZenith: { value: new Color('#4668be') },
    uUpperMid: { value: new Color('#9462be') },
    uLowerMid: { value: new Color('#f2859f') },
    uHorizon: { value: new Color('#ffe092') },
    uBelow: { value: new Color('#4e3b7a') },
    uDarken: { value: 0.0 },
    uUltWeight: { value: 0.0 },
    uUltTime: { value: 0.0 },
    uUltCenter: { value: new Vector3(0, 0, 0) },
  };
  return new ShaderMaterial({
    name: 'SunsetSky',
    uniforms: uniforms as unknown as Record<string, { value: unknown }>,
    vertexShader: /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  gl_Position = vec4(p.xy, p.w * 0.99999, p.w);
}`,
    fragmentShader: /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uZenith;
uniform vec3 uUpperMid;
uniform vec3 uLowerMid;
uniform vec3 uHorizon;
uniform vec3 uBelow;
uniform float uDarken;
uniform float uUltWeight;
uniform float uUltTime;
uniform vec3 uUltCenter;
varying vec3 vDir;

// 三角波＋螢幕空間交錯梯度噪聲，消除 8-bit 天空漸層色帶（banding）
float ignDither(vec2 fragCoord) {
  vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
  return fract(magic.z * fract(dot(fragCoord, magic.xy))) - 0.5;
}

float skyHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float skyNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(skyHash(i), skyHash(i + vec2(1.0, 0.0)), u.x),
    mix(skyHash(i + vec2(0.0, 1.0)), skyHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

// 旋轉八度 FBM，避免高空卷雲出現軸向重複格紋
float skyFbm(vec2 p) {
  const mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  float v = 0.0;
  float a = 0.50;
  for (int i = 0; i < 4; i++) {
    v += a * skyNoise(p);
    p = rot * p * 2.06 + vec2(11.3, 7.7);
    a *= 0.50;
  }
  return v;
}

void main() {
  vec3 d = normalize(vDir);
  float h = clamp(d.y, -1.0, 1.0);
  float up = max(h, 0.0);

  // 四段夕陽漸層：地平線暖金 → 粉桃 → 夢幻薰衣草紫 → 深藍紫天頂
  vec3 sky = mix(uHorizon, uLowerMid, smoothstep(0.0, 0.15, up));
  sky = mix(sky, uUpperMid, smoothstep(0.11, 0.38, up));
  sky = mix(sky, uZenith, smoothstep(0.32, 0.82, up));
  sky = mix(sky, uBelow, smoothstep(0.04, -0.26, h));

  // 太陽方向大氣散射、柔和大光暈與明亮太陽圓盤
  vec3 sDir = normalize(uSunDir);
  float sunCos = max(dot(d, sDir), 0.0);
  float horizonMask = smoothstep(-0.14, 0.05, h);
  vec3 warmGlow = mix(vec3(1.0, 0.68, 0.74), uSunColor, 0.64);
  vec3 halo = warmGlow * (
    pow(sunCos, 2.6) * 0.36 +
    pow(sunCos, 10.0) * 0.52 +
    pow(sunCos, 42.0) * 0.92 +
    pow(sunCos, 160.0) * 1.10
  ) * horizonMask;

  // 輕量角向微光束（低對比避免生硬放射條紋）
  vec3 sRight = normalize(cross(vec3(0.0, 1.0, 0.0), sDir));
  vec3 sUp = cross(sDir, sRight);
  float ang = atan(dot(d, sUp), dot(d, sRight));
  float rays = 0.5 + 0.5 * sin(ang * 5.0 + 0.5) * cos(ang * 9.0 - 0.8);
  vec3 rayCol = vec3(1.0, 0.86, 0.66) * pow(sunCos, 5.5) * (0.10 + 0.14 * rays) * horizonMask;

  // 高空細膩夕陽卷雲／薄層雲（於曲面穹頂投影，與 3D 實體積雲共用夕陽薰衣草／杏金色階）
  float wispFade = smoothstep(0.03, 0.17, up) * (1.0 - smoothstep(0.60, 0.94, up));
  vec2 domeUv = d.xz / (up + 0.22);
  vec2 stretchUv = vec2(domeUv.x * 1.38 + domeUv.y * 0.34, domeUv.y * 2.28 - domeUv.x * 0.24);
  float warp = skyFbm(stretchUv * 0.85 + vec2(3.2, -1.7));
  float wisps = skyFbm(stretchUv * 1.55 + vec2(warp * 1.15, -warp * 0.65));
  float fine = skyFbm(stretchUv * 3.10 + vec2(-warp * 0.7, warp * 0.9));
  float wispField = wisps * 0.74 + fine * 0.26;
  // 柔和分層卷雲輪廓：外薄霧層 ＋ 較紮實的核心雲絲，呼應 3D 實體雲的風格化色階
  float wispMask = smoothstep(0.45, 0.78, wispField) * wispFade;
  float wispCore = smoothstep(0.58, 0.74, wispField) * wispFade;
  // 卷雲受夕陽由下方映照：背陽側深薰衣草紫、中段暖粉桃、向陽邊緣暖桃金，與 3D 實體積雲共用夕陽色階
  vec3 wispShadow = mix(vec3(0.36, 0.27, 0.64), vec3(0.74, 0.45, 0.68), smoothstep(0.06, 0.38, up));
  vec3 wispMid = mix(vec3(0.94, 0.58, 0.66), vec3(1.0, 0.76, 0.60), pow(sunCos, 1.5));
  vec3 wispLit = mix(vec3(1.0, 0.80, 0.58), vec3(1.0, 0.92, 0.70), pow(sunCos, 2.0));
  float wispSun = clamp(0.18 + 0.72 * pow(sunCos, 1.6) + (1.0 - fine) * 0.26, 0.0, 1.0);
  vec3 wispCol = mix(wispShadow, wispMid, smoothstep(0.26, 0.56, wispSun));
  wispCol = mix(wispCol, wispLit, smoothstep(0.56, 0.86, wispSun) * (0.55 + 0.45 * wispCore));

  float disc = smoothstep(0.9964, 0.9990, sunCos) * horizonMask;
  float discCore = smoothstep(0.9988, 0.9996, sunCos) * horizonMask;
  // 柔和壓縮大範圍散射防過曝（1 - exp(-x)），保持太陽圓盤清晰與夕陽層次飽和
  vec3 baseSky = mix(sky, wispCol, clamp(wispMask * 0.62 + wispCore * 0.14, 0.0, 0.82));
  vec3 compressedHalo = (vec3(1.0) - exp(-(halo + rayCol) * 0.82)) * 0.56;
  vec3 color = baseSky * 0.58 + compressedHalo
    + vec3(1.0, 0.88, 0.64) * disc * 1.06
    + vec3(1.0, 0.98, 0.90) * discCore * 1.34;

  // 雷龍施放時壓暗天空並染上深紫雷暴氛圍
  vec3 stormZenith = vec3(0.06, 0.018, 0.17);
  vec3 stormHorizon = vec3(0.16, 0.055, 0.30);
  vec3 stormTint = mix(stormHorizon, stormZenith, smoothstep(0.0, 0.55, up));
  float dk = clamp(uDarken, 0.0, 1.0);
  color = mix(color, color * 0.16 + stormTint * 0.62, dk);

  // 大招「星劍焚界」天地變色：夕陽轉暗紫紅、天頂近黑、主角上空旋轉雲渦向內捲動＋電光裂隙
  float uw = clamp(uUltWeight, 0.0, 1.0);
  if (uw > 0.001) {
    vec3 ultBelow = vec3(0.025, 0.008, 0.055);
    vec3 ultHorizon = vec3(0.28, 0.052, 0.155);
    vec3 ultMid = vec3(0.145, 0.026, 0.145);
    vec3 ultZenith = vec3(0.014, 0.007, 0.028);
    vec3 ultSky = mix(ultHorizon, ultMid, smoothstep(0.0, 0.24, up));
    ultSky = mix(ultSky, ultZenith, smoothstep(0.20, 0.74, up));
    ultSky = mix(ultSky, ultBelow, smoothstep(0.03, -0.24, h));

    // 日蝕感暗化太陽圓盤與冷紅紫殘暈
    vec3 eclipseHalo = vec3(0.42, 0.10, 0.24) * pow(sunCos, 6.0) * 0.42 * horizonMask;
    vec3 eclipseRing = vec3(0.82, 0.26, 0.34) * (disc - discCore * 0.75) * 0.55;

    // 以主角上空為中心的穹頂旋轉雲渦（雲向內捲）
    vec3 zenithAxis = normalize(vec3((uUltCenter.x - cameraPosition.x) * 0.0045, 1.0, (uUltCenter.z - cameraPosition.z) * 0.0045));
    vec3 vRight = normalize(cross(vec3(0.0, 0.0, 1.0), zenithAxis));
    vec3 vFwd = cross(zenithAxis, vRight);
    float vUp = max(dot(d, zenithAxis), 0.02);
    vec2 vPlane = vec2(dot(d, vRight), dot(d, vFwd)) / (vUp + 0.22);
    float vr = length(vPlane);
    float vang = atan(vPlane.y, vPlane.x);
    // 旋臂角向扭轉＋向內吸入流動
    float swirlAngle = vang + 3.2 / (vr + 0.42) - uUltTime * 0.62;
    vec2 swirlUv = vec2(cos(swirlAngle), sin(swirlAngle)) * (vr * 1.45 + 0.15) - normalize(vPlane + vec2(1e-4)) * (uUltTime * 0.28);
    float vortexA = skyFbm(swirlUv * 1.65 + vec2(2.4, -1.3));
    float vortexB = skyFbm(swirlUv * 3.10 + vec2(-vortexA * 1.2, vortexA * 0.85));
    float armBand = smoothstep(0.36, 0.76, vortexA * 0.66 + vortexB * 0.34);
    float eyeOpen = smoothstep(0.12, 0.52, vr) * (1.0 - smoothstep(1.95, 3.80, vr)) * smoothstep(0.04, 0.22, up);
    float eyeGlow = exp(-vr * vr * 5.8) * smoothstep(0.18, 0.55, up);
    vec3 vortexCloudCol = mix(vec3(0.10, 0.025, 0.13), vec3(0.46, 0.10, 0.24), armBand);
    vortexCloudCol = mix(vortexCloudCol, vec3(0.74, 0.28, 0.36), smoothstep(0.62, 0.88, vortexB) * 0.48);

    // 雲渦隙縫偶發紫紅電光閃爍
    float flashCell = floor(uUltTime * 5.5);
    float flashSeed = skyHash(vec2(flashCell, floor(vang * 2.5)));
    float flashPulse = smoothstep(0.84, 0.99, flashSeed) * pow(1.0 - fract(uUltTime * 5.5), 2.2);
    float crackMask = smoothstep(0.64, 0.80, vortexB) * (1.0 - armBand * 0.55) * eyeOpen;
    vec3 skyLightning = vec3(0.95, 0.55, 1.0) * crackMask * flashPulse * 1.25;

    vec3 ultCol = mix(ultSky, vortexCloudCol, armBand * eyeOpen * 0.82)
      + eclipseHalo + eclipseRing
      + vec3(0.78, 0.28, 0.52) * eyeGlow * (0.45 + 0.25 * sin(uUltTime * 4.0))
      + skyLightning;
    color = mix(color, ultCol, uw);
  }

  // 微量抖動消除漸層色帶
  color += ignDither(gl_FragCoord.xy) * (1.2 / 255.0);
  gl_FragColor = vec4(max(color, vec3(0.0)), 1.0);
}`,
    side: BackSide,
    depthWrite: false,
    fog: false,
  });
}

/**
 * 建立專供 PMREM 環境光烘焙的冷紫平衡夕陽天空球：
 * 壓抑過曝暖紅太陽與下半球紅偏，改為清澈藍紫反彈與柔和粉紫天頂，
 * 讓背光面與陰影獲得乾淨藍紫環境光（B >= R），同時不改動視覺天空外觀。
 */
export function createSunsetEnvMaterial(keyLightDir: Vector3): ShaderMaterial {
  return new ShaderMaterial({
    name: 'SunsetEnvIBL',
    uniforms: {
      uSunDir: { value: keyLightDir.clone().normalize() },
      // 冷藍紫天空球烘焙環境光：確保暖磚背光面與陰影維持乾淨冷紫（B >= R）
      uZenith: { value: new Color('#4454c4') },
      uMid: { value: new Color('#645ec2') },
      uHorizon: { value: new Color('#7872bc') },
      uBelow: { value: new Color('#26327c') },
    },
    vertexShader: /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  gl_Position = vec4(p.xy, p.w * 0.99999, p.w);
}`,
    fragmentShader: /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uZenith;
uniform vec3 uMid;
uniform vec3 uHorizon;
uniform vec3 uBelow;
uniform float uDarken;
uniform float uUltWeight;
uniform float uUltTime;
uniform vec3 uUltCenter;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float h = clamp(d.y, -1.0, 1.0);
  float up = max(h, 0.0);
  vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.25, up));
  col = mix(col, uZenith, smoothstep(0.25, 0.78, up));
  col = mix(col, uBelow, smoothstep(0.06, -0.25, h));
  // 僅在朝太陽側加入溫和暖金，整體壓低泛白讓方向光主導受光面
  float sunCos = max(dot(d, normalize(uSunDir)), 0.0);
  col += vec3(0.38, 0.24, 0.07) * pow(sunCos, 5.0) * smoothstep(-0.1, 0.15, h);
  gl_FragColor = vec4(col * 0.78, 1.0);
}`,
    side: BackSide,
    depthWrite: false,
    fog: false,
  });
}

/** 建立程序化天空網格（不裁剪、最後繪製以利用深度剔除） */
export function createSunsetSkyMesh(material: ShaderMaterial): Mesh {
  const mesh = new Mesh(new BoxGeometry(2, 2, 2), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1000;
  mesh.name = 'sunsetSky';
  return mesh;
}
