import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";

test.use({ viewport: { width: 1536, height: 1024 }, serviceWorkers: "block", trace: "off", video: "off" });

test("a replacement recording clears the rejected file, keeps date guidance and opens the same recap after refresh", async ({ page, baseURL }) => {
  const fixture = process.env.DATE_COMPANION_E2E_FIXTURE_PATH;
  if (!baseURL || !/^127(?:\.\d{1,3}){3}$/u.test(new URL(baseURL).hostname) || !fixture || !existsSync(fixture)) {
    throw new Error("Run against an isolated loopback fixture server with DATE_COMPANION_E2E_FIXTURE_PATH");
  }
  const origin = new URL(baseURL).origin;
  await page.context().route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto("/api/auth/me");
  const registered = await page.evaluate(async data => {
    const response = await fetch("/api/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(data)
    });
    return response.status;
  }, { email: randomUUID() + "@example.test", password: randomUUID(), name: "回归样本", inviteCode: "date-e2e" });
  expect(registered).toBe(201);
  await page.goto("/");
  await page.locator('a[data-product="date_companion"]').click();
  await page.getByRole("button", { name: "开始记录这段关系" }).click();
  await page.getByRole("button", { name: "上传录音", exact: true }).click();
  const file = page.locator("#home-audio-file");
  const submit = page.getByRole("button", { name: "开始上传", exact: true });
  const responses: number[] = [];
  page.on("response", value => {
    if (value.request().method() === "POST" && new URL(value.url()).pathname === "/api/uploads") responses.push(value.status());
  });
  await file.setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("synthetic") });
  await submit.click();
  const transferAlert = page.locator("[data-book-home]").getByRole("alert");
  await expect(transferAlert).toHaveText("不支持该音频格式。");
  expect(responses).toHaveLength(1);
  expect(responses[0]).toBeGreaterThanOrEqual(400);
  await file.setInputFiles(fixture);
  await expect(transferAlert).toHaveCount(0);
  const date = page.getByLabel("相处日期", { exact: true });
  await date.fill("2099-01-01");
  await expect(date).toHaveAccessibleDescription("相处日期不能晚于今天，请选择今天或之前的日期。");
  await expect(submit).toBeDisabled();
  await date.fill("2026-08-03");
  await expect(date).not.toHaveAttribute("aria-invalid", "true");
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(page.getByRole("link", { name: /查看录音复盘/u })).toBeVisible({ timeout: 60_000 });
  expect(responses).toHaveLength(2);
  expect(responses.filter(status => status >= 200 && status < 300)).toHaveLength(1);
  const nav = page.getByRole("navigation", { name: "约会陪伴页面" });
  await nav.getByRole("link", { name: "复盘", exact: true }).click();
  await expect(page).toHaveURL(/\/recap(?:\?|$)/u);
  const geometry = async () => {
    await expect(nav.getByRole("link", { name: "复盘", exact: true })).toHaveAttribute("aria-current", "page");
    const account = page.getByRole("button", { name: /账号菜单/u });
    await expect(account).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    return Math.round((await account.boundingBox())!.x);
  };
  const first = await geometry();
  await page.reload();
  const next = await geometry();
  expect(Math.abs(next - first)).toBeLessThanOrEqual(1);
  expect(next).toBeGreaterThan(1100);
  expect(responses).toHaveLength(2);
});
