"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { firstPaper } from './insert-range';

const inset = 10;

/** Reveal the controls only when clipped. Long edits can use the explicit
 * action shortcut without scrolling a writer away from the text. */
export function editVisibilityDelta(
  viewTop: number, viewBottom: number, fieldTop: number, actionsTop: number, actionsBottom: number,
) {
  if (actionsTop >= viewTop && actionsBottom <= viewBottom) return 0;
  if (actionsBottom - fieldTop > viewBottom - viewTop - 2 * inset) {
    return fieldTop < viewTop || fieldTop >= viewBottom ? fieldTop - viewTop - inset : 0;
  }
  return actionsBottom > viewBottom ? actionsBottom - viewBottom + inset : actionsTop - viewTop - inset;
}

export function useEditVisibility(left: RefObject<HTMLDivElement | null>, editingId?: string | null) {
  const following = useRef<string | null>(null);
  const [oversizedId, setOversizedId] = useState<string | null>(null);
  const cancel = useCallback(() => { following.current = null; }, []);

  const geometry = useCallback((id: string) => {
    const area = left.current;
    const field = document.getElementById('prep-edit-' + id);
    const note = field?.closest<HTMLElement>('.prep-note');
    const row = note?.querySelector<HTMLElement>('.prep-edit-actions');
    const controls = row?.querySelectorAll<HTMLButtonElement>('button');
    if (!area || !field || !note || !row || !controls?.length || !area.contains(field) || !field.getClientRects().length) return null;
    const viewport = window.visualViewport;
    const screenTop = viewport?.offsetTop ?? 0;
    const screenBottom = screenTop + (viewport?.height ?? innerHeight);
    const internal = /auto|scroll/.test(getComputedStyle(area).overflowY);
    const bounds = area.getBoundingClientRect();
    const viewTop = internal ? Math.max(bounds.top, screenTop) : screenTop;
    const viewBottom = internal ? Math.min(bounds.bottom, screenBottom) : screenBottom;
    const buttons = Array.from(controls, control => control.getBoundingClientRect());
    return {
      area, field, note, row, controls, internal, viewTop, viewBottom,
      fieldTop: field.getBoundingClientRect().top,
      actionsTop: Math.min(...buttons.map(box => box.top)),
      actionsBottom: Math.max(...buttons.map(box => box.bottom)),
    };
  }, [left]);

  const move = useCallback((g: NonNullable<ReturnType<typeof geometry>>, delta: number) => {
    if (Math.abs(delta) < 0.5) return;
    // Desktop has its own left-page scroller. Narrow layouts read in normal document flow.
    if (g.internal) g.area.scrollTop += delta;
    else window.scrollBy({ top: delta, behavior: 'instant' });
  }, []);

  const measure = useCallback((id: string, resized: boolean) => {
    const g = geometry(id);
    if (!g || g.viewBottom <= g.viewTop) return;
    const oversized = g.actionsBottom - g.fieldTop > g.viewBottom - g.viewTop - 2 * inset;
    const clipped = g.actionsBottom > g.viewBottom || g.actionsTop < g.viewTop;
    if (resized && following.current === id) {
      move(g, editVisibilityDelta(g.viewTop, g.viewBottom, g.fieldTop, g.actionsTop, g.actionsBottom));
    }
    // A shortcut is useful for a tall note or someone who deliberately scrolled.
    // Adding one during a normal reveal would change the very height being measured.
    setOversizedId(oversized || (clipped && following.current !== id) ? id : null);
  }, [geometry, move]);

  const begin = useCallback((id: string) => {
    following.current = id;
    measure(id, true);
  }, [measure]);

  const showActions = useCallback((id: string) => {
    cancel();
    const g = geometry(id);
    if (!g) return;
    move(g, editVisibilityDelta(g.viewTop, g.viewBottom, g.actionsTop, g.actionsTop, g.actionsBottom));
    Array.from(g.controls).find(button => !button.disabled)?.focus({ preventScroll: true });
  }, [cancel, geometry, move]);

  useLayoutEffect(() => {
    if (!editingId) { setOversizedId(null); return; }
    const g = geometry(editingId);
    if (!g) { setOversizedId(null); return; }
    const update = () => measure(editingId, true);
    const onScroll = () => measure(editingId, false);
    update();
    // Motion changes the note's actual height. Measure that layout and textarea
    // wraps even when the user starts typing before the opening motion finishes.
    const observer = new ResizeObserver(update);
    for (const element of [g.note, g.field, g.area, g.row]) observer.observe(element);
    const scroller = g.internal ? g.area : window;
    scroller.addEventListener('scroll', onScroll, { passive: true });
    window.visualViewport?.addEventListener('resize', update);
    return () => {
      observer.disconnect();
      scroller.removeEventListener('scroll', onScroll);
      window.visualViewport?.removeEventListener('resize', update);
    };
  }, [editingId, geometry, measure]);

  useEffect(() => {
    const onPointer = (event: Event) => {
      if (!(event.target instanceof HTMLTextAreaElement)) cancel();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Tab' || (!(event.target instanceof HTMLTextAreaElement)
          && ['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', ' '].includes(event.key))) cancel();
    };
    document.addEventListener('wheel', cancel, { capture: true, passive: true });
    document.addEventListener('touchmove', cancel, { capture: true, passive: true });
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      cancel();
      document.removeEventListener('wheel', cancel, true);
      document.removeEventListener('touchmove', cancel, true);
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [cancel]);

  return { begin, cancel, oversizedId, showActions };
}

