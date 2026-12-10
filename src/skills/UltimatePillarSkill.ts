import {
  AdditiveBlending, BufferGeometry, DoubleSide, FrontSide, Group, IcosahedronGeometry,
  InstancedBufferAttribute, InstancedBufferGeometry, Mesh, NormalBlending, PlaneGeometry,
  ShaderMaterial, Vector3,
} from 'three';
import { EXPLOSION_PRESETS } from '../arena/destruction/types';
import { sampleIslandHeight } from '../arena/islandGeo';
import { gameAudio } from '../audio';
import { COMBAT_CONST, type SkillHazard } from '../gameplay/combat/types';
import type { VfxHandle } from '../vfx/types';
import type { VfxManager } from '../vfx/VfxManager';
import type { SkillCastContext } from './types';

/** 大招「星劍焚界」專屬上下文（延伸共用上下文，附加施法者浮空、鏡頭拉遠與全畫面微暗回呼） */
export interface UltimateCastContext extends SkillCastContext {
  readonly onCasterFloat: (height: number, raising: boolean) => void;
  readonly onCameraFraming?: (weight: number) => void;
  readonly onUltDim?: (weight: number) => void;
  /** true＝已由 CastCharge 完成 1.4 s 蓄力，釋放瞬間直接切入光束發射與傷害段 */
  readonly skipCharge?: boolean;
}

const MAX_ACTIVE = 2;
const PHASE_CHARGE = 1.0;
/**
 * 終結時刻 3.3 s：對齊 starblade-cataclysm 光束停止（視覺 17.7 s，speed=2、自 11.1 s 切入 →
 * (17.7 − 11.1) / 2 = 3.3 s），其自帶地面連爆由 17.72 s 開始。原版為 3.0 s，為對齊畫面延後 0.3 s；
 * 8 段柱傷害（1.0 + 7 × 0.25 = 2.75 s）時間不變。
 */
const PHASE_PILLAR_END = 3.3;
const PHASE_TOTAL = 3.9;
/** 玩家釋放（skipCharge 直切光束）到終結大爆嘅秒數，供大招前搖運鏡對齊天地變色還原時刻 */
export const ULT_RELEASE_TO_FINALE_SEC = PHASE_PILLAR_END - PHASE_CHARGE;
const PILLAR_HEIGHT = 17.5;
/** 星劍時間線切入點與播放速度：11.1 s 起播、2 倍速 → 實時 1.0 s 抵達 13.1 s 光束發射 */
const CATACLYSM_START = 11.1;
const CATACLYSM_SPEED = 2.0;
/** 掃射路徑（本地 y=0；本地 +X 對準施法者→落點的水平方向）；長度 8 m → 地面連爆縮放 0.8 */
const SWEEP_START = new Vector3(-4, 0, 0);
const SWEEP_END = new Vector3(4, 0, 0);
const DOWN = new Vector3(0, -1, 0);
/** 終結大爆後的長餘韻總持續秒數（地面發光裂紋＋翻湧塵雲＋緩慢落下碎屑） */
const AFTERMATH_TOTAL_SEC = 5.2;

interface CataclysmUniforms {
  readonly [key: string]: { value: unknown };
  readonly uAge: { value: number };
  readonly uShockAge: { value: number };
  readonly uShockScale: { value: number };
  readonly uCrackAge: { value: number };
  readonly uFinaleAge: { value: number };
  readonly uActive: { value: number };
}

function makeSeededCataclysmGeo(base: BufferGeometry, count: number, seed: number): InstancedBufferGeometry {
  const geo = new InstancedBufferGeometry();
  geo.index = base.index;
  for (const k of Object.keys(base.attributes)) geo.setAttribute(k, base.attributes[k]!);
  let s = seed >>> 0;
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < count * 4; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    seeds[i] = s / 4294967296;
  }
  geo.setAttribute('aSeed', new InstancedBufferAttribute(seeds, 4));
  geo.instanceCount = count;
  return geo;
}

