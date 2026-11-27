import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { createLightingRig, type LightingView } from "../../src/three/viewer/lighting-rig";

function makeScene() {
  return new THREE.Scene();
}

function baseView(overrides: Partial<LightingView> = {}): LightingView {
  return {
    ambient: { color: "#ffffff", intensity: 1 },
    directional: { color: "#ffffff", intensity: 1, position: [0, 1, 0] },
    ...overrides,
  };
}

describe("LightingRig incremental diff (applyView)", () => {
  it("same additional lights on consecutive applyView calls do not rebuild them", () => {
    const scene = makeScene();
    const rig = createLightingRig(scene, baseView());

    const addLights: LightingView["additional"] = [
      { kind: "point", color: "#ff0000", intensity: 1, position: [1, 2, 3] },
    ];

    // First application adds the point light.
    rig.applyView({ ...baseView(), additional: addLights });
    const pointLights = scene.children.filter(
      (c) => (c as THREE.PointLight).isPointLight,
    ) as THREE.PointLight[];
    expect(pointLights).toHaveLength(1);
    const originalLight = pointLights[0]!;

    // Spy dispose on the original light.
    const disposeOriginal = vi.spyOn(originalLight, "dispose");

    // Second call with the identical list.
    rig.applyView({ ...baseView(), additional: addLights });

    // The original light object must still be in the scene (not rebuilt).
    expect(scene.children).toContain(originalLight);
    expect(disposeOriginal).not.toHaveBeenCalled();
  });

  it("removing a light removes it from the scene and disposes it", () => {
    const scene = makeScene();
    const rig = createLightingRig(scene, baseView());

    rig.applyView({
      ...baseView(),
      additional: [{ kind: "point", color: "#ffffff", intensity: 1, position: [0, 1, 0] }],
    });
    const point = scene.children.find(
      (c) => (c as THREE.PointLight).isPointLight,
    ) as THREE.PointLight;
    expect(point).toBeDefined();
    const dispose = vi.spyOn(point, "dispose");

    // Remove the additional light.
    rig.applyView({ ...baseView(), additional: [] });
    expect(scene.children).not.toContain(point);
    expect(dispose).toHaveBeenCalledOnce();
  });

  it("changing the kind at the same slot rebuilds that slot only", () => {
    const scene = makeScene();
    const rig = createLightingRig(scene, baseView());

    rig.applyView({
      ...baseView(),
      additional: [{ kind: "point", color: "#ffffff", intensity: 1, position: [0, 1, 0] }],
    });
    const point = scene.children.find(
      (c) => (c as THREE.PointLight).isPointLight,
    ) as THREE.PointLight;
    expect(point).toBeDefined();
    const dispose = vi.spyOn(point, "dispose");

    // Replace point with spot at the same index.
    rig.applyView({
      ...baseView(),
      additional: [
        {
          kind: "spot",
          color: "#ffffff",
          intensity: 2,
          position: [0, 1, 0],
          angle: Math.PI / 4,
          penumbra: 0.1,
        },
      ],
    });

    // Old point disposed.
    expect(dispose).toHaveBeenCalledOnce();
    // New spot in scene.
    const spot = scene.children.find(
      (c) => (c as THREE.SpotLight).isSpotLight,
    );
    expect(spot).toBeDefined();
  });

  it("in-place property update: color and intensity are reflected without rebuild", () => {
    const scene = makeScene();
    const rig = createLightingRig(scene, baseView());

    rig.applyView({
      ...baseView(),
      additional: [{ kind: "point", color: "#ff0000", intensity: 1, position: [0, 0, 0] }],
    });
    const point = scene.children.find(
      (c) => (c as THREE.PointLight).isPointLight,
    ) as THREE.PointLight;
    const dispose = vi.spyOn(point, "dispose");

    rig.applyView({
      ...baseView(),
      additional: [{ kind: "point", color: "#0000ff", intensity: 5, position: [1, 2, 3] }],
    });

    expect(dispose).not.toHaveBeenCalled();
    // Same object, updated values.
    expect(point.intensity).toBe(5);
    expect(point.color.getHexString()).toBe("0000ff");
    expect(point.position.x).toBe(1);
  });
});
