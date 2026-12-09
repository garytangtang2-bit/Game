import {
  AdditiveBlending, Color, DoubleSide, Group, HalfFloatType, InstancedBufferAttribute, InstancedBufferGeometry,
  Mesh, PlaneGeometry, PointLight, ShaderMaterial, Vector3, WebGLRenderTarget,
  type Camera, type Scene, type WebGLRenderer,
} from 'three';
import type { QualityLevel } from '../render/Quality';
import {
  CAST_CHARGE_SPECS, evaluateChargeBeats, setHexColor,
  type BeatSample, type CastChargeElementSpec, type CastChargeKind,
  type CastChargeLifecycle, type CastChargeWorldResponse,
} from './CastChargeConfig';
import {
  buildFocusCoronaMesh, buildFocusOrbMesh, buildInwardParticlesMesh,
  buildInwardRibbonsMesh, type SharedChargeUniforms,
} from './CastChargeCoreLayers';
import {
  buildFireEmbersMesh, buildFireTonguesMesh, buildIceCrystalsMesh,
  buildIceMistMesh, buildLightningSparksMesh, ChargeLightningArcs,
} from './CastChargeElementsA';
import {
  buildEarthCracksMesh, buildEarthRocksMesh, buildUltBladeMesh,
  buildUltPillarsMesh, buildUltStarsMesh, buildWindLeavesMesh, buildWindRibbonsMesh,
} from './CastChargeElementsB';
import {
  GROUND_SIGIL_FRAG, GROUND_SIGIL_VERT, SHOCKWAVE_FRAG, SHOCKWAVE_VERT,
  TARGET_SIGIL_FRAG, TARGET_SIGIL_VERT, VERT_RING_FRAG, VERT_RING_VERT,
} from './CastChargeSigilShader';

const RELEASE_TAIL_SEC = 0.36;
const QUALITY_DENSITY: Readonly<Record<QualityLevel, number>> = { low: 0.45, medium: 0.72, high: 1.0 };

interface DensityEntry {
  readonly geo: InstancedBufferGeometry;
  readonly maxCount: number;
}

/**
 * 玩家全法術蓄力／前搖視覺系統（依 00GameDevs 視覺標準打造，Boss 絕不可共用）：
 * - 由歸一化進度 p（0→1）與決定性時間軸驅動，支援 seek(t) 重現任何瞬間；
 * - 全層預先配置並支援 prewarm() 零首次卡頓、dispose() 徹底釋放；
 * - 效能：快速元素蓄力 ≤ 10 draw calls，大招滿層蓄力 ≤ 15 draw calls（遠低於 25 上限）。
 */
export class CastCharge {
  readonly group = new Group();
  private readonly casterGroup = new Group();
  private readonly targetGroup = new Group();
  private readonly u: SharedChargeUniforms;
  private readonly light: PointLight;

  // 核心層
  private readonly groundSigil: Mesh;
  private readonly groundSigilUpper: Mesh;
  private readonly verticalRings: Mesh;
  private readonly focusOrb: Mesh;
  private readonly focusCorona: Mesh;
  private readonly inwardRibbons: Mesh;
  private readonly inwardParticles: Mesh;
  private readonly releaseShockwave: Mesh;

  // 遠端目標鎖定層（土／大招）
  private readonly targetSigil: Mesh;
  private readonly targetLockRing: Mesh;

  // 元素特色層
  private readonly fireTongues: Mesh;
  private readonly fireEmbers: Mesh;
  private readonly iceCrystals: Mesh;
  private readonly iceMist: Mesh;
  private readonly lightningArcs: ChargeLightningArcs;
  private readonly lightningSparks: Mesh;
  private readonly windRibbons: Mesh;
  private readonly windLeaves: Mesh;
  private readonly earthRocks: Mesh;
  private readonly earthCracks: Mesh;
  private readonly ultStars: Mesh;
  private readonly ultBlade: Mesh;
  private readonly ultPillars: Mesh;

