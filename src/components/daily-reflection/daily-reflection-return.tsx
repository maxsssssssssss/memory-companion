"use client";

import { storeDailyReading } from "@/lib/client/draft-revocation";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  type KeyboardEvent, type MouseEvent, type ReactNode, useCallback, useEffect, useId, useLayoutEffect, useRef, useState
} from "react";

import { createDailyReflectionApi, DailyReflectionApiError, type DailyReflectionApi } from "@/lib/client/daily-reflection-api";
import type {
  DailyReflectionReturnEvidence, DailyReflectionReturnItem, DailyReflectionWeeklyItem
} from "@/lib/domain/daily-reflection-return";

import { CardIcon, CardTitleText } from "./cards-a/card-look";
import { DailyReflectionAiReview } from "./daily-reflection-ai-review";
import { useReflectionApp } from "./reflection-app-shell";
import { type ReturnAiLookup, type ReturnSnapshot as Snapshot, useReturnReadingHandoff } from "./return-reading-handoff";
import { armCaptureContextIntent } from "./reflection-capture-intent";
import { REFLECTION_ROUTES, reflectionCardPath, reflectionSessionPath } from "./reflection-product";
import styles from "./daily-reflection-return.module.css";

type ReturnApi = Pick<DailyReflectionApi, "getDailyReturn" | "getWeeklyReflection">;
type Scope = "daily" | "weekly";
type Item = DailyReflectionReturnItem | DailyReflectionWeeklyItem;
type Dates = { date?: string; endDate?: string };
type Panel = { stamp: string; expanded: Record<string, boolean>; scroll: number; focus: string };
type Reading = { scope: Scope; panels: Partial<Record<string, Panel>>; fromSource: boolean; ensuring: string[] };

const ruleLabels = {
  open_loop: "仍值得继续", reflection_prompt: "现在是否有变化", resurfaced_memory: "与过去相连",
  repeated_theme: "反复出现的主题", changed_decision: "发生变化的决定", open_commitment: "仍在继续的承诺",
  emerging_idea: "正在形成的想法"
};
const titles = { daily: "今日回顾", weekly: "近七天回顾" } as const;
const tabs = { daily: "今天", weekly: "近七天" } as const;
const apiDefault = createDailyReflectionApi();
const reduceMotion = "(prefers-reduced-motion: reduce)";
const returnEntryMark = "dailyBriefReturnOpened";
const emptyReading: Reading = { scope: "daily", panels: {}, fromSource: false, ensuring: [] };

function restore(key: string): Reading {
  try {
    const item = JSON.parse(sessionStorage.getItem(key) ?? "null") as Reading | null;
    if (!item || !["daily", "weekly"].includes(item.scope) || !Array.isArray(item.ensuring)) return emptyReading;
    return item;
  } catch { return emptyReading; }
}

function persist(key: string, reading: Reading) {
  try { storeDailyReading(key, JSON.stringify(reading)); } catch { /* Reading remains available. */ }
}

function formatDate(value: string, full = false) {
  const [year, month, day] = value.split("-");
  return `${full ? year + " 年 " : ""}${Number(month)} 月 ${Number(day)} 日`;
}

function timestamp(seconds: number) {
  const value = Math.floor(seconds);
  const parts = [Math.floor(value / 3600), Math.floor(value / 60) % 60, value % 60];
  if (!parts[0]) parts.shift();
  return parts.map((part, index) => index ? String(part).padStart(2, "0") : part).join(":");
}

function handoffQuery(values: Record<string, string>, dates: Dates) {
  const query = new URLSearchParams(values);
  if (dates.date) query.set("date", dates.date);
  if (dates.endDate) query.set("endDate", dates.endDate);
  return query;
}

function evidenceHref(source: DailyReflectionReturnEvidence, scope: Scope, dates: Dates) {
  const query = handoffQuery({ segment: source.sourceSegmentId, fromReturn: scope }, dates);
  return `${reflectionSessionPath(source.reflectionId)}?${query}`;
}

