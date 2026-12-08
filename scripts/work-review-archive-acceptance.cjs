// Use a separate Chromium profile with the application's authenticated HTTP routes.
const { chromium, request, expect } = require("@playwright/test");
const fs = require("node:fs"), path = require("node:path"), assert = require("node:assert/strict"), { randomUUID } = require("node:crypto");
const root = path.resolve(__dirname, ".."), out = path.join(root, "output/work-review-archive-a-phase1");
const accounts = JSON.parse(fs.readFileSync(path.join(root, "tmp/archive-a-private/accounts.json"), "utf8"));
const base = "http://127.0.0.1:43872", work = "/api/work-reviews", mode = process.argv[2] || "motion";
const actor = mode === "screens" || mode === "zoom" ? accounts.demo : accounts.tests;
const meetingPath = "/work-review/meetings/" + actor.meeting;
const mk = (dir) => fs.mkdirSync(dir, { recursive: true });
mk(out);
mk(path.join(out, "screens"));
mk(path.join(root, "tmp/archive-videos"));
let browser, context, page, log = [], stage = mode, failed;
const note = (s, v = true) => { log.push({ check: s, result: v }); console.log(s); };
const apiPath = id => work + "/meetings/" + id;
const api = async (method, url, body) => {
    return page.evaluate(async ({ method, url, body }) => {
        const response = await fetch(url, { method, credentials: "same-origin", headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
        return { status: response.status, body: await response.json() };
    }, { method, url, body });
};
const detail = async (id = actor.meeting) => { const v = await api("GET", apiPath(id)); assert.equal(v.status, 200); return v.body; };
const go = async (route) => { await page.goto(base + route); await page.locator("main h1").waitFor(); };
const button = (name, where = page) => where.getByRole("button", { name, exact: typeof name === "string" });
const tab = (name) => page.getByRole("tab", { name, exact: true });
const leaf = () => page.getByRole("dialog", { name: "来源核对" });
const candidate = (title) => page.getByRole("article", { name: title, exact: true });
const source = () => button("查看原文和上下文", candidate("整理下一轮检查清单"));
const dialog = (name) => page.getByRole("dialog", { name, exact: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const snap = async (name) => { await page.evaluate(() => document.fonts.ready); await sleep(270); await page.screenshot({ path: path.join(out, "screens", name + ".png") }); };
async function login() {
    const client = await request.newContext({ baseURL: base });
    const response = await client.post("/api/auth/login", { data: { email: actor.email, password: actor.password } });
    assert.equal(response.status(), 200);
    const state = await client.storageState();
    await client.dispose();
    if (mode === "zoom") {
        context = await chromium.launchPersistentContext(path.join(root, "tmp", "archive-zoom-" + randomUUID()), { channel: "chrome", headless: true, viewport: null, args: ["--window-size=1440,1000"], locale: "zh-CN" });
        await context.addCookies(state.cookies);
        browser = context.browser();
    }
    else {
        browser = await chromium.launch({ headless: true });
        context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1, locale: "zh-CN", timezoneId: "Asia/Shanghai", storageState: state,
            ...(mode === "meeting" ? { recordVideo: { dir: path.join(root, "tmp/archive-videos"), size: { width: 1440, height: 1000 } } } : {}) });
    }
    page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on("pageerror", error => { log.push({ pageError: error.message }); });
    page.on("response", res => { const u = new URL(res.url()); if (u.pathname.startsWith(work) && res.request().method() !== "GET")
        log.push({ method: res.request().method(), path: u.pathname, status: res.status() }); });
}
async function zoom() {
    const settings = await context.newPage();
    await settings.goto("chrome://settings/appearance");
    const control = settings.locator("select#zoomLevel");
    await control.selectOption({ label: "100%" });
    await go("/work-review");
    await button("新建待办").waitFor();
    const metrics = () => page.evaluate(() => ({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio, visualScale: visualViewport.scale, overflow: document.documentElement.scrollWidth > innerWidth }));
    const normal = await metrics();
    await control.selectOption({ label: "200%" });
    await expect.poll(async () => (await metrics()).dpr).toBe(2 * normal.dpr);
    const enlarged = await metrics();
    assert.ok(Math.abs(enlarged.w * 2 - normal.w) <= 2);
    assert.ok(!enlarged.overflow);
    assert.equal(enlarged.visualScale, 1);
    await snap("native-200-today");
    await go(meetingPath);
    await source().click();
    await leaf().locator("blockquote").waitFor();
    await snap("native-200-source");
    assert.ok(!(await metrics()).overflow);
    await page.keyboard.press("Escape");
    await leaf().waitFor({ state: "detached" });
    await expect(source()).toBeFocused();
    note("native Chrome settings 100% to 200%, Today and source, Escape focus", { normal, enlarged });
    await control.selectOption({ label: "100%" });
    await settings.close();
}
async function screens() {
    for (const [size, width, height] of [["desktop", 1440, 1000], ["mobile", 390, 844]]) {
        await page.setViewportSize({ width, height });
        await go("/work-review");
        await button("核对本轮验收清单").waitFor();
        await snap(size + "-today");
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await go(meetingPath);
        await source().waitFor();
        await snap(size + "-results");
        await source().click();
        await leaf().locator("blockquote").waitFor();
        await sleep(250);
        await snap(size + "-source");
        await button("关闭原文附页").click();
        await leaf().waitFor({ state: "detached" });
        await button("编辑或改类型", candidate("整理下一轮检查清单")).click();
        await dialog("编辑会议结果").waitFor();
        await snap(size + "-edit");
        await button("取消", dialog("编辑会议结果")).click();
        note(size + " screenshots");
    }
}
async function motion() {
    await go(meetingPath);
    await source().waitFor();
    const session = await context.newCDPSession(page);
    await session.send("DOM.enable");
    await session.send("CSS.enable");
    const doc = await session.send("DOM.getDocument");
    for (const sel of ["main h1", "article h3", "article > p"]) {
        const { nodeId } = await session.send("DOM.querySelector", { nodeId: doc.root.nodeId, selector: sel });
        note("platform font " + sel, (await session.send("CSS.getPlatformFontsForNode", { nodeId })).fonts);
    }
    const expand = button(/^未解决问题.*展开/), mainTitle = page.locator("main h1");
    await page.evaluate(() => document.fonts.ready);
    await expand.scrollIntoViewIfNeeded();
    await sleep(250);
    const beforeH = await expand.boundingBox();
    const beforeScroll = await page.evaluate(() => scrollY);
    await expand.click();
    const afterH = await button(/^未解决问题.*收起/).boundingBox();
    note("expansion geometry", { beforeH, afterH, beforeScroll, afterScroll: await page.evaluate(() => scrollY) });
    assert.ok(Math.abs(beforeH.y - afterH.y) < 2);
    note("expand trigger stays anchored", afterH.y - beforeH.y);
    const rec = await page.evaluate(() => {
        const target = document.querySelector("[data-candidate] h3");
        const lines = document.createRange();
        lines.selectNodeContents(target);
        window.archFrames = [];
        let id;
        function record(t) {
            const l = document.querySelector('[role=dialog][aria-label=来源核对]'), r = l?.getBoundingClientRect();
            const b = target.getBoundingClientRect();
            window.archFrames.push({ t, scroll: scrollY, head: [b.x, b.y, b.width, b.height], lines: lines.getClientRects().length, leaf: r ? [r.width, r.height, Number(getComputedStyle(l).opacity), l.innerText.length, !!l.dataset.closing] : null });
            id = requestAnimationFrame(record);
        }
        id = requestAnimationFrame(record);
        window.endArchiveFrames = () => cancelAnimationFrame(id);
        return scrollY;
    });
    const baseHeight = await candidate("整理下一轮检查清单").locator("h3").boundingBox();
    for (let i = 0; i < 3; i++) {
        await source().click();
        await leaf().locator("blockquote").waitFor();
        await sleep(250);
        await button("关闭原文附页").click();
        await leaf().waitFor({ state: "detached" });
        await expect(source()).toBeFocused();
    }
    await source().click();
    await leaf().locator("blockquote").waitFor();
    await button("关闭原文附页").click();
    await source().click({ force: true });
    await leaf().locator("blockquote").waitFor();
    await sleep(230);
    const other = button("查看原文和上下文", candidate("补充样例的日期待定"));
    await other.click();
    await expect(leaf().locator("blockquote")).toContainText("样例什么时候");
    await expect(leaf().locator("h3")).toHaveText("补充样例的日期待定");
    await button("关闭原文附页").click();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await leaf().waitFor({ state: "detached" });
    await expect(other).toBeFocused();
    await source().click();
    await leaf().locator("blockquote").waitFor();
    assert.equal(await leaf().evaluate(el => el.getAnimations().some(a => a.playState === "running")), false);
    await page.keyboard.press("Escape");
    await leaf().waitFor({ state: "detached" });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const frames = await page.evaluate(() => { window.endArchiveFrames(); return window.archFrames; });
    fs.writeFileSync(path.join(out, "animation-frames.json"), JSON.stringify(frames));
    assert.ok(frames.every(f => Math.abs(f.head[2] - baseHeight.width) < 1 && Math.abs(f.head[3] - baseHeight.height) < 1));
    const closingFrames = frames.filter(f => f.leaf?.[4]);
    assert.ok(closingFrames.some(f => f.leaf[2] < .5 && f.leaf[3] > 35));
    note("three open/close cycles, reversal, live reduced motion and source switch", { frames: frames.length, exitFrames: closingFrames.length, headingWidth: baseHeight.width, exitSizeVariation: [...new Set(closingFrames.map(f => f.leaf[0] + "x" + f.leaf[1]))] });
    await source().click();
    await leaf().locator("blockquote").waitFor();
    await leaf().getByText("查看上下文", { exact: true }).click();
    await expect(leaf()).toContainText("这次先核对四条样例");
    await button(/在完整原文中定位/).click();
    await expect(tab("完整原文")).toHaveAttribute("aria-selected", "true");
    assert.ok(await page.locator("[data-segment-id]:focus").count());
    await button(/返回当前条目/).click();
    await expect(source()).toBeFocused();
    await expect(button(/^未解决问题.*收起/)).toHaveAttribute("aria-expanded", "true");
    note("transcript return restores source focus and expanded group");
    const edit = dialog("编辑会议结果");
    await button("编辑或改类型", candidate("整理下一轮检查清单")).click();
    await edit.getByLabel("标题", { exact: true }).fill("保留草稿的核对记录");
    await button("核对这条原文", edit).click();
    await leaf().locator("blockquote").waitFor();
    await button(/在完整原文中定位/).click();
    await button(/返回当前条目/).click();
    await expect(edit.getByLabel("标题", { exact: true })).toHaveValue("保留草稿的核对记录");
    await expect(button("核对这条原文", edit)).toBeFocused();
    await button("取消", edit).click();
    note("draft and its focus survive full-transcript visit");
    await tab("会议结果").focus();
    await page.keyboard.press("ArrowRight");
    await expect(tab("待办")).toBeFocused();
    await page.keyboard.press("Home");
    await expect(tab("会议结果")).toBeFocused();
    await page.setViewportSize({ width: 900, height: 430 });
    await source().click();
    await leaf().locator("blockquote").waitFor();
    const b = await button("关闭原文附页").boundingBox();
    assert.ok(b.y >= 0 && b.y + b.height <= 430);
    await page.keyboard.press("Escape");
    note("keyboard indexes and short-window close");
    assert.equal(log.filter(l => l.method).length, 0);
    note("inspection caused zero business submissions");
}
async function todo() {
    await go("/work-review");
    await button("核对本轮验收清单").waitFor();
    const title = "归档验收 " + Date.now().toString().slice(-6), edited = title + " · 已校对";
    await button("新建待办").click();
    let d = dialog("新建待办");
    await expect(d.getByRole("checkbox", { name: "加入今天" })).toBeChecked();
    await d.getByLabel("标题", { exact: true }).fill(title);
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    await d.getByLabel("当前计划日期").fill(day);
    await button("创建待办", d).click();
    await button(title).waitFor();
    const row = () => page.getByRole("listitem").filter({ has: button(title) });
    await row().locator("summary").click();
    await button("移出今天", row()).click();
    await expect(button("加入今天", row())).toBeVisible();
    await button("加入今天", row()).click();
    await expect(row().getByRole("checkbox")).toBeVisible();
    await button(title).click();
    await button("编辑", dialog("待办详情")).click();
    d = dialog("编辑待办");
    await d.getByLabel("标题", { exact: true }).fill(edited);
    await button("保存修改", d).click();
    await button(edited).waitFor();
    await page.getByRole("checkbox", { name: "完成：" + edited }).click();
    await expect(button(edited)).toHaveCount(0);
    await page.reload();
    await button("核对本轮验收清单").waitFor();
    const list = await api("GET", work + "/todos?view=completed&day=" + day);
    assert.equal(list.status, 200);
    assert.ok(list.body.todos.some(t => t.title === edited && t.status === "completed"));
    note("create, remove, add, edit, complete and refreshed readback");
    await page.getByRole("link", { name: "查看全部待办" }).click();
    await expect(page).toHaveURL(/work-review\/todos/);
    await page.getByRole("link", { name: "今天", exact: true }).click();
    for (const [name, route] of [["会议", "meetings"], ["项目", "projects"], ["周回顾", "weekly"]]) {
        const nav = page.getByRole("navigation", { name: "工作复盘" });
        await nav.getByRole("link", { name, exact: true }).click();
        await expect(page).toHaveURL(new RegExp("/work-review/" + route + "(?:[?].*)?$"));
        await page.locator("main h1").waitFor();
        await nav.getByRole("link", { name: "今天", exact: true }).click();
        await expect(page).toHaveURL(/\/work-review$/);
        await button("新建待办").waitFor();
    }
    note("meetings, todos, projects and weekly round trips");
}
async function partial() {
    await go("/work-review");
    await button("新建待办").click();
    let d = dialog("新建待办");
    const first = "关联验收 " + Date.now(), title = "整理两方反馈并核对交付清单".repeat(6);
    await d.getByLabel("标题", { exact: true }).fill(first);
    await button("创建待办", d).click();
    await button(first).click();
    await button("编辑", dialog("待办详情")).click();
    d = dialog("编辑待办");
    await d.getByLabel("标题", { exact: true }).fill(title);
    await button(/^关联项目/, d).click();
    await d.getByRole("checkbox", { name: "交付核对" }).check();
    let fields = 0;
    page.on("request", r => { if (r.method() === "PATCH" && /\/todos\/[^/]+$/.test(new URL(r.url()).pathname))
        fields++; });
    await page.route(new RegExp("/todos/[^/]+/projects$"), route => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "work_review_unavailable" }) }), { times: 1 });
    await button("保存修改", d).click();
    await expect(d.getByText(/待办内容已保存/).first()).toBeVisible();
    const day = await page.locator("main header time").getAttribute("datetime");
    let rows = (await api("GET", work + "/todos?view=today&day=" + day)).body.todos;
    let item = rows.find(x => x.title === title);
    assert.ok(item);
    assert.equal(item.projects?.length ?? 0, 0);
    await expect(d.getByLabel("标题", { exact: true })).toHaveValue(title);
    await button("保存修改", d).click();
    await d.waitFor({ state: "detached" });
    let saved = (await api("GET", work + "/todos/" + item.id)).body.todo;
    assert.deepEqual(saved.projects.map(p => p.id), [actor.secondProject]);
    assert.equal(fields, 1);
    await page.setViewportSize({ width: 390, height: 844 });
    await button(title).waitFor();
    assert.ok((await button(title).boundingBox()).height > 45);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.getByRole("checkbox", { name: "完成：" + title }).click();
    await expect(button(title)).toHaveCount(0);
    note("partial real field save, controlled association failure, preserved draft, real association-only retry; long mobile title");
}
async function meeting() {
    const started = Date.now();
    const mark = name => note("recording: " + name, Date.now() - started);
    await go(meetingPath);
    await source().waitFor();
    const initial = await detail();
    const baseline = initial.linkedTodoCount;
    await tab("完整原文").click();
    await sleep(500);
    await tab("待办").click();
    await sleep(430);
    await tab("会议结果").click();
    await sleep(440);
    mark("expand");
    await button(/^未解决问题.*展开/).click();
    await sleep(520);
    await button(/^未解决问题.*收起/).click();
    await sleep(410);
    mark("source enter");
    await source().click();
    await leaf().locator("blockquote").waitFor();
    await sleep(610);
    await leaf().getByText("查看上下文", { exact: true }).click();
    await sleep(510);
    mark("source exit");
    await button("关闭原文附页").click();
    await sleep(470);
    await source().click();
    await leaf().locator("blockquote").waitFor();
    await button(/在完整原文中定位/).click();
    await sleep(460);
    await button(/返回当前条目/).click();
    await expect(source()).toBeFocused();
    mark("returned to source trigger");
    await sleep(430);
    const edited = "整理下一轮检查清单（已核对）";
    await button("编辑或改类型", candidate("整理下一轮检查清单")).click();
    let d = dialog("编辑会议结果");
    await d.getByLabel("标题", { exact: true }).fill(edited);
    await sleep(620);
    mark("confirm");
    await button("保存并确认", d).click();
    await expect(button(/^已确认 2 条/)).toBeVisible();
    await sleep(470);
    let current = await detail();
    assert.equal(current.linkedTodoCount, baseline);
    assert.ok(current.findings.some(f => f.title === edited));
    assert.deepEqual(initial.transcriptSegments, current.transcriptSegments);
    note("review creates one finding and zero todos; canonical transcript unchanged");
    for (const name of ["补充样例的日期待定", "保留旧版对照"]) {
        const card = candidate(name);
        if (!await card.isVisible())
            await button(name === "补充样例的日期待定" ? /^未解决问题.*展开/ : /^建议.*展开/).click();
        await button("忽略", card).click();
        await expect(card).toHaveCount(0);
    }
    current = await detail();
    assert.equal(current.meeting.reviewStatus, "in_progress");
    assert.equal(current.findings.length, initial.findings.length + 1);
    await button("完成本次会议整理").click();
    await page.getByText("本次会议已经整理完成", { exact: true }).waitFor();
    note("ignores and explicit meeting completion");
    const f = (await detail()).findings.find(x => x.title === edited);
    const findCard = page.getByRole("heading", { name: edited }).locator("..").locator("..");
    await button("加入我的待办", findCard).click();
    d = dialog("从会议结果创建待办");
    await button("创建待办", d).click();
    await button("查看待办", findCard).waitFor();
    await page.reload();
    await page.getByText("本次会议已经整理完成", { exact: true }).waitFor();
    current = await detail();
    assert.equal(current.todoProjections.filter(t => t.sourceFindingId === f.id).length, 1);
    assert.equal(await button("加入我的待办", findCard).count(), 0);
    note("independent finding-to-todo creation and duplicate prevention after refresh");
    await tab("会后纪要").click();
    await button("生成会后纪要").click();
    await button("编辑纪要").click();
    const field = page.getByLabel("纪要正文");
    const saved = (await field.inputValue()) + "\n\n已人工核对本次纪要。";
    await field.fill(saved);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await button("复制全文").click();
    assert.equal((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, "\n"), saved);
    for (const label of ["只复制决定", "只复制行动事项"]) {
        await button(label).click();
        const slice = await page.evaluate(() => navigator.clipboard.readText());
        assert.ok(slice.length > 0 && !slice.includes("已人工核对本次纪要"));
    }
    note("clipboard: full draft and distinct published decision/action slices");
    await button("保存修改").click();
    await button("编辑纪要").waitFor();
    await page.reload();
    await tab("会后纪要").click();
    await button("编辑纪要").click();
    await expect(page.getByLabel("纪要正文")).toHaveValue(saved);
    await button("取消编辑").click();
    note("generated meeting minutes, edited, saved and read after refresh");
    await tab("会议结果").click();
    await button("删除这次会议").click();
    d = dialog("确定删除这次会议吗？");
    await expect(button("确认删除", d)).toBeDisabled();
    for (const n of [/保留待办，但移除会议来源/, /删除会议和关联待办/]) {
        await d.getByRole("radio", { name: n }).check();
        await expect(button("确认删除", d)).toBeEnabled();
    }
    await button("取消", d).click();
    note("both deletion choices verified without changing reader fixture");
}
async function states() {
    await go("/work-review");
    const initial = page.getByRole("region", { name: "今天安排" });
    const title = "核对本轮验收清单";
    const task = initial.getByRole("listitem").filter({ has: button(title) });
    const day = await page.locator("main header time").getAttribute("datetime");
    const saved = (await api("GET", work + "/todos?view=today&day=" + day)).body.todos.find(t => t.title === title);
    await task.locator("summary").click();
    await button("移出今天", task).click();
    await expect(initial.getByText("今天还没有安排待办")).toBeVisible();
    const due = page.getByRole("listitem").filter({ has: button("等待协作方补充样例") });
    let begin, release;
    const started = new Promise(r => begin = r), resume = new Promise(r => release = r);
    await page.route(new RegExp("/todos/[^/]+/my-day$"), async (route) => { begin(); await resume; await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "work_review_unavailable" }) }); }, { times: 1 });
    await button("加入今天", due).click();
    await started;
    await expect(button("正在加入…", due)).toBeDisabled();
    await expect(initial.getByText("今天还没有安排待办")).toBeVisible();
    release();
    await expect(page.getByText("暂时无法更新今天安排")).toBeVisible();
    await expect(button("加入今天", due)).toBeEnabled();
    await button("加入今天", due).click();
    await expect(initial.getByRole("button", { name: "等待协作方补充样例" })).toBeVisible();
    await expect(initial.getByRole("checkbox", { name: "完成：等待协作方补充样例" })).not.toBeChecked();
    const fresh = (await api("GET", work + "/todos/" + saved.id)).body.todo;
    assert.equal(fresh.myDayDate, null);
    note("empty Today, delayed add and controlled rejection keep the row; real retry adds without completing");
}
async function cascade() {
    await go(meetingPath);
    await tab("完整原文").click();
    const before = await detail();
    let name = "合成发言人";
    await button(/发言人显示名称/).click();
    const field = page.getByLabel("Speaker 1 的显示名称");
    await field.fill(name);
    await button("保存名称", field.locator("..").locator("..")).click();
    await expect.poll(async () => (await detail()).speakerAliases.some(x => x.rawLabel === "Speaker 1" && x.displayLabel === name)).toBe(true);
    assert.deepEqual(before.transcriptSegments, (await detail()).transcriptSegments);
    assert.deepEqual((await detail(actor.alternate)).speakerAliases, []);
    note("meeting-scoped speaker alias; canonical original labels and other meeting unchanged");
    const todo = before.todoProjections[0];
    const minutes = await api("GET", apiPath(actor.meeting) + "/follow-up");
    const old = minutes.body.draft.bodyMarkdown;
    const result = await api("POST", work + "/todos/" + todo.id + "/complete", { expectedVersion: todo.version, operationKey: randomUUID() });
    assert.equal(result.status, 200);
    await page.reload();
    await tab("会后纪要").click();
    await page.getByText(/当前草稿没有被自动覆盖/).waitFor();
    await button("编辑纪要").click();
    await expect(page.getByLabel("纪要正文")).toHaveValue(old);
    await button("取消编辑").click();
    await button("重新生成").click();
    const confirm = dialog("按最新内容重新生成？");
    await button("确认重新生成", confirm).click();
    await confirm.waitFor({ state: "detached" });
    await expect.poll(async () => (await api("GET", apiPath(actor.meeting) + "/follow-up")).body.draft.bodyMarkdown).not.toBe(old);
    note("real change of source keeps edited draft; explicit regeneration publishes a new version");
    await tab("会议结果").click();
    await button("删除这次会议").click();
    const d = dialog("确定删除这次会议吗？");
    await d.getByRole("radio", { name: /删除会议和关联待办/ }).check();
    await button("确认删除", d).click();
    await expect(page).toHaveURL(/work-review\/meetings$/);
    assert.equal((await api("GET", apiPath(actor.meeting))).status, 404);
    assert.equal((await api("GET", work + "/todos/" + todo.id)).status, 404);
    note("delete together removes exactly the synthetic meeting and its projected todo");
}
async function faults() {
    const id = actor.alternate, match = new RegExp("/api/work-reviews/meetings/" + id + "$");
    await go("/work-review/meetings/" + id);
    await source().waitFor();
    let start, release;
    const started = new Promise(r => start = r), hold = new Promise(r => release = r);
    await page.route(match, async (route) => { start(); await hold; await route.continue().catch(() => { }); }, { times: 1 });
    await source().click();
    await started;
    await expect(leaf().getByRole("status")).toContainText("正在读取");
    await button("关闭原文附页").click();
    await leaf().waitFor({ state: "detached" });
    release();
    await sleep(250);
    await expect(leaf()).toHaveCount(0);
    note("close during a held read ignores its late result");
    await page.route(match, r => r.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "work_review_unavailable" }) }), { times: 1 });
    await source().click();
    await expect(leaf().getByRole("alert")).toBeVisible();
    await expect(leaf().locator("blockquote")).toHaveCount(0);
    await button("重新读取原文", leaf()).click();
    await leaf().locator("blockquote").waitFor();
    await button("关闭原文附页").click();
    await leaf().waitFor({ state: "detached" });
    note("controlled 503, retry via real authenticated GET");
    const before = await detail(id);
    const hidden = await api("GET", apiPath(accounts.demo.meeting));
    assert.equal(hidden.status, 404);
    note("different account's meeting returns actual 404");
    const projectUI = page.getByText("项目与设置", { exact: true });
    await projectUI.click();
    await button(/^选择项目：/).click();
    await page.getByRole("checkbox", { name: "交付核对" }).check();
    const raced = await api("PATCH", apiPath(id) + "/projects", { expectedVersion: before.meeting.version, projectIds: [actor.secondProject], operationKey: randomUUID() });
    assert.equal(raced.status, 200);
    const clash = page.waitForResponse(res => res.request().method() === "PATCH" && res.url().endsWith("/projects"));
    await button("保存项目").click();
    assert.equal((await clash).status(), 409);
    const fresh = await detail(id);
    assert.deepEqual(fresh.meeting.projects.map(p => p.id), [actor.secondProject]);
    note("genuine competing project version returns 409 and preserves winning association");
    await projectUI.click();
    const cand = before.candidates.find(c => c.kind === "action_item");
    const patchPattern = new RegExp("/candidates/" + cand.id + "$");
    let originalKey;
    await page.route(patchPattern, async (route) => { originalKey = route.request().postDataJSON().operationKey; const result = await route.fetch(); assert.equal(result.status(), 200); await route.abort("failed"); }, { times: 1 });
    await button("确认行动事项", candidate("整理下一轮检查清单")).click();
    await page.getByRole("alert").first().waitFor();
    const afterLost = await detail(id);
    assert.equal(afterLost.findings.filter(f => f.sourceCandidateId === cand.id).length, 1);
    const replay = page.waitForResponse(res => res.request().method() === "PATCH" && patchPattern.test(res.url()));
    await button("确认行动事项", candidate("整理下一轮检查清单")).click();
    const rep = await replay;
    assert.equal(rep.status(), 200);
    assert.equal(rep.request().postDataJSON().operationKey, originalKey);
    assert.equal((await rep.json()).reused, true);
    note("lost response after real commit reconciles by identical operation key and one finding");
    await button(/^已确认 .*条/).click();
    const fcard = page.getByRole("heading", { name: "整理下一轮检查清单" }).locator("..").locator("..");
    await button("加入我的待办", fcard).click();
    const projected = dialog("从会议结果创建待办");
    await button("创建待办", projected).click();
    await button("查看待办", fcard).waitFor();
    const projection = (await detail(id)).todoProjections[0];
    assert.ok(projection);
    const deletion = await api("DELETE", apiPath(id), {});
    assert.equal(deletion.status, 409);
    await button("删除这次会议").click();
    const del = dialog("确定删除这次会议吗？");
    await del.getByRole("radio", { name: /保留待办，但移除会议来源/ }).check();
    // The separate tab keeps the published candidate on screen until the user opens its source.
    const stale = await context.newPage();
    await stale.goto(base + "/work-review/meetings/" + id);
    await stale.getByRole("button", { name: "查看原文和上下文", exact: true }).first().waitFor();
    await button("确认删除", del).click();
    await expect(page).toHaveURL(/work-review\/meetings$/);
    assert.equal((await api("GET", apiPath(id))).status, 404);
    await stale.getByRole("button", { name: "查看原文和上下文", exact: true }).first().click();
    const invalid = stale.getByRole("dialog", { name: "来源核对" });
    await expect(invalid.getByRole("alert")).toContainText("失效");
    await expect(invalid.locator("blockquote")).toHaveCount(0);
    assert.equal((await api("GET", work + "/todos/" + projection.id)).body.todo.origin, "detached_meeting_finding");
    await stale.close();
    note("actual deletion requires policy; detached todo survives and stale source shows real 404 without text");
}
async function main() {
    await login();
    try {
        const run = { motion, todo, meeting, screens, faults, partial, zoom, states, cascade }[mode];
        if (!run)
            throw Error("Unknown mode");
        await run();
    }
    catch (e) {
        failed = e;
        console.error(stage, e);
        console.error((await page.locator("body").innerText()).slice(-1800));
    }
    finally {
        const video = page.video();
        await context.close();
        if (video && !failed)
            await video.saveAs(path.join(out, "walkthrough.webm"));
        await browser.close();
        fs.writeFileSync(path.join(out, mode + "-checks.json"), JSON.stringify({ mode, passed: !failed, stage, checks: log, error: failed?.message }, null, 2));
    }
    if (failed)
        process.exitCode = 1;
}
main().catch(e => { console.error(e); process.exitCode = 1; });
