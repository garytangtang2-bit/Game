import {
  AdditiveBlending, Color, DoubleSide, Group, InstancedMesh, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, NearestFilter, type Object3D, PlaneGeometry, SphereGeometry, Vector2,
} from 'three';
import { addShaderPatch } from '../../render/ShaderPatches';
import { createCapeTextures } from './CapeTexture';
import { CHARACTER_SUN_DIR } from './CharacterMaterials';

export interface CharacterRenderStats {
  readonly drawCalls: number;
  readonly visibleDrawCalls: number;
  readonly triangles: number;
  readonly visibleTriangles: number;
  readonly meshNames: readonly string[];
}

/** 統計角色階層下所有 Mesh（含 InstancedMesh）的 draw call 與三角形數量，驗證預算（≤12 DC、≤40k tris） */
export function measureCharacterRenderStats(root: Object3D): CharacterRenderStats {
  let drawCalls = 0;
  let visibleDrawCalls = 0;
  let triangles = 0;
  let visibleTriangles = 0;
  const meshNames: string[] = [];

  root.traverse((obj) => {
    if (!(obj instanceof Mesh)) return;
    if (obj.name === 'Rogue_Cape' && !obj.visible) return;
    const geo = obj.geometry;
    const indexCount = geo.index ? geo.index.count : (geo.attributes['position']?.count ?? 0);
    const inst = obj instanceof InstancedMesh ? obj.count : 1;
    const tris = Math.floor(indexCount / 3) * inst;
    drawCalls += 1;
    triangles += tris;
    meshNames.push(obj.name || 'mesh');
    let vis = obj.visible;
    let p = obj.parent;
    while (vis && p && p !== root.parent) {
      vis = p.visible;
      p = p.parent;
    }
    if (vis) {
      visibleDrawCalls += 1;
      visibleTriangles += tris;
    }
  });
  return { drawCalls, visibleDrawCalls, triangles, visibleTriangles, meshNames };
}

/** 角色專屬補光與邊緣光設定（僅寫入角色自身材質，不外溢污染地面或環境） */
export interface CharacterLightOptions {
  rimHex: string;
  rimStrength: number;
  rimPower?: number;
  /** 視角跟隨補光色（跟隨鏡頭左上方，令紅袍在任何角度都有暖紅受光面不變啡黑） */
  fillHex?: string;
  /** 角色補光強度（0 = 關閉） */
  fillStrength?: number;
}

/**
 * 為角色材質加上視角跟隨暖補光與方向性 Fresnel 輪廓光：
 * - 輪廓光依場景主光方向（uSunDir）做方向性遮罩，只喺向陽側邊緣與極微弱逆光透邊出現，避免背光時成圈發光；
 * - 補光以視空間方向計算，並依反照率峰值做壓縮提亮，保留立體明暗過渡且不污染場景其他物件。
 */
export function attachCharacterFillAndRim(mat: MeshStandardMaterial, opts: CharacterLightOptions): void {
  const rimCol = new Color(opts.rimHex);
  const fillCol = new Color(opts.fillHex ?? opts.rimHex);
  const rimPower = opts.rimPower ?? 4.8;
  const fillStrength = opts.fillStrength ?? 0;
  addShaderPatch(
    mat,
    (shader) => {
      shader.uniforms['uRimColor'] = { value: rimCol };
      shader.uniforms['uRimStrength'] = { value: opts.rimStrength };
      shader.uniforms['uRimPower'] = { value: rimPower };
      shader.uniforms['uFillColor'] = { value: fillCol };
      shader.uniforms['uFillStrength'] = { value: fillStrength };
      shader.uniforms['uSunDir'] = { value: CHARACTER_SUN_DIR };
      shader.vertexShader =
        `varying vec3 vRigWorldN;\nvarying vec3 vRigWorldV;\n` +
        shader.vertexShader
          .replace('#include <defaultnormal_vertex>', `#include <defaultnormal_vertex>\nvRigWorldN = normalize((modelMatrix * vec4(objectNormal, 0.0)).xyz);`)
          .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>\nvRigWorldV = cameraPosition - (modelMatrix * vec4(transformed, 1.0)).xyz;`);
      shader.fragmentShader =
        `varying vec3 vRigWorldN;\nvarying vec3 vRigWorldV;\nuniform vec3 uRimColor, uFillColor, uSunDir;\nuniform float uRimStrength, uRimPower, uFillStrength;\n` +
        shader.fragmentShader.replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          vec3 rimN = normalize(normal);
          vec3 rimV = normalize(vViewPosition);
          // 雙面材質（如披風）依 gl_FrontFacing 翻轉世界法線，確保兩面方向性一致
          vec3 rimWN = normalize(vRigWorldN) * (gl_FrontFacing ? 1.0 : -1.0);
          vec3 rimWV = normalize(vRigWorldV);
          float rimNdl = dot(rimWN, uSunDir);
          float rimSunFace = smoothstep(0.08, 0.65, rimNdl);
          float rimBackView = smoothstep(0.25, 0.90, dot(-rimWV, uSunDir));
          float rimDirMask = clamp(rimSunFace + rimBackView * 0.18 * smoothstep(-0.25, 0.35, rimNdl), 0.0, 1.0);
          float rimF = pow(1.0 - clamp(abs(dot(rimN, rimV)), 0.0, 1.0), uRimPower) * rimDirMask;
          if (uFillStrength > 0.001) {
            // 鏡頭左上方虛擬跟隨補光（視空間）：保留立體明暗過渡，且依反照率動態提亮暗部色塊
            vec3 fillDir = normalize(vec3(-0.42, 0.48, 0.77));
            float fillNdl = max(dot(rimN, fillDir), 0.0) * 0.65 + 0.35;
            float albedoPeak = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b));
            float shadowLift = uFillStrength / (albedoPeak + 0.20);
            totalEmissiveRadiance += diffuseColor.rgb * uFillColor * (fillNdl * shadowLift);
          }
          totalEmissiveRadiance += uRimColor * rimF * uRimStrength;`,
        );
    },
    `kaykit_fillrim_v2_${opts.rimHex}_${opts.rimStrength}_${opts.fillHex ?? 'none'}_${fillStrength}`,
  );
}

