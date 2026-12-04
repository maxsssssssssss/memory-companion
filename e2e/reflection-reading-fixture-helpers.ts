import { expect, type Page } from "@playwright/test";

export async function loginReflectionFixture(page: Page, email: string, password: string) {
  await page.goto("/date-companion");
  await expect(page.getByRole("heading", { name: "登录，回到你的私人空间。" })).toBeVisible();
  await page.getByLabel("邮箱").fill(email);
  await page.getByLabel("密码").fill(password);
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(url => url.pathname === "/");
}

export async function expectReadingResult(page: Page, reflectionId: string) {
  await expect(page.getByRole("heading", { name: "整理结果", exact: true })).toBeVisible({ timeout: 180_000 });
  await expect(page).toHaveURL(url => url.pathname === "/reflection/sessions/" + reflectionId);
}

export async function showAllReadingEntries(page: Page, expected: number) {
  const more = page.getByRole("button", { name: /^再看看另外/u });
  if (await more.isVisible()) await more.click();
  const section = page.locator('section[aria-labelledby="result-entries-title"]');
  await expect(section.locator(":scope > ol > li")).toHaveCount(expected);
}

export async function openEvidenceTranscript(page: Page) {
  const rows = page.locator('section[aria-labelledby="result-entries-title"] > ol > li');
  const first = rows.first();
  if (await first.getByRole("button", { name: "展开全部原话" }).count()) {
    await first.getByRole("button", { name: "展开全部原话" }).click();
    await first.getByRole("button", { name: "在完整文字稿中查看" }).first().click();
  } else {
    await first.getByRole("button", { name: "查看原话", exact: true }).click();
    await first.getByRole("button", { name: "查看文字稿" }).first().click();
  }
  const reader = page.getByRole("dialog", { name: "这段录音的文字" });
  const current = reader.locator('[data-segment-id][aria-current="true"]');
  await expect(current).toHaveCount(1);
  await expect(current).toBeFocused();
  return reader;
}
