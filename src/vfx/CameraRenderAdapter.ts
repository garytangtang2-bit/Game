import type { Camera, Scene } from 'three';
import type { VfxHandle } from './types';

/** 部分 00gamedevs 特效（例如 fire-god-sword）自帶 render()：每格先用鏡頭更新面向鏡頭嘅火焰片，再自己 renderer.render() */
interface SelfRenderingHandle extends VfxHandle {
  render(renderer: { render(scene: Scene | null, camera: Camera): void }, scene: Scene | null, camera: Camera): void;
}

function hasOwnRender(h: VfxHandle): h is SelfRenderingHandle {
  return typeof (h as Partial<SelfRenderingHandle>).render === 'function';
}

/** 吞掉特效自帶 render() 尾段嘅 renderer.render()：遊戲由自己嘅後處理管線統一渲染 */
const NOOP_RENDERER = { render(): void {} };

/**
 * 將自帶 render() 嘅特效轉成 VfxManager 認得嘅 setCamera()：
 * VfxManager 每格會餵鏡頭，我哋借 render() 入面嘅鏡頭同步邏輯更新火焰片朝向，但唔畀佢自己畫一次畫面。
 */
export function withCameraRender(handle: VfxHandle): VfxHandle {
  if (!hasOwnRender(handle) || handle.setCamera) return handle;
  const self = handle;
  self.setCamera = (camera: Camera): void => {
    self.render(NOOP_RENDERER, null, camera);
  };
  return self;
}
