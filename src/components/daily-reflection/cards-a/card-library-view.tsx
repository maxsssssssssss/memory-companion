"use client";

import Link from "next/link";
import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent } from "react";

import type { DailyReflectionWorkingCardView } from "@/lib/domain/daily-reflection-api";

import { REFLECTION_ROUTES } from "../reflection-product";
import { CardDate, CardIcon, CardTitleText, cardKindLabel, cardKinds } from "./card-look";
import look from "./card-look.module.css";
import styles from "./card-library.module.css";

export type CardLibraryFilters = Readonly<{
  kind: "all" | keyof typeof cardKinds;
  query: string;
  status: "saved" | "archived" | "removed";
  period: "all" | "30d";
  sort: "updated_desc" | "created_desc" | "created_asc" | "title_asc";
}>;

export const defaultCardLibraryFilters: CardLibraryFilters = {
  kind: "all", query: "", status: "saved", period: "all", sort: "updated_desc"
};

const kinds = ["all", "insight", "question", "decision", "action"] as const;
const sortOptions: Record<CardLibraryFilters["sort"], string> = {
  updated_desc: "最近更新", created_desc: "最新创建", created_asc: "最早创建", title_asc: "按标题"
};
const statusOptions: Record<CardLibraryFilters["status"], string> = { saved: "使用中", archived: "已归档", removed: "已移除" };

type CardLibraryViewProps = Readonly<{
  cards: readonly DailyReflectionWorkingCardView[];
  total: number | null;
  filters: CardLibraryFilters;
  selectedId?: string;
  loadState: "idle" | "initial" | "refresh" | "more";
  error?: string;
  canLoadMore: boolean;
  entry: number;
  appendedIds: readonly string[];
  onFilter(filters: CardLibraryFilters): void;
  onOpen(id: string, animate: boolean): void;
  onMore(): void;
  onRetry(): void;
}>;

function CardTile({ card, selected, onOpen }: Readonly<{
  card: DailyReflectionWorkingCardView;
  selected: boolean;
  onOpen(id: string, animate: boolean): void;
}>) {
  const body = card.content.trim();
  const showPreview = body !== card.title.trim() || body.length > 30;

  return <li className={styles["library-card-item"]} data-library-card={card.id}>
    <article className={styles["library-tile"]} data-current={selected || undefined}>
      <span className={styles["library-tile-kind"]}>{cardKindLabel(card.cardKind)}</span>
      <h2><CardTitleText title={card.title} /></h2>
      {showPreview && <p className={styles["library-preview"]}>{body.split(/\n\s*\n/u, 1)[0]}</p>}
      <div className={styles["library-tile-foot"]}>
        <span className={styles["library-tile-date"]}><CardDate card={card} /></span>
        <button aria-label={`打开卡片：${card.title}`} aria-haspopup="dialog" aria-expanded={selected}
          className={styles["library-card-open"]} data-card-open={card.id}
          onClick={event => onOpen(card.id, event.detail !== 0)} type="button">
          <span className={styles["cards-orb"]}><CardIcon name="arrow" /></span>
        </button>
      </div>
    </article>
  </li>;
}

function useCardEntry(entry: number, cards: readonly DailyReflectionWorkingCardView[], appendedIds: readonly string[]) {
  const grid = useRef<HTMLUListElement>(null);
  const seenEntry = useRef(0);
  const seenAppend = useRef("");
  const animations = useRef<Animation[]>([]);

  useLayoutEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    function stop() {
      animations.current.forEach(animation => animation.cancel());
      animations.current = [];
    }
    function synchronize() {
      if (reduced.matches || document.hidden) stop();
    }
    reduced.addEventListener("change", synchronize);
    document.addEventListener("visibilitychange", synchronize);
    return () => {
      reduced.removeEventListener("change", synchronize);
      document.removeEventListener("visibilitychange", synchronize);
      stop();
    };
  }, []);

  useLayoutEffect(() => {
    if (!grid.current || !cards.length) return;
    const entering = entry > 0 && entry !== seenEntry.current;
    const appendKey = appendedIds.join("|");
    const appending = appendedIds.length > 0 && appendKey !== seenAppend.current;
    seenEntry.current = entry;
    seenAppend.current = appendKey;
    if ((!entering && !appending) || document.hidden || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const elements = Array.from(grid.current.querySelectorAll<HTMLElement>("[data-library-card]"));
    const targets = entering
      ? elements.slice(0, 4).filter(element => element.getBoundingClientRect().top < window.innerHeight)
      : elements.filter(element => appendedIds.includes(element.dataset.libraryCard ?? "")).slice(0, 4);
    animations.current.forEach(animation => animation.cancel());
    animations.current = targets.map((target, index) => target.animate([
      { opacity: .36, transform: "translateY(8px)" },
      { opacity: 1, transform: "translateY(0)" }
    ], { duration: entering ? 246 : 215, delay: index * 34, easing: "cubic-bezier(.23, 1, .32, 1)", fill: "backwards" }));
  }, [entry, cards, appendedIds]);

  return grid;
}

