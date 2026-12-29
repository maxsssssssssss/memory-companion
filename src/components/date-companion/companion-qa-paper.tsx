"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { DayPayload } from "@/lib/domain/day-payload";
import type { DcInteractionRead } from "@/lib/domain/date-companion-stage2";
import type { QaState, SourceRefVM } from "@/lib/domain/date-companion";
import type { QuestionAnswer } from "@/lib/domain/types";
import type { DateCompanionQaMode } from "@/lib/client/date-companion-session";
import { containBookModalScroll } from "./book-modal-scroll";
import { QaPaperConversation } from "./companion-qa-paper-conversation";
import type { QaSourceSpeakerLabel } from "./companion-qa-paper-sources";
import bookStyles from "./book-panels.module.css";
import styles from "./date-companion.module.css";
import "./companion-qa-paper.css";

export type QaPaperProps = {
  mode: DateCompanionQaMode;
  title: string;
  scopeKey: string | null;
  disabledMessage?: string;
  disabledAction?: ReactNode;
  onRetryRead?: () => void;
  checkCatalog?: (signal: AbortSignal) => Promise<void>;
  verifying: boolean;
  enabled: boolean;
  openFromLink?: boolean;
  answers: QuestionAnswer[];
  withheldCount?: number;
  qaState: QaState & { historyUnavailable?: boolean };
  suggestedQuestions: readonly string[];
  sources: readonly SourceRefVM[];
  recordingId?: string;
  recordingRevision?: object;
  recordingReview?: DcInteractionRead;
  sourceDay: (uploadId: string) => DayPayload | null;
  sourceSpeakerLabel: QaSourceSpeakerLabel;
  onActivate: () => void;
  onCancel: () => void;
  onAsk: (question: string) => Promise<QuestionAnswer | null>;
};

function finishMotion(dialog: HTMLDialogElement) {
  for (const action of dialog.getAnimations?.({ subtree: true }) ?? []) {
    if (action.effect?.getTiming().iterations !== Infinity && action.playbackRate) action.finish();
  }
}

