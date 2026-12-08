import { AnimationAction, AnimationClip, AnimationMixer, Bone, Color, DoubleSide, Group, Mesh, MeshPhysicalMaterial, MeshStandardMaterial, Object3D, ShaderChunk, SkinnedMesh, SRGBColorSpace, Vector3 } from 'three';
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
    // 共用材質升級表（眼球、白玉簪、朱紅絲綢髮帶等升級為 MeshPhysicalMaterial，避免重複建立或提早釋放）
    const upgradedMats = new Map<MeshStandardMaterial, MeshPhysicalMaterial>();
    // 頭髮柔邊第二 pass（延後掛入場景，避免於 traverse 期間修改子節點陣列）
    const softEdgePasses: Array<{ parent: Object3D; mesh: SkinnedMesh }> = [];
    scene.traverse((o) => {
      if (o instanceof Mesh) {
        o.castShadow = true;
        o.receiveShadow = true;
        // 蒙皮網格的包圍球取自綁定姿勢，翻滾、出招時會被誤裁：角色永遠在畫面中，直接關閉裁切
        if (o instanceof SkinnedMesh) o.frustumCulled = false;
        if (o.material instanceof MeshStandardMaterial) tuneMaterial(o, o.material, upgradedMats, softEdgePasses);
      }
    });
    for (const { parent, mesh } of softEdgePasses) parent.add(mesh);
    for (const oldMat of upgradedMats.keys()) oldMat.dispose();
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

/** 紅髮帶朱紅色（sRGB 196, 58, 42），與設定圖及預覽一致 */
const HAIR_RIBBON_COLOR = new Color().setRGB(196 / 255, 58 / 255, 42 / 255, SRGBColorSpace);
/** 紅髮帶暖朱紅絲綢光澤（非純白，避免強光與斜角下泛粉紅） */
const HAIR_RIBBON_SHEEN = new Color(0.88, 0.28, 0.20);
/** 白玉簪羊脂米白微青色 */
const HAIRPIN_JADE_COLOR = new Color(0.84, 0.88, 0.83);

