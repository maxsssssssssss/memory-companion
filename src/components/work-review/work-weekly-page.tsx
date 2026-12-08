"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  type MutableRefObject,
  type MouseEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from "react";

import {
  ProductState
} from "@/components/product-system/product-primitives";
import { ProductPopover } from "@/components/product-system/product-popover";
import {
  isDefinitiveWorkReviewApiError,
  WorkReviewApiError,
  type WorkReviewV2CoreApi,
  type WorkWeeklyScopeResponse
} from "@/lib/client/work-review-api";
import type { WorkProject } from "@/lib/domain/work-project";
import type {
  WorkWeeklyQaMessage,
  WorkWeeklyQaThread,
  WorkWeeklyReview,
  WorkWeeklyReviewItem,
  WorkWeeklyScope,
  WorkWeeklyScopeKind,
  WorkWeeklySectionKind,
  WorkWeeklySourceSummary
} from "@/lib/domain/work-weekly";

import { useWorkReview } from "./work-review-shell";
import { asWorkReviewV2Api, workReviewOperationKey } from "./work-review-v2";
import { ArchiveIcon } from "./work-archive";
import { WeeklySheet } from "./work-weekly-sheet";
import { WorkWeeklySourceDialog, WeeklyInlineSources } from "./work-weekly-source-dialog";
import { useWeeklyQaDisplayText } from "./work-weekly-qa-display";
import styles from "./work-weekly.module.css";

type LoadState = "idle" | "loading" | "ready" | "error";
type WeeklyTab = "review" | "qa";
type ConfirmAction = "regenerate" | "reset" | null;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;
const PROCESSING_STATUSES = new Set(["queued", "generating", "verifying"]);
const SECTION_ORDER: readonly WorkWeeklySectionKind[] = [
  "overview",
  "progress",
  "decisions",
  "completed",
  "in_progress",
  "waiting_for_others",
  "open_questions",
  "next_week"
];
const SECTION_LABELS: Readonly<Record<WorkWeeklySectionKind, string>> = {
  overview: "本周概览",
  progress: "重要进展",
  decisions: "关键决定与变化",
  completed: "本周标记完成的待办",
  in_progress: "仍在进行",
  waiting_for_others: "等待他人",
  open_questions: "未解决问题",
  next_week: "AI建议关注"
};
const QA_PROMPTS = [
  "这周完成了什么？",
  "还有哪些事项没有结束？",
  "哪些工作正在等待他人？",
  "本周做出了哪些决定？"
] as const;

function dateFromKey(value: string) {
  if (!DATE_PATTERN.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : date;
}

function dateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function workWeeklyCurrentWeekStart(now = new Date()) {
  const local = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const daysSinceMonday = (local.getDay() + 6) % 7;
  local.setDate(local.getDate() - daysSinceMonday);
  return dateKey(local);
}

export function workWeeklyShiftWeek(weekStart: string, amount: number) {
  const parsed = dateFromKey(weekStart);
  if (!parsed) return weekStart;
  parsed.setUTCDate(parsed.getUTCDate() + amount * 7);
  return parsed.toISOString().slice(0, 10);
}

function validWeekStart(value: string | null, currentWeekStart: string) {
  const parsed = value ? dateFromKey(value) : null;
  return parsed && parsed.getUTCDay() === 1 && value! <= currentWeekStart ? value! : currentWeekStart;
}

function weekRangeLabel(weekStart: string) {
  const end = workWeeklyShiftWeek(weekStart, 1);
  const endDate = new Date(`${end}T00:00:00.000Z`);
  endDate.setUTCDate(endDate.getUTCDate() - 1);
  const endKey = endDate.toISOString().slice(0,10);
  const year = weekStart.slice(0,4);
  return year + " / " + weekStart.slice(5).replace("-", ".") + "—"
    + (year === endKey.slice(0,4) ? "" : endKey.slice(0,4) + " / ") + endKey.slice(5).replace("-", ".");
}

function actionError(error: unknown) {
  if (error instanceof WorkReviewApiError && error.code === "partial_reorder") return "第一项顺序已保存，相邻条目未能调换。请载入最新顺序。";
  if (error instanceof WorkReviewApiError && error.code === "version_conflict") {
    return "内容已在其他页面更新。请载入最新状态后再继续。";
  }
  return error instanceof WorkReviewApiError
    ? error.message
    : "暂时无法完成这项操作，请稍后重试。";
}

function keyForOperation(
  keys: MutableRefObject<Map<string, string>>,
  logicalKey: string,
  prefix: string
) {
  const existing = keys.current.get(logicalKey);
  if (existing) return existing;
  const created = workReviewOperationKey(prefix);
  keys.current.set(logicalKey, created);
  return created;
}

function settleOperation(
  keys: MutableRefObject<Map<string, string>>,
  logicalKey: string,
  error?: unknown
) {
  if (error === undefined || isDefinitiveWorkReviewApiError(error)) keys.current.delete(logicalKey);
}

function itemText(item: WorkWeeklyReviewItem) {
  const text = item.userText ?? item.systemText ?? "";
  if (item.section === "next_week" && item.origin === "gpt" && item.userText === null
    && text.startsWith("GPT 建议关注：")) {
    return `AI建议关注：${text.slice("GPT 建议关注：".length)}`;
  }
  return text;
}

function visibleItem(item: WorkWeeklyReviewItem) {
  return item.hiddenAt === null && item.invalidatedAt === null
    && item.verificationState !== "invalidated" && Boolean(itemText(item).trim());
}

function sourceSummaryHasContent(summary: WorkWeeklySourceSummary | null) {
  return Boolean(summary && (
    summary.findingCount > 0
    || summary.todoCount > 0
    || summary.todoEventCount > 0
    || summary.evidenceCount > 0
  ));
}

function SourceSummary({ scope, summary }: Readonly<{
  scope: WorkWeeklyScope | null;
  summary: WorkWeeklySourceSummary;
}>) {
  return (
    <section aria-label="来源覆盖范围" className={styles.sourceSummary}>
      <details className={styles.sourceDetails}>
        <summary>
          <span className={styles.disclosureLabel}>来源详情<ChevronDown /></span>
        </summary>
        <div className={styles.sourceDetailsBody}>
          <dl>
            <div><dt>会议</dt><dd>{summary.meetingCount}</dd></div>
            <div><dt>已确认结果</dt><dd>{summary.findingCount}</dd></div>
            <div><dt>待办</dt><dd>{summary.todoCount}</dd></div>
            <div><dt>待办变化</dt><dd>{summary.todoEventCount}</dd></div>
            <div><dt>原话证据</dt><dd>{summary.evidenceCount}</dd></div>
            <div><dt>项目</dt><dd>{summary.projectCount}</dd></div>
            <div><dt>待确认结果</dt><dd>{summary.pendingCandidateCount}</dd></div>
          </dl>
          {scope ? (
            <p className={styles.observedThrough}>
              {scope.windowComplete
                ? `数据窗口已完整覆盖这一周；统计截至 ${scope.observedThrough}。`
                : `当前周数据截至 ${scope.observedThrough}；本周尚未结束。`}
            </p>
          ) : null}
          <p className={styles.coverageDetail}>
            本次回顾使用了 {summary.includedFindingCount} 项结果、{summary.includedTodoCount} 条待办、
            {summary.includedTodoEventCount} 条待办变化与 {summary.includedEvidenceCount} 条原话证据。
            {summary.historyCompleteness === "legacy_limited" ? " 部分旧待办的周内历史有限。" : " 待办历史覆盖完整。"}
          </p>
          <p className={styles.coverageDetail}>来源核对仅检查原始记录是否支持相关表述，不保证内容质量或决定已最终确认；AI 建议不代表承诺。</p>
        </div>
      </details>
      {summary.truncated ? (
        <p className={styles.capacityWarning} role="status">
          来源超过本次处理容量；服务端未纳入 {summary.omittedFindingCount} 项结果、
          {summary.omittedTodoCount} 条待办、{summary.omittedTodoEventCount} 条待办变化与
          {summary.omittedEvidenceCount} 条原话证据。回顾不代表完整覆盖。
        </p>
      ) : null}
    </section>
  );
}

function ChevronDown() {
  return <svg aria-hidden="true" className={styles.chevron} fill="none" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" /></svg>;
}

function focusMenuTrigger(event: MouseEvent<HTMLButtonElement>) {
  // Keep a stable opener when the menu closes or opens a dialog.
  const trigger = event.currentTarget.parentElement?.previousElementSibling;
  if (trigger instanceof HTMLButtonElement) trigger.focus();
}

function WeeklyIcon({name}:{name:"edit"|"copy"|"more"}) {
  return <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round">
    {name==="edit"?<path d="m4 16 12-12 4 4L8 20l-5 1zM14 6l4 4"/>:name==="copy"?<><rect x="7" y="6" width="13" height="15" rx="2"/><path d="M16 6V3H4v14h3"/></>:
      [4,12,20].map(x=><circle key={x} cx={x} cy="12" r="1.4" fill="currentColor" stroke="none"/>)}
  </svg>;
}

function SourceButtons({onOpenSource,sourceRefs}:Readonly<{onOpenSource:(ref:string)=>void;sourceRefs:readonly string[]}>) {
  if (!sourceRefs.length) return null;
  return (
    <div aria-label="本条来源" className={styles.sourceButtons}>
      {sourceRefs.map((sourceRef, index) => (
        <button className={styles.textButton} key={sourceRef} onClick={() => onOpenSource(sourceRef)} type="button">
          来源 {index + 1}
        </button>
      ))}
    </div>
  );
}

// Feedback belongs to the acknowledged operation and its visible report.
function useTransientReceipt(scope: string | null) {
  const [receipt, setReceipt] = useState<{ scope: string; text: string } | null>(null);
  const publish = useCallback((text: string | null) => {
    setReceipt(text && scope ? { scope, text } : null);
  }, [scope]);
  useLayoutEffect(() => { setReceipt(null); }, [scope]);
  useEffect(() => {
    if (!receipt) return;
    const timer = window.setTimeout(() => setReceipt(null), 2600);
    return () => window.clearTimeout(timer);
  }, [receipt]);
  return [receipt?.scope === scope ? receipt?.text : undefined, publish] as const;
}

const messageClock = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit", minute: "2-digit", hourCycle: "h23"
});

