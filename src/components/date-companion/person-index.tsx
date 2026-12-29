"use client";

import Link from "next/link";
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import type { DateCompanionSessionValue } from "@/lib/client/date-companion-session";
import { useIndexPaper } from "./person-index-motion";
import { turnPoint } from "./person-turn-point";
import { nameParts } from "./person-folio";
import { FineArrow, IndexLetter, type LetterActions } from "./person-index-letter";
import { categories, dotted, filterNames, indexRows, type Filter, type IndexContent, type IndexRow } from "./person-index-model";
import type { IndexListPoint, IndexPoint } from "./person-book-navigation";
import "./person-index.css";

type Props = LetterActions & {
  data: IndexContent;
  name: string;
  suffix?: string;
  sectionHref: string;
  manage: string;
  filter: Filter;
  query: string;
  session: DateCompanionSessionValue;
  complete: boolean;
  scope: string;
  arrival?: () => IndexPoint | undefined;
  sourceItem?: string;
  status: ReactNode;
};

// Keep the complete name in the return link and measure it in the actual book face.
// The visible short form must not split a combined glyph or leave a loose separator.
function IndexName({ name }: { name: string }) {
  const label = useRef<HTMLSpanElement>(null);
  const [short, setShort] = useState("");
  useLayoutEffect(() => {
    const node = label.current!;
    const measure = () => {
      const width = node.clientWidth;
      if (!width || node.scrollWidth <= width || typeof Intl.Segmenter === "undefined") {
        setShort("");
        return;
      }
      const letters = Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(name), g => g.segment);
      const style = getComputedStyle(node);
      const pen = document.createElement("canvas").getContext("2d");
      if (!pen) return;
      pen.font = style.fontWeight + " " + style.fontSize + " " + style.fontFamily;
      // Prefer a complete short Latin alias when there is room, even on a narrow strip.
      const alias = name.match(/(?:^|[^a-zA-Z])([a-zA-Z]{2,12})$/u)?.[1];
      const keep = alias && pen.measureText(letters[0] + "…" + alias).width <= width ? alias.length : 1;
      for (let n = letters.length - 1; n > keep; n--) {
        const tail = Math.max(keep, Math.round(n * .42));
        const start = letters.slice(0, n - tail).join("").replace(/[\s·・•…]+$/u, "");
        const end = letters.slice(-tail).join("").replace(/^[\s·・•…]+/u, "");
        const text = start + "…" + end;
        if (start && end && pen.measureText(text).width <= width) {
          setShort(text);
          return;
        }
      }
      setShort("");
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(node);
    document.fonts?.addEventListener("loadingdone", measure);
    return () => { observer?.disconnect(); document.fonts?.removeEventListener("loadingdone", measure); };
  }, [name]);
  return <span ref={label} className="ix-name" aria-hidden="true">
    <span style={short ? { visibility: "hidden" } : undefined}>{nameParts(name)}</span>
    {short && <span className="ix-short">{short}</span>}
  </span>;
}

function markEdges(strip: HTMLElement) {
  strip.toggleAttribute("data-before", strip.scrollLeft > 1);
  strip.toggleAttribute("data-after", strip.scrollWidth - strip.clientWidth - strip.scrollLeft > 1);
}

function revealFilter(button: HTMLElement) {
  const strip = button.parentElement!;
  const start = button.getBoundingClientRect().left - strip.getBoundingClientRect().left;
  const end = start + button.offsetWidth;
  const pad = parseFloat(getComputedStyle(strip).scrollPaddingLeft) || 0;
  if (start < pad) strip.scrollLeft += start - pad;
  else if (end > strip.clientWidth - pad) strip.scrollLeft += end - strip.clientWidth + pad;
  markEdges(strip);
}

function searchFailureText(message: string) {
  const detail = message.trim();
  return detail !== "搜索没有完成" && /[\u3400-\u9fff]/.test(detail) && !/Failed to fetch|NetworkError|Load failed|Network request failed|fetch failed/i.test(detail)
    ? "本次检索未完成。" + detail
    : "关系材料检索未完成。";
}

function changeQuery(params: { q?: string; filter?: string }) {
  const url = new URL(location.href);
  for (const [key, value] of Object.entries(params)) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  history.replaceState(null, "", url.pathname + url.search + url.hash);
}

const compactQuery = "(max-width: 920px), (max-height: 540px)";
function subscribe(callback: () => void) {
  const mq = matchMedia(compactQuery);
  mq.addEventListener("change", callback);
  return () => mq.removeEventListener("change", callback);
}
function isCompact() { return matchMedia(compactQuery).matches; }
const server = () => false;

