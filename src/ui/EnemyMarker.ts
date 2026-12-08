import { Vector3, type PerspectiveCamera } from 'three';
import { h } from './dom';

/**
 * 敵人位置指示器（純 DOM 投影，零額外 WebGL draw call，永遠顯示於最上層）：
 * 1) 頭頂標記：名稱＋血條＋向下倒三角 chevron，依距離縮放保持遠距可讀，極近（< 5.5 m）時平滑淡出；
 * 2) 離屏箭頭：敵人離開視野或在背後時，貼螢幕邊緣指向敵人方向並顯示距離（m）。
 */
export class EnemyMarker {
  private readonly layer: HTMLDivElement;
  private readonly headEl: HTMLDivElement;
  private readonly hpFill: HTMLDivElement;
  private readonly offscreenEl: HTMLDivElement;
  private readonly arrowEl: HTMLDivElement;
  private readonly distText: HTMLSpanElement;

  private readonly tmpHead = new Vector3();
  private readonly tmpProj = new Vector3();
  private readonly tmpCamPos = new Vector3();
  private readonly tmpCamFwd = new Vector3();
  private readonly tmpCamRight = new Vector3();
  private readonly tmpCamUp = new Vector3();
  private readonly tmpToEnemy = new Vector3();
  private visible = false;

  constructor(parent: HTMLElement, enemyName = '古岩守衛') {
    this.hpFill = h('div', { class: 'enemy-overhead-hp-fill' });
    this.headEl = h(
      'div',
      { class: 'enemy-overhead' },
      h('div', { class: 'enemy-overhead-name' }, enemyName),
      h('div', { class: 'enemy-overhead-hp' }, this.hpFill),
      h('div', { class: 'enemy-overhead-chevron' }),
    );
    this.arrowEl = h('div', { class: 'enemy-offscreen-arrow' });
    this.distText = h('span', { class: 'enemy-offscreen-dist' }, '0 m');
    this.offscreenEl = h('div', { class: 'enemy-offscreen' }, this.arrowEl, this.distText);
    this.layer = h('div', { class: 'enemy-marker-layer hidden' }, this.headEl, this.offscreenEl);
    parent.append(this.layer);
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.layer.classList.toggle('hidden', !v);
  }

  update(
    camera: PerspectiveCamera,
    enemyFootPos: Vector3,
    hp: number,
    maxHp: number,
    alive: boolean,
    headHeight = 15.8,
    telegraphProgress = 0,
    enraged = false,
  ): void {
    if (!this.visible || !alive) {
      this.headEl.style.opacity = '0';
      this.offscreenEl.style.opacity = '0';
      return;
    }
    const telegraphing = telegraphProgress > 0.01;
    this.headEl.classList.toggle('enraged', enraged);
    this.offscreenEl.classList.toggle('telegraph', telegraphing);
    this.offscreenEl.classList.toggle('enraged', enraged);

    const w = window.innerWidth;
    const hPx = window.innerHeight;
    const hpRatio = Math.max(0, Math.min(1, hp / Math.max(1, maxHp)));
    this.hpFill.style.transform = `scaleX(${hpRatio.toFixed(4)})`;

    camera.getWorldPosition(this.tmpCamPos);
    // 依 Boss 體型將頭頂標記抬升至 15.8 m 處，確保巨大身軀與血條互不遮擋
    this.tmpHead.set(enemyFootPos.x, enemyFootPos.y + headHeight, enemyFootPos.z);
    const dist = this.tmpCamPos.distanceTo(enemyFootPos);

    this.tmpProj.copy(this.tmpHead).project(camera);
    const inFront = this.tmpProj.z < 1;
    const sx = (this.tmpProj.x * 0.5 + 0.5) * w;
    const sy = (-this.tmpProj.y * 0.5 + 0.5) * hPx;
    const pad = 34;
    const onScreen = inFront && sx >= pad && sx <= w - pad && sy >= pad && sy <= hPx - pad;

    if (onScreen) {
      // 巨型 Boss 近距寬容淡出（8 m 以下漸隱、8–13 m 平滑淡入），遠距維持清楚可讀放大比例
      const nearFade = Math.max(0, Math.min(1, (dist - 8.0) / 5.0));
      const scale = Math.max(0.92, Math.min(1.28, 1.30 - dist * 0.0055));
      this.headEl.style.opacity = nearFade.toFixed(3);
      this.headEl.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%) scale(${scale.toFixed(2)})`;
      this.offscreenEl.style.opacity = '0';
      return;
    }

    // 離屏箭頭：以鏡頭基底計算螢幕方向，固定貼在視窗安全邊界並顯示公尺距離
    this.headEl.style.opacity = '0';
    camera.getWorldDirection(this.tmpCamFwd);
    this.tmpCamRight.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
    this.tmpCamUp.setFromMatrixColumn(camera.matrixWorld, 1).normalize();
    this.tmpToEnemy.subVectors(this.tmpHead, this.tmpCamPos).normalize();

    let dx = this.tmpToEnemy.dot(this.tmpCamRight);
    let dy = -this.tmpToEnemy.dot(this.tmpCamUp);
    const len = Math.hypot(dx, dy);
    if (len < 1e-4) {
      dx = 0;
      dy = 1;
    } else {
      dx /= len;
      dy /= len;
    }

    const cx = w * 0.5;
    const cy = hPx * 0.5;
    const marginX = Math.max(52, w * 0.055);
    const marginY = Math.max(58, hPx * 0.075);
    const maxRx = Math.max(20, cx - marginX);
    const maxRy = Math.max(20, cy - marginY);
    const tEdge = 1 / Math.max(Math.abs(dx) / maxRx, Math.abs(dy) / maxRy, 1e-4);
    const ex = cx + dx * tEdge;
    const ey = cy + dy * tEdge;
    const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI + 90;

    this.offscreenEl.style.opacity = '1';
    this.offscreenEl.style.transform = `translate3d(${ex.toFixed(1)}px, ${ey.toFixed(1)}px, 0) translate(-50%, -50%)`;
    this.arrowEl.style.transform = `rotate(${angleDeg.toFixed(1)}deg)`;
    this.distText.textContent = telegraphing ? `! ${Math.round(dist)} m` : `${Math.round(dist)} m`;
  }
}
