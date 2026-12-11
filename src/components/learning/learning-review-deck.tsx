"use client";

import { createContext, useCallback, useContext, useLayoutEffect, useRef, type ReactNode } from "react";
import skin from "./learning-review.module.css";

type Direction = "next" | "back";
const Arrival = createContext<(id: string) => void>(() => {});
const Waiting = createContext<() => void>(() => {});

export function ReviewWaiting() {
  const hold = useContext(Waiting);
  useLayoutEffect(hold, [hold]);
  return <p role="status">正在读取本轮题组…</p>;
}

/** A receipt/refresh can update the contents without changing the identity of the paper. */
export function ReviewCardMark({ id }: { id: string }) {
  const arrive = useContext(Arrival);
  useLayoutEffect(() => { arrive(id); }, [id, arrive]);
  return null;
}

function visualCopy(element: HTMLElement) {
  // Only pixels from the previously visible card. Detached controls must not enter
  // the live radio group, label map, focus order, or accessibility tree.
  const copy = element.cloneNode(true) as HTMLElement;
  copy.removeAttribute("style");
  copy.removeAttribute("id");
  copy.inert = true;
  copy.setAttribute("aria-hidden", "true");
  copy.querySelectorAll("[id], [name], [for], [autofocus]").forEach(node => {
    for (const attribute of ["id", "name", "for", "autofocus"]) node.removeAttribute(attribute);
  });
  return copy;
}

const turnDuration = 300;
const still = { transform: "translate(0, 0) rotate(0deg) scale(1)" };
const under = { transform: "translateY(-8px) scale(.985)" };

type PaperTurn = {
  ghostId: string; direction: Direction;
  frontPath: Keyframe[]; rearPath: Keyframe[];
  front: Animation; animations: Animation[];
};