  private readonly allMeshes: Mesh[] = [];
  private readonly densityEntries: DensityEntry[] = [];
  private readonly beatSample: BeatSample = { beat: 0, orbScale: 0, compress: 0 };
  private readonly worldResp = {
    envDarkness: 0, cameraPushIn: 0, fovSqueezeDeg: 0, pulseTrauma: 0, releaseFlash: 0,
  };

  private kind: CastChargeKind = 'fire';
  /** 普攻長按蓄力模式：手心光球隨段數變大、粒子吸入；冇地面法陣、唔壓暗世界 */
  private basicHold = false;
  /** 蓄力段數（0..3 連續值） */
  private basicHoldLevel = 0;
  /** 升段閃光（1 → 0，約 0.25 秒衰減） */
  private basicHoldFlash = 0;
  private spec: CastChargeElementSpec = CAST_CHARGE_SPECS.fire;
  private duration = 0.4;
  private elapsed = 0;
  private releaseAge = -1;
  private active = false;
  private stopping = false;
  private stopAge = 0;
  private quality: QualityLevel = 'medium';
  private envDarkenMax = 0.72;
  private camPushMax = 0.58;
  private fovSqueezeMax = 5.0;

  constructor() {
    this.group.name = 'playerCastCharge';
    this.casterGroup.name = 'castChargeCaster';
    this.targetGroup.name = 'castChargeTarget';
    this.group.add(this.casterGroup, this.targetGroup);

    this.u = {
      uTime: { value: 0 },
      uProgress: { value: 0 },
      uBeat: { value: 0 },
      uCompress: { value: 0 },
      uRelease: { value: 0 },
      uReleaseAge: { value: 0 },
      uAlpha: { value: 0 },
      uElement: { value: 1 },
      uDetail: { value: 1 },
      uRadius: { value: 1.85 },
      uSuctionRadius: { value: 4.8 },
      uOrbRadius: { value: 0.16 },
      uHandOffset: { value: new Vector3(0.32, 1.15, -0.35) },
      uPrimary: { value: new Color('#ff5e18') },
      uInlay: { value: new Color('#ffd466') },
      uHotCore: { value: new Color('#fff6d8') },
      uDarkInk: { value: new Color('#240602') },
    };

    // 施法者元素脈動點光源（不投陰影；永遠常駐場景且 visible = true，只調整 intensity，確保場景可見燈數不變）
    this.light = new PointLight('#ff5e18', 0, 14, 1.8);
    this.light.name = 'castChargeLight';
    this.light.castShadow = false;
    this.light.visible = true;
    this.casterGroup.add(this.light);

    this.groundSigil = this.createGroundSigil(0);
    this.groundSigilUpper = this.createGroundSigil(1);
    this.verticalRings = this.createVerticalRings(4, 1.0, 'charge-vertical-rings');
    this.focusOrb = buildFocusOrbMesh(this.u);
    this.focusCorona = buildFocusCoronaMesh(this.u);
    this.inwardRibbons = buildInwardRibbonsMesh(this.u, 20);
    this.inwardParticles = buildInwardParticlesMesh(this.u, 160);
    this.releaseShockwave = this.createReleaseShockwave();

    this.targetSigil = this.createTargetSigil();
    this.targetLockRing = this.createVerticalRings(2, 1.0, 'charge-target-lock-ring');

    this.fireTongues = buildFireTonguesMesh(this.u, 14);
    this.fireEmbers = buildFireEmbersMesh(this.u, 64);
    this.iceCrystals = buildIceCrystalsMesh(this.u, 16);
    this.iceMist = buildIceMistMesh(this.u, 28);
    this.lightningArcs = new ChargeLightningArcs(this.u);
    this.lightningSparks = buildLightningSparksMesh(this.u, 44);
    this.windRibbons = buildWindRibbonsMesh(this.u, 12);
    this.windLeaves = buildWindLeavesMesh(this.u, 56);
    this.earthRocks = buildEarthRocksMesh(this.u, 18);
    this.earthCracks = buildEarthCracksMesh(this.u);
    this.ultStars = buildUltStarsMesh(this.u, 160);
    this.ultBlade = buildUltBladeMesh(this.u);
    this.ultPillars = buildUltPillarsMesh(this.u, 6);

    this.casterGroup.add(
      this.groundSigil, this.groundSigilUpper, this.verticalRings,
      this.focusOrb, this.focusCorona, this.inwardRibbons, this.inwardParticles,
      this.releaseShockwave, this.fireTongues, this.fireEmbers,
      this.iceCrystals, this.iceMist, this.lightningArcs.mesh, this.lightningSparks,
      this.windRibbons, this.windLeaves, this.earthRocks, this.earthCracks,
      this.ultStars, this.ultBlade, this.ultPillars,
    );
    this.targetGroup.add(this.targetSigil, this.targetLockRing);

    this.allMeshes.push(
      this.groundSigil, this.groundSigilUpper, this.verticalRings,
      this.focusOrb, this.focusCorona, this.inwardRibbons, this.inwardParticles,
      this.releaseShockwave, this.targetSigil, this.targetLockRing,
      this.fireTongues, this.fireEmbers, this.iceCrystals, this.iceMist,
      this.lightningArcs.mesh, this.lightningSparks, this.windRibbons, this.windLeaves,
      this.earthRocks, this.earthCracks, this.ultStars, this.ultBlade, this.ultPillars,
    );
    this.registerDensity(this.inwardRibbons, 20);
    this.registerDensity(this.inwardParticles, 160);
    this.registerDensity(this.fireEmbers, 64);
    this.registerDensity(this.iceMist, 28);
    this.registerDensity(this.lightningSparks, 44);
    this.registerDensity(this.windLeaves, 56);
    this.registerDensity(this.ultStars, 160);
    this.hideAll();
  }

