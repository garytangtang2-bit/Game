import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, Euler, Group,
  IcosahedronGeometry, InstancedBufferAttribute, InstancedMesh, Matrix4,
  MeshStandardMaterial, Quaternion, ShaderMaterial, UniformsLib, UniformsUtils, Vector3,
} from 'three';
import type { QualityLevel } from '../../render/Quality';
import { curvedStonePathFactor } from '../ground/GroundPathField';
import { islandEdgeRadius, sampleIslandHeight } from '../islandGeo';
import { buildChippedRockChipGeo } from '../ProceduralStoneTex';
import { SATELLITE_ISLANDS } from './arenaBuildings';
import { GroundCracks } from './GroundCracks';
import { KEY_LIGHT_DIR } from './StoneSurfacePatch';

/**
 * 碎石落地高度：主島用地形函數（石板路加石板厚度），衛星島用島頂高度，
 * 島外回傳 null（碎石直接跌落雲海）。
 */
function debrisGroundY(x: number, z: number): number | null {
  const r = Math.hypot(x, z);
  if (r < islandEdgeRadius(Math.atan2(z, x)) - 0.3) {
    return sampleIslandHeight(x, z) + (curvedStonePathFactor(x, z) > 0.19 ? 0.09 : 0);
  }
  for (const sat of SATELLITE_ISLANDS) {
    if (Math.hypot(x - sat.x, z - sat.z) < sat.radius * 0.92) return sat.topY;
  }
  return null;
}

interface CloudSlot {
  active: boolean;
  delay: number;
  age: number;
  life: number;
  startScale: number;
  endScale: number;
  px: number; py: number; pz: number;
  vx: number; vy: number; vz: number;
  rx: number; ry: number; rz: number;
  vrx: number; vry: number; vrz: number;
  initialHeat: number;
  seed: number;
}

interface ChipSlot {
  active: boolean;
  delay: number;
  age: number;
  life: number;
  sx: number; sy: number; sz: number;
  px: number; py: number; pz: number;
  vx: number; vy: number; vz: number;
  rx: number; ry: number; rz: number;
  vrx: number; vry: number; vrz: number;
  bounces: number;
}

/**
 * 複製 00GameDevs meteor-strike.js createSmoothCloudGeometry 技術：
 * 對細分二十面體施加柔和膨脹起伏並焊接共用頂點法線，確保 3D 實體煙塵雲體順滑無裂縫。
 */
function createSmoothCloudGeometry(detail = 2): BufferGeometry {
  const raw = new IcosahedronGeometry(1, detail);
  const geo = raw.index ? raw.toNonIndexed() : raw;
  const pos = geo.getAttribute('position');
  const vCount = pos.count;
  const normMap = new Map<string, [number, number, number]>();
  const keys: string[] = new Array<string>(vCount);

  for (let i = 0; i < vCount; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const len = Math.hypot(x, y, z) || 1;
    x /= len; y /= len; z /= len;
    // 多頻正弦微膨脹形成卡通雲團凹凸塊面
    const puff = 1.0
      + Math.sin(x * 3.1 + y * 2.4) * 0.085
      + Math.cos(y * 3.6 - z * 2.9) * 0.075
      + Math.sin(z * 4.2 + x * 2.7) * 0.055;
    x *= puff; y *= puff; z *= puff;
    pos.setXYZ(i, x, y, z);
    const k = `${Math.round(x * 1000)},${Math.round(y * 1000)},${Math.round(z * 1000)}`;
    keys[i] = k;
    const prev = normMap.get(k);
    if (prev) {
      prev[0] += x; prev[1] += y; prev[2] += z;
    } else {
      normMap.set(k, [x, y, z]);
    }
  }
  const normals = new Float32Array(vCount * 3);
  for (let i = 0; i < vCount; i++) {
    const acc = normMap.get(keys[i]!)!;
    const inv = 1 / (Math.hypot(acc[0], acc[1], acc[2]) || 1);
    normals[i * 3] = acc[0] * inv;
    normals[i * 3 + 1] = acc[1] * inv;
    normals[i * 3 + 2] = acc[2] * inv;
  }
  geo.setAttribute('normal', new BufferAttribute(normals, 3));
  if (raw !== geo) raw.dispose();
  return geo;
}

