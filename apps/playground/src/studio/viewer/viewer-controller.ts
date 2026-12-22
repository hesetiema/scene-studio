import * as THREE from "three";
import type { AnimationClipInfo, ThreeRuntime } from "@scenio/scene-editor/three";
import type { SceneEditorElement } from "@scenio/scene-editor/element";
import { LIGHTING_PRESETS, readPersistedView } from "./presets";
import type { ViewerState, ViewerStore } from "./viewer-state";

/** Turntable speed, expressed the way the SDK's `setAutoRotate` wants it. */
const TURNTABLE_DEGREES_PER_SECOND = 26;

export interface ViewerControllerOptions {
  store: ViewerStore;
  el: SceneEditorElement;
  getRuntime: () => ThreeRuntime | null;
}

/**
 * Translates Q2 presentation + Q4 playback state → engine calls.
 *
 * Q1 persisted document view properties (`background`, `grid`, `iblIntensity`,
 * `lights` preset) are owned directly by `<scene-editor>` (`el.setViewState()`),
 * so this controller only projects presentation overlays and never mirrors or
 * double-writes document view fields.
 */
export class ViewerController {
  readonly #store: ViewerStore;
  readonly #el: SceneEditorElement;
  readonly #getRuntime: () => ThreeRuntime | null;

  #unsubscribe: (() => void) | null = null;
  #skeleton: THREE.SkeletonHelper[] = [];
  #lightFollowActive = false;

  constructor(options: ViewerControllerOptions) {
    this.#store = options.store;
    this.#el = options.el;
    this.#getRuntime = options.getRuntime;
  }

  mount(): void {
    if (this.#unsubscribe) return;
    this.#unsubscribe = this.#store.subscribe((next, prev) => this.#handle(next, prev));
    this.#el.addEventListener("view-change", this.#onDocumentViewChange);
    this.#applyRenderSettings(this.#store.state);
  }

  destroy(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    this.#el.removeEventListener("view-change", this.#onDocumentViewChange);
    this.#stopLightFollow();
    this.#clearSkeleton();
  }

  /** Reset load-scoped Q2/Q4 fields after `loadDocument()` and re-apply active previews. */
  syncFromDocument(): void {
    const clips = this.animations;
    const first = clips[0];

    this.#store.resetOnDocumentLoad({
      // Fresh content, fresh baseline: explode always restarts at 0 on load.
      explode: 0,
      animation: first
        ? { clipId: first.id, playing: true, speed: this.#store.state.animation.speed }
        : { clipId: null, playing: false },
    });

    // New meshes need the current shading overlay, and the runtime reset
    // explode to 0 on the document swap — the store's choice re-applies.
    this.#getRuntime()?.setDisplayMode(this.#store.state.display);
    this.#getRuntime()?.setExplode(this.#store.state.explode);
    this.#applyRenderSettings(this.#store.state);
    // 强度的倍率与颜色覆盖是预览态，换文档后需要重新叠加到新文档的灯光上。
    this.#applyLightTuning(this.#store.state);

    this.#clearSkeleton();
    if (this.#store.state.skeleton) this.#applySkeleton(true);

    if (first) {
      const rt = this.#getRuntime();
      rt?.playAnimation(first.objectId, first.index);
    } else {
      this.#getRuntime()?.pauseAnimations();
    }
  }

  // -------------------------------------------------------------------------
  // Read surface for panels
  // -------------------------------------------------------------------------

  get animations(): AnimationClipInfo[] {
    return this.#getRuntime()?.animations ?? [];
  }

  get animationTime(): number {
    return this.#getRuntime()?.animationTime ?? 0;
  }

  get animationDuration(): number {
    return this.#getRuntime()?.animationDuration ?? 0;
  }

  /** Play an explicit clip (`${objectId}#${index}`) from the start. */
  playClip(clipId: string): void {
    const target = parseClipId(clipId);
    const rt = this.#getRuntime();
    if (!target || !rt) return;
    rt.setAnimationSpeed(this.#store.state.animation.speed);
    rt.playAnimation(target.objectId, target.index);
  }

  // -------------------------------------------------------------------------
  // update* (Q2/Q4 state → engine)
  // -------------------------------------------------------------------------

  readonly #onDocumentViewChange = (): void => {
    const state = this.#store.state;
    if (hasLightTuningOverride(state)) {
      this.#applyLightTuning(state);
    }
  };

  #handle(next: ViewerState, prev: ViewerState): void {
    // Shading + explode are SDK rigs (`setDisplayMode` / `setExplode`): the
    // controller only routes the state slice, same as tone mapping.
    if (next.display !== prev.display) {
      this.#getRuntime()?.setDisplayMode(next.display);
    }
    if (next.explode !== prev.explode) {
      this.#getRuntime()?.setExplode(next.explode);
    }
    if (next.skeleton !== prev.skeleton) this.#applySkeleton(next.skeleton);

    if (
      next.ambientScale !== prev.ambientScale ||
      next.directionalScale !== prev.directionalScale ||
      next.ambientColor !== prev.ambientColor ||
      next.directionalColor !== prev.directionalColor
    ) {
      this.#applyLightTuning(next);
    }

    if (next.followCamera !== prev.followCamera) this.#applyLightFollow(next.followCamera);

    if (next.exposure !== prev.exposure || next.toneMapping !== prev.toneMapping) {
      this.#applyRenderSettings(next);
    }

    if (
      next.shadowIntensity !== prev.shadowIntensity ||
      next.shadowSoftness !== prev.shadowSoftness
    ) {
      this.#applyShadow(next);
    }

    if (next.autoRotate !== prev.autoRotate) this.#applyTurntable(next.autoRotate);

    if (
      next.animation.clipId !== prev.animation.clipId ||
      next.animation.playing !== prev.animation.playing ||
      next.animation.speed !== prev.animation.speed
    ) {
      this.#applyAnimation(next, prev);
    }
  }

