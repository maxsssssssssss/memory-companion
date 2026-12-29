import { useLayoutEffect, useRef } from "react";
import { letterCorner } from "./letter-fold";

const sessionKey = "daily-brief:home-presented";

function firstVisit() {
  try {
    if (sessionStorage.getItem(sessionKey)) return false;
    sessionStorage.setItem(sessionKey, "1");
    const navigation = performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
    // A tab opened on a deep link can arrive here via the space switcher.
    return !navigation || (navigation.type === "navigate" && new URL(navigation.name).pathname === "/");
  } catch {
    return false;
  }
}

// Hand the same live fold back to pointer tracking after history restores
// the link. A newly mounted link would otherwise start again at zero.
const paperControls = new WeakMap<HTMLElement, (hover: number | null, d: number) => void>();

export function resumeLetter(card: HTMLElement, hover: number | null, d: number) {
  paperControls.get(card)?.(hover, d);
}

function paperMotion(card: HTMLElement) {
  const { paint } = letterCorner(card);
  let frame = 0;
  let lift = 0;
  let start = 0;
  let from = 0;
  let open = false;
  let follow = 0;
  let target = 0;
  let lastTime = 0;

  paperControls.set(card, (hover, d) => {
    cancelAnimationFrame(frame);
    frame = 0;
    open = hover !== null;
    target = follow = hover ?? 0;
    lift = from = d / (12 + follow);
    paint(d);
    if (Math.abs(lift - (open ? 1 : 0)) > .001) {
      lastTime = start = performance.now();
      frame = requestAnimationFrame(tick);
    }
    card.toggleAttribute("data-engaged", open);
    if (open) card.dataset.motion = "on";
  });

  // A separate, damped optical follow never restarts the unfold timeline.
  function tick(time: number) {
    const t = Math.max(0, (time - start) / (open ? 320 : 275));
    lift = open ? 1 - (1 - from) * Math.max(0, 1 - t) ** 3 : from * Math.max(0, 1 - t) ** 2.4;
    follow += (target - follow) * (1 - Math.exp(-Math.max(0, time - lastTime) / 44));
    lastTime = time;
    if (Math.abs(target - follow) < .025) follow = target;
    if (!card.hasAttribute("data-turning")) paint(lift * (12 + follow));
    frame = t < 1 || follow !== target ? requestAnimationFrame(tick) : 0;
  }
  return {
    set(active: boolean, proximity = target) {
      if (open === active && proximity === target) return;
      if (open !== active) {
        open = active;
        start = performance.now();
        from = lift;
      }
      target = proximity;
      if (!frame) {
        lastTime = performance.now();
        frame = requestAnimationFrame(tick);
      }
    },
    reset() {
      cancelAnimationFrame(frame);
      if (lift) paint(0);
      open = false;
      lift = target = follow = frame = 0;
    }
  };
}

function bindCard(card: HTMLElement, reduced: MediaQueryList, signal: AbortSignal) {
  const paper = card.dataset.product === "date_companion" ? paperMotion(card) : null;
  const glass = card.dataset.product === "daily_reflection";
  let pending = 0;
  let frame = 0;
  let resumeUntil = 0;
  let x = 0;
  let y = 0;

  const track = () => {
    frame = 0;
    const bounds = card.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const u = Math.max(0, Math.min(1, (x - bounds.left) / bounds.width));
    const v = Math.max(0, Math.min(1, (y - bounds.top) / bounds.height));
    paper?.set(true, 2 * (u - v));
    if (glass) {
      card.style.setProperty("--light-x", (u - .5) * 4 + "px");
      card.style.setProperty("--light-y", (v - .5) * 3 + "px");
    }
  };
  const engage = () => {
    pending = 0;
    if (document.hidden || reduced.matches || card.hasAttribute("data-turning")) return;
    if (paper || glass) track();
    card.dataset.motion = "on";
    card.dataset.engaged = "";
  };
  const leave = () => {
    clearTimeout(pending);
    cancelAnimationFrame(frame);
    frame = pending = 0;
    delete card.dataset.pressed;
    if (!card.hasAttribute("data-engaged")) return;
    delete card.dataset.engaged;
    resumeUntil = performance.now() + 230;
    paper?.set(false);
    card.style.removeProperty("--light-x");
    card.style.removeProperty("--light-y");
  };
  // Require actual pointer travel. A route mounting underneath a stationary
  // cursor must not open a new object. Never intercept a link or capture touch.
  card.addEventListener("pointermove", event => {
    if (card.hasAttribute("data-turning")) return;
    if ((event.pointerType !== "mouse" && event.pointerType !== "pen") || event.buttons || reduced.matches || !event.isPrimary) return;
    x = event.clientX;
    y = event.clientY;
    if (card.hasAttribute("data-engaged")) {
      if ((paper || glass) && !frame) frame = requestAnimationFrame(track);
    } else if (!pending) {
      if (performance.now() < resumeUntil) engage();
      else pending = window.setTimeout(engage, 70);
    }
  }, { signal, passive: true });
  card.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return;
    clearTimeout(pending);
    pending = 0;
    if (event.pointerType === "touch") leave();
    card.dataset.pressed = "";
  }, { signal, passive: true });
  card.addEventListener("pointerup", () => { delete card.dataset.pressed; }, { signal });
  card.addEventListener("pointerleave", leave, { signal });
  card.addEventListener("pointercancel", leave, { signal });
  card.addEventListener("dragstart", leave, { signal });
  card.addEventListener("keydown", event => {
    if (event.key === "Enter") card.dataset.pressed = "";
  }, { signal });
  card.addEventListener("keyup", () => { delete card.dataset.pressed; }, { signal });
  card.addEventListener("blur", () => { delete card.dataset.pressed; }, { signal });
  return () => {
    leave();
    resumeUntil = 0;
    delete card.dataset.motion;
    paper?.reset();
  };
}

export function useEntryMotion(accountId: string, daily: boolean, work: boolean,
  arrive?: (home: HTMLElement) => void | (() => void)
) {
  const root = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const home = root.current;
    if (home && arrive) return arrive(home);
  }, [accountId, daily, work, arrive]);
  useLayoutEffect(() => {
    const home = root.current;
    if (!home || !window.matchMedia) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const controller = new AbortController();
    const { signal } = controller;
    const cards = Array.from(home.querySelectorAll<HTMLElement>("a[data-product]"));
    const resets = cards.map(card => bindCard(card, reduced, signal));
    const arrivals: Animation[] = [];
    if (firstVisit() && !home.hasAttribute("data-spreading") && !reduced.matches && !document.hidden && typeof home.animate === "function") {
      const easing = "cubic-bezier(.22,.75,.25,1)";
      const heading = home.querySelector("h1")!;
      arrivals.push(heading.animate([{ opacity: .72 }, { opacity: 1 }], { duration: 210, easing }));
      cards.forEach((card, i) => {
        arrivals.push(card.animate([
          { transform: "translateY(8px)", opacity: .84 },
          { transform: "none", opacity: 1 }
        ], { duration: 275, delay: 35 * i, easing, fill: "backwards" }));
      });
    }
    const reset = () => {
      arrivals.forEach(animation => animation.cancel());
      resets.forEach(stop => stop());
    };
    const visibility = () => { if (document.hidden) reset(); };
    window.addEventListener("blur", reset, { signal });
    window.addEventListener("pagehide", reset, { signal });
    document.addEventListener("visibilitychange", visibility, { signal });
    reduced.addEventListener("change", reset);
    return () => {
      controller.abort();
      reduced.removeEventListener("change", reset);
      reset();
    };
  }, [accountId, daily, work]);
  return root;
}
