import {
  Color, DataTexture, DoubleSide, InstancedBufferAttribute, InstancedMesh, Matrix4, PlaneGeometry,
  ShaderMaterial, Vector3, type Camera,
} from 'three';
import type { QualityLevel } from '../../render/Quality';
import type { CloudTuning } from '../tuning';
import {
  buildCloudClusters, filterClustersForQuality, type CloudClusterSpec,
} from './CloudClusterData';
import { CLOUD_ATLAS_COLS, CLOUD_ATLAS_ROWS } from './CloudTextureAtlas';

const CLUSTER_VERT = /* glsl */ `
attribute vec4 aAtlas;
attribute vec4 aStyle;

uniform float uTime;
uniform float uSpeed;
uniform vec3 uSunDir;

varying vec2 vAtlasUv;
varying vec3 vWorldPos;
varying vec3 vSunView;
varying float vSunFwd;
varying float vWarmth;
varying float vOpacity;
varying float vFlipX;

void main() {
  // 由靜態 instanceMatrix 取出世界中心與尺寸（無任何逐幀隨機重算，徹底杜絕閃爍）
  vec3 baseCenter = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  float sx = length(vec3(instanceMatrix[0].xyz));
  float sy = length(vec3(instanceMatrix[1].xyz));

  // 極緩慢連續微風漂移（速率 <= 0.42 m/s，平滑正弦擺動，絕無跳變或穿島）
  float phase = aStyle.z;
  float driftAmp = aStyle.w;
  float freq = 0.085 * uSpeed;
  vec3 drift = vec3(
    sin(uTime * freq + phase) * driftAmp,
    cos(uTime * freq * 0.72 + phase * 1.3) * min(0.85, driftAmp * 0.22),
    cos(uTime * freq * 0.88 - phase * 0.7) * driftAmp * 0.65
  );
  vec3 centerW = baseCenter + drift;

  // 在相機平面內展開 billboard（含靜態微傾角，避免多瓣雲看起來像整齊水平方塊）
  float rot = aAtlas.w;
  float c = cos(rot);
  float s = sin(rot);
  vec2 localPos = vec2(position.x * c - position.y * s, position.x * s + position.y * c);

  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 camFwd = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);

  vec3 worldPos = centerW + camRight * (localPos.x * sx) + camUp * (localPos.y * sy);
  vWorldPos = worldPos;

  // 將太陽方向投影至看板本地視圖空間，令烘焙 3D 法線可精準受夕陽側光與背光
  vec3 sDir = normalize(uSunDir);
  vSunView = normalize(vec3(dot(sDir, camRight), dot(sDir, camUp), -dot(sDir, camFwd)));
  vec3 viewDir = normalize(centerW - cameraPosition);
  vSunFwd = max(dot(viewDir, sDir), 0.0);

  // 計算圖集子格 UV（固定 aAtlas.z 水平翻轉，絕不隨位置跳動）
  vec2 tileSize = vec2(1.0 / ${CLOUD_ATLAS_COLS.toFixed(1)}, 1.0 / ${CLOUD_ATLAS_ROWS.toFixed(1)});
  float uLocal = aAtlas.z < 0.0 ? (1.0 - uv.x) : uv.x;
  vAtlasUv = aAtlas.xy + vec2(uLocal, uv.y) * tileSize;
  vFlipX = aAtlas.z;
  vWarmth = aStyle.x;
  vOpacity = aStyle.y;

  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}`;

