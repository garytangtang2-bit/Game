/**
 * 載入流程計時：每一步記低距離頁面開始嘅毫秒數，載入完之後由 debug 模式印出，
 * 用嚟搵出邊一步拖慢開場（目標：開網頁到標題畫面 < 12 秒）
 */
const marks: { label: string; ms: number }[] = [];

export function bootMark(label: string): void {
  marks.push({ label, ms: Math.round(performance.now()) });
}

/** 回傳每步耗時（毫秒），第一步由頁面開始計 */
export function bootReport(): { label: string; atMs: number; stepMs: number }[] {
  return marks.map((m, i) => ({ label: m.label, atMs: m.ms, stepMs: m.ms - (i > 0 ? marks[i - 1]!.ms : 0) }));
}
