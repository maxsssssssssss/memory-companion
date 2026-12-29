"use client";

import { storeDailyReading } from "@/lib/client/draft-revocation";
import Link from "next/link";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { createDailyReflectionApi, DailyReflectionApiError } from "@/lib/client/daily-reflection-api";
import type { DailyReflectionSaveIntent, DailyReflectionSessionValue } from "@/lib/client/daily-reflection-session";
import type { DailyReflectionCardDecision, DailyReflectionCardView, DailyReflectionDetailResponse, DailyReflectionWorkingCardDetailView } from "@/lib/domain/daily-reflection-api";

import { formatTimestamp } from "../date-companion/companion-transcript";
import {
  confirmsReadingWorkingCard,
  readingDisplayText,
  readingSourceLabels,
  readingSourceLines,
  saveReflectionReadingCard,
  verifyReflectionReadingSave,
  type ReadingSavePhase,
  type ReadingSaveResult
} from "./reflection-reading-data";
import { CardIcon, CardTitleText } from "./cards-a/card-look";
import cardLook from "./cards-a/card-look.module.css";
import { candidateSelection, ReflectionCandidateReview, type CandidateWorkflow } from "./reflection-candidate-review";
import { reflectionCardPath } from "./reflection-product";
import { ReadingIcon, ReflectionReadingQuotes, ReflectionReadingSource, type ReadingSource } from "./reflection-reading-source";
import styles from "./reflection-reading-result.module.css";

const kindLabels = { insight: "洞察", open_question: "问题", decision: "决定", user_action: "行动" };
const provenanceLabels = { ai_inference: "整理中的推断 · 需要核对", unknown: "来源性质待核对" };
const api = createDailyReflectionApi();

type WorkingState = NonNullable<DailyReflectionDetailResponse["workingCards"]>[number];
type Draft = {
  title: string;
  text: string;
  baseTitle?: string;
  baseText?: string;
  start: number;
  end: number;
  direction: "forward" | "backward" | "none";
  scroll: number;
};
type LocalReading = {
  drafts: Record<string, Draft>;
  choices: Record<string, boolean>;
  quotes: Record<string, boolean>;
  saves: Partial<Record<string, "failed" | "unconfirmed">>;
  editingId: string | null;
  expanded: boolean;
  scroll: number;
};

function emptyReading(): LocalReading {
  return { drafts: {}, choices: {}, quotes: {}, saves: {}, editingId: null, expanded: false, scroll: 0 };
}

function loadReading(key: string): LocalReading {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? "null") as Partial<LocalReading> | null;
    return saved ? { ...emptyReading(), ...saved } : emptyReading();
  } catch {
    return emptyReading();
  }
}

function storeReading(key: string, value: LocalReading) {
  try { storeDailyReading(key, JSON.stringify(value)); } catch { /* Reading still works without storage. */ }
}

function canSelect(card: DailyReflectionCardView, working: WorkingState | undefined) {
  return card.reviewStatus !== "excluded" && (!working || working.status === "generated" || working.status === "review_pending");
}

function baseChanged(draft: Draft, shown: { title: string; text: string }) {
  return draft.baseTitle !== undefined && (shown.title !== draft.baseTitle || shown.text !== draft.baseText);
}