function PaperHeading({ id, title }: { id: string; title: string }) {
  const node = useRef<HTMLHeadingElement>(null);
  const [clipped, setClipped] = useState(false);
  const [full, setFull] = useState(false);
  useLayoutEffect(() => {
    const el = node.current;
    if (!el || full || typeof ResizeObserver !== "function") return;
    const measure = () => {
      const text = el.firstElementChild ?? el;
      if (text.clientWidth) setClipped(text.scrollWidth > text.clientWidth + 1);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, [title, full]);
  return <h2 ref={node} id={id} title={title} data-full={full}>
    {clipped ? <button type="button" aria-expanded={full} onBlur={() => setFull(false)}
      onClick={() => setFull(!full)}>{title}</button> : title}
  </h2>;
}

export function CompanionQaPaper(props: QaPaperProps) {
  const recording = props.mode === "current-interaction";
  const label = recording ? "问问这次相处" : "问问 Ta";
  const id = useId();
  const [open, setOpen] = useState(false);
  const [visited, setVisited] = useState(false);
  const [exited, setExited] = useState(false);
  useEffect(() => {
    const check = props.checkCatalog;
    if (!open || !check) return;
    const controller = new AbortController();
    let reading = false;
    const refresh = async () => {
      if (reading || document.visibilityState === "hidden") return;
      reading = true;
      try { await check(controller.signal); } finally { reading = false; }
    };
    // Other devices and direct API writes do not emit this tab's withdrawal notification.
    void refresh();
    const timer = window.setInterval(refresh, 5000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [open, props.checkCatalog]);
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const maskDown = useRef(false);
  const staticAction = useRef(false);
  const release = useRef<(() => void) | null>(null);
  const back = useRef<(() => boolean) | null>(null);
  const request = useRef({ active: false, cancel: props.onCancel });
  request.current = { active: props.qaState.status === "streaming", cancel: props.onCancel };

  function toggle(next: boolean, keyboard: boolean) {
    staticAction.current = keyboard;
    if (next) {
      props.onActivate();
      setExited(false);
      setVisited(true);
    } else if (request.current.active) request.current.cancel();
    setOpen(next);
  }
  useEffect(() => {
    if (!props.openFromLink) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("qa") !== "ta") return;
    url.searchParams.delete("qa");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    toggle(true, true);
  }, [props.openFromLink]);

  // Keep the real masthead in place (it can be off screen in a scrolled book).
  // The native modal still covers it for hit testing and keyboard containment.
  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el || exited || !visited) return;
    const mast = trigger.current?.closest<HTMLElement>("[data-companion-masthead]");
    const viewport = window.visualViewport;
    function measure() {
      if (!el) return;
      const visual = viewport && viewport.scale === 1 ? viewport : null;
      const top = visual?.offsetTop ?? 0;
      const height = visual?.height ?? window.innerHeight;
      const bar = Math.max(0, (mast?.getBoundingClientRect().bottom ?? 0) - top);
      const inset = height > 510 && bar < height / 3 ? bar : 0;
      el.style.setProperty("--qa-top", top + "px");
      el.style.setProperty("--qa-mast", inset + "px");
      el.style.setProperty("--qa-view", height + "px");
      el.style.setProperty("--qa-rail", Math.max(0, window.innerWidth - document.documentElement.clientWidth) + "px");
    }
    function settle() {
      if (el) finishMotion(el);
    }
    measure();
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    if (mast) resize?.observe(mast);
    const reflow = () => { settle(); measure(); };
    window.addEventListener("resize", reflow);
    viewport?.addEventListener("resize", measure);
    viewport?.addEventListener("scroll", measure);
    window.addEventListener("blur", settle);
    document.addEventListener("visibilitychange", settle);
    return () => {
      resize?.disconnect();
      window.removeEventListener("resize", reflow);
      viewport?.removeEventListener("resize", measure);
      viewport?.removeEventListener("scroll", measure);
      window.removeEventListener("blur", settle);
      document.removeEventListener("visibilitychange", settle);
    };
  }, [visited, exited]);

  useLayoutEffect(() => {
    const el = dialog.current, paper = panel.current;
    if (!el || !paper) return;
    let valid = true;
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    el.dataset.static = String(staticAction.current || Boolean(media?.matches));
    function finish() {
      if (!valid || open || !el?.open) return;
      el.close();
      setExited(true);
      release.current?.();
      release.current = null;
      trigger.current?.focus({ preventScroll: true });
    }
    function settle() {
      if (!media?.matches || !el) return;
      el.dataset.static = "true";
      finishMotion(el);
      finish();
    }
    if (open) {
      if (!el.open) {
        el.dataset.phase = "closed";
        el.showModal();
        release.current = containBookModalScroll(el);
        paper.getBoundingClientRect();
      }
      closeButton.current?.focus({ preventScroll: true });
      el.dataset.phase = "open";
    } else if (el.open) {
      el.dataset.phase = "closed";
      paper.getBoundingClientRect();
      const transitions = paper.getAnimations?.().filter(a => "transitionProperty" in a && a.transitionProperty === "transform") ?? [];
      if (!transitions.length) finish();
      else void Promise.allSettled(transitions.map(a => a.finished)).then(finish);
    }
    media?.addEventListener("change", settle);
    return () => { valid = false; media?.removeEventListener("change", settle); };
  }, [open, visited]);
  useLayoutEffect(() => {
    const el = dialog.current;
    // Replacing an invalidated scope can remove its focused reader or input.
    if (open && el?.open && (!el.contains(document.activeElement) || document.activeElement?.matches(":disabled") ||
      document.activeElement?.closest("[hidden]"))) closeButton.current?.focus({ preventScroll: true });
  }, [open, props.scopeKey, props.disabledMessage, props.answers, props.sources]);
  useEffect(() => () => {
    release.current?.();
    if (request.current.active) request.current.cancel();
  }, []);
  function dismiss(keyboard: boolean) {
    if (!back.current?.()) toggle(false, keyboard);
  }

  return <>
    <button type="button" ref={trigger} className={recording ? `${styles.qaTrigger} ${bookStyles.bookTrigger}` : styles.qaTrigger}
      data-qa-trigger={props.mode} aria-label={label} aria-controls={id} aria-haspopup="dialog" aria-expanded={open}
      onClick={e => toggle(true, e.detail === 0)}>
      <span className={styles.qaTriggerMark} aria-hidden="true">?</span><span className={styles.qaTriggerLabel}>{label}</span>
    </button>
    {visited && createPortal(<dialog id={id} ref={dialog} className="qa-shell" data-formal-qa={props.mode}
      aria-labelledby={id + "-title"} aria-describedby={id + "-scope"}
      onCancel={e => { e.preventDefault(); dismiss(true); }}
      onKeyDownCapture={e => {
        if (e.key !== "Escape" || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
        e.preventDefault(); e.stopPropagation();
        const name = e.target instanceof Element && e.target.closest<HTMLButtonElement>(".qa-heading button[aria-expanded=true]");
        if (name) { name.click(); return; }
        if (!e.repeat) dismiss(true);
      }}
      onPointerDown={e => { maskDown.current = e.target === e.currentTarget; }}
      onClick={e => {
        if (e.target !== e.currentTarget || !maskDown.current) return;
        maskDown.current = false;
        if (open) dismiss(false);
        else {
          const rect = trigger.current?.getBoundingClientRect();
          if (rect && e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom) toggle(true, false);
        }
      }}>
      <article ref={panel} className="qa-panel">
        <svg aria-hidden="true" className="qa-corner" viewBox="0 0 40 34">
          <path d="M.5 33Q.6 30 5 27L35 2Q37 0 40 0C34 2 33 5 32 10L29 26Q28 32 23 32L6 31Q2 31 .5 33Z"/>
        </svg>
        <div className="qa-window"><div className="qa-print">
        <QaPaperConversation key={props.scopeKey ?? "unverified"} {...props} open={open} exited={exited} back={back}
          heading={<div className="qa-heading">
            <PaperHeading key={props.title} id={id + "-title"} title={props.title}/>
            <p id={id + "-scope"}>{recording ? "Daily Brief 根据这场录音可用的本机材料回答。" :
              props.enabled ? "根据已确认的相处记录回答" : "仅限当前关系中可用的记录"}</p>
          </div>}
          closeControl={<button type="button" className="qa-close" ref={closeButton} aria-label="关闭问答"
            onClick={e => toggle(!open, e.detail === 0)}>
            <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24">
              <path d="M3 3L21 21M3 21L21 3" fill="none" stroke="currentColor" strokeWidth="2"/>
            </svg>
          </button>}/>

        </div></div>
      </article>
    </dialog>, document.body)}
  </>;
}
