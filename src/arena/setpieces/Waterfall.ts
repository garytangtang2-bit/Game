import {
  type BufferGeometry, Color, DoubleSide, Euler, Group, InstancedBufferAttribute,
  InstancedMesh, Matrix4, Quaternion, ShaderMaterial, Vector3,
} from 'three';
import type { QualityLevel } from '../../render/Quality';
import type {
  BridgeWaterSpillSpec, SetpieceCameraStop, SetpiecePartStats, WaterfallInstanceSpec,
} from './types';
import { WATERFALL_CURTAIN_FRAG, WATERFALL_CURTAIN_VERT } from './WaterfallCurtainShader';
import { buildWaterfallLayout } from './WaterfallData';
import { createCurvedWaterfallGeometry, createMistPuffGeometry } from './WaterfallGeo';
import { WATERFALL_MIST_FRAG, WATERFALL_MIST_VERT } from './WaterfallSprayShader';

const PUFFS_PER_WATERFALL = 7; // 每條瀑布：3 團頂部水唇浪花 + 4 團底部翻捲水霧

function countGeoTris(geo: BufferGeometry): number {
  const cnt = geo.index ? geo.index.count : (geo.attributes['position']?.count ?? 0);
  return Math.floor(cnt / 3);
}

/**
 * 浮空島瀑布系統（共 2 個 Draw Calls，零每幀配置）：
 * 1) 彎曲帶狀半透明水簾（InstancedMesh，forceSinglePass）：多層快速細流紋、藍白漸變透崖、破碎水絲；
 * 2) 頂部細長翻白浪花冠 + 底部翻捲水霧（InstancedMesh）：不透明 discard 實體飛沫與水霧。
 */
export class WaterfallSystem {
  readonly group = new Group();
  private readonly specs: readonly WaterfallInstanceSpec[];
  private readonly counts: Readonly<Record<QualityLevel, number>>;
  private readonly curtainGeo: BufferGeometry;
  private readonly mistGeo: BufferGeometry;
  private readonly curtainMat: ShaderMaterial;
  private readonly mistMat: ShaderMaterial;
  private readonly curtainMesh: InstancedMesh;
  private readonly mistMesh: InstancedMesh;
  private quality: QualityLevel = 'medium';