  private createGroundSigil(tier: number): Mesh {
    const geo = new PlaneGeometry(2, 2);
    const mat = new ShaderMaterial({
      uniforms: { ...this.u, uTier: { value: tier } },
      vertexShader: GROUND_SIGIL_VERT,
      fragmentShader: GROUND_SIGIL_FRAG,
      transparent: true, depthWrite: false, blending: AdditiveBlending,
      side: DoubleSide, forceSinglePass: true, toneMapped: false,
    });
    const m = new Mesh(geo, mat);
    m.name = tier === 0 ? 'charge-ground-sigil' : 'charge-upper-sigil';
    m.frustumCulled = false;
    m.renderOrder = tier === 0 ? 1 : 3;
    return m;
  }

  private createVerticalRings(ringCount: number, radiusScale: number, name: string): Mesh {
    const base = new PlaneGeometry(1, 1, 48, 1);
    const geo = new InstancedBufferGeometry();
    geo.index = base.index ? base.index.clone() : null;
    for (const [k, attr] of Object.entries(base.attributes)) geo.setAttribute(k, attr.clone());
    base.dispose();
    const rings = new Float32Array(ringCount * 4);
    for (let i = 0; i < ringCount; i++) {
      rings[i * 4] = i;
      rings[i * 4 + 1] = (0.72 + i * 0.14) * radiusScale;
      rings[i * 4 + 2] = i % 2 === 0 ? 1 : -1;
      rings[i * 4 + 3] = i * 1.45;
    }
    geo.setAttribute('aRing', new InstancedBufferAttribute(rings, 4));
    geo.instanceCount = ringCount;
    const mat = new ShaderMaterial({
      uniforms: { ...this.u, uBaseRadius: { value: 1.6 } },
      vertexShader: VERT_RING_VERT,
      fragmentShader: VERT_RING_FRAG,
      transparent: true, depthWrite: false, blending: AdditiveBlending,
      side: DoubleSide, forceSinglePass: true, toneMapped: false,
    });
    const m = new Mesh(geo, mat);
    m.name = name;
    m.frustumCulled = false;
    m.renderOrder = 3;
    return m;
  }

