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
}

export function createSunsetSkyMaterial(sunDir: Vector3, sunColor: Color): ShaderMaterial {
  const uniforms: SunsetSkyUniforms = {
    uSunDir: { value: sunDir.clone().normalize() },
    uSunColor: { value: sunColor.clone() },
    // 對照目標圖四段夕陽層次：地平線暖金黃 → 粉紅 → 夢幻紫 → 高空淡藍
    uZenith: { value: new Color('#4b6fc2') },
    uUpperMid: { value: new Color('#9e6bc4') },
    uLowerMid: { value: new Color('#f68ba6') },
    uHorizon: { value: new Color('#ffe499') },
    uBelow: { value: new Color('#7b5b9e') },
    uDarken: { value: 0.0 },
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
varying vec3 vDir;

void main() {
  vec3 d = normalize(vDir);
  float h = clamp(d.y, -1.0, 1.0);
  float up = max(h, 0.0);

  // 四段夕陽漸層：地平線金黃 → 粉桃 → 夢幻紫 → 淡藍天頂
  vec3 sky = mix(uHorizon, uLowerMid, smoothstep(0.0, 0.14, up));
  sky = mix(sky, uUpperMid, smoothstep(0.11, 0.36, up));
  sky = mix(sky, uZenith, smoothstep(0.32, 0.78, up));
  sky = mix(sky, uBelow, smoothstep(0.04, -0.26, h));

  // 太陽方向大氣散射光暈、放射光束與明亮太陽圓盤
  vec3 sDir = normalize(uSunDir);
  float sunCos = max(dot(d, sDir), 0.0);
  float horizonMask = smoothstep(-0.14, 0.05, h);
  vec3 warmGlow = mix(vec3(1.0, 0.68, 0.72), uSunColor, 0.62);
  // 寬域粉金夕陽霞光＋中域暖金光暈＋近太陽強光環
  vec3 glow = warmGlow * (
    pow(sunCos, 3.0) * 0.42 +
    pow(sunCos, 16.0) * 0.68 +
    pow(sunCos, 72.0) * 1.15
  ) * horizonMask;
  // 太陽方向柔和雲隙放射光束（輕量角向波紋，營造體積光感）
  vec3 sRight = normalize(cross(vec3(0.0, 1.0, 0.0), sDir));
  vec3 sUp = cross(sDir, sRight);
  float ang = atan(dot(d, sUp), dot(d, sRight));
  float rays = 0.5 + 0.5 * sin(ang * 7.0 + 0.6) * cos(ang * 13.0 - 0.9);
  vec3 rayCol = vec3(1.0, 0.86, 0.68) * pow(sunCos, 6.0) * (0.14 + 0.22 * rays) * horizonMask;

  float disc = smoothstep(0.9965, 0.9990, sunCos) * horizonMask;
  float discCore = smoothstep(0.9988, 0.9996, sunCos) * horizonMask;
  // 維持夕陽金粉紫天空色調且與 exposure 1.04 等亮補償（0.58），避免過曝
  vec3 color = sky * 0.58 + (glow + rayCol) * 0.44
    + vec3(1.0, 0.88, 0.64) * disc * 1.10
    + vec3(1.0, 0.98, 0.90) * discCore * 1.38;
  // 雷龍出手瞬間明顯壓暗天空並染上濃烈深紫雷暴色調（配合全畫面亮度降 30–40%）
  vec3 stormZenith = vec3(0.06, 0.018, 0.17);
  vec3 stormHorizon = vec3(0.16, 0.055, 0.30);
  vec3 stormTint = mix(stormHorizon, stormZenith, smoothstep(0.0, 0.55, up));
  float dk = clamp(uDarken, 0.0, 1.0);
  color = mix(color, color * 0.16 + stormTint * 0.62, dk);

  gl_FragColor = vec4(color, 1.0);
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