const CLUSTER_FRAG = /* glsl */ `
uniform sampler2D uAtlas;
uniform vec3 uColorHigh;
uniform vec3 uColorLow;
uniform vec3 uFogColor;
uniform float uGlobalOpacity;

varying vec2 vAtlasUv;
varying vec3 vWorldPos;
varying vec3 vSunView;
varying float vSunFwd;
varying float vWarmth;
varying float vOpacity;
varying float vFlipX;

float ignDither(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))) - 0.5;
}

// 解析式軟粒子交界淡出：於主島、衛星島懸崖邊界柔化消融，杜絕硬切線穿插
float islandSoftFade(vec3 wp) {
  float rMain = length(wp.xz);
  float mainTopMask = smoothstep(-16.0, -5.5, wp.y);
  float mainClear = smoothstep(33.5, 43.0, rMain);
  float fade = mix(1.0, mainClear, mainTopMask);

  // 3 座近景衛星島安全軟淡出（貼合 arenaBuildings 座標）
  float satTop = smoothstep(-15.0, -3.0, wp.y);
  float d1 = length(wp.xz - vec2(-34.0, -47.0));
  float d2 = length(wp.xz - vec2(33.0, -47.0));
  float d3 = length(wp.xz - vec2(57.0, -3.0));
  float satClear = smoothstep(11.5, 19.0, min(d1, min(d2, d3)));
  return fade * mix(1.0, satClear, satTop);
}

void main() {
  vec4 tex = texture2D(uAtlas, vAtlasUv);
  float baseAlpha = tex.a;
  if (baseAlpha <= 0.006) discard;

  // 解碼烘焙 3D 雲體法線（考慮靜態水平翻轉）
  float nx = (tex.r * 2.0 - 1.0) * vFlipX;
  float ny = tex.g * 2.0 - 1.0;
  float nz = sqrt(max(0.05, 1.0 - nx * nx - ny * ny));
  vec3 nView = normalize(vec3(nx, ny, nz));
  float thickness = tex.b;

  // 3D 法線夕陽方向打光＋上層天頂散射＋朝陽金粉透射銀邊（Henyey-Greenstein 近似）
  float ndl = clamp(dot(nView, vSunView) * 0.5 + 0.5, 0.0, 1.0);
  float topBias = clamp(ny * 0.5 + 0.5, 0.0, 1.0);
  float litTerm = clamp(ndl * 0.58 + thickness * 0.34 + topBias * 0.24, 0.0, 1.0);
  float fwdScatter = pow(vSunFwd, 2.4) * 0.55 + pow(vSunFwd, 7.0) * 0.55;
  float rimSoft = (1.0 - smoothstep(0.28, 0.92, baseAlpha)) * smoothstep(0.04, 0.35, baseAlpha);

  // 目標圖夕陽雲團色板：暖金／蜜桃受光頂 ＋ 薰衣草紫／藍紫陰影腹
  vec3 shadowCol = mix(uColorLow, vec3(0.42, 0.34, 0.68), 0.46);
  vec3 midPeach = mix(uColorHigh, vec3(0.97, 0.68, 0.72), 0.38);
  vec3 sunGold = mix(vec3(1.0, 0.82, 0.66), vec3(1.0, 0.91, 0.70), vWarmth);

  vec3 col = mix(shadowCol, midPeach, smoothstep(0.14, 0.72, litTerm));
  col = mix(col, sunGold, smoothstep(0.46, 0.95, litTerm) * (0.42 + 0.48 * vWarmth));
  col += vec3(1.0, 0.84, 0.62) * (fwdScatter * (0.28 + 0.52 * rimSoft) + rimSoft * 0.16);

  // 遠方大氣透視融合（緩慢染上薰衣草暖霧）
  float camDist = length(vWorldPos - cameraPosition);
  float distFade = smoothstep(130.0, 340.0, camDist);
  vec3 hazeCol = mix(uFogColor, vec3(1.0, 0.78, 0.68), pow(vSunFwd, 2.2) * 0.55);
  col = mix(col, hazeCol, distFade * 0.44);

  // 與 exposure 1.04 匹配亮度補償（0.56），並加入微抖動消除色帶
  col *= 0.56;
  col += ignDither(gl_FragCoord.xy) * (0.8 / 255.0);

  // 近鏡頭柔化＋島嶼邊緣軟淡出
  float nearFade = smoothstep(8.0, 21.0, camDist);
  float geoFade = islandSoftFade(vWorldPos);
  float alpha = baseAlpha * vOpacity * uGlobalOpacity * nearFade * geoFade;
  if (alpha <= 0.005) discard;
  gl_FragColor = vec4(max(col, vec3(0.0)), alpha);
}`;