export function ReviewDeck({ children, identity, failed }: { children: ReactNode; identity: string; failed: boolean }) {
  const sweep = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null), live = useRef<HTMLDivElement>(null), ghost = useRef<HTMLDivElement>(null);
  const last = useRef("");
  const armed = useRef<{ id: string; direction: Direction; keyboard: boolean; copy: HTMLElement; height: number } | null>(null);
  const moving = useRef<PaperTurn | null>(null);
  const recent = useRef<{ direction: Direction; at: number } | null>(null);
  const hold = useCallback(() => {
    const request = armed.current;
    if (!request || !frame.current || !ghost.current) return;
    frame.current.dataset.direction = "waiting";
    frame.current.style.minHeight = request.height + "px";
    ghost.current.replaceChildren(request.copy);
  }, []);
  const settle = useCallback(() => {
    const previous = moving.current;
    moving.current = null;
    previous?.animations.forEach(animation => animation.cancel());
    ghost.current?.replaceChildren();
    frame.current?.removeAttribute("data-direction");
    if (frame.current) frame.current.style.minHeight = "";
    sweep.current?.style.removeProperty("--paper-gutter-left");
    sweep.current?.style.removeProperty("--paper-gutter-right");
  }, []);
  useLayoutEffect(() => {
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const stop = () => { if (media?.matches && moving.current) settle(); };
    media?.addEventListener("change", stop);
    const slot = frame.current;
    let width = slot?.clientWidth ?? 0;
    const resize = slot && typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => {
      const nextWidth = slot.clientWidth;
      if (nextWidth && Math.abs(nextWidth - width) > 32) {
        slot.style.removeProperty("--review-paper-floor");
        width = nextWidth;
      }
    }) : null;
    if (slot) resize?.observe(slot);
    return () => { resize?.disconnect(); media?.removeEventListener("change", stop); settle(); armed.current = null; };
  }, [settle]);
  const arrive = useCallback((id: string) => {
    if (last.current === id) return;
    const previousId = last.current;
    last.current = id;
    const request = armed.current;
    const paper = live.current, slot = frame.current, layer = ghost.current;
    if (!paper || !slot || !layer) return;
    // Restoration, switching sessions and account invalidation must never replay a turn.
    if (!request || request.id !== previousId) {
      settle(); slot.style.removeProperty("--review-paper-floor"); armed.current = null; return;
    }
    armed.current = null;
    const previous = moving.current;
    const reverse = previous?.ghostId === id && previous.direction !== request.direction ? previous : null;
    const oldPose = previous && !reverse ? { transform: getComputedStyle(paper).transform } : still;
    const oldHeight = previous ? slot.getBoundingClientRect().height : request.height;
    const reverseTime = reverse ? turnDuration - Math.min(turnDuration, Math.max(0, Number(reverse.front.currentTime ?? 0))) : 0;
    settle();
    if (!paper.closest("[hidden], [inert]")) {
      const target = paper.querySelector<HTMLElement>("[data-review-title],h3,h4,legend");
      if (target && request.keyboard) { target.tabIndex = -1; target.focus({ preventScroll: true }); }
      if (target && target.getBoundingClientRect().bottom < 0) target.scrollIntoView({ block: "start", behavior: "instant" });
    }
    if (!paper.animate || window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return;
    const next = request.direction === "next";
    const short = slot.clientWidth < 560;
    const targetHeight = paper.getBoundingClientRect().height;
    // Let the sheet travel through the gutter. Its trailing corner and shadow leave
    // the visible page before removal, even on tall feedback cards.
    const bounds = slot.getBoundingClientRect();
    const runout = Math.max(0, Math.floor(document.documentElement.clientWidth - bounds.right));
    const distance = Math.ceil(slot.clientWidth + runout + Math.max(oldHeight, targetHeight) * Math.sin(2 * Math.PI / 180)) + 12;
    const frontPath = reverse?.frontPath ?? [
      { ...(next ? oldPose : still), easing: "ease-out" },
      { transform: "translate(1px,-8px) rotate(.2deg)", offset: .15, easing: "cubic-bezier(.4,.02,.48,1)" },
      { transform: `translate(${distance}px,${short ? -32 : -57}px) rotate(2deg)` },
    ];
    const rearPath = reverse?.rearPath ?? [under, next ? still : oldPose];
    const timing = { duration: turnDuration, easing: "cubic-bezier(.24,.12,.22,1)", fill: "both" as const };
    const paperTiming = { ...timing, direction: next ? "normal" as const : "reverse" as const };
    sweep.current?.style.setProperty("--paper-gutter-left", Math.max(0, Math.floor(bounds.left)) + "px");
    sweep.current?.style.setProperty("--paper-gutter-right", runout + "px");
    slot.dataset.direction = request.direction;
    layer.replaceChildren(request.copy);
    const front = (next ? request.copy : paper).animate(frontPath, { ...paperTiming, easing: "linear" });
    const rear = (next ? paper : request.copy).animate(rearPath, paperTiming);
    if (reverse) {
      // React has swapped live and inert faces. Resume the same sheets at the same positions.
      front.currentTime = reverseTime;
      rear.currentTime = reverseTime;
    }
    const height = slot.animate([{ height: oldHeight + "px" }, { height: targetHeight + "px" }], { ...timing, duration: turnDuration - reverseTime });
    const transition = { ghostId: previousId, direction: request.direction, frontPath, rearPath, front, animations: [front, rear, height] };
    moving.current = transition;
    void Promise.all(transition.animations.map(animation => animation.finished)).then(() => {
      if (moving.current === transition) settle();
    }, () => {});
  }, [settle]);
  // A sensitive identity change (including lost access) clears an outgoing face before paint.
  useLayoutEffect(() => () => { settle(); armed.current = null; }, [identity, settle]);
  useLayoutEffect(() => { if (failed) { armed.current = null; settle(); } }, [failed, settle]);
  return <Waiting.Provider value={hold}><Arrival.Provider value={arrive}><div className={skin.deck} onKeyDownCapture={event => {
    if (event.nativeEvent.repeat && ["Enter", " "].includes(event.key) && (event.target as Element).closest("[data-turn]")) event.preventDefault();
  }} onClickCapture={event => {
    const button = (event.target as Element).closest<HTMLElement>("[data-turn]");
    if (!button || !live.current || !frame.current) return;
    const direction: Direction = button.dataset.turn === "back" ? "back" : "next";
    const now = performance.now();
    if (event.detail > 1 || (recent.current?.direction === direction && now - recent.current.at < 170 && moving.current)) {
      event.preventDefault(); event.stopPropagation(); return;
    }
    recent.current = { direction, at: now };
    const height = frame.current.getBoundingClientRect().height;
    // A shorter card fills the space already occupied by this stack. Long content
    // can still grow naturally, without pulling the cloth up underneath the paper.
    const previousFloor = parseFloat(frame.current.style.getPropertyValue("--review-paper-floor")) || 0;
    frame.current.style.setProperty("--review-paper-floor", Math.max(height, previousFloor) + "px");
    armed.current = { id: last.current, direction, keyboard: event.detail === 0, copy: visualCopy(live.current), height };
  }}>
    <div className={skin.well}>
      <div className={skin.farEdge} aria-hidden="true" /><div className={skin.nearEdge} aria-hidden="true" />
      <div className={skin.sweep} ref={sweep}>
        <div className={skin.frame} ref={frame}><div className={skin.paper} ref={live}>{children}</div>
          <div ref={ghost} className={skin.ghost} aria-hidden="true" inert /></div>
      </div>
    </div><div className={skin.sleeve} aria-hidden="true" />
  </div></Arrival.Provider></Waiting.Provider>;
}
