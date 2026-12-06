/** 瀏覽器偵測：只用於溫和提示，不改變遊戲行為 */
export function isSafari(): boolean {
  const ua = navigator.userAgent;
  // Chrome/Edge/Firefox(iOS) 的 UA 也含 Safari 字樣，需排除
  return /Safari\//.test(ua) && !/(Chrome|Chromium|CriOS|Edg|FxiOS|OPR)\//.test(ua);
}

export function isMac(): boolean {
  return /Mac/.test(navigator.platform) || /Mac OS X/.test(navigator.userAgent);
}