/**
 * 體積軟粒子積雲叢集系統（1 draw call）：
 * - 使用開局程序化烘焙的 3D 法線積雲圖集，支援即時太陽方向打光與銀金透光邊。
 * - 每個雲瓣的圖集格與相位皆為靜態 InstancedBufferAttribute，絕不逐幀跳變。
 * - 僅以「叢集」為單位做帶遲滯的遠到近排序，避免單一雲瓣重排閃爍。
 */
export class CloudClusters {
  readonly mesh: InstancedMesh;
  readonly material: ShaderMaterial;
  private readonly geometry: PlaneGeometry;
  private readonly allClusters: readonly CloudClusterSpec[];
  private activeClusters: CloudClusterSpec[] = [];
  private clusterOrder: number[] = [];
  private readonly atlasData: Float32Array;
  private readonly styleData: Float32Array;
  private readonly atlasAttr: InstancedBufferAttribute;
  private readonly styleAttr: InstancedBufferAttribute;
  private readonly dummy = new Matrix4();
  private readonly lastSortCamPos = new Vector3(1e6, 1e6, 1e6);
  private readonly tmpOrder: number[] = [];
  private readonly clusterDistSq: number[] = [];
  private quality: QualityLevel = 'medium';

  constructor(atlas: DataTexture, tuning: CloudTuning, sunDir: Vector3) {
    this.allClusters = buildCloudClusters();
    const maxPuffs = this.allClusters.reduce((sum, c) => sum + c.puffs.length, 0);

    this.geometry = new PlaneGeometry(1.0, 1.0, 1, 1);
    this.atlasData = new Float32Array(maxPuffs * 4);
    this.styleData = new Float32Array(maxPuffs * 4);
    this.atlasAttr = new InstancedBufferAttribute(this.atlasData, 4);
    this.styleAttr = new InstancedBufferAttribute(this.styleData, 4);
    this.geometry.setAttribute('aAtlas', this.atlasAttr);
    this.geometry.setAttribute('aStyle', this.styleAttr);

    this.material = new ShaderMaterial({
      name: 'VolumetricCloudClusters',
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      fog: false,
      uniforms: {
        uAtlas: { value: atlas },
        uTime: { value: 0 },
        uSpeed: { value: Math.min(0.45, Math.max(0, tuning.speed)) },
        uSunDir: { value: sunDir.clone().normalize() },
        uColorHigh: { value: new Color(tuning.colorHigh) },
        uColorLow: { value: new Color(tuning.colorLow) },
        uFogColor: { value: new Color('#d59cc6') },
        uGlobalOpacity: { value: tuning.opacity },
      },
      vertexShader: CLUSTER_VERT,
      fragmentShader: CLUSTER_FRAG,
    });

    this.mesh = new InstancedMesh(this.geometry, this.material, maxPuffs);
    this.mesh.name = 'volumetricCloudClusters';
    this.mesh.frustumCulled = false;
    // 嚴格排於視差雲海（renderOrder = 1）之後、瀑布（renderOrder = 3）之前，杜絕跨層排序翻跳
    this.mesh.renderOrder = 2;
    this.mesh.onBeforeRender = (_r, _s, cam) => this.sortClustersIfNeeded(cam);

    this.applyQuality('medium');
    this.applyTuning(tuning);
  }

  /** 依畫質切換啟用叢集數量（低畫質大幅減少重繪面積以維持流暢） */
  applyQuality(level: QualityLevel): void {
    this.quality = level;
    this.activeClusters = filterClustersForQuality(this.allClusters, level);
    this.clusterOrder = this.activeClusters.map((_, i) => i);
    this.lastSortCamPos.set(1e6, 1e6, 1e6);
    this.packBuffers();
  }

