import {
  AdditiveBlending, Color, type Camera, Group, Matrix4, Mesh, type Object3D, type Scene,
  HalfFloatType, ShaderMaterial, Skeleton, SkinnedMesh, type WebGLRenderer, WebGLRenderTarget,
} from 'three';

/**
 * 主角閃避殘影物件池（T13b）：
 * - 開局一次過為每個殘影複製主角嘅蒙皮網格同配件網格（共用 geometry，零額外記憶體），
 *   每個殘影一粒 ShaderMaterial（同一 shader → 全部共用 2 個 program：蒙皮版／剛體版），預熱後 0 新 program；
 * - 取樣（capture）：蒙皮網格用獨立 Skeleton 嘅 boneMatrices 凍結當刻世界空間姿勢
 *   （Skeleton.update 被換成空函數，渲染器唔會再跟住真骨骼更新）；配件網格直接抄 matrixWorld；
 * - 外觀參考 00GameDevs 殘影／能量體寫法：fresnel 輪廓光＋內部淡填色＋由腳向頭漸隱，加色混合、唔寫深度。
 */

const GHOST_VERT = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
varying vec3 vNormalV;
varying vec3 vViewDir;
varying float vWorldY;
void main() {
  #include <skinbase_vertex>
  #include <beginnormal_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  vec4 worldPos = modelMatrix * vec4(transformed, 1.0);
  vec4 mvPos = viewMatrix * worldPos;
  vNormalV = normalize(normalMatrix * objectNormal);
  vViewDir = normalize(-mvPos.xyz);
  vWorldY = worldPos.y;
  gl_Position = projectionMatrix * mvPos;
}
`;

const GHOST_FRAG = /* glsl */ `
uniform vec3 uCore;
uniform vec3 uRim;
uniform float uOpacity;
uniform float uBaseY;
varying vec3 vNormalV;
varying vec3 vViewDir;
varying float vWorldY;
void main() {
  // fresnel 輪廓：邊緣亮、中間淡，殘影睇落似一層能量殼
  float ndv = abs(dot(normalize(vNormalV), normalize(vViewDir)));
  float rim = pow(1.0 - ndv, 2.2);
  // 由腳到頭：腳部較淡（拖尾感），胸口以上最實
  float h = clamp((vWorldY - uBaseY) / 1.6, 0.0, 1.0);
  float body = 0.35 + 0.65 * smoothstep(0.0, 0.55, h);
  vec3 col = uCore * 0.45 + uRim * rim * 1.6;
  float a = (0.18 + rim * 0.82) * body * uOpacity;
  gl_FragColor = vec4(col * a, a);
}
`;

interface GhostPart {
  readonly ghost: Mesh;
  readonly src: Mesh;
  /** 蒙皮網格先有：凍結姿勢用嘅獨立骨架 */
  readonly skeleton: Skeleton | null;
}

interface Ghost {
  readonly root: Group;
  readonly parts: GhostPart[];
  readonly mat: ShaderMaterial;
  readonly uOpacity: { value: number };
  readonly uBaseY: { value: number };
  age: number;
  life: number;
  peak: number;
  active: boolean;
}

const NOOP = (): void => {};
const skeletonUpdate = Skeleton.prototype.update;

export class AfterimagePool {
  /** 掛喺場景根（世界座標，唔跟主角移動） */
  readonly group = new Group();
  private readonly ghosts: Ghost[] = [];
  private cursor = 0;
  private enabledCount = 4;
  private readonly identity = new Matrix4();

  constructor(
    private readonly coreColor = new Color('#ff9a4a'),
    private readonly rimColor = new Color('#ffd9a0'),
  ) {
    this.group.name = 'heroAfterimages';
  }

  /** 由主角模型建立 count 個殘影（跳過隱藏網格同 exclude 入面嘅物件，例如 GPU 布料） */
  build(source: Object3D, count: number, exclude: ReadonlySet<Object3D>): void {
    this.dispose();
    const sources: Mesh[] = [];
    const visit = (obj: Object3D): void => {
      if (!obj.visible || exclude.has(obj)) return;
      if (obj instanceof Mesh) sources.push(obj);
      for (const c of obj.children) visit(c);
    };
    visit(source);

    for (let i = 0; i < count; i++) {
      const uOpacity = { value: 0 };
      const uBaseY = { value: 0 };
      const mat = new ShaderMaterial({
        vertexShader: GHOST_VERT,
        fragmentShader: GHOST_FRAG,
        uniforms: {
          uCore: { value: this.coreColor.clone() },
          uRim: { value: this.rimColor.clone() },
          uOpacity,
          uBaseY,
        },
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        // 預乘：fragment 已輸出 col×a
        premultipliedAlpha: true,
      });
      const root = new Group();
      root.name = `afterimage${i}`;
      root.visible = false;
      const parts: GhostPart[] = [];
      for (const src of sources) {
        let ghost: Mesh;
        let skeleton: Skeleton | null = null;
        if (src instanceof SkinnedMesh) {
          const sk = new SkinnedMesh(src.geometry, mat);
          // 共用真骨骼同逆綁定矩陣，但 update 換成空函數：姿勢只喺 capture 時凍結一次
          skeleton = new Skeleton(src.skeleton.bones, src.skeleton.boneInverses);
          skeleton.update = NOOP;
          sk.bindMode = src.bindMode;
          sk.bind(skeleton, src.bindMatrix);
          sk.bindMatrixInverse.copy(src.bindMatrixInverse);
          ghost = sk;
        } else {
          ghost = new Mesh(src.geometry, mat);
        }
        // 位姿全部由 capture 直接抄 matrixWorld（蒙皮 attached 模式下兩者互相抵消，detached 模式亦正確）
        ghost.matrixAutoUpdate = false;
        ghost.frustumCulled = false;
        ghost.castShadow = false;
        ghost.receiveShadow = false;
        ghost.renderOrder = 2;
        root.add(ghost);
        parts.push({ ghost, src, skeleton });
      }
      this.group.add(root);
      this.ghosts.push({ root, parts, mat, uOpacity, uBaseY, age: 0, life: 0.3, peak: 0.8, active: false });
    }
  }

  /** 按畫質限制同時出現嘅殘影數（低畫質 2 個） */
  setMaxActive(n: number): void {
    this.enabledCount = Math.max(0, Math.min(this.ghosts.length, n));
  }

  get maxActive(): number { return this.enabledCount; }

  /**
   * 凍結主角當刻姿勢做一個殘影（呼叫前主角 matrixWorld 要係最新）。
   * @param baseY 腳底世界高度（漸隱用）
   */
  capture(baseY: number, life = 0.3, peak = 0.8): void {
    if (this.enabledCount <= 0 || this.ghosts.length === 0) return;
    const g = this.ghosts[this.cursor % this.enabledCount];
    if (!g) return;
    this.cursor = (this.cursor + 1) % Math.max(1, this.enabledCount);
    for (const p of g.parts) {
      // 用原版 Skeleton.update 由真骨骼 matrixWorld 計一次 boneMatrices（之後凍結）
      if (p.skeleton) skeletonUpdate.call(p.skeleton);
      p.ghost.matrix.copy(p.src.matrixWorld);
      p.ghost.matrixWorldNeedsUpdate = true;
    }
    g.age = 0;
    g.life = life;
    g.peak = peak;
    g.active = true;
    g.uBaseY.value = baseY;
    g.uOpacity.value = peak;
    g.root.visible = true;
  }

  /** 每幀淡出：不透明度按 (1−t)^1.6 收細 */
  update(dt: number): void {
    for (const g of this.ghosts) {
      if (!g.active) continue;
      g.age += dt;
      const t = g.age / Math.max(0.01, g.life);
      if (t >= 1) {
        g.active = false;
        g.root.visible = false;
        g.uOpacity.value = 0;
        continue;
      }
      g.uOpacity.value = g.peak * Math.pow(1 - t, 1.6);
    }
  }

  get activeCount(): number {
    let n = 0;
    for (const g of this.ghosts) if (g.active) n++;
    return n;
  }

  /**
   * 開局預熱：全部殘影暫時可見，用場景燈編譯蒙皮版同剛體版 program，再收起。
   * 必須對住 HalfFloat 離屏目標編譯（同後處理管線實際渲染一致：線性色彩空間、無色調映射），
   * 否則編出嚟嘅係 canvas 版（sRGB＋ACES），第一次閃避會再編 2 個 program 卡一下。
   */
  prewarm(renderer: WebGLRenderer, camera: Camera, scene: Scene): void {
    for (const g of this.ghosts) {
      g.root.visible = true;
      for (const p of g.parts) {
        if (p.skeleton) skeletonUpdate.call(p.skeleton);
        p.ghost.matrix.copy(this.identity);
      }
    }
    const scratch = new WebGLRenderTarget(16, 16, { type: HalfFloatType });
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    try {
      this.group.updateMatrixWorld(true);
      renderer.autoClear = true;
      renderer.setRenderTarget(scratch);
      renderer.compile(this.group, camera, scene);
      // 真係畫一次：上傳骨骼貼圖、完成 ANGLE 首次繪製連結（淨 compile 實測第一次閃避仍卡 67 ms）
      renderer.render(scene, camera);
    } finally {
      renderer.setRenderTarget(prevTarget);
      renderer.autoClear = prevAutoClear;
      scratch.dispose();
    }
    this.reset();
  }

  reset(): void {
    this.cursor = 0;
    for (const g of this.ghosts) {
      g.active = false;
      g.root.visible = false;
      g.uOpacity.value = 0;
    }
  }

  dispose(): void {
    for (const g of this.ghosts) {
      g.mat.dispose();
      for (const p of g.parts) p.skeleton?.dispose();
      this.group.remove(g.root);
    }
    this.ghosts.length = 0;
  }
}