  #applyRenderSettings(state: ViewerState): void {
    this.#getRuntime()?.setToneMapping(state.toneMapping);
    this.#getRuntime()?.setExposure(state.exposure);
  }

  #applyShadow(state: ViewerState): void {
    const el = this.#el;
    if (state.shadowIntensity <= 0) {
      el.removeAttribute("shadow-intensity");
      el.removeAttribute("shadow-softness");
      return;
    }
    el.setAttribute("shadow-intensity", state.shadowIntensity.toFixed(2));
    el.setAttribute("shadow-softness", state.shadowSoftness.toFixed(2));
  }

  /**
   * 环境光/主光的强度倍率与颜色覆盖：基准值直接读 Q1 持久化文档的 `view.lights`，
   * 只写运行时视图（`rt.applyViewState`），不改文档、不标脏、不复合倍乘。
   */
  #applyLightTuning(state: ViewerState): void {
    const rt = this.#getRuntime();
    if (!rt) return;

    const baseLights = readPersistedView(this.#el)?.lights ?? LIGHTING_PRESETS.studio;
    rt.applyViewState({
      ...rt.getViewState(),
      lights: {
        ...baseLights,
        ambient: {
          color: state.ambientColor ?? baseLights.ambient.color,
          intensity: baseLights.ambient.intensity * state.ambientScale,
        },
        directional: {
          color: state.directionalColor ?? baseLights.directional.color,
          intensity: baseLights.directional.intensity * state.directionalScale,
          position: [...baseLights.directional.position],
        },
      },
    });
  }

  #applyLightFollow(active: boolean): void {
    if (active) {
      this.#startLightFollow();
      return;
    }
    this.#stopLightFollow();
    this.#applyLightTuning(this.#store.state);
  }

  /** 主光贴在相机位置上，方向指向观察目标 —— 相当于「头灯」。事件驱动，静止时不空转。 */
  #syncHeadlight(requestSyncRender: boolean): void {
    const rt = this.#getRuntime();
    if (!rt) return;
    const light = findDirectionalLight(rt.scene);
    if (!light || light.position.equals(rt.camera.position)) return;
    light.position.copy(rt.camera.position);
    const orbit = this.#el.getCameraTarget();
    if (orbit) {
      light.target.position.set(orbit[0], orbit[1], orbit[2]);
    }
    light.target.updateMatrixWorld();
    if (requestSyncRender) rt.render();
  }

  readonly #onLightFollowCamera = (): void => {
    this.#syncHeadlight(false);
  };

  #startLightFollow(): void {
    if (this.#lightFollowActive) return;
    this.#lightFollowActive = true;
    this.#el.addEventListener("camera-change", this.#onLightFollowCamera);
    this.#syncHeadlight(true);
  }

  #stopLightFollow(): void {
    if (!this.#lightFollowActive) return;
    this.#lightFollowActive = false;
    this.#el.removeEventListener("camera-change", this.#onLightFollowCamera);
  }

  #applyTurntable(active: boolean): void {
    this.#getRuntime()?.setAutoRotate({
      enabled: active,
      degreesPerSecond: TURNTABLE_DEGREES_PER_SECOND,
    });
  }

  #applyAnimation(next: ViewerState, prev: ViewerState): void {
    const rt = this.#getRuntime();
    if (!rt) return;

    if (next.animation.speed !== prev.animation.speed) {
      rt.setAnimationSpeed(next.animation.speed);
    }

    if (next.animation.clipId !== prev.animation.clipId) {
      if (!next.animation.clipId) {
        rt.pauseAnimations();
        return;
      }
      const target = parseClipId(next.animation.clipId);
      if (!target) return;
      rt.setAnimationSpeed(next.animation.speed);
      rt.playAnimation(target.objectId, target.index);
      return;
    }

    if (next.animation.playing !== prev.animation.playing) {
      if (!next.animation.playing) {
        rt.pauseAnimations();
        return;
      }
      if (rt.resumeAnimations()) return;
      const target = parseClipId(next.animation.clipId);
      if (target) rt.playAnimation(target.objectId, target.index);
    }
  }

  #applySkeleton(enabled: boolean): void {
    this.#clearSkeleton();
    const rt = this.#getRuntime();
    if (!rt || !enabled) {
      rt?.render();
      return;
    }

    let objects: readonly { id: string }[] = [];
    try {
      objects = this.#el.getDocument().objects;
    } catch {
      return;
    }

    for (const dto of objects) {
      const root = rt.getObjectById(dto.id);
      if (!root) continue;
      root.traverse((child) => {
        if ((child as THREE.SkinnedMesh).isSkinnedMesh !== true) return;
        const helper = new THREE.SkeletonHelper(child);
        helper.name = "skeleton-helper";
        rt.scene.add(helper);
        this.#skeleton.push(helper);
      });
    }
    rt.render();
  }

  #clearSkeleton(): void {
    for (const helper of this.#skeleton) {
      helper.parent?.remove(helper);
      helper.geometry.dispose();
      const materials = Array.isArray(helper.material) ? helper.material : [helper.material];
      for (const material of materials) material.dispose();
    }
    this.#skeleton = [];
  }
}

function hasLightTuningOverride(state: ViewerState): boolean {
  return (
    state.ambientScale !== 1 ||
    state.directionalScale !== 1 ||
    state.ambientColor !== null ||
    state.directionalColor !== null
  );
}

function findDirectionalLight(scene: THREE.Scene): THREE.DirectionalLight | null {
  for (const child of scene.children) {
    if ((child as THREE.DirectionalLight).isDirectionalLight) {
      return child as THREE.DirectionalLight;
    }
  }
  return null;
}

function parseClipId(clipId: string | null): { objectId: string; index: number } | null {
  if (!clipId) return null;
  const separator = clipId.lastIndexOf("#");
  if (separator < 0) return null;
  const objectId = clipId.slice(0, separator);
  const index = Number(clipId.slice(separator + 1));
  if (!objectId || !Number.isInteger(index) || index < 0) return null;
  return { objectId, index };
}
