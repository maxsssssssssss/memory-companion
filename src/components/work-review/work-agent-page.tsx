"use client";

import Link from "next/link";
import {useCallback,useContext,useEffect,useLayoutEffect,useRef,useState} from "react";
import {ProductState} from "@/components/product-system/product-primitives";
import type {WorkAgentProjectView, WorkAgentTaskView} from "@/lib/domain/work-agent";
import {ArchiveDialog,ArchivePresence,ArchiveTabs} from "./work-archive";
import {ProjectComparison,roundStatus} from "./work-project-comparison";
import {WorkReviewContext,type ProjectPosition} from "./work-review-shell";
import {ProjectFacts} from "./work-project-facts";
import {PreparationMaterial,usePreparationArchive} from "./work-preparation-panel";
import {ProjectReadingDialog,type ProjectReading} from "./work-project-evidence";
import {projectRequest,useProjectRead} from "./work-project-read";
import a from "./work-archive.module.css";
import s from "./work-agent.module.css";

type Section="prepare"|"review"|"history";
type Props={projectId:string;meetingId?:string;prepareMeetingId?:string;initialSection?:Section};
const indexes:Record<Section,string>={prepare:"会前准备",review:"会后核对",history:"工作脉络"};
const running=(status:string)=>status==="running"||status==="ready";
function locationFor(initialSection:Props["initialSection"],prepareMeetingId:Props["prepareMeetingId"]) {
  const url=typeof window==="undefined"?null:new URL(window.location.href);
  const section=initialSection??url?.searchParams.get("section");
  const tab:Section=section && Object.hasOwn(indexes,section) ? section as Section :
    prepareMeetingId || url?.hash==="#work-preparation" ? "prepare" :
    url?.hash==="#work-timeline"||url?.hash==="#work-radar"?"history":"review";
  return {tab,round:url?.searchParams.get("round")??"",prep:url?.searchParams.get("prep")??""};
}
function remember(name:string,value:string) {
  const url=new URL(window.location.href);
  url.searchParams.set(name,value);
  url.hash="";
  window.history.replaceState(window.history.state,"",url);
}
export function WorkAgentPage(props:Props) {return <ProjectArchive key={props.projectId} {...props}/>;}

