import { loginReflectionFixture, expectReadingResult, openEvidenceTranscript, showAllReadingEntries } from "./reflection-reading-fixture-helpers";
import { expect, request as playwrightRequest, test, type BrowserContext, type Page, type Route } from "@playwright/test";
import Database from "better-sqlite3";
import { access, mkdir, readFile, readdir } from "node:fs/promises";
import { basename, join, resolve } from "node:path";

type DailyReflectionReceipt = {
  reflectionId: string;
  uploadId: string;
  jobId: string;
  status: string;
  executionMode: string;
};

const password = "ReflectionE2e!2026";

function progress(completed: number, total: number, message: string) {
  console.log(`[daily-reflection-fixture] ${completed}/${total} ${message}`);
}

function isLoopbackUrl(rawUrl: string) {
  const url = new URL(rawUrl);
  if (!["http:", "https:", "ws:", "wss:"].includes(url.protocol)) return true;
  return url.hostname === "localhost" || url.hostname === "::1" || url.hostname.startsWith("127.");
}

async function installNetworkGuard(context: BrowserContext, externalRequests: string[]) {
  await context.route("**/*", async (route: Route) => {
    if (!isLoopbackUrl(route.request().url())) {
      externalRequests.push(route.request().url());
      await route.abort("blockedbyclient");
      return;
    }
    await route.continue();
  });
}

async function registerFixtureUser(baseURL: string, email: string) {
  const api = await playwrightRequest.newContext({ baseURL });
  try {
    const response = await api.post("/api/auth/register", {
      data: {
        email,
        password,
        name: "Reflection Fixture User",
        inviteCode: "reflection-e2e"
      }
    });
    expect(response.status()).toBe(201);
    const body = await response.json() as { user: { id: string } };
    return body.user.id;
  } finally {
    await api.dispose();
  }
}

async function listFiles(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true }).catch((error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return [];
    throw error;
  });
  const nested = await Promise.all(entries.map(async (entry) => {
    const target = join(root, entry.name);
    return entry.isDirectory() ? listFiles(target) : [target];
  }));
  return nested.flat().sort();
}

async function expectMissing(path: string) {
  await expect(access(path).then(() => false).catch(() => true)).resolves.toBe(true);
}

async function rejectNonUploadOrigins(page: Page, fixturePath: string) {
  const fixture = await readFile(fixturePath);
  for (const sourceOrigin of ["manual_note", "ai_derived_observation"] as const) {
    const response = await page.request.post("/api/daily-reflections", {
      multipart: {
        file: {
          name: `forbidden-${sourceOrigin}.mp3`,
          mimeType: "audio/mpeg",
          buffer: fixture
        },
        sourceOrigin,
        recordingDate: "2026-08-13",
        idempotencyKey: `forbidden-${sourceOrigin}-${Date.now()}`
      }
    });
    expect(response.status()).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: "invalid_source_origin" });
  }
}

function assertNoLongTermProjection(dataRoot: string) {
  const memoryPath = resolve(dataRoot, "memory.sqlite");
  const database = new Database(memoryPath, { readonly: true, fileMustExist: true });
  try {
    for (const table of [
      "memory_items",
      "memory_evidence",
      "person_entities",
      "person_evidence",
      "person_subject_observations",
      "person_relationships"
    ]) {
      const row = database.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number };
      expect(row.count, `${table} must remain empty before confirmation`).toBe(0);
    }
  } finally {
    database.close();
  }
}