  private sortClustersIfNeeded(camera: Camera): void {
    const camPos = camera.position;
    // 相機移動超過 2.4 m 才重新評估叢集排序，避免臨界距離來回抖動
    if (camPos.distanceToSquared(this.lastSortCamPos) < 2.4 * 2.4) return;
    this.lastSortCamPos.copy(camPos);

    const n = this.activeClusters.length;
    this.tmpOrder.length = n;
    this.clusterDistSq.length = n;
    for (let i = 0; i < n; i++) {
      const c = this.activeClusters[i]!;
      const dx = c.cx - camPos.x;
      const dy = c.cy - camPos.y;
      const dz = c.cz - camPos.z;
      this.clusterDistSq[i] = dx * dx + dy * dy + dz * dz;
      this.tmpOrder[i] = i;
    }
    this.tmpOrder.sort((a, b) => (this.clusterDistSq[b] ?? 0) - (this.clusterDistSq[a] ?? 0));

    let changed = this.tmpOrder.length !== this.clusterOrder.length;
    if (!changed) {
      for (let i = 0; i < n; i++) {
        if (this.tmpOrder[i] !== this.clusterOrder[i]) {
          changed = true;
          break;
        }
      }
    }
    if (!changed) return;
    for (let i = 0; i < n; i++) this.clusterOrder[i] = this.tmpOrder[i]!;
    this.packBuffers();
  }

  /** 依已排序的叢集順序寫入靜態矩陣與屬性緩衝 */
  private packBuffers(): void {
    let cursor = 0;
    for (let oi = 0; oi < this.clusterOrder.length; oi++) {
      const cluster = this.activeClusters[this.clusterOrder[oi]!]!;
      for (let pi = 0; pi < cluster.puffs.length; pi++) {
        const p = cluster.puffs[pi]!;
        this.dummy.makeScale(p.sx, p.sy, 1);
        this.dummy.setPosition(p.x, p.y, p.z);
        this.mesh.setMatrixAt(cursor, this.dummy);
        const o4 = cursor * 4;
        this.atlasData[o4] = p.uOff;
        this.atlasData[o4 + 1] = p.vOff;
        this.atlasData[o4 + 2] = p.flipX;
        this.atlasData[o4 + 3] = p.rotRad;
        this.styleData[o4] = p.warmth;
        this.styleData[o4 + 1] = p.opacity;
        this.styleData[o4 + 2] = p.phase;
        this.styleData[o4 + 3] = p.driftAmp;
        cursor++;
      }
    }
    this.mesh.count = cursor;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.atlasAttr.needsUpdate = true;
    this.styleAttr.needsUpdate = true;
  }

  get activePuffCount(): number {
    return this.mesh.count;
  }

  get currentQuality(): QualityLevel {
    return this.quality;
  }

  applyTuning(tuning: CloudTuning): void {
    const u = this.material.uniforms;
    if (u['uSpeed']) u['uSpeed'].value = Math.min(0.45, Math.max(0, tuning.speed));
    (u['uColorHigh']?.value as Color | undefined)?.set(tuning.colorHigh);
    (u['uColorLow']?.value as Color | undefined)?.set(tuning.colorLow);
    if (u['uGlobalOpacity']) u['uGlobalOpacity'].value = tuning.opacity;
  }

  setSunDirection(dir: Vector3): void {
    (this.material.uniforms['uSunDir']?.value as Vector3 | undefined)?.copy(dir).normalize();
  }

  setFogColor(hex: string): void {
    (this.material.uniforms['uFogColor']?.value as Color | undefined)?.set(hex);
  }

  update(dt: number): void {
    const uTime = this.material.uniforms['uTime'];
    if (uTime) uTime.value = (uTime.value as number) + dt;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
