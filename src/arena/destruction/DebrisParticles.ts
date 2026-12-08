import {
  Color, DoubleSide, DynamicDrawUsage, Euler, Group, InstancedBufferAttribute, InstancedBufferGeometry,
  InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, PlaneGeometry, Quaternion, ShaderMaterial,
  TetrahedronGeometry, Vector3,
} from 'three';
import type { QualityLevel } from '../../render/Quality';

interface DustSlot {
  active: boolean;
  age: number;
  life: number;
  startScale: number;
  endScale: number;
  maxAlpha: number;
  px: number; py: number; pz: number;
  vx: number; vy: number; vz: number;
  rot: number; vRot: number;
  warmth: number;
  seed: number;
}

interface ChipSlot {
  active: boolean;
  age: number;
  life: number;
  sx: number; sy: number; sz: number;
  px: number; py: number; pz: number;
  vx: number; vy: number; vz: number;
  rx: number; ry: number; rz: number;
  vrx: number; vry: number; vrz: number;
}

/** 建立夕陽暖灰柔邊塵雲公告板著色器（無硬邊多邊形，帶夕陽上緣暖光與底部冷紫灰陰影） */
function createSoftDustMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    name: 'DestructionSoftDust',
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    uniforms: {
      uSunLitColor: { value: new Color('#f2bc95') },
      uBodyColor: { value: new Color('#a69696') },
      uShadowColor: { value: new Color('#6d617a') },
    },
    vertexShader: /* glsl */ `
attribute vec4 aPosScale;
attribute vec4 aMeta;
varying vec2 vUv;
varying vec3 vMeta;
void main() {
  vUv = uv;
  vMeta = vec3(aMeta.x, aMeta.z, aMeta.w);
  float sc = aPosScale.w;
  if (sc <= 0.0001 || aMeta.x <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float ca = cos(aMeta.y);
  float sa = sin(aMeta.y);
  vec2 rp = vec2(position.x * ca - position.y * sa, position.x * sa + position.y * ca) * sc;
  // 由 viewMatrix 抽取鏡頭右向與上向基底，零 CPU 矩陣運算完成公告板朝向
  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 worldPos = aPosScale.xyz + camRight * rp.x + camUp * rp.y;
  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}`,
    fragmentShader: /* glsl */ `
uniform vec3 uSunLitColor;
uniform vec3 uBodyColor;
uniform vec3 uShadowColor;
varying vec2 vUv;
varying vec3 vMeta;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r2 = dot(p, p);
  if (r2 >= 1.0) discard;
  // 多團柔雲疊合出蓬鬆不規則塵煙輪廓
  float seed = vMeta.z;
  vec2 o1 = vec2(sin(seed * 6.28) * 0.22, cos(seed * 6.28) * 0.18);
  vec2 o2 = vec2(cos(seed * 9.7) * 0.24, -sin(seed * 8.1) * 0.20);
  float d0 = smoothstep(1.0, 0.15, sqrt(r2));
  float d1 = smoothstep(0.76, 0.05, length(p - o1));
  float d2 = smoothstep(0.72, 0.05, length(p - o2));
  float puff = clamp(d0 * 0.65 + (d1 + d2) * 0.28, 0.0, 1.0);
  float softAlpha = puff * puff * vMeta.x;
  if (softAlpha < 0.008) discard;
  // 左上夕陽暖照＋底部冷灰紫背光漸層
  float sunGrad = clamp(p.y * 0.45 - p.x * 0.35 + 0.52, 0.0, 1.0);
  vec3 baseCol = mix(uShadowColor, uBodyColor, smoothstep(0.0, 0.58, sunGrad));
  vec3 col = mix(baseCol, uSunLitColor, smoothstep(0.42, 0.96, sunGrad) * (0.55 + 0.45 * vMeta.y));
  gl_FragColor = vec4(col, softAlpha);
}`,
  });
}

