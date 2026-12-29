import { expect, test, type Page } from "@playwright/test";

// The session is real. The record and its two eligible promises are a browser fixture.
// Persistence and recovery are separate checks against the local service.
async function fixture(page: Page) {
  await page.goto("/api/auth/me");
  expect(new URL(page.url()).hostname).toMatch(/^(?:localhost|127\.\d+\.\d+\.\d+|\[::1\])$/);
  const revision = await page.evaluate(async () => {
    const auth = await fetch("/api/auth/register", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: crypto.randomUUID() + "@example.test", password: "Pw!" + crypto.randomUUID(),
        inviteCode: "date-e2e", name: "周"
      })
    });
    if (auth.status !== 201) throw Error("fixture registration failed");
    return (await fetch("/api/auth/me")).headers.get("x-session-revision");
  });
  if (!revision) throw Error("fixture session missing");
  const time = "2026-12-20T10:00:00.000Z", stamps = { createdAt: time, updatedAt: time };
  const relationship = { ...stamps, id: "r", displayName: "林夏", status: "active", version: 1 };
  const people = ["周", "林夏"].map((displayName, i) => ({
    ...stamps, id: i ? "ta" : "me", displayName, status: "confirmed", explicitlyConfirmed: true, confirmedAt: time, version: 1
  }));
  const mapping = { ...stamps, id: "m", selfPersonId: "me", companionPersonId: "ta", relationshipType: "dating", status: "confirmed", confirmedAt: time, version: 1 };
  const entry = { interactionId: "day", recordingDate: "2026-12-20" };
  const bridge = { status: "completed", attemptCount: 1, updatedAt: time, retryable: false };
  const meeting = {
    ...stamps, id: "day", relationshipId: "r", sourceUploadId: "recording", recordingDate: entry.recordingDate,
    originalName: "桥边.m4a", durationSeconds: 120, status: "confirmed", sourceState: "server_cleaned", confirmedAt: time,
    participants: [{ speakerId: "speaker", role: "self", confirmedAt: time }], version: 1, memoryBridge: bridge
  };
  const segments = ["我答应带两张洗好的照片，一起挑一张放进画册。", "我会问问书店几点开门。"].map((quote, i) => ({
    uploadId: "recording", sourceSegmentId: "s" + i, speakerId: "speaker", startSeconds: i * 20, endSeconds: i * 20 + 10,
    quote, contentDigest: String(i).repeat(64)
  }));
  const items = segments.map((part, i) => ({
    id: "item" + i, interactionId: "day", kind: "promise", proposedText: part.quote, displayedText: part.quote,
    disposition: "kept", version: 1, sortOrder: i, evidence: [{ ...part, id: "e" + i, recapItemId: "item" + i, createdAt: time }]
  }));
  const promises = items.map((item, i) => ({
    ...stamps, id: "p" + i, relationshipId: "r", originatingRecapItemId: item.id, text: item.proposedText,
    status: "open", version: 1, evidence: item.evidence
  }));
  const view = { relationship, interactions: [{ ...meeting, recapItems: items }], promises };
  const discussion = {
    ...stamps, id: "plan", relationshipId: "r", title: "周日看展", status: "active", version: 1, interactionIds: [],
    allowRetained: false, messages: [], items: [], events: [], generationStatus: "idle", intent: "", date: null, constraints: []
  };
  const writes: string[] = [];
  let release!: () => void;
  const timeline = new Promise<void>(resolve => { release = resolve; });
  const origin = new URL(page.url()).origin;
  await page.route("**/api/**", async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname;
    if (url.origin !== origin) return route.abort();
    if (path.startsWith("/api/auth/")) return route.continue();
    const send = (json: unknown) => route.fulfill({ json, headers: { "x-session-revision": revision } });
    if (req.method() !== "GET") {
      writes.push(req.method() + " " + path.split("/").at(-1));
      if (path.endsWith("/promises/p0") && req.method() === "PATCH" && req.postDataJSON().status === "done") {
        Object.assign(promises[0], { status: "done", version: 2, resolvedAt: time });
        return send({ view });
      }
      return route.abort();
    }
    if (path.endsWith("/relationships")) return send({ relationships: [relationship] });
    if (path.endsWith("/view")) return send(url.searchParams.has("scope")
      ? { summary: { ...view, interactions: [{ ...meeting, promiseRecapItems: items }] } } : { view });
    if (path.endsWith("/people")) return send({ people });
    if (path.endsWith("/self")) return send({ selfBinding: { personId: "me", status: "active", version: 1, setAt: time, clearedAt: null, updatedAt: time } });
    if (path.endsWith("/memory-review")) return send({ review: {
      mapping, retention: { ...stamps, enabled: true, enabledAt: time, disabledAt: null, version: 1 },
      interactions: [{ ...entry, sourceUploadId: "recording", sourceState: "server_cleaned", status: bridge.status, attemptCount: 1, updatedAt: time, selectionCount: 2, unknownCount: 0 }]
    } });
    if (path.endsWith("/person-source-catalog")) return send({
      relationshipId: "r", companionPersonId: "ta", mappingVersion: 1, status: "ready",
      sources: segments.map((part, i) => ({ ...part, ...entry, evidenceSnapshotId: "e" + i, subject: "both" }))
    });
    if (path.endsWith("/memories")) return send({ person: people[path.includes("/ta/") ? 1 : 0], memories: [] });
    if (path.endsWith("/timeline")) { await timeline; return send({ person: people[1], timeline: [] }); }
    if (path.endsWith("/preparations")) return send({ preparations: [discussion], availableSources: [] });
    if (path.endsWith("/preparations/plan")) return send({ view: discussion });
    return route.abort();
  });
  return { writes, release, discussion };
}

