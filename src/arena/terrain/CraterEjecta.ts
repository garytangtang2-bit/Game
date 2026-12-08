import {
  BoxGeometry, type BufferGeometry, Color, DynamicDrawUsage, Euler, Group, IcosahedronGeometry,
  InstancedBufferAttribute, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Quaternion, Vector3,
} from 'three';
import createAngularRock from '../../objects/lib/angular-rock.js';
import { applyUnifiedStoneRefinement } from '../../objects/IslandRockMaterial';
import { islandEdgeRadius, sampleIslandHeight, sampleTerrainNormal } from '../islandGeo';
import type { TerrainStampKind } from './types';

const MAX_SLABS = 160;
const MAX_ROCKS = 224;

interface EjectaSlot {
  active: boolean;
  heat: number;
  ultTint: number;
}

/** 固定種子 LCG 單步推進（無閉包配置，確保同落點產生穩定可重現佈局） */
function nextRng(state: number): number {
  return (Math.imul(state, 1664525) + 1013904223) >>> 0;
}

function isInsideIslandSafe(x: number, z: number): boolean {
  return x * x + z * z < (islandEdgeRadius(Math.atan2(z, x)) - 1.6) ** 2;
}

/**
 * 翻起岩片幾何體（改編自 00GameDevs meteor-strike.js createUpturnedSlabGeometry）：
 * 向上收尖、邊緣鋸齒崩裂，軸心位於底面，傾斜置於坑緣形成「地殼被掀翻」的實感。
 */
function buildUpturnedSlabGeometry(): BufferGeometry {
  const geo = new BoxGeometry(1.18, 1.45, 0.44, 3, 4, 2);
  const pos = geo.getAttribute('position');
  const v = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const hNorm = (v.y + 0.725) / 1.45;
    const taperX = 1 - hNorm * 0.42;
    const taperZ = 1 - hNorm * 0.34;
    v.x *= taperX;
    v.z *= taperZ;
    const jag = Math.sin(v.x * 5.2 + v.y * 3.7) * 0.11 + Math.cos(v.y * 6.3 - v.z * 4.5) * 0.085;
    v.x += jag * 0.55;
    v.z += jag * 0.45;
    if (hNorm > 0.72) v.y += Math.sin(v.x * 4.8) * 0.2;
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  pos.needsUpdate = true;
  geo.translate(0, 0.52, 0);
  const nonIdx = geo.toNonIndexed();
  geo.dispose();
  nonIdx.computeVertexNormals();
  return nonIdx;
}

/**
 * 取得 00GameDevs angular-rock 稜角岩幾何（失敗時退回程序化稜角岩），作為噴濺散岩共用幾何體。
 */
function buildAngularRockGeometry(): BufferGeometry {
  try {
    const asset = createAngularRock({
      primary: '#4b424f',
      secondary: '#6b5e66',
      accent: '#2f2734',
    });
    let chosen: BufferGeometry | null = null;
    for (const child of asset.group.children) {
      if (child instanceof Mesh && child.geometry) {
        chosen = (child.geometry as BufferGeometry).clone();
        break;
      }
    }
    asset.dispose();
    if (chosen) {
      chosen.computeBoundingBox();
      if (chosen.boundingBox) {
        const minY = chosen.boundingBox.min.y;
        const size = new Vector3();
        chosen.boundingBox.getSize(size);
        const maxDim = Math.max(0.1, size.x, size.y, size.z);
        chosen.translate(0, -minY * 0.65, 0);
        chosen.scale(0.85 / maxDim, 0.85 / maxDim, 0.85 / maxDim);
      }
      chosen.computeVertexNormals();
      return chosen;
    }
  } catch {
    // 退回程序化稜角岩
  }
  const geo = new IcosahedronGeometry(0.45, 1);
  const pos = geo.getAttribute('position');
  const v = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const s = 0.78 + 0.38 * Math.abs(Math.sin(v.x * 4.1 + v.y * 3.3 - v.z * 2.9));
    pos.setXYZ(i, v.x * s, v.y * s * 0.76, v.z * s);
  }
  pos.needsUpdate = true;
  const nonIdx = geo.toNonIndexed();
  geo.dispose();
  nonIdx.computeVertexNormals();
  return nonIdx;
}

/**
 * 噴濺岩片與散岩共用材質（繼承 PBR 光照與遠距霧，附加 meteor-strike.js 底面熔岩餘光與水彩岩粒）。
 */
