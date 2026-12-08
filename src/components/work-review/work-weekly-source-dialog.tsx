"use client";

import Link from "next/link";
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { WeeklySheet } from "./work-weekly-sheet";
import { ArchiveInteractive, ArchivePresence } from "./work-archive";
import { useWorkReview } from "./work-review-shell";

import {
  ProductEvidence,
  ProductState
} from "@/components/product-system/product-primitives";
import {
  WorkReviewApiError,
  type WorkMeetingDetail,
  type WorkReviewV2CoreApi,
  type WorkWeeklyLiveSourceResponse
} from "@/lib/client/work-review-api";
import type { WorkWeeklySourceSnapshot } from "@/lib/domain/work-weekly";

import { formatEvidenceTime } from "./work-review-shared";
import styles from "./work-weekly.module.css";

type MeetingSource = WorkWeeklySourceSnapshot["meetings"][number];
type FindingSource = WorkWeeklySourceSnapshot["findings"][number];
type TodoSource = WorkWeeklySourceSnapshot["todos"][number];
type TodoEventSource = WorkWeeklySourceSnapshot["todoEvents"][number];
type EvidenceSource = WorkWeeklySourceSnapshot["evidence"][number];
type ProjectSource = WorkWeeklySourceSnapshot["projects"][number];

function sourceError(error: unknown) {
  if (error instanceof WorkReviewApiError && error.code === "weekly_source_not_found") {
    return "这条来源已经删除、失效，或不再属于当前周回顾范围。";
  }
  return error instanceof WorkReviewApiError
    ? error.message
    : "暂时无法读取这条来源，请稍后重试。";
}

