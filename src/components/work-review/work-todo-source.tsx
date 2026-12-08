"use client";

import Link from "next/link";
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { WorkReviewApiError, type WorkReviewApi, type WorkTodo, type WorkTodoSourceResponse, type WorkMeetingDetail } from "@/lib/client/work-review-api";
import { ArchiveInteractive } from "./work-archive";
import { formatEvidenceTime } from "./work-review-shared";
import { formatWorkTodoSourceDateTime } from "./work-todo-utils";
import a from "./work-archive.module.css";
import s from "./work-directory.module.css";

type SourceData = { source: WorkTodoSourceResponse; meeting?: WorkMeetingDetail };
export function WorkTodoSource({api, todo, changed = false}: {api: WorkReviewApi; todo: WorkTodo; changed?: boolean}) {
  const [mode, setMode] = useState<"closed" | "excerpt" | "full">("closed");
  const [data, setData] = useState<SourceData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const fullTrigger = useRef<HTMLButtonElement>(null);
  const direct = useRef<HTMLLIElement>(null);
  const readingY = useRef(0);
  const paper = useRef<HTMLDivElement>(null);
  const [readingHeight, setReadingHeight] = useState(0);
  const restoring = useRef(false);
  const interactive = useContext(ArchiveInteractive);
  const id = useId();
  const reload = () => setAttempt(n => n + 1);
  useEffect(() => {
    if (mode === "closed" || !interactive) return;
    const controller = new AbortController();
    setError(null);
    const read = async (): Promise<SourceData> => {
      const source = await api.getTodoSource(todo.id, controller.signal);
      if (mode === "excerpt") return {source};
      const meeting = await api.getMeeting(source.meeting.id, controller.signal);
      const anchor = source.evidenceContexts.find(item => item.isDirectEvidence);
      if (!anchor || meeting.meeting.canonicalPublicationId !== anchor.publicationId || !meeting.transcriptSegments.some(item => item.id === anchor.segmentId))
        throw new WorkReviewApiError(404, "work_review_source_not_found");
      return {source, meeting};
    };
    void read().then(next => { if (!controller.signal.aborted) setData(next); }).catch((e: unknown) => {
      if (controller.signal.aborted) return;
      setData(null);
      setError(e instanceof WorkReviewApiError && ([401,403,404,410].includes(e.status) || ["todo_source_unavailable", "todo_source_evidence_invalid"].includes(e.code)) ? "这条会议来源当前不可用。" : "暂时无法读取会议来源，请重试。");
    });
    const resume = () => { if (document.visibilityState !== "hidden") reload(); };
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    return () => { controller.abort(); window.removeEventListener("focus", resume); document.removeEventListener("visibilitychange", resume); };
  }, [api, attempt, interactive, mode, todo.id]);
  useLayoutEffect(() => {
    if (data && paper.current) setReadingHeight(paper.current.offsetHeight);
  }, [data]);
  const scroller = () => trigger.current?.closest('[role="dialog"] > div');
  useLayoutEffect(() => {
    if (mode === "full" && data?.meeting && direct.current && !restoring.current) {
      direct.current.focus({preventScroll:true});
      direct.current.scrollIntoView?.({block:"nearest"});
      restoring.current = true;
    }
    if (mode === "excerpt" && data && restoring.current) {
      const body = scroller(); if (body) body.scrollTop = readingY.current;
      fullTrigger.current?.focus({preventScroll:true});
      restoring.current = false;
    }
  }, [mode, data]);
  const original = todo.sourceOriginalDueExpression || (todo.sourceOriginalDueAt && formatWorkTodoSourceDateTime(todo.sourceOriginalDueAt));
  return <section className={s.source}>
    <button type="button" className={s.disclosure} ref={trigger} aria-expanded={mode !== "closed"} aria-controls={id}
      onClick={() => {setData(null); setError(null); setReadingHeight(0); restoring.current = false; setMode(mode === "closed" ? "excerpt" : "closed");}}>
      {mode !== "closed" ? "收起会议原文" : changed ? "查看最新来源" : "查看会议原文"}<span aria-hidden="true">{mode === "closed" ? "＋" : "－"}</span>
    </button>
    {mode !== "closed" && <div ref={paper} id={id} className={s.excerpt} style={!data && readingHeight ? {minHeight:readingHeight} : undefined} aria-busy={!data && !error}>
      <h3>{mode === "full" ? "完整原文" : "会议来源"}</h3>
      {error ? <p className={s.readFeedback} role="alert">{error} <button className={a.link} onClick={reload} type="button">重新读取来源</button></p> : !data ? <p className={s.readFeedback} role="status">正在读取会议来源…</p> :
        mode === "full" && data.meeting ? <>
          <p>{data.source.meeting.title} · {data.source.meeting.meetingDate}</p>
          <ol>{data.meeting.transcriptSegments.map(seg => {
            const match = data.source.evidenceContexts.some(e => e.isDirectEvidence && e.segmentId === seg.id);
            const speaker = data.meeting?.speakerAliases.find(alias => alias.rawLabel === seg.speaker)?.displayLabel ?? seg.speaker;
            return <li key={seg.id} data-direct={match || undefined} tabIndex={-1} ref={data.source.evidenceContexts.find(e => e.isDirectEvidence)?.segmentId === seg.id ? direct : undefined}>
              <small>{formatEvidenceTime(seg.startSeconds,seg.endSeconds)} · {speaker}{match && " · 会议原文"}</small><p>{seg.text}</p></li>;
          })}</ol>
        </> : <>
          <p><Link href={`/work-review/meetings/${encodeURIComponent(data.source.meeting.id)}`} target="_blank" rel="noopener noreferrer" aria-label={`查看会议：${data.source.meeting.title}（新标签页）`}>{data.source.meeting.title} ↗</Link> · {data.source.meeting.meetingDate}</p>
          <h4>{data.source.finding.title}</h4><p>{data.source.finding.body}</p>
          {original && <p>会议原始期限 · {original}</p>}
          {data.source.sourceChanged && <p role="status">来源会议结果后来被修改。当前待办没有自动改变。</p>}
          <ol>{data.source.evidenceContexts.map((e,i) => <li key={e.publicationId + e.segmentId} data-direct={e.isDirectEvidence || undefined}>
            <small><span>{e.isDirectEvidence ? "会议原文" : "前后文"} {i+1}/{data.source.evidenceContexts.length}</span> · {formatEvidenceTime(e.startSeconds,e.endSeconds)} {e.displaySpeakerLabel ?? e.rawSpeakerLabel}</small><p>{e.text}</p></li>)}</ol>
          <button className={a.secondary} ref={fullTrigger} type="button" onClick={() => {
            readingY.current = scroller()?.scrollTop ?? 0; setData(null); setMode("full");
          }}>定位完整原文</button>
        </>}
      {mode === "full" && <button className={a.secondary} type="button" onClick={() => { restoring.current = true; const body = scroller(); if (body) body.scrollTop = readingY.current;
        setData(null); setError(null); setMode("excerpt"); }}>返回来源位置</button>}
    </div>}
  </section>;
}
