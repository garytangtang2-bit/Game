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
    // 對照目標圖四段夕陽層次：地平線暖金黃 → 粉紅 → 夢幻紫 → 高空淡藍
    uZenith: { value: new Color('#4b6fc2') },
    uUpperMid: { value: new Color('#9e6bc4') },
    uLowerMid: { value: new Color('#f68ba6') },
    uHorizon: { value: new Color('#ffe499') },
    uBelow: { value: new Color('#7b5b9e') },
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
  vec3 color = sky + glow + rayCol
    + vec3(1.0, 0.88, 0.64) * disc * 1.85
    + vec3(1.0, 0.98, 0.90) * discCore * 2.2;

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