/**
 * 破壞塵土雲與細石屑物件池（2 draw calls，開局全量預熱，遊戲中零 new 物件與零 shader 編譯）：
 * - 軟粒子塵雲（InstancedBufferGeometry 公告板）：爆炸／倒塌維持 2–4 秒緩慢擴散淡出，落地揚起細塵
 * - 細石屑（尖角四面體 InstancedMesh）：隨爆炸與碎裂飛濺翻滾
 */
export class DebrisParticles {
  readonly group = new Group();
  private readonly dustGeo: InstancedBufferGeometry;
  private readonly dustMat: ShaderMaterial;
  private readonly dustMesh: Mesh;
  private readonly dustPosScaleArr: Float32Array;
  private readonly dustMetaArr: Float32Array;
  private readonly dustPosScaleAttr: InstancedBufferAttribute;
  private readonly dustMetaAttr: InstancedBufferAttribute;
  private readonly chipMesh: InstancedMesh;
  private readonly dustSlots: DustSlot[];
  private readonly chipSlots: ChipSlot[];
  private dustCursor = 0;
  private chipCursor = 0;
  private densityScale = 1.0;

  private readonly m = new Matrix4();
  private readonly p = new Vector3();
  private readonly q = new Quaternion();
  private readonly e = new Euler();
  private readonly s = new Vector3();
  private readonly zeroMat = new Matrix4().makeScale(0, 0, 0);
  private readonly tmpCol = new Color();

  constructor(maxDust = 300, maxChips = 360) {
    this.group.name = 'debrisParticles';

    const quad = new PlaneGeometry(2, 2);
    this.dustGeo = new InstancedBufferGeometry();
    this.dustGeo.index = quad.index;
    this.dustGeo.setAttribute('position', quad.getAttribute('position'));
    this.dustGeo.setAttribute('uv', quad.getAttribute('uv'));
    this.dustGeo.instanceCount = maxDust;

    this.dustPosScaleArr = new Float32Array(maxDust * 4);
    this.dustMetaArr = new Float32Array(maxDust * 4);
    this.dustPosScaleAttr = new InstancedBufferAttribute(this.dustPosScaleArr, 4);
    this.dustMetaAttr = new InstancedBufferAttribute(this.dustMetaArr, 4);
    this.dustPosScaleAttr.setUsage(DynamicDrawUsage);
    this.dustMetaAttr.setUsage(DynamicDrawUsage);
    this.dustGeo.setAttribute('aPosScale', this.dustPosScaleAttr);
    this.dustGeo.setAttribute('aMeta', this.dustMetaAttr);

    this.dustMat = createSoftDustMaterial();
    this.dustMesh = new Mesh(this.dustGeo, this.dustMat);
    this.dustMesh.frustumCulled = false;
    this.dustMesh.renderOrder = 4;

    // 細石屑改用尖角四面體（比方塊更像飛濺石渣）
    const chipGeo = new TetrahedronGeometry(0.11, 0);
    const chipMat = new MeshStandardMaterial({ color: '#ffffff', flatShading: true, roughness: 0.92, metalness: 0.03 });
    this.chipMesh = new InstancedMesh(chipGeo, chipMat, maxChips);
    this.chipMesh.frustumCulled = false;

    this.dustSlots = Array.from({ length: maxDust }, () => ({
      active: false, age: 0, life: 2.5, startScale: 0.6, endScale: 2.4, maxAlpha: 0.36,
      px: 0, py: -999, pz: 0, vx: 0, vy: 0, vz: 0, rot: 0, vRot: 0, warmth: 0.7, seed: 0,
    }));
    this.chipSlots = Array.from({ length: maxChips }, () => ({
      active: false, age: 0, life: 1, sx: 1, sy: 1, sz: 1,
      px: 0, py: -999, pz: 0, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, rz: 0, vrx: 0, vry: 0, vrz: 0,
    }));

    const chipCol = new Color('#b5a494');
    for (let i = 0; i < maxChips; i++) {
      this.chipMesh.setMatrixAt(i, this.zeroMat);
      this.chipMesh.setColorAt(i, chipCol);
    }
    this.chipMesh.instanceMatrix.needsUpdate = true;
    if (this.chipMesh.instanceColor) this.chipMesh.instanceColor.needsUpdate = true;
    this.group.add(this.dustMesh, this.chipMesh);
  }