function IndexSearch({ query, current, busy, error }: {
  query: string; current: boolean; busy: boolean; error: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [date, setDate] = useState(false);
  const control = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const actualDate = /^\d{4}-\d{2}-\d{2}$/.test(query) ? query : "";
  useLayoutEffect(() => {
    if (!date) return;
    const blur = (e: Event) => { if (!control.current?.contains(e.target as Node)) setDate(false); };
    document.addEventListener("pointerdown", blur);
    document.addEventListener("focusin", blur);
    control.current?.querySelector("input")?.focus();
    return () => {
      document.removeEventListener("pointerdown", blur);
      document.removeEventListener("focusin", blur);
    };
  }, [date]);
  function choose(value: string) {
    changeQuery({ q: value });
    setDate(false);
    toggle.current?.focus();
  }
  return <div className="ix-tools">
    <div className="ix-find">
      <input ref={search} type="search" id="person-history-search" aria-label="筛选已读经历" aria-description="搜索经历，输入关键词或日期" placeholder="关键词或日期"
        value={draft ?? query} onCompositionStart={e => setDraft(e.currentTarget.value)}
        onCompositionEnd={e => { setDraft(null); changeQuery({ q: e.currentTarget.value }); }}
        onChange={e => draft === null ? changeQuery({ q: e.target.value }) : setDraft(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter" && (draft !== null || e.nativeEvent.isComposing)) e.preventDefault(); }} />
      <label htmlFor="person-history-search">搜索经历</label>
      <button type={current ? "submit" : "button"} data-search-submit=""
        aria-label={current ? error ? "重试检索" : "检索关系材料" : "搜索经历"}
        title={current ? "检索关系材料" : "筛选已读经历"}
        aria-disabled={current && (!query.trim() || busy)} aria-busy={busy}
        onClick={e => { if (!current || !query.trim() || draft !== null) { e.preventDefault(); search.current?.focus(); } }}>
        <svg aria-hidden="true" viewBox="0 0 28 28"><circle cx="12" cy="12" r="9"/><path d="M19 19l7 7"/></svg>
      </button>
      {(query || draft) && <button type="button" aria-label="清除搜索" onClick={() => {
        setDraft(null); changeQuery({ q: "" }); search.current?.focus();
      }}>×</button>}
    </div>
    <div ref={control} className="ix-date" onKeyDown={e => {
      if (e.key === "Escape" && date) { e.preventDefault(); setDate(false); toggle.current?.focus(); }
    }}>
      <button type="button" ref={toggle} aria-expanded={date} onClick={() => setDate(!date)}>
        <svg aria-hidden="true" viewBox="0 0 28 28"><rect x="3" y="5" width="22" height="20" rx="2" />
          <path d="M3 11H25M9 2V8M19 2V8M9 16H10M9 20H10M15 16H16"/></svg>
        按日期 <svg aria-hidden="true" viewBox="0 0 14 8"><path d="M1 1l6 6 6-6"/></svg>
      </button>
      {date && <div className="ix-date-picker">
        <label>搜索日期<input type="date" defaultValue={actualDate} onKeyDown={e => {
          if (e.key === "Enter") { e.preventDefault(); choose(e.currentTarget.value); }
        }} /></label>
        <button type="button" onClick={() => choose("")}>清除</button>
        <button type="button" onClick={() => choose(control.current?.querySelector("input")?.value || "")}>应用日期</button>
      </div>}
    </div>
  </div>;
}

function highlight(row: IndexRow, query: string) {
  const text = preview(row);
  const word = query.trim();
  if (!word) return text;
  const index = text.indexOf(word);
  if (index < 0) return text;
  return <>{text.slice(0, index)}<mark>{word}</mark>{text.slice(index + word.length)}</>;
}

function preview(row: IndexRow) {
  if (!row.material?.verbatim) return row.text;
  const first = row.text.match(/^[^。！？\n]+[。！？]/u)?.[0];
  return "“" + (first || row.text) + "”";
}

export function PersonIndex({ data, name, suffix, sectionHref, manage, filter, query, session, complete, scope,
  arrival, sourceItem, status, ...actions }: Props) {
  const compact = useSyncExternalStore(subscribe, isCompact, server);
  const label = suffix ? name + " · " + suffix : name;
  const initial = useRef<IndexPoint | null | undefined>(undefined);
  if (initial.current === undefined) initial.current = arrival?.() ?? null;
  const [choice, choose] = useState<string | undefined>(initial.current?.item);
  const [detail, setDetail] = useState(() => turnPoint()?.detail ?? !!initial.current);
  const [failed, setFailed] = useState<{ id: string; message: string; target: "open" | "done" } | null>(null);
  const savingId = useRef<string | null>(null);
  const [saving, setSaving] = useState(false);
  const keyboardTrigger = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (saving) return;
    // Native disabled buttons lose focus. Only reclaim it on the same mounted
    // promise, never from a control the user has moved to while waiting.
    const button = keyboardTrigger.current;
    keyboardTrigger.current = null;
    if (button?.isConnected && document.activeElement === document.body) button.focus({ preventScroll: true });
  }, [saving]);
  const rail = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLElement>(null);
  // On touch the browser hit-tests the eventual click *after* pointerup.
  // Keep the same status row until that target has been chosen. A cancelled
  // gesture has no click, so release on cancel, outside release or abandonment.
  const [press, setPress] = useState<{ button: HTMLButtonElement; id: number; notice: ReactNode } | null>(null);
  useLayoutEffect(() => {
    if (!press) return;
    const release = () => setPress(null);
    const end = (event: PointerEvent) => {
      if (event.pointerId !== press.id) return;
      if (event.type === "pointercancel" || !event.composedPath().includes(press.button)
        || !press.button.contains(document.elementFromPoint(event.clientX, event.clientY))) release();
    };
    const listeners = new AbortController();
    const options = { capture: true, signal: listeners.signal };
    window.addEventListener("pointerup", end, options);
    window.addEventListener("pointercancel", end, options);
    for (const name of ["click", "pointerdown", "keydown", "pagehide"]) window.addEventListener(name, release, options);
    // A descendant losing focus at touchend is not a window blur.
    window.addEventListener("blur", release, { signal: listeners.signal });
    return () => listeners.abort();
  }, [press]);
  const listPoint = useRef<IndexListPoint | null>(null);
  const localTurn = useRef<IndexListPoint | null>(initial.current?.list ?? null);
  const [more, setMore] = useState(false);
  const filters = useRef<HTMLDivElement>(null);
  const options: Filter[] = data.isCurrent ? ["all", "meeting", "recent", "shared", "promise", "archive"] : ["all", "archive"];
  if (data.isCurrent && data.materials.some(m => m.kind === "suggestion")) options.push("suggestion");
  const selected = options.includes(filter) ? filter : "all";
  const search = session.searchState;
  const live = data.isCurrent && search.status !== "idle" && search.query === query.trim() ? search : null;
  const busy = live?.status === "loading";
  const ids = useMemo(() => new Set(live?.status === "ready" ? live.results.map(r => r.id) : []), [live]);
  const { entries, matched } = useMemo(() => indexRows(data, query, ids), [data, query, ids]);
  const rows = selected === "all" ? matched : matched.filter(r => r.kind === selected);
  const matchCount = data.materials.filter(m => ids.has(m.promise?.originatingRecapItemId ?? m.id)).length;
  const message = live?.status === "error" ? searchFailureText(live.message)
    : busy ? "正在检索关系材料…" : live?.status === "ready" ? "关系材料匹配 " + matchCount + " 条，已合并到下方结果。" : "";
  const selection = (sourceItem ? rows.find(r => r.material?.id === sourceItem) : undefined) ?? rows.find(r => r.key === choice);
  const current = selection ?? (initial.current && !complete ? undefined : rows[0]);
  const page = compact && !!selection && (detail || !!sourceItem);
  const range = [entries.at(-1), entries[0]].map(row => row && dotted(row.date).slice(0, 7));
  const narrow = !!query.trim() || selected !== "all";
  const firstKey = current?.key;
  const previousKey = useRef(firstKey);
  const sourceKey = sourceItem && selection?.material?.id === sourceItem ? selection.key : null;
  useLayoutEffect(() => {
    // Source links can arrive before this person's materials, even on reload.
    if (sourceKey) {
      choose(sourceKey);
      setDetail(true);
    }
  }, [sourceKey]);

  useLayoutEffect(() => {
    const node = rail.current;
    if (!node || page || compact) return;
    const update = () => {
      node.toggleAttribute("data-above", node.scrollTop > 1);
      setMore(node.scrollHeight - node.scrollTop - node.clientHeight > 1);
    };
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(node);
    if (node.firstElementChild) observer?.observe(node.firstElementChild);
    node.addEventListener("scroll", update);
    update();
    return () => { node.removeEventListener("scroll", update); observer?.disconnect(); };
  }, [compact, page, rows.length, selected, query]);

  useLayoutEffect(() => {
    const sync = () => {
      const mark = history.state?.personIndex;
      if (mark?.scope !== scope) {
        const point = arrival?.();
        if (point && !new URLSearchParams(location.search).has("personSource")) {
          initial.current = point;
          localTurn.current = point.list ?? null;
          choose(point.item);
          setDetail(turnPoint()?.detail ?? true);
        }
        return;
      }
      if (!mark.detail) initial.current = null;
      choose(mark.key);
      setDetail(mark.detail);
      listPoint.current = mark.detail ? null : mark;
      localTurn.current = mark;
    };
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [scope]);

  useLayoutEffect(() => {
    const strip = filters.current;
    if (!strip) return;
    const update = () => markEdges(strip);
    const align = () => {
      const button = strip.querySelector<HTMLElement>("button:focus-visible") ??
        strip.querySelector<HTMLElement>("[aria-pressed=true]");
      if (button) revealFilter(button);
    };
    align();
    // The initial observer notification is not a resize. A restored horizontal
    // reading position takes priority over centering the selected filter.
    let size = [strip.clientWidth,strip.scrollWidth];
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
      const next = [strip.clientWidth,strip.scrollWidth];
      if (size[0] !== next[0] || size[1] !== next[1]) align();
      else update();
      size = next;
    });
    observer?.observe(strip);
    for (const button of strip.children) observer?.observe(button);
    strip.addEventListener("scroll", update, { passive: true });
    return () => { strip.removeEventListener("scroll", update); observer?.disconnect(); };
  }, [selected, compact, page, options.length]);

  useLayoutEffect(() => {
    const which = listPoint.current;
    if (!which || page || !compact || !complete) return;
    const button = rail.current?.querySelector<HTMLElement>('[aria-current="true"]');
    if (button && which.key === firstKey) {
      const y = which.width === innerWidth && Number.isFinite(which.y) && which.y < innerHeight
        ? which.y : innerHeight * .4;
      window.scrollTo({ top: scrollY + button.getBoundingClientRect().top - y, behavior: "instant" });
      button.focus({ preventScroll: true });
      if (filters.current && which.width === innerWidth) filters.current.scrollLeft = which.strip;
    }
    listPoint.current = null;
  }, [page, compact, firstKey, complete]);

  useLayoutEffect(() => {
    if (!page) return;
    if (!initial.current && !sourceItem && !history.state?.personBookPoint?.point?.index) {
      window.scrollTo({ top: 0, behavior: "instant" });
      root.current?.querySelector<HTMLElement>(".ix-return")?.focus({ preventScroll: true });
    }
  }, [page]);

  useLayoutEffect(() => {
    if (!initial.current && rail.current) rail.current.scrollTop = 0;
  }, [selected, query]);

  useLayoutEffect(() => {
    const point = initial.current;
    const changed = firstKey !== previousKey.current;
    previousKey.current = firstKey;
    if (!point) {
      if (changed && paper.current) paper.current.scrollTop = 0;
      return;
    }
    if (!complete || sourceItem) return;
    if (selection && rail.current && paper.current) {
      const list = rail.current;
      const reading = paper.current;
      const button = list.querySelector<HTMLElement>('[aria-current="true"]');
      const target = reading.querySelector<HTMLElement>('[data-person-reading-key="' + CSS.escape(point.focus) + '"]');
      list.scrollTop = point.width === innerWidth || !button ? point.rail :
        list.scrollTop + button.getBoundingClientRect().top - list.getBoundingClientRect().top - point.offset;
      reading.scrollTop = point.width === innerWidth || !target ? point.paper :
        reading.scrollTop + target.getBoundingClientRect().top - point.top;
    }
    initial.current = null;
  }, [firstKey, complete, page, sourceItem]);

  useIndexPaper(root, localTurn, firstKey, selected, page, compact, complete, !!sourceItem);

  function select(row: IndexRow, trigger: HTMLButtonElement, keyboard: boolean) {
    initial.current = null;
    // A dismissed source sheet owns the previous row only. Do not focus that
    // obsolete trigger again on a later Forward into this same history entry.
    const citation = history.state?.personBookPoint;
    if (citation?.point?.index && citation.point.index.item !== row.key) {
      history.replaceState({...history.state,personBookPoint:{key:citation.key,point:null}}, "");
    }
    choose(row.key);
    if (!compact && row.key !== firstKey) setDetail(false);
    if (compact) {
      const {top:y,height} = trigger.getBoundingClientRect();
      const point = { scope, key: row.key, y, height, width: innerWidth, strip:filters.current?.scrollLeft ?? 0 };
      localTurn.current = point;
      history.replaceState({ ...history.state, personIndex: { ...point, detail: false } }, "");
      history.pushState({ personIndex: { ...point, detail: true } }, "", location.href);
      setDetail(true);
    } else if (keyboard) paper.current?.focus({ preventScroll: true });
  }
  function back() {
    if (history.state?.personIndex?.scope === scope && history.state.personIndex.detail) history.back();
    else {
      if (!firstKey) return;
      // A recap's return link creates a fresh history entry with no list
      // sibling. Replace only this entry; Forward must also land on the list.
      const row = localTurn.current?.key === firstKey ? localTurn.current
        : { key: firstKey, width: innerWidth, y: innerHeight * .4, height: 0, strip: 0 };
      listPoint.current = row;
      initial.current = null;
      history.replaceState({ ...history.state, personBookPoint: null, personIndex: { ...row, scope, detail: false } }, "");
      setDetail(false);
    }
  }
  function earlier() {
    const node = rail.current!;
    const edge = node.getBoundingClientRect().bottom;
    const next = Array.from(node.querySelectorAll<HTMLButtonElement>(".ix-select")).find(row => row.getBoundingClientRect().bottom > edge + 1);
    if (next) {
      node.scrollTop += next.getBoundingClientRect().top - node.getBoundingClientRect().top - 14;
      next.focus({ preventScroll: true });
    } else node.scrollTop = node.scrollHeight;
  }

  async function update(row: IndexRow, keyboardButton: HTMLButtonElement | null) {
    const promise = row.material?.promise;
    if (!data.isCurrent || !promise || savingId.current || session.mutationState.status === "saving") return;
    const retry = failed?.id === promise.id;
    const target = retry ? failed.target : promise.status === "done" ? "open" : "done";
    keyboardTrigger.current = keyboardButton;
    savingId.current = promise.id;
    setSaving(true);
    try {
      await session.updatePromise(promise.id, promise.version, target, { reconcile: retry });
      setFailed(null);
    } catch (error) {
      setFailed({ id: promise.id, target, message: error instanceof Error ? error.message : "约定状态暂时没有保存，请重试。" });
    } finally {
      setSaving(false);
      savingId.current = null;
    }
  }

  function promiseControl(row: IndexRow, inLetter = false) {
    if (!row.material?.promise) return;
    const done = row.material.promise.status === "done", retry = failed?.id === row.id;
    const action = retry ? "重试保存" : done ? "恢复为仍在继续" : "标为已完成";
    return <button key={row.material.promise.id} type="button" className="ix-promise" aria-label={action + " · " + row.text}
      data-done={done} aria-pressed={done} disabled={saving || session.mutationState.status === "saving"}
      onPointerDown={event => {
        if (event.button !== 0 || !event.isPrimary) return;
        if (!complete || root.current?.querySelector(".scrap-read-status:not(:empty)")) {
          setPress({ button: event.currentTarget, id: event.pointerId, notice: status });
        }
      }}
      onClick={event => {
        // A local save can already have unlocked the button by the second click.
        // A mouse double-click must not silently retry a fast error. On touch,
        // a new tap on the explicit retry action can still carry detail 2.
        const mouse = "pointerType" in event.nativeEvent && event.nativeEvent.pointerType === "mouse";
        if (event.detail > 1 && (!retry || mouse)) return;
        void update(row, event.detail === 0 && event.currentTarget === document.activeElement ? event.currentTarget : null);
      }}><span aria-hidden="true">{done ? "✓" : ""}</span>
      {retry ? "重试保存" : inLetter ? action : done ? "已完成" : "待完成"}</button>;
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (data.isCurrent && query.trim() && !busy) void session.searchRelationship(query.trim());
  }
  return <section ref={root} data-person-index="" data-index-key={firstKey} data-detail={page} aria-label="全部经历">
    {!page ? <>
      <header className="ix-top" data-person-folio="">
        <div className="ix-title">
          <Link href={sectionHref} className="ix-back" title={label} aria-label={"返回" + label}>
            <FineArrow /><IndexName name={name} />{suffix && <span className="ix-identity">· {suffix}</span>}</Link>
          <h1 id="person-history-title">全部经历</h1>
          {range[0] && <i>{range[0]}{range[0] !== range[1] && " — " + range[1]}</i>}
        </div>
        <form onSubmit={submit}>
          <IndexSearch query={query} current={data.isCurrent} busy={busy} error={live?.status === "error"}/>
        </form>
      </header>
      <div className="ix-filters" ref={filters} role="group" aria-label="按内容筛选">
        {options.map(k => <button type="button" key={k} aria-pressed={selected === k} aria-label={filterNames[k]}
          aria-description={categories[k] + "，已读 " + (k === "all" ? matched.length : matched.filter(row => row.kind === k).length) + " 条"}
          onFocus={event => { if (event.currentTarget.matches(":focus-visible")) revealFilter(event.currentTarget); }}
          onClick={event => {
            revealFilter(event.currentTarget);
            if (k !== selected) changeQuery({ filter: k === "all" ? "" : k });
          }}>
          {categories[k]} <i>{k === "all" ? matched.length : matched.filter(row => row.kind === k).length}</i></button>)}
      </div>
      <div className="ix-status" data-active={narrow}>
        <h2 id="person-history-results" tabIndex={-1} aria-live="polite">{filterNames[selected]} · {live?.status === "ready" ? "匹配" : query.trim() ? "已读匹配" : "已读"} {rows.length} 条</h2>
        {narrow && <button type="button" onClick={() => changeQuery({ filter: "", q: "" })}>清除筛选</button>}
        {query.trim() && data.isCurrent && <button type="button" disabled={busy} onClick={e => submit(e)}>{live?.status === "error" ? "重新查找" : "在关系材料中查找"} <FineArrow /></button>}
        <div role="status" id="person-history-search-status" aria-atomic="true">{message}</div>
      </div>
    </> : <div data-person-folio=""><button className="ix-return" type="button" onClick={back}><FineArrow />全部经历</button></div>}
    {press?.notice ?? status}
    <div className="ix-columns">
      {!page && <div className="ix-directory">
        <div ref={rail} data-index-rail="" role="region" aria-label="已读经历，按记录日期从近到远" tabIndex={0}>
          {rows.length ? <ol className="pa-timeline">
            {rows.map((row, i) => {
              const active = row.key === firstKey && (!compact || !!choice);
              return <li key={row.key} data-kind={row.kind}>
                {(i === 0 || row.date.slice(0,7) !== rows[i-1].date.slice(0,7)) &&
                  <h3><i>{row.date.slice(0,4)}</i> 年 <i>{Number(row.date.slice(5,7))}</i> 月</h3>}
                <div className="ix-row" data-selected={active}>
                  <button type="button" className="ix-select" aria-current={active || undefined}
                    onClick={e => {
                      const selection = window.getSelection();
                      if (e.detail && selection && !selection.isCollapsed && e.currentTarget.contains(selection.anchorNode)) return;
                      select(row, e.currentTarget, e.detail === 0);
                    }}>
                    <time dateTime={row.date}>{dotted(row.date).slice(5)}</time>
                    <span><strong>{categories[row.kind]}</strong><span className="ix-preview">{highlight(row, query)}</span></span>
                    {!row.material?.promise && <FineArrow />}
                  </button>
                  {promiseControl(row)}
                </div>
                {failed?.id === row.id && <p role="alert">{failed.message}</p>}
              </li>;
            })}
          </ol> : <h3 className="ix-empty">{matched.length ? "匹配的记录在其他分类" : query.trim() ? "已读经历中没有匹配记录" : complete ? "这一栏还没有记录" : "当前还没有读到这一栏的记录"}</h3>}
          {data.isCurrent && <Link className="ix-manage" href={manage} prefetch={false}>管理相处记录 <FineArrow /></Link>}
        </div>
        {!compact && more && <button type="button" className="ix-earlier" onClick={earlier}>更早的经历 <FineArrow down /></button>}
      </div>}
      {(!compact || page) && current && <div ref={paper} data-index-paper="" role="region" tabIndex={0} aria-label="阅读所选经历">
        <IndexLetter {...actions} row={current} name={label} data={data}
          action={current.material?.promise && <span>{promiseControl(current, true)}
            {page && failed?.id === current.id && <span role="alert">{failed.message}</span>}</span>} />
      </div>}
    </div>
  </section>;
}
