import type * as THREE from "three";

export interface ModelMetadata {
  vertexCount: number;
  triangleCount: number;
  meshCount: number;
  boundingBox: {
    min: [number, number, number];
    max: [number, number, number];
    size: [number, number, number];
  };
}

/**
 * Compute mesh/vertex/triangle counts and world-space AABB for an Object3D
 * without a static runtime `three` import (safe for the headless `.` entry).
 */
export function inspectModel(object: THREE.Object3D): ModelMetadata {
  let vertexCount = 0;
  let triangleCount = 0;
  let meshCount = 0;

  object.updateMatrixWorld?.(true);

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  object.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      meshCount++;
      const mesh = child as THREE.Mesh;
      const geom = mesh.geometry;
      if (geom) {
        if (geom.index) {
          triangleCount += geom.index.count / 3;
        } else if (geom.attributes.position) {
          triangleCount += geom.attributes.position.count / 3;
        }
        if (geom.attributes.position) {
          vertexCount += geom.attributes.position.count;
        }
        if (!geom.boundingBox) geom.computeBoundingBox();
        const bb = geom.boundingBox;
        const m = mesh.matrixWorld?.elements;
        if (bb && m && m.length === 16) {
          const xs = [bb.min.x, bb.max.x];
          const ys = [bb.min.y, bb.max.y];
          const zs = [bb.min.z, bb.max.z];
          for (const x of xs) {
            for (const y of ys) {
              for (const z of zs) {
                const wx = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
                const wy = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
                const wz = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!;
                if (wx < minX) minX = wx;
                if (wy < minY) minY = wy;
                if (wz < minZ) minZ = wz;
                if (wx > maxX) maxX = wx;
                if (wy > maxY) maxY = wy;
                if (wz > maxZ) maxZ = wz;
              }
            }
          }
        }
      }
    }
  });

  const hasBounds = Number.isFinite(minX);
  const bMin: [number, number, number] = hasBounds ? [minX, minY, minZ] : [Infinity, Infinity, Infinity];
  const bMax: [number, number, number] = hasBounds ? [maxX, maxY, maxZ] : [-Infinity, -Infinity, -Infinity];
  const size: [number, number, number] = hasBounds
    ? [maxX - minX, maxY - minY, maxZ - minZ]
    : [0, 0, 0];

  return {
    vertexCount,
    triangleCount: Math.round(triangleCount),
    meshCount,
    boundingBox: {
      min: bMin,
      max: bMax,
      size,
    },
  };
}

/**
 * Center an asset on X/Z, rest it on ground Y = 0, rescale dimensions outside
 * `[0.2, 10]` world units to `targetSize`, and wrap it in an identity `Group`
 * so document transforms applied to the root never overwrite normalization.
 *
 * Note: wrapping adds one identity parent `Group` around the loaded scene root.
 */
export async function normalizeAssetRoot(
  rootObject: THREE.Object3D,
  targetSize = 2.5,
): Promise<THREE.Group> {
  const THREE = await import("three");
  const rawBox = new THREE.Box3().setFromObject(rootObject);
  if (!rawBox.isEmpty()) {
    const rawSize = rawBox.getSize(new THREE.Vector3());
    const maxDim = Math.max(rawSize.x, rawSize.y, rawSize.z);
    if (maxDim > 10 || (maxDim > 0 && maxDim < 0.2)) {
      rootObject.scale.multiplyScalar(targetSize / maxDim);
    }
    rootObject.updateMatrixWorld(true);

    const alignedBox = new THREE.Box3().setFromObject(rootObject);
    rootObject.position.x -= (alignedBox.min.x + alignedBox.max.x) / 2;
    rootObject.position.y -= alignedBox.min.y;
    rootObject.position.z -= (alignedBox.min.z + alignedBox.max.z) / 2;
    rootObject.updateMatrixWorld(true);
  }

  const normalized = new THREE.Group();
  normalized.name = rootObject.name;
  normalized.add(rootObject);
  return normalized;
}
