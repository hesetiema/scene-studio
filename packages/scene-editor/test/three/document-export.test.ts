import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { createDocumentGroup } from "../../src/three/document-export";
import { createObjectStore } from "../../src/three/viewer/object-store";
import { sceneDocument, sceneObject } from "../support/documents";

describe("createDocumentGroup", () => {
  it("preserves parent-child hierarchy without duplicating child document objects", async () => {
    const scene = new THREE.Scene();
    const store = createObjectStore({
      scene,
      assetCache: null,
      onAssetError: () => {},
    });

    const doc = sceneDocument({
      sceneId: "hierarchy-scene",
      objects: [
        sceneObject({
          id: "parent-group",
          type: "group",
          name: "Parent",
          position: [1, 0, 0],
        }),
        sceneObject({
          id: "child-box",
          type: "primitive",
          name: "ChildBox",
          parentId: "parent-group",
          geometry: { kind: "box" },
          position: [0, 2, 0],
        }),
        sceneObject({
          id: "grandchild-sphere",
          type: "primitive",
          name: "GrandChild",
          parentId: "child-box",
          geometry: { kind: "sphere" },
          position: [0, 0, 3],
        }),
      ],
    });

    await store.load(doc);

    // Simulate runtime-only preview offsets (e.g. explode) that must NOT leak into export.
    store.applyTransform("parent-group", {
      position: [10, 10, 10],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
    });
    store.applyTransform("child-box", {
      position: [0, 20, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
    });

    const exported = createDocumentGroup(doc, { getObjectById: (id) => store.get(id) });

    // Only the root document object sits directly under the exported group.
    expect(exported.children).toHaveLength(1);
    const parentClone = exported.children[0]!;
    expect(parentClone.name).toBe("Parent");
    expect(parentClone.position.toArray()).toEqual([1, 0, 0]);

    // Child is nested once under parent, not duplicated at the root.
    expect(parentClone.children).toHaveLength(1);
    const childClone = parentClone.children[0]!;
    expect(childClone.name).toBe("ChildBox");
    expect(childClone.position.toArray()).toEqual([0, 2, 0]);

    expect(childClone.children).toHaveLength(1);
    const grandChildClone = childClone.children[0]!;
    expect(grandChildClone.name).toBe("GrandChild");
    expect(grandChildClone.position.toArray()).toEqual([0, 0, 3]);
  });

  it("keeps internal non-document sub-meshes while still avoiding document-child duplication", () => {
    const parent = new THREE.Group();
    parent.name = "asset-parent";
    const internalMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial(),
    );
    internalMesh.name = "internal-part";
    parent.add(internalMesh);

    const docChild = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial(),
    );
    docChild.name = "doc-child";
    parent.add(docChild);

    const doc = sceneDocument({
      objects: [
        sceneObject({ id: "p", name: "asset-parent" }),
        sceneObject({ id: "c", name: "doc-child", parentId: "p", position: [3, 0, 0] }),
      ],
    });

    const map = new Map<string, THREE.Object3D>([
      ["p", parent],
      ["c", docChild],
    ]);
    const exported = createDocumentGroup(doc, { getObjectById: (id) => map.get(id) });

    expect(exported.children).toHaveLength(1);
    const parentClone = exported.children[0]!;
    // Contains internal-part + doc-child (once each).
    expect(parentClone.children.map((c) => c.name)).toEqual(["internal-part", "doc-child"]);
  });

  it("promotes orphans when a parent is missing from the source", () => {
    const child = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    child.name = "orphan";
    const doc = sceneDocument({
      objects: [sceneObject({ id: "c", name: "orphan", parentId: "missing" })],
    });
    const exported = createDocumentGroup(doc, {
      getObjectById: (id) => (id === "c" ? child : undefined),
    });
    expect(exported.children).toHaveLength(1);
    expect(exported.children[0]!.name).toBe("orphan");
  });

  it("restores pre-display-mode materials when getOriginalMaterial is supplied", () => {
    const originalMat = new THREE.MeshStandardMaterial({ color: 0xff0000 });
    const overrideMat = new THREE.MeshStandardMaterial({ wireframe: true });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), overrideMat);
    mesh.name = "styled-box";

    const doc = sceneDocument({
      objects: [sceneObject({ id: "b", name: "styled-box" })],
    });

    const exported = createDocumentGroup(doc, {
      getObjectById: (id) => (id === "b" ? mesh : undefined),
      getOriginalMaterial: (m) => (m === mesh ? originalMat : undefined),
    });

    const clonedMesh = exported.children[0] as THREE.Mesh;
    expect(clonedMesh.material).toBe(originalMat);
    // Live mesh keeps its preview override untouched (no viewport flicker).
    expect(mesh.material).toBe(overrideMat);
  });
});
