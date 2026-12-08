import {
  type BufferGeometry, Color, Group, InstancedMesh, type Material, Matrix4, Mesh, MeshStandardMaterial, ShaderMaterial, Vector3,
} from 'three';
import createAngularRock from './lib/angular-rock.js';
import { applyUnifiedStoneRefinement } from './IslandRockMaterial';
import createFlowerClump from './lib/flower-clump.js';
import createGrassClump from './lib/grass-clump.js';
import type { LibraryObjectFactory, LibraryPalette } from './lib/objectModule';
import createRoundTree from './lib/round-tree.js';
import createWoodenBarrel from './lib/wooden-barrel.js';
import createWoodenCrate from './lib/wooden-crate.js';
import createWoodenFence from './lib/wooden-fence.js';

/** 已複製入 src/objects/lib/ 的 00GameDevs 物件（原檔不改，保留 MIT 授權檔頭） */
export type LibraryObjectId =
  | 'angular-rock'
  | 'round-tree'
  | 'flower-clump'
  | 'grass-clump'
  | 'wooden-crate'
  | 'wooden-barrel'
  | 'wooden-fence';

const FACTORIES: Readonly<Record<LibraryObjectId, LibraryObjectFactory>> = {
  'angular-rock': createAngularRock,
  'round-tree': createRoundTree,
  'flower-clump': createFlowerClump,
  'grass-clump': createGrassClump,
  'wooden-crate': createWoodenCrate,
  'wooden-barrel': createWoodenBarrel,
  'wooden-fence': createWoodenFence,
};

/** 由庫物件抽出的單一材質零件（assembleObject 已按材質合併，每零件 = 1 draw call） */
interface LibraryPart {
  readonly geometry: BufferGeometry;
  readonly material: Material;
}

/**
 * 令 00GameDevs `createVegetationMaterial` 支援 InstancedMesh：
 * - 模型矩陣乘上 instanceMatrix；
 * - 風場以世界座標根部取樣（整島風向一致、相位隨位置變化），再轉回物件局部空間；
 * - 每個實例可用 instanceColor 染色（同一幾何體做出不同色調的草叢／灌木／花）。
 * 只修改 wrapper 取得的材質字串，lib 原檔保持不變。
 */
export function patchVegetationForInstancing(material: ShaderMaterial): void {
  material.uniforms['uSunDir'] = { value: new Vector3(-0.5, 0.65, -0.55).normalize() };
  material.uniforms['uFogColor'] = { value: new Color('#e8a87c') };
  material.uniforms['uFogDensity'] = { value: 0.0022 };
  let vs = material.vertexShader;
  vs = vs.replace(
    'void main(){',
    [
      'varying vec3 vVegTint;',
      'varying float vVegDepth;',
      'void main(){',
      'mat4 vegModel = modelMatrix;',
      '#ifdef USE_INSTANCING',
      'vegModel = modelMatrix * instanceMatrix;',
      '#endif',
      '#ifdef USE_INSTANCING_COLOR',
      'vVegTint = instanceColor;',
      '#else',
      'vVegTint = vec3(1.0);',
      '#endif',
      '',
    ].join('\n'),
  );
  vs = vs.split('mat3(modelMatrix)').join('mat3(vegModel)');
  // 風：以世界座標根部計算整島一致的風場，再以手動點積轉回局部空間（相容 GLSL ES 1.00，不用 transpose）
  vs = vs.replace(
    'else p.xz+=windAt(plantRoot,plantRoot.x*3.0+plantRoot.y)*brushData.w*.38;',
    [
      'else{',
      '  vec2 vegRoot = plantRoot + vegModel[3].xz * 0.35;',
      '  vec2 vegWind = windAt(vegRoot, vegRoot.x * 3.0 + vegRoot.y) * brushData.w * .38;',
      '  vec3 vegW = vec3(vegWind.x, 0.0, vegWind.y);',
      '  float sx2 = max(1e-4, dot(vegModel[0].xyz, vegModel[0].xyz));',
      '  float sz2 = max(1e-4, dot(vegModel[2].xyz, vegModel[2].xyz));',
      '  p.x += dot(vegModel[0].xyz, vegW) / sx2;',
      '  p.z += dot(vegModel[2].xyz, vegW) / sz2;',
      '}',
    ].join('\n'),
  );
  vs = vs.replace(
    'gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0);',
    'vec4 vegMv = viewMatrix * vegModel * vec4(p, 1.0); vVegDepth = -vegMv.z; gl_Position = projectionMatrix * vegMv;',
  );
  let fs = material.fragmentShader;
  fs = 'uniform vec3 uSunDir, uFogColor;\nuniform float uFogDensity;\nvarying vec3 vVegTint;\nvarying float vVegDepth;\n' + fs;
  fs = fs.replace(
    'normalize(vec3(-.5,1.0,.6))',
    'normalize(uSunDir)',
  );
  fs = fs.replace(
    'gl_FragColor=vec4(mix(base*light,paint,uPaint),1.0);',
    [
      'vec3 vegCol = mix(base * light, paint, uPaint) * vVegTint;',
      'float vegFog = 1.0 - exp(-uFogDensity * uFogDensity * vVegDepth * vVegDepth);',
      'gl_FragColor = vec4(mix(vegCol, uFogColor, clamp(vegFog, 0.0, 0.85)), 1.0);',
    ].join('\n'),
  );
  material.vertexShader = vs;
  material.fragmentShader = fs;
  material.needsUpdate = true;
}

