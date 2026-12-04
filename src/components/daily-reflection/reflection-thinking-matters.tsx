"use client";

import { type FormEvent, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";

import type { ThinkingMode } from "@/lib/domain/daily-reflection-thinking";
import type { ThinkingMatter, ThinkingMatterMutation, ThinkingMatterView } from "@/lib/domain/reflection-thinking-matter";
import { createThinkingMattersApi, ThinkingMattersApiError, type ThinkingMattersApi } from "@/lib/client/reflection-thinking-matters-api";
import { createDailyReflectionApi, DailyReflectionApiError, type DailyReflectionApi } from "@/lib/client/daily-reflection-api";
import { ProductState } from "@/components/product-system/product-primitives";

import styles from "./daily-reflection.module.css";
import look from "./thinking-matter.module.css";
import { ThinkingComparison, type ThinkingComparisonDraftMemory } from "./thinking-matter-comparison";
import { ThinkingProgressDrawer } from "./thinking-progress-drawer";
import { ThinkingReturnPreview } from "./reflection-thinking-return-preview";
import { CardIcon } from "./cards-a/card-look";
import { clearMatterReading, readMatterReading, saveMatterReading, type MatterReading } from "./thinking-matter-reading";
import { useThinkingSourceRecheck } from "./use-thinking-source-recheck";
import { reflectionCardPath, reflectionMemoryPath } from "./reflection-product";

const STATUS = { active: "继续思考中", paused: "暂时放下", resolved: "已解决", archived: "已归档" };
const ARRANGEMENT_STATUS = { adopted: "已采纳 · 尚未执行", tried: "已尝试", not_started: "还没开始", changed: "已经调整", completed: "用户确认已完成" };
type DiscussionEvent = ThinkingMatterView["events"][number];
const unavailableCard = "这张卡片或原始来源目前不可用，不会使用旧摘录。";

function cardIsGone(reason: unknown) {
  return reason instanceof DailyReflectionApiError && (reason.status === 404 || reason.status === 410);
}

function isChatEvent(event: DiscussionEvent) {
  return event.kind === "user_message" || event.kind === "assistant_message" || event.kind === "feedback"
    || (event.kind === "comparison_edited" && event.data.fromChat === true);
}

function feedbackLabel(matter: ThinkingMatter | undefined, target: unknown) {
  const index = matter?.arrangements.findIndex(item => item.id === target) ?? -1;
  return index >= 0 ? `第 ${index + 1} 项安排的反馈` : "你的实际反馈";
}

function hasSubmittedQuestion(view: ThinkingMatterView, sent: MatterReading["submitted"] | null) {
  return sent?.id === view.matter.id && view.events.some(item =>
    item.matterVersion === sent.version + 1 && (item.kind === "user_message" || item.kind === "feedback") && item.text === sent.text);
}

function sourceAvailability(view: ThinkingMatterView | null, source: ThinkingMatter["linkedSources"][number]) {
  const rows = view?.events.find(event => event.id === source.sourceEventId)?.data.linkedSourceAvailability;
  return Array.isArray(rows) ? rows.find(row => row?.sourceId === source.sourceId && row.kind === source.kind && row.version === source.version)?.status : undefined;
}

function matterSourcePath(path: string, matter: string) { return `${path}?fromThinkMatter=${encodeURIComponent(matter)}`; }

function SourceLinks({ event, context, needsCheck, checking }: { event: DiscussionEvent; context: string; needsCheck: boolean; checking?: boolean }) {
  if (needsCheck) return <p className={look.unverified}>{checking ? "正在核对本轮依据…" : "本轮依据尚未核对。"}</p>;
  return <div aria-label="本轮依据" className={look.sources}>{event.sources.map((source, index) => {
    const number = event.sources.slice(0, index + 1).filter(item => item.kind === source.kind).length;
    const label = `${source.kind === "memory" ? "日常记忆" : source.kind === "card" ? "日常卡片" : "日常记录"} ${number}`;
    const href = source.kind === "memory" ? reflectionMemoryPath(source.sourceId) : source.kind === "card" ? reflectionCardPath(source.sourceId) : null;
    return href ? <Link href={matterSourcePath(href, event.matterId)} key={index} data-think-focus={`${context}-${event.id}-${index}`} prefetch={false}>{label}<CardIcon name="arrow" /></Link> : <span key={index}>{label}</span>;
  })}</div>;
}

function operationKey() { return `thinking-${crypto.randomUUID()}`; }

function stableOperation(ref: { current: { signature: string; key: string } | null }, signature: string) {
  if (ref.current?.signature !== signature) ref.current = { signature, key: operationKey() };
  return ref.current.key;
}

function rememberMatter(id: string | null) {
  const url = new URL(window.location.href);
  url.searchParams.delete("conversation");
  if (url.searchParams.get("matter") !== id || id === null) url.searchParams.delete("mode");
  if (id) url.searchParams.set("matter", id);
  else url.searchParams.delete("matter");
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
}

function requestedMatter() { return new URL(window.location.href).searchParams.get("matter"); }
function requestedCard() { return new URL(window.location.href).searchParams.get("card"); }
function returnPreviewKey() {
  const query = new URL(window.location.href).searchParams, entry = query.get("returnEntry");
  return entry ? `new-return:${JSON.stringify([query.get("returnScope"),query.get("returnDate"),entry])}` : null;
}
function clearReturnRequest() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("returnEntry")) return;
  for (const name of ["returnEntry", "returnScope", "returnDate"]) url.searchParams.delete(name);
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
}
function formatUpdated(value: string) { return new Date(value).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }); }
function clearCardRequest() {
  const url = new URL(window.location.href);
  url.searchParams.delete("card");
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
}

