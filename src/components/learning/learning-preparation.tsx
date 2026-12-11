"use client";

import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { LearningPreparationRun } from "@/lib/domain/learning-preparation";
import { LearningApiError, learningApi, learningErrorMessage } from "@/lib/client/learning-api";
import styles from "./learning.module.css";
import book from "./learning-library.module.css";

export function LearningPreparation({ pageId, receipt, refreshKey, onUpdated, onActive, onMaterials, onRead, onQuiz, saveSelection, onBusy, disabled = false, renderContent, onStatus }: {
  receipt?: LearningPreparationRun | null;
  pageId: string; refreshKey: number; onUpdated: (runs: LearningPreparationRun[]) => void | Promise<void>; onActive: (active: boolean) => void; onMaterials: () => void; onRead: () => void; onQuiz: () => void;
  saveSelection: () => Promise<void>; onBusy?: (busy: boolean) => void; disabled?: boolean;
  renderContent?: (content: ReactNode) => ReactNode; onStatus?: (status: string) => void;
}) {
  const [runs, setRuns] = useState<LearningPreparationRun[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const alive = useRef(true), reading = useRef(false), writing = useRef(false), sequence = useRef(0);
  const callbacks = useRef({ onUpdated, onActive }); callbacks.current = { onUpdated, onActive };
  const fingerprint = useRef<string | null>(null);
  const refreshPending = useRef(false);
  const accept = useCallback(async (next: LearningPreparationRun[]) => {
    if (!alive.current) return;
    const request = sequence.current;
    const identity = next.map(run => `${run.id}:${run.updatedAt}:${run.status}:${run.completed}`).join("|");
    if (fingerprint.current !== identity && (fingerprint.current !== null || next.length > 0)) await callbacks.current.onUpdated(next);
    if (!alive.current || request !== sequence.current) return;
    setRuns(next);
    setLoaded(true);
    fingerprint.current = identity;
  }, []);
  const read = useCallback(async function refresh(signal?: AbortSignal): Promise<void> {
    if (reading.current) { refreshPending.current = true; return; }
    reading.current = true;
    const request = ++sequence.current;
    try {
      const result = await learningApi.preparation(pageId, signal);
      if (alive.current && !signal?.aborted && request === sequence.current) { await accept(result.runs); if (alive.current && request === sequence.current) setError(""); }
    } catch (reason) {
      if (alive.current && !signal?.aborted && request === sequence.current) {
        setError(learningErrorMessage(reason));
        if (reason instanceof LearningApiError && [401, 404, 410].includes(reason.status)) { setRuns([]); fingerprint.current = null; callbacks.current.onActive(false); }
      }
    } finally {
      reading.current = false;
      if (refreshPending.current && alive.current) { refreshPending.current = false; void refresh(); }
    }
  }, [pageId, accept]);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; sequence.current++; };
  }, []);
  useEffect(() => { const controller = new AbortController(); void read(controller.signal); return () => controller.abort(); }, [read, refreshKey]);
  const latest = [...runs].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const run = !error && receipt && (!latest || receipt.createdAt > latest.createdAt ||
    (latest.id === receipt.id && receipt.updatedAt > latest.updatedAt)) ? receipt : latest;
  const running = run?.status === "preparing" || run?.status === "generating";
  const active = running || runs.some(item => item.status === "preparing" || item.status === "generating");
  useEffect(() => {
    if (loaded || receipt) callbacks.current.onActive(active);
  }, [active, loaded, receipt]);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const timer = setInterval(() => { if (!document.hidden) void read(controller.signal); }, 1500);
    return () => { controller.abort(); clearInterval(timer); };
  }, [active, read]);
  useEffect(() => {
    const refresh = () => { if (!document.hidden) void read(); };
    window.addEventListener("focus", refresh); document.addEventListener("visibilitychange", refresh);
    return () => { window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); };
  }, [read]);
  const resume = async (continueWithAvailable = false) => {
    if (!run || writing.current || disabled) return;
    writing.current = true; setBusy(true); setError(""); sequence.current++;
    if (continueWithAvailable) onBusy?.(true);
    let submitted = false;
    let responseReceived = false;
    try {
      if (continueWithAvailable) await saveSelection();
      if (!alive.current) return;
      submitted = true;
      const result = await learningApi.resumePreparation(pageId, run.id, continueWithAvailable ? { continueWithAvailable: true } : {});
      responseReceived = true;
      if (alive.current) { sequence.current++; await accept([result.run, ...runs.filter(item => item.id !== result.run.id)]); }
    } catch (reason) {
      if (alive.current) setError(learningErrorMessage(reason));
      // A failed response is reconciled with a read; it never creates another run.
      // A failed selection save has not submitted anything and must retain its error.
      if (submitted && !responseReceived) await read();
    } finally {
      writing.current = false;
      if (alive.current) { setBusy(false); if (continueWithAvailable) onBusy?.(false); }
    }
  };
  const partial = run?.materials.some(material => material.status === "partial" || material.status === "blocked");
  const pauseReason = run && ["preparing", "needs_attention", "interrupted"].includes(run.status)
    ? run.materials.find(material => material.processing === "budget_exhausted" || material.processing === "session_expired")?.processing : undefined;
  const pauseTitle = pauseReason === "budget_exhausted" ? "本轮解析额度已用完" : pauseReason === "session_expired" ? "本轮解析会话已结束" : undefined;
  const waitingForResource = run && ["preparing", "needs_attention", "interrupted"].includes(run.status) && run.materials.some(material => material.processing === "waiting_resource");
  const resumingPages = run?.status === "preparing" && run.materials.some(material => material.processing === "resuming");
  const status = error ? "进度读取失败" : !run ? "查看材料" : pauseTitle ?? (waitingForResource ? "等待解析资源" : running ? "处理中" : run.status === "completed" ? partial ? "部分完成" : "已完成" : "需要处理");
  useEffect(() => { onStatus?.(status); }, [status, onStatus]);
  const published = Boolean(run?.frameworkPublished);
  const quizReady = run?.intent === "prepare" && run.status === "completed";
  const continueAvailable = run?.status === "needs_attention" && run.canContinue;
  const overviewStopped = published && !running && run?.status !== "completed";
  const title = !run ? "暂时无法读取整理进度" : overviewStopped ? "章节已保存，总览未更新"
    : pauseTitle ?? (waitingForResource ? "等待解析资源" : resumingPages ? "正在继续未完成页"
    : run.status === "preparing" ? "正在准备学习材料"
    : run.status === "generating" ? published ? "章节已保存，正在更新关系总览" : "正在整理阅读章节"
    : quizReady ? "材料已准备，可以开始练习"
    : run.status === "completed" ? partial ? "已按可用范围整理" : published ? "章节已保存" : "本次整理已完成"
    : run.status === "needs_attention" ? (partial ? "部分材料需要处理" : "材料处理需要确认")
    : run.status === "interrupted" ? "整理已暂停" : "本次整理未完成");
  const partialFiles = run?.materials.filter(item => item.status === "partial").length ?? 0;
  const blockedFiles = run?.materials.filter(item => item.status === "blocked").length ?? 0;
  const coverage = [partialFiles && `${partialFiles} 份部分可用`, blockedFiles && `${blockedFiles} 份暂不可用`].filter(Boolean).join("，");
  const affected = partial && !running ? run?.materials.find(item => (item.status === "partial" || item.status === "blocked") && item.issues.length) : undefined;
  const issue = affected?.issues[0];
  const reason = run?.error && run.error !== "learning_materials_need_attention"
    ? learningErrorMessage(new LearningApiError(409, run.error), published ? "overview" : undefined) : "";
  const content = !run && !error ? loaded ? null : <p role="status">正在读取进度…</p> : <section className={book.result} aria-label="整理进度">
    <div className={book.outcome} aria-live="polite" aria-atomic="true">
      <h3>{title}</h3>
      {run && run.total > 0 ? <p className={book.tally}>{!published && !running && !quizReady ? "已保存原件 · " : ""}材料准备完成 {run.completed}/{run.total} 份{coverage && ` · ${coverage}`}</p> : null}
      {affected && issue ? <p>{affected.title}：{/[\u3400-\u9fff]/u.test(issue) ? issue : learningErrorMessage(new LearningApiError(409, issue))}</p> : null}
      {run?.generation && run.status === "generating" ? <p>当前步骤已完成 {run.generation.completed}/{run.generation.total} 部分</p> : null}
      {reason ? <p>{reason}</p> : null}
      {overviewStopped ? <p>{run?.canResume ? "可以先阅读已保存的章节，或继续处理关系总览。" : "可以先阅读章节，再从阅读框架中查看关系总览。"}</p>
        : pauseReason ? <p>已完成页和原件仍保留，未完成页不会自动重试。</p>
        : waitingForResource ? <p>已保存已完成页，资源可用后可继续处理其余页面。</p>
        : null}
      {continueAvailable ? <p>先使用可用部分会保留缺失范围和风险说明。</p>
        : partial && run?.status === "completed" ? <p>{published ? "已按可用范围保存章节" : "已准备可用范围"}，未覆盖内容可在本次材料中查看。</p> : null}
      {running && !error ? <p>关闭窗口后，已开始的处理会继续。</p> : null}
    </div>
    {error ? <div role="alert" className={styles.error}><p>{error}</p><button type="button" onClick={() => void read()}>重新读取进度</button></div> : null}
    <div className={book.resultActions}>
      {published || quizReady ? <button className={styles.primary} type="button" onClick={published ? onRead : onQuiz}>{published ? "阅读框架" : "开始练习"}<span aria-hidden="true"> →</span></button> : null}
      {continueAvailable ? <button className={published ? book.lightButton : styles.primary} type="button" disabled={busy || disabled} onClick={() => void resume(true)}>{run?.intent === "prepare" ? "先准备可用部分" : "先整理可用部分"}</button> : null}
      {run?.canResume && !running ? <button className={published || continueAvailable ? book.lightButton : styles.primary} type="button" disabled={busy || disabled} onClick={() => void resume()}>{busy ? "正在核对…" : "继续处理"}</button> : null}
      <button type="button" className={book.textAction} onClick={onMaterials}>查看材料</button>
    </div>
    {run && run.materials.length > 0 ? <details key={run.id} className={book.disclosure}><summary>本次材料 · {run.materials.length} 份</summary><ul className={styles.preparationMaterials}>
      {run.materials.map(material => <li key={material.materialId}><div><strong>{material.title}</strong><span>{material.processing === "budget_exhausted" ? "本轮解析额度已用完" : material.processing === "session_expired" ? "本轮解析会话已结束" : material.processing === "waiting_resource" ? "等待解析资源" : material.processing === "resuming" ? "正在继续未完成页" : material.status === "ready" ? material.kind === "audio" ? "转写完成" : "可用于学习" : material.status === "partial" ? "部分可用" : material.status === "blocked" ? "暂不可用" : "准备中"}{material.total > 0 ? ` · ${material.processing ? "已完成 " : ""}${material.completed}/${material.total}${material.kind === "pdf" ? " 页" : material.kind === "audio" ? " 段" : ""}` : ""}</span></div>
        {[...new Set(material.issues.map(issue => /[\u3400-\u9fff]/u.test(issue) ? issue : learningErrorMessage(new LearningApiError(409, issue))))].map((issue, index) => <p key={index} className={styles.muted}>{issue}</p>)}
      </li>)}
    </ul></details> : null}
  </section>;
  // The controller remains mounted while its dialog is closed, so polling and
  // completed-page publication do not depend on whether the user is watching.
  return renderContent ? renderContent(content) : content;
}
