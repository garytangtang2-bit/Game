import { AnimationAction, AnimationClip, AnimationMixer, Bone, Color, DoubleSide, Group, Mesh, MeshPhysicalMaterial, MeshStandardMaterial, Object3D, ShaderChunk, SkinnedMesh, Vector3 } from 'three';
import type { WebGLRenderer } from 'three';
import { damp } from '../../core/MathUtil';
import rig from '../../data/heroRig.json';
import { getGltfLoader } from '../../render/Loaders';
import { addShaderPatch } from '../../render/ShaderPatches';
import { SpringBones } from './SpringBones';

/** 一段原地循環的移動動畫 */
interface LocoClip {
  action: AnimationAction;
  /** 動畫的等效前進速度（m/s，Blender 端量著地腳後滑速度得出） */
  speed: number;
  /** 一個循環走過的距離（m） */
  stride: number;
  /** 左腳最前（落地）時刻佔循環的比例：各段動畫以此對齊相位，混合時雙腳不會打架 */
  offset: number;
}

/** 從空中動畫切回地面所需的連續離地時間（避免走下台階時閃一下） */
const AIR_DELAY = 0.12;

/**
 * 正式主角（MakeHuman CC0 身體 + 自製漢服，Blender 無頭管線產出 hero.glb）。
 *
 * 外層 root 負責位置與朝向（由物理插值驅動）；body 保留給之後的受擊、傾斜等程序化修正；
 * model 轉 180°，因為 glTF 角色面向 +Z，遊戲約定正面是 -Z。
 *
 * 移動動畫是一維混合空間：待機 → 行 → 跑 → 衝刺。
 * 所有移動動畫共用同一個「步態相位」，播放速度 = 實際速度 ÷ 每步距離，腳掌貼地不滑。
 */
export class HeroAvatar {
  readonly root = new Group();
  readonly body = new Group();
  private readonly model = new Group();
  private mixer: AnimationMixer | null = null;
  private springs: SpringBones | null = null;
  private idle: AnimationAction | null = null;
  private fall: AnimationAction | null = null;
  /** 依速度排序：行、跑、衝刺 */
  private loco: LocoClip[] = [];
  private phase = 0;
  private animSpeed = 0;
  private airTime = 0;
  private airBlend = 0;

  constructor() {
    this.root.name = 'player';
    this.root.add(this.body);
    this.body.add(this.model);
    this.model.rotation.y = Math.PI;
  }

  get loaded(): boolean {
    return this.mixer !== null;
  }

  async load(renderer: WebGLRenderer): Promise<void> {
    const gltf = await getGltfLoader(renderer).loadAsync('./assets/models/hero.glb');
    const scene = gltf.scene;
    // 眼球共用的材質升級表（避免左右眼重複建立或提早釋放原材質）
    const eyeUpgraded = new Map<MeshStandardMaterial, MeshPhysicalMaterial>();
    scene.traverse((o) => {
      if (o instanceof Mesh) {
        o.castShadow = true;
        o.receiveShadow = true;
        // 蒙皮網格的包圍球取自綁定姿勢，翻滾、出招時會被誤裁：角色永遠在畫面中，直接關閉裁切
        if (o instanceof SkinnedMesh) o.frustumCulled = false;
        if (o.material instanceof MeshStandardMaterial) tuneMaterial(o, o.material, eyeUpgraded);
      }
    });
    for (const oldMat of eyeUpgraded.keys()) oldMat.dispose();
    this.model.add(scene);
    const mixer = new AnimationMixer(scene);
    const clip = (name: string): AnimationClip => {
      const c = gltf.animations.find((a) => a.name === name);
      if (!c) throw new Error(`hero.glb 缺少動畫：${name}`);
      return c;
    };
    this.idle = mixer.clipAction(clip('idle'));
    this.fall = mixer.clipAction(clip('jumpLoop'));
    const loco = rig.locomotion;
    const feet = this.findFeet(scene);
    this.loco = (['walk', 'run', 'sprint'] as const).map((name) => {
      const c = clip(name);
      const action = mixer.clipAction(c);
      const offset = this.measureOffset(mixer, action, scene, feet);
      return { action, speed: loco[name], stride: loco[name] * c.duration, offset };
    });
    for (const l of this.loco) {
      // 移動動畫的時間由相位手動設定，不讓混合器自行推進
      l.action.timeScale = 0;
      l.action.play();
    }
    this.idle.play();
    this.fall.play();
    this.mixer = mixer;
    this.springs = new SpringBones(scene, this.model, rig);
    this.applyWeights(0, 0);
    mixer.update(0);
    this.springs.reset();
  }