export function CardLibraryView({ cards, total, filters, selectedId, loadState, error, canLoadMore, entry,
  appendedIds, onFilter, onOpen, onMore, onRetry }: CardLibraryViewProps) {
  const [query, setQuery] = useState(filters.query);
  const [pending, setPending] = useState(filters);
  const filterDialog = useRef<HTMLDialogElement>(null);
  const kindBar = useRef<HTMLDivElement>(null);
  const statusField = useRef<HTMLSelectElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const id = useId();
  const grid = useCardEntry(entry, cards, appendedIds);
  const customScope = filters.status !== "saved" || filters.period !== "all" || filters.sort !== "updated_desc";
  const narrowed = Boolean(filters.query || filters.kind !== "all" || filters.period !== "all");
  const loading = loadState !== "idle";

  useLayoutEffect(() => { setQuery(filters.query); }, [filters.query]);

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onFilter({ ...filters, query: query.trim() });
  }

  function moveKind(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const destinations = { ArrowLeft: (index + kinds.length - 1) % kinds.length, ArrowRight: (index + 1) % kinds.length, Home: 0, End: kinds.length - 1 };
    if (!Object.hasOwn(destinations, event.key)) return;
    event.preventDefault();
    const target = destinations[event.key as keyof typeof destinations];
    const next = kindBar.current?.querySelectorAll<HTMLButtonElement>("[role='tab']")[target];
    next?.focus();
    next?.click();
  }

  function openFilter() {
    setPending(filters);
    filterDialog.current?.showModal();
    statusField.current?.focus();
  }

  function applyFilter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    filterDialog.current?.close();
    onFilter(pending);
  }

  const emptyTitle = narrowed ? "没有符合条件的卡片"
    : filters.status === "archived" ? "还没有已归档的卡片"
    : filters.status === "removed" ? "还没有已移除的卡片" : "卡片库还是空的";
  const loadingMessage = loadState === "initial" ? "正在读取卡片…" : loadState === "refresh" ? "正在刷新卡片…" : "";

  return <div className={`${look.look} ${styles["library-page"]}`} data-reflection-card-library>
    <a className={styles["library-skip"]} href="#reflection-card-library">跳到卡片</a>
    <main className={styles["library-main"]} id="reflection-card-library">
      <div className={styles["library-heading-row"]}>
        <div className={styles["library-heading"]}>
          <h1 data-library-anchor tabIndex={-1}>卡片</h1>
          {total !== null && <span aria-label={`${total} 张卡片`} className={styles["library-count"]}>{total}</span>}
        </div>
        <div className={styles["library-tools"]}>
          <form className={styles["library-search"]} onSubmit={submitSearch} role="search">
            <button aria-label="搜索" type="submit"><CardIcon name="search" /></button>
            <input aria-label="搜索卡片" maxLength={200} onChange={event => setQuery(event.target.value)} placeholder="搜索卡片"
              ref={searchField} type="search" value={query} />
            {(query || filters.query) && <button aria-label="清除搜索" className={styles["library-clear-query"]} onClick={() => {
              setQuery("");
              if (filters.query) onFilter({ ...filters, query: "" });
              searchField.current?.focus();
            }} type="button"><CardIcon name="close" /></button>}
          </form>
          <button aria-haspopup="dialog" aria-label="筛选" aria-description={customScope ? "已应用筛选" : undefined}
            className={`${styles["cards-orb"]} ${styles["library-filter-trigger"]}`} data-active={customScope || undefined}
            onClick={openFilter} type="button"><CardIcon name="sliders" /></button>
        </div>
      </div>

      <div aria-label="卡片类型" className={styles["library-kinds"]} ref={kindBar} role="tablist"
        style={{ "--kind-index": kinds.indexOf(filters.kind) } as CSSProperties}>
        {kinds.map((kind, index) => <button aria-controls={`${id}-list`} aria-selected={filters.kind === kind} id={`${id}-${kind}`}
          key={kind} role="tab" tabIndex={filters.kind === kind ? 0 : -1} type="button" onClick={() => onFilter({ ...filters, kind })}
          onKeyDown={event => moveKind(event, index)}>{kind === "all" ? "全部" : cardKinds[kind]}</button>)}
      </div>

      <div className={styles["library-query-status"]} role="status">{loadingMessage}</div>
      <section aria-busy={loading} aria-labelledby={`${id}-${filters.kind}`} id={`${id}-list`} role="tabpanel">
        {error && <div className={styles["library-read-error"]} role="alert">
          <p>{error}</p><button className={styles["library-text-control"]} onClick={onRetry} type="button">重试</button>
        </div>}
        {!error && !loading && cards.length === 0 && <div className={styles["library-empty"]}>
          <h2>{emptyTitle}</h2>
          {narrowed || customScope
            ? <button className={styles["library-text-control"]} onClick={() => onFilter(defaultCardLibraryFilters)} type="button">
              清除搜索与筛选 <CardIcon name="arrow" />
            </button>
            : <Link className={styles["library-text-control"]} href={REFLECTION_ROUTES.home}>返回今天 <CardIcon name="arrow" /></Link>}
        </div>}
        {cards.length > 0 && <ul className={styles["library-grid"]} ref={grid}>
          {cards.map(card => <CardTile card={card} key={card.id} selected={selectedId === card.id} onOpen={onOpen} />)}
        </ul>}
        {canLoadMore && <button className={styles["library-load-more"]} aria-disabled={loading || Boolean(error)}
          onClick={() => { if (!loading && !error) onMore(); }} type="button">
          {loadState === "more" ? "正在加载更多…" : <>继续加载 <CardIcon name="chevron" /></>}
        </button>}
      </section>
    </main>

    <dialog aria-labelledby={`${id}-filter-title`} className={`${styles["glass-surface"]} ${styles["library-filter"]}`}
      ref={filterDialog} onClick={event => { if (event.target === event.currentTarget) filterDialog.current?.close(); }}>
      <form className={styles["library-filter-form"]} onSubmit={applyFilter}>
        <header className={styles["library-filter-head"]}>
          <h2 id={`${id}-filter-title`}>筛选卡片</h2>
          <button aria-label="关闭筛选" className={styles["cards-orb"]} onClick={() => filterDialog.current?.close()} type="button"><CardIcon name="close" /></button>
        </header>
        <label>状态<select aria-label="按状态筛选" onChange={event => setPending({ ...pending, status: event.target.value as CardLibraryFilters["status"] })}
          ref={statusField} value={pending.status}>{Object.entries(statusOptions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label>创建时间<select aria-label="按创建时间筛选" onChange={event => setPending({ ...pending, period: event.target.value as CardLibraryFilters["period"] })} value={pending.period}>
          <option value="all">全部时间</option><option value="30d">最近 30 天</option>
        </select></label>
        <label>排序<select aria-label="卡片排序" onChange={event => setPending({ ...pending, sort: event.target.value as CardLibraryFilters["sort"] })} value={pending.sort}>
          {Object.entries(sortOptions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <div className={styles["library-filter-actions"]}>
          <button className={styles["library-text-control"]} onClick={() => setPending({ ...pending, status: "saved", period: "all", sort: "updated_desc" })} type="button">重置</button>
          <button className={`${styles["cards-orb"]} ${styles["library-apply-filter"]}`} type="submit">应用筛选 <CardIcon name="arrow" /></button>
        </div>
      </form>
    </dialog>
  </div>;
}