/** 為角色材質加上極細的視角 Fresnel 輪廓光（保留向下相容介面） */
export function attachFresnelRim(mat: MeshStandardMaterial, hex: string, strength: number, power = 4.0): void {
  attachCharacterFillAndRim(mat, { rimHex: hex, rimStrength: strength, rimPower: power });
}

/** 設定 KayKit 模型陰影、像素清晰貼圖過濾、專屬跟隨補光與邊緣光 */
export function styleKayKitModel(
  root: Object3D,
  rimHex: string,
  rimStrength: number,
  fill?: { fillHex: string; fillStrength: number; rimPower?: number },
): void {
  const patched = new Set<MeshStandardMaterial>();
  root.traverse((obj) => {
    if (!(obj instanceof Mesh)) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!(m instanceof MeshStandardMaterial) || patched.has(m)) continue;
      patched.add(m);
      if (m.map) {
        m.map.magFilter = NearestFilter;
        m.map.needsUpdate = true;
      }
      m.roughness = Math.max(0.62, m.roughness);
      attachCharacterFillAndRim(m, {
        rimHex,
        rimStrength,
        rimPower: fill?.rimPower ?? 4.0,
        fillHex: fill?.fillHex,
        fillStrength: fill?.fillStrength,
      });
    }
  });
}

export interface CapeStyle {
  baseHex: string;
  darkHex: string;
  trimHex: string;
  trimLightHex: string;
  rimHex: string;
  fillHex?: string;
  fillStrength?: number;
}

/**
 * 掛載於上背骨（chest）的動態飄動披風布條（單一 Mesh，1 draw call）。
 * 採用程序化布褶＋金／銀滾邊貼圖，上窄下寬略帶微揚，避免死蓋腰帶小袋與靴子。
 */
export class FlowingCape {
  readonly mesh: Mesh;
  private readonly geo: PlaneGeometry;
  private readonly basePos: Float32Array;
  private pitch = 0.44;
  private pitchVel = 0;
  private sway = 0;
  private swayVel = 0;
  private phase = 0;

  constructor(style: CapeStyle) {
    // 加長加寬披風（1.38 m）並增加細分，營造目標圖迎風大擺幅長披風
    this.geo = new PlaneGeometry(0.66, 1.38, 6, 9);
    const pos = this.geo.attributes['position']!;
    for (let i = 0; i < pos.count; i++) {
      const y0 = pos.getY(i) - 0.69;
      const t = Math.min(1, Math.max(0, -y0 / 1.38));
      const rawX = pos.getX(i);
      const x = rawX * (0.54 + t * 0.86);
      const foldZ = Math.cos((rawX / 0.33) * Math.PI * 2.0) * 0.036 * t;
      const z = -0.06 - t * 0.22 + foldZ;
      pos.setXYZ(i, x, y0, z);
    }
    this.geo.computeVertexNormals();
    this.basePos = new Float32Array(pos.array as ArrayLike<number>);

    const { map, normalMap } = createCapeTextures(
      style.baseHex, style.darkHex, style.trimHex, style.trimLightHex,
    );
    const mat = new MeshStandardMaterial({
      map,
      normalMap,
      normalScale: new Vector2(0.75, 0.75),
      roughness: 0.74,
      metalness: 0.12,
      side: DoubleSide,
    });
    attachCharacterFillAndRim(mat, {
      rimHex: style.rimHex,
      rimStrength: 0.10,
      rimPower: 4.8,
      fillHex: style.fillHex,
      fillStrength: (style.fillStrength ?? 0) * 0.5,
    });
    this.mesh = new Mesh(this.geo, mat);
    this.mesh.name = 'flowingCape';
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.position.set(0, 0.28, -0.22);
  }

