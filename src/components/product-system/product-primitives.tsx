"use client";

import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef
} from "react";

import styles from "./product-system.module.css";

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
  "summary"
].join(",");

function dialogFocusable(panel: HTMLElement) {
  return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(item => {
    if (item.tabIndex < 0 || item.matches(":disabled")) return false;
    for (let ancestor: HTMLElement | null = item; ancestor; ancestor = ancestor.parentElement) {
      if (ancestor.hidden || ancestor.hasAttribute("inert")) return false;
      const style = window.getComputedStyle(ancestor);
      if (style.display === "none" || style.visibility === "hidden") return false;
      if (ancestor instanceof HTMLDetailsElement && !ancestor.open) {
        const summary = Array.from(ancestor.children).find(child => child.tagName === "SUMMARY");
        if (!summary?.contains(item)) return false;
      }
      if (ancestor === panel) break;
    }
    return true;
  });
}

export function ProductState({
  action,
  description,
  title,
  tone = "status"
}: Readonly<{
  action?: ReactNode;
  description?: string;
  title: string;
  tone?: "status" | "loading" | "empty" | "error";
}>) {
  const role = tone === "error" ? "alert" : tone === "loading" ? "status" : undefined;
  return (
    <section className={styles.productState} data-tone={tone} role={role}>
      <span aria-hidden="true" className={styles.stateMark} />
      <div>
        <h2>{title}</h2>
        {description ? <p>{description}</p> : null}
      </div>
      {action ? <div className={styles.stateAction}>{action}</div> : null}
    </section>
  );
}

export function ProductEvidence({
  children,
  label = "来源",
  meta
}: Readonly<{ children: ReactNode; label?: string; meta?: ReactNode }>) {
  return (
    <figure className={styles.evidence}>
      <figcaption><span>{label}</span>{meta ? <small>{meta}</small> : null}</figcaption>
      <blockquote>{children}</blockquote>
    </figure>
  );
}

export function ProductReviewCompletion({
  action,
  className,
  description,
  title
}: Readonly<{
  action: ReactNode;
  className?: string;
  description: ReactNode;
  title: ReactNode;
}>) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className={[styles.reviewCompletion, className].filter(Boolean).join(" ")}
    >
      <div>
        <h2 id={titleId}>{title}</h2>
        <p>{description}</p>
      </div>
      {action}
    </section>
  );
}

type TabItem = Readonly<{ id: string; label: string; panel: ReactNode }>;

export function ProductTabs({
  ariaLabel,
  items,
  onChange,
  value
}: Readonly<{
  ariaLabel: string;
  items: readonly TabItem[];
  onChange: (id: string) => void;
  value: string;
}>) {
  const baseId = useId();
  const moveFocus = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex = index;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % items.length;
    else if (event.key === "ArrowLeft") nextIndex = (index - 1 + items.length) % items.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = items.length - 1;
    else return;
    event.preventDefault();
    onChange(items[nextIndex].id);
    event.currentTarget.parentElement
      ?.querySelectorAll<HTMLButtonElement>("[role='tab']")[nextIndex]
      ?.focus();
  };
  const active = items.find((item) => item.id === value) ?? items[0];

  return (
    <div className={styles.tabs}>
      <div aria-label={ariaLabel} className={styles.tabList} role="tablist">
        {items.map((item, index) => {
          const selected = item.id === active.id;
          return (
            <button
              aria-controls={`${baseId}-${item.id}-panel`}
              aria-selected={selected}
              id={`${baseId}-${item.id}-tab`}
              key={item.id}
              onClick={() => onChange(item.id)}
              onKeyDown={(event) => moveFocus(event, index)}
              role="tab"
              tabIndex={selected ? 0 : -1}
              type="button"
            >{item.label}</button>
          );
        })}
      </div>
      <div
        aria-labelledby={`${baseId}-${active.id}-tab`}
        className={styles.tabPanel}
        id={`${baseId}-${active.id}-panel`}
        role="tabpanel"
      >{active.panel}</div>
    </div>
  );
}

// A document may have a reading dialog above another sheet. Only the top
// dialog owns Escape and Tab; keep the original scroll lease until all close.
const openDialogs: HTMLElement[] = [];
let originalBodyOverflow = "";

export function ProductDialog({
  children,
  footer,
  onClose,
  open,
  keepMounted = false,
  interactive,
  title
}: Readonly<{
  children: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
  open: boolean;
  keepMounted?: boolean;
  interactive?: boolean;
  title: string;
}>) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open || interactive === false) return;
    restoreFocusRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    const panel = panelRef.current;
    if (!panel) return;
    if (!openDialogs.length) originalBodyOverflow = document.body.style.overflow;
    openDialogs.push(panel);
    document.body.style.overflow = "hidden";
    const focusable = panel ? dialogFocusable(panel)[0] : null;
    (focusable ?? panel)?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || openDialogs.at(-1) !== panel) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab" || !panel) return;
      const items = dialogFocusable(panel);
      if (items.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const first = items[0];
      const last = items.at(-1) ?? first;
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
      document.removeEventListener("keydown", onKeyDown);
      const ownedFocus = openDialogs.at(-1) === panel;
      openDialogs.splice(openDialogs.indexOf(panel), 1);
      if (!openDialogs.length) document.body.style.overflow = originalBodyOverflow;
      if (ownedFocus && restoreFocusRef.current?.isConnected) {
        restoreFocusRef.current.focus(interactive === undefined ? undefined : { preventScroll: true });
      }
    };
  }, [interactive, onClose, open]);

  if (!open && !keepMounted) return null;
  return (
    <div
      hidden={!open}
      style={!open ? { display: "none" } : undefined}
      className={styles.dialogBackdrop}
      onMouseDown={(event) => {
        if (event.currentTarget === event.target) onClose();
      }}
    >
      <div
        aria-labelledby={titleId}
        aria-modal="true"
        className={styles.dialog}
        ref={panelRef}
        role="dialog"
        tabIndex={-1}
      >
        <header>
          <h2 id={titleId}>{title}</h2>
          <button aria-label="关闭" onClick={onClose} type="button">×</button>
        </header>
        <div className={styles.dialogBody}>{children}</div>
        {footer ? <footer>{footer}</footer> : null}
      </div>
    </div>
  );
}
