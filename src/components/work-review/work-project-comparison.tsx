"use client";

import {useState} from "react";
import type {WorkAgentTaskView, WorkAgentPreview} from "@/lib/domain/work-agent";
import {ArchiveDialog,ArchivePresence} from "./work-archive";
import {ProjectExcerpt,type ProjectReading} from "./work-project-evidence";
import a from "./work-archive.module.css";
import s from "./work-agent.module.css";

const categories={added:"新增事项",changed:"变化与关联建议",resolved:"建议关闭的问题",unresolved:"尚未解决",uncertain:"待核实 / 缺少后续记录"};
export function roundStatus({task,artifact}:WorkAgentTaskView) {
  if(artifact?.state==="invalidated")return "来源已变化";
  if(artifact?.applied)return "已应用修改";
  if(task.approval?.status==="rejected")return "已拒绝修改";
  if(task.approval?.status==="pending")return "待最终确认";
  if(task.wait?.kind==="feedback")return "等待反馈";
  return {ready:"准备中",running:"正在比较",waiting:"待核对建议",paused:"已暂停",cancelled:"已取消",ended:"本轮已结束",needs_attention:"需要核对",budget_exhausted:"已达执行上限"}[task.status];
}

function describe(value:string) {
  try {const x=JSON.parse(value);if(x===null||typeof x!=="object")return value;
    const names:Record<string,string>={title:"内容",status:"状态",owner:"负责人",due:"期限",kind:"归属"};
    const labels:Record<string,string>={open:"未完成",completed:"已完成",self:"我的待办",waiting_for_other:"等待他人"};
    return Object.entries(x).filter(([k])=>k in names).map(([k,v])=>names[k]+"："+(labels[String(v)]??v??"未设置")).join("，");
  }catch{return value;}
}
function suggestion(item:WorkAgentPreview["changes"][number],sources:WorkAgentTaskView["artifact"]){
  const change=item.change;
  if(change.kind==="relation"){
    const anchor=sources?.sources.find(source=>source.findingId===change.anchorFindingId);
    const current=/^项目当前状态：([^。]+)。/.exec(item.before)?.[1];
    const next={resolves:"已解决",reopens:"重新打开",suspends:"已暂停",withdraws:"已撤回",supersedes:"替代原决定",records:"记录关系",tracks:"关联待办"}[change.relation];
    if(anchor && current)return {title:anchor.title,before:current,after:next,meta:""};
  }
  if(item.change.kind==="complete_todo"){
    try {const previous=JSON.parse(item.before);
      return {title:previous.title||item.change.label,before:previous.status==="open"?"未完成":describe(item.before),after:describe(item.after),meta:[previous.owner,previous.due].filter(Boolean).join(" · ")};
    }catch{/* A historical preview may have a textual description. */}
  }
  return {title:item.change.label,before:describe(item.before),after:describe(item.after),meta:""};
}

