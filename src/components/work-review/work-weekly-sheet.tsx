"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArchiveDialog, ArchivePresence } from "./work-archive";
import styles from "./work-weekly.module.css";

export function WeeklySheet({ open, onClose, title, children, footer, kind = "form" }: Readonly<{
  open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode;
  kind?: "form" | "qa" | "source" | "transcript";
}>) {
  const [host, setHost] = useState<Element | null>(null);
  const wrapper = useRef<HTMLDivElement>(null);
  useEffect(() => { setHost(document.querySelector("[data-weekly-overlays]")); }, []);
  useEffect(() => {
    if (!open || !host) return;
    const viewport = window.visualViewport;
    if (!viewport) return;
    const resize = () => {
      wrapper.current?.style.setProperty("--visible-height", viewport.height + "px");
      wrapper.current?.style.setProperty("--visible-top", viewport.offsetTop + "px");
    };
    resize();
    viewport.addEventListener("resize", resize);
    viewport.addEventListener("scroll", resize);
    return () => { viewport.removeEventListener("resize", resize); viewport.removeEventListener("scroll", resize); };
  }, [open, host]);
  return host ? createPortal(<div ref={wrapper} className={styles.sheetRoot} data-sheet={kind}>
    <ArchivePresence open={open}>
      <ArchiveDialog open onClose={onClose} title={title} footer={footer}>{children}</ArchiveDialog>
    </ArchivePresence>
  </div>, host) : null;
}
