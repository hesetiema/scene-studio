import type { MaterialVariantSet } from "./material-variants";

interface Disposable {
  dispose(): void;
}

function isDisposable(value: unknown): value is Disposable {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { dispose?: unknown }).dispose === "function"
  );
}

function collectMaterialTextures(material: unknown, textures: Set<Disposable>): void {
  if (typeof material !== "object" || material === null) return;
  for (const value of Object.values(material as Record<string, unknown>)) {
    if (
      typeof value === "object" &&
      value !== null &&
      (value as { isTexture?: unknown }).isTexture === true &&
      isDisposable(value)
    ) {
      textures.add(value);
    }
  }
}

function collectMaterials(
  materialOrList: unknown,
  materials: Set<Disposable>,
  textures: Set<Disposable>,
): void {
  if (!materialOrList) return;
  const list = Array.isArray(materialOrList) ? materialOrList : [materialOrList];
  for (const material of list) {
    collectMaterialTextures(material, textures);
    if (isDisposable(material)) materials.add(material);
  }
}

/**
 * Recursively release GPU geometries, materials, and textures owned by a
 * loaded asset scene graph (plus any parsed material-variant slots).
 */
export function disposeAssetScene(root: unknown, variants?: MaterialVariantSet): void {
  if (typeof root !== "object" || root === null) return;

  if (typeof (root as { dispose?: unknown }).dispose === "function") {
    (root as Disposable).dispose();
  }

  const geometries = new Set<Disposable>();
  const materials = new Set<Disposable>();
  const textures = new Set<Disposable>();
  const visited = new Set<unknown>();

  const visit = (node: unknown): void => {
    if (typeof node !== "object" || node === null || visited.has(node)) return;
    visited.add(node);
    const record = node as {
      geometry?: unknown;
      material?: unknown;
      children?: unknown;
    };
    if (isDisposable(record.geometry)) geometries.add(record.geometry);
    collectMaterials(record.material, materials, textures);
    if (Array.isArray(record.children)) {
      for (const child of record.children) visit(child);
    }
  };

  if (typeof (root as { traverse?: unknown }).traverse === "function") {
    (root as { traverse: (fn: (node: unknown) => void) => void }).traverse(visit);
  } else {
    visit(root);
  }

  if (variants) {
    for (const table of variants.tables.values()) {
      collectMaterials(table.base, materials, textures);
      for (const mat of table.byName.values()) {
        collectMaterials(mat, materials, textures);
      }
    }
  }

  for (const texture of textures) texture.dispose();
  for (const material of materials) material.dispose();
  for (const geometry of geometries) geometry.dispose();
}
