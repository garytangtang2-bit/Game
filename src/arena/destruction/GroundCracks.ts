import {
  AdditiveBlending, BufferAttribute, BufferGeometry, DynamicDrawUsage, Group,
  InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry,
  RingGeometry, ShaderMaterial, UniformsLib, UniformsUtils,
} from 'three';
import { curvedStonePathFactor } from '../ground/GroundPathField';
import { islandEdgeRadius, sampleIslandHeight } from '../islandGeo';

interface CrackSlot {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  radius: number;
  yaw: number;
  intensity: number;
  seed: number;
}

/**
 * 建立 00GameDevs golden-chain-rain.js 風格分岔地裂幾何（8 條鋸齒主裂紋＋兩級側枝分岔）：
 * UV.x ∈ [-1, 1] 代表裂縫寬度橫向位置，UV.y ∈ [0, 1] 代表由中心往外延伸進度。
 */
function buildBranchingCrackGeo(): BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let vertCursor = 0;

  let rng = 20260711;
  const rand = (): number => {
    rng = (rng * 1664525 + 1013904223) >>> 0;
    return rng / 4294967296;
  };

  const addRibbon = (pts: readonly [number, number][], baseWidth: number, startU: number, endU: number): void => {
    if (pts.length < 2) return;
    const base = vertCursor;
    for (let i = 0; i < pts.length; i++) {
      const frac = i / (pts.length - 1);
      const uRad = startU + (endU - startU) * frac;
      const [px, pz] = pts[i]!;
      const [nxPt, nzPt] = pts[Math.min(pts.length - 1, i + 1)]!;
      const [prPt, pzPr] = pts[Math.max(0, i - 1)]!;
      let tx = nxPt - prPt;
      let tz = nzPt - pzPr;
      const tLen = Math.hypot(tx, tz) || 1;
      tx /= tLen; tz /= tLen;
      const wx = -tz;
      const wz = tx;
      // 裂縫中段最寬、末端尖收
      const halfW = baseWidth * (1.0 - frac * 0.82) * (0.85 + 0.3 * Math.sin(frac * Math.PI));
      positions.push(px - wx * halfW, 0.032, pz - wz * halfW);
      positions.push(px + wx * halfW, 0.032, pz + wz * halfW);
      uvs.push(-1, uRad, 1, uRad);
      vertCursor += 2;
    }
    for (let i = 0; i < pts.length - 1; i++) {
      const a = base + i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  };

  const rayCount = 8;
  for (let r = 0; r < rayCount; r++) {
    const baseAng = (r / rayCount) * Math.PI * 2 + (rand() - 0.5) * 0.34;
    const maxLen = 0.78 + rand() * 0.28;
    const segs = 6;
    const mainPts: [number, number][] = [[0, 0]];
    let cx = 0;
    let cz = 0;
    let ang = baseAng;
    for (let s = 1; s <= segs; s++) {
      ang += (rand() - 0.5) * 0.52;
      const step = maxLen / segs;
      cx += Math.cos(ang) * step;
      cz += Math.sin(ang) * step;
      mainPts.push([cx, cz]);

      // 於第 2 及第 4 節長出銳角分岔支裂
      if (s === 2 || s === 4) {
        const forkSign = rand() < 0.5 ? -1 : 1;
        let fAng = ang + forkSign * (0.48 + rand() * 0.45);
        let fx = cx;
        let fz = cz;
        const forkPts: [number, number][] = [[fx, fz]];
        const fStep = maxLen * (s === 2 ? 0.16 : 0.11);
        for (let fs = 0; fs < 3; fs++) {
          fAng += (rand() - 0.5) * 0.35;
          fx += Math.cos(fAng) * fStep;
          fz += Math.sin(fAng) * fStep;
          forkPts.push([fx, fz]);
        }
        addRibbon(forkPts, 0.042, s / segs, Math.min(1, s / segs + 0.34));
      }
    }
    addRibbon(mainPts, 0.068, 0, 1);
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * 裂紋貼地高度：取中心同半徑內 4 點地形最高值，再加石板厚度（石板頂約高過地形 0.07–0.11 m），
 * 確保裂紋唔會被新石板或斜坡遮住（裂紋係平面，喺斜坡低處會略為浮起，但好薄睇唔出）。
 */
function crackGroundY(x: number, z: number, radius: number): number {
  let y = sampleIslandHeight(x, z);
  const r = radius * 0.35;
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI * 0.5 + 0.4;
    y = Math.max(y, sampleIslandHeight(x + Math.cos(a) * r, z + Math.sin(a) * r));
  }
  // GR2c：石板已跟新版彎路
  const onSlabs = curvedStonePathFactor(x, z) > 0.19;
  return y + (onSlabs ? 0.1 : 0.0);
}

/** 分岔地裂著色器：0–0.15 秒由爆心向外裂開、初段帶暖橘餘熱高光，冷卻後呈墨暗石縫 */
function createCrackMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    name: 'DestructionGroundCracks',
    transparent: true,
    fog: true,
    uniforms: UniformsUtils.clone(UniformsLib.fog),
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    vertexShader: /* glsl */ `
attribute vec4 aTransform;
attribute vec4 aState;
varying vec2 vCrackUv;
varying vec4 vState;
#include <fog_pars_vertex>
void main() {
  vCrackUv = uv;
  vState = aState;
  float rad = aTransform.w;
  if (rad <= 0.001 || aState.x <= 0.0001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float ca = cos(aState.w);
  float sa = sin(aState.w);
  vec3 lp = position * rad;
  vec3 wp = vec3(
    aTransform.x + lp.x * ca - lp.z * sa,
    aTransform.y + position.y,
    aTransform.z + lp.x * sa + lp.z * ca
  );
  vec4 mvPosition = viewMatrix * vec4(wp, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`,
    fragmentShader: /* glsl */ `
varying vec2 vCrackUv;
varying vec4 vState;
#include <fog_pars_fragment>
void main() {
  float age = vState.x;
  float life = max(0.5, vState.y);
  float intensity = vState.z;
  // 向外擴張裂開節奏（golden-chain-rain 0.15s 快速放射展開）
  float reveal = smoothstep(vCrackUv.y * 0.15, vCrackUv.y * 0.15 + 0.035, age);
  if (reveal <= 0.01) discard;
  float edge = 1.0 - smoothstep(0.55, 1.0, abs(vCrackUv.x));
  float tip = 1.0 - smoothstep(0.84, 1.0, vCrackUv.y);
  float fadeOut = 1.0 - smoothstep(life * 0.62, life, age);
  // 初段暖橘裂縫餘熱 → 冷卻為墨暗石縫＋邊緣淺灰崩邊
  float heat = exp(-age * 2.1) * intensity;
  float coreMask = 1.0 - smoothstep(0.0, 0.42, abs(vCrackUv.x));
  vec3 darkFissure = vec3(0.05, 0.04, 0.06);
  vec3 hotCore = vec3(1.55, 0.68, 0.22) * (0.45 + 0.55 * (1.0 - vCrackUv.y));
  vec3 rimDust = vec3(0.42, 0.36, 0.32);
  vec3 col = mix(rimDust, darkFissure, smoothstep(0.25, 0.72, edge));
  col = mix(col, hotCore, coreMask * heat * 0.92);
  float alpha = edge * tip * reveal * fadeOut;
  if (alpha < 0.02) discard;
  gl_FragColor = vec4(col, alpha);
  #include <fog_fragment>
}`,
  });
}