function ruleGroups(snapshot: Snapshot): Item[][] {
  const collections = snapshot.scope === "daily"
    ? [snapshot.data.openLoops, snapshot.data.reflectionPrompts, snapshot.data.resurfacedMemories]
    : [snapshot.data.repeatedThemes, snapshot.data.changedDecisions, snapshot.data.openCommitments, snapshot.data.emergingIdeas];
  return collections.map((collection) => collection.filter((item) => item.sourceCardIds.length > 0
    && item.evidence.length > 0 && item.evidenceIds.length > 0
    && item.epistemicStatuses.every((status) => status === "explicit_user_statement" || status === "reported_event")));
}

function EntryMenu({ title, focusKey, children }: { title: string; focusKey: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [above, setAbove] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open]);

  return <div className={styles.menu} ref={root}
    onBlur={(event) => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}
    onKeyDown={(event) => {
      if (open && event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus({ preventScroll: true });
      }
    }}>
    <button className={styles.more} ref={trigger} type="button" data-return-focus={focusKey}
      aria-label={`更多操作 · ${title}`} aria-controls={panelId} aria-expanded={open}
      onClick={() => {
        if (!open && trigger.current && panel.current) {
          const bounds = trigger.current.getBoundingClientRect();
          const height = panel.current.offsetHeight + 8;
          const shell = trigger.current.closest("[data-reflection-surface]");
          const bottomInset = shell ? parseFloat(getComputedStyle(shell).paddingBottom) || 0 : 0;
          setAbove(window.innerHeight - bottomInset - bounds.bottom < height && bounds.top >= height);
        }
        setOpen(!open);
      }}><CardIcon name="more" /></button>
    <div className={styles.menuPanel} id={panelId} ref={panel} data-above={above}
      data-open={open} role="group" aria-label={`${title}的更多操作`} aria-hidden={!open} inert={!open}
      onClick={(event) => { if ((event.target as Element).closest("a[href]")) setOpen(false); }}>
      {children}
    </div>
  </div>;
}

function Entry({ item, accountId, expanded, pointerToggle, onOpen, scope, scopeDate, dates: requestedDates, onLeave }: {
  item: Item; accountId: string; scope: Scope; scopeDate: string; dates: Dates; expanded: boolean; pointerToggle: boolean;
  onOpen(id: string, open: boolean, pointer: boolean): void;
  onLeave(id: string, event: MouseEvent<HTMLAnchorElement>): void;
}) {
  const id = `rules:${item.id}`;
  const dates = [...new Set("dates" in item ? item.dates : item.evidence.map((source) => source.recordingDate))].sort();
  const date = dates.length <= 1 ? formatDate(dates[0]!) : `${formatDate(dates[0]!)}—${formatDate(dates.at(-1)!)}`;
  const category = item.type === "reflection_prompt" && !item.relatedRecord ? "回看提问"
    : item.type === "emerging_idea" ? "工作卡记录"
    : item.type === "repeated_theme" || item.type === "changed_decision" ? "规则归纳"
    : "长期记忆";
  // Only the service's fixed prompt supplies a separate, source-backed record.
  const record = item.type === "reflection_prompt" ? item.relatedRecord ?? item : item;
  return <li className={styles.entry} data-return-item="">
    <div className={styles.entryHead}>
      <h5 aria-label={record.title} className={styles.entryTitle}><CardTitleText title={record.title} /></h5>
      <span className={styles.sourceDates}>来源日期 {date}</span>
    </div>
    <p className={styles.entryBody}>{record.body}</p>
    <div className={styles.sources} data-open={expanded} data-animate={pointerToggle}>
      <div className={styles.actions}>
        <button className={styles.sourceTrigger} aria-controls={`return-source-${item.id}`} aria-expanded={expanded}
          data-return-focus={id} type="button" onClick={() => onOpen(id, !expanded, true)}>
          查看来源 · {item.evidence.length} 段 <CardIcon name="chevron" />
        </button>
        <div className={styles.entryTools}>
          <Link className={styles.thinkAction} data-return-focus={`${id}:think`}
            href={`${REFLECTION_ROUTES.think}?${handoffQuery({ returnEntry: item.id, returnScope: scope, returnDate: scopeDate }, requestedDates)}`}
            onClick={(event) => onLeave(`${id}:think`, event)}>一起想 <CardIcon name="arrow" /></Link>
          <EntryMenu title={record.title} focusKey={`${id}:more`}>
            <Link href="/reflection?capture=continue" prefetch={false} onClick={(event) => {
              onLeave(`${id}:more`, event);
              armCaptureContextIntent(accountId, `${item.title}：${item.body}`);
            }}>继续记录</Link>
            {item.sourceCardIds.length === 1 && <Link prefetch={false}
              href={`${reflectionCardPath(item.sourceCardIds[0]!)}?${handoffQuery({ fromReturn: scope }, requestedDates)}`}
              onClick={(event) => onLeave(`${id}:more`, event)}>打开原卡片</Link>}
          </EntryMenu>
        </div>
      </div>
      <div id={`return-source-${item.id}`} className={styles.sourceRows} aria-hidden={!expanded} inert={!expanded}>
        <div className={styles.sourceClip}>
          <p className={styles.evidenceKind}>{category}</p>
          <ol className={styles.sourceList}>
            {item.evidence.map((source) => {
              const focus = `${id}:${source.cardId}:${source.sourceSegmentId}`;
              return <li className={styles.sourceItem} key={focus}>
                <div className={styles.sourceMeta}>
                  <span>{source.sourceOrigin === "user_reflection" ? "日常复盘" : "真实交流"}</span>
                  <time dateTime={source.recordingDate}>{formatDate(source.recordingDate, true)}</time>
                  <span>{timestamp(source.startSeconds)}–{timestamp(source.endSeconds)}</span>
                </div>
                <blockquote className={styles.sourceQuote}>{source.snippet}</blockquote>
                <Link className={styles.sourceLink} data-return-focus={focus} href={evidenceHref(source, scope, requestedDates)}
                  onClick={(event) => onLeave(focus, event)}>
                  查看录音文字 <CardIcon name="arrow" />
                </Link>
              </li>;
            })}
          </ol>
        </div>
      </div>
    </div>
  </li>;
}

