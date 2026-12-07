// Local browser and independent HTTP readbacks. Secret test account material stays under tmp.
const {chromium,request,expect}=require("@playwright/test");
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),{randomUUID}=require("node:crypto");
const base="http://127.0.0.1:43884", priv=path.resolve("tmp/project-archive-private"),out=path.resolve("output/work-review-archive-a-phase3");
const mode=process.argv[2]||"screens";
const label=process.argv[3]||(mode==="film"?"film":["flow","manage","faults"].includes(mode)?"checks":"demo");
if(!/^(demo|checks|film|verify)(?:-[a-z0-9]+)?$/.test(label))throw Error("Unknown synthetic actor");
const actor=JSON.parse(fs.readFileSync(path.join(priv,label+".json")));
const book="/api/work-reviews/projects/"+actor.project, agent=book+"/agent", prep=book+"/preparations",list="/work-review/projects";
const detail=list+"/"+actor.project, direct=detail+"?section=review&round="+actor.task;
const pause=ms=>new Promise(r=>setTimeout(r,ms));
let browser,context,page,client,headers,started,network=[],points=[],screens=[],video;
const note=(label,values={})=>{console.log(label,JSON.stringify(values));points.push({label,...values});};
const dump=(name,value)=>fs.writeFileSync(path.join(out,"checks",name+".json"),JSON.stringify(value,null,2));
async function api(url,method="GET",data,status=200){
  const r=await client.fetch(url,{method,headers,...(data?{data}:{})});assert.equal(r.status(),status,method+" "+url+" "+r.status()+" "+(r.ok()?"":await r.text()));return r.json();
}
async function until(read,test){let last;for(let i=0;i<75;i++){last=await read();if(test(last))return last;await pause(200);}throw Error("Timed out waiting for formal state");}
async function setup(){
  client=await request.newContext({baseURL:base});const login=await client.post("/api/auth/login",{data:{email:actor.email,password:actor.password}});
  assert.equal(login.status(),200);headers={cookie:login.headers()["set-cookie"].split(";")[0]};const state=await client.storageState();
  if(mode==="zoom"){
    context=await chromium.launchPersistentContext(path.join(priv,"zoom-"+randomUUID()),{channel:"chrome",headless:true,viewport:null,args:["--window-size=1440,1000"],locale:"zh-CN"});await context.addCookies(state.cookies);browser=context.browser();
  }else{
    browser=await chromium.launch({channel:"chrome",headless:true});
    context=await browser.newContext({viewport:{width:1440,height:1000},storageState:state,locale:"zh-CN",timezoneId:"Asia/Shanghai",
      ...(mode==="film"?{recordVideo:{dir:priv,size:{width:1440,height:1000}}}:{})});
  }
  page=await context.newPage();page.setDefaultTimeout(8500);video=page.video();started=Date.now();
  page.on("response",r=>{let u=new URL(r.url());if(u.pathname.startsWith("/api/work-reviews"))network.push({ms:Date.now()-started,path:u.pathname,method:r.request().method(),action:r.request().postDataJSON()?.action,status:r.status()});});
  page.on("pageerror",e=>console.error("page error",e.message));
}
const button=name=>page.getByRole("button",{name,exact:true});
const tab=name=>page.getByRole("tab",{name,exact:true});
const current=()=>page.getByRole("tabpanel");
const switchTab=async(label,ready)=>{await tab(label).click();await ready.waitFor();};
const openDetail=async()=>{await page.goto(base+direct);await page.getByRole("checkbox").first().waitFor();};
const getFacts=async()=>{const v=await api(agent);const todos=await Promise.all(actor.comparison.changes.slice(0,2).map(c=>api("/api/work-reviews/todos/"+c.todoId)));return {todos:todos.map(v=>[v.todo.id,v.todo.status,v.todo.version]),threads:v.threads.map(t=>[t.id,t.state,t.events.length])};};
const shot=async(name)=>{await page.evaluate(()=>document.fonts.ready);await page.screenshot({path:path.join(out,"screens",name+".png")});screens.push({name,...await page.evaluate(()=>({width:innerWidth,height:innerHeight,documentY:scrollY,overflow:document.documentElement.scrollWidth-innerWidth,focus:document.activeElement?.getAttribute("aria-label")||document.activeElement?.tagName}))});};
async function navigation(){
  await page.setViewportSize({width:900,height:430});await page.goto(base+detail+"#work-preparation");
  const field=page.getByRole("form",{name:"编辑会议议程"}).getByLabel("讨论重点").first();
  await field.fill("临时议程草稿仍在原版本");const prepSelect=current().getByRole("combobox",{name:/^准备版本/});const id=await prepSelect.inputValue();await prepSelect.selectOption(id);
  await page.locator("summary").filter({hasText:"背景、优先级与依据"}).first().click();
  const src=page.getByRole("button",{name:"议题原文 1",exact:true}).first();await src.scrollIntoViewIfNeeded();const y=await page.evaluate(()=>scrollY);
  await src.click();await page.getByRole("dialog").getByRole("button",{name:"查看上下文 →"}).first().click();await page.locator("[data-located=true]").waitFor();
  await page.keyboard.press("Escape");await expect(src).toBeFocused();await pause(210);await expect(src).toBeFocused();await expect(field).toHaveValue("临时议程草稿仍在原版本");assert.equal(await prepSelect.inputValue(),id);
  note("议程草稿、版本、原文返回",{y,returned:await page.evaluate(()=>scrollY),focused:true});
  await switchTab("工作脉络",page.getByRole("heading",{name:"决策时间线"}));
  const row=current().getByRole("listitem").filter({has:page.locator("summary").filter({hasText:"同步延迟监控"})}).last();
  await row.locator("summary").click();const link=row.getByRole("link",{name:"打开待办页"});await link.scrollIntoViewIfNeeded();const before=await page.evaluate(()=>scrollY);await link.click();
  await page.getByRole("heading",{name:"待办",exact:true}).waitFor();await page.goBack();await expect(tab("工作脉络")).toHaveAttribute("aria-selected","true");
  await page.getByRole("heading",{name:"决策时间线"}).waitFor();await expect(link).toBeVisible();const after=await page.evaluate(()=>scrollY);
  assert.ok(Math.abs(before-after)<=3,"读点 "+before+" → "+after);await expect(link).toBeFocused();await switchTab("会前准备",field);await expect(field).toHaveValue("临时议程草稿仍在原版本");note("离开档案后返回",{before,after,visible:true,focused:true,agendaDraftRetained:true});
}
async function menu(){
  await page.goto(base+list);const more=page.getByRole("button",{name:"客户工单同步一期的更多操作",exact:true});
  await more.press("Enter");await button("编辑").waitFor();await shot("project-menu");
  await button("编辑").click();const field=page.getByRole("dialog").getByLabel(/项目名称/);await expect(field).toHaveValue("客户工单同步一期");
  await shot("project-edit");await page.keyboard.press("Escape");await expect(more).toBeFocused();await pause(200);await expect(more).toBeFocused();
  await page.getByRole("tab",{name:/已归档/}).click();await page.getByRole("heading",{name:"交付记录"}).waitFor();await shot("archived-list");
  const tabHeader=page.getByRole("tab",{name:/已归档/});await tabHeader.press("ArrowLeft");await expect(page.getByRole("tab",{name:/使用中/})).toBeFocused();
  const session=await context.newCDPSession(page);await session.send("DOM.enable");await session.send("CSS.enable");const doc=await session.send("DOM.getDocument");const header=await session.send("DOM.querySelector",{nodeId:doc.root.nodeId,selector:"main h1"});
  const fonts=await session.send("CSS.getPlatformFontsForNode",{nodeId:header.nodeId});note("项目目录的键盘与标题字体",{escapeReturned:true,fonts:fonts.fonts.map(f=>f.familyName)});
}
async function empty(){
  await page.goto(base+list);await page.getByText("还没有使用中的项目",{exact:true}).waitFor();
  await page.getByRole("tab",{name:"已归档 0"}).click();await page.getByText("还没有归档项目",{exact:true}).waitFor();
  assert.deepEqual((await api("/api/work-reviews/projects?status=all")).projects,[]);
  await shot("empty-list");note("独立空账号",{active:0,archived:0});
}
async function pictures(){
  for(const [name,width,height] of [["desktop",1440,1000],["phone",390,844],["short",900,430]]){
    await page.setViewportSize({width,height});await page.goto(base+list);await page.getByRole("heading",{name:"客户工单同步一期"}).waitFor();await shot("list-"+name);
    await openDetail();await pause(240);await shot("detail-"+name);
    const trigger=page.getByRole("listitem").filter({has:page.getByRole("checkbox",{name:"B方案部署",exact:true})}).getByRole("button",{name:/依据/}), box=await trigger.boundingBox();await trigger.click();const locate=page.getByRole("button",{name:"查看上下文 →"}).first();await locate.waitFor();await pause(210);
    const after=await trigger.boundingBox();await shot("basis-"+name);await locate.scrollIntoViewIfNeeded();const y=await page.evaluate(()=>scrollY);
    await locate.click();await page.locator('[data-located="true"]').waitFor();await pause(230);await shot("full-"+name);
    await page.keyboard.press("Escape");await expect(locate).toBeFocused();await expect(page.getByRole("dialog")).toHaveCount(0);
    note(name+" 原文往返",{before:box,after,scrollBefore:y,scrollAfter:await page.evaluate(()=>scrollY)});
    for(let i=0;i<3;i++){await switchTab("工作脉络",page.getByRole("heading",{name:"决策时间线"}));await switchTab("会前准备",button("生成会议准备"));await switchTab("会后核对",page.getByRole("checkbox").first());}
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    await tab("会后核对").focus();await page.keyboard.press("ArrowRight");await expect(tab("工作脉络")).toBeFocused();
    await page.getByRole("heading",{name:"决策时间线"}).waitFor();await shot("history-"+name);
    await switchTab("会前准备",button("生成会议准备"));await shot("prepare-"+name);
  }
}
async function measure(){
  const read=()=>page.evaluate(()=>{const p=document.querySelector('[role=tabpanel]:not([hidden])');return {height:p.offsetHeight,top:p.getBoundingClientRect().top+scrollY,tabs:document.querySelector('[role=tablist]').getBoundingClientRect().top+scrollY,y:scrollY,actions:Array.from(p.querySelectorAll("button:enabled")).filter(b=>b.getClientRects().length&&!b.closest("[inert]")).length};});
  for(const [width,height] of [[1440,1000],[390,844]]){
    await page.setViewportSize({width,height});await openDetail();await pause(220);const before=await read();
    const match=u=>u.pathname===agent&&!u.search;
    await page.route(match,async r=>{const resp=await r.fetch();await pause(650);await r.fulfill({response:resp}).catch(()=>{});},{times:1});
    await tab("工作脉络").click();await page.getByText("正在读取项目成果…",{exact:true}).waitFor();const during=await read();
    assert.equal(await current().getByRole("button").count(),0);
    await page.emulateMedia({reducedMotion:"reduce"});await page.getByRole("heading",{name:"决策时间线"}).waitFor();const after=await read();
    assert.ok(Math.abs(before.height-during.height)<=1);assert.equal(before.tabs,during.tabs);note("650ms 换签 "+width,{before,during,after});
    await page.emulateMedia({reducedMotion:"no-preference"});
    await page.route(match,async r=>{const resp=await r.fetch();await pause(750);await r.fulfill({response:resp}).catch(()=>{});},{times:1});
    await tab("会前准备").click();await tab("会后核对").click();await page.getByRole("checkbox").first().waitFor();await pause(800);
    await expect(tab("会后核对")).toHaveAttribute("aria-selected","true");
    await page.route(match,r=>r.fulfill({status:503,contentType:"application/json",body:"{}"}),{times:1});await tab("工作脉络").click();
    await button("重新读取").waitFor();const failed=await read();await button("重新读取").click();await page.getByRole("heading",{name:"决策时间线"}).waitFor();note("反向切换与原位重试 "+width,{failed});
    await switchTab("会后核对",page.getByRole("checkbox").first());const rounds=page.getByLabel("核对轮次");const options=await rounds.locator("option").evaluateAll(os=>os.map(o=>o.value));assert.ok(options.length>1);
    const other=options.find(v=>v!==actor.task);await page.getByRole("checkbox").first().check();
    await page.route(u=>u.pathname===agent&&u.searchParams.has("findingId"),async r=>{const response=await r.fetch();await pause(700);await r.fulfill({response}).catch(()=>{});},{times:1});
    await page.getByRole("button",{name:/核对依据/}).first().click();await rounds.selectOption(other);await pause(760);
    await expect(rounds).toHaveValue(other);assert.equal(await page.getByRole("button",{name:"查看上下文 →"}).count(),0);
    await rounds.selectOption(actor.task);await expect(page.getByRole("checkbox").first()).toBeChecked();await page.getByRole("checkbox").first().uncheck();
    await page.getByRole("link",{name:"项目",exact:true}).click();await page.getByRole("heading",{name:"项目",exact:true}).waitFor();await page.goBack();await expect(page.getByLabel("核对轮次")).toHaveValue(actor.task);await expect(tab("会后核对")).toHaveAttribute("aria-selected","true");
    note("跨轮迟到依据与返回 "+width,{rounds:options.length,staleSourceVisible:false,roundSelectionRestored:true});
    await page.goto(base+list+"/"+actor.aux);await page.getByText("还没有项目比较",{exact:true}).waitFor();note("正式空项目 "+width,await read());
  }
}
async function zoom(){
  const settings=await context.newPage();await settings.goto("chrome://settings/appearance");const select=settings.locator("select#zoomLevel");
  await select.selectOption({label:"200%"});await page.bringToFront();const surface=await context.newCDPSession(page);
  const take=async(name)=>{const b=Buffer.from((await surface.send("Page.captureScreenshot",{format:"png",fromSurface:true,captureBeyondViewport:false})).data,"base64");fs.writeFileSync(path.join(out,"screens",name+".png"),b);
    const size=await page.evaluate(()=>({width:innerWidth,height:innerHeight,dpr:devicePixelRatio,y:scrollY,overflow:document.documentElement.scrollWidth-innerWidth}));assert.equal(size.overflow,0);assert.equal(size.dpr,2);screens.push({name,...size,image:[b.readUInt32BE(16),b.readUInt32BE(20)]});};
  await page.goto(base+list);await page.getByRole("heading",{name:"客户工单同步一期"}).waitFor();await take("native200-list");
  await openDetail();await take("native200-detail");await page.getByRole("button",{name:/核对依据/}).first().click();const loc=page.getByRole("button",{name:"查看上下文 →"}).first();await loc.click();await page.locator("[data-located=true]").waitFor();await take("native200-full");
  await button("返回来源位置").scrollIntoViewIfNeeded();await page.keyboard.press("Escape");await expect(loc).toBeFocused();note("200% Esc 返焦");await select.selectOption({label:"100%"});await settings.close();
}
async function film(){
  const mark=name=>note(name,{ms:Date.now()-started});
  await page.goto(base+list);await page.getByRole("heading",{name:"客户工单同步一期"}).waitFor();await pause(600);
  await page.getByRole("link",{name:/查看项目/}).first().click();await page.getByRole("checkbox").first().waitFor();await pause(600);
  await page.route(u=>u.pathname===agent&&!u.search,async r=>{const resp=await r.fetch();await pause(650);await r.fulfill({response:resp});},{times:1});
  mark("换签等待");await switchTab("工作脉络",page.getByRole("heading",{name:"决策时间线"}));await pause(550);
  await switchTab("会后核对",page.getByRole("checkbox").first());await pause(320);
  mark("展开依据");await page.getByRole("button",{name:/核对依据/}).first().click();const loc=page.getByRole("button",{name:"查看上下文 →"}).first();await loc.waitFor();await pause(700);
  await loc.click();await page.locator("[data-located=true]").waitFor();await pause(650);mark("原文退场");await page.keyboard.press("Escape");await expect(loc).toBeFocused();await pause(500);
  await page.getByRole("checkbox").first().check();await pause(450);await button("预览所选修改 →").click();await button("确认保存选中的修改").waitFor();mark("固定预览");await shot("fixed-preview");await pause(650);
  await button("确认保存选中的修改").click();await pause(220);await shot("approve-dialog");await pause(400);mark("退出核对");await button("返回核对").click();await pause(350);
  await button("确认保存选中的修改").click();await pause(450);mark("最终确认");await button("确认保存 1 项").click();await page.getByText(/已保存 1 项，未采用/).waitFor();await pause(750);
  mark("顶栏离开");await page.getByRole("link",{name:"项目",exact:true}).click();await page.getByRole("heading",{name:"客户工单同步一期"}).waitFor();await pause(650);
}


