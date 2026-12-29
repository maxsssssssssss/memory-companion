"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useReducer, useSyncExternalStore, type RefObject } from "react";
import { measureInserts, moveInserts } from "./insert-motion";
import { preparationChoiceState, type PreparationItem, type PreviewAdapter } from "./model";

// Motion Prompt #161 · MIT License (c) 2026 Shohei Ohtaki · https://showheyohtaki.github.io/motion-prompt/#161
// Motion Prompt #122 · MIT License (c) 2026 Shohei Ohtaki · https://showheyohtaki.github.io/motion-prompt/#122
// Project adaptation: one real suggestion connects two simultaneously live pages.
// The receipt owns the state; this short-lived paper never owns content or focus.
interface SelectionTicket {
  adapter: PreviewAdapter;
  owner: string;
  discussionId: string;
  itemId: string;
  source: HTMLElement | null;
  trigger: HTMLButtonElement;
  keepFocus: boolean;
  chatEnd: boolean;
  spatial: boolean;
  interrupted: boolean;
  consumed: boolean;
  removing: boolean;
  operationKey?: string;
  before: ReturnType<typeof measureInserts> | null;
}

const ownerOf = (adapter: PreviewAdapter) => {
  const state = adapter.getSnapshot();
  return JSON.stringify([state.accountId, state.relationshipId, state.currentDiscussionId, state.loggedOut]);
};

const reducedQuery = "(prefers-reduced-motion: reduce)";
const reducedNow = () => typeof window !== "undefined" && (window.matchMedia?.(reducedQuery).matches ?? false);
const subscribeReduced = (notify: () => void) => {
  const query = window.matchMedia?.(reducedQuery);
  query?.addEventListener("change", notify);
  return () => query?.removeEventListener("change", notify);
};
const serverReduced = () => false;

/** Motion's preference value can be the initial mount value. The notebook also
 * needs a live subscription when the system preference changes while reading. */
export function useNotebookReducedMotion() {
  return useSyncExternalStore(subscribeReduced, reducedNow, serverReduced);
}

