"use client";

import Link from "next/link";
import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react";

import type { DailyReflectionWorkingCardDetailView, DailyReflectionWorkingCardView } from "@/lib/domain/daily-reflection-api";

import { formatTimestamp } from "../../date-companion/companion-transcript";
import { keepCardOrigin, type CardOrigin } from "../return-source-origin";
import { reflectionSessionPath } from "../reflection-product";
import { readingSourceLabels } from "../reflection-reading-data";
import { CardDate, CardIcon, CardTitleText, cardKindLabel } from "./card-look";
import look from "./card-look.module.css";
import styles from "./card-reader.module.css";

type EditorSelection = Readonly<{
  field: "title" | "content";
  start: number;
  end: number;
  direction: "forward" | "backward" | "none";
}>;
export type CardReaderDraft = Readonly<{ title: string; content: string; selection?: EditorSelection }>;
export type CardReaderFeedback = Readonly<{
  kind: "saving" | "saved" | "failure" | "conflict" | "unknown" | "confirmed";
  message: string;
}>;

type CardReaderPosition = Readonly<{ y: number; restoreKey: number | string; focusQuoteId?: string; openingHeight?: number }>;
type CardReaderLifecycle = "archive" | "restore" | "remove";
type CardReaderViewProps = Readonly<{
  origin?: CardOrigin;
  card: DailyReflectionWorkingCardDetailView | undefined;
  summary?: DailyReflectionWorkingCardView;
  cardId?: string;
  animate: boolean;
  loading: boolean;
  error?: string;
  feedback?: CardReaderFeedback;
  draft?: CardReaderDraft;
  quotesOpen: boolean;
  position: CardReaderPosition;
  onClose(animate: boolean): void;
  onExited(): void;
  onRetry(): void;
  onEdit(): void;
  onDraft(draft: CardReaderDraft): void;
  onSelection?(selection: EditorSelection): void;
  onCancelEdit(): void;
  onSave(): void;
  onVerify(): void;
  onRebase?(): void;
  onQuotes(open: boolean): void;
  onPosition(y: number): void;
  onSource(href: string, quoteId: string, y: number, event: MouseEvent<HTMLAnchorElement>): void;
  onLifecycle(action: CardReaderLifecycle): void;
  memory?: ReactNode;
  confirmation?: ReactNode;
  lifecycleBusy?: boolean;
}>;

const statusLabels = { generated: "等待保存", review_pending: "稍后再看", archived: "已归档", removed: "已移除" } as const;

function keepFocusInDialog(event: KeyboardEvent<HTMLDialogElement>) {
  if (event.key !== "Tab" || !(event.target instanceof Element) || event.target.closest("dialog") !== event.currentTarget) return;
  const focusable = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
    "button:not(:disabled), a[href], input:not(:disabled), textarea:not(:disabled), select:not(:disabled), summary, [tabindex='0']"
  )).filter(node => node.closest("dialog") === event.currentTarget && node.getClientRects().length > 0 && !node.closest("[inert]"));
  const first = focusable.at(0);
  const last = focusable.at(-1);
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first?.focus();
  }
}

export function CardReaderConfirmation({ open, title, children, confirmLabel, cancelLabel = "取消", busy = false, confirmDisabled = false,
  onCancel, onConfirm }: Readonly<{
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  busy?: boolean;
  confirmDisabled?: boolean;
  onCancel(): void;
  onConfirm(): void;
}>) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const label = useId();

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      element.showModal();
      cancel.current?.focus({ preventScroll: true });
    } else if (!open && element.open) element.close();
  }, [open]);

  return <dialog ref={dialog} className={`${look.look} ${styles["cr-confirm"]}`} role="alertdialog"
    inert={!open} aria-labelledby={label} aria-busy={busy || undefined} onKeyDown={keepFocusInDialog} onCancel={event => {
      event.preventDefault();
      event.stopPropagation();
      if (!busy) onCancel();
    }}>
    <h2 id={label}>{title}</h2>
    {children}
    <div className={styles["cr-confirm__actions"]}>
      <button ref={cancel} type="button" className={styles["cr-plain"]} onClick={onCancel} disabled={busy}>{cancelLabel}</button>
      <button type="button" className={styles["cr-pill"]} onClick={onConfirm} disabled={busy || confirmDisabled}>{busy ? "正在处理…" : confirmLabel}</button>
    </div>
  </dialog>;
}

