// Browser measurements for the two directory transitions. Only the transport is delayed.
const assert = require("node:assert/strict");
const path = require("node:path");
const {expect} = require("@playwright/test");
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function measure() {
  const panel = document.querySelector('[role="tabpanel"]:not([hidden])');
  if (!panel) return null;
  const paper = panel.parentElement;
  const cover = paper.parentElement;
  const tabs = document.querySelector('[role="tablist"]');
  const tools = paper.querySelector("select");
  const box = el => el.getBoundingClientRect();
  return {
    at: Math.round(performance.now()), selected: document.querySelector('[role="tab"][aria-selected="true"]').textContent,
    loading: Boolean(panel.querySelector('[role="status"]')?.textContent.includes("正在读取待办")),
    rows: panel.querySelectorAll("li[data-id]").length,
    actions: panel.querySelectorAll('li button,li input,li summary').length,
    paper: box(paper).height, cover: box(cover).height, paperTop: box(paper).top,
    tabsTop: box(tabs).top, toolsTop: box(tools).top, y: scrollY
  };
}

module.exports = async function verifyTabLayout({page, base, service, output, pass, size, note}) {
  const labels = {all:"未完成", planned:"计划中", completed:"已完成", waiting:"等待他人"};
  const tab = view => page.getByRole("tab", {name:labels[view],exact:true});
  const panel = page.getByRole("tabpanel");
  const pathMatches = (url, view) => url.pathname === service+"/todos" && url.searchParams.get("view") === view;
  const responseFor = view => page.waitForResponse(r => pathMatches(new URL(r.url()),view));
  const dimensions = () => page.evaluate(measure);
  await page.goto(base+"/work-review/todos");
  await panel.locator("li[data-id]").first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  // Expose the read-only sampler to rAF and mutation callbacks for this test document.
  await page.addScriptTag({content:"window.measureTodoPaper = "+measure.toString()});
  await page.evaluate(() => {
    window.paperSamples = [];
    const sample = kind => { const m = window.measureTodoPaper(); if (m) window.paperSamples.push({...m,kind}); };
    function tick(){sample("paint");window.tabFrame=requestAnimationFrame(tick);}
    window.tabWatch = new MutationObserver(() => sample("commit"));
    window.tabWatch.observe(document.querySelector("main"),{childList:true,subtree:true,attributes:true,attributeFilter:["hidden"]});
    tick();
  });
  const sections = [];
  async function switchView(view, delay) {
    const before = await dimensions();
    let sentAt, upstreamMs;
    const watchRequest = req => { if (pathMatches(new URL(req.url()),view)) sentAt=Date.now(); };
    page.on("request",watchRequest);
    if (delay) await page.route(u => pathMatches(u,view), async route => {
      const start=Date.now();
      const reply=await route.fetch();
      upstreamMs=Date.now()-start;
      await pause(delay);
      await route.fulfill({response:reply});
    },{times:1});
    const response = responseFor(view);
    await tab(view).click();
    if (delay) {
      await panel.getByText("正在读取待办…").waitFor();
      if(view === "planned") await page.screenshot({path:path.join(output,"screens",`tabs-${pass}-${size}-loading.png`)});
    }
    const reply=await response;
    const elapsed=Date.now()-sentAt;
    page.off("request",watchRequest);
    assert.equal(reply.status(),200);
    const records=(await reply.json()).todos;
    await expect(panel.locator("li[data-id]")).toHaveCount(records.length);
    await expect(tab(view)).toBeFocused();
    await pause(390);
    const after=await dimensions();
    const pending=await page.evaluate(({from,to,selected})=>window.paperSamples.filter(m=>m.at>=from&&m.at<=to&&m.selected===selected&&m.loading),{from:before.at,to:after.at,selected:labels[view]});
    assert.ok(pending.length,"sampled loading commit");
    assert.ok(pending.every(f=>f.actions===0 && f.rows===0),"old rows unavailable while loading");
    const range=name=>[Math.min(...pending.map(f=>f[name])),Math.max(...pending.map(f=>f[name]))];
    if (pass==="after") {
      for(const f of pending) for(const k of ["cover","paper","paperTop","tabsTop","toolsTop","y"]) assert.ok(Math.abs(f[k]-before[k])<=1.1,k+" shifted "+(f[k]-before[k]));
    } else if(delay) assert.ok(before.cover-range("cover")[0]>100,"baseline collapses");
    sections.push({view,configuredDelayMs:delay,responseMs:elapsed,upstreamMs,before,after,
      loading:{sampleCount:pending.length,paintFrames:pending.filter(f=>f.kind==="paint").length,coverRange:range("cover"),paperRange:range("paper"),rowActions:0},
      samples:pending.filter(f=>f.kind==="paint").map(f=>[f.at,f.cover,f.paper])});
  }
  await pause(600);
  for(const delay of [0,650]) for(const view of ["planned","all"]) await switchView(view,delay);
  note("换签前、等待 GET 与结果到达后的连续帧",{size,sections});
  if(pass==="after"){
    let firstReceived,release,lateReleased;
    const started=new Promise(r=>firstReceived=r), gate=new Promise(r=>release=r), delivered=new Promise(r=>lateReleased=r);
    await page.route(u=>pathMatches(u,"waiting"), async route=>{
      const reply=await route.fetch();firstReceived();await gate;
      try {await route.fulfill({response:reply});} catch { /* navigation cancelled the older GET */ }
      lateReleased();
    },{times:1});
    await tab("waiting").click(); await started;
    await page.emulateMedia({reducedMotion:"reduce"});
    const second=responseFor("completed");await tab("completed").click();
    const expected=(await (await second).json()).todos.map(t=>t.id);
    release();await delivered;
    await expect.poll(()=>panel.locator("li[data-id]").evaluateAll(rows=>rows.map(r=>r.dataset.id))).toEqual(expected);
    await expect(tab("completed")).toBeFocused();
    const animationCount=await panel.evaluate(el=>el.getAnimations().length);
    assert.equal(animationCount,0);
    await page.emulateMedia({reducedMotion:"no-preference"});
    await page.route(u=>pathMatches(u,"planned"), route=>route.fulfill({status:503,json:{error:"暂时无法读取待办。"}}), {times:1});
    await tab("planned").click();
    const retry=panel.getByRole("button",{name:"重新加载"});await retry.waitFor();
    assert.equal(await panel.locator("li").count(),0);
    const retried=responseFor("planned");await retry.click();assert.equal((await retried).status(),200);
    await panel.locator("li").first().waitFor();await expect(tab("planned")).toBeFocused();
    const full=await dimensions();
    const filter=page.getByLabel("项目范围");
    await filter.selectOption({label:"交付核对"});await expect(panel.locator("li[data-id]")).toHaveCount(1);
    const empty=responseFor("completed");await tab("completed").click();
    assert.equal((await (await empty).json()).todos.length,0);
    await expect(panel.getByText("还没有已完成的待办")).toBeVisible();
    const compact=await dimensions();
    assert.ok(compact.paper<full.paper-80 && compact.rows===0);
    note("迟到响应、运行中减少动效、503 原位重试及真实空结果",{latestIds:expected,animationCount,retryStatus:200,focusAfterRetry:labels.planned,beforeEmpty:full,empty:compact});
    await filter.selectOption({label:"全部项目"});
    const listAgain=responseFor("planned");
    await tab("planned").click();await listAgain;await panel.locator("li").first().waitFor();
    await page.mouse.move(240,350);await page.mouse.wheel(0,72);
    await expect.poll(async()=>(await dimensions()).y).toBeGreaterThan(0);
    const scrolled=await dimensions();
    await page.route(u=>pathMatches(u,"waiting"), async route=>{
      const reply=await route.fetch();await pause(650);await route.fulfill({response:reply});
    },{times:1});
    await tab("planned").press("ArrowRight");await panel.getByText("正在读取待办…").waitFor();
    const holding=await dimensions();
    for(const k of ["paper","paperTop","tabsTop","toolsTop","y"]) assert.ok(Math.abs(scrolled[k]-holding[k])<=1.1,k+" at a nonzero scroll offset");
    await expect(tab("waiting")).toBeFocused();await panel.locator("li").first().waitFor();
    note("已滚动页面的键盘换签与读点",{before:scrolled,pending:holding,result:await dimensions()});
  }
  await page.evaluate(()=>{cancelAnimationFrame(window.tabFrame);window.tabWatch.disconnect();});
};