  private createTargetSigil(): Mesh {
    const geo = new PlaneGeometry(2, 2);
    const mat = new ShaderMaterial({
      uniforms: { ...this.u, uRadius: { value: 5.4 } },
      vertexShader: TARGET_SIGIL_VERT,
      fragmentShader: TARGET_SIGIL_FRAG,
      transparent: true, depthWrite: false, blending: AdditiveBlending,
      side: DoubleSide, forceSinglePass: true, toneMapped: false,
    });
    const m = new Mesh(geo, mat);
    m.name = 'charge-target-sigil';
    m.frustumCulled = false;
    m.renderOrder = 1;
    return m;
  }

  private createReleaseShockwave(): Mesh {
    const geo = new PlaneGeometry(2, 2);
    const mat = new ShaderMaterial({
      uniforms: { ...this.u, uRadius: { value: 4.5 }, uAlpha: { value: 1 } },
      vertexShader: SHOCKWAVE_VERT,
      fragmentShader: SHOCKWAVE_FRAG,
      transparent: true, depthWrite: false, blending: AdditiveBlending,
      side: DoubleSide, forceSinglePass: true, toneMapped: false,
    });
    const m = new Mesh(geo, mat);
    m.name = 'charge-release-shockwave';
    m.frustumCulled = false;
    m.renderOrder = 7;
    return m;
  }

  private registerDensity(mesh: Mesh, maxCount: number): void {
    if (mesh.geometry instanceof InstancedBufferGeometry) {
      this.densityEntries.push({ geo: mesh.geometry, maxCount });
    }
  }

  get phase(): CastChargeLifecycle {
    if (!this.active) return 'finished';
    if (this.stopping || this.releaseAge >= 0) return 'ending';
    return this.elapsed < this.duration * 0.18 ? 'starting' : 'active';
  }

  get finished(): boolean {
    return !this.active;
  }

  /** 套用畫質等級（僅改 instanceCount，絕不重建緩衝） */
  applyQuality(level: QualityLevel): void {
    this.quality = level;
    const scale = QUALITY_DENSITY[level];
    this.u.uDetail.value = level === 'low' ? 0.72 : level === 'medium' ? 0.90 : 1.0;
    for (const e of this.densityEntries) {
      e.geo.instanceCount = Math.max(4, Math.round(e.maxCount * scale));
    }
  }

  /** 更新世界反應上限參數（供 ChargeTuning 面板即時調參） */
  setResponseLimits(envDarkenMax: number, camPushMax: number, fovSqueezeMax: number): void {
    this.envDarkenMax = envDarkenMax;
    this.camPushMax = camPushMax;
    this.fovSqueezeMax = fovSqueezeMax;
  }

  /** 啟動指定法術的蓄力演出 */
  start(kind: CastChargeKind, durationSec: number, colorOverride?: string): void {
    this.basicHold = false;
    this.kind = kind;
    this.spec = CAST_CHARGE_SPECS[kind];
    this.duration = Math.max(0.04, durationSec);
    this.elapsed = 0;
    this.releaseAge = -1;
    this.stopping = false;
    this.stopAge = 0;
    this.active = true;
    setHexColor(this.u.uPrimary.value, colorOverride ?? this.spec.primary);
    setHexColor(this.u.uInlay.value, this.spec.inlay);
    setHexColor(this.u.uHotCore.value, this.spec.hotCore);
    setHexColor(this.u.uDarkInk.value, this.spec.darkInk);
    this.light.color.copy(this.u.uPrimary.value);
    this.u.uElement.value = this.spec.index;
    this.u.uRadius.value = this.spec.sigilRadius;
    this.u.uSuctionRadius.value = this.spec.suctionRadius;
    (this.verticalRings.material as ShaderMaterial).uniforms['uBaseRadius']!.value = Math.max(0.9, this.spec.sigilRadius * 0.72);
    (this.targetSigil.material as ShaderMaterial).uniforms['uRadius']!.value = this.spec.targetRadius;
    (this.targetLockRing.material as ShaderMaterial).uniforms['uBaseRadius']!.value = this.spec.targetRadius * 0.85;
    (this.releaseShockwave.material as ShaderMaterial).uniforms['uRadius']!.value = Math.max(2.6, this.spec.sigilRadius * 2.15);
    this.applyQuality(this.quality);
    this.evaluate();
  }