type Evidence = DailyReflectionWorkingCardDetailView["evidence"][number];

function evidenceReflectionId(card: DailyReflectionWorkingCardDetailView, evidence: Evidence) {
  if (evidence.sourceReflectionId) {
    return card.sourceReflectionIds.includes(evidence.sourceReflectionId) ? evidence.sourceReflectionId : undefined;
  }
  return card.sourceReflectionIds.length === 1 ? card.sourceReflectionIds[0] : undefined;
}

function evidenceSpeaker(evidence: Evidence) {
  const raw = evidence.speaker?.trim();
  const numbered = raw?.match(/^speaker[\s_-]+(\d+)$/iu);
  return evidence.speakerDisplayName || (numbered ? `说话人 ${numbered[1]}` : raw);
}

const evidenceOriginLabels: Record<Evidence["effectiveOrigin"], string> = {
  ...readingSourceLabels,
  manual_note: "手记原文",
  ai_derived_observation: "整理观察",
  legacy_unknown: readingSourceLabels.unknown
};

function QuoteList({ card, onSource, origin }: Readonly<{
  origin?: CardOrigin;
  card: DailyReflectionWorkingCardDetailView;
  onSource(href: string, quoteId: string, event: MouseEvent<HTMLAnchorElement>): void;
}>) {
  if (card.sourceUnavailable) return <p className={styles["cr-source-unavailable"]} role="status">原话来源已不可用，卡片文字仍可阅读。</p>;
  if (!card.evidence.length) return <p className={styles["cr-source-unavailable"]}>这张卡片没有可读取的原话。</p>;
  const groups = new Map<string, Evidence[]>();
  for (const evidence of card.evidence) {
    const reflectionId = evidenceReflectionId(card, evidence) ?? "";
    const key = `${reflectionId}:${evidence.uploadId}:${evidence.effectiveOrigin}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)?.push(evidence);
  }

  return <div className={styles["cr-quotes__sources"]}>
    {Array.from(groups, ([key, evidenceGroup], index) => <section className={styles["cr-quote"]} key={key}>
      <h3>{groups.size > 1 ? `来源 ${index + 1} · ` : ""}{evidenceOriginLabels[evidenceGroup[0]!.effectiveOrigin]}</h3>
      {evidenceGroup.map(evidence => {
        const reflectionId = evidenceReflectionId(card, evidence);
        const params = new URLSearchParams({ segment: evidence.sourceSegmentId, fromCard: card.id });
        const href = reflectionId ? keepCardOrigin(`${reflectionSessionPath(reflectionId)}?${params.toString()}`, origin) : undefined;
        const speaker = evidenceSpeaker(evidence);
        return <div className={styles["cr-quote__evidence"]} key={evidence.sourceSegmentId}>
          <blockquote>{evidence.text}</blockquote>
          <p className={styles["cr-quote__meta"]}>{speaker ? `${speaker} · ` : ""}
            {formatTimestamp(evidence.startSeconds)}—{formatTimestamp(evidence.endSeconds)}
          </p>
          {href && <Link className={`${styles["cr-plain"]} ${styles["cr-quote__link"]}`} href={href} prefetch={false}
            data-quote-trigger={evidence.sourceSegmentId} onClick={event => onSource(href, evidence.sourceSegmentId, event)}>
            查看完整文字稿 <CardIcon name="arrow" />
          </Link>}
        </div>;
      })}
    </section>)}
  </div>;
}

export function CardReaderView(props: CardReaderViewProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const port = useRef<HTMLDivElement>(null);
  const readingContent = useRef<HTMLDivElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const quotesButton = useRef<HTMLButtonElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const titleField = useRef<HTMLInputElement>(null);
  const bodyField = useRef<HTMLTextAreaElement>(null);
  const editorFor = useRef<string | undefined>(undefined);
  const previousMode = useRef<{ id: string; editing: boolean } | undefined>(undefined);
  const readingTitle = useRef<HTMLHeadingElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const menuBox = useRef<HTMLDivElement>(null);
  const outsidePress = useRef(false);
  const lastVisible = useRef<CardReaderViewProps | null>(null);
  const lastPosition = useRef<{ cardId: string; key: CardReaderPosition["restoreKey"] } | undefined>(undefined);
  const pendingScrollRestore = useRef<ResizeObserver | undefined>(undefined);
  const wasEditing = useRef(false);
  const [menu, setMenu] = useState(false);
  const [retryCard, setRetryCard] = useState<string>();
  const headingId = useId();
  const quotesId = useId();
  const menuId = useId();

  const open = Boolean(props.cardId);
  const [keepExitContent, setKeepExitContent] = useState(open);
  if (open) lastVisible.current = props;
  const display = !open && keepExitContent ? lastVisible.current ?? props : props;
  const { card, summary, draft, feedback, quotesOpen } = display;
  const headingCard = card ?? summary;
  const titleText = headingCard?.title ?? "卡片";
  const retrying = display.loading && retryCard === display.cardId;
  const openingHeight = display.position.openingHeight;
  const restoredAnchor = openingHeight && Number.isFinite(openingHeight) && openingHeight > 0
    ? { "--cr-opening-height": `${openingHeight}px` } as CSSProperties : undefined;
  const editBusy = feedback?.kind === "saving";
  const checkingSave = feedback?.kind === "unknown";
  const editing = Boolean(draft && card && card.status !== "removed");

  // Run only on an actual read/edit change for the same loaded card. A first
  // response, background read or restored draft must not replay the transition.
  useLayoutEffect(() => {
    const previous = previousMode.current;
    previousMode.current = open && card?.id ? { id: card.id, editing } : undefined;
    if (!open || !card?.id || previous?.id !== card.id || previous.editing === editing) return;
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (preference.matches || document.hidden) return;
    const layers = port.current?.querySelectorAll<HTMLElement>("[data-edit-surface], [data-reader-actions]");
    const animations = Array.from(layers ?? [], layer => layer.animate?.(
      [{ opacity: .76 }, { opacity: 1 }], { duration: 155, easing: "cubic-bezier(.23, 1, .32, 1)" }
    ));
    const cancel = () => animations.forEach(animation => animation?.cancel());
    const onPreference = () => { if (preference.matches) cancel(); };
    preference.addEventListener("change", onPreference);
    return () => { preference.removeEventListener("change", onPreference); cancel(); };
  }, [editing, open, card?.id]);

  useLayoutEffect(() => {
    if (!open || !editing || !card) { editorFor.current = undefined; return; }
    if (editorFor.current === card.id) return;
    editorFor.current = card.id;
    const range = draft?.selection;
    if (!range) return;
    const field = range.field === "title" ? titleField.current : bodyField.current;
    field?.setSelectionRange(range.start, range.end, range.direction);
  }, [open, editing, card, draft?.selection]);

  function rememberSelection(field: "title" | "content", input: HTMLInputElement | HTMLTextAreaElement) {
    if (input.selectionStart === null || input.selectionEnd === null) return;
    props.onSelection?.({ field, start: input.selectionStart, end: input.selectionEnd, direction: input.selectionDirection ?? "none" });
  }

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      element.showModal();
      backButton.current?.focus({ preventScroll: true });
    } else if (!open && element.open) {
      element.close();
      lastPosition.current = undefined;
      wasEditing.current = false;
      setMenu(false);
      props.onExited();
    }
  }, [open, props.onExited]);

  // close() releases modality and focus immediately. Keep the last reading
  // surface intact only while the browser is still painting its native exit.
  useLayoutEffect(() => {
    if (open) { setKeepExitContent(true); return; }
    if (!lastVisible.current) return;
    let current = true;
    const release = () => {
      if (!current) return;
      lastVisible.current = null;
      setKeepExitContent(false);
    };
    const transitions = dialog.current?.getAnimations?.() ?? [];
    if (transitions.length) void Promise.allSettled(transitions.map(transition => transition.finished)).then(release);
    else release();
    return () => { current = false; };
  }, [open]);

  useLayoutEffect(() => {
    if (!retryCard) return;
    if (retryCard !== props.cardId || card) {
      // A successful retry removes its button. Keep the user's focus inside
      // the reader unless they moved it to another control while it was busy.
      if (retryCard === card?.id && document.activeElement === document.body) {
        (readingTitle.current ?? backButton.current)?.focus({ preventScroll: true });
      }
      setRetryCard(undefined);
    }
  }, [retryCard, props.cardId, card]);

  useLayoutEffect(() => () => {
    pendingScrollRestore.current?.disconnect();
    pendingScrollRestore.current = undefined;
  }, [props.cardId, props.position.restoreKey]);

  useLayoutEffect(() => {
    const reading = port.current;
    if (!open || !reading || !card) return;
    if (lastPosition.current?.cardId === card.id && lastPosition.current.key === props.position.restoreKey) return;
    lastPosition.current = { cardId: card.id, key: props.position.restoreKey };
    const target = props.position.y;
    reading.scrollTop = target;
    const content = readingContent.current;
    if (reading.scrollTop + 1 < target && content && typeof ResizeObserver !== "undefined") {
      // The memory state can arrive after the card. Keep the requested point
      // while the shorter initial content can only scroll part of the way.
      const observer = new ResizeObserver(() => {
        if (pendingScrollRestore.current !== observer) return;
        reading.scrollTop = target;
        if (reading.scrollTop + 1 >= target) {
          observer.disconnect();
          pendingScrollRestore.current = undefined;
        }
      });
      pendingScrollRestore.current = observer;
      observer.observe(content);
    }
    if (props.position.focusQuoteId) {
      const link = Array.from(reading.querySelectorAll<HTMLElement>("[data-quote-trigger]"))
        .find(node => node.dataset.quoteTrigger === props.position.focusQuoteId && !node.closest("[inert]"));
      (link ?? quotesButton.current ?? backButton.current)?.focus({ preventScroll: true });
      wasEditing.current = editing;
    }
  }, [card, editing, open, props.position]);

  useLayoutEffect(() => {
    if (!open) return;
    if (editing && !wasEditing.current) titleField.current?.focus({ preventScroll: true });
    if (!editing && wasEditing.current) editButton.current?.focus({ preventScroll: true });
    wasEditing.current = editing;
  }, [editing, open]);

  function interruptScrollRestore() {
    const pending = pendingScrollRestore.current;
    if (!pending) return;
    pending.disconnect();
    pendingScrollRestore.current = undefined;
    if (port.current) props.onPosition(port.current.scrollTop);
  }

  function closeMenu() {
    setMenu(false);
    moreButton.current?.focus({ preventScroll: true });
  }

  function lifecycle(action: CardReaderLifecycle) {
    closeMenu();
    props.onLifecycle(action);
  }

  function outside(event: PointerEvent<HTMLDialogElement>) {
    if (event.target !== event.currentTarget) return false;
    const { left, top, right, bottom } = event.currentTarget.getBoundingClientRect();
    return event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom;
  }

  const canManage = card?.status === "saved" || card?.status === "archived" || card?.status === "removed";
  const memoryBlocksRemoval = card?.memoryLifecycleStatus === "active" || card?.memoryLifecycleStatus === "revocation_requested";

  return <dialog ref={dialog} className={`${look.look} ${styles["cr-reader"]}`} inert={!open} aria-labelledby={headingId}
    style={restoredAnchor}
    data-card-reader={display.cardId} data-foreground-focus-scope="" data-animate={props.animate ? "yes" : undefined}
    onPointerDown={event => {
      interruptScrollRestore();
      outsidePress.current = outside(event);
      if (menu && event.target instanceof Node && !menuBox.current?.contains(event.target)) setMenu(false);
    }} onPointerUp={event => {
      if (outsidePress.current && outside(event)) props.onClose(true);
      outsidePress.current = false;
    }} onKeyDown={event => {
      if (event.target instanceof Element && event.target.closest("dialog") !== event.currentTarget) return;
      interruptScrollRestore();
      if (event.key === "Escape" && menu) {
        event.preventDefault();
        closeMenu();
        return;
      }
      if (event.target instanceof HTMLButtonElement && event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
      keepFocusInDialog(event);
    }} onCancel={event => {
      if (event.target !== event.currentTarget) return;
      event.preventDefault();
      props.onClose(false);
    }}>
    <div className={styles["cr-reader__top"]}>
      <button className={`${styles["cr-plain"]} ${styles["cr-reader__back"]}`} type="button" ref={backButton}
        onClick={event => props.onClose(event.detail !== 0)}>
        <span className={styles["cr-orb"]}><CardIcon name="back" /></span>{props.origin?.kind === "return" ? "返回回看" : props.origin ? "返回一起想" : "返回卡片"}
      </button>
      {canManage && <div className={styles["cr-reader__menu"]} ref={menuBox}>
        <button ref={moreButton} className={styles["cr-orb"]} type="button" aria-label="更多操作" aria-expanded={menu} aria-controls={menuId}
          onClick={() => setMenu(visible => !visible)}><CardIcon name="more" /></button>
        <div className={styles["cr-reader__popup"]} id={menuId} hidden={!menu}>
          {card?.status === "saved" ? <button className={styles["cr-plain"]} type="button" disabled={display.lifecycleBusy} onClick={() => lifecycle("archive")}>归档卡片</button>
            : <button className={styles["cr-plain"]} type="button" disabled={display.lifecycleBusy} onClick={() => lifecycle("restore")}>恢复卡片</button>}
          {card?.status !== "removed" && <button className={styles["cr-plain"]} type="button" onClick={() => lifecycle("remove")}
            disabled={display.lifecycleBusy || memoryBlocksRemoval} title={memoryBlocksRemoval ? "请先撤回长期使用" : undefined}>移除卡片</button>}
        </div>
      </div>}
    </div>

    <div ref={port} className={styles["cr-reader__port"]} data-reader-scroll data-pending={!card || undefined} onWheel={interruptScrollRestore} onScroll={event => {
      if (open && card && !pendingScrollRestore.current) props.onPosition(event.currentTarget.scrollTop);
    }}>
      <div className={styles["cr-reader__content"]} ref={readingContent}>
        <p className={styles["cr-reader__metadata"]} aria-hidden={headingCard ? undefined : true}>
          {headingCard && <>{cardKindLabel(headingCard.cardKind)} <span aria-hidden="true">·</span> <CardDate card={headingCard} full />
            {headingCard.status !== "saved" && <><span aria-hidden="true">·</span> {statusLabels[headingCard.status]}</>}
          </>}
        </p>
        <h2 className={`${styles["cr-reader__title"]} ${editing ? "" : styles["cr-reader__card-title"]}`} id={headingId} data-reader-title={card ? "" : undefined}
          aria-label={editing ? undefined : titleText} ref={readingTitle} tabIndex={-1}>{editing ? "修改卡片" : <CardTitleText title={titleText} />}</h2>
        {!card ? <div className={styles["cr-reader__pending"]}>
          {display.loading ? <p role="status" className={styles["cr-reader__loading"]}>正在读取完整内容…</p>
            : <p className={styles["cr-reader__error"]} role="alert">{display.error ?? "这张卡片暂时无法打开。"}</p>}
          {(!display.loading || retrying) && <button className={styles["cr-plain"]} type="button" aria-disabled={retrying || undefined}
            onClick={() => {
              if (display.loading || !props.cardId) return;
              setRetryCard(props.cardId);
              props.onRetry();
            }}>重新尝试</button>}
        </div> : <>
          {editing && draft ? <form className={styles["cr-editor"]} data-edit-surface onSubmit={event => {
            event.preventDefault();
            props.onSave();
          }}>
            <label>标题<input ref={titleField} name="title" aria-label="编辑卡片标题" value={draft.title} maxLength={240} required readOnly={checkingSave}
              onSelect={event => rememberSelection("title", event.currentTarget)}
              onChange={event => props.onDraft({ ...draft, title: event.currentTarget.value })} /></label>
            <label>正文<textarea ref={bodyField} name="content" aria-label="编辑卡片正文" value={draft.content} maxLength={20_000} required rows={7} readOnly={checkingSave}
              onSelect={event => rememberSelection("content", event.currentTarget)}
              onChange={event => props.onDraft({ ...draft, content: event.currentTarget.value })} /></label>
            <div className={styles["cr-editor__actions"]}>
              <button className={styles["cr-plain"]} type="button" onClick={props.onCancelEdit} disabled={editBusy || checkingSave}>取消修改</button>
              <button className={styles["cr-pill"]} type="submit" disabled={editBusy || checkingSave || feedback?.kind === "conflict" || !draft.title.trim() || !draft.content.trim()}>保存修改</button>
            </div>
          </form> :
            <div className={styles["cr-reader__body"]} data-edit-surface>{card.content.split(/\n\s*\n/u).filter(Boolean).map((paragraph, index) => <p key={index}>{paragraph}</p>)}</div>
          }
          {feedback && <div className={styles["cr-save"]} data-feedback={feedback.kind}>
            <p role={feedback.kind === "failure" || feedback.kind === "conflict" ? "alert" : "status"}>{feedback.message}</p>
            {checkingSave && <button type="button" className={styles["cr-plain"]} onClick={props.onVerify}>核对保存结果</button>}
            {feedback.kind === "conflict" && props.onRebase && <button type="button" className={styles["cr-plain"]} onClick={props.onRebase}>读取最新版本并继续编辑</button>}
          </div>}
          {display.error && <p className={styles["cr-reader__error"]} role="alert">{display.error}</p>}
          <div className={styles["cr-reader__actions"]} data-reader-actions>
            {!editing && card.status !== "removed" && <button ref={editButton} className={`${styles["cr-plain"]} ${styles["cr-reader__edit"]}`} type="button" onClick={props.onEdit}>
              <CardIcon name="edit" /> 修改卡片
            </button>}
            <button ref={quotesButton} className={`${styles["cr-plain"]} ${styles["cr-reader__quote"]}`} type="button" aria-controls={quotesId} aria-expanded={quotesOpen}
              onClick={() => props.onQuotes(!quotesOpen)}>
              查看原话{card.evidence.length > 0 && ` · ${card.evidence.length} 段`} <span className={styles["cr-reader__chevron"]}><CardIcon name="chevron" /></span>
            </button>
            {card.status === "saved" && !card.sourceUnavailable && <Link className={`${styles["cr-pill"]} ${styles["cr-reader__think"]}`}
              href={`/reflection/think?card=${encodeURIComponent(card.id)}`} prefetch={false}>一起想 <CardIcon name="arrow" /></Link>}
          </div>
          <div className={styles["cr-quotes"]} id={quotesId} data-card-quotes data-open={quotesOpen} inert={!quotesOpen} aria-hidden={!quotesOpen}>
            <div className={styles["cr-quotes__inner"]}>
              <QuoteList origin={props.origin} card={card} onSource={(href, quoteId, event) => props.onSource(href, quoteId, port.current?.scrollTop ?? 0, event)} />
            </div>
          </div>
          <section className={styles["cr-memory"]} aria-label="长期使用">
            <h3>长期使用</h3>
            <div className={styles["cr-memory__content"]}>{display.memory}</div>
          </section>
        </>}
      </div>
    </div>
    {open ? props.confirmation : null}
  </dialog>;
}
