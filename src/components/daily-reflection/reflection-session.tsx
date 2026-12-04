"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";

import { CardIcon } from "./cards-a/card-look";
import look from "./cards-a/card-look.module.css";
import { useReflectionApp } from "./reflection-app-shell";
import { ReflectionReadingResult } from "./reflection-reading-result";
import { readingSourceLines } from "./reflection-reading-data";
import { JournalTranscript } from "./reflection-reading-source";
import { keepCardOrigin, type ReturnOrigin } from "./return-source-origin";
import { keepThinkOrigin, thinkOriginPath, type ThinkOrigin } from "./thinking-source-origin";
import { ReflectionRecordingRecovery } from "./reflection-recording-recovery";
import { REFLECTION_ROUTES, reflectionCardPath, reflectionMemoryPath } from "./reflection-product";
import { activeUploadFailure, reflectionUploadLabel } from "./reflection-upload-status";
import reading from "./reflection-reading-result.module.css";
import styles from "./reflection-reading-shell.module.css";

const processingSteps = ["保存录音", "转成文字", "整理内容"] as const;

function ReflectionTaskStage({ title, recordingDate, step, processing, returnHref, returnLabel, children }: Readonly<{
  title: string;
  recordingDate?: string | null;
  step?: number;
  processing: boolean;
  returnHref: string;
  returnLabel: string;
  children: ReactNode;
}>) {
  const stageLabel = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (document.activeElement === document.body) stageLabel.current?.focus({ preventScroll: true });
  }, []);

  return <main className={`${look.look} ${reading["result-page"]} ${styles.taskStage}`} data-reflection-task-stage="" data-phase="organizing">
    <Link className={reading["result-back"]} href={returnHref}>
      <span><CardIcon name="back" /></span>{returnLabel}
    </Link>
    <header className={reading["result-heading"]}>
      <h1 id="reflection-task-title" ref={stageLabel} tabIndex={-1} aria-live="polite" data-result-title data-session-heading>{title}</h1>
      <div className={reading["result-meta"]}>{recordingDate && <time dateTime={recordingDate}>{recordingDate.replaceAll("-", ".")}</time>}</div>
    </header>
    <section className={`${reading["result-sheet"]} ${styles.taskSheet}`} aria-labelledby="reflection-task-title">
      {processing && <p className={styles.taskStatus}><span className={styles.taskSignal} aria-hidden="true" />处理完成后会在本页显示结果。</p>}
      {step !== undefined && <ol className={styles.taskSteps} aria-label="整理阶段">
        {processingSteps.map((label, index) => <li key={label} aria-current={index === step ? "step" : undefined}
          data-step-state={index < step ? "done" : index === step ? "current" : "pending"}>
          <span className={styles.taskStepDot} aria-hidden="true" />
          <span>{label}{index < step && <span className={styles.taskOnlyScreen}>已完成</span>}</span>
        </li>)}
      </ol>}
      {children}
    </section>
  </main>;
}

