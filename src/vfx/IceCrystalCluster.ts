import { SKILL_VFX_SCALE } from '../skills/SkillScale';
import {
  CircleGeometry,
  ConeGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  AdditiveBlending,
  BackSide,
  Vector3,
} from 'three';

/**
 * 冰晶簇（第 3 次面試官評審 R3-4：冰川突刺似瀑布／噴泉、冇冰晶棱角）
 *
 * 命中位地面由地底刺出一簇有棱角嘅五棱尖錐（中間最高、四周向外斜放射），
 * 半透明藍冰材質＋平面著色出切面高光，再加一圈結霜地印：
 * - 0–0.12 s 爆出（easeOutBack 微微過衝）
 * - 0.12–0.75 s 停留
 * - 0.75–1.05 s 沉返落地底；結霜地印（R7-6 放大到 7.5 m）留到 2.0 s 先淡走
 * 閒置格保持 scale 0.0001 仍然可見，令預熱階段已經編譯好 shader，第一次施放唔會卡。
 */

const POOL_SIZE = 4;
// R7-6（第 7 次評審：冰刺要 8–10 條放射）：1 支主刺＋9 支外圈放射
const SPIKES = 10;
const GROW_SEC = 0.12;
const HOLD_END_SEC = 0.75;
const END_SEC = 1.05;
/** R7-6：Boss 腳下結霜地印比冰刺留耐啲，冰刺沉落後再慢慢淡出 */
const FROST_END_SEC = 2.0;
/** 同一時間附近連續命中（3 連發冰矢）只出一簇，避免疊成一大嚿 */
const MIN_GAP_SEC = 0.35;
const HIDDEN_SCALE = 0.0001;

interface SpikeShape {
  readonly mesh: Mesh;
  yaw: number;
  tilt: number;
  height: number;
  radius: number;
}

interface ClusterSlot {
  readonly root: Group;
  readonly spikes: SpikeShape[];
  readonly frost: Mesh;
  active: boolean;
  age: number;
}

export class IceCrystalCluster {
  readonly group = new Group();
  private readonly slots: ClusterSlot[] = [];
  private readonly spikeGeo: ConeGeometry;
  private readonly frostGeo: CircleGeometry;
  private readonly iceMat: MeshStandardMaterial;
  private readonly frostMat: MeshBasicMaterial;
  /** R5-1：冰晶白亮外輪廓 */
  private readonly rimMat: MeshBasicMaterial;
  private cursor = 0;
  private sinceLastSpawn = 99;