function MessageTime({ timestamp }: { timestamp: string }) {
  const date = new Date(timestamp);
  const clock = messageClock.format(date);
  return <details className={styles.messageTime}>
    <summary aria-label={"消息时间，" + clock + "，查看详细时间"}><time dateTime={timestamp}>{clock}</time></summary>
    <time dateTime={timestamp}>{date.toLocaleString("zh-CN")}</time>
  </details>;
}

type QaController = Readonly<{
  busy: boolean;
  clear: () => Promise<void>;
  draft: string;
  error: string | null;
  loadState: LoadState;
  messages: WorkWeeklyQaMessage[];
  notice: string | null;
  resultReceipt: string | undefined;
  pending: boolean;
  refreshing: boolean;
  reload: () => void;
  setDraft: (value: string) => void;
  submit: () => Promise<void>;
  thread: WorkWeeklyQaThread | null;
}>;

function useWeeklyQa({
  active,
  api,
  enabled,
  review
}: Readonly<{
  active: boolean;
  api: WorkReviewV2CoreApi | null;
  enabled: boolean;
  review: WorkWeeklyReview | null;
}>): QaController {
  const [loadState, setLoadState] = useState<LoadState>("idle");
  const [thread, setThread] = useState<WorkWeeklyQaThread | null>(null);
  const [messages, setMessages] = useState<WorkWeeklyQaMessage[]>([]);
  const [draft, setDraftText] = useState("");
  const drafts = useRef(new Map<string,string>());
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [visible, setVisible] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const operationKeysRef = useRef(new Map<string, string>());
  const questionRef = useRef<{ threadId: string; messageId: string } | null>(null);
  const stopReadRef = useRef<() => void>(() => {});
  const mutationRef = useRef<AbortController | null>(null);
  const skipInitialReadRef = useRef(false);
  const reviewId = review?.deletedAt ? null : review?.id ?? null;

  const [resultReceipt, publishResult] = useTransientReceipt(active ? reviewId : null);

  const setDraft = (value:string) => {
    if (reviewId) { if (value) drafts.current.set(reviewId,value); else drafts.current.delete(reviewId); }
    setDraftText(value);
  };
  useEffect(() => {
    setLoadState("idle");
    setThread(null);
    setMessages([]);
    setDraftText(reviewId ? drafts.current.get(reviewId) ?? "" : "");
    setBusy(false);
    setPending(false);
    setRefreshing(false);
    setError(null);
    setReadError(null);
    setNotice(null);
    operationKeysRef.current.clear();
    questionRef.current = null;
    skipInitialReadRef.current = false;
    return () => {
      stopReadRef.current();
      mutationRef.current?.abort();
      mutationRef.current = null;
    };
  }, [api, reviewId]);

  useEffect(() => {
    const onVisibility = () => {
      const nextVisible = document.visibilityState !== "hidden";
      if (!nextVisible) stopReadRef.current();
      skipInitialReadRef.current = false;
      setVisible(nextVisible);
    };
    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  useEffect(() => {
    if (!active || !visible || !api || !enabled || !reviewId || busy) {
      setPending(false);
      setRefreshing(false);
      if (!active || !visible) skipInitialReadRef.current = false;
      return;
    }
    const controller = new AbortController();
    const deadline = Date.now() + 90_000;
    let stopped = false;
    let inFlight = false;
    let interval: ReturnType<typeof globalThis.setInterval>;
    let expiry: ReturnType<typeof globalThis.setTimeout>;
    const stop = () => {
      stopped = true;
      controller.abort();
      globalThis.clearInterval(interval);
      globalThis.clearTimeout(expiry);
    };
    stopReadRef.current = stop;
    const finish = () => {
      setPending(false);
      setRefreshing(false);
      stop();
    };
    const expire = () => {
      finish();
      setLoadState("ready");
      setNotice("本轮查询已满90秒，尚未收到最终结果。可点击“更新结果”继续查询，这不表示生成失败。");
    };
    const read = async () => {
      if (stopped || inFlight) return;
      if (Date.now() >= deadline) { expire(); return; }
      inFlight = true;
      setRefreshing(true);
      try {
        const response = await api.getWeeklyQa(reviewId, controller.signal);
        if (stopped) return;
        if (Date.now() >= deadline) { expire(); return; }
        if (response && response.thread.weeklyReviewId !== reviewId) return;
        const target = questionRef.current;
        const targetIndex = response?.messages.findIndex((message) => message.id === target?.messageId) ?? -1;
        // An older snapshot ending in an earlier answer cannot finish this question.
        if (target && response?.thread.id === target.threadId && !response.thread.clearedAt && targetIndex < 0) return;
        setThread(response?.thread ?? null);
        setMessages(response?.messages ?? []);
        setLoadState("ready");
        // Reading records successfully does not mean a rejected mutation succeeded.
        setReadError(null);
        if (!response || response.thread.clearedAt) {
          questionRef.current = null;
          finish();
          return;
        }
        const correspondingAnswer = target && response.thread.id === target.threadId
          ? response.messages[targetIndex + 1]
          : null;
        if (correspondingAnswer?.role === "assistant" && correspondingAnswer.answerStatus !== null) {
          questionRef.current = null;
          publishResult("结果已更新");
          finish();
          return;
        }
        const lastMessage = response.messages.at(-1);
        if (!target || response.thread.id !== target.threadId) {
          questionRef.current = lastMessage?.role === "user"
            ? { threadId: response.thread.id, messageId: lastMessage.id }
            : null;
        }
        if (questionRef.current) setPending(true);
        else finish();
      } catch (nextError) {
        if (stopped || controller.signal.aborted) return;
        setReadError(actionError(nextError));
        setLoadState((current) => current === "loading" ? "error" : current);
        if (nextError instanceof WorkReviewApiError && [401, 403, 404, 410].includes(nextError.status)) {
          setMessages([]);
          setThread(null);
          questionRef.current = null;
          setLoadState("error");
          finish();
        }
      } finally {
        inFlight = false;
        if (!stopped) setRefreshing(false);
      }
    };
    setLoadState((current) => current === "idle" ? "loading" : current);
    setPending(questionRef.current !== null);
    // Fixed wall-clock ticks; skip a tick while a previous GET is still in flight.
    // The independent deadline also aborts a hanging GET at 90 seconds.
    interval = globalThis.setInterval(() => void read(), 5_000);
    expiry = globalThis.setTimeout(expire, 90_000);
    if (!skipInitialReadRef.current) void read();
    else if (!questionRef.current) finish();
    skipInitialReadRef.current = false;
    return stop;
  }, [active, api, attempt, busy, enabled, publishResult, reviewId, visible]);

  const submit = async () => {
    if (!api || !reviewId || !review || mutationRef.current || busy || pending || messages.at(-1)?.role === "user" || !draft.trim()) return;
    const question = draft.trim();
    const logicalKey = `weekly-qa:${review.id}:${thread?.version ?? "new"}:${question}`;
    setBusy(true);
    setError(null);
    setReadError(null);
    setNotice(null);
    publishResult(null);
    stopReadRef.current();
    const controller = new AbortController();
    mutationRef.current = controller;
    try {
      const response = await api.askWeeklyQa(review.id, {
        question,
        expectedVersion: thread?.version ?? null,
        operationKey: keyForOperation(operationKeysRef, logicalKey, "weekly-qa")
      }, controller.signal);
      if (controller.signal.aborted) return;
      settleOperation(operationKeysRef, logicalKey);
      setThread(response.thread);
      setMessages(response.messages);
      setDraft("");
      const questionIndex = response.messages.findIndex((message) => message.id === response.run.questionMessageId);
      const answer = questionIndex >= 0 ? response.messages[questionIndex + 1] : null;
      questionRef.current = answer?.role === "assistant" && answer.answerStatus !== null
        ? null
        : { threadId: response.run.threadId, messageId: response.run.questionMessageId };
      skipInitialReadRef.current = active && document.visibilityState !== "hidden";
      setAttempt((value) => value + 1);
    } catch (nextError) {
      if (controller.signal.aborted) return;
      skipInitialReadRef.current = isDefinitiveWorkReviewApiError(nextError);
      settleOperation(operationKeysRef, logicalKey, nextError);
      setError(actionError(nextError));
    } finally {
      if (!controller.signal.aborted) {
        mutationRef.current = null;
        setBusy(false);
      }
    }
  };

  const clear = async () => {
    if (!api || !reviewId || !review || !thread || busy || mutationRef.current) return;
    const logicalKey = `weekly-qa-clear:${review.id}:${thread.version}`;
    setBusy(true);
    setError(null);
    setReadError(null);
    setNotice(null);
    publishResult(null);
    stopReadRef.current();
    const controller = new AbortController();
    mutationRef.current = controller;
    try {
      await api.clearWeeklyQa(review.id, {
        expectedVersion: thread.version,
        operationKey: keyForOperation(operationKeysRef, logicalKey, "weekly-qa-clear")
      }, controller.signal);
      if (controller.signal.aborted) return;
      settleOperation(operationKeysRef, logicalKey);
      setPending(false);
      setMessages([]);
      setThread(null);
      questionRef.current = null;
      setNotice("本周回顾的问答记录已清空。");
      setAttempt((value) => value + 1);
    } catch (nextError) {
      if (controller.signal.aborted) return;
      settleOperation(operationKeysRef, logicalKey, nextError);
      setError(actionError(nextError));
    } finally {
      if (!controller.signal.aborted) {
        mutationRef.current = null;
        setBusy(false);
      }
    }
  };

  return {
    busy,
    clear,
    draft,
    error: readError ?? error,
    loadState,
    messages,
    notice,
    resultReceipt,
    pending,
    refreshing,
    reload: () => {
      if (mutationRef.current) return;
      stopReadRef.current();
      skipInitialReadRef.current = false;
      setReadError(null);
      setNotice(null);
      publishResult(null);
      setAttempt((value) => value + 1);
    },
    setDraft,
    submit,
    thread
  };
}

function WeeklyQaPanel({
  api,
  enabled,
  loading,
  onReloadScope,
  onOpenSource,
  qa,
  review,
  scopeLoadError,
  verifierEnabled
}: Readonly<{
  api: WorkReviewV2CoreApi | null;
  enabled: boolean;
  loading: boolean;
  onReloadScope: () => void;
  onOpenSource: (sourceRef: string) => void;
  qa: QaController;
  review: WorkWeeklyReview | null;
  scopeLoadError: string | null;
  verifierEnabled: boolean;
}>) {
  const [confirmClear, setConfirmClear] = useState(false);
  const composing = useRef(false);
  const displayText = useWeeklyQaDisplayText(api, review, qa.thread?.id, qa.messages,
    enabled && verifierEnabled && !loading && !scopeLoadError);
  if (!enabled) {
    return <ProductState description="周回顾本身仍可查看；问答能力由服务端功能开关控制。" title="问问本周暂未开放" tone="empty" />;
  }
  if (scopeLoadError) {
    return <ProductState action={<button className={styles.secondaryButton} onClick={onReloadScope} type="button">重新加载</button>} description={scopeLoadError} title="暂时无法读取周回顾" tone="error" />;
  }
  if (loading) {
    return <ProductState title="正在切换周回顾范围…" tone="loading" />;
  }
  if (!review) {
    return <ProductState description="先在“本周回顾”中生成一份有可靠来源的回顾。" title="生成周回顾后可以继续提问" tone="empty" />;
  }
  if (qa.loadState === "idle" || qa.loadState === "loading") {
    return <ProductState title="正在读取问答记录…" tone="loading" />;
  }
  if (qa.loadState === "error") {
    return <ProductState action={<button className={styles.secondaryButton} disabled={qa.busy || qa.refreshing} onClick={qa.reload} type="button">更新结果</button>} description={qa.error ?? undefined} title="暂时无法读取问答记录" tone="error" />;
  }

  const canAsk = review.status === "ready" && verifierEnabled;
  const trailingQuestion = qa.messages.at(-1)?.role === "user" && !qa.pending;
  return (
    <section className={styles.qaPanel}>
      <div className={styles.qaReading}>
      <header className={styles.qaHeader}>
        <span className={styles.qaReceipt} role="status" aria-atomic="true">{!qa.error && qa.resultReceipt}</span>
        <button aria-busy={qa.refreshing} className={styles.textButton} disabled={qa.busy || qa.refreshing} onClick={qa.reload} type="button">更新结果</button>
        {qa.thread && qa.messages.length > 0 && <button className={styles.textButton} disabled={qa.busy} onClick={() => setConfirmClear(true)} type="button">清空记录</button>}
      </header>
      {!verifierEnabled ? (
        <p className={styles.verifierNotice} role="status">回答核验暂不可用，当前只显示可核对的来源。</p>
      ) : null}
      {review.status !== "ready" ? (
        <p className={styles.verifierNotice} role="status">
          {review.status === "stale" ? "来源已经变化。重新生成并完成核对后，才能继续提问。" : "周回顾尚未处于可问答状态。"}
        </p>
      ) : null}
      {qa.error ? <p className={styles.formError} role="alert">{qa.error}</p> : null}
      <p aria-live="polite" className={styles.liveNotice}>{qa.notice}</p>

      {qa.messages.length > 0 ? (
        <ol className={styles.qaMessages}>
          {qa.messages.map((message) => {
            const invalidated = message.answerStatus === "invalidated" || message.invalidatedAt !== null;
            const basedOnOldSnapshot = message.sourceSnapshotDigest !== review.sourceSnapshotDigest;
            const suppressAssistantText = message.role === "assistant"
              && (!verifierEnabled || invalidated || message.verifierProfile === null);
            const showsPartialAnswer = message.role === "assistant" && !suppressAssistantText
              && message.answerStatus === "partially_answered" && Boolean(message.text?.trim());
            const messageLabel = message.role === "user" ? "你" : showsPartialAnswer ? "部分回答" : "本周回答";
            return (
              <li data-role={message.role} key={message.id}>
                <header><span>{messageLabel}</span><MessageTime timestamp={message.createdAt}/></header>
                {basedOnOldSnapshot ? <p className={styles.oldSnapshotNotice}>基于旧的数据版本</p> : null}
                {message.role === "assistant" && message.answerStatus === "insufficient_evidence" ? (
                  <p>在本周已确认的工作记录中，没有找到足够依据回答这个问题。</p>
                ) : message.role === "assistant" && message.answerStatus === "failed" ? (
                  <p>这轮回答没有完成。当前记录中没有可展示的回答正文。</p>
                ) : suppressAssistantText ? (
                  <p>{invalidated ? "这条回答引用的来源已经失效，正文已隐藏。" : "回答正文需核对后显示。"}</p>
                ) : (
                  <p>{message.text === null ? "回答尚未返回。" : displayText(message)}</p>
                )}
                {message.role === "assistant" && !invalidated ? <SourceButtons onOpenSource={onOpenSource} sourceRefs={message.sourceRefs} /> : null}
              </li>
            );
          })}
        </ol>
      ) : (
        <h3 className={styles.qaEmpty}>还没有问答记录</h3>
      )}
      {trailingQuestion ? <p className={styles.pendingBoundary}>尚未收到这轮问题的最终结果。点击“更新结果”查询已有任务，不会重新提交问题。</p> : null}
      {qa.pending ? <p className={styles.pendingBoundary} role="status">正在等待问答结果，每5秒查询一次，本轮最多90秒。</p> : null}

      <div className={styles.promptSuggestions} aria-label="建议问题">
        {QA_PROMPTS.map((prompt) => <button disabled={!canAsk || qa.busy || qa.pending} key={prompt} onClick={() => qa.setDraft(prompt)} type="button">{prompt}</button>)}
      </div>
      </div>
      <form className={styles.qaComposer} onSubmit={(event) => { event.preventDefault(); if (!composing.current) void qa.submit(); }}>
        <label htmlFor="work-weekly-question">继续问这一周</label>
        <textarea
          disabled={!canAsk || qa.busy || qa.pending}
          id="work-weekly-question"
          onCompositionStart={()=>{composing.current=true;}}
          onCompositionEnd={()=>{composing.current=false;}}
          onKeyDown={event=>{
            if(event.key==="Enter" && !event.shiftKey && !event.nativeEvent.isComposing && !composing.current && event.nativeEvent.keyCode!==229) {
              event.preventDefault(); event.currentTarget.form?.requestSubmit();
            }
          }}
          maxLength={8_000}
          onChange={(event) => qa.setDraft(event.currentTarget.value)}
          placeholder={canAsk ? "例如：哪些事项仍在等待他人？" : "当前状态暂不能提问"}
          value={qa.draft}
        />
        <div>

          <button className={styles.primaryButton} disabled={!canAsk || qa.busy || qa.pending || trailingQuestion || !qa.draft.trim()} type="submit">{qa.busy ? "正在提交…" : "发送问题"}</button>
        </div>
      </form>

      <WeeklySheet
        footer={(
          <>
            <button className={styles.secondaryButton} onClick={() => setConfirmClear(false)} type="button">取消</button>
            <button className={styles.dangerButton} onClick={() => { setConfirmClear(false); void qa.clear(); }} type="button">清空问答</button>
          </>
        )}
        onClose={() => setConfirmClear(false)}
        open={confirmClear}
        title="清空这份周回顾的问答记录？"
      >
        <p className={styles.dialogCopy}>将删除这份周回顾中的问题与回答。其他周和项目范围的问答会保留。</p>
      </WeeklySheet>
    </section>
  );
}

export function WorkWeeklyPageFallback() {
  return <main className={styles.page}><ProductState title="正在打开周回顾…" tone="loading" /></main>;
}

export function WorkWeeklyPage() {
  const { user } = useWorkReview();
  // Never carry a previous account's review or QA into a new account.
  return <WorkWeeklyScopePage key={user.id} />;
}

function WorkWeeklyScopePage() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { api, capabilities, capabilitiesStatus, refreshCapabilities } = useWorkReview();
  const v2Api = useMemo(() => asWorkReviewV2Api(api), [api]);
  const currentWeekStart = workWeeklyCurrentWeekStart();
  const weekStart = validWeekStart(searchParams.get("weekStart"), currentWeekStart);
  const rawScope = searchParams.get("scope");
  const rawProjectId = searchParams.get("projectId");
  const scopeKind: WorkWeeklyScopeKind = rawScope === "unassigned"
    ? "unassigned"
    : rawScope === "project" && rawProjectId
      ? "project"
      : "all";
  const projectId = scopeKind === "project" ? rawProjectId : null;
  const [timeZone, setTimeZone] = useState<string | null>(null);
  const [loadState, setLoadState] = useState<LoadState>("idle");
  const [loadedScopeKey, setLoadedScopeKey] = useState<string | null>(null);
  const [projects, setProjects] = useState<WorkProject[]>([]);
  const [review, setReview] = useState<WorkWeeklyReview | null>(null);
  const [items, setItems] = useState<WorkWeeklyReviewItem[]>([]);
  const [sourceSummary, setSourceSummary] = useState<WorkWeeklySourceSummary | null>(null);
  const [latestGeneration, setLatestGeneration] = useState<WorkWeeklyScopeResponse["latestGeneration"]>(null);
  const [displayedGeneration, setDisplayedGeneration] = useState<WorkWeeklyScopeResponse["displayedGeneration"]>(null);
  const [activeTab, setActiveTab] = useState<WeeklyTab>("review");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [pollStep, setPollStep] = useState(0);
  const [pollFailures, setPollFailures] = useState(0);
  const [pageVisible, setPageVisible] = useState(true);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteSection, setNoteSection] = useState<WorkWeeklySectionKind>("overview");
  const [noteText, setNoteText] = useState("");
  const [activeSourceRef, setActiveSourceRef] = useState<string | null>(null);
  const operationKeysRef = useRef(new Map<string, string>());
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const detailRequestRef = useRef<AbortController | null>(null);
  const scopeKey = `${weekStart}:${timeZone ?? "pending"}:${scopeKind}:${projectId ?? "none"}`;

  const [saveReceipt, publishSave] = useTransientReceipt(scopeKey);
  const [deleteTarget,setDeleteTarget] = useState<WorkWeeklyReviewItem|null>(null);
  const [generationUncertain,setGenerationUncertain] = useState(false);
  const [checkedUnknown,setCheckedUnknown] = useState(false);
  const paperBody = useRef<HTMLDivElement>(null);
  const previousHeight = useRef(0);
  const previousSlips = useRef<number[]>([]);
  const scopeAbort = useRef(new AbortController());
  const writing = useRef(false);
  const recovery = useRef<null|(()=>Promise<void>)>(null);
  useLayoutEffect(()=>{
    const session = new AbortController();
    scopeAbort.current=session;
    writing.current=false; recovery.current=null;
    setEditingId(null); setNoteOpen(false); setNoteText(""); setNoteSection("overview");
    setActiveSourceRef(null); setConfirmAction(null); setDeleteTarget(null);
    setGenerationUncertain(false); setCheckedUnknown(false);
    return ()=>{session.abort();detailRequestRef.current?.abort();};
  },[scopeKey]);
  useLayoutEffect(()=>{
    if (loadState!=="ready" || loadedScopeKey!==scopeKey || !paperBody.current) return;
    const body=paperBody.current;
    const measure = () => {
      previousHeight.current = body.getBoundingClientRect().height;
      previousSlips.current = Array.from(body.querySelectorAll("[data-section]"),
        section => section.getBoundingClientRect().height);
    };
    measure();
    if (typeof ResizeObserver==="undefined") return;
    const observer=new ResizeObserver(measure);
    observer.observe(body);
    return ()=>observer.disconnect();
  },[scopeKey,loadState,loadedScopeKey]);
  const focusRow=(id:string)=>{requestAnimationFrame(()=>{
    document.getElementById("weekly-edit-"+id)?.focus({preventScroll:true});
  });};

  useEffect(() => {
    setTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  }, []);



  const canonicalHref = useMemo(() => {
    const query = new URLSearchParams({ weekStart, scope: scopeKind });
    if (scopeKind === "project" && projectId) query.set("projectId", projectId);
    return `${pathname}?${query.toString()}`;
  }, [pathname, projectId, scopeKind, weekStart]);

  useEffect(() => {
    const current = `${pathname}?${searchParams.toString()}`;
    if (current !== canonicalHref) router.replace(canonicalHref);
  }, [canonicalHref, pathname, router, searchParams]);

  useEffect(() => {
    if (editingId) editorRef.current?.focus();
  }, [editingId]);

  useEffect(() => {
    const onVisibility = () => {
      const visible = document.visibilityState !== "hidden";
      setPageVisible(visible);
      if (visible) {
        setPollStep(0);
        setPollFailures(0);
      }
    };
    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  const applyScopeResponse = (response: WorkWeeklyScopeResponse) => {
    setReview(response.review);
    setItems(response.items);
    setSourceSummary(response.sourceSummary);
    setLatestGeneration(response.latestGeneration ?? null);
    setDisplayedGeneration(response.displayedGeneration ?? null);
  };

  useEffect(() => {
    if (capabilitiesStatus !== "ready" || !capabilities.weekly || !v2Api || !timeZone) return;
    const controller = new AbortController();
    setLoadState("loading");
    setLoadedScopeKey(null);
    setBusyAction(null);
    setError(null);
    setNotice(null);
    const scope = { weekStart, timeZone, scopeKind, projectId } as const;
    const projectRequest = capabilities.projects
      ? v2Api.listProjects("all", controller.signal)
      : Promise.resolve([] as WorkProject[]);
    void Promise.all([v2Api.getWeeklyReview(scope, controller.signal), projectRequest]).then(([response, nextProjects]) => {
      if (controller.signal.aborted) return;
      applyScopeResponse(response);
      setProjects(nextProjects);
      setLoadedScopeKey(scopeKey);
      setLoadState("ready");
      setGenerationUncertain(false);
      setPollStep(0);
      setPollFailures(0);
    }).catch((nextError: unknown) => {
      if (controller.signal.aborted || nextError instanceof DOMException && nextError.name === "AbortError") return;
      setError(actionError(nextError));
      setLoadState("error");
    });
    return () => controller.abort();
  }, [attempt, capabilities.projects, capabilities.weekly, capabilitiesStatus, projectId, scopeKey, scopeKind, timeZone, v2Api, weekStart]);

  useEffect(() => {
    if (!v2Api || !review || !PROCESSING_STATUSES.has(review.status) || loadState !== "ready" || loadedScopeKey !== scopeKey || !pageVisible || pollFailures >= 3 || busyAction !== null) return;
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => {
      void v2Api.getWeeklyReviewDetail(review.id, controller.signal).then((response) => {
        if (controller.signal.aborted) return;
        setReview(response.review);
        setItems(response.items);
        setSourceSummary(response.sourceSummary);
        setLatestGeneration(response.latestGeneration ?? null);
        setDisplayedGeneration(response.displayedGeneration ?? null);
        setPollStep((value) => value + 1);
        setPollFailures(0);
        setError(null);
        if (!PROCESSING_STATUSES.has(response.review.status)) setNotice(null);
      }).catch((nextError: unknown) => {
        if (controller.signal.aborted || nextError instanceof DOMException && nextError.name === "AbortError") return;
        setPollFailures((value) => value + 1);
        if (pollFailures >= 2) {
          setError(actionError(nextError));
          setNotice("连续读取状态失败，自动查询已暂停。点击“刷新状态”继续查询；后台任务不会因此停止。");
        }
      });
    }, pollFailures > 0 ? 15_000 : pollStep < 5 ? 1_200 : pollStep < 10 ? 5_000 : pollStep < 20 ? 15_000 : 30_000);
    return () => {
      controller.abort();
      globalThis.clearTimeout(timer);
    };
  }, [busyAction, loadState, loadedScopeKey, pageVisible, pollFailures, pollStep, review, scopeKey, v2Api]);

  const scopeReady = loadState === "ready" && loadedScopeKey === scopeKey;
  const scopedReview = scopeReady ? review : null;
  const qa = useWeeklyQa({
    active: activeTab === "qa" && scopeReady,
    api: v2Api,
    enabled: capabilities.weeklyQa,
    review: scopedReview
  });

  const updateUrl = (nextWeekStart: string, nextScope: WorkWeeklyScopeKind, nextProjectId: string | null) => {
    const query = new URLSearchParams({ weekStart: nextWeekStart, scope: nextScope });
    if (nextScope === "project" && nextProjectId) query.set("projectId", nextProjectId);
    // These filters only change this client page. Commit the URL in the same
    // interaction so a refresh or Back uses the range the user just selected.
    const href = `${pathname}?${query.toString()}`;
    if (href !== window.location.pathname + window.location.search) {
      window.history.pushState(null, "", href);
    }
  };

  const generate = async () => {
    if (!v2Api || !timeZone || busyAction || writing.current || generationUncertain) return;
    writing.current=true;
    const logicalKey = `weekly-generate:${weekStart}:${scopeKind}:${projectId ?? "none"}:${review?.version ?? "new"}`;
    setBusyAction("generate");
    setError(null);
    setNotice(null);
    detailRequestRef.current?.abort();
    const controller = new AbortController();
    detailRequestRef.current = controller;
    try {
      const response = review
        ? await v2Api.regenerateWeeklyReview(review.id, {
          expectedVersion: review.version,
          operationKey: keyForOperation(operationKeysRef, logicalKey, "weekly-regenerate")
        }, controller.signal)
        : await v2Api.generateWeeklyReview({
          weekStart,
          timeZone,
          scopeKind,
          projectId,
          expectedVersion: null,
          operationKey: keyForOperation(operationKeysRef, logicalKey, "weekly-generate")
        }, controller.signal);
      if (controller.signal.aborted) return;
      settleOperation(operationKeysRef, logicalKey);
      setReview(response.review);
      setSourceSummary(response.review.sourceSummary);
      setLatestGeneration(null);
      setPollStep(0);
      setPollFailures(0);
      setNotice("生成请求已提交。");
      setCheckedUnknown(false);
    } catch (nextError) {
      if (controller.signal.aborted) return;
      if (!isDefinitiveWorkReviewApiError(nextError)) setGenerationUncertain(true);
      settleOperation(operationKeysRef, logicalKey, nextError);
      setError(actionError(nextError));
    } finally {
      if (!controller.signal.aborted) {writing.current=false; setBusyAction(null);}
    }
  };

  const refreshDetail = async () => {
    if (!v2Api || !review) {
      setAttempt((value) => value + 1);
      return;
    }
    setBusyAction("refresh");
    setError(null);
    detailRequestRef.current?.abort();
    const controller = new AbortController();
    detailRequestRef.current = controller;
    try {
      const response = await v2Api.getWeeklyReviewDetail(review.id, controller.signal);
      if (controller.signal.aborted) return;
      setReview(response.review);
      setItems(response.items);
      setSourceSummary(response.sourceSummary);
      setLatestGeneration(response.latestGeneration ?? null);
      setDisplayedGeneration(response.displayedGeneration ?? null);
      setPollStep(0);
      setPollFailures(0);
      setGenerationUncertain(false); setCheckedUnknown(true);
      setNotice("已载入服务端最新状态。");
    } catch (nextError) {
      if (controller.signal.aborted) return;
      setError(actionError(nextError));
    } finally {
      if (!controller.signal.aborted) setBusyAction(null);
    }
  };

  // Keep the receipt and the readback as separate steps. A failed read after a
  // successful write retries GET only. A lost receipt reuses the original
  // operation key, expected version and payload on explicit recovery.
  const commit = async (label: string, request: () => Promise<unknown>, success: () => void) => {
    if (!review || !v2Api || writing.current || recovery.current) return;
    const owner = scopeAbort.current;
    const id = review.id;
    let acknowledged = false;
    const run = async () => {
      if (owner.signal.aborted || writing.current) return;
      writing.current = true;
      setBusyAction(label);
      setError(null);
      setNotice(null);
      publishSave(null);
      recovery.current = null;
      try {
        if (!acknowledged) { await request(); acknowledged = true; }
        if (owner.signal.aborted) return;
        const detail = await v2Api.getWeeklyReviewDetail(id);
        if (owner.signal.aborted) return;
        applyScopeResponse(detail);
        success();
      } catch (failure) {
        if (owner.signal.aborted) return;
        if (acknowledged || !isDefinitiveWorkReviewApiError(failure)) {
          recovery.current = run;
          setError(acknowledged ? "修改已提交，最新内容暂时未能读回。" : "尚未收到保存回执，请核对本次提交。");
        } else {
          setError(actionError(failure));
        }
      } finally {
        if (!owner.signal.aborted) { writing.current=false; setBusyAction(null); }
      }
    };
    await run();
  };

  const mutateItem = (item: WorkWeeklyReviewItem, change: { text?: string; hidden?: boolean }, message: string) => {
    if (!v2Api || !review) return;
    const payload = {...change,expectedVersion:item.version,operationKey:workReviewOperationKey("weekly-item")};
    return commit("item:"+item.id, ()=>v2Api.updateWeeklyItem(review.id,item.id,payload), ()=>{
      if (change.text !== undefined) { setEditingId(null); focusRow(item.id); }
      publishSave(message);
    });
  };
  const reorderItem = (item: WorkWeeklyReviewItem, neighbor: WorkWeeklyReviewItem) => {
    if (!v2Api || !review || !neighbor || neighbor.sortOrder === item.sortOrder) return;
    const move={sortOrder:neighbor.sortOrder,expectedVersion:item.version,operationKey:workReviewOperationKey("weekly-move")};
    const swap={sortOrder:item.sortOrder,expectedVersion:neighbor.version,operationKey:workReviewOperationKey("weekly-swap")};
    let moved = false;
    return commit("item:"+item.id,async()=>{
      if (!moved) { await v2Api.updateWeeklyItem(review.id,item.id,move); moved=true; }
      try { await v2Api.updateWeeklyItem(review.id,neighbor.id,swap); }
      catch (failure) {
        if (isDefinitiveWorkReviewApiError(failure)) {
          throw new WorkReviewApiError(409,"partial_reorder",{cause:failure});
        }
        throw failure;
      }
    },()=>{ publishSave("条目顺序已保存。"); focusRow(item.id); });
  };
  const createNote = () => {
    if (!v2Api || !review || !noteText.trim()) return;
    const payload={section:noteSection,text:noteText.trim(),sortOrder:items.filter(i=>i.section===noteSection).length+100,
      expectedVersion:review.version,operationKey:workReviewOperationKey("weekly-note")};
    return commit("note",()=>v2Api.createWeeklyUserNote(review.id,payload),()=>{
      setNoteOpen(false); setNoteText(""); publishSave("个人补充已保存。");
    });
  };
  const deleteNote = (item: WorkWeeklyReviewItem) => {
    if (!v2Api || !review) return;
    const payload={expectedVersion:item.version,operationKey:workReviewOperationKey("weekly-note-delete")};
    return commit("item:"+item.id,()=>v2Api.deleteWeeklyUserNote(review.id,item.id,payload),()=>{
      setDeleteTarget(null); publishSave("个人补充已删除。"); document.getElementById("weekly-note-add")?.focus({preventScroll:true});
    });
  };
  const reset = () => {
    if (!v2Api || !review) return;
    const payload={expectedVersion:review.version,operationKey:workReviewOperationKey("weekly-reset")};
    return commit("reset",()=>v2Api.resetWeeklyReview(review.id,payload),()=>{
      setEditingId(null); publishSave("系统版本已恢复，个人补充已保留。");
    });
  };

  const copy = async (sections: readonly WorkWeeklySectionKind[], successMessage: string) => {
    const lines = SECTION_ORDER.filter((section) => sections.includes(section)).flatMap((section) => {
      const sectionItems = items.filter((item) => (
        item.section === section
        && visibleItem(item)
        && (capabilities.weeklyVerifier || item.origin === "user_note")
      ));
      return sectionItems.length === 0
        ? []
        : [SECTION_LABELS[section], ...sectionItems.map((item) => `- ${itemText(item)}`), ""];
    });
    if (lines.length === 0) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("clipboard_unavailable");
      await navigator.clipboard.writeText(lines.join("\n").trim());
      setNotice(successMessage);
      setError(null);
    } catch {
      setError("浏览器没有允许复制。请选中回顾文字后手动复制。");
    }
  };

  if (capabilitiesStatus === "loading") return <WorkWeeklyPageFallback />;
  if (capabilitiesStatus === "error") {
    return <main className={styles.page}><ProductState action={<button className={styles.secondaryButton} onClick={refreshCapabilities} type="button">重新确认</button>} description="无法确认项目、周回顾与核验能力是否开放。" title="暂时无法打开周回顾" tone="error" /></main>;
  }
  if (!capabilities.weekly) {
    return <main className={styles.page}><ProductState description="会议、待办和会后纪要仍可继续使用。" title="周回顾暂未开放" tone="empty" /></main>;
  }
  if (!v2Api) {
    return <main className={styles.page}><ProductState description="请刷新页面后重试。" title="暂时无法打开周回顾" tone="error" /></main>;
  }

  const activeProjects = projects.filter((project) => project.status === "active");
  const archivedProjects = projects.filter((project) => project.status === "archived");
  const scopeValue = scopeKind === "project" ? `project:${projectId}` : scopeKind;
  const selectedProjectIsListed = projectId !== null && projects.some((project) => project.id === projectId);
  const visibleItems = items.filter(visibleItem);
  const hiddenItems = items.filter((item) => (
    item.hiddenAt !== null
    && item.invalidatedAt === null
    && item.verificationState !== "invalidated"
    && (capabilities.weeklyVerifier || item.origin === "user_note")
  ));
  const invalidatedCount = items.filter((item) => item.invalidatedAt !== null || item.verificationState === "invalidated").length;
  const narrativeItems = capabilities.weeklyVerifier
    ? visibleItems
    : visibleItems.filter((item) => item.origin === "user_note");
  const allSections = SECTION_ORDER;
  const decisionsSections = ["decisions"] as const;
  const actionSections = ["completed", "in_progress", "waiting_for_others"] as const;
  const generationProcessing = review !== null && PROCESSING_STATUSES.has(review.status);
  const hasVisibleSystemContent = narrativeItems.some((item) => item.origin === "gpt");
  const retainedCopy = latestGeneration?.displayingPreviousVersion
    ? "之前的回顾已保留，仅显示当前可用内容；这不表示之前的内容已通过完整性评估。"
    : review?.currentSystemVersion === 0
      ? "当前还没有已发布的系统回顾。个人补充独立保留。"
      : generationProcessing && hasVisibleSystemContent
        ? "当前可用内容仍在下方展示，本次生成尚未完成。"
        : "";
  const qualityInsufficient = latestGeneration?.qualityStatus === "insufficient";
  const outcomeUnknown = latestGeneration?.executionStatus === "unknown";
  const generationFailed = review?.status === "failed" || latestGeneration?.executionStatus === "failed";
  const generationNotice = generationProcessing ? (
    <ProductState
      action={<button className={styles.secondaryButton} disabled={busyAction !== null} onClick={() => void refreshDetail()} type="button">刷新状态</button>}
      description={`${review?.status === "queued" ? "请求已经进入处理队列。" : review?.status === "generating" ? "正在整理本周已确认来源。" : "正在核对事实与引用来源。"}${retainedCopy}`}
      title={review?.status === "queued" ? "等待生成本周回顾" : review?.status === "generating" ? "正在生成本周回顾" : "正在核对本周回顾"}
      tone="loading"
    />
  ) : qualityInsufficient ? (
    <ProductState
      action={<button className={styles.secondaryButton} disabled={busyAction !== null} onClick={() => void refreshDetail()} type="button">载入最新状态</button>}
      description={`本次内容未满足完整性要求，没有发布为新的系统回顾。${retainedCopy}`}
      title="本次回顾内容不完整"
      tone="status"
    />
  ) : outcomeUnknown || generationFailed ? (
    <ProductState
      action={<button className={styles.secondaryButton} disabled={busyAction !== null} onClick={() => void refreshDetail()} type="button">载入最新状态</button>}
      description={`${outcomeUnknown ? "暂时无法确认本次生成结果，请先载入最新状态。" : latestGeneration?.executionStatus === "failed" ? "本次生成运行未完成。" : "当前未提供本次生成的具体失败状态，请载入最新状态确认。"}${retainedCopy}`}
      title={outcomeUnknown ? "本次生成结果尚未确认" : "本次生成未完成"}
      tone="error"
    />
  ) : review && review.currentSystemVersion > 0 && (displayedGeneration ? displayedGeneration.qualityStatus === "not_assessed" : !latestGeneration || latestGeneration.qualityStatus === "not_assessed") ? (
    <p className={styles.verifierNotice} role="status">{displayedGeneration || latestGeneration ? "这份回顾尚未评估完整性。" : "当前未提供这份回顾的完整性评估状态。"}生成完成或来源已核对，不表示重要内容已完整覆盖。</p>
  ) : null;
  const disabled = busyAction !== null || recovery.current !== null;
  const scopeName = scopeKind === "project" ? projects.find(p=>p.id===projectId)?.name ?? "当前项目" : scopeKind === "unassigned" ? "未分类" : "全部项目";
  const sections = SECTION_ORDER.map(section=>({section, rows:narrativeItems.filter(i=>i.section===section)
    .sort((l,r)=>l.sortOrder-r.sortOrder || l.id.localeCompare(r.id))})).filter(group=>group.rows.length);
  const feedback = error && <div className={styles.formError} role="alert"><span>{error}</span>
    <button type="button" className={styles.textButton} disabled={busyAction!==null} onClick={()=>{
      if (recovery.current) void recovery.current(); else void refreshDetail();
    }}>{recovery.current ? "核对本次提交" : "载入最新状态"}</button></div>;
  const copyMenu = <ProductPopover className={styles.actionPopover} label="更多复制方式" panelClassName={styles.actionMenu}
    trigger={<ChevronDown/>} triggerClassName={styles.copyMoreButton}>
    <button data-product-popover-close="true" disabled={!narrativeItems.some(i=>i.section==="decisions")} onClick={e=>{focusMenuTrigger(e);void copy(decisionsSections,"已复制决定部分。");}} type="button">只复制决定</button>
    <button data-product-popover-close="true" disabled={!narrativeItems.some(i=>actionSections.includes(i.section as typeof actionSections[number]))} onClick={e=>{focusMenuTrigger(e);void copy(actionSections,"已复制待办与等待他人部分。");}} type="button">复制待办与等待他人</button>
  </ProductPopover>;
  const tools = <div className={styles.reviewActions} aria-label="回顾操作">
    <button type="button" className={styles.askButton} aria-haspopup="dialog" onClick={()=>setActiveTab("qa")}>问问本周 <ArchiveIcon name="source"/></button>
    {scopeReady && review && <><div className={styles.copyActions}><button type="button" className={styles.iconButton} aria-label="复制全文" title="复制全文"
      disabled={!narrativeItems.length} onClick={()=>void copy(allSections,"已复制当前可见回顾全文。")}><WeeklyIcon name="copy"/></button>{copyMenu}</div>
      <ProductPopover className={styles.actionPopover} label="更多回顾操作" panelClassName={styles.actionMenu} trigger={<WeeklyIcon name="more"/>} triggerClassName={styles.iconButton}>
        {capabilities.weeklyAi && capabilities.weeklyVerifier && <button type="button" data-product-popover-close="true" disabled={disabled || generationProcessing || (outcomeUnknown && !checkedUnknown) || generationUncertain} onClick={e=>{focusMenuTrigger(e);setConfirmAction("regenerate");}}>重新生成</button>}
        <button type="button" data-product-popover-close="true" disabled={disabled || generationProcessing || !review.currentSystemVersion} onClick={e=>{focusMenuTrigger(e);setConfirmAction("reset");}}>恢复系统版本</button>
        {capabilities.projects && <Link href="/work-review/projects">管理项目</Link>}
      </ProductPopover></>}
  </div>;
  return <main className={styles.page}>
    <header className={styles.pageHeader}><h1>周回顾</h1>
      <section aria-label="周回顾范围" className={styles.scopeBar}>
        <div className={styles.weekControl}><button type="button" aria-label="上一周" onClick={()=>updateUrl(workWeeklyShiftWeek(weekStart,-1),scopeKind,projectId)}>‹</button>
          <span>{weekRangeLabel(weekStart)}</span><button type="button" aria-label="下一周" disabled={weekStart>=currentWeekStart} onClick={()=>updateUrl(workWeeklyShiftWeek(weekStart,1),scopeKind,projectId)}>›</button></div>
        <select aria-label="项目范围" value={scopeValue} disabled={!capabilities.projects} onChange={e=>{
          const value=e.currentTarget.value;
          if(value.startsWith("project:")) updateUrl(weekStart,"project",value.slice(8));
          else updateUrl(weekStart,value as "all"|"unassigned",null);
        }}><option value="all">全部项目</option><option value="unassigned">未分类</option>
          {projectId && !selectedProjectIsListed && <option value={scopeValue}>当前项目范围</option>}
          {activeProjects.length>0 && <optgroup label="使用中的项目">{activeProjects.map(p=><option key={p.id} value={"project:"+p.id}>{p.name}</option>)}</optgroup>}
          {archivedProjects.length>0 && <optgroup label="已归档项目">{archivedProjects.map(p=><option key={p.id} value={"project:"+p.id}>{p.name}（已归档）</option>)}</optgroup>}
        </select>
        {weekStart!==currentWeekStart && <button type="button" className={styles.textButton} onClick={()=>updateUrl(currentWeekStart,scopeKind,projectId)}>回到本周</button>}
      </section>{tools}
    </header>
    {!capabilities.projects && <p className={styles.verifierNotice}>项目切换暂未开放，当前范围为{scopeName}。</p>}
    <div aria-hidden={activeTab==="qa" || undefined} inert={activeTab==="qa"} ref={paperBody} className={styles.paperBody} style={!scopeReady && loadState!=="error" && previousHeight.current ? {minHeight:previousHeight.current}:undefined}>
    {!scopeReady ? (loadState==="error" ? <ProductState tone="error" title="暂时无法读取周回顾" description={error??undefined} action={<button type="button" className={styles.secondaryButton} onClick={()=>setAttempt(n=>n+1)}>重新加载</button>}/>
      : <div className={styles.loadingPaper} role="status">
          {(previousSlips.current.length ? previousSlips.current : [0]).map((height, index) => (
            <div className={styles.loadingSlip} key={index} aria-hidden={index > 0 || undefined}
              style={height > 0 ? {minHeight: height} : undefined}>
              {index === 0 && <span>正在读取这一周的来源与回顾…</span>}
            </div>
          ))}
        </div>) : <>
      <div className={styles.saveReceipt} role="status" aria-atomic="true">{!error && saveReceipt && <span>{saveReceipt}</span>}</div>
      {feedback}
      <p className={styles.liveNotice} role="status" key={notice}>{notice}</p>
      {!capabilities.weeklyVerifier && <p className={styles.verifierNotice} role="status">来源核验暂未开放，当前可查看来源范围和个人补充。</p>}
      {generationUncertain && <ProductState title="生成回执尚未确认" description="请先读取已有任务。" action={<button type="button" className={styles.secondaryButton} onClick={()=>{if(review) void refreshDetail();else setAttempt(n=>n+1);}}>核对生成状态</button>}/>}
      {!review ? <ProductState tone="empty" title="这一周还没有回顾" description={sourceSummaryHasContent(sourceSummary)
        ? capabilities.weeklyAi && capabilities.weeklyVerifier ? "已有可用于生成的工作记录。" : "当前范围已有来源，生成或核验暂未开放。"
        : "本周还没有足够的已确认会议结果或待办形成可靠回顾。"}
        action={capabilities.weeklyAi && capabilities.weeklyVerifier && sourceSummaryHasContent(sourceSummary) && !generationUncertain ?
          <button type="button" className={styles.primaryButton} disabled={disabled} onClick={()=>void generate()}>{busyAction==="generate"?"正在提交…":"生成本周回顾"}</button>:undefined}/>
        : <>{generationNotice}
        {review.status==="stale" && <section className={styles.staleNotice} role="status"><h2>本周来源后来发生变化</h2><p>旧回顾已保留。</p>
          {capabilities.weeklyAi && capabilities.weeklyVerifier && <button className={styles.secondaryButton} disabled={disabled||generationUncertain||(outcomeUnknown && !checkedUnknown)} onClick={()=>setConfirmAction("regenerate")} type="button">按最新来源重新生成</button>}</section>}
        <div aria-label="回顾正文" className={styles.reviewDocument} key={review.id}>
        {sections.map(({section,rows},n)=><section className={styles.weeklySection} data-section={section} key={section}>
          <span aria-hidden="true" className={styles.indexNumber}>{String(n+1).padStart(2,"0")}</span>
          <header><h2>{SECTION_LABELS[section]}</h2>{section==="next_week" && <span>AI 建议，不是承诺</span>}</header>
          <ol>{rows.map((item,index)=><li key={item.id} data-origin={item.origin} data-item={item.id}>
            {item.origin==="user_note" && <span className={styles.noteLabel}>个人补充</span>}
            {editingId===item.id ? <div className={styles.itemEditor}><label htmlFor={"weekly-item-"+item.id}>编辑回顾内容</label>
              <textarea id={"weekly-item-"+item.id} maxLength={20000} ref={editorRef} value={editText} onChange={e=>setEditText(e.currentTarget.value)}/>
              <div><button type="button" className={styles.primaryButton} disabled={!editText.trim()||disabled} onClick={()=>void mutateItem(item,{text:editText.trim()},"修改已保存。")}>{busyAction==="item:"+item.id?"正在保存…":"保存修改"}</button>
              <button type="button" className={styles.secondaryButton} disabled={busyAction!==null} onClick={()=>{setEditingId(null);focusRow(item.id);}}>取消</button></div>
            </div> : <p className={styles.itemText}>{itemText(item)}</p>}
            <div className={styles.itemTools}>
              {item.origin==="gpt" && (item.userEditedAt || item.verificationState==="qualified") &&
                <span className={styles.itemStatus}>{item.userEditedAt ? "用户编辑" : "经限定核对"}</span>}
              {item.origin==="gpt" && item.systemVersion!==review.currentSystemVersion && <small>保留的旧版内容</small>}
              {editingId!==item.id && <button type="button" id={"weekly-edit-"+item.id} data-item-edit={item.id} className={styles.iconButton} aria-label="编辑" title="编辑" disabled={disabled} onClick={()=>{setEditText(itemText(item));setEditingId(item.id);}}><WeeklyIcon name="edit"/></button>}
              <ProductPopover className={styles.actionPopover} label="更多条目操作" panelClassName={styles.actionMenu} trigger={<WeeklyIcon name="more"/>} triggerClassName={styles.iconButton}>
                <button type="button" data-product-popover-close="true" disabled={disabled||index===0} onClick={e=>{focusMenuTrigger(e);void reorderItem(item,rows[index-1]!);}}>上移</button>
                <button type="button" data-product-popover-close="true" disabled={disabled||index===rows.length-1} onClick={e=>{focusMenuTrigger(e);void reorderItem(item,rows[index+1]!);}}>下移</button>
                {item.origin==="gpt"? <button type="button" data-product-popover-close="true" disabled={disabled} onClick={e=>{focusMenuTrigger(e);void mutateItem(item,{hidden:true},"这条内容已隐藏。");}}>隐藏</button>
                  : <button type="button" data-product-popover-close="true" disabled={disabled} onClick={e=>{focusMenuTrigger(e);setDeleteTarget(item);}}>删除补充</button>}
              </ProductPopover>
            </div>
            <WeeklyInlineSources api={v2Api} reviewId={review.id} refs={item.sourceRefs}
              verified={item.origin==="gpt" && !item.userEditedAt && item.verificationState==="verified"}/>
          </li>)}</ol>
        </section>)}</div>
        {(sections.length===0 || (!hasVisibleSystemContent && (generationProcessing||qualityInsufficient||generationFailed||outcomeUnknown))) && <ProductState tone="empty" title={!hasVisibleSystemContent && (generationProcessing||qualityInsufficient||generationFailed||outcomeUnknown)?"当前没有可展示的系统回顾":"暂无可展示的回顾内容"} description={hiddenItems.length?"可在已隐藏内容中恢复条目。":"当前没有可显示的有效条目。"}/>}
        {invalidatedCount>0 && <p role="status" className={styles.invalidatedNotice}>{invalidatedCount} 条内容因来源失效已隐藏。</p>}
        <div className={styles.paperFoot}><button id="weekly-note-add" type="button" className={styles.askButton} disabled={disabled} onClick={()=>setNoteOpen(true)}><ArchiveIcon name="plus"/>增加个人补充</button></div>
        {hiddenItems.length>0 && <details className={styles.hiddenItems}><summary>已隐藏内容（{hiddenItems.length}）<ChevronDown/></summary><ul>{hiddenItems.map(item=><li key={item.id}><span>{itemText(item)}</span><button type="button" className={styles.textButton} disabled={disabled} onClick={()=>void mutateItem(item,{hidden:false},"这条内容已恢复显示。")}>恢复</button></li>)}</ul></details>}
        </>}
      {sourceSummary && <SourceSummary scope={review?.scope??null} summary={sourceSummary}/>}
    </>}</div>
    <div data-weekly-overlays=""/>
    <WeeklySheet kind="qa" open={activeTab==="qa"} onClose={()=>setActiveTab("review")} title="问问本周">
      <p className={styles.qaScope}>{weekRangeLabel(weekStart)} · {scopeName}</p>
      <WeeklyQaPanel api={v2Api} enabled={capabilities.weeklyQa} loading={!scopeReady} onReloadScope={()=>setAttempt(n=>n+1)} onOpenSource={setActiveSourceRef} qa={qa} review={scopedReview} scopeLoadError={loadState==="error"?error:null} verifierEnabled={capabilities.weeklyQaVerifier}/>
    </WeeklySheet>
    {scopeReady && <><WeeklySheet open={Boolean(confirmAction)} onClose={()=>setConfirmAction(null)} title={confirmAction==="reset"?"恢复最近的系统版本？":"按最新来源重新生成？"}
      footer={<><button className={styles.secondaryButton} onClick={()=>setConfirmAction(null)} type="button">取消</button><button className={styles.primaryButton} disabled={disabled} type="button" onClick={()=>{const action=confirmAction;setConfirmAction(null);if(action==="reset")void reset();if(action==="regenerate")void generate();}}>确认{confirmAction==="reset"?"恢复":"重新生成"}</button></>}>
      <p>{confirmAction==="reset"?"系统条目的文字、显隐和顺序将恢复到最近的系统版本，个人补充会保留。":"将按当前来源生成新版本。生成与核对完成后更新系统内容，个人补充会保留。"}</p>
    </WeeklySheet>
    <WeeklySheet open={noteOpen} title="增加个人补充" onClose={()=>setNoteOpen(false)} footer={<>
      <button type="button" className={styles.secondaryButton} onClick={()=>setNoteOpen(false)}>取消</button>
      <button type="button" className={styles.primaryButton} disabled={!noteText.trim()||disabled} onClick={()=>void createNote()}>{busyAction==="note"?"正在保存…":"保存补充"}</button></>}>
      <div className={styles.noteForm}><label>放入区块<select value={noteSection} onChange={e=>setNoteSection(e.currentTarget.value as WorkWeeklySectionKind)}>{SECTION_ORDER.map(section=><option key={section} value={section}>{SECTION_LABELS[section]}</option>)}</select></label>
      <label>补充内容<textarea maxLength={20000} value={noteText} onChange={e=>setNoteText(e.currentTarget.value)}/></label>{feedback}</div>
    </WeeklySheet>
    <WeeklySheet open={Boolean(deleteTarget)} title="删除这条个人补充？" onClose={()=>setDeleteTarget(null)} footer={<><button type="button" className={styles.secondaryButton} onClick={()=>setDeleteTarget(null)}>取消</button>
      <button type="button" className={styles.dangerButton} disabled={disabled} onClick={()=>{if(deleteTarget)void deleteNote(deleteTarget);}}>{busyAction?"正在删除…":"删除补充"}</button></>}>
      <p>删除后将从本周回顾中移除这条个人补充。</p><blockquote>{deleteTarget && itemText(deleteTarget)}</blockquote>{feedback}
    </WeeklySheet>
    {scopedReview && <WorkWeeklySourceDialog api={v2Api} reviewId={scopedReview.id} sourceRef={activeSourceRef} onClose={()=>setActiveSourceRef(null)}/>}</>}
  </main>;
}
