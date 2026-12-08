import type * as THREE from 'three';
import type { ShaderMaterial } from 'three';
import type { LibraryObjectFactory } from './objectModule';

export declare const defaultOptions: { readonly primary: string; readonly secondary: string; readonly accent: string };
export declare function createVegetationMaterial(
  T: typeof THREE,
  colors: readonly [string, string, string],
  plain?: boolean,
): ShaderMaterial;
declare const createGameObject: LibraryObjectFactory;
export { createGameObject };
export default createGameObject;
