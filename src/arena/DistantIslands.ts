import {
  Color, ConeGeometry, CylinderGeometry, DoubleSide, Group, InstancedMesh, Matrix4, PlaneGeometry, ShaderMaterial,
  Vector3,
} from 'three';

interface DistantIslandSpec {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  phase: number;
  waterfall?: { offsetX: number; offsetZ: number; width: number; height: number; yaw: number };
}

/** 9 座遠景浮空島（分佈在視野前方與兩側，高度錯落，其中 5 座帶流動瀑布） */
const DISTANT_ISLANDS: readonly DistantIslandSpec[] = [
  { x: -135, y: 16, z: -125, sx: 24, sy: 18, phase: 0.0, waterfall: { offsetX: 14, offsetZ: 12, width: 3.4, height: 42, yaw: 0.7 } },
  { x: 140, y: 24, z: -135, sx: 28, sy: 22, phase: 1.2, waterfall: { offsetX: -16, offsetZ: 14, width: 4.0, height: 50, yaw: -0.6 } },
  { x: -10, y: 28, z: -195, sx: 34, sy: 25, phase: 2.0, waterfall: { offsetX: 6, offsetZ: 24, width: 4.6, height: 56, yaw: 0.1 } },
  { x: -185, y: 4, z: 35, sx: 20, sy: 15, phase: 2.8, waterfall: { offsetX: 14, offsetZ: -4, width: 2.8, height: 34, yaw: 1.4 } },
  { x: 175, y: 10, z: 55, sx: 22, sy: 16, phase: 3.5, waterfall: { offsetX: -15, offsetZ: -6, width: 3.0, height: 36, yaw: -1.3 } },
  { x: -95, y: 22, z: 185, sx: 26, sy: 19, phase: 4.2 },
  { x: 110, y: 14, z: 170, sx: 23, sy: 17, phase: 5.0 },
  { x: 88, y: 6, z: -115, sx: 15, sy: 11, phase: 0.7 },
  { x: -85, y: 8, z: -98, sx: 14, sy: 10, phase: 1.9 },
];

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
  vec3 lit = uBaseColor * (mix(vec3(0.42, 0.36, 0.54), vec3(1.05, 0.92, 0.88), hemi) * 0.72 + vec3(1.1, 0.88, 0.68) * ndl * 0.75);
  // 夕陽暖金邊緣光，令遠景浮空島輪廓清晰立體
  float rim = pow(1.0 - max(dot(n, v), 0.0), 2.5) * (0.45 + 0.75 * max(dot(n, s), 0.0));
  vec3 col = lit + uSunRim * rim * 0.9;
  float d = max(0.0, length(vWorldPos - cameraPosition) - 55.0);
  float fogF = 1.0 - exp(-uFogDensity * uFogDensity * d * d);
  col = mix(col, uFogColor, fogF * 0.55);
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
  vec3 waterCol = mix(vec3(0.78, 0.86, 0.98), vec3(1.0, 0.92, 0.86), flow);
  float alpha = edgeX * fadeY * (0.48 + 0.42 * flow);
  if (alpha < 0.02) discard;
  gl_FragColor = vec4(waterCol, alpha);
}`,
  });
}

/** 遠景浮空島群與流動瀑布（共 3 個 InstancedMesh = 3 draw calls） */
export class DistantIslands {
  readonly group = new Group();
  private readonly rocks: InstancedMesh;
  private readonly caps: InstancedMesh;
  private readonly waterfalls: InstancedMesh;
  private readonly rockMat: ShaderMaterial;
  private readonly capMat: ShaderMaterial;
  private readonly waterfallMat: ShaderMaterial;
  private readonly wfIndices: number[] = [];
  private readonly dummy = new Matrix4();
  private readonly rot = new Matrix4();
  private readonly sc = new Matrix4();
  private readonly posVec = new Vector3();

  constructor(sunDir: Vector3) {
    this.group.name = 'distantIslands';

    const rockGeo = new ConeGeometry(1, 1.55, 8);
    rockGeo.rotateX(Math.PI);
    rockGeo.translate(0, -0.78, 0);
    this.rockMat = createRimIslandMaterial('#746578', sunDir);
    this.rocks = new InstancedMesh(rockGeo, this.rockMat, DISTANT_ISLANDS.length);

    const capGeo = new CylinderGeometry(0.96, 1.04, 0.3, 8);
    capGeo.translate(0, 0.12, 0);
    this.capMat = createRimIslandMaterial('#77a64d', sunDir);
    this.caps = new InstancedMesh(capGeo, this.capMat, DISTANT_ISLANDS.length);

    DISTANT_ISLANDS.forEach((d, idx) => {
      if (d.waterfall) this.wfIndices.push(idx);
    });
    const wfGeo = new PlaneGeometry(1, 1, 1, 1);
    wfGeo.translate(0, -0.5, 0);
    this.waterfallMat = createWaterfallMaterial();
    this.waterfalls = new InstancedMesh(wfGeo, this.waterfallMat, this.wfIndices.length);
    this.waterfalls.renderOrder = 3;

    this.update(0, 0);
    this.group.add(this.rocks, this.caps, this.waterfalls);
  }

  setAtmosphere(sunDir: Vector3, fogColor: string, fogDensity: number): void {
    for (const mat of [this.rockMat, this.capMat]) {
      (mat.uniforms['uSunDir']?.value as Vector3 | undefined)?.copy(sunDir).normalize();
      (mat.uniforms['uFogColor']?.value as Color | undefined)?.set(fogColor);
      if (mat.uniforms['uFogDensity']) mat.uniforms['uFogDensity'].value = fogDensity;
    }
  }

  update(dt: number, elapsed: number): void {
    const uTime = this.waterfallMat.uniforms['uTime'];
    if (uTime) uTime.value = (uTime.value as number) + dt;

    for (let i = 0; i < DISTANT_ISLANDS.length; i++) {
      const d = DISTANT_ISLANDS[i]!;
      const bob = Math.sin(elapsed * 0.35 + d.phase) * 1.1;
      this.posVec.set(d.x, d.y + bob, d.z);
      this.dummy.makeScale(d.sx, d.sy, d.sx);
      this.dummy.setPosition(this.posVec);
      this.rocks.setMatrixAt(i, this.dummy);
      this.caps.setMatrixAt(i, this.dummy);
    }
    this.rocks.instanceMatrix.needsUpdate = true;
    this.caps.instanceMatrix.needsUpdate = true;

    for (let wi = 0; wi < this.wfIndices.length; wi++) {
      const d = DISTANT_ISLANDS[this.wfIndices[wi]!]!;
      const wf = d.waterfall!;
      const bob = Math.sin(elapsed * 0.35 + d.phase) * 1.1;
      this.rot.makeRotationY(wf.yaw);
      this.sc.makeScale(wf.width, wf.height, 1);
      this.dummy.multiplyMatrices(this.rot, this.sc);
      this.dummy.setPosition(d.x + wf.offsetX, d.y + bob + 0.5, d.z + wf.offsetZ);
      this.waterfalls.setMatrixAt(wi, this.dummy);
    }
    this.waterfalls.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.rocks.geometry.dispose();
    this.caps.geometry.dispose();
    this.waterfalls.geometry.dispose();
    this.rockMat.dispose();
    this.capMat.dispose();
    this.waterfallMat.dispose();
  }
}
