"use client";

import { type PointerEvent, type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import look from "./thinking-progress-drawer.module.css";

/** Native modality keeps the conversation in place and gives a nested dialog its own Esc. */
export function ThinkingProgressDrawer({ open, animate, onClose, title, children }: {
  open: boolean; animate: boolean; onClose(): void; title?: string; children: ReactNode;
}) {
  const heading = useId();
  const panel = useRef<HTMLDialogElement>(null);
  const outsidePress = useRef(false);
  const [present, setPresent] = useState(false);

  useLayoutEffect(() => {
    const node = panel.current;
    if (!node) return;
    if (open) {
      setPresent(true);
      if (!node.open) {
        node.dataset.gutter = String(window.innerWidth > document.documentElement.clientWidth);
        if (typeof node.showModal === "function") node.showModal();
        else node.setAttribute("open", "");
      }
      return;
    }
    if (node.open) {
      if (typeof node.close === "function") node.close();
      else node.removeAttribute("open");
    }
    // Closing releases native focus immediately. Discrete CSS transitions keep the
    // last rendered sheet in the top layer; interrupting this exit cancels disposal.
    let interrupted = false;
    const transitions = node.getAnimations?.() ?? [];
    if (!transitions.length) setPresent(false);
    else void Promise.allSettled(transitions.map(t => t.finished)).then(() => {
      if (!interrupted) setPresent(false);
    });
    return () => { interrupted = true; };
  }, [open]);

  useLayoutEffect(() => {
    const node = panel.current, viewport = window.visualViewport;
    if (!open || !viewport || !node) return;
    function size() {
      if (!node || !viewport) return;
      node.style.setProperty("--think-visible-height", viewport.height + "px");
      node.style.setProperty("--think-visible-top", viewport.offsetTop + "px");
    }
    size();
    viewport.addEventListener("resize", size);
    viewport.addEventListener("scroll", size);
    return () => { viewport.removeEventListener("resize", size); viewport.removeEventListener("scroll", size); };
  }, [open]);

  function outside(event: PointerEvent<HTMLDialogElement>) {
    if (event.target !== event.currentTarget) return false;
    const box = event.currentTarget.getBoundingClientRect();
    return event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
  }

  if (!open && !present) return null;
  return <dialog ref={panel} role="dialog" aria-labelledby={heading} aria-modal="true"
    className={look.sheet} data-animate={animate} data-think-drawer=""
    onClickCapture={event => {
      if (event.target instanceof Element && event.target.closest("summary")) event.currentTarget.dataset.disclosures = "active";
    }}
    onCancel={event => {
      if (event.target !== event.currentTarget) return;
      event.preventDefault(); event.stopPropagation(); onClose();
    }}
    onPointerDown={event => { outsidePress.current = outside(event); }}
    onPointerCancel={() => { outsidePress.current = false; }}
    onPointerUp={event => { if (outsidePress.current && outside(event)) onClose(); outsidePress.current = false; }}>
    <header className={look.header}>
      <h2 id={heading}>进展</h2>
      <button type="button" className={look.close} aria-label="关闭" onClick={onClose} autoFocus>
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="m5 5 10 10M15 5 5 15" /></svg>
      </button>
    </header>
    <div className={look.scroll} data-progress-scroll="">
      {title && <p className={look.topic}>{title}</p>}
      {children}
    </div>
  </dialog>;
}
