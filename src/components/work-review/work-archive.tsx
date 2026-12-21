"use client";

import { createContext, useContext, useId, useState, useRef, useLayoutEffect, useCallback, type ComponentProps, type ReactNode } from "react";
import { ProductDialog } from "@/components/product-system/product-primitives";
import a from "./work-archive.module.css";

export function ArchiveFolder({ title, id, children }: Readonly<{ title: string; id: string; children: ReactNode }>) {
  return <section aria-labelledby={id} className={a.folder}>
    <h2 id={id} tabIndex={-1} className={a.folderLabel}>{title}</h2>
    <div className={a.cover}><div className={a.paper} data-archive-leaf={id}>{children}</div></div>
  </section>;
}

type IndexPage = Readonly<{ id: string; label: string; panel: ReactNode }>;

export function ArchiveTabs({ items, value, onChange, ariaLabel = "会议详情", toolbar, separateFolders = false }: Readonly<{
  ariaLabel?: string; toolbar?: ReactNode; separateFolders?: boolean;
  items: readonly IndexPage[]; value: string; onChange: (id: string) => void;
}>) {
  const prefix = useId();
  const [visited, setVisited] = useState<ReadonlySet<string>>(() => new Set([value]));
  if (!visited.has(value)) setVisited(new Set([...visited, value]));
  const panels = items.map(item => <div key={item.id} id={prefix + item.id + "-page"} aria-labelledby={prefix + item.id}
        role="tabpanel" hidden={value !== item.id} className={a.indexPage}>
        {visited.has(item.id) ? item.panel : null}
      </div>);
  return <div className={a.folder}>
    <div role="tablist" aria-label={ariaLabel} className={a.indexes}>
      {items.map((item, i) => <button key={item.id} type="button" role="tab"
        id={prefix + item.id} aria-controls={prefix + item.id + "-page"} aria-selected={value === item.id}
        tabIndex={value === item.id ? 0 : -1} onClick={() => onChange(item.id)} onKeyDown={event => {
          const directions: Record<string, number> = { ArrowLeft: (i + items.length - 1) % items.length, ArrowRight: (i + 1) % items.length, Home: 0, End: items.length - 1 };
          const next = items[directions[event.key]];
          if (!next) return;
          event.preventDefault();
          onChange(next.id);
          document.getElementById(prefix + next.id)?.focus({ preventScroll: true });
        }}>{item.label}</button>)}
    </div>
    {separateFolders ? panels : <div className={a.cover}><div className={a.paper}>
      {toolbar}
      {panels}
    </div></div>}
  </div>;
}

export function ArchiveIcon({ name }: { name: "plus" | "upload" | "source" | "settings" | "arrow" | "folder" }) {
  const paths = { folder: "M3 6h6l2 2h10v11H3z", plus: "M12 5v14M5 12h14", upload: "M12 15V3m-5 5 5-5 5 5M4 15v5h16v-5", source: "M14 4h6v6m-9 3 9-9M10 5H5v15h15v-6", settings: "M4 7h6m4 0h6M4 17h10m4 0h2M10 4v6m4 4v6", arrow: "m9 5 7 7-7 7" };
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}

export const ArchiveInteractive = createContext(true);

// Retain the last rendered session through its visual exit. Keyboard ownership
// ends immediately; neither writes nor navigation wait for a transition.
export function ArchivePresence({ open, children }: { open: boolean; children: ReactNode }) {
  const last = useRef<ReactNode>(null);
  const [session, setSession] = useState({open, generation:0});
  if (session.open !== open) setSession({open, generation:session.generation + (open ? 1 : 0)});
  const [mounted, setMounted] = useState(open);
  useLayoutEffect(() => {
    if (open) { last.current = children; setMounted(true); }
  }, [open, children]);
  useLayoutEffect(() => {
    if (open || !mounted) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const finish = () => { last.current = null; setMounted(false); };
    if (reduce?.matches) { finish(); return; }
    const timer = window.setTimeout(finish, 170);
    const changed = () => { if (reduce?.matches) finish(); };
    reduce?.addEventListener("change", changed);
    return () => { window.clearTimeout(timer); reduce?.removeEventListener("change", changed); };
  }, [open, mounted]);
  if (!open && !mounted) return null;
  return <ArchiveInteractive.Provider value={open}>
    <div key={session.generation} className={a.presence} data-leaving={!open || undefined} inert={!open} aria-hidden={!open || undefined}>
      {open ? children : last.current}
    </div>
  </ArchiveInteractive.Provider>;
}

// Keep the modal's focus and scroll lease for its entire open interval.
export function ArchiveDialog({onClose,...props}: ComponentProps<typeof ProductDialog>) {
  const interactive = useContext(ArchiveInteractive);
  const close = useRef(onClose);
  useLayoutEffect(() => { close.current=onClose; }, [onClose]);
  const dismiss = useCallback(() => close.current(),[]);
  return <ProductDialog {...props} interactive={interactive} onClose={dismiss} />;
}