/** 巨型光束落點雙重衝擊波環（半徑最遠擴至 16 m，1 draw call） */
function createUltShockRingMesh(u: CataclysmUniforms): Mesh {
  const geo = new PlaneGeometry(34, 34, 1, 1);
  geo.rotateX(-Math.PI * 0.5);
  const mat = new ShaderMaterial({
    name: 'UltCataclysmShockRing',
    uniforms: { ...u },
    vertexShader: /* glsl */ `
      uniform float uActive;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        if (uActive < 0.001) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uShockAge, uShockScale, uActive;
      varying vec2 vUv;
      void main() {
        if (uActive < 0.001 || uShockAge > 1.15) discard;
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        float a = atan(p.y, p.x);
        float t = clamp(uShockAge / 1.05, 0.0, 1.0);
        float frontR = mix(0.08, 0.96 * uShockScale, pow(t, 0.62));
        float backR = mix(0.04, 0.78 * uShockScale, pow(t, 0.78));
        float ripple = 1.0 + 0.035 * sin(a * 12.0 + t * 14.0);
        float ring1 = exp(-pow((r * ripple - frontR) / (0.045 + t * 0.05), 2.0));
        float ring2 = exp(-pow((r - backR) / (0.038 + t * 0.04), 2.0)) * 0.72;
        float fade = (1.0 - smoothstep(0.55, 1.0, t)) * smoothstep(0.0, 0.04, t) * smoothstep(1.0, 0.88, r);
        float energy = (ring1 + ring2) * fade;
        if (energy < 0.015) discard;
        vec3 col = mix(vec3(1.0, 0.42, 0.14), vec3(1.0, 0.94, 0.78), clamp(ring1 * 0.85, 0.0, 1.0));
        gl_FragColor = vec4((vec3(1.0) - exp(-col * 1.45)) * 2.0, clamp(energy * 0.92, 0.0, 1.0));
      }
    `,
    transparent: true, depthWrite: false, blending: AdditiveBlending,
    side: DoubleSide, forceSinglePass: true, toneMapped: false,
  });
  const m = new Mesh(geo, mat);
  m.name = 'ult-cataclysm-shockring';
  m.position.y = 0.18;
  m.frustumCulled = false;
  m.renderOrder = 6;
  return m;
}

/** 地面大範圍發光熔岩裂紋盤（半徑 14.5 m，參考 golden-chain-rain / magma-fissure，1 draw call） */
function createUltLavaCracksMesh(u: CataclysmUniforms): Mesh {
  const geo = new PlaneGeometry(29, 29, 1, 1);
  geo.rotateX(-Math.PI * 0.5);
  const mat = new ShaderMaterial({
    name: 'UltCataclysmLavaCracks',
    uniforms: { ...u },
    vertexShader: /* glsl */ `
      uniform float uActive;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        if (uActive < 0.001) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uCrackAge, uActive;
      varying vec2 vUv;
      float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n2(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + 1.0), f.x), f.y);
      }
      void main() {
        if (uActive < 0.001 || uCrackAge <= 0.0) discard;
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0) discard;
        // 裂紋自爆心隨時間向外擴展撕開，殘留餘熱緩慢冷卻
        float reach = smoothstep(0.0, 0.85, uCrackAge * 1.15);
        float cool = 1.0 - smoothstep(2.4, 7.2, uCrackAge);
        if (cool < 0.01) discard;
        float ang = atan(p.y, p.x);
        float warp = (n2(p * 6.5) - 0.5) * 0.24 + (n2(p * 15.0) - 0.5) * 0.09;
        float rays = abs(sin((ang + warp) * 7.0));
        float subRays = abs(sin((ang - warp * 1.3) * 13.0 + r * 4.5));
        float crack1 = 1.0 - smoothstep(0.015, 0.095 + r * 0.06, rays);
        float crack2 = (1.0 - smoothstep(0.012, 0.075, subRays)) * 0.65;
        float radialMask = smoothstep(reach, reach - 0.22, r) * (1.0 - smoothstep(0.68, 0.98, r));
        float craterCore = exp(-r * r * 11.0) * 0.95;
        float heat = clamp((crack1 + crack2) * radialMask + craterCore * reach, 0.0, 1.4) * cool;
        if (heat < 0.02) discard;
        vec3 col = mix(vec3(0.88, 0.14, 0.04), vec3(1.0, 0.58, 0.14), clamp(heat * 0.85, 0.0, 1.0));
        col = mix(col, vec3(1.0, 0.94, 0.78), smoothstep(0.72, 1.25, heat));
        gl_FragColor = vec4((vec3(1.0) - exp(-col * 1.45)) * 1.75, clamp(heat * 0.92, 0.0, 1.0));
      }
    `,
    transparent: true, depthWrite: false, blending: AdditiveBlending,
    side: DoubleSide, forceSinglePass: true, toneMapped: false,
  });
  const m = new Mesh(geo, mat);
  m.name = 'ult-cataclysm-lava-cracks';
  m.position.y = 0.12;
  m.frustumCulled = false;
  m.renderOrder = 4;
  return m;
}

