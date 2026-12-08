import type { Camera, Object3D, Scene, WebGLRenderer } from 'three';

/**
 * ?debug 專用著色器編譯檢查：
 * 競技場首次繪製後呼叫 renderer.compile(scene, camera)，再逐一讀取 renderer.info.programs
 * 之 diagnostics（需 renderer.debug.checkShaderErrors = true），以 console.error 列出所有失敗程式名稱。
 * 用以即時抓出「片元專用函數（fwidth / dFdx / dFdy）誤注入頂點著色器」等編譯錯誤。
 */

/** three.js WebGLProgram 執行期附加之診斷資料（@types/three 未宣告，於此自行定義） */
interface ProgramDiagnostics {
  readonly runnable: boolean;
  readonly programLog: string;
  readonly vertexShader: { readonly log: string };
  readonly fragmentShader: { readonly log: string };
}

interface DiagnosableProgram {
  readonly name: string;
  readonly cacheKey: string;
  readonly diagnostics?: ProgramDiagnostics;
  getUniforms(): unknown;
}

export interface ShaderCheckFailure {
  readonly name: string;
  readonly vertexLog: string;
  readonly fragmentLog: string;
  readonly programLog: string;
}

/** 是否為 ?debug 模式（非瀏覽器環境一律視為否） */
export function isShaderCheckEnabled(): boolean {
  if (typeof window === 'undefined' || typeof window.location === 'undefined') return false;
  return new URLSearchParams(window.location.search).has('debug');
}

/** 編譯全場材質並回傳所有編譯／連結失敗的程式（同時以 console.error 清楚列出） */
export function runShaderCheck(renderer: WebGLRenderer, scene: Scene, camera: Camera): ShaderCheckFailure[] {
  renderer.debug.checkShaderErrors = true;
  renderer.compile(scene, camera);

  const programs = (renderer.info.programs ?? []) as unknown as readonly DiagnosableProgram[];
  const failures: ShaderCheckFailure[] = [];
  for (const program of programs) {
    // getUniforms() 會觸發 three 內部 onFirstUse，填入 diagnostics（已使用過的程式則直接回傳快取）
    program.getUniforms();
    const diag = program.diagnostics;
    if (diag && !diag.runnable) {
      failures.push({
        name: program.name,
        vertexLog: diag.vertexShader.log,
        fragmentLog: diag.fragmentShader.log,
        programLog: diag.programLog,
      });
    }
  }

  if (failures.length > 0) {
    const lines = failures.map((f, i) => {
      const parts = [`  ${i + 1}. ${f.name}`];
      if (f.vertexLog) parts.push(`     VERTEX: ${f.vertexLog.split('\n')[0] ?? ''}`);
      if (f.fragmentLog) parts.push(`     FRAGMENT: ${f.fragmentLog.split('\n')[0] ?? ''}`);
      if (!f.vertexLog && !f.fragmentLog && f.programLog) parts.push(`     LINK: ${f.programLog.split('\n')[0] ?? ''}`);
      return parts.join('\n');
    });
    console.error(`[ShaderCheck] ${failures.length} 個著色器程式編譯失敗：\n${lines.join('\n')}`);
  } else {
    console.info(`[ShaderCheck] 全部 ${programs.length} 個著色器程式編譯成功`);
  }
  return failures;
}

/**
 * 於指定可繪製物件掛上一次性 onBeforeRender 掛鉤：?debug 下首次繪製時取得 renderer／scene／camera，
 * 並延後到該幀結束後（setTimeout 0）才執行檢查，避免在 render 迴圈中途重入 compile。
 * 非 ?debug 模式完全不掛鉤，零執行成本。
 */
export function installSkyShaderCheckHook(target: Object3D): void {
  if (!isShaderCheckEnabled()) return;
  const original = target.onBeforeRender;
  let done = false;
  target.onBeforeRender = function (this: Object3D, renderer, scene, camera, geometry, material, group): void {
    original.call(this, renderer, scene, camera, geometry, material, group);
    if (done) return;
    done = true;
    target.onBeforeRender = original;
    window.setTimeout(() => {
      try {
        runShaderCheck(renderer, scene, camera);
      } catch (err) {
        console.error('[ShaderCheck] 執行失敗', err);
      }
    }, 0);
  };
}
