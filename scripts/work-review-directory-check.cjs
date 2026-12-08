// Formal local routes with synthetic accounts. Browser interceptions below delay a
// request or lose a receipt; every recorded successful mutation reaches the service.
const {chromium, request, expect} = require("@playwright/test");
const {randomUUID} = require("node:crypto");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const output = path.join(root, "output/work-review-archive-a-phase2");
const actors = JSON.parse(fs.readFileSync(path.join(root,"tmp/archive-a-private/directory.json"),"utf8"));
const mode = process.argv[2];
const tabPass = /^tabs-(before|after)-(desktop|phone)$/.exec(mode);
const actor = tabPass || ["geometry","zoom"].includes(mode) ? actors.demo : mode === "movie" ? actors.film : actors.tests;
const base = "http://127.0.0.1:43872", service = "/api/work-reviews";
const checks = [], requests = [], screenshots = [], marks = [];
let browser, context, page, reader, client, start, failed;
const pause = ms => new Promise(resolve => setTimeout(resolve,ms));
const note = (check, result = true) => { checks.push({check,result}); console.log(check); };
const b = (name, area=page) => area.getByRole("button",{name,exact:typeof name === "string"});
const tab = name => page.getByRole("tab",{name,exact:true});
const dialog = name => page.getByRole("dialog",{name,exact:true});
const item = title => page.locator("li[data-id]").filter({has:b(title)});
const scope = () => page.getByLabel("项目范围");
const go = async route => {await page.goto(base+"/work-review"+route); await page.locator("main h1").waitFor();};
const api = async (method,route,data) => {
  return reader.evaluate(async ({method,url,data}) => {
    const result = await fetch(url,{method,credentials:"same-origin",cache:"no-store",headers:data ? {"Content-Type":"application/json"} : undefined,body:data ? JSON.stringify(data):undefined});
    return {status:result.status,body:await result.json()};
  },{method,url:service+route,data});
};
const ok = async (method,route,data) => { const result=await api(method,route,data); assert.ok(result.status >= 200 && result.status < 300, method+" "+route+" "+result.status+" "+result.body.error); return result.body; };
const readTodo = async id => (await ok("GET","/todos/"+id)).todo;
const list = async view => (await ok("GET","/todos?view="+view+"&day="+day())).todos;
function day(){return new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Shanghai"}).format(new Date());}
const dimensions = () => page.evaluate(()=>({width:innerWidth,height:innerHeight,y:scrollY,sheetY:document.querySelector('[role="dialog"] > div')?.scrollTop ?? null,dpr:devicePixelRatio,overflow:document.documentElement.scrollWidth>innerWidth}));
async function shot(name){ await page.evaluate(()=>document.fonts.ready); await pause(230); const frame=await dimensions();assert.ok(!frame.overflow,name+" overflow");await page.screenshot({path:path.join(output,"screens",name+".png")}); screenshots.push({name,...frame});}
async function login(){
  client = await request.newContext({baseURL:base});
  assert.equal((await client.post("/api/auth/login",{data:{email:actor.email,password:actor.password}})).status(),200);
  const state = await client.storageState();
  if (mode==="zoom"){
    context=await chromium.launchPersistentContext(path.join(root,"tmp","archive-directory-zoom-"+randomUUID()),{channel:"chrome",headless:true,viewport:null,args:["--window-size=1440,1000"],locale:"zh-CN"}); await context.addCookies(state.cookies); browser=context.browser();
  }else{
    browser=await chromium.launch({headless:true});
    const viewport = tabPass?.[2] === "phone" ? {width:390,height:844} : {width:1440,height:1000};
    context=await browser.newContext({viewport,timezoneId:"Asia/Shanghai",locale:"zh-CN",storageState:state,
      ...(mode==="movie" || tabPass ? {recordVideo:{dir:path.join(root,"tmp/archive-videos"),size:viewport}} : {})});
  }
  reader=await context.newPage(); await reader.goto(base+"/robots.txt");
  page=await context.newPage(); start=Date.now();page.setDefaultTimeout(7500);
  page.on("response",r=>{ const u=new URL(r.url()); if(u.pathname.startsWith(service))requests.push({method:r.request().method(),path:u.pathname.slice(service.length)+u.search,status:r.status()});});
  page.on("pageerror",e=>{failed=e;console.error("page error",e.message);});
}
async function openEditor(title){
  await b(title).click(); const detail=dialog("待办详情");await expect(detail.getByRole("heading",{name:title,exact:true})).toBeVisible();
  await b("编辑",detail).click();return dialog("编辑待办");
}
function wave(){
  const data=Buffer.alloc(44+16000);
  data.write("RIFF");data.writeUInt32LE(data.length-8,4);data.write("WAVEfmt ",8);data.writeUInt32LE(16,16);
  data.writeUInt16LE(1,20);data.writeUInt16LE(1,22);data.writeUInt32LE(8000,24);data.writeUInt32LE(16000,28);data.writeUInt16LE(2,32);data.writeUInt16LE(16,34);data.write("data",36);data.writeUInt32LE(data.length-44,40);
  return {name:"独立验收录音.wav",mimeType:"audio/wav",buffer:data};
}
async function meetings(){
  await go("/meetings"); await b("上传会议录音").waitFor(); await scope().selectOption("project:"+actor.project);
  await expect(page.getByRole("link",{name:/交付前的跨组核对/})).toBeVisible();
  const visible = await page.locator("section[aria-label] > ul > li > a").evaluateAll(nodes=>nodes.map(a=>a.id.slice("directory-".length)));
  const records=(await ok("GET","/meetings?projectScope=project&projectId="+actor.project)).meetings;
  assert.deepEqual(visible,records.map(m=>m.id));
  const monthLabels=await page.locator("main h3 time").evaluateAll(nodes=>nodes.map(n=>n.dateTime));
  assert.deepEqual(monthLabels,[...new Set(records.map(m=>m.meetingDate.slice(0,7)))]);
  await page.setViewportSize({width:900,height:430});
  const link=page.locator("#directory-"+records.at(-1).id);
  await link.scrollIntoViewIfNeeded();await link.focus();const y=await page.evaluate(()=>scrollY);assert.ok(y>0);await link.click();await page.getByRole("link",{name:/返回会议/}).click();
  await expect(scope()).toHaveValue("project:"+actor.project);await expect(link).toBeFocused();
  assert.ok(Math.abs(await page.evaluate(()=>scrollY)-y)<=2);
  await page.setViewportSize({width:1440,height:1000});
  await scope().selectOption("unassigned");await expect(page.getByRole("link",{name:/历史录音时长核验/})).toContainText("处理未完成");
  note("月份、服务端顺序、未分类及详情返回焦点",{months:monthLabels,rows:visible.length,y});
  await b("上传会议录音").click();let sheet=dialog("上传会议录音");
  const title="交付核对 · 调整资料移交流程与跨组联签确认事项".repeat(3)+" · "+Date.now();
  await sheet.getByLabel(/会议名称/).fill(title);await b("上传并开始整理",sheet).click();
  assert.equal(requests.filter(r=>r.method==="POST"&&r.path==="/meetings").length,0);
  await sheet.getByLabel("会议录音",{exact:true}).setInputFiles({name:"错误格式.txt",mimeType:"text/plain",buffer:Buffer.from("synthetic")});
  await b("上传并开始整理",sheet).click();await sheet.getByRole("alert").waitFor();
  const invalid=requests.find(r=>r.method==="POST"&&r.path==="/meetings");assert.ok(invalid.status>=400);
  await sheet.getByLabel("会议录音",{exact:true}).setInputFiles(wave());await b("取消",sheet).click();await b("上传会议录音").click();
  await expect(sheet.getByLabel(/会议名称/)).toHaveValue(title);await expect(sheet.getByText("独立验收录音.wav",{exact:true})).toBeVisible();
  await b(/^所属项目/,sheet).click();await sheet.getByRole("checkbox",{name:"样例资料整理"}).check();
  let first,key; const route=url=>url.pathname===service+"/meetings";
  await page.route(route,async r=>{if(r.request().method()!=="POST")return r.continue();key=r.request().headers()["idempotency-key"];const response=await r.fetch();assert.equal(response.status(),202);first=await response.json();await pause(280);await r.abort("failed");},{times:1});
  await b("上传并开始整理",sheet).dblclick({delay:15});await sheet.getByRole("alert").waitFor();await expect(sheet.getByLabel(/会议名称/)).toHaveValue(title);
  const received=page.waitForResponse(r=>r.request().method()==="POST"&&r.url().endsWith(service+"/meetings"));
  await b("上传并开始整理",sheet).click();const retry=await received;assert.equal(retry.status(),202);
  const replay=await retry.json();assert.equal(retry.request().headers()["idempotency-key"],key);assert.equal(replay.meetingId,first.meetingId);assert.equal(replay.reused,true);
  await expect(page).toHaveURL(new RegExp("/meetings/"+first.meetingId+"$"));await page.getByRole("heading",{name:title}).waitFor();
  const read=(await ok("GET","/meetings/"+first.meetingId)).meeting;
  assert.equal(read.projects[0].id,actor.project);
  assert.equal((await ok("GET","/meetings")).meetings.filter(m=>m.title===title).length,1);
  await page.getByRole("link",{name:/返回会议/}).click();await scope().selectOption("project:"+actor.project);
  await page.setViewportSize({width:390,height:844});const titleRow=page.locator("#directory-"+first.meetingId);await titleRow.waitFor();assert.ok((await titleRow.locator("h4").boundingBox()).height>65);assert.ok(!(await dimensions()).overflow);
  note("空文件校验、正式格式拒绝、取消重开及上传丢回执原键恢复",{invalid:invalid.status,first:202,replay:retry.status(),reused:replay.reused,meetingId:first.meetingId,ingestion:read.ingestionStatus,analysis:read.analysisStatus});
}
async function todos(){
  await go("/todos");
  for(const [label,view] of [["计划中","planned"],["等待他人","waiting"],["已完成","completed"],["未完成","all"]]){
    const result=page.waitForResponse(r=>new URL(r.url()).pathname===service+"/todos"&&new URL(r.url()).searchParams.get("view")===view);
    await tab(label).click();const records=(await (await result).json()).todos;
    await expect(page.locator("li[data-id]")).toHaveCount(records.length);
    assert.deepEqual((await page.locator("li[data-id]").evaluateAll(rows=>rows.map(row=>row.dataset.id))).sort(),records.map(t=>t.id).sort());
  }
  await scope().selectOption("project:"+actor.project);await b("核对本轮验收清单").waitFor();
  await scope().selectOption("all");await b("整理交接检查清单").waitFor();
  await b("新建待办").click();const form=dialog("新建待办");await expect(form.getByLabel("加入今天")).toBeChecked();
  const title="校对交付边界 "+Date.now(),due=day();
  await form.getByLabel("标题",{exact:true}).fill(title);await form.getByLabel("当前计划日期").fill(due);await b("创建待办",form).click();await b(title).waitFor();await page.reload();await b(title).waitFor();
  const original=(await list("all")).find(t=>t.title===title);assert.ok(original);const id=original.id;
  const read=async()=>readTodo(id);const row=item(title);
  await b("移出今天",row).click();await b("加入今天",row).waitFor();let server=await read();assert.deepEqual([server.myDayDate,server.status,server.currentDueDate],[null,"open",due]);
  await b("加入今天",row).click();await b("移出今天",row).waitFor();server=await read();assert.deepEqual([server.myDayDate,server.status,server.currentDueDate],[day(),"open",due]);
  await row.locator("summary").click();await b("标为重要",row).click();await expect(row.getByRole("img",{name:"重要"})).toBeVisible();
  await row.getByRole("checkbox").focus();await row.getByRole("checkbox").press("Space");await expect(row).toHaveCount(0);
  assert.equal((await read()).status,"completed");assert.ok(await page.evaluate(()=>document.activeElement!==document.body));
  await tab("已完成").click();await expect(item(title).getByRole("checkbox")).toBeChecked();
  await item(title).getByRole("checkbox").press("Space");await expect(item(title)).toHaveCount(0);assert.equal((await read()).status,"open");
  await tab("未完成").click();const editor=await openEditor(title);const updated="核对两方资料与交付清单".repeat(6);
  await editor.getByLabel("标题",{exact:true}).fill(updated);await b(/^关联项目/,editor).click();await editor.getByRole("checkbox",{name:"交付核对"}).check();
  const fieldsUrl=service+"/todos/"+id;let race;
  await page.route(url=>url.pathname===fieldsUrl+"/projects",async route=>{
    const current=await read();race=await ok("PATCH","/todos/"+id,{expectedVersion:current.version,operationKey:randomUUID(),notes:"另一窗口保存的备注"});
    await route.continue();
  },{times:1});
  const at=requests.length;await b("保存修改",editor).click();await expect(editor.getByRole("alert")).toContainText("待办内容已保存");
  server=await read();assert.equal(server.title,updated);assert.equal(server.notes,"另一窗口保存的备注");assert.deepEqual(server.projects,[]);
  await expect(editor.getByRole("checkbox",{name:"交付核对"})).toBeChecked();
  await b("保存修改",editor).click();await expect(editor).toHaveCount(0);server=await read();
  assert.equal(server.notes,"另一窗口保存的备注");assert.deepEqual(server.projects.map(p=>p.id),[actor.secondProject]);
  const writes=requests.slice(at).filter(r=>r.method==="PATCH");assert.deepEqual(writes.map(r=>r.status),[200,409,200]);
  note("四个正式视图、项目、新建读回、独立安排／完成与重开、重要、真实两阶段部分成功",{id,deadline:due,writes,concurrentNotePreserved:race.todo.notes===server.notes});
  await page.setViewportSize({width:390,height:844});await b(updated).waitFor();assert.ok((await b(updated).boundingBox()).height>45);assert.ok(!(await dimensions()).overflow);
  const e2=await openEditor(updated);const draft="我的冲突草稿 "+Date.now();await e2.getByLabel("标题",{exact:true}).fill(draft);
  await ok("PATCH","/todos/"+id,{expectedVersion:server.version,operationKey:randomUUID(),notes:"版本冲突后的新备注"});
  await b("保存修改",e2).click();await expect(e2.getByRole("alert")).toBeVisible();await expect(e2.getByLabel("标题",{exact:true})).toHaveValue(draft);
  const sent=requests.length;await page.route(url=>url.pathname===fieldsUrl,async route=>{
    if(route.request().method()!=="PATCH") return route.continue();
    const res=await route.fetch();assert.equal(res.status(),200);await route.abort("failed");
  },{times:1});
  await b("保存修改",e2).click();await expect(e2).toHaveCount(0);server=await read();assert.equal(server.title,draft);assert.equal(server.notes,"版本冲突后的新备注");
  assert.ok(requests.slice(sent).some(r=>r.path==="/todos/"+id&&r.method==="GET"));
  note("真实字段 409 后保留草稿，重试丢回执后读回，保留并发备注",{version:server.version,readback:true});
}

const sourceTitle="整理交接检查清单";
async function movie(){
  const subject=(await list("all")).find(t=>t.title===sourceTitle);
  const originalSource=await ok("GET","/todos/"+subject.id+"/source");
  if(subject.myDayDate===day()) await ok("DELETE","/todos/"+subject.id+"/my-day",{expectedVersion:subject.version,operationKey:randomUUID()});
  await go("/todos"); await b(sourceTitle).waitFor(); const row=item(sourceTitle);
  const mark=async name=>{marks.push({name,seconds:(Date.now()-start)/1000});await pause(1100);};
  await mark("目录");await tab("计划中").click();await mark("换签");await tab("未完成").click();await mark("未完成");
  await b("加入今天",row).click();await b("移出今天",row).waitFor();await mark("归入今天");
  await b(sourceTitle).click();let d=dialog("待办详情");await b("查看会议原文",d).waitFor();await mark("详情");
  await b("编辑",d).click();d=dialog("编辑待办");await expect(d.getByLabel("标题",{exact:true})).toHaveValue(sourceTitle);
  const notes=subject.notes==="核对交付顺序，保留待确认日期。" ? "已核对交付顺序，待范围确认后补充日期。" : "核对交付顺序，保留待确认日期。";await d.getByLabel("备注",{exact:true}).fill(notes);await mark("编辑草稿");
  await b("查看会议原文",d).click();await b("定位完整原文",d).waitFor();await mark("打开来源");
  await b("定位完整原文",d).click();await d.locator("li[data-direct]:focus").waitFor();await mark("定位原文");
  await b("返回来源位置",d).click();await expect(b("定位完整原文",d)).toBeFocused();await expect(d.getByLabel("备注",{exact:true})).toHaveValue(notes);await mark("返回草稿");
  await b("收起会议原文",d).click();await mark("收起来源");await b("保存修改",d).click();await expect(d).toHaveCount(0);await mark("保存退场");
  const saved=(await list("all")).find(t=>t.title===sourceTitle);assert.equal(saved.notes,notes);
  assert.ok(await row.locator("[data-title]").evaluate(el=>el===document.activeElement));
  const sourceAfter=await ok("GET","/todos/"+subject.id+"/source");assert.deepEqual(sourceAfter.finding,originalSource.finding);assert.deepEqual(sourceAfter.evidenceContexts,originalSource.evidenceContexts);
  assert.equal(requests.filter(r=>r.method==="PATCH" && r.path==="/todos/"+subject.id).length,1);
  note("实际浏览器原速操作与正式保存",{marks,readback:saved.notes,version:saved.version,meetingFindingAndTranscriptUnchanged:true});
}
async function geometry(){
  for(const [name,width,height] of [["desktop",1440,1000],["phone",390,844],["short",900,430]]){
    await page.setViewportSize({width,height});await go("/meetings"); await page.locator("#directory-"+actor.meeting).waitFor(); await shot("meetings-"+name);
    await b("上传会议录音").click();let sheet=dialog("上传会议录音");await shot("upload-"+name);await expect(b("上传并开始整理",sheet)).toBeInViewport();await page.keyboard.press("Escape");await expect(b("上传会议录音")).toBeFocused();
    await go("/todos");await b(sourceTitle).waitFor();await shot("todos-"+name);
    await tab("未完成").focus();await page.keyboard.press("ArrowRight");await expect(tab("计划中")).toBeFocused();await b(sourceTitle).waitFor();
    await scope().selectOption("project:"+actor.secondProject);await b(sourceTitle).waitFor();
    const result=[];
    for(let n=0;n<3;n++){
      await b(sourceTitle).click();const opened=dialog("待办详情");await opened.getByRole("heading",{name:sourceTitle,exact:true}).waitFor();
      if(!n)await shot("detail-"+name);
      await b("编辑",opened).click();const d=dialog("编辑待办");
      await expect(d.getByLabel("标题",{exact:true})).toHaveValue(sourceTitle);
      if(!n)await shot("edit-"+name);
      await expect(b("保存修改",d)).toBeInViewport();await d.getByLabel("备注",{exact:true}).fill("暂存阅读草稿");
      await b("查看会议原文",d).scrollIntoViewIfNeeded();
      const before=await b("查看会议原文",d).boundingBox();
      await b("查看会议原文",d).click();await b("定位完整原文",d).waitFor();
      const after=await b("收起会议原文",d).boundingBox();assert.ok(Math.abs(before.y-after.y)<=2,"source trigger moved "+(after.y-before.y));
      if(!n){await d.locator("li[data-direct] p").evaluate(el => el.scrollIntoView({block:"center"}));await shot("source-"+name);}
      await b("定位完整原文",d).click();await d.locator("li[data-direct]:focus").waitFor();
      await b("返回来源位置",d).click();await expect(b("定位完整原文",d)).toBeFocused();
      await expect(d.getByLabel("备注",{exact:true})).toHaveValue("暂存阅读草稿");
      if(n===1)await page.emulateMedia({reducedMotion:"reduce"});
      await page.keyboard.press("Escape");await expect(d).toHaveCount(0);await expect(b(sourceTitle)).toBeFocused();await expect(scope()).toHaveValue("project:"+actor.secondProject);await expect(tab("计划中")).toHaveAttribute("aria-selected","true");
      await page.emulateMedia({reducedMotion:"no-preference"});result.push({round:n+1,triggerDrift:after.y-before.y});
    }
    await tab("等待他人").click();await scope().selectOption("all");await b("等待协作方补充样例").waitFor();await shot("waiting-"+name);
    note("键盘、三轮编辑／来源往返与视口 "+name,result);
  }
}
async function frames(){
  await go("/todos");await b(sourceTitle).waitFor();
  const d=dialog("编辑待办");
  // Collect each browser paint opportunity, including the retained, inert exit.
  const probe=()=>page.evaluate(()=>{window.directoryFrames=[]; const begin=performance.now();function collect(now){
    const field=document.querySelector("form#work-todo-editor input:not([type])")??document.querySelector("form#work-todo-editor input");
    const panel=field?.closest('[role="dialog"]');if(panel){const r=panel.getBoundingClientRect();window.directoryFrames.push({t:Math.round(now-begin),value:field.value,notes:panel.querySelector("textarea")?.value,footerOffset:panel.querySelector("footer").getBoundingClientRect().top-r.top,h:r.height,w:r.width,top:r.top,leaving:!!panel.closest("[inert]"),type:panel.querySelector('input[type="radio"]:checked')?.parentElement.textContent});}
    if(now-begin<1700)requestAnimationFrame(collect);
  }requestAnimationFrame(collect);});
  const rounds=[];
  for(let i=0;i<3;i++){
    await b(sourceTitle).click();await b("编辑",dialog("待办详情")).waitFor();await probe();await b("编辑",dialog("待办详情")).click();
    await d.getByLabel("备注").fill("独立草稿 "+i);await pause(300);
    await b("取消",d).click();await pause(270);
    const sampled=await page.evaluate(()=>window.directoryFrames);
    assert.ok(sampled.length>=5 && sampled.every(f=>f.value===sourceTitle&&f.type==="我的待办"));assert.ok(sampled.filter(f=>f.leaving).length>=2);assert.ok(sampled.filter(f=>f.leaving).every(f=>f.notes==="独立草稿 "+i));
    assert.ok(Math.max(...sampled.map(f=>f.footerOffset))-Math.min(...sampled.map(f=>f.footerOffset))<1);
    assert.ok(Math.max(...sampled.map(f=>f.h))-Math.min(...sampled.map(f=>f.h))<1);rounds.push(sampled);
    await pause(1250);
  }
  await b("新建待办").click();let fresh=dialog("新建待办");await fresh.getByLabel("标题",{exact:true}).fill("要丢弃的草稿");
  await b("取消",fresh).click();await b("新建待办").click();await expect(fresh.getByLabel("标题",{exact:true})).toHaveValue("");
  await page.keyboard.press("Escape");await page.emulateMedia({reducedMotion:"reduce"});await expect(page.locator('[inert] [role="dialog"]')).toHaveCount(0);
  await page.emulateMedia({reducedMotion:"no-preference"});
  note("逐帧首值、三轮退场尺寸、快速反向与运行中减少动效",rounds);
  const pattern=u=>u.pathname===service+"/todos"&&u.searchParams.get("view")==="waiting";
  let started,release;const beginning=new Promise(r=>started=r),hold=new Promise(r=>release=r);
  await page.route(pattern,async r=>{const real=await r.fetch();started();await hold;await r.fulfill({response:real}).catch(()=>{});},{times:1});
  await tab("等待他人").click();await beginning;await tab("已完成").click();await b("校对上轮样例编号").waitFor();release();await pause(260);await expect(b("等待协作方补充样例")).toHaveCount(0);
  note("延迟的正式 waiting 查询未覆盖 completed 索引");
  await tab("未完成").click();const more=item(sourceTitle).locator("summary");await more.click();await b("查看详情",item(sourceTitle)).click();await page.keyboard.press("Escape");await expect(more).toBeFocused();
  note("从更多菜单进入详情，关闭后返回同一行的更多按钮");
  let seen,finish;const arrived=new Promise(r=>seen=r),gate=new Promise(r=>finish=r);
  await page.route(u=>u.pathname===service+"/todos"&&u.searchParams.get("projectId")===actor.project,async route=>{const reply=await route.fetch();seen();await gate;await route.fulfill({response:reply}).catch(()=>{});},{times:1});
  await scope().selectOption("project:"+actor.project);await arrived;await scope().selectOption("unassigned");await b("同步延迟监控").waitFor();finish();await pause(200);
  await expect(b("核对本轮验收清单")).toHaveCount(0);note("迟到的项目查询不会覆盖未分类");
}
async function zoom(){
  const settings=await context.newPage();
  const surface=await context.newCDPSession(page);
  await settings.goto("chrome://settings/appearance");
  const select=settings.locator("select#zoomLevel");
  await select.selectOption({label:"100%"});
  await go("/meetings");await page.locator("#directory-"+actor.meeting).waitFor();
  const normal=await dimensions();
  const pngSize=bytes=>({width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20)});
  const capture=async()=>Buffer.from((await surface.send("Page.captureScreenshot",{
    format:"png",fromSurface:true,captureBeyondViewport:false
  })).data,"base64");
  const physical=pngSize(await capture());
  await select.selectOption({label:"200%"});
  await expect.poll(async()=>(await dimensions()).dpr).toBe(normal.dpr*2);
  const enlarged=await dimensions();
  assert.ok(Math.abs(normal.width-enlarged.width*2)<=2);

  async function fullViewport(name){
    await page.evaluate(()=>document.fonts.ready);
    const frame=await dimensions();
    const layout=await page.evaluate(()=>{
      const sheet=document.querySelector('[role="dialog"]'),body=sheet?.querySelector(":scope > div");
      const box=el=>{if(!el)return null;const r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};};
      return {documentX:scrollX,clientWidth:document.documentElement.clientWidth,scrollWidth:document.documentElement.scrollWidth,
        visualViewport:{width:visualViewport.width,height:visualViewport.height,pageTop:visualViewport.pageTop,offsetTop:visualViewport.offsetTop,scale:visualViewport.scale},
        dialog:box(sheet),close:box(sheet?.querySelector('header button')),footer:box(sheet?.querySelector("footer")),
        body:body ? {clientHeight:body.clientHeight,scrollHeight:body.scrollHeight,scrollTop:body.scrollTop,clientWidth:body.clientWidth,scrollWidth:body.scrollWidth}:null};
    });
    const bytes=await capture(), pixels=pngSize(bytes);
    assert.deepEqual(pixels,physical,"entire surface, including last device-pixel row");
    assert.ok(Math.abs(pixels.width-frame.width*frame.dpr)<=2 && Math.abs(pixels.height-frame.height*frame.dpr)<=2);
    assert.ok(!frame.overflow && layout.scrollWidth<=frame.width && layout.documentX===0);
    if(layout.body){
      assert.ok(layout.body.scrollWidth<=layout.body.clientWidth+1);
      for(const rect of [layout.close,layout.footer]) assert.ok(rect.y>=0 && rect.y+rect.height<=frame.height+1);
    }
    fs.writeFileSync(path.join(output,"screens",name+".png"),bytes);
    screenshots.push({name,...frame,pngPixels:pixels,...layout});
  }

  // Comparing both capture paths in the same settled zoomed document isolates the capture bug.
  const legacyPixels=pngSize(await page.screenshot());
  await fullViewport("native-200-meetings");
  async function wheelDocument(){
    await page.mouse.move(350,380);await page.mouse.wheel(0,350);
    await expect.poll(async()=>(await dimensions()).y).toBeGreaterThan(0);
    const offset=(await dimensions()).y;
    await page.keyboard.press("Control+Home");
    await expect.poll(async()=>(await dimensions()).y).toBe(0);
    return offset;
  }
  const meetingScroll=await wheelDocument();
  await go("/todos");await b(sourceTitle).waitFor();
  await fullViewport("native-200-todos");
  const listScroll=await wheelDocument();
  const d=await openEditor(sourceTitle);
  const close=b("关闭",d),save=b("保存修改",d),body=d.locator(":scope > div");
  await expect(d.getByLabel("标题")).toBeInViewport();
  await expect(close).toBeInViewport();await expect(save).toBeInViewport();
  await d.evaluate(async el=>{await Promise.all(el.getAnimations().map(a=>a.finished.catch(()=>{})));});
  await fullViewport("native-200-edit");
  const paper=await body.boundingBox();await page.mouse.move(paper.x+paper.width/2,paper.y+paper.height/2);
  await page.mouse.wheel(0,1600);
  await expect.poll(()=>body.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
  await expect(d.getByRole("button",{name:"查看会议原文"})).toBeInViewport();
  await expect(close).toBeInViewport();await expect(save).toBeInViewport();
  await fullViewport("native-200-edit-scrolled");
  await page.keyboard.press("Escape");await expect(b(sourceTitle)).toBeFocused();
  await select.selectOption({label:"100%"});await settings.close();await surface.detach();
  note("Chrome 原生 200% 完整内容区、滚动与 Esc 返焦",{normal,enlarged,physical,legacyPixels,meetingScroll,listScroll,
    restoredFocus:sourceTitle,capture:"Page.captureScreenshot, fromSurface true, captureBeyondViewport false, no clip or scale"});
}
async function main(){
  await login();
  try{const run=tabPass ? () => require("./work-review-tab-layout.cjs")({page, base, service, output, pass:tabPass[1], size:tabPass[2], note}) : {meetings,todos,movie,geometry,frames,zoom,...extra}[mode];if(!run)throw Error("unknown check");await run();if(failed)throw failed;}
  catch(error){failed=error;console.error(error);console.error((await page.locator("main").innerText().catch(()=>"")).slice(-800));}
  finally{const video=page.video();await context.close();if(video&&!failed)await video.saveAs(tabPass ? path.join(root,"tmp/archive-videos",mode+".webm") : path.join(output,"walkthrough.webm"));await browser?.close();await client.dispose();
    if(!failed)fs.writeFileSync(path.join(output,"checks",mode+".json"),JSON.stringify({mode,checks,requests,screenshots,marks},null,2));}
  if(failed)process.exitCode=1;
}
async function boundaries(){
  await go("");await b("核对本轮验收清单").click();await b("编辑",dialog("待办详情")).click();
  await expect(dialog("编辑待办").getByLabel("标题",{exact:true})).toHaveValue("核对本轮验收清单");
  await b("取消",dialog("编辑待办")).click();await page.getByRole("link",{name:"上传会议录音"}).click();
  await expect(dialog("上传会议录音")).toBeVisible();await b("取消",dialog("上传会议录音")).click();
  const id=actor.alternate;await go("/meetings/"+id);const card=page.getByRole("article",{name:"整理下一轮检查清单",exact:true});
  const leaf=dialog("来源核对");await b("查看原文和上下文",card).click();await leaf.locator("blockquote").waitFor();await b(/在完整原文中定位/).click();await b(/返回当前条目/).click();await expect(b("查看原文和上下文",card)).toBeFocused();
  const before=await ok("GET","/meetings/"+id);const linked=before.linkedTodoCount;
  await b("编辑或改类型",card).click();let d=dialog("编辑会议结果");await expect(d.getByLabel("标题",{exact:true})).toHaveValue("整理下一轮检查清单");
  await d.getByLabel("标题",{exact:true}).fill("整理下一轮检查清单（本次复核）");
  await b("保存并确认",d).click();await expect(card).toHaveCount(0);
  const after=await ok("GET","/meetings/"+id);assert.equal(after.linkedTodoCount,linked);assert.deepEqual(after.transcriptSegments,before.transcriptSegments);
  await b(/^已确认 .*条/).click();const formal=page.getByRole("heading",{name:"整理下一轮检查清单（本次复核）",exact:true}).locator("..").locator("..");
  await b("加入我的待办",formal).click();d=dialog("从会议结果创建待办");const title="核对原文可用范围";await d.getByLabel("标题",{exact:true}).fill(title);await d.getByLabel("备注",{exact:true}).fill("保留这项独立待办的备注。");await b("创建待办",d).click();await b("查看待办",formal).waitFor();
  const saved=await ok("GET","/meetings/"+id);assert.equal(saved.linkedTodoCount,linked+1);note("共享今天页、会议编辑首值、原文定位返回、正式确认与独立投影",{before:linked,afterConfirm:after.linkedTodoCount,afterCreate:saved.linkedTodoCount});
  await go("/todos");await b(title).click();d=dialog("待办详情");const source=u=>u.pathname.endsWith("/source")&&u.pathname.includes("/todos/");
  await page.route(source,r=>r.fulfill({status:503,contentType:"application/json",body:JSON.stringify({error:"work_review_unavailable"})}),{times:1});
  await b("查看会议原文",d).click();await expect(d.getByRole("alert")).toContainText("暂时");await b("重新读取来源",d).click();await b("定位完整原文",d).waitFor();
  await b("收起会议原文",d).click();
  let began, release;const started=new Promise(r=>began=r),hold=new Promise(r=>release=r);
  await page.route(source,async route=>{const result=await route.fetch();began();await hold;await route.fulfill({response:result}).catch(()=>{});},{times:1});
  await b("查看会议原文",d).click();await started;await page.keyboard.press("Escape");await expect(d).toHaveCount(0);
  await b("核对本轮验收清单").click();await expect(dialog("待办详情").getByRole("heading",{name:"核对本轮验收清单"})).toBeVisible();release();await pause(250);await expect(b("定位完整原文")).toHaveCount(0);await page.keyboard.press("Escape");
  await b(title).click();d=dialog("待办详情");await b("查看会议原文",d).click();await b("定位完整原文",d).waitFor();
  const excerpt=d.locator("li[data-direct] p");const quote=await excerpt.textContent();assert.ok(quote);
  const denial=await api("DELETE","/meetings/"+id,{});assert.equal(denial.status,409);
  const removed=await api("DELETE","/meetings/"+id,{policy:"detach_linked_todos"});assert.ok(removed.status<300);
  await page.evaluate(()=>window.dispatchEvent(new Event("focus")));await expect(d.getByRole("alert")).toContainText("不可用");
  await expect(d.locator("[data-source-summary]").getByText(quote,{exact:true})).toHaveCount(0);await expect(d.getByText("保留这项独立待办的备注。",{exact:true})).toBeVisible();const detached=await readTodo(saved.todoProjections[0].id);assert.equal(detached.origin,"detached_meeting_finding");
  note("503 后重试、加载中关闭换条目、实际解除来源后清除旧原文",{sourceStatus:requests.filter(r=>r.path.endsWith("/source")).at(-1)?.status,policyRequired:denial.status,detached:true});
}
async function archived(){
  const project=(await ok("POST","/projects",{name:"归档对照 "+Date.now(),operationKey:randomUUID()})).project;
  const id=actor.meeting;let m=(await ok("GET","/meetings/"+id)).meeting;await ok("PATCH","/meetings/"+id+"/projects",{expectedVersion:m.version,operationKey:randomUUID(),projectIds:[actor.project,project.id]});
  const title="交接负责人核对下一阶段清单",owner="客户交付与资料复核协作小组".repeat(5);
  const t=(await ok("POST","/todos",{title,kind:"waiting_for_other",ownerLabel:owner,currentDueDate:null,notes:null,isImportant:false,myDayDate:null,projectIds:[project.id],operationKey:randomUUID()})).todo;
  await ok("PATCH","/projects/"+project.id,{expectedVersion:project.version,status:"archived",operationKey:randomUUID()});
  await go("/meetings");await scope().selectOption("project:"+project.id);await expect(page.locator("#directory-"+id)).toContainText("已归档");assert.equal(await page.locator("main li a").count(),1);
  await go("/todos");await tab("等待他人").click();await scope().selectOption("project:"+project.id);await page.setViewportSize({width:390,height:844});await b(title).waitFor();await expect(item(title)).toContainText(owner);await expect(item(title)).toContainText("已归档");assert.ok(!(await dimensions()).overflow);
  const d=await openEditor(title);await expect(d.getByLabel("负责人或等待对象")).toHaveValue(owner);await b(/^关联项目/,d).click();await d.getByRole("checkbox",{name:/已归档/}).click();await expect(d.getByRole("checkbox",{name:/已归档/})).toHaveCount(0);await b("保存修改",d).click();await expect(d).toHaveCount(0);assert.deepEqual((await readTodo(t.id)).projects,[]);
  note("跨月项目、已归档筛选及移除、手机长等待对象与空日期",{projectId:project.id,todoId:t.id,ownerCharacters:owner.length});
}
async function access(){
  await go("/todos");const d=await openEditor(sourceTitle);
  await d.getByLabel("备注",{exact:true}).fill("阅读期间保留的草稿");
  await b("查看会议原文",d).click();const excerpt=d.locator("li[data-direct] p");await excerpt.waitFor();const quote=await excerpt.textContent();
  const popupPromise=page.waitForEvent("popup");await d.getByRole("link",{name:/查看会议/}).click();const popup=await popupPromise;await popup.getByRole("tab",{name:"会议结果"}).waitFor();await popup.close();await page.bringToFront();await expect(d.getByLabel("备注",{exact:true})).toHaveValue("阅读期间保留的草稿");
  await context.clearCookies();await page.evaluate(()=>window.dispatchEvent(new Event("focus")));await expect(d.getByRole("alert")).toContainText("不可用");await expect(d.getByText(quote,{exact:true})).toHaveCount(0);
  assert.equal(requests.filter(r=>r.path.endsWith("/source")).at(-1).status,401);
  note("另页查看正式会议保留草稿与来源；会话失效后正式 401 清除旧正文");
}
async function rowMotion(){
  await go("/todos");const title="核对归入后的读点 "+Date.now();
  const t=(await ok("POST","/todos",{title,kind:"self",ownerLabel:null,currentDueDate:day(),notes:null,isImportant:false,myDayDate:null,operationKey:randomUUID()})).todo;
  await page.reload();await page.setViewportSize({width:900,height:430});let row=item(title);
  const action=b("加入今天",row);await action.scrollIntoViewIfNeeded();await action.focus();
  const match=u=>u.pathname===service+"/todos/"+t.id+"/my-day";
  await page.route(match,r=>r.fulfill({status:503,contentType:"application/json",body:'{"error":"work_review_unavailable"}'}),{times:1});
  await action.click();await expect(row.getByRole("alert")).toBeVisible();await expect(action).toBeVisible();assert.equal((await readTodo(t.id)).myDayDate,null);
  let entered,release;const held=new Promise(r=>entered=r),gate=new Promise(r=>release=r);
  await page.route(match,async r=>{const reply=await r.fetch();entered();await gate;await r.fulfill({response:reply});},{times:1});
  await action.click();await held;
  const before=await row.evaluate(el=>({y:scrollY,group:el.closest("section").querySelector("h2").textContent}));assert.equal(before.group,"其他未完成");
  await page.evaluate(id=>{window.moveFrames=[];const begin=performance.now();const sample=now=>{const nodes=[...document.querySelectorAll("li[data-id]")].filter(n=>n.dataset.id===id);const node=nodes[0];
    if(node)window.moveFrames.push({t:Math.round(now-begin),copies:nodes.length,top:Math.round(node.getBoundingClientRect().top),scrollY,group:node.closest("section").querySelector("h2").textContent,animations:node.getAnimations().filter(a=>a.playState==="running").length});
    if(now-begin<740)requestAnimationFrame(sample);};requestAnimationFrame(sample);},t.id);
  await pause(70);release();await expect(b("移出今天",row)).toBeFocused();await pause(340);
  let samples=await page.evaluate(()=>window.moveFrames);assert.ok(samples.some(f=>f.group==="今天"&&f.animations));assert.ok(samples.every(f=>f.copies===1));assert.ok(samples.at(-1).scrollY>0||before.y===0);
  await b("移出今天",row).click();await expect(b("加入今天",row)).toBeFocused();await page.emulateMedia({reducedMotion:"reduce"});await expect.poll(()=>row.evaluate(el=>el.getAnimations().filter(a=>a.playState==="running").length)).toBe(0);
  const saved=await readTodo(t.id);assert.deepEqual([saved.status,saved.currentDueDate,saved.myDayDate],["open",day(),null]);
  note("失败原位、回执前保留、归入后的单一可点击行、焦点与中途减少动效",{before,frames:samples});
}
async function links(){
  await go("/meetings");await page.getByRole("link",{name:"管理项目"}).click();await page.locator('a[href="/work-review/projects/'+actor.project+'"]').first().click();await page.locator("main h1").waitFor();await expect(page).toHaveURL(new RegExp("/projects/"+actor.project+"$"));
  await page.getByRole("navigation",{name:"工作复盘"}).getByRole("link",{name:"周回顾"}).click();await page.locator("main h1").waitFor();await expect(page).toHaveURL(new RegExp("/work-review/weekly$"));
  await page.getByRole("navigation",{name:"工作复盘"}).getByRole("link",{name:"待办"}).click();await tab("未完成").waitFor();note("管理项目、项目详情、周回顾与待办导航往返");
}
async function reading(){
  await go("/todos");await page.setViewportSize({width:390,height:844});const d=await openEditor(sourceTitle);
  await d.getByLabel("备注",{exact:true}).fill("草稿仍在当前附页");await b("查看会议原文",d).click();
  const locate=b("定位完整原文",d);
  await locate.evaluate(el=>el.addEventListener("click",()=>{window.sourceY=el.closest('[role="dialog"] > div').scrollTop;},{once:true}));
  await locate.click();await d.locator("li[data-direct]:focus").waitFor();
  const route=u=>u.pathname.endsWith("/source")&&u.pathname.includes("/todos/");
  let ready,release;const began=new Promise(r=>ready=r),hold=new Promise(r=>release=r);
  await page.route(route,async r=>{const response=await r.fetch();ready();await hold;await r.fulfill({response});},{times:1});
  await b("返回来源位置",d).click();await began;await pause(180);
  const position=await d.evaluate(el=>{const body=el.querySelector(":scope > div"),paper=el.querySelector('[aria-busy="true"]'),box=paper.getBoundingClientRect(),area=body.getBoundingClientRect();
    return {expected:window.sourceY,duringRead:body.scrollTop,visibleSourceHeight:Math.min(box.bottom,area.bottom)-Math.max(box.top,area.top),bodyHeight:area.height};});
  release();await expect(locate).toBeFocused();position.after=await locate.evaluate(el=>el.closest('[role="dialog"] > div').scrollTop);
  assert.ok(position.visibleSourceHeight>position.bodyHeight*.6);assert.ok(Math.abs(position.after-position.expected)<=2);
  await expect(d.getByLabel("备注",{exact:true})).toHaveValue("草稿仍在当前附页");
  note("受控延迟真实全文返回，应答前保留阅读面、应答后恢复像素位置",position);
}
async function remove(){
  const title="核对删除回执 "+Date.now();
  const created=(await ok("POST","/todos",{title,kind:"self",ownerLabel:null,notes:null,currentDueDate:null,isImportant:false,myDayDate:null,operationKey:randomUUID()})).todo;
  await go("/todos");await b(title).click();let d=dialog("待办详情");await b("删除",d).click();d=dialog("删除待办");await b("返回",d).click();assert.equal((await readTodo(created.id)).title,title);
  await b("删除",dialog("待办详情")).click();let committed;
  await page.route(u=>u.pathname===service+"/todos/"+created.id,async route=>{const response=await route.fetch();committed=response.status();await route.abort("failed");},{times:1});
  await b("确认删除待办",dialog("删除待办")).click();await expect(dialog("删除待办")).toHaveCount(0);await expect(b(title)).toHaveCount(0);assert.ok(committed>=200&&committed<300);
  assert.equal((await api("GET","/todos/"+created.id)).status,404);
  note("删除确认可返回；真实删除丢回执后读取 404 完成核对",{committed,readback:404});
}
const extra={boundaries,archived,access,rowMotion,links,reading,remove};
main().catch(error=>{console.error(error);process.exitCode=1;});
