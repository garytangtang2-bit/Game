import type { RigidBody } from '@dimforge/rapier3d-compat';
import {
  DoubleSide, Group, InstancedMesh, Matrix4, PlaneGeometry, Quaternion, ShaderMaterial, UniformsLib, UniformsUtils, Vector3,
} from 'three';
import { CollisionGroups } from '../../physics/Groups';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';
import { KEY_LIGHT_DIR } from './StoneSurfacePatch';
import type { BannerSpec, TowerWaterfallSpec } from './types';

interface BannerRuntime {
  spec: BannerSpec;
  /** 0 = 掛於建築上，1 = 失支撐自由落體，2 = 已淡出隱藏 */
  state: 0 | 1 | 2;
  body: RigidBody | null;
  age: number;
  fading: boolean;
  fadeTimer: number;
}

interface WaterfallRuntime {
  spec: TowerWaterfallSpec;
  bottomY: number;
  currTopY: number;
  targetTopY: number;
  currHeight: number;
  targetHeight: number;
  hidden: boolean;
}

const BANNER_FALL_KILL_Y = -26;

/** 00GameDevs 標準紅色古堡旗幡材質（多頻頂點風動行波、織布纖維、皺摺陰影、金線徽記與夕陽暖邊） */
function createBannerMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    name: 'CastleBanner',
    side: DoubleSide,
    fog: true,
    uniforms: {
      uTime: { value: 0 },
      ...UniformsUtils.clone(UniformsLib.fog),
      // 布面摺影跟場景主平行光
      uSunDir: { value: KEY_LIGHT_DIR.clone() },
    },
    vertexShader: /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying float vFold;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
#include <fog_pars_vertex>
void main() {
  vUv = uv;
  vec3 pos = position;
  float hang = 1.0 - uv.y;
  float pin = smoothstep(0.0, 0.14, hang);
  float seed = instanceMatrix[3].x * 0.73 + instanceMatrix[3].z * 0.41;
  float gust = 0.72 + 0.28 * sin(uTime * 1.15 + seed * 1.7);
  // 主風波＋細碎尾擺顫動（由頂桿向下傳播）
  float wave1 = sin(uTime * 3.1 - hang * 6.8 + uv.x * 2.4 + seed);
  float wave2 = sin(uTime * 5.8 - hang * 12.5 - uv.x * 4.2 + seed * 2.1) * 0.32;
  float dispZ = (wave1 + wave2) * (0.14 + hang * 0.16) * pin * gust;
  float dispX = cos(uTime * 2.4 - hang * 5.2 + seed) * 0.055 * hang * pin * gust;
  pos.z += dispZ;
  pos.x += dispX;
  vFold = wave1 * 0.65 + wave2;
  // 近似皺摺法線偏移供夕陽高光與布面摺影使用
  vec3 nLocal = normalize(vec3(-wave1 * 0.22 * pin, -wave1 * 0.18 * pin, 1.0));
  vec4 wp = modelMatrix * instanceMatrix * vec4(pos, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * nLocal);
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`,
    fragmentShader: /* glsl */ `
uniform vec3 uSunDir;
varying vec2 vUv;
varying float vFold;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
#include <fog_pars_fragment>
float bHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
void main() {
  // 底部雙尖燕尾缺口＋風化磨損微缺邊
  float notch = abs(vUv.x - 0.5) * 0.38;
  float fray = (bHash(floor(vUv * vec2(32.0, 12.0))) - 0.5) * 0.025;
  if (vUv.y < 0.20 - notch + fray) discard;

  // 細密亞麻織紋與水彩顏料漸層
  float weave = sin(vUv.x * 160.0) * sin(vUv.y * 280.0) * 0.045;
  float dirt = (1.0 - smoothstep(0.0, 0.38, vUv.y)) * 0.22;
  vec3 red = mix(vec3(0.36, 0.06, 0.09), vec3(0.74, 0.14, 0.15), vUv.y);
  // 金黃邊框、內細線與十字盾徽
  float border = step(vUv.x, 0.085) + step(0.915, vUv.x) + step(0.935, vUv.y);
  float innerTrim = (step(0.115, vUv.x) * step(vUv.x, 0.135) + step(0.865, vUv.x) * step(vUv.x, 0.885)) * step(0.24, vUv.y) * step(vUv.y, 0.90);
  float crossV = step(abs(vUv.x - 0.5), 0.062) * step(0.32, vUv.y) * step(vUv.y, 0.82);
  float crossH = step(abs(vUv.y - 0.62), 0.042) * step(0.26, vUv.x) * step(vUv.x, 0.74);
  float goldMask = clamp(border + innerTrim * 0.85 + crossV + crossH, 0.0, 1.0);
  vec3 baseCol = mix(red, vec3(0.92, 0.71, 0.26), goldMask);

  // 布面皺摺陰影＋暖紫灰暗面反彈＋夕陽斜照暖金輪廓光（與 T10a 塔身光照一致）
  vec3 wn = normalize(vWorldNormal) * (gl_FrontFacing ? 1.0 : -1.0);
  vec3 vd = normalize(cameraPosition - vWorldPos);
  float ndotl = dot(wn, uSunDir) * 0.5 + 0.5;
  float cel = mix(0.74, 1.10, smoothstep(0.26, 0.74, ndotl + vFold * 0.22));
  float backBounce = (1.0 - smoothstep(0.25, 0.70, ndotl)) * 0.14;
  float rim = pow(1.0 - clamp(dot(wn, vd), 0.0, 1.0), 2.4) * smoothstep(-0.2, 0.8, dot(wn, uSunDir));
  vec3 col = baseCol * (cel + weave) * (1.0 - dirt)
    + baseCol * vec3(0.32, 0.25, 0.36) * backBounce
    + vec3(0.96, 0.46, 0.18) * rim * 0.30;
  gl_FragColor = vec4(col, 1.0);
  #include <fog_fragment>
}`,
  });
}

/** 塔身細瀑布材質（流動水霧＋夕陽暖白反光） */
function createTowerWaterfallMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    name: 'TowerWaterfall',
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
  float s1 = 0.5 + 0.5 * sin(vUv.x * 22.0 + sin(vUv.y * 12.0 + uTime * 4.5) * 1.2);
  float s2 = 0.5 + 0.5 * sin(vUv.x * 40.0 - uTime * 3.0 + vUv.y * 20.0);
  float flow = smoothstep(0.22, 0.88, s1 * 0.6 + s2 * 0.4);
  float edgeX = smoothstep(0.0, 0.24, vUv.x) * (1.0 - smoothstep(0.76, 1.0, vUv.x));
  float fadeY = smoothstep(0.0, 0.18, vUv.y) * (1.0 - smoothstep(0.9, 1.0, vUv.y));
  vec3 col = mix(vec3(0.75, 0.88, 1.0), vec3(1.0, 0.94, 0.88), flow);
  float a = edgeX * fadeY * (0.45 + 0.42 * flow);
  if (a < 0.02) discard;
  gl_FragColor = vec4(col, a);
}`,
  });
}

