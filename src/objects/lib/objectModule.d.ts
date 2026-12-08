import type { Group, Material } from 'three';

/** 00GameDevs 物件模組共用三色調色盤（只接受 #RRGGBB） */
export interface LibraryPalette {
  primary?: string;
  secondary?: string;
  accent?: string;
}

/** 00GameDevs `createGameObject()` 回傳的物件控制柄 */
export interface LibraryObjectAsset {
  readonly group: Group;
  readonly materials: readonly Material[];
  readonly stats: { readonly triangles: number };
  setOptions(values: LibraryPalette): void;
  update(dt: number): void;
  reset(): void;
  dispose(): void;
}

export type LibraryObjectFactory = (options?: LibraryPalette) => LibraryObjectAsset;