export function AuthenticatedDailyReflectionReturn({ initialScope }: { initialScope?: Scope }) {
  const { session, handleApiError } = useReflectionApp();
  const query = useSearchParams();
  const urlScope = query?.get("scope");
  if (session.auth.status !== "authenticated") return null;
  return <DailyReflectionReturn accountId={session.auth.user.id} key={session.auth.user.id}
    initialScope={urlScope === "daily" || urlScope === "weekly" ? urlScope : initialScope}
    sourceUnavailable={Boolean(session.sourceReadFailure)}
    date={query?.get("date") ?? undefined} endDate={query?.get("endDate") ?? undefined} onAuthError={handleApiError} />;
}

export function DailyReflectionReturn({ api = apiDefault, accountId = "local", initialScope, date, endDate, sourceUnavailable, onAuthError }: Dates & {
  sourceUnavailable?: boolean;
  api?: ReturnApi; accountId?: string; initialScope?: Scope; onAuthError?(cause: unknown): boolean;
}) {
  const storageKey = `daily-brief.reflection.return-reading.v1:${encodeURIComponent(accountId)}`;
  const handoff = useReturnReadingHandoff();
  const aiLookup = useRef<ReturnAiLookup | undefined>(undefined);
  const [scope, setScope] = useState<Scope>(initialScope ?? "daily");
  const [mounted, setMounted] = useState(false);
  const [snapshots, setSnapshots] = useState<Partial<Record<Scope, Snapshot & { requestedDate?: string }>>>({});
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<string>();
  const [retry, setRetry] = useState(0);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [pointerSection, setPointerSection] = useState("");
  const [animateTabs, setAnimateTabs] = useState(false);
  const [fromSource, setFromSource] = useState(false);
  const reading = useRef<Reading>(emptyReading);
  const arrival = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const page = useRef<HTMLElement>(null);
  const panelHeading = useRef<HTMLHeadingElement>(null);
  const rangeBody = useRef<HTMLDivElement>(null);
  const revealOnRead = useRef<Scope | null>(null);
  const attempted = useRef(new Set<string>());
  const restored = useRef("");
  const activePanel = useRef("");
  const retryOpener = useRef<HTMLButtonElement | null>(null);
  const requestedDate = scope === "daily" ? date : endDate;
  // Keep the existing per-scope slots for undated links and the legacy read log.
  // A link to a particular day has its own reading position.
  const requestKey = requestedDate ? `${scope}:${requestedDate}` : scope;

  const selectScope = useCallback((next: Scope, historyRestore = false) => {
    const previous = reading.current;
    if (previous.scope === next) return;
    const leavingKey = activePanel.current;
    const leaving = previous.panels[leavingKey];
    reading.current = { ...previous, scope: next, fromSource: false,
      panels: leaving ? { ...previous.panels, [leavingKey]: { ...leaving, scroll: window.scrollY } } : previous.panels };
    persist(storageKey, reading.current);
    restored.current = "";
    activePanel.current = "";
    retryOpener.current = null;
    revealOnRead.current = null;
    setAnimateTabs(false);
    setFromSource(historyRestore);
    setLoading(true);
    setExpanded({});
    setScope(next);
  }, [storageKey]);

  useLayoutEffect(() => {
    const saved = restore(storageKey);
    const nextScope = initialScope ?? saved.scope;
    const requested = nextScope === "daily" ? date : endDate;
    const key = requested ? `${nextScope}:${requested}` : nextScope;
    const previous = handoff?.current;
    if (!sourceUnavailable && saved.fromSource && previous?.accountId === accountId && previous.requestKey === key) {
      setSnapshots({ [nextScope]: { ...previous.snapshot, requestedDate: requested } });
      aiLookup.current = previous.ai;
    }
    if (handoff) handoff.current = null;
    reading.current = { ...saved, scope: nextScope };
    saved.ensuring.forEach((key) => attempted.current.add(key));
    setScope(nextScope);
    // A soft traversal keeps the document's original navigation timing.
    // Mark only this history entry so a fresh link can still animate.
    const visitedEntry = window.history.state?.[returnEntryMark] === true;
    setFromSource(saved.fromSource || visitedEntry);
    const url = new URL(window.location.href);
    // Give bare entries their resolved scope as well, so Back can restore them
    // independently of the last scope stored by another history entry.
    if (!url.searchParams.has("scope")) {
      url.searchParams.set("scope", nextScope);
      window.history.replaceState(window.history.state, "", url);
    }
    arrival.current = !visitedEntry && !saved.fromSource;
    setMounted(true);
  }, [storageKey]); // The explicit scope below also follows client-side navigation.

  useLayoutEffect(() => {
    if (initialScope) selectScope(initialScope, true);
  }, [initialScope, selectScope]);

  useEffect(() => {
    if (!mounted) return;
    if (!window.history.state?.[returnEntryMark]) {
      window.history.replaceState({ ...window.history.state, [returnEntryMark]: true }, "");
    }
    if (!arrival.current) return;
    arrival.current = false;
    const preference = window.matchMedia(reduceMotion);
    if (preference.matches || document.hidden) return;
    const animation = heading.current?.animate?.(
      [{ opacity: .82, transform: "translateY(5px)" }, { opacity: 1, transform: "translateY(0)" }],
      { duration: 215, easing: "cubic-bezier(.23,1,.32,1)" }
    );
    function stop() { if (preference.matches || document.hidden) animation?.cancel(); }
    preference.addEventListener("change", stop);
    document.addEventListener("visibilitychange", stop);
    return () => {
      animation?.cancel();
      preference.removeEventListener("change", stop);
      document.removeEventListener("visibilitychange", stop);
    };
  }, [mounted]);

  useEffect(() => {
    if (!mounted) return;
    let controller: AbortController;
    function refresh() {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      setLoading(true);
      const read: Promise<Snapshot> = scope === "daily"
        ? api.getDailyReturn(requestedDate ? { date: requestedDate } : {}, signal).then((data) => ({ scope, data }))
        : api.getWeeklyReflection(requestedDate ? { endDate: requestedDate } : {}, signal).then((data) => ({ scope, data }));
      void read.then((result) => {
        if (signal.aborted) return;
        setSnapshots((previous) => ({ ...previous, [scope]: { ...result, requestedDate } }));
        setFailure(undefined);
      }).catch((cause: unknown) => {
        if (signal.aborted) return;
        if (cause instanceof DailyReflectionApiError && [401, 403, 404, 410].includes(cause.status)) {
          setSnapshots({});
          aiLookup.current = undefined;
          if (handoff) handoff.current = null;
        }
        if (!onAuthError?.(cause)) setFailure(requestKey);
      }).finally(() => { if (!signal.aborted) setLoading(false); });
    }
    function visibility() {
      if (document.hidden) {
        revealOnRead.current = null;
        setFromSource(true);
        controller.abort();
      }
      else {
        // A withdrawal in another tab can also invalidate the inactive projection.
        setSnapshots(previous => ({ [scope]: previous[scope] }));
        refresh();
      }
    }
    refresh();
    document.addEventListener("visibilitychange", visibility);
    return () => { controller.abort(); document.removeEventListener("visibilitychange", visibility); };
  }, [api, handoff, mounted, onAuthError, requestedDate, requestKey, retry, scope]);

  const cached = snapshots[scope];
  const current = cached?.requestedDate === requestedDate ? cached : undefined;
  const stamp = current?.scope === "daily" ? current.data.referenceDate : current?.data.endDate;
  const panelKey = stamp ? `${scope}:${stamp}` : "";
  const failed = failure === requestKey;
  const groups = current ? ruleGroups(current) : [];
  const count = groups.reduce((total, items) => total + items.length, 0);

  useLayoutEffect(() => {
    if (!current || loading || failed || revealOnRead.current !== scope) return;
    revealOnRead.current = null;
    const preference = window.matchMedia(reduceMotion);
    if (document.hidden || preference.matches) return;
    const animation = rangeBody.current?.animate?.([{ opacity: .72 }, { opacity: 1 }], {
      duration: 160, easing: "cubic-bezier(.23,1,.32,1)"
    });
    function stop() { if (preference.matches || document.hidden) animation?.cancel(); }
    preference.addEventListener("change", stop);
    document.addEventListener("visibilitychange", stop);
    return () => {
      animation?.cancel();
      preference.removeEventListener("change", stop);
      document.removeEventListener("visibilitychange", stop);
    };
  }, [current, failed, loading, scope]);

  useLayoutEffect(() => {
    if (!stamp || (restored.current === panelKey && activePanel.current === requestKey)) return;
    restored.current = panelKey;
    activePanel.current = requestKey;
    const saved = reading.current.panels[requestKey] ?? reading.current.panels[scope];
    const samePeriod = saved?.stamp === stamp;
    const open = samePeriod ? saved.expanded : {};
    setExpanded(open);
    setPointerSection("");
    reading.current = {
      ...reading.current,
      scope,
      fromSource: false,
      panels: { ...reading.current.panels, [requestKey]: samePeriod ? saved : { stamp, expanded: open, focus: "", scroll: 0 } }
    };
    persist(storageKey, reading.current);
    if (!samePeriod) return;
    let observer: MutationObserver | undefined;
    const stop = () => observer?.disconnect();
    const target = () => [...(page.current?.querySelectorAll<HTMLElement>("[data-return-focus]") ?? [])]
      .find((element) => element.dataset.returnFocus === saved.focus && !element.closest("[inert]"));
    const restoreFocus = (element?: HTMLElement) => {
      window.scrollTo({ top: saved.scroll, behavior: "instant" });
      element?.focus({ preventScroll: true });
      if (!saved.focus) return;
      const panel = reading.current.panels[requestKey];
      if (panel?.focus === saved.focus) {
        reading.current = { ...reading.current, panels: { ...reading.current.panels, [requestKey]: { ...panel, focus: "" } } };
        persist(storageKey, reading.current);
      }
    };
    const frame = requestAnimationFrame(() => {
      const opener = target();
      restoreFocus(opener);
      if (!opener && saved.focus.startsWith("ai:") && page.current) {
        observer = new MutationObserver(() => {
          const found = target();
          if (found) { stop(); restoreFocus(found); }
        });
        observer.observe(page.current, { childList: true, subtree: true, attributes: true, attributeFilter: ["inert"] });
      } else if (!opener && saved.focus) {
        (panelHeading.current ?? heading.current)?.focus({ preventScroll: true });
      }
    });
    document.addEventListener("pointerdown", stop);
    document.addEventListener("keydown", stop);
    return () => {
      cancelAnimationFrame(frame);
      stop();
      document.removeEventListener("pointerdown", stop);
      document.removeEventListener("keydown", stop);
    };
  }, [panelKey, requestKey, scope, stamp, storageKey]);

  useEffect(() => {
    if (!stamp) return;
    let timer: number | undefined;
    function saveScroll() {
      const panel = reading.current.panels[requestKey];
      if (!panel || panel.stamp !== stamp || reading.current.fromSource || activePanel.current !== requestKey) return;
      reading.current = { ...reading.current, panels: { ...reading.current.panels, [requestKey]: { ...panel, scroll: window.scrollY } } };
      persist(storageKey, reading.current);
    }
    function onScroll() { window.clearTimeout(timer); timer = window.setTimeout(saveScroll, 120); }
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pagehide", saveScroll);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("pagehide", saveScroll);
    };
  }, [requestKey, stamp, storageKey]);

  useLayoutEffect(() => {
    if (loading || !retryOpener.current) return;
    const opener = retryOpener.current;
    retryOpener.current = null;
    if (!failed && (document.activeElement === opener || document.activeElement === document.body))
      panelHeading.current?.focus({ preventScroll: true });
  }, [failed, loading]);

  function changeScope(next: Scope, pointer = false) {
    if (next === scope) return;
    const url = new URL(window.location.href);
    url.searchParams.set("scope", next);
    window.history.pushState({ [returnEntryMark]: true }, "", url);
    selectScope(next);
    if (pointer && !window.matchMedia(reduceMotion).matches) {
      setAnimateTabs(true);
      revealOnRead.current = next;
    }
  }

  function navigateTabs(event: KeyboardEvent<HTMLButtonElement>) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "Home" ? "daily" : event.key === "End" ? "weekly" : scope === "daily" ? "weekly" : "daily";
    changeScope(next);
    document.getElementById(`return-tab-${next}`)?.focus();
  }

  function changeDisclosure(id: string, open: boolean, pointer = false) {
    const panel = reading.current.panels[requestKey];
    if (!panel || panel.stamp !== stamp) return;
    const next = { ...panel.expanded, [id]: open };
    setPointerSection(pointer && !window.matchMedia(reduceMotion).matches ? id : "");
    setExpanded(next);
    reading.current = { ...reading.current, panels: { ...reading.current.panels, [requestKey]: { ...panel, expanded: next } } };
    persist(storageKey, reading.current);
  }

  function sourceDeparture(focus: string, event: MouseEvent<HTMLAnchorElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const panel = reading.current.panels[requestKey];
    if (!panel || panel.stamp !== stamp) return;
    const destination = event.currentTarget.pathname;
    if (handoff) handoff.current = current && !failed && !loading && destination !== REFLECTION_ROUTES.home ? {
      accountId, requestKey, destination, snapshot: current, ai: aiLookup.current?.key === panelKey ? aiLookup.current : undefined
    } : null;
    reading.current = {
      ...reading.current, fromSource: true,
      panels: { ...reading.current.panels, [requestKey]: { ...panel, focus, scroll: window.scrollY } }
    };
    persist(storageKey, reading.current);
  }

  const rules = current && count ? <section className={styles.outline} aria-labelledby="return-rules-title">
    {groups.filter((items) => items.length > 0).map((items, index) => {
      const type = items[0]!.type;
      return <section key={type} className={styles.chapter} aria-labelledby={`return-chapter-${type}`}>
        <header className={styles.chapterHeader}>
          {index === 0 && <h3 className={styles.rulesTitle} id="return-rules-title">规则速览</h3>}
          <h4 className={styles.chapterHeading} id={`return-chapter-${type}`}>{ruleLabels[type]}</h4>
        </header>
        <ol className={styles.entries}>
          {items.map((item) => <Entry accountId={accountId} item={item} key={item.id} scope={scope} dates={{ date, endDate }} scopeDate={current.scope === "daily" ? current.data.referenceDate : current.data.endDate}
            expanded={Boolean(expanded[`rules:${item.id}`])} pointerToggle={pointerSection === `rules:${item.id}`}
            onOpen={changeDisclosure} onLeave={sourceDeparture} />)}
        </ol>
      </section>;
    })}
  </section> : <div className={styles.state}>
    <h3>{scope === "daily" ? "今天暂无回看内容" : "这段时间暂无回看线索"}</h3>
    {scope === "daily" && <p>有适合回看的长期内容时，会在这里出现。</p>}
    <Link className={styles.textAction} href={REFLECTION_ROUTES.home}>返回今天 <CardIcon name="arrow" /></Link>
  </div>;

  return <main className={styles.page} ref={page} data-return-page="">
    <header className={styles.header}>
      <h1 className={styles.heading} ref={heading} tabIndex={-1}>回看</h1>
      <div className={styles.tabs} role="tablist" aria-label="回看时间范围" data-scope={scope} data-animate={animateTabs}>
        {(["daily", "weekly"] as const).map((item) => <button key={item} aria-controls={`${item}-return-panel`}
          className={styles.tab} aria-selected={scope === item} id={`return-tab-${item}`} role="tab" tabIndex={scope === item ? 0 : -1}
          type="button" onClick={(event) => changeScope(item, event.detail > 0)} onKeyDown={navigateTabs}>{tabs[item]}</button>)}
      </div>
      <div className={styles.period}>
          <h2 tabIndex={-1} ref={panelHeading} data-return-period="">
            {current?.scope === "daily" ? <><span className={styles.srOnly}>回看日期</span> <time dateTime={current.data.referenceDate}>{formatDate(current.data.referenceDate, true)}</time></>
              : current?.scope === "weekly" ? <><span className={styles.srOnly}>覆盖日期</span> <time dateTime={current.data.startDate}>{formatDate(current.data.startDate, true)}</time>
                <span aria-hidden="true"> — </span><span className={styles.srOnly}>至</span>
                <time dateTime={current.data.endDate}>{formatDate(current.data.endDate, current.data.endDate.slice(0, 4) !== current.data.startDate.slice(0, 4))}</time></>
              : "等待确认日期"}
          </h2>
      </div>
    </header>
    <section className={styles.sheet} data-return-sheet="" role="tabpanel" aria-labelledby={`return-tab-${scope}`} id={`${scope}-return-panel`}>
      <div className={styles.reading}>
        {current && loading && !failed && <span className={styles.scopeRefreshing} role="status">正在读取{titles[scope]}</span>}
        {failed && <div className={current ? styles.readNotice : styles.state} role={loading ? "status" : "alert"}>
          <h3>{loading ? `正在重新读取${titles[scope]}` : `暂时读不到${titles[scope]}`}</h3>
          {current && <p>以下是上次成功读取的同一范围，请按最新来源状态核对。</p>}
          <button className={styles.textAction} aria-disabled={loading || undefined} type="button" onClick={(event) => {
            if (loading) return;
            retryOpener.current = event.currentTarget;
            setLoading(true);
            setRetry((value) => value + 1);
          }}>{loading ? "正在重新读取" : "重新读取"}</button>
        </div>}
        {loading && !failed && !current && <div className={styles.state} role="status"><h3>{`正在读取${titles[scope]}`}</h3></div>}
        {current && stamp && <div ref={rangeBody} data-return-range-body=""><DailyReflectionAiReview key={panelKey} hasRuleContent={count > 0} referenceDate={stamp} scope={scope}
          rules={rules} quickViewOpen={false} allowAutomaticEnsure={!fromSource && !failed && !loading} ensuredKeys={attempted.current}
          resumedLookup={aiLookup.current} onLookup={value => { aiLookup.current = value; }}
          openSections={expanded} onOpenSection={changeDisclosure}
          onEnsureAttempt={(key) => {
            if (reading.current.ensuring.includes(key)) return;
            reading.current = { ...reading.current, ensuring: [...reading.current.ensuring, key].slice(-16) };
            persist(storageKey, reading.current);
          }}
          onEnsureVerified={(key) => {
            reading.current = { ...reading.current, ensuring: reading.current.ensuring.filter((value) => value !== key) };
            persist(storageKey, reading.current);
          }}
          sourceLink={(source) => evidenceHref(source, scope, { date, endDate })} onSourceOpen={sourceDeparture} /></div>}
      </div>
    </section>
    <div hidden role="tabpanel" id={`${scope === "daily" ? "weekly" : "daily"}-return-panel`} />
  </main>;
}