/**
 * 令 00GameDevs `createWatercolorMaterial` 在實例化時每件物件有不同的水彩斑紋：
 * 原 shader 以物件局部座標取樣 noise，實例化後全部相同；此處把實例位移加入取樣座標。
 */
export function patchWatercolorForInstancing(material: MeshStandardMaterial): void {
  const original = material.onBeforeCompile.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    original(shader, renderer);
    shader.vertexShader = shader.vertexShader.replace(
      'wcPosition = position;',
      ['wcPosition = position;', '#ifdef USE_INSTANCING', 'wcPosition += instanceMatrix[3].xyz * 0.29;', '#endif', ''].join('\n'),
    );
  };
  // 與未實例化的 00-watercolor-v1 程式分開快取，避免共用到未修改的 shader
  material.customProgramCacheKey = () => '00-watercolor-v1-inst';
  material.needsUpdate = true;
}

/** 建立庫物件並抽出每個材質零件（幾何體與材質所有權轉交呼叫者） */
function extractLibraryParts(id: LibraryObjectId, palette: LibraryPalette): { parts: LibraryPart[]; triangles: number } {
  const asset = FACTORIES[id](palette);
  const parts: LibraryPart[] = [];
  for (const child of [...asset.group.children]) {
    if (!(child instanceof Mesh)) continue;
    const material = child.material as Material;
    if (material instanceof ShaderMaterial) patchVegetationForInstancing(material);
    else if (material instanceof MeshStandardMaterial) {
      patchWatercolorForInstancing(material);
      if (id === 'angular-rock') {
        // T10a2：為島上 00GameDevs 稜角岩套用統一暖紫灰石材、青苔細草與暗面反彈光
        applyUnifiedStoneRefinement(material, {
          cacheKey: 't10a2-angular-rock',
          colorMix: 0.52,
          mossStrength: 1.0,
          grassStrength: 0.55,
          edgeWear: 0.36,
          bounceStrength: 0.38,
          rimStrength: 0.24,
        });
      }
    }
    parts.push({ geometry: child.geometry as BufferGeometry, material });
  }
  // 只移除容器，不呼叫 asset.dispose()（否則會釋放已轉交的幾何體與材質）
  asset.group.clear();
  return { parts, triangles: asset.stats.triangles };
}

export interface InstancedPropOptions {
  readonly palette: LibraryPalette;
  readonly castShadow: boolean;
  readonly receiveShadow: boolean;
}

/**
 * 以 InstancedMesh 重複擺放同一件 00GameDevs 物件：
 * 每個材質零件 = 1 個 InstancedMesh = 1 draw call，不論擺放多少件。
 */
export class InstancedLibraryProp {
  readonly group = new Group();
  /** 單件物件的三角形數（00GameDevs stats.triangles） */
  readonly trianglesPerInstance: number;
  private readonly meshes: InstancedMesh[] = [];
  private readonly vegetation: ShaderMaterial[] = [];
  private readonly matrices: Matrix4[] = [];
  private readonly colors: Color[] = [];
  /** 重排後的實例列表與世界位置（供視錐＋距離剔除零配置重打包） */
  private readonly orderedMatrices: Matrix4[] = [];
  private readonly orderedColors: Color[] = [];
  private readonly orderedPos: Vector3[] = [];
  private visibleFraction = 1;
  private culledVisibleCount = 0;
  private time = 0;
  private pendingParts: LibraryPart[];

  constructor(readonly id: LibraryObjectId, private readonly opts: InstancedPropOptions) {
    this.group.name = `lib-${id}`;
    const { parts, triangles } = extractLibraryParts(id, opts.palette);
    this.trianglesPerInstance = triangles;
    this.pendingParts = parts;
  }

  /** 加入一件擺放（矩陣會被複製）；tint 為實例染色（乘上材質色） */
  add(matrix: Matrix4, tint?: Color): void {
    this.matrices.push(matrix.clone());
    this.colors.push(tint ? tint.clone() : new Color(1, 1, 1));
  }

  get placed(): number {
    return this.matrices.length;
  }

