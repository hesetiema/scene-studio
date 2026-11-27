import * as THREE from "three";
import { describe, expect, it } from "vitest";

import { createDefaultViewState } from "../../src/core/document/default-view";
import { createContactShadowRig } from "../../src/three/viewer/contact-shadow";
import { createEnvironmentRig } from "../../src/three/viewer/environment-rig";

/**
 * The two rigs degrade *silently* by design (they skip the capability and draw
 * something), so the only way a host learns why is these callbacks. A stub
 * renderer — an object with no `isWebGLRenderer` — is exactly the "no GPU"
 * case: it must report, and report once.
 */
describe("environment rig — skipped IBL", () => {
  it("reports the reason once, when there is no WebGL context", () => {
    const reasons: string[] = [];
    const rig = createEnvironmentRig(new THREE.Scene(), createDefaultViewState().environment, {
      renderer: {},
      onIblUnavailable: (reason) => reasons.push(reason),
    });

    expect(reasons).toHaveLength(1);
    expect(reasons[0]).toContain("PMREM");

    // Every later attempt hits the same wall; the host must not be re-notified.
    rig.setPreset("neutral");
    rig.setIblIntensity(0.5);
    expect(reasons).toHaveLength(1);

    rig.dispose();
  });

  it("does not require a listener", () => {
    const rig = createEnvironmentRig(new THREE.Scene(), createDefaultViewState().environment, {
      renderer: {},
    });
    expect(() => rig.setPreset("room")).not.toThrow();
    rig.dispose();
  });
});

describe("contact shadow rig — skipped shadow", () => {
  it("reports only when a document asks for a shadow, once", () => {
    const reasons: string[] = [];
    const rig = createContactShadowRig({
      scene: new THREE.Scene(),
      renderer: {},
      onUnavailable: (reason) => reasons.push(reason),
    });
    const bounds = new THREE.Box3(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 1, 1));

    // No request, no report: a viewer that never enables the shadow stays quiet.
    rig.applyView(undefined, bounds);
    expect(reasons).toHaveLength(0);
    rig.applyView({ enabled: false }, bounds);
    expect(reasons).toHaveLength(0);

    rig.applyView({ enabled: true }, bounds);
    expect(reasons).toHaveLength(1);
    expect(reasons[0]).toContain("contact shadow");

    rig.applyView({ enabled: true, softness: 0.2 }, bounds);
    expect(reasons).toHaveLength(1);

    rig.dispose();
  });
});
