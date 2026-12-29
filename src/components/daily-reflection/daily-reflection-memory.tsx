"use client";

import { storeDailyReading } from "@/lib/client/draft-revocation";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, type MouseEvent, type ReactNode, type RefObject, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import {
  createDailyReflectionApi,
  DailyReflectionApiError,
  type DailyReflectionApi
} from "@/lib/client/daily-reflection-api";
import type { DailyReflectionMemoryView } from "@/lib/domain/daily-reflection-memory-view";

import { CardReaderConfirmation } from "./cards-a/card-reader-view";
import { CardIcon, CardTitleText } from "./cards-a/card-look";
import { keepThinkOrigin, thinkOriginPath, type ThinkOrigin } from "./thinking-source-origin";
import { useReflectionApp } from "./reflection-app-shell";
import { REFLECTION_ROUTES, reflectionMemoryPath, reflectionSessionPath } from "./reflection-product";
import styles from "./daily-reflection-memory.module.css";

const types = {
  summary: "洞察", question: "未解决问题", decision: "决定", commitment: "行动约定",
  preference: "偏好", person_fact: "人物信息", event: "经历"
} satisfies Record<DailyReflectionMemoryView["memoryType"], string>;

type Filter = "all" | keyof typeof types;
type Result = { memories: DailyReflectionMemoryView[]; total: number };
type ListRead = { accountId: string; data: Result };
const MemoryListContext = createContext<RefObject<ListRead | null> | null>(null);

/** Lives only while navigating within the authenticated memory routes. A detail
 * still reads its own evidence and every list visit revalidates the active set. */
export function MemoryListContinuity({ children }: { children: ReactNode }) {
  const lastList = useRef<ListRead | null>(null);
  return <MemoryListContext.Provider value={lastList}>{children}</MemoryListContext.Provider>;
}

function forgetListedMemory(ref: RefObject<ListRead | null> | null, accountId: string, id: string) {
  if (!ref?.current || ref.current.accountId !== accountId) return;
  const memories = ref.current.data.memories.filter(item => item.id !== id);
  ref.current = { accountId, data: { memories, total: memories.length } };
}
type Reading = { query: string; type: Filter; top: number; focus: string; expanded: boolean };
type LoadError = "unavailable" | "denied" | "failed";
type Revocation = "active" | "requested" | "unknown";
const emptyReading: Reading = { query: "", type: "all", top: 0, focus: "", expanded: false };
const defaultApi = createDailyReflectionApi();
const reduceMotion = "(prefers-reduced-motion: reduce)";
const easeOut = "cubic-bezier(.23,1,.32,1)";
let pointerArrival: { account: string; id: string } | undefined;

function restore(key: string): Reading | undefined {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? "null") as Partial<Reading> | null;
    if (value && typeof value.query === "string" && (value.type === "all" || value.type && Object.hasOwn(types, value.type))
      && typeof value.top === "number" && value.top >= 0 && typeof value.focus === "string" && typeof value.expanded === "boolean") {
      return value as Reading;
    }
  } catch { /* Reading is available with storage disabled. */ }
}

function persist(key: string, value: Reading) {
  try { storeDailyReading(key, JSON.stringify(value)); } catch { /* Navigation still works. */ }
}

function dateLabel(value: string, full = false) {
  const [year, month, day] = value.split("-");
  return `${full ? year + " 年 " : ""}${Number(month)} 月 ${Number(day)} 日`;
}

function sourceTime(seconds: number) {
  const whole = Math.floor(seconds);
  const minutes = Math.floor(whole / 60);
  return `${minutes}:${String(whole % 60).padStart(2, "0")}`;
}

function epistemicLabel(status: DailyReflectionMemoryView["epistemicStatus"]) {
  if (status === "explicit_user_statement") return "你明确表达过";
  if (status === "reported_event") return "你记录过的经历";
  if (status === "ai_inference") return "根据原话整理的推测";
  return "依据性质未确定";
}

function plainClick(event: MouseEvent<HTMLAnchorElement>) {
  return !event.defaultPrevented && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && event.button === 0;
}

function State({ title, children, live }: { title: string; children?: ReactNode; live?: "alert" | "status" }) {
  return <div className={styles.state} role={live}><h2>{title}</h2>{children}</div>;
}

