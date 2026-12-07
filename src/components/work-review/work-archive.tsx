"use client";

import { useId, useState, useRef, useLayoutEffect, useCallback, type ComponentProps, type ReactNode } from "react";
import { ProductDialog } from "@/components/product-system/product-primitives";
import a from "./work-archive.module.css";

export function ArchiveFolder({ title, id, children }: Readonly<{ title: string; id: string; children: ReactNode }>) {
  return <section aria-labelledby={id} className={a.folder}>
    <h2 id={id} tabIndex={-1} className={a.folderLabel}>{title}</h2>
    <div className={a.cover}><div className={a.paper}>{children}</div></div>
  </section>;
}

type IndexPage = Readonly<{ id: string; label: string; panel: ReactNode }>;

export function ArchiveTabs({ items, value, onChange }: Readonly<{
  items: readonly IndexPage[]; value: string; onChange: (id: string) => void;
}>) {
  const prefix = useId();
  const [visited, setVisited] = useState<ReadonlySet<string>>(() => new Set([value]));
  if (!visited.has(value)) setVisited(new Set([...visited, value]));
  return <div className={a.folder}>
    <div role="tablist" aria-label="会议详情" className={a.indexes}>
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
    <div className={a.cover}><div className={a.paper}>
      {items.map(item => <div key={item.id} id={prefix + item.id + "-page"} aria-labelledby={prefix + item.id}
        role="tabpanel" hidden={value !== item.id} className={a.indexPage}>
        {visited.has(item.id) ? item.panel : null}
      </div>)}
    </div></div>
  </div>;
}

export function ArchiveIcon({ name }: { name: "plus" | "upload" | "source" | "settings" | "arrow" }) {
  const paths = { plus: "M12 5v14M5 12h14", upload: "M12 15V3m-5 5 5-5 5 5M4 15v5h16v-5", source: "M14 4h6v6m-9 3 9-9M10 5H5v15h15v-6", settings: "M4 7h6m4 0h6M4 17h10m4 0h2M10 4v6m4 4v6", arrow: "m9 5 7 7-7 7" };
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}

// Keep the modal's focus and scroll lease for its entire open interval.
export function ArchiveDialog({onClose,...props}: ComponentProps<typeof ProductDialog>) {
  const close = useRef(onClose);
  useLayoutEffect(() => { close.current=onClose; }, [onClose]);
  const dismiss = useCallback(() => close.current(),[]);
  return <ProductDialog {...props} onClose={dismiss} />;
}