/**
 * 00GameDevs meteor-strike.js 風格 3D 實體卡通煙塵著色器：
 * - 不透明寫入深度（transparent: false, depthWrite: true），告別模糊軟公告板
 * - 頂點 ridgeFbm3 翻湧膨脹＋片段硬邊噪聲蝕刻 discard 退場
 * - 三階夕陽賽璐珞受光色帶＋地面暖反光＋背光墨暗輪廓線
 */
function createToonSmokeMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    name: 'DestructionToonCloud',
    transparent: false,
    depthWrite: true,
    side: DoubleSide,
    // 同場景其他物件一樣受高度霧影響（HeightFog 全域替換 fog chunk）
    fog: true,
    uniforms: {
      ...UniformsUtils.clone(UniformsLib.fog),
      uTime: { value: 0 },
      // 色階受光跟實際主平行光，煙團受光面同建築一致
      uSunDir: { value: KEY_LIGHT_DIR.clone() },
      uLitColor: { value: new Color('#f4be96') },
      uMidColor: { value: new Color('#b29b9a') },
      uShadowColor: { value: new Color('#584c68') },
      uInkColor: { value: new Color('#241d2e') },
      uEmberColor: { value: new Color('#ff8e3c') },
    },
    vertexShader: /* glsl */ `
attribute vec4 aCloudParams;
uniform float uTime;
varying vec3 vNormalW;
varying vec3 vWorldPos;
varying vec3 vLocalDir;
varying vec4 vParams;
#include <fog_pars_vertex>

float cHash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.11, 0.17, 0.23));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float cNoise(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(cHash(i+vec3(0,0,0)), cHash(i+vec3(1,0,0)), f.x),
        mix(cHash(i+vec3(0,1,0)), cHash(i+vec3(1,1,0)), f.x), f.y),
    mix(mix(cHash(i+vec3(0,0,1)), cHash(i+vec3(1,0,1)), f.x),
        mix(cHash(i+vec3(0,1,1)), cHash(i+vec3(1,1,1)), f.x), f.y),
    f.z
  );
}
float ridgeFbm3(vec3 p) {
  float n1 = 1.0 - abs(cNoise(p) * 2.0 - 1.0);
  float n2 = 1.0 - abs(cNoise(p * 2.05 + vec3(4.3, 1.9, 6.7)) * 2.0 - 1.0);
  return n1 * n1 * 0.65 + n2 * n2 * 0.35;
}
void main() {
  vParams = aCloudParams;
  float seed = aCloudParams.z;
  vec3 dir = normalize(position);
  vLocalDir = dir;
  // 脊狀噪聲翻湧變形，呈現厚實蓬鬆的實體卡通煙團
  float churn = ridgeFbm3(dir * 1.9 + vec3(seed * 7.1, uTime * 0.75 + seed * 3.3, -seed * 4.9));
  vec3 displaced = position + normal * ((churn - 0.42) * 0.34);
  vec4 wp = modelMatrix * instanceMatrix * vec4(displaced, 1.0);
  vWorldPos = wp.xyz;
  mat3 instM = mat3(instanceMatrix);
  vec3 instS2 = vec3(dot(instM[0], instM[0]), dot(instM[1], instM[1]), dot(instM[2], instM[2]));
  vec3 nW = mat3(modelMatrix) * (instM * (normal / max(instS2, vec3(1e-5))));
  vNormalW = nW / max(length(nW), 1e-4);
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`,

    fragmentShader: /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uLitColor;
uniform vec3 uMidColor;
uniform vec3 uShadowColor;
uniform vec3 uInkColor;
uniform vec3 uEmberColor;
varying vec3 vNormalW;
varying vec3 vWorldPos;
varying vec3 vLocalDir;
varying vec4 vParams;
#include <fog_pars_fragment>

