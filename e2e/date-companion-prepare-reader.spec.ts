import { expect, test } from "@playwright/test";

// Use a real disposable session and read-only synthetic responses. All actions
// below (including choosing a review and closing it) must remain write-free.
test("手帐快览核对原句后能回到同一个位置，未发稿仍在", async ({ page, baseURL }) => {
  if (!baseURL || !/^127\.\d+\.\d+\.\d+$/.test(new URL(baseURL).hostname)) throw Error("Local fixture only");
  const origin = new URL(baseURL).origin;
  await page.goto("/api/auth/me");
  const { uid, revision } = await page.evaluate(async () => {
    const registration = await fetch("/api/auth/register", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
        email: crypto.randomUUID() + "@example.test", password: "Aa!" + crypto.randomUUID(),
        inviteCode: "date-e2e", name: "周"
      })
    });
    if (registration.status !== 201) throw Error("Fixture setup failed");
    return { uid: (await registration.json()).user.id,
      revision: (await fetch("/api/auth/me")).headers.get("x-session-revision") };
  });
  if (!revision) throw Error("Fixture session missing");

  const time = "2026-12-16T14:00:00.000Z", recordingDate = time.slice(0, 10);
  const metadata = { version: 1, createdAt: time, updatedAt: time };
  const quote = "下次带上照片，一起选一张。";
  const upload = { id: "roll", recordingDate, originalName: "选照片.m4a", createdAt: time,
    status: "ready", durationSeconds: 80, mimeType: "audio/mp4", sizeBytes: 9000 };
  await page.evaluate(({ uid, upload, quote }) => {
    const prefix = "daily-brief:" + uid + ":";
    localStorage.setItem("daily-brief:active-user-id", uid);
    localStorage.setItem(prefix + "local-day-index", JSON.stringify([{ ...upload, uploadId: upload.id }]));
    localStorage.setItem(prefix + "local-day:" + upload.id, JSON.stringify({
      upload, job: { id: "j", uploadId: upload.id, status: "ready", progress: 100 },
      segments: [{ id: "seg", uploadId: upload.id, speaker: "speaker_a", startSeconds: 68, endSeconds: 73,
        text: quote, confidence: 0.98, sceneLabels: ["unknown"], valueLabels: [] }],
      audioInsights: [], semanticSegments: [], briefItems: [], relationshipSignals: [], proactiveInsights: [], speakerAliases: {}
    }));
  }, { uid, upload, quote });

  const relationship = { ...metadata, id: "r", displayName: "林夏", status: "active" };
  const people = ["周", "林夏"].map((displayName, index) => ({
    ...metadata, id: index ? "ta" : "me", displayName, status: "confirmed", explicitlyConfirmed: true, confirmedAt: time
  }));
  const mapping = { ...metadata, id: "map", selfPersonId: "me", companionPersonId: "ta", relationshipType: "dating",
    status: "confirmed", confirmedAt: time };
  const memoryBridge = { status: "completed", attemptCount: 1, updatedAt: time, retryable: false };
  const evidence = [{ id: "e", recapItemId: "i", uploadId: upload.id, sourceSegmentId: "seg",
    speakerId: "local_speaker_a", startSeconds: 68, endSeconds: 73, quote, contentDigest: "e".repeat(64), createdAt: time }];
  const item = { id: "i", interactionId: "visit", kind: "promise", disposition: "kept",
    displayedText: "下次带照片", proposedText: "下次带照片", version: 1, sortOrder: 0, evidence };
  const memory = {
    date: recordingDate, subjectPersonIds: ["me"], shared: false,
    memory: { ...metadata, id: "memory", title: item.displayedText, summary: item.displayedText,
      type: "commitment", status: "active", date: recordingDate },
    evidenceLinks: [{ contentDigest: evidence[0].contentDigest, personEvidence: evidence[0], memoryEvidence: {
      id: "e", date: recordingDate, uploadId: upload.id, sourceId: "seg", quote
    } }],
    sourceAttribution: { origin: "direct_conversation", statement: "来自当时的相处录音", date: recordingDate }
  };
  const interaction = { ...metadata, id: "visit", relationshipId: "r", recordingDate,
    sourceUploadId: upload.id, originalName: upload.originalName, durationSeconds: 80, status: "confirmed",
    confirmedAt: time, sourceState: "server_cleaned", memoryBridge, participants: [{ speakerId: "local_speaker_a", role: "self", confirmedAt: time }] };
  const view = { relationship, interactions: [{ ...interaction, recapItems: [item] }],
    promises: [{ ...metadata, id: "p", relationshipId: "r", originatingRecapItemId: item.id,
      text: item.displayedText, status: "open", evidence }] };
  const discussion = { ...metadata, id: "plan", relationshipId: "r", currentMeetingId: "plan",
    title: "周末", status: "active", date: "2026-12-20", interactionIds: [], allowRetained: false,
    items: [1, 2, 3].map(i => ({ id: "n" + i, text: "准备第 " + i + " 条", status: "selected",
      meetingId: "plan", sources: [], sourceMessageId: "m", createdAt: time })),
    messages: [], events: [], generationStatus: "idle", intent: "", constraints: [] };
  const writes: string[] = [];
  await page.route("**/api/**", async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname;
    if (url.origin !== origin) return route.abort();
    if (path.startsWith("/api/auth/")) return route.continue();
    if (request.method() !== "GET") { writes.push(path); return route.abort(); }
    const send = (json: unknown) => route.fulfill({ json, headers: { "x-session-revision": revision } });
    if (path.endsWith("/relationships")) return send({ relationships: [relationship] });
    if (path.endsWith("/view")) return send(url.searchParams.has("scope")
      ? { summary: { ...view, interactions: [{ ...interaction, promiseRecapItems: [item] }] } } : { view });
    if (path.endsWith("/memory-review")) return send({ review: { mapping, interactions: [{
      status: "completed", attemptCount: 1, updatedAt: time, recordingDate, interactionId: "visit", sourceUploadId: upload.id,
      sourceState: "server_cleaned", selectionCount: 1, unknownCount: 0
    }], retention: { ...metadata, enabled: true, enabledAt: time, disabledAt: null } } });
    if (path.endsWith("/people")) return send({ people });
    if (path.endsWith("/self")) return send({ selfBinding: { personId: "me", status: "active", version: 1,
      setAt: time, clearedAt: null, updatedAt: time } });
    if (path.endsWith("/person-source-catalog")) return send({ relationshipId: "r", companionPersonId: "ta",
      mappingVersion: 1, status: "ready", sources: [] });
    if (path.endsWith("/memories") || path.endsWith("/timeline")) {
      const person = people[path.includes("/ta/") ? 1 : 0], rows = person.id === "me" ? [memory] : [];
      return send(path.endsWith("/timeline") ? { person, timeline: rows } : { person, memories: rows });
    }
    if (path.endsWith("/preparations")) return send({ preparations: [discussion],
      availableSources: [{ id: "visit", recordingDate, title: "选照片", reviewAvailable: true }] });
    if (path.endsWith("/preparations/plan")) return send({ view: discussion });
    return route.abort();
  });

  const draft = "周末去河边走走。";
  await page.goto("/date-companion/a/prepare?preparation=plan");
  const input = page.locator("#prep-input");
  await input.fill(draft);
  await page.getByRole("button", { name: "关联复盘" }).click();
  await page.getByRole("radio").first().check();
  await expect(page.getByRole("dialog")).toContainText("3 条准备会移到「以前留下的」");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "回来记一下" }).click();
  await expect(input).toHaveAccessibleDescription(/日期先待定.+3 条准备/);
  await page.getByRole("button", { name: "取消记反馈" }).click();
  await page.getByRole("link", { name: /见面前看一眼/ }).click();
  const group = page.locator("[data-card-kind=promise]"), quoteSummary = group.locator("details summary");
  await group.locator(":scope > summary").press("Enter");
  await quoteSummary.press("Space");
  await expect(quoteSummary).toHaveAttribute("aria-expanded", "true");
  await expect(quoteSummary).toContainText("收起");
  const jump = group.getByRole("button", { name: "在完整文字稿中查看" });
  await jump.click();
  await expect(page.getByRole("dialog")).toContainText("1:08");
  await page.keyboard.press("Escape");
  await expect(jump).toBeFocused();
  await expect(quoteSummary).toHaveAttribute("aria-expanded", "true");
  await page.getByRole("link", { name: "回到相处讨论" }).click();
  await expect(input).toHaveValue(draft);
  expect(writes).toEqual([]);
});
