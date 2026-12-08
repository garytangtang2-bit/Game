import {
  Group, InstancedBufferAttribute, InstancedMesh, Matrix4, PlaneGeometry,
  Quaternion, SphereGeometry, Vector3,
} from 'three';
import {
  buildMushroomCloudGeometry, createFireballCoreMaterial, createFireballOuterMaterial,
  createMushroomCloudMaterial, createWarningCircleMaterial,
} from './MeteorBlastShaders';

const UP = new Vector3(0, 1, 0);
const MAX_SLOTS = 6;

interface WarnSlot {
  active: boolean;
  pos: Vector3;
  diameter: number;
  age: number;
  duration: number;
}

/**
 * 隕石法陣期間的地面紅色預警圈物件池（1 draw call InstancedMesh，零每幀 GC）：
 * 清晰標示 14 m 落點爆區與收斂倒數環，令玩家與對手都能及時閃避。
 */
export class MeteorWarningPool {
  readonly mesh: InstancedMesh;
  private readonly mat = createWarningCircleMaterial();
  private readonly alphas = new Float32Array(MAX_SLOTS);
  private readonly progresses = new Float32Array(MAX_SLOTS);
  private readonly alphaAttr: InstancedBufferAttribute;
  private readonly progAttr: InstancedBufferAttribute;
  private readonly slots: WarnSlot[] = [];
  private cursor = 0;
  private readonly m4 = new Matrix4();
  private readonly zero = new Matrix4().makeScale(0, 0, 0);
  private readonly quat = new Quaternion();
  private readonly sc = new Vector3();