  /** 開始普攻長按蓄力演出（elementKind 決定粒子色系，primaryHex 為元素主色） */
  startBasicHold(primaryHex: string, elementKind: CastChargeKind): void {
    this.start('basic', 1e5, primaryHex);
    this.basicHold = true;
    this.basicHoldLevel = 0;
    this.basicHoldFlash = 0;
    this.u.uElement.value = CAST_CHARGE_SPECS[elementKind].index;
    this.evaluate();
  }

  /** 更新蓄力段數（0..3 連續值，整數位係已達段數） */
  setBasicHoldLevel(level: number): void {
    if (this.basicHold) this.basicHoldLevel = Math.max(0, Math.min(3, level));
  }

  /** 升段瞬間閃一下 */
  pulseBasicHold(): void {
    if (this.basicHold) this.basicHoldFlash = 1;
  }

  /** 結束蓄力演出（放手出招或者被打斷），即時收起 */
  endBasicHold(): void {
    if (!this.basicHold) return;
    this.reset();
  }

  /** 普攻專用：0.08 s 手心快速耀斑（僅 1 draw call，無地面法陣） */
  playBasicFlash(casterPos: Vector3, handPos: Vector3, primaryHex: string, durationSec = 0.08): void {
    this.setAnchors(casterPos, handPos);
    this.start('basic', durationSec, primaryHex);
  }

  /** 更新施法者腳底、施法手心與地面目標鎖定點世界座標 */
  setAnchors(casterPos: Vector3, handPos: Vector3, targetPos?: Vector3): void {
    this.casterGroup.position.copy(casterPos);
    this.u.uHandOffset.value.copy(handPos).sub(casterPos);
    this.light.position.copy(this.u.uHandOffset.value).setY(Math.max(0.85, this.u.uHandOffset.value.y));
    if (targetPos) this.targetGroup.position.copy(targetPos);
  }

  /** 以歸一化進度 p（0..1）直接設定蓄力狀態 */
  setProgress(p: number): void {
    if (!this.active) return;
    this.elapsed = Math.max(0, Math.min(1, p)) * this.duration;
    this.evaluate();
  }

  /** 觸發釋放瞬間閃光＋地面衝擊波環並進入收尾階段 */
  triggerRelease(): void {
    if (!this.active || this.releaseAge >= 0) return;
    this.elapsed = this.duration;
    this.releaseAge = 0;
    this.evaluate();
  }

  update(dt: number): void {
    if (!this.active || !Number.isFinite(dt) || dt < 0) return;
    if (this.stopping) {
      this.stopAge += dt;
      if (this.stopAge >= 0.22) {
        this.reset();
        return;
      }
      this.evaluate();
      return;
    }
    if (this.releaseAge >= 0) {
      this.releaseAge += dt;
      if (this.releaseAge >= RELEASE_TAIL_SEC) {
        this.reset();
        return;
      }
      this.evaluate();
      return;
    }
    this.elapsed += dt;
    if (this.basicHold) this.basicHoldFlash = Math.max(0, this.basicHoldFlash - dt * 4);
    if (this.kind === 'basic' && this.elapsed >= this.duration) {
      this.reset();
      return;
    }
    if (this.elapsed > this.duration) this.elapsed = this.duration;
    this.evaluate();
  }

  /** 決定性時間軸取樣（0..duration 為蓄力段；duration..duration+RELEASE_TAIL_SEC 為釋放收尾段） */
  seek(t: number): void {
    if (!this.active) return;
    this.stopping = false;
    this.stopAge = 0;
    if (t <= this.duration) {
      this.elapsed = Math.max(0, t);
      this.releaseAge = -1;
    } else {
      this.elapsed = this.duration;
      this.releaseAge = Math.min(RELEASE_TAIL_SEC, t - this.duration);
    }
    this.evaluate();
  }

