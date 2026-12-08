import {
  Color, DoubleSide, Group, InstancedMesh, Matrix4, Mesh, PlaneGeometry, ShaderMaterial, Vector3,
} from 'three';
import type { QualityLevel } from '../render/Quality';
import { SATELLITE_ISLANDS } from './destruction/arenaBuildings';
import { appendCastleLayout } from './DistantCastleGeo';
import { addArchedBridge } from './distant/CastlePartsGeo';
import {
  createDistantMaterialPalette, type DistantMaterialPalette,
} from './distant/DistantDetailMaterial';
import {
  createDistantFoliage, type DistantFoliageHandle, type DistantTreePlacement,
} from './distant/DistantFoliage';
import {
  DISTANT_ISLAND_CONFIGS, MAIN_EDGE_WATERFALLS, type DistantIslandConfig,
} from './distant/DistantIslandLayout';
import { appendFloatingIsland } from './distant/FloatingIslandGeo';
import { ObjectAssembler } from './distant/ObjectAssembler';

const activeDistantInstances = new Set<DistantIslands>();

/** 供 ArenaLevel 同步切換遠景浮空島、松樹與瀑布畫質（低畫質隱藏最遠層並減少樹與瀑布實例） */
export function applyDistantIslandsQuality(level: QualityLevel): void {
  for (const inst of activeDistantInstances) {
    inst.applyQuality(level);
  }
}

