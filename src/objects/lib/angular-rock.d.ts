import type { MeshStandardMaterial } from 'three';
import type { LibraryObjectFactory } from './objectModule';

export interface WatercolorMaterialOptions {
  color?: string;
  vertexColors?: boolean;
  wash?: number;
  paper?: number;
  pigment?: number;
}

export declare const defaultOptions: { readonly primary: string; readonly secondary: string; readonly accent: string };
export declare function createWatercolorMaterial(options?: WatercolorMaterialOptions): MeshStandardMaterial;
declare const createGameObject: LibraryObjectFactory;
export { createGameObject };
export default createGameObject;
