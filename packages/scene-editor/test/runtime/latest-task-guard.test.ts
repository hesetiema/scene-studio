import { describe, expect, it } from "vitest";
import { LatestTaskGuard } from "../../src/runtime/latest-task-guard";

describe("LatestTaskGuard", () => {
  it("invalidates previous leases and aborts their signal when a newer task begins", () => {
    const guard = new LatestTaskGuard();

    const first = guard.begin();
    expect(first.isCurrent()).toBe(true);
    expect(first.signal?.aborted).toBe(false);

    const second = guard.begin();
    expect(first.isCurrent()).toBe(false);
    expect(first.signal?.aborted).toBe(true);
    expect(second.isCurrent()).toBe(true);
    expect(second.signal?.aborted).toBe(false);
    expect(second.token).toBeGreaterThan(first.token);
  });

  it("cancels in-flight work without permanently disposing the guard", () => {
    const guard = new LatestTaskGuard();
    const first = guard.begin();
    guard.cancel();

    expect(first.isCurrent()).toBe(false);
    expect(first.signal?.aborted).toBe(true);
    expect(guard.disposed).toBe(false);

    const next = guard.begin();
    expect(next.isCurrent()).toBe(true);
  });

  it("permanently invalidates current and future leases on dispose()", () => {
    const guard = new LatestTaskGuard();
    const active = guard.begin();

    guard.dispose();
    guard.dispose(); // idempotent

    expect(guard.disposed).toBe(true);
    expect(active.isCurrent()).toBe(false);
    expect(active.signal?.aborted).toBe(true);

    const late = guard.begin();
    expect(late.isCurrent()).toBe(false);
  });
});
