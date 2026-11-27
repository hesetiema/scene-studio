import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { disposeAssetScene } from "../../src/assets/asset-dispose";
import { createGltfAssetLoader } from "../../src/assets/gltf-asset-loader";
import { createResolverAssetLoader } from "../../src/assets/resolver-asset-loader";
import { AssetCache } from "../../src/assets/asset-cache";
import type { MaterialVariantSet } from "../../src/assets/material-variants";

describe("disposeAssetScene", () => {
  it("disposes geometries, materials, textures, and variant materials once each", () => {
    const sharedGeo = new THREE.BoxGeometry(1, 1, 1);
    const mapTex = new THREE.Texture();
    const normalTex = new THREE.Texture();
    const variantTex = new THREE.Texture();

    const matA = new THREE.MeshStandardMaterial({ map: mapTex, normalMap: normalTex });
    const matB = new THREE.MeshStandardMaterial({ map: mapTex });
    const variantMat = new THREE.MeshStandardMaterial({ map: variantTex });

    const mesh1 = new THREE.Mesh(sharedGeo, matA);
    const mesh2 = new THREE.Mesh(sharedGeo, [matA, matB]);
    const root = new THREE.Group();
    root.add(mesh1, mesh2);

    const variants: MaterialVariantSet = {
      names: ["Alt"],
      tables: new Map([["0:0", { base: matA, byName: new Map([["Alt", variantMat]]) }]]),
    };

    const geoDispose = vi.spyOn(sharedGeo, "dispose");
    const matADispose = vi.spyOn(matA, "dispose");
    const matBDispose = vi.spyOn(matB, "dispose");
    const variantMatDispose = vi.spyOn(variantMat, "dispose");
    const mapDispose = vi.spyOn(mapTex, "dispose");
    const normalDispose = vi.spyOn(normalTex, "dispose");
    const variantTexDispose = vi.spyOn(variantTex, "dispose");

    disposeAssetScene(root, variants);

    expect(geoDispose).toHaveBeenCalledTimes(1);
    expect(matADispose).toHaveBeenCalledTimes(1);
    expect(matBDispose).toHaveBeenCalledTimes(1);
    expect(variantMatDispose).toHaveBeenCalledTimes(1);
    expect(mapDispose).toHaveBeenCalledTimes(1);
    expect(normalDispose).toHaveBeenCalledTimes(1);
    expect(variantTexDispose).toHaveBeenCalledTimes(1);
  });

  it("releases glTF GPU resources when AssetCache drops the last reference", async () => {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const tex = new THREE.Texture();
    const mat = new THREE.MeshStandardMaterial({ map: tex });
    const mesh = new THREE.Mesh(geo, mat);
    const root = new THREE.Group();
    root.add(mesh);

    const geoDispose = vi.spyOn(geo, "dispose");
    const matDispose = vi.spyOn(mat, "dispose");
    const texDispose = vi.spyOn(tex, "dispose");

    const load = createGltfAssetLoader({
      resolveUrl: () => "/assets/box.glb",
      gltfLoader: {
        loadAsync: async () => ({ scene: root }),
      },
    });
    const cache = new AssetCache(load);
    await cache.retain("box");
    await cache.retain("box");

    cache.release("box");
    expect(geoDispose).not.toHaveBeenCalled();

    cache.release("box");
    expect(texDispose).toHaveBeenCalledTimes(1);
    expect(matDispose).toHaveBeenCalledTimes(1);
    expect(geoDispose).toHaveBeenCalledTimes(1);
  });

  it("releases resolver-loaded asset resources on dispose", async () => {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshStandardMaterial();
    const root = new THREE.Group();
    root.add(new THREE.Mesh(geo, mat));

    const geoDispose = vi.spyOn(geo, "dispose");
    const matDispose = vi.spyOn(mat, "dispose");

    const load = createResolverAssetLoader({
      resolver: { resolve: async () => "/assets/box.glb" },
      gltfLoader: { loadAsync: async () => ({ scene: root }) },
    });
    const asset = await load("box");
    asset.dispose?.();

    expect(geoDispose).toHaveBeenCalledTimes(1);
    expect(matDispose).toHaveBeenCalledTimes(1);
  });
});
