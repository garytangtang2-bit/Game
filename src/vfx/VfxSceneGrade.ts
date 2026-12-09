import {
  AddEquation,
  AdditiveBlending,
  Color,
  CustomBlending,
  FogExp2,
  Mesh,
  OneFactor,
  PerspectiveCamera,
  Points,
  ShaderMaterial,
  SrcAlphaFactor,
  Vector3,
  type Camera,
  type IUniform,
  type Material,
  type Object3D,
  type Scene,
} from 'three';

/** 描邊 uColorInk 目標深紫色（配合場景紫調陰影，消除貼紙感） */
export const VFX_INK_TARGET_HEX = '#2a1a3a';
/** 描邊 lerp 權重 */
export const VFX_INK_LERP = 0.7;
/** 暗部提起目標環境深紫色（對應場景陰影色帶 #3a3048） */
export const VFX_SHADOW_TINT_HEX = '#38264a';
/** 暖色夕陽光預設混合權重 */
export const VFX_SUN_TINT_WEIGHT = 0.25;

/** 全部被修補特效材質共用嘅同一批 uniform 物件引用 */
export interface VfxGradeSharedUniforms {
  uVfxSunDir: IUniform<Vector3>;
  uVfxSunTint: IUniform<Color>;
  uVfxShadowTint: IUniform<Color>;
  uVfxFogColor: IUniform<Color>;
  uVfxFogDensity: IUniform<number>;
  uVfxCamNear: IUniform<number>;
  uVfxCamFar: IUniform<number>;
  uVfxGradeStrength: IUniform<number>;
}

/** 統計資訊（供驗證與 debug 查閱） */
export interface VfxGradeStats {
  materialsPatched: number;
  lightDirReplaced: number;
  lightUniformBound: number;
  inkColorsGraded: number;
  fogInjected: number;
  additiveMaterials: number;
}

interface InkRecord {
  color: Color;
  original: Color;
  graded: Color;
}

interface LightDirRecord {
  vec: Vector3;
  original: Vector3;
}

/**
 * 匹配 fragment shader 中寫死嘅主光源變數指派：
 *   vec3 L = normalize(vec3(0.50, 0.82, 0.42))
 *   L = normalize(vec3(...))
 *   vec3 Lkey = normalize(vec3(...))
 *   vec3 keyLight = normalize(vec3(...))
 * 刻意排除 Lfill / fillLight / bounce 等非主光變數。
 */
const ASSIGN_LIGHT_RE =
  /((?:\bvec3\s+)?\b(?:L|Lkey|keyLight)\s*=\s*)normalize\(\s*vec3\(\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*,\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*,\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*\)\s*\)/g;

/**
 * 匹配內聯 dot(N, normalize(vec3(...))) 嘅主光計算：
 *   float keyL = max(0.0, dot(fn, normalize(vec3(-0.45, 0.88, 0.42))));
 *   float key = clamp(dot(N, normalize(vec3(0.42, 0.86, 0.45))), ...);
 *   float light = .22 + .78 * max(0., dot(normalize(vN), normalize(vec3(-.4, 1., .5))));
 * 刻意只限於主光相關變數名，避免誤換 fill / fillLight / craterBounce / 軸向常數。
 */
const INLINE_KEY_DOT_RE =
  /(\b(?:keyL|keyLight|key|light|l|facetShade)\s*=\s*[^;\n]*?dot\s*\(\s*(?:normalize\s*\(\s*\w+\s*\)|\w+)\s*,\s*)normalize\(\s*vec3\(\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*,\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*,\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*\)\s*\)/g;

const MAIN_SIGNATURE_RE = /\bvoid\s+main\s*\(\s*(?:void)?\s*\)/;

/** 判斷材質是否屬於加法混合（含 CustomBlending + AddEquation + dst=OneFactor） */
function isAdditiveMaterial(mat: ShaderMaterial): boolean {
  if (mat.blending === AdditiveBlending) return true;
  if (
    mat.blending === CustomBlending &&
    mat.blendEquation === AddEquation &&
    mat.blendDst === OneFactor &&
    (mat.blendSrc === SrcAlphaFactor || mat.blendSrc === OneFactor)
  ) {
    return true;
  }
  return false;
}

/** 將 uniform 宣告插入喺 #version / #extension / precision 指令之後，避免 GLSL 語法錯位 */
function insertUniformHeader(glsl: string, header: string): string {
  const lines = glsl.split('\n');
  let insertAt = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line === undefined) continue;
    const trimmed = line.trim();
    if (
      trimmed === '' ||
      trimmed.startsWith('//') ||
      trimmed.startsWith('#version') ||
      trimmed.startsWith('#extension') ||
      trimmed.startsWith('precision ')
    ) {
      insertAt = i + 1;
      continue;
    }
    break;
  }
  lines.splice(insertAt, 0, header);
  return lines.join('\n');
}