/** 3D 實體不透明 discard 翻湧塵雲與周邊火柱（參考 meteor-strike / billowing-airburst，1 draw call） */
function createUltDustPlumesMesh(u: CataclysmUniforms, count = 34): Mesh {
  const base = new IcosahedronGeometry(1.0, 1);
  const geo = makeSeededCataclysmGeo(base, count, 81101);
  base.dispose();
  const mat = new ShaderMaterial({
    name: 'UltCataclysmDustPlumes',
    uniforms: { ...u },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      uniform float uFinaleAge, uActive;
      varying vec3 vNorm, vLocal;
      varying float vLife, vHeat;
      void main() {
        if (uActive < 0.001 || uFinaleAge <= 0.0) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
        float t = clamp((uFinaleAge - aSeed.x * 0.35) / (3.4 + aSeed.w * 1.6), 0.0, 1.0);
        vLife = t;
        vHeat = clamp((1.0 - t * 2.4) * (0.4 + 0.6 * aSeed.z), 0.0, 1.0);
        float ang = aSeed.y * 6.2831853 + t * (0.45 - aSeed.z * 0.9);
        // R5-3（第 5 次評審：大招命中後 Boss 被蓋住、睇唔到受擊）：煙團由 Boss 半徑外（3.2 m）先開始，唔再喺 Boss 身前堆成一團
        float rad = mix(3.2 + aSeed.z * 4.0, 7.5 + aSeed.z * 7.0, pow(t, 0.65));
        float rise = pow(t, 0.72) * (5.2 + aSeed.w * 8.5);
        float puff = (1.1 + aSeed.w * 1.35) * mix(0.45, 2.45, pow(t, 0.55)) * 0.75;
        vec3 p = position * puff;
        vLocal = position;
        vNorm = normalize(normal);
        vec3 center = vec3(cos(ang) * rad, rise + 0.4, sin(ang) * rad);
        // 🐞 12-10：大招落點近主角時，實心煙團貼住鏡頭變成大團黑白色 → 煙團中心離鏡頭 7 m 內逐步縮細、2 m 內縮到冇
        float nearK = smoothstep(2.0, 7.0, distance((modelMatrix * vec4(center, 1.0)).xyz, cameraPosition));
        vec3 wp = p * nearK + center;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(wp, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uActive, uFinaleAge;
      varying vec3 vNorm, vLocal;
      varying float vLife, vHeat;
      float h3(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
      float n3(vec3 p) {
        vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y),
          f.z
        );
      }
      void main() {
        if (uActive < 0.001 || uFinaleAge <= 0.0 || vLife >= 0.995) discard;
        float nv = n3(vLocal * 2.4 + vec3(0.0, -vLife * 2.6, 0.0));
        // 不透明實體煙侵蝕穿洞溶解（VISUAL_STANDARD 第 4 節）
        float dissolve = smoothstep(0.48, 0.99, vLife) * 0.96;
        if (nv < dissolve) discard;
        float ndl = clamp(dot(normalize(vNorm), normalize(vec3(0.35, 0.85, 0.4))) * 0.5 + 0.5, 0.0, 1.0);
        vec3 smokeDark = vec3(0.14, 0.10, 0.16);
        vec3 smokeLit = vec3(0.42, 0.34, 0.38);
        vec3 col = mix(smokeDark, smokeLit, smoothstep(0.32, 0.72, ndl + (nv - 0.5) * 0.25));
        vec3 fire = mix(vec3(1.0, 0.36, 0.08), vec3(1.0, 0.90, 0.65), smoothstep(0.35, 0.95, vHeat));
        col = mix(col, fire * 1.45, vHeat * smoothstep(0.25, 0.85, nv));
        gl_FragColor = vec4((vec3(1.0) - exp(-col * 1.15)) * 1.15, 1.0);
      }
    `,
    transparent: false, depthWrite: true, side: DoubleSide,
  });
  const m = new Mesh(geo, mat);
  m.name = 'ult-cataclysm-dust-plumes';
  m.frustumCulled = false;
  m.renderOrder = 3;
  return m;
}

/** 爆炸後拋向高空並於長餘韻中緩慢翻滾落下的碎屑與餘燼（96 塊，1 draw call） */
function createUltFallingDebrisMesh(u: CataclysmUniforms, count = 96): Mesh {
  const base = new IcosahedronGeometry(0.18, 0);
  const geo = makeSeededCataclysmGeo(base, count, 82213);
  base.dispose();
  const mat = new ShaderMaterial({
    name: 'UltCataclysmFallingDebris',
    uniforms: { ...u },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      uniform float uFinaleAge, uActive;
      varying float vEmber, vAlpha;
      varying vec3 vNorm;
      void main() {
        if (uActive < 0.001 || uFinaleAge <= 0.0) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
        float t = uFinaleAge;
        float life = 3.2 + aSeed.w * 2.0;
        float normT = clamp(t / life, 0.0, 1.0);
        // 低重力慢落拋物線，營造毀天滅地後的沉重餘韻
        float ang = aSeed.x * 6.2831853;
        float vHoriz = 2.4 + aSeed.y * 5.6;
        float vUp = 9.5 + aSeed.z * 8.5;
        float grav = 4.6 + aSeed.w * 2.2;
        float r = 1.2 + aSeed.y * 4.5 + vHoriz * pow(t, 0.75);
        float y = max(0.08, 0.4 + vUp * t - 0.5 * grav * t * t);
        float spin = t * (3.0 + aSeed.z * 5.0) + aSeed.x * 6.28;
        float c = cos(spin), s = sin(spin);
        vec3 sc = position * vec3(0.7 + aSeed.x * 1.1, 0.45 + aSeed.y * 0.9, 0.65 + aSeed.z * 1.0);
        vec3 rp = vec3(sc.x * c - sc.z * s, sc.y, sc.x * s + sc.z * c);
        vNorm = normalize(vec3(normal.x * c - normal.z * s, normal.y, normal.x * s + normal.z * c));
        vEmber = (1.0 - smoothstep(0.0, 0.82, normT)) * (0.45 + 0.55 * aSeed.z);
        vAlpha = 1.0 - smoothstep(0.75, 1.0, normT);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(rp + vec3(cos(ang) * r, y, sin(ang) * r), 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uActive, uFinaleAge;
      varying float vEmber, vAlpha;
      varying vec3 vNorm;
      void main() {
        if (uActive < 0.001 || uFinaleAge <= 0.0 || vAlpha < 0.03) discard;
        float ndl = clamp(dot(normalize(vNorm), normalize(vec3(0.3, 0.9, 0.3))) * 0.5 + 0.5, 0.0, 1.0);
        vec3 rock = mix(vec3(0.10, 0.08, 0.12), vec3(0.28, 0.22, 0.26), ndl);
        vec3 ember = mix(vec3(1.0, 0.32, 0.06), vec3(1.0, 0.85, 0.48), vEmber);
        gl_FragColor = vec4(rock + ember * vEmber * 1.35, vAlpha);
      }
    `,
    transparent: true, depthWrite: true, blending: NormalBlending, side: FrontSide,
  });
  const m = new Mesh(geo, mat);
  m.name = 'ult-cataclysm-falling-debris';
  m.frustumCulled = false;
  m.renderOrder = 4;
  return m;
}

interface UltInstance {
  active: boolean;
  age: number;
  targetPos: Vector3;
  ticksDone: number;
  explodesDone: number;
  finaleDone: boolean;
  cataclysmVfx: VfxHandle | null;
  ctx: UltimateCastContext | null;
}

/**
 * 大招（F 鍵，00GameDevs）：
 * - 0–1.0 s：浮空蓄力，播放 standalone/starblade-cataclysm 蓄力四瓣核心（speed=2、自 11.1 s 切入）；
 * - 1.0–3.3 s：視覺 13.1 s 起星劍光束貫地，每 0.25 s 造成傷害（8 × 225 = 1800）並連爆 3 次 explode(ultimate)；
 * - 3.3–3.9 s：光束停止瞬間觸發 standalone/starblade-explosion ＋ impact-frame 衝擊幀與終結破拆。
 * 星劍與終結爆炸以真實時間推進（realTime），蓄力段 0.5× 慢動作不會拖慢畫面而錯開判定。
 */
export class UltimatePillarSkill {
  readonly group = new Group();
  private readonly aftermathGroup = new Group();
  private readonly cataclysmUniforms: CataclysmUniforms;
  private readonly aftermathMeshes: Mesh[] = [];
  private aftermathActive = false;
  private aftermathAge = 0;
  private shockAge = 99;
  private crackAge = -1;
  private finaleAge = -1;
  private prewarmed = false;
  private readonly pool: UltInstance[] = [];
  private readonly tmpBlast = new Vector3();
  private readonly tmpDir = new Vector3();
  private cursor = 0;

  constructor(private readonly vfx: VfxManager) {
    this.group.name = 'ultimatePillarSkill';
    this.aftermathGroup.name = 'ultCataclysmAftermath';
    this.cataclysmUniforms = {
      uAge: { value: 0 },
      uShockAge: { value: 99 },
      uShockScale: { value: 1 },
      uCrackAge: { value: -1 },
      uFinaleAge: { value: -1 },
      uActive: { value: 0 },
    };
    const shockRing = createUltShockRingMesh(this.cataclysmUniforms);
    const lavaCracks = createUltLavaCracksMesh(this.cataclysmUniforms);
    const dustPlumes = createUltDustPlumesMesh(this.cataclysmUniforms, 34);
    const fallingDebris = createUltFallingDebrisMesh(this.cataclysmUniforms, 96);
    this.aftermathMeshes.push(shockRing, lavaCracks, dustPlumes, fallingDebris);
    // 開局保持可見（uActive=0 時位於裁切空間外不耗像素）讓 Game.init() compile/render 自動完成預熱
    for (const m of this.aftermathMeshes) {
      m.onBeforeRender = () => { this.prewarmed = true; };
      this.aftermathGroup.add(m);
    }
    this.group.add(this.aftermathGroup);

    for (let i = 0; i < MAX_ACTIVE; i++) {
      this.pool.push({
        active: false,
        age: 0,
        targetPos: new Vector3(),
        ticksDone: 0,
        explodesDone: 0,
        finaleDone: false,
        cataclysmVfx: null,
        ctx: null,
      });
    }
  }

  cast(ctx: UltimateCastContext): void {
    const inst = this.pool[this.cursor]!;
    this.cursor = (this.cursor + 1) % MAX_ACTIVE;
    if (inst.active && inst.ctx) this.endInstance(inst);

    const tx = ctx.aim.point.x;
    const tz = ctx.aim.point.z;
    const ty = ctx.aim.hit ? ctx.aim.point.y : sampleIslandHeight(tx, tz);

    inst.active = true;
    const skip = ctx.skipCharge === true;
    inst.age = skip ? PHASE_CHARGE : 0;
    inst.targetPos.set(tx, ty, tz);
    inst.ticksDone = 0;
    inst.explodesDone = 0;
    inst.finaleDone = false;
    inst.ctx = ctx;

    // 先設掃射路徑（會重啟時間線）再跳到對應起點：skipCharge 時直切 13.0 s 光束立即貫地
    this.tmpDir.set(tx - ctx.casterPos.x, 0, tz - ctx.casterPos.z);
    if (this.tmpDir.lengthSq() < 1e-4) this.tmpDir.copy(ctx.aim.flatDirection);
    inst.cataclysmVfx = this.vfx.spawn('standalone/starblade-cataclysm', {
      position: inst.targetPos,
      direction: this.tmpDir,
      sweepPath: [SWEEP_START, SWEEP_END],
      size: 1.0,
      speed: CATACLYSM_SPEED,
      startTime: skip ? 13.0 : CATACLYSM_START,
      realTime: true,
    });

    // 未經 CastCharge 蓄力（除錯／演示路徑）時，喺呢度補播蓄力上升音＋D 大三和弦 pad
    if (!skip) gameAudio.play('ultCast', ctx.casterPos, 1, PHASE_CHARGE);
    if (ctx.casterId === 'player') {
      if (!skip) ctx.onSlowMo?.(PHASE_CHARGE, 0.5);
      ctx.onCameraFraming?.(skip ? 0.65 : 1.0);
      ctx.onUltDim?.(skip ? 0.55 : 1.0);
    }
    ctx.onCasterFloat(skip ? 1.8 : 2.0, true);
  }

  /** 以真實時間 realDt 推進 0–1.0–3.3–3.9 秒三階段演出與終結後的長餘韻（塵雲＋慢落碎屑） */
  update(realDt: number): void {
    for (const inst of this.pool) {
      if (!inst.active || !inst.ctx) continue;
      inst.age += realDt;
      if (inst.age >= PHASE_TOTAL) {
        this.endInstance(inst);
        continue;
      }
      this.stepInstance(inst);
    }
    if (this.aftermathActive && realDt > 0) {
      this.aftermathAge += realDt;
      this.shockAge += realDt;
      if (this.crackAge >= 0) this.crackAge += realDt;
      if (this.finaleAge >= 0) this.finaleAge += realDt;
      this.cataclysmUniforms.uAge.value = this.aftermathAge;
      this.cataclysmUniforms.uShockAge.value = this.shockAge;
      this.cataclysmUniforms.uCrackAge.value = this.crackAge;
      this.cataclysmUniforms.uFinaleAge.value = this.finaleAge;
      const done = (this.finaleAge >= 0 && this.finaleAge >= AFTERMATH_TOTAL_SEC)
        || (this.finaleAge < 0 && this.aftermathAge >= 7.5);
      if (done) this.hideAftermath();
    }
  }

  private stepInstance(inst: UltInstance): void {
    const ctx = inst.ctx!;
    const t = inst.age;
    const openT = Math.min(1, t / PHASE_CHARGE);

    if (t < PHASE_CHARGE) {
      const lift = 2.0 * (1 - Math.pow(1 - openT, 2.2));
      ctx.onCasterFloat(lift, true);
      if (ctx.casterId === 'player') ctx.onUltDim?.(Math.min(1, openT * 2.6));
      return;
    }

    if (ctx.casterId === 'player') {
      const relax = Math.max(0, 1 - (t - PHASE_CHARGE) * 1.4);
      ctx.onUltDim?.(relax * 0.55);
      ctx.onCameraFraming?.(t < 2.6 ? 0.65 : Math.max(0, PHASE_TOTAL - t));
    }

    if (t < PHASE_PILLAR_END) {
      const casterY = Math.max(0, 2.0 * (1 - Math.min(1, (t - PHASE_CHARGE) / 0.45)));
      ctx.onCasterFloat(casterY, t < 1.35);
      this.stepPillarBarrage(inst, t - PHASE_CHARGE);
      return;
    }

    ctx.onCasterFloat(0, false);
    if (!inst.finaleDone) {
      inst.finaleDone = true;
      this.triggerFinale(inst);
    }
  }

  private stepPillarBarrage(inst: UltInstance, pillarElapsed: number): void {
    const expectedTicks = Math.min(8, Math.floor(pillarElapsed / COMBAT_CONST.ultTickInterval) + 1);
    while (inst.ticksDone < expectedTicks) {
      inst.ticksDone++;
      this.applyPillarDamage(inst, inst.ticksDone === 8);
    }
    const explodeTimes = [0.0, 0.65, 1.32];
    while (inst.explodesDone < explodeTimes.length && pillarElapsed >= explodeTimes[inst.explodesDone]!) {
      this.triggerUltExplode(inst, inst.explodesDone);
      inst.explodesDone++;
    }
  }

  private triggerFinale(inst: UltInstance): void {
    const ctx = inst.ctx!;
    const hit = inst.targetPos;
    const ult = EXPLOSION_PRESETS.ultimate;
    // 終結大爆擴大破壞半徑至 12–14 m：中心巨爆自動刻出 8 m 熔岩深坑＋外圍 6 向連環破拆令周邊建築崩塌
    let broken = ctx.destruction.explode(hit, 13.0, ult.force + 3.2, 0.68);
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + 0.25;
      this.tmpBlast.set(hit.x + Math.cos(a) * 7.2, hit.y + 0.8, hit.z + Math.sin(a) * 7.2);
      broken += ctx.destruction.explode(this.tmpBlast, 6.8, ult.force + 1.4, 0.52);
    }
    gameAudio.play('ultFinale', hit);

    this.triggerAftermathWave(hit, true, 1.0);
    this.vfx.spawn('standalone/starblade-explosion', {
      position: hit,
      size: 1.85,
      realTime: true,
    });
    this.vfx.spawn('presets/shockwave', {
      position: hit,
      size: 2.25,
      color: '#ffd88a',
      realTime: true,
    });
    this.vfx.spawn('presets/billowing-airburst', {
      position: hit,
      size: 1.65,
      color: '#ff7a2a',
      realTime: true,
    });
    this.vfx.spawn('presets/smoke-puff', {
      position: hit,
      size: 2.2,
      color: '#5a4a5e',
      realTime: true,
    });
    // 終結大爆瞬間觸發 00GameDevs 衝擊幀與強白閃（400 ms 黑白反相剪影＋強光餘韻）
    ctx.onImpactFrame?.(hit);
    ctx.onScreenFlash?.(0.82, 'ultimate');
    ctx.onImpact(broken, 1.0, 0.56);
  }

  private triggerUltExplode(inst: UltInstance, waveIdx: number): void {
    const ctx = inst.ctx!;
    const hit = inst.targetPos;
    const ult = EXPLOSION_PRESETS.ultimate;
    // 光束落點破壞範圍加大（10–13 m）：中心重爆＋外環破拆＋地形熔岩凹坑
    let broken = ctx.destruction.explode(hit, ult.radius + 3.5, ult.force + 1.8, ult.upward + 0.1);
    if (waveIdx === 0) gameAudio.play('ultPillar', hit, 1, PHASE_PILLAR_END - PHASE_CHARGE);
    gameAudio.play('ultBlast', hit, 0.85 + waveIdx * 0.1);
    this.tmpBlast.set(hit.x, hit.y + 3.4 + waveIdx * 2.4, hit.z);
    broken += ctx.destruction.explode(this.tmpBlast, ult.radius + 2.0, ult.force + 1.0, ult.upward);

    const ringCount = waveIdx === 1 ? 6 : 4;
    const ringDist = waveIdx === 1 ? 6.6 : 5.2;
    for (let k = 0; k < ringCount; k++) {
      const a = (k / ringCount) * Math.PI * 2 + waveIdx * 0.45;
      this.tmpBlast.set(hit.x + Math.cos(a) * ringDist, hit.y + 1.1, hit.z + Math.sin(a) * ringDist);
      broken += ctx.destruction.explode(this.tmpBlast, ult.radius * 0.95, ult.force + 0.6, ult.upward);
      // 外圈噴發火柱與翻湧火焰（僅使用玩家／世界 VFX，絕不與 Boss 共用）
      if (k % 2 === 0) {
        this.vfx.spawn('presets/fire-explosion', {
          position: this.tmpBlast,
          size: 1.35 + waveIdx * 0.2,
          color: '#ff9638',
          realTime: true,
        });
      }
    }

    this.triggerAftermathWave(hit, false, 0.72 + waveIdx * 0.12);
    this.vfx.spawn('presets/shockwave', {
      position: hit,
      size: 1.55 + waveIdx * 0.25,
      color: '#ffca72',
      realTime: true,
    });
    if (waveIdx === 0) {
      this.vfx.spawn('presets/fire-vortex', {
        position: hit,
        size: 1.45,
        color: '#ff8a2a',
        realTime: true,
      });
    }
    if (broken > 0) ctx.onWorldHit?.(hit, true);
    ctx.onImpact(broken, 0.68, 0.34);
  }

  private triggerAftermathWave(hit: Vector3, isFinale: boolean, shockScale: number): void {
    this.aftermathGroup.position.copy(hit);
    this.aftermathGroup.visible = true;
    this.aftermathActive = true;
    this.shockAge = 0;
    this.cataclysmUniforms.uShockScale.value = shockScale;
    this.cataclysmUniforms.uActive.value = 1;
    if (this.crackAge < 0) {
      this.aftermathAge = 0;
      this.crackAge = 0;
    }
    if (isFinale) this.finaleAge = 0;
  }

  private hideAftermath(): void {
    this.aftermathActive = false;
    this.aftermathAge = 0;
    this.shockAge = 99;
    this.crackAge = -1;
    this.finaleAge = -1;
    this.cataclysmUniforms.uActive.value = 0;
    this.cataclysmUniforms.uShockAge.value = 99;
    this.cataclysmUniforms.uCrackAge.value = -1;
    this.cataclysmUniforms.uFinaleAge.value = -1;
    if (this.prewarmed) this.aftermathGroup.visible = false;
  }

  private applyPillarDamage(inst: UltInstance, isFinale: boolean): void {
    const ctx = inst.ctx!;
    const hit = inst.targetPos;
    const hitR = isFinale ? COMBAT_CONST.ultFinisherRadius : COMBAT_CONST.ultPillarRadius + 2.4;
    for (const t of ctx.targets) {
      if (!t.alive || t.id === ctx.casterId) continue;
      const dx = t.position.x - hit.x;
      const dz = t.position.z - hit.z;
      const dist = Math.hypot(dx, dz);
      if (dist > hitR + t.radius) continue;
      if (t.position.y > hit.y + PILLAR_HEIGHT || t.position.y + t.height < hit.y - 2.0) continue;
      const invD = dist > 0.05 ? 1 / dist : 1;
      const kb = isFinale
        ? new Vector3(dx * invD * COMBAT_CONST.ultKnockbackXZ, COMBAT_CONST.ultKnockbackY, dz * invD * COMBAT_CONST.ultKnockbackXZ)
        : new Vector3(0, 1.4, 0);
      ctx.onDamage({
        targetId: t.id, attackerId: ctx.casterId,
        amount: COMBAT_CONST.ultTickDamage, kind: 'ultimate',
        hitPos: t.position.clone().setY(t.position.y + 1.6),
        knockback: kb,
        slowSec: 0,
      });
    }
  }

  private endInstance(inst: UltInstance): void {
    const ctx = inst.ctx;
    inst.active = false;
    inst.cataclysmVfx = null;
    inst.ctx = null;
    if (ctx) {
      ctx.onCasterFloat(0, false);
      if (ctx.casterId === 'player') {
        ctx.onCameraFraming?.(0);
        ctx.onUltDim?.(0);
      }
    }
  }

  collectHazards(out: SkillHazard[]): void {
    for (const inst of this.pool) {
      if (!inst.active || !inst.ctx) continue;
      out.push({
        casterId: inst.ctx.casterId, kind: 'ultimate',
        pos: inst.targetPos, dir: DOWN, radius: 7.0, remainingRange: 2.0,
      });
    }
  }

  warmup(_anchor: Vector3): void {}

  reset(): void {
    for (const inst of this.pool) this.endInstance(inst);
    this.hideAftermath();
  }

  dispose(): void {
    this.reset();
    for (const m of this.aftermathMeshes) {
      m.geometry.dispose();
      (m.material as ShaderMaterial).dispose();
    }
    this.aftermathMeshes.length = 0;
    this.aftermathGroup.clear();
  }
}