  private evaluate(): void {
    const p = Math.max(0, Math.min(1, this.elapsed / Math.max(0.001, this.duration)));
    const isRel = this.releaseAge >= 0;
    const relNorm = isRel ? Math.min(1, this.releaseAge / RELEASE_TAIL_SEC) : 0;
    const stopFade = this.stopping ? Math.max(0, 1 - this.stopAge / 0.22) : 1;
    const visualTime = this.elapsed + (isRel ? this.releaseAge : 0);

    evaluateChargeBeats(p, this.spec.beatCount, this.beatSample);
    const { beat, orbScale, compress } = this.beatSample;

    // 釋放後快速淡出蓄力層（0.18 s 內收斂消失），同時點亮衝擊波與手閃
    const chargeAlpha = (isRel ? Math.max(0, 1 - relNorm * 2.2) : Math.min(1, p / 0.08)) * stopFade;
    const releaseFlash = isRel ? Math.pow(Math.max(0, 1 - relNorm * 2.6), 1.8) * stopFade : 0;

    this.u.uTime.value = visualTime;
    this.u.uProgress.value = p;
    this.u.uBeat.value = isRel ? 0 : beat;
    this.u.uCompress.value = isRel ? 0 : compress;
    this.u.uRelease.value = relNorm;
    this.u.uReleaseAge.value = relNorm;
    this.u.uAlpha.value = chargeAlpha;

    // R2-6（第 2 次面試官評審：放隕石時主角身上一大團白 bloom 連角色都遮埋）：元素手上能量球縮細
    const baseOrb = this.kind === 'ultimate' ? 0.34 : this.kind === 'earth' ? 0.17 : 0.15;
    this.u.uOrbRadius.value = this.kind === 'basic' ? 0.14 : Math.max(0.02, baseOrb * orbScale);
    const coronaMat = this.focusCorona.material as ShaderMaterial;
    const shockMat = this.releaseShockwave.material as ShaderMaterial;

    this.hideAll();
    if (this.kind === 'basic' && this.basicHold) {
      this.evaluateBasicHold(visualTime, stopFade, coronaMat);
      return;
    }
    if (this.kind === 'basic') {
      const flashA = Math.sin(p * Math.PI) * stopFade;
      this.u.uAlpha.value = flashA;
      coronaMat.uniforms['uAlpha']!.value = flashA;
      coronaMat.uniforms['uFlashBoost']!.value = 0.85;
      this.focusCorona.visible = flashA > 0.005;
      this.light.intensity = flashA * 3.5;
      this.worldResp.envDarkness = 0;
      this.worldResp.cameraPushIn = 0;
      this.worldResp.fovSqueezeDeg = 0;
      this.worldResp.pulseTrauma = 0;
      this.worldResp.releaseFlash = flashA * 0.2;
      return;
    }

    const showCharge = chargeAlpha > 0.005;
    coronaMat.uniforms['uAlpha']!.value = Math.max(chargeAlpha, releaseFlash);
    coronaMat.uniforms['uFlashBoost']!.value = releaseFlash * 1.45;
    shockMat.uniforms['uAlpha']!.value = stopFade;
    // Gary 2026-12-10（I2）：五元素蓄力以前有直立光環、內吸光帶、粒子、雙層法陣，白色一大堆包住主角，
    // 放咗乜都睇唔到 → 元素技只留腳下細元素色法陣＋手上能量球＋少量元素粒子；只有大招保留全套
    const full = this.kind === 'ultimate';
    this.groundSigil.visible = showCharge;
    this.groundSigilUpper.visible = showCharge && full;
    this.verticalRings.visible = showCharge && full;
    this.focusOrb.visible = showCharge && !isRel;
    this.focusCorona.visible = full ? (showCharge || releaseFlash > 0.005) : releaseFlash > 0.005;
    this.inwardRibbons.visible = showCharge && !isRel && full;
    this.inwardParticles.visible = showCharge && !isRel && full;
    this.releaseShockwave.visible = isRel && relNorm < 0.99;

    const showTarget = showCharge && this.spec.hasTargetTelegraph;
    this.targetSigil.visible = showTarget;
    this.targetLockRing.visible = showTarget;

    if (showCharge && !isRel) {
      this.fireTongues.visible = this.kind === 'fire';
      this.fireEmbers.visible = this.kind === 'fire';
      this.iceCrystals.visible = this.kind === 'ice';
      this.iceMist.visible = this.kind === 'ice';
      this.lightningArcs.mesh.visible = this.kind === 'lightning';
      this.lightningSparks.visible = this.kind === 'lightning';
      if (this.kind === 'lightning') {
        this.lightningArcs.sync(visualTime, p, this.spec.sigilRadius, Math.max(1.0, this.u.uHandOffset.value.y));
      }
      this.windRibbons.visible = this.kind === 'wind';
      this.windLeaves.visible = this.kind === 'wind';
      this.earthRocks.visible = this.kind === 'earth';
      this.earthCracks.visible = this.kind === 'earth';
      this.ultStars.visible = this.kind === 'ultimate';
      this.ultBlade.visible = this.kind === 'ultimate';
      this.ultPillars.visible = this.kind === 'ultimate';
    }

    // 元素脈動點光源閃爍
    const flicker = 0.84 + 0.16 * Math.sin(visualTime * 31.0);
    const lightPeak = this.kind === 'ultimate' ? 11.0 : this.kind === 'earth' ? 8.5 : 5.8;
    this.light.intensity = ((0.3 + 0.7 * p) * chargeAlpha * (1 + beat * 0.55) * flicker + releaseFlash * 1.9) * lightPeak;

    // 世界反應：環境壓暗（meteor-strike envDarkness 曲線）、鏡頭尾段推進與 FOV 收緊
    const darkCurve = isRel ? Math.max(0, 1 - relNorm * 1.6) * 0.65 : Math.pow(p, 1.35) * (0.85 + 0.15 * beat);
    const camCurve = isRel ? Math.max(0, 1 - relNorm * 3.8) : Math.pow(Math.max(0, (p - 0.35) / 0.65), 1.6);
    this.worldResp.envDarkness = Math.min(1, darkCurve * this.spec.darkenScale * this.envDarkenMax * stopFade);
    this.worldResp.cameraPushIn = camCurve * this.spec.cameraScale * this.camPushMax * stopFade;
    this.worldResp.fovSqueezeDeg = camCurve * this.spec.cameraScale * this.fovSqueezeMax * stopFade;
    this.worldResp.pulseTrauma = !isRel && p > 0.55 ? beat * this.spec.cameraScale * 0.045 : 0;
    this.worldResp.releaseFlash = releaseFlash;
  }

