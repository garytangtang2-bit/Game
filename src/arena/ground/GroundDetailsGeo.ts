import { BufferAttribute, BufferGeometry, DodecahedronGeometry, DoubleSide, MeshStandardMaterial } from 'three';

interface GeoAcc {
  pos: number[];
  uv: number[];
  col: number[];
  idx: number[];
}

function finishGeo(acc: GeoAcc): BufferGeometry {
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(acc.pos), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(acc.uv), 2));
  geo.setAttribute('color', new BufferAttribute(new Float32Array(acc.col), 3));
  geo.setIndex(acc.idx);
  geo.computeVertexNormals();
  return geo;
}

/** 單簇花叢模型局部最高高度（公尺），配合實例縮放確保全場花叢 ≤ 0.40 m */
export const FLOWER_CLUSTER_MAX_HEIGHT = 0.24;

/**
 * 參考 00GameDevs `objects/plants/flower-clump.js` 多部件合併：
 * 建立 3 朵小花組成的花叢（綠莖葉 + 5 瓣花冠 + 暖黃花心，總高 ≤ 0.24 m）；
 * uv.x = 1 表示花瓣（套用 instanceColor 呈現粉／白／黃／淡紫），uv.x = 0 保留頂點原色，uv.y 控制風擺幅度。
 */
export function buildFlowerClusterGeo(): BufferGeometry {
  const acc: GeoAcc = { pos: [], uv: [], col: [], idx: [] };
  const offsets: readonly [number, number, number][] = [[0, 0.215, 0], [0.11, 0.175, 0.08], [-0.10, 0.19, -0.07]];

  for (let f = 0; f < offsets.length; f++) {
    const [ox, h, oz] = offsets[f]!;
    // 1) 交叉細莖（提亮草綠，避免草叢間變黑）
    for (let k = 0; k < 2; k++) {
      const a = f * 1.9 + k * 1.57;
      const sx = Math.cos(a) * 0.014;
      const sz = Math.sin(a) * 0.014;
      const v0 = acc.pos.length / 3;
      acc.pos.push(ox - sx, 0, oz - sz, ox + sx, 0, oz + sz, ox + sx * 0.7, h, oz + sz * 0.7, ox - sx * 0.7, h, oz - sz * 0.7);
      acc.uv.push(0, 0, 0, 0, 0, 1, 0, 1);
      acc.col.push(0.42, 0.66, 0.22, 0.42, 0.66, 0.22, 0.56, 0.80, 0.28, 0.56, 0.80, 0.28);
      acc.idx.push(v0, v0 + 1, v0 + 2, v0, v0 + 2, v0 + 3);
    }
    // 2) 5 片微仰星形花瓣（uv.x = 1 接受實例花色）
    const centerV = acc.pos.length / 3;
    acc.pos.push(ox, h + 0.014, oz);
    acc.uv.push(0, 1);
    acc.col.push(1.0, 0.86, 0.28); // 暖黃花心
    const petals = 5;
    for (let p = 0; p < petals; p++) {
      const a0 = f * 0.7 + (p / petals) * Math.PI * 2;
      const aL = a0 - 0.36;
      const aR = a0 + 0.36;
      const tipR = 0.076;
      const midR = 0.038;
      const pv = acc.pos.length / 3;
      acc.pos.push(
        ox + Math.cos(aL) * midR, h + 0.008, oz + Math.sin(aL) * midR,
        ox + Math.cos(a0) * tipR, h + 0.025, oz + Math.sin(a0) * tipR,
        ox + Math.cos(aR) * midR, h + 0.008, oz + Math.sin(aR) * midR,
      );
      acc.uv.push(1, 1, 1, 1, 1, 1);
      acc.col.push(0.96, 0.96, 0.96, 1.08, 1.08, 1.08, 0.96, 0.96, 0.96);
      acc.idx.push(centerV, pv, pv + 1, centerV, pv + 1, pv + 2);
    }
  }
  const geo = finishGeo(acc);
  // 將法線朝上微調，避免花瓣背面或細莖在低角度光線下變暗
  const nAttr = geo.getAttribute('normal');
  for (let i = 0; i < nAttr.count; i++) {
    const nx = nAttr.getX(i) * 0.35;
    const ny = Math.max(0.65, Math.abs(nAttr.getY(i)) * 0.65 + 0.55);
    const nz = nAttr.getZ(i) * 0.35;
    const len = Math.hypot(nx, ny, nz) || 1;
    nAttr.setXYZ(i, nx / len, ny / len, nz / len);
  }
  nAttr.needsUpdate = true;
  return geo;
}

