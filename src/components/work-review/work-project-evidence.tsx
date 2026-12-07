"use client";

import {useContext, useEffect, useLayoutEffect, useMemo, useRef, useState} from "react";
import type {WorkAgentSource} from "@/lib/domain/work-agent";
import {createWorkReviewApi, WorkReviewApiError, type WorkMeetingDetail} from "@/lib/client/work-review-api";
import {ArchiveDialog, ArchivePresence} from "./work-archive";
import {WorkReviewContext} from "./work-review-shell";
import {formatEvidenceTime} from "./work-review-shared";
import {projectRequest} from "./work-project-read";
import a from "./work-archive.module.css";
import s from "./work-agent.module.css";

export type ProjectReading={id:string; segment?:string};
type ReadProps={url:string; reading:ProjectReading};
function sourceUrl(url:string,id:string) {return url+"?findingId="+encodeURIComponent(id);}

function useSource({url,reading}:ReadProps, revision:number) {
  const context=useContext(WorkReviewContext);
  const api=useMemo(()=>context?.api??createWorkReviewApi(),[context?.api]);
  type Result={source?:WorkAgentSource; meeting?:WorkMeetingDetail; error?:string};
  const [record,setRecord]=useState<{address:string;value:Result}|null>(null);
  const {id,segment}=reading;
  const address=JSON.stringify([url,id,segment]);
  useEffect(()=>{
    const abort=new AbortController();
    const setResult=(value:Result)=>setRecord({address,value});
    async function read(){
      const {source}=await projectRequest<{source:WorkAgentSource}>(sourceUrl(url,id),"GET",undefined,abort.signal);
      if(!segment)return {source};
      const evidence=source.evidence.find(e=>e.segmentId===segment);
      const meeting=await api.getMeeting(source.meetingId,abort.signal);
      if(!evidence || meeting.meeting.canonicalPublicationId!==evidence.publicationId || !meeting.transcriptSegments.some(row=>row.id===segment))
        throw Error("该片段已失效，请重新核对来源。");
      return {source,meeting};
    }
    void read().then(value=>{if(!abort.signal.aborted)setResult(value);}).catch(e=>{
      if(!abort.signal.aborted)setResult({error:e instanceof WorkReviewApiError ? "会议原文当前不可用，请重新核对来源。" : e instanceof Error ? e.message : "暂时无法读取原文。"});
    });
    return ()=>abort.abort();
  },[url,id,segment,revision,api,address]);
  return record?.address===address?record.value:null;
}

function Excerpt({source,onLocate}:{source:WorkAgentSource;onLocate:(reading:ProjectReading)=>void}) {
  return <><p className={s.caption}>{source.meetingTitle} · {source.meetingDate}</p>
    {source.evidence.map(e=><div key={e.segmentId}>
      <blockquote>{e.text}</blockquote><time>{formatEvidenceTime(e.startSeconds,e.endSeconds)}</time>
      <button type="button" className={a.link} onClick={()=>onLocate({id:source.findingId,segment:e.segmentId})}>查看上下文 →</button>
    </div>)}</>;
}

export function ProjectExcerpt({url,id,onLocate,revision}:{url:string;id:string;revision:number;onLocate:(r:ProjectReading)=>void}) {
  const [attempt,setAttempt]=useState(0);
  const result=useSource({url,reading:{id}},revision+attempt);
  const ref=useRef<HTMLDivElement>(null),height=useRef(0);
  useLayoutEffect(()=>{if(result && ref.current)height.current=ref.current.offsetHeight;},[result]);
  return <div className={s.excerpt} ref={ref} style={!result && height.current ? {minHeight:height.current}:undefined}>
    {result?.error ? <p role="alert">{result.error} <button type="button" className={a.link} onClick={()=>setAttempt(n=>n+1)}>重新读取依据</button></p> :
      result?.source ? <Excerpt source={result.source} onLocate={onLocate}/> : <p role="status">正在读取会议依据…</p>}
  </div>;
}

function ReadingDialog({url,reading,onClose}:{url:string;reading:ProjectReading;onClose:()=>void}) {
  const [target,setTarget]=useState(reading);
  const [attempt,setAttempt]=useState(0);
  const result=useSource({url,reading:target},attempt);
  const direct=useRef<HTMLLIElement>(null);
  useLayoutEffect(()=>{
    if(result?.meeting && direct.current){direct.current.focus({preventScroll:true});direct.current.scrollIntoView?.({block:"nearest"});}
  },[result]);
  return <ArchiveDialog open title={target.segment?"完整原文":"会议依据"} onClose={onClose} footer={<button type="button" className={a.secondary} onClick={onClose}>返回来源位置</button>}>
    {result?.error?<p role="alert">{result.error} <button type="button" className={a.link} onClick={()=>setAttempt(n=>n+1)}>重新读取原文</button></p>:
      result?.meeting?<><p className={s.caption}>{result.source?.meetingTitle} · {result.source?.meetingDate}</p>
        <ol className={s.transcript}>{result.meeting.transcriptSegments.map(row=><li key={row.id} ref={row.id===target.segment?direct:undefined}
          tabIndex={row.id===target.segment?-1:undefined} data-located={row.id===target.segment||undefined}>
          <time>{formatEvidenceTime(row.startSeconds,row.endSeconds)}</time>
          <span>{result.meeting!.speakerAliases.find(alias=>alias.rawLabel===row.speaker)?.displayLabel??row.speaker}</span><p>{row.text}</p>
        </li>)}</ol></>:
      result?.source?<div className={s.excerpt}><Excerpt source={result.source} onLocate={next=>setTarget(next)}/></div>:<p role="status">正在读取会议依据…</p>}
  </ArchiveDialog>;
}

export function ProjectReadingDialog({url,reading,onClose}:{url:string;reading:ProjectReading|null;onClose:()=>void}) {
  return <ArchivePresence open={!!reading}>{reading && <ReadingDialog key={reading.id+":"+reading.segment} url={url} reading={reading} onClose={onClose}/>}</ArchivePresence>;
}