  /** 依畫質縮放粒子生成密度（低畫質減半塵雲與石屑） */
  setQuality(level: QualityLevel): void {
    this.densityScale = level === 'low' ? 0.45 : level === 'medium' ? 0.85 : 1.0;
  }

  private allocDust(
    x: number, y: number, z: number, vx: number, vy: number, vz: number,
    life: number, startScale: number, endScale: number, maxAlpha: number, warmth: number,
  ): void {
    const ds = this.dustSlots[this.dustCursor]!;
    this.dustCursor = (this.dustCursor + 1) % this.dustSlots.length;
    ds.active = true; ds.age = 0; ds.life = life;
    ds.startScale = startScale; ds.endScale = endScale; ds.maxAlpha = maxAlpha;
    ds.px = x; ds.py = y; ds.pz = z; ds.vx = vx; ds.vy = vy; ds.vz = vz;
    ds.rot = Math.random() * Math.PI * 2;
    ds.vRot = (Math.random() - 0.5) * 0.7;
    ds.warmth = warmth;
    ds.seed = Math.random();
  }

  private allocChip(
    x: number, y: number, z: number, vx: number, vy: number, vz: number,
    scale: number, colorHex = 0xc5b4a2,
  ): void {
    const idx = this.chipCursor;
    this.chipCursor = (this.chipCursor + 1) % this.chipSlots.length;
    const cs = this.chipSlots[idx]!;
    cs.active = true; cs.age = 0; cs.life = 0.75 + Math.random() * 0.75;
    cs.sx = scale * (0.65 + Math.random() * 0.85);
    cs.sy = scale * (0.55 + Math.random() * 0.75);
    cs.sz = scale * (0.65 + Math.random() * 0.85);
    cs.px = x; cs.py = y; cs.pz = z; cs.vx = vx; cs.vy = vy; cs.vz = vz;
    cs.rx = Math.random() * 6.28; cs.ry = Math.random() * 6.28; cs.rz = Math.random() * 6.28;
    cs.vrx = (Math.random() - 0.5) * 14; cs.vry = (Math.random() - 0.5) * 14; cs.vrz = (Math.random() - 0.5) * 14;
    this.chipMesh.setColorAt(idx, this.tmpCol.setHex(colorHex));
    if (this.chipMesh.instanceColor) this.chipMesh.instanceColor.needsUpdate = true;
  }

  /** 爆炸塵雲與石屑噴發（暖灰夕陽著色軟塵雲維持 2.2–4.0 秒緩慢擴散淡出） */
  spawnExplosionDust(x: number, y: number, z: number, radius: number, intensity = 1): void {
    const dustCount = Math.max(4, Math.round((8 + radius * 2.4) * intensity * this.densityScale));
    const chipCount = Math.max(6, Math.round((12 + radius * 3.5) * intensity * this.densityScale));
    for (let i = 0; i < dustCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const rOff = Math.random() * radius * 0.55;
      const spd = (1.1 + Math.random() * 2.4) * Math.min(1.6, radius * 0.3);
      this.allocDust(
        x + Math.cos(ang) * rOff, y + (Math.random() - 0.3) * radius * 0.45, z + Math.sin(ang) * rOff,
        Math.cos(ang) * spd, 0.9 + Math.random() * 2.2, Math.sin(ang) * spd,
        2.2 + Math.random() * 1.8,
        0.75 + Math.random() * 0.65,
        2.4 + Math.random() * (1.4 + radius * 0.35),
        0.34 + Math.random() * 0.14,
        0.75 + Math.random() * 0.25,
      );
    }
    for (let i = 0; i < chipCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 4.5 + Math.random() * 9.5;
      this.allocChip(
        x + (Math.random() - 0.5) * radius * 0.4, y + (Math.random() - 0.3) * radius * 0.35, z + (Math.random() - 0.5) * radius * 0.4,
        Math.cos(ang) * spd, 3.0 + Math.random() * 6.8, Math.sin(ang) * spd,
        0.8 + Math.random() * 0.85,
      );
    }
  }