/**
 * 計算亮度歸一化嘅夕陽暖色乘數：
 * 將白色向夕陽色混合 25% 後再按 Rec.709 亮度歸一化，
 * 確保 lit 面呈現暖夕陽光感，但唔會令整體特效變暗或發啡。
 */
function computeWarmSunTint(sunColor: Color, out: Color): void {
  const r = 1 + (sunColor.r - 1) * VFX_SUN_TINT_WEIGHT;
  const g = 1 + (sunColor.g - 1) * VFX_SUN_TINT_WEIGHT;
  const b = 1 + (sunColor.b - 1) * VFX_SUN_TINT_WEIGHT;
  const luma = r * 0.2126 + g * 0.7152 + b * 0.0722;
  const inv = luma > 0.001 ? 1 / luma : 1;
  out.setRGB(r * inv, g * inv, b * inv);
}

/**
 * 統一嘅技能特效場景調色與遠景霧修補器。
 * 喺每個特效 handle 建立及預熱前對所有 ShaderMaterial 一次性修補，
 * 遊戲進行中只更新共用 uniform 數值，絕不修改 shader 字串或觸發重新編譯。
 */
export class VfxSceneGrade {
  readonly uniforms: VfxGradeSharedUniforms;

  private readonly patchedMaterials = new WeakSet<ShaderMaterial>();
  private readonly patchedInkColors = new WeakSet<Color>();
  private readonly boundLightDirs = new WeakSet<Vector3>();
  private readonly inkRecords: InkRecord[] = [];
  private readonly lightDirRecords: LightDirRecord[] = [];

  private readonly inkTarget = new Color(VFX_INK_TARGET_HEX);
  private readonly baseShadowTint = new Color(VFX_SHADOW_TINT_HEX);
  private readonly tmpSunTint = new Color();
  private enabled = true;

  private readonly stats: VfxGradeStats = {
    materialsPatched: 0,
    lightDirReplaced: 0,
    lightUniformBound: 0,
    inkColorsGraded: 0,
    fogInjected: 0,
    additiveMaterials: 0,
  };

  constructor() {
    const defaultSunColor = new Color('#ffb454');
    const initialSunTint = new Color();
    computeWarmSunTint(defaultSunColor, initialSunTint);

    this.uniforms = {
      uVfxSunDir: { value: new Vector3(-0.678, 0.545, 0.493).normalize() },
      uVfxSunTint: { value: initialSunTint },
      uVfxShadowTint: { value: this.baseShadowTint.clone() },
      uVfxFogColor: { value: new Color('#b892d4') },
      uVfxFogDensity: { value: 0.0017 },
      uVfxCamNear: { value: 0.1 },
      uVfxCamFar: { value: 600 },
      uVfxGradeStrength: { value: 1.0 },
    };
  }

  /** 遍歷特效物件樹，為所有未修補嘅 ShaderMaterial 套用場景調色修補 */
  gradeObjectTree(root: Object3D): void {
    root.traverse((obj) => {
      if (!(obj instanceof Mesh) && !(obj instanceof Points)) return;
      const mat = obj.material as Material | Material[] | undefined;
      if (!mat) return;
      if (Array.isArray(mat)) {
        for (let i = 0; i < mat.length; i++) {
          const item = mat[i];
          if (item instanceof ShaderMaterial) this.patchMaterial(item);
        }
      } else if (mat instanceof ShaderMaterial) {
        this.patchMaterial(mat);
      }
    });
  }

  /** 每幀或場景光霧變更時同步共用 uniform（零記憶體配置、零重新編譯） */
  sync(
    scene: Scene,
    camera: Camera,
    sunDir: Vector3,
    sunColor: Color,
    hemiGroundColor?: Color,
  ): void {
    this.uniforms.uVfxSunDir.value.copy(sunDir).normalize();
    computeWarmSunTint(sunColor, this.tmpSunTint);
    this.uniforms.uVfxSunTint.value.copy(this.tmpSunTint);

    if (hemiGroundColor) {
      // 大招天色變暗時微幅跟隨環境底色，平時維持場景深紫陰影色調
      this.uniforms.uVfxShadowTint.value.copy(this.baseShadowTint).lerp(hemiGroundColor, 0.18);
    }

    if (scene.fog instanceof FogExp2) {
      this.uniforms.uVfxFogColor.value.copy(scene.fog.color);
      this.uniforms.uVfxFogDensity.value = scene.fog.density;
    } else {
      this.uniforms.uVfxFogDensity.value = 0;
    }

    if (camera instanceof PerspectiveCamera) {
      this.uniforms.uVfxCamNear.value = camera.near;
      this.uniforms.uVfxCamFar.value = camera.far;
    }

    if (this.enabled) {
      for (const rec of this.lightDirRecords) {
        rec.vec.copy(this.uniforms.uVfxSunDir.value);
      }
    }
  }