export function ReflectionThinkingMatters({ mode, onModeChange, accountKey, api: suppliedApi, cardApi: suppliedCardApi, restoreModeOnLoad = true, recordPicker, modePicker }: Readonly<{
  mode: ThinkingMode;
  accountKey?: string;
  onModeChange?(mode: ThinkingMode): void;
  api?: ThinkingMattersApi;
  cardApi?: Pick<DailyReflectionApi, "getWorkingCard">;
  restoreModeOnLoad?: boolean;
  recordPicker?: ReactNode;
  modePicker?: ReactNode;
}>) {
  const [api] = useState(() => suppliedApi ?? createThinkingMattersApi());
  const [cardApi] = useState(() => suppliedCardApi ?? createDailyReflectionApi());
  const [matters, setMatters] = useState<ThinkingMatter[]>([]);
  const [view, setView] = useState<ThinkingMatterView | null>(null);
  const [draft, setDraft] = useState("");
  const currentDraft = useRef(draft);
  useLayoutEffect(() => { currentDraft.current = draft; }, [draft]);
  const [allowHistory, setAllowHistory] = useState(false);
  const [feedback, setFeedback] = useState(false);
  const [feedbackTarget, setFeedbackTarget] = useState<MatterReading["feedbackTarget"]>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [replyPending, setReplyPending] = useState(false);
  const [submitted, setSubmitted] = useState("");
  const [needsCheck, setNeedsCheck] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const cancelLock = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [editGoal, setEditGoal] = useState("");
  const [editVersion, setEditVersion] = useState(0);
  const [creating, setCreating] = useState(false);
  const [returnPreview, setReturnPreview] = useState(false);
  const [correcting, setCorrecting] = useState(false);
  const [correction, setCorrection] = useState("");
  const [correctionReason, setCorrectionReason] = useState("");
  const [correctionQuestion, setCorrectionQuestion] = useState("");
  const [correctionVersion, setCorrectionVersion] = useState(0);
  const [cardPreview, setCardPreview] = useState<{ id: string; title: string; version: number } | null>(null);
  const [cardError, setCardError] = useState<string | null>(null);
  const cardRead = useRef<AbortController | null>(null);
  const [allowCard, setAllowCard] = useState(false);
  const [progressOpen, setProgressOpen] = useState(false);
  const [animateProgress, setAnimateProgress] = useState(false);
  const [hasNewMessages, setHasNewMessages] = useState(false);
  const [openedEvidence, setOpenedEvidence] = useState<string[]>([]);
  const scopeTrigger = useRef<string | null>(null);
  const comparisonDraft = useRef<ThinkingComparisonDraftMemory | null>(null);
  const messageViewport = useRef<HTMLDivElement | null>(null);
  const followsLatest = useRef(true);
  const previousMatter = useRef<string | null>(null);
  const seenReply = useRef<string | undefined>(undefined);
  const root = useRef<HTMLElement>(null);
  const toRestore = useRef<MatterReading | undefined>(undefined);
  const sourceFocus = useRef<string | undefined>(undefined);
  const storedKey = useRef<string | null>(null);
  const compose = useRef(false);
  const attemptedId = useRef<string | null>(null);
  const lastSubmission = useRef<{ id: string; version: number; text: string } | null>(null);
  const [receiptMotion, setReceiptMotion] = useState<{ matter: string; target: string; kind: "reply" | "progress"; feedbackId?: string } | null>(null);
  useLayoutEffect(() => {
    if (!receiptMotion || receiptMotion.matter !== view?.matter.id) return;
    const preference = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (preference?.matches) return;
    const elements = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-think-receipt]") ?? []);
    const animations = elements.flatMap(el => {
      const id = el.dataset.thinkReceipt;
      if ((id !== receiptMotion.target && id !== receiptMotion.feedbackId) || !el.animate || !el.getClientRects().length) return [];
      const newReply = receiptMotion.kind === "reply" && id === receiptMotion.target;
      return [el.animate(newReply
        ? [{ opacity: .55, transform: "translateY(3px)" }, { opacity: 1, transform: "translateY(0)" }]
        : [{ backgroundColor: "#c9e7cb" }, { backgroundColor: getComputedStyle(el).backgroundColor }],
      { duration: newReply ? 180 : 160, easing: "cubic-bezier(.22,1,.36,1)" })];
    });
    const stop = () => animations.forEach(animation => animation.cancel());
    preference?.addEventListener?.("change", stop);
    return () => { stop(); preference?.removeEventListener?.("change", stop); };
  }, [receiptMotion, view?.matter.id]);
  function markNewReply(next: ThinkingMatterView, previous: ThinkingMatterView | null, feedbackTurn?: { expectedVersion: number; text: string; arrangementId?: string }) {
    const reply = [...next.events].reverse().find(event => event.kind === "assistant_message");
    if (reply && previous?.matter.id === next.matter.id && next.matter.version > previous.matter.version
        && !previous.events.some(event => event.id === reply.id)) {
      const feedbackEvent = feedbackTurn && !next.matter.activeGeneration && typeof reply.data.generationId === "string"
        ? next.events.find(event => event.kind === "feedback" && event.matterId === next.matter.id &&
          event.data.generationId === reply.data.generationId && event.matterVersion === feedbackTurn.expectedVersion + 1 &&
          event.text === feedbackTurn.text && (event.data.arrangementId ?? null) === (feedbackTurn.arrangementId ?? null) &&
          !previous.events.some(old => old.id === event.id)) : undefined;
      setReceiptMotion({ matter: next.matter.id, target: reply.id, kind: "reply", feedbackId: feedbackEvent?.id });
    }
  }
  const progressBody = () => root.current?.querySelector<HTMLElement>('[role="dialog"] > header + div');
  function captureReading(focus?: string) {
    const id = storedKey.current;
    if (!id || !accountKey || !root.current || toRestore.current) return;
    const expanded = [...openedEvidence, ...Array.from(root.current?.querySelectorAll<HTMLDetailsElement>("details[open][data-section]") ?? [], node => node.dataset.section!)];
    saveMatterReading(accountKey, id, {
      draft, feedback, feedbackTarget, mode: draft || feedback || mode !== view?.matter.mode ? mode : undefined,
      newHistory: !view && allowHistory, progressOpen,
      card: allowCard && cardPreview ? { id: cardPreview.id, version: cardPreview.version } : undefined,
      messageTop: messageViewport.current?.scrollTop ?? 0, progressTop: progressBody()?.scrollTop ?? 0,
      follow: followsLatest.current, expanded, focus: focus ?? sourceFocus.current ?? (document.activeElement as HTMLElement | null)?.dataset.thinkFocus,
      goal: editing ? { text: editGoal, version: editVersion } : undefined,
      correction: correcting ? { text: correction, reason: correctionReason, question: correctionQuestion, version: correctionVersion } : undefined,
      createIntent: !view ? createIntent.current ?? undefined : undefined,
      submitted: lastSubmission.current ?? undefined, turnIntent: lastSubmission.current ? turnIntent.current ?? undefined : undefined,
    });
  }
  const capture = useRef(captureReading);
  useEffect(() => { capture.current = captureReading; });
  useLayoutEffect(() => () => capture.current(), []);
  useEffect(() => {
    const beforeNavigation = (event: MouseEvent) => {
      if ((event.target as Element)?.closest?.("a[href]") && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) capture.current();
    };
    document.addEventListener("click", beforeNavigation);
    return () => document.removeEventListener("click", beforeNavigation);
  }, []);

  function resumeReading(id: string, latest?: ThinkingMatterView, restoreMode = true) {
    setReceiptMotion(null);
    storedKey.current = id;
    const saved = readMatterReading(accountKey, id);
    toRestore.current = saved;
    const received = latest && hasSubmittedQuestion(latest, saved?.submitted) && latest.events.at(-1)?.kind !== "generation_failed" && !latest.matter.activeGeneration;
    const clearReceivedDraft = received && saved?.draft.trim() === saved?.submitted?.text;
    setDraft(clearReceivedDraft ? "" : saved?.draft ?? "");
    createIntent.current = !latest ? saved?.createIntent ?? null : null;
    turnIntent.current = received ? null : saved?.turnIntent ?? null;
    lastSubmission.current = received ? null : saved?.submitted ?? null;
    setFeedback(!clearReceivedDraft && (saved?.feedback ?? false));
    setFeedbackTarget(clearReceivedDraft ? undefined : saved?.feedbackTarget);
    if (restoreMode) onModeChange?.((!clearReceivedDraft && saved?.mode) || latest?.matter.mode || "brainstorm");
    setOpenedEvidence(saved?.expanded.filter(value => value.startsWith("event:")) ?? []);
    setEditing(Boolean(saved?.goal)); setEditGoal(saved?.goal?.text ?? ""); setEditVersion(saved?.goal?.version ?? 0);
    setCorrecting(Boolean(saved?.correction)); setCorrection(saved?.correction?.text ?? "");
    setCorrectionQuestion(saved?.correction?.question ?? ""); setCorrectionReason(saved?.correction?.reason ?? "");
    setCorrectionVersion(saved?.correction?.version ?? 0);
    if (saved) { setAnimateProgress(false); setProgressOpen(saved.progressOpen); }
    if (!latest) setAllowHistory(Boolean(saved?.newHistory));
  }
  const progressOpener = useRef<HTMLElement | null>(null);
  const closeProgress = useCallback(() => {
    setProgressOpen(false);
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body || !root.current) return;
      const fallback = root.current.querySelector<HTMLElement>('[data-think-focus="progress"]');
      (progressOpener.current?.isConnected ? progressOpener.current : fallback)?.focus({ preventScroll: true });
    });
  }, []);
  function showProgress(section?: string) {
    scopeTrigger.current = section ?? null;
    progressOpener.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    setAnimateProgress(true);
    setProgressOpen(true);
  }
  useEffect(() => {
    if (!progressOpen || !scopeTrigger.current) return;
    const target = root.current?.querySelector<HTMLElement>(`[data-progress="${scopeTrigger.current}"]`);
    scopeTrigger.current = null;
    if (!target) return;
    if (target instanceof HTMLDetailsElement) target.open = true;
    const trigger = target instanceof HTMLDetailsElement ? target.querySelector("summary") : target;
    trigger?.focus({ preventScroll: true });
    trigger?.scrollIntoView?.({ block: "nearest" });
  }, [progressOpen]);
  const updateFollowState = useCallback(() => {
    const element = messageViewport.current;
    if (!element) return;
    followsLatest.current = element.scrollHeight - element.scrollTop - element.clientHeight <= 96;
    if (followsLatest.current) setHasNewMessages(false);
  }, []);
  const scrollToLatest = useCallback(() => {
    const element = messageViewport.current;
    if (!element) return;
    followsLatest.current = true;
    setHasNewMessages(false);
    const reduceMotion = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (typeof element.scrollTo === "function") element.scrollTo({ behavior: reduceMotion ? "auto" : "smooth", top: element.scrollHeight });
    else element.scrollTop = element.scrollHeight;
  }, []);
  const startFeedback = useCallback((target?: MatterReading["feedbackTarget"]) => {
    setFeedback(true);
    setFeedbackTarget(target);
    setProgressOpen(false);
    window.requestAnimationFrame(() => document.getElementById("thinking-matter-draft")?.focus());
  }, []);
  const mounted = useRef(true);
  const lock = useRef(false);
  const requestVersion = useRef(0);
  const activeRequest = useRef<AbortController | null>(null);
  const readVersion = useRef(0);
  const selectedId = useRef<string | null>(null);
  const acceptedView = useRef<ThinkingMatterView | null>(null);
  const createIntent = useRef<{ signature: string; key: string } | null>(null);
  const turnIntent = useRef<{ signature: string; key: string } | null>(null);
  const mutationIntent = useRef<{ signature: string; key: string } | null>(null);
  const cardIntent = useRef<{ signature: string; key: string } | null>(null);
  const matterHasSources = view && (view.matter.linkedSources.length > 0 || view.events.some(event => event.sources.length));
  const sourceMatter = matterHasSources ? view.matter.id : "";
  const sourceCard = cardPreview?.id ?? "";
  const verifyScope = sourceMatter || sourceCard ? JSON.stringify([sourceMatter, sourceCard]) : "";
  const foreground = useThinkingSourceRecheck(verifyScope, busy || cancelling || loading, async signal => {
    // Wait for active writes and read only the same objects. A different selection
    // or a newer foreground verification invalidates these results.
    const revision = readVersion.current;
    const [next, preview] = await Promise.all([
      sourceMatter ? api.get(sourceMatter, signal) : null,
      sourceCard ? cardApi.getWorkingCard(sourceCard, signal).catch(reason => {
        if (cardIsGone(reason)) return null;
        throw reason;
      }) : null,
    ]);
    if (signal.aborted || !mounted.current || revision !== readVersion.current) return;
    if (sourceMatter && selectedId.current !== sourceMatter) return;
    if ((next && next.matter.id !== sourceMatter) || (preview && preview.card.id !== sourceCard)) throw new Error("资料未能核对");
    if (next) {
      seenReply.current = next.events.filter(isChatEvent).at(-1)?.id;
      accept(next);
    }
    if (sourceCard && !preview) {
      setAllowCard(false); setCardPreview(null); setCardError(unavailableCard);
    } else if (preview) {
      const { card } = preview;
      if (card.status !== "saved" || card.sourceUnavailable) {
        setAllowCard(false); setCardPreview(null); setCardError(unavailableCard);
      } else if (!cardPreview || card.version !== cardPreview.version || card.title !== cardPreview.title) {
        if (cardPreview?.version !== card.version) setAllowCard(false);
        setCardPreview({ id: card.id, title: card.title, version: card.version });
      }
    }
  });
  const sourcesUnverified = needsCheck || foreground.pending || foreground.failed;
  const beforeSourceCheck = useRef<{ element: string; matter: string | null } | null>(null);
  const wasVerifying = useRef(false);
  useLayoutEffect(() => {
    if (wasVerifying.current && !foreground.pending && !foreground.failed && document.activeElement === document.body) {
      const focus = beforeSourceCheck.current;
      if (focus && focus.matter === selectedId.current) {
        const target = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-think-focus]") ?? []).find(el => el.dataset.thinkFocus === focus.element);
        const fallback = progressOpen ? root.current?.querySelector<HTMLElement>('[role="dialog"] header button') : messageViewport.current;
        (target ?? fallback)?.focus({ preventScroll: true });
      }
    }
    wasVerifying.current = foreground.pending || foreground.failed;
  }, [foreground.pending, foreground.failed, progressOpen]);
  const foregroundNotice = foreground.failed ? <p role="status" className={styles.thinkingMatterNotice}>暂时无法核对资料。
    <button type="button" data-think-focus="recheck-materials" className={styles.secondaryButton} onClick={foreground.retry}>重新核对资料</button></p> : foreground.pending && progressOpen ? <p role="status" className={styles.thinkingMatterNotice}>正在核对讨论资料…</p> : null;

  function accept(next: ThinkingMatterView, expectedId: string | null = selectedId.current) {
    if (!mounted.current) return;
    if (expectedId && next.matter.id !== expectedId) throw new Error("返回的讨论与当前事项不一致，请重新读取进展。");
    if (acceptedView.current?.matter.id === next.matter.id && acceptedView.current.matter.version > next.matter.version) return;
    acceptedView.current = next;
    selectedId.current = next.matter.id;
    setCreating(false);
    setView(next);
    setMatters(current => [next.matter, ...current.filter(item => item.id !== next.matter.id)]);
    setAllowHistory(next.matter.contextMode !== "none");
    rememberMatter(next.matter.id);
  }

  async function readCard(id: string, signal: AbortSignal, open: boolean) {
    setCardPreview(null);
    setAllowCard(false);
    try {
      const { card } = await cardApi.getWorkingCard(id, signal);
      if (signal.aborted || !mounted.current) return;
      if (card.id === id && card.status === "saved" && !card.sourceUnavailable) {
        setCardPreview({ id: card.id, title: card.title, version: card.version });
        setCardError(null);
        if (open) setProgressOpen(true);
      } else setCardError(unavailableCard);
    } catch (reason) {
      if (!signal.aborted && mounted.current) setCardError(cardIsGone(reason) ? unavailableCard : "这张卡片目前无法核对，不会使用旧摘录。你仍可以直接讨论。");
    }
  }

  useEffect(() => {
    mounted.current = true;
    const controller = new AbortController();
    const initialVersion = readVersion.current;
    const persist = () => capture.current();
    window.addEventListener("pagehide", persist);
    async function initialize() {
      try {
        const cardId = requestedCard();
        const returnKey = returnPreviewKey();
        setReturnPreview(Boolean(returnKey && !requestedMatter()));
        const preview = cardId ? readCard(cardId, controller.signal, true) : Promise.resolve();
        const [saved] = await Promise.all([api.list(controller.signal), preview]);
        if (controller.signal.aborted) return;
        setMatters(saved);
        const id = requestedMatter() ?? (!returnKey && !cardId && saved.length === 1 && !readMatterReading(accountKey, "new")?.draft ? saved[0]?.id : undefined);
        if (id) {
          attemptedId.current = id;
          const next = await api.get(id, controller.signal);
          if (!controller.signal.aborted && initialVersion === readVersion.current) { accept(next, id); resumeReading(id, next, restoreModeOnLoad); }
        } else {
          const localKey = returnKey ?? (cardId ? `new-card:${cardId}` : "new");
          resumeReading(localKey, undefined, restoreModeOnLoad);
          setCreating(Boolean(returnKey) || saved.length === 0 && !cardId || Boolean(toRestore.current?.draft));
        }
      } catch (reason) {
        if (!controller.signal.aborted && initialVersion === readVersion.current) setError(reason instanceof Error ? reason.message : "暂时无法读取正在想的事。");
      } finally { if (!controller.signal.aborted && initialVersion === readVersion.current) setLoading(false); }
    }
    void initialize();
    return () => {
      persist(); window.removeEventListener("pagehide", persist);
      // The service interprets aborting a submitted turn as cancellation.
      // Reading another page must not issue that business command.
      mounted.current = false; controller.abort(); cardRead.current?.abort();
    };
    // The API is fixed for the lifetime of this account-scoped page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  useEffect(() => {
    if (loading || !cardPreview) return;
    const savedCard = readMatterReading(accountKey, storedKey.current ?? "")?.card;
    setAllowCard(savedCard?.id === cardPreview.id && savedCard.version === cardPreview.version);
  }, [cardPreview, loading, accountKey]);

  async function selectMatter(id: string, preserveDraft = false) {
    if (lock.current) return;
    const version = ++readVersion.current;
    const changed = selectedId.current !== id;
    if (changed) {
      capture.current(); storedKey.current = null;
      clearReturnRequest(); setReturnPreview(false);
      setView(null); setCreating(false); setProgressOpen(false);
      setDraft(""); setEditing(false); setCorrecting(false); setFeedback(false); setFeedbackTarget(undefined); setAllowCard(false);
      setNeedsCheck(false); setAllowHistory(false);
      selectedId.current = null;
    }
    attemptedId.current = id;
    setLoading(true);
    setError(null);
    setNotice(null);
    if (!preserveDraft && changed) { setEditing(false); setCorrecting(false); }
    try {
      const next = await api.get(id);
      if (mounted.current && version === readVersion.current) {
        accept(next, id);
        if (changed) resumeReading(id, next);
        if (!preserveDraft) setProgressOpen(false);
        setNeedsCheck(false);
        const sent = lastSubmission.current;
        if (sent && hasSubmittedQuestion(next, sent) && !next.matter.activeGeneration && next.events.at(-1)?.kind !== "generation_failed") {
          if (currentDraft.current.trim() === sent.text) { setDraft(""); setFeedback(false); setFeedbackTarget(undefined); }
          lastSubmission.current = null;
        }
      }
    } catch (reason) { if (mounted.current && version === readVersion.current) { setNeedsCheck(true); setError(reason instanceof Error ? reason.message : "暂时无法读取这件事。"); setProgressOpen(false); } }
    finally { if (mounted.current && version === readVersion.current) setLoading(false); }
  }

  async function refresh() {
    const id = attemptedId.current ?? selectedId.current;
    if (id) await selectMatter(id, true);
    else {
      setLoading(true);
      try {
        const list = await api.list();
        if (!mounted.current) return;
        setMatters(list); setNeedsCheck(false); setError(null);
        if (list.length === 0 && !requestedCard()) setCreating(true);
      }
      catch (reason) { setError(reason instanceof Error ? reason.message : "暂时无法读取进展。"); }
      finally { setLoading(false); }
    }
  }

  async function mutate(input: ThinkingMatterMutation) {
    if (!view || lock.current || loading || sourcesUnverified) return false;
    lock.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const { operationKey: _providedKey, ...intent } = input;
      const key = stableOperation(mutationIntent, JSON.stringify({ matterId: view.matter.id, ...intent }));
      const next = await api.mutate(view.matter.id, { ...input, operationKey: key });
      if (!mounted.current || selectedId.current !== view.matter.id) return false;
      const previousVersion = acceptedView.current?.matter.version ?? view.matter.version;
      accept(next);
      if (next.matter.version > previousVersion) {
        if (input.kind === "choice" && next.matter.userChoice.status === input.status && next.matter.userChoice.optionId === input.optionId) {
          setReceiptMotion({ matter: next.matter.id, target: "choice", kind: "progress" });
        } else if (input.kind === "adopt") {
          const adopted = next.matter.arrangements.find(item => item.suggestionId === input.suggestionId);
          if (adopted) setReceiptMotion({ matter: next.matter.id, target: adopted.id, kind: "progress" });
        }
      }
      setNotice(input.kind === "adopt" ? "已记下你的采纳，尚未标为执行或完成。"
        : input.kind === "reject" ? "已记下不采纳，原建议保留在历史里。"
          : input.kind === "status" ? (input.status === "paused" ? "已暂停，已有安排和讨论会保留。" : input.status === "archived" ? "已归档，原有讨论和安排会保留。" : "已恢复，可以继续讨论。")
            : input.kind === "edit" && input.contextMode !== undefined ? "已保存资料使用选择。"
              : input.kind === "choice" ? "已记录你的取舍与原因，助手建议没有替你做决定。"
                : input.kind === "correct" ? "已按你的更正更新当前理解，旧记录仍然保留。"
                  : input.kind === "comparison" ? "已保存方案比较，尚未替你作出选择。"
            : "已保存你的修改。");
      if (input.kind === "edit" && input.goal !== undefined) setEditing(false);
      if (input.kind === "correct" || input.kind === "retitle") setCorrecting(false);
      return true;
    } catch (reason) { if (mounted.current) { setNeedsCheck(true); setError(reason instanceof Error ? reason.message : "未能确认保存结果，请重新读取进展。"); setProgressOpen(false); } return false; }
    finally { lock.current = false; if (mounted.current) setBusy(false); }
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || lock.current || compose.current || sourcesUnverified || loading || cancelling || feedbackTargetChanged || (!view && !creating) || view && (view.matter.status !== "active" || ["unknown","running"].includes(view.matter.activeGeneration?.status ?? ""))) return;
    lock.current = true;
    scrollToLatest();
    const version = ++requestVersion.current;
    const controller = new AbortController();
    activeRequest.current = controller;
    setBusy(true);
    setReplyPending(true);
    setSubmitted(text);
    setError(null);
    setNotice(null);
    try {
      let current = view;
      if (!current) {
        const create = { question: text, mode, contextMode: allowHistory ? "personal" as const : "none" as const,
          ...(allowCard && cardPreview ? { sourceCardId: cardPreview.id, sourceCardVersion: cardPreview.version } : {}) };
        current = await api.create({ operationKey: stableOperation(createIntent, JSON.stringify(create)), ...create }, controller.signal);
        if (controller.signal.aborted || version !== requestVersion.current || !mounted.current) return;
        if (storedKey.current) clearMatterReading(accountKey, storedKey.current);
        storedKey.current = current.matter.id;
        attemptedId.current = current.matter.id;
        accept(current);
        if (mounted.current) { clearReturnRequest(); setReturnPreview(false); }
        if (mounted.current && allowCard && cardPreview) { clearCardRequest(); setCardPreview(null); setAllowCard(false); }
      }
      const turn = { expectedVersion: current.matter.version,
        text, mode, contextMode: allowHistory ? "personal" : "none", ...(feedback ? { feedback: true } : {}),
        ...(feedback && feedbackTarget ? { arrangementId: feedbackTarget.id, arrangementVersion: feedbackTarget.version } : {}),
      } as const;
      lastSubmission.current = { id: current.matter.id, version: current.matter.version, text };
      const next = await api.turn(current.matter.id, {
        operationKey: stableOperation(turnIntent, JSON.stringify({ matterId: current.matter.id, ...turn })), ...turn,
      }, controller.signal);
      if (controller.signal.aborted || version !== requestVersion.current || !mounted.current) return;
      markNewReply(next, acceptedView.current, feedback ? turn : undefined);
      accept(next);
      const receipt = next.events.at(-1);
      if (!next.matter.activeGeneration && receipt?.kind !== "generation_failed") {
        if (currentDraft.current.trim() === text) { setDraft(""); setFeedback(false); setFeedbackTarget(undefined); }
        lastSubmission.current = null;
      }
    } catch (reason) {
      if (controller.signal.aborted || version !== requestVersion.current || !mounted.current) return;
      if (reason instanceof ThinkingMattersApiError) setNeedsCheck(true);
      setError(reason instanceof Error ? reason.message : "这次回复未完成，请先重新读取进展。");
    } finally {
      if (version === requestVersion.current) { lock.current = false; activeRequest.current = null; if (mounted.current) { setBusy(false); setReplyPending(false); } }
    }
  }

  async function cancel() {
    if (!selectedId.current || cancelling || cancelLock.current) return;
    cancelLock.current = true;
    const id = selectedId.current;
    const observedId = view?.matter.activeGeneration?.id;
    const sent = lastSubmission.current;
    setCancelling(true);
    try {
      // Re-read the server version because a submitted turn may already have
      // saved the user's words while its reply is still running.
      const latest = await api.get(id);
      if (!mounted.current || id !== selectedId.current) return;
      const pendingGeneration = latest.matter.activeGeneration;
      if (!pendingGeneration) {
        // This GET can race the submitting connection. Abort only that
        // connection; never post an unbound cancellation to the matter.
        if (activeRequest.current) {
          ++requestVersion.current; activeRequest.current.abort(); activeRequest.current = null;
          lock.current = false; setBusy(false); setReplyPending(false);
        }
        accept(latest);
        setNeedsCheck(true);
        setError("当前没有可取消的回复，请重新读取本轮结果。");
        return;
      }
      const submittedTurn = Boolean(sent && latest.events.some(event =>
        (event.kind === "user_message" || event.kind === "feedback") && event.matterVersion === sent.version + 1 &&
        event.text === sent.text && event.data.generationId === pendingGeneration.id));
      if (observedId !== pendingGeneration.id && !submittedTurn) {
        accept(latest); setError("讨论进展已变化，请核对当前回复后再操作。"); return;
      }
      const next = await api.mutate(latest.matter.id, {
        operationKey: operationKey(), expectedVersion: latest.matter.version,
        kind: "cancel", generationId: pendingGeneration.id,
      });
      if (!mounted.current || id !== selectedId.current) return;
      ++requestVersion.current;
      activeRequest.current?.abort();
      activeRequest.current = null;
      lock.current = false;
      accept(next);
      setBusy(false);
      setReplyPending(false);
      setError(null);
      setNeedsCheck(false);
      setNotice("本次回复已取消，已保存的讨论仍然保留。");
    } catch (reason) { if (mounted.current) { setNeedsCheck(true); setError(reason instanceof Error ? reason.message : "取消结果尚未确认，请重新读取进展。"); } }
    finally { cancelLock.current = false; if (mounted.current) setCancelling(false); }
  }

  async function recover() {
    if (!view || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const next = await api.recover(view.matter.id, { operationKey: operationKey() });
      if (!mounted.current || selectedId.current !== view.matter.id) return;
      accept(next);
      setNeedsCheck(false);
      setNotice(next.matter.activeGeneration?.status === "unknown"
        ? "尚未找到已完成的回复，结果仍未确认；没有重新发起回复。"
        : "已核对本轮结果，没有重复生成。");
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : "暂时无法核对本轮结果，请稍后再核对。");
    } finally { lock.current = false; if (mounted.current) setBusy(false); }
  }

  async function associateCard() {
    if (!view || !cardPreview || !allowCard || lock.current || sourcesUnverified || loading) return;
    lock.current = true; setBusy(true); setError(null);
    try {
      const input = { expectedVersion: view.matter.version, cardId: cardPreview.id, cardVersion: cardPreview.version };
      const next = await api.linkCard(view.matter.id, { ...input, operationKey: stableOperation(cardIntent, JSON.stringify({ matterId: view.matter.id, ...input })) });
      if (!mounted.current || selectedId.current !== view.matter.id) return;
      accept(next); setCardPreview(null); setAllowCard(false); setProgressOpen(false); clearCardRequest();
      setNotice("已把这张卡片关联到当前事项，其他资料仍按你的许可使用。");
    } catch (reason) {
      if (mounted.current) {
        setError(reason instanceof Error ? reason.message : "这张卡片暂时无法关联，请重新核对。");
        setNeedsCheck(true); setProgressOpen(false);
        setAllowCard(false); setCardPreview(null); setCardError("请重新核对卡片和关联结果。");
      }
    }
    finally { lock.current = false; if (mounted.current) setBusy(false); }
  }

  async function unlinkCard(cardId: string) {
    if (!view || lock.current || sourcesUnverified) return;
    lock.current = true; setBusy(true); setError(null);
    try {
      const input = { expectedVersion: view.matter.version, cardId };
      const next = await api.unlinkCard(view.matter.id, { ...input, operationKey: stableOperation(cardIntent, JSON.stringify({ matterId: view.matter.id, ...input })) });
      if (!mounted.current || selectedId.current !== view.matter.id) return;
      accept(next); setNotice("已取消这张卡片与当前事项的关联，不再作为后续思考依据。");
    } catch (reason) { if (mounted.current) { setNeedsCheck(true); setError(reason instanceof Error ? reason.message : "暂时无法确认取消关联，请重新读取进展。"); setProgressOpen(false); } }
    finally { lock.current = false; if (mounted.current) setBusy(false); }
  }

  const matter = view?.matter;
  const generation = matter?.activeGeneration;
  const runningId = generation?.status === "running" ? generation.id : undefined;
  const [unverifiedReply, setUnverifiedReply] = useState("");
  const [checkAttempt, setCheckAttempt] = useState(0);
  useEffect(() => {
    const id = matter?.id, owner = matter?.accountId;
    if (!id || !runningId || busy || loading || cancelling) return;
    const revision = readVersion.current;
    const controller = new AbortController();
    let timer: number | undefined;
    let reading = false;
    function current() {
      return !controller.signal.aborted && mounted.current && readVersion.current === revision
        && !lock.current && selectedId.current === id && acceptedView.current?.matter.activeGeneration?.id === runningId;
    }
    async function check() {
      window.clearTimeout(timer);
      if (!current() || reading || document.hidden) return;
      reading = true;
      try {
        const latest = await api.get(id!, controller.signal);
        if (!current()) return;
        if (latest.matter.id !== id || latest.matter.accountId !== owner) throw new Error("本轮结果无法核对");
        const stillRunning = latest.matter.activeGeneration?.status === "running" && latest.matter.activeGeneration.id === runningId;
        if (!stillRunning && latest.matter.version >= acceptedView.current!.matter.version) {
          markNewReply(latest, acceptedView.current);
          accept(latest, id);
          setUnverifiedReply("");
          if (latest.events.at(-1)?.kind === "cancelled" && latest.events.at(-1)?.data.generationId === runningId) {
            setNotice("本次回复已取消，已保存的讨论仍然保留。");
          }
        } else {
          setUnverifiedReply("");
          timer = window.setTimeout(check, 1500);
        }
      } catch {
        if (current()) setUnverifiedReply(runningId!);
      } finally { reading = false; }
    }
    timer = window.setTimeout(check, checkAttempt ? 0 : 1000);
    document.addEventListener("visibilitychange", check);
    return () => { controller.abort(); window.clearTimeout(timer); document.removeEventListener("visibilitychange", check); };
    // The effect observes the one accepted generation. User input and poll results
    // are independent; typing never restarts a read or restores the saved mode.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, matter?.id, matter?.accountId, runningId, busy, loading, cancelling, checkAttempt]);
  const selectedArrangement = feedbackTarget && matter?.arrangements.find(item => item.id === feedbackTarget.id);
  const feedbackTargetChanged = Boolean(feedbackTarget && selectedArrangement?.version !== feedbackTarget.version);
  const latestEvent = view?.events.at(-1);
  const knownFailure = generation?.status === "known_failed"
    || (latestEvent?.kind === "generation_failed" && latestEvent.data.status === "known_failed");
  const suggestions = matter?.suggestions.filter(suggestion => suggestion.status === "proposed") ?? [];
  const conversation = view?.events.filter(isChatEvent) ?? [];
  const latestFeedback = [...(view?.events ?? [])].reverse().find(event => event.kind === "feedback");
  const inactive = Boolean(matter && matter.status !== "active");
  const readOnly = busy || sourcesUnverified || loading || cancelling;
  const choosing = !matter && !creating && !loading && !error;
  const recent = [...matters].filter(item => item.status !== "archived").sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const archived = [...matters].filter(item => item.status === "archived").sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));


  const latestMessage = conversation.at(-1);
  useEffect(() => {
    const id = matter?.id ?? null;
    if (loading) return;
    const saved = toRestore.current;
    if (saved) {
      toRestore.current = undefined;
      previousMatter.current = id;
      seenReply.current = latestMessage?.id;
      followsLatest.current = saved.follow;
      const frame = requestAnimationFrame(() => {
        const log = messageViewport.current, progress = progressBody();
        root.current?.querySelectorAll<HTMLDetailsElement>("details[data-section]").forEach(node => { if (saved.expanded.includes(node.dataset.section!)) node.open = true; });
        if (log) log.scrollTop = saved.messageTop;
        if (progress) progress.scrollTop = saved.progressTop;
        if (saved.focus) {
          const target = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-think-focus]") ?? []).find(el => el.dataset.thinkFocus === saved.focus);
          const fallback = saved.progressOpen ? root.current?.querySelector<HTMLElement>('[role="dialog"] header button') : log;
          (target ?? fallback)?.focus({ preventScroll: true });
        }
      });
      return () => cancelAnimationFrame(frame);
    }
    const contextChanged = previousMatter.current !== id;
    if (contextChanged) {
      previousMatter.current = id;
      followsLatest.current = true;
      setHasNewMessages(false);
      // A first exchange opens at the question, including on a narrow viewport.
      // Longer discussions resume at the latest turn when there is no saved read point.
      if (id && conversation.length <= 2 && messageViewport.current) {
        seenReply.current = latestMessage?.id;
        messageViewport.current.scrollTop = 0;
        updateFollowState();
        return;
      }
    }
    if (!contextChanged && seenReply.current === latestMessage?.id) return;
    seenReply.current = latestMessage?.id;
    if (!followsLatest.current) { if (latestMessage) setHasNewMessages(true); return; }
    const frame = window.requestAnimationFrame(() => { if (followsLatest.current) scrollToLatest(); });
    return () => window.cancelAnimationFrame(frame);
  }, [matter?.id, conversation.length, latestMessage?.id, latestMessage?.text, scrollToLatest, updateFollowState, loading]);
  const availableCards = matter?.linkedSources.filter(source => sourceAvailability(view, source) === "available").length ?? 0;
  const cardNotice = cardError && <ProductState title={cardError} tone="status" action={<button className={styles.secondaryButton} onClick={() => {
    const id = requestedCard(); if (!id) return;
    cardRead.current?.abort(); cardRead.current = new AbortController(); void readCard(id, cardRead.current.signal, true);
  }} type="button">重新核对卡片</button>} />;
  const count = availableCards + (!matter && allowCard && cardPreview ? 1 : 0);
  const materialScope = loading || foreground.pending ? "正在核对" : sourcesUnverified ? "待核对" : [count ? `${count} 张卡片` : "", allowHistory ? "可查日常卡片和记忆" : ""].filter(Boolean).join(" · ") || "仅本次讨论";
  const suggestedSteps = (items: typeof suggestions) => items.length ? <section data-source-detail aria-label="建议的下一步" className={styles.thinkingMatterSuggestions}>
    <p>采纳后记为你的安排。</p><ul>{items.map(suggestion => <li key={suggestion.id}><p>{suggestion.text}</p><div className={styles.thinkingMatterActions}>
      <button className={styles.primaryButton} disabled={readOnly || inactive} onClick={() => void mutate({ operationKey: operationKey(), expectedVersion: matter!.version, kind: "adopt", suggestionId: suggestion.id })} type="button">采纳这一步</button>
      <button className={styles.secondaryButton} disabled={readOnly || inactive} onClick={() => void mutate({ operationKey: operationKey(), expectedVersion: matter!.version, kind: "reject", suggestionId: suggestion.id })} type="button">不采纳</button>
    </div></li>)}</ul>
  </section> : null;

  return (
    <section aria-label="正在想的事" className={`${styles.thinkingMatters} ${look.workbench}`} ref={root}
      data-checking-materials={foreground.pending || foreground.failed}
      onFocusCapture={event => {
        const element = (event.target as HTMLElement).dataset.thinkFocus;
        beforeSourceCheck.current = element ? { element, matter: selectedId.current } : null;
      }}
      onClickCapture={event => {
        const link = (event.target as Element).closest<HTMLAnchorElement>("a[data-think-focus]");
        if (link && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && event.button === 0) {
          sourceFocus.current = link.dataset.thinkFocus;
          capture.current(sourceFocus.current);
        } else sourceFocus.current = undefined;
      }}>
      <header className={look.heading}>
        <div className={look.headingBar}>
          <p className={look.sectionName}>一起想</p>
          <div aria-label="讨论与事项管理" role="group" className={look.tools}
            onKeyDown={event => {
              if (event.key !== "Escape") return;
              const opened = event.currentTarget.querySelector<HTMLDetailsElement>("details[open]");
              if (opened) { event.stopPropagation(); opened.open = false; opened.querySelector("summary")?.focus(); }
            }}
            onBlur={event => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                event.currentTarget.querySelectorAll("details[open]").forEach(menu => menu.removeAttribute("open"));
            }}>
        <details className={look.switcher} name="thinking-management">
          <summary>切换事项<CardIcon name="chevron" /></summary>
          <div className={look.menu}>
            {recordPicker}
            <label>事项<select aria-label="选择正在想的事" disabled={busy || cancelling || (!matters.length && loading)} onChange={event => {
              if (!event.target.value) return;
              const menu = event.currentTarget.closest("details");
              if (menu) { menu.open = false; menu.querySelector("summary")?.focus({ preventScroll: true }); }
              void selectMatter(event.target.value);
            }} value={loading ? attemptedId.current ?? "" : matter?.id ?? ""}>
              <option value="">{creating ? "新的一件事" : "请选择一件事"}</option>
              {recent.length > 0 && <optgroup label="最近在想的事">{recent.map(item => <option key={item.id} value={item.id}>{item.question} · {STATUS[item.status]}</option>)}</optgroup>}
              {archived.length > 0 && <optgroup label="已归档的事">{archived.map(item => <option key={item.id} value={item.id}>{item.question}</option>)}</optgroup>}
            </select></label>
          </div>
        </details>
        <button className={look.iconControl} disabled={busy || cancelling || (!matters.length && loading)} onClick={() => {
          capture.current();
          const newKey = requestedCard() ? `new-card:${requestedCard()}` : "new";
          clearReturnRequest(); setReturnPreview(false);
          attemptedId.current = null; selectedId.current = null; setView(null);
          ++readVersion.current;
          resumeReading(newKey);
          const savedCard = toRestore.current?.card;
          setAllowCard(Boolean(cardPreview && savedCard?.id === cardPreview.id && savedCard.version === cardPreview.version));
          setCreating(true); setProgressOpen(false); setNeedsCheck(false); setLoading(false);
          mutationIntent.current = null;
          setError(null); setNotice(null); rememberMatter(null);
        }} aria-label="新建一件事" title="新建一件事" type="button"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round"><path d="M12 4v16M4 12h16" /></svg></button>
        {matter ? <details className={look.more} name="thinking-management"><summary aria-label="更多" title="更多"><CardIcon name="more" /></summary><div className={look.menu}>
          {matter.status === "archived" || matter.status === "resolved" ? <button className={styles.primaryButton} disabled={readOnly} onClick={() => void mutate({ operationKey: operationKey(), expectedVersion: matter.version, kind: "status", status: "active" })} type="button">重新打开这件事</button> : <button className={styles.secondaryButton} disabled={readOnly} onClick={() => void mutate({
            operationKey: operationKey(), expectedVersion: matter.version, kind: "status", status: matter.status === "paused" ? "active" : "paused",
          })} type="button">{matter.status === "paused" ? "继续这件事" : "先暂停这件事"}</button>}
          {matter.status !== "archived" ? <button className={styles.secondaryButton} disabled={readOnly} onClick={() => void mutate({ operationKey: operationKey(), expectedVersion: matter.version, kind: "status", status: "archived" })} type="button">归档这件事</button> : null}
        </div></details> : null}
          </div>
        </div>
        <div className={look.topicLine}>
          <h1>{matter?.question || (loading ? "正在读取讨论…" : choosing ? "正在想的事" : "从一件在意的事聊起")}</h1>
          <button aria-label="进展与资料" aria-expanded={progressOpen} aria-haspopup="dialog" data-think-focus="progress"
            className={look.progressButton} onClick={() => showProgress()} type="button">
            进展{matter && matter.arrangements.length > 0 ? ` · ${matter.arrangements.length} 项安排` : ""}<CardIcon name="arrow" />
          </button>
        </div>
      </header>
      <section aria-label="一起想的讨论" className={`${styles.thinkingMatterBody} ${styles.thinkingMatterConversation} ${look.conversation}`}>
        <div className={styles.thinkingMatterMessageArea}>
          <div aria-label="这件事的对话" className={styles.thinkingMatterMessages} role="log" aria-live="polite" onScroll={updateFollowState} ref={messageViewport} tabIndex={0}>
            {returnPreview && <ThinkingReturnPreview canUseTopic={!draft.trim() && !busy && !loading} onUseTopic={topic => {
              setDraft(current => current.trim() ? current : topic);
              document.getElementById("thinking-matter-draft")?.focus({ preventScroll: true });
            }} />}
            {choosing && <section aria-label="最近在想的事" className={look.recent}>
              <h2>最近在想的事</h2>
              {recent.slice(0, 8).map(item => <button key={item.id} type="button" onClick={() => void selectMatter(item.id)}>
                <span>{item.question}</span><small>{STATUS[item.status]} · 更新于 <time dateTime={item.updatedAt}>{formatUpdated(item.updatedAt)}</time></small><CardIcon name="arrow" />
              </button>)}
              {archived.length > 0 && <details data-section="archived"><summary>已归档的事 · {archived.length}</summary>
                {archived.map(item => <button key={item.id} type="button" onClick={() => void selectMatter(item.id)}><span>{item.question}</span><CardIcon name="arrow" /></button>)}
              </details>}
            </section>}
            {loading ? <ProductState title="正在读取已保存的讨论…" tone="loading" /> : null}
            {conversation.length ? conversation.map(event => <article data-speaker={event.kind} data-think-receipt={event.kind === "assistant_message" || event.kind === "feedback" ? event.id : undefined} data-sourced={event.sources.length > 0 && event.kind === "assistant_message"} className={event.kind === "assistant_message" || event.kind === "comparison_edited" ? styles.thinkingMatterAssistant : styles.thinkingMatterUser} key={event.id}>
              <small>{event.kind === "assistant_message" ? event.sources.length && foreground.pending ? "一起想 · 正在核对资料" : event.sources.length && foreground.failed ? "一起想 · 资料尚未核对" : "一起想" : event.kind === "comparison_edited" ? "已保存" : event.kind === "feedback" ? feedbackLabel(matter, event.data.arrangementId) : "你"}</small><div className={look.messageCopy}>{event.text.split(/\n\s*\n/u).map((paragraph, i) => <p key={i}>{paragraph}</p>)}</div>
              {event.kind === "assistant_message" && event.sources.length ? <div className={look.evidence}>
                <button data-think-focus={`evidence-${event.id}`} className={look.disclosure} aria-expanded={openedEvidence.includes(`event:${event.id}`)} aria-controls={`sources-${event.id}`}
                  onClick={() => setOpenedEvidence(current => current.includes(`event:${event.id}`) ? current.filter(id => id !== `event:${event.id}`) : [...current, `event:${event.id}`])} type="button">查看本轮依据 · {event.sources.length}<CardIcon name="chevron" /></button>
                <div id={`sources-${event.id}`} className={look.expand} data-open={openedEvidence.includes(`event:${event.id}`)} aria-hidden={!openedEvidence.includes(`event:${event.id}`)} inert={!openedEvidence.includes(`event:${event.id}`)}>
                  <div><SourceLinks context="reply" event={event} needsCheck={sourcesUnverified} checking={foreground.pending} /></div>
                </div></div> : null}
            </article>) : null}
            {replyPending ? <div className={look.pending} role="status"><span>本轮已提交，正在一起想…</span><p>{submitted}</p></div> : null}
          </div>
          {hasNewMessages ? <button className={styles.thinkingMatterLatestMessage} onClick={scrollToLatest} type="button">有新回复，回到最新</button> : null}
        </div>
        <div className={`${styles.thinkingMatterComposerArea} ${look.composerArea}`}>
          {!progressOpen && foregroundNotice}
          {runningId && !replyPending ? <p className={styles.thinkingMatterNotice} role="status">{unverifiedReply === runningId
            ? <>暂时无法核对本轮结果。<button type="button" className={styles.secondaryButton} onClick={() => setCheckAttempt(n => n + 1)}>重新核对本轮</button></>
            : "本轮正在生成回复…"}</p> : null}
          {feedbackTargetChanged && <p role="status" className={styles.thinkingMatterNotice}>这项安排已变化，请在进展与资料中重新选择。反馈草稿已保留。</p>}
          {error ? <ProductState action={<button className={styles.secondaryButton} disabled={busy} onClick={() => void refresh()} type="button">重新读取进展</button>} title={error} tone="error" /> : null}
          {notice ? <p className={styles.thinkingMatterNotice} role="status">{notice}</p> : null}
          {!progressOpen && cardNotice}
          {generation?.status === "unknown" ? <ProductState title="这次回复的结果尚未确认" description="不会自动重发。可以核对已保存的结果，或取消本次回复后再继续。" action={<div className={styles.thinkingMatterActions}>
          <button className={styles.secondaryButton} disabled={busy || cancelling} onClick={() => void recover()} type="button">核对本轮结果</button>
          <button className={styles.secondaryButton} disabled={busy || cancelling} onClick={() => void cancel()} type="button">取消本次回复</button>
        </div>} />
          : knownFailure && !replyPending ? <ProductState title="这次回复未完成" description="原问题和反馈已保留，你可以补充问题继续讨论；不会自动重新发送。" /> : null}
        {inactive ? <p className={styles.thinkingMatterNotice}>{matter?.status === "archived" ? "这件事已归档；重新打开后可以继续，原有历史会保留。" : matter?.status === "resolved" ? "你已将这件事标为已解决；重新打开后可以继续，原有历史会保留。" : "这件事暂时放下了；恢复后可以继续讨论，原有历史会保留。"}</p> : null}
          {matter || creating || loading ? <form className={styles.thinkingComposer} onSubmit={event => void send(event)}>
          <label className={feedback ? styles.thinkingMatterDraftLabel : styles.visuallyHidden} htmlFor="thinking-matter-draft">{feedbackTarget ? feedbackLabel(matter, feedbackTarget.id) : feedback ? "反馈实际情况" : matter ? "继续一起想" : "你正在想什么"}</label>
          <textarea disabled={loading || inactive} id="thinking-matter-draft" data-think-focus="draft" rows={2} maxLength={8000} onChange={event => setDraft(event.target.value)}
            onCompositionStart={() => { compose.current = true; }} onCompositionEnd={() => { compose.current = false; }}
            onKeyDown={event => {
              if (event.key !== "Enter" || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || compose.current) return;
              if (window.matchMedia?.("(hover: none) and (pointer: coarse)").matches) return;
              event.preventDefault(); event.currentTarget.form?.requestSubmit();
            }}
            placeholder={feedback ? "写下实际发生的情况…" : matter ? "接着聊，或补充你的想法…" : "写下一个问题，或两个想比较的方向"} value={draft} />
          <div>{modePicker}<button className={look.scopeButton} data-think-focus="scope" onClick={() => showProgress("scope")} type="button">资料 · {materialScope}<CardIcon name="chevron" /></button>
            {feedback ? <button className={styles.secondaryButton} disabled={busy} onClick={() => { setFeedback(false); setFeedbackTarget(undefined); }} type="button">改为普通讨论</button> : null}
            {replyPending || generation?.status === "running" ? <button className={styles.secondaryButton} disabled={cancelling || !matter} onClick={() => void cancel()} type="button">{cancelling ? "正在取消…" : "取消本次回复"}</button> : null}
            <small id="thinking-matter-keys" className={look.keys}>Enter 发送 · Shift + Enter 换行</small>
            <button className={look.send} aria-describedby="thinking-matter-keys" disabled={readOnly || inactive || feedbackTargetChanged || !draft.trim() || generation?.status === "unknown" || generation?.status === "running"} type="submit">{busy ? (replyPending ? "正在一起想…" : "正在保存…") : feedback ? "提交反馈并继续想" : matter ? "发送" : "开始一起想"}<span aria-hidden="true">↑</span></button>
          </div>
        </form> : null}
        </div>
      </section>
      <ThinkingProgressDrawer open={progressOpen} animate={animateProgress} onClose={closeProgress} title={matter?.question}>
        {progressOpen && foregroundNotice}
        {matter && view ? <ThinkingComparison accountKey={accountKey} memory={comparisonDraft} busy={readOnly || inactive} key={matter.id} onMutate={mutate} view={view} /> : null}
        <section aria-label="下一步" data-progress="steps" tabIndex={-1}>
          <h3>下一步</h3>
          {matter?.arrangements.length ? <ul aria-label="已采纳的安排" data-next-step="" data-source-detail>
            {matter.arrangements.map(arrangement => <li key={arrangement.id} data-think-receipt={arrangement.id}>
              <p>{arrangement.text}</p><small>{ARRANGEMENT_STATUS[arrangement.status]}</small>
              <button type="button" disabled={readOnly || inactive} onClick={() => startFeedback({ id: arrangement.id, version: arrangement.version })}>反馈这项安排 <span aria-hidden="true">→</span></button>
            </li>)}
          </ul> : null}
          {suggestions.length > 0 && <><h4>待采纳的建议</h4>{suggestedSteps(suggestions)}</>}
          {!suggestions.length && !matter?.arrangements.length && <p>暂时没有安排。</p>}
          {latestFeedback && <section aria-label="最近反馈"><h4>最近反馈</h4><p>{latestFeedback.text}</p><time dateTime={latestFeedback.createdAt}>{formatUpdated(latestFeedback.createdAt)}</time></section>}
          {matter && <details data-section="general-feedback"><summary>其他反馈</summary>
            <button data-subtle-action="" type="button" disabled={readOnly || inactive} onClick={() => startFeedback()}>反馈实际情况</button>
          </details>}
        </section>
        <section aria-label="资料使用范围">
          <h3>资料范围</h3><p>{materialScope}</p>
          {progressOpen && cardNotice}
          <details data-section="scope-settings" data-progress="scope" open={cardPreview ? true : undefined}>
            <summary>查看资料范围</summary>
                {cardPreview ? <section aria-label="从日常卡片继续想" className={styles.thinkingMatterUnderstanding}>
              <h4>从一张卡片继续想</h4><p>{foreground.pending ? "正在核对卡片…" : foreground.failed ? "这张卡片尚未核对。" : cardPreview.title}</p>
              <p>选择已有事项，或新建一件事；只有你明确允许后，这张卡片才会进入该事项的思考背景。</p>
              <label className={styles.thinkingMatterHistory}><input data-think-focus="allow-linked-card" checked={allowCard} disabled={readOnly} onChange={event => setAllowCard(event.target.checked)} type="checkbox" />允许这件事使用这张卡片</label>
              {matter ? <button className={styles.primaryButton} disabled={readOnly || !allowCard || inactive} onClick={() => void associateCard()} type="button">关联到这件事</button> : <button className={styles.secondaryButton} disabled={readOnly} onClick={() => { setCreating(true); setProgressOpen(false); window.requestAnimationFrame(() => document.getElementById("thinking-matter-draft")?.focus()); }} type="button">在新事项中一起想</button>}
            </section> : null}
            {matter?.linkedSources.length ? <section aria-label="明确关联的卡片" className={styles.thinkingMatterLinkedSources}>
              <h4>这件事使用的卡片</h4>
              <ul>{matter.linkedSources.filter(source => source.kind === "card").map((source, index) => {
                const availability = sourcesUnverified ? undefined : sourceAvailability(view, source);
                return <li key={source.sourceId}>
                  {availability === "available" ? <Link href={matterSourcePath(reflectionCardPath(source.sourceId), matter.id)} data-think-focus={`linked-${source.sourceId}`} prefetch={false}>日常卡片 {index + 1}</Link>
                    : <span className={styles.thinkingSourceUnavailable}>日常卡片 {index + 1} · {availability === "unavailable" ? "来源已失效或已撤回" : "来源尚未核对"}</span>}
                  <button className={styles.secondaryButton} disabled={readOnly} onClick={() => void unlinkCard(source.sourceId)} type="button">取消关联卡片 {index + 1}</button>
                </li>;
              })}</ul>
            </section> : null}
            <p>关联一张卡片只允许使用该卡片。其他历史资料由你另行决定是否允许。</p>
            <label className={styles.thinkingMatterHistory}><input data-think-focus="allow-history" checked={allowHistory} disabled={readOnly} onChange={event => {
                        const allowed = event.target.checked;
                        if (matter) void mutate({ operationKey: operationKey(), expectedVersion: matter.version, kind: "edit", contextMode: allowed ? "personal" : "none" });
                        else setAllowHistory(allowed);
                      }} type="checkbox" />允许按需参考我的日常卡片和记忆</label><p>讨论与进展保存在这件事里，不会自动写入长期记忆或办公待办。</p>
            {conversation.some(event => event.kind === "assistant_message" && event.sources.length) ? <section aria-label="讨论依据" className={look.historySources}><h4>讨论依据</h4>{conversation.filter(event => event.kind === "assistant_message" && event.sources.length).map(event => <div key={event.id}><p>这轮回复的依据 · <time dateTime={event.createdAt}>{formatUpdated(event.createdAt)}</time></p><SourceLinks event={event} context="progress" needsCheck={sourcesUnverified} checking={foreground.pending} /></div>)}</section> : null}
          </details>
        </section>
        {matter && <details data-extra-progress="" data-section="understanding" open={editing || correcting ? true : undefined}>
          <summary>当前理解与目标</summary>
            <section aria-label="当前理解" className={styles.thinkingMatterUnderstanding}>
            <div className={styles.thinkingMatterSectionTitle}><h3>当前理解</h3>
              <div className={styles.thinkingMatterActions}>
                <button className={styles.secondaryButton} disabled={readOnly || inactive} onClick={() => { setEditGoal(matter.goal); setEditVersion(matter.version); setEditing(!editing); setCorrecting(false); }} type="button">修改目标</button>
                <button className={styles.secondaryButton} disabled={readOnly || inactive} onClick={() => { setCorrection(matter.understanding); setCorrectionVersion(matter.version); setCorrectionReason(""); setCorrectionQuestion(""); setCorrecting(!correcting); setEditing(false); }} type="button">纠正当前理解</button>
              </div>
            </div>
            {matter.goal ? <p>你希望：{matter.goal}</p> : null}
            <p data-source-detail>{matter.understanding || "先从你的问题聊起，你可以随时补充或纠正。"}</p>
            {matter.judgments.length ? <details data-source-detail><summary>还待确认的判断</summary><ul>{matter.judgments.map((judgment, index) => <li key={`${index}-${judgment}`}>{judgment}</li>)}</ul></details> : null}
            {editing ? <form className={styles.thinkingMatterEdit} onSubmit={event => {
              event.preventDefault(); if (editVersion === matter.version) void mutate({ operationKey: operationKey(), expectedVersion: editVersion, kind: "edit", goal: editGoal });
            }}><label>当前目标<textarea maxLength={8000} onChange={event => setEditGoal(event.target.value)} value={editGoal} /></label>
              {editVersion !== matter.version ? <p role="status">进展已更新，当前草稿已保留。请取消编辑，再根据最新内容修改。</p> : null}
              <div className={styles.thinkingMatterActions}><button className={styles.primaryButton} disabled={readOnly || editVersion !== matter.version} type="submit">保存目标</button><button className={styles.secondaryButton} onClick={() => setEditing(false)} type="button">取消修改</button></div>
            </form> : null}
            {correcting ? <form className={styles.thinkingMatterEdit} onSubmit={event => {
              event.preventDefault();
              if (correctionVersion !== matter.version) return;
              const question = correctionQuestion.trim(), understanding = correction.trim();
              const edit = { operationKey: operationKey(), expectedVersion: correctionVersion, reason: correctionReason };
              if (question && (!understanding || understanding === matter.understanding)) {
                void mutate({ ...edit, kind: "retitle", question });
              } else {
                void mutate({ ...edit, kind: "correct", understanding, ...(question ? { comparisonQuestion: question } : {}) });
              }
            }}><label>更正后的理解<textarea maxLength={8000} onChange={event => setCorrection(event.target.value)} value={correction} /></label>
              <label>更正说明（可不填）<textarea maxLength={8000} onChange={event => setCorrectionReason(event.target.value)} value={correctionReason} /></label>
              {matter.comparison ? <label>同时更正比较题目（可不填）<input maxLength={8000} onChange={event => setCorrectionQuestion(event.target.value)} value={correctionQuestion} /></label> : null}
              {correctionVersion !== matter.version ? <p role="status">进展已更新，当前草稿已保留。请取消编辑，再根据最新内容修改。</p> : null}
              <div className={styles.thinkingMatterActions}><button className={styles.primaryButton} disabled={readOnly || (!correction.trim() && !correctionQuestion.trim()) || correctionVersion !== matter.version} type="submit">保存更正</button><button className={styles.secondaryButton} onClick={() => setCorrecting(false)} type="button">取消更正</button></div>
            </form> : null}
          </section>
        </details>}
        {view && view.events.length ? <details className={styles.thinkingMatterHistoryDetails} data-section="history"><summary>查看这件事的完整记录</summary><ol>{view.events.map(event => <li key={event.id} data-source-detail={event.sources.length || event.kind === "adopted" ? true : undefined}><time dateTime={event.createdAt}>{new Date(event.createdAt).toLocaleString("zh-CN")}</time><p>{event.text || "已记录本次状态变化。"}</p></li>)}</ol></details> : null}
      </ThinkingProgressDrawer>
    </section>
  );
}
