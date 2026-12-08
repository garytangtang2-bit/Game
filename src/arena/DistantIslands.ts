import {
  Color, ConeGeometry, CylinderGeometry, DoubleSide, Group, InstancedMesh, Matrix4, PlaneGeometry, ShaderMaterial,
  Vector3,
} from 'three';
import { SATELLITE_ISLANDS } from './destruction/arenaBuildings';
import { buildDistantCastleSilhouetteGeo, createDistantCastleMaterial } from './DistantCastleGeo';

interface DistantIslandSpec {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  phase: number;
  yaw?: number;
  hasCastle?: boolean;
  waterfall?: { offsetX: number; offsetZ: number; width: number; height: number; yaw: number };
}

/** 15 座層次遠景浮空島（移開正中擋視線巨島，左右分層並露開夕陽雲海走廊） */
const DISTANT_ISLANDS: readonly DistantIslandSpec[] = [
  // 左上懸空小孤島（呼應目標圖左上角帶瀑布浮空島）
  { x: -92, y: 24, z: -132, sx: 14, sy: 16, phase: 0.2, yaw: 0.45, hasCastle: true, waterfall: { offsetX: 8, offsetZ: 8, width: 2.2, height: 38, yaw: 0.6 } },
  // 中遠景左右分層島群（中間留出寬闊雲海與夕陽走廊）
  { x: -118, y: 5, z: -96, sx: 21, sy: 16, phase: 1.0, yaw: 0.55, hasCastle: true, waterfall: { offsetX: 12, offsetZ: 10, width: 2.8, height: 38, yaw: 0.7 } },
  { x: 112, y: 8, z: -102, sx: 22, sy: 17, phase: 1.5, yaw: -0.55, hasCastle: true, waterfall: { offsetX: -12, offsetZ: 10, width: 3.0, height: 42, yaw: -0.6 } },
  { x: -72, y: 2, z: -158, sx: 20, sy: 15, phase: 2.1, yaw: 0.35, hasCastle: true, waterfall: { offsetX: 10, offsetZ: 11, width: 2.6, height: 36, yaw: 0.45 } },
  { x: 76, y: 4, z: -152, sx: 21, sy: 16, phase: 0.7, yaw: -0.75, hasCastle: true, waterfall: { offsetX: -10, offsetZ: 12, width: 2.6, height: 38, yaw: -0.45 } },
  // 地平線深處層疊古堡群（低伏於雲海之上，絕不遮擋前景視線）
  { x: -18, y: -3, z: -222, sx: 26, sy: 18, phase: 2.4, yaw: 0.15, hasCastle: true, waterfall: { offsetX: 8, offsetZ: 16, width: 3.6, height: 44, yaw: 0.1 } },
  { x: 34, y: -1, z: -206, sx: 22, sy: 16, phase: 3.1, yaw: -0.3, hasCastle: true },
  { x: -146, y: 14, z: -188, sx: 28, sy: 20, phase: 1.4, yaw: 0.3, hasCastle: true },
  { x: 152, y: 16, z: -184, sx: 28, sy: 20, phase: 2.7, yaw: -0.35, hasCastle: true },
  { x: -102, y: -2, z: -248, sx: 30, sy: 20, phase: 3.9, yaw: 0.25, hasCastle: true },
  { x: 108, y: 0, z: -242, sx: 30, sy: 20, phase: 4.5, yaw: -0.25, hasCastle: true },
  // 兩側與後方環景浮空島
  { x: -145, y: 6, z: 18, sx: 20, sy: 15, phase: 2.8, yaw: 1.4, hasCastle: true, waterfall: { offsetX: 12, offsetZ: -4, width: 2.6, height: 34, yaw: 1.4 } },
  { x: 142, y: 9, z: 32, sx: 22, sy: 16, phase: 3.5, yaw: -1.3, hasCastle: true, waterfall: { offsetX: -13, offsetZ: -5, width: 2.8, height: 36, yaw: -1.3 } },
  { x: -88, y: 14, z: 145, sx: 24, sy: 17, phase: 4.2, yaw: 2.6, hasCastle: true },
  { x: 96, y: 10, z: 138, sx: 22, sy: 16, phase: 5.0, yaw: -2.4, hasCastle: true },
];

/** 主島懸崖邊緣直落雲海的 5 條瀑布（貼合 36 m 新懸崖半徑） */
const MAIN_EDGE_WATERFALLS = [
  { x: -29, y: -1.5, z: -23, width: 2.6, height: 32, yaw: 0.82 },
  { x: 29, y: -1.5, z: -23, width: 2.8, height: 34, yaw: -0.82 },
  { x: 3, y: -1.8, z: -37.5, width: 3.0, height: 36, yaw: 0.06 },
  { x: -35.5, y: -1.6, z: 4, width: 2.4, height: 30, yaw: 1.45 },
  { x: 35.5, y: -1.6, z: 2, width: 2.4, height: 30, yaw: -1.45 },
] as const;

