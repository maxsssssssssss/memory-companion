import { expect, request as playwrightRequest, test, type BrowserContext, type Page, type Route } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { basename } from "node:path";

type QaRequestBody = {
  uploadId: string;
  scope: string;
  promptPresetId: string;
  question: string;
  segments: Array<{
    id: string;
    startSeconds: number;
    endSeconds: number;
    text: string;
  }>;
  [key: string]: unknown;
};

const password = "DateE2e!2026";

function progress(completed: number, total: number, message: string) {
  console.log(`[date-companion-fixture] ${completed}/${total} ${message}`);
}

function isLoopbackUrl(rawUrl: string) {
  const url = new URL(rawUrl);
  if (url.protocol !== "http:" && url.protocol !== "https:" && url.protocol !== "ws:" && url.protocol !== "wss:") {
    return true;
  }
  return url.hostname === "localhost" || url.hostname === "::1" || url.hostname.startsWith("127.");
}

async function registerFixtureUser(baseURL: string, email: string) {
  const api = await playwrightRequest.newContext({ baseURL });
  try {
    const response = await api.post("/api/auth/register", {
      data: {
        email,
        password,
        name: "Fixture User",
        inviteCode: "date-e2e"
      }
    });
    expect(response.status()).toBe(201);
    const body = await response.json() as { user: { id: string } };
    return body.user.id;
  } finally {
    await api.dispose();
  }
}

async function login(page: Page, email: string) {
  await page.goto("/date-companion");
  await expect(page.getByRole("heading", { name: "欢迎回来" })).toBeVisible();
  await page.getByLabel("邮箱").fill(email);
  await page.getByLabel("密码").fill(password);
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/$/u);
  await expect(page.getByRole("heading", { name: "选择一个空间" })).toBeVisible();
}

async function logout(page: Page) {
  await page.getByRole("button", { name: /账号菜单/u }).click();
  await page.getByRole("button", { name: "退出登录" }).click();
  await expect(page.getByRole("heading", { name: "欢迎回来" })).toBeVisible();
  await expect(page).toHaveURL(/\/date-companion$/u);
}

async function enterCompanion(page: Page) {
  const productCard = page.locator('a[data-product="date_companion"]');
  await expect(productCard).toHaveAccessibleName(/约会陪伴/u);
  await productCard.click();
  await expect(page).toHaveURL(/\/date-companion\/a$/u);
  const setupHeading = page.getByRole("heading", { name: "你想怎样称呼 Ta？" });
  const homeHeading = page.getByRole("heading", { name: /^和.+的见面$/u });
  await expect(setupHeading.or(homeHeading)).toBeVisible();
  if (await setupHeading.isVisible()) {
    await page.getByRole("button", { name: "开始记录这段关系" }).click();
  }
  await expect(homeHeading).toBeVisible();
  await expect(page.locator("[data-book-home]")).toBeVisible();
}

function deterministicQaResponse(body: QaRequestBody) {
  const segment = body.segments[0];
  if (!segment) throw new Error("QA fixture requires at least one real transcript segment");
  const answerId = `answer_fixture_${Date.now()}`;
  const frames = [
    {
      type: "meta",
      version: 1,
      streamId: "11111111-1111-4111-8111-111111111111"
    },
    {
      type: "sentence",
      sequence: 1,
      text: "这次相处里记录了一条可以回到文字稿核对的内容。",
      supportIds: [segment.id],
      citedSegmentIds: [segment.id],
      groundingValidated: true
    },
    {
      type: "final",
      answer: {
        id: answerId,
        uploadId: body.uploadId,
        question: body.question,
        answer: "这次相处里记录了一条可以回到文字稿核对的内容。",
        citedSegmentIds: [segment.id],
        citations: [
          {
            id: "E1",
            title: "当前相处的文字片段",
            evidenceKind: "raw",
            startSeconds: segment.startSeconds,
            endSeconds: segment.endSeconds,
            excerpt: segment.text,
            sourceSegmentIds: [segment.id]
          }
        ],
        createdAt: new Date().toISOString()
      },
      source: "provider_stream"
    },
    {
      type: "complete",
      status: "completed"
    }
  ];
  return `${frames.map((frame) => JSON.stringify(frame)).join("\n")}\n`;
}

