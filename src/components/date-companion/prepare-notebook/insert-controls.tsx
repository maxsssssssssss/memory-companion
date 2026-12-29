"use client";

import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { adjacentPosition, cutLine, firstPaper, isReadable, readingRange, restoredPosition, type Slip } from "./insert-range";

export function InsertRange({ area, scope, ids, arrived, onRead }: {
  area: RefObject<HTMLDivElement | null>;
  scope: string;
  ids: string[];
  arrived: string | null;
  onRead: (id: string) => void;
}) {
  const measurements = useRef<{ scope: string; rows: Slip[]; top: number; height: number } | null>(null);
  const [position, setPosition] = useState({ first: 0, last: 0, start: true, end: true });
  const key = JSON.stringify(ids);
  useLayoutEffect(() => {
    const el = area.current;
    const list = el?.firstElementChild;
    if (!el || !list) return;
    const order: string[] = JSON.parse(key);
    let rows: Slip[] = [];
    let height = 0;
    const inkById = new Map<string, HTMLElement>();
    const faded = new Set<HTMLElement>();
    let arrival: Slip | undefined;
    const clearEdge = () => {
      for (const text of faded) text.style.removeProperty("--ink-edge");
      faded.clear();
    };
    const read = () => {
      if (!height || !el.clientHeight) return;
      const top = el.scrollTop;
      const range = readingRange(rows, top, height);
      const start = top <= 1, end = el.scrollHeight - height - top <= 1;
      if (!range) return;
      // Only the two boundary papers can clip ink. Never mask the
      // scroller, interactive controls, or the paper and its fold.
      clearEdge();
      const bottom = top + height;
      for (const i of new Set([firstPaper(rows, top), firstPaper(rows, bottom)])) {
        const row = rows[i];
        if (!row || row.top >= bottom) continue;
        const above = !start && cutLine(row, top);
        const below = !end && cutLine(row, bottom);
        const text = inkById.get(row.id);
        if (!text || (!above && !below)) continue;
        const a = top - row.start, b = bottom - row.start;
        const from = above ? `transparent ${a}px, black ${a + Math.min(16, above.bottom - top)}px` : "black";
        const to = below ? `black ${b - Math.min(16, bottom - below.top)}px, transparent ${b}px` : "black";
        text.style.setProperty("--ink-edge", `linear-gradient(${from}, ${to})`);
        faded.add(text);
      }
      if (arrival) {
        const box = el.getBoundingClientRect();
        const start = Math.max(0, -box.top);
        const visible = Math.min(height, innerHeight - box.top) - start;
        if (visible > 0 && isReadable(arrival, top + start, visible)) onRead(arrival.id);
      }
      measurements.current = { scope, top, rows, height };
      setPosition(old => old.first === range.first && old.last === range.last && old.start === start && old.end === end
        ? old : { ...range, start, end });
    };
    const measure = () => {
      // The hidden mobile leaf has its own saved read point. A measurement
      // from before a new note arrived must not undo an explicit jump to it
      // when the leaf becomes visible and ResizeObserver delivers its first size.
      if (!el.clientHeight) {
        measurements.current = null;
        height = 0;
        return;
      }
      const last = measurements.current;
      height = el.clientHeight;
      // Use layout offsets for the papers. Motion may still be moving their ink.
      const origin = el.scrollTop - el.getBoundingClientRect().top - el.clientTop;
      inkById.clear();
      rows = order.flatMap(id => {
        const note = document.getElementById("note-" + id);
        if (!note || !el.contains(note)) return [];
        const ink = note.querySelector("h3") ?? note.querySelector<HTMLElement>(".prep-note-text, .prep-edit") ?? note;
        const text = ink.closest<HTMLElement>(".prep-note-text") ?? ink;
        const top = note.offsetTop + (note.offsetParent === list ? (list as HTMLElement).offsetTop : 0);
        // offsetTop rounds to an integer. Keep subpixel baselines when still,
        // and remove a temporary layout translation while papers are moving.
        const offset = getComputedStyle(note).transform === "none" ? origin : top - note.getBoundingClientRect().top;
        const start = offset + ink.getBoundingClientRect().top;
        const lines: NonNullable<Slip["lines"]> = [];
        if (text.matches(".prep-note-text")) {
          inkById.set(id, text);
          const range = document.createRange();
          // Ranges of the text nodes exclude paragraph boxes and margins.
          const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            range.selectNodeContents(node);
            for (const rect of range.getClientRects()) {
              if (rect.width) lines.push({ top: offset + rect.top, bottom: offset + rect.bottom });
            }
          }
        }
        return [{ id, top, start, lines, end: start + ink.offsetHeight, textBottom: start + text.offsetHeight,
          bottom: top + note.offsetHeight, line: parseFloat(getComputedStyle(text.querySelector("p") ?? ink).lineHeight) || 24 }];
      });
      arrival = rows.find(row => row.id === arrived);
      if (last?.scope === scope && rows.length && !el.querySelector(".prep-edit") &&
        (last.rows.length !== rows.length || last.rows.some((row, i) => row.id !== rows[i].id || row.top !== rows[i].top))) {
        el.scrollTop = restoredPosition(last.rows, rows, last.top, last.height);
      }
      read();
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    observer.observe(list);
    for (const child of list.children) observer.observe(child);
    el.addEventListener("scroll", read, { passive: true });
    if (arrived) window.addEventListener("scroll", read, { passive: true });
    measure();
    return () => {
      clearEdge();
      window.removeEventListener("scroll", read);
      el.removeEventListener("scroll", read);
      observer.disconnect();
    };
  }, [area, key, scope, arrived, onRead]);

  const step = (dir: -1 | 1) => {
    const view = measurements.current;
    if (area.current && view?.scope === scope)
      area.current.scrollTop = adjacentPosition(view.rows, area.current.scrollTop, view.height, dir);
  };

  const { first, last, start, end } = position;
  if ((start && end) || !ids.length) return null;
  return <div className="prep-range">
    <span>第 {first === last ? first + 1 : `${first + 1}–${last + 1}`} 条 / 共 {ids.length} 条</span>
    {([-1, 1] as const).map(dir => <button key={dir} type="button" onClick={() => step(dir)}
      disabled={dir < 0 ? start : end} aria-label={dir < 0 ? "往上读" : "继续往下读"}>
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
        <path d={dir < 0 ? "m3 12 6-6 6 6" : "m3 6 6 6 6-6"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
      </svg>
    </button>)}
  </div>;
}

/** A local disclosure, so the original edit and remove buttons keep their handlers. */
export function InsertOptions({ id, children }: { id: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const group = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = group.current;
    if (!open || !root) return;
    const menu = root.lastElementChild as HTMLElement;
    const view = root.closest(".prep-notes-scroll")?.getBoundingClientRect();
    if (view && menu.getBoundingClientRect().bottom > view.bottom) menu.dataset.above = "true";
    const outside = (e: Event) => { if (!root.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
    };
  }, [open]);
  return <div ref={group} className="prep-options" onKeyDown={e => {
    if (open && e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      trigger.current?.focus({ preventScroll: true });
    }
  }}>
    <button className="prep-more" type="button" id={"options-" + id} ref={trigger} aria-label="这条准备的更多操作"
      aria-expanded={open} onClick={() => setOpen(!open)}>···</button>
    {open && <div className="prep-options-list" onClick={e => {
      if ((e.target as Element).closest("button")) {
        trigger.current?.focus({ preventScroll: true });
        setOpen(false);
      }
    }}>{children}</div>}
  </div>;
}