function ReadingSession({ reflectionId, segmentId, sourceCardId, sourceMemoryId, returnHref, thinkOrigin, cardReturnOrigin }: Readonly<{
  reflectionId: string; segmentId: string | null; sourceCardId?: string; sourceMemoryId?: string; returnHref?: string; thinkOrigin?: ThinkOrigin; cardReturnOrigin?: ReturnOrigin;
}>) {
  const { resultArrival, session } = useReflectionApp();
  const router = useRouter();
  const current = useRef(session);
  current.current = session;
  // The session store retains the last good detail across reads. A source visit
  // needs a fresh projection before it can expose that recording's words.
  const detailAtEntry = useRef(session.detail);
  const sourceReadAccount = useRef<string | null>(null);
  const accountId = session.auth.status === "authenticated" ? session.auth.user.id : null;
  const [submittedHere] = useState(() => resultArrival.current === reflectionId);
  const [arrival, setArrival] = useState(submittedHere);
  const sourceVisit = Boolean(thinkOrigin || sourceCardId || sourceMemoryId || returnHref || segmentId);

  useLayoutEffect(() => {
    if (resultArrival.current === reflectionId) resultArrival.current = null;
  }, [reflectionId, resultArrival]);

  useEffect(() => {
    if (!accountId) return;
    if (sourceVisit && sourceReadAccount.current === accountId) return;
    if (sourceVisit) sourceReadAccount.current = accountId;
    const value = current.current;
    if (value.reflectionId === reflectionId) {
      if (!sourceVisit && (value.operation === "loading" || value.operation === "uploading")) return;
      const status = value.detail?.reflection.status;
      if (!sourceVisit && submittedHere && value.state !== "error" && (status === "review_pending" || status === "completed")) return;
    }
    void value.reload(reflectionId);
  }, [accountId, sourceVisit, reflectionId, submittedHere]);

  useEffect(() => {
    if (!sourceVisit || !accountId) return;
    const recheck = () => {
      if (document.visibilityState === "visible") void current.current.reload(reflectionId);
    };
    document.addEventListener("visibilitychange", recheck);
    return () => document.removeEventListener("visibilitychange", recheck);
  }, [accountId, reflectionId, sourceVisit]);

  const detail = session.detail?.reflection.id === reflectionId ? session.detail : null;
  const active = session.reflectionId === reflectionId;
  const readFailed = active && session.state === "error";
  const status = detail?.reflection.status;
  const recordingDate = detail?.upload?.recordingDate
    ?? (session.recordingRecovery?.reflectionId === reflectionId ? session.recordingRecovery.recordingDate : null)
    ?? (session.operationReceipt?.reflectionId === reflectionId ? session.operationReceipt.recordingDate : null);

  if (!accountId) return null;
  const thinkHref = thinkOrigin && !sourceCardId && !sourceMemoryId && !returnHref ? thinkOriginPath(thinkOrigin) : undefined;
  const cardHref = sourceCardId ? keepCardOrigin(reflectionCardPath(sourceCardId), thinkOrigin ?? cardReturnOrigin) : undefined;
  const returnToCard = cardHref ? () => router.replace(cardHref, { scroll: false }) : undefined;
  const memoryHref = sourceMemoryId ? keepThinkOrigin(reflectionMemoryPath(sourceMemoryId), thinkOrigin) : undefined;
  const returnToMemory = memoryHref ? () => router.replace(memoryHref, { scroll: false }) : undefined;
  const returnToReview = returnHref ? () => router.replace(returnHref, { scroll: false }) : undefined;
  const sourcePending = !active || !detail || detail === detailAtEntry.current || session.operation === "loading";
  const hasResult = status === "review_pending" || status === "completed"
    || status === "confirmation_ready" || status === "admitting" || status === "admission_failed";
  const journalSegment = returnToReview && segmentId;
  const result = detail && hasResult ? <ReflectionReadingResult accountId={accountId} arrival={arrival} detail={detail}
    initialSegmentId={journalSegment ? null : segmentId}
    key={`${accountId}:${reflectionId}`} reviewCardId={segmentId === null ? sourceCardId : undefined}
    onToday={() => router.push(REFLECTION_ROUTES.home)} onReturnToCard={returnToCard} onReturnToMemory={returnToMemory}
    onReturnToReview={returnToReview} onReturnToThink={thinkHref ? () => router.replace(thinkHref, { scroll: false }) : undefined}
    workflow={session} candidateWorkflow={session} readFailed={readFailed} /> : null;

  if (journalSegment && returnToReview) {
    const failedHere = sourceReadAccount.current === accountId && readFailed;
    const error = failedHere ? session.sourceReadFailure === "missing" ? "找不到这条来源复盘。"
      : session.sourceReadFailure === "unavailable" ? "这段录音的原始来源已不可用。"
      : session.errorMessage ?? "暂时无法读取这条来源。" : null;
    const lines = sourcePending || readFailed ? null : hasResult ? readingSourceLines(detail) : [];
    return <JournalTranscript segmentId={journalSegment} lines={lines} error={error}
      retry={() => void session.reload(reflectionId)} close={returnToReview}>{result}</JournalTranscript>;
  }

  if (sourceVisit && (sourcePending || readFailed)) {
    const back = thinkHref ?? returnHref ?? memoryHref ?? cardHref ?? REFLECTION_ROUTES.home;
    const unavailable = readFailed && session.sourceReadFailure;
    const title = unavailable === "missing" ? "找不到这条来源复盘" : unavailable ? "来源暂不可用" : readFailed ? "暂时读不到来源复盘" : "正在核对来源复盘";
    return <ReflectionTaskStage title={title} processing={false}
      returnHref={back} returnLabel={returnHref ? "返回回看" : memoryHref ? "返回记忆详情" : sourceCardId ? "返回卡片" : thinkHref ? "返回一起想" : "返回今天"}>
      {readFailed && <>
        <p className={styles.taskHint} role="alert">{unavailable ? "这段录音文字已无法查看。" : session.errorMessage ?? "暂时无法读取这条来源。"}</p>
        <button className={reading["result-primary"]} type="button" onClick={() => void session.reload(reflectionId)}>重新读取</button>
      </>}
    </ReflectionTaskStage>;
  }
  if (result) return result;

  const uploadFailure = activeUploadFailure(detail?.uploadState, detail?.uploadFailure);
  const uploadLabel = reflectionUploadLabel(detail?.uploadState, detail?.uploadFailure, status);
  const hasRecovery = session.recordingRecovery?.reflectionId === reflectionId
    && session.recordingRecovery.phase !== "saved";
  const canRetry = !readFailed && status === "failed" && Boolean(detail?.processingPlan) && !uploadFailure;
  const terminated = status === "cancelled" || status === "deleted";
  const retrying = active && session.operation === "retrying";
  const busy = !readFailed && (retrying || !detail);
  const processing = !readFailed && (!detail || detail.uploadState === "still_persisting"
    || (detail?.uploadState === "accepted" && (status === "created" || status === "uploading"))
    || status === "transcribing" || status === "extracting" || retrying
    || (active && (session.state === "transcribing" || session.state === "extracting")));
  let title = "正在读取这次复盘";
  if (readFailed) title = "暂时读不到复盘";
  else if (retrying) title = "正在重试整理";
  else if (terminated) title = status === "cancelled" ? "这次复盘已取消" : "这次复盘已删除";
  else if (uploadLabel) title = uploadLabel;
  else if (status === "failed") title = "这次整理没有完成";
  else if (status === "transcribing") title = "正在转成文字";
  else if (status === "extracting") title = "正在整理";
  else if (active && (session.state === "transcribing" || session.state === "extracting")) title = "正在整理";

  const step = processing && !retrying
    ? status === "extracting" ? 2 : status === "transcribing" ? 1 : uploadLabel ? 0 : undefined
    : undefined;

  return <ReflectionTaskStage title={title} recordingDate={recordingDate} step={step} processing={processing}
    returnHref={thinkHref ?? returnHref ?? memoryHref ?? cardHref ?? REFLECTION_ROUTES.home}
    returnLabel={thinkHref ? "返回一起想" : returnHref ? "返回回看" : memoryHref ? "返回记忆详情" : sourceCardId ? "返回卡片" : "返回今天"}>
    {readFailed || canRetry ? <p className={styles.taskHint}>{readFailed ? "重新读取以核对原任务。" : "可以沿用这次录音重新整理。"}</p> : null}
    <div className={styles.stageActions}>
      {canRetry ? <button className={reading["result-primary"]} disabled={busy} onClick={() => {
        setArrival(true);
        void session.retry();
      }} type="button">重试整理</button> : null}
      {!terminated && <>
        <button className={readFailed ? reading["result-primary"] : reading["result-link"]} disabled={busy} onClick={() => void session.reload(reflectionId)} type="button">重新读取</button>
        <Link className={reading["result-link"]} href="/reflection/sessions">最近复盘</Link>
      </>}
    </div>
    {hasRecovery ? <div className={styles.taskRecovery}><ReflectionRecordingRecovery session={session} /></div> : null}
  </ReflectionTaskStage>;
}

export function ReflectionSession({
  reflectionId,
  segmentId = null,
  sourceCardId,
  sourceMemoryId,
  returnHref,
  thinkOrigin,
  cardReturnOrigin
}: Readonly<{
  reflectionId: string; segmentId?: string | null; sourceCardId?: string; sourceMemoryId?: string; returnHref?: string; thinkOrigin?: ThinkOrigin; cardReturnOrigin?: ReturnOrigin;
}>) {
  return <ReadingSession key={JSON.stringify([reflectionId, segmentId, sourceCardId, sourceMemoryId, returnHref, thinkOrigin?.kind, thinkOrigin?.id, cardReturnOrigin])} reflectionId={reflectionId}
    segmentId={segmentId} sourceCardId={sourceCardId} sourceMemoryId={sourceMemoryId} returnHref={returnHref} thinkOrigin={thinkOrigin} cardReturnOrigin={cardReturnOrigin} />;
}
