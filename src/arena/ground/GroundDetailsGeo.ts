import { BufferAttribute, BufferGeometry, DodecahedronGeometry, DoubleSide, MeshStandardMaterial, Vector3 } from 'three';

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

/** 單簇花叢模型局部最高高度（公尺），配合實例縮放確保全場花叢約 10–20 cm */
export const FLOWER_CLUSTER_MAX_HEIGHT = 0.19;

/**
 * 參考 00GameDevs `objects/plants/flower-clump.js` 多部件合併：
 * - 每叢 5 朵錯落野花（總高 0.11–0.19 m、單朵直徑 5–7 cm，實例縮放後全叢約 10–20 cm）
 * - 每朵具交叉細莖＋2 片小側葉＋6 片雙段弧形立體花瓣（根暗→中飽滿→尖端微亮漸變）＋立體凸起暖金花心
 * - uv.x = 1 表示花瓣（套用 instanceColor 呈現白／淡紫／暖黃／柔粉），uv.x = 0 保留莖葉與花心原色，uv.y 控制風擺
 */
export function buildFlowerClusterGeo(): BufferGeometry {
  const acc: GeoAcc = { pos: [], uv: [], col: [], idx: [] };
  // 5 朵花於叢內自然錯落：[ox, height, oz, bloomScale, leanX, leanZ]
  const stems: readonly [number, number, number, number, number, number][] = [
    [0.0, 0.175, 0.0, 1.0, 0.012, -0.008],
    [0.068, 0.142, 0.048, 0.88, 0.022, 0.014],
    [-0.062, 0.152, -0.042, 0.92, -0.020, -0.016],
    [0.044, 0.118, -0.058, 0.78, 0.016, -0.020],
    [-0.052, 0.128, 0.056, 0.82, -0.018, 0.018],
  ];

  for (let f = 0; f < stems.length; f++) {
    const [ox, h, oz, bScale, lx, lz] = stems[f]!;
    const tx = ox + lx;
    const tz = oz + lz;
    // 1) 交叉細莖（微彎）
    for (let k = 0; k < 2; k++) {
      const a = f * 1.7 + k * 1.57;
      const sx = Math.cos(a) * 0.007;
      const sz = Math.sin(a) * 0.007;
      const v0 = acc.pos.length / 3;
      acc.pos.push(
        ox - sx, 0, oz - sz,
        ox + sx, 0, oz + sz,
        tx + sx * 0.65, h, tz + sz * 0.65,
        tx - sx * 0.65, h, tz - sz * 0.65,
      );
      acc.uv.push(0, 0, 0, 0, 0, 1, 0, 1);
      acc.col.push(0.28, 0.48, 0.16, 0.28, 0.48, 0.16, 0.48, 0.72, 0.24, 0.48, 0.72, 0.24);
      acc.idx.push(v0, v0 + 1, v0 + 2, v0, v0 + 2, v0 + 3);
    }
    // 2) 2 片貼地小側葉（增添花叢綠意底托）
    for (let lf = 0; lf < 2; lf++) {
      const la = f * 2.1 + lf * Math.PI + 0.45;
      const ldx = Math.cos(la), ldz = Math.sin(la);
      const lsx = -ldz * 0.014, lsz = ldx * 0.014;
      const ly = h * (0.28 + lf * 0.16);
      const bx = ox + lx * 0.25, bz = oz + lz * 0.25;
      const mx = bx + ldx * 0.032, mz = bz + ldz * 0.032;
      const tipX = bx + ldx * 0.058, tipZ = bz + ldz * 0.058;
      const lv = acc.pos.length / 3;
      acc.pos.push(
        bx, ly, bz,
        mx - lsx, ly + 0.022, mz - lsz,
        mx + lsx, ly + 0.022, mz + lsz,
        tipX, ly + 0.016, tipZ,
      );
      acc.uv.push(0, 0.25, 0, 0.45, 0, 0.45, 0, 0.65);
      acc.col.push(0.30, 0.50, 0.18, 0.46, 0.72, 0.24, 0.46, 0.72, 0.24, 0.58, 0.82, 0.28);
      acc.idx.push(lv, lv + 1, lv + 2, lv + 1, lv + 3, lv + 2);
    }
    // 3) 6 片弧形立體花瓣（根部深、中段飽滿、尖端微亮漸變，非平面紙片）
    const petals = 6;
    const baseR = 0.009 * bScale;
    const midR = 0.022 * bScale;
    const tipR = 0.035 * bScale;
    const halfW = 0.0115 * bScale;
    for (let p = 0; p < petals; p++) {
      const a0 = f * 0.85 + (p / petals) * Math.PI * 2;
      const dx = Math.cos(a0), dz = Math.sin(a0);
      const px = -dz, pz = dx;
      const pv = acc.pos.length / 3;
      // 0: 花瓣根（微凹入花托）, 1-2: 中段最寬（微微向上翹起成杯狀）, 3: 圓潤花瓣尖（微垂）
      acc.pos.push(
        tx + dx * baseR, h + 0.001, tz + dz * baseR,
        tx + dx * midR - px * halfW, h + 0.011 * bScale, tz + dz * midR - pz * halfW,
        tx + dx * midR + px * halfW, h + 0.011 * bScale, tz + dz * midR + pz * halfW,
        tx + dx * tipR, h + 0.008 * bScale, tz + dz * tipR,
      );
      acc.uv.push(1, 0.96, 1, 1, 1, 1, 1, 1);
      // 根部暗喉（0.66）→ 中段飽和（1.0）→ 尖端亮（1.18），產生立體花瓣漸變
      acc.col.push(
        0.66, 0.62, 0.68,
        1.00, 0.99, 1.00,
        1.00, 0.99, 1.00,
        1.18, 1.15, 1.12,
      );
      acc.idx.push(pv, pv + 1, pv + 2, pv + 1, pv + 3, pv + 2);
    }
    // 4) 立體凸起暖金花心（深琥珀蕊環＋亮金花蕊頂，uv.x = 0 保留暖黃花心原色）
    const cApex = acc.pos.length / 3;
    const coreR = 0.011 * bScale;
    acc.pos.push(tx, h + 0.014 * bScale, tz);
    acc.uv.push(0, 1);
    acc.col.push(1.16, 0.94, 0.30);
    const cRing = acc.pos.length / 3;
    for (let p = 0; p < 6; p++) {
      const a0 = f * 0.85 + (p / 6) * Math.PI * 2;
      acc.pos.push(tx + Math.cos(a0) * coreR, h + 0.005 * bScale, tz + Math.sin(a0) * coreR);
      acc.uv.push(0, 1);
      acc.col.push(0.86, 0.56, 0.14);
    }
    for (let p = 0; p < 6; p++) {
      acc.idx.push(cApex, cRing + p, cRing + ((p + 1) % 6));
    }
  }

  const geo = finishGeo(acc);
  // 柔和法線：保留花瓣杯狀立體起伏，同時避免背面低角度光下變黑
  const nAttr = geo.getAttribute('normal');
  for (let i = 0; i < nAttr.count; i++) {
    const nx = nAttr.getX(i) * 0.45;
    const ny = Math.max(0.58, Math.abs(nAttr.getY(i)) * 0.62 + 0.48);
    const nz = nAttr.getZ(i) * 0.45;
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

/** 建立支援「uv.x 選擇性套用 instanceColor」、GPU 微風擺動、近遠距淡出與花瓣微透光的手繪細節材質 */
export function createSwayDetailMaterial(
  cacheKey: string,
  swayAmp: number,
  swaySpeed: number,
  timeUniform: { value: number },
  nearFadeDist = 2.5,
  sssBoost = 0.22,
  sunDirUniform?: { value: Vector3 },
  farFadeDist = 48.0,
): MeshStandardMaterial {
  const mat = new MeshStandardMaterial({
    color: '#ffffff',
    vertexColors: true,
    roughness: 0.80,
    metalness: 0.02,
    side: DoubleSide,
  });
  const sunU = sunDirUniform ?? { value: new Vector3(-0.35, 0.45, -0.82).normalize() };
  mat.customProgramCacheKey = () => cacheKey;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = timeUniform;
    shader.uniforms.uSwayAmp = { value: swayAmp };
    shader.uniforms.uSwaySpeed = { value: swaySpeed };
    shader.uniforms.uNearFadeDist = { value: nearFadeDist };
    shader.uniforms.uFarFadeDist = { value: farFadeDist };
    shader.uniforms.uSssBoost = { value: sssBoost };
    shader.uniforms.uSunDir = sunU;
    shader.vertexShader =
      `uniform float uTime;\nuniform float uSwayAmp;\nuniform float uSwaySpeed;\nuniform float uNearFadeDist;\nuniform float uFarFadeDist;\nvarying float vNearFade;\nvarying float vPetalMask;\nvarying vec3 vDetailWorld;\n` +
      shader.vertexShader
        .replace(
          '#include <color_vertex>',
          `#ifdef USE_COLOR\n  vColor.xyz = color.xyz;\n#endif\n#ifdef USE_INSTANCING_COLOR\n  vColor.xyz *= mix(vec3(1.0), instanceColor.xyz, uv.x);\n#endif`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vPetalMask = uv.x;
          vec3 instPos = vec3(0.0);
          #ifdef USE_INSTANCING
            instPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
          #endif
          vec3 instWorld = (modelMatrix * vec4(instPos, 1.0)).xyz;
          float camDist = distance(instWorld, cameraPosition);
          float nearScale = uNearFadeDist > 0.01 ? smoothstep(uNearFadeDist * 0.36, uNearFadeDist, camDist) : 1.0;
          float nearFade = uNearFadeDist > 0.01 ? smoothstep(uNearFadeDist * 0.46, uNearFadeDist, camDist) : 1.0;
          float farFade = 1.0 - smoothstep(uFarFadeDist * 0.72, uFarFadeDist, camDist);
          vNearFade = nearFade * farFade;
          transformed *= mix(0.06, 1.0, nearScale * mix(0.35, 1.0, farFade));
          float w = clamp(uv.y, 0.0, 1.0);
          w *= w;
          float gust = sin(uTime * uSwaySpeed + instWorld.x * 0.35 + instWorld.z * 0.29) * uSwayAmp * nearScale;
          transformed.x += gust * w;
          transformed.z += gust * 0.72 * w;`,
        )
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
          vec4 dtWp = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            dtWp = instanceMatrix * dtWp;
          #endif
          vDetailWorld = (modelMatrix * dtWp).xyz;`,
        );
    shader.fragmentShader =
      `uniform float uSssBoost;\nuniform vec3 uSunDir;\nvarying float vNearFade;\nvarying float vPetalMask;\nvarying vec3 vDetailWorld;\n` +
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
          // 花瓣背光柔和透光（translucency），防過曝壓縮，令花朵唔似硬紙片
          vec3 dtView = normalize(cameraPosition - vDetailWorld);
          float backLit = pow(clamp(dot(-dtView, normalize(uSunDir)), 0.0, 1.0), 2.0);
          float petalGlow = vPetalMask * (0.14 + 0.32 * backLit);
          vec3 rawGlow = diffuseColor.rgb * (uSssBoost + petalGlow);
          totalEmissiveRadiance += vec3(1.0) - exp(-rawGlow);`,
        );
  };
  return mat;
}
