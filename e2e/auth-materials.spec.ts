import { expect, test, type Page } from "@playwright/test";

// Sample the rendered paper away from the curled corner. An unresolved CSS
// mask can leave a fully sized, visible element with no painted pixels.
async function expectPinkPaper(page: Page, x: number, y: number) {
  const crop = await page.screenshot({
    clip: { x: Math.round(x) - 3, y: Math.round(y) - 3, width: 6, height: 6 },
    scale: "css"
  });
  const tint = await page.evaluate(async src => {
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(image, 0, 0);
    const { data } = ctx.getImageData(0, 0, 6, 6);
    let total = 0;
    for (let i = 0; i < data.length; i += 4) total += data[i] - data[i + 1];
    return total / 36;
  }, "data:image/png;base64," + crop.toString("base64"));
  expect(tint).toBeGreaterThan(9);
}

for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
  test(`auth paper keeps its anchors through reversals and reduced motion at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const requests: string[] = [];
    page.on("request", request => {
      const path = new URL(request.url()).pathname;
      if (path.startsWith("/api/")) requests.push(path);
    });
    await page.goto("/date-companion");
    const paper = page.getByRole("form", { name: "欢迎回来" });
    await expect(paper).toBeVisible();
    const stack = page.locator("[data-mode]");
    await stack.evaluate(async node => {
      await Promise.all(node.getAnimations({ subtree: true }).map(animation => animation.finished));
    });
    await page.getByLabel("邮箱").fill("motion@example.test");
    const trace = await stack.evaluate(async node => {
      const toggle = node.querySelector<HTMLButtonElement>("button[type=button]")!;
      const anchors = [document.querySelector("header span span")!, ...node.querySelectorAll(
        "[data-auth-layer],input[name=email],input[name=password]"
      )];
      const measure = () => anchors.flatMap(anchor => {
        const rect = anchor.getBoundingClientRect();
        return [rect.left, rect.top];
      });
      const start = measure();
      const heights: number[] = [];
      const titles = [...node.querySelectorAll("h1 span")];
      const visibleTitles: number[] = [];
      const form = node.querySelector("form")!;
      let maxDrift = 0;
      const sample = () => {
        maxDrift = Math.max(maxDrift, ...measure().map((point, i) => Math.abs(point - start[i])));
        heights.push(form.getBoundingClientRect().height);
        visibleTitles.push(titles.filter(title => Number(getComputedStyle(title).opacity) > 0).length);
      };
      sample();
      toggle.click();
      for (let i = 0; i < 3; i++) {
        await new Promise(requestAnimationFrame);
        sample();
      }
      toggle.click();
      await new Promise(requestAnimationFrame);
      sample();
      await Promise.all(node.getAnimations({ subtree: true }).map(animation => animation.finished));
      sample();
      return { heights, maxDrift, count: anchors.length, visibleTitles };
    });
    expect(trace.count).toBe(8);
    expect(Math.max(...trace.visibleTitles)).toBe(1);
    expect(trace.maxDrift).toBeLessThan(0.5);
    expect(Math.max(...trace.heights)).toBeGreaterThan(trace.heights[0]);
    expect(trace.heights.at(-1)).toBeCloseTo(trace.heights[0], 1);
    await page.getByRole("button", { name: "注册", exact: true }).click();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect.poll(() => stack.evaluate(node => node.getAnimations({ subtree: true }).length)).toBe(0);
    await expect(page.getByLabel("邀请码")).toBeVisible();
    await expect(page.getByRole("heading", { name: "创建账号" })).toBeVisible();
    await expect(stack.locator('h1 [aria-hidden="false"]')).toHaveCSS("opacity", "1");
    await expect(stack.locator('h1 [aria-hidden="true"]')).toHaveCSS("opacity", "0");
    await page.getByRole("button", { name: "登录", exact: true }).click();
    await expect(page.getByLabel("邮箱")).toHaveValue("motion@example.test");
    await expect(page.getByLabel("邀请码")).toBeDisabled();
    await expect(page.getByLabel("昵称（可选）")).toBeHidden();
    await expect(page.getByRole("heading", { name: "欢迎回来" })).toBeVisible();
    await expect(stack.locator('h1 [aria-hidden="false"]')).toHaveCSS("opacity", "1");
    await expect(stack.locator('h1 [aria-hidden="true"]')).toHaveCSS("opacity", "0");
    expect(await stack.evaluate(node => node.getAnimations({ subtree: true }).length)).toBe(0);
    expect(requests).toEqual(["/api/auth/me"]);
  });
}

for (const width of [1440, 390]) {
  test(`handoff waits for the real identity and releases all four links at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const posts: string[] = [];
    await page.route("**/home/letter-edge.svg", route => route.abort());
    page.on("request", request => {
      if (request.method() === "POST") posts.push(new URL(request.url()).pathname);
    });
    await page.goto("/date-companion");
    await page.getByRole("button", { name: "注册", exact: true }).click();
    await page.getByLabel("邮箱").fill(`spread-${width}-${Date.now()}@example.test`);
    await page.getByLabel("密码").fill("fixture-" + Date.now());
    await page.getByLabel("邀请码").fill(process.env.DATE_COMPANION_E2E_INVITE_CODE ?? "date-e2e");
    const stack = page.locator("[data-mode]");
    const origin = await stack.evaluate(async node => {
      await Promise.all(node.getAnimations({ subtree: true }).map(a => a.finished));
      return [...node.querySelectorAll("[data-auth-layer]")].flatMap(part => {
        const { left, top, width, height } = part.getBoundingClientRect();
        return [left, top, width, height];
      });
    });
    let release!: () => void;
    const ready = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/api/auth/me", async route => {
      await ready;
      await route.continue();
    }, { times: 1 });
    await page.getByRole("button", { name: "注册并进入" }).click();
    const hold = page.locator("[data-auth-hold][inert][aria-hidden=true]");
    try {
      await expect(hold).toBeVisible();
      await expect(page.locator("form, input, [data-product], [data-continue], header button")).toHaveCount(0);
      const waiting = await hold.evaluate(node => [...node.querySelectorAll("[data-auth-layer]")].flatMap(part => {
        const { left, top, width, height } = part.getBoundingClientRect();
        return [left, top, width, height];
      }));
      expect(origin).toHaveLength(20);
      expect(waiting).toHaveLength(20);
      expect(Math.max(...origin.map((x, i) => Math.abs(x - waiting[i])))).toBeLessThan(.1);
      const paper = (await hold.locator("[data-auth-layer=paper]").boundingBox())!;
      await expectPinkPaper(page, paper.x + paper.width * .06, paper.y - paper.width * .055);
    } finally {
      release();
    }
    await page.locator("html[data-auth-flight] [data-product][inert]").first().waitFor();
    if (width === 390) await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(page.locator("[data-auth-hold], [data-auth-flight], main [inert]")).toHaveCount(0);
    await expect(page.locator("a[data-product]")).toHaveCount(4);
    await expect(page.getByRole("heading", { name: "选择一个空间" })).toBeFocused();
    const letter = (await page.locator("a[data-product=date_companion]").boundingBox())!;
    await expectPinkPaper(page, letter.x + letter.width * .13, letter.y + letter.height * .16);
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
    expect(posts).toEqual(["/api/auth/register"]);
    await page.reload();
    await expect(page.getByRole("heading", { name: "选择一个空间" })).toBeVisible();
    await expect(page.locator("[data-auth-hold], [data-auth-flight]")).toHaveCount(0);
  });
}
