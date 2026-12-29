import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

test("未查到原句时仍能取回它，重新查询不会清掉下一句", async ({ page, baseURL }) => {
  if (!baseURL || !/^127\.\d+\.\d+\.\d+$/.test(new URL(baseURL).hostname)) throw new Error("仅用于本机隔离验收");
  const origin = new URL(baseURL).origin;
  const prep = "/api/date-companion/preparations";
  const a = "周末先去看展吗？", b = "午饭想在河边吃。";
  const posted: string[] = [], checked: string[] = [];
  await page.goto("/api/auth/me");
  const create = async (path: string, data: Record<string, string>) => page.evaluate(async ({ path, data }) => {
    const response = await fetch(path, { method: "POST", body: JSON.stringify(data), headers: { "Content-Type": "application/json" } });
    return response.status;
  }, { path, data });
  const account = await create("/api/auth/register", {
    name: "周", email: randomUUID() + "@example.test", password: "Aa!" + randomUUID(), inviteCode: "date-e2e"
  });
  expect(account).toBe(201);
  const relationship = await create("/api/date-companion/relationships", { displayName: "林夏" });
  expect(relationship).toBe(201);

  await page.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) return route.abort("blockedbyclient");
    if (url.pathname === prep && request.method() === "POST") {
      posted.push(request.postDataJSON().operationKey);
      return route.abort("internetdisconnected");
    }
    if (url.pathname === prep && url.searchParams.has("operationKey")) checked.push(url.searchParams.get("operationKey")!);
    return route.continue();
  });
  await page.goto("/date-companion/a/prepare?draft=new");
  const input = page.locator("#prep-input"), send = page.getByRole("button", { name: /^发送/ });
  const query = page.getByRole("button", { name: /重新读取这次结果|重新查|查询.*送达|再查/ });
  await input.fill(a);
  await send.click();
  await expect(query).toBeVisible();
  const lookup = async () => {
    const response = page.waitForResponse(r => new URL(r.url()).searchParams.has("operationKey"));
    await query.click();
    expect(await (await response).json()).toMatchObject({ found: false });
    await expect(page.getByText("已重新读取这次请求的结果。")).toHaveCount(0);
  };
  await lookup();
  await input.fill(b);
  await input.press("Enter");
  await expect(input).toHaveValue(b);
  await lookup();
  await page.reload();
  await expect(input).toHaveValue(b);
  const last = page.getByText(a, { exact: false }).first();
  if (!await last.isVisible()) await page.getByText("查看上一句", { exact: true }).click();
  await expect(last).toBeVisible();
  expect(posted).toHaveLength(1);
  expect(checked.length).toBeGreaterThanOrEqual(2);
  expect(checked.every(k => k === posted[0])).toBeTruthy();
});