  /** 即時開關調色修補（透過 uniform 強度 0/1 與描邊/光源值切換，零重新編譯） */
  setEnabled(on: boolean): void {
    this.enabled = on;
    this.uniforms.uVfxGradeStrength.value = on ? 1.0 : 0.0;
    for (const rec of this.inkRecords) {
      rec.color.copy(on ? rec.graded : rec.original);
    }
    for (const rec of this.lightDirRecords) {
      rec.vec.copy(on ? this.uniforms.uVfxSunDir.value : rec.original);
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getStats(): VfxGradeStats {
    return { ...this.stats };
  }

  /** 對單一 ShaderMaterial 進行一次性修補（WeakSet 防重複） */
  private patchMaterial(mat: ShaderMaterial): void {
    if (this.patchedMaterials.has(mat)) return;
    this.patchedMaterials.add(mat);

    // 跳過純深度 pass（例如 starblade-cataclysm 嘅 redDepth）
    if (mat.colorWrite === false) return;

    const origFrag = mat.fragmentShader;
    if (!origFrag || !/\bgl_FragColor\b/.test(origFrag) || !MAIN_SIGNATURE_RE.test(origFrag)) {
      return;
    }

    // 1. 掛載共用 uniform 引用（所有材質共享同一個 { value } 物件）
    const u = mat.uniforms;
    u.uVfxSunDir = this.uniforms.uVfxSunDir;
    u.uVfxSunTint = this.uniforms.uVfxSunTint;
    u.uVfxShadowTint = this.uniforms.uVfxShadowTint;
    u.uVfxFogColor = this.uniforms.uVfxFogColor;
    u.uVfxFogDensity = this.uniforms.uVfxFogDensity;
    u.uVfxCamNear = this.uniforms.uVfxCamNear;
    u.uVfxCamFar = this.uniforms.uVfxCamFar;
    u.uVfxGradeStrength = this.uniforms.uVfxGradeStrength;

    // 4. 描邊 uColorInk 改為深紫（用 WeakSet 防止共用 Color 物件被重複 lerp）
    const inkUniform = u.uColorInk;
    if (inkUniform && inkUniform.value instanceof Color && !this.patchedInkColors.has(inkUniform.value)) {
      const colorRef = inkUniform.value;
      this.patchedInkColors.add(colorRef);
      const original = colorRef.clone();
      const graded = colorRef.clone().lerp(this.inkTarget, VFX_INK_LERP);
      if (this.enabled) colorRef.copy(graded);
      this.inkRecords.push({ color: colorRef, original, graded });
      this.stats.inkColorsGraded++;
    }

    // 額外同步使用 uLightDir uniform 嘅特效（例如 ice-pillar-skill）
    let hasLightUniform = false;
    const lightUniform = u.uLightDir;
    if (lightUniform && lightUniform.value instanceof Vector3) {
      hasLightUniform = true;
      if (!this.boundLightDirs.has(lightUniform.value)) {
        const vecRef = lightUniform.value;
        this.boundLightDirs.add(vecRef);
        const original = vecRef.clone();
        if (this.enabled) vecRef.copy(this.uniforms.uVfxSunDir.value);
        this.lightDirRecords.push({ vec: vecRef, original });
        this.stats.lightUniformBound++;
      }
    }

    // 1. 正則替換寫死嘅主光源方向向量
    const lightPass = this.replaceLightVectors(origFrag);
    if (lightPass.replaced > 0) this.stats.lightDirReplaced += lightPass.replaced;

    const additive = isAdditiveMaterial(mat);
    if (additive) this.stats.additiveMaterials++;

    const hasExistingFog = mat.fog === true || origFrag.includes('#include <fog_fragment>');
    if (!hasExistingFog) this.stats.fogInjected++;

    const isLitShader = lightPass.replaced > 0 || hasLightUniform;
    const premult = mat.premultipliedAlpha === true;

    // 2 + 5 + 3：安全包裝原本嘅 main()，避免被 early return 或 if/else 跳過
    const header = [
      'uniform vec3 uVfxSunDir;',
      'uniform vec3 uVfxSunTint;',
      'uniform vec3 uVfxShadowTint;',
      'uniform vec3 uVfxFogColor;',
      'uniform float uVfxFogDensity;',
      'uniform float uVfxCamNear;',
      'uniform float uVfxCamFar;',
      'uniform float uVfxGradeStrength;',
    ].join('\n');

    const renamed = lightPass.code.replace(MAIN_SIGNATURE_RE, 'void _vfxGradeOrigMain()');
    const withHeader = insertUniformHeader(renamed, header);
    const wrapper = this.buildGradeWrapper(additive, premult, isLitShader, !hasExistingFog);

    mat.fragmentShader = `${withHeader}\n${wrapper}\n`;
    mat.needsUpdate = true;
    this.stats.materialsPatched++;
  }

  /** 只替換向上主光源（y > 0.25）嘅 normalize(vec3(...))，支援由 uVfxGradeStrength 切換 */
  private replaceLightVectors(code: string): { code: string; replaced: number } {
    let replaced = 0;
    const replacer = (
      match: string,
      prefix: string,
      xs: string,
      ys: string,
      zs: string,
    ): string => {
      const y = Number(ys);
      // 排除向下反光（例如 craterBounce y=-1.0 或火山底部光 y=-0.85）
      if (!Number.isFinite(y) || y <= 0.25) return match;
      replaced++;
      return `${prefix}normalize(mix(normalize(vec3(${xs}, ${ys}, ${zs})), uVfxSunDir, uVfxGradeStrength))`;
    };
    let next = code.replace(ASSIGN_LIGHT_RE, replacer);
    next = next.replace(INLINE_KEY_DOT_RE, replacer);
    return { code: next, replaced };
  }

  /** 建構 main() 包裝尾段：暖色光 -> 暗部紫調提起 -> FogExp2 遠景霧 */
  private buildGradeWrapper(
    additive: boolean,
    premult: boolean,
    isLitShader: boolean,
    applyFog: boolean,
  ): string {
    const lines: string[] = ['void main() {', '  _vfxGradeOrigMain();'];

    if (!additive && !premult) {
      // 2. lit 面輕微乘夕陽暖色（亮度歸一化，不變暗不發啡）
      const sunWeight = isLitShader ? '0.90' : '0.35';
      lines.push(
        '  float _vfxLuma = dot(max(gl_FragColor.rgb, vec3(0.0)), vec3(0.2126, 0.7152, 0.0722));',
        `  float _vfxLitMask = smoothstep(0.18, 0.72, _vfxLuma);`,
        `  gl_FragColor.rgb *= mix(vec3(1.0), uVfxSunTint, _vfxLitMask * ${sunWeight} * uVfxGradeStrength);`,
      );
      // 5. 暗部向環境深紫色提起（加法混合材質唔做）
      lines.push(
        '  float _vfxShadowLift = (1.0 - smoothstep(0.0, 0.35, _vfxLuma)) * 0.45 * uVfxGradeStrength;',
        '  gl_FragColor.rgb = mix(gl_FragColor.rgb, uVfxShadowTint, _vfxShadowLift);',
      );
    }

    if (applyFog) {
      // 3. 由 gl_FragCoord.z 還原線性深度並套用 FogExp2 公式
      lines.push(
        '  float _vfxNdcZ = gl_FragCoord.z * 2.0 - 1.0;',
        '  float _vfxLinD = (2.0 * uVfxCamNear * uVfxCamFar) / max(0.0001, uVfxCamFar + uVfxCamNear - _vfxNdcZ * (uVfxCamFar - uVfxCamNear));',
        '  float _vfxFogOpt = uVfxFogDensity * _vfxLinD;',
        '  float _vfxFog = (1.0 - exp(-_vfxFogOpt * _vfxFogOpt)) * uVfxGradeStrength;',
      );
      if (additive) {
        // 加法混合唔可以混霧色，否則遠景會發光，改為衰減亮度
        lines.push('  gl_FragColor.rgb *= (1.0 - _vfxFog);');
      } else if (premult) {
        lines.push('  gl_FragColor.rgb = mix(gl_FragColor.rgb, uVfxFogColor * gl_FragColor.a, _vfxFog);');
      } else {
        lines.push('  gl_FragColor.rgb = mix(gl_FragColor.rgb, uVfxFogColor, _vfxFog);');
      }
    }

    lines.push('}');
    return lines.join('\n');
  }
}
