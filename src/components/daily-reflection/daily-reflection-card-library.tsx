"use client";

import { useRouter } from "next/navigation";
import { cardOriginPath, type CardOrigin } from "./return-source-origin";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";

import { createDailyReflectionApi, DailyReflectionApiError, type DailyReflectionApi } from "@/lib/client/daily-reflection-api";
import type { DailyReflectionWorkingCardDetailView, DailyReflectionWorkingCardView } from "@/lib/domain/daily-reflection-api";

import { useReflectionApp } from "./reflection-app-shell";
import { useReturnReadingHandoff } from "./return-reading-handoff";
import { REFLECTION_ROUTES, reflectionCardPath } from "./reflection-product";
import { CardLibraryView, type CardLibraryFilters } from "./cards-a/card-library-view";
import { CardReaderConfirmation, CardReaderView, type CardReaderDraft, type CardReaderFeedback } from "./cards-a/card-reader-view";
import { CardLibraryMemory } from "./cards-a/card-library-memory";
import {
  CARD_PAGE_SIZE, cardSaveOutcome, readCardLibrarySession, sameCardFilters, sameCardText, storeCardLibrarySession, type SubmittedCardEdit
} from "./cards-a/card-library-state";

const HISTORY_KEY = "__dailyReflectionCardOverlay";
const defaultNow = () => new Date();

type LibraryProps = Readonly<{
  api?: DailyReflectionApi;
  accountId?: string;
  initialCardId?: string | null;
  origin?: CardOrigin;
  onReturnToOrigin?: () => void;
  now?: () => Date;
  onAuthError?: (cause: unknown) => boolean;
}>;
type ListMode = "initial" | "refresh" | "more";
type ListResult = { filters: CardLibraryFilters; cards: DailyReflectionWorkingCardView[]; total: number; next: number };
type Confirmation = "close" | "discard" | "archive" | "restore" | "remove";

function cardIdFromLocation() {
  const id = /^\/reflection\/cards\/([^/]+)\/?$/u.exec(window.location.pathname)?.[1];
  try { return id ? decodeURIComponent(id) : undefined; }
  catch { return undefined; }
}

function description(cause: unknown, fallback: string) {
  return cause instanceof DailyReflectionApiError ? cause.message : fallback;
}

export function AuthenticatedDailyReflectionCardLibrary({ initialCardId, origin }: Pick<LibraryProps, "initialCardId" | "origin">) {
  const router = useRouter();
  const { session, handleApiError } = useReflectionApp();
  if (session.auth.status !== "authenticated") return null;
  const accountId = session.auth.user.id;
  return <DailyReflectionCardLibrary key={accountId} accountId={accountId} initialCardId={initialCardId} origin={origin}
    onReturnToOrigin={origin ? () => router.replace(cardOriginPath(origin), { scroll: false }) : undefined} onAuthError={handleApiError} />;
}