/** 古堡裝飾容器：集中繪製所有紅旗與塔側細瀑布（共 2 draw calls），並隨建築損毀掉落或縮短 */
export class CastleDecor {
  readonly group = new Group();
  private readonly bannerMat: ShaderMaterial;
  private readonly wfMat: ShaderMaterial;
  private readonly bannerGeo: PlaneGeometry;
  private readonly wfGeo: PlaneGeometry;
  private readonly bannerMesh: InstancedMesh | null = null;
  private readonly wfMesh: InstancedMesh | null = null;
  private readonly banners: BannerRuntime[];
  private readonly waterfalls: WaterfallRuntime[];

  private readonly tmpMat = new Matrix4();
  private readonly tmpRot = new Matrix4();
  private readonly tmpScale = new Matrix4();
  private readonly tmpPos = new Vector3();
  private readonly tmpOffset = new Vector3();
  private readonly tmpQuat = new Quaternion();
  private readonly tmpVecScale = new Vector3();
  private readonly zeroMat = new Matrix4().makeScale(0, 0, 0);

  constructor(
    private readonly physics: PhysicsWorld,
    banners: readonly BannerSpec[],
    waterfalls: readonly TowerWaterfallSpec[],
  ) {
    this.group.name = 'castleDecor';
    this.bannerGeo = new PlaneGeometry(1, 1, 4, 10);
    this.bannerGeo.translate(0, -0.5, 0);
    this.bannerMat = createBannerMaterial();

    this.wfGeo = new PlaneGeometry(1, 1, 1, 1);
    this.wfGeo.translate(0, -0.5, 0);
    this.wfMat = createTowerWaterfallMaterial();

    this.banners = banners.map((spec) => ({
      spec, state: 0, body: null, age: 0, fading: false, fadeTimer: 0,
    }));
    this.waterfalls = waterfalls.map((spec) => ({
      spec,
      bottomY: spec.y - spec.height,
      currTopY: spec.y,
      targetTopY: spec.y,
      currHeight: spec.height,
      targetHeight: spec.height,
      hidden: false,
    }));

    if (banners.length > 0) {
      this.bannerMesh = new InstancedMesh(this.bannerGeo, this.bannerMat, banners.length);
      this.bannerMesh.name = 'castleBanners';
      this.bannerMesh.frustumCulled = true;
      this.group.add(this.bannerMesh);
    }
    if (waterfalls.length > 0) {
      this.wfMesh = new InstancedMesh(this.wfGeo, this.wfMat, waterfalls.length);
      this.wfMesh.name = 'castleWaterfalls';
      this.wfMesh.renderOrder = 3;
      this.wfMesh.frustumCulled = true;
      this.group.add(this.wfMesh);
    }
    this.applyInitialTransforms();
  }

