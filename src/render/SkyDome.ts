import {
  BackSide, BoxGeometry, ClampToEdgeWrapping, Color, LinearFilter, Mesh, NoColorSpace, RepeatWrapping, ShaderMaterial,
  type Texture,
} from 'three';

/**
 * 背景天空：把烘焙好的 HDRI（Reinhard 壓縮 + gamma 存成 JPG）還原成線性 HDR 顯示。
 *
 * 影像編碼（tools/assets/build-textures.mjs）：t = (s / (1 + s))^(1/γ)，s = c · exposure
 * 還原：y = t^γ，c = y / (1 − y) / exposure
 *
 * 方位：遊戲約定方位角 az = atan2(x, z)（0 = +Z，90° = +X）。
 * three.js 等距柱狀投影的 u 隨 atan2(z, x) 增加，與 az 反向，因此
 *   u = sunU − (az − sunAz) / 2π
 * 讓影像中的太陽正好落在平行光的方位上。仰角只保存 minEl～90°，地平線以下淡入地面色。
 */
export interface SkyParams {
  texture: Texture;
  sunU: number;
  /** 平行光的方位角（弧度） */
  sunAzimuth: number;
  minElevationDeg: number;
  exposure: number;
  gamma: number;
  /** 天空亮度倍率（HDRI 的絕對亮度沒有意義，需與場景光照對齊） */
  intensity: number;
  /** 地平線以下的顏色（環境光用：地面反射；背景用：遠方霧氣） */
  below: Color;
  /** 地平線以下是否完全取代為 below（環境光模式） */
  belowOnly: boolean;
}

export function createSkyMaterial(p: SkyParams): ShaderMaterial {
  const tex = p.texture;
  tex.colorSpace = NoColorSpace; // 自訂編碼，於 shader 內解碼
  tex.wrapS = RepeatWrapping;
  tex.wrapT = ClampToEdgeWrapping;
  // 背景天空在螢幕上永遠是放大取樣，不需要 mipmap；也避免 u 接縫處 mip 選錯產生細線
  tex.generateMipmaps = false;
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.needsUpdate = true;
  return new ShaderMaterial({
    name: 'SkyDome',
    uniforms: {
      tSky: { value: tex },
      uSunU: { value: p.sunU },
      uSunAz: { value: p.sunAzimuth },
      uMinEl: { value: p.minElevationDeg },
      uExposure: { value: p.exposure },
      uGamma: { value: p.gamma },
      uIntensity: { value: p.intensity },
      uBelow: { value: p.below.clone() },
      uBelowOnly: { value: p.belowOnly ? 1 : 0 },
    },
    vertexShader: /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  // 只取視圖旋轉：天空永遠跟著相機，並放在遠平面（深度 ≈ 1）
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  gl_Position = vec4(p.xy, p.w * 0.99999, p.w);
}`,
    fragmentShader: /* glsl */ `
uniform sampler2D tSky;
uniform float uSunU;
uniform float uSunAz;
uniform float uMinEl;
uniform float uExposure;
uniform float uGamma;
uniform float uIntensity;
uniform vec3 uBelow;
uniform float uBelowOnly;
varying vec3 vDir;

vec3 skyAt(float az, float elDeg) {
  float u = fract(uSunU - (az - uSunAz) / 6.28318530718);
  float v = clamp((elDeg - uMinEl) / (90.0 - uMinEl), 0.0005, 0.9995);
  vec3 t = texture2D(tSky, vec2(u, v)).rgb;
  vec3 y = pow(t, vec3(uGamma));
  return y / max(1.0 - y, vec3(1.0 / 255.0)) / uExposure;
}

void main() {
  vec3 d = normalize(vDir);
  float elDeg = degrees(asin(clamp(d.y, -1.0, 1.0)));
  float az = atan(d.x, d.z);
  vec3 c = skyAt(az, max(elDeg, 0.3)) * uIntensity;
  // 地平線以下：環境光模式直接換成地面反射色；背景模式淡入遠方霧色
  float below = uBelowOnly > 0.5 ? step(elDeg, 0.0) : smoothstep(0.0, -6.0, elDeg);
  c = mix(c, uBelow, below);
  gl_FragColor = vec4(c, 1.0);
}`,
    side: BackSide,
    depthWrite: false,
    fog: false,
  });
}

/** 天空盒網格：不做視錐裁切、最後繪製（被前景擋住的像素直接被深度測試剔除） */
export function createSkyMesh(material: ShaderMaterial): Mesh {
  const mesh = new Mesh(new BoxGeometry(2, 2, 2), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1000;
  mesh.name = 'sky';
  return mesh;
}