export function ReflectionReadingResult({ detail, workflow, candidateWorkflow, accountId, onToday, initialSegmentId, reviewCardId, onReturnToCard, onReturnToMemory, onReturnToReview, onReturnToThink, arrival = false, readFailed = false }: {
  detail: DailyReflectionDetailResponse;
  workflow?: Pick<DailyReflectionSessionValue, "detail" | "operation" | "errorMessage" | "finalizeReceiptPending" | "reload" | "updateCard" | "saveWorkingCard" | "finalize">;
  candidateWorkflow?: CandidateWorkflow;
  accountId: string;
  onToday: () => void;
  initialSegmentId?: string | null;
  reviewCardId?: string;
  onReturnToCard?: () => void;
  onReturnToMemory?: () => void;
  onReturnToReview?: () => void;
  onReturnToThink?: () => void;
  arrival?: boolean;
  readFailed?: boolean;
}) {
  const reflectionId = detail.reflection.id;
  const storageKey = `daily-brief.reflection.reading.v1:${encodeURIComponent(accountId)}:${reflectionId}`;
  const [local, setLocal] = useState(emptyReading);
  const localRef = useRef(local);
  const [result, setResult] = useState(detail);
  const resultRef = useRef(detail);
  const [workingStates, setWorkingStates] = useState<Record<string, WorkingState>>(() => Object.fromEntries((detail.workingCards ?? []).map((item) => [item.id, item])));
  const [working, setWorking] = useState<Record<string, DailyReflectionWorkingCardDetailView>>({});
  const [workingReadError, setWorkingReadError] = useState<string[]>([]);
  const [workingReadAttempt, setWorkingReadAttempt] = useState(0);
  const [actionsId, setActionsId] = useState<string | null>(null);
  const [source, setSource] = useState<ReadingSource | null>(null);
  const [activeSave, setActiveSave] = useState<string | null>(null);
  const [busy, setBusy] = useState<"save" | "edit" | "verify" | "review" | "finalize" | null>(null);
  const [feedback, setFeedback] = useState("");
  const [fieldError, setFieldError] = useState("");
  const [reviewFeedback, setReviewFeedback] = useState("");
  const [reviewTarget, setReviewTarget] = useState<string>();
  const [celebrate, setCelebrate] = useState<string | null>(null);
  const operation = useRef<AbortController | null>(null);
  const page = useRef<HTMLElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const sourceTrigger = useRef<HTMLElement | null>(null);
  const sourceScroll = useRef(0);
  const sourceGeneration = useRef(0);
  const workflowRef = useRef(workflow);
  workflowRef.current = workflow;
  const handledSource = useRef<string | null>(null);
  const composing = useRef(false);
  const readStorage = useRef(false);
  const cards = useMemo(() => [...result.cards].sort((left, right) => left.rank - right.rank || left.id.localeCompare(right.id)), [result.cards]);
  const lines = useMemo(() => readingSourceLines(result), [result]);
  const sourceOrigin = result.effectiveOrigin ?? result.reflection.sourceOrigin;
  const sourceLabel = sourceOrigin === "user_reflection" || sourceOrigin === "direct_conversation"
    ? readingSourceLabels[sourceOrigin] : readingSourceLabels.unknown;
  const recordedAt = result.upload?.recordingDate;
  const duration = result.upload?.durationSeconds;
  const adapter = result.processingPlan && "inputAdapter" in result.processingPlan ? result.processingPlan.inputAdapter : null;
  const inputLabel = adapter === "browser_recorder" ? "浏览器录音" : adapter === "toy_sync" ? "玩偶录音" : result.upload?.originalName;
  const editingId = local.editingId;

  function changeLocal(patch: Partial<LocalReading>, persist = true) {
    const next = { ...localRef.current, ...patch };
    localRef.current = next;
    setLocal(next);
    if (persist) storeReading(storageKey, next);
  }

  function applyWorkingStates(incoming: readonly WorkingState[]) {
    setWorkingStates((current) => {
      let next = current;
      for (const state of incoming) {
        if (current[state.id] && current[state.id].version >= state.version) continue;
        if (next === current) next = { ...current };
        next[state.id] = state;
      }
      return next;
    });
  }

  function applyResult(incoming: DailyReflectionDetailResponse) {
    if (incoming.reflection.id !== reflectionId) return;
    applyWorkingStates(incoming.workingCards ?? []);
    if (incoming.reflection.version < resultRef.current.reflection.version) return;
    resultRef.current = incoming;
    setResult(incoming);
  }

  function applyWorkingCard(card: DailyReflectionWorkingCardDetailView) {
    applyWorkingStates([card]);
    setWorking((current) => {
      if (current[card.id] && current[card.id].version > card.version) return current;
      return { ...current, [card.id]: card };
    });
  }

  useLayoutEffect(() => { applyResult(detail); }, [detail]);

  useLayoutEffect(() => {
    const saved = loadReading(storageKey);
    const draft = saved.editingId ? saved.drafts[saved.editingId] : null;
    if (saved.editingId && (!draft || !resultRef.current.cards.some((card) => card.id === saved.editingId))) {
      saved.editingId = null;
    }
    localRef.current = saved;
    setLocal(saved);
    readStorage.current = true;
    const frame = requestAnimationFrame(() => {
      window.scrollTo({ top: saved.scroll, behavior: "instant" });
      if (!saved.editingId && !initialSegmentId && document.activeElement === document.body) title.current?.focus({ preventScroll: true });
    });
    let scrollTimer: number | undefined;
    function readPoint() {
      localRef.current = { ...localRef.current, scroll: window.scrollY };
      storeReading(storageKey, localRef.current);
    }
    function onScroll() {
      window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(readPoint, 150);
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pagehide", readPoint);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(scrollTimer);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("pagehide", readPoint);
      operation.current?.abort();
      operation.current = null;
    };
  }, [storageKey]);

  useEffect(() => {
    if (!actionsId) return;
    function dismissOutside(event: PointerEvent) {
      if (event.target instanceof Element && event.target.closest("[data-entry-menu]")?.getAttribute("data-entry-menu") === actionsId) return;
      setActionsId(null);
    }
    document.addEventListener("pointerdown", dismissOutside);
    return () => document.removeEventListener("pointerdown", dismissOutside);
  }, [actionsId]);

  useEffect(() => {
    const required = Object.values(workingStates).filter((state) => state.status === "saved" && (working[state.id]?.version ?? -1) < state.version);
    if (!required.length) return;
    const controller = new AbortController();
    void Promise.all(required.map(async (state) => {
      try {
        const { card } = await api.getWorkingCard(state.id, controller.signal);
        return confirmsReadingWorkingCard(card, reflectionId, state.id) ? card : null;
      } catch {
        return null;
      }
    })).then((loaded) => {
      if (controller.signal.aborted) return;
      loaded.forEach((card) => { if (card) applyWorkingCard(card); });
      setWorkingReadError((list) => [
        ...list.filter((id) => !required.some((state) => state.id === id)),
        ...required.filter((_, index) => !loaded[index]).map((state) => state.id)
      ]);
    });
    return () => controller.abort();
  }, [reflectionId, working, workingStates, workingReadAttempt]);

  useEffect(() => {
    const ids = Object.keys(localRef.current.saves).filter((id) => localRef.current.saves[id] === "unconfirmed");
    if (readStorage.current && ids.length) void verifySaves(ids, false);
  }, [storageKey]);

  useLayoutEffect(() => {
    if (!initialSegmentId || handledSource.current === initialSegmentId || !lines.some((line) => line.id === initialSegmentId)) return;
    handledSource.current = initialSegmentId;
    setSource({ key: initialSegmentId, segmentId: initialSegmentId, returnToOrigin: Boolean(onReturnToCard || onReturnToMemory || onReturnToReview || onReturnToThink) });
  }, [initialSegmentId, lines, onReturnToCard, onReturnToMemory, onReturnToReview, onReturnToThink]);

  useLayoutEffect(() => {
    if (!reviewCardId || localRef.current.editingId) return;
    const frame = requestAnimationFrame(() => {
      const target = Array.from(page.current?.querySelectorAll<HTMLElement>("[data-card-id]") ?? [])
        .find((node) => node.dataset.cardId === reviewCardId);
      target?.scrollIntoView({ block: "nearest", behavior: "instant" });
      target?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [reviewCardId]);

  useLayoutEffect(() => {
    if (source || !editingId || !editor.current) return;
    const draft = localRef.current.drafts[editingId];
    if (!draft) return;
    editor.current.focus({ preventScroll: true });
    editor.current.setSelectionRange(draft.start, draft.end, draft.direction);
    editor.current.scrollTop = draft.scroll;
  }, [editingId, source]);

  useEffect(() => {
    if (!celebrate) return;
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (preference.matches || document.hidden) return;
    const mark = [...(page.current?.querySelectorAll<HTMLElement>("[data-reading-success]") ?? [])]
      .find((node) => node.dataset.readingSuccess === celebrate);
    const animation = mark?.animate?.([
      { opacity: .65, transform: "scale(.94)" }, { opacity: 1, transform: "scale(1)" }
    ], { duration: 220, easing: "cubic-bezier(.23,1,.32,1)" });
    function stopDecorativeMotion() { if (preference.matches || document.hidden) animation?.cancel(); }
    preference.addEventListener("change", stopDecorativeMotion);
    document.addEventListener("visibilitychange", stopDecorativeMotion);
    return () => {
      animation?.cancel();
      preference.removeEventListener("change", stopDecorativeMotion);
      document.removeEventListener("visibilitychange", stopDecorativeMotion);
    };
  }, [celebrate]);

  function begin(kind: NonNullable<typeof busy>) {
    if (operation.current) return null;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(kind);
    return controller;
  }

  function end(controller: AbortController) {
    if (operation.current !== controller) return;
    operation.current = null;
    setBusy(null);
  }

  function markSave(id: string, phase: ReadingSavePhase) {
    const saves = { ...localRef.current.saves };
    // Persist uncertainty before send so a reload reads truth before allowing another attempt.
    if (phase === "saving" || phase === "unconfirmed") saves[id] = "unconfirmed";
    else if (phase === "failed") saves[id] = "failed";
    else delete saves[id];
    changeLocal({ saves });
  }

  function settleSave(id: string, saved: ReadingSaveResult) {
    if (saved.card) applyWorkingCard(saved.card);
    markSave(id, saved.phase);
  }

  async function verifySaves(ids: readonly string[], announce: boolean) {
    const controller = begin("verify");
    if (!controller) return;
    let remaining = 0;
    try {
      for (const id of ids) {
        if (!resultRef.current.cards.some((item) => item.id === id)) { markSave(id, "pending"); continue; }
        const saved = await verifyReflectionReadingSave(api, reflectionId, id, controller.signal);
        if (controller.signal.aborted) return;
        settleSave(id, saved);
        if (saved.phase === "unconfirmed") remaining++;
        if (saved.unauthorized) {
          setFeedback("登录已失效，请重新登录后核对保存结果。");
          return;
        }
      }
      if (announce) setFeedback(remaining ? "部分保存结果仍未确认，请稍后再核对。" : "已按服务器状态核对保存结果。");
    } finally {
      end(controller);
    }
  }

  function isSelected(card: DailyReflectionCardView) {
    return canSelect(card, workingStates[card.id]) && (local.choices[card.id] ?? card.displayTier === "primary");
  }

  async function saveSelection(pointer: boolean) {
    if (localRef.current.editingId) return;
    const items = cards.filter((card) => isSelected(card) && localRef.current.saves[card.id] !== "unconfirmed");
    if (!items.length) return;
    const controller = begin("save");
    if (!controller) return;
    setFeedback("");
    setCelebrate(null);
    let succeeded = 0;
    let failed = 0;
    let unknown = 0;
    let conflict = false;
    let lastNewlySaved: string | null = null;
    try {
      for (const card of items) {
        setActiveSave(card.id);
        markSave(card.id, "saving");
        const saved = await saveReflectionReadingCard(api, reflectionId, card.id, card.version, controller.signal);
        if (controller.signal.aborted) return;
        settleSave(card.id, saved);
        if (saved.phase === "saved") {
          succeeded++;
          if (saved.written) lastNewlySaved = card.id;
        } else if (saved.phase === "unconfirmed") unknown++;
        else failed++;
        conflict ||= Boolean(saved.conflict);
        if (saved.unauthorized) {
          setFeedback("登录已失效，请重新登录后核对保存结果。");
          return;
        }
      }
      if (conflict) {
        try { const next = await api.get(reflectionId, controller.signal); if (!controller.signal.aborted) applyResult(next); }
        catch { /* Retain the current readable result and per-item status. */ }
        if (controller.signal.aborted) return;
      }
      if (pointer && lastNewlySaved) setCelebrate(lastNewlySaved);
      const summary = succeeded > 0 ? `已保存 ${succeeded} 张卡片。` : "";
      setFeedback(`${summary}${conflict ? "条目有更新，请核对当前版本再重试。" : failed ? "部分条目尚未保存，可以重试。" : ""}${unknown ? "有条目的保存结果尚未确认，请先核对。" : ""}`);
    } finally {
      if (!controller.signal.aborted) setActiveSave(null);
      end(controller);
    }
  }

  function displayed(card: DailyReflectionCardView) {
    const saved = working[card.id];
    return saved?.status === "saved"
      ? { title: saved.title, text: saved.content }
      : readingDisplayText(card);
  }

  function updateDraft(id: string, patch: Partial<Draft>, persist = true) {
    const current = localRef.current.drafts[id];
    if (!current) return;
    changeLocal({ drafts: { ...localRef.current.drafts, [id]: { ...current, ...patch } } }, persist);
  }

  function startEditing(card: DailyReflectionCardView) {
    setActionsId(null);
    const text = displayed(card);
    const draft = localRef.current.drafts[card.id] ?? {
      ...text, baseTitle: text.title, baseText: text.text, start: text.text.length, end: text.text.length, direction: "none", scroll: 0
    };
    setFeedback("");
    setFieldError("");
    changeLocal({ editingId: card.id, drafts: { ...localRef.current.drafts, [card.id]: draft } });
  }

  function finishEditing(id: string) {
    const drafts = { ...localRef.current.drafts };
    delete drafts[id];
    setFieldError("");
    changeLocal({ drafts, editingId: null });
    requestAnimationFrame(() => {
      const trigger = [...(page.current?.querySelectorAll<HTMLButtonElement>("[data-entry-menu] > button") ?? [])]
        .find((node) => node.parentElement?.dataset.entryMenu === id);
      (trigger ?? title.current)?.focus({ preventScroll: true });
    });
  }

  async function applyEditing(card: DailyReflectionCardView) {
    if (composing.current) return;
    const draft = localRef.current.drafts[card.id];
    const title = draft?.title.trim();
    const text = draft?.text.trim();
    if (!title || !text) { setFieldError("请填写标题和正文。"); return; }
    const saved = working[card.id]?.status === "saved" ? working[card.id] : null;
    const state = workingStates[card.id];
    if (state?.status === "saved" && (!saved || saved.version !== state.version)) return;
    if (state?.status === "archived" || state?.status === "removed") return;
    if (title.length > 240 || text.length > (saved ? 20_000 : 4_000)) { setFieldError("文字超出可保存的长度。"); return; }
    const baseline = saved ? { title: saved.title, text: saved.content } : readingDisplayText(card);
    if (draft && baseChanged(draft, baseline)) return;
    if (title === baseline.title && text === baseline.text) { finishEditing(card.id); return; }
    const controller = begin("edit");
    if (!controller) return;
    setFieldError("");
    let submittedConfirmed = false;
    let editingConflict = false;
    try {
      if (saved) {
        const { card: response } = await api.updateWorkingCard(card.id, { expectedVersion: saved.version, title, content: text }, controller.signal);
        if (controller.signal.aborted) return;
        if (confirmsReadingWorkingCard(response, reflectionId, card.id)) {
          applyWorkingCard(response);
          submittedConfirmed = response.status === "saved" && response.title === title && response.content === text;
        }
      } else {
        const updated = await api.updateCards(reflectionId, {
          expectedVersion: resultRef.current.reflection.version,
          cards: [{ cardId: card.id, reviewStatus: card.reviewStatus, userTitle: title, userText: text }]
        }, controller.signal);
        if (controller.signal.aborted) return;
        const current = resultRef.current;
        const byId = new Map(current.cards.map((item) => [item.id, item] as const));
        const updatedCards = updated.cards.flatMap((item) => {
          const previous = byId.get(item.id);
          return previous ? [{ ...item, evidence: previous.evidence }] : [];
        });
        const response = updatedCards.find((item) => item.id === card.id);
        applyResult({ ...current, reflection: updated.reflection, cards: updatedCards });
        submittedConfirmed = response?.userTitle === title && response.userText === text;
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      editingConflict = error instanceof DailyReflectionApiError && error.status === 409;
    }
    try {
      if (!submittedConfirmed) {
        if (saved) {
          const { card: response } = await api.getWorkingCard(card.id, controller.signal);
          if (controller.signal.aborted) return;
          if (confirmsReadingWorkingCard(response, reflectionId, card.id)) {
            applyWorkingCard(response);
            submittedConfirmed = response.status === "saved" && response.title === title && response.content === text;
          }
        } else {
          const next = await api.get(reflectionId, controller.signal);
          if (controller.signal.aborted) return;
          applyResult(next);
          const response = next.cards.find((item) => item.id === card.id);
          submittedConfirmed = response?.userTitle === title && response.userText === text;
        }
      }
    } catch { /* If truth is unavailable, keep the edit and let the user retry. */ }
    finally {
      if (!saved && submittedConfirmed && !controller.signal.aborted) await workflowRef.current?.reload(reflectionId);
      end(controller);
    }
    if (controller.signal.aborted) return;
    const latest = localRef.current.drafts[card.id];
    if (submittedConfirmed && latest?.title.trim() === title && latest.text.trim() === text && !composing.current) {
      finishEditing(card.id);
    } else if (submittedConfirmed) {
      updateDraft(card.id, { baseTitle: title, baseText: text }, !composing.current);
      setFieldError("上一版修改已保存。你刚输入的内容还未提交。");
    } else {
      setFieldError(editingConflict ? "这条内容有更新。当前草稿已保留，核对后可再保存。" : "修改尚未确认。当前草稿已保留。");
    }
  }

  function showSource(next: ReadingSource, trigger: HTMLElement) {
    sourceGeneration.current++;
    const editingCard = localRef.current.editingId;
    const editingField = editingCard ? editor.current : null;
    if (editingField && editingCard) {
      // Selection events can follow a pointer click or an IME commit. Capture the
      // live field before opening the modal so delayed events cannot lose the range.
      updateDraft(editingCard, {
        text: editingField.value,
        start: editingField.selectionStart,
        end: editingField.selectionEnd,
        direction: editingField.selectionDirection,
        scroll: editingField.scrollTop
      });
    }
    sourceTrigger.current = trigger;
    sourceScroll.current = window.scrollY;
    changeLocal({ scroll: sourceScroll.current });
    const uploadId = resultRef.current.upload?.id ?? lines[0]?.uploadId;
    setSource(!next.external && uploadId
      ? { ...next, external: { reflectionId, uploadId } } : next);
  }

  function closeSource() {
    const returnToOrigin = onReturnToThink ?? onReturnToReview ?? onReturnToMemory ?? onReturnToCard;
    if (returnToOrigin && source?.returnToOrigin) {
      returnToOrigin();
      return;
    }
    const generation = ++sourceGeneration.current;
    setSource(null);
    requestAnimationFrame(() => {
      if (!page.current || sourceGeneration.current !== generation) return;
      if (sourceTrigger.current) window.scrollTo({ top: sourceScroll.current, behavior: "instant" });
      if (!localRef.current.editingId && sourceTrigger.current?.isConnected) sourceTrigger.current.focus({ preventScroll: true });
      sourceTrigger.current = null;
    });
  }

  async function currentWorkflow(controller: AbortController) {
    const review = workflowRef.current;
    if (!review || review.operation !== "idle" || review.detail?.reflection.id !== reflectionId) return;
    if (review.detail.reflection.version !== resultRef.current.reflection.version) {
      await review.reload(reflectionId);
      if (!controller.signal.aborted) setReviewFeedback("已重新读取这次复盘，请核对后再继续。");
      return;
    }
    return review;
  }

  async function changeReview(card: DailyReflectionCardView, reviewStatus: DailyReflectionCardDecision["reviewStatus"], actionClaimed?: boolean) {
    if (workflowRef.current?.finalizeReceiptPending) return;
    const controller = begin("review");
    if (!controller) return;
    setReviewFeedback("");
    setReviewTarget(card.id);
    try {
      const review = await currentWorkflow(controller);
      if (!review || controller.signal.aborted) return;
      const text = { userTitle: card.userTitle, userText: card.userText };
      if (reviewStatus === "kept" && card.reviewStatus !== "kept" && !workingStates[card.id]) {
        if (!await review.saveWorkingCard(card.id, text) || controller.signal.aborted) return;
      }
      await review.updateCard({ cardId: card.id, reviewStatus, ...text,
        ...(actionClaimed === undefined ? {} : { actionClaimed }) });
    } finally {
      end(controller);
    }
  }

  async function completeReview(intent: DailyReflectionSaveIntent) {
    if (workflowRef.current?.finalizeReceiptPending) return;
    const controller = begin("finalize");
    if (!controller) return;
    setReviewFeedback("");
    setReviewTarget(undefined);
    try {
      const review = await currentWorkflow(controller);
      if (review && !controller.signal.aborted) await review.finalize(intent);
    } finally {
      end(controller);
    }
  }

  const selected = cards.filter(isSelected);
  const unknownIds = cards.filter((card) => local.saves[card.id] === "unconfirmed" && canSelect(card, workingStates[card.id])).map((card) => card.id);
  const savedCount = cards.filter((card) => workingStates[card.id]?.status === "saved").length;
  const isInReading = (card: DailyReflectionCardView) => card.displayTier === "primary" || editingId === card.id
    || reviewCardId === card.id || card.reviewStatus === "kept" || workingStates[card.id]?.status === "saved";
  const moreCount = cards.filter((card) => !isInReading(card)).length;
  const visibleCards = cards.filter((card) => local.expanded || isInReading(card));
  const status = result.reflection.status;
  const reviewing = status === "review_pending";
  const pendingReceipt = reviewing || status === "admission_failed" ? workflow?.finalizeReceiptPending : undefined;
  const pendingLabel = pendingReceipt === "retain_selected" ? "发布结果待核对" : "完成结果待核对";
  const workflowBusy = Boolean(workflow && workflow.operation !== "idle");
  const controlsBusy = Boolean(busy || workflowBusy || readFailed);
  const completionAvailable = Boolean(workflow && reviewing);
  const retained = cards.filter((card) => card.reviewStatus === "kept");
  const savedTextDiffers = (card: DailyReflectionCardView) => {
    const saved = working[card.id];
    const content = readingDisplayText(card);
    return saved?.status === "saved" && (saved.title !== content.title || saved.content !== content.text);
  };
  const invalidRetained = retained.some((card) => (card.cardKind === "user_action" && !card.actionClaimed)
    || !card.evidence.length || savedTextDiffers(card) || (workingStates[card.id]?.status === "saved" && !working[card.id]) || unknownIds.includes(card.id));
  // Earlier records were reviewed as candidates. Keep their IDs and decisions on the candidate API.
  const candidateRecord = cards.length === 0 && result.candidates.length > 0;
  const candidateChoices = candidateSelection(candidateRecord ? result.candidates : []);
  const retainedTitles = candidateRecord ? candidateChoices.retained.map(item => ({ id: item.id, title: item.userText ?? item.proposedText }))
    : retained.map(card => ({ id: card.id, title: readingDisplayText(card).title }));
  const completed = status === "completed";
  const ownerCard = status === "admission_failed"
    ? cards.find(card => result.admissionResults.some(item => item.candidateId === card.id && item.errorCode === "verify_fact_owner"))
    : undefined;
  const confirmation = result.confirmation && "saveIntent" in result.confirmation ? result.confirmation.saveIntent : null;
  const resultLabel = completed ? "已完成" : pendingReceipt ? pendingLabel : status === "admission_failed" ? "长期使用未完成"
    : reviewing ? "待确认" : "正在确认";

  return <section
    ref={page}
    id="result"
    className={`${cardLook.look} ${styles["result-page"]}`}
    aria-labelledby="reading-result-title"
    data-task-id={reflectionId}
    data-reading-arrival={arrival || undefined}
    onClickCapture={(event) => {
      // Enable the CSS transitions without re-rendering a controlled checkbox
      // between its native click and React's bubbling change event.
      event.currentTarget.dataset.readingInteractive = "true";
    }}
    onKeyDown={(event) => {
      if (event.target instanceof HTMLButtonElement && event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
    }}
  >
    <button type="button" className={styles["result-back"]} onClick={() => {
      changeLocal({ scroll: window.scrollY });
      (onReturnToThink ?? onReturnToReview ?? onReturnToMemory ?? onReturnToCard ?? onToday)();
    }}><span><ReadingIcon name="back" /></span>{onReturnToThink ? "返回一起想" : onReturnToReview ? "返回回看" : onReturnToMemory ? "返回记忆详情" : onReturnToCard ? "返回卡片" : "返回今天"}</button>
    <header className={styles["result-heading"]}>
      <h1 ref={title} id="reading-result-title" tabIndex={-1} data-result-title>整理结果</h1>
      <div className={styles["result-meta"]}>
        {recordedAt && <time dateTime={recordedAt}>{recordedAt.replaceAll("-", ".")}</time>}
        {typeof duration === "number" && Number.isFinite(duration) && <span>{formatTimestamp(duration)}</span>}
        <span className={styles["result-complete"]}>{completed && <span className={styles["result-check"]}><ReadingIcon name="check" /></span>}{resultLabel}</span>
      </div>
      <p className={styles["result-source-name"]}>{sourceLabel}{inputLabel && ` · ${inputLabel}`}</p>
    </header>
    <section className={styles["result-sheet"]} aria-labelledby="result-entries-title">
      <div className={styles["result-sheet-heading"]}>
        <h2 id="result-entries-title">{cards.length || candidateRecord ? "复盘条目" : "这次没有可保存的条目"}</h2>
        {lines.length > 0 && <button type="button" className={styles["result-link"]} onClick={(event) =>
          showSource({ key: "transcript", segmentId: null }, event.currentTarget)}>查看文字稿 <ReadingIcon name="arrow" /></button>}
      </div>
      {(onReturnToThink || onReturnToMemory || onReturnToReview) && initialSegmentId && !lines.some((line) => line.id === initialSegmentId) && !readFailed &&
        <p className={styles["result-notice"]} role="status">这段原话已无法定位。{onReturnToThink ? "仍可返回一起想。" : onReturnToReview ? "仍可返回回看。" : "仍可返回记忆详情。"}</p>}
      {readFailed && <div role="status" className={styles["result-roundtrip-notice"]}>
        <span>暂时无法读取新版本，当前显示上次的内容。</span>
        <button type="button" className={styles["result-link"]} disabled={Boolean(busy || workflowBusy)} onClick={() => void workflow?.reload(reflectionId)}>重新读取</button>
      </div>}
      {candidateRecord && candidateWorkflow && <ReflectionCandidateReview detail={result} workflow={candidateWorkflow}
        busy={controlsBusy || Boolean(pendingReceipt)} onSource={(id, trigger) => showSource({ key: id, segmentId: id }, trigger)} />}
      {cards.length > 0 && <>
      <ol className={styles["result-items"]}>
        {visibleCards.map((card) => {
          const state = workingStates[card.id];
          const saved = state?.status === "saved";
          const active = activeSave === card.id;
          const phase: ReadingSavePhase = saved ? "saved" : active ? "saving" : local.saves[card.id] ?? "pending";
          const editing = editingId === card.id;
          const draft = local.drafts[card.id];
          const shown = displayed(card);
          const needsReview = Boolean(draft && baseChanged(draft, shown));
          const mayEdit = saved
            ? working[card.id]?.version === state.version
            : reviewing && !pendingReceipt && state?.status !== "archived" && state?.status !== "removed" && card.reviewStatus !== "excluded";
          const quoteId = `result-quote-${card.id}`;
          const quotesOpen = local.quotes[card.id] ?? false;
          const work = working[card.id];
          const evidence = work?.evidence ?? card.evidence;
          const kept = card.reviewStatus === "kept";
          const canReview = completionAvailable && card.reviewStatus !== "excluded" && state?.status !== "archived" && state?.status !== "removed";
          const reviewingThis = busy === "review" && reviewTarget === card.id;
          const reviewError = reviewTarget === card.id && (reviewFeedback || workflow?.errorMessage);
          const differentWorkingText = savedTextDiffers(card);
          const canKeep = Boolean(card.evidence.length) && (card.cardKind !== "user_action" || card.actionClaimed)
            && !differentWorkingText && (!saved || Boolean(work));
          const admission = result.admissionResults.find((item) => item.candidateId === card.id);
          const provenance = card.epistemicStatus === "ai_inference" || card.epistemicStatus === "unknown" ? provenanceLabels[card.epistemicStatus] : "";
          return <li className={styles["result-item"]} key={card.id} data-card-id={card.id} data-save-status={phase}
            data-source-review={card.id === reviewCardId ? "true" : undefined} tabIndex={card.id === reviewCardId ? -1 : undefined}>
            {reviewing ? <label className={styles["result-choice"]}>
              <input type="checkbox" checked={isSelected(card) || saved} disabled={!canSelect(card, state) || controlsBusy} aria-label={`${saved ? "已保存" : "选择"}：${shown.title}`} onChange={(event) => {
                changeLocal({ choices: { ...localRef.current.choices, [card.id]: event.target.checked } });
                setFeedback("");
              }} />
              <ReadingIcon name="check" />
            </label> : <span aria-hidden="true" />}
            <div className={styles["result-item-main"]}>
              <div className={styles["result-title-block"]}>
                <div className={styles["result-item-heading"]}>
                  <span className={styles["result-kind"]}>{kindLabels[card.cardKind]}</span>
                  {saved ? <span className={styles["result-item-status"]} data-reading-success={card.id}><ReadingIcon name="check" />已存为卡片</span>
                    : state?.status === "archived" || state?.status === "removed" ? <span className={styles["result-item-status"]}>{state.status === "archived" ? "卡片已归档" : "卡片已移除"}</span>
                    : phase !== "pending" && <span className={styles["result-item-status"]} data-tone={phase}>{phase === "saving" ? "正在保存" : phase === "failed" ? "保存未完成" : "保存结果未确认"}</span>}
                </div>
                {!editing && <h3><CardTitleText title={shown.title} /></h3>}
                {mayEdit && !editing && <div className={styles["result-menu"]} data-entry-menu={card.id}
                  onBlur={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget)) setActionsId(current => current === card.id ? null : current);
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "Escape" || actionsId !== card.id) return;
                    event.stopPropagation();
                    setActionsId(null);
                    event.currentTarget.querySelector("button")?.focus({ preventScroll: true });
                  }}>
                  <button type="button" className={styles["result-more-actions"]} aria-label={`条目操作：${shown.title}`} aria-expanded={actionsId === card.id}
                    aria-controls={`reading-actions-${card.id}`} onClick={() => setActionsId(current => current === card.id ? null : card.id)}>
                    <CardIcon name="more" />
                  </button>
                  <div id={`reading-actions-${card.id}`} hidden={actionsId !== card.id} className={styles["result-edit-menu"]}>
                    <button data-reading-edit={card.id} type="button" disabled={controlsBusy || Boolean(editingId) || phase === "unconfirmed"}
                      onClick={() => startEditing(card)}><ReadingIcon name="edit" />修改</button>
                  </div>
                </div>}
              </div>
              {editing && draft ? <div className={styles["result-editor"]}>
                <label>标题<input aria-label="修改条目标题" maxLength={240} value={draft.title}
                  onCompositionStart={() => { composing.current = true; }}
                  onCompositionEnd={(event) => { composing.current = false; updateDraft(card.id, { title: event.currentTarget.value }); }}
                  onChange={(event) => updateDraft(card.id, { title: event.target.value }, !composing.current)} /></label>
                <label>正文<textarea ref={editor} aria-label="修改条目正文" maxLength={saved ? 20_000 : 4_000} value={draft.text}
                  onCompositionStart={() => { composing.current = true; }}
                  onCompositionEnd={(event) => { composing.current = false; const node = event.currentTarget; updateDraft(card.id, { text: node.value, start: node.selectionStart, end: node.selectionEnd, direction: node.selectionDirection, scroll: node.scrollTop }); }}
                  onChange={(event) => { const node = event.currentTarget; updateDraft(card.id, { text: node.value, start: node.selectionStart, end: node.selectionEnd, direction: node.selectionDirection, scroll: node.scrollTop }, !composing.current); }}
                  onSelect={(event) => {
                    if (source) return;
                    const node = event.currentTarget;
                    updateDraft(card.id, { start: node.selectionStart, end: node.selectionEnd, direction: node.selectionDirection, scroll: node.scrollTop }, !composing.current);
                  }}
                  onScroll={(event) => {
                    const current = localRef.current.drafts[card.id];
                    if (current && current.scroll !== event.currentTarget.scrollTop) updateDraft(card.id, { scroll: event.currentTarget.scrollTop }, !composing.current);
                  }}
                /></label>
                {fieldError && <p className={styles["result-field-error"]} role="alert">{fieldError}</p>}
                {needsReview && busy !== "edit" && <details className={styles["result-edit-conflict"]}>
                  <summary>这条内容有更新，查看当前保存的版本</summary>
                  <strong>{shown.title}</strong>
                  <p>{shown.text}</p>
                  <button type="button" className={styles["result-link"]} onClick={() => {
                    updateDraft(card.id, { baseTitle: shown.title, baseText: shown.text });
                    setFieldError("");
                  }}>保留我的草稿，继续修改</button>
                </details>}
                <div className={styles["result-editor-tools"]}>
                  <button type="button" className={styles["result-link"]} aria-expanded={quotesOpen} aria-controls={quoteId} onClick={() => changeLocal({ quotes: { ...localRef.current.quotes, [card.id]: !localRef.current.quotes[card.id] } })}>查看原话 <ReadingIcon name="chevron" /></button>
                  <button type="button" className={styles["result-link"]} disabled={controlsBusy} onClick={() => finishEditing(card.id)}>取消修改</button>
                  <button type="button" className={styles["result-primary"]} disabled={controlsBusy || !mayEdit || needsReview} onClick={() => void applyEditing(card)}>{busy === "edit" ? "正在保存修改" : "保存修改"}</button>
                </div>
              </div> : <>
                <p className={styles["result-text"]}>{shown.text}</p>
                {(provenance || card.cardKind === "user_action" && !card.actionClaimed) && <p className={styles["result-provenance"]}>
                  {provenance && <span>{provenance}</span>}{card.cardKind === "user_action" && !card.actionClaimed && <span>尚未认领为行动</span>}
                </p>}
                <div className={styles["result-actions"]}>
                  <div className={styles["result-source-actions"]}>
                    <button type="button" aria-expanded={quotesOpen} aria-controls={quoteId} onClick={() => changeLocal({ quotes: { ...localRef.current.quotes, [card.id]: !localRef.current.quotes[card.id] } })}><ReadingIcon name="quote" />查看原话 <ReadingIcon name="chevron" /></button>
                    {saved && <Link className={styles["result-link"]} href={reflectionCardPath(card.id)} prefetch={false}>查看卡片 <ReadingIcon name="arrow" /></Link>}
                    {workingReadError.includes(card.id) && <button type="button" onClick={() => setWorkingReadAttempt((attempt) => attempt + 1)}>重读已保存版本</button>}
                  </div>
                  {canReview && <div className={styles["result-retain"]}>
                    {card.cardKind === "user_action" && <label className={styles["result-claim"]}>
                      <input type="checkbox" checked={card.actionClaimed} disabled={controlsBusy || Boolean(editingId) || Boolean(pendingReceipt)}
                        onChange={(event) => void changeReview(card, card.reviewStatus, event.currentTarget.checked)} />这是我要做的
                    </label>}
                    <button type="button" className={styles["result-retain-button"]} aria-pressed={kept} disabled={controlsBusy || Boolean(editingId) || Boolean(pendingReceipt) || phase === "unconfirmed" || (!kept && !canKeep)}
                      onClick={() => void changeReview(card, kept ? (card.displayTier === "more" ? "not_proposed" : "pending") : "kept")}>
                      <svg className={styles["result-retain-mark"]} viewBox="0 0 24 24" fill="currentColor" stroke="currentColor"
                        strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true"><path d="M6 5a1.5 1.5 0 0 1 1.5-1.5h9A1.5 1.5 0 0 1 18 5v15l-6-3.9L6 20Z" /></svg>
                      {kept ? "取消长期选择" : "长期记住"}
                    </button>
                  </div>}
                </div>
                {canReview && (kept || reviewingThis || reviewError || differentWorkingText) && <div className={styles["result-review-feedback"]}>
                  {kept && <span>已选入长期范围</span>}
                  {reviewingThis && <span role="status">正在保存选择…</span>}
                  {reviewError && <span role="alert" className={styles["result-field-error"]}>{reviewError}</span>}
                  {differentWorkingText && <span>工作卡版本和复盘条目不同，请先核对原条目。</span>}
                </div>}
              </>}
              <ReflectionReadingQuotes id={quoteId} open={quotesOpen} evidence={local.quotes[card.id] === undefined ? [] : evidence}
                lines={lines} unavailable={work?.sourceUnavailable} reflectionId={reflectionId} showSource={showSource} />
              {completed && confirmation === "retain_selected" && admission && <p className={styles["result-notice"]}>
                {result.revokedCandidateIds?.includes(card.id) ? "长期使用已撤回" : admission.status === "admitted" || admission.status === "already_admitted" ? "已长期记住" : "这条内容未发布到长期记忆"}
              </p>}
            </div>
          </li>;
        })}
      </ol>
      {moreCount > 0 && <div className={styles["result-more"]}><button type="button" className={styles["result-link"]} aria-expanded={local.expanded} onClick={() => changeLocal({ expanded: !local.expanded })}>{local.expanded ? "收起更多内容" : `再看看另外 ${moreCount} 条`}</button></div>}
      {reviewing && <footer className={styles["result-save-area"]}>
        <div className={styles["result-save-row"]}>
          <p className={styles["result-save-label"]}>{selected.length ? `已选 ${selected.length} 条` : savedCount ? `已保存 ${savedCount} 张卡片` : "还没有选择内容"}</p>
          <button type="button" className={styles["result-primary"]} disabled={controlsBusy || Boolean(editingId) || !selected.some((item) => !unknownIds.includes(item.id))} onClick={(event) => void saveSelection(event.detail > 0)}>
            {busy === "save" ? "正在保存" : selected.some((card) => local.saves[card.id] === "failed") ? "重试保存剩余卡片" : !selected.length && savedCount ? "卡片已保存" : "保存所选卡片"}
          </button>
        </div>
        <p className={styles["result-save-note"]}>未选内容仍留在这次整理中。保存卡片不会自动长期记住。</p>
        <div className={styles["result-save-feedback"]} data-tone={unknownIds.length ? "error" : undefined} role="status" aria-live="polite">
          {feedback || (unknownIds.length && busy !== "save" ? "有条目的保存结果尚未确认。" : "")}
          {unknownIds.length > 0 && busy !== "save" && <button type="button" className={styles["result-link"]} disabled={controlsBusy} onClick={() => void verifySaves(unknownIds, true)}>核对保存结果</button>}
        </div>
      </footer>}
    </>}
    </section>
    {(completionAvailable || !reviewing) && <section className={`${styles["result-sheet"]} ${styles["result-finish"]}`} aria-labelledby="result-finish-title" data-source-review-completion={reviewCardId ? "true" : undefined}>
      <h2 id="result-finish-title">{completionAvailable ? "完成这次复盘" : completed ? "本次复盘已完成" : resultLabel}</h2>
      {completionAvailable ? <>
        <p className={styles["result-finish-summary"]}>已选择 <strong>{retainedTitles.length} 条</strong>长期使用内容。</p>
        {retainedTitles.length > 0 && <ul className={styles["result-retained-list"]}>{retainedTitles.map(item => <li key={item.id}>{item.title}</li>)}</ul>}
        <p className={styles["result-finish-note"]}>「仅复盘」保留复盘和已保存的卡片，此次不会开启长期使用。{cards.length > 0 && "完成并长期记住会处理上面明确选择的条目。"}</p>
        {candidateChoices.missingEvidence && <p className={styles["result-field-error"]}>有已选择的手写内容没有原话，只能随本次复盘保存。</p>}
        {invalidRetained && <p className={styles["result-field-error"]}>部分已选条目需要核对原话、卡片版本或行动归属。可先调整长期范围。</p>}
        <div className={styles["result-finish-actions"]}>
          <button type="button" className={styles["result-secondary"]} disabled={controlsBusy || Boolean(editingId) || Boolean(pendingReceipt)} onClick={() => void completeReview("recap_only")}>仅复盘</button>
          <button type="button" className={styles["result-primary"]} disabled={controlsBusy || Boolean(editingId) || Boolean(pendingReceipt) || !retainedTitles.length || candidateChoices.missingEvidence || invalidRetained}
            onClick={() => void completeReview("retain_selected")}>完成这次复盘并长期记住</button>
        </div>
      </> : completed ? <p className={styles["result-finish-note"]}>{confirmation === "recap_only"
        ? "这次只完成了复盘，未开启长期使用。已保存的卡片仍可在卡片库查看。"
        : result.rememberedCount !== undefined ? `当前有 ${result.rememberedCount} 条长期记忆。已保存的卡片可在卡片库查看。` : "已保存的卡片可在卡片库查看。"}</p>
        : !pendingReceipt && <p className={styles["result-finish-note"]} role="status">{ownerCard
          ? `「${readingDisplayText(ownerCard).title}」已认领，但原话尚不能核实是谁作出的承诺，暂不能发布到长期记忆。`
          : status === "admission_failed" ? "本次复盘和已保存的卡片仍可查看，可以重试之前的长期使用提交。" : "正在处理已确认的范围，长期使用状态以发布结果为准。"}</p>}
      {busy === "finalize" && !pendingReceipt && <p role="status" className={styles["result-notice"]}>正在提交本次选择…</p>}
      {pendingReceipt && <div className={styles["result-roundtrip-notice"]}>
        <span role="status">{pendingLabel}。</span>
        <button type="button" className={styles["result-link"]} disabled={Boolean(busy || workflowBusy)}
          onClick={() => void workflow?.reload(reflectionId)}>核对提交结果</button>
      </div>}
      {!pendingReceipt && !reviewTarget && (reviewFeedback || workflow?.errorMessage) && <p role="alert" className={styles["result-field-error"]}>{reviewFeedback || workflow?.errorMessage}</p>}
      {ownerCard ? <div className={styles["result-finish-actions"]}>
        {ownerCard.evidenceIds.some(id => lines.some(line => line.id === id)) && <button type="button" className={styles["result-secondary"]}
          onClick={event => showSource({ key: ownerCard.id, segmentId: ownerCard.evidenceIds.find(id => lines.some(line => line.id === id)) ?? null }, event.currentTarget)}>查看行动原话</button>}
        <Link className={styles["result-link"]} href={reflectionCardPath(ownerCard.id)}>查看行动卡片</Link>
      </div> : status === "admission_failed" && !pendingReceipt && <button type="button" className={styles["result-secondary"]} disabled={controlsBusy} onClick={() => void completeReview("retain_selected")}>重试长期使用</button>}
    </section>}
    <ReflectionReadingSource source={source} lines={lines} close={closeSource} />
  </section>;
}
