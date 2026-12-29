"use client";

import { storeDailyReading } from "@/lib/client/draft-revocation";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  createContext,
  Fragment,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from "react";

import {
  DailyReflectionThinkingRequestSchema,
  DailyReflectionThinkingResponseSchema,
  ContextModeSchema,
  ThinkingModeSchema,
  type DailyReflectionThinkingConversation,
  type ContextMode,
  type DailyReflectionThinkingRequest,
  type DailyReflectionThinkingResponse,
  type DailyReflectionThinkingSource,
  type ThinkingMode
} from "@/lib/domain/daily-reflection-thinking";
import {
  DailyReflectionThinkingApiError,
  type DailyReflectionThinkingApi
} from "@/lib/client/daily-reflection-thinking-api";

import styles from "./daily-reflection.module.css";
import look from "./reflection-thinking-conversation.module.css";
import { reflectionSessionPath } from "./reflection-product";
import { conversationReadingKey, readConversationReading, updateConversationReading } from "./thinking-conversation-reading";

type ThinkingTurn = Readonly<{
  contextMode: ContextMode;
  id: string;
  mode: ThinkingMode;
  operationKey: string;
  response: DailyReflectionThinkingResponse | null;
  status: "pending" | "completed" | "failed" | "cancelled" | "unconfirmed";
  userText: string;
}>;

type RetryRequest = Readonly<{
  input: DailyReflectionThinkingRequest;
  turnId: string;
  userText: string;
}>;

type ReflectionThinkingContextValue = Readonly<{
  accountId?: string;
  abort(): void;
  busy: boolean;
  changeMode(mode: ThinkingMode): void;
  closePanel(restoreFocus?: boolean): void;
  conversationId?: string;
  draft: string;
  error: string | null;
  reading: boolean;
  readBlocked: boolean;
  recoveryLabel: string | null;
  initializeWorkspace(initialMode?: ThinkingMode, legacyConversationId?: string): boolean;
  mode: ThinkingMode;
  openPanel(trigger?: HTMLElement): void;
  panelOpen: boolean;
  prepareWorkspaceHandoff(): void;
  recheckVisibleConversation(): void;
  retry(): Promise<void>;
  send(): Promise<void>;
  setDraft(value: string): void;
  turns: ThinkingTurn[];
}>;

const ThinkingContext = createContext<ReflectionThinkingContextValue | null>(null);
const MAX_DRAFT_LENGTH = 8_000;
const THINKING_HANDOFF_KEY = "daily-reflection:thinking-handoff:v2";
const LEGACY_THINKING_HANDOFF_KEY = "daily-reflection:thinking-handoff:v1";
const THINKING_HANDOFF_MAX_AGE_MS = 60_000;

type ThinkingHandoff = Readonly<{
  accountId: string;
  contextMode: ContextMode;
  conversationId?: string;
  createdAt: number;
  draft: string;
  mode: ThinkingMode;
}>;

export const THINKING_MODE_COPY: Readonly<Record<ThinkingMode, Readonly<{
  description: string;
  label: string;
}>>> = {
  brainstorm: { label: "头脑风暴", description: "先把一个念头打开，不急着收束。" },
  clarify_decision: { label: "想清一个决定", description: "把真正需要权衡的部分放到桌面上。" },
  compare_directions: { label: "比较几个方向", description: "并排看见不同选择的代价与可能。" },
  extend_idea: { label: "延伸一个想法", description: "沿着已有的线索，再多走几步。" },
  past_clues: { label: "从过去找线索", description: "只依据你留下的可信内容寻找关联。" }
};

const DEFAULT_THINKING_CONTEXT_MODE: ContextMode = "personal";

function readThinkingHandoff(accountId?: string): ThinkingHandoff | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(THINKING_HANDOFF_KEY);
    window.sessionStorage.removeItem(THINKING_HANDOFF_KEY);
    // Unbound drafts cannot be assigned to whichever account signs in next.
    window.sessionStorage.removeItem(LEGACY_THINKING_HANDOFF_KEY);
    if (!raw || !accountId) return null;
    const candidate = JSON.parse(raw) as Partial<ThinkingHandoff>;
    const mode = ThinkingModeSchema.safeParse(candidate.mode);
    const contextMode = ContextModeSchema.safeParse(candidate.contextMode);
    if (
      !mode.success
      || !contextMode.success
      || candidate.accountId !== accountId
      || typeof candidate.createdAt !== "number"
      || Date.now() - candidate.createdAt > THINKING_HANDOFF_MAX_AGE_MS
      || candidate.createdAt > Date.now()
      || typeof candidate.draft !== "string"
      || candidate.draft.length > MAX_DRAFT_LENGTH
      || (candidate.conversationId !== undefined && typeof candidate.conversationId !== "string")
    ) return null;
    return {
      accountId,
      contextMode: contextMode.data,
      conversationId: candidate.conversationId,
      createdAt: candidate.createdAt,
      draft: candidate.draft,
      mode: mode.data
    };
  } catch {
    return null;
  }
}

