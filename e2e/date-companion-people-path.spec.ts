import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test("the next person stays reachable on a phone, roles stay explicit and same-name links stay distinct", async ({ page }) => {
  await page.goto("/api/auth/me");
  expect(new URL(page.url()).hostname).toMatch(/^(?:localhost|127\.\d+\.\d+\.\d+|\[::1\])$/);
  await page.evaluate(async () => {
    const post = async (url: string, data: object) => {
      const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
      if (!response.ok) throw Error("local test account setup failed");
    };
    await post("/api/auth/register", {
      email: crypto.randomUUID() + "@example.test", password: "Pw!" + crypto.randomUUID(), inviteCode: "date-e2e", name: "周"
    });
    await post("/api/date-companion/relationships", { displayName: "许棠" });
  });
  const writes: string[] = [];
  page.on("request", request => {
    if (request.method() === "PUT" || request.method() === "DELETE") writes.push(new URL(request.url()).pathname);
  });
  const directory = "/date-companion/a/people?section=directory";
  await page.goto(directory);
  await page.getByRole("link", { name: "新增人物", exact: true }).tap();
  const add = async () => {
    await page.getByLabel("新增人物", { exact: true }).fill("许棠");
    await page.getByRole("button", { name: "新增并确认" }).tap();
  };
  await add();
  const next = page.getByRole("button", { name: "继续新增人物" });
  await expect(next).toBeFocused();
  await expect(next).toBeInViewport({ ratio: 1 });
  await next.tap();
  await expect(page.getByLabel("新增人物", { exact: true })).toBeFocused();
  await add();
  const self = page.getByRole("combobox", { name: "我", exact: true });
  await expect(self).toBeFocused();
  await expect(self).toHaveValue("");
  await expect(page.getByRole("combobox", { name: "Ta", exact: true })).toHaveValue("");
  await expect(page.getByRole("switch")).toHaveAccessibleDescription(/整个账号.*确认人物和内容归属.*不会补收/);
  await expect(page.getByRole("link", { name: "管理单场记录" })).toHaveCount(0);
  const targets = new Set<string>();
  for (const n of [1, 2]) {
    const label = "许棠 · 同名人物 " + n;
    await page.goto(directory);
    const card = page.getByRole("link", { name: new RegExp(label) });
    const target = await card.getAttribute("href");
    expect(target).toBeTruthy();
    targets.add(target!);
    await card.tap();
    await expect(page.getByRole("heading", { name: label })).toBeVisible();
    await page.getByRole("link", { name: "全部经历 · " + label }).tap();
    await expect(page.getByRole("link", { name: "返回" + label })).toHaveAttribute("href", target!);
  }
  expect(targets.size).toBe(2);
  expect(writes).toEqual([]);
});