async function installTransportGuards(input: {
  context: BrowserContext;
  page: Page;
  externalRequests: string[];
  onQaRequest: (body: QaRequestBody) => void;
  onDelete: (input: { uploadId: string; cachePresent: boolean; cleanupMode: string | null }) => void;
}) {
  let delayedUpload = false;
  let delayedDayRead = false;

  await input.context.route("**/*", async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!isLoopbackUrl(request.url())) {
      input.externalRequests.push(request.url());
      await route.abort("blockedbyclient");
      return;
    }

    if (url.pathname === "/api/days/context/qa" && request.method() === "POST") {
      const body = request.postDataJSON() as QaRequestBody;
      input.onQaRequest(body);
      await route.fulfill({
        status: 200,
        contentType: "application/x-ndjson; charset=utf-8",
        body: deterministicQaResponse(body)
      });
      return;
    }

    if (url.pathname === "/api/uploads" && request.method() === "POST" && !delayedUpload) {
      delayedUpload = true;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    if (url.pathname.startsWith("/api/days/") && request.method() === "GET" && !delayedDayRead) {
      delayedDayRead = true;
      await new Promise((resolve) => setTimeout(resolve, 300));
    }

    if (url.pathname.startsWith("/api/uploads/") && request.method() === "DELETE") {
      const uploadId = url.pathname.split("/").at(-1) ?? "";
      const cachePresent = await input.page.evaluate((targetUploadId) => {
        const userId = window.localStorage.getItem("daily-brief:active-user-id");
        return Boolean(userId && window.localStorage.getItem(`daily-brief:${userId}:local-day:${targetUploadId}`));
      }, uploadId);
      input.onDelete({
        uploadId,
        cachePresent,
        cleanupMode: request.headers()["x-daily-brief-cleanup-mode"] ?? null
      });
    }

    await route.continue();
  });
}

