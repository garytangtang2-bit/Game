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
}

export function createSunsetSkyMaterial(sunDir: Vector3, sunColor: Color): ShaderMaterial {
  const uniforms: SunsetSkyUniforms = {
    uSunDir: { value: sunDir.clone().normalize() },
    uSunColor: { value: sunColor.clone() },
    uZenith: { value: new Color('#2c3a7c') },
    uUpperMid: { value: new Color('#9f73ba') },
    uLowerMid: { value: new Color('#f29486') },
    uHorizon: { value: new Color('#ffd98c') },
    uBelow: { value: new Color('#584475') },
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
varying vec3 vDir;

void main() {
  vec3 d = normalize(vDir);
  float h = clamp(d.y, -1.0, 1.0);
  float up = max(h, 0.0);

  // 四段夕陽漸層：地平線金黃 → 粉橙 → 淡紫 → 藍紫天頂
  vec3 sky = mix(uHorizon, uLowerMid, smoothstep(0.0, 0.14, up));
  sky = mix(sky, uUpperMid, smoothstep(0.11, 0.36, up));
  sky = mix(sky, uZenith, smoothstep(0.30, 0.82, up));
  // 地平線以下柔順融入粉紫雲海
  sky = mix(sky, uBelow, smoothstep(0.03, -0.24, h));

  // 太陽方向暖金大氣光暈與太陽圓盤（柔和不刺眼）
  float sunCos = max(dot(d, normalize(uSunDir)), 0.0);
  float horizonMask = smoothstep(-0.12, 0.06, h);
  vec3 warmGlow = mix(vec3(1.0, 0.72, 0.62), uSunColor, 0.65);
  vec3 glow = warmGlow * (pow(sunCos, 5.0) * 0.38 + pow(sunCos, 36.0) * 0.85) * horizonMask;
  float disc = smoothstep(0.9982, 0.9994, sunCos) * horizonMask;
  vec3 color = sky + glow + vec3(1.0, 0.93, 0.78) * disc * 2.4;

  gl_FragColor = vec4(color, 1.0);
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
