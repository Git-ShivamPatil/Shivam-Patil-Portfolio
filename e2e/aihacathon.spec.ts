import { test, expect } from "@playwright/test";

/**
 * P29 — /projects/aihacathon, asserted by its OUTPUT.
 *
 * Same rule as labs.spec.ts: no test here asserts that the page loaded. Each
 * one drives a feature and asserts a result that only appears if the feature
 * worked: a race that ends with "0 oversold" next to the units granted, a drill
 * whose seven checks are listed as passed, a festival replay that reaches its
 * recorded total.
 *
 * The live backend is blocked on purpose. CI must not depend on another
 * server being up, and the offline path (the recorded race, the labelled
 * snapshot) is exactly the path a visitor sees when that server is down, so it
 * is the one most worth pinning. The live path is verified against the real
 * backend by hand and by the backend's own conformance suite.
 */

const BACKEND = /blinkut\.shivamsfolio\.com|localhost:8000|sslip\.io/;

test.describe("P29 — the flash-sale project page works without its backend", () => {
  test.beforeEach(async ({ page }) => {
    await page.route(BACKEND, (route) => route.abort());
  });

  test("the race replays a recorded run and shows nothing oversold", async ({ page }) => {
    await page.goto("/projects/aihacathon");
    await page.getByRole("button", { name: "Start the race" }).click();

    const result = page.locator(".ah-result");
    // The precondition: the page says it fell back, rather than silently
    // pretending a recording is live.
    await expect(result).toContainText("Replaying a race recorded", { timeout: 20_000 });

    const granted = result.locator(".ah-figures > div").filter({ hasText: "Units granted" });
    await expect(granted.locator("dd")).toContainText(/^\d+\s*of \d+/, { timeout: 20_000 });
    const [won, stock] = ((await granted.locator("dd").textContent()) ?? "").match(/\d+/g) ?? [];
    expect(Number(won)).toBe(Number(stock));

    for (const label of ["Oversold, counted by this page", "Oversold, by the server’s audit"]) {
      await expect(
        result.locator(".ah-figures > div").filter({ hasText: label }).locator("dd"),
      ).toHaveText(/^0/);
    }
  });

  test("the order journey shows a recorded order's steps across services", async ({ page }) => {
    await page.goto("/projects/aihacathon");
    await page.getByRole("button", { name: "Show a recorded order" }).click();
    const steps = page.locator(".ah-timeline li");
    await expect(steps.first()).toContainText("units reserved", { timeout: 20_000 });
    await expect(page.locator(".ah-timeline")).toContainText("signed webhook received");
    await expect(page.locator(".ah-timeline")).toContainText("units sold");
  });

  test("every drill lists seven checks, all passed", async ({ page }) => {
    await page.goto("/projects/aihacathon");
    const tabs = page.getByRole("tab");
    await expect(tabs).toHaveCount(4, { timeout: 20_000 });
    for (let i = 0; i < 4; i += 1) {
      await tabs.nth(i).click();
      await expect(page.locator(".ah-drill-foot")).toContainText("7 of 7 checks passed");
      await expect(page.locator(".ah-checks li[data-passed]")).toHaveCount(7);
    }
  });

  test("the festival replay reaches the recorded total", async ({ page }) => {
    await page.goto("/projects/aihacathon");
    const festival = page.locator(".ah-festival");
    await festival.scrollIntoViewIfNeeded();
    // The data loads when the section is in view, and the map starts at the
    // final frame: the recorded total is the result.
    await expect(festival.locator("circle")).toHaveCount(500, { timeout: 20_000 });
    await expect(festival).toContainText("44,740");
    await expect(festival).toContainText("of 50,000");
  });

  test("the health panel says it is offline instead of showing blanks", async ({ page }) => {
    await page.goto("/projects/aihacathon");
    const health = page.locator(".ah-health");
    await health.scrollIntoViewIfNeeded();
    await expect(health).toContainText("unreachable right now", { timeout: 20_000 });
    await expect(health.locator(".ah-figures > div").first().locator("dd")).toHaveText(/^0/);
  });
});