  /** 結構倒塌／尖頂砸地時的厚重擴散塵雲（貼地橫向翻滾 2.6–4.2 秒） */
  spawnCollapseDust(x: number, y: number, z: number, radius = 3.5): void {
    const dustCount = Math.max(6, Math.round((12 + radius * 3.0) * this.densityScale));
    const chipCount = Math.max(8, Math.round((14 + radius * 3.2) * this.densityScale));
    for (let i = 0; i < dustCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const rOff = Math.random() * radius * 0.7;
      const spd = 1.6 + Math.random() * 2.8;
      this.allocDust(
        x + Math.cos(ang) * rOff, y + 0.3 + Math.random() * 1.1, z + Math.sin(ang) * rOff,
        Math.cos(ang) * spd, 0.55 + Math.random() * 1.6, Math.sin(ang) * spd,
        2.6 + Math.random() * 1.5,
        0.95 + Math.random() * 0.85,
        3.1 + Math.random() * 2.2,
        0.38 + Math.random() * 0.14,
        0.65 + Math.random() * 0.3,
      );
    }
    for (let i = 0; i < chipCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 2.6 + Math.random() * 6.5;
      this.allocChip(
        x + Math.cos(ang) * radius * 0.5, y + 0.3 + Math.random() * 0.8, z + Math.sin(ang) * radius * 0.5,
        Math.cos(ang) * spd, 2.2 + Math.random() * 4.6, Math.sin(ang) * spd,
        0.75 + Math.random() * 0.8,
      );
    }
  }

  /** 大件石塊或屋頂落地撞擊時揚起的細塵與碎渣 */
  spawnImpactPuff(x: number, y: number, z: number, scale = 1.0, chipColor = 0xc5b4a2): void {
    const dustCount = Math.max(1, Math.round(2.4 * scale * this.densityScale));
    const chipCount = Math.max(1, Math.round(3.5 * scale * this.densityScale));
    for (let i = 0; i < dustCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 0.7 + Math.random() * 1.5 * scale;
      this.allocDust(
        x + (Math.random() - 0.5) * 0.45, y + 0.15, z + (Math.random() - 0.5) * 0.45,
        Math.cos(ang) * spd, 0.45 + Math.random() * 0.9, Math.sin(ang) * spd,
        1.6 + Math.random() * 1.2,
        0.45 * scale,
        1.55 * scale + Math.random() * 0.7,
        0.26 + Math.random() * 0.10,
        0.72,
      );
    }
    for (let i = 0; i < chipCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 1.8 + Math.random() * 4.2 * scale;
      this.allocChip(
        x, y + 0.15, z,
        Math.cos(ang) * spd, 1.8 + Math.random() * 3.4, Math.sin(ang) * spd,
        0.6 + Math.random() * 0.65, chipColor,
      );
    }
  }

  /** 單點碎裂短爆發（相容既有介面） */
  spawnBurst(x: number, y: number, z: number, count = 2, chipColor = 0xc5b4a2): void {
    const n = Math.max(1, Math.round(count * this.densityScale));
    for (let i = 0; i < n; i++) {
      this.allocDust(
        x + (Math.random() - 0.5) * 0.5, y + (Math.random() - 0.5) * 0.4, z + (Math.random() - 0.5) * 0.5,
        (Math.random() - 0.5) * 2.2, 0.7 + Math.random() * 1.6, (Math.random() - 0.5) * 2.2,
        1.9 + Math.random() * 1.3, 0.55, 1.85 + Math.random() * 0.85, 0.28, 0.75,
      );
      this.allocChip(
        x + (Math.random() - 0.5) * 0.35, y + (Math.random() - 0.5) * 0.35, z + (Math.random() - 0.5) * 0.35,
        (Math.random() - 0.5) * 7.5, 2.8 + Math.random() * 4.8, (Math.random() - 0.5) * 7.5,
        0.7 + Math.random() * 0.7, chipColor,
      );
    }
  }