/** 參考 00GameDevs `objects/nature/angular-rock.js`：不規則削角碎石幾何（扁平稜角＋頂點明暗） */
export function buildPebbleGeo(): BufferGeometry {
  const geo = new DodecahedronGeometry(0.14, 0);
  const pos = geo.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const n = 0.82 + 0.32 * Math.abs(Math.sin(x * 17.3 + z * 11.7 + y * 9.1));
    x *= n * 1.18;
    y *= n * 0.56;
    z *= n * 0.96;
    pos.setXYZ(i, x, y, z);
    const shade = 0.78 + Math.max(0, y / 0.12) * 0.28;
    col[i * 3] = shade;
    col[i * 3 + 1] = shade * 0.99;
    col[i * 3 + 2] = shade * 1.02;
  }
  geo.setAttribute('color', new BufferAttribute(col, 3));
  geo.computeVertexNormals();
  return geo;
}

/** 建立 3 片微捲菱形落葉組成的落葉簇（uv.x=1 吃實例秋葉色，uv.y 控制微風掀動） */
export function buildFallenLeavesGeo(): BufferGeometry {
  const acc: GeoAcc = { pos: [], uv: [], col: [], idx: [] };
  const specs: readonly [number, number, number, number][] = [
    [0, 0, 0.2, 0.14], [0.15, 0.08, 1.9, 0.12], [-0.13, -0.09, 3.8, 0.13],
  ];
  for (const [ox, oz, yaw, len] of specs) {
    const cx = Math.cos(yaw), sz = Math.sin(yaw);
    const sx = -sz, cz = cx;
    const w = len * 0.48;
    const v0 = acc.pos.length / 3;
    acc.pos.push(
      ox - cx * len * 0.5, 0.015, oz - sz * len * 0.5,
      ox + sx * w, 0.036, oz + cz * w,
      ox + cx * len * 0.65, 0.045, oz + sz * len * 0.65,
      ox - sx * w, 0.032, oz - cz * w,
    );
    acc.uv.push(1, 0.1, 1, 0.5, 1, 0.95, 1, 0.5);
    acc.col.push(0.86, 0.84, 0.82, 1.0, 0.98, 0.94, 1.08, 1.04, 0.96, 0.94, 0.92, 0.88);
    acc.idx.push(v0, v0 + 1, v0 + 2, v0, v0 + 2, v0 + 3);
  }
  return finishGeo(acc);
}