export function AuthenticatedDailyReflectionMemory({ memoryId, thinkOrigin }: { memoryId?: string; thinkOrigin?: ThinkOrigin }) {
  const { session, handleApiError } = useReflectionApp();
  if (session.auth.status !== "authenticated") return null;
  const accountId = session.auth.user.id;
  return <DailyReflectionMemory accountId={accountId} key={`${accountId}:${memoryId ?? "list"}`}
    memoryId={memoryId} thinkOrigin={thinkOrigin} onAuthError={handleApiError} />;
}

export function DailyReflectionMemory({ api = defaultApi, memoryId, thinkOrigin, accountId = "local", onAuthError }: {
  api?: DailyReflectionApi; memoryId?: string; thinkOrigin?: ThinkOrigin; accountId?: string; onAuthError?(cause: unknown): boolean;
}) {
  const router = useRouter();
  const key = `daily-brief.reflection.memory.v1:${encodeURIComponent(accountId)}:${memoryId ? encodeURIComponent(memoryId) : "list"}`;
  const lastList = useContext(MemoryListContext);
  const [reading, setReading] = useState(emptyReading);
  const [result, setResult] = useState<{ key: string; data: Result } | null>(() =>
    !memoryId && lastList?.current?.accountId === accountId ? { key, data: lastList.current.data } : null);
  const [requesting, setRequesting] = useState(true);
  const [error, setError] = useState<LoadError | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [motion, setMotion] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lifecycle, setLifecycle] = useState<Revocation>("active");
  const [actionError, setActionError] = useState("");
  const [receipt, setReceipt] = useState("");
  const page = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const back = useRef<HTMLAnchorElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const retryOpener = useRef<HTMLButtonElement | null>(null);
  const state = useRef(reading);
  const recovery = useRef<Reading | undefined>(undefined);
  const entered = useRef(false);
  const arrival = useRef(false);
  const operation = useRef<AbortController | null>(null);
  const displacedRow = useRef(false);
  const displacedDetailFocus = useRef(false);

  function update(patch: Partial<Reading>) {
    state.current = { ...state.current, ...patch };
    setReading(state.current);
    persist(key, state.current);
  }

  useLayoutEffect(() => {
    const saved = restore(key);
    state.current = saved ?? emptyReading;
    setReading(state.current);
    setMotion(false);
    setConfirm(false);
    setBusy(false);
    setLifecycle("active");
    setActionError("");
    setReceipt("");
    recovery.current = saved;
    entered.current = false;
    arrival.current = memoryId
      ? pointerArrival?.account === accountId && pointerArrival.id === memoryId
      : !saved && performance.getEntriesByType("navigation").every((item) => !["reload", "back_forward"].includes((item as PerformanceNavigationTiming).type));
    pointerArrival = undefined;
    const saveScroll = () => persist(key, { ...state.current, top: window.scrollY });
    window.addEventListener("pagehide", saveScroll);
    return () => {
      window.removeEventListener("pagehide", saveScroll);
      operation.current?.abort();
      operation.current = null;
    };
  }, [accountId, key, memoryId]);

  const read = useCallback(async (signal: AbortSignal) => {
    setRequesting(true);
    try {
      const data = memoryId
        ? { memories: [(await api.getMemory(memoryId, signal)).memory], total: 1 }
        : await api.listMemories(signal);
      if (signal.aborted) return;
      if (memoryId && data.memories[0]?.id !== memoryId) throw new Error("Memory identity did not match");
      if (!memoryId) {
        if (lastList) lastList.current = { accountId, data };
        const focusedId = (document.activeElement as HTMLElement | null)?.dataset.memoryFocus;
        displacedRow.current = !!focusedId && !data.memories.some(item => item.id === focusedId);
      }
      setResult({ key, data });
      setError(null);
    } catch (cause) {
      if (signal.aborted) return;
      const status = cause instanceof DailyReflectionApiError ? cause.status : undefined;
      const denied = status === 401 || status === 403;
      const missing = status === 404;
      if (denied || missing) {
        displacedDetailFocus.current = Boolean(memoryId && sheet.current?.contains(document.activeElement));
        setResult(null);
        setConfirm(false);
      }
      if (memoryId && (status === 403 || missing)) forgetListedMemory(lastList, accountId, memoryId);
      if (lastList && (!memoryId || status === 401)) lastList.current = null;
      if (onAuthError?.(cause)) return;
      setError(denied ? "denied" : memoryId && missing ? "unavailable" : "failed");
    } finally {
      if (!signal.aborted) setRequesting(false);
    }
  }, [accountId, api, key, lastList, memoryId, onAuthError]);

  useEffect(() => {
    let controller: AbortController;
    let away = document.hidden;
    function refresh() {
      controller?.abort();
      controller = new AbortController();
      void read(controller.signal);
    }
    function leave() {
      away = true;
      controller.abort();
    }
    function resume() {
      if (away && !document.hidden) {
        away = false;
        refresh();
      }
    }
    function visibility() {
      if (document.hidden) leave();
      else resume();
    }
    function restoreFromPageCache(event: PageTransitionEvent) {
      if (!event.persisted) return;
      resume();
    }
    refresh();
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", leave);
    window.addEventListener("pageshow", restoreFromPageCache);
    return () => {
      controller.abort();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("pageshow", restoreFromPageCache);
    };
  }, [attempt, read]);

  const data = result?.key === key ? result.data : null;
  const memory = memoryId ? data?.memories[0] : undefined;
  const filtered = useMemo(() => {
    const query = reading.query.trim().toLocaleLowerCase("zh-CN");
    return (data?.memories ?? []).filter((item) =>
      (reading.type === "all" || item.memoryType === reading.type)
      && (!query || `${item.title}\n${item.content}\n${types[item.memoryType]}`.toLocaleLowerCase("zh-CN").includes(query)));
  }, [data, reading.query, reading.type]);
  const groups = new Map<string, DailyReflectionMemoryView[]>();
  for (const item of filtered) {
    const month = item.recordingDate.slice(0, 7);
    const group = groups.get(month) ?? [];
    group.push(item);
    groups.set(month, group);
  }
  const counts = new Map<Filter, number>();
  for (const item of data?.memories ?? []) counts.set(item.memoryType, (counts.get(item.memoryType) ?? 0) + 1);
  const hasFilter = Boolean(reading.query.trim()) || reading.type !== "all";

  useLayoutEffect(() => {
    if ((!data && !error) || entered.current) return;
    const saved = recovery.current;
    const pendingFocus = saved?.focus;
    const frame = requestAnimationFrame(() => {
      entered.current = true;
      if (saved) window.scrollTo({ top: saved.top, behavior: "instant" });
      const opener = pendingFocus && [...(page.current?.querySelectorAll<HTMLElement>("[data-memory-focus]") ?? [])]
        .find((node) => node.dataset.memoryFocus === pendingFocus);
      if (pendingFocus) {
        (opener || (memoryId ? back.current : search.current) || heading.current)?.focus({ preventScroll: true });
        if (state.current.focus === pendingFocus) {
          state.current = { ...state.current, focus: "" };
          persist(key, state.current);
        }
      } else if (memoryId && !saved && (!document.activeElement || document.activeElement === document.body)) {
        (heading.current ?? back.current)?.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [data, error, key, memoryId]);

  useLayoutEffect(() => {
    if (!displacedRow.current) return;
    displacedRow.current = false;
    if (document.activeElement === document.body) (search.current ?? heading.current)?.focus({ preventScroll: true });
  }, [data]);

  useLayoutEffect(() => {
    if (!displacedDetailFocus.current) return;
    displacedDetailFocus.current = false;
    if (document.activeElement === document.body) back.current?.focus({ preventScroll: true });
  }, [data, error]);

  useEffect(() => {
    if (!arrival.current) return;
    arrival.current = false;
    const preference = window.matchMedia(reduceMotion);
    if (preference.matches || document.hidden) return;
    const target = memoryId ? sheet.current : heading.current?.parentElement;
    const animation = target?.animate?.(
      [{ opacity: .82, transform: "translateY(5px)" }, { opacity: 1, transform: "translateY(0)" }],
      { duration: 215, easing: easeOut }
    );
    function stop() { if (preference.matches || document.hidden) animation?.cancel(); }
    preference.addEventListener("change", stop);
    document.addEventListener("visibilitychange", stop);
    return () => {
      animation?.cancel();
      preference.removeEventListener("change", stop);
      document.removeEventListener("visibilitychange", stop);
    };
  }, [key, memoryId]);

  useEffect(() => {
    if (receipt) sheet.current?.focus();
  }, [receipt]);

  useLayoutEffect(() => {
    if (requesting || !retryOpener.current) return;
    const opener = retryOpener.current;
    retryOpener.current = null;
    if (error || (document.activeElement !== opener && document.activeElement !== document.body)) return;
    (heading.current ?? back.current)?.focus({ preventScroll: true });
  }, [error, requesting]);

  async function revoke(target: DailyReflectionMemoryView, write: boolean) {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    const { signal } = controller;
    setBusy(true);
    setActionError("");

    function finish() {
      if (signal.aborted) return;
      forgetListedMemory(lastList, accountId, target.id);
      setConfirm(false);
      setReceipt("已撤回长期使用");
      setLifecycle("unknown");
    }

    async function readLifecycle() {
      const { card } = await api.getWorkingCard(target.cardId, signal);
      if (signal.aborted || card.id !== target.cardId) throw new Error("Card identity did not match");
      if (card.memoryLifecycleStatus === "revoked") {
        finish();
        return;
      }
      if (card.memoryLifecycleStatus !== "revocation_requested" && card.memoryLifecycleStatus !== "active") {
        throw new Error("Memory lifecycle could not be confirmed");
      }
      if (card.memoryLifecycleStatus === "active") {
        setLifecycle("active");
        return card.memoryLifecycleVersion;
      }
      const recovery = await api.getWorkingCardMemoryRevocation(card.id, signal);
      if (signal.aborted) return;
      if (!recovery.found || recovery.result.card.id !== card.id) {
        throw new Error("Revocation operation could not be confirmed");
      }
      if (recovery.result.lifecycleStatus === "revoked") {
        finish();
        return;
      }
      setLifecycle("requested");
      return recovery.result.operation.requestedMemoryLifecycleVersion;
    }

    try {
      const version = await readLifecycle();
      if (signal.aborted || version === undefined) return;
      if (!write) return;
      try {
        const result = await api.revokeWorkingCardMemory(target.cardId, {
          expectedMemoryLifecycleVersion: version,
          idempotencyKey: `daily-reflection-card-revoke:${target.cardId}:v${version}`
        }, signal);
        if (signal.aborted) return;
        if (result.card.id === target.cardId && result.lifecycleStatus === "revoked"
          && result.operation.status === "completed" && result.receipt?.cardId === target.cardId) {
          finish();
          return;
        }
        setActionError("撤回尚未确认。");
      } catch (cause) {
        if (signal.aborted || onAuthError?.(cause)) return;
        setActionError(cause instanceof DailyReflectionApiError && cause.status === 409
          ? "状态已有更新，已重新核对。" : "未收到撤回结果，已重新核对。");
      }
      await readLifecycle();
      if (!signal.aborted) setConfirm(false);
    } catch (cause) {
      if (signal.aborted || onAuthError?.(cause)) return;
      setLifecycle("unknown");
      setConfirm(false);
      setActionError("暂时无法核对撤回状态。");
    } finally {
      if (!signal.aborted) setBusy(false);
      if (operation.current === controller) operation.current = null;
    }
  }

  const retry = <button aria-disabled={requesting || undefined} className={styles.clear} onClick={(event) => {
    if (requesting) return;
    retryOpener.current = event.currentTarget;
    setRequesting(true);
    setAttempt((value) => value + 1);
  }} type="button">{requesting ? "正在重新读取" : "重新读取"}</button>;
  const loadState = error ? <State live={requesting ? "status" : "alert"}
    title={error === "unavailable" ? "这条记忆暂时无法查看" : error === "denied" ? "当前无法访问长期记忆" : "暂时读不到长期记忆"}>
    <p>{error === "unavailable" ? "这条记忆可能已撤回，或来源已不可用。" : error === "denied" ? "请核对当前账号的访问权限。" : "请重新读取最新内容。"}</p>{retry}
  </State> : <State live="status" title={memoryId ? "正在读取记忆详情" : "正在读取长期记忆"} />;

  if (memoryId) return <main data-memory-page="" data-foreground-focus-scope="" className={styles.page} ref={page}>
    <Link className={styles.backLink} data-foreground-focus-fallback="" href={thinkOrigin ? thinkOriginPath(thinkOrigin) : REFLECTION_ROUTES.memory} ref={back} scroll={false}
      onClick={(event) => { if (!thinkOrigin && plainClick(event) && !restore(`daily-brief.reflection.memory.v1:${encodeURIComponent(accountId)}:list`)) window.scrollTo(0, 0); }}>
      <CardIcon name="back" />{thinkOrigin ? "返回一起想" : "返回记忆列表"}
    </Link>
    <article className={`${styles.sheet} ${styles.detail}`} data-memory-sheet="" ref={sheet} tabIndex={receipt ? -1 : undefined} aria-busy={requesting || undefined}>
      {receipt ? <State live="status" title={receipt}>
        <p>已保存的卡片和原始复盘仍然保留。</p>
        <button className={styles.clear} type="button" onClick={() => router.replace(REFLECTION_ROUTES.memory)}>返回列表</button>
      </State> : memory ? <>
        <header className={styles.detailHeader}>
          <div className={styles.detailMeta}>
            <span>{types[memory.memoryType]}</span>
            <time dateTime={memory.recordingDate}>来源日期 {dateLabel(memory.recordingDate, true)}</time>
            <span className={styles.status}>{busy ? "正在核对长期状态" : lifecycle === "requested" ? "撤回处理中"
              : lifecycle === "unknown" || error ? "长期状态待核对" : "已长期记住"}</span>
          </div>
          <h1 aria-label={memory.title} className={styles.detailTitle} ref={heading} tabIndex={-1}><CardTitleText title={memory.title} /></h1>
        </header>
        {error && <div className={styles.notice}><p role="alert">暂时无法刷新记忆详情。</p>{retry}</div>}
        <p className={styles.content}>{memory.content}</p>
        <section className={styles.sources} data-open={reading.expanded} data-animate={motion}>
          <button aria-expanded={reading.expanded} aria-controls="memory-sources" aria-labelledby="memory-source-label"
            aria-describedby="memory-evidence-nature" className={styles.sourceTrigger}
            type="button" onClick={(event) => { setMotion(event.detail > 0 && !window.matchMedia(reduceMotion).matches); update({ expanded: !reading.expanded }); }}>
            <span id="memory-source-label">查看原话 · {memory.sourceCount} 段</span>
            <span className={styles.sourceNature} id="memory-evidence-nature">{epistemicLabel(memory.epistemicStatus)}
              {memory.epistemicCaution && memory.epistemicStatus !== "ai_inference" ? "。可查看原话核对。" : ""}</span>
            <CardIcon name="chevron" />
          </button>
          <div aria-hidden={!reading.expanded} className={styles.sourceRows} id="memory-sources" inert={!reading.expanded}>
            <div className={styles.sourceClip}>
              <ol className={styles.sourceList}>
                {memory.evidence.map((source, index) => {
                  const focus = `evidence:${source.reflectionId}:${source.sourceSegmentId}`;
                  const href = keepThinkOrigin(`${reflectionSessionPath(source.reflectionId)}?${new URLSearchParams({
                    segment: source.sourceSegmentId, fromMemory: memory.id
                  })}`, thinkOrigin);
                  return <li className={styles.sourceItem} key={`${source.reflectionId}:${source.sourceSegmentId}:${index}`}>
                    <div className={styles.sourceMeta}>
                      <span>{source.sourceOrigin === "user_reflection" ? "日常复盘" : "真实交流"}</span>
                      <time dateTime={source.recordingDate}>{dateLabel(source.recordingDate, true)}</time>
                      <span>{sourceTime(source.startSeconds)}–{sourceTime(source.endSeconds)}</span>
                    </div>
                    <blockquote><p>{source.snippet}</p></blockquote>
                    <Link className={styles.sourceLink} data-memory-focus={focus} href={href}
                      onClick={(event) => { if (plainClick(event)) update({ focus, top: window.scrollY }); }}>
                      查看录音文字 <CardIcon name="arrow" />
                    </Link>
                  </li>;
                })}
              </ol>
            </div>
          </div>
        </section>
        <footer className={styles.footer}>
          {lifecycle !== "unknown" && !error ? <button className={styles.revoke} disabled={busy}
            onClick={() => { setActionError(""); setConfirm(true); }} type="button">
            {lifecycle === "requested" ? "继续撤回" : "撤回长期使用"}
          </button> : null}
          {lifecycle !== "active" || actionError ? <button className={styles.clear} disabled={busy}
            onClick={() => void revoke(memory, false)} type="button">核对撤回状态</button> : null}
          {actionError && <p className={styles.error} role="alert">{actionError}</p>}
        </footer>
        <CardReaderConfirmation open={confirm} title="撤回这条长期记忆？" confirmLabel="确认撤回" busy={busy}
          onCancel={() => setConfirm(false)} onConfirm={() => void revoke(memory, true)}>
          <p>只停止长期使用，<span className={styles.retainedRecords}>卡片和原始复盘仍保留。</span></p>
        </CardReaderConfirmation>
      </> : loadState}
    </article>
  </main>;

  return <main data-memory-page="" className={styles.page} ref={page}>
    <header className={styles.header}>
      <div className={styles.heading}>
        <h1 ref={heading} tabIndex={-1}>长期记忆</h1>
        {data && <p className={styles.count}>{error ? "上次读取 " : ""}{data.total} 条已生效{requesting && !error ? " · 核对中" : ""}</p>}
      </div>
      <Link className={styles.cardLink} href={REFLECTION_ROUTES.cards}>进入卡片库 <CardIcon name="arrow" /></Link>
    </header>
    <section aria-label="已生效的长期记忆" aria-busy={requesting || undefined} className={`${styles.sheet} ${styles.listSheet}`} data-memory-sheet="">
      {data ? <>
        <div className={styles.toolbar}>
          <label className={styles.search}>
            <CardIcon name="search" /><span className={styles.srOnly}>搜索长期记忆</span>
            <input autoComplete="off" onChange={(event) => update({ query: event.target.value })}
              placeholder="搜索标题或正文" ref={search} type="search" value={reading.query} />
          </label>
          <label className={styles.type}>
            <span className={styles.srOnly}>按类型筛选</span>
            <select onChange={(event) => update({ type: event.target.value as Filter })} value={reading.type}>
              <option value="all">全部类型</option>
              {reading.type !== "all" && !counts.has(reading.type) && <option value={reading.type}>{types[reading.type]} · 0</option>}
              {[...counts.keys()].map((type) => type !== "all" && <option key={type} value={type}>{types[type]} · {counts.get(type)}</option>)}
            </select>
            <CardIcon name="chevron" />
          </label>
        </div>
        {hasFilter && <p className={styles.filterStatus} role="status">{filtered.length} 条匹配</p>}
        {error && <div className={styles.notice}><p role="alert">刷新失败，上次读取的记忆仍可查看。</p>{retry}</div>}
        {!data.total ? <State title="还没有长期记忆">
          <p>明确选择长期记住的内容，生效后会出现在这里。</p>
          <Link className={styles.primary} href={REFLECTION_ROUTES.home}>开始一次复盘</Link>
        </State> : filtered.length === 0 ? <State title="没有找到相符的记忆">
          <button className={styles.clear} type="button" onClick={() => { update({ query: "", type: "all" }); search.current?.focus(); }}>清除筛选</button>
        </State> : [...groups].map(([month, items]) => {
          const [year, monthNumber] = month.split("-");
          return <section aria-labelledby={`memory-month-${month}`} className={styles.month} key={month}>
            <h2 className={styles.monthHeading} id={`memory-month-${month}`}>{year} 年 {Number(monthNumber)} 月</h2>
            <ul className={styles.rows}>
              {items.map((item) => <li className={styles.row} key={item.id}>
                <Link aria-labelledby={`memory-title-${item.id}`} className={styles.rowLink} data-memory-row=""
                  data-memory-focus={item.id} href={reflectionMemoryPath(item.id)} onClick={(event) => {
                    if (!plainClick(event)) return;
                    if (event.detail > 0) pointerArrival = { account: accountId, id: item.id };
                    update({ focus: item.id, top: window.scrollY });
                  }}>
                  <div className={styles.rowMeta}>
                    <span>{types[item.memoryType]}</span>
                    <time dateTime={item.recordingDate}>来源日期 {dateLabel(item.recordingDate)}</time>
                  </div>
                  <h3 aria-label={item.title} className={styles.rowTitle} id={`memory-title-${item.id}`}><CardTitleText title={item.title} /></h3>
                  <p className={styles.excerpt}>{item.content}</p>
                  <span className={styles.rowArrow}><CardIcon name="arrow" /></span>
                </Link>
              </li>)}
            </ul>
          </section>;
        })}
      </> : loadState}
    </section>
  </main>;
}
