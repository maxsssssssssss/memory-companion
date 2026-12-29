import { test, expect } from "@playwright/test";

test("首次建立中断后保留称呼，先读回，丢回程也只建立一份", async ({ page, baseURL }) => {
  expect(new URL(baseURL!).hostname).toMatch(/^127\./);
  await page.goto("/api/auth/me");
  const status = await page.evaluate(async () => (await fetch("/api/auth/register", {
    method:"POST", headers:{"Content-Type":"application/json"},
    body: JSON.stringify({name:"周",email:crypto.randomUUID()+"@example.test",
      password:"Pw!"+crypto.randomUUID(),inviteCode:"date-e2e"})
  })).status);
  expect(status).toBe(201);
  let attempts=0, reads=0;
  await page.route("**/api/date-companion/relationships", async route => {
    if (route.request().method()==="GET") {
      reads++;
      return route.continue();
    }
    expect(route.request().method()).toBe("POST");
    if (++attempts===1) return route.abort();
    const result=await route.fetch();
    expect(result.ok()).toBe(true);
    return route.abort();
  });
  await page.goto("/date-companion/a");
  const name=page.getByPlaceholder("不填写时就叫 Ta");
  await name.fill("春澜");
  await expect(page.getByRole("link",{name:"返回全部产品"})).toHaveAttribute("href","/");
  const create=page.getByRole("button",{name:"开始记录这段关系"});
  const start=reads;
  await create.click();
  await expect(page.locator("form").getByRole("alert")).toContainText("称呼已保留");
  await expect(name).toHaveValue("春澜");
  expect(reads).toBeGreaterThan(start);
  await create.click();
  await expect(page.getByRole("heading",{name:"和春澜的见面"})).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading",{name:"和春澜的见面"})).toBeVisible();
  expect(attempts).toBe(2);
  const names=await page.evaluate(async()=> {
    const {relationships}=await (await fetch("/api/date-companion/relationships")).json();
    return relationships.map((row:{displayName:string})=>row.displayName);
  });
  expect(names).toEqual(["春澜"]);
});

test("无效的约会深链保留 404 与中文返回路径",async({page})=>{
  const result=await page.goto("/date-companion/a/invalid-route");
  expect(result?.status()).toBe(404);
  await expect(page.getByRole("link",{name:"返回见面日历"})).toHaveAttribute("href","/date-companion/a");
});