float fHash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.11, 0.17, 0.23));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float fNoise(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(fHash(i+vec3(0,0,0)), fHash(i+vec3(1,0,0)), f.x),
        mix(fHash(i+vec3(0,1,0)), fHash(i+vec3(1,1,0)), f.x), f.y),
    mix(mix(fHash(i+vec3(0,0,1)), fHash(i+vec3(1,0,1)), f.x),
        mix(fHash(i+vec3(0,1,1)), fHash(i+vec3(1,1,1)), f.x), f.y),
    f.z
  );
}
void main() {
  float heat = vParams.x;
  float dissolve = vParams.y;
  float seed = vParams.z;
  // meteor-strike 硬邊不透明噪聲蝕刻消散（絕不使用半透明軟淡出）
  float n1 = fNoise(vLocalDir * 2.6 + vec3(seed * 9.1, seed * 3.7, -seed * 5.2));
  float n2 = fNoise(vLocalDir * 5.8 - vec3(seed * 4.3, seed * 7.2, seed * 2.9));
  float erode = n1 * 0.68 + n2 * 0.32;
  if (dissolve > 0.01 && erode < dissolve) discard;

  vec3 wn = normalize(vNormalW) * (gl_FrontFacing ? 1.0 : -1.0);
  vec3 vd = normalize(cameraPosition - vWorldPos);
  float ndotl = dot(wn, uSunDir);
  // 三階夕陽賽璐珞受光色帶（對齊 meteor-strike step(-0.14) / step(0.36)）
  float band1 = smoothstep(-0.18, -0.06, ndotl + (n1 - 0.5) * 0.18);
  float band2 = smoothstep(0.30, 0.44, ndotl + (n1 - 0.5) * 0.14);
  vec3 col = mix(uShadowColor, uMidColor, band1);
  col = mix(col, uLitColor, band2);
  // 地面暖塵反射與初爆餘溫內芯
  float bounce = smoothstep(0.25, -0.85, wn.y) * 0.22;
  col += vec3(0.45, 0.25, 0.14) * bounce;
  float emberMask = smoothstep(0.25, 0.85, 1.0 - erode) * heat;
  col = mix(col, uEmberColor, clamp(emberMask * 0.72, 0.0, 0.72));
  // 蝕刻邊緣暗墨描邊與背光輪廓暗影
  float rim = 1.0 - clamp(dot(wn, vd), 0.0, 1.0);
  float inkRim = smoothstep(0.64, 0.84, rim) * (1.0 - band2 * 0.55);
  float edgeBurn = dissolve > 0.05 ? (1.0 - smoothstep(dissolve, dissolve + 0.09, erode)) * 0.35 : 0.0;
  col = mix(col, uInkColor, clamp(inkRim * 0.58 + edgeBurn, 0.0, 0.75));
  gl_FragColor = vec4(col, 1.0);
  #include <fog_fragment>
}`,
  });
}

/**
 * 00GameDevs 標準破壞粒子與地裂管理器：
 * - 3D 實體卡通煙塵雲（1 Draw Call，meteor-strike 不透明硬邊蝕刻技術）
 * - 切面崩石碎屑翻滾與地面反彈（1 Draw Call，angular-rock 幾何）
 * - 地面分岔裂紋＋灼痕餘光＋衝擊瞬閃（3 Draw Calls，GroundCracks）
 */
export class DebrisParticles {
  readonly group = new Group();
  private readonly cloudGeo: BufferGeometry;
  private readonly cloudMat: ShaderMaterial;
  private readonly cloudMesh: InstancedMesh;
  private readonly cloudParamsArr: Float32Array;
  private readonly cloudParamsAttr: InstancedBufferAttribute;
  private readonly chipMesh: InstancedMesh;
  private readonly cracks: GroundCracks;
  private readonly cloudSlots: CloudSlot[];
  private readonly chipSlots: ChipSlot[];
  private readonly maxCloudCapacity: number;
  private readonly maxChipCapacity: number;
  private activeCloudLimit: number;
  private activeChipLimit: number;
  private cloudCursor = 0;
  private chipCursor = 0;
  private densityScale = 0.85;

  private readonly m = new Matrix4();
  private readonly p = new Vector3();
  private readonly q = new Quaternion();
  private readonly e = new Euler();
  private readonly s = new Vector3();
  private readonly zeroMat = new Matrix4().makeScale(0, 0, 0);
  private readonly tmpCol = new Color();

  constructor(maxDust = 160, maxChips = 320) {
    this.group.name = 'debrisParticles';
    this.maxCloudCapacity = maxDust;
    this.maxChipCapacity = maxChips;
    this.activeCloudLimit = maxDust;
    this.activeChipLimit = maxChips;

    // 細小爆煙球採用 detail=1（80 三角形）取代 detail=2（320 三角形），省 75% 煙塵三角形且視覺無損
    this.cloudGeo = createSmoothCloudGeometry(1);
    this.cloudParamsArr = new Float32Array(maxDust * 4);
    this.cloudParamsAttr = new InstancedBufferAttribute(this.cloudParamsArr, 4);
    this.cloudParamsAttr.setUsage(DynamicDrawUsage);
    this.cloudGeo.setAttribute('aCloudParams', this.cloudParamsAttr);
    this.cloudMat = createToonSmokeMaterial();
    this.cloudMesh = new InstancedMesh(this.cloudGeo, this.cloudMat, maxDust);
    this.cloudMesh.name = 'debrisSmokeClouds';
    this.cloudMesh.frustumCulled = false;
    this.cloudMesh.castShadow = false;
    this.cloudMesh.receiveShadow = false;
    this.cloudMesh.count = 0;
    this.cloudMesh.visible = false;

    const chipGeo = buildChippedRockChipGeo();
    const chipMat = new MeshStandardMaterial({
      color: '#ffffff',
      vertexColors: true,
      flatShading: true,
      roughness: 0.90,
      metalness: 0.04,
    });
    this.chipMesh = new InstancedMesh(chipGeo, chipMat, maxChips);
    this.chipMesh.name = 'debrisRockChips';
    this.chipMesh.frustumCulled = false;
    this.chipMesh.castShadow = false;
    this.chipMesh.count = 0;
    this.chipMesh.visible = false;

    this.cracks = new GroundCracks(24);
    this.cloudSlots = Array.from({ length: maxDust }, () => ({
      active: false, delay: 0, age: 0, life: 2.5, startScale: 0.4, endScale: 1.8,
      px: 0, py: -999, pz: 0, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, rz: 0, vrx: 0, vry: 0, vrz: 0,
      initialHeat: 0.35, seed: 0,
    }));
    this.chipSlots = Array.from({ length: maxChips }, () => ({
      active: false, delay: 0, age: 0, life: 1, sx: 1, sy: 1, sz: 1,
      px: 0, py: -999, pz: 0, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, rz: 0, vrx: 0, vry: 0, vrz: 0, bounces: 0,
    }));

    const chipCol = new Color('#b9a796');
    for (let i = 0; i < maxDust; i++) this.cloudMesh.setMatrixAt(i, this.zeroMat);
    for (let i = 0; i < maxChips; i++) {
      this.chipMesh.setMatrixAt(i, this.zeroMat);
      this.chipMesh.setColorAt(i, chipCol);
    }
    this.cloudMesh.instanceMatrix.needsUpdate = true;
    this.chipMesh.instanceMatrix.needsUpdate = true;
    if (this.chipMesh.instanceColor) this.chipMesh.instanceColor.needsUpdate = true;
    this.group.add(this.cracks.group, this.cloudMesh, this.chipMesh);
  }

  /** 依畫質調整 3D 卡通煙塵雲與崩石碎屑數量（low 大幅減量以保 50+ fps） */
  setQuality(level: QualityLevel): void {
    this.densityScale = level === 'low' ? 0.42 : level === 'medium' ? 0.80 : 1.0;
    const limit = level === 'low'
      ? Math.min(this.maxCloudCapacity, 64)
      : level === 'medium'
        ? Math.min(this.maxCloudCapacity, 128)
        : this.maxCloudCapacity;
    // 超出新上限嘅煙團即時收起，否則之後調高畫質會見到凍結喺半空嘅舊煙團
    for (let i = limit; i < this.cloudSlots.length; i++) {
      this.cloudSlots[i]!.active = false;
      this.cloudMesh.setMatrixAt(i, this.zeroMat);
    }
    this.cloudMesh.instanceMatrix.needsUpdate = true;
    this.activeCloudLimit = limit;
    this.cloudCursor %= limit;

    const chipLimit = level === 'low'
      ? Math.min(this.maxChipCapacity, 128)
      : level === 'medium'
        ? Math.min(this.maxChipCapacity, 240)
        : this.maxChipCapacity;
    for (let i = chipLimit; i < this.chipSlots.length; i++) {
      this.chipSlots[i]!.active = false;
      this.chipMesh.setMatrixAt(i, this.zeroMat);
    }
    this.chipMesh.instanceMatrix.needsUpdate = true;
    this.activeChipLimit = chipLimit;
    this.chipCursor %= chipLimit;
    this.syncActiveBounds();
  }

  /** 動態收斂實例數：僅繪製至最高活躍索引，閒置時完全關閉 draw call */
  private syncActiveBounds(): void {
    let hiCloud = 0;
    for (let i = 0; i < this.activeCloudLimit; i++) {
      if (this.cloudSlots[i]!.active) hiCloud = i + 1;
    }
    this.cloudMesh.count = hiCloud;
    this.cloudMesh.visible = hiCloud > 0;

    let hiChip = 0;
    for (let i = 0; i < this.activeChipLimit; i++) {
      if (this.chipSlots[i]!.active) hiChip = i + 1;
    }
    this.chipMesh.count = hiChip;
    this.chipMesh.visible = hiChip > 0;
  }

  /** 於地面生成放射分岔地裂、焦黑灼痕與衝擊瞬閃 */
  spawnGroundCrack(x: number, z: number, radius: number, intensity = 1.0): void {
    this.cracks.spawn(x, z, radius, intensity);
  }

  private allocCloud(
    x: number, y: number, z: number, vx: number, vy: number, vz: number,
    life: number, startScale: number, endScale: number, heat: number, delay = 0,
  ): void {
    const idx = this.cloudCursor;
    this.cloudCursor = (this.cloudCursor + 1) % this.activeCloudLimit;
    const cs = this.cloudSlots[idx]!;
    cs.active = true;
    cs.delay = delay;
    cs.age = 0;
    cs.life = life;
    cs.startScale = startScale;
    cs.endScale = endScale;
    cs.px = x; cs.py = y; cs.pz = z;
    cs.vx = vx; cs.vy = vy; cs.vz = vz;
    cs.rx = Math.random() * 6.28; cs.ry = Math.random() * 6.28; cs.rz = Math.random() * 6.28;
    cs.vrx = (Math.random() - 0.5) * 1.4;
    cs.vry = (Math.random() - 0.5) * 1.6;
    cs.vrz = (Math.random() - 0.5) * 1.4;
    cs.initialHeat = heat;
    cs.seed = Math.random();
    if (delay > 0) {
      this.cloudMesh.setMatrixAt(idx, this.zeroMat);
      this.cloudMesh.instanceMatrix.needsUpdate = true;
    }
    if (idx + 1 > this.cloudMesh.count) this.cloudMesh.count = idx + 1;
    this.cloudMesh.visible = true;
  }

  private allocChip(
    x: number, y: number, z: number, vx: number, vy: number, vz: number,
    scale: number, colorHex = 0xc5b4a2, delay = 0,
  ): void {
    const idx = this.chipCursor;
    this.chipCursor = (this.chipCursor + 1) % this.activeChipLimit;
    const cs = this.chipSlots[idx]!;
    cs.active = true; cs.delay = delay; cs.age = 0; cs.life = 1.05 + Math.random() * 0.95;
    cs.sx = scale * (0.20 + Math.random() * 0.24);
    cs.sy = scale * (0.16 + Math.random() * 0.20);
    cs.sz = scale * (0.20 + Math.random() * 0.24);
    cs.px = x; cs.py = y; cs.pz = z; cs.vx = vx; cs.vy = vy; cs.vz = vz;
    cs.rx = Math.random() * 6.28; cs.ry = Math.random() * 6.28; cs.rz = Math.random() * 6.28;
    cs.vrx = (Math.random() - 0.5) * 16; cs.vry = (Math.random() - 0.5) * 16; cs.vrz = (Math.random() - 0.5) * 16;
    cs.bounces = 0;
    this.chipMesh.setColorAt(idx, this.tmpCol.setHex(colorHex));
    if (this.chipMesh.instanceColor) this.chipMesh.instanceColor.needsUpdate = true;
    if (delay > 0) {
      this.chipMesh.setMatrixAt(idx, this.zeroMat);
      this.chipMesh.instanceMatrix.needsUpdate = true;
    }
    if (idx + 1 > this.chipMesh.count) this.chipMesh.count = idx + 1;
    this.chipMesh.visible = true;
  }

  /**
   * 爆炸分階段特效：
   * 0.00s 瞬閃與地面放射裂紋 → 0.03s 切面崩石飛濺 → 0.06–0.16s 3D 實體卡通煙塵雲滾湧上升 → 蝕刻消散。
   */
  spawnExplosionDust(x: number, y: number, z: number, radius: number, intensity = 1): void {
    const gY = sampleIslandHeight(x, z);
    if (y - gY < radius + 3.2) {
      this.cracks.spawn(x, z, Math.max(1.8, radius * 0.92), Math.min(1.2, 0.75 + intensity * 0.35));
    }
    const dustCount = Math.max(4, Math.round((7 + radius * 1.9) * intensity * this.densityScale));
    const chipCount = Math.max(8, Math.round((14 + radius * 3.8) * intensity * this.densityScale));

    // 中央熱芯雲團＋外圈貼地翻湧煙環（meteor-strike 分階段湧升）
    for (let i = 0; i < dustCount; i++) {
      const isRing = i >= Math.floor(dustCount * 0.45);
      const ang = (i / Math.max(1, dustCount)) * Math.PI * 2 + (Math.random() - 0.5) * 0.55;
      const rOff = isRing ? radius * (0.25 + Math.random() * 0.45) : Math.random() * radius * 0.25;
      const spd = isRing ? (2.2 + Math.random() * 3.0) : (0.8 + Math.random() * 1.6);
      this.allocCloud(
        x + Math.cos(ang) * rOff,
        y + (isRing ? 0.15 : 0.35) + Math.random() * 0.55,
        z + Math.sin(ang) * rOff,
        Math.cos(ang) * spd,
        isRing ? (0.7 + Math.random() * 1.4) : (2.0 + Math.random() * 2.6),
        Math.sin(ang) * spd,
        2.1 + Math.random() * 1.5,
        0.38 + Math.random() * 0.25,
        1.15 + Math.random() * (0.75 + radius * 0.18),
        isRing ? 0.38 : 0.82,
        isRing ? 0.06 + Math.random() * 0.08 : 0.03 + Math.random() * 0.05,
      );
    }
    for (let i = 0; i < chipCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 4.6 + Math.random() * 9.8;
      this.allocChip(
        x + (Math.random() - 0.5) * radius * 0.4,
        y + (Math.random() - 0.2) * radius * 0.3,
        z + (Math.random() - 0.5) * radius * 0.4,
        Math.cos(ang) * spd, 3.6 + Math.random() * 7.2, Math.sin(ang) * spd,
        0.85 + Math.random() * 0.9, 0xc7b49f, 0.02 + Math.random() * 0.04,
      );
    }
  }

  /** 結構倒塌／尖頂砸地：觸發大片地面放射裂紋＋貼地橫向翻滾 3D 煙塵雲＋碎石四濺 */
  spawnCollapseDust(x: number, y: number, z: number, radius = 3.5): void {
    this.cracks.spawn(x, z, Math.max(2.2, radius * 1.05), 1.05);
    const dustCount = Math.max(5, Math.round((10 + radius * 2.2) * this.densityScale));
    const chipCount = Math.max(10, Math.round((16 + radius * 3.4) * this.densityScale));
    for (let i = 0; i < dustCount; i++) {
      const ang = (i / Math.max(1, dustCount)) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
      const rOff = radius * (0.18 + Math.random() * 0.52);
      const spd = 1.9 + Math.random() * 3.2;
      this.allocCloud(
        x + Math.cos(ang) * rOff, y + 0.35 + Math.random() * 0.7, z + Math.sin(ang) * rOff,
        Math.cos(ang) * spd, 0.85 + Math.random() * 1.9, Math.sin(ang) * spd,
        2.4 + Math.random() * 1.5,
        0.50 + Math.random() * 0.32,
        1.45 + Math.random() * 1.05,
        0.28,
        0.04 + Math.random() * 0.10,
      );
    }
    for (let i = 0; i < chipCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 2.8 + Math.random() * 6.8;
      this.allocChip(
        x + Math.cos(ang) * radius * 0.45, y + 0.3 + Math.random() * 0.7, z + Math.sin(ang) * radius * 0.45,
        Math.cos(ang) * spd, 2.8 + Math.random() * 5.2, Math.sin(ang) * spd,
        0.80 + Math.random() * 0.85, 0xbfb09d, 0.015,
      );
    }
  }

  /** 大件石塊或屋頂落地撞擊：觸發小型地面裂痕＋3D 實體塵雲團＋切面崩石彈跳 */
  spawnImpactPuff(x: number, y: number, z: number, scale = 1.0, chipColor = 0xc5b4a2): void {
    if (scale >= 0.82) {
      this.cracks.spawn(x, z, Math.max(1.2, scale * 1.45), Math.min(0.9, scale * 0.65));
    }
    const dustCount = Math.max(2, Math.round(3.0 * scale * this.densityScale));
    const chipCount = Math.max(2, Math.round(4.5 * scale * this.densityScale));
    for (let i = 0; i < dustCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 0.8 + Math.random() * 1.7 * scale;
      this.allocCloud(
        x + (Math.random() - 0.5) * 0.4, y + 0.2, z + (Math.random() - 0.5) * 0.4,
        Math.cos(ang) * spd, 0.6 + Math.random() * 1.1, Math.sin(ang) * spd,
        1.5 + Math.random() * 1.0,
        0.26 * scale,
        0.88 * scale + Math.random() * 0.42,
        0.16,
        0.02 + Math.random() * 0.04,
      );
    }
    for (let i = 0; i < chipCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 2.0 + Math.random() * 4.6 * scale;
      this.allocChip(
        x, y + 0.16, z,
        Math.cos(ang) * spd, 2.2 + Math.random() * 3.8, Math.sin(ang) * spd,
        0.65 + Math.random() * 0.65, chipColor,
      );
    }
  }

  /** 單點碎裂短爆發（相容既有介面） */
  spawnBurst(x: number, y: number, z: number, count = 2, chipColor = 0xc5b4a2): void {
    const n = Math.max(1, Math.round(count * this.densityScale));
    for (let i = 0; i < n; i++) {
      this.allocCloud(
        x + (Math.random() - 0.5) * 0.45, y + (Math.random() - 0.35) * 0.35, z + (Math.random() - 0.5) * 0.45,
        (Math.random() - 0.5) * 2.4, 0.8 + Math.random() * 1.7, (Math.random() - 0.5) * 2.4,
        1.6 + Math.random() * 1.1, 0.32, 0.96 + Math.random() * 0.48, 0.25, 0.02,
      );
      this.allocChip(
        x + (Math.random() - 0.35) * 0.35, y + (Math.random() - 0.35) * 0.35, z + (Math.random() - 0.35) * 0.35,
        (Math.random() - 0.5) * 7.8, 3.0 + Math.random() * 5.0, (Math.random() - 0.5) * 7.8,
        0.72 + Math.random() * 0.72, chipColor,
      );
    }
  }

  update(dt: number): void {
    const tUni = this.cloudMat.uniforms['uTime'];
    if (tUni) tUni.value = (tUni.value as number) + dt;
    this.cracks.update(dt);

    let cloudDirty = false;
    const drag = Math.exp(-dt * 1.65);
    for (let i = 0; i < this.activeCloudLimit; i++) {
      const c = this.cloudSlots[i]!;
      if (!c.active) continue;
      cloudDirty = true;
      if (c.delay > 0) {
        c.delay -= dt;
        this.cloudMesh.setMatrixAt(i, this.zeroMat);
        continue;
      }
      c.age += dt;
      if (c.age >= c.life) {
        c.active = false;
        this.cloudMesh.setMatrixAt(i, this.zeroMat);
        continue;
      }
      c.vx *= drag; c.vz *= drag;
      c.vy = (c.vy + 0.35 * dt) * Math.exp(-dt * 1.05);
      c.px += c.vx * dt; c.py += c.vy * dt; c.pz += c.vz * dt;
      c.rx += c.vrx * dt; c.ry += c.vry * dt; c.rz += c.vrz * dt;

      const t = c.age / c.life;
      // 快速彈出（前 14%）→ 蓬鬆膨脹 → 後半段由硬邊噪聲蝕刻消散（dissolve 0 → 1）
      const popIn = Math.min(1, t / 0.14);
      const easeOut = 1 - (1 - t) * (1 - t);
      const sc = (c.startScale + (c.endScale - c.startScale) * easeOut) * (0.35 + 0.65 * popIn);
      const heat = c.initialHeat * Math.max(0, 1 - t * 3.2);
      const dissolve = t < 0.42 ? 0 : Math.min(1, (t - 0.42) / 0.58);

      this.p.set(c.px, c.py, c.pz);
      this.e.set(c.rx, c.ry, c.rz);
      this.q.setFromEuler(this.e);
      this.s.set(sc, sc * (0.86 + 0.24 * (1 - t)), sc);
      this.m.compose(this.p, this.q, this.s);
      this.cloudMesh.setMatrixAt(i, this.m);

      const o = i * 4;
      this.cloudParamsArr[o] = heat;
      this.cloudParamsArr[o + 1] = dissolve;
      this.cloudParamsArr[o + 2] = c.seed;
      this.cloudParamsArr[o + 3] = 1;
    }
    if (cloudDirty) {
      this.cloudMesh.instanceMatrix.needsUpdate = true;
      this.cloudParamsAttr.needsUpdate = true;
    }

    let chipDirty = false;
    for (let i = 0; i < this.activeChipLimit; i++) {
      const c = this.chipSlots[i]!;
      if (!c.active) continue;
      chipDirty = true;
      if (c.delay > 0) {
        c.delay -= dt;
        this.chipMesh.setMatrixAt(i, this.zeroMat);
        continue;
      }
      c.age += dt;
      if (c.age >= c.life) {
        c.active = false;
        this.chipMesh.setMatrixAt(i, this.zeroMat);
        continue;
      }
      c.vy -= 18.5 * dt;
      c.px += c.vx * dt; c.py += c.vy * dt; c.pz += c.vz * dt;
      // 貼近浮島地表時產生真實石屑彈跳與阻尼翻滾
      const groundY = debrisGroundY(c.px, c.pz);
      if (groundY !== null) {
        const gY = groundY + c.sy * 0.45;
        // 只喺接近地面時先彈（避免碎石由下方穿上嚟被瞬移到地面）
        if (c.py < gY && c.py > gY - 0.6 && c.vy < 0) {
          c.py = gY;
          if (c.bounces < 2 && Math.abs(c.vy) > 1.4) {
            c.vy = -c.vy * 0.34;
            c.vx *= 0.62; c.vz *= 0.62;
            c.vrx *= 0.68; c.vry *= 0.68; c.vrz *= 0.68;
            c.bounces++;
          } else {
            c.vy = 0; c.vx *= 0.72; c.vz *= 0.72;
            c.vrx *= 0.5; c.vry *= 0.5; c.vrz *= 0.5;
          }
        }
      }
      c.rx += c.vrx * dt; c.ry += c.vry * dt; c.rz += c.vrz * dt;
      const t = c.age / c.life;
      const sc = t < 0.75 ? 1 : Math.max(0, 1 - (t - 0.75) / 0.25);
      this.p.set(c.px, c.py, c.pz);
      this.e.set(c.rx, c.ry, c.rz);
      this.q.setFromEuler(this.e);
      this.s.set(c.sx * sc, c.sy * sc, c.sz * sc);
      this.m.compose(this.p, this.q, this.s);
      this.chipMesh.setMatrixAt(i, this.m);
    }
    if (chipDirty) this.chipMesh.instanceMatrix.needsUpdate = true;
    if (cloudDirty || chipDirty) this.syncActiveBounds();
  }

  reset(): void {
    this.cracks.reset();
    for (let i = 0; i < this.cloudSlots.length; i++) {
      this.cloudSlots[i]!.active = false;
      this.cloudMesh.setMatrixAt(i, this.zeroMat);
    }
    this.cloudMesh.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < this.chipSlots.length; i++) {
      this.chipSlots[i]!.active = false;
      this.chipMesh.setMatrixAt(i, this.zeroMat);
    }
    this.chipMesh.instanceMatrix.needsUpdate = true;
    this.syncActiveBounds();
  }

  dispose(): void {
    this.cracks.dispose();
    this.cloudGeo.dispose();
    this.cloudMat.dispose();
    this.chipMesh.geometry.dispose();
    (this.chipMesh.material as MeshStandardMaterial).dispose();
  }
}