  constructor(sunDir: Vector3, bridgeSpills: readonly BridgeWaterSpillSpec[]) {
    this.group.name = 'setpieceWaterfalls';
    const layout = buildWaterfallLayout(bridgeSpills);
    this.specs = layout.specs;
    this.counts = layout.counts;

    const total = Math.max(1, this.specs.length);
    this.curtainGeo = createCurvedWaterfallGeometry(10, 22);
    this.mistGeo = createMistPuffGeometry(2);

    const wfData = new Float32Array(total * 4);
    const wfBob = new Float32Array(total * 2);
    this.curtainGeo.setAttribute('aWfData', new InstancedBufferAttribute(wfData, 4));
    this.curtainGeo.setAttribute('aWfBob', new InstancedBufferAttribute(wfBob, 2));

    const totalPuffs = total * PUFFS_PER_WATERFALL;
    const mistParams = new Float32Array(totalPuffs * 4);
    const mistBob = new Float32Array(totalPuffs * 2);
    this.mistGeo.setAttribute('aMistParams', new InstancedBufferAttribute(mistParams, 4));
    this.mistGeo.setAttribute('aMistBob', new InstancedBufferAttribute(mistBob, 2));

    const sun = sunDir.clone().normalize();
    this.curtainMat = new ShaderMaterial({
      name: 'SetpieceWaterfallCurtain',
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      fog: false,
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: sun.clone() },
        uFogColor: { value: new Color('#b892d4') },
        uFogDensity: { value: 0.0017 },
      },
      vertexShader: WATERFALL_CURTAIN_VERT,
      fragmentShader: WATERFALL_CURTAIN_FRAG,
    });
    this.curtainMat.forceSinglePass = true;

    this.mistMat = new ShaderMaterial({
      name: 'SetpieceWaterfallMist',
      transparent: false,
      depthWrite: true,
      side: DoubleSide,
      fog: false,
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: sun.clone() },
        uFogColor: { value: new Color('#b892d4') },
        uFogDensity: { value: 0.0017 },
      },
      vertexShader: WATERFALL_MIST_VERT,
      fragmentShader: WATERFALL_MIST_FRAG,
    });

    this.curtainMesh = new InstancedMesh(this.curtainGeo, this.curtainMat, total);
    this.curtainMesh.name = 'waterfallCurtains';
    this.curtainMesh.renderOrder = 3;
    this.curtainMesh.castShadow = false;
    this.curtainMesh.receiveShadow = false;
    this.curtainMesh.frustumCulled = false;

    this.mistMesh = new InstancedMesh(this.mistGeo, this.mistMat, totalPuffs);
    this.mistMesh.name = 'waterfallSprayAndMist';
    this.mistMesh.castShadow = false;
    this.mistMesh.receiveShadow = false;
    this.mistMesh.frustumCulled = false;

    this.populateInstances(wfData, wfBob, mistParams, mistBob);
    this.group.add(this.curtainMesh, this.mistMesh);
    this.applyQuality('medium');
  }

  /** 一次性寫入所有瀑布水簾、頂部浪花與底部水霧實例矩陣（全程無每幀配置） */
  private populateInstances(
    wfData: Float32Array,
    wfBob: Float32Array,
    mistParams: Float32Array,
    mistBob: Float32Array,
  ): void {
    const m = new Matrix4();
    const pos = new Vector3();
    const quat = new Quaternion();
    const euler = new Euler();
    const sc = new Vector3();

    for (let i = 0; i < this.specs.length; i++) {
      const s = this.specs[i]!;
      // 水簾實例：縮放 X=width、Y=height、Z=archOut，朝崖外旋轉 yaw
      euler.set(0, s.yaw, 0);
      quat.setFromEuler(euler);
      pos.set(s.x, s.y, s.z);
      sc.set(s.width, s.height, s.archOut);
      m.compose(pos, quat, sc);
      this.curtainMesh.setMatrixAt(i, m);

      const o4 = i * 4;
      const o2 = i * 2;
      wfData[o4] = s.seed;
      wfData[o4 + 1] = s.speed;
      wfData[o4 + 2] = s.width;
      wfData[o4 + 3] = s.height;
      wfBob[o2] = s.bobPhase;
      wfBob[o2 + 1] = s.bobAmp;

      // 瀑布前向 (+Z 旋 yaw) 與橫向 (+X 旋 yaw) 單位向量
      const fx = Math.sin(s.yaw);
      const fz = Math.cos(s.yaw);
      const rx = fz;
      const rz = -fx;

      for (let p = 0; p < PUFFS_PER_WATERFALL; p++) {
        const pi = i * PUFFS_PER_WATERFALL + p;
        const isLip = p < 3;
        if (isLip) {
          // 頂部水唇：3 條橫向細長扁平翻白浪花冠（緊貼翻唇折彎處，絕非肥大棉花球）
          const side = (p - 1) * s.width * 0.28;
          const lipW = Math.max(0.28, s.width * (p === 1 ? 0.25 : 0.20));
          pos.set(
            s.x + fx * (s.archOut * 0.24) + rx * side,
            s.y - 0.14 + (p === 1 ? 0.04 : -0.02),
            s.z + fz * (s.archOut * 0.24) + rz * side,
          );
          sc.set(lipW, 0.17, 0.28);
          euler.set(0, s.yaw + (p - 1) * 0.18, 0);
        } else {
          // 底部水霧：4 團貼合雲海頂面（y ≈ -11.4..-12.6 m）之扁平翻捲霧球，不遮擋中上段水簾
          const bi = p - 3;
          const side = ((bi - 1.5) / 1.5) * s.width * 0.64;
          const outDist = s.archOut * (0.98 + (bi % 2) * 0.35);
          const bottomY = s.groupKind === 'distant'
            ? s.y - s.height * 0.88
            : Math.min(-11.2, Math.max(-13.6, s.y - s.height * 0.54));
          const rad = Math.max(1.35, s.width * (0.66 + (bi % 2) * 0.22));
          pos.set(
            s.x + fx * outDist + rx * side,
            bottomY + (bi % 2) * 0.55,
            s.z + fz * outDist + rz * side,
          );
          sc.set(rad * 1.60, rad * 0.56, rad * 1.45);
          euler.set(0, s.yaw + bi * 1.1, 0);
        }
        quat.setFromEuler(euler);
        m.compose(pos, quat, sc);
        this.mistMesh.setMatrixAt(pi, m);

        const mp4 = pi * 4;
        const mp2 = pi * 2;
        mistParams[mp4] = s.seed + p * 0.37;
        mistParams[mp4 + 1] = (p / PUFFS_PER_WATERFALL + s.seed) % 1;
        mistParams[mp4 + 2] = isLip ? 1 : 0;
        mistParams[mp4 + 3] = isLip ? 0.45 : Math.min(2.2, s.width * 0.50);
        mistBob[mp2] = s.bobPhase;
        mistBob[mp2 + 1] = s.bobAmp;
      }
    }
    this.curtainMesh.instanceMatrix.needsUpdate = true;
    this.mistMesh.instanceMatrix.needsUpdate = true;
  }

  applyQuality(level: QualityLevel): void {
    this.quality = level;
    const active = this.counts[level];
    this.curtainMesh.count = active;
    this.curtainMesh.visible = active > 0;
    this.mistMesh.count = active * PUFFS_PER_WATERFALL;
    this.mistMesh.visible = active > 0;
  }

  setAtmosphere(sunDir: Vector3, fogColor: string, fogDensity: number): void {
    for (const mat of [this.curtainMat, this.mistMat]) {
      (mat.uniforms['uSunDir']?.value as Vector3 | undefined)?.copy(sunDir).normalize();
      (mat.uniforms['uFogColor']?.value as Color | undefined)?.set(fogColor);
      if (mat.uniforms['uFogDensity']) mat.uniforms['uFogDensity'].value = fogDensity;
    }
  }

  update(dt: number): void {
    const cTime = this.curtainMat.uniforms['uTime'];
    const mTime = this.mistMat.uniforms['uTime'];
    if (cTime) cTime.value = (cTime.value as number) + dt;
    if (mTime) mTime.value = (mTime.value as number) + dt;
  }

  /** 回傳目前畫質下所有主島與橋面瀑布之除錯鏡頭停靠點（供 debugSetpieces 逐一巡覽） */
  getDebugTargets(): SetpieceCameraStop[] {
    const active = this.counts[this.quality];
    const stops: SetpieceCameraStop[] = [];
    for (let i = 0; i < active; i++) {
      const s = this.specs[i]!;
      if (s.groupKind !== 'main' && s.groupKind !== 'bridge') continue;
      const fx = Math.sin(s.yaw);
      const fz = Math.cos(s.yaw);
      const rx = fz;
      const rz = -fx;
      const target = new Vector3(s.x + fx * s.archOut * 0.75, s.y - 5.2, s.z + fz * s.archOut * 0.75);
      const camPos = new Vector3(
        target.x + fx * 27.5 + rx * 14.0,
        s.y + 8.5,
        target.z + fz * 27.5 + rz * 14.0,
      );
      stops.push({ id: s.id, kind: 'waterfall', label: s.label, target, camPos });
    }
    return stops;
  }

  getStats(): SetpiecePartStats {
    const active = this.counts[this.quality];
    const dc = active > 0 ? 2 : 0;
    const tris = active * (countGeoTris(this.curtainGeo) + PUFFS_PER_WATERFALL * countGeoTris(this.mistGeo));
    return { count: active, drawCalls: dc, triangles: tris };
  }

  dispose(): void {
    this.curtainMesh.dispose();
    this.mistMesh.dispose();
    this.curtainGeo.dispose();
    this.mistGeo.dispose();
    this.curtainMat.dispose();
    this.mistMat.dispose();
  }
}