async function manage(){
  const name="样例交付 "+randomUUID().slice(0,6), longer=name+" · 多方协作项目 · "+("数据核对与资料交接".repeat(9));
  const rows=async()=>(await api("/api/work-reviews/projects?status=all")).projects;
  await page.goto(base+list);await button("新建项目").click();
  await page.getByLabel(/项目名称/).fill(name);await button("创建项目").click();await page.getByRole("heading",{name}).waitFor();
  const made=(await rows()).find(p=>p.name===name);assert.ok(made);assert.equal(made.description,null);
  const menu=async(text,action)=>{const row=page.getByRole("listitem").filter({has:page.getByRole("heading",{name:text,exact:true})});await row.getByRole("button",{name:/更多操作/}).click();await row.getByRole("button",{name:action,exact:true}).click();};
  await menu(name,"编辑");await page.getByLabel(/项目名称/).fill(longer);await page.getByLabel(/说明/).fill("跨团队资料核对，含长期保留的交付资料。".repeat(8));
  await button("保存修改").click();await page.getByRole("heading",{name:longer}).waitFor();const edited=(await api("/api/work-reviews/projects/"+made.id)).project;
  assert.equal(edited.name,longer);const meetingPath="/api/work-reviews/meetings/"+actor.meeting;
  const m=(await api(meetingPath)).meeting;
  await api(meetingPath+"/projects","PATCH",{expectedVersion:m.version,projectIds:[actor.project,made.id],operationKey:randomUUID()});
  await menu(longer,"归档");await button("确认归档").click();await page.getByRole("tab",{name:/已归档/}).click();await page.getByRole("heading",{name:longer}).waitFor();
  const archived=(await api("/api/work-reviews/projects/"+made.id)).project;assert.equal(archived.status,"archived");
  const linked=(await api("/api/work-reviews/meetings?projectScope=project&projectId="+made.id)).meetings;
  assert.ok(linked.some(x=>x.id===m.id||x.meeting?.id===m.id));
  const other=(await api("/api/work-reviews/meetings")).meetings.map(x=>x.meeting??x).find(x=>x.id!==m.id);
  assert.ok(other?.id);const candidate=(await api("/api/work-reviews/meetings/"+other.id)).meeting;
  const bad=await client.patch("/api/work-reviews/meetings/"+other.id+"/projects",{headers,data:{expectedVersion:candidate.version,projectIds:[actor.project,made.id],operationKey:randomUUID()}});
  const reason=await bad.json();assert.equal(bad.status(),409,JSON.stringify(reason));assert.equal(reason.error,"project_archived");note("归档保留历史关联，拒绝新增",{newAssociationStatus:bad.status(),reason:reason.error,linkedMeetings:linked.length});
  await menu(longer,"恢复");await button("确认恢复").click();await expect(page.getByRole("heading",{name:longer})).toHaveCount(0);
  await page.getByRole("tab",{name:/使用中/}).click();await menu(longer,"归档");await button("确认归档").click();
  await page.getByRole("tab",{name:/已归档/}).click();await menu(longer,"删除");await button("取消").click();await menu(longer,"删除");await button("确认删除").click();
  await expect(page.getByRole("heading",{name:longer})).toHaveCount(0);
  assert.equal((await client.get("/api/work-reviews/projects/"+made.id,{headers})).status(),404);
  assert.equal((await api(meetingPath)).meeting.id,m.id);assert.ok(!(await rows()).some(p=>p.id===made.id));
  note("新建、编辑、归档、恢复、取消删除及正式删除已读回",{version:edited.version,missing:404,meetingPreserved:true});
  for(let i=0;i<7;i++)await api("/api/work-reviews/projects","POST",{name:"交付资料 "+(i+1)+" · "+randomUUID().slice(0,4),description:i%2?"补充项目资料。":null,operationKey:randomUUID()},201);
  await page.reload();await page.getByRole("heading",{name:"客户工单同步一期"}).waitFor();assert.ok(await page.getByRole("listitem").count()>=9);await shot("many");
}
async function flow(){
  await page.goto(base+detail+"#work-preparation");
  const goal="交接核对 "+randomUUID().slice(0,6);
  await page.getByLabel("下次会议想重点讨论什么？").fill(goal);await button("生成会议准备").click();
  let record=(await until(()=>api(prep),s=>s.preparations.some(p=>p.goal===goal))).preparations.find(p=>p.goal===goal);
  assert.equal(record.status,"draft");assert.equal(record.meetingId,null);const initial=await getFacts();
  const editor=page.getByRole("form",{name:"编辑会议议程"});await editor.waitFor();
  const field=editor.getByLabel("讨论重点").first();await field.fill("核实交接清单与部署完成的依据");
  await switchTab("工作脉络",page.getByRole("heading",{name:"决策时间线"}));
  await switchTab("会前准备",button("生成会议准备"));await expect(field).toHaveValue("核实交接清单与部署完成的依据");
  await button("保存会议准备").click();const read=async()=> (await api(prep)).preparations.find(p=>p.id===record.id);
  record=await until(read,p=>p.status==="saved");assert.equal(record.agenda[0].question,"核实交接清单与部署完成的依据");assert.equal(record.meetingId,null);
  await page.getByLabel("选择实际会议").selectOption(actor.meeting);await button("确认关联会议").click();record=await until(read,p=>p.meetingId===actor.meeting);
  note("草稿、保存、关联独立读回",{savedAgenda:record.agenda.length,status:record.status,version:record.version});
  await switchTab("会后核对",page.getByRole("heading",{name:"核对修改建议"}));await page.locator("summary").filter({hasText:"会前／会后对照"}).click();
  await button("生成会后对照").click();record=await until(read,p=>!!p.review);assert.equal(record.review.confirmed,false);assert.deepEqual(await getFacts(),initial);
  await button("确认对照，整理会后工作").click();record=await until(read,p=>p.review?.confirmed===true);const taskId=record.followUpTaskId;assert.ok(taskId);
  let round=async()=>(await api(agent)).tasks.find(v=>v.task.id===taskId);
  await until(round,t=>!!t?.artifact?.preview);await expect(page.getByLabel("核对轮次")).toHaveValue(taskId);
  const item=page.getByRole("checkbox",{name:"B方案部署",exact:true});await item.waitFor();await expect(item).not.toBeChecked();await item.check();
  assert.deepEqual(await getFacts(),initial);note("暂选只在本页，待办及关系版本相同");
  await page.route(u=>u.pathname===agent,async r=>{if(r.request().method()!=="PATCH"||r.request().postDataJSON().action!=="select"){await r.fallback();return;}
    const actual=await r.fetch();note("服务已接收选择，受控丢回执",{upstream:actual.status()});await r.abort("failed");});
  await button("预览所选修改 →").click();let fixed=await until(round,t=>t?.task.approval?.status==="pending");assert.deepEqual(fixed.artifact.preview.selectedKeys,["done_deploy"]);
  await page.unrouteAll({behavior:"wait"});await page.reload();await button("确认保存选中的修改").waitFor();
  assert.deepEqual(await getFacts(),initial);note("固定预览尚未应用",{selected:fixed.artifact.preview.selectedKeys,todos:initial.todos.map(v=>v.slice(1)),threads:initial.threads.length});
  await button("确认保存选中的修改").click();const submit=button("确认保存 1 项");await submit.evaluate(b=>{b.click();b.click();});
  const saved=await until(round,t=>!!t.artifact?.applied);await page.reload();await page.getByText(/已保存 1 项，未采用/).waitFor();
  const final=await getFacts();assert.equal(final.todos[0][1],"completed");assert.deepEqual(final.todos[1],initial.todos[1]);assert.deepEqual(final.threads,initial.threads);
  assert.equal(network.filter(e=>e.action==="approval").length,1);note("最终批准与刷新读回",{selected:saved.artifact.applied.selectedKeys,rejected:saved.artifact.applied.rejectedKeys,todos:final.todos.map(v=>v.slice(1)),unchangedThreads:final.threads.length,approvalRequests:1});
}
async function faults(){
  const state=await api(prep), record=state.preparations[0];assert.ok(record);
  const goal="并发修改 "+randomUUID().slice(0,6);
  const start=await api(prep,"POST",{mode:"prepare",id:randomUUID(),goal},202);
  const find=()=>api(prep).then(x=>x.preparations.find(p=>p.id===start.preparationId));const p=await until(find,p=>!!p);
  await page.goto(base+detail+"?section=prepare&prep="+p.id);const form=page.getByRole("form",{name:"编辑会议议程"});await form.waitFor();
  const field=form.getByLabel("讨论重点").first();await field.fill("本窗口未保存的交接草稿");
  const {userEdited,sourceInvalid,...first}=p.agenda[0];
  await api(prep,"PATCH",{action:"save",id:p.id,expectedVersion:p.version,operationKey:randomUUID(),agenda:[{...first,question:"另一窗口已保存的议题"}]});
  await button("保存会议准备").click();await page.getByText(/议程已更新，已保留/).waitFor();await expect(field).toHaveValue("本窗口未保存的交接草稿");
  await button("放弃旧稿，读取当前议程").click();await expect(field).toHaveValue("另一窗口已保存的议题");note("真实版本冲突",{status:network.find(e=>e.status===409)?.status,localDraftPreserved:true});
  const otherId=record.id, versions=current().getByRole("combobox",{name:/^准备版本/});
  await versions.selectOption(otherId);await field.fill("保留在另一份议程的未提交草稿");
  await versions.selectOption(p.id);await field.fill("在原版本确认保存的议题");
  let release,observed;const gate=new Promise(r=>release=r),upstream=new Promise(r=>observed=r);
  await page.route(u=>u.pathname===prep,async r=>{
    if(r.request().method()!=="PATCH"){await r.fallback();return;}
    const res=await r.fetch();observed(res.status());await gate;await r.fulfill({response:res});
  });
  await button("保存会议准备").click();assert.equal(await upstream,200);
  await versions.selectOption(otherId);release();await page.unrouteAll({behavior:"wait"});
  await expect(versions).toHaveValue(otherId);await expect(field).toHaveValue("保留在另一份议程的未提交草稿");assert.equal((await find()).agenda[0].question,"在原版本确认保存的议题");
  note("迟到的保存回执",{originalVersionUpdated:true,otherDraftPreserved:true});
  // Drop the meeting from the synthetic project. Its original findings must cease to be available there.
  const m=(await api("/api/work-reviews/meetings/"+actor.meeting)).meeting;
  await api("/api/work-reviews/meetings/"+actor.meeting+"/projects","PATCH",{expectedVersion:m.version,projectIds:[],operationKey:randomUUID()});
  const denied=await client.get(agent+"?findingId="+actor.findings.deploy_done,{headers});assert.ok([404,409,410].includes(denied.status()));
  const projected=(await api(agent)).tasks.filter(t=>t.artifact?.state==="invalidated");assert.ok(projected.length);
  await page.goto(base+direct);await page.getByText(/来源已变化，旧比较与预览已失效/).first().waitFor();assert.equal(await page.getByRole("checkbox").count(),0);
  const other=JSON.parse(fs.readFileSync(path.join(priv,"demo.json")));assert.equal((await client.get("/api/work-reviews/projects/"+other.project+"/agent",{headers})).status(),404);
  note("真实来源解除及跨账号读取",{source:denied.status(),invalidated:projected.length,crossAccount:404});
}
(async()=>{
  try{await setup();await ({screens:pictures,geometry:measure,zoom,film,manage,flow,faults,empty,navigation,menu}[mode])();dump(mode,{points,screens,network});}
  catch(e){console.error(e.stack);if(page){console.error((await page.locator("body").innerText()).slice(-2400));
    if(mode==="navigation")console.error(await page.evaluate(()=>({point:history.state?.projectReadPoint,hasDetails:document.querySelectorAll("[data-archive-entry]").length,open:[...document.querySelectorAll("details[open]")].map(e=>e.dataset.archiveEntry),y:scrollY,focus:document.activeElement?.tagName})));}process.exitCode=1;}
  finally{await context?.close();if(mode==="film"&&video){const src=await video.path();fs.copyFileSync(src,path.join(priv,"walkthrough.webm"));}await browser?.close();await client?.dispose();}
})();