  constructor() {
    const geo = new PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    this.alphaAttr = new InstancedBufferAttribute(this.alphas, 1);
    this.progAttr = new InstancedBufferAttribute(this.progresses, 1);
    geo.setAttribute('aAlpha', this.alphaAttr);
    geo.setAttribute('aProgress', this.progAttr);
    this.mesh = new InstancedMesh(geo, this.mat, MAX_SLOTS);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    for (let i = 0; i < MAX_SLOTS; i++) {
      this.slots.push({ active: false, pos: new Vector3(), diameter: 14, age: 0, duration: 1.8 });
      this.mesh.setMatrixAt(i, this.zero);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  spawn(x: number, y: number, z: number, diameter: number, duration: number): void {
    const s = this.slots[this.cursor]!;
    this.cursor = (this.cursor + 1) % MAX_SLOTS;
    s.active = true;
    s.pos.set(x, y, z);
    s.diameter = diameter;
    s.age = 0;
    s.duration = Math.max(0.2, duration);
  }

  update(dt: number, elapsed: number): void {
    this.mat.uniforms['uTime']!.value = elapsed;
    let dirty = false;
    for (let i = 0; i < MAX_SLOTS; i++) {
      const s = this.slots[i]!;
      if (!s.active) continue;
      dirty = true;
      s.age += dt;
      if (s.age >= s.duration) {
        s.active = false;
        this.alphas[i] = 0;
        this.mesh.setMatrixAt(i, this.zero);
        continue;
      }
      const p = s.age / s.duration;
      const expand = 0.85 + Math.min(1, p * 6.0) * 0.15;
      this.sc.set(s.diameter * expand, 1, s.diameter * expand);
      this.m4.compose(s.pos, this.quat, this.sc);
      this.mesh.setMatrixAt(i, this.m4);
      this.progresses[i] = p;
      this.alphas[i] = Math.min(1, p * 8.0) * (p > 0.92 ? (1 - p) / 0.08 : 1.0);
    }
    if (dirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.alphaAttr.needsUpdate = true;
      this.progAttr.needsUpdate = true;
    }
  }

  reset(): void {
    for (let i = 0; i < MAX_SLOTS; i++) {
      this.slots[i]!.active = false;
      this.alphas[i] = 0;
      this.mesh.setMatrixAt(i, this.zero);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}

interface BlastSlot {
  active: boolean;
  pos: Vector3;
  age: number;
  duration: number;
  maxRadius: number;
  yaw: number;
}

/**
 * 隕石落地雙層半球火球爆炸池（外層橙黃翻捲火球＋內層白熱閃芯 = 2 draw calls，零每幀 GC）：
 * 0.62 秒內急速膨脹至半徑 9.6 m（15 m 外過肩鏡頭高度 ≥ 40% 畫面）後消散。
 */
export class MeteorFireballPool {
  readonly group = new Group();
  private readonly outerMesh: InstancedMesh;
  private readonly coreMesh: InstancedMesh;
  private readonly outerMat = createFireballOuterMaterial();
  private readonly coreMat = createFireballCoreMaterial();
  private readonly outerAlphas = new Float32Array(MAX_SLOTS);
  private readonly coreAlphas = new Float32Array(MAX_SLOTS);
  private readonly progresses = new Float32Array(MAX_SLOTS);
  private readonly outerAlphaAttr: InstancedBufferAttribute;
  private readonly coreAlphaAttr: InstancedBufferAttribute;
  private readonly outerProgAttr: InstancedBufferAttribute;
  private readonly coreProgAttr: InstancedBufferAttribute;
  private readonly slots: BlastSlot[] = [];
  private cursor = 0;
  private readonly m4 = new Matrix4();
  private readonly zero = new Matrix4().makeScale(0, 0, 0);
  private readonly quat = new Quaternion();
  private readonly sc = new Vector3();

  constructor() {
    const outerGeo = new SphereGeometry(1, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.52);
    this.outerAlphaAttr = new InstancedBufferAttribute(this.outerAlphas, 1);
    this.outerProgAttr = new InstancedBufferAttribute(this.progresses, 1);
    outerGeo.setAttribute('aAlpha', this.outerAlphaAttr);
    outerGeo.setAttribute('aProgress', this.outerProgAttr);
    this.outerMesh = new InstancedMesh(outerGeo, this.outerMat, MAX_SLOTS);
    this.outerMesh.frustumCulled = false;
    this.outerMesh.renderOrder = 7;

    const coreGeo = new SphereGeometry(1, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.52);
    this.coreAlphaAttr = new InstancedBufferAttribute(this.coreAlphas, 1);
    this.coreProgAttr = new InstancedBufferAttribute(this.progresses, 1);
    coreGeo.setAttribute('aAlpha', this.coreAlphaAttr);
    coreGeo.setAttribute('aProgress', this.coreProgAttr);
    this.coreMesh = new InstancedMesh(coreGeo, this.coreMat, MAX_SLOTS);
    this.coreMesh.frustumCulled = false;
    this.coreMesh.renderOrder = 8;

    this.group.add(this.outerMesh, this.coreMesh);
    for (let i = 0; i < MAX_SLOTS; i++) {
      this.slots.push({ active: false, pos: new Vector3(), age: 0, duration: 0.62, maxRadius: 9.6, yaw: 0 });
      this.outerMesh.setMatrixAt(i, this.zero);
      this.coreMesh.setMatrixAt(i, this.zero);
    }
    this.outerMesh.instanceMatrix.needsUpdate = true;
    this.coreMesh.instanceMatrix.needsUpdate = true;
  }

  spawn(x: number, y: number, z: number, maxRadius = 9.6, duration = 0.62): void {
    const s = this.slots[this.cursor]!;
    this.cursor = (this.cursor + 1) % MAX_SLOTS;
    s.active = true;
    s.pos.set(x, y - 0.15, z);
    s.age = 0;
    s.duration = duration;
    s.maxRadius = maxRadius;
    s.yaw = Math.random() * Math.PI * 2;
  }

  update(dt: number, elapsed: number): void {
    this.outerMat.uniforms['uTime']!.value = elapsed;
    this.coreMat.uniforms['uTime']!.value = elapsed;
    let dirty = false;
    for (let i = 0; i < MAX_SLOTS; i++) {
      const s = this.slots[i]!;
      if (!s.active) continue;
      dirty = true;
      s.age += dt;
      if (s.age >= s.duration) {
        s.active = false;
        this.outerAlphas[i] = 0;
        this.coreAlphas[i] = 0;
        this.outerMesh.setMatrixAt(i, this.zero);
        this.coreMesh.setMatrixAt(i, this.zero);
        continue;
      }
      const p = s.age / s.duration;
      const easeOut = 1 - Math.pow(1 - p, 3.0);
      const r = 2.0 + (s.maxRadius - 2.0) * easeOut;
      this.quat.setFromAxisAngle(UP, s.yaw + p * 0.9);
      this.sc.set(r, r * (1.02 + p * 0.12), r);
      this.m4.compose(s.pos, this.quat, this.sc);
      this.outerMesh.setMatrixAt(i, this.m4);

      // 中心白黃熱核包覆於外球前表（1.02x），僅靠高次 Fresnel 聚焦中心並於前 0.35 進度快速收束
      const coreR = r * 1.02;
      this.sc.set(coreR, coreR * (1.02 + p * 0.12), coreR);
      this.m4.compose(s.pos, this.quat, this.sc);
      this.coreMesh.setMatrixAt(i, this.m4);

      this.progresses[i] = p;
      this.outerAlphas[i] = Math.min(1, p * 16.0) * Math.pow(1 - p, 0.55);
      this.coreAlphas[i] = Math.pow(Math.max(0, 1 - p * 2.5), 1.35) * 0.92;
    }
    if (dirty) {
      this.outerMesh.instanceMatrix.needsUpdate = true;
      this.coreMesh.instanceMatrix.needsUpdate = true;
      this.outerAlphaAttr.needsUpdate = true;
      this.coreAlphaAttr.needsUpdate = true;
      this.outerProgAttr.needsUpdate = true;
      this.coreProgAttr.needsUpdate = true;
    }
  }

  reset(): void {
    for (let i = 0; i < MAX_SLOTS; i++) {
      this.slots[i]!.active = false;
      this.outerAlphas[i] = 0;
      this.coreAlphas[i] = 0;
      this.outerMesh.setMatrixAt(i, this.zero);
      this.coreMesh.setMatrixAt(i, this.zero);
    }
    this.outerMesh.instanceMatrix.needsUpdate = true;
    this.coreMesh.instanceMatrix.needsUpdate = true;
    this.outerAlphaAttr.needsUpdate = true;
    this.coreAlphaAttr.needsUpdate = true;
  }

  dispose(): void {
    this.outerMesh.geometry.dispose();
    this.coreMesh.geometry.dispose();
    this.outerMat.dispose();
    this.coreMat.dispose();
  }
}

/**
 * 隕石落地蘑菇雲煙柱池（1 draw call InstancedMesh，零每幀 GC）：
 * 撞地後升至 15 m 高度並展開傘冠，底部映照橙紅火光，3 秒平順消散。
 */
export class MeteorMushroomPool {
  readonly mesh: InstancedMesh;
  private readonly mat = createMushroomCloudMaterial();
  private readonly alphas = new Float32Array(MAX_SLOTS);
  private readonly progresses = new Float32Array(MAX_SLOTS);
  private readonly alphaAttr: InstancedBufferAttribute;
  private readonly progAttr: InstancedBufferAttribute;
  private readonly slots: BlastSlot[] = [];
  private cursor = 0;
  private readonly m4 = new Matrix4();
  private readonly zero = new Matrix4().makeScale(0, 0, 0);
  private readonly quat = new Quaternion();
  private readonly sc = new Vector3();

  constructor() {
    const geo = buildMushroomCloudGeometry();
    this.alphaAttr = new InstancedBufferAttribute(this.alphas, 1);
    this.progAttr = new InstancedBufferAttribute(this.progresses, 1);
    geo.setAttribute('aAlpha', this.alphaAttr);
    geo.setAttribute('aProgress', this.progAttr);
    this.mesh = new InstancedMesh(geo, this.mat, MAX_SLOTS);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    for (let i = 0; i < MAX_SLOTS; i++) {
      this.slots.push({ active: false, pos: new Vector3(), age: 0, duration: 3.0, maxRadius: 15.0, yaw: 0 });
      this.mesh.setMatrixAt(i, this.zero);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  spawn(x: number, y: number, z: number, maxHeight = 15.0, duration = 3.0): void {
    const s = this.slots[this.cursor]!;
    this.cursor = (this.cursor + 1) % MAX_SLOTS;
    s.active = true;
    s.pos.set(x, y - 0.1, z);
    s.age = 0;
    s.duration = duration;
    s.maxRadius = maxHeight; // 借用欄位儲存最大升空高度 15 m
    s.yaw = Math.random() * Math.PI * 2;
  }

  update(dt: number, elapsed: number): void {
    this.mat.uniforms['uTime']!.value = elapsed;
    let dirty = false;
    for (let i = 0; i < MAX_SLOTS; i++) {
      const s = this.slots[i]!;
      if (!s.active) continue;
      dirty = true;
      s.age += dt;
      if (s.age >= s.duration) {
        s.active = false;
        this.alphas[i] = 0;
        this.mesh.setMatrixAt(i, this.zero);
        continue;
      }
      const p = s.age / s.duration;
      // 前 0.9 秒快速衝升至 15 m，隨後傘冠緩緩橫向膨脹並於 3 秒淡散
      const rise = 1 - Math.pow(1 - Math.min(1, p * 2.2), 2.4);
      const h = 3.2 + (s.maxRadius - 3.2) * rise + p * 1.4;
      const w = 6.5 + rise * 7.2 + p * 3.2;
      this.quat.setFromAxisAngle(UP, s.yaw + p * 0.45);
      this.sc.set(w, h, w);
      this.m4.compose(s.pos, this.quat, this.sc);
      this.mesh.setMatrixAt(i, this.m4);

      this.progresses[i] = p;
      const fadeIn = Math.min(1, p * 9.0);
      const fadeOut = Math.pow(1 - p, 1.15);
      this.alphas[i] = fadeIn * fadeOut;
    }
    if (dirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.alphaAttr.needsUpdate = true;
      this.progAttr.needsUpdate = true;
    }
  }

  reset(): void {
    for (let i = 0; i < MAX_SLOTS; i++) {
      this.slots[i]!.active = false;
      this.alphas[i] = 0;
      this.mesh.setMatrixAt(i, this.zero);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}