  /**
   * 普攻長按蓄力演出：
   * - 第 0 段（未夠 1 段）：細光球；第 1 段起粒子吸入手心；第 2 段起加能量絲帶；
   * - 光球半徑 0.06 → 0.17 m（光暈約 3.8–5.5 倍，最大約 0.9 m，唔會貼鏡變白霧）、點光 1.2 → 5.1；
   * - 粒子／絲帶用持續增加嘅 uProgress 推動，按住幾耐都不停由外捲入手心；
   * - 世界反應好輕：最多壓暗 0.12、鏡頭推近 0.18、FOV 收 2.5°，唔搶技能蓄力風頭。
   */
  private evaluateBasicHold(t: number, stopFade: number, coronaMat: ShaderMaterial): void {
    const L = this.basicHoldLevel;
    const k = L / 3;
    const fl = this.basicHoldFlash;
    const flicker = 0.88 + 0.12 * Math.sin(t * 27.0);
    const alpha = Math.min(1, 0.45 + L * 0.25) * stopFade;
    this.u.uProgress.value = 0.2 + t * 0.45;
    this.u.uBeat.value = fl;
    this.u.uCompress.value = 0;
    this.u.uRelease.value = 0;
    this.u.uReleaseAge.value = 0;
    this.u.uAlpha.value = alpha;
    this.u.uOrbRadius.value = 0.06 + 0.035 * L + 0.03 * fl;
    this.u.uSuctionRadius.value = 0.7 + 0.25 * L;
    coronaMat.uniforms['uAlpha']!.value = alpha * (0.55 + 0.15 * L);
    coronaMat.uniforms['uFlashBoost']!.value = 0.08 * L + fl * 0.45;
    this.focusOrb.visible = alpha > 0.005;
    this.focusCorona.visible = alpha > 0.005;
    this.inwardParticles.visible = alpha > 0.005 && L >= 0.6;
    this.inwardRibbons.visible = alpha > 0.005 && L >= 2;
    this.light.intensity = (1.2 + 1.3 * L + fl * 3.0) * flicker * stopFade;
    this.worldResp.envDarkness = 0.04 * L * stopFade;
    this.worldResp.cameraPushIn = 0.18 * k * stopFade;
    this.worldResp.fovSqueezeDeg = 2.5 * k * stopFade;
    this.worldResp.pulseTrauma = 0;
    this.worldResp.releaseFlash = fl * 0.3;
  }

