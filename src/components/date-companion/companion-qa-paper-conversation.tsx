"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { SourceRefVM } from "@/lib/domain/date-companion";
import type { QuestionAnswer } from "@/lib/domain/types";
import { projectQaCitationText } from "@/lib/domain/qa-citation-text";
import { recordingQaAnswerIsReadable, resolveQaPaperCitation } from "@/lib/client/date-companion-qa-evidence";
import type { QaPaperProps } from "./companion-qa-paper";
import { emptyQaDraft, qaDraftWriter, resumeQaDraft, writeQaDraft, type QaDraft } from "./companion-qa-drafts";
import { citationKey, sourceKey, QaPaperCitations, QaReadingPaper, useRecordingQaCatalog, verifiedDay } from "./companion-qa-paper-sources";

type Turn = { id: string; question: string; status: "pending" | "complete" | "failed" | "unconfirmed" | "ineligible"; answerId?: string; retrying?: boolean };
type Layer = { kind: "chat" | "history" } | { kind: "source" | "full"; answerId: string; citation: string; source?: string };
type ReturnPoint = { layer: Layer; top: number; trigger: HTMLElement; offset: number };
function followBottom(el: HTMLElement) { el.scrollTop = el.scrollHeight; }
function fitInput(node: HTMLTextAreaElement | null, pane: HTMLElement | null) {
  if (!node?.clientWidth) return;
  // Measuring a wrapped draft at its intrinsic height temporarily enlarges the
  // reading pane. Chrome clamps scrollTop during that intermediate layout.
  const top = pane?.scrollTop;
  node.style.height = "auto";
  node.style.height = node.scrollHeight + 2 + "px";
  if (pane && top !== undefined && pane.scrollTop < top) pane.scrollTop = top;
}
function displayAnswer(answer: QuestionAnswer) {
  const text = answer.answer.trimEnd();
  const ids = new Set(answer.citations?.map(citation => citation.id));
  return projectQaCitationText(text, ids).trimEnd() || text;
}
function scrollToEntry(el: HTMLElement, within: HTMLElement) {
  within.scrollTop += el.getBoundingClientRect().top - within.getBoundingClientRect().top - 12;
}
// Density belongs to the reading context, never to the total number of quotes.
// Estimate only completed replies. Do not measure or reflow paragraphs per token.
export function needsReadingLayout(answers: readonly QuestionAnswer[], width: number) {
  if (answers.length >= 3) return true;
  const line = Math.max(20, Math.floor(width / 25));
  return answers.some(answer => (answer.citations?.length ?? 0) >= 3 ||
    answer.answer.length > line * 3 || answer.answer.split(/\n+/u).length > 3);
}