  constructor() {
    this.group.name = 'iceCrystalCluster';
    // 五棱錐：底喺 y=0、尖喺 y=1，平面著色每面一個切面
    this.spikeGeo = new ConeGeometry(1, 1, 5, 1);
    this.spikeGeo.translate(0, 0.5, 0);
    this.frostGeo = new CircleGeometry(1, 28);
    this.frostGeo.rotateX(-Math.PI / 2);
    this.iceMat = new MeshStandardMaterial({
      // 偏白時同光柱撞色、睇唔出係實體冰 → 深啲嘅冰藍＋藍色自發光
      color: '#8fd8ff',
      // R5-1（第 5 次評審：冰晶同 Boss 石色混埋）：自發光 0.7 → 1.25、偏藍紫
      emissive: '#2f6bff',
      emissiveIntensity: 1.25,
      roughness: 0.08,
      metalness: 0.15,
      flatShading: true,
      transparent: true,
      opacity: 0.9,
    });
    this.rimMat = new MeshBasicMaterial({
      color: '#b9d8ff',
      transparent: true,
      opacity: 0.85,
      side: BackSide,
      blending: AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.frostMat = new MeshBasicMaterial({
      color: '#dff6ff',
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });

    for (let s = 0; s < POOL_SIZE; s++) {
      const root = new Group();
      root.name = `iceCluster_${s}`;
      const spikes: SpikeShape[] = [];
      for (let i = 0; i < SPIKES; i++) {
        const mesh = new Mesh(this.spikeGeo, this.iceMat);
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        // R5-1：背面放大一圈嘅白藍光殼＝冰晶白亮外輪廓，喺灰石前面跳出嚟
        const rim = new Mesh(this.spikeGeo, this.rimMat);
        rim.scale.set(1.16, 1.05, 1.16);
        rim.position.y = -0.02;
        mesh.add(rim);
        root.add(mesh);
        spikes.push({ mesh, yaw: 0, tilt: 0, height: 1, radius: 1 });
      }
      const frost = new Mesh(this.frostGeo, this.frostMat);
      frost.position.y = 0.04;
      frost.renderOrder = 1;
      root.add(frost);
      root.scale.setScalar(HIDDEN_SCALE);
      this.group.add(root);
      this.slots.push({ root, spikes, frost, active: false, age: 0 });
    }
  }

  /** 喺地面位置刺出一簇冰晶；同一輪連發只出第一簇 */
  spawn(groundPos: Vector3): void {
    if (this.sinceLastSpawn < MIN_GAP_SEC) return;
    this.sinceLastSpawn = 0;
    const slot = this.slots[this.cursor]!;
    this.cursor = (this.cursor + 1) % POOL_SIZE;
    slot.active = true;
    slot.age = 0;
    slot.root.position.copy(groundPos);
    // G10／R4-5：冰晶簇跟技能一齊放大 ×1.35（中央主刺約 13–14 m）
    slot.root.scale.setScalar(SKILL_VFX_SCALE);
    const baseYaw = Math.random() * Math.PI * 2;
    for (let i = 0; i < SPIKES; i++) {
      const sp = slot.spikes[i]!;
      if (i === 0) {
        // 中間主冰柱：最高最粗、幾乎垂直
        sp.yaw = baseYaw;
        sp.tilt = 0.06;
        // 第一版 6–7 m 只得 Boss 三分一高 → 放大到約 Boss 八成高
        sp.height = 9.5 + Math.random() * 1.2;
        sp.radius = 1.4;
      } else {
        // 外圈：9 支平均向外斜放射，高矮相間（單數高、雙數矮），剪影似爆開嘅冰花
        const tall = i % 2 === 1;
        sp.yaw = baseYaw + (i / (SPIKES - 1)) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
        sp.tilt = tall ? 0.42 + Math.random() * 0.2 : 0.7 + Math.random() * 0.25;
        sp.height = tall ? 6.0 + Math.random() * 2.0 : 3.6 + Math.random() * 1.4;
        sp.radius = tall ? 0.8 + Math.random() * 0.3 : 0.55 + Math.random() * 0.25;
      }
      // 繞 z 負轉：尖端向本地 +x（即向外）傾，同根部偏移方向一致
      sp.mesh.rotation.set(0, sp.yaw, -sp.tilt, 'YXZ');
      // 外圈根部稍為偏離中心，形成一簇
      const off = i === 0 ? 0 : (i % 2 === 1 ? 0.9 : 1.6) + Math.random() * 0.5;
      sp.mesh.position.set(Math.cos(sp.yaw) * off, 0, -Math.sin(sp.yaw) * off);
    }
    this.applyPose(slot, 0);
  }

  update(dt: number): void {
    if (!Number.isFinite(dt) || dt <= 0) return;
    this.sinceLastSpawn += dt;
    for (const slot of this.slots) {
      if (!slot.active) continue;
      slot.age += dt;
      if (slot.age >= FROST_END_SEC) {
        this.hide(slot);
        continue;
      }
      this.applyPose(slot, slot.age);
    }
  }

  reset(): void {
    for (const slot of this.slots) this.hide(slot);
    this.sinceLastSpawn = 99;
  }

  dispose(): void {
    this.reset();
    this.spikeGeo.dispose();
    this.frostGeo.dispose();
    this.iceMat.dispose();
    this.frostMat.dispose();
  }

  private hide(slot: ClusterSlot): void {
    slot.active = false;
    for (const sp of slot.spikes) sp.mesh.visible = true;
    slot.root.scale.setScalar(HIDDEN_SCALE);
  }

  /** 按年齡設定每支尖錐嘅生長／下沉同地印透明度 */
  private applyPose(slot: ClusterSlot, age: number): void {
    const g = Math.min(1, age / GROW_SEC);
    // easeOutBack：衝出地面時微微過衝，似冰爆出嚟
    const c1 = 1.6;
    const grow = 1 + (c1 + 1) * Math.pow(g - 1, 3) + c1 * Math.pow(g - 1, 2);
    const sink = age > HOLD_END_SEC ? Math.min(1, (age - HOLD_END_SEC) / (END_SEC - HOLD_END_SEC)) : 0;
    const k = Math.max(0.001, grow * (1 - sink * sink));
    const gone = age >= END_SEC;
    for (const sp of slot.spikes) {
      sp.mesh.visible = !gone;
      sp.mesh.scale.set(sp.radius * (0.6 + 0.4 * k), sp.height * k, sp.radius * (0.6 + 0.4 * k));
    }
    // R7-6：結霜地印 4.6 → 7.5（蓋住 Boss 腳），0.18 s 擴散到全大；冰刺沉落後再用 1 s 淡出
    slot.frost.scale.setScalar(7.5 * Math.min(1, age / 0.18 + 0.3));
    const fade = age > END_SEC ? Math.min(1, (age - END_SEC) / (FROST_END_SEC - END_SEC)) : 0;
    this.frostMat.opacity = 0.6 * (1 - fade);
  }
}