function createEjectaRockMaterial(): MeshStandardMaterial {
  const mat = new MeshStandardMaterial({
    color: '#ffffff',
    flatShading: true,
    roughness: 0.95,
    metalness: 0.02,
  });
  mat.customProgramCacheKey = () => 't10a2-crater-ejecta-rock-v2';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader =
      `attribute vec2 aEjectaHeat;\nvarying vec2 vEjectaHeat;\nvarying vec3 vEjWorldPos;\nvarying vec3 vEjWorldNorm;\n` +
      shader.vertexShader
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>\nvEjectaHeat = aEjectaHeat;`,
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
          mat4 ejMat = modelMatrix;
          #ifdef USE_INSTANCING
          ejMat = modelMatrix * instanceMatrix;
          #endif
          vEjWorldPos = (ejMat * vec4(transformed, 1.0)).xyz;
          vEjWorldNorm = normalize(mat3(ejMat) * objectNormal);`,
        );
    shader.fragmentShader =
      `varying vec2 vEjectaHeat;\nvarying vec3 vEjWorldPos;\nvarying vec3 vEjWorldNorm;\n` +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float ejGrain = fract(sin(dot(floor(vEjWorldPos * 8.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
          diffuseColor.rgb *= 0.88 + 0.22 * ejGrain;`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          float ejHeat = vEjectaHeat.x;
          if (ejHeat > 0.01) {
            float ejUlt = vEjectaHeat.y;
            float under = smoothstep(0.28, -0.52, normalize(vEjWorldNorm).y);
            float g = clamp((0.28 + under * 0.85) * ejHeat, 0.0, 1.2);
            vec3 cMid = mix(vec3(1.1, 0.22, 0.05), vec3(1.15, 0.65, 0.16), ejUlt);
            vec3 cHot = mix(vec3(1.9, 0.72, 0.14), vec3(2.1, 1.65, 0.62), ejUlt);
            vec3 glow = mix(cMid, cHot, smoothstep(0.32, 0.82, g));
            totalEmissiveRadiance += (vec3(1.0) - exp(-glow * g)) * 1.15;
          }`,
        );
  };
  // T10a2：彈坑濺出岩片與碎石套用統一暖紫灰石材細節（保留底面熔岩餘熱，冷卻後與島石統一）
  applyUnifiedStoneRefinement(mat, {
    cacheKey: 't10a2-crater-ejecta',
    colorMix: 0.46,
    mossStrength: 0.25,
    grassStrength: 0.14,
    edgeWear: 0.32,
    bounceStrength: 0.36,
    rimStrength: 0.22,
  });
  return mat;
}

/**
 * 彈坑噴濺物管理器（僅 2 Draw Calls：翻起岩片 + 散落稜角岩；閒置無彈坑時為 0 Draw Calls）：
 * - 隕石坑與熔脈地裂在坑緣掀翻岩片並散佈稜角碎岩，初段底面泛熔岩餘熱，約 6 秒冷卻為焦岩永久保留。
 */
export class CraterEjecta {
  readonly group = new Group();
  private readonly slabGeo: BufferGeometry;
  private readonly rockGeo: BufferGeometry;
  private readonly material: MeshStandardMaterial;
  private readonly slabMesh: InstancedMesh;
  private readonly rockMesh: InstancedMesh;

  private readonly slabHeatArr = new Float32Array(MAX_SLABS * 2);
  private readonly rockHeatArr = new Float32Array(MAX_ROCKS * 2);
  private readonly slabHeatAttr: InstancedBufferAttribute;
  private readonly rockHeatAttr: InstancedBufferAttribute;

  private readonly slabSlots: EjectaSlot[];
  private readonly rockSlots: EjectaSlot[];
  private slabCursor = 0;
  private rockCursor = 0;
  private slabCount = 0;
  private rockCount = 0;
  private hasHot = false;

  private readonly tmpPos = new Vector3();
  private readonly tmpNorm = new Vector3();
  private readonly tmpScale = new Vector3();
  private readonly tmpQuat = new Quaternion();
  private readonly tmpTilt = new Quaternion();
  private readonly tmpEuler = new Euler();
  private readonly tmpMat = new Matrix4();
  private readonly tmpCol = new Color();
  private readonly upAxis = new Vector3(0, 1, 0);

  constructor() {
    this.group.name = 'craterEjecta';
    this.slabGeo = buildUpturnedSlabGeometry();
    this.rockGeo = buildAngularRockGeometry();
    this.slabHeatAttr = new InstancedBufferAttribute(this.slabHeatArr, 2);
    this.rockHeatAttr = new InstancedBufferAttribute(this.rockHeatArr, 2);
    this.slabHeatAttr.setUsage(DynamicDrawUsage);
    this.rockHeatAttr.setUsage(DynamicDrawUsage);
    this.slabGeo.setAttribute('aEjectaHeat', this.slabHeatAttr);
    this.rockGeo.setAttribute('aEjectaHeat', this.rockHeatAttr);

    this.material = createEjectaRockMaterial();

    this.slabMesh = new InstancedMesh(this.slabGeo, this.material, MAX_SLABS);
    this.slabMesh.name = 'craterUpturnedSlabs';
    this.slabMesh.castShadow = false;
    this.slabMesh.receiveShadow = true;
    this.slabMesh.frustumCulled = false;
    this.slabMesh.count = 0;
    this.slabMesh.visible = false;
    this.slabMesh.setColorAt(0, new Color('#3d3640'));

    this.rockMesh = new InstancedMesh(this.rockGeo, this.material, MAX_ROCKS);
    this.rockMesh.name = 'craterScatteredRocks';
    this.rockMesh.castShadow = false;
    this.rockMesh.receiveShadow = true;
    this.rockMesh.frustumCulled = false;
    this.rockMesh.count = 0;
    this.rockMesh.visible = false;
    this.rockMesh.setColorAt(0, new Color('#524a57'));

    this.slabSlots = Array.from({ length: MAX_SLABS }, () => ({ active: false, heat: 0, ultTint: 0 }));
    this.rockSlots = Array.from({ length: MAX_ROCKS }, () => ({ active: false, heat: 0, ultTint: 0 }));

    this.group.add(this.slabMesh, this.rockMesh);
  }

  get activeSlabs(): number { return this.slabCount; }
  get activeRocks(): number { return this.rockCount; }
  get drawCalls(): number { return (this.slabCount > 0 ? 1 : 0) + (this.rockCount > 0 ? 1 : 0); }

  private pushSlab(x: number, y: number, z: number, quat: Quaternion, sx: number, sy: number, sz: number, heat: number, ultTint: number, shade: number): void {
    const idx = this.slabCursor;
    this.slabCursor = (this.slabCursor + 1) % MAX_SLABS;
    this.tmpPos.set(x, y, z);
    this.tmpScale.set(sx, sy, sz);
    this.tmpMat.compose(this.tmpPos, quat, this.tmpScale);
    this.slabMesh.setMatrixAt(idx, this.tmpMat);
    this.tmpCol.setRGB(0.24 * shade, 0.21 * shade, 0.25 * shade);
    this.slabMesh.setColorAt(idx, this.tmpCol);
    const slot = this.slabSlots[idx]!;
    slot.active = true;
    slot.heat = heat;
    slot.ultTint = ultTint;
    this.slabHeatArr[idx * 2] = heat;
    this.slabHeatArr[idx * 2 + 1] = ultTint;
    if (this.slabCount < MAX_SLABS) this.slabCount++;
  }

  private pushRock(x: number, y: number, z: number, quat: Quaternion, sx: number, sy: number, sz: number, heat: number, ultTint: number, shade: number): void {
    const idx = this.rockCursor;
    this.rockCursor = (this.rockCursor + 1) % MAX_ROCKS;
    this.tmpPos.set(x, y, z);
    this.tmpScale.set(sx, sy, sz);
    this.tmpMat.compose(this.tmpPos, quat, this.tmpScale);
    this.rockMesh.setMatrixAt(idx, this.tmpMat);
    this.tmpCol.setRGB(0.32 * shade, 0.29 * shade, 0.34 * shade);
    this.rockMesh.setColorAt(idx, this.tmpCol);
    const slot = this.rockSlots[idx]!;
    slot.active = true;
    slot.heat = heat;
    slot.ultTint = ultTint;
    this.rockHeatArr[idx * 2] = heat;
    this.rockHeatArr[idx * 2 + 1] = ultTint;
    if (this.rockCount < MAX_ROCKS) this.rockCount++;
  }

  /** 依印記種類在坑緣或溝槽兩側生成翻起岩片與散落稜角岩 */
  spawnForStamp(
    kind: TerrainStampKind,
    cx: number,
    cz: number,
    radius: number,
    depth: number,
    dirX: number,
    dirZ: number,
    length: number,
    glassy: boolean,
  ): void {
    let rngState = ((cx * 73856093) ^ (cz * 19349663) ^ (radius * 83492791)) >>> 0;
    const INV_U32 = 1 / 4294967296;
    const ultTint = glassy ? 1.0 : 0.0;
    let addedSlab = false;
    let addedRock = false;

    if (kind === 'crater') {
      const slabN = Math.max(10, Math.min(20, Math.round(radius * 2.2)));
      const sizeMul = Math.max(0.65, Math.min(1.5, depth * 0.42));
      for (let i = 0; i < slabN; i++) {
        rngState = nextRng(rngState); const r0 = rngState * INV_U32;
        rngState = nextRng(rngState); const r1 = rngState * INV_U32;
        const ang = (i / slabN) * Math.PI * 2 + (r0 - 0.5) * 0.26;
        const r = radius * (0.94 + r1 * 0.26);
        const x = cx + Math.cos(ang) * r;
        const z = cz + Math.sin(ang) * r;
        if (!isInsideIslandSafe(x, z)) continue;
        const y = sampleIslandHeight(x, z) - 0.24 * sizeMul;
        const yaw = Math.atan2(cx - x, cz - z);
        rngState = nextRng(rngState); const tilt = 0.42 + (rngState * INV_U32) * 0.42;
        rngState = nextRng(rngState); const roll = (rngState * INV_U32 - 0.5) * 0.25;
        this.tmpEuler.set(-tilt, yaw, roll, 'YXZ');
        this.tmpQuat.setFromEuler(this.tmpEuler);
        rngState = nextRng(rngState); const sx = (0.72 + (rngState * INV_U32) * 0.65) * sizeMul;
        rngState = nextRng(rngState); const sy = (0.68 + (rngState * INV_U32) * 0.78) * sizeMul;
        rngState = nextRng(rngState); const sz = (0.65 + (rngState * INV_U32) * 0.55) * sizeMul;
        rngState = nextRng(rngState); const shade = 0.72 + (rngState * INV_U32) * 0.45;
        this.pushSlab(x, y, z, this.tmpQuat, sx, sy, sz, 0.95, ultTint, shade);
        addedSlab = true;
      }
      const rockN = Math.max(14, Math.min(28, Math.round(radius * 3.1)));
      const depthScale = Math.min(1.3, 0.75 + depth * 0.16);
      for (let i = 0; i < rockN; i++) {
        rngState = nextRng(rngState); const ang = (rngState * INV_U32) * Math.PI * 2;
        rngState = nextRng(rngState); const r = radius * (0.85 + (rngState * INV_U32) * 0.95);
        const x = cx + Math.cos(ang) * r;
        const z = cz + Math.sin(ang) * r;
        if (!isInsideIslandSafe(x, z)) continue;
        const y = sampleIslandHeight(x, z);
        sampleTerrainNormal(x, z, this.tmpNorm);
        this.tmpTilt.setFromUnitVectors(this.upAxis, this.tmpNorm);
        rngState = nextRng(rngState);
        this.tmpQuat.setFromAxisAngle(this.upAxis, (rngState * INV_U32) * Math.PI * 2).premultiply(this.tmpTilt);
        rngState = nextRng(rngState); const s = (0.38 + (rngState * INV_U32) * 0.85) * depthScale;
        rngState = nextRng(rngState); const sx = s * (0.85 + (rngState * INV_U32) * 0.4);
        rngState = nextRng(rngState); const sy = s * (0.65 + (rngState * INV_U32) * 0.45);
        rngState = nextRng(rngState); const sz = s * (0.85 + (rngState * INV_U32) * 0.4);
        rngState = nextRng(rngState); const shade = 0.75 + (rngState * INV_U32) * 0.45;
        this.pushRock(x, y - 0.05 * s, z, this.tmpQuat, sx, sy, sz, r < radius * 1.25 ? 0.75 : 0.2, ultTint, shade);
        addedRock = true;
      }
    } else if (kind === 'fissure') {
      const pairs = Math.max(6, Math.min(14, Math.round(length * 1.1)));
      const perpX = -dirZ;
      const perpZ = dirX;
      for (let i = 0; i < pairs; i++) {
        const along = ((i + 0.5) / pairs - 0.5) * length;
        const side = i % 2 === 0 ? 1 : -1;
        rngState = nextRng(rngState);
        const off = side * (radius * (0.62 + (rngState * INV_U32) * 0.45));
        const x = cx + dirX * along + perpX * off;
        const z = cz + dirZ * along + perpZ * off;
        if (!isInsideIslandSafe(x, z)) continue;
        const y = sampleIslandHeight(x, z) - 0.16;
        const yaw = Math.atan2(-perpX * side, -perpZ * side);
        rngState = nextRng(rngState); const tilt = 0.48 + (rngState * INV_U32) * 0.35;
        rngState = nextRng(rngState); const roll = (rngState * INV_U32 - 0.5) * 0.25;
        this.tmpEuler.set(-tilt, yaw, roll, 'YXZ');
        this.tmpQuat.setFromEuler(this.tmpEuler);
        rngState = nextRng(rngState); const sc = 0.55 + (rngState * INV_U32) * 0.45;
        rngState = nextRng(rngState); const shade = 0.7 + (rngState * INV_U32) * 0.4;
        this.pushSlab(x, y, z, this.tmpQuat, sc * 0.9, sc * 0.85, sc * 0.75, 1.0, ultTint, shade);
        addedSlab = true;
      }
    } else {
      // scorch 與 trench：點綴少量翻出的焦石與稜角碎岩
      const rockN = kind === 'scorch' ? 7 : 5;
      for (let i = 0; i < rockN; i++) {
        rngState = nextRng(rngState); const ang = (rngState * INV_U32) * Math.PI * 2;
        rngState = nextRng(rngState); const r = radius * (0.75 + (rngState * INV_U32) * 0.65);
        const x = cx + Math.cos(ang) * r;
        const z = cz + Math.sin(ang) * r;
        if (!isInsideIslandSafe(x, z)) continue;
        const y = sampleIslandHeight(x, z);
        rngState = nextRng(rngState);
        this.tmpQuat.setFromAxisAngle(this.upAxis, (rngState * INV_U32) * Math.PI * 2);
        rngState = nextRng(rngState); const s = 0.32 + (rngState * INV_U32) * 0.48;
        rngState = nextRng(rngState); const shade = 0.72 + (rngState * INV_U32) * 0.4;
        this.pushRock(x, y - 0.04, z, this.tmpQuat, s, s * 0.75, s, kind === 'scorch' ? 0.65 : 0.0, ultTint, shade);
        addedRock = true;
      }
    }

    if (addedSlab) {
      this.slabMesh.count = this.slabCount;
      this.slabMesh.visible = true;
      this.slabMesh.instanceMatrix.needsUpdate = true;
      if (this.slabMesh.instanceColor) this.slabMesh.instanceColor.needsUpdate = true;
      this.slabHeatAttr.needsUpdate = true;
      this.hasHot = true;
    }
    if (addedRock) {
      this.rockMesh.count = this.rockCount;
      this.rockMesh.visible = true;
      this.rockMesh.instanceMatrix.needsUpdate = true;
      if (this.rockMesh.instanceColor) this.rockMesh.instanceColor.needsUpdate = true;
      this.rockHeatAttr.needsUpdate = true;
      if (kind !== 'trench') this.hasHot = true;
    }
  }

  /** 約 6 秒內逐步冷卻翻起岩片與碎岩的熔岩底光，冷卻後零成本 */
  update(dt: number): void {
    if (!this.hasHot || dt <= 0) return;
    const decay = Math.exp(-Math.min(0.1, dt) / 2.05);
    let anyHot = false;
    let slabDirty = false;
    let rockDirty = false;

    for (let i = 0; i < this.slabCount; i++) {
      const s = this.slabSlots[i]!;
      if (s.heat <= 0) continue;
      s.heat *= decay;
      if (s.heat < 0.006) s.heat = 0;
      else anyHot = true;
      this.slabHeatArr[i * 2] = s.heat;
      slabDirty = true;
    }
    for (let i = 0; i < this.rockCount; i++) {
      const s = this.rockSlots[i]!;
      if (s.heat <= 0) continue;
      s.heat *= decay;
      if (s.heat < 0.006) s.heat = 0;
      else anyHot = true;
      this.rockHeatArr[i * 2] = s.heat;
      rockDirty = true;
    }
    if (slabDirty) this.slabHeatAttr.needsUpdate = true;
    if (rockDirty) this.rockHeatAttr.needsUpdate = true;
    this.hasHot = anyHot;
  }

  reset(): void {
    this.slabCursor = 0;
    this.rockCursor = 0;
    this.slabCount = 0;
    this.rockCount = 0;
    this.hasHot = false;
    for (const s of this.slabSlots) { s.active = false; s.heat = 0; }
    for (const s of this.rockSlots) { s.active = false; s.heat = 0; }
    this.slabHeatArr.fill(0);
    this.rockHeatArr.fill(0);
    this.slabMesh.count = 0;
    this.slabMesh.visible = false;
    this.rockMesh.count = 0;
    this.rockMesh.visible = false;
  }

  dispose(): void {
    this.slabGeo.dispose();
    this.rockGeo.dispose();
    this.material.dispose();
    this.slabMesh.dispose();
    this.rockMesh.dispose();
    this.group.clear();
  }
}