function accent(el: HTMLElement | null, kind: "question" | "target" | "in" | "back" | "history" | "history-back", keyboard = false) {
  if (!el?.animate || keyboard || document.hidden || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const duration = { question: 150, target: 600, in: 220, back: 175, history: 185, "history-back": 145 }[kind];
  const x = { question: 0, target: 0, in: 16, back: -14, history: 6, "history-back": -5 }[kind];
  const frames = kind === "target" ? [{backgroundColor:"#f5e4d6"}, {backgroundColor:"transparent"}] :
    [{opacity: kind === "question" ? .78 : .52, transform: x ? `translateX(${x}px)` : "translateY(4px)"}, {opacity: 1, transform:"none"}];
  el.animate(frames, {duration, easing:"cubic-bezier(.22,1,.36,1)"});
}

export function QaPaperConversation(props: QaPaperProps & { heading: ReactNode; closeControl: ReactNode; open: boolean; exited: boolean; back: RefObject<(() => boolean) | null> }) {
  const prefix = useId();
  const allowed = props.enabled && !!props.scopeKey;
  const [draft, setDraft] = useState<QaDraft>(emptyQaDraft);
  const draftRef = useRef(draft);
  const editor = useRef<ReturnType<typeof qaDraftWriter> | null>(null);
  const restoring = useRef(false);
  const edited = useRef(false);
  useLayoutEffect(() => {
    if (!props.scopeKey) return;
    let live = true;
    editor.current = qaDraftWriter(props.scopeKey);
    resumeQaDraft(props.scopeKey, editor.current, saved => {
      if (!live || edited.current || composing.current) return;
      restoring.current = true;
      draftRef.current = saved;
      setDraft(saved);
    });
    return () => { live = false; editor.current = null; };
  }, [props.scopeKey]);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [layer, setLayer] = useState<Layer>({ kind: "chat" });
  const [dense, setDense] = useState(() => needsReadingLayout(props.answers, 960));
  const [unread, setUnread] = useState(false);
  const chat = useRef<HTMLDivElement>(null);
  const reader = useRef<HTMLDivElement>(null);
  const fullReader = useRef<HTMLDivElement>(null);
  const history = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const suggestionTrigger = useRef<HTMLButtonElement>(null);
  const suggestionPaper = useRef<HTMLDivElement>(null);
  const [suggestionOpen, setSuggestionOpen] = useState<boolean | null>(null);
  const [animateSuggestions, setAnimateSuggestions] = useState(false);
  const sticky = useRef(true);
  const chatTop = useRef(0);
  const activeQuestion = useRef<HTMLElement | null>(null);
  const readPoint = useRef<{ element: HTMLElement; offset: number } | null>(null);
  const edge = useRef<HTMLDivElement>(null);
  const stack = useRef<ReturnPoint[]>([]);
  const navigation = useRef<{ focus?: HTMLElement; top?: number; offset?: number; from?: Layer["kind"]; arrival?: boolean; keyboard?: boolean; jumpId?: string } | null>(null);
  const request = useRef<{ id: string; keyboard: boolean; token: object; previousId?: string } | null>(null);
  const receipt = useRef<{ id: string; keyboard: boolean } | null>(null);
  const revealedTurn = useRef<string | null>(null);
  const newQuestion = useRef<{ id: string; keyboard: boolean } | null>(null);
  const lastCommitted = useRef("");
  const retryFocus = useRef<{ button: HTMLElement; id: string } | null>(null);
  const recordingId = props.recordingId;
  const recording = useRecordingQaCatalog(allowed && props.open, recordingId, props.recordingRevision, props.recordingReview, props.sourceDay, props.exited);
  const verifyingSources = Boolean(recordingId && !recording);
  const sources = recordingId ? recording ?? [] : props.sources;
  const answers = !allowed || verifyingSources ? [] : recordingId
    ? props.answers.filter(answer => recordingQaAnswerIsReadable(answer, recordingId, sources)) : props.answers;
  const withheldCount = (props.withheldCount ?? 0) + (allowed && recordingId && !verifyingSources ? props.answers.length - answers.length : 0);
  const answerById = new Map(answers.map(answer => [answer.id, answer]));
  const localIds = new Set(turns.map(turn => turn.answerId).filter(Boolean));
  // The subscribed store may commit one paint before the ask promise resolves.
  // Hand that receipt to the pending row, without prepending a second copy.
  const incoming = props.qaState.status === "complete" && request.current &&
    props.qaState.answer.id !== request.current.previousId ? answerById.get(props.qaState.answer.id) : undefined;
  if (incoming) localIds.add(incoming.id);
  // The history store is authoritative. Never retain an answer body after it has been withdrawn.
  const rows: { turn: Turn; answer?: QuestionAnswer }[] = answers.filter(answer => !localIds.has(answer.id))
    .map(answer => ({ turn: { id: answer.id, question: answer.question, status: "complete" }, answer }));
  for (const turn of turns) {
    const answer = turn.answerId ? answerById.get(turn.answerId) : turn.id === request.current?.id ? incoming : undefined;
    if (turn.status !== "complete" || answer) rows.push({ turn, answer });
  }
  const selected = "answerId" in layer ? answerById.get(layer.answerId)?.citations?.find(item => citationKey(item) === layer.citation) : undefined;
  const evidence = selected ? resolveQaPaperCitation(selected, sources) : null;
  const fullSource = layer.kind === "full" ? evidence?.sources.find(item => sourceKey(item) === layer.source) : undefined;
  const day = fullSource ? verifiedDay(fullSource, props.sourceDay) : null;
  const streaming = props.qaState.status === "streaming";
  const committed = props.qaState.status === "streaming" ? props.qaState.committedText : "";
  const busy = !!request.current || turns.some(turn => turn.status === "pending");
  // Only the first, empty conversation offers the paper already unfolded.
  // A restored answer is known before its citations finish being checked.
  const initialSuggestions = !props.answers.length && !withheldCount && !turns.length
    && !draft.text && !streaming && !props.verifying && !verifyingSources;
  const suggestionsVisible = allowed && props.open && layer.kind === "chat" && (suggestionOpen ?? initialSuggestions);

  useLayoutEffect(() => {
    if (allowed) return;
    request.current = null;
    receipt.current = null;
    retryFocus.current = null;
    newQuestion.current = null;
    activeQuestion.current = null;
    readPoint.current = null;
    setDense(false);
    setTurns([]);
    setExpanded(new Set());
    stack.current = [];
    navigation.current = null;
    setLayer({ kind: "chat" });
    setUnread(false);
  }, [allowed]);

  function foldSuggestions() {
    setAnimateSuggestions(false);
    setSuggestionOpen(false);
  }
  useEffect(() => {
    if (!props.open) return;
    const preference = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    function settle() {
      if (!preference?.matches) return;
      // Some browsers retain an in-flight CSS transition when its media rule disappears.
      for (const transition of suggestionPaper.current?.getAnimations?.() ?? []) transition.cancel();
      setAnimateSuggestions(false);
    }
    preference?.addEventListener("change", settle);
    return () => preference?.removeEventListener("change", settle);
  }, [props.open]);
  const activePane = layer.kind === "chat" ? chat : layer.kind === "history" ? history :
    layer.kind === "full" ? fullReader : reader;
  const scrollNode = () => activePane.current;

  function updateDraft(next: QaDraft) {
    if (!props.scopeKey || !allowed) return;
    edited.current = true;
    restoring.current = false;
    draftRef.current = next;
    if (editor.current) writeQaDraft(props.scopeKey, next, editor.current);
    setDraft(next);
  }
  function saveSelection(node: HTMLTextAreaElement) {
    if (node.value !== draftRef.current.text) return;
    const next = { ...draftRef.current, start: node.selectionStart, end: node.selectionEnd, direction: node.selectionDirection };
    if (next.start !== draftRef.current.start || next.end !== draftRef.current.end || next.direction !== draftRef.current.direction) updateDraft(next);
  }
  function restoreSelection() {
    const d = draftRef.current;
    input.current?.setSelectionRange(d.start, d.end, d.direction);
  }
  function suggest(text: string) {
    if (draftRef.current.text || composing.current) return;
    foldSuggestions();
    updateDraft({ text, start: text.length, end: text.length, direction: "none" });
    input.current?.focus({ preventScroll: true });
  }

  function go(next: Layer, trigger: HTMLElement, keyboard: boolean) {
    foldSuggestions();
    if (layer.kind === "chat" && input.current) saveSelection(input.current);
    const pane = scrollNode();
    const inPane = pane?.contains(trigger);
    stack.current.push({ layer, trigger, top: pane?.scrollTop ?? 0,
      offset: inPane ? trigger.getBoundingClientRect().top - pane!.getBoundingClientRect().top : 0 });
    navigation.current = { arrival: true, keyboard };
    setLayer(next);
  }
  function back() {
    if (layer.kind === "chat" && suggestionsVisible && suggestionOpen === true) {
      foldSuggestions();
      suggestionTrigger.current?.focus({ preventScroll: true });
      return true;
    }
    const previous = stack.current.pop();
    if (!previous) {
      if (input.current) saveSelection(input.current);
      return false;
    }
    navigation.current = { top: previous.top, focus: previous.trigger, offset: previous.offset, from: layer.kind };
    setLayer(previous.layer);
    return true;
  }
  useLayoutEffect(() => {
    props.back.current = back;
    return () => { props.back.current = null; };
  });
  useLayoutEffect(() => {
    if (!props.open || layer.kind !== "chat") return;
    if (restoring.current && draft.text) { restoring.current = false; restoreSelection(); }
    fitInput(input.current, chat.current);
    if (!navigation.current && sticky.current && chat.current && !activeQuestion.current) followBottom(chat.current);
  }, [draft.text, layer.kind, props.open]);
  useLayoutEffect(() => {
    const intent = navigation.current;
    const node = scrollNode();
    if (!intent || !node) return;
    navigation.current = null;
    const target = intent.jumpId ? document.getElementById(intent.jumpId) :
      intent.arrival && layer.kind === "full" ? node.querySelector<HTMLElement>('[data-target="true"]') : null;
    if (target) scrollToEntry(target, node);
    else if (intent.focus && node.contains(intent.focus) && intent.offset !== undefined) {
      node.scrollTop += intent.focus.getBoundingClientRect().top - node.getBoundingClientRect().top - intent.offset;
      const rect = intent.focus.getBoundingClientRect(), box = node.getBoundingClientRect();
      if (rect.bottom > box.bottom) node.scrollTop += rect.bottom - box.bottom + 6;
      else if (rect.top < box.top) node.scrollTop -= box.top - rect.top + 6;
    } else node.scrollTop = intent.top ?? 0;
    const heading = node.querySelector<HTMLElement>("h3");
    (target ?? (intent.focus?.isConnected ? intent.focus : heading))?.focus({ preventScroll: true });
    for (const action of node.getAnimations?.() ?? []) action.cancel();
    if (target) accent(target, "target");
    if (!intent.jumpId) accent(node, intent.arrival ? layer.kind === "history" ? "history" : "in" :
      intent.from === "history" ? "history-back" : "back", intent.keyboard);
    if (layer.kind === "chat") restoreSelection();
  }, [layer]);

  useLayoutEffect(() => {
    if (props.open) {
      restoreSelection();
      const frame = requestAnimationFrame(() => {
        if (chat.current && !chat.current.hidden) {
          fitInput(input.current, chat.current);
          if (sticky.current && !activeQuestion.current) followBottom(chat.current);
          else chat.current.scrollTop = chatTop.current;
        }
      });
      return () => { cancelAnimationFrame(frame); request.current = null; };
    } else {
      setSuggestionOpen(null);
      setAnimateSuggestions(false);
      request.current = null;
      receipt.current = null;
      newQuestion.current = null;
      retryFocus.current = null;
      setTurns(old => old.map(turn => turn.status === "pending" ? { ...turn, status: "unconfirmed" } : turn));
    }
    return () => { request.current = null; };
  }, [props.open]);
  useLayoutEffect(() => {
    if (!props.exited) return;
    stack.current = [];
    setLayer({ kind: "chat" });
  }, [props.exited]);

  function finish(id: string, status: Turn["status"], answerId?: string) {
    if (request.current?.id !== id) return;
    if (retryFocus.current?.button !== document.activeElement) retryFocus.current = null;
    if (answerId && props.open) receipt.current = { id, keyboard: request.current.keyboard };
    request.current = null;
    setTurns(old => old.map(turn => turn.id === id ? { ...turn, status, answerId } : turn));
  }
  useLayoutEffect(() => {
    const current = request.current;
    if (current && props.qaState.status === "failed") {
      finish(current.id, props.qaState.outcome ?? "failed");
    }
  }, [props.qaState]);

  async function send(question: string, keyboard: boolean, retry?: Turn, retryButton?: HTMLElement) {
    const value = question.trim();
    if (!allowed || !props.open || !value || composing.current || request.current || streaming) return;
    foldSuggestions();
    if (!retry) input.current?.focus({ preventScroll: true });
    // Change measure between turns, never under already visible streaming ink.
    if (!dense && !retry && (props.answers.length >= 2 ||
      needsReadingLayout(props.answers, Math.max(400, (chat.current?.clientWidth ?? 1060) - 100)))) setDense(true);
    const id = retry?.id ?? crypto.randomUUID();
    const token = {};
    request.current = { id, keyboard, token, previousId: props.qaState.status === "complete" ? props.qaState.answer.id : undefined };
    if (retry) {
      if (retryButton?.matches(":focus")) retryFocus.current = { button: retryButton, id };
      setTurns(old => old.map(turn => turn.id === id ? { ...turn, status: "pending", retrying: true } : turn));
    } else {
      newQuestion.current = { id, keyboard };
      setTurns(old => [...old, { id, question: value, status: "pending" }]);
      updateDraft(emptyQaDraft);
      sticky.current = true;
      setUnread(false);
    }
    try {
      const answer = await props.onAsk(value);
      if (request.current?.token !== token) return;
      if (answer) finish(id, "complete", answer.id);
      // Explicit failure is reported in qaState. A null return can also mean cancellation.
      else if (request.current?.token === token) setReturned(token);
    } catch {
      if (request.current?.token === token) finish(id, "unconfirmed");
    }
  }
  const [returned, setReturned] = useState<object | null>(null);
  useEffect(() => {
    if (!returned || returned !== request.current?.token || props.qaState.status === "streaming") return;
    const failure = props.qaState.status === "failed" ? props.qaState : null;
    finish(request.current.id, failure?.outcome ?? (failure ? "failed" : "unconfirmed"));
  }, [returned, props.qaState]);

  useLayoutEffect(() => {
    const node = chat.current;
    if (!props.open || !node) return;
    const arrival = newQuestion.current;
    const done = receipt.current;
    const newSentence = committed && committed !== lastCommitted.current;
    lastCommitted.current = committed;
    if (arrival) {
      newQuestion.current = null;
      activeQuestion.current = document.getElementById(prefix + "-q-" + arrival.id);
      accent(activeQuestion.current, "question", arrival.keyboard);
    }
    if (done) receipt.current = null;
    // The store and the awaiting caller can commit in separate paints. Start
    // on the first visible receipt only, never dim an already printed quote.
    const received = done?.id ?? (incoming ? request.current?.id : undefined);
    if (received && revealedTurn.current !== received) {
      revealedTurn.current = received;
      const group = document.getElementById(prefix + "-a-" + received)?.querySelector(".qa-evidence");
      if (group?.animate && layer.kind === "chat" && !document.hidden && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
        group.animate([{ opacity: .55 }, { opacity: 1 }], { duration: 150, easing: "ease-out", fill: "backwards" });
      }
    }
    if (arrival || done || newSentence) {
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed && node.contains(selection.anchorNode)) sticky.current = false;
      if (layer.kind === "chat" && sticky.current) {
        const question = activeQuestion.current;
        const limit = question?.isConnected ? node.scrollTop + question.getBoundingClientRect().top - node.getBoundingClientRect().top - 10 : node.scrollHeight;
        node.scrollTop = Math.max(0, Math.min(node.scrollHeight - node.clientHeight, limit));
        chatTop.current = node.scrollTop;
        if (node.scrollHeight - node.scrollTop - node.clientHeight > 2) {
          sticky.current = false;
          setUnread(true);
        }
      } else if (done || newSentence) setUnread(true);
    }
    const handoff = retryFocus.current;
    if (handoff && !request.current) {
      retryFocus.current = null;
      if (document.activeElement === document.body && !handoff.button.isConnected && layer.kind === "chat") {
        document.getElementById(prefix + "-a-" + handoff.id)?.focus({ preventScroll: true });
      }
    }
  }, [turns, incoming?.id, committed, props.open, layer.kind, prefix]);
  // A keyboard or a change of line width may move the row being read.
  // Observe only the viewport, never the streaming text or every answer.
  useLayoutEffect(() => {
    const pane = chat.current;
    if (!props.open || !pane || layer.kind !== "chat" || typeof ResizeObserver === "undefined" || !document.elementFromPoint) return;
    const remember = () => {
      const box = pane.getBoundingClientRect();
      const el = document.elementFromPoint(box.left + box.width / 2, box.top + 18)
        ?.closest<HTMLElement>(".qa-evidence-item,.qa-prose p,.qa-question,.qa-pair");
      readPoint.current = el && pane.contains(el) ? { element: el, offset: el.getBoundingClientRect().top - box.top } : null;
    };
    remember();
    pane.addEventListener("scroll", remember, { passive: true });
    const observer = new ResizeObserver(() => {
      fitInput(input.current, pane);
      if (sticky.current && !activeQuestion.current) followBottom(pane);
      else if (readPoint.current?.element.isConnected) {
        const mark = readPoint.current;
        pane.scrollTop += mark.element.getBoundingClientRect().top - pane.getBoundingClientRect().top - mark.offset;
      }
      remember();
    });
    observer.observe(pane);
    return () => {
      observer.disconnect();
      pane.removeEventListener("scroll", remember);
      readPoint.current = null;
    };
  }, [props.open, layer.kind, allowed]);

  useLayoutEffect(() => {
    if (allowed && !dense && !turns.length && !streaming && !busy && props.open &&
        needsReadingLayout(props.answers, Math.max(400, (chat.current?.clientWidth ?? 1060) - 100))) setDense(true);
  }, [allowed, props.open, props.answers, turns.length, streaming, busy, dense]);

  // One non-interactive edge per visible reading pane. Keep the native
  // scrollbar outside it. Observe the flow, not each turn or each glyph.
  useLayoutEffect(() => {
    const pane = activePane.current, veil = edge.current;
    if (!props.open || !pane || !veil) return;
    function paint() {
      if (!pane || !veil) return;
      const { scrollTop, scrollHeight, clientHeight } = pane;
      veil.toggleAttribute("data-top", scrollTop > 1);
      veil.toggleAttribute("data-bottom", scrollHeight - clientHeight - scrollTop > 1);
    }
    function measure() {
      if (!pane || !veil) return;
      veil.style.top = pane.offsetTop + "px";
      veil.style.height = pane.clientHeight + "px";
      veil.style.width = pane.clientWidth + "px";
      paint();
    }
    measure();
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    resize?.observe(pane);
    const flow = pane.querySelector(".qa-transcript,.qa-reading-paper");
    if (flow) resize?.observe(flow);
    pane.addEventListener("scroll", paint, { passive: true });
    return () => {
      resize?.disconnect();
      pane.removeEventListener("scroll", paint);
    };
  }, [activePane, props.open, allowed, answers.length, layer]);

  const suggestion = props.mode === "person" ? "Ta 以前明确提到过哪些在意的事？" : "这次相处里最值得记住的是什么？";
  const suggestions = [...new Set([...props.suggestedQuestions.filter(s => s.trim()).slice(0, 2), suggestion])];
  const layerTitle = layer.kind === "history" ? "返回问答" : layer.kind === "full" ? "返回该依据" : "返回回答";
  return <>
    <header className="qa-header">
      {props.heading}
      <nav className="qa-toolbar" aria-label="问答阅读层级">
      {layer.kind === "chat" ? <>{(allowed || withheldCount > 0) && <button className="qa-history-toggle" type="button"
        onClick={e => go({ kind: "history" }, e.currentTarget, e.detail === 0)}><svg aria-hidden="true" viewBox="0 0 26 26" width="26" height="26">
          <path d="M2.5 12a10.6 10.6 0 1 1 2 7M0 10l2.5 4L7 11M13 6v7l5 3" stroke="currentColor" strokeWidth="1.8" fill="none"/>
        </svg>聊过的</button>}</> :
        <button className="qa-link qa-reader-nav" type="button" onClick={back}>← {layerTitle}</button>}
      </nav>
      {props.closeControl}
    </header>
    <div ref={chat} data-dense={dense} onWheel={event => { if (event.deltaY < 0) sticky.current = false; }} className="qa-scroll" hidden={layer.kind !== "chat"} aria-label="问答内容"
      onScroll={e => {
        if (!props.open || layer.kind !== "chat") return;
        const el = e.currentTarget;
        chatTop.current = el.scrollTop;
        const was = sticky.current;
        sticky.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 2;
        if (sticky.current && !was) activeQuestion.current = null;
        if (sticky.current) setUnread(false);
      }}>
      <div className="qa-transcript">
      {!allowed ? <div className="qa-status" role="status" id={prefix + "-status"}>
        <p>{props.disabledMessage || "正在核对可用材料…"}</p>{props.verifying && <Skeleton/>}
        {props.disabledAction}
        {props.onRetryRead && <button type="button" className="qa-link" onClick={props.onRetryRead}>重新读取人物资料</button>}</div> :
        !rows.length && <p className="qa-reading-kicker" role="status">{verifyingSources && props.answers.length ? "正在核对这场录音的问答历史…" : "从一个想核对的问题开始。"}</p>}
      {allowed && rows.map(({ turn, answer }) => {
        const pending = turn.status === "pending";
        const liveText = pending && props.qaState.status === "streaming" && props.qaState.question === turn.question ? committed : "";
        return <section className="qa-pair" key={turn.id} data-turn={turn.id}>
          <div className="qa-question" id={prefix + "-q-" + turn.id} tabIndex={-1}>
            <div className="qa-byline">你</div><p>{turn.question}</p></div>
          <article className="qa-answer" aria-busy={pending} id={prefix + "-a-" + turn.id} tabIndex={-1}>
            {(answer || liveText) && <div className="qa-byline">Daily Brief</div>}
            {answer || liveText ? <div className="qa-prose">{(answer ? displayAnswer(answer) : liveText).split(/[\r\n]+/u).filter(Boolean).map((p, i) => <p key={i}>{p}</p>)}</div> : null}
            {answer ? verifyingSources && answer.citations?.length ? <p role="status">正在核对依据…</p> :
              <QaPaperCitations answer={answer} sources={sources} sourceSpeakerLabel={props.sourceSpeakerLabel} expanded={expanded.has(answer.id)}
                onExpand={() => setExpanded(old => { const next = new Set(old); if (next.has(answer.id)) next.delete(answer.id); else next.add(answer.id); return next; })}
                dense={dense}
                onOpen={(citation, button, keyboard) => go({ kind: "source", answerId: answer.id, citation }, button, keyboard)}/>
              : <div className="qa-pending qa-status" data-waiting={pending && !turn.retrying}>
                <p role="status">{pending ? props.qaState.status === "streaming" && props.qaState.phase === "reading" ? "正在核对可用材料…" : "正在生成回答…" :
                  turn.status === "unconfirmed" ? "连接已中断，本次回答的结果尚未确认。" : turn.status === "ineligible" ? "这次可用的问答材料已经变化。" : "这次回答未能生成。"}</p>

                {(!pending || turn.retrying) && turn.status !== "ineligible" && <button type="button" className="qa-link" aria-disabled={busy}
                  onKeyDown={e => { if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault(); }}
                  onClick={e => { if (e.detail <= 1) void send(turn.question, e.detail === 0, turn, e.currentTarget); }}>
                  {pending ? "正在重试…" : turn.status === "unconfirmed" ? "重新生成这次回答" : "重试这次回答"}</button>}
              </div>}
          </article>
        </section>;
      })}
      {allowed && props.qaState.status === "complete" && props.qaState.historyUnavailable &&
        <p className="qa-reading-kicker" role="status">回答已收到，本机空间不足或存储不可用，这次回答未能保存。</p>}
      </div>
    </div>
    <div className="qa-scroll qa-reader" hidden={layer.kind !== "history"} ref={history} aria-label="问答历史">
      <h3 tabIndex={-1}>聊过的</h3>
      {!answers.length && !withheldCount && <p>{props.verifying || verifyingSources ? "正在核对问答历史…" : "这个范围内还没有已完成的问答。"}</p>}
      {withheldCount > 0 && <p>另有 {withheldCount} 条历史回答，当前资料范围内无法核验。</p>}
      {answers.slice().reverse().map(answer => <button className="qa-list-entry" type="button" key={answer.id}
        onClick={() => {
          const row = rows.find(entry => entry.answer?.id === answer.id);
          if (!row) return;
          stack.current = [];
          navigation.current = { jumpId: prefix + "-q-" + row.turn.id };
          sticky.current = false;
          setLayer({ kind: "chat" });
        }}><strong>{answer.question}</strong><span>{new Date(answer.createdAt).toLocaleString("zh-CN", { dateStyle: "medium", timeStyle: "short" })}</span></button>)}
    </div>
    {("answerId" in layer) && <div className="qa-scroll qa-reader" hidden={layer.kind !== "source"} ref={reader}>
      <QaReadingPaper evidence={evidence} day={null} sourceDay={props.sourceDay} sourceSpeakerLabel={props.sourceSpeakerLabel} animated headingId={prefix + "-source"}
        onFull={(index, button) => {
          const source = evidence?.sources[index];
          if (source) go({ ...layer, kind: "full", source: sourceKey(source) }, button, button.matches(":focus-visible"));
        }}/>
    </div>}
    {layer.kind === "full" && <div className="qa-scroll qa-reader" ref={fullReader}>
      <QaReadingPaper evidence={evidence} day={day} fullSource={fullSource} sourceDay={props.sourceDay} sourceSpeakerLabel={props.sourceSpeakerLabel}
        animated headingId={prefix + "-full"} onFull={() => {}}/>
    </div>}
    <div className="qa-veil" ref={edge} aria-hidden="true"/>
    <form className="qa-composer" hidden={layer.kind !== "chat"} onSubmit={e => { e.preventDefault(); void send(draftRef.current.text, false); }}>
      {unread && <button type="button" className="qa-jump" onClick={() => {
        input.current?.focus({ preventScroll: true });
        if (chat.current) followBottom(chat.current);
        activeQuestion.current = null;
        sticky.current = true;
        setUnread(false);
      }}>查看新回答 ↓</button>}
      {allowed && <div className="qa-suggestion-anchor" onBlur={e => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) foldSuggestions();
      }}>
        <button type="button" className="qa-suggestion-trigger" ref={suggestionTrigger}
          aria-expanded={suggestionsVisible} aria-controls={prefix + "-suggestions"}
          onClick={e => {
            setAnimateSuggestions(e.detail > 0);
            setSuggestionOpen(!suggestionsVisible);
          }}>提问建议<span aria-hidden="true" className="qa-suggestion-chevron"/></button>
        <div className="qa-suggestion-paper" ref={suggestionPaper} data-open={suggestionsVisible} data-motion={animateSuggestions}
          id={prefix + "-suggestions"} aria-hidden={!suggestionsVisible} inert={!suggestionsVisible}>
          <div className="qa-suggestions">
            {draft.text && <p>清空输入框后可选用建议。</p>}
            {suggestions.map(s => <button key={s} type="button" disabled={!!draft.text || busy || streaming}
              onClick={() => suggest(s)}>{s}</button>)}
          </div>
        </div>
      </div>}
      <div className="qa-input-row"><textarea ref={input} rows={1} maxLength={4000} aria-label="你的问题" value={draft.text}
        aria-describedby={allowed ? prefix + "-keys" : prefix + "-status"} disabled={!allowed}
        placeholder={allowed ? "还想问些什么？" : "暂时无法提问"} onSelect={e => saveSelection(e.currentTarget)} onBlur={e => saveSelection(e.currentTarget)}
        onChange={e => {
          const el = e.currentTarget;
          foldSuggestions();
          updateDraft({ text: el.value, start: el.selectionStart, end: el.selectionEnd, direction: el.selectionDirection });
        }} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={e => {
          if (e.key !== "Enter" || e.shiftKey || composing.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
          if (!window.matchMedia?.("(pointer: coarse)").matches || e.ctrlKey || e.metaKey) {
            e.preventDefault();
            if (!e.repeat) void send(draftRef.current.text, true);
          }
        }}/>
        <button type="submit" className="qa-send" disabled={!allowed || busy || streaming || !draft.text.trim()}
          onClick={e => { e.preventDefault(); if (e.detail <= 1) void send(draftRef.current.text, e.detail === 0); }}>发送<svg viewBox="0 0 20 24" width="20" height="24" aria-hidden="true">
            <path d="M10 22V2M3 10L10 2L17 10" stroke="currentColor" strokeWidth="1.7" fill="none"/>
          </svg></button></div>
      {allowed && <small id={prefix + "-keys"} className="qa-key-hint">Shift + Enter 换行</small>}
    </form>
  </>;
}

function Skeleton() {
  return <div aria-hidden="true" className="qa-skeleton"><i/><i/></div>;
}