function ProjectArchive({projectId,meetingId,prepareMeetingId,initialSection}:Props) {
  const url="/api/work-reviews/projects/"+encodeURIComponent(projectId)+"/agent";
  const context=useContext(WorkReviewContext);
  const returnRef=context?.projectReturn, account=context?.user.id;
  const [saved]=useState(()=>{
    const last=returnRef?.current;
    return last?.account===account && last?.position.projectId===projectId && last.address===window.location.href ? last : null;
  });
  const [entry]=useState(()=>locationFor(initialSection,prepareMeetingId));
  const [tab,setTab]=useState<Section>(entry.tab), [round,setRound]=useState(entry.round);
  const [compareOpen,setCompareOpen]=useState(false);
  const [targetMeeting,setTargetMeeting]=useState(meetingId??"");
  const [goal,setGoal]=useState(saved?.comparisonGoal??"今天这场会和之前有什么变化？");
  const agent=useProjectRead<WorkAgentProjectView>(url);
  const prep=usePreparationArchive(projectId,meetingId,prepareMeetingId,entry.prep||saved?.preparation,saved?.agendaDrafts,saved?.preparationGoal);
  const [busy,setBusy]=useState(false),[writeError,setWriteError]=useState<string|null>(null);
  const [reading,setReading]=useState<ProjectReading|null>(null),[revision,setRevision]=useState(0);
  const [retract,setRetract]=useState<string|null>(null);
  const [waiting,setWaiting]=useState<number|null>(null);
  const root=useRef<HTMLDivElement>(null),sequence=useRef(0),selection=useRef(0);
  const live=useRef(true),lock=useRef(false);
  const operations=useRef(new Map<string,string>()).current;
  const drafts=useRef(saved?.selections??new Map<string,string[]>()).current;
  const origin=useRef<{element:HTMLElement|null;y:number}|null>(null);
  function openReading(value:ProjectReading){origin.current={element:document.activeElement as HTMLElement|null,y:window.scrollY};setReading(value);}
  function closeReading(){
    const from=origin.current;setReading(null);setRevision(n=>n+1);
    requestAnimationFrame(()=>{if(live.current&&from?.element?.isConnected){from.element.focus({preventScroll:true});if(window.scrollY!==from.y)window.scrollTo(0,from.y);}});
  }
  const view=agent.data, tasks=view?.tasks??[], meetings=prep.data?.meetings??[];
  const hasRunning=tasks.some(v=>running(v.task.status));
  const chosen=round ? tasks.find(v=>v.task.id===round) :
    (meetingId?tasks.find(v=>(v.meetingId??v.artifact?.meetingId)===meetingId):tasks[0]);
  const chosenMeeting=chosen?.meetingId??chosen?.artifact?.meetingId;
  const meeting=meetings.find(m=>m.id===chosenMeeting);
  const pending=tasks.filter(v=>running(v.task.status)||v.task.status==="waiting"||v.task.status==="paused"||v.task.status==="needs_attention");
  const waitingReviews=prep.data?.preparations.filter(p=>p.review&&!p.review.confirmed)??[];
  const pendingPrep=prep.data?.tasks.filter(t=>!["ended","cancelled","budget_exhausted"].includes(t.status))??[];
  const archived=view?.project.status==="archived";
  const workError=agent.error ?? (tab==="history"?null:prep.readError);
  const [position]=useState<ProjectPosition|null>(()=>saved?.position ??
    (typeof history!=="undefined" && history.state?.projectReadPoint?.projectId===projectId ? history.state.projectReadPoint : null));
  const restored=useRef(false);
  useLayoutEffect(()=>{
    if(restored.current || !position || !view || !prep.data || !root.current)return;
    restored.current=true;
    const panel=root.current.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])');
    if(!panel)return;
    const entries=Array.from(panel.querySelectorAll<HTMLDetailsElement>("details[data-archive-entry]"));
    for(const el of entries)if(position.expanded?.includes(el.dataset.archiveEntry!))el.open=true;
    const scope=entries.find(el=>el.dataset.archiveEntry===position.linkScope)??panel;
    const link=Array.from(scope.querySelectorAll<HTMLAnchorElement>("a[href]")).find(a=>a.getAttribute("href")===position.link);
    link?.focus({preventScroll:true});
    if(position.y)window.scrollTo(0,position.y);
    if(returnRef)returnRef.current=null;
  },[view,prep.data,position,returnRef]);
  useEffect(()=>{
    live.current=true;
    return()=>{live.current=false;};
  },[]);
  useEffect(()=>{
    const save=(link:HTMLAnchorElement|null)=>{
      const panel=root.current?.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])');
      if(!panel)return;
      const point:ProjectPosition={projectId,y:window.scrollY,link:link?.getAttribute("href")??null,
        linkScope:link?.closest<HTMLElement>("[data-archive-entry]")?.dataset.archiveEntry,
        expanded:Array.from(panel.querySelectorAll<HTMLElement>("details[open][data-archive-entry]"),el=>el.dataset.archiveEntry!),
        filter:panel.querySelector<HTMLElement>('[data-loop-filter][aria-pressed="true"]')?.dataset.loopFilter};
      window.history.replaceState({...window.history.state,projectReadPoint:point},"");
      if(returnRef&&account)returnRef.current={account,address:window.location.href,position:point,
        preparation:prep.chosen?.id??"",preparationGoal:prep.goal,comparisonGoal:goal,agendaDrafts:prep.drafts,selections:drafts};
    };
    const onLink=(e:MouseEvent)=>{
      const link=(e.target as Element).closest?.<HTMLAnchorElement>("a[href]");
      if(link && !e.metaKey && !e.ctrlKey && link.target!=="_blank")save(link);
    };
    const onHide=()=>save(document.activeElement?.closest<HTMLAnchorElement>("a[href]")??null);
    document.addEventListener("click",onLink,true);window.addEventListener("pagehide",onHide);
    return()=>{document.removeEventListener("click",onLink,true);window.removeEventListener("pagehide",onHide);};
  },[projectId,account,returnRef,prep.chosen?.id,prep.goal,prep.drafts,goal,drafts]);
  const refresh=useCallback(()=>Promise.all([agent.reload(),prep.reload()]),[agent.reload,prep.reload]);
  useEffect(()=>{if(!hasRunning)return;const t=setInterval(()=>void agent.reload(),1500);return()=>clearInterval(t);},[hasRunning,agent.reload]);
  useEffect(()=>{
    const focus=()=>{if(document.visibilityState!=="hidden"){void refresh();setRevision(n=>n+1);}};
    window.addEventListener("focus",focus);
    document.addEventListener("visibilitychange",focus);
    return()=>{
      window.removeEventListener("focus",focus);
      document.removeEventListener("visibilitychange",focus);
    };
  },[refresh]);

  function switchTo(next:Section, force=false){
    if(next===tab&&!force)return;
    const id=++sequence.current;
    const panel=root.current?.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])');
    setWaiting(panel?.offsetHeight??0);setTab(next);setReading(null);setWriteError(null);selection.current++;
    remember("section",next);
    void refresh().then(()=>{if(live.current&&sequence.current===id)setWaiting(null);});
  }
  function chooseRound(id:string){
    selection.current++;setReading(null);setWriteError(null);setRound(id);remember("round",id);
    const associated=prep.data?.preparations.find(p=>p.followUpTaskId===id);
    if(associated)choosePrep(associated.id);
  }
  function choosePrep(id:string){selection.current++;prep.select(id);remember("prep",id);}
  function showRound(id:string){chooseRound(id);switchTo("review");}
  async function mutate(payload:Record<string,unknown>,method="PATCH"){
    if(lock.current)return false;
    lock.current=true;setBusy(true);setWriteError(null);
    const at=selection.current,digest=JSON.stringify([method,payload]);
    let key=operations.get(digest);
    if(!key){key=crypto.randomUUID();operations.set(digest,key);}
    const identity=method==="POST"?{id:key}:payload.action==="retract"?{operationKey:key}:{eventId:key};
    try {
      const result=await projectRequest<{task?:WorkAgentTaskView}>(url,method,{...payload,...identity});
      if(!live.current)return false;
      operations.delete(digest);
      if(method==="POST"&&result.task&&selection.current===at)chooseRound(result.task.task.id);
      await agent.reload();return true;
    }catch(e){if(live.current){if(selection.current===at)setWriteError(e instanceof Error?e.message:"未收到回执，请重新读取。");await agent.reload();}return false;}
    finally{lock.current=false;if(live.current)setBusy(false);}
  }
  const start=(from?:WorkAgentTaskView)=>{
    const target=from?.artifact?.meetingId??targetMeeting;
    if(target)void mutate({meetingId:target,goal:from?"保存这次比较中选中的后续工作":goal,...(from?{fromTaskId:from.task.id}:{})},"POST");
  };
  const openedAt=selection.current;
  const preparationProps={projectId,meetingId,prepareMeetingId,model:prep,archived,onSelect:choosePrep,onSource:(id:string)=>openReading({id}),
    onFollowUp:async(id:string)=>{await agent.reload();if(live.current&&openedAt===selection.current)showRound(id);}};
  const linked=prep.data?.preparations.find(p=>p.followUpTaskId===chosen?.task.id && !!chosen);
  const entryChecked=useRef(false);
  useEffect(()=>{
    if(entryChecked.current||!view||!prep.data)return;
    entryChecked.current=true;
    if(entry.round&&!entry.prep&&round===entry.round&&linked){prep.select(linked.id);remember("prep",linked.id);}
  },[entry,round,linked,view,prep]);
  const review=<>
    <header className={s.reviewHeader}><div><h2>{chosen?.artifact?.preview?"核对修改建议":"会后核对"}</h2>
      {tasks.length>0 && <label className={s.round}><span>核对轮次</span><select aria-label="核对轮次" value={chosen?.task.id??""} onChange={e=>chooseRound(e.target.value)}>
        {!chosen&&<option value="">选择本次核对</option>}
        {tasks.map((v,i)=><option key={v.task.id} value={v.task.id}>第 {tasks.length-i} 轮 · {meetings.find(m=>m.id===(v.meetingId??v.artifact?.meetingId))?.title??v.task.goal} · {roundStatus(v)}</option>)}
      </select></label>}</div>
      {chosen&&<p className={s.caption}>{meeting ? meeting.meetingDate+" · "+meeting.title : chosen.task.goal}
        {" · "}{linked?"关联准备版本 "+linked.version:"独立项目比较"}</p>}
      {chosen?.artifact?.coverage&&<details className={s.coverage}><summary>资料范围</summary><p>{chosen.artifact.coverage.notice}</p></details>}
    </header>
    {chosen?<ProjectComparison key={chosen.task.id+":"+chosen.artifact?.preview?.fingerprint} view={chosen} busy={busy} error={writeError}
      url={url} onControl={mutate} onLocate={openReading} onContinue={()=>start(chosen)} drafts={drafts} revision={revision}/>:
      <p className={a.empty}>{tasks.length?"这场会议暂无核对轮次":"还没有项目比较"}</p>}
    <details className={s.disclosure} open={!chosen||undefined}><summary>开始项目比较</summary>
      <form className={s.form} onSubmit={e=>{e.preventDefault();start();}}>
        <label>已核对会议<select value={targetMeeting} onChange={e=>setTargetMeeting(e.target.value)} required><option value="">选择会议</option>
          {meetings.filter(m=>m.reviewed).map(m=><option key={m.id} value={m.id}>{m.meetingDate} · {m.title}</option>)}</select></label>
        <label htmlFor="work-agent-goal">这场会之后，你想整理什么？</label>
        <textarea id="work-agent-goal" value={goal} onChange={e=>setGoal(e.target.value)} required maxLength={2000}/>
        <button type="submit" className={a.primary} disabled={busy||archived||!targetMeeting||!goal.trim()}>与项目历史对比</button>
      </form></details>
    <details data-archive-entry="preparation-review" className={s.disclosure} open={compareOpen||!chosen} onToggle={e=>setCompareOpen(e.currentTarget.open)}><summary>会前／会后对照{prep.chosen ? " · 版本 "+prep.chosen.version : ""}</summary>
      {prep.data&&!prep.data.preparations.length?<p>还没有可对照的会议准备。</p>:<PreparationMaterial {...preparationProps} side="after"/>}
    </details></>;
  const content={prepare:<PreparationMaterial {...preparationProps} side="before"/>,review,
    history:view?<ProjectFacts data={view} initialFilter={position?.filter} busy={busy} onSource={id=>openReading({id})} onRetract={setRetract} onTask={showRound}/>:null};
  const unavailable=!view || (tab!=="history"&&!prep.data);
  const gated=waiting!==null || Boolean(workError) || unavailable;
  return <main className={a.page}>
    <Link className={a.back} href="/work-review/projects">← 返回项目</Link>
    <header className={s.head}><div className={s.title}><h1>{view?.project.name??"项目档案"}</h1>
      {archived&&<span className={s.badge}>已归档</span>}
      {chosen?.task.status==="waiting"&&<span className={s.badge}>{chosen.task.approval?.status==="pending"?"本轮待最终确认":"本轮待核对"}</span>}</div>
      <div className={s.headTools}>
      {pending.length+pendingPrep.length+waitingReviews.length>0&&<details className={s.settings}><summary>继续整理 · {pending.length+pendingPrep.length+waitingReviews.length}</summary><div>
        {pending.map(v=><button key={v.task.id} className={a.link} onClick={e=>{e.currentTarget.closest("details")!.open=false;showRound(v.task.id);}}>{v.task.goal} · {roundStatus(v)} →</button>)}
        {pendingPrep.map(t=><button key={t.id} className={a.link} onClick={e=>{e.currentTarget.closest("details")!.open=false;choosePrep(t.preparationId);switchTo(t.mode==="prepare"?"prepare":"review");if(t.mode==="review")setCompareOpen(true);}}>{t.mode==="prepare"?"会前准备":"会后对照"} · 继续整理 →</button>)}
        {waitingReviews.map(p=><button key={p.id} className={a.link} onClick={e=>{e.currentTarget.closest("details")!.open=false;choosePrep(p.id);switchTo("review");setCompareOpen(true);}}>{p.meetingTitle} · 继续核对对照 →</button>)}</div></details>}
      {view&&<details className={s.settings}><summary>项目设置</summary><div>{view.project.description&&<p>{view.project.description}</p>}
        <Link href={"/work-review/projects?manage="+encodeURIComponent(projectId)}>管理这个项目 →</Link></div></details>}</div></header>
    <div ref={root} className={s.archive}>
      <ArchiveTabs ariaLabel="项目档案" value={tab} onChange={id=>switchTo(id as Section)} items={(Object.keys(indexes) as Section[]).map(id=>({
        id,label:indexes[id],panel:<>
          {tab===id&&gated&&(waiting!==null||!workError?<div className={s.loading} role="status" style={{minHeight:waiting??undefined}}>正在读取项目成果…</div>
            :<ProductState title="需要核对" tone="error" description={workError} action={<button className={a.secondary} type="button" onClick={()=>switchTo(tab,true)}>重新读取</button>}/>)}
          <div hidden={tab===id && gated} inert={tab!==id||gated}>{writeError&&tab===id&&<p role="alert">{writeError} <button className={a.link} onClick={()=>{setWriteError(null);switchTo(tab,true);}}>刷新结果</button></p>}
            {content[id]}</div></>
      }))}/>
    </div>
    <ProjectReadingDialog url={url} reading={reading} onClose={closeReading} revision={revision}/>
    <ArchivePresence open={!!retract}>{retract&&<ArchiveDialog open title="撤回错误关联" onClose={()=>{if(!busy)setRetract(null);}} footer={<button type="button" className={a.primary} disabled={busy} onClick={async()=>{if(await mutate({action:"retract",eventId:retract}))setRetract(null);}}>确认撤回关联</button>}>
      <p>保留撤回历史，当前状态转为待核实。原会议记录保持原样。</p>{writeError&&<p role="alert">{writeError}</p>}</ArchiveDialog>}</ArchivePresence>
  </main>;
}