/** 建立帶夕陽邊緣光（rim lighting）的遠景島材質 */
function createRimIslandMaterial(baseHex: string, sunDir: Vector3): ShaderMaterial {
  return new ShaderMaterial({
    name: 'DistantIslandRim',
    uniforms: {
      uBaseColor: { value: new Color(baseHex) },
      uSunDir: { value: sunDir.clone().normalize() },
      uSunRim: { value: new Color('#ffcb8a') },
      uFogColor: { value: new Color('#d9a4bc') },
      uFogDensity: { value: 0.0014 },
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
  vec3 lit = uBaseColor * (mix(vec3(0.28, 0.28, 0.52), vec3(0.92, 0.82, 0.90), hemi) * 0.68 + vec3(1.05, 0.78, 0.52) * ndl * 0.68);
  // 夕陽暖金邊緣光，令遠景浮空島輪廓清晰立體（乘 0.58 補償 LUT gamma 修復防過曝）
  float rim = pow(1.0 - max(dot(n, v), 0.0), 2.5) * (0.38 + 0.65 * max(dot(n, s), 0.0));
  vec3 col = (lit + uSunRim * rim * 0.62) * 0.62;
  float d = max(0.0, length(vWorldPos - cameraPosition) - 55.0);
  float fogF = 1.0 - exp(-uFogDensity * uFogDensity * d * d);
  col = mix(col, uFogColor * 0.64, fogF * 0.55);
  gl_FragColor = vec4(col, 1.0);
}`,
  });
}

/** 建立條狀流動瀑布 ShaderMaterial（白色水沫＋夕陽暖粉金反光） */
function createWaterfallMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    name: 'DistantWaterfall',
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
}`,
    fragmentShader: /* glsl */ `
uniform float uTime;
varying vec2 vUv;
void main() {
  // 縱向條紋向下流動
  float streak1 = 0.5 + 0.5 * sin(vUv.x * 26.0 + sin(vUv.y * 10.0 + uTime * 3.8) * 1.4);
  float streak2 = 0.5 + 0.5 * sin(vUv.x * 48.0 - uTime * 2.2 + vUv.y * 18.0);
  float flow = smoothstep(0.25, 0.9, streak1 * 0.65 + streak2 * 0.35);
  // 左右邊緣與底部漸隱為水霧
  float edgeX = smoothstep(0.0, 0.22, vUv.x) * (1.0 - smoothstep(0.78, 1.0, vUv.x));
  float fadeY = smoothstep(0.0, 0.26, vUv.y) * (1.0 - smoothstep(0.92, 1.0, vUv.y));
  vec3 waterCol = mix(vec3(0.54, 0.64, 0.82), vec3(0.82, 0.74, 0.72), flow);
  float alpha = edgeX * fadeY * (0.48 + 0.42 * flow);
  if (alpha < 0.02) discard;
  gl_FragColor = vec4(waterCol, alpha);
}`,
  });
}

/** 衛星與遠景浮空島群、古堡剪影與流動瀑布（共 4 個 InstancedMesh = 4 draw calls） */
export class DistantIslands {
  readonly group = new Group();
  private readonly rocks: InstancedMesh;
  private readonly caps: InstancedMesh;
  private readonly castles: InstancedMesh;
  private readonly waterfalls: InstancedMesh;
  private readonly rockMat: ShaderMaterial;
  private readonly capMat: ShaderMaterial;
  private readonly castleMat: ShaderMaterial;
  private readonly waterfallMat: ShaderMaterial;
  private readonly wfIndices: number[] = [];
  private readonly castleIndices: number[] = [];
  private readonly dummy = new Matrix4();
  private readonly rot = new Matrix4();
  private readonly sc = new Matrix4();
  private readonly posVec = new Vector3();

  constructor(sunDir: Vector3) {
    this.group.name = 'distantIslands';
    const totalIslands = SATELLITE_ISLANDS.length + DISTANT_ISLANDS.length;

    const rockGeo = new ConeGeometry(1, 1.55, 8);
    rockGeo.rotateX(Math.PI);
    rockGeo.translate(0, -0.78, 0);
    this.rockMat = createRimIslandMaterial('#877c74', sunDir);
    this.rocks = new InstancedMesh(rockGeo, this.rockMat, totalIslands);

    const capGeo = new CylinderGeometry(0.96, 1.04, 0.32, 8);
    capGeo.translate(0, 0.12, 0);
    this.capMat = createRimIslandMaterial('#6a7e4a', sunDir);
    this.caps = new InstancedMesh(capGeo, this.capMat, totalIslands);

    DISTANT_ISLANDS.forEach((d, idx) => {
      if (d.waterfall) this.wfIndices.push(idx);
      if (d.hasCastle) this.castleIndices.push(idx);
    });

    const castleGeo = buildDistantCastleSilhouetteGeo();
    this.castleMat = createDistantCastleMaterial(sunDir);
    this.castles = new InstancedMesh(castleGeo, this.castleMat, Math.max(1, this.castleIndices.length));
    this.castles.frustumCulled = false;

    const totalWf = MAIN_EDGE_WATERFALLS.length + SATELLITE_ISLANDS.length + this.wfIndices.length;
    const wfGeo = new PlaneGeometry(1, 1, 1, 1);
    wfGeo.translate(0, -0.5, 0);
    this.waterfallMat = createWaterfallMaterial();
    this.waterfalls = new InstancedMesh(wfGeo, this.waterfallMat, totalWf);
    this.waterfalls.renderOrder = 3;
    this.waterfalls.frustumCulled = false;

    this.update(0, 0);
    this.group.add(this.rocks, this.caps, this.castles, this.waterfalls);
  }