  update(dt: number): void {
    let dustDirty = false;
    const drag = Math.exp(-dt * 1.35);
    for (let i = 0; i < this.dustSlots.length; i++) {
      const d = this.dustSlots[i]!;
      if (!d.active) continue;
      dustDirty = true;
      d.age += dt;
      const o = i * 4;
      if (d.age >= d.life) {
        d.active = false;
        this.dustPosScaleArr[o + 3] = 0;
        this.dustMetaArr[o] = 0;
        continue;
      }
      d.vx *= drag; d.vz *= drag;
      d.vy = (d.vy + 0.18 * dt) * Math.exp(-dt * 0.9);
      d.px += d.vx * dt; d.py += d.vy * dt; d.pz += d.vz * dt;
      d.rot += d.vRot * dt;
      const t = d.age / d.life;
      // 柔和進場（前 12%）與緩慢擴散淡出（剩餘 88%）
      const fadeIn = Math.min(1, t / 0.12);
      const fadeOut = (1 - t) * (1 - t * 0.35);
      const scale = d.startScale + (d.endScale - d.startScale) * (1 - (1 - t) * (1 - t));
      this.dustPosScaleArr[o] = d.px;
      this.dustPosScaleArr[o + 1] = d.py;
      this.dustPosScaleArr[o + 2] = d.pz;
      this.dustPosScaleArr[o + 3] = scale;
      this.dustMetaArr[o] = d.maxAlpha * fadeIn * fadeOut;
      this.dustMetaArr[o + 1] = d.rot;
      this.dustMetaArr[o + 2] = d.warmth;
      this.dustMetaArr[o + 3] = d.seed;
    }
    if (dustDirty) {
      this.dustPosScaleAttr.needsUpdate = true;
      this.dustMetaAttr.needsUpdate = true;
    }

    let chipDirty = false;
    for (let i = 0; i < this.chipSlots.length; i++) {
      const c = this.chipSlots[i]!;
      if (!c.active) continue;
      chipDirty = true;
      c.age += dt;
      if (c.age >= c.life) {
        c.active = false;
        this.chipMesh.setMatrixAt(i, this.zeroMat);
        continue;
      }
      c.vy -= 17.5 * dt;
      c.px += c.vx * dt; c.py += c.vy * dt; c.pz += c.vz * dt;
      c.rx += c.vrx * dt; c.ry += c.vry * dt; c.rz += c.vrz * dt;
      const t = c.age / c.life;
      const sc = 1 - t * t;
      this.p.set(c.px, c.py, c.pz);
      this.e.set(c.rx, c.ry, c.rz);
      this.q.setFromEuler(this.e);
      this.s.set(c.sx * sc, c.sy * sc, c.sz * sc);
      this.m.compose(this.p, this.q, this.s);
      this.chipMesh.setMatrixAt(i, this.m);
    }
    if (chipDirty) this.chipMesh.instanceMatrix.needsUpdate = true;
  }

  reset(): void {
    for (let i = 0; i < this.dustSlots.length; i++) {
      this.dustSlots[i]!.active = false;
      this.dustPosScaleArr[i * 4 + 3] = 0;
      this.dustMetaArr[i * 4] = 0;
    }
    this.dustPosScaleAttr.needsUpdate = true;
    this.dustMetaAttr.needsUpdate = true;
    for (let i = 0; i < this.chipSlots.length; i++) {
      this.chipSlots[i]!.active = false;
      this.chipMesh.setMatrixAt(i, this.zeroMat);
    }
    this.chipMesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.dustGeo.dispose();
    this.dustMat.dispose();
    this.chipMesh.geometry.dispose();
    (this.chipMesh.material as MeshStandardMaterial).dispose();
  }
}