type InkLine = { top: number; bottom: number; origin: number; node: HTMLElement };

export function chatFocusDelta(top: number, bottom: number, first: number, last: number) {
  if (last - first > bottom - top || (first >= top && last <= bottom)) return 0;
  const pad = Math.min(9, bottom - top - (last - first));
  return first < top ? first - top - pad : last - bottom + pad;
}

// Index glyphs in scroll space only on reflow. A message may span several
// screens. Read at most two intersected lines on a scroll, never the controls.
export function useChatEdges(chat: RefObject<HTMLDivElement | null>, visible: boolean, scope: string) {
  useLayoutEffect(() => {
    const area = chat.current;
    const body = area?.querySelector<HTMLElement>('.prep-conversation');
    if (!visible || !area || !body) return;
    const viewport = window.visualViewport;
    const phone = window.matchMedia?.('(max-width: 980px)');
    if (!phone) return;
    const painted = new Set<HTMLElement>();
    let ink: InkLine[] = [];
    const clear = () => {
      for (const node of painted) node.style.removeProperty('--chat-edge');
      painted.clear();
    };
    function bounds(el: HTMLElement) {
      // The heading, tabs and composer are already outside this flex child.
      const rect = el.getBoundingClientRect(), y = viewport?.offsetTop ?? 0;
      return { top: Math.max(rect.top, y), bottom: Math.min(rect.bottom, y + (viewport?.height ?? innerHeight)), origin: rect.top - el.scrollTop };
    }
    const paint = () => {
      if (!ink.length) return clear();
      const selection = document.getSelection();
      if (selection && !selection.isCollapsed && selection.containsNode(area, true)) return clear();
      const view = bounds(area);
      const a = view.top - view.origin, b = view.bottom - view.origin;
      const cut = (at: number) => {
        const line = ink[firstPaper(ink, at)];
        return line && line.top < at - 1 && line.bottom > at + 1 ? line : null;
      };
      const upper = a > 1 && cut(a), lower = b < area.scrollHeight - 1 && cut(b);
      clear();
      for (const line of [upper, lower]) {
        if (!line || painted.has(line.node)) continue;
        const x = a - line.origin, y = b - line.origin;
        const begin = upper && line.node === upper.node
          ? `transparent ${x}px, black ${x + Math.min(14, upper.bottom - a)}px` : 'black';
        const end = lower && line.node === lower.node
          ? `black ${y - Math.min(14, b - lower.top)}px, transparent ${y}px` : 'black';
        line.node.style.setProperty('--chat-edge', `linear-gradient(${begin}, ${end})`);
        painted.add(line.node);
      }
    };
    const focus = () => {
      const el = document.activeElement;
      if (!phone.matches || !el || !area.contains(el) || el === area) return;
      const { top, bottom } = bounds(area);
      const box = el.getBoundingClientRect();
      // Confirmation can wrap the neighbouring source action onto a new
      // line. Keep the group together only if it fits above the composer.
      const choice = el.closest('.prep-candidate[data-status="selected"] .prep-item-actions');
      const sources = choice?.parentElement?.querySelector(':scope > .prep-sources button');
      const last = sources?.getBoundingClientRect().bottom ?? box.bottom;
      const finish = last - box.top <= bottom - top ? Math.max(last, box.bottom) : box.bottom;
      const dy = chatFocusDelta(top, bottom, box.top, finish);
      if (dy) area.scrollTop += dy;
    };
    const index = () => {
      ink = [];
      if (!phone.matches || !area.clientHeight) return clear();
      const { origin } = bounds(area);
      const range = document.createRange();
      const text = '.prep-message-label,.prep-bubble p,.prep-candidate .prep-note-content p';
      for (const node of body.querySelectorAll<HTMLElement>(text)) {
        const start = node.getBoundingClientRect().top - origin;
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) {
          if (rect.height) ink.push({ node, top: rect.top - origin, bottom: rect.bottom - origin, origin: start });
        }
      }
      paint();
    };
    const resize = () => { focus(); index(); };
    const observer = new ResizeObserver(resize);
    observer.observe(area);
    observer.observe(body);
    const updates = new MutationObserver(index);
    updates.observe(body, { subtree: true, childList: true, characterData: true });
    area.addEventListener('focusin', focus);
    area.addEventListener('scroll', paint, { passive: true });
    window.addEventListener('scroll', paint, { passive: true });
    viewport?.addEventListener('resize', resize);
    viewport?.addEventListener('scroll', paint);
    document.addEventListener('selectionchange', paint);
    document.fonts?.addEventListener('loadingdone', index);
    phone.addEventListener('change', index);
    index();
    return () => {
      clear();
      observer.disconnect();
      updates.disconnect();
      area.removeEventListener('focusin', focus);
      area.removeEventListener('scroll', paint);
      window.removeEventListener('scroll', paint);
      viewport?.removeEventListener('resize', resize);
      viewport?.removeEventListener('scroll', paint);
      document.removeEventListener('selectionchange', paint);
      document.fonts?.removeEventListener('loadingdone', index);
      phone.removeEventListener('change', index);
    };
  }, [chat, visible, scope]);
}
