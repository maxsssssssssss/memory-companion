"use client";

import { type ReactNode, useId, useLayoutEffect, useRef } from "react";

import styles from "./reflection-j-flow.module.css";

export function ReflectionJDialog({
  children, className, close, fallbackFocus, step, title
}: Readonly<{
  children: ReactNode;
  className?: string;
  close(): void;
  fallbackFocus?(): void;
  step: string | null;
  title: string;
}>) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const open = step !== null;

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      const active = document.activeElement;
      previousFocus.current = active instanceof HTMLElement
        && active !== document.body && active !== document.documentElement ? active : null;
      element.toggleAttribute("data-keyboard", previousFocus.current?.matches(":focus-visible") ?? false);
      element.showModal();
    } else if (!open && element.open) {
      element.close();
      const trigger = previousFocus.current;
      if (trigger?.isConnected && !trigger.matches(":disabled")) trigger.focus({ preventScroll: true });
      else fallbackFocus?.();
    }
  }, [open, fallbackFocus]);

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!step || !element) return;
    element.scrollTop = 0;
    const initial = element.querySelector<HTMLElement>("[data-flow-focus]");
    (initial ?? titleRef.current)?.focus({ preventScroll: true });
  }, [step]);

  return (
    <dialog
      aria-labelledby={titleId}
      className={[styles.dialog, className].filter(Boolean).join(" ")}
      data-step={step ?? undefined}
      onCancel={(event) => { event.preventDefault(); close(); }}
      onKeyDown={(event) => {
        if (event.target instanceof HTMLButtonElement && event.repeat && (event.key === "Enter" || event.key === " ")) {
          event.preventDefault();
        }
      }}
      ref={dialog}
    >
      {open ? (
        <>
          <header className={styles.dialogHeader} data-flow-header>
            <h2 id={titleId} ref={titleRef} tabIndex={-1}>{title}</h2>
            <button aria-label="关闭" className={styles.close} onClick={close} type="button">
              <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none">
                <path d="m6 6 12 12M18 6 6 18" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </button>
          </header>
          <div className={styles.dialogBody} data-flow-body>{children}</div>
        </>
      ) : null}
    </dialog>
  );
}