  private applyInitialTransforms(): void {
    if (this.bannerMesh) {
      this.banners.forEach((b, i) => {
        const s = b.spec;
        this.tmpRot.makeRotationY(s.yaw);
        this.tmpScale.makeScale(s.width, s.height, 1);
        this.tmpMat.multiplyMatrices(this.tmpRot, this.tmpScale);
        this.tmpMat.setPosition(this.tmpPos.set(s.x, s.y, s.z));
        this.bannerMesh!.setMatrixAt(i, this.tmpMat);
      });
      this.bannerMesh.instanceMatrix.needsUpdate = true;
      this.bannerMesh.computeBoundingSphere();
      if (this.bannerMesh.boundingSphere) this.bannerMesh.boundingSphere.radius += 12;
    }
    if (this.wfMesh) {
      this.waterfalls.forEach((w, i) => {
        this.writeWaterfallMatrix(i, w.spec, w.currTopY, w.currHeight);
      });
      this.wfMesh.instanceMatrix.needsUpdate = true;
      this.wfMesh.computeBoundingSphere();
      if (this.wfMesh.boundingSphere) this.wfMesh.boundingSphere.radius += 6;
    }
  }

  private writeWaterfallMatrix(index: number, s: TowerWaterfallSpec, topY: number, height: number): void {
    if (!this.wfMesh) return;
    if (height <= 0.08) {
      this.wfMesh.setMatrixAt(index, this.zeroMat);
      return;
    }
    this.tmpRot.makeRotationY(s.yaw);
    this.tmpScale.makeScale(s.width, height, 1);
    this.tmpMat.multiplyMatrices(this.tmpRot, this.tmpScale);
    this.tmpMat.setPosition(this.tmpPos.set(s.x, topY, s.z));
    this.wfMesh.setMatrixAt(index, this.tmpMat);
  }

  /**
   * 建築受損後呼叫：檢查旗幡掛點是否仍由靜止磚支撐，並更新塔側瀑布目標高度。
   */
  syncWithDamage(
    affectedBuildings: Set<number>,
    hasSupportNear: (buildingId: number, x: number, y: number, z: number) => boolean,
    getBuildingTopY: (buildingId: number) => number | null,
    impactCenter?: Vector3,
  ): void {
    for (const b of this.banners) {
      if (b.state !== 0 || !affectedBuildings.has(b.spec.buildingId)) continue;
      if (!hasSupportNear(b.spec.buildingId, b.spec.x, b.spec.y, b.spec.z)) {
        this.dropBanner(b, impactCenter);
      }
    }
    for (const w of this.waterfalls) {
      if (w.hidden || !affectedBuildings.has(w.spec.buildingId)) continue;
      const topY = getBuildingTopY(w.spec.buildingId);
      // 塔頂殘留高度低於瀑布底端 + 1.2 m 或塔已全毀時收埋瀑布
      if (topY === null || topY <= w.bottomY + 1.2) {
        w.targetHeight = 0;
      } else {
        w.targetTopY = Math.min(w.spec.y, topY - 0.15);
        w.targetHeight = Math.max(0, w.targetTopY - w.bottomY);
      }
    }
  }

  /** 將失支撐的旗幡轉為輕量動態剛體，跟隨重力掉落並於落地後淡出 */
  private dropBanner(b: BannerRuntime, impactCenter?: Vector3): void {
    b.state = 1;
    b.age = 0;
    b.fading = false;
    b.fadeTimer = 0;
    const s = b.spec;
    const body = this.physics.world.createRigidBody(
      this.physics.R.RigidBodyDesc.dynamic()
        .setTranslation(s.x, s.y - s.height * 0.5, s.z)
        .setRotation({ x: 0, y: Math.sin(s.yaw * 0.5), z: 0, w: Math.cos(s.yaw * 0.5) })
        .setLinearDamping(0.35)
        .setAngularDamping(0.45)
        .setCanSleep(true),
    );
    this.physics.world.createCollider(
      this.physics.R.ColliderDesc.cuboid(s.width * 0.44, s.height * 0.44, 0.08)
        .setDensity(0.6)
        .setRestitution(0.15)
        .setFriction(0.7)
        .setCollisionGroups(CollisionGroups.debris),
      body,
    );
    let vx = Math.sin(s.yaw) * 1.4 + (Math.random() - 0.5) * 1.0;
    let vz = Math.cos(s.yaw) * 1.4 + (Math.random() - 0.5) * 1.0;
    if (impactCenter) {
      const dx = s.x - impactCenter.x;
      const dz = s.z - impactCenter.z;
      const len = Math.hypot(dx, dz) || 1;
      vx = (dx / len) * 2.2 + (Math.random() - 0.5) * 0.8;
      vz = (dz / len) * 2.2 + (Math.random() - 0.5) * 0.8;
    }
    body.setLinvel({ x: vx, y: 0.4, z: vz }, true);
    body.setAngvel({ x: (Math.random() - 0.5) * 2.4, y: (Math.random() - 0.5) * 1.6, z: (Math.random() - 0.5) * 2.4 }, true);
    b.body = body;
  }

