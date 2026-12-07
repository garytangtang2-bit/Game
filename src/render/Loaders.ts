import type { WebGLRenderer } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

/**
 * 全遊戲共用一個 KTX2Loader（每個實例各自開一組 Basis 轉碼 worker，
 * 開多個會出現 "Multiple active KTX2 loaders" 警告並浪費記憶體）。
 * 載入完成後由 Game.init 呼叫 disposeLoaders 關掉 worker。
 */
let ktx2: KTX2Loader | null = null;
let gltf: GLTFLoader | null = null;

export function getKtx2Loader(renderer: WebGLRenderer): KTX2Loader {
  ktx2 ??= new KTX2Loader().setTranscoderPath('./basis/').detectSupport(renderer);
  return ktx2;
}

export function getGltfLoader(renderer: WebGLRenderer): GLTFLoader {
  gltf ??= new GLTFLoader().setKTX2Loader(getKtx2Loader(renderer)).setMeshoptDecoder(MeshoptDecoder);
  return gltf;
}

export function disposeLoaders(): void {
  ktx2?.dispose();
  ktx2 = null;
  gltf = null;
}
