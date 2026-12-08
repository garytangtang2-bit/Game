import { BackSide, BoxGeometry, Color, Mesh, ShaderMaterial, Vector3 } from 'three';

/**
 * 程序化夕陽天空球（暖橙地平線 → 粉暮中段 → 紫藍天頂，配太陽圓盤與暖金散射）。
 * 不需下載任何 HDRI 貼圖，直接輸出線性 HDR 供後處理 Bloom 與 PMREM 環境光使用。
 */
export interface SunsetSkyUniforms {
  uSunDir: { value: Vector3 };
  uSunColor: { value: Color };
  uZenith: { value: Color };
  uMid: { value: Color };
  uHorizon: { value: Color };
  uBelow: { value: Color };
}

export function createSunsetSkyMaterial(sunDir: Vector3, sunColor: Color): ShaderMaterial {
  const uniforms: SunsetSkyUniforms = {
    uSunDir: { value: sunDir.clone().normalize() },
    uSunColor: { value: sunColor.clone() },
    uZenith: { value: new Color('#1b2254') },
    uMid: { value: new Color('#6e487a') },
    uHorizon: { value: new Color('#ff9252') },
    uBelow: { value: new Color('#3a2c54') },
  };
  return new ShaderMaterial({
    name: 'SunsetSky',
    uniforms: uniforms as unknown as Record<string, { value: unknown }>,
    vertexShader: /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  // 天空永遠跟隨相機並置於遠平面
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  gl_Position = vec4(p.xy, p.w * 0.99999, p.w);
}`,
    fragmentShader: /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uZenith;
uniform vec3 uMid;
uniform vec3 uHorizon;
uniform vec3 uBelow;
varying vec3 vDir;

void main() {
  vec3 d = normalize(vDir);
  float h = clamp(d.y, -1.0, 1.0);
  // 夕陽三段漸層：地平線暖橙 → 中空粉紫 → 天頂深紫藍
  vec3 sky = mix(uHorizon, uMid, smoothstep(0.0, 0.28, max(h, 0.0)));
  sky = mix(sky, uZenith, smoothstep(0.22, 0.78, max(h, 0.0)));
  // 地平線以下柔順融入雲海暗紫
  sky = mix(sky, uBelow, smoothstep(0.02, -0.22, h));

  // 太陽方向大氣散射輝光與太陽圓盤
  float sunCos = max(dot(d, normalize(uSunDir)), 0.0);
  float horizonMask = smoothstep(-0.15, 0.05, h);
  vec3 glow = uSunColor * (pow(sunCos, 6.0) * 0.65 + pow(sunCos, 48.0) * 1.4) * horizonMask;
  float disc = smoothstep(0.9985, 0.9996, sunCos) * horizonMask;
  vec3 color = sky + glow + uSunColor * disc * 3.5;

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