  /** 傳送或重新開始時呼叫：清掉衣擺殘留的速度 */
  reset(): void {
    this.animSpeed = 0;
    this.airTime = 0;
    this.airBlend = 0;
    this.springs?.reset();
  }

  /**
   * 每幀呼叫（物理插值之後）。
   * @param velocity 角色水平速度（世界座標）
   */
  update(dt: number, velocity: Vector3, grounded: boolean): void {
    const mixer = this.mixer;
    if (!mixer) return;
    const speed = Math.hypot(velocity.x, velocity.z);
    // 控制器加減速只需 0.1 秒，動畫若照搬會「閃」：用平滑後的速度驅動混合
    this.animSpeed += (speed - this.animSpeed) * damp(9, dt);
    this.airTime = grounded ? 0 : this.airTime + dt;
    const airTarget = this.airTime > AIR_DELAY ? 1 : 0;
    this.airBlend += (airTarget - this.airBlend) * damp(airTarget ? 6 : 12, dt);
    this.applyWeights(this.animSpeed, dt);
    mixer.update(dt);
    this.root.updateMatrixWorld(true);
    this.springs?.update(dt, velocity);
  }

  /**
   * 一維混合空間：找出速度落在哪兩段動畫之間，按距離比例分配權重，
   * 相位以「混合後每步距離」推進。權重總和必為 1（不足時 three.js 會混入綁定姿勢）。
   */
  private applyWeights(s: number, dt: number): void {
    const [walk, run, sprint] = this.loco;
    if (!walk || !run || !sprint || !this.idle || !this.fall) return;
    const ground = 1 - this.airBlend;
    let wIdle = 0;
    const w = [0, 0, 0];
    let stride: number;
    if (s < walk.speed) {
      const t = s / walk.speed;
      wIdle = 1 - t;
      w[0] = t;
      stride = walk.stride;
    } else if (s < run.speed) {
      const t = (s - walk.speed) / (run.speed - walk.speed);
      w[0] = 1 - t;
      w[1] = t;
      stride = walk.stride + (run.stride - walk.stride) * t;
    } else {
      const t = Math.min(1, (s - run.speed) / (sprint.speed - run.speed));
      w[1] = 1 - t;
      w[2] = t;
      stride = run.stride + (sprint.stride - run.stride) * t;
    }
    this.phase = (this.phase + (s / stride) * dt) % 1;
    this.idle.setEffectiveWeight(wIdle * ground);
    this.fall.setEffectiveWeight(this.airBlend);
    this.loco.forEach((l, i) => {
      l.action.setEffectiveWeight((w[i] ?? 0) * ground);
      l.action.time = ((this.phase + l.offset) % 1) * l.action.getClip().duration;
    });
  }

  private findFeet(scene: Object3D): [Bone, Bone] {
    const l = scene.getObjectByName('foot_l');
    const r = scene.getObjectByName('foot_r');
    if (!(l instanceof Bone) || !(r instanceof Bone)) throw new Error('hero.glb 找不到 foot_l / foot_r');
    return [l, r];
  }

  /** 取樣整段動畫，找出左腳在前最遠的時刻（模型空間 +Z 為前方），作為相位 0 */
  private measureOffset(mixer: AnimationMixer, action: AnimationAction, scene: Object3D, [l, r]: [Bone, Bone]): number {
    const N = 64;
    const dur = action.getClip().duration;
    const pl = new Vector3();
    const pr = new Vector3();
    action.reset().setEffectiveWeight(1).play();
    let best = -Infinity;
    let bestT = 0;
    for (let i = 0; i < N; i++) {
      action.time = (i / N) * dur;
      action.timeScale = 0;
      mixer.update(0);
      scene.updateMatrixWorld(true);
      // 換到模型空間比較，不受整體擺放影響
      pl.setFromMatrixPosition(l.matrixWorld);
      pr.setFromMatrixPosition(r.matrixWorld);
      scene.worldToLocal(pl);
      scene.worldToLocal(pr);
      const d = pl.z - pr.z;
      if (d > best) {
        best = d;
        bestT = i / N;
      }
    }
    action.stop();
    return bestT;
  }
}