/** 地面焦黑灼痕與裂縫餘光圓盤著色器（參考 meteor-strike craterFrag＋golden-chain-rain crackGlow） */
function createScorchGlowMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    name: 'DestructionGroundScorch',
    transparent: true,
    fog: true,
    uniforms: UniformsUtils.clone(UniformsLib.fog),
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    vertexShader: /* glsl */ `
attribute vec4 aTransform;
attribute vec4 aState;
varying vec2 vUv;
varying vec4 vState;
#include <fog_pars_vertex>
void main() {
  vUv = uv;
  vState = aState;
  float rad = aTransform.w;
  if (rad <= 0.001 || aState.x <= 0.0001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float ca = cos(aState.w);
  float sa = sin(aState.w);
  vec2 rp = vec2(position.x * ca - position.z * sa, position.x * sa + position.z * ca) * rad * 1.15;
  vec3 wp = vec3(aTransform.x + rp.x, aTransform.y + 0.022, aTransform.z + rp.y);
  vec4 mvPosition = viewMatrix * vec4(wp, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`,
    fragmentShader: /* glsl */ `
varying vec2 vUv;
varying vec4 vState;
#include <fog_pars_fragment>
float sHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float sNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(sHash(i), sHash(i + vec2(1,0)), f.x), mix(sHash(i + vec2(0,1)), sHash(i + vec2(1,1)), f.x), f.y);
}
void main() {
  float age = vState.x;
  float life = max(0.5, vState.y);
  float intensity = vState.z;
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float ang = atan(p.y, p.x);
  float n = sNoise(p * 4.5 + vState.w * 2.1) * 0.55 + sNoise(p * 11.0 - vState.w) * 0.45;
  float edgeR = r + (n - 0.5) * 0.24;
  float reveal = smoothstep(0.0, 0.14, age);
  float fadeOut = 1.0 - smoothstep(life * 0.58, life, age);
  float scorchMask = (1.0 - smoothstep(0.28, 0.94, edgeR)) * reveal * fadeOut;
  if (scorchMask < 0.015) discard;
  // 中心焦炭深褐＋外圍衝擊碎石粉環＋初段暖金熱光暈
  float heat = exp(-age * 2.6) * intensity;
  float rays = pow(abs(sin(ang * 4.0 + n * 1.8)), 6.0) * (1.0 - smoothstep(0.1, 0.85, r));
  vec3 charCol = mix(vec3(0.11, 0.09, 0.10), vec3(0.26, 0.21, 0.19), smoothstep(0.25, 0.78, edgeR));
  vec3 emberGlow = vec3(1.35, 0.55, 0.15) * (smoothstep(0.75, 0.0, r) * 0.75 + rays * 0.65) * heat;
  vec3 col = charCol + emberGlow;
  float alpha = clamp(scorchMask * 0.72 + heat * (1.0 - smoothstep(0.1, 0.75, r)) * 0.35, 0.0, 0.86);
  gl_FragColor = vec4(col, alpha);
  #include <fog_fragment>
}`,
  });
}