function createOperationKey() {
  const id = typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}_${Math.random().toString(36).slice(2)}`;
  return `drthink_${id}`;
}

function normalizeDraft(value: string) {
  return value.normalize("NFKC").trim();
}

/**
 * Thinking answers are intentionally plain text. Older provider responses may
 * still contain a few presentational Markdown markers, so remove only those
 * common wrappers without interpreting HTML or creating rich content.
 */
export function normalizeThinkingPlainText(value: string) {
  return value
    .replace(/\r\n?/gu, "\n")
    .split("\n")
    .map((line) => {
      if (/^\s*```[^`]*$/u.test(line) || /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/u.test(line)) {
        return "";
      }
      return line
        .replace(/^\s{0,3}#{1,6}\s+/u, "")
        .replace(/^\s{0,3}>\s?/u, "")
        .replace(/^\s{0,3}(?:[-+*]|\d+[.)])\s+/u, "")
        .replace(/^\s{0,3}\[[ xX]\]\s+/u, "");
    })
    .join("\n")
    .replace(/\[([^\]\n]+)\]\((?:[^()\n]|\([^()\n]*\))*\)/gu, "$1")
    .replace(/\*\*([^*\n]+)\*\*/gu, "$1")
    .replace(/__([^_\n]+)__/gu, "$1")
    .replace(/~~([^~\n]+)~~/gu, "$1")
    .replace(/`([^`\n]+)`/gu, "$1")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

function errorMessage(error: unknown) {
  if (error instanceof DailyReflectionThinkingApiError) return error.message;
  return "这次没有继续下去。你可以保留原问题，再试一次。";
}

function turnsFromConversation(
  conversation: DailyReflectionThinkingConversation
): ThinkingTurn[] {
  const assistantByOperation = new Map(conversation.messages.filter(message => message.role === "assistant").map(message => [message.operationKey, message]));
  return conversation.messages.filter(message => message.role === "user").map(user => {
    const assistant = assistantByOperation.get(user.operationKey);
    const base = { contextMode: user.contextMode, id: user.operationKey, mode: user.mode, operationKey: user.operationKey, userText: user.content };
    if (!assistant) return { ...base, response: null, status: "unconfirmed" as const };
    if (!assistant.model || user.mode !== assistant.mode || user.contextMode !== assistant.contextMode
      || !["completed", "no_result"].includes(assistant.completionStatus)) {
      return { ...base, response: null, status: assistant?.completionStatus === "cancelled" ? "cancelled" as const : "failed" as const };
    }
    const response = DailyReflectionThinkingResponseSchema.safeParse({
      conversationId: conversation.conversationId,
      operationKey: assistant.operationKey,
      assistantMessage: assistant,
      usedPersonalContext: assistant.usedPersonalContext,
      sources: assistant.sources,
      model: assistant.model
    });
    return { ...base, response: response.success ? response.data : null, status: response.success ? "completed" as const : "failed" as const };
  });
}

export function useReflectionThinking() {
  const value = useContext(ThinkingContext);
  if (!value) throw new Error("ReflectionThinkingProvider is required");
  return value;
}

export function ReflectionThinkingProvider({
  accountId,
  api,
  children
}: Readonly<{
  accountId?: string;
  api: DailyReflectionThinkingApi;
  children: ReactNode;
}>) {
  const [mode, setMode] = useState<ThinkingMode>("brainstorm");
  const [conversationId, setConversationId] = useState<string>();
  const [draft, setDraftState] = useState("");
  const currentDraft = useRef(draft);
  currentDraft.current = draft;
  const [turns, setTurns] = useState<ThinkingTurn[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [readBlocked, setReadBlocked] = useState(false);
  const [recoveryLabel, setRecoveryLabel] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const activeRequest = useRef<AbortController | null>(null);
  const backgroundRead = useRef<AbortController | null>(null);
  const retryRequest = useRef<RetryRequest | null>(null);
  const submitting = useRef(false);
  const conversationIdRef = useRef(conversationId);
  const loadedConversationId = useRef<string | undefined>(undefined);
  const restoringMode = useRef<ThinkingMode | undefined>(undefined);
  const refreshBeforeNextRequest = useRef(false);
  const panelTrigger = useRef<HTMLElement | null>(null);
  conversationIdRef.current = conversationId;

  const abort = useCallback(() => {
    backgroundRead.current?.abort();
    if (activeRequest.current && conversationIdRef.current) {
      refreshBeforeNextRequest.current = true;
    }
    activeRequest.current?.abort();
    activeRequest.current = null;
    submitting.current = false;
    setTurns((current) => current.map((turn) => turn.status === "pending"
      ? { ...turn, status: "cancelled" } : turn));
    setBusy(false);
    setReading(false);
  }, []);

  useEffect(() => () => { activeRequest.current?.abort(); backgroundRead.current?.abort(); }, []);

  const changeMode = useCallback((nextMode: ThinkingMode) => {
    if (nextMode === mode) return;
    if (reading) restoringMode.current = nextMode;
    else if (!readBlocked) {
      abort();
      setError(null);
      setRecoveryLabel(null);
      retryRequest.current = null;
    }
    setMode(nextMode);
    updateConversationReading(conversationReadingKey(accountId, conversationIdRef.current), { mode: nextMode });
  }, [abort, mode, accountId, reading, readBlocked]);

  const closePanel = useCallback((restoreFocus = true) => {
    setPanelOpen(false);
    if (restoreFocus) {
      window.requestAnimationFrame(() => panelTrigger.current?.focus());
    }
  }, []);

  const run = useCallback(async (request: RetryRequest) => {
    if (submitting.current) return;
    backgroundRead.current?.abort();
    submitting.current = true;
    const controller = new AbortController();
    activeRequest.current = controller;
    retryRequest.current = request;
    setBusy(true);
    setError(null);
    setRecoveryLabel(null);
    const pendingTurn: ThinkingTurn = {
      contextMode: request.input.contextMode,
      id: request.turnId,
      mode: request.input.mode,
      operationKey: request.input.operationKey,
      response: null,
      status: "pending",
      userText: request.userText
    };
    setTurns((current) => current.some((turn) => turn.id === request.turnId)
      ? current.map((turn) => turn.id === request.turnId ? pendingTurn : turn)
      : [...current, pendingTurn]);
    const updateTurn = (status: ThinkingTurn["status"], response: ThinkingTurn["response"] = null) => {
      setTurns((current) => current.map((turn) => turn.id === request.turnId
        ? { ...turn, status, response } : turn));
    };
    try {
      if (refreshBeforeNextRequest.current && conversationIdRef.current) {
        const conversation = await api.getConversation(
          conversationIdRef.current,
          controller.signal
        );
        if (controller.signal.aborted) return;
        const recovered = turnsFromConversation(conversation);
        setTurns((current) => [
          ...recovered,
          ...current.filter((turn) => !recovered.some((saved) => saved.operationKey === turn.operationKey))
        ]);
        refreshBeforeNextRequest.current = false;
      }
      const response = await api.think(request.input, controller.signal);
      if (controller.signal.aborted) return;
      if (
        response.operationKey !== request.input.operationKey
        || response.assistantMessage.mode !== request.input.mode
        || response.assistantMessage.contextMode !== request.input.contextMode
        || (request.input.conversationId !== undefined
          && response.conversationId !== request.input.conversationId)
      ) {
        throw new DailyReflectionThinkingApiError(
          502,
          "invalid_response",
          "服务器返回了无法识别的数据，请稍后重试。"
        );
      }
      setConversationId(response.conversationId);
      conversationIdRef.current = response.conversationId;
      loadedConversationId.current = response.conversationId;
      updateConversationReading(conversationReadingKey(accountId, response.conversationId), { draft: currentDraft.current, mode: request.input.mode });
      const completionStatus = response.assistantMessage.completionStatus;
      if (completionStatus === "provider_error") {
        retryRequest.current = {
          input: {
            ...request.input,
            conversationId: response.conversationId,
            operationKey: createOperationKey()
          },
          turnId: request.turnId,
          userText: request.userText
        };
        updateTurn("failed");
        setError(response.assistantMessage.content);
        setRecoveryLabel("重试");
        return;
      }
      if (completionStatus === "cancelled") {
        retryRequest.current = {
          ...request,
          input: { ...request.input, conversationId: response.conversationId, operationKey: createOperationKey() }
        };
        updateTurn("cancelled");
        setError("这次已停止，原问题仍然保留。");
        setRecoveryLabel("重试");
        return;
      }
      updateTurn("completed", response);
      retryRequest.current = null;
    } catch (caught) {
      if (!controller.signal.aborted) {
        const unconfirmed = !(caught instanceof DailyReflectionThinkingApiError)
          || caught.status === 0 || caught.status >= 500 || caught.code === "invalid_response";
        updateTurn(unconfirmed ? "unconfirmed" : "failed");
        if (unconfirmed) {
          setError("尚未收到这次回复的结果，原问题已保留。");
          setRecoveryLabel(request.input.conversationId ? "核对回复" : "重试");
        } else {
          setError(errorMessage(caught));
          retryRequest.current = null;
        }
      }
    } finally {
      if (activeRequest.current === controller) {
        activeRequest.current = null;
        setBusy(false);
        submitting.current = false;
      }
    }
  }, [accountId, api]);

  const send = useCallback(async () => {
    if (busy || submitting.current || readBlocked) return;
    const message = normalizeDraft(draft);
    if (!message) {
      setError("先写下你想一起推演的内容。");
      return;
    }
    const checked = DailyReflectionThinkingRequestSchema.safeParse({
      contextMode: DEFAULT_THINKING_CONTEXT_MODE,
      conversationId,
      message,
      mode,
      operationKey: createOperationKey()
    });
    if (!checked.success) {
      setError("这段问题超出了单次发送的长度，请分成两段。");
      setRecoveryLabel(null);
      return;
    }
    const input = checked.data;
    currentDraft.current = "";
    setDraftState("");
    updateConversationReading(conversationReadingKey(accountId, conversationId), { draft: "" });
    await run({ input, turnId: input.operationKey, userText: message });
  }, [accountId, busy, conversationId, draft, mode, readBlocked, run]);

  const setDraft = useCallback((value: string) => {
    const limited = value.slice(0, MAX_DRAFT_LENGTH);
    setDraftState(limited);
    updateConversationReading(conversationReadingKey(accountId, conversationIdRef.current), { draft: limited });
  }, [accountId]);

  const prepareWorkspaceHandoff = useCallback(() => {
    if (typeof window === "undefined") return;
    // Authenticated shells provide the account. Isolated consumers keep their
    // current in-memory conversation without saving an unowned private draft.
    if (!accountId) return;
    const handoff: ThinkingHandoff = {
      accountId,
      contextMode: DEFAULT_THINKING_CONTEXT_MODE,
      conversationId,
      createdAt: Date.now(),
      draft,
      mode
    };
    try {
      window.sessionStorage.removeItem(LEGACY_THINKING_HANDOFF_KEY);
      storeDailyReading(THINKING_HANDOFF_KEY, JSON.stringify(handoff));
    } catch { /* The shared provider keeps the current in-memory conversation. */ }
  }, [accountId, conversationId, draft, mode]);

  const readHistory = useCallback((id: string, selectedMode?: ThinkingMode, pending?: RetryRequest) => {
    const controller = new AbortController();
    backgroundRead.current?.abort();
    activeRequest.current?.abort();
    activeRequest.current = controller;
    submitting.current = true;
    setBusy(true);
    setReading(true);
    setReadBlocked(false);
    setRecoveryLabel(null);
    setError(null);
    return api.getConversation(id, controller.signal).then(conversation => {
      if (controller.signal.aborted) return;
      if (conversation.conversationId !== id) throw new Error("conversation mismatch");
      const fresh = turnsFromConversation(conversation);
      const matching = pending && fresh.find(turn => turn.operationKey === pending.input.operationKey);
      loadedConversationId.current = id;
      if (pending && (!matching || !conversation.messages.some(message => message.role === "assistant" && message.operationKey === pending.input.operationKey))) {
        if (!matching) fresh.push({ id: pending.turnId, operationKey: pending.input.operationKey,
          contextMode: pending.input.contextMode, mode: pending.input.mode, userText: pending.userText, status: "unconfirmed", response: null });
        else fresh[fresh.indexOf(matching)] = { ...matching, status: "unconfirmed" };
        setError(matching ? "问题已收到，回复尚未确认。" : "这次对话还没有返回该问题的记录。");
        setRecoveryLabel(matching ? "核对回复" : "重试");
      } else if (pending && matching && matching.status !== "completed") {
        retryRequest.current = { ...pending, turnId: matching.id, input: { ...pending.input, operationKey: createOperationKey() } };
        setRecoveryLabel("重试");
        setError("这次回复未完成，原问题仍然保留。");
      } else {
        retryRequest.current = null;
        if (fresh.some(turn => turn.status === "unconfirmed")) {
          setError("问题已收到，回复尚未确认。");
          setRecoveryLabel("核对回复");
        }
      }
      setTurns(fresh);
      if (!selectedMode && !restoringMode.current && conversation.messages.length) setMode(conversation.messages.at(-1)!.mode);
    }).catch(caught => {
      if (controller.signal.aborted) return;
      setReadBlocked(true);
      setError(caught instanceof DailyReflectionThinkingApiError ? caught.message : "暂时无法读取这次对话。");
      setRecoveryLabel(pending ? "核对回复" : "重新读取对话");
    }).finally(() => {
      if (activeRequest.current !== controller) return;
      activeRequest.current = null;
      submitting.current = false;
      setReading(false);
      setBusy(false);
    });
  }, [api]);

  const recheckVisibleConversation = useCallback(() => {
    const id = conversationIdRef.current;
    if (!id || submitting.current || retryRequest.current || backgroundRead.current && !backgroundRead.current.signal.aborted) return;
    const controller = new AbortController();
    backgroundRead.current = controller;
    void api.getConversation(id, controller.signal).then(conversation => {
      if (controller.signal.aborted || conversationIdRef.current !== id) return;
      if (conversation.conversationId !== id) throw new Error("conversation mismatch");
      setTurns(turnsFromConversation(conversation));
      setReadBlocked(false);
      setError(null);
      setRecoveryLabel(null);
    }).catch(caught => {
      if (controller.signal.aborted || conversationIdRef.current !== id) return;
      setReadBlocked(true);
      setError(caught instanceof DailyReflectionThinkingApiError ? caught.message : "暂时无法核对本次对话和资料。");
      setRecoveryLabel("重新读取对话");
    }).finally(() => { if (backgroundRead.current === controller) backgroundRead.current = null; });
  }, [api]);

  const openPanel = useCallback((trigger?: HTMLElement) => {
    if (!submitting.current) {
      if (mode !== "brainstorm") changeMode("brainstorm");
      const id = conversationIdRef.current;
      if (id && !retryRequest.current) void readHistory(id, "brainstorm");
    }
    panelTrigger.current = trigger ?? (document.activeElement instanceof HTMLElement
      ? document.activeElement : null);
    setPanelOpen(true);
  }, [changeMode, mode, readHistory]);

  const retry = useCallback(async () => {
    if (submitting.current) return;
    const pending = retryRequest.current;
    const id = conversationIdRef.current;
    if (id && (readBlocked || recoveryLabel === "核对回复")) {
      await readHistory(id, mode, pending ?? undefined);
    } else if (pending) await run(pending);
  }, [mode, readBlocked, readHistory, recoveryLabel, run]);

  const initializeWorkspace = useCallback((initialMode?: ThinkingMode, legacyConversationId?: string) => {
    const savedHandoff = readThinkingHandoff(accountId);
    const handoff = savedHandoff && (!legacyConversationId || savedHandoff.conversationId === legacyConversationId) ? savedHandoff : null;
    const interruptedRead = activeRequest.current?.signal.aborted && loadedConversationId.current !== conversationIdRef.current ? conversationIdRef.current : undefined;
    const saved = readConversationReading(conversationReadingKey(accountId, legacyConversationId ?? handoff?.conversationId));
    const nextMode = handoff?.mode ?? initialMode ?? saved.mode ?? (interruptedRead ? restoringMode.current : undefined);
    if (nextMode) setMode(current => current === nextMode ? current : nextMode);
    if (handoff) setDraftState(handoff.draft);
    const requestedConversationId = legacyConversationId ?? handoff?.conversationId ?? interruptedRead;
    if (requestedConversationId && !(handoff && activeRequest.current && !activeRequest.current.signal.aborted && loadedConversationId.current === requestedConversationId)) {
      if (!handoff && !interruptedRead) setDraftState(saved.draft ?? "");
      setConversationId(requestedConversationId);
      conversationIdRef.current = requestedConversationId;
      setTurns([]);
      restoringMode.current = nextMode;
      void readHistory(requestedConversationId, nextMode);
    }
    setError(null);
    retryRequest.current = null;
    return Boolean(handoff || legacyConversationId || interruptedRead);
  }, [accountId, readHistory]);

  const value = useMemo<ReflectionThinkingContextValue>(() => ({
    accountId,
    abort,
    busy,
    changeMode,
    closePanel,
    conversationId,
    draft,
    error,
    reading,
    readBlocked,
    recoveryLabel,
    initializeWorkspace,
    mode,
    openPanel,
    panelOpen,
    prepareWorkspaceHandoff,
    recheckVisibleConversation,
    retry,
    send,
    setDraft,
    turns
  }), [
    abort, accountId, busy, changeMode, closePanel, conversationId, draft, error, reading, readBlocked, recoveryLabel,
    initializeWorkspace, mode, openPanel,
    panelOpen, prepareWorkspaceHandoff, recheckVisibleConversation, retry, send, setDraft, turns
  ]);

  return <ThinkingContext.Provider value={value}>{children}</ThinkingContext.Provider>;
}

function formatTimestamp(seconds: number) {
  const rounded = Math.max(0, Math.floor(seconds));
  return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, "0")}`;
}

function ThinkingSourceList({ sources, conversationId, operationKey }: Readonly<{
  sources: DailyReflectionThinkingSource[]; conversationId: string; operationKey: string;
}>) {
  const { accountId, closePanel, draft, mode, panelOpen } = useReflectionThinking();
  if (sources.length === 0) return null;
  return (
    <details className={`${styles.thinkingSources} ${look.sources}`} data-thinking-disclosure={operationKey}>
      <summary data-think-role="source-toggle">本轮参考 · {sources.length} 组来源</summary>
      <ol data-think-role="source-body">
        {sources.map((source) => (
          <li key={source.sourceId}>
            <p>{source.claim.text}</p>
            {source.claim.evidence.map((evidence) => (
              <blockquote key={`${source.sourceId}:${evidence.sourceSegmentId}`}>
                <p>{evidence.snippet}</p>
                <footer>
                  <span>{evidence.recordingDate} · {formatTimestamp(evidence.startSeconds)}</span>
                  <Link prefetch={false}
                    data-thinking-source={`${operationKey}:${source.sourceId}:${evidence.sourceSegmentId}`}
                    href={`${reflectionSessionPath(evidence.reflectionId)}?${new URLSearchParams({ segment: evidence.sourceSegmentId, fromThinkConversation: conversationId })}`}
                    onClick={event => {
                      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
                      const link = event.currentTarget;
                      const log = link.closest<HTMLElement>('[role="log"]');
                      updateConversationReading(conversationReadingKey(accountId, conversationId), {
                        mode, draft,
                        source: { trigger: link.dataset.thinkingSource!,
                          expanded: Array.from(log?.querySelectorAll<HTMLElement>("[data-thinking-disclosure][open]") ?? [], el => el.dataset.thinkingDisclosure!),
                          scrollTop: log?.scrollTop ?? 0, pageTop: window.scrollY }
                      });
                      if (panelOpen) closePanel(false);
                    }}>
                    查看原话
                  </Link>
                </footer>
              </blockquote>
            ))}
          </li>
        ))}
      </ol>
    </details>
  );
}

export function ThinkingResponse({ response }: Readonly<{
  response: DailyReflectionThinkingResponse;
}>) {
  const paragraphs = normalizeThinkingPlainText(response.assistantMessage.content).split(/\n{2,}/u);
  return (
    <article className={styles.thinkingResponse} data-think-role="answer" aria-label="AI 回复">
      <p className={look.byline}>AI 回复</p>
      <div className={`${styles.thinkingAnswer} ${look.body}`} data-testid="thinking-answer">
        {paragraphs.map((text, index) => <Fragment key={index}>{index > 0 ? "\n\n" : null}<p>{text}</p></Fragment>)}
      </div>
      <ThinkingSourceList sources={response.sources} conversationId={response.conversationId} operationKey={response.operationKey} />
    </article>
  );
}

export function ThinkingConversation() {
  const { turns } = useReflectionThinking();
  if (turns.length === 0) return null;
  return (
    <ol className={styles.thinkingConversation} data-think-role="conversation" aria-label="本次一起想的内容">
      {turns.map((turn) => (
        <li key={turn.id} data-think-role="turn">
          <p className={styles.thinkingTurnContext}>
            我 · {THINKING_MODE_COPY[turn.mode].label}
          </p>
          <p className={styles.thinkingUserMessage} data-think-role="question">{turn.userText}</p>
          {turn.response ? <ThinkingResponse response={turn.response} /> : turn.status === "pending" ? (
            <div className={styles.thinkingPending} role="status">
              <span aria-hidden="true" />
              <p>AI 正在思考回复…</p>
            </div>
          ) : <p className={styles.thinkingTurnContext}>
            {turn.status === "cancelled" ? "已停止回复" : turn.status === "unconfirmed" ? "回复待核对" : "这次回复未完成，原问题已保留。"}
          </p>}
        </li>
      ))}
    </ol>
  );
}

const FOLLOW_LATEST_THRESHOLD_PX = 96;

export function ThinkingMessageViewport({ empty }: Readonly<{ empty?: ReactNode }>) {
  const { accountId, busy, reading, readBlocked, conversationId, recheckVisibleConversation, turns } = useReflectionThinking();
  const viewport = useRef<HTMLDivElement | null>(null);
  const followsLatest = useRef(true);
  const previousConversation = useRef(conversationId);
  const [hasNewMessages, setHasNewMessages] = useState(false);
  const latestReplyId = turns.at(-1)?.response?.assistantMessage.id;
  useEffect(() => {
    let away = false;
    const markAway = () => { away = true; };
    const resume = () => {
      if (!away || document.visibilityState === "hidden") return;
      away = false;
      recheckVisibleConversation();
    };
    const visibility = () => document.visibilityState === "hidden" ? markAway() : resume();
    const pageshow = (event: PageTransitionEvent) => { if (event.persisted) { markAway(); resume(); } };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("blur", markAway);
    window.addEventListener("focus", resume);
    window.addEventListener("pageshow", pageshow);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("blur", markAway);
      window.removeEventListener("focus", resume);
      window.removeEventListener("pageshow", pageshow);
    };
  }, [recheckVisibleConversation]);
  const restoredLayout = useRef(false);
  const readingKey = conversationReadingKey(accountId, conversationId);
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element || !readingKey || reading || readBlocked || !turns.length) return;
    const saved = readConversationReading(readingKey).source;
    if (!saved) return;
    element.dataset.restoring = "true";
    for (const detail of element.querySelectorAll<HTMLDetailsElement>("[data-thinking-disclosure]")) {
      detail.open = saved.expanded.includes(detail.dataset.thinkingDisclosure!);
    }
    const trigger = Array.from(element.querySelectorAll<HTMLElement>("[data-thinking-source]"))
      .find(link => link.dataset.thinkingSource === saved.trigger);
    element.scrollTop = saved.scrollTop;
    if (window.scrollY !== saved.pageTop) window.scrollTo(0, saved.pageTop);
    (trigger ?? element).focus({ preventScroll: true });
    restoredLayout.current = true;
    followsLatest.current = element.scrollHeight - element.scrollTop - element.clientHeight <= FOLLOW_LATEST_THRESHOLD_PX;
    updateConversationReading(readingKey, { source: undefined });
    const frame = requestAnimationFrame(() => { delete element.dataset.restoring; });
    return () => { cancelAnimationFrame(frame); delete element.dataset.restoring; };
  }, [readBlocked, reading, readingKey, turns]);

  const updateFollowState = useCallback(() => {
    const element = viewport.current;
    if (!element) return;
    const distanceFromBottom = element.scrollHeight - element.scrollTop - element.clientHeight;
    followsLatest.current = distanceFromBottom <= FOLLOW_LATEST_THRESHOLD_PX;
    if (followsLatest.current) setHasNewMessages(false);
  }, []);

  const scrollToLatest = useCallback((animate = false) => {
    const element = viewport.current;
    if (!element) return;
    followsLatest.current = true;
    setHasNewMessages(false);
    const reduceMotion = typeof window.matchMedia === "function"
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (typeof element.scrollTo === "function") {
      element.scrollTo({ behavior: animate && !reduceMotion ? "smooth" : "auto", top: element.scrollHeight });
    } else element.scrollTop = element.scrollHeight;
  }, []);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const stopSmoothScroll = () => {
      if (!motion.matches || !viewport.current) return;
      const log = viewport.current;
      log.scrollTop = followsLatest.current ? log.scrollHeight : log.scrollTop;
    };
    motion.addEventListener?.("change", stopSmoothScroll);
    return () => motion.removeEventListener?.("change", stopSmoothScroll);
  }, []);

  useEffect(() => {
    if (restoredLayout.current) {
      restoredLayout.current = false;
      previousConversation.current = conversationId;
      return;
    }
    if (previousConversation.current !== conversationId) {
      if (previousConversation.current) {
        followsLatest.current = true;
        setHasNewMessages(false);
      }
      previousConversation.current = conversationId;
    }
    if (!followsLatest.current) {
      if (turns.length) setHasNewMessages(true);
      return;
    }
    const frame = requestAnimationFrame(() => {
      if (followsLatest.current) scrollToLatest();
    });
    return () => cancelAnimationFrame(frame);
  }, [conversationId, latestReplyId, scrollToLatest, turns.length]);

  return (
    <div className={styles.thinkingMessageArea}>
      <div
        aria-label="一起想的消息"
        aria-live="polite"
        className={styles.thinkingMessageViewport}
        data-testid="thinking-message-viewport"
        onScroll={updateFollowState}
        ref={viewport}
        role="log"
        tabIndex={0}
      >
        {reading ? <p className={look.status} role="status">正在读取对话…</p>
          : readBlocked ? <p className={look.status}>对话暂时无法核对。</p>
          : turns.length === 0 && !busy ? empty : <ThinkingConversation />}
      </div>
      {hasNewMessages ? <button className={styles.thinkingLatestMessage} onClick={() => scrollToLatest(true)} type="button">回到最新消息</button> : null}
    </div>
  );
}

export function ThinkingComposer({ compact = false, rows = 5, modePicker }: Readonly<{ compact?: boolean; rows?: number; modePicker?: ReactNode }>) {
  const { abort, busy, draft, error, readBlocked, reading, recoveryLabel, retry, send, setDraft } = useReflectionThinking();
  const draftId = useId();
  const composing = useRef(false);
  const onKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !composing.current && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
      event.preventDefault();
      void send();
    }
  };
  return (
    <form data-think-role="composer" className={`${styles.thinkingComposer} ${look.composer} ${compact ? styles.thinkingComposerCompact : ""}`} onSubmit={(event: FormEvent) => {
      event.preventDefault();
      if (!composing.current) void send();
    }}>
      <label className={styles.visuallyHidden} htmlFor={draftId}>
        想一起推演什么
      </label>
      {modePicker ? <details className={look.scope}><summary data-think-role="scope">本轮可参考相关工作卡与已生效的记忆</summary><p>这里的推演不会自动保存为卡片或长期记忆；是否留下，由你决定。</p></details>
        : <p className={look.scope} data-think-role="scope">本轮可参考相关工作卡与已生效的记忆</p>}
      <textarea
        id={draftId}
        maxLength={MAX_DRAFT_LENGTH}
        onChange={(event) => setDraft(event.target.value)}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={onKeyDown}
        placeholder="把还没想清楚的部分写在这里…"
        rows={rows}
        value={draft}
      />
      <div>
        {modePicker}
        <small className={modePicker ? styles.visuallyHidden : undefined} id={`${draftId}-keys`}>Enter 发送 · Shift + Enter 换行</small>
        {busy && !reading ? <button className={styles.textButton} onClick={abort} type="button">停止</button> : null}
        <button className={styles.primaryButton} aria-describedby={modePicker ? `${draftId}-keys` : undefined} title={modePicker ? "Enter 发送 · Shift + Enter 换行" : undefined} disabled={busy || readBlocked || normalizeDraft(draft).length === 0} type="submit">
          {busy && !reading ? "正在一起想" : "一起想"}
        </button>
      </div>
      {error ? <div className={styles.thinkingError} role="alert">
        <p>{error}</p>
        {recoveryLabel && <button className={styles.textButton} disabled={busy} onClick={() => void retry()} type="button">{recoveryLabel}</button>}
      </div> : null}
    </form>
  );
}

export function ReflectionThinkingQuickPanel() {
  const router = useRouter();
  const {
    closePanel,
    panelOpen,
    prepareWorkspaceHandoff
  } = useReflectionThinking();
  const panel = useRef<HTMLElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    if (!panelOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const frame = window.requestAnimationFrame(() => {
      panel.current?.querySelector<HTMLElement>("button, textarea, a")?.focus();
    });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closePanel();
        return;
      }
      if (event.key !== "Tab" || !panel.current) return;
      const focusable = Array.from(panel.current.querySelectorAll<HTMLElement>(
        "a[href], button:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex='-1'])"
      ));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [closePanel, panelOpen]);

  if (!panelOpen) return null;
  return (
    <div
      className={styles.thinkingPanelBackdrop}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closePanel();
      }}
    >
      <section
        aria-labelledby={titleId}
        aria-modal="true"
        className={`${styles.thinkingPanel} ${look.panel}`}
        ref={panel}
        role="dialog"
      >
        <header className={styles.thinkingPanelHeader}>
          <div>
            <h2 id={titleId}>先把这个念头打开</h2>
          </div>
          <button aria-label="关闭头脑风暴" className={styles.iconButton} onClick={() => closePanel()} type="button">×</button>
        </header>
        <div className={styles.thinkingPanelConversation}>
          <ThinkingMessageViewport empty={(
            <div className={styles.thinkingPanelEmpty}>
              <p>写下一句还没想清楚的话，我们从这里开始。</p>
            </div>
          )} />
        </div>
        <ThinkingComposer compact />
        <button
          className={styles.thinkingPanelExpand}
          onClick={() => {
            prepareWorkspaceHandoff();
            closePanel(false);
            router.push(`/reflection/think?mode=brainstorm`);
          }}
          type="button"
        >
          在“一起想”中展开 <span aria-hidden="true">→</span>
        </button>
      </section>
    </div>
  );
}