/** 依材質名稱做遊戲端的修補（glTF 表達不了的部分） */
function tuneMaterial(
  mesh: Mesh,
  m: MeshStandardMaterial,
  eyeUpgraded: Map<MeshStandardMaterial, MeshPhysicalMaterial>,
): void {
  if (m.name.startsWith('Robe')) liningPatch(m);
  else if (m.name === 'Skin') skinPatch(m);
  else if (m.name === 'Lash') {
    // 睫毛髮片：半透明混合、不寫深度（細毛邊緣才不會出現方塊）；不投影（整片卡會投成實心影子）
    m.transparent = true;
    m.depthWrite = false;
    m.alphaTest = 0.02;
    m.side = DoubleSide;
    mesh.castShadow = false;
    mesh.renderOrder = 2;
  } else if (m.name === 'Eye') {
    // 眼球角膜高光（眼神光）：升級為 MeshPhysicalMaterial，加清漆層模擬淚膜與角膜折射高光
    let phys = eyeUpgraded.get(m);
    if (!phys) {
      phys = new MeshPhysicalMaterial({
        name: m.name,
        color: m.color.clone(),
        map: m.map,
        roughnessMap: m.roughnessMap,
        metalnessMap: m.metalnessMap,
        aoMap: m.aoMap,
        aoMapIntensity: m.aoMapIntensity,
        normalMap: m.normalMap,
        normalScale: m.normalScale.clone(),
        side: m.side,
        metalness: m.metalness,
        // 保留貼圖內虹膜／鞏膜粗糙度差異，再額外壓低整體粗糙度令鏡面高光更集中
        roughness: 0.55,
        clearcoat: 1.0,
        clearcoatRoughness: 0.03,
        ior: 1.42,
        specularIntensity: 1.0,
        envMapIntensity: 2.2,
      });
      eyeUpgraded.set(m, phys);
    }
    mesh.material = phys;
  }
}

/**
 * 皮膚的次表面散射近似：直射光的漫射改用「依波長而異的包覆照明」。
 * 紅光在皮下散得最遠，明暗交界因此帶一圈暖紅，臉不會像石膏；鏡面反射仍用原本的 N·L。
 */
const SKIN_WRAP = 'vec3(0.40, 0.18, 0.12)';
const DIFFUSE_LINE = 'reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );';

function skinPatch(m: MeshStandardMaterial): void {
  const chunk = ShaderChunk.lights_physical_pars_fragment;
  if (!chunk.includes(DIFFUSE_LINE)) {
    console.warn('three.js 光照區塊已變動，略過皮膚散射修補');
    return;
  }
  const patched = chunk.replace(
    DIFFUSE_LINE,
    `vec3 wrapW = ${SKIN_WRAP};
    vec3 wrapNL = saturate( ( vec3( dot( geometryNormal, directLight.direction ) ) + wrapW ) / ( 1.0 + wrapW ) );
    reflectedLight.directDiffuse += wrapNL * directLight.color * diffuseBRDF * ( 1.0 - F );`,
  );
  addShaderPatch(m, (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <lights_physical_pars_fragment>', patched);
  }, 'hero-skin');
}

/** 袍內裏顏色：淺緋（藕荷粉）——背面原本會沿用外層的水墨貼圖，看起來像布料是透的 */
const LINING = new Color(0.80, 0.58, 0.56);

/**
 * 外袍是單層布面（雙面渲染），背面改畫內裏：
 * 深色緣邊（滾邊會包過布邊到內側）保留原色，其餘換成內裏色，並略壓暗（內側多半背光）。
 */
function liningPatch(m: MeshStandardMaterial): void {
  addShaderPatch(m, (shader) => {
    shader.uniforms.uLining = { value: LINING };
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'uniform vec3 uLining;\nvoid main() {')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        if (!gl_FrontFacing) {
          float lum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
          float keepBand = 1.0 - smoothstep(0.03, 0.07, lum);
          diffuseColor.rgb = mix(uLining * (0.92 + 0.08 * lum), diffuseColor.rgb, keepBand);
        }`,
      );
  }, 'hero-lining');
}
