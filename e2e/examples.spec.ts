import { expect, test } from "@playwright/test";

/**
 * `examples.html` is the page a stranger lands on: it must prove the document
 * model without `public/data/` (gitignored customer geometry). That makes it the
 * only page whose failure mode is "blank canvas on a fresh clone", so it gets a
 * smoke test that runs no asset downloads at all.
 *
 * Timeout is generous because the dev server compiles the three.js graph on the
 * first request of a cold run (~25s on this host).
 */
test.describe.configure({ timeout: 120_000 });

const status = (page: import("@playwright/test").Page) => page.locator("#status");
const docSummary = (page: import("@playwright/test").Page) => page.locator("#doc-summary");

test.describe("examples page", () => {
  test("loads the primitive gallery with no external assets", async ({ page }) => {
    await page.goto("/examples.html");

    await expect(status(page)).toContainText(/backend=(webgl|webgpu|unknown)/);
    await expect(status(page)).toContainText("revision=1");
    await expect(docSummary(page)).toContainText("8 个对象");

    // The runtime is connected and drawing: a blank canvas would still have a
    // WebGL context, so assert the element published a document instead of
    // pixels (`e2e/visual` owns pixels).
    const objects = await page.evaluate(() => {
      const el = document.querySelector("scene-editor") as unknown as {
        getDocument: () => { objects: unknown[] };
      };
      return el.getDocument().objects.length;
    });
    expect(objects).toBe(8);
  });

  test("onFrame drives the custom node, then parks with the demo", async ({ page }) => {
    await page.goto("/examples.html");
    await expect(status(page)).toContainText(/backend=/);

    const frames = async (): Promise<number> => {
      const text = (await status(page).textContent()) ?? "";
      return Number(/frames=(\d+)/.exec(text)?.[1] ?? 0);
    };

    await page.locator('#tabs button[data-demo-id="custom"]').click();
    await expect(docSummary(page)).toContainText("2 个对象");
    await expect(status(page)).toContainText(/frames=[1-9]/);

    // Back to a static demo: the runtime no longer has a subscriber, so the last
    // unsubscribe parked the loop. The counter must stay at 0 — that is the
    // on-demand contract, not a cosmetic detail.
    await page.locator('#tabs button[data-demo-id="primitives"]').click();
    await expect(docSummary(page)).toContainText("8 个对象");
    await expect(status(page)).toContainText("frames=0");
    await page.waitForTimeout(1200);
    expect(await frames()).toBe(0);
  });

  test("cloneObject duplicates the selected subtree as one undo step", async ({ page }) => {
    await page.goto("/examples.html");
    await expect(status(page)).toContainText(/backend=/);

    await page.locator('#tabs button[data-demo-id="hierarchy"]').click();
    await expect(docSummary(page)).toContainText("6 个对象");

    // Selection comes from the canvas in real life; a click needs a raycast
    // coordinate, so drive the public API instead.
    await page.evaluate(() => {
      const el = document.querySelector("scene-editor") as unknown as {
        selectObject: (id: string) => void;
      };
      el.selectObject("rotor");
    });
    await expect(page.locator("#clone")).toBeEnabled();
    await page.locator("#clone").click();

    // Rotor + hub + two blades + tip = 5 objects copied, one undo step.
    await expect(docSummary(page)).toContainText("11 个对象");
    await expect(page.locator("#log")).toContainText("cloneObject(rotor)");

    await page.locator("#undo").click();
    await expect(docSummary(page)).toContainText("6 个对象");
  });
});