export function useNotebookHandoff({ adapter, book, left, chat, disabled, blocked }: {
  adapter: PreviewAdapter;
  book: RefObject<HTMLElement | null>;
  left: RefObject<HTMLDivElement | null>;
  chat: RefObject<HTMLDivElement | null>;
  disabled: boolean;
  blocked: boolean;
}) {
  const owner = ownerOf(adapter);
  const current = useRef({ adapter, owner, disabled, blocked });
  current.current = { adapter, owner, disabled, blocked };
  const pending = useRef<SelectionTicket | null>(null);
  const active = useRef<(() => void) | null>(null);
  const activeReadPoint = useRef<{ x: number; y: number; left: number; chat: number } | null>(null);
  const suppressed = useRef({ adapter, owner, items: new Set<string>() });
  if (suppressed.current.adapter !== adapter || suppressed.current.owner !== owner) {
    suppressed.current = { adapter, owner, items: new Set<string>() };
  }
  const [, receipt] = useReducer(n => n + 1, 0);

  const interrupt = useCallback(() => {
    if (pending.current) pending.current.interrupted = true;
    active.current?.();
    active.current = null;
  }, []);

  useLayoutEffect(() => {
    interrupt();
    pending.current = null;
    return interrupt;
  }, [adapter, owner, interrupt]);
  useLayoutEffect(() => { if (disabled || blocked) interrupt(); }, [disabled, blocked, interrupt]);
  useEffect(() => {
    // Yield immediately to reading. No scroll or focus events are captured by the paper.
    const events = ["wheel", "touchstart", "pointerdown", "keydown", "input", "compositionstart"] as const;
    const onIntent = (event: Event) => {
      // A held activation key belongs to the original press. The disabled
      // control can lose focus to body while the receipt is outstanding.
      if (pending.current && event instanceof KeyboardEvent && event.repeat
        && (event.key === "Enter" || event.key === " ")) return;
      if (pending.current && event.type === "pointerdown" && event.target instanceof Node
        && pending.current.trigger.contains(event.target)) return;
      interrupt();
    };
    events.forEach(name => document.addEventListener(name, onIntent, { capture: true, passive: true }));
    const onFocusIn = (event: FocusEvent) => {
      // Assistive technology and programmatic focus need not produce pointer or
      // key events. Returning to the initiating button is harmless; moving to
      // another reading/editing target means the user's next task has begun.
      const ticket = pending.current;
      if (ticket && (event.target === ticket.trigger || (ticket.removing && event.target instanceof HTMLElement
        && event.target.id === "options-" + ticket.itemId))) return;
      interrupt();
    };
    document.addEventListener("focusin", onFocusIn);
    const onScroll = () => {
      const ticket = pending.current;
      if (ticket?.chatEnd && chat.current && chat.current.scrollHeight - chat.current.scrollTop - chat.current.clientHeight > 1)
        ticket.chatEnd = false;
      const point = activeReadPoint.current;
      // Focus/scrollIntoView can dispatch a queued scroll after the click.
      // Before the receipt there is no travelling paper; use fresh geometry at
      // success. While flying, only a changed read point invalidates that path.
      if (active.current && point && (Math.abs(scrollX - point.x) > .5 || Math.abs(scrollY - point.y) > .5
        || Math.abs((left.current?.scrollTop ?? 0) - point.left) > .5 || Math.abs((chat.current?.scrollTop ?? 0) - point.chat) > .5)) interrupt();
    };
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("resize", interrupt);
    window.visualViewport?.addEventListener("resize", interrupt);
    document.fonts?.addEventListener("loadingdone", interrupt);
    window.addEventListener("pagehide", interrupt);
    document.addEventListener("visibilitychange", interrupt);
    const preference = window.matchMedia?.(reducedQuery);
    const onPreferenceChange = () => { if (preference?.matches) interrupt(); };
    preference?.addEventListener("change", onPreferenceChange);
    return () => {
      events.forEach(name => document.removeEventListener(name, onIntent, true));
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", interrupt);
      window.visualViewport?.removeEventListener("resize", interrupt);
      document.fonts?.removeEventListener("loadingdone", interrupt);
      window.removeEventListener("pagehide", interrupt);
      document.removeEventListener("visibilitychange", interrupt);
      preference?.removeEventListener("change", onPreferenceChange);
      interrupt();
    };
  }, [interrupt, left, chat]);

  // Auxiliary gestures reuse the same interrupt owner. Only a deliberate
  // discussion choice or tab click requests this, never a history restore.
  const enter = useCallback((view: "discussion" | "preparations" | "chat") => {
    const spread = book.current;
    const interrupted = !!active.current;
    interrupt();
    if (!spread?.animate || interrupted || document.hidden || reducedNow() ||
      window.matchMedia?.("(forced-colors: active)").matches) return;
    const group: Animation[] = [];
    const stop = () => {
      if (active.current === stop) active.current = null;
      group.forEach(a => a.cancel());
    };
    active.current = stop;
    try {
      const switched = view === "discussion";
      const options = { duration: switched ? 164 : 184, easing: "cubic-bezier(.22,.68,.26,1)" };
      for (const side of ["preparations", "chat"]) {
        if (!switched && side !== view) continue;
        const chatSide = side === "chat";
        const page = spread.querySelector<HTMLElement>(chatSide ? ".prep-right" : ".prep-left");
        if (!page?.clientHeight) continue;
        const dx = (chatSide ? 1 : -1) * (switched ? 4 : 8);
        group.push(page.animate([{ translate: dx + "px" }, { translate: "none" }], options));
        const inner = page.querySelector(chatSide ? ".prep-chat-scroll" : ".prep-notes-scroll");
        if (inner) group.push(inner.animate([{ translate: (-dx * .72) + "px" }, { translate: "none" }], options));
      }
      void Promise.all(group.map(a => a.finished)).then(stop, stop);
    } catch {
      stop();
    }
  }, [book, interrupt]);

  const prepare = useCallback((item: PreparationItem, trigger: HTMLButtonElement, keyboard: boolean, operationKey?: string, removing = false) => {
    interrupt();
    const state = adapter.getSnapshot();
    const latest = state.discussions.find(value => value.id === state.currentDiscussionId)?.items.find(value => value.id === item.id);
    const status = removing ? "selected" : "suggested";
    if (!state.currentDiscussionId || state.loggedOut || item.status !== status || latest?.status !== status) return null;
    const source = trigger.closest<HTMLElement>(".prep-candidate");
    const spatial = !window.matchMedia?.("(forced-colors: active)").matches && !keyboard && !current.current.disabled && !reducedNow() && !document.hidden;
    const ticket: SelectionTicket = {
      adapter, owner: ownerOf(adapter), discussionId: state.currentDiscussionId, itemId: item.id,
      source, trigger, operationKey, removing,
      keepFocus: document.activeElement === trigger, spatial,
      chatEnd: !!chat.current && chat.current.clientHeight > 0 && innerWidth <= 980
        && chat.current.scrollHeight - chat.current.scrollTop - chat.current.clientHeight <= 1,
      before: spatial && left.current ? measureInserts(left.current, source) : null,
      interrupted: false, consumed: false,
    };
    pending.current = ticket;
    if (!removing) suppressed.current.items.add(item.id);
    return ticket;
  }, [adapter, chat, interrupt, left]);

  const reject = useCallback((ticket: SelectionTicket | null) => {
    if (ticket && pending.current === ticket) { ticket.interrupted = true; pending.current = null; }
  }, []);

  const confirm = useCallback((ticket: SelectionTicket | null) => {
    if (!ticket || pending.current !== ticket || ticket.consumed || ticket.adapter !== current.current.adapter
      || ticket.owner !== ownerOf(ticket.adapter)) return;
    const discussion = ticket.adapter.getDiscussion(ticket.discussionId);
    const item = discussion?.items.find(value => value.id === ticket.itemId);
    if (!discussion || !item || (preparationChoiceState(discussion, item) === "current") === ticket.removing) return;
    ticket.consumed = true;
    receipt();
  }, []);

  // The external store can publish the confirmed list one commit before the
  // mutate promise resolves. Invert the real geometry in that first commit.
  // Receipt recovery (an earlier operation key) uses the same one-shot path.
  useLayoutEffect(() => {
    const ticket = pending.current;
    if (!ticket || ticket.adapter !== adapter || ticket.owner !== owner) return;
    if (!ticket.consumed) {
      const op = ticket.operationKey && adapter.getSnapshot().operations[ticket.operationKey];
      if (!op || op.status !== "succeeded" || op.discussionId !== ticket.discussionId) return;
      const view = adapter.getDiscussion(ticket.discussionId);
      const row = view?.items.find(i => i.id === ticket.itemId);
      if (!view || !row || (preparationChoiceState(view, row) === "current") === ticket.removing) return;
    }
    pending.current = null;
    if (!ticket.removing && ticket.chatEnd && !ticket.interrupted && chat.current) {
      // Preserve the very end only when it was already the reader's anchor.
      chat.current.scrollTop = chat.current.scrollHeight;
    }
    if (!ticket.removing && ticket.keepFocus && !ticket.interrupted
      && (document.activeElement === document.body || document.activeElement === ticket.trigger)) {
      document.getElementById("choice-" + ticket.itemId)?.focus({ preventScroll: true });
    }
    if (ticket.removing && !ticket.interrupted && ticket.keepFocus && document.activeElement === document.body) {
      const order = ticket.before ? [...ticket.before.sheets.keys()] : [];
      const at = order.indexOf("note-" + ticket.itemId);
      const next = order[at + 1] ?? order[at - 1];
      (next && document.getElementById(next)?.querySelector<HTMLElement>(".prep-more") || left.current)?.focus({ preventScroll: true });
    }
    if (!ticket.spatial || ticket.interrupted || disabled || reducedNow() || blocked || document.hidden
      || !ticket.before || !book.current || !left.current || !chat.current || !book.current.animate
      || (!ticket.removing && !ticket.source?.isConnected)) return;
    activeReadPoint.current = { x: scrollX, y: scrollY, left: left.current.scrollTop, chat: chat.current.scrollTop };
    const cancel = () => {
      if (active.current !== cancel) return;
      active.current = null;
      activeReadPoint.current = null;
      stop?.();
    };
    let stop: (() => void) | undefined;
    active.current = cancel;
    stop = moveInserts(ticket.before, left.current, chat.current, ticket.source, ticket.itemId, ticket.removing, cancel);
  });

  return { enter, prepare, reject, confirm, suppressEntrance: (itemId: string) => suppressed.current.items.has(itemId) };
}