/** 衝擊瞬閃環著色器（0–0.16 秒短暫暖白衝擊波環，拉開 flash/crack → chunks → dust 的節奏層次） */
function createImpactFlashMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    name: 'DestructionImpactFlash',
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    vertexShader: /* glsl */ `
attribute vec4 aTransform;
attribute vec4 aState;
varying vec2 vUv;
varying float vFlash;
void main() {
  vUv = uv;
  float age = aState.x;
  float dur = 0.18;
  if (aTransform.w <= 0.001 || age <= 0.0001 || age >= dur) {
    vFlash = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float t = age / dur;
  vFlash = (1.0 - t) * (1.0 - t) * aState.z;
  float expRad = aTransform.w * (0.35 + t * 0.95);
  vec3 wp = vec3(aTransform.x + position.x * expRad, aTransform.y + 0.09, aTransform.z + position.z * expRad);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}`,
    fragmentShader: /* glsl */ `
varying float vFlash;
void main() {
  if (vFlash < 0.01) discard;
  vec3 col = mix(vec3(1.0, 0.52, 0.16), vec3(1.0, 0.94, 0.76), clamp(vFlash, 0.0, 1.0));
  gl_FragColor = vec4(col * 1.25, vFlash * 0.85);
}`,
  });
}

/**
 * 破壞地面裂紋、焦黑灼痕與衝擊瞬閃管理器（3 draw calls，預熱固定 24 槽，零運行期 GC）：
 * 爆炸與重型石塊／屋頂砸地時，依分階段時間軸觸發瞬閃＋分岔放射裂紋＋餘熱灼痕。
 */
export class GroundCracks {
  readonly group = new Group();
  private readonly slots: CrackSlot[];
  private cursor = 0;
  private readonly transformArr: Float32Array;
  private readonly stateArr: Float32Array;
  private readonly transformAttr: InstancedBufferAttribute;
  private readonly stateAttr: InstancedBufferAttribute;
  private readonly crackGeo: InstancedBufferGeometry;
  private readonly scorchGeo: InstancedBufferGeometry;
  private readonly flashGeo: InstancedBufferGeometry;
  private readonly crackMat: ShaderMaterial;
  private readonly scorchMat: ShaderMaterial;
  private readonly flashMat: ShaderMaterial;