/** 依材質名稱做遊戲端的修補（glTF 表達不了的部分） */
function tuneMaterial(
  mesh: Mesh,
  m: MeshStandardMaterial,
  upgradedMats: Map<MeshStandardMaterial, MeshPhysicalMaterial>,
  softEdgePasses: Array<{ parent: Object3D; mesh: SkinnedMesh }>,
): void {
  if (m.name === 'InnerSkirt') {
    // 內裙（含襯裙邊、中衣、白長褲）：不透明雙面，先寫滿深度緩衝供外紗 Early-Z 剔除，並正常投射陰影
    m.transparent = false;
    m.depthWrite = true;
    m.side = DoubleSide;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.renderOrder = 0;
  } else if (m.name === 'Gauze') {
    // 外層半透明白紗（上身廣袖＋三層斜尖紗擺）：不寫深度、不投硬影，掛薄紗 Fresnel 與背光暖透修補
    m.transparent = true;
    m.depthWrite = false;
    m.depthTest = true;
    m.side = DoubleSide;
    m.alphaTest = 0.01;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.renderOrder = 1;
    gauzePatch(m);
  } else if (m.name === 'Pibo') {
    // 披帛（淡青綠半透明紗帶）：同外紗一樣唔寫深度、雙面、薄紗 Fresnel；排喺外紗之後畫，蓋住外紗同後髮
    m.transparent = true;
    m.depthWrite = false;
    m.side = DoubleSide;
    m.alphaTest = 0.01;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.renderOrder = 2;
    gauzePatch(m);
  } else if (m.name === 'Skin') skinPatch(m);
  else if (m.name === 'Hair') {
    // 髮片主 pass：以 alphaTest + depthWrite 繪製核心不透明區域，徹底杜絕多層髮片排序閃爍
    m.transparent = false;
    m.alphaTest = 0.45;
    m.depthWrite = true;
    m.side = DoubleSide;
    m.roughness = 1.0;
    m.envMapIntensity = 0.28;
    // 柔邊第二 pass（僅 +1 draw call）：在對主材質登記 shader 修補前先 clone，共用同一 geometry 與 skeleton，
    // 只繪製 0.04 ≤ α < 0.45 的碎髮與髮尾柔邊
    if (mesh instanceof SkinnedMesh && mesh.parent) {
      const softMat = m.clone();
      softMat.name = 'Hair_SoftEdge';
      softMat.transparent = true;
      softMat.depthWrite = false;
      softMat.alphaTest = 0.04;
      softMat.side = DoubleSide;
      softMat.roughness = 1.0;
      softMat.envMapIntensity = 0.28;
      hairPatch(softMat, true);

      const softMesh = new SkinnedMesh(mesh.geometry, softMat);
      softMesh.name = `${mesh.name}_SoftEdge`;
      softMesh.bind(mesh.skeleton, mesh.bindMatrix);
      softMesh.position.copy(mesh.position);
      softMesh.quaternion.copy(mesh.quaternion);
      softMesh.scale.copy(mesh.scale);
      softMesh.castShadow = false;
      softMesh.receiveShadow = true;
      softMesh.frustumCulled = false;
      // 排在 Gauze（renderOrder=1）之後、Lash（renderOrder=3）之前，確保覆蓋於外紗外的髮尾柔邊不被紗遮錯
      softMesh.renderOrder = 2;
      softEdgePasses.push({ parent: mesh.parent, mesh: softMesh });
    }
    hairPatch(m, false);
  } else if (m.name === 'HairScalp') {
    // 頭皮底層：不透明深棕黑，壓低環境貼圖與掠射菲涅爾，確保髮縫下不泛灰白
    m.transparent = false;
    m.alphaTest = 0;
    m.depthWrite = true;
    m.side = DoubleSide;
    m.roughness = 0.78;
    m.envMapIntensity = 0.22;
    hairScalpPatch(m);
  } else if (m.name === 'Hairpin') {
    // 白玉簪：升級為 MeshPhysicalMaterial，營造羊脂白玉的溫潤拋光光澤
    let phys = upgradedMats.get(m);
    if (!phys) {
      phys = new MeshPhysicalMaterial({
        name: m.name,
        color: HAIRPIN_JADE_COLOR.clone(),
        side: m.side,
        metalness: 0.0,
        roughness: 0.20,
        clearcoat: 0.45,
        clearcoatRoughness: 0.16,
        ior: 1.56,
        envMapIntensity: 1.05,
      });
      upgradedMats.set(m, phys);
    }
    mesh.material = phys;
  } else if (m.name === 'HairRibbon') {
    // 朱紅絲綢髮帶：雙面渲染＋暖朱紅絲綢 sheen，避免強光或環境光下泛粉紅
    let phys = upgradedMats.get(m);
    if (!phys) {
      phys = new MeshPhysicalMaterial({
        name: m.name,
        color: HAIR_RIBBON_COLOR.clone(),
        side: DoubleSide,
        metalness: 0.0,
        roughness: 0.44,
        sheen: 0.26,
        sheenRoughness: 0.42,
        sheenColor: HAIR_RIBBON_SHEEN.clone(),
        envMapIntensity: 0.55,
      });
      upgradedMats.set(m, phys);
    }
    mesh.material = phys;
  } else if (m.name === 'Lash') {
    // 睫毛髮片：半透明混合、不寫深度（細毛邊緣才不會出現方塊）；不投影（整片卡會投成實心影子）
    m.transparent = true;
    m.depthWrite = false;
    m.alphaTest = 0.02;
    m.side = DoubleSide;
    // 睫毛卡近乎側對鏡頭，菲涅耳反射會令深色睫毛變成一圈白邊：改全啞、唔收環境反射
    m.roughness = 1;
    m.envMapIntensity = 0;
    mesh.castShadow = false;
    mesh.renderOrder = 3;
  } else if (m.name === 'Eye') {
    // 眼球角膜高光（眼神光）：升級為 MeshPhysicalMaterial，加清漆層模擬淚膜與角膜折射高光
    let phys = upgradedMats.get(m);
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
      upgradedMats.set(m, phys);
    }
    mesh.material = phys;
  }
}