  /** 取得本幀世界反應數值（環境變暗、鏡頭推近、FOV 收緊、脈衝震動） */
  getWorldResponse(): CastChargeWorldResponse {
    return this.worldResp;
  }

  /** 統計當前可見層數（= 實際 Draw Calls，供驗證與報告核對） */
  getActiveDrawCalls(): number {
    let n = 0;
    for (const m of this.allMeshes) if (m.visible) n++;
    return n;
  }

  /** 載入時預熱全部元素與階段著色器（以真實 scene 光照＋HalfFloatType 16×16 目標編譯，確保 cache key 與實戰一致） */
  prewarm(renderer: WebGLRenderer, camera: Camera, scene?: Scene): void {
    const scratch = new WebGLRenderTarget(16, 16, { type: HalfFloatType });
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevXr = renderer.xr.enabled;
    const prevShadowAuto = renderer.shadowMap.autoUpdate;
    const kinds: readonly CastChargeKind[] = ['basic', 'fire', 'ice', 'lightning', 'wind', 'earth', 'ultimate'];
    const anchor = new Vector3(0, 0, -6);
    const hand = new Vector3(0.3, 1.2, -6.2);
    const target = new Vector3(0, 0, -14);
    const renderRoot = scene ?? this.group;
    try {
      renderer.xr.enabled = false;
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(scratch);
      renderer.autoClear = true;
      for (const k of kinds) {
        this.setAnchors(anchor, hand, target);
        this.start(k, 1.0);
        this.seek(0.55);
        this.group.updateWorldMatrix(true, true);
        renderer.compile(this.group, camera, scene);
        renderer.render(renderRoot, camera);
        if (k === 'ultimate') {
          this.seek(1.08);
          this.group.updateWorldMatrix(true, true);
          renderer.render(renderRoot, camera);
        }
      }
    } finally {
      this.reset();
      renderer.setRenderTarget(prevTarget);
      renderer.autoClear = prevAutoClear;
      renderer.xr.enabled = prevXr;
      renderer.shadowMap.autoUpdate = prevShadowAuto;
      scratch.dispose();
    }
  }

  /** 平滑中止蓄力（不硬切，0.22 s 內淡出） */
  stop(): void {
    if (!this.active || this.stopping) return;
    this.stopping = true;
    this.stopAge = 0;
  }

  /** 立即重置並隱藏全部圖層 */
  reset(): void {
    this.active = false;
    this.basicHold = false;
    this.basicHoldLevel = 0;
    this.basicHoldFlash = 0;
    this.stopping = false;
    this.elapsed = 0;
    this.releaseAge = -1;
    this.stopAge = 0;
    this.light.intensity = 0;
    this.worldResp.envDarkness = 0;
    this.worldResp.cameraPushIn = 0;
    this.worldResp.fovSqueezeDeg = 0;
    this.worldResp.pulseTrauma = 0;
    this.worldResp.releaseFlash = 0;
    this.hideAll();
  }

  private hideAll(): void {
    for (const m of this.allMeshes) m.visible = false;
  }

  /** 釋放所有幾何體與著色器材質 */
  dispose(): void {
    this.reset();
    for (const m of this.allMeshes) {
      if (m === this.lightningArcs.mesh) continue;
      m.geometry.dispose();
      (m.material as ShaderMaterial).dispose();
    }
    this.lightningArcs.dispose();
    this.light.dispose();
    this.group.removeFromParent();
    this.group.clear();
  }
}