test("stages a daily reflection for review without external providers or long-term writes", async ({ browser, baseURL }) => {
  test.setTimeout(300_000);
  if (!baseURL) throw new Error("DAILY_REFLECTION_E2E_BASE_URL is required");
  const fixturePath = process.env.DAILY_REFLECTION_E2E_FIXTURE_PATH;
  const artifactDir = process.env.DAILY_REFLECTION_E2E_ARTIFACT_DIR;
  const dataRoot = process.env.DAILY_REFLECTION_E2E_DATA_DIR;
  if (!fixturePath || !artifactDir || !dataRoot) {
    throw new Error("Daily Reflection fixture path, artifact directory, and data directory are required");
  }
  await mkdir(artifactDir, { recursive: true });

  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const firstEmail = `reflection-${suffix}@example.com`;
  const secondEmail = `reflection-other-${suffix}@example.com`;
  const firstUserId = await registerFixtureUser(baseURL, firstEmail);
  progress(1, 18, "first account registered through the real auth API");

  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    serviceWorkers: "block"
  });
  const externalRequests: string[] = [];
  await installNetworkGuard(context, externalRequests);
  const page = await context.newPage();
  page.on("websocket", (socket) => {
    if (!isLoopbackUrl(socket.url())) externalRequests.push(socket.url());
  });

  await loginReflectionFixture(page, firstEmail, password);
  await expect(page.getByRole("link", { name: /日常复盘/u })).toBeVisible();
  await page.screenshot({ path: resolve(artifactDir, "01-modules-entry-1920x1080.png"), fullPage: true });
  progress(2, 18, "real login reached the feature-flagged module entry");

  await page.getByRole("link", { name: /日常复盘/u }).click();
  await expect(page).toHaveURL(/\/reflection$/u);
  await page.getByRole("button", { name: "上传录音", exact: true }).click();
  const sourceChoices = page.getByRole("radio");
  await expect(sourceChoices).toHaveCount(2);
  for (let index = 0; index < 2; index += 1) await expect(sourceChoices.nth(index)).not.toBeChecked();
  await expect(page.getByRole("button", { name: "开始整理" })).toBeDisabled();
  await page.screenshot({ path: resolve(artifactDir, "02-upload-no-source-default.png"), fullPage: true });
  progress(3, 18, "the source is fail-closed and has no default selection");

  await rejectNonUploadOrigins(page, fixturePath);
  progress(4, 18, "file upload rejected manual-note and AI-derived origins");

  await page.getByRole("radio", { name: "我自己的复盘" }).check();
  await page.getByLabel("选择录音文件").setInputFiles(fixturePath);
  await expect(page.getByText(basename(fixturePath))).toBeVisible();
  await page.getByLabel("录音发生在").fill("2026-08-13");

  const uploadResponsePromise = page.waitForResponse((response) => (
    response.url().endsWith("/api/daily-reflections")
    && response.request().method() === "POST"
    && response.status() < 300
  ));
  await page.getByRole("button", { name: "开始整理" }).click();
  const uploadResponse = await uploadResponsePromise;
  expect(uploadResponse.status()).toBe(201);
  const receipt = await uploadResponse.json() as DailyReflectionReceipt;
  expect(receipt).toMatchObject({ executionMode: "inline" });
  expect(receipt.reflectionId).toBeTruthy();
  expect(receipt.uploadId).toBeTruthy();
  progress(5, 18, "real multipart upload entered the inline staging processor");

  await expectReadingResult(page, receipt.reflectionId);
  const detailResponse = await page.request.get("/api/daily-reflections/" + receipt.reflectionId);
  expect(detailResponse.status()).toBe(200);
  const detail = await detailResponse.json();
  expect(detail.reflection).toMatchObject({ id: receipt.reflectionId, accountId: firstUserId, status: "review_pending" });
  const count = detail.cards?.length || detail.candidates.length;
  expect(count).toBeGreaterThanOrEqual(4);
  expect(detail.segments.length).toBeGreaterThanOrEqual(4);
  await showAllReadingEntries(page, count);
  await expect(page.locator("#result")).toContainText("我自己的复盘");
  const visibleReviewCopy = await page.locator("#result").innerText();
  for (const forbidden of [
    "Memory",
    "Provider",
    "Pipeline",
    "Retrieval",
    "Citation",
    "sourceSegmentId",
    "已记住"
  ]) {
    expect(visibleReviewCopy).not.toContain(forbidden);
  }
  await page.screenshot({ path: resolve(artifactDir, "03-review-pending.png"), fullPage: true });
  progress(6, 18, "fixture ASR produced a full transcript and at least four uncapped candidates");

  const uploadFilesAtReview = await listFiles(resolve(dataRoot, "users", firstUserId, "uploads"));
  expect(
    uploadFilesAtReview.filter((filePath) => !filePath.endsWith(".json")),
    "review_pending must not retain the raw uploaded audio"
  ).toEqual([]);
  progress(7, 18, "raw audio was removed after canonical transcript staging");

  const transcript = await openEvidenceTranscript(page);
  await expect(transcript.locator("[data-segment-id]")).toHaveCount(detail.segments.length);
  await page.screenshot({ path: resolve(artifactDir, "04-source-jump.png"), fullPage: true });
  progress(8, 18, "candidate source jump focused a canonical transcript segment");

  const dayResponse = await page.request.get(`/api/days/${receipt.uploadId}`);
  expect(dayResponse.status()).toBe(404);
  const currentQaResponse = await page.request.get(`/api/days/${receipt.uploadId}/qa`);
  expect(currentQaResponse.status()).toBe(404);
  const peopleResponse = await page.request.get("/api/people");
  expect(peopleResponse.status()).toBe(200);
  await expect(peopleResponse.json()).resolves.toEqual({ people: [] });
  const memoryQaHistory = await page.request.get("/api/memory/all/qa");
  expect(memoryQaHistory.status()).toBe(200);
  await expect(memoryQaHistory.json()).resolves.toEqual({ answers: [] });
  assertNoLongTermProjection(dataRoot);
  progress(9, 18, "pending transcript and candidates stayed outside Day QA, Memory, and Person projections");

  await page.reload();
  await expectReadingResult(page, receipt.reflectionId);
  await page.getByRole("button", { name: "返回今天" }).click();
  await page.getByRole("link", { name: "查看最近记录" }).click();
  const recentRecord = page.locator('a[href="/reflection/sessions/' + receipt.reflectionId + '"]');
  await expect(recentRecord).toContainText(basename(fixturePath));
  await recentRecord.click();
  await expectReadingResult(page, receipt.reflectionId);
  progress(10, 18, "reload and recent history restored the server-side review state");

  const secondUserId = await registerFixtureUser(baseURL, secondEmail);
  const secondContext = await browser.newContext({ serviceWorkers: "block" });
  const secondExternalRequests: string[] = [];
  await installNetworkGuard(secondContext, secondExternalRequests);
  const secondPage = await secondContext.newPage();
  await loginReflectionFixture(secondPage, secondEmail, password);
  const crossUserResponse = await secondPage.request.get(`/api/daily-reflections/${receipt.reflectionId}`);
  expect(crossUserResponse.status()).toBe(404);
  await secondPage.goto(`/date-companion/reflection?reflectionId=${encodeURIComponent(receipt.reflectionId)}`);
  await expect(secondPage.getByRole("heading", { name: "暂时读不到复盘" })).toBeVisible();
  expect(secondUserId).not.toBe(firstUserId);
  expect(secondExternalRequests).toEqual([]);
  await secondContext.close();
  progress(11, 18, "a second authenticated account received a uniform 404");

  const removed = await page.request.delete("/api/daily-reflections/" + receipt.reflectionId);
  expect(removed.status()).toBe(204);
  await page.goto("/reflection/sessions");
  await expect(page.getByText("还没有已接收的复盘。未完成上传会显示在这里。", { exact: true })).toBeVisible();
  expect((await page.request.get(`/api/daily-reflections/${receipt.reflectionId}`)).status()).toBe(404);
  await expectMissing(resolve(dataRoot, "users", firstUserId, "uploads", `${receipt.uploadId}.mp3`));
  await expectMissing(resolve(dataRoot, "users", firstUserId, "uploads", `${receipt.uploadId}.wav`));
  await expectMissing(resolve(dataRoot, "users", firstUserId, "uploads", `${receipt.uploadId}.m4a`));
  await expectMissing(resolve(dataRoot, "users", firstUserId, "uploads", `${receipt.uploadId}.webm`));
  await expectMissing(resolve(dataRoot, "users", firstUserId, "uploads", `${receipt.uploadId}.mp4`));
  await expectMissing(resolve(dataRoot, "users", firstUserId, "uploads", `${receipt.uploadId}-chunks`));
  await expectMissing(resolve(dataRoot, "users", firstUserId, "segments", `${receipt.uploadId}.json`));
  await expectMissing(resolve(dataRoot, "users", firstUserId, "uploads", `${receipt.uploadId}.json`));
  await expectMissing(resolve(dataRoot, "users", firstUserId, "daily-reflection-jobs", `${receipt.reflectionId}.json`));
  expect(await listFiles(resolve(dataRoot, "users", firstUserId, "uploads"))).toEqual([]);
  progress(12, 18, "delete made the detail inaccessible and removed staging assets");

  expect(externalRequests).toEqual([]);
  progress(13, 18, "browser external request count is zero");
  progress(14, 18, "auth, upload, polling, and delete APIs were not mocked");
  progress(15, 18, "fixture transcription was local and deterministic");
  progress(16, 18, "no Redis or queue worker was used");
  progress(17, 18, "no real Provider or remote network was used");
  progress(18, 18, `Daily Reflection fixture loop complete artifacts=${artifactDir}`);

  await context.close();
});