  /**
   * 完成擺放並建立 InstancedMesh。
   * 擺放順序以「偶數位先、奇數位後」重排，令低畫質只顯示前半時仍平均分佈全島。
   */
  build(): void {
    const n = this.matrices.length;
    const order: number[] = [];
    for (let i = 0; i < n; i += 2) order.push(i);
    for (let i = 1; i < n; i += 2) order.push(i);
    this.orderedMatrices.length = 0;
    this.orderedColors.length = 0;
    this.orderedPos.length = 0;
    for (const src of order) {
      const mat = this.matrices[src]!;
      this.orderedMatrices.push(mat);
      this.orderedColors.push(this.colors[src]!);
      this.orderedPos.push(new Vector3().setFromMatrixPosition(mat));
    }
    for (const part of this.pendingParts) {
      const mesh = new InstancedMesh(part.geometry, part.material, Math.max(1, n));
      mesh.name = `${this.group.name}-${this.meshes.length}`;
      const isVeg = part.material instanceof ShaderMaterial;
      mesh.castShadow = isVeg ? false : this.opts.castShadow;
      mesh.receiveShadow = this.opts.receiveShadow;
      for (let dst = 0; dst < n; dst++) {
        mesh.setMatrixAt(dst, this.orderedMatrices[dst]!);
        mesh.setColorAt(dst, this.orderedColors[dst]!);
      }
      mesh.count = n;
      mesh.visible = n > 0;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.computeBoundingBox();
      mesh.frustumCulled = true;
      if (part.material instanceof ShaderMaterial) this.vegetation.push(part.material);
      this.meshes.push(mesh);
      this.group.add(mesh);
    }
    this.pendingParts = [];
    this.applyVisibleFraction(this.visibleFraction);
  }

  /** 切換陰影投射（低畫質排除次要道具陰影） */
  setCastShadow(enabled: boolean): void {
    for (const mesh of this.meshes) {
      if (!(mesh.material instanceof ShaderMaterial)) mesh.castShadow = enabled;
    }
  }

  /** 低畫質減少件數（只改 count，不重建） */
  applyVisibleFraction(fraction: number): void {
    this.visibleFraction = Math.max(0, Math.min(1, fraction));
    const n = this.orderedMatrices.length;
    const visible = Math.ceil(n * this.visibleFraction);
    this.culledVisibleCount = visible;
    for (const mesh of this.meshes) {
      for (let i = 0; i < visible; i++) {
        mesh.setMatrixAt(i, this.orderedMatrices[i]!);
        mesh.setColorAt(i, this.orderedColors[i]!);
      }
      mesh.count = visible;
      mesh.visible = visible > 0;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  /**
   * 依鏡頭位置與視向進行逐實例視錐與距離剔除：
   * 鏡頭後方與超出 maxDist 的道具直接跳過繪製，近鏡道具 100% 保留。
   */
  updateCulling(camPos: Vector3, camFwd: Vector3, maxDist: number): void {
    const budget = Math.ceil(this.orderedMatrices.length * this.visibleFraction);
    if (budget === 0 || this.meshes.length === 0) return;
    const maxDistSq = maxDist * maxDist;
    let outIdx = 0;
    for (let i = 0; i < budget; i++) {
      const p = this.orderedPos[i]!;
      const dx = p.x - camPos.x;
      const dy = p.y - camPos.y;
      const dz = p.z - camPos.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > maxDistSq) continue;
      if (d2 > 42.25) {
        const invD = 1 / Math.sqrt(d2);
        if ((dx * camFwd.x + dy * camFwd.y + dz * camFwd.z) * invD < -0.22) continue;
      }
      for (const mesh of this.meshes) {
        mesh.setMatrixAt(outIdx, this.orderedMatrices[i]!);
        mesh.setColorAt(outIdx, this.orderedColors[i]!);
      }
      outIdx++;
    }
    this.culledVisibleCount = outIdx;
    for (const mesh of this.meshes) {
      mesh.count = outIdx;
      mesh.visible = outIdx > 0;
      if (outIdx > 0) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    }
  }

  /** 目前顯示的三角形數 */
  get visibleTriangles(): number {
    return this.trianglesPerInstance * this.culledVisibleCount;
  }

  get drawCalls(): number {
    return this.placed > 0 ? this.meshes.length : 0;
  }

  /** 同步夕陽方向與遠距霧至植物 shader */
  setAtmosphere(sunDir: Vector3, fogColor: string, fogDensity: number): void {
    for (const mat of this.vegetation) {
      const sunU = mat.uniforms['uSunDir'];
      if (sunU && sunU.value instanceof Vector3) sunU.value.copy(sunDir).normalize();
      const fogColU = mat.uniforms['uFogColor'];
      if (fogColU && fogColU.value instanceof Color) fogColU.value.set(fogColor);
      const fogDenU = mat.uniforms['uFogDensity'];
      if (fogDenU) fogDenU.value = fogDensity;
    }
  }

  /** 推進植物風場與落葉時間（00GameDevs 植物 shader 的 uTime） */
  update(dt: number): void {
    if (this.vegetation.length === 0) return;
    this.time += Math.max(0, Math.min(0.1, Number.isFinite(dt) ? dt : 0));
    for (const mat of this.vegetation) {
      const u = mat.uniforms['uTime'];
      if (u) u.value = this.time;
    }
  }

  dispose(): void {
    for (const mesh of this.meshes) {
      mesh.geometry.dispose();
      (mesh.material as Material).dispose();
      mesh.dispose();
    }
    for (const part of this.pendingParts) {
      part.geometry.dispose();
      part.material.dispose();
    }
    this.meshes.length = 0;
    this.group.clear();
  }
}