/** 決定性 LCG，供各島邊緣散布手繪松樹群使用 */
function treeRng(seed: number): () => number {
  let s = (seed * 2654435761) >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** 建立升級版流動瀑布著色器（泡沫亮紋＋夕陽粉金反光＋大氣透視霧化） */
function createWaterfallMaterial(sunDir: Vector3): ShaderMaterial {
  return new ShaderMaterial({
    name: 'DistantWaterfall',
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: sunDir.clone().normalize() },
      uFogColor: { value: new Color('#b98fd4') },
      uFogDensity: { value: 0.0018 },
    },
    vertexShader: /* glsl */ `
varying vec2 vUv;
varying vec3 vWorldPos;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`,
    fragmentShader: /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uFogColor;
uniform float uFogDensity;
varying vec2 vUv;
varying vec3 vWorldPos;

void main() {
  float camDist = length(vWorldPos - cameraPosition);
  float detailLod = 1.0 - smoothstep(65.0, 210.0, camDist);

  float s1 = 0.5 + 0.5 * sin(vUv.x * 20.0 + sin(vUv.y * 8.0 + uTime * 3.4) * 1.2);
  float s2 = 0.5 + 0.5 * sin(vUv.x * 38.0 - uTime * 2.0 + vUv.y * 14.0);
  float flow = smoothstep(0.22, 0.88, s1 * 0.68 + mix(0.5, s2, detailLod) * 0.32);

  float crestFoam = smoothstep(0.80, 0.96, vUv.y) * 0.55;
  float edgeX = smoothstep(0.0, 0.24, vUv.x) * (1.0 - smoothstep(0.76, 1.0, vUv.x));
  float fadeY = smoothstep(0.0, 0.30, vUv.y) * (1.0 - smoothstep(0.94, 1.0, vUv.y));

  vec3 viewDir = normalize(vWorldPos - cameraPosition);
  float sunGlow = pow(max(dot(viewDir, normalize(uSunDir)), 0.0), 3.0) * 0.35;
  vec3 waterShadow = vec3(0.56, 0.66, 0.88);
  vec3 foamLit = vec3(0.95, 0.84, 0.82);
  vec3 col = mix(waterShadow, foamLit, clamp(flow * 0.72 + crestFoam, 0.0, 1.0));
  col += vec3(1.0, 0.86, 0.70) * sunGlow;

  float d = max(0.0, camDist - 50.0);
  float fogF = 1.0 - exp(-uFogDensity * uFogDensity * d * d);
  col = mix(col * 0.70, uFogColor * 0.62, clamp(fogF * 0.68, 0.0, 0.76));

  float alpha = edgeX * fadeY * (0.46 + 0.44 * flow + crestFoam * 0.25);
  if (alpha < 0.015) discard;
  gl_FragColor = vec4(col, alpha);
}`,
  });
}

/** 將單座遠景浮空島（含可選副島與跨島多孔楔石石拱橋）組裝寫入對應分層 ObjectAssembler */
function assembleDistantIsland(
  asm: ObjectAssembler,
  cfg: DistantIslandConfig,
  treesOut: DistantTreePlacement[],
): void {
  const topY = Math.min(1.4, cfg.radius * 0.055);
  const yaw = cfg.companion ? 0 : cfg.yaw;
  asm.setIslandTransform(cfg.x, cfg.y, cfg.z, yaw, cfg.phase, 0.65);

  appendFloatingIsland(asm, {
    radius: cfg.radius,
    depth: cfg.depth,
    seed: cfg.seed,
    detail: cfg.detail,
  });
  appendCastleLayout(asm, cfg.layout, cfg.radius, topY, cfg.detail);

  // 於高／中細節遠島草緣點綴手繪風松樹（依島嶼細節分級）
  if (cfg.detail !== 'low') {
    const rand = treeRng(cfg.seed + 511);
    const count = cfg.detail === 'high' ? 6 : 4;
    const minQ: QualityLevel = cfg.detail === 'high' ? 'low' : 'medium';
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + rand() * 0.5;
      const rr = cfg.radius * (0.76 + rand() * 0.14);
      const lx = Math.cos(a) * rr;
      const lz = Math.sin(a) * rr;
      const c = Math.cos(yaw);
      const s = Math.sin(yaw);
      treesOut.push({
        x: cfg.x + lx * c + lz * s,
        y: cfg.y + topY * 0.35,
        z: cfg.z - lx * s + lz * c,
        scale: (cfg.radius / 18) * (0.85 + rand() * 0.55),
        seed: cfg.seed + i * 37,
        bobPhase: cfg.phase,
        bobAmp: 0.65,
        minQuality: i % 2 === 0 ? minQ : 'medium',
      });
    }
  }

  if (cfg.companion) {
    const c = cfg.companion;
    const compTopY = Math.min(1.2, c.radius * 0.055);
    asm.setOffset(c.dx, c.dy, c.dz);
    appendFloatingIsland(asm, {
      radius: c.radius,
      depth: c.depth,
      seed: cfg.seed + 77,
      detail: cfg.detail,
    });
    appendCastleLayout(asm, c.layout, c.radius, compTopY, cfg.detail);
    asm.setOffset(0, 0, 0);

    const dist = Math.hypot(c.dx, c.dz);
    const ux = c.dx / Math.max(1, dist);
    const uz = c.dz / Math.max(1, dist);
    const startR = cfg.radius * 0.78;
    const endR = dist - c.radius * 0.76;
    addArchedBridge(
      asm,
      ux * startR, topY + 0.9, uz * startR,
      ux * endR, c.dy + compTopY + 0.9, uz * endR,
      c.bridgeWidth,
      c.bridgeArches,
      Math.max(12, c.depth * 0.68),
      true,
      cfg.detail,
    );
  }
}

/**
 * 4 層組裝式遠景浮空古堡島、多孔楔石拱橋、風動手繪松樹與流動瀑布系統：
 * - 承襲 stone-arch.js / angular-rock.js 的 assembleObject：大量細部零件賦予每件獨立頂點明暗 tone，
 *   按 6 種夕陽細節材質（rock / grass / stone / slate / accent / window）合併為單一 draw call。
 * - 分兩階群組：核心層（3 衛星島＋9 主角／中景島，6 draw calls）與極遠層（5 地平線島，6 draw calls，低畫質關閉）。
 * - 另配 1 draw call 手繪風動松樹（承襲 pine-tree.js）與 1 draw call 實例化瀑布，合計 14 draw calls（低畫質 8）。
 */
export class DistantIslands {
  readonly group = new Group();
  private readonly coreGroup = new Group();
  private readonly extraGroup = new Group();
  private readonly palette: DistantMaterialPalette;
  private readonly foliage: DistantFoliageHandle;
  private readonly waterfallMat: ShaderMaterial;
  private readonly islandMeshes: Mesh[] = [];
  private readonly waterfalls: InstancedMesh;
  private readonly wfIslands: DistantIslandConfig[] = [];
  private readonly coreWfCount: number;
  private readonly totalWfCount: number;
  private readonly dummy = new Matrix4();
  private readonly rot = new Matrix4();
  private readonly sc = new Matrix4();

  constructor(sunDir: Vector3) {
    this.group.name = 'distantIslands';
    this.coreGroup.name = 'distantCoreBatch';
    this.extraGroup.name = 'distantHorizonBatch';
    this.palette = createDistantMaterialPalette(sunDir);

    const coreFrontAsm = new ObjectAssembler();
    const coreFlankAsm = new ObjectAssembler();
    const extraFrontAsm = new ObjectAssembler();
    const extraRearAsm = new ObjectAssembler();
    const treePlacements: DistantTreePlacement[] = [];

    // 1) 3 座近景可踏衛星島（靜止 bobAmp = 0，嚴密對齊拱橋、可破壞古堡與 Rapier 圓柱碰撞）
    SATELLITE_ISLANDS.forEach((sat, idx) => {
      coreFrontAsm.setIslandTransform(sat.x, sat.topY, sat.z, 0, 0, 0);
      appendFloatingIsland(coreFrontAsm, {
        radius: sat.radius,
        depth: sat.depth,
        seed: 3001 + idx * 97,
        detail: 'high',
        isSatellite: true,
      });
      // 衛星島外緣避開橋頭與塔座點綴 3 棵風動手繪松樹
      const rand = treeRng(4001 + idx * 53);
      for (let t = 0; t < 3; t++) {
        const a = Math.PI * (0.85 + t * 0.42) + idx * 0.4;
        const rr = sat.radius * 0.84;
        treePlacements.push({
          x: sat.x + Math.cos(a) * rr,
          y: sat.topY - 0.08,
          z: sat.z + Math.sin(a) * rr,
          scale: 0.72 + rand() * 0.28,
          seed: 4100 + idx * 29 + t * 11,
          bobPhase: 0,
          bobAmp: 0,
          minQuality: t === 0 ? 'low' : 'medium',
        });
      }
    });

    // 2) 遠景 14 組（16 座）浮空古堡島群（依前後空間分區組裝，令鏡頭後方遠島可被視錐剔除）
    for (const cfg of DISTANT_ISLAND_CONFIGS) {
      const target = cfg.detail === 'low'
        ? (cfg.z > 0 ? extraRearAsm : extraFrontAsm)
        : (cfg.z > 0 ? coreFlankAsm : coreFrontAsm);
      assembleDistantIsland(target, cfg, treePlacements);
      if (cfg.waterfall) this.wfIslands.push(cfg);
    }

    const coreBatches = [
      coreFrontAsm.assembleMeshes(this.palette.materials, 'distantCoreFront'),
      coreFlankAsm.assembleMeshes(this.palette.materials, 'distantCoreFlank'),
    ];
    const extraBatches = [
      extraFrontAsm.assembleMeshes(this.palette.materials, 'distantExtraFront'),
      extraRearAsm.assembleMeshes(this.palette.materials, 'distantExtraRear'),
    ];
    for (const batch of coreBatches) {
      for (const m of batch.meshes) {
        // 近景衛星島與核心群接收主光源陰影，絕不投射陰影
        m.receiveShadow = true;
        m.castShadow = false;
        this.islandMeshes.push(m);
        this.coreGroup.add(m);
      }
    }
    for (const batch of extraBatches) {
      for (const m of batch.meshes) {
        m.castShadow = false;
        this.islandMeshes.push(m);
        this.extraGroup.add(m);
      }
    }
    this.group.add(this.coreGroup, this.extraGroup);

    // 3) 遠景風動手繪松樹群（1 draw call）
    this.foliage = createDistantFoliage(treePlacements, sunDir);
    this.group.add(this.foliage.mesh);

    // 4) 全景瀑布 InstancedMesh（主島 5 + 衛星島 3 + 遠景島瀑布）
    this.coreWfCount = MAIN_EDGE_WATERFALLS.length + SATELLITE_ISLANDS.length;
    this.totalWfCount = this.coreWfCount + this.wfIslands.length;
    const wfGeo = new PlaneGeometry(1, 1, 1, 1);
    wfGeo.translate(0, -0.5, 0);
    this.waterfallMat = createWaterfallMaterial(sunDir);
    this.waterfalls = new InstancedMesh(wfGeo, this.waterfallMat, this.totalWfCount);
    this.waterfalls.name = 'distantWaterfalls';
    this.waterfalls.renderOrder = 3;
    this.waterfalls.castShadow = false;
    this.waterfalls.frustumCulled = true;
    this.group.add(this.waterfalls);

    activeDistantInstances.add(this);
    this.applyQuality('medium');
    this.update(0, 0);
    this.waterfalls.computeBoundingSphere();
    if (this.waterfalls.boundingSphere) this.waterfalls.boundingSphere.radius += 2.5;
  }

  /** 依畫質切換遠景島嶼層數、松樹與瀑布實例數量 */
  applyQuality(level: QualityLevel): void {
    this.extraGroup.visible = level !== 'low';
    this.foliage.applyQuality(level);
    this.waterfalls.count = level === 'low' ? this.coreWfCount : this.totalWfCount;
  }

  setAtmosphere(sunDir: Vector3, fogColor: string, fogDensity: number): void {
    this.palette.setAtmosphere(sunDir, fogColor, fogDensity);
    this.foliage.setAtmosphere(sunDir, fogColor, fogDensity);
    (this.waterfallMat.uniforms['uSunDir']?.value as Vector3 | undefined)?.copy(sunDir).normalize();
    (this.waterfallMat.uniforms['uFogColor']?.value as Color | undefined)?.set(fogColor);
    if (this.waterfallMat.uniforms['uFogDensity']) {
      this.waterfallMat.uniforms['uFogDensity'].value = fogDensity;
    }
  }

  update(dt: number, elapsed: number): void {
    this.palette.update(elapsed);
    this.foliage.update(elapsed);
    const uTime = this.waterfallMat.uniforms['uTime'];
    if (uTime) uTime.value = (uTime.value as number) + dt;

    let wfCursor = 0;
    for (const mw of MAIN_EDGE_WATERFALLS) {
      this.rot.makeRotationY(mw.yaw);
      this.sc.makeScale(mw.width, mw.height, 1);
      this.dummy.multiplyMatrices(this.rot, this.sc);
      this.dummy.setPosition(mw.x, mw.y, mw.z);
      this.waterfalls.setMatrixAt(wfCursor++, this.dummy);
    }
    for (const sat of SATELLITE_ISLANDS) {
      const wf = sat.waterfall;
      this.rot.makeRotationY(wf.yaw);
      this.sc.makeScale(wf.width, wf.height, 1);
      this.dummy.multiplyMatrices(this.rot, this.sc);
      this.dummy.setPosition(sat.x + wf.offsetX, sat.topY - 0.1, sat.z + wf.offsetZ);
      this.waterfalls.setMatrixAt(wfCursor++, this.dummy);
    }
    for (let i = 0; i < this.wfIslands.length; i++) {
      const cfg = this.wfIslands[i]!;
      const wf = cfg.waterfall!;
      const bob = Math.sin(elapsed * 0.32 + cfg.phase) * 0.65;
      this.rot.makeRotationY(wf.yaw);
      this.sc.makeScale(wf.width, wf.height, 1);
      this.dummy.multiplyMatrices(this.rot, this.sc);
      this.dummy.setPosition(cfg.x + wf.offsetX, cfg.y + bob + 0.3, cfg.z + wf.offsetZ);
      this.waterfalls.setMatrixAt(wfCursor++, this.dummy);
    }
    this.waterfalls.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    activeDistantInstances.delete(this);
    for (const m of this.islandMeshes) m.geometry.dispose();
    this.waterfalls.dispose();
    this.waterfalls.geometry.dispose();
    this.palette.dispose();
    this.foliage.dispose();
    this.waterfallMat.dispose();
  }
}