test.describe("人物约定", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  for (const filtered of [false, true]) test((filtered ? "筛选" : "直达") + "期间档案在按住时到达，点击仍到达原约定", async ({ page, context }) => {
    const { writes, release } = await fixture(page);
    const response = page.waitForResponse(r => new URL(r.url()).pathname.endsWith("/timeline"));
    await page.goto("/date-companion/a/people/ta?section=archive" + (filtered ? "" : "&filter=promise"));
    if (filtered) await page.getByRole("button", { name: "明确约定" }).tap();
    const control = page.locator("[data-index-rail] .ix-promise").first();
    await expect(control).toHaveAccessibleName(/标为已完成.*照片/);
    await expect(page.getByText(/正在读取人物档案/)).toBeVisible();
    await control.scrollIntoViewIfNeeded();
    const point = await control.evaluate(el => {
      const b = el.getBoundingClientRect(), x = b.x + b.width / 2, y = b.y + b.height / 2;
      if (!el.contains(document.elementFromPoint(x, y))) throw Error("touch center obstructed");
      return { x, y };
    });
    const cdp = await context.newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    await page.waitForTimeout(20);
    release();
    await (await response).finished();
    await page.waitForTimeout(160);
    expect(writes).toEqual([]);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(control).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText(/正在读取人物档案/)).toBeHidden();
    expect(writes).toEqual(["PATCH p0"]);
  });
});

test("打开删除确认时即有安全焦点，取消后还原来源", async ({ page }) => {
  const { writes } = await fixture(page);
  await page.goto("/date-companion/a/prepare?preparation=plan");
  const more = page.getByRole("button", { name: "更多讨论操作" });
  await more.focus();
  await page.keyboard.press("Enter");
  const modal = page.getByRole("dialog");
  await expect(modal.getByRole("button", { name: "关闭" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  const ask = modal.getByRole("button", { name: "删除这段讨论" });
  await expect(ask).toBeFocused();
  await page.keyboard.press("Enter");
  const keep = modal.getByRole("button", { name: "先留着" });
  await expect(keep).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(ask).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();
  expect(writes).toEqual([]);
});

test.describe("手帐的版本和反馈", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("409 先核对版本，继续编辑不写入", async ({ page }) => {
    const { discussion } = await fixture(page);
    const item = { id: "one", status: "selected", text: "三点", sources: [], createdAt: discussion.createdAt };
    const view = { ...discussion, items: [item] };
    const versions: number[] = [];
    let release!: () => void;
    const reading = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/api/date-companion/preparations**", async route => {
      if (route.request().method() === "PATCH") {
        const { expectedVersion, text } = route.request().postDataJSON();
        versions.push(expectedVersion);
        if (versions.length === 1) {
          view.version++; item.text = "五点";
          return route.fulfill({ status: 409, json: { error: "version_conflict", currentVersion: view.version } });
        }
        view.version++; item.text = text;
      }
      if (!route.request().url().endsWith("/plan")) return route.fulfill({ json: { preparations: [view], availableSources: [] } });
      if (view.version === 2) await reading;
      return route.fulfill({ json: { view } });
    });
    await page.goto("/date-companion/a/prepare?preparation=plan");
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await button("这条准备的更多操作").tap();
    await button("修改").tap();
    const input = page.getByLabel("修改这条准备");
    await input.fill("四点");
    await button("保存修改").tap();
    const comparison = page.locator(".prep-conflict");
    await expect(comparison).toBeVisible();
    await expect(comparison).not.toContainText("三点");
    release();
    await expect(comparison).toContainText("五点");
    await button("按最新版本继续编辑").tap();
    await expect(comparison).toHaveCount(0);
    await expect(input).toHaveValue("四点");
    expect(versions).toEqual([1]);
    await button("保存修改").tap();
    await expect(page.locator(".prep-note-text")).toHaveText("四点");
    expect(versions).toEqual([1, 2]);
  });

  test("续聊清除暂停，停止等待的提示不盖住入口", async ({ page }) => {
    const { discussion } = await fixture(page);
    let attempts = 0;
    await page.route("**/api/date-companion/preparations**", async route => {
      const req = route.request();
      if (req.method() === "GET") return route.fulfill({ json: { preparations: [discussion], availableSources: [], view: discussion } });
      if (req.method() === "PATCH") discussion.status = "paused";
      else if (++attempts === 1) discussion.status = "active";
      else return;
      discussion.version++;
      return route.fulfill({ json: { view: discussion } });
    });
    await page.goto("/date-companion/a/prepare?preparation=plan");
    await page.getByRole("tab", { name: "继续聊聊" }).tap();
    const more = page.getByRole("button", { name: "更多讨论操作" });
    await more.tap();
    const pause = page.getByRole("button", { name: "暂停这段讨论" });
    await pause.tap();
    const send = async () => {
      await page.locator("#prep-input").fill("看展之后呢？");
      await page.getByRole("button", { name: /^发送/ }).tap();
    };
    await expect(page.locator(".prep-status")).toContainText("暂停");
    await send();
    await more.tap();
    await expect(pause).toBeEnabled();
    await page.keyboard.press("Escape");
    await expect(page.locator(".prep-status")).not.toContainText("暂停");
    await send();
    await page.getByRole("button", { name: "先不等回复" }).tap();
    const message = page.getByText(/已停止等待/);
    await expect(message).toBeVisible();
    const text = (await message.boundingBox())!;
    for (const name of ["聊过的", "过往线索"]) {
      const entry = page.getByRole("button", { name });
      const box = (await entry.boundingBox())!;
      expect(text.y + text.height <= box.y || text.x + text.width <= box.x).toBeTruthy();
      await entry.tap();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.keyboard.press("Escape");
    }
  });
});
