import {
  Color, DoubleSide, Group, InstancedMesh, Matrix4, Mesh, PlaneGeometry, ShaderMaterial, Vector3,
} from 'three';
import { SATELLITE_ISLANDS } from './destruction/arenaBuildings';
import { appendCastleLayout, createDistantIslandMaterial } from './DistantCastleGeo';
import { addArchedBridge } from './distant/CastlePartsGeo';
import {
  DISTANT_ISLAND_CONFIGS, MAIN_EDGE_WATERFALLS, type DistantIslandConfig,
} from './distant/DistantIslandLayout';
import { appendFloatingIsland } from './distant/FloatingIslandGeo';
import { MeshBuilder } from './distant/MeshBuilder';

interface BobbingIslandEntry {
  readonly mesh: Mesh;
  readonly baseY: number;
  readonly phase: number;
  readonly amp: number;
}

/** 建立升級版流動瀑布著色器（泡沫亮紋＋夕陽粉金反光＋底部水霧消融＋大氣遠距霧化） */
function createWaterfallMaterial(sunDir: Vector3): ShaderMaterial {
  return new ShaderMaterial({
    name: 'DistantWaterfall',
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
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

  // 緩慢向下傾瀉的泡沫水簾（遠距柔化高頻防閃爍）
  float s1 = 0.5 + 0.5 * sin(vUv.x * 20.0 + sin(vUv.y * 8.0 + uTime * 3.4) * 1.2);
  float s2 = 0.5 + 0.5 * sin(vUv.x * 38.0 - uTime * 2.0 + vUv.y * 14.0);
  float flow = smoothstep(0.22, 0.88, s1 * 0.68 + mix(0.5, s2, detailLod) * 0.32);

  // 頂部跌水白沫與底部散入雲海的柔和霧氣
  float crestFoam = smoothstep(0.80, 0.96, vUv.y) * 0.55;
  float edgeX = smoothstep(0.0, 0.24, vUv.x) * (1.0 - smoothstep(0.76, 1.0, vUv.x));
  float fadeY = smoothstep(0.0, 0.30, vUv.y) * (1.0 - smoothstep(0.94, 1.0, vUv.y));

  vec3 viewDir = normalize(vWorldPos - cameraPosition);
  float sunGlow = pow(max(dot(viewDir, normalize(uSunDir)), 0.0), 3.0) * 0.35;
  vec3 waterShadow = vec3(0.56, 0.66, 0.88);
  vec3 foamLit = vec3(0.95, 0.84, 0.82);
  vec3 col = mix(waterShadow, foamLit, clamp(flow * 0.72 + crestFoam, 0.0, 1.0));
  col += vec3(1.0, 0.86, 0.70) * sunGlow;

  // 隨距離融入大氣紫霧
  float d = max(0.0, camDist - 50.0);
  float fogF = 1.0 - exp(-uFogDensity * uFogDensity * d * d);
  col = mix(col * 0.72, uFogColor * 0.64, clamp(fogF * 0.65, 0.0, 0.72));

  float alpha = edgeX * fadeY * (0.46 + 0.44 * flow + crestFoam * 0.25);
  if (alpha < 0.015) discard;
  gl_FragColor = vec4(col, alpha);
}`,
  });
}

/** 將單座遠景浮空島（含可選副島與跨島多孔石拱橋）合併建構為單一網格 */
function buildDistantIslandMesh(cfg: DistantIslandConfig, mat: ShaderMaterial): Mesh {
  const mb = new MeshBuilder();
  const topY = Math.min(1.4, cfg.radius * 0.055);
  appendFloatingIsland(mb, {
    radius: cfg.radius,
    depth: cfg.depth,
    seed: cfg.seed,
    detail: cfg.detail,
  });
  appendCastleLayout(mb, cfg.layout, cfg.radius, topY);

  if (cfg.companion) {
    const c = cfg.companion;
    const compTopY = Math.min(1.2, c.radius * 0.055);
    mb.setOffset(c.dx, c.dy, c.dz);
    appendFloatingIsland(mb, {
      radius: c.radius,
      depth: c.depth,
      seed: cfg.seed + 77,
      detail: cfg.detail,
    });
    appendCastleLayout(mb, c.layout, c.radius, compTopY);
    mb.setOffset(0, 0, 0);

    // 於主島與副島邊緣之間架設跨雲海多孔石拱橋（含深垂橋墩與紅旗）
    const dist = Math.hypot(c.dx, c.dz);
    const ux = c.dx / Math.max(1, dist);
    const uz = c.dz / Math.max(1, dist);
    const startR = cfg.radius * 0.78;
    const endR = dist - c.radius * 0.76;
    addArchedBridge(
      mb,
      ux * startR, topY + 0.9, uz * startR,
      ux * endR, c.dy + compTopY + 0.9, uz * endR,
      c.bridgeWidth,
      c.bridgeArches,
      Math.max(12, c.depth * 0.68),
      true,
    );
  }

  const mesh = new Mesh(mb.toGeometry(), mat);
  mesh.name = `distantIsland_${cfg.id}`;
  mesh.position.set(cfg.x, cfg.y, cfg.z);
  // 附副島橋組已依世界向量定位，不旋轉外殼以免破壞橋向
  mesh.rotation.y = cfg.companion ? 0 : cfg.yaw;
  return mesh;
}

/**
 * 4 層立體浮空島群、多樣化遠景古堡、跨島拱橋與瀑布系統：
 * - 第 1 層：3 座近景衛星島（寫實階梯岩壁＋外懸草帽＋懸刺垂根，精確對齊可破壞建築與橋面）
 * - 第 2–4 層：14 組（共 16 座）獨一無二浮空古堡島＋2 條跨島石拱橋，每組合併為單一網格
 * - 全部共用 1 個風格化著色器材質與 1 個瀑布 InstancedMesh，僅約 18 個 draw calls
 */
export class DistantIslands {
  readonly group = new Group();
  private readonly islandMat: ShaderMaterial;
  private readonly waterfallMat: ShaderMaterial;
  private readonly islandMeshes: Mesh[] = [];
  private readonly bobbing: BobbingIslandEntry[] = [];
  private readonly waterfalls: InstancedMesh;
  private readonly wfIslands: DistantIslandConfig[] = [];
  private readonly dummy = new Matrix4();
  private readonly rot = new Matrix4();
  private readonly sc = new Matrix4();

  constructor(sunDir: Vector3) {
    this.group.name = 'distantIslands';
    this.islandMat = createDistantIslandMaterial(sunDir);

    // 1) 近景 3 座衛星浮空島（靜止不動，嚴密對齊主島石拱橋、可破壞古堡與 Rapier 碰撞圓柱）
    SATELLITE_ISLANDS.forEach((sat, idx) => {
      const mb = new MeshBuilder();
      appendFloatingIsland(mb, {
        radius: sat.radius,
        depth: sat.depth,
        seed: 3001 + idx * 97,
        detail: 'high',
        isSatellite: true,
      });
      const mesh = new Mesh(mb.toGeometry(), this.islandMat);
      mesh.name = `satelliteIsland_${sat.id}`;
      mesh.position.set(sat.x, sat.topY, sat.z);
      this.islandMeshes.push(mesh);
      this.group.add(mesh);
    });

    // 2) 第 2–4 層遠景浮空古堡島群（每組合併岩層、草帽、垂刺、古堡、尖頂、紅旗與拱橋）
    for (const cfg of DISTANT_ISLAND_CONFIGS) {
      const mesh = buildDistantIslandMesh(cfg, this.islandMat);
      this.islandMeshes.push(mesh);
      this.group.add(mesh);
      this.bobbing.push({ mesh, baseY: cfg.y, phase: cfg.phase, amp: 0.65 });
      if (cfg.waterfall) this.wfIslands.push(cfg);
    }

    // 3) 全景瀑布 InstancedMesh（主島懸崖 5 條 + 衛星島 3 條 + 遠景主角島瀑布）
    const totalWf = MAIN_EDGE_WATERFALLS.length + SATELLITE_ISLANDS.length + this.wfIslands.length;
    const wfGeo = new PlaneGeometry(1, 1, 1, 1);
    wfGeo.translate(0, -0.5, 0);
    this.waterfallMat = createWaterfallMaterial(sunDir);
    this.waterfalls = new InstancedMesh(wfGeo, this.waterfallMat, totalWf);
    this.waterfalls.name = 'distantWaterfalls';
    this.waterfalls.renderOrder = 3;
    this.waterfalls.frustumCulled = false;
    this.group.add(this.waterfalls);

    this.update(0, 0);
  }

  setAtmosphere(sunDir: Vector3, fogColor: string, fogDensity: number): void {
    for (const mat of [this.islandMat, this.waterfallMat]) {
      (mat.uniforms['uSunDir']?.value as Vector3 | undefined)?.copy(sunDir).normalize();
      (mat.uniforms['uFogColor']?.value as Color | undefined)?.set(fogColor);
      if (mat.uniforms['uFogDensity']) mat.uniforms['uFogDensity'].value = fogDensity;
    }
  }

  update(dt: number, elapsed: number): void {
    const uTime = this.waterfallMat.uniforms['uTime'];
    if (uTime) uTime.value = (uTime.value as number) + dt;

    // 遠景浮空島緩慢平穩浮沉（低頻平滑，絕不抖動）
    for (let i = 0; i < this.bobbing.length; i++) {
      const b = this.bobbing[i]!;
      b.mesh.position.y = b.baseY + Math.sin(elapsed * 0.32 + b.phase) * b.amp;
    }

    // 更新全部瀑布變換矩陣（遠景瀑布跟隨所屬浮空島起伏）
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
    for (const m of this.islandMeshes) m.geometry.dispose();
    this.waterfalls.geometry.dispose();
    this.islandMat.dispose();
    this.waterfallMat.dispose();
  }
}
