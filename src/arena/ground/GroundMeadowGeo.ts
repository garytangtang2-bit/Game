import { BufferAttribute, BufferGeometry, DoubleSide, MeshStandardMaterial, Vector3 } from 'three';
import { KEY_LIGHT_DIR } from '../destruction/StoneSurfacePatch';

/** 單簇草叢模型局部最高高度（公尺），供實例縮放與 debugGroundReport 精確換算實際世界高度 */
export const MEADOW_TUFT_MAX_HEIGHT = 0.46;

/**
 * 參考 00GameDevs `objects/plants/grass-clump.js` 多葉片彎曲條帶寫法：
 * - 8 片細緻尖頭彎曲草葉（高度 0.28–0.46 m、寬度 5–6.8 cm），徹底消除過寬過高巨型葉片
 * - 採用向上傾斜＋微外張法線（避免垂直面背光壓成黑塊，與底層地形受光自然銜接）
 * - 頂點色由草根柔暗 AO（0.74）漸變至葉尖暖黃亮色（1.14），uv.y 寫入高度權重（0=根、1=尖）
 */
export function buildMeadowTuftGeometry(): BufferGeometry {
  const bladeCount = 8;
  const segs = 3; // 每片草葉 3 段（5 三角形 × 8 葉 = 40 三角形／簇）
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];

  for (let b = 0; b < bladeCount; b++) {
    // 黃金角散佈避免草葉成十字平面感
    const ang = b * 2.399963 + 0.35;
    const radial = b === 0 ? 0.015 : 0.065 + (b % 3) * 0.042;
    const rx = Math.cos(ang) * radial;
    const rz = Math.sin(ang) * radial;
    const dirX = Math.cos(ang + (b % 2 === 0 ? 0.28 : -0.28));
    const dirZ = Math.sin(ang + (b % 2 === 0 ? 0.28 : -0.28));
    const sideX = -dirZ;
    const sideZ = dirX;

    // 嚴格控制單葉高 0.28..0.46 m、半寬 0.025..0.034 m（實寬 5–6.8 cm）
    const h = 0.28 + ((b * 19) % 7) * 0.03;
    const lean = 0.08 + ((b * 13) % 5) * 0.024;
    const halfW = 0.025 + (b % 3) * 0.0045;
    const baseVert = pos.length / 3;

    // 向上微外張法線：受主光與半球天光均勻照亮，避免垂直面背光成黑影
    const nLen = Math.hypot(dirX * 0.26, 0.94, dirZ * 0.26);
    const nx = (dirX * 0.26) / nLen;
    const ny = 0.94 / nLen;
    const nz = (dirZ * 0.26) / nLen;

    for (let s = 0; s < segs; s++) {
      const t = s / segs;
      const w = halfW * (1 - t * 0.60);
      const cx = rx + dirX * lean * t * t;
      const cz = rz + dirZ * lean * t * t;
      const cy = h * t;
      const shade = 0.74 + t * 0.36;
      const warm = 1.0 + t * 0.08;

      pos.push(cx - sideX * w, cy, cz - sideZ * w);
      norm.push(nx, ny, nz);
      uv.push(0, t);
      col.push(shade * warm, shade * 1.03, shade * 0.90);

      pos.push(cx + sideX * w, cy, cz + sideZ * w);
      norm.push(nx, ny, nz);
      uv.push(1, t);
      col.push(shade * warm, shade * 1.03, shade * 0.90);
    }
    // 葉尖單頂點
    pos.push(rx + dirX * lean, h, rz + dirZ * lean);
    norm.push(nx, ny, nz);
    uv.push(0.5, 1.0);
    col.push(1.16, 1.15, 0.94);

    for (let s = 0; s < segs - 1; s++) {
      const v0 = baseVert + s * 2;
      idx.push(v0, v0 + 1, v0 + 3, v0, v0 + 3, v0 + 2);
    }
    const topPair = baseVert + (segs - 1) * 2;
    const tipIdx = baseVert + segs * 2;
    idx.push(topPair, topPair + 1, tipIdx);
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('normal', new BufferAttribute(new Float32Array(norm), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geo.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  geo.setIndex(idx);
  return geo;
}

export interface MeadowMaterialBundle {
  readonly material: MeshStandardMaterial;
  update(elapsed: number): void;
  setSunDirection(dir: Vector3): void;
  dispose(): void;
}

/**
 * 參考 00GameDevs `painterly-grass.js` 與 `flower-clump.js`（createVegetationMaterial）：
 * - MeshStandardMaterial + onBeforeCompile：GPU 安全小幅度風場擺動（嚴格鎖定局部單位，絕不飛點）
 * - 鏡頭 2.5 m 內平滑縮細＋抖色溶解淡出（不遮擋主角與準星，維持不透明 depthWrite）
 * - 陽光三階黃綠草色＋背光暖黃透射（translucency）＋柔和草叢內部散射（對抗 N8AO 不發黑）
 */
export function createMeadowGrassMaterial(): MeadowMaterialBundle {
  const uniforms = {
    uTime: { value: 0 },
    uSunDir: { value: new Vector3(-0.35, 0.45, -0.82).normalize() },
    uKeyDir: { value: KEY_LIGHT_DIR.clone().normalize() },
  };
  const material = new MeshStandardMaterial({
    color: '#ffffff',
    vertexColors: true,
    roughness: 0.84,
    metalness: 0.0,
    side: DoubleSide,
  });
  material.customProgramCacheKey = () => 't10bf1-meadow-grass-v2';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      `uniform float uTime;\nvarying float vBladeH;\nvarying float vNearFade;\nvarying vec3 vBladeWorld;\n` +
      shader.vertexShader
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          // 直接以局部高度歸一化至 0..1，避免受 uv 裁剪影響或數值越界
          float bladeH = clamp(position.y / ${MEADOW_TUFT_MAX_HEIGHT.toFixed(3)}, 0.0, 1.0);
          vBladeH = bladeH;
          vec3 instOrigin = vec3(0.0);
          #ifdef USE_INSTANCING
            instOrigin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
          #endif
          vec3 instWorld = (modelMatrix * vec4(instOrigin, 1.0)).xyz;
          // 鏡頭 2.5 m 內逐步縮細與淡出，避免草葉貼近鏡頭遮住主角與準星
          float camDist = distance(instWorld, cameraPosition);
          float nearScale = smoothstep(0.90, 2.50, camDist);
          vNearFade = smoothstep(1.15, 2.50, camDist);
          transformed *= mix(0.04, 1.0, nearScale);
          // 限制風擺幅度在局部 0.075 m 內（乘縮放後最多約 0.11 m），根部完全鎖定
          float bend = bladeH * bladeH;
          float gust = sin(uTime * 1.75 + instWorld.x * 0.24 + instWorld.z * 0.21) * 0.055
                     + sin(uTime * 3.05 + instWorld.x * 0.58 - instWorld.z * 0.44) * 0.022;
          gust = clamp(gust, -0.08, 0.08) * nearScale;
          transformed.x += gust * bend;
          transformed.z += gust * 0.62 * bend;
          transformed.y -= abs(gust) * 0.14 * bend;`,
        )
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
          vec4 mdWp = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            mdWp = instanceMatrix * mdWp;
          #endif
          vBladeWorld = (modelMatrix * mdWp).xyz;`,
        );

    shader.fragmentShader =
      `uniform vec3 uSunDir;\nuniform vec3 uKeyDir;\nvarying float vBladeH;\nvarying float vNearFade;\nvarying vec3 vBladeWorld;\n` +
      shader.fragmentShader
        .replace(
          '#include <clipping_planes_fragment>',
          `#include <clipping_planes_fragment>
          // 鏡頭 2.5 m 內抖色溶解淡出（視覺標準第 4 節），不引入半透明排序問題
          if (vNearFade < 0.995) {
            float dither = fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453);
            if (dither > vNearFade) discard;
          }`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          // 世界空間陽光草坡色斑＋三階水彩筆觸明暗（受光亮面暖黃綠 #9bb04a、暗面 #4f6b2e）
          float patchWave = sin(vBladeWorld.x * 0.17 + cos(vBladeWorld.z * 0.15) * 1.45) * 0.5 + 0.5;
          float sunPatch = smoothstep(0.25, 0.85, patchWave);
          float cel = mix(0.90, 1.14, smoothstep(0.14, 0.72, vBladeH));
          diffuseColor.rgb *= cel * (0.94 + sunPatch * 0.16);
          vec3 warmTip = vec3(0.14, 0.15, 0.02) * smoothstep(0.38, 1.0, vBladeH);
          diffuseColor.rgb += warmTip * (0.55 + 0.45 * sunPatch);`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          // 背光暖黃透光（translucency）＋柔和草葉內部散射，防 N8AO／逆光壓成黑塊且不觸發 Bloom
          vec3 bladeView = normalize(cameraPosition - vBladeWorld);
          float backSun = pow(clamp(dot(-bladeView, normalize(uSunDir)), 0.0, 1.0), 2.4);
          float backKey = pow(clamp(dot(-bladeView, normalize(uKeyDir)), 0.0, 1.0), 2.2);
          float rimMask = smoothstep(0.22, 1.0, vBladeH);
          vec3 sssFill = diffuseColor.rgb * (0.20 + 0.14 * vBladeH);
          vec3 transGlow = vec3(0.32, 0.34, 0.06) * rimMask * (0.22 + 0.58 * max(backSun, backKey * 0.85));
          totalEmissiveRadiance += vec3(1.0) - exp(-(sssFill + transGlow));`,
        );
  };

  return {
    material,
    update(elapsed: number): void {
      uniforms.uTime.value = elapsed;
    },
    setSunDirection(dir: Vector3): void {
      uniforms.uSunDir.value.copy(dir).normalize();
    },
    dispose(): void {
      material.dispose();
    },
  };
}