  update(dt: number, speed: number, verticalSpeed: number, dashing: boolean): void {
    if (dt <= 0) return;
    this.phase += dt * (5.2 + speed * 1.25);
    // 靜止亦帶夕陽高空強風向後飄揚，移動／衝刺／施法時大片拉長擺動
    const targetPitch = Math.min(1.42, 0.46 + speed * 0.1 + (dashing ? 0.42 : 0) + Math.max(0, -verticalSpeed) * 0.05);
    const targetSway = 0.16 + Math.sin(this.phase * 0.9) * (0.11 + speed * 0.02);
    const k = 34;
    const damp = 7.5;
    this.pitchVel += ((targetPitch - this.pitch) * k - this.pitchVel * damp) * dt;
    this.pitch += this.pitchVel * dt;
    this.swayVel += ((targetSway - this.sway) * 24 - this.swayVel * 6.2) * dt;
    this.sway += this.swayVel * dt;

    const pos = this.geo.attributes['position']!;
    const amp = 0.085 + Math.min(0.24, speed * 0.022);
    for (let i = 0; i < pos.count; i++) {
      const bx = this.basePos[i * 3]!;
      const by = this.basePos[i * 3 + 1]!;
      const bz = this.basePos[i * 3 + 2]!;
      const t = Math.min(1, Math.max(0, -by / 1.38));
      const bend = t * t;
      const wave = Math.sin(this.phase - t * 4.2 + bx * 3.5) * amp * bend;
      const sinP = Math.sin(this.pitch * t);
      const cosP = Math.cos(this.pitch * t);
      const ny = by * cosP;
      const nz = bz + by * sinP + wave;
      const nx = bx + this.sway * bend;
      pos.setXYZ(i, nx, ny, nz);
    }
    pos.needsUpdate = true;
    this.geo.computeVertexNormals();
  }
}

/** 雙手施法發光球（主角：左手火光、右手紫電光） */
export class HandGlowRig {
  readonly left = new Group();
  readonly right = new Group();
  private readonly leftMat: MeshBasicMaterial;
  private readonly rightMat: MeshBasicMaterial;
  private intensity = 0;
  private phase = 0;

  constructor(leftHex: string, rightHex: string) {
    const geo = new SphereGeometry(0.14, 10, 8);
    this.leftMat = new MeshBasicMaterial({
      color: leftHex, transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false,
    });
    this.rightMat = new MeshBasicMaterial({
      color: rightHex, transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false,
    });
    this.left.add(new Mesh(geo, this.leftMat));
    this.right.add(new Mesh(geo, this.rightMat));
    this.left.visible = false;
    this.right.visible = false;
  }

  setColors(leftHex: string, rightHex: string): void {
    this.leftMat.color.set(leftHex);
    this.rightMat.color.set(rightHex);
  }

  update(dt: number, targetIntensity: number, boostL = 0, boostR = 0): void {
    this.phase += dt * 11;
    this.intensity += (targetIntensity - this.intensity) * Math.min(1, dt * 12);
    const effL = this.intensity + boostL;
    const effR = this.intensity + boostR;
    this.left.visible = effL > 0.02;
    this.right.visible = effR > 0.02;
    if (!this.left.visible && !this.right.visible) return;
    const pulseL = 0.85 + Math.sin(this.phase) * 0.2;
    const pulseR = 0.85 + Math.cos(this.phase * 1.3) * 0.2;
    this.left.scale.setScalar((0.6 + effL * 0.95) * pulseL);
    this.right.scale.setScalar((0.6 + effR * 0.95) * pulseR);
    this.leftMat.opacity = Math.min(1.0, effL * 0.88);
    this.rightMat.opacity = Math.min(1.0, effR * 0.88);
  }
}