  setAtmosphere(sunDir: Vector3, fogColor: string, fogDensity: number): void {
    for (const mat of [this.rockMat, this.capMat, this.castleMat]) {
      (mat.uniforms['uSunDir']?.value as Vector3 | undefined)?.copy(sunDir).normalize();
      (mat.uniforms['uFogColor']?.value as Color | undefined)?.set(fogColor);
      if (mat.uniforms['uFogDensity']) mat.uniforms['uFogDensity'].value = fogDensity;
    }
  }

  update(dt: number, elapsed: number): void {
    const uTime = this.waterfallMat.uniforms['uTime'];
    if (uTime) uTime.value = (uTime.value as number) + dt;

    // 1) 近景 3 座衛星浮空島（固定不動，嚴密對齊拱橋與可破壞建築）
    let islandCursor = 0;
    for (const sat of SATELLITE_ISLANDS) {
      this.posVec.set(sat.x, sat.topY - 0.25, sat.z);
      this.dummy.makeScale(sat.radius, sat.depth / 1.55, sat.radius);
      this.dummy.setPosition(this.posVec);
      this.rocks.setMatrixAt(islandCursor, this.dummy);
      this.dummy.makeScale(sat.radius, 1.0, sat.radius);
      this.dummy.setPosition(this.posVec);
      this.caps.setMatrixAt(islandCursor, this.dummy);
      islandCursor++;
    }

    // 2) 遠景浮空島（緩慢起伏）與島頂古堡剪影（修訂草帽厚度，避免巨型綠柱蓋住天空）
    for (let i = 0; i < DISTANT_ISLANDS.length; i++) {
      const d = DISTANT_ISLANDS[i]!;
      const bob = Math.sin(elapsed * 0.35 + d.phase) * 0.9;
      this.posVec.set(d.x, d.y + bob, d.z);
      this.dummy.makeScale(d.sx, d.sy, d.sx);
      this.dummy.setPosition(this.posVec);
      this.rocks.setMatrixAt(islandCursor, this.dummy);
      const capH = Math.min(2.6, d.sy * 0.14);
      this.dummy.makeScale(d.sx, capH, d.sx);
      this.dummy.setPosition(this.posVec);
      this.caps.setMatrixAt(islandCursor, this.dummy);
      islandCursor++;
    }
    this.rocks.instanceMatrix.needsUpdate = true;
    this.caps.instanceMatrix.needsUpdate = true;

    for (let ci = 0; ci < this.castleIndices.length; ci++) {
      const d = DISTANT_ISLANDS[this.castleIndices[ci]!]!;
      const bob = Math.sin(elapsed * 0.35 + d.phase) * 0.9;
      const capH = Math.min(2.6, d.sy * 0.14);
      this.rot.makeRotationY(d.yaw ?? 0);
      this.sc.makeScale(d.sx * 0.92, d.sx * 0.92, d.sx * 0.92);
      this.dummy.multiplyMatrices(this.rot, this.sc);
      this.dummy.setPosition(d.x, d.y + bob + capH * 0.25, d.z);
      this.castles.setMatrixAt(ci, this.dummy);
    }
    this.castles.instanceMatrix.needsUpdate = true;

    // 3) 全部瀑布（主島邊緣 + 衛星島邊緣 + 遠景島邊緣）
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
    for (let wi = 0; wi < this.wfIndices.length; wi++) {
      const d = DISTANT_ISLANDS[this.wfIndices[wi]!]!;
      const wf = d.waterfall!;
      const bob = Math.sin(elapsed * 0.35 + d.phase) * 1.0;
      this.rot.makeRotationY(wf.yaw);
      this.sc.makeScale(wf.width, wf.height, 1);
      this.dummy.multiplyMatrices(this.rot, this.sc);
      this.dummy.setPosition(d.x + wf.offsetX, d.y + bob + 0.5, d.z + wf.offsetZ);
      this.waterfalls.setMatrixAt(wfCursor++, this.dummy);
    }
    this.waterfalls.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.rocks.geometry.dispose();
    this.caps.geometry.dispose();
    this.castles.geometry.dispose();
    this.waterfalls.geometry.dispose();
    this.rockMat.dispose();
    this.capMat.dispose();
    this.castleMat.dispose();
    this.waterfallMat.dispose();
  }
}