export function ProjectComparison({view,busy,error,url,onControl,onLocate,onContinue,drafts,revision}:{
  view:WorkAgentTaskView;busy:boolean;error:string|null;url:string;onControl:(body:Record<string,unknown>)=>Promise<boolean>;
  onLocate:(r:ProjectReading)=>void;onContinue:()=>void;drafts:Map<string,string[]>;revision:number;
}){
  const {task,artifact}=view,preview=artifact?.preview;
  const [open,setOpen]=useState(""),[feedback,setFeedback]=useState(""),[confirm,setConfirm]=useState(false);
  const [,render]=useState(0);
  const draftKey=task.id+":"+preview?.fingerprint;
  const eligible=preview?.changes.filter(c=>c.review?.status==="confirmable").map(c=>c.change.key)??[];
  const selected=preview?.selectedKeys??(drafts.get(draftKey)??[]).filter(k=>eligible.includes(k));
  function setSelected(keys:string[]){drafts.set(draftKey,keys);render(n=>n+1);}
  const selecting=task.status==="waiting"&&task.wait?.kind==="work_selection"&&preview?.selectedKeys===null;
  const approval=task.approval, approving=task.status==="waiting"&&approval?.status==="pending";
  const fixedKeys=preview?.selectedKeys;
  const fixedChanges=preview?.changes.filter(item=>fixedKeys?.includes(item.change.key)) ?? [];
  const canApprove=artifact?.state==="preview" && fixedKeys!=null && fixedChanges.length===fixedKeys.length
    && fixedChanges.every(item=>item.review?.status==="confirmable");
  const send=(body:Record<string,unknown>)=>onControl({id:task.id,expectedVersion:task.version??1,...body});
  const approve=(decision:"approve"|"reject")=>send({action:"approval",approvalId:approval!.id,fingerprint:approval!.fingerprint,decision});
  return <article className={s.result} aria-label="会后比较结果">
    {task.endReason && <p role="status">{task.endReason}</p>}
    {artifact?.applied&&<p role="status" className={a.notice}>已应用 {artifact.applied.selectedKeys.length} 项，未采用 {artifact.applied.rejectedKeys.length} 项</p>}
    {preview&&artifact?.state!=="invalidated"&&<section aria-label="修改建议">
      <ul className={s.proposals}>{preview.changes.map(item=>{
        const {change,review}=item, info=suggestion(item,artifact),sources=[...new Set([...change.sourceFindingIds,...(review?.sourceFindingIds??[])])];
        const allowed=review?.status==="confirmable";
        return <li key={change.key}>
          <div className={s.proposalHead}><label><input type="checkbox" disabled={!selecting||busy||!allowed} checked={selected.includes(change.key)}
            onChange={e=>setSelected(e.target.checked?[...selected,change.key]:selected.filter(k=>k!==change.key))}/><span>{info.title}</span></label>
            <button type="button" className={a.link} aria-expanded={open===change.key} onClick={()=>setOpen(open===change.key?"":change.key)}>{open===change.key?"收起依据":"核对依据"} <span aria-hidden="true">{open===change.key?"↑":"↓"}</span></button>
          </div>
          <div className={s.proposalBody}><div className={s.delta}><span><small>当前</small>{info.before}</span><i aria-hidden="true">→</i><span><small>拟修改</small>{info.after}</span></div>
            {info.meta&&<p className={s.caption}>{info.meta}</p>}
            {!allowed&&<p className={s.risk}>{review?.status==="blocked"?"已阻止":"待核实，暂不能批准"} · {review?.reason??"请重新比较以核对依据。"}</p>}
            {artifact?.applied&&<p className={s.caption}>{selected.includes(change.key)?"已应用":"未采用"}</p>}
            {open===change.key&&<div className={s.basis}>{change.kind==="relation"&&<details><summary>完整修改说明</summary><p>{item.before} → {item.after}</p></details>}{sources.map(id=><ProjectExcerpt key={id} id={id} url={url} revision={revision} onLocate={onLocate}/>)}</div>}
          </div>
        </li>;
      })}</ul>
      {selecting&&<footer className={s.selection}><span>已选择 {selected.length} 项</span>
        <button type="button" className={a.link} disabled={busy||!eligible.length} onClick={()=>setSelected(eligible)}>选中全部</button>
        {selected.length>0&&<button type="button" className={a.link} disabled={busy} onClick={()=>setSelected([])}>取消选择</button>}
        <button type="button" className={a.primary} disabled={busy} onClick={()=>void send({action:"select",selection:{previewId:preview.id,fingerprint:preview.fingerprint,keys:selected}})}>{busy?"正在提交…":"预览所选修改 →"}</button>
      </footer>}
    </section>}
    {approving && <div className={s.selection}><span>固定预览 · 已选择 {fixedChanges.length} 项</span>
      {!canApprove&&<p role="alert">已选建议存在冲突，请拒绝本轮修改并重新比较。</p>}
      <button type="button" className={a.secondary} disabled={busy} onClick={()=>void approve("reject")}>拒绝这次修改</button>
      <button type="button" className={a.primary} disabled={busy||!canApprove} onClick={()=>setConfirm(true)}>确认应用修改</button>
    </div>}
    {artifact?.comparison&&<details className={s.disclosure} open={!preview||undefined}><summary>项目比较 · {artifact.comparison.items.length} 条</summary>
      {Object.entries(categories).map(([key,label])=>{const items=artifact.comparison!.items.filter(i=>i.category===key);return !!items.length&&<section key={key}><h3>{label}</h3>
        {items.map((item,i)=><div key={i}><p>{item.text}</p><small>{item.status==="confirmed_fact"?"会议已确认事实":item.status==="suggestion"?"关联建议":"待核实"}</small>
          {item.sourceFindingIds.map((id,n)=><button type="button" className={a.link} key={id} onClick={()=>onLocate({id})}>查看原文 {n+1}</button>)}</div>)}</section>;})}</details>}
    {task.status==="ended"&&artifact?.comparison&&!artifact.applied&&<button type="button" className={a.secondary} disabled={busy} onClick={onContinue}>选择并保存这次比较的后续工作</button>}
    {task.wait?.kind==="feedback"&&<form className={s.form} onSubmit={e=>{e.preventDefault();void send({action:"feedback",message:feedback});}}><label>{task.wait.message}<textarea value={feedback} onChange={e=>setFeedback(e.target.value)} required maxLength={2000}/></label><button type="submit" className={a.secondary} disabled={busy}>回复</button></form>}
    <div className={s.actions}>
      {["running","ready"].includes(task.status)&&<button type="button" disabled={busy} onClick={()=>void send({action:"pause"})}>暂停</button>}
      {(task.status==="paused"||task.status==="ready"&&task.recovery)&&<button type="button" disabled={busy} onClick={()=>void send({action:"resume"})}>继续原任务</button>}
      {(task.recovery?.allowedControls.includes("inspect")||task.status==="running")&&<button type="button" disabled={busy} onClick={()=>void send({action:"recover",mode:"inspect"})}>检查原操作结果</button>}
      {task.recovery?.allowedControls.includes("retry")&&<button type="button" disabled={busy} onClick={()=>void send({action:"recover",mode:"retry"})}>重试已确认未成功的操作</button>}
      {!["ended","cancelled"].includes(task.status)&&<button type="button" disabled={busy} onClick={()=>void send({action:"cancel"})}>取消本轮</button>}
    </div>
    <ArchivePresence open={confirm&&!!approving&&canApprove}>{confirm&&approving&&canApprove&&<ArchiveDialog open title="确认应用修改" onClose={()=>{if(!busy)setConfirm(false);}} footer={<div className={s.actions}>
      <button type="button" className={a.secondary} disabled={busy} onClick={()=>setConfirm(false)}>返回核对</button>
      <button type="button" className={a.primary} disabled={busy||!canApprove} aria-busy={busy} onClick={async()=>{if(await approve("approve"))setConfirm(false);}}>{busy?"正在应用…":"应用 "+fixedChanges.length+" 项修改"}</button>
    </div>}><ul>{fixedChanges.map(item=>{
      const {title,after}=suggestion(item,artifact);
      return <li key={item.change.key}>{title} → {after}</li>;
    })}</ul>
      <p>仅应用本次选中的修改。</p>{error&&<p role="alert">{error}</p>}</ArchiveDialog>}</ArchivePresence>
  </article>;
}
