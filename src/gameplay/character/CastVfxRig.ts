import {
  AdditiveBlending, Color, DoubleSide, InstancedBufferAttribute, InstancedMesh,
  Matrix4, PlaneGeometry, Quaternion, ShaderMaterial, Vector3,
} from 'three';

/** 單一 InstancedMesh 內的實例配置：2 手心輝光 + 2 掌心符文環 + 1 腳底懸浮法陣 + 1 杖頂魔晶輝光 + 1 杖頂符文環 + 36 蓄力粒子 = 43 實例（1 draw call） */
const PARTICLE_PER_HAND = 18;
const PARTICLE_BASE = 7;
const TOTAL_INSTANCES = PARTICLE_BASE + PARTICLE_PER_HAND * 2;

const CAST_VFX_VERT = /* glsl */ `
attribute vec4 aSeed;
attribute vec4 aMeta; // x=kind (0=手光, 1=符文環, 2=蓄力粒子), y=alpha/strength, z=scale, w=stagePulse
attribute vec3 aTint;
uniform float uTime;
varying vec2 vUv;
varying vec4 vMeta;
varying vec3 vTint;
varying float vSeed;

void main() {
  vUv = uv;
  vMeta = aMeta;
  vTint = aTint;
  vSeed = aSeed.z;

  float kind = aMeta.x;
  float power = aMeta.y;
  float sz = aMeta.z;
  if (power <= 0.005 || sz <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  if (kind > 0.5 && kind < 1.5) {
    // 掌心／腳底旋轉符文環：沿 instanceMatrix 朝向於本地空間旋轉
    float ang = uTime * (1.8 + aSeed.w * 1.4) * (aSeed.x > 0.5 ? 1.0 : -1.0);
    float c = cos(ang);
    float s = sin(ang);
    vec2 rot = vec2(position.x * c - position.y * s, position.x * s + position.y * c) * sz;
    vec4 worldPos = instanceMatrix * vec4(rot.x, rot.y, 0.0, 1.0);
    gl_Position = projectionMatrix * modelViewMatrix * worldPos;
  } else if (kind < 0.5) {
    // 手心體積核心輝光：視空間朝向鏡頭卡片
    vec3 anchor = instanceMatrix[3].xyz;
    vec4 mv = modelViewMatrix * vec4(anchor, 1.0);
    float pulse = 0.88 + 0.16 * sin(uTime * 11.0 + aSeed.z * 6.28318);
    mv.xy += position.xy * sz * pulse;
    gl_Position = projectionMatrix * mv;
  } else {
    // 蓄力內吸粒子（參照 VISUAL_STANDARD §2：固定種子 aSeed 全由頂點著色器計算軌道與拉伸）
    vec3 anchor = instanceMatrix[3].xyz;
    float cycle = fract(uTime * (0.95 + aSeed.w * 0.75) + aSeed.z);
    // 蓄力階段由外向掌心螺旋內吸；釋放瞬間（aMeta.w > 0.5）向外迸散
    float suction = mix(1.0 - cycle, cycle, aMeta.w);
    float rad = (0.04 + aSeed.y * 0.34) * (0.25 + suction * 0.95);
    float theta = aSeed.x + uTime * (3.2 + aSeed.w * 2.4) + cycle * 4.2;
    float elev = sin(theta * 0.7 + aSeed.z * 6.28318) * rad * 0.62;
    vec3 offset = vec3(cos(theta) * rad, elev, sin(theta) * rad);
    vec4 mv = modelViewMatrix * vec4(anchor + offset, 1.0);
    float fade = sin(cycle * 3.14159265);
    float pSize = sz * (0.55 + aSeed.w * 0.75) * (0.4 + 0.6 * fade);
    // 沿切線拉伸成細長魔力光絲
    vec2 stretched = vec2(position.x * pSize * 0.55, position.y * pSize * 1.65);
    float spin = theta;
    float cs = cos(spin);
    float sn = sin(spin);
    mv.xy += vec2(stretched.x * cs - stretched.y * sn, stretched.x * sn + stretched.y * cs);
    vMeta.y *= fade;
    gl_Position = projectionMatrix * mv;
  }
}
`;

const CAST_VFX_FRAG = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying vec4 vMeta;
varying vec3 vTint;
varying float vSeed;

