import {
  Color, ConeGeometry, CylinderGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  OctahedronGeometry, RingGeometry, SphereGeometry, TorusGeometry, type Vector3,
} from 'three';
import { addShaderPatch } from '../../render/ShaderPatches';

/** 為法師佔位材質加上視角 Fresnel 邊緣光，確保背光時輪廓仍清楚可見 */
function attachFresnelRim(mat: MeshStandardMaterial, hex: string, strength: number, power = 2.6): void {
  const rimCol = new Color(hex);
  addShaderPatch(
    mat,
    (shader) => {
      shader.uniforms['uRimColor'] = { value: rimCol };
      shader.uniforms['uRimStrength'] = { value: strength };
      shader.uniforms['uRimPower'] = { value: power };
      shader.fragmentShader =
        `uniform vec3 uRimColor;\nuniform float uRimStrength;\nuniform float uRimPower;\n` +
        shader.fragmentShader.replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          vec3 rimN = normalize(normal);
          vec3 rimV = normalize(vViewPosition);
          float rimF = pow(1.0 - clamp(abs(dot(rimN, rimV)), 0.0, 1.0), uRimPower);
          totalEmissiveRadiance += uRimColor * rimF * uRimStrength;`,
        );
    },
    `fresnel_${hex}_${strength}`,
  );
}

export interface MageMotionState {
  velocity: Vector3;
  verticalSpeed: number;
  grounded: boolean;
  dashing: boolean;
  hovering: boolean;
}

/**
 * Q 版兜帽法師佔位模型（約 1.2 m 高，T4 將替換為 KayKit Mage）。
 * 由程序幾何組成：法袍、肩披、暗面兜帽＋發光雙眼、木法杖＋發光魔晶、懸浮魔法光環。
 */
export class MageAvatar {
  readonly root = new Group();
  private readonly body = new Group();
  private readonly staff = new Group();
  private readonly crystal: Mesh;
  private readonly crystalMat: MeshStandardMaterial;
  private readonly hoverRing: Mesh;
  private readonly hoverRingMat: MeshBasicMaterial;
  private phase = 0;

  constructor() {
    this.root.name = 'mageAvatar';
    this.root.add(this.body);

    const robeMat = new MeshStandardMaterial({ color: '#6b2f4f', flatShading: true, roughness: 0.72, metalness: 0.08 });
    const cloakMat = new MeshStandardMaterial({ color: '#8f3448', flatShading: true, roughness: 0.68, metalness: 0.1 });
    const trimMat = new MeshStandardMaterial({ color: '#f2c464', roughness: 0.35, metalness: 0.45 });
    const shadowMat = new MeshStandardMaterial({ color: '#241c33', roughness: 0.9 });
    attachFresnelRim(robeMat, '#ffd4a6', 0.95, 2.4);
    attachFresnelRim(cloakMat, '#ffe0b8', 1.1, 2.3);
    attachFresnelRim(shadowMat, '#d8b4ff', 0.65, 2.8);
    const eyeMat = new MeshStandardMaterial({ color: '#ffe58a', emissive: '#ffbe44', emissiveIntensity: 2.2, roughness: 0.2 });
    const woodMat = new MeshStandardMaterial({ color: '#6b472e', flatShading: true, roughness: 0.85 });
    this.crystalMat = new MeshStandardMaterial({
      color: '#8cf4ff',
      emissive: '#3ad4ff',
      emissiveIntensity: 2.4,
      roughness: 0.15,
      metalness: 0.2,
    });

    // 法袍主體（腳底 y = 0 到肩 y = 0.72）
    const robe = new Mesh(new CylinderGeometry(0.18, 0.34, 0.72, 10), robeMat);
    robe.position.y = 0.36;
    robe.castShadow = true;
    robe.receiveShadow = true;
    this.body.add(robe);

    // 金色下擺與肩披
    const hem = new Mesh(new TorusGeometry(0.32, 0.025, 6, 16), trimMat);
    hem.rotation.x = Math.PI / 2;
    hem.position.y = 0.06;
    const cape = new Mesh(new ConeGeometry(0.32, 0.3, 10), cloakMat);
    cape.position.y = 0.64;
    cape.castShadow = true;
    this.body.add(hem, cape);

    // 頭部陰影＋兩點微亮雙眼（朝向 -Z）
    const head = new Mesh(new SphereGeometry(0.18, 10, 8), shadowMat);
    head.position.y = 0.84;
    head.castShadow = true;
    const eyeGeo = new SphereGeometry(0.024, 6, 6);
    const eyeL = new Mesh(eyeGeo, eyeMat);
    eyeL.position.set(-0.058, 0.85, -0.155);
    const eyeR = new Mesh(eyeGeo, eyeMat);
    eyeR.position.set(0.058, 0.85, -0.155);
    this.body.add(head, eyeL, eyeR);

    // 兜帽與尖頂巫師帽（最高點約 1.24 m）
    const brim = new Mesh(new CylinderGeometry(0.32, 0.34, 0.04, 12), cloakMat);
    brim.position.set(0, 0.96, 0.01);
    brim.rotation.x = -0.12;
    brim.castShadow = true;
    const hatCone = new Mesh(new ConeGeometry(0.22, 0.38, 10), robeMat);
    hatCone.position.set(0, 1.14, 0.05);
    hatCone.rotation.x = -0.25;
    hatCone.castShadow = true;
    this.body.add(brim, hatCone);

    // 右手木法杖＋發光魔晶
    const shaft = new Mesh(new CylinderGeometry(0.022, 0.028, 1.05, 7), woodMat);
    shaft.position.y = 0.52;
    shaft.castShadow = true;
    this.crystal = new Mesh(new OctahedronGeometry(0.085, 0), this.crystalMat);
    this.crystal.position.y = 1.1;
    this.staff.add(shaft, this.crystal);
    this.staff.position.set(0.34, 0.05, -0.08);
    this.staff.rotation.z = -0.12;
    this.body.add(this.staff);

    // 懸浮時腳底淡入的魔法光環
    this.hoverRingMat = new MeshBasicMaterial({
      color: '#6ce8ff',
      transparent: true,
      opacity: 0,
      side: DoubleSide,
      depthWrite: false,
    });
    this.hoverRing = new Mesh(new RingGeometry(0.34, 0.46, 20), this.hoverRingMat);
    this.hoverRing.rotation.x = -Math.PI / 2;
    this.hoverRing.position.y = 0.04;
    this.root.add(this.hoverRing);
  }

  reset(): void {
    this.phase = 0;
    this.body.position.set(0, 0, 0);
    this.body.rotation.set(0, 0, 0);
    this.body.scale.set(1, 1, 1);
    this.hoverRingMat.opacity = 0;
  }

  update(dt: number, state: MageMotionState): void {
    if (dt <= 0) return;
    const speed = Math.hypot(state.velocity.x, state.velocity.z);
    this.phase += dt * (speed > 0.5 ? 10 : 2.6);

    // 魔晶自轉與衝刺／懸浮發光
    this.crystal.rotation.y += dt * (state.dashing ? 8 : 2.2);
    const targetGlow = state.dashing ? 4.5 : state.hovering ? 3.4 : 2.2;
    this.crystalMat.emissiveIntensity += (targetGlow - this.crystalMat.emissiveIntensity) * Math.min(1, dt * 12);

    // 姿態：跑步微搖、衝刺前傾、跳躍微拉長、懸浮平穩飄浮
    const bob = state.hovering
      ? Math.sin(this.phase * 1.4) * 0.06
      : state.grounded && speed > 0.5
        ? Math.abs(Math.sin(this.phase)) * 0.07
        : Math.sin(this.phase) * 0.025;
    this.body.position.y = bob;

    const targetPitch = state.dashing ? -0.38 : state.grounded ? -Math.min(0.18, speed * 0.022) : 0.06;
    const targetRoll = state.grounded && speed > 0.5 ? Math.sin(this.phase) * 0.07 : 0;
    this.body.rotation.x += (targetPitch - this.body.rotation.x) * Math.min(1, dt * 14);
    this.body.rotation.z += (targetRoll - this.body.rotation.z) * Math.min(1, dt * 14);

    // 懸浮光環淡入淡出與旋轉
    const targetRing = state.hovering ? 0.72 : 0;
    this.hoverRingMat.opacity += (targetRing - this.hoverRingMat.opacity) * Math.min(1, dt * 10);
    this.hoverRing.rotation.z += dt * 2.4;
  }
}