const SPECULAR_LINE = 'reflectedLight.directSpecular += irradiance * specularBRDF * material.multiScatteringCompensation;';

/**
 * 頭髮各向異性著色器修補（簡化 Kajiya-Kay 雙瓣高光＋掠射菲涅爾壓抑，經 addShaderPatch 完整保留 CSM 陰影）：
 *  - 切線直接取自 Three.js 法線貼圖建立的 UV V 方向（tbn[1]，沿每條髮片從根到尾），免額外 flow 貼圖取樣。
 *  - 主高光帶偏細暖白、副高光帶偏深栗暖棕，呈現自然絲滑天使光圈。
 *  - 壓低 material.specularF90 與環境高光，防止黑髮在黃昏側光／逆光下泛灰白。
 *  - softEdge=true 時略過 α ≥ 0.45 的像素（已由主 pass 寫入深度），僅柔化半透明碎髮邊緣。
 */
function hairPatch(m: MeshStandardMaterial, softEdge: boolean): void {
  const chunk = ShaderChunk.lights_physical_pars_fragment;
  if (!chunk.includes(SPECULAR_LINE) || !chunk.includes(DIFFUSE_LINE)) {
    console.warn('three.js 光照區塊已變動，略過頭髮各向異性修補');
    return;
  }
  const patched = chunk
    .replace(
      SPECULAR_LINE,
      `vec3 kkH = normalize( directLight.direction + geometryViewDir );
      vec3 kkT1 = normalize( gHairT + geometryNormal * ( -0.07 + gHairShift ) );
      vec3 kkT2 = normalize( gHairT + geometryNormal * ( 0.14 + gHairShift * 1.35 ) );
      float kkDot1 = dot( kkT1, kkH );
      float kkDot2 = dot( kkT2, kkH );
      float kkSin1 = sqrt( max( 0.0, 1.0 - kkDot1 * kkDot1 ) );
      float kkSin2 = sqrt( max( 0.0, 1.0 - kkDot2 * kkDot2 ) );
      float kkSpec1 = pow( kkSin1, 220.0 );
      float kkSpec2 = pow( kkSin2, 64.0 );
      float kkMask = smoothstep( -0.15, 0.25, dot( geometryNormal, directLight.direction ) );
      float kkGrazing = 1.0 - 0.55 * pow( 1.0 - saturate( dot( geometryNormal, geometryViewDir ) ), 3.0 );
      // 設定圖：烏黑髮，只有一圈淡冷灰絲光（約 #4A4347）；KK 的 sin^p 在髮絲垂直半向量處大面積接近 1，
      // 所以強度要細、指數要高，否則成頭會被次高光染成啡金色
      vec3 kkSpec = ( vec3( 0.30, 0.28, 0.28 ) * 0.09 * kkSpec1 + vec3( 0.30, 0.22, 0.17 ) * 0.035 * kkSpec2 );
      reflectedLight.directSpecular += directLight.color * kkSpec * kkMask * kkGrazing * ( 1.0 - 0.35 * material.roughness );`,
    )
    .replace(
      DIFFUSE_LINE,
      `float hairWrapNL = saturate( ( dot( geometryNormal, directLight.direction ) + 0.16 ) / 1.16 );
      reflectedLight.directDiffuse += hairWrapNL * directLight.color * diffuseBRDF * ( 1.0 - F * 0.35 );`,
    );

  addShaderPatch(m, (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <lights_physical_pars_fragment>',
        `vec3 gHairT = vec3( 0.0, 1.0, 0.0 );\nfloat gHairShift = 0.0;\n${patched}`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        #ifdef USE_NORMALMAP_TANGENTSPACE
          vec3 _hairB = tbn[ 1 ];
          gHairT = ( dot( _hairB, _hairB ) > 1e-6 ) ? normalize( _hairB ) : vec3( 0.0, 1.0, 0.0 );
          gHairShift = mapN.x * 0.14 + sin( vNormalMapUv.x * 220.0 ) * 0.04;
        #else
          gHairT = normalize( cross( normal, vec3( 1.0, 0.0, 0.0 ) ) );
          gHairShift = 0.0;
        #endif`,
      )
      .replace(
        '#include <lights_physical_fragment>',
        `#include <lights_physical_fragment>
        material.specularColor = vec3( 0.018, 0.014, 0.011 );
        material.specularColorBlended = material.specularColor;
        material.specularF90 = 0.22;`,
      );
    if (softEdge) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <alphatest_fragment>',
        `#include <alphatest_fragment>
        if ( diffuseColor.a >= 0.45 ) discard;`,
      );
    }
  }, softEdge ? 'hero-hair-soft' : 'hero-hair');
}