void main() {
  float power = vMeta.y;
  if (power <= 0.005) discard;
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;

  float kind = vMeta.x;
  vec3 col = vec3(0.0);
  float alpha = 0.0;

  if (kind < 0.5) {
    // 手心魔力核心光暈（指數壓縮防過曝）
    float core = exp(-r * r * 7.5);
    float halo = exp(-r * r * 2.4) * (1.0 - smoothstep(0.62, 1.0, r));
    vec3 raw = vTint * (halo * 1.15 + core * 1.55) + vec3(1.0, 0.96, 0.88) * core * 0.95;
    col = (vec3(1.0) - exp(-raw * (0.75 + power * 0.55))) * 1.45;
    alpha = clamp((halo * 0.72 + core * 0.95) * power, 0.0, 1.0);
  } else if (kind < 1.5) {
    // 00GameDevs 標準純著色器 fwidth 反鋸齒符文魔法環
    float aa = max(fwidth(r), 0.008);
    float a = atan(p.y, p.x);
    float outerR = 1.0 - smoothstep(0.018, 0.018 + aa * 2.0, abs(r - 0.88));
    float midR = 1.0 - smoothstep(0.012, 0.012 + aa * 2.0, abs(r - 0.68));
    float innerR = 1.0 - smoothstep(0.012, 0.012 + aa * 2.0, abs(r - 0.44));
    float ticks = smoothstep(0.25, 0.55, sin(a * 12.0 + uTime * 3.0)) * (1.0 - smoothstep(0.06, 0.06 + aa * 2.0, abs(r - 0.78)));
    float hexStar = 1.0 - smoothstep(0.022, 0.022 + aa * 2.2, abs(r - (0.50 + 0.14 * cos(a * 6.0 - uTime * 2.2))));
    float glow = exp(-abs(r - 0.78) * 10.0) * 0.35 + exp(-r * 3.8) * 0.28;
    float mask = clamp(outerR + midR * 0.8 + innerR * 0.75 + ticks * 0.85 + hexStar * 0.7 + glow, 0.0, 1.6);
    vec3 raw = vTint * (1.05 + outerR * 0.7 + ticks * 0.5) + vec3(1.0, 0.96, 0.88) * (outerR * 0.35 + hexStar * 0.25);
    col = (vec3(1.0) - exp(-raw)) * 1.35;
    alpha = clamp(mask * power * (1.0 - smoothstep(0.92, 1.0, r)), 0.0, 1.0);
  } else {
    // 蓄力內吸光絲粒子
    float spark = exp(-p.x * p.x * 12.0 - p.y * p.y * 4.5);
    float rim = exp(-r * r * 3.2);
    vec3 raw = vTint * (rim * 1.1 + spark * 1.35) + vec3(1.0, 0.95, 0.86) * spark * 0.85;
    col = (vec3(1.0) - exp(-raw)) * 1.45;
    alpha = clamp((spark * 0.95 + rim * 0.4) * power, 0.0, 1.0);
  }

  if (alpha < 0.012) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

/** 固定種子偽隨機（參照 00GameDevs mulberry32 寫法） */
function makeSeededRand(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface CastVfxUpdateParams {
  readonly dt: number;
  readonly leftHandLocal: Vector3;
  readonly rightHandLocal: Vector3;
  readonly leftGlow: number;
  readonly rightGlow: number;
  /** 掌心符文環強度（施法／蓄力／大招時展開，0..1） */
  readonly runeLevel: number;
  /** R6-4：掌心符文環額外放大倍數（大招時 1＝兩倍大），預設 0 */
  readonly runeScaleBoost?: number;
  /** 粒子釋放爆發混合（0 = 蓄力內吸，1 = 出招外迸） */
  readonly releaseBurst: number;
  /** R8-2 出手閃光 0..1（1 = 啱啱出手）：掌心核心放大到直徑 ≥ 0.5 m 再 0.15 s 縮返 */
  readonly releaseFlash?: number;
  /** 腳底懸浮／大招魔法陣強度（0..1） */
  readonly hoverLevel: number;
  readonly hoverY: number;
  /** 法杖頂部魔晶於角色根空間的座標與發光強度（寫實身形對齊杖頂發射點） */
  readonly staffTipLocal?: Vector3;
  readonly staffGlow?: number;
}

/**
 * 00GameDevs 標準角色施法手部／身側特效層（單一 InstancedMesh = 1 draw call）：
 * 合併雙手核心輝光、掌心旋轉符文環、腳底懸浮魔法陣與 36 顆固定種子蓄力粒子。
 */
export class CastVfxRig {
  readonly mesh: InstancedMesh;
  private readonly geo: PlaneGeometry;
  private readonly mat: ShaderMaterial;
  private readonly metaArr = new Float32Array(TOTAL_INSTANCES * 4);
  private readonly tintArr = new Float32Array(TOTAL_INSTANCES * 3);
  private readonly metaAttr: InstancedBufferAttribute;
  private readonly tintAttr: InstancedBufferAttribute;
  private readonly leftCol = new Color();
  private readonly rightCol = new Color();
  private readonly hoverCol = new Color('#ffaa55');
  private readonly tmpMat = new Matrix4();
  private readonly tmpScale = new Vector3(1, 1, 1);
  private readonly tmpFoot = new Vector3();
  private readonly quatFlat = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI * 0.5);
  private readonly quatPalmL = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.28);
  private readonly quatPalmR = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -0.28);
  private readonly quatId = new Quaternion();
  private time = 0;

  constructor(leftHex: string, rightHex: string, hoverHex = '#ffaa55', seed = 9527) {
    this.geo = new PlaneGeometry(1, 1);
    const seedArr = new Float32Array(TOTAL_INSTANCES * 4);
    const rand = makeSeededRand(seed);

    // 0,1 手光；2,3 掌心符文環；4 腳底懸浮法陣；5,6 法杖頂輝光與符文環
    seedArr.set([0, 0, 0.1, 1.0], 0);
    seedArr.set([1, 0, 0.6, 1.0], 4);
    seedArr.set([1, 0, 0.2, 1.0], 8);
    seedArr.set([0, 0, 0.7, 1.15], 12);
    seedArr.set([1, 0, 0.4, 0.85], 16);
    seedArr.set([0, 0, 0.85, 1.1], 20);
    seedArr.set([1, 0, 0.35, 1.25], 24);
    for (let i = PARTICLE_BASE; i < TOTAL_INSTANCES; i++) {
      const o = i * 4;
      seedArr[o] = rand() * Math.PI * 2;
      seedArr[o + 1] = 0.25 + rand() * 0.85;
      seedArr[o + 2] = rand();
      seedArr[o + 3] = 0.25 + rand() * 0.75;
    }

    this.metaAttr = new InstancedBufferAttribute(this.metaArr, 4);
    this.tintAttr = new InstancedBufferAttribute(this.tintArr, 3);
    this.geo.setAttribute('aSeed', new InstancedBufferAttribute(seedArr, 4));
    this.geo.setAttribute('aMeta', this.metaAttr);
    this.geo.setAttribute('aTint', this.tintAttr);

    this.mat = new ShaderMaterial({
      vertexShader: CAST_VFX_VERT,
      fragmentShader: CAST_VFX_FRAG,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      side: DoubleSide,
      uniforms: { uTime: { value: 0 } },
    });

    this.mesh = new InstancedMesh(this.geo, this.mat, TOTAL_INSTANCES);
    this.mesh.name = 'charCastVfxRig';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.setColors(leftHex, rightHex, hoverHex);
    this.reset();
  }

  setColors(leftHex: string, rightHex: string, hoverHex?: string): void {
    this.leftCol.set(leftHex);
    this.rightCol.set(rightHex);
    if (hoverHex) this.hoverCol.set(hoverHex);
    this.writeTint(0, this.leftCol);
    this.writeTint(1, this.rightCol);
    this.writeTint(2, this.leftCol);
    this.writeTint(3, this.rightCol);
    this.writeTint(4, this.hoverCol);
    this.writeTint(5, this.rightCol);
    this.writeTint(6, this.rightCol);
    for (let i = 0; i < PARTICLE_PER_HAND; i++) {
      this.writeTint(PARTICLE_BASE + i, this.leftCol);
      this.writeTint(PARTICLE_BASE + PARTICLE_PER_HAND + i, this.rightCol);
    }
    this.tintAttr.needsUpdate = true;
  }

  private writeTint(idx: number, col: Color): void {
    const o = idx * 3;
    this.tintArr[o] = col.r;
    this.tintArr[o + 1] = col.g;
    this.tintArr[o + 2] = col.b;
  }

  private setSlot(idx: number, pos: Vector3, quat: Quaternion, kind: number, alpha: number, size: number, burst = 0): void {
    this.tmpMat.compose(pos, quat, this.tmpScale);
    this.mesh.setMatrixAt(idx, this.tmpMat);
    const o = idx * 4;
    this.metaArr[o] = kind;
    this.metaArr[o + 1] = alpha;
    this.metaArr[o + 2] = size;
    this.metaArr[o + 3] = burst;
  }

  update(p: CastVfxUpdateParams): void {
    if (p.dt > 0) this.time += p.dt;
    this.mat.uniforms['uTime']!.value = this.time;

    const staffGlow = p.staffGlow ?? 0;
    const anyVisible = p.leftGlow > 0.02 || p.rightGlow > 0.02 || staffGlow > 0.02 || p.runeLevel > 0.02 || p.hoverLevel > 0.02;
    this.mesh.visible = anyVisible;
    if (!anyVisible) return;

    // 0,1) 雙手掌心輝光核心（出手閃光：發緊光嗰隻手額外放大 0.42 m、全亮，ease-out 縮返）
    const flash = Math.max(0, Math.min(1, p.releaseFlash ?? 0));
    const flashK = flash * flash * (3 - 2 * flash);
    const flashL = flashK * (p.leftGlow > 0.5 ? 1 : 0.35);
    const flashR = flashK * (p.rightGlow > 0.5 ? 1 : 0.35);
    this.setSlot(0, p.leftHandLocal, this.quatId, 0, Math.min(1.5, Math.max(p.leftGlow, flashL * 1.5)), 0.16 + Math.min(0.26, p.leftGlow * 0.13) + flashL * 0.42);
    this.setSlot(1, p.rightHandLocal, this.quatId, 0, Math.min(1.5, Math.max(p.rightGlow, flashR * 1.5)), 0.16 + Math.min(0.26, p.rightGlow * 0.13) + flashR * 0.42);

    // 2,3) 施法掌心旋轉符文環（僅施法／蓄力或高魔光時展開）
    const runeL = Math.max(p.runeLevel, Math.max(0, p.leftGlow - 0.65) * 0.85);
    const runeR = Math.max(p.runeLevel, Math.max(0, p.rightGlow - 0.65) * 0.85);
    // R6-4（第 6 次評審：大招時掌心符文細到似金幣）：大招期間放大兩倍
    const runeMul = 1 + Math.max(0, p.runeScaleBoost ?? 0);
    this.setSlot(2, p.leftHandLocal, this.quatPalmL, 1, Math.min(1.2, runeL), (0.38 + runeL * 0.16) * runeMul);
    this.setSlot(3, p.rightHandLocal, this.quatPalmR, 1, Math.min(1.2, runeR), (0.38 + runeR * 0.16) * runeMul);

    // 4) 腳底懸浮／飛行／大招魔法陣（配合 1.75 m 身高加大半徑）
    this.tmpFoot.set(0, p.hoverY, 0);
    this.setSlot(4, this.tmpFoot, this.quatFlat, 1, Math.min(1.15, p.hoverLevel), 1.12 + p.hoverLevel * 0.28);

    // 5,6) 法杖頂魔晶核心光與旋轉符文環
    const tipPos = p.staffTipLocal ?? p.rightHandLocal;
    const tipAlpha = p.staffTipLocal ? Math.min(1.6, staffGlow) : 0;
    const tipRune = p.staffTipLocal ? Math.min(1.25, Math.max(p.runeLevel, Math.max(0, staffGlow - 0.5) * 0.9)) : 0;
    this.setSlot(5, tipPos, this.quatId, 0, tipAlpha, 0.20 + Math.min(0.28, staffGlow * 0.14));
    this.setSlot(6, tipPos, this.quatPalmR, 1, tipRune, 0.36 + tipRune * 0.16);

    // 7..42) 雙手／杖頂蓄力內吸粒子（36 顆固定種子粒子全於頂點著色器運算）
    const partL = Math.min(1.1, Math.max(p.runeLevel * 0.95, Math.max(0, p.leftGlow - 0.35) * 0.85));
    const partR = Math.min(1.1, Math.max(p.runeLevel * 0.95, Math.max(0, Math.max(p.rightGlow, staffGlow) - 0.35) * 0.85));
    const rightEmitter = p.staffTipLocal ?? p.rightHandLocal;
    for (let i = 0; i < PARTICLE_PER_HAND; i++) {
      this.setSlot(PARTICLE_BASE + i, p.leftHandLocal, this.quatId, 2, partL, 0.052, p.releaseBurst);
      this.setSlot(PARTICLE_BASE + PARTICLE_PER_HAND + i, rightEmitter, this.quatId, 2, partR, 0.052, p.releaseBurst);
    }

    this.mesh.instanceMatrix.needsUpdate = true;
    this.metaAttr.needsUpdate = true;
  }

  reset(): void {
    this.time = 0;
    this.metaArr.fill(0);
    this.metaAttr.needsUpdate = true;
    this.mesh.visible = false;
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
  }
}