/** 建立 2 朵大小錯落的林間細蘑菇（奶白菌柄 uv.x=0 + 傘蓋圓頂 uv.x=1 吃實例色） */
export function buildMushroomClusterGeo(): BufferGeometry {
  const acc: GeoAcc = { pos: [], uv: [], col: [], idx: [] };
  const specs: readonly [number, number, number, number][] = [[0, 0, 0.15, 0.085], [0.09, 0.05, 0.10, 0.06]];
  const segs = 6;
  for (const [ox, oz, h, capR] of specs) {
    const stemR = capR * 0.34;
    const sBase = acc.pos.length / 3;
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      acc.pos.push(ox + ca * stemR, 0, oz + sa * stemR, ox + ca * stemR * 0.78, h, oz + sa * stemR * 0.78);
      acc.uv.push(0, 0, 0, 0.85);
      acc.col.push(0.84, 0.80, 0.72, 0.96, 0.93, 0.86);
    }
    for (let i = 0; i < segs; i++) {
      const a = sBase + i * 2;
      const b = sBase + ((i + 1) % segs) * 2;
      acc.idx.push(a, b, b + 1, a, b + 1, a + 1);
    }
    const topV = acc.pos.length / 3;
    acc.pos.push(ox, h + capR * 0.62, oz);
    acc.uv.push(1, 1);
    acc.col.push(1.08, 1.06, 1.02);
    const ringV = acc.pos.length / 3;
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      acc.pos.push(ox + Math.cos(a) * capR, h - 0.008, oz + Math.sin(a) * capR);
      acc.uv.push(1, 0.9);
      acc.col.push(0.82, 0.80, 0.78);
    }
    for (let i = 0; i < segs; i++) {
      acc.idx.push(topV, ringV + ((i + 1) % segs), ringV + i);
    }
  }
  return finishGeo(acc);
}

/** 建立支援「uv.x 選擇性套用 instanceColor」、GPU 安全微風擺動、2.5 m 近鏡淡出與柔和散射的手繪細節材質 */
export function createSwayDetailMaterial(
  cacheKey: string,
  swayAmp: number,
  swaySpeed: number,
  timeUniform: { value: number },
  nearFadeDist = 2.5,
  sssBoost = 0.22,
): MeshStandardMaterial {
  const mat = new MeshStandardMaterial({
    color: '#ffffff',
    vertexColors: true,
    roughness: 0.84,
    metalness: 0.02,
    side: DoubleSide,
  });
  mat.customProgramCacheKey = () => cacheKey;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = timeUniform;
    shader.uniforms.uSwayAmp = { value: swayAmp };
    shader.uniforms.uSwaySpeed = { value: swaySpeed };
    shader.uniforms.uNearFadeDist = { value: nearFadeDist };
    shader.uniforms.uSssBoost = { value: sssBoost };
    shader.vertexShader =
      `uniform float uTime;\nuniform float uSwayAmp;\nuniform float uSwaySpeed;\nuniform float uNearFadeDist;\nvarying float vNearFade;\n` +
      shader.vertexShader
        .replace(
          '#include <color_vertex>',
          `#ifdef USE_COLOR\n  vColor.xyz = color.xyz;\n#endif\n#ifdef USE_INSTANCING_COLOR\n  vColor.xyz *= mix(vec3(1.0), instanceColor.xyz, uv.x);\n#endif`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vec3 instPos = vec3(0.0);
          #ifdef USE_INSTANCING
            instPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
          #endif
          vec3 instWorld = (modelMatrix * vec4(instPos, 1.0)).xyz;
          float camDist = distance(instWorld, cameraPosition);
          float nearScale = uNearFadeDist > 0.01 ? smoothstep(uNearFadeDist * 0.36, uNearFadeDist, camDist) : 1.0;
          vNearFade = uNearFadeDist > 0.01 ? smoothstep(uNearFadeDist * 0.46, uNearFadeDist, camDist) : 1.0;
          transformed *= mix(0.06, 1.0, nearScale);
          float w = clamp(uv.y, 0.0, 1.0);
          w *= w;
          float gust = sin(uTime * uSwaySpeed + instWorld.x * 0.35 + instWorld.z * 0.29) * uSwayAmp * nearScale;
          transformed.x += gust * w;
          transformed.z += gust * 0.72 * w;`,
        );
    shader.fragmentShader =
      `uniform float uSssBoost;\nvarying float vNearFade;\n` +
      shader.fragmentShader
        .replace(
          '#include <clipping_planes_fragment>',
          `#include <clipping_planes_fragment>
          if (vNearFade < 0.995) {
            float dither = fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453);
            if (dither > vNearFade) discard;
          }`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          totalEmissiveRadiance += diffuseColor.rgb * uSssBoost;`,
        );
  };
  return mat;
}
