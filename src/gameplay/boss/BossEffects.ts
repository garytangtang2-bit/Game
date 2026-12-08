import {
  AdditiveBlending, BoxGeometry, Color, DynamicDrawUsage, Group, IcosahedronGeometry,
  InstancedBufferAttribute, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion,
  ShaderMaterial, Vector3,
} from 'three';

const MAX_DUST = 72;
const MAX_PEBBLES = 64;
const MAX_SPARKS = 48;

interface DustSlot {
  active: boolean;
  age: number;
  maxAge: number;
  px: number; py: number; pz: number;
  vx: number; vy: number; vz: number;
  baseScale: number;
  endScale: number;
  seed: number;
}

interface PebbleSlot {
  active: boolean;
  age: number;
  maxAge: number;
  px: number; py: number; pz: number;
  vx: number; vy: number; vz: number;
  rx: number; ry: number; rz: number;
  vrx: number; vry: number;
  groundY: number;
  scale: number;
}

interface SparkSlot {
  active: boolean;
  age: number;
  maxAge: number;
  px: number; py: number; pz: number;
  vx: number; vy: number; vz: number;
  scale: number;
}

const DUST_VERT = /* glsl */ `
attribute vec2 aDustMeta;
varying vec3 vNormalW;
varying vec3 vLocalP;
varying float vAge;
varying float vSeed;
void main() {
  vAge = aDustMeta.x;
  vSeed = aDustMeta.y;
  vLocalP = position;
  float ridge = sin(position.x * 5.2 + vSeed * 6.28) * cos(position.y * 4.8 - vAge * 4.0) * 0.14;
  vec3 displaced = position * (1.0 + ridge);
  vec4 wp = instanceMatrix * vec4(displaced, 1.0);
  vNormalW = normalize(mat3(instanceMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

/** 00GameDevs 不透明實體煙著色器（參考 meteor-strike.js toonCloudFrag：3 級色階＋噪聲 discard 侵蝕） */
const DUST_FRAG = /* glsl */ `
varying vec3 vNormalW;
varying vec3 vLocalP;
varying float vAge;
varying float vSeed;
float dHash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.11, 0.17, 0.23));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float dNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(dHash(i), dHash(i + vec3(1,0,0)), f.x), mix(dHash(i + vec3(0,1,0)), dHash(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(dHash(i + vec3(0,0,1)), dHash(i + vec3(1,0,1)), f.x), mix(dHash(i + vec3(0,1,1)), dHash(i + vec3(1,1,1)), f.x), f.y),
    f.z
  );
}
void main() {
  float n = dNoise(vLocalP * 3.8 + vec3(vSeed * 7.1, vAge * 2.2, vSeed * 3.3));
  float erode = smoothstep(0.42, 0.98, vAge);
  if (n < erode) discard;
  vec3 sun = normalize(vec3(0.45, 0.78, 0.42));
  float ndl = dot(normalize(vNormalW), sun) * 0.5 + 0.5;
  float band = smoothstep(0.28, 0.36, ndl) * 0.5 + smoothstep(0.62, 0.70, ndl) * 0.5;
  vec3 colDark = vec3(0.26, 0.22, 0.21);
  vec3 colMid = vec3(0.55, 0.49, 0.44);
  vec3 colLit = vec3(0.84, 0.76, 0.65);
  vec3 col = mix(colDark, colMid, clamp(band * 2.0, 0.0, 1.0));
  col = mix(col, colLit, clamp((band - 0.5) * 2.0, 0.0, 1.0));
  gl_FragColor = vec4(col, 1.0);
}
`;

const SPARK_VERT = /* glsl */ `
attribute float aSparkAge;
varying float vAge;
void main() {
  vAge = aSparkAge;
  vec4 wp = instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SPARK_FRAG = /* glsl */ `
varying float vAge;
void main() {
  float life = 1.0 - clamp(vAge, 0.0, 1.0);
  vec3 hot = mix(vec3(1.0, 0.16, 0.06), vec3(1.0, 0.92, 0.55), life * life);
  gl_FragColor = vec4(hot * (1.4 + life * 1.6), life);
}
`;

/**
 * Boss 物理動態專用粒子物件池（共 3 個 InstancedMesh，零每幀物件配置，開局 prewarm 編譯）：
 * 1) 不透明實體塵土團（00GameDevs toonCloud 寫法：步踏塵圈、砸地衝擊塵環、升起／死亡塵雲）
 * 2) 輕量彈跳細碎石（步踏與破土時拋物線彈跳、落地彈回）
 * 3) 狂暴岩縫火星（狂暴狀態自岩石關節縫持續噴出）
 */
export class BossEffects {
  readonly group = new Group();
  private readonly dustMesh: InstancedMesh;
  private readonly dustMetaAttr: InstancedBufferAttribute;
  private readonly pebbleMesh: InstancedMesh;
  private readonly sparkMesh: InstancedMesh;
  private readonly sparkAgeAttr: InstancedBufferAttribute;

  private readonly dustSlots: DustSlot[] = [];
  private readonly pebbleSlots: PebbleSlot[] = [];
  private readonly sparkSlots: SparkSlot[] = [];
  private dustCursor = 0;
  private pebbleCursor = 0;
  private sparkCursor = 0;

  private readonly tmpMat = new Matrix4();
  private readonly tmpPos = new Vector3();
  private readonly tmpQuat = new Quaternion();
  private readonly tmpScale = new Vector3();
  private readonly tmpAxis = new Vector3(0, 1, 0);
  private readonly hideMat = new Matrix4().makeScale(0, 0, 0);

  constructor() {
    this.group.name = 'bossEffectsPool';

    const dustGeo = new IcosahedronGeometry(0.62, 1);
    const dustMeta = new Float32Array(MAX_DUST * 2);
    this.dustMetaAttr = new InstancedBufferAttribute(dustMeta, 2);
    this.dustMetaAttr.setUsage(DynamicDrawUsage);
    dustGeo.setAttribute('aDustMeta', this.dustMetaAttr);
    const dustMat = new ShaderMaterial({
      vertexShader: DUST_VERT,
      fragmentShader: DUST_FRAG,
      transparent: false,
      depthWrite: true,
    });
    this.dustMesh = new InstancedMesh(dustGeo, dustMat, MAX_DUST);
    this.dustMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.dustMesh.frustumCulled = false;
    this.dustMesh.visible = false;

    const pebbleGeo = new IcosahedronGeometry(0.22, 0);
    const pebbleMat = new MeshStandardMaterial({
      color: new Color('#5c524b'),
      roughness: 0.94,
      metalness: 0.04,
      flatShading: true,
    });
    this.pebbleMesh = new InstancedMesh(pebbleGeo, pebbleMat, MAX_PEBBLES);
    this.pebbleMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.pebbleMesh.frustumCulled = false;
    this.pebbleMesh.visible = false;

    const sparkGeo = new BoxGeometry(0.08, 0.34, 0.08);
    const sparkAges = new Float32Array(MAX_SPARKS);
    this.sparkAgeAttr = new InstancedBufferAttribute(sparkAges, 1);
    this.sparkAgeAttr.setUsage(DynamicDrawUsage);
    sparkGeo.setAttribute('aSparkAge', this.sparkAgeAttr);
    const sparkMat = new ShaderMaterial({
      vertexShader: SPARK_VERT,
      fragmentShader: SPARK_FRAG,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    });
    this.sparkMesh = new InstancedMesh(sparkGeo, sparkMat, MAX_SPARKS);
    this.sparkMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.visible = false;

    this.group.add(this.dustMesh, this.pebbleMesh, this.sparkMesh);

    for (let i = 0; i < MAX_DUST; i++) {
      this.dustMesh.setMatrixAt(i, this.hideMat);
      this.dustSlots.push({
        active: false, age: 0, maxAge: 1, px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0,
        baseScale: 1, endScale: 2, seed: (i * 0.37) % 1,
      });
    }
    for (let i = 0; i < MAX_PEBBLES; i++) {
      this.pebbleMesh.setMatrixAt(i, this.hideMat);
      this.pebbleSlots.push({
        active: false, age: 0, maxAge: 1, px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0,
        rx: 0, ry: 0, rz: 0, vrx: 0, vry: 0, groundY: 0, scale: 1,
      });
    }
    for (let i = 0; i < MAX_SPARKS; i++) {
      this.sparkMesh.setMatrixAt(i, this.hideMat);
      this.sparkSlots.push({
        active: false, age: 0, maxAge: 1, px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0, scale: 1,
      });
    }
    this.dustMesh.instanceMatrix.needsUpdate = true;
    this.pebbleMesh.instanceMatrix.needsUpdate = true;
    this.sparkMesh.instanceMatrix.needsUpdate = true;
  }

  /** 開局預熱：強制 3 個粒子 InstancedMesh 顯示並完成著色器編譯與 GPU PSO 連結 */
  setWarmupVisible(visible: boolean, pos?: Vector3): void {
    if (visible && pos) {
      this.tmpPos.copy(pos);
      this.tmpQuat.identity();
      this.tmpScale.setScalar(0.25);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.dustMesh.setMatrixAt(0, this.tmpMat);
      this.pebbleMesh.setMatrixAt(0, this.tmpMat);
      this.sparkMesh.setMatrixAt(0, this.tmpMat);
      this.dustMesh.instanceMatrix.needsUpdate = true;
      this.pebbleMesh.instanceMatrix.needsUpdate = true;
      this.sparkMesh.instanceMatrix.needsUpdate = true;
      this.dustMesh.visible = true;
      this.pebbleMesh.visible = true;
      this.sparkMesh.visible = true;
    } else {
      this.reset();
    }
  }

  /** 腳步重踏／砸地衝擊／崩塌塵土圈（向外擴散並隨年齡噪聲侵蝕消散） */
  spawnDustRing(center: Vector3, count: number, ringRadius: number, outwardSpeed: number, scale = 1.0): void {
    this.dustMesh.visible = true;
    for (let k = 0; k < count; k++) {
      const idx = this.dustCursor;
      this.dustCursor = (this.dustCursor + 1) % MAX_DUST;
      const s = this.dustSlots[idx]!;
      const a = (k / Math.max(1, count)) * Math.PI * 2 + (idx % 7) * 0.19;
      const ca = Math.cos(a), sa = Math.sin(a);
      s.active = true;
      s.age = 0;
      s.maxAge = 0.72 + (idx % 5) * 0.11;
      s.px = center.x + ca * ringRadius;
      s.py = center.y + 0.25 + (idx % 3) * 0.12;
      s.pz = center.z + sa * ringRadius;
      s.vx = ca * outwardSpeed * (0.8 + (idx % 4) * 0.12);
      s.vy = 0.9 + (idx % 4) * 0.38;
      s.vz = sa * outwardSpeed * (0.8 + ((idx + 1) % 4) * 0.12);
      s.baseScale = (0.45 + (idx % 3) * 0.14) * scale;
      s.endScale = (1.55 + (idx % 4) * 0.26) * scale;
      s.seed = ((idx * 17) % 100) / 100;
    }
  }

  /** 細碎石彈起（拋物線受重力並落地反彈一次） */
  spawnPebbles(center: Vector3, count: number, spreadSpeed: number, scale = 1.0): void {
    this.pebbleMesh.visible = true;
    for (let k = 0; k < count; k++) {
      const idx = this.pebbleCursor;
      this.pebbleCursor = (this.pebbleCursor + 1) % MAX_PEBBLES;
      const s = this.pebbleSlots[idx]!;
      const a = (k / Math.max(1, count)) * Math.PI * 2 + (idx * 0.61);
      const r = 0.35 + (idx % 5) * 0.25;
      s.active = true;
      s.age = 0;
      s.maxAge = 1.15 + (idx % 4) * 0.22;
      s.px = center.x + Math.cos(a) * r;
      s.py = center.y + 0.18;
      s.pz = center.z + Math.sin(a) * r;
      s.vx = Math.cos(a) * spreadSpeed * (0.55 + (idx % 5) * 0.16);
      s.vy = 2.8 + spreadSpeed * (0.48 + (idx % 3) * 0.22);
      s.vz = Math.sin(a) * spreadSpeed * (0.55 + ((idx + 2) % 5) * 0.16);
      s.rx = idx; s.ry = idx * 0.7; s.rz = idx * 0.3;
      s.vrx = 4 + (idx % 5) * 1.4;
      s.vry = 3 + ((idx + 2) % 5) * 1.3;
      s.groundY = center.y;
      s.scale = (0.65 + (idx % 5) * 0.2) * scale;
    }
  }

  /** 狂暴岩縫噴出火星 */
  spawnCreviceSparks(origin: Vector3, count: number, spreadSpeed = 4.2): void {
    this.sparkMesh.visible = true;
    for (let k = 0; k < count; k++) {
      const idx = this.sparkCursor;
      this.sparkCursor = (this.sparkCursor + 1) % MAX_SPARKS;
      const s = this.sparkSlots[idx]!;
      const a = (idx * 2.39996) + k * 0.85;
      s.active = true;
      s.age = 0;
      s.maxAge = 0.55 + (idx % 5) * 0.12;
      s.px = origin.x + Math.cos(a) * 0.45;
      s.py = origin.y + ((idx % 5) - 2) * 0.25;
      s.pz = origin.z + Math.sin(a) * 0.45;
      s.vx = Math.cos(a) * spreadSpeed * (0.5 + (idx % 4) * 0.22);
      s.vy = 2.4 + (idx % 4) * 1.35;
      s.vz = Math.sin(a) * spreadSpeed * (0.5 + ((idx + 1) % 4) * 0.22);
      s.scale = 0.8 + (idx % 4) * 0.28;
    }
  }

  update(dt: number): void {
    if (dt <= 0) return;
    let dustAlive = 0;
    for (let i = 0; i < MAX_DUST; i++) {
      const s = this.dustSlots[i]!;
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.maxAge) {
        s.active = false;
        this.dustMesh.setMatrixAt(i, this.hideMat);
        continue;
      }
      dustAlive++;
      const t = s.age / s.maxAge;
      const drag = Math.max(0, 1 - dt * 2.6);
      s.vx *= drag; s.vz *= drag; s.vy *= Math.max(0, 1 - dt * 1.2);
      s.px += s.vx * dt; s.py += s.vy * dt; s.pz += s.vz * dt;
      const sc = s.baseScale + (s.endScale - s.baseScale) * Math.sqrt(t);
      this.tmpPos.set(s.px, s.py, s.pz);
      this.tmpQuat.setFromAxisAngle(this.tmpAxis, s.seed * 6.28 + t * 1.1);
      this.tmpScale.set(sc, sc * 0.72, sc);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.dustMesh.setMatrixAt(i, this.tmpMat);
      this.dustMetaAttr.setXY(i, t, s.seed);
    }
    this.dustMesh.visible = dustAlive > 0;
    if (dustAlive > 0) {
      this.dustMesh.instanceMatrix.needsUpdate = true;
      this.dustMetaAttr.needsUpdate = true;
    }

    let pebAlive = 0;
    for (let i = 0; i < MAX_PEBBLES; i++) {
      const s = this.pebbleSlots[i]!;
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.maxAge) {
        s.active = false;
        this.pebbleMesh.setMatrixAt(i, this.hideMat);
        continue;
      }
      pebAlive++;
      s.vy -= 18.5 * dt;
      s.px += s.vx * dt; s.py += s.vy * dt; s.pz += s.vz * dt;
      if (s.py < s.groundY + 0.1) {
        s.py = s.groundY + 0.1;
        s.vy = Math.abs(s.vy) * 0.34;
        s.vx *= 0.65; s.vz *= 0.65;
      }
      s.rx += s.vrx * dt; s.ry += s.vry * dt;
      const fade = s.age > s.maxAge - 0.3 ? Math.max(0.01, (s.maxAge - s.age) / 0.3) : 1;
      this.tmpPos.set(s.px, s.py, s.pz);
      this.tmpQuat.setFromAxisAngle(this.tmpAxis, s.ry);
      this.tmpScale.setScalar(s.scale * fade);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.pebbleMesh.setMatrixAt(i, this.tmpMat);
    }
    this.pebbleMesh.visible = pebAlive > 0;
    if (pebAlive > 0) this.pebbleMesh.instanceMatrix.needsUpdate = true;

    let sparkAlive = 0;
    for (let i = 0; i < MAX_SPARKS; i++) {
      const s = this.sparkSlots[i]!;
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.maxAge) {
        s.active = false;
        this.sparkMesh.setMatrixAt(i, this.hideMat);
        continue;
      }
      sparkAlive++;
      const t = s.age / s.maxAge;
      s.vy -= 4.2 * dt;
      s.px += s.vx * dt; s.py += s.vy * dt; s.pz += s.vz * dt;
      this.tmpPos.set(s.px, s.py, s.pz);
      this.tmpQuat.identity();
      const sc = s.scale * (1 - t * 0.55);
      this.tmpScale.set(sc, sc * (1.2 + Math.abs(s.vy) * 0.15), sc);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.sparkMesh.setMatrixAt(i, this.tmpMat);
      this.sparkAgeAttr.setX(i, t);
    }
    this.sparkMesh.visible = sparkAlive > 0;
    if (sparkAlive > 0) {
      this.sparkMesh.instanceMatrix.needsUpdate = true;
      this.sparkAgeAttr.needsUpdate = true;
    }
  }

  reset(): void {
    for (let i = 0; i < MAX_DUST; i++) {
      this.dustSlots[i]!.active = false;
      this.dustMesh.setMatrixAt(i, this.hideMat);
    }
    for (let i = 0; i < MAX_PEBBLES; i++) {
      this.pebbleSlots[i]!.active = false;
      this.pebbleMesh.setMatrixAt(i, this.hideMat);
    }
    for (let i = 0; i < MAX_SPARKS; i++) {
      this.sparkSlots[i]!.active = false;
      this.sparkMesh.setMatrixAt(i, this.hideMat);
    }
    this.dustMesh.instanceMatrix.needsUpdate = true;
    this.pebbleMesh.instanceMatrix.needsUpdate = true;
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    this.dustMesh.visible = false;
    this.pebbleMesh.visible = false;
    this.sparkMesh.visible = false;
  }

  dispose(): void {
    this.dustMesh.geometry.dispose();
    (this.dustMesh.material as ShaderMaterial).dispose();
    this.pebbleMesh.geometry.dispose();
    (this.pebbleMesh.material as MeshStandardMaterial).dispose();
    this.sparkMesh.geometry.dispose();
    (this.sparkMesh.material as ShaderMaterial).dispose();
    this.group.clear();
  }
}