export function DailyReflectionCardLibrary({ api: providedApi, accountId, initialCardId, origin, onReturnToOrigin, now = defaultNow, onAuthError }: LibraryProps) {
  const api = useMemo(() => providedApi ?? createDailyReflectionApi(), [providedApi]);
  const returnHandoff = useReturnReadingHandoff();
  const [stored] = useState(() => readCardLibrarySession(accountId));
  const state = stored.value;
  const [filters, setFilters] = useState(state.filters);
  const [list, setList] = useState<ListResult>();
  const [loadState, setLoadState] = useState<ListMode | "idle">("initial");
  const [listError, setListError] = useState<string>();
  const [entry, setEntry] = useState(0);
  const [appendedIds, setAppendedIds] = useState<string[]>([]);
  const [view, setView] = useState(() => ({ id: initialCardId ?? undefined, animate: false, sequence: 0 }));
  const [detail, setDetail] = useState<DailyReflectionWorkingCardDetailView>();
  const [detailLoading, setDetailLoading] = useState(Boolean(initialCardId));
  const [detailError, setDetailError] = useState<string>();
  const unavailableCard = useRef<string | undefined>(undefined);
  const [feedback, setFeedback] = useState<{ id: string; value: CardReaderFeedback }>();
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [operationError, setOperationError] = useState<string>();
  const [lifecycleBusy, setLifecycleBusy] = useState(false);
  const [, redraw] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const mounted = useRef(true);
  const listRequest = useRef<AbortController | null>(null);
  const detailRequest = useRef<AbortController | null>(null);
  const listRef = useRef<ListResult | undefined>(undefined);
  const listRetry = useRef<ListMode>("initial");
  const current = useRef(view);
  const detailRef = useRef<DailyReflectionWorkingCardDetailView | undefined>(undefined);
  const firstEntrance = useRef(!stored.restored && !initialCardId);
  const restoreList = useRef(true);
  const lastCard = useRef<string | undefined>(undefined);
  const closing = useRef(false);
  const closeMotion = useRef(false);
  const inFlightSave = useRef(new Map<string, SubmittedCardEdit>());
  const inFlightLifecycle = useRef(false);
  const scrollWrite = useRef<number | undefined>(undefined);

  const persist = useCallback(() => storeCardLibrarySession(accountId, state), [accountId, state]);
  const listFocus = useCallback((cardId: string | undefined) => {
    requestAnimationFrame(() => {
      if (!root.current || current.current.id) return;
      const trigger = cardId && root.current.querySelector<HTMLElement>(`[data-card-open="${CSS.escape(cardId)}"]`);
      const heading = root.current.querySelector<HTMLElement>("[data-library-anchor]");
      window.scrollTo({ top: state.listY, behavior: "instant" });
      const target = trigger || heading;
      if (!target) return;
      const rect = target.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight) target.scrollIntoView({ block: "nearest" });
      target.focus({ preventScroll: true });
    });
  }, [state]);

  function onFeedback(id: string, value: CardReaderFeedback | undefined) {
    if (mounted.current && current.current.id === id) setFeedback(value ? { id, value } : undefined);
  }

  const loadCards = useCallback(async (mode: ListMode) => {
    const prior = listRef.current;
    if (mode === "more" && (listRequest.current || !prior || prior.next >= prior.total || !sameCardFilters(state.filters, prior.filters))) return;
    listRequest.current?.abort();
    const controller = new AbortController();
    listRequest.current = controller;
    const requested = state.filters;
    const offset = mode === "more" ? prior!.next : 0;
    const target = mode === "more" ? offset + CARD_PAGE_SIZE : state.viewed;
    setLoadState(mode);
    setListError(undefined);
    listRetry.current = mode;
    setAppendedIds([]);
    try {
      let next = offset;
      let total: number;
      const received: DailyReflectionWorkingCardView[] = [];
      do {
        const page = await api.listWorkingCards({
          ...(requested.kind !== "all" ? { cardKindGroup: requested.kind } : {}),
          ...(requested.query ? { query: requested.query } : {}),
          status: requested.status,
          ...(requested.period === "30d" ? { createdFrom: new Date(now().getTime() - 30 * 86_400_000).toISOString() } : {}),
          sort: requested.sort, offset: next, limit: Math.min(100, target - next)
        }, controller.signal);
        if (controller.signal.aborted || listRequest.current !== controller) return;
        received.push(...page.cards);
        total = page.total;
        next += page.cards.length;
        if (!page.cards.length) { next = total; break; }
      } while (next < target && next < total);
      const existing = mode === "more" ? prior!.cards : [];
      const ids = new Set(existing.map((card) => card.id));
      const unique = received.filter((card) => {
        if (ids.has(card.id)) return false;
        ids.add(card.id);
        return true;
      });
      const result = { filters: requested, cards: [...existing, ...unique], total, next };
      listRef.current = result;
      setList(result);
      if (mode === "more") {
        state.viewed = target;
        if (!document.hidden) setAppendedIds(unique.map((card) => card.id));
        persist();
      }
      if (firstEntrance.current) {
        firstEntrance.current = false;
        if (!current.current.id && !document.hidden) setEntry(1);
      }
    } catch (cause) {
      if (!controller.signal.aborted && listRequest.current === controller && !onAuthError?.(cause)) {
        setListError(description(cause, "卡片暂时无法加载。"));
      }
    } finally {
      if (listRequest.current === controller) {
        listRequest.current = null;
        if (!controller.signal.aborted) setLoadState("idle");
      }
    }
  }, [api, now, onAuthError, persist, state]);

  const loadDetail = useCallback(async (id: string, reset = false) => {
    if (current.current.id !== id) return;
    detailRequest.current?.abort();
    const controller = new AbortController();
    detailRequest.current = controller;
    if (reset) {
      detailRef.current = undefined;
      setDetail(undefined);
    }
    setDetailLoading(!detailRef.current);
    setDetailError(undefined);
    try {
      const { card } = await api.getWorkingCard(id, controller.signal);
      if (card.id !== id) throw new Error("Unmatched card response");
      if (controller.signal.aborted || current.current.id !== id || detailRequest.current !== controller) return;
      const previous = detailRef.current;
      if (!previous || previous.id !== id || (card.version >= previous.version && card.memoryLifecycleVersion >= previous.memoryLifecycleVersion)) {
        unavailableCard.current = undefined;
        detailRef.current = card;
        setDetail(card);
        return card;
      }
      return previous;
    } catch (cause) {
      if (!controller.signal.aborted && detailRequest.current === controller && !onAuthError?.(cause)) {
        if (cause instanceof DailyReflectionApiError && (cause.status === 403 || cause.status === 404)) {
          if (returnHandoff) returnHandoff.current = null;
          unavailableCard.current = id;
          detailRef.current = undefined;
          setDetail(undefined);
        }
        setDetailError(description(cause, "这张卡片暂时无法打开。"));
      }
    } finally {
      if (!controller.signal.aborted && detailRequest.current === controller) setDetailLoading(false);
    }
  }, [api, onAuthError, returnHandoff]);

  const show = useCallback((id: string | undefined, animate: boolean) => {
    if (current.current.id === id) return;
    const next = { id, animate, sequence: current.current.sequence + 1 };
    if (id) lastCard.current = id;
    current.current = next;
    setView(next);
    setFeedback(undefined);
    setConfirmation(undefined);
    setOperationError(undefined);
    if (!id) {
      detailRequest.current?.abort();
      detailRef.current = undefined;
      setDetail(undefined);
      return;
    }
    void loadDetail(id, true);
  }, [loadDetail]);

  useLayoutEffect(() => {
    mounted.current = true;
    const fromLocation = cardIdFromLocation();
    const id = fromLocation ?? initialCardId ?? undefined;
    if (id && !fromLocation) {
      window.history.replaceState({ [HISTORY_KEY]: false }, "", reflectionCardPath(id));
    }
    if (id && current.current.id === id) {
      lastCard.current = id;
      void loadDetail(id, true);
    } else {
      show(id, false);
    }
    const onPop = () => {
      const animate = closing.current && closeMotion.current;
      closing.current = false;
      show(cardIdFromLocation(), animate);
    };
    const onScroll = () => {
      if (current.current.id || restoreList.current) return;
      state.listY = window.scrollY;
      window.clearTimeout(scrollWrite.current);
      scrollWrite.current = window.setTimeout(persist, 80);
    };
    const previousRestoration = window.history.scrollRestoration;
    window.history.scrollRestoration = "manual";
    window.addEventListener("popstate", onPop);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pagehide", persist);
    return () => {
      mounted.current = false;
      window.history.scrollRestoration = previousRestoration;
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("pagehide", persist);
      window.clearTimeout(scrollWrite.current);
      persist();
      detailRequest.current?.abort();
      listRequest.current?.abort();
      listRequest.current = null;
    };
  }, [initialCardId, loadDetail, persist, show, state]);

  useEffect(() => { void loadCards("initial"); }, [loadCards]);

  useEffect(() => {
    function checkVisibleCard() {
      if (!document.hidden && current.current.id) void loadDetail(current.current.id);
    }
    document.addEventListener("visibilitychange", checkVisibleCard);
    return () => document.removeEventListener("visibilitychange", checkVisibleCard);
  }, [loadDetail]);

  useLayoutEffect(() => {
    if (!list || !restoreList.current) return;
    restoreList.current = false;
    if (state.listY > 0) window.scrollTo({ top: state.listY, behavior: "instant" });
  }, [list, state]);

  function applyFilters(next: CardLibraryFilters) {
    if (sameCardFilters(state.filters, next)) return;
    firstEntrance.current = false;
    state.filters = next;
    state.viewed = CARD_PAGE_SIZE;
    setFilters(next);
    persist();
    void loadCards(listRef.current ? "refresh" : "initial");
  }

  function reading(id: string) {
    return state.reading[id] ??= { y: 0, quotes: false };
  }

  function setDraft(id: string, next?: CardLibrarySessionDraft) {
    if (next) state.drafts[id] = next;
    else delete state.drafts[id];
    persist();
    redraw((revision) => revision + 1);
  }

  function openCard(id: string, animate: boolean) {
    if (current.current.id === id || closing.current) return;
    state.listY = window.scrollY;
    if (state.reading[id]) {
      delete state.reading[id].focusQuoteId;
      delete state.reading[id].focusMemorySource;
      delete state.reading[id].openingHeight;
    }
    persist();
    firstEntrance.current = false;
    setEntry(0);
    setAppendedIds([]);
    window.history.pushState({ [HISTORY_KEY]: id }, "", reflectionCardPath(id));
    show(id, animate);
  }

  function closeNow(animate: boolean) {
    if (!current.current.id || closing.current) return;
    if (origin && current.current.id === initialCardId && onReturnToOrigin) { onReturnToOrigin(); return; }
    if (window.history.state?.[HISTORY_KEY] === current.current.id) {
      closeMotion.current = animate;
      closing.current = true;
      window.history.back();
    } else {
      window.history.replaceState({ [HISTORY_KEY]: false }, "", REFLECTION_ROUTES.cards);
      show(undefined, animate);
    }
  }

  function requestClose(animate: boolean) {
    const id = current.current.id;
    if (!id) return;
    const draft = state.drafts[id];
    if (draft && !draft.pending && detailRef.current && !sameCardText(detailRef.current, draft)) {
      closeMotion.current = animate;
      setConfirmation("close");
      return;
    }
    if (draft && !draft.pending) setDraft(id);
    closeNow(animate);
  }

  function acceptCard(card: DailyReflectionWorkingCardDetailView) {
    if (!mounted.current || unavailableCard.current === card.id) return;
    if (current.current.id === card.id && (!detailRef.current || (card.version >= detailRef.current.version
      && card.memoryLifecycleVersion >= detailRef.current.memoryLifecycleVersion))) {
      detailRef.current = card;
      setDetail(card);
    }
  }

  function completeEdit(card: DailyReflectionWorkingCardDetailView, submitted: SubmittedCardEdit, verified: boolean) {
    const latest = state.drafts[card.id];
    if (!latest || latest.pending !== submitted || unavailableCard.current === card.id) return;
    const existing = detailRef.current;
    if (existing?.id === card.id && existing.version > card.version) {
      setDraft(card.id, { ...latest, pending: undefined });
      onFeedback(card.id, { kind: "conflict", message: "卡片有新版本，草稿已保留。" });
      return;
    }
    acceptCard(card);
    if (sameCardText(latest, submitted) && latest.baseVersion === submitted.baseVersion) {
      setDraft(card.id);
      onFeedback(card.id, { kind: verified ? "confirmed" : "saved", message: verified ? "已核对，服务器已保存这次修改。" : "已保存" });
    } else {
      setDraft(card.id, { ...latest, baseVersion: card.version, pending: undefined });
      onFeedback(card.id, { kind: "confirmed", message: "上一版已保存。当前草稿尚未提交。" });
    }
    void loadCards("refresh");
  }

  async function verifyEdit(id: string, submitted: SubmittedCardEdit) {
    try {
      const { card } = await api.getWorkingCard(id);
      if (!mounted.current || state.drafts[id]?.pending !== submitted) return;
      if (card.id !== id) throw new Error("Unmatched card response");
      if (cardSaveOutcome(card, submitted) === "applied") {
        completeEdit(card, submitted, true);
        return;
      }
      acceptCard(card);
      const latest = state.drafts[id];
      setDraft(id, { ...latest, pending: undefined });
      const unchanged = card.version === submitted.baseVersion;
      onFeedback(id, { kind: unchanged ? "failure" : "conflict", message: unchanged
        ? "服务器尚未保存这次修改，草稿已保留。可以重试。"
        : "卡片有新版本，草稿已保留。" });
    } catch (cause) {
      if (mounted.current && !onAuthError?.(cause) && state.drafts[id]?.pending === submitted) onFeedback(id, {
        kind: "unknown", message: "保存结果尚未确认，草稿已保留。"
      });
    }
  }

  async function saveEdits() {
    const card = detailRef.current;
    const id = current.current.id;
    if (!card || card.id !== id || card.status === "removed") return;
    const draft = state.drafts[card.id];
    if (!draft || draft.pending || inFlightSave.current.has(card.id) || draft.baseVersion !== card.version) return;
    const submitted = { title: draft.title.trim(), content: draft.content.trim(), baseVersion: draft.baseVersion };
    if (!submitted.title || !submitted.content) return;
    if (sameCardText(card, submitted)) { setDraft(card.id); return; }
    inFlightSave.current.set(card.id, submitted);
    if (returnHandoff) returnHandoff.current = null;
    setDraft(card.id, { ...draft, pending: submitted });
    onFeedback(card.id, { kind: "saving", message: "正在保存修改…" });
    try {
      const updated = (await api.updateWorkingCard(card.id, {
        expectedVersion: submitted.baseVersion, title: submitted.title, content: submitted.content
      })).card;
      if (!mounted.current || state.drafts[card.id]?.pending !== submitted) return;
      if (updated.id !== card.id || cardSaveOutcome(updated, submitted) !== "applied") {
        await verifyEdit(card.id, submitted);
        return;
      }
      completeEdit(updated, submitted, false);
    } catch (cause) {
      if (!mounted.current || state.drafts[card.id]?.pending !== submitted || onAuthError?.(cause)) return;
      if (cause instanceof DailyReflectionApiError && cause.status >= 400 && cause.status < 500 && cause.status !== 409 && cause.code !== "invalid_response") {
        setDraft(card.id, { ...state.drafts[card.id], pending: undefined });
        onFeedback(card.id, { kind: "failure", message: cause.message });
      } else {
        onFeedback(card.id, { kind: "unknown", message: "保存结果待核对，草稿已保留。" });
        await verifyEdit(card.id, submitted);
      }
    } finally {
      if (inFlightSave.current.get(card.id) === submitted) inFlightSave.current.delete(card.id);
    }
  }

  async function checkSave() {
    const id = current.current.id;
    const submitted = id ? state.drafts[id]?.pending : undefined;
    if (!id || !submitted || inFlightSave.current.has(id)) return;
    inFlightSave.current.set(id, submitted);
    onFeedback(id, { kind: "saving", message: "正在核对保存状态…" });
    try { await verifyEdit(id, submitted); }
    finally { inFlightSave.current.delete(id); }
  }

  async function rebaseDraft(id: string) {
    const latestCard = await loadDetail(id);
    const latestDraft = state.drafts[id];
    if (current.current.id !== id || !latestCard || !latestDraft || latestDraft.pending) return;
    setDraft(id, { ...latestDraft, baseVersion: latestCard.version });
    onFeedback(id, undefined);
  }

  async function refreshCard(id: string) {
    await Promise.all([loadCards("refresh"), current.current.id === id ? loadDetail(id) : undefined]);
  }

  async function applyLifecycle(action: "archive" | "restore" | "remove") {
    const card = detailRef.current;
    if (!card || card.id !== current.current.id || inFlightLifecycle.current) return;
    inFlightLifecycle.current = true;
    if (returnHandoff) returnHandoff.current = null;
    setLifecycleBusy(true);
    setOperationError(undefined);
    const desired = action === "archive" ? "archived" : action === "remove" ? "removed" : "saved";
    const operation = action === "archive" ? api.archiveWorkingCard : action === "restore" ? api.restoreWorkingCard : api.removeWorkingCard;
    try {
      const result = (await operation(card.id, { expectedVersion: card.version })).card;
      if (result.id !== card.id || result.status !== desired || result.version <= card.version) throw new Error("Unmatched lifecycle response");
      acceptCard(result);
      if (mounted.current && current.current.id === card.id) setConfirmation(undefined);
      await loadCards("refresh");
    } catch (cause) {
      if (!mounted.current || onAuthError?.(cause)) return;
      const observed = await loadDetail(card.id);
      if (current.current.id !== card.id) return;
      if (observed?.status === desired && observed.version > card.version) {
        setConfirmation(undefined);
        await loadCards("refresh");
      } else {
        setOperationError(description(cause, "这次操作尚未确认，请核对后重试。"));
      }
    } finally {
      inFlightLifecycle.current = false;
      if (mounted.current) setLifecycleBusy(false);
    }
  }

  const matchingList = list && sameCardFilters(list.filters, filters) ? list : undefined;
  const id = view.id;
  const card = detail?.id === id ? detail : undefined;
  const draft = id ? state.drafts[id] : undefined;
  const read = id ? state.reading[id] : undefined;
  const currentFeedback = feedback?.id === id ? feedback?.value : undefined;
  const staleDraft = Boolean(draft && card && draft.baseVersion !== card.version);
  const displayFeedback: CardReaderFeedback | undefined = currentFeedback ?? (draft?.pending
    ? { kind: "unknown", message: "上次保存结果尚未确认，草稿已保留。" }
    : staleDraft ? { kind: "conflict", message: "卡片有新版本，草稿已保留。" } : undefined);
  const confirmationCopy = confirmation === "archive" ? ["归档这张卡片？", "归档后可以从已归档的卡片中找回。长期使用状态继续保留。", "确认归档"]
    : confirmation === "restore" ? ["恢复这张卡片？", "符合恢复条件的卡片将回到使用中。", "确认恢复"]
    : confirmation === "remove" ? ["从卡片库移除？", "原话和原始复盘会保留。符合资格的已保存卡片仍可恢复。", "确认移除"]
    : ["放弃未保存的修改？", "草稿仍保留在此标签页。选择继续编辑可以返回草稿。", "放弃修改"];

  function rememberSourceReturn(event: MouseEvent<HTMLAnchorElement>, quoteId?: string) {
    if (!id || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const dialog = event.currentTarget.closest("dialog");
    const height = Number.parseFloat(dialog?.style.getPropertyValue("--cr-opening-height") ?? "");
    const record = reading(id);
    record.y = dialog?.querySelector("[data-reader-scroll]")?.scrollTop ?? record.y;
    record.openingHeight = height > 0 ? height : undefined;
    record.focusQuoteId = quoteId;
    record.focusMemorySource = !quoteId;
    if (quoteId) record.quotes = true;
    persist();
  }

  return <div ref={root}>
    <CardLibraryView cards={matchingList?.cards ?? []} total={matchingList?.total ?? null} selectedId={id} filters={filters}
      loadState={loadState} error={listError} canLoadMore={Boolean(matchingList && matchingList.next < matchingList.total)}
      entry={entry} appendedIds={appendedIds} onFilter={applyFilters} onOpen={openCard} onMore={() => void loadCards("more")}
      onRetry={() => void loadCards(listRetry.current)} />
    <CardReaderView origin={id === initialCardId ? origin : undefined} card={card}
      summary={unavailableCard.current === id ? undefined : list?.cards.find((item) => item.id === id)} cardId={id} animate={view.animate}
      loading={detailLoading} error={detailError} feedback={displayFeedback} draft={draft} quotesOpen={read?.quotes ?? false}
      position={{ y: read?.y ?? 0, focusQuoteId: read?.focusQuoteId, openingHeight: read?.openingHeight, restoreKey: view.sequence }}
      onClose={requestClose} onExited={() => listFocus(lastCard.current)} onRetry={() => { if (id) void loadDetail(id); }}
      onEdit={() => {
        if (card) { setDraft(card.id, { title: card.title, content: card.content, baseVersion: card.version }); onFeedback(card.id, undefined); }
      }}
      onDraft={(next: CardReaderDraft) => {
        if (id && state.drafts[id]) setDraft(id, { ...state.drafts[id], ...next });
      }}
      onSelection={selection => {
        // The current source link, history and pagehide handlers persist this
        // together with its draft. Moving the caret needs no React render.
        const activeDraft = id && state.drafts[id];
        if (activeDraft) activeDraft.selection = selection;
      }}
      onCancelEdit={() => {
        if (!id || !card || draft?.pending) return;
        if (draft && !sameCardText(card, draft)) setConfirmation("discard");
        else { setDraft(id); onFeedback(id, undefined); }
      }}
      onSave={() => void saveEdits()} onVerify={() => void checkSave()}
      onRebase={id && card && draft && staleDraft && !draft.pending ? () => void rebaseDraft(id) : undefined}
      onQuotes={(open) => {
        if (!id) return;
        const record = reading(id);
        record.quotes = open;
        delete record.focusQuoteId;
        delete record.focusMemorySource;
        delete record.openingHeight;
        persist();
        redraw((revision) => revision + 1);
      }}
      onPosition={(y) => {
        if (!id) return;
        reading(id).y = y;
        window.clearTimeout(scrollWrite.current);
        scrollWrite.current = window.setTimeout(persist, 80);
      }}
      onSource={(_href, quoteId, _y, event) => rememberSourceReturn(event, quoteId)}
      onLifecycle={(action) => { setOperationError(undefined); setConfirmation(action); }}
      lifecycleBusy={lifecycleBusy}
      memory={card ? <CardLibraryMemory origin={id === initialCardId ? origin : undefined} key={card.id} api={api} card={card} onAuthError={onAuthError} onChange={() => refreshCard(card.id)}
        restoreSourceFocus={read?.focusMemorySource} onSourceReview={rememberSourceReturn} /> : undefined}
      confirmation={<CardReaderConfirmation open={Boolean(confirmation)} title={confirmationCopy[0]} confirmLabel={confirmationCopy[2]}
        cancelLabel={confirmation === "discard" || confirmation === "close" ? "继续编辑" : "取消"} busy={lifecycleBusy}
        onCancel={() => setConfirmation(undefined)} onConfirm={() => {
          if (!id || !confirmation) return;
          if (confirmation === "discard" || confirmation === "close") {
            setDraft(id);
            onFeedback(id, undefined);
            setConfirmation(undefined);
            if (confirmation === "close") closeNow(closeMotion.current);
          } else void applyLifecycle(confirmation);
        }}>
        <p>{confirmationCopy[1]}</p>
        {operationError ? <p role="alert">{operationError}</p> : null}
      </CardReaderConfirmation>} />
  </div>;
}

type CardLibrarySessionDraft = SubmittedCardEdit & CardReaderDraft & { pending?: SubmittedCardEdit };