test("real local fixture closes the current-interaction browser loop without external providers", async ({ browser, baseURL }) => {
  test.setTimeout(240_000);
  if (!baseURL) throw new Error("DATE_COMPANION_E2E_BASE_URL is required");
  const fixturePath = process.env.DATE_COMPANION_E2E_FIXTURE_PATH;
  const artifactDir = process.env.DATE_COMPANION_E2E_ARTIFACT_DIR;
  if (!fixturePath || !artifactDir) throw new Error("Fixture path and artifact directory are required");
  await mkdir(artifactDir, { recursive: true });

  const runSuffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const firstEmail = `date-e2e-${runSuffix}@example.com`;
  const secondEmail = `date-e2e-other-${runSuffix}@example.com`;
  const firstUserId = await registerFixtureUser(baseURL, firstEmail);
  progress(1, 20, "fixture user registered through the real API");

  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    serviceWorkers: "block"
  });
  const page = await context.newPage();
  const externalRequests: string[] = [];
  const qaRequests: QaRequestBody[] = [];
  const deletes: Array<{ uploadId: string; cachePresent: boolean; cleanupMode: string | null }> = [];
  page.on("websocket", (webSocket) => {
    if (!isLoopbackUrl(webSocket.url())) externalRequests.push(webSocket.url());
  });
  await installTransportGuards({
    context,
    page,
    externalRequests,
    onQaRequest: (body) => qaRequests.push(body),
    onDelete: (event) => deletes.push(event)
  });

  await login(page, firstEmail);
  progress(2, 20, "real login reached module selection");
  await enterCompanion(page);
  await expect(page.getByRole("heading", { name: "还没有已保存的复盘" })).toBeVisible();
  await page.screenshot({ path: `${artifactDir}/phase-a-empty-home-1920x1080.png`, fullPage: true });
  await page.setViewportSize({ width: 2560, height: 1440 });
  await page.screenshot({ path: `${artifactDir}/phase-a-empty-home-2560x1440.png`, fullPage: true });
  await page.setViewportSize({ width: 1920, height: 1080 });
  progress(3, 20, "authenticated empty home verified at two desktop sizes");

  await page.getByText("上传录音", { exact: true }).click();
  const fileInput = page.locator('input[type="file"]');
  await fileInput.setInputFiles(fixturePath);
  await expect(page.getByText(basename(fixturePath))).toBeVisible();
  await page.locator('input[type="date"]').fill("2026-08-03");

  const uploadResponsePromise = page.waitForResponse((response) =>
    response.url().endsWith("/api/uploads") && response.request().method() === "POST"
  );
  const deleteResponsePromise = page.waitForResponse((response) =>
    response.url().includes("/api/uploads/") && response.request().method() === "DELETE"
  );
  await page.getByRole("button", { name: "开始上传" }).click();
  await expect(page.getByText("正在把这次相处交进来").first()).toBeVisible();
  progress(4, 20, "real multipart upload entered the uploading state");

  const uploadResponse = await uploadResponsePromise;
  expect(uploadResponse.status()).toBe(201);
  const uploadReceipt = await uploadResponse.json() as { uploadId: string; jobId: string; status: string };
  expect(uploadReceipt.uploadId).toBeTruthy();
  expect(uploadReceipt.jobId).toBeTruthy();
  await expect(page.getByText("录音已收到").first()).toBeVisible();
  progress(5, 20, "real inline Pipeline entered the processing state");

  const openRecap = page.getByRole("link", { name: /查看录音复盘/u }).first();
  await expect(openRecap).toBeVisible({ timeout: 120_000 });
  const deleteResponse = await deleteResponsePromise;
  expect(deleteResponse.status()).toBe(200);
  expect(deletes).toEqual([
    {
      uploadId: uploadReceipt.uploadId,
      cachePresent: true,
      cleanupMode: "browser-cache"
    }
  ]);
  progress(6, 20, "ready payload was cached before the real browser-cache DELETE");

  const cachedPayload = await page.evaluate(({ userId, uploadId }) => {
    const raw = window.localStorage.getItem(`daily-brief:${userId}:local-day:${uploadId}`);
    return raw ? JSON.parse(raw) as { segments: Array<{ id: string }> } : null;
  }, { userId: firstUserId, uploadId: uploadReceipt.uploadId });
  expect(cachedPayload?.segments.length).toBeGreaterThan(0);
  const segmentIds = cachedPayload!.segments.map((segment) => segment.id);
  await page.screenshot({ path: `${artifactDir}/phase-a-ready-home.png`, fullPage: true });
  progress(7, 20, "ready home and cached transcript verified");

  await openRecap.click();
  await expect(page).toHaveURL(new RegExp("/date-companion/a/recap\\?recording=" + uploadReceipt.uploadId, "u"));
  const recap = page.getByRole("article", { name: "单次复盘" });
  await expect(recap).toBeVisible();
  const sourceEntry = recap.locator("[data-book-item]:visible").first();
  await sourceEntry.locator("h4 button").click();
  const transcriptLink = sourceEntry.locator("[data-source-segment]").first();
  await expect(transcriptLink).toBeVisible();
  await page.screenshot({ path: `${artifactDir}/phase-a-recap-source-expanded.png`, fullPage: true });
  progress(8, 20, "recap rendered a real evidence source");

  // Use a live reading window: jsdom cannot verify clipping, native hit
  // testing or whether an interrupted reveal leaves a second document.
  await expect(recap.locator("[data-reader][data-motion]")).toHaveCount(0);
  const control=sourceEntry.locator('[data-reading-focus="notes"]');
  const y=await control.evaluate(el=>el.getBoundingClientRect().top+el.closest('[role=region]')!.scrollTop);
  await page.emulateMedia({reducedMotion:"no-preference"});
  const interruption=await control.evaluate(async button=>{
    const root=button.closest("[data-reader]")!;
    const row=button.closest("[data-book-item]")!;
    const tap=()=>button.dispatchEvent(new MouseEvent("click",{bubbles:true,detail:1}));
    const next=()=>new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
    tap();
    await Promise.resolve();
    const began=root.getAttribute("data-motion");
    const locked=row.querySelector("[data-reveal]")!.hasAttribute("inert");
    await next();
    const height=()=>row.querySelector("[data-reveal]")!.getBoundingClientRect().height;
    const before=height();
    tap();
    await Promise.resolve();
    const after=height();
    return {began,locked,jump:Math.abs(after-before)};
  });
  expect(interruption.began).toBe("notes");
  expect(interruption.locked).toBe(true);
  expect(interruption.jump).toBeLessThanOrEqual(1);
  await expect(recap.locator("[data-unfold],[data-reader][data-motion]")).toHaveCount(0);
  await expect(control).toHaveAttribute("aria-expanded","true");
  await expect(transcriptLink).toHaveCount(1);
  expect(Math.abs(await control.evaluate(el=>el.getBoundingClientRect().top+el.closest('[role=region]')!.scrollTop)-y)).toBeLessThanOrEqual(1);
  await page.emulateMedia({reducedMotion:"reduce"});
  await control.click();
  await expect(recap.locator("[data-motion], [data-unfold]")).toHaveCount(0);
  await expect(transcriptLink).toHaveCount(0);
  await control.press("Space");
  await expect(transcriptLink).toBeVisible();
  await page.emulateMedia({reducedMotion:"no-preference"});


  await transcriptLink.click();
  const recapSourceSegmentId = new URL(page.url()).searchParams.get("segment");
  expect(recapSourceSegmentId).toBeTruthy();
  expect(segmentIds).toContain(recapSourceSegmentId);
  const transcript = page.getByRole("dialog", { name: "完整文字稿" });
  await expect(transcript.locator(`[data-segment-id="${recapSourceSegmentId}"]`)).toHaveAttribute("aria-current", "true");
  await expect(transcript).toBeVisible();
  await page.screenshot({ path: `${artifactDir}/phase-a-transcript-located.png`, fullPage: true });
  progress(9, 20, "source URL and transcript highlight used the real segment id");
  await transcript.getByRole("button", {name:/返回刚才的位置/u}).click();
  await expect(transcript).not.toBeVisible();
  await expect(transcriptLink).toBeFocused();

  // A search from a real quote must return to this same source on clear.
  const firstQuote = sourceEntry.locator("[data-book-source]").first();
  const term = (await firstQuote.locator("blockquote,p").first().innerText()).trim().slice(0, 6);
  expect(term).toBeTruthy();
  await recap.getByRole("button", {name:"搜索本次复盘", exact:true}).click();
  const find = recap.getByRole("textbox", {name:"搜索本次复盘"});
  await find.fill(term);
  await expect(recap.locator("mark")).toHaveText(term);
  const originalSize=page.viewportSize()!;
  await page.setViewportSize({width:360,height:800});
  await find.press("Enter");
  await find.press("Shift+Enter");
  const hit=recap.locator("mark");
  await expect(hit).toHaveText(term);
  await expect.poll(async()=>hit.evaluate(node=>{
    const bounds=node.getBoundingClientRect();
    const toolbar=document.querySelector('[data-reader] [role="search"]')!;
    return bounds.top>=toolbar.getBoundingClientRect().bottom && bounds.bottom<=innerHeight;
  })).toBe(true);
  await expect(recap.locator('[data-active=true] [role=region]')).toHaveCSS("overflow-y","visible");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await recap.getByRole("button",{name:"清除",exact:true}).click();
  await expect(find).toBeFocused();
  await expect(find).toHaveValue("");
  await find.press("Escape");
  await page.setViewportSize(originalSize);
  await expect(transcriptLink).toHaveAttribute("data-source-segment",recapSourceSegmentId!);
  await expect(sourceEntry).toHaveAttribute("data-open","true");
  await recap.getByLabel("更多本次复盘工具").click();
  await page.getByRole("button", { name: "问问这次相处" }).click();
  await page.getByRole("textbox", { name: "你的问题" }).fill("这次相处记录了什么？");
  await page.getByRole("button", { name: "发送" }).click();
  await expect(page.getByText("这次相处里记录了一条可以回到文字稿核对的内容。")).toBeVisible();
  expect(qaRequests).toHaveLength(1);
  expect(qaRequests[0]).toMatchObject({
    uploadId: uploadReceipt.uploadId,
    scope: "current",
    promptPresetId: "date"
  });
  expect(Object.keys(qaRequests[0]).filter((key) => /model|provider/iu.test(key))).toEqual([]);
  const requestedSegmentIds = new Set(qaRequests[0].segments.map((segment) => segment.id));
  expect(requestedSegmentIds.size).toBeGreaterThan(0);
  expect([...requestedSegmentIds].every((segmentId) => segmentIds.includes(segmentId))).toBe(true);
  const evidence = page.getByRole("region", {name:"回答依据"});
  await evidence.getByRole("button", {name:/查看原话/u}).click();
  await page.getByRole("button", {name:/查看完整文字稿/u}).click();
  await expect(page.getByRole("heading", {name:"完整文字稿"})).toBeVisible();
  await expect(page.locator('.qa-segment[data-target="true"]')).toContainText(qaRequests[0].segments[0].text);
  await page.screenshot({ path: `${artifactDir}/phase-a-qa-answer-source.png`, fullPage: true });
  progress(10, 20, "current/date QA request and deterministic NDJSON citation passed");

  // Use the browser session for Secure cookies on a production loopback origin.
  const serverDayStatus = await page.evaluate(async id =>
    (await fetch(`/api/days/${encodeURIComponent(id)}`, {cache:"no-store"})).status, uploadReceipt.uploadId);
  expect(serverDayStatus).toBe(404);
  await page.reload();
  await expect(recap).toBeVisible();
  progress(11, 20, "reload restored the cleaned upload from the same-user browser cache");

  await logout(page);
  await login(page, firstEmail);
  await enterCompanion(page);
  await expect(openRecap).toBeVisible();
  progress(12, 20, "logout and real re-login restored the first user's local result");

  const secondUserId = await registerFixtureUser(baseURL, secondEmail);
  await logout(page);
  await login(page, secondEmail);
  await enterCompanion(page);
  await expect(page.getByRole("heading", { name: "还没有已保存的复盘" })).toBeVisible();
  await expect(openRecap).toHaveCount(0);
  const activeUserId = await page.evaluate(() => window.localStorage.getItem("daily-brief:active-user-id"));
  expect(activeUserId).toBe(secondUserId);
  expect(activeUserId).not.toBe(firstUserId);
  const secondUserIndex = await page.evaluate((userId) =>
    window.localStorage.getItem(`daily-brief:${userId}:local-day-index`), secondUserId
  );
  expect(secondUserIndex).toBeNull();
  progress(13, 20, "a second real user could not read the first user's local data");

  expect(externalRequests).toEqual([]);
  progress(14, 20, "browser external request count is zero");
  progress(15, 20, "auth APIs were never mocked");
  progress(16, 20, "upload API and inline Pipeline were never mocked");
  progress(17, 20, "Day polling API was never mocked");
  progress(18, 20, "browser-cache DELETE API was never mocked");
  progress(19, 20, "QA transport fixture was the only intercepted application API");
  progress(20, 20, `Phase A complete artifacts=${artifactDir}`);

  await context.close();
});
