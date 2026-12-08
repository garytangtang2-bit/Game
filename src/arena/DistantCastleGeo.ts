import { BoxGeometry, BufferAttribute, BufferGeometry, Color, ShaderMaterial, Vector3 } from 'three';

/**
 * 合併單組低模遠景古堡剪影（主方塔＋副塔＋雉堞城牆＋小拱橋），
 * 僅用 Box 拼出約 156 三角形，供 DistantIslands 以 1 個 InstancedMesh 繪製於所有遠景島頂。
 */
export function buildDistantCastleSilhouetteGeo(): BufferGeometry {
  // [cx, cy, cz, sx, sy, sz] 均為島頂標準化局部座標（半徑 1）
  const parts: readonly (readonly [number, number, number, number, number, number])[] = [
    // 中央高主塔與頂部四隅雉堞
    [0.0, 0.42, 0.0, 0.28, 0.84, 0.28],
    [-0.12, 0.88, -0.12, 0.07, 0.11, 0.07],
    [0.12, 0.88, -0.12, 0.07, 0.11, 0.07],
    [-0.12, 0.88, 0.12, 0.07, 0.11, 0.07],
    [0.12, 0.88, 0.12, 0.07, 0.11, 0.07],
    // 左側城牆走道與副塔
    [-0.36, 0.20, 0.06, 0.46, 0.36, 0.14],
    [-0.60, 0.34, 0.06, 0.22, 0.64, 0.22],
    [-0.60, 0.70, 0.06, 0.26, 0.09, 0.26],
    // 右側城牆與斷壁廢墟殘柱
    [0.36, 0.18, -0.05, 0.44, 0.32, 0.14],
    [0.58, 0.28, -0.05, 0.20, 0.54, 0.20],
    // 懸出島邊嘅遠景石橋剪影（兩墩＋橋面）
    [0.88, 0.08, 0.08, 0.52, 0.10, 0.14],
    [0.72, -0.08, 0.08, 0.11, 0.32, 0.14],
    [1.06, -0.10, 0.08, 0.11, 0.36, 0.14],
  ];

  const posList: number[] = [];
  const normList: number[] = [];
  const tmpBox = new BoxGeometry(1, 1, 1);
  const nonIdx = tmpBox.toNonIndexed();
  tmpBox.dispose();
  const basePos = nonIdx.getAttribute('position') as BufferAttribute;
  const baseNorm = nonIdx.getAttribute('normal') as BufferAttribute;

  for (const [cx, cy, cz, sx, sy, sz] of parts) {
    for (let i = 0; i < basePos.count; i++) {
      posList.push(
        basePos.getX(i) * sx + cx,
        basePos.getY(i) * sy + cy,
        basePos.getZ(i) * sz + cz,
      );
      normList.push(baseNorm.getX(i), baseNorm.getY(i), baseNorm.getZ(i));
    }
  }
  nonIdx.dispose();

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(posList), 3));
  geo.setAttribute('normal', new BufferAttribute(new Float32Array(normList), 3));
  return geo;
}

/** 建立帶夕陽暖金邊緣光與粉紫大氣透視的遠景古堡剪影材質 */
export function createDistantCastleMaterial(sunDir: Vector3): ShaderMaterial {
  return new ShaderMaterial({
    name: 'DistantCastleSilhouette',
    uniforms: {
      uBaseColor: { value: new Color('#76628e') },
      uSunDir: { value: sunDir.clone().normalize() },
      uSunRim: { value: new Color('#ffd199') },
      uFogColor: { value: new Color('#dfa2c8') },
      uFogDensity: { value: 0.0018 },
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
uniform vec3 uBaseColor;
uniform vec3 uSunDir;
uniform vec3 uSunRim;
uniform vec3 uFogColor;
uniform float uFogDensity;
varying vec3 vNormalW;
varying vec3 vWorldPos;
void main() {
  vec3 n = normalize(vNormalW);
  vec3 s = normalize(uSunDir);
  vec3 v = normalize(cameraPosition - vWorldPos);
  float ndl = max(dot(n, s), 0.0);
  float hemi = n.y * 0.5 + 0.5;
  vec3 lit = uBaseColor * (mix(vec3(0.26, 0.24, 0.56), vec3(0.86, 0.76, 0.92), hemi) * 0.56 + vec3(1.22, 0.80, 0.44) * ndl * 0.88);
  float rim = pow(1.0 - max(dot(n, v), 0.0), 2.4) * (0.36 + 0.72 * max(dot(v, -s), 0.0));
  // 配合 exposure 1.04 補償（0.56），遠景古堡保持冷紫陰影與暖金受光描邊而不發白
  vec3 col = (lit + uSunRim * rim * 0.65) * 0.56;
  float d = max(0.0, length(vWorldPos - cameraPosition) - 45.0);
  float fogF = 1.0 - exp(-uFogDensity * uFogDensity * d * d);
  col = mix(col, uFogColor * 0.64, clamp(fogF * 0.72, 0.0, 0.78));
  gl_FragColor = vec4(col, 1.0);
}`,
  });
}
