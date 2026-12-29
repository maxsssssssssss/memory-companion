import { expect, test, type APIRequestContext } from "@playwright/test";

async function register(request: APIRequestContext) {
  const password = "Pw!" + crypto.randomUUID();
  const email = crypto.randomUUID() + "@example.test";
  const result = await request.post("/api/auth/register", {
    data: { email, password, inviteCode: "date-e2e", name: "测试" }
  });
  expect(result.status()).toBe(201);
  return { email, password };
}

test("登录仍有效时，关系读取 401 留在原页等待明确重试", async ({ page, baseURL }) => {
  expect(new URL(baseURL!).hostname).toMatch(/^127\./);
  await register(page.request);
  const revision = (await page.request.get("/api/auth/me")).headers()["x-session-revision"];
  expect(revision).toBeTruthy();
  const reads: (string | undefined)[] = [];
  const routes: string[] = [];
  page.on("framenavigated", frame => {
    if (frame === page.mainFrame()) routes.push(new URL(frame.url()).pathname);
  });
  await page.route("**/api/date-companion/relationships", route => {
    reads.push(route.request().headers()["x-session-revision"]);
    if (reads.length <= 2) return route.fulfill({ status: 401, json: { error: "unauthenticated" } });
    return route.continue();
  });
  await page.goto("/date-companion/a/home");
  const retry = page.getByRole("button", { name: "重新读取", exact: true });
  for (let i = 1; i <= 2; i++) {
    await expect.poll(() => reads.length).toBe(i);
    await expect(retry).toBeVisible();
    await expect(page.locator("html")).not.toHaveAttribute("data-session-shield");
    await retry.click();
  }
  await expect.poll(() => reads.length).toBe(3);
  await expect(retry).toBeHidden();
  expect(reads).toEqual([revision, revision, revision]);
  expect(routes).not.toContain("/date-companion");
});

test("更换 Cookie 后旧页面不能以新会话新建手帐", async ({ page, baseURL }) => {
  expect(new URL(baseURL!).hostname).toMatch(/^127\./);
  await register(page.request);
  const previous = (await page.request.get("/api/auth/me")).headers()["x-session-revision"];
  expect(previous).toBeTruthy();
  await register(page.request);
  const current = (await page.request.get("/api/auth/me")).headers()["x-session-revision"];
  expect(current).toBeTruthy();
  expect(current).not.toBe(previous);
  const endpoint = "/api/date-companion/preparations";
  const read = () => page.request.get(endpoint).then(async response => {
    expect(response.status()).toBe(200);
    return (await response.json()).preparations;
  });
  expect(await read()).toEqual([]);
  const rejected = await page.request.post(endpoint, {
    headers: { "X-Session-Revision": previous }, data: { text: "不属于新账号", operationKey: crypto.randomUUID() }
  });
  expect(rejected.status()).toBe(401);
  expect(await read()).toEqual([]);
});
