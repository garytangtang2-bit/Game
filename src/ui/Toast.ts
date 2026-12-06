import { h } from './dom';

/** 頂部輕提示（例如 Safari 建議），可手動關閉或自動消失 */
export function showToast(parent: HTMLElement, text: string, durationMs = 9000): void {
  const close = h('button', { type: 'button' }, '知道了');
  const el = h('div', { class: 'toast', role: 'status' }, h('span', {}, text), close);
  parent.append(el);
  requestAnimationFrame(() => el.classList.add('show'));
  const dismiss = (): void => {
    el.classList.remove('show');
    window.setTimeout(() => el.remove(), 600);
  };
  close.addEventListener('click', dismiss);
  window.setTimeout(dismiss, durationMs);
}