function DefinitionList({ rows }: Readonly<{
  rows: ReadonlyArray<readonly [string, string | null | undefined]>;
}>) {
  return (
    <dl className={styles.sourceFacts}>
      {rows.filter((row) => row[1]).map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function SourceBody({
  response,
  onOpenSource, onFull
}: Readonly<{
  response: WorkWeeklyLiveSourceResponse;
  onOpenSource: (sourceRef: string) => void;
  onFull: () => void;
}>) {
  const { identity } = response;
  if (identity.sourceKind === "meeting") {
    const source = response.source as MeetingSource;
    return (
      <div className={styles.sourceBody}>
        <DefinitionList rows={[
          ["会议", source.title],
          ["日期", source.meetingDate],
          ["确认状态", source.reviewStatus === "completed" ? "已完成确认" : source.reviewStatus === "in_progress" ? "确认中" : "尚未开始确认"],
          ["待确认结果", `${source.pendingCandidateCount} 项`]
        ]} />
        <Link target="_blank" rel="noopener noreferrer" className={styles.textLink} href={`/work-review/meetings/${encodeURIComponent(source.id)}`}>打开会议</Link>
      </div>
    );
  }
  if (identity.sourceKind === "finding") {
    const source = response.source as FindingSource;
    return (
      <div className={styles.sourceBody}>
        <DefinitionList rows={[
          ["标题", source.title],
          ["类型", ({discussion_topic:"讨论内容",proposal:"建议",decision:"决定",commitment:"承诺",action_item:"行动事项",open_question:"未解决问题",plan_change:"计划变更"} as Record<string,string>)[source.kind]],
          ["确认时间", new Date(source.userConfirmedAt).toLocaleString("zh-CN")]
        ]} />
        <p className={styles.sourceText}>{source.body}</p>
        <div className={styles.sourceLinks}>
          <Link target="_blank" rel="noopener noreferrer" className={styles.textLink} href={`/work-review/meetings/${encodeURIComponent(source.meetingId)}`}>打开会议</Link>
          {source.evidenceRefs.map((sourceRef, index) => (
            <button className={styles.textButton} key={sourceRef} onClick={() => onOpenSource(sourceRef)} type="button">
              查看原话 {index + 1}
            </button>
          ))}
        </div>
      </div>
    );
  }
  if (identity.sourceKind === "todo") {
    const source = response.source as TodoSource;
    const state = source.stateAtWeekEnd ?? source.current;
    return (
      <div className={styles.sourceBody}>
        <DefinitionList rows={[
          ["待办", state.title],
          ["类型", state.kind === "self" ? "我的待办" : "等待他人"],
          ["周末状态", state.status === "completed" ? "在系统中标记完成" : "待处理"],
          ["当前计划日期", state.currentDueDate],
          ["历史完整度", source.historyCompleteness === "exact" ? "完整" : "旧记录有限"]
        ]} />
        <p className={styles.sourceBoundary}>待办状态只表示系统记录，不证明会议承诺已经在现实中履行。</p>
        <div className={styles.sourceLinks}>
          <Link target="_blank" rel="noopener noreferrer" className={styles.textLink} href="/work-review/todos">打开待办</Link>
          {source.sourceMeetingId ? <Link target="_blank" rel="noopener noreferrer" className={styles.textLink} href={`/work-review/meetings/${encodeURIComponent(source.sourceMeetingId)}`}>打开来源会议</Link> : null}
        </div>
      </div>
    );
  }
  if (identity.sourceKind === "todo_event") {
    const source = response.source as TodoEventSource;
    return (
      <div className={styles.sourceBody}>
        <DefinitionList rows={[
          ["变化", source.eventType],
          ["本地日期", source.localDate],
          ["发生时间", new Date(source.occurredAt).toLocaleString("zh-CN")],
          ["变化字段", source.changedFields.join("、") || "状态记录"],
          ["历史完整度", source.historyCompleteness === "exact" ? "完整" : "旧记录有限"]
        ]} />
        <Link target="_blank" rel="noopener noreferrer" className={styles.textLink} href="/work-review/todos">打开待办</Link>
      </div>
    );
  }
  if (identity.sourceKind === "evidence") {
    const source = response.source as EvidenceSource;
    return (
      <div className={styles.sourceBody}>
        <ProductEvidence
          label="会议原话"
          meta={formatEvidenceTime(source.startSeconds, source.endSeconds)}
        >
          {source.text}
        </ProductEvidence>
        <button type="button" className={styles.textButton} data-open-full="" onClick={onFull}>定位完整原文 →</button>
        <Link target="_blank" rel="noopener noreferrer" className={styles.textLink} href={`/work-review/meetings/${encodeURIComponent(source.meetingId)}`}>打开会议</Link>
      </div>
    );
  }
  const source = response.source as ProjectSource;
  return (
    <div className={styles.sourceBody}>
      <DefinitionList rows={[
        ["项目", source.name],
        ["状态", source.status === "active" ? "使用中" : "已归档"]
      ]} />
      <Link target="_blank" rel="noopener noreferrer" className={styles.textLink} href="/work-review/projects">管理项目</Link>
    </div>
  );
}


type ReadingProps = Readonly<{ api: WorkReviewV2CoreApi; reviewId: string; sourceRef: string; verified?: boolean }>;
type ReadResult = { response: WorkWeeklyLiveSourceResponse; meeting?: WorkMeetingDetail };
type Reading = { state: "loading" } | { state: "error"; message: string; gone: boolean } | { state: "ready"; result: ReadResult };

// Read the report-scoped citation again before admitting the meeting transcript.
// No transcript survives a change of citation, publication, or failed authority check.
function LiveReading({ api, reviewId, sourceRef, verified, full = false, onOpenSource, onFull, revision = 0 }: ReadingProps & {
  full?: boolean; onOpenSource: (ref: string) => void; onFull: () => void; revision?: number;
}) {
  const meetingApi = useWorkReview().api;
  const [attempt, setAttempt] = useState(0);
  const [reading, setReading] = useState<Reading>({state:"loading"});
  const active = useContext(ArchiveInteractive);
  const located = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    setReading({state:"loading"});
    async function fetchReading(): Promise<ReadResult> {
      const response = await api.getWeeklySource(reviewId, sourceRef, controller.signal);
      if (!full) return {response};
      if (response.identity.sourceKind !== "evidence") throw new WorkReviewApiError(404,"weekly_source_not_found");
      const evidence = response.source as EvidenceSource;
      const meeting = await meetingApi.getMeeting(evidence.meetingId, controller.signal);
      if (meeting.meeting.canonicalPublicationId !== evidence.publicationId ||
          meeting.meeting.canonicalContentDigest !== evidence.publicationDigest ||
          !meeting.transcriptSegments.some(segment => segment.id === evidence.segmentId)) {
        throw new WorkReviewApiError(404,"weekly_source_not_found");
      }
      return {response,meeting};
    }
    void fetchReading().then(result => {
      if (!controller.signal.aborted) setReading({state:"ready",result});
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      const gone = error instanceof WorkReviewApiError && [401,403,404,410].includes(error.status);
      setReading({state:"error",gone,message:gone ? "这条来源已经删除、失效，或当前账号无法查看。" : sourceError(error)});
    });
    const resume = () => { if (document.visibilityState !== "hidden") setAttempt(n=>n+1); };
    document.addEventListener("visibilitychange",resume);
    window.addEventListener("focus",resume);
    return () => { controller.abort(); document.removeEventListener("visibilitychange",resume); window.removeEventListener("focus",resume); };
  }, [api, meetingApi, reviewId, sourceRef, full, active, revision, attempt]);
  useLayoutEffect(() => {
    if (!full || !located.current || !active) return;
    located.current.focus({preventScroll:true});
    located.current.scrollIntoView?.({block:"nearest"});
  }, [reading, full, active]);
  if (reading.state === "loading") return <p role="status" className={styles.readState}>{full ? "正在读取完整原文…" : "正在读取来源…"}</p>;
  if (reading.state === "error") return <div role="alert" className={styles.readState}><strong>{reading.gone ? "来源已不可用" : "这条来源暂时不可用"}</strong><p>{reading.message}</p>
    {!reading.gone && <button className={styles.textButton} onClick={()=>setAttempt(n=>n+1)} type="button">重新读取来源</button>}</div>;
  const {response,meeting} = reading.result;
  if (meeting) {
    const evidence = response.source as EvidenceSource;
    return <div className={styles.transcript}><h3>{meeting.meeting.title}</h3><ol>{meeting.transcriptSegments.map(segment=>{
      const direct=segment.id===evidence.segmentId;
      const alias=meeting.speakerAliases.find(person=>person.rawLabel===segment.speaker)?.displayLabel;
      return <li key={segment.id} tabIndex={direct?-1:undefined} ref={direct?located:undefined} data-located={direct||undefined}>
        <small>{formatEvidenceTime(segment.startSeconds,segment.endSeconds)} · {alias ?? segment.speaker}{direct && " · 引用位置"}</small><p>{segment.text}</p>
      </li>;
    })}</ol></div>;
  }
  return <div className={styles.sourceDialogContent}>
    {verified && response.identity.included && <p className={styles.sourceBoundary}>来源已核对</p>}
    {!response.identity.included && <p className={styles.sourceBoundary}>这条历史来源未纳入当前生成范围。</p>}
    <SourceBody response={response} onOpenSource={onOpenSource} onFull={onFull}/>
  </div>;
}

function SourceReader({ api, reviewId, sourceRef, verified }: ReadingProps) {
  const [full, setFull] = useState(false);
  const [childSource, openSource] = useState<string|null>(null);
  const [revision, setRevision] = useState(0);
  const body = useRef<HTMLDivElement>(null);
  const restore = useRef(false);
  // The checked snippet is read afresh on return. Keep its reading area and the
  // same entry button's focus through that GET, including on a slow connection.
  const height = useRef(0);
  const returnPoint = useRef({y:0,scroller:null as HTMLElement|null,top:0});
  const close = () => { restore.current=true; setFull(false); setRevision(n=>n+1); };
  useEffect(()=>{
    if (!restore.current || full || !body.current) return;
    const target=body.current;
    const finish=()=>{
      const button=target.querySelector<HTMLElement>("[data-open-full]");
      if (!button && !target.querySelector('[role="alert"]')) return;
      target.style.minHeight = "";
      const point = returnPoint.current;
      if (point.scroller?.isConnected) point.scroller.scrollTop = point.top;
      if (window.scrollY !== point.y) window.scrollTo({top:point.y,behavior:"instant"});
      (button ?? target).focus({preventScroll:true});
      restore.current=false;
      return true;
    };
    const observer=new MutationObserver(()=>{if(finish()) observer.disconnect();});
    observer.observe(target,{childList:true,subtree:true});
    if (finish()) observer.disconnect();
    return ()=>observer.disconnect();
  },[revision,full]);
  return <><div ref={body} tabIndex={-1} style={restore.current ? {minHeight:height.current}:undefined}>
    <LiveReading key={revision} verified={verified} api={api} reviewId={reviewId} sourceRef={sourceRef} revision={revision} onOpenSource={openSource} onFull={()=>{
      height.current=body.current?.offsetHeight??0;
      const scroller=body.current?.closest<HTMLElement>('[role="dialog"] > div')??null;
      returnPoint.current={y:window.scrollY,scroller,top:scroller?.scrollTop??0};
      setFull(true);
    }}/>
  </div><WeeklySheet kind="transcript" open={full} onClose={close} title="完整原文" footer={<button type="button" className={styles.secondaryButton} onClick={close}>返回来源位置</button>}>
    <LiveReading api={api} reviewId={reviewId} sourceRef={sourceRef} full onOpenSource={openSource} onFull={()=>{}}/>
  </WeeklySheet><WorkWeeklySourceDialog api={api} reviewId={reviewId} sourceRef={childSource} onClose={()=>openSource(null)}/></>;
}

export function WeeklyInlineSources({api,reviewId,refs,verified}:Readonly<{
  api:WorkReviewV2CoreApi; reviewId:string; refs:readonly string[]; verified:boolean;
}>) {
  const [open,setOpen]=useState(false);
  const [selected,setSelected]=useState<string|null>(null);
  const current=selected && refs.includes(selected)?selected:refs[0];
  const id=useId(), trigger=useRef<HTMLButtonElement>(null);
  if (!current) return null;
  return <div className={styles.inlineSources}>
    <button type="button" ref={trigger} className={styles.disclosure} aria-expanded={open} aria-controls={id}
      onClick={()=>setOpen(!open)}>查看来源 · {refs.length} 段 <span aria-hidden="true">⌄</span></button>
    <div id={id} className={styles.unfold} data-open={open} aria-hidden={!open} inert={!open} onKeyDown={e=>{
      if (e.key==="Escape" && open && e.currentTarget.contains(e.target as Node)) {e.preventDefault();e.stopPropagation();setOpen(false);trigger.current?.focus({preventScroll:true});}
    }}><div><ArchivePresence open={open}><div className={styles.inlineReading}>
      {refs.length>1 && <div className={styles.refChoices} aria-label="选择来源">{refs.map((ref,i)=><button type="button" key={ref} aria-pressed={ref===current}
        className={styles.textButton} onClick={()=>setSelected(ref)}>来源 {i+1}</button>)}</div>}
      <SourceReader key={current} verified={verified} api={api} reviewId={reviewId} sourceRef={current}/>
    </div></ArchivePresence></div></div>
  </div>;
}

export function WorkWeeklySourceDialog({api,reviewId,sourceRef,onClose}:Readonly<{
  api:WorkReviewV2CoreApi; reviewId:string; sourceRef:string|null; onClose:()=>void;
}>) {
  return <WeeklySheet kind="source" open={Boolean(sourceRef)} onClose={onClose} title="查看来源" footer={<button type="button" className={styles.secondaryButton} onClick={onClose}>返回上一层</button>}>
    {sourceRef && <SourceReader key={sourceRef} api={api} reviewId={reviewId} sourceRef={sourceRef}/>}
  </WeeklySheet>;
}