  constructor(maxCracks = 24) {
    this.group.name = 'destructionGroundCracks';
    this.slots = Array.from({ length: maxCracks }, () => ({
      active: false, age: 0, life: 5.5, x: 0, y: -999, z: 0, radius: 0, yaw: 0, intensity: 1, seed: 0,
    }));
    this.transformArr = new Float32Array(maxCracks * 4);
    this.stateArr = new Float32Array(maxCracks * 4);
    this.transformAttr = new InstancedBufferAttribute(this.transformArr, 4);
    this.stateAttr = new InstancedBufferAttribute(this.stateArr, 4);
    this.transformAttr.setUsage(DynamicDrawUsage);
    this.stateAttr.setUsage(DynamicDrawUsage);

    const wrapInst = (base: BufferGeometry): InstancedBufferGeometry => {
      const ig = new InstancedBufferGeometry();
      ig.index = base.index;
      ig.setAttribute('position', base.getAttribute('position'));
      ig.setAttribute('uv', base.getAttribute('uv'));
      ig.setAttribute('aTransform', this.transformAttr);
      ig.setAttribute('aState', this.stateAttr);
      // 閒置零成本：無裂紋時 instanceCount = 0 並隱藏群組
      ig.instanceCount = 0;
      return ig;
    };

    const crackBase = buildBranchingCrackGeo();
    this.crackGeo = wrapInst(crackBase);
    this.crackMat = createCrackMaterial();
    const crackMesh = new Mesh(this.crackGeo, this.crackMat);
    crackMesh.frustumCulled = false;
    crackMesh.renderOrder = 2;

    const planeBase = new PlaneGeometry(2, 2);
    planeBase.rotateX(-Math.PI * 0.5);
    this.scorchGeo = wrapInst(planeBase);
    this.scorchMat = createScorchGlowMaterial();
    const scorchMesh = new Mesh(this.scorchGeo, this.scorchMat);
    scorchMesh.frustumCulled = false;
    scorchMesh.renderOrder = 1;

    const ringBase = new RingGeometry(0.42, 1.0, 24);
    ringBase.rotateX(-Math.PI * 0.5);
    this.flashGeo = wrapInst(ringBase);
    this.flashMat = createImpactFlashMaterial();
    const flashMesh = new Mesh(this.flashGeo, this.flashMat);
    flashMesh.frustumCulled = false;
    flashMesh.renderOrder = 3;

    this.group.add(scorchMesh, crackMesh, flashMesh);
    this.group.visible = false;
  }

  /** 依目前最高活躍槽位同步 instanceCount，無裂紋時完全停繪 */
  private syncActiveRange(): void {
    let maxIdx = -1;
    for (let i = 0; i < this.slots.length; i++) {
      if (this.slots[i]!.active) maxIdx = i;
    }
    const count = maxIdx + 1;
    this.crackGeo.instanceCount = count;
    this.scorchGeo.instanceCount = count;
    this.flashGeo.instanceCount = count;
    this.group.visible = count > 0;
  }

  /** 於地面生成一組放射分岔地裂、餘熱灼痕與衝擊瞬閃 */
  spawn(x: number, z: number, radius: number, intensity = 1.0): void {
    // 只喺主浮島頂面鋪裂紋（衛星島／橋面冇對應高度函數，避免裂紋浮喺半空）
    if (Math.hypot(x, z) > islandEdgeRadius(Math.atan2(z, x)) - 0.8) return;
    const s = this.slots[this.cursor]!;
    this.cursor = (this.cursor + 1) % this.slots.length;
    s.active = true;
    s.radius = Math.max(1.1, Math.min(7.5, radius));
    s.age = 0.001;
    s.life = 4.6 + Math.random() * 1.8;
    s.x = x;
    s.y = crackGroundY(x, z, s.radius);
    s.z = z;
    s.yaw = Math.random() * Math.PI * 2;
    s.intensity = Math.max(0.35, Math.min(1.3, intensity));
    s.seed = s.yaw;
    this.writeSlot(this.cursor === 0 ? this.slots.length - 1 : this.cursor - 1, s);
    this.transformAttr.needsUpdate = true;
    this.stateAttr.needsUpdate = true;
    this.syncActiveRange();
  }

  private writeSlot(i: number, s: CrackSlot): void {
    const o = i * 4;
    this.transformArr[o] = s.x;
    this.transformArr[o + 1] = s.y;
    this.transformArr[o + 2] = s.z;
    this.transformArr[o + 3] = s.active ? s.radius : 0;
    this.stateArr[o] = s.active ? s.age : 0;
    this.stateArr[o + 1] = s.life;
    this.stateArr[o + 2] = s.intensity;
    this.stateArr[o + 3] = s.yaw;
  }

  update(dt: number): void {
    let dirty = false;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i]!;
      if (!s.active) continue;
      dirty = true;
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
      }
      this.writeSlot(i, s);
    }
    if (dirty) {
      this.transformAttr.needsUpdate = true;
      this.stateAttr.needsUpdate = true;
      this.syncActiveRange();
    }
  }

  reset(): void {
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i]!;
      s.active = false;
      this.writeSlot(i, s);
    }
    this.transformAttr.needsUpdate = true;
    this.stateAttr.needsUpdate = true;
    this.syncActiveRange();
  }

  dispose(): void {
    this.crackGeo.dispose();
    this.scorchGeo.dispose();
    this.flashGeo.dispose();
    this.crackMat.dispose();
    this.scorchMat.dispose();
    this.flashMat.dispose();
  }
}