  update(dt: number, fadeDelay = 8): void {
    const bt = this.bannerMat.uniforms['uTime'];
    if (bt) bt.value = (bt.value as number) + dt;
    const wt = this.wfMat.uniforms['uTime'];
    if (wt) wt.value = (wt.value as number) + dt;

    // 同步自由落體中的旗幡並於落地或超時後淡出
    if (this.bannerMesh) {
      let dirty = false;
      for (let i = 0; i < this.banners.length; i++) {
        const b = this.banners[i]!;
        if (b.state !== 1 || !b.body) continue;
        const t = b.body.translation();
        if (t.y < BANNER_FALL_KILL_Y) {
          this.hideBanner(i, b);
          dirty = true;
          continue;
        }
        b.age += dt;
        const landedFade = Math.max(2.5, fadeDelay * 0.65);
        if (!b.fading && (b.age >= fadeDelay || (b.age >= landedFade && b.body.isSleeping()))) {
          b.fading = true;
          b.fadeTimer = 0;
        }
        let scaleMul = 1;
        if (b.fading) {
          b.fadeTimer += dt;
          const p = Math.min(1, b.fadeTimer / 1.1);
          scaleMul = 1 - p * p;
          if (p >= 1) {
            this.hideBanner(i, b);
            dirty = true;
            continue;
          }
        }
        const r = b.body.rotation();
        this.tmpQuat.set(r.x, r.y, r.z, r.w);
        // 旗幡幾何原點位於頂部，故將剛體中心依旋轉向局部 +Y 補償半高
        this.tmpOffset.set(0, b.spec.height * 0.5 * scaleMul, 0).applyQuaternion(this.tmpQuat);
        this.tmpPos.set(t.x + this.tmpOffset.x, t.y + this.tmpOffset.y, t.z + this.tmpOffset.z);
        this.tmpVecScale.set(b.spec.width * scaleMul, b.spec.height * scaleMul, scaleMul);
        this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpVecScale);
        this.bannerMesh.setMatrixAt(i, this.tmpMat);
        dirty = true;
      }
      if (dirty) this.bannerMesh.instanceMatrix.needsUpdate = true;
    }

    // 平滑縮短受損塔身的細瀑布，高度歸零時收埋
    if (this.wfMesh) {
      let dirty = false;
      const k = 1 - Math.exp(-dt * 4.5);
      for (let i = 0; i < this.waterfalls.length; i++) {
        const w = this.waterfalls[i]!;
        if (w.hidden) continue;
        if (Math.abs(w.currHeight - w.targetHeight) < 0.02 && Math.abs(w.currTopY - w.targetTopY) < 0.02) continue;
        w.currHeight += (w.targetHeight - w.currHeight) * k;
        w.currTopY += (w.targetTopY - w.currTopY) * k;
        if (w.targetHeight <= 0.05 && w.currHeight <= 0.12) {
          w.currHeight = 0;
          w.hidden = true;
        }
        this.writeWaterfallMatrix(i, w.spec, w.currTopY, w.currHeight);
        dirty = true;
      }
      if (dirty) this.wfMesh.instanceMatrix.needsUpdate = true;
    }
  }

  private hideBanner(index: number, b: BannerRuntime): void {
    if (b.body) {
      this.physics.world.removeRigidBody(b.body);
      b.body = null;
    }
    b.state = 2;
    this.bannerMesh?.setMatrixAt(index, this.zeroMat);
  }

  /** 重置全部旗幡與瀑布回建築原始狀態 */
  reset(): void {
    for (const b of this.banners) {
      if (b.body) {
        this.physics.world.removeRigidBody(b.body);
        b.body = null;
      }
      b.state = 0;
      b.age = 0;
      b.fading = false;
      b.fadeTimer = 0;
    }
    for (const w of this.waterfalls) {
      w.currTopY = w.spec.y;
      w.targetTopY = w.spec.y;
      w.currHeight = w.spec.height;
      w.targetHeight = w.spec.height;
      w.hidden = false;
    }
    this.applyInitialTransforms();
  }

  dispose(): void {
    for (const b of this.banners) {
      if (b.body) {
        this.physics.world.removeRigidBody(b.body);
        b.body = null;
      }
    }
    this.bannerGeo.dispose();
    this.wfGeo.dispose();
    this.bannerMat.dispose();
    this.wfMat.dispose();
  }
}
