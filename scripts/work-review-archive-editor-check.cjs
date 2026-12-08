// Local synthetic fixtures only. Run before/after for read-only geometry, record for one real confirmation.
const { chromium, request, expect } = require("@playwright/test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const out = path.join(root, "output/work-review-archive-a-phase1");
const records = path.join(out, "checks");
fs.mkdirSync(records, { recursive: true });
const write = (name, data) => fs.writeFileSync(path.join(records, name + ".json"), JSON.stringify(data, null, 2));
const mode = process.argv[2];
assert.ok(["before", "after", "record", "alias"].includes(mode));
const fixtures = JSON.parse(fs.readFileSync(path.join(root, "tmp/archive-a-private/accounts.json"), "utf8"));
const actor = mode === "record" || mode === "alias" ? fixtures.tests : fixtures.demo;
const id = mode === "record" ? actor.alternate : actor.meeting;
const base = "http://127.0.0.1:43872";
const endpoint = "/api/work-reviews/meetings/" + id;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const sizes = { desktop: [1440, 1000], mobile: [390, 844], short: [900, 430] };
const actionTitle = "整理下一轮检查清单";
const questionTitle = "补充样例的日期待定";
let browser, context, page, api;
const b = (name, area = page) => area.getByRole("button", { name, exact: typeof name === "string" });
const card = name => page.getByRole("article", { name, exact: true });
const edit = name => b("编辑或改类型", card(name));
const dialog = () => page.getByRole("dialog", { name: "编辑会议结果" });
const leaf = () => page.getByRole("dialog", { name: "来源核对" });
const tab = name => page.getByRole("tab", { name, exact: true });
const shot = name => page.screenshot({ path: path.join(out, "screens", name + ".png") });
const activeY = () => page.evaluate(() => scrollY);
const snapshot = async (query = endpoint) => {
  const result = await page.evaluate(async url => {
    const response = await fetch(url, { credentials: "same-origin", cache: "no-store" });
    return {status: response.status, detail: await response.json()};
  }, query);
  assert.equal(result.status, 200);
  return result.detail;
};
const roundChecks = [], frames = [], nav = [], writes = [], marks = [], readbacks = [];
const label = title => dialog().getByLabel(title, { exact: true });
const formTitle = () => label("标题");

// The observer captures the first DOM commit. rAF also measures every rendering opportunity.
function watchEditor() {
  const form = () => document.getElementById("work-candidate-editor");
  window.captureEditor = { group: null, samples: [] };
  function sample(at) {
    const state = window.captureEditor;
    if (!state.group) return;
    const el = form();
    if (!el || !el.getClientRects().length) return;
    const panel = el.closest('[role="dialog"]');
    const rect = panel.getBoundingClientRect();
    const value = name => el.elements.namedItem(name)?.value ?? null;
    const fields = Array.from(el.querySelectorAll("label")).map(l => l.querySelector("span").textContent);
    const scroll = el.parentElement;
    state.samples.push({ group: state.group, at, ms: Math.round(performance.now()*10)/10,
      top: rect.y, left: rect.x, width: rect.width, height: rect.height,
      kind: value("candidateKind"), title: value("candidateTitle"), body: value("candidateBody"),
      basis: el.querySelector("label:nth-of-type(2) select")?.value ?? null,
      owner: value("candidateOwner"), due: value("candidateDueAt"), fields,
      headerTop: panel.querySelector("header").getBoundingClientRect().top,
      footerBottom: panel.querySelector("footer").getBoundingClientRect().bottom,
      bodyHeight: scroll.clientHeight, bodyScrollHeight: scroll.scrollHeight });
  }
  new MutationObserver(() => sample("mutation")).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  function next() { sample("raf"); requestAnimationFrame(next); }
  requestAnimationFrame(next);
}
async function group(name) { await page.evaluate(n => { window.captureEditor.group = n; }, name); }
async function inspectOpen(candidate, size, name) {
  await group(name);
  await edit(candidate.title).click();
  await expect(formTitle()).toHaveValue(candidate.title);
  await pause(240);
  await group(null);
  const samples = await page.evaluate(n => window.captureEditor.samples.filter(x => x.group === n), name);
  assert.ok(samples.some(x => x.at === "raf"));
  frames.push(...samples);
  const tops = samples.map(x => x.top);
  const last = samples.at(-1);
  const correct = samples.every(x => x.kind === candidate.kind && x.title === candidate.title && x.body === candidate.body &&
    (candidate.kind === "action_item" ? x.basis === candidate.actionBasis && x.owner === (candidate.candidateOwner ?? "") &&
      x.due === (candidate.dueAt?.slice(0,10) ?? "") && x.fields.includes("行动依据") : x.owner === null && !x.fields.includes("行动依据")));
  const drift = Math.max(...tops) - Math.min(...tops);
  roundChecks.push({ size, name, samples: samples.length, firstKind: samples[0].kind, firstTop: samples[0].top, finalTop: last.top, drift, correct,
    headerTop: last.headerTop, footerBottom: last.footerBottom, bodyHeight: last.bodyHeight, bodyScrollHeight: last.bodyScrollHeight });
  if (mode === "after") {
    assert.ok(correct, "first through final state for " + name);
    assert.ok(drift <= 0.5, "panel displacement " + name + ": " + drift);
    assert.ok(last.headerTop >= 0 && last.footerBottom <= sizes[size][1]);
    if (size === "short") {
      assert.ok(last.bodyScrollHeight > last.bodyHeight);
      const lastField = dialog().locator(candidate.kind === "action_item" ? 'input[name="candidateDueAt"]' : 'textarea[name="candidateBody"]');
      await lastField.focus();
      await expect(lastField).toBeFocused();
      await expect(b("保存并确认", dialog())).toBeInViewport();
      await expect(b("关闭", dialog())).toBeInViewport();
    }
  }
}
async function geometry() {
  await page.goto(base + "/work-review/meetings/" + id);
  await edit(actionTitle).waitFor();
  const baseline = await snapshot();
  const candidates = baseline.candidates;
  const action = candidates.find(c => c.title === actionTitle);
  const question = candidates.find(c => c.title === questionTitle);
  for (const [size, [width, height]] of Object.entries(sizes)) {
    await page.setViewportSize({ width, height });
    await page.goto(base + "/work-review/meetings/" + id);
    await edit(actionTitle).waitFor();
    for (let i = 1; i <= 3; i++) {
      await inspectOpen(action, size, size + "-action-" + i);
      if (i === 1 && mode === "after") await shot("revision-after-" + size + "-editor");
      await formTitle().fill("本轮未保存草稿");
      await page.keyboard.press("Escape");
      await expect(dialog()).toHaveCount(0);
      await expect(edit(actionTitle)).toBeFocused();
    }
    await b(/^未解决问题.*展开/).click();
    await inspectOpen(question, size, size + "-question");
    await b("取消", dialog()).click();
    await inspectOpen(action, size, size + "-back-to-action");
    await b("关闭", dialog()).click();
  }
  if (mode === "after") await roundTripAndRace();
  write("editor-" + mode, { rounds: roundChecks, writes, navigations: nav, readbacks });
  write("editor-frames-" + mode, frames);
}
async function roundTripAndRace() {
  await page.setViewportSize({ width:1440,height:1000 });
  const trigger = b("查看原文和上下文", card(questionTitle));
  await trigger.focus();
  const start = await activeY();
  await trigger.press("Enter");
  await leaf().locator("blockquote").waitFor();
  await b(/在完整原文中定位/).click();
  const segment = page.locator("[data-segment-id]:focus");
  await expect(segment).toContainText("样例什么时候");
  assert.equal(await segment.evaluate(el => getComputedStyle(el).outlineStyle), "solid");
  await b(/返回当前条目/).click();
  await expect(trigger).toBeFocused();
  assert.equal(await activeY(), start);
  await expect(b(/^未解决问题.*收起/)).toBeVisible();
  readbacks.push({ check: "keyboard segment return", scrollBefore: start, scrollAfter: await activeY(), focus: "current question source", expanded: true });
  await edit(actionTitle).click();
  await formTitle().fill("往返后保留的行动草稿");
  await b("核对这条原文").click();
  await b(/在完整原文中定位/).click();
  await b(/返回当前条目/).click();
  await expect(formTitle()).toHaveValue("往返后保留的行动草稿");
  await expect(b("核对这条原文")).toBeFocused();
  // Delay a genuine, authorized read; release its real response after closing and changing candidate.
  let release, started, finished;
  const held = new Promise(resolve => { release = resolve; });
  const pending = new Promise(resolve => { started = resolve; });
  const ended = new Promise(resolve => { finished = resolve; });
  await page.route("**" + endpoint, async route => {
    const result = await route.fetch();
    started();
    await held;
    try { await route.fulfill({ response: result }); } finally { finished(); }
  }, { times: 1 });
  await b("核对这条原文").click();
  await pending;
  await expect(leaf().getByRole("status")).toHaveText("正在读取原文…");
  await b("关闭原文附页").click();
  const running = await leaf().evaluate(el => el.getAttribute("data-closing") === "true" && el.getAnimations().some(animation => animation.playState === "running"));
  assert.ok(running, "reduce while the exit animation is running");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(formTitle()).toHaveValue("往返后保留的行动草稿");
  await b("取消", dialog()).click();
  await expect(edit(actionTitle)).toBeFocused();
  await edit(questionTitle).click();
  release();
  await ended;
  await pause(300);
  await expect(leaf()).toHaveCount(0);
  await expect(formTitle()).toHaveValue(questionTitle);
  const type = dialog().getByRole("combobox", {name:"类型",exact:true});
  await expect(type).toHaveValue("open_question");
  await expect(dialog().getByRole("combobox", { name:"行动依据", exact:true })).toHaveCount(0);
  await type.selectOption("action_item");
  await expect(dialog().getByRole("combobox", { name:"行动依据", exact:true })).toBeVisible();
  await b("取消", dialog()).click();
  await expect(edit(questionTitle)).toBeFocused();
  assert.ok(await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches));
  await edit(questionTitle).press("Enter");
  await expect(type).toHaveValue("open_question");
  await page.keyboard.press("Escape");
  await edit(actionTitle).press("Enter");
  await expect(type).toHaveValue("action_item");
  await expect(formTitle()).toHaveValue(actionTitle);
  await page.keyboard.press("Escape");
  await page.emulateMedia({ reducedMotion:"no-preference" });
  readbacks.push({ check:"editor draft, real delayed source response, close, reduced motion, alternate candidate", passed:true });
  assert.equal(writes.length, 0);
}
async function alias() {
  await page.goto(base + "/work-review/meetings/" + id);
  await tab("完整原文").click();
  const before = await snapshot();
  const otherPath = "/api/work-reviews/meetings/" + actor.alternate;
  const otherBefore = await snapshot(otherPath);
  await b(/发言人显示名称.*设置/).click();
  const raw = before.transcriptSegments.find(segment => segment.speaker).speaker;
  const value = "交接记录员";
  const input = page.getByRole("textbox", {name:raw + " 的显示名称", exact:true});
  await input.fill(value);
  await input.locator("..").locator("..").getByRole("button", {name:"保存名称"}).click();
  await expect(page.getByRole("region",{name:"完整会议原文"}).getByText(value,{exact:true}).first()).toBeVisible();
  const saved = await snapshot();
  const otherAfter = await snapshot(otherPath);
  assert.ok(saved.speakerAliases.some(a => a.rawLabel === raw && a.displayLabel === value));
  assert.deepEqual(saved.transcriptSegments, before.transcriptSegments);
  assert.deepEqual(otherBefore.speakerAliases, otherAfter.speakerAliases);
  assert.equal(writes.length, 1); assert.equal(writes[0].status, 200);
  assert.equal(nav.length, 1);
  write("alias-readback",{writes, navigations:nav, rawTag:raw, displayLabel:value, originalSegmentsEqual:true, otherMeetingAliasesEqual:true});
}
async function record() {
  const start = Date.now();
  const mark = name => marks.push({ name, ms: Date.now() - start });
  await page.goto(base + "/work-review/meetings/" + id);
  await edit(actionTitle).waitFor();
  const before = await snapshot();
  const candidate = before.candidates.find(c => c.title === actionTitle && c.status === "pending_review");
  assert.ok(candidate, "Use a fresh isolated tests.alternate fixture for a new recording");
  await pause(1100);
  mark("transcript tab"); await tab("完整原文").click(); await pause(1400);
  mark("speaker settings"); await b(/发言人显示名称/).click(); await pause(1250);
  await b(/发言人显示名称/).click(); await tab("会议结果").click(); await pause(1050);
  mark("edit opens"); await group("video-open"); await edit(actionTitle).click(); await pause(1550); await group(null);
  const title = "整理下一轮检查清单（交接已核对）";
  mark("type draft"); await formTitle().fill(title); await pause(1100);
  mark("read source"); await b("核对这条原文").click(); await leaf().locator("blockquote").waitFor(); await pause(1250);
  await leaf().getByText("查看上下文", {exact:true}).click(); await pause(1100);
  mark("locate segment"); await b(/在完整原文中定位/).click(); await pause(1450);
  mark("return to draft"); await b(/返回当前条目/).click(); await expect(formTitle()).toHaveValue(title);
  await expect(b("核对这条原文")).toBeFocused(); await pause(1450);
  mark("confirm"); await b("保存并确认", dialog()).click(); await expect(card(actionTitle)).toHaveCount(0);
  await pause(1200); await b(/^已确认 2 条/).click();
  await page.getByRole("heading",{name:title}).waitFor(); await pause(1600);
  const after = await snapshot();
  assert.equal(after.findings.length, before.findings.length + 1);
  assert.ok(after.findings.some(f => f.title === title && f.body === candidate.body));
  assert.deepEqual(after.transcriptSegments, before.transcriptSegments);
  assert.deepEqual(after.todoProjections, before.todoProjections);
  assert.equal(after.meeting.reviewStatus, before.meeting.reviewStatus);
  assert.equal(writes.length, 1); assert.equal(writes[0].status, 200);
  assert.equal(nav.length, 1);
  const samples = await page.evaluate(() => window.captureEditor.samples);
  write("editor-video", { marks, writes, navigations:nav, versionBefore:before.meeting.version, versionAfter:after.meeting.version,
    findingsBefore:before.findings.length, findingsAfter:after.findings.length, linkedTodosBefore:before.linkedTodoCount,
    linkedTodosAfter:after.linkedTodoCount, transcriptEqual:true, reviewStatus:after.meeting.reviewStatus,
    candidateStatus:after.candidates.find(c => c.id === candidate.id)?.status, samples });
}
async function run() {
  api = await request.newContext({ baseURL: base });
  assert.equal((await api.post("/api/auth/login", {data:{email:actor.email, password:actor.password}})).status(), 200);
  browser = await chromium.launch();
  context = await browser.newContext({storageState:await api.storageState(), viewport:{width:1440,height:1000}, deviceScaleFactor:1,
    locale:"zh-CN", timezoneId:"Asia/Shanghai",
    ...(mode === "record" ? {recordVideo:{dir:path.join(root,"tmp/archive-videos"),size:{width:1440,height:1000}}} : {})});
  await context.addInitScript(watchEditor);
  page = await context.newPage(); page.setDefaultTimeout(10000);
  const issues = [];
  page.on("pageerror", e => issues.push(e.message));
  page.on("request", r => { if (r.isNavigationRequest() && r.resourceType() === "document") nav.push("meeting document GET"); });
  page.on("response", r => { const req = r.request(), url = new URL(r.url());
    if (url.pathname.startsWith("/api/") && req.method() !== "GET")
      writes.push({method:req.method(), path:url.pathname.replace(/\/(?:wrm_|wrc_)[^/]+/g,"/:id"),status:r.status()}); });
  if (mode === "record") await record();
  else if (mode === "alias") await alias();
  else await geometry();
  assert.deepEqual(issues, []);
  const video = mode === "record" ? page.video() : null;
  await context.close();
  if (video) await video.saveAs(path.join(root, "tmp/archive-videos/editor-review.webm"));
  console.log(mode + " passed; " + roundChecks.length + " geometry checks and " + writes.length + " business write(s)");
}
run().catch(e => { console.error(e); process.exitCode=1; }).finally(async () => { await browser?.close(); await api?.dispose(); });