/** 頭皮底層壓低掠射菲涅爾，確保與主髮片深棕黑無縫融合 */
function hairScalpPatch(m: MeshStandardMaterial): void {
  addShaderPatch(m, (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_physical_fragment>',
      `#include <lights_physical_fragment>
      material.specularColor = vec3( 0.015, 0.012, 0.010 );
      material.specularColorBlended = material.specularColor;
      material.specularF90 = 0.18;`,
    );
  }, 'hero-hair-scalp');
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

/** CSM／平行光陰影取樣字串，供薄紗陰影底限修補比對 */
const DIR_SHADOW_CALL =
  'getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] )';

/**
 * 外層半透明薄紗著色器修補（不使用 MeshPhysicalMaterial.transmission，經 addShaderPatch 保留 CSM）：
 *  1. Fresnel 掠射角加厚 alpha：正視通透見膚與內裙，掠射角浮現輕紗層次（金邊原 alpha≈0.96 幾乎不變）。
 *  2. 背光微弱暖色透射：白紗背光時透出柔暖散射光，避免發灰死暗；金屬金邊不透光。
 *  3. 陰影係數底限 0.45：雙面輕紗接受 CSM 陰影時不致發黑。
 */
function gauzePatch(m: MeshStandardMaterial): void {
  const chunk = ShaderChunk.lights_physical_pars_fragment;
  if (!chunk.includes(DIFFUSE_LINE)) {
    console.warn('three.js 光照區塊已變動，略過外紗透光修補');
    return;
  }
  const patchedLights = chunk.replace(
    DIFFUSE_LINE,
    `float gauzeBackNL = saturate( -dot( geometryNormal, directLight.direction ) );
    float gauzeViewTrans = pow( saturate( dot( geometryViewDir, -directLight.direction ) ), 2.0 );
    vec3 gauzeTrans = vec3( 1.0, 0.95, 0.88 ) * ( 0.28 * gauzeBackNL + 0.22 * gauzeViewTrans ) * ( 1.0 - material.metalness );
    reflectedLight.directDiffuse += ( irradiance + gauzeTrans * directLight.color ) * diffuseBRDF * ( 1.0 - F );`,
  );
  addShaderPatch(m, (shader) => {
    let fs = shader.fragmentShader
      .replace('#include <lights_physical_pars_fragment>', patchedLights)
      .replace(
        '#include <opaque_fragment>',
        `float gauzeNdotV = abs( dot( normalize( normal ), normalize( vViewPosition ) ) );
        diffuseColor.a = clamp( diffuseColor.a + ( 1.0 - diffuseColor.a ) * pow( 1.0 - gauzeNdotV, 2.2 ) * 0.42, 0.0, 0.96 );
        #include <opaque_fragment>`,
      );
    // 陰影係數抬高至底限 0.45（CSM 與一般平行光路徑共用同一段 getShadow 呼叫）
    if (fs.includes(DIR_SHADOW_CALL)) {
      fs = fs.replaceAll(DIR_SHADOW_CALL, `mix( 0.45, 1.0, ${DIR_SHADOW_CALL} )`);
    }
    shader.fragmentShader = fs;
  }, 'hero-gauze');
}
