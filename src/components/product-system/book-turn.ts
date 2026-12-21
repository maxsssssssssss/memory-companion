import { EntryAccess, entryAction } from "./entry-access";
import { between, bindingLight, clamp, closed, lifted, mix, opening, openSpread, peek, smooth, waiting, type Pose } from "./book-path";
import { PRODUCT_CATALOG } from "./product-catalog";

export const libraryHome = PRODUCT_CATALOG.find(p => p.id === "learning_organizer")!.href;
const reduced = "(prefers-reduced-motion: reduce)";
type Phase = "wait" | "in" | "cancel" | "reverse" | "home";

function permitted() {
  return !document.hidden && !!window.matchMedia && !matchMedia(reduced).matches &&
    !document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]');
}

function binding(root: HTMLElement) {
  const board = root.querySelector<HTMLElement>("[data-book-board]");
  const card = board?.parentElement;
  const grid = card?.closest("section");
  if (board && card && grid && !card.hasAttribute("aria-disabled")) return { root, card, grid, board };
}

// A transform transition may be opening OR closing when the click lands.
function readPose(board: HTMLElement): Pose {
  const transform = getComputedStyle(board).transform;
  if (transform === "none") return closed;
  const m = new DOMMatrixReadOnly(transform);
  const weave = board.firstElementChild!.firstElementChild!;
  return { angle: Math.atan2(m.m13, m.m11) * 180 / Math.PI,
    scale: Math.hypot(m.m11, m.m13), shine: Number(getComputedStyle(weave, "::after").opacity) };
}

// Both an empty title leaf and the entire shelf are valid destinations.
// Only public dimensions leave the route. No course is selected or retained.
function readingArea() {
  const el = document.querySelector<HTMLElement>("[data-book-shelf]");
  if (!el) return;
  const { left, top, right, bottom } = el.getBoundingClientRect();
  if (top < -1 || top >= innerHeight || right <= left || bottom <= top) return;
  return { x: left, y: top, w: right - left, h: Math.min(innerHeight, bottom) - top };
}

function set(el: HTMLElement, props: Record<string, number | string>) {
  for (const [key, value] of Object.entries(props)) el.style.setProperty("--binding-" + key, String(value));
}
function reset(el: HTMLElement) {
  for (const key of Array.from(el.style)) if (key.startsWith("--binding-")) el.style.removeProperty(key);
}

export class BookTurn {
  private access = new EntryAccess();
  private phase?: Phase;
  private verified = false;
  private home?: ReturnType<typeof binding>;
  private origin?: { top: number; width: number; grid: number; x: number; y: number; w: number; h: number };
  private shelf?: ReturnType<typeof readingArea>;
  private events?: AbortController;
  private cursor?: { x: number; y: number };
  private hover = closed;
  private pose = closed;
  private progress = 0;
  private started = 0;
  private frame = 0;
  private onAttach?: () => void;
  private shifted?: Animation;
  private settled = false;

  constructor(private hold: (on: boolean) => void) {}

  private get returning() {
    return this.phase === "home" || this.phase === "reverse" || this.phase === "cancel";
  }

  private run(phase: Phase, duration: number, sample: (t: number) => void) {
    this.phase = phase;
    this.settled = false;
    if (phase !== "home") document.documentElement.dataset.bookFlight = phase;
    cancelAnimationFrame(this.frame);
    // A fresh return must paint the open binding on the incoming home first.
    let start = phase === "home" ? undefined : performance.now();
    const tick = (time: number) => {
      start ??= time;
      const t = clamp((time - start) / duration);
      sample(t);
      this.paint();
      if (t < 1) this.frame = requestAnimationFrame(tick);
      else if (phase !== "wait") {
        this.settled = true;
        if (phase === "in" || (this.home?.card.matches("a") && !this.shifted)) this.finish();
      }
    };
    this.onAttach = undefined;
    if (phase === "home") this.onAttach = () => {
      document.documentElement.dataset.bookFlight = phase;
      this.frame = requestAnimationFrame(tick);
    };
    else this.frame = requestAnimationFrame(tick);
  }

  private paint() {
    if (!this.home || !this.origin) return;
    const { root, card, board } = this.home;
    const { angle, scale, shine } = this.pose;
    const light = bindingLight(this.progress, angle);
    board.style.transform = `perspective(${light.depth}px) rotateY(${-angle}deg) scaleX(${scale})`;
    set(card, { shine, paper: light.paper, edge: light.edge, crease: light.crease, sheen: light.sheen,
      cast: light.shadow, span: light.shadeWidth, ink: light.print, volume: light.volume });
    set(root, { peers: light.peers, header: light.heading, ground: light.ground, wash: light.wash });
    if (this.shelf) {
      const { x, y, w, h } = this.origin, area = this.shelf;
      // The diffuse paper light can spread. The weave and the rigid board never stretch to fit the shelf.
      const far = 1 - light.reach;
      set(root, { spread: `translate(${(x - area.x) * far}px, ${(y - area.y) * far}px) scale(${mix(1, w / area.w, far)}, ${mix(1, h / area.h, far)})` });
    }
    if (this.phase === "in") {
      this.access.reveal(light.title, light.shelf, light.rest);
      set(document.documentElement, { title: light.title, shelf: light.shelf, rest: light.rest,
        hit: light.shelf > .5 ? "auto" : "none", secondary: light.rest > .5 ? "auto" : "none" });
    }
  }

  depart(root: HTMLElement, event: React.MouseEvent<HTMLAnchorElement>) {
    if (!permitted() || (this.phase && !this.returning)) return;
    const home = binding(root);
    if (!home) return;
    const { card, board, grid } = home;
    const r = card.getBoundingClientRect();
    if (!r.width || r.right > innerWidth + 1 || r.top >= innerHeight || r.bottom <= 0) return;
    if (!this.returning) {
      this.clear();
      this.pose = readPose(board);
      const box = root.getBoundingClientRect();
      this.origin = { top: box.top, width: box.width, grid: grid.getBoundingClientRect().top,
        x: r.x, y: r.y, w: r.width, h: r.height };
      this.watch();
    }
    this.verified = false;
    this.cursor = undefined;
    if (event.detail) this.track(event.nativeEvent);
    this.started = performance.now();
    this.hold(true);
    const p = this.progress, from = this.pose;
    this.run("wait", p ? 218 : 145, t => {
      // A repeat click can meet another slow read. Keep the current pose
      // through the routing commit, then settle back to the legible peek.
      const u = 1 - (1 - (p ? clamp((t - .25) / .75) : t)) ** 2;
      this.progress = mix(p, peek, u);
      this.pose = p > peek ? opening(this.progress) : between(from, waiting, u);
    });
    this.attach(root);
  }

  identify(valid: boolean) {
    if (!this.origin) return;
    if (!valid) this.clear();
    else this.verified = true;
  }

  route(path: string, pending: boolean) {
    if (!this.origin) return;
    if (path !== "/" && path !== libraryHome) return this.clear();
    if (path !== libraryHome) return;
    if (this.returning) return this.clear();
    if (this.phase !== "wait" || pending || !this.verified) return;
    this.shelf = readingArea();
    if (!this.shelf || !permitted() || !this.home) return this.clear();
    const list = document.querySelector("[data-book-shelf]");
    const shell = list?.closest("[data-learning-root]");
    if (shell) this.access.hold(0, ...shell.querySelectorAll("header, nav"));
    if (list?.matches("form")) this.access.hold(1, list);
    else if (list) {
      this.access.hold(1, list.firstElementChild);
      this.access.hold(2, ...list.querySelectorAll(":scope > li:not(:first-child)"));
    }
    const elapsed = performance.now() - this.started;
    const p = this.progress, from = this.pose;
    const duration = Math.max(elapsed > 300 ? 225 : 265, (innerWidth < 720 ? 386 : 446) - elapsed);
    this.run("in", duration * (1 - .6 * Math.max(0, p - peek)), t => {
      this.progress = mix(p, 1, t);
      this.pose = this.progress < peek ? between(from, waiting, (this.progress - p) / (peek - p)) : opening(this.progress);
    });
    this.attach(this.home.root);
  }

  attach(root: HTMLElement) {
    if (!this.phase || !this.origin) return;
    const home = binding(root);
    if (!home) return this.clear();
    this.home = home;
    const preview = !!root.closest("[data-entry-pending]");
    root.dataset.bookSurface = preview ? "public" : "live";
    if (preview) {
      root.style.width = this.origin.width + "px";
      root.style.top = this.origin.top + "px";
    }
    home.card.dataset.turning = "";
    delete home.card.dataset.engaged;
    if (this.shelf) {
      const { x, y, w, h } = this.shelf;
      set(root, { x: x + "px", y: y + "px", w: w + "px", h: h + "px" });
    }
    if (this.phase === "home" && this.onAttach) {
      // The newly available recent link can add a line on small screens.
      // Start a fresh close at the final grid, without shifting mid-turn.
      const top = home.grid.getBoundingClientRect().top;
      this.origin.y += top - this.origin.grid;
      this.origin.grid = top;
    }
    if (this.returning) {
      this.align();
      this.updateHover();
    }
    this.paint();
    this.onAttach?.();
    this.onAttach = undefined;
  }

  private align() {
    if (!this.home || !this.origin) return 0;
    const { grid } = this.home;
    grid.style.removeProperty("translate");
    const delta = this.origin.grid - grid.getBoundingClientRect().top;
    if (Math.abs(delta) > .5) grid.style.translate = `0 ${delta}px`;
    return delta;
  }

  homeReady(root: HTMLElement) {
    if (!this.returning || this.home?.root !== root) return;
    const offset = this.align(), { grid } = this.home;
    if (Math.abs(offset) > .5) {
      // The first use may have added a line for the recent shortcut.
      grid.style.removeProperty("translate");
      const shift = this.shifted = grid.animate([{ translate: `0 ${offset}px` }, { translate: "none" }],
        { duration: 148, easing: "cubic-bezier(.24,.65,.3,1)" });
      shift.onfinish = () => {
        this.shifted = undefined;
        this.updateHover();
        if (this.settled && this.returning) this.finish();
      };
    }
    this.updateHover();
    if (this.settled && !this.shifted) this.finish();
  }

  private back() {
    if (!this.origin || this.returning) return;
    if (!permitted()) return this.clear();
    this.access.clear();
    const cancel = this.phase === "wait" && this.progress <= peek;
    const reverse = !!this.phase && !cancel;
    if (!this.phase) {
      this.shelf = readingArea();
      if (!this.shelf || !this.verified) return this.clear();
      this.progress = openSpread;
      this.pose = opening(openSpread);
    }
    const p = this.progress, from = this.pose;
    const duration = cancel ? 150 : (innerWidth < 720 ? 292 : 338) * (.49 + .51 * clamp(p / openSpread));
    this.run(cancel ? "cancel" : reverse ? "reverse" : "home", duration, t => {
      const u = cancel ? 1 - (1 - t) ** 2.4 : mix(t, smooth(0, 1, t), .63);
      this.progress = p * (1 - u);
      if (this.progress > peek) this.pose = opening(this.progress);
      else this.pose = between(p <= peek ? from : waiting, this.hover, p <= peek ? u : 1 - this.progress / peek);
    });
  }

  private updateHover() {
    if (!this.returning || !this.home) return;
    const r = this.home.card.getBoundingClientRect(), p = this.cursor;
    this.hover = p && matchMedia("(any-hover: hover)").matches &&
      p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom ? lifted : closed;
  }

  private track = (e: MouseEvent) => {
    this.cursor = ("pointerType" in e && e.pointerType === "touch") || e.type === "pointerout"
      ? undefined : { x: e.clientX, y: e.clientY };
    this.updateHover();
  };

  // Register with the shared layout, before the router can unmount the
  // measured shelf on a browser back. Menu returns use the same back().
  listen() {
    const pop = () => { if (location.pathname === "/") this.back(); };
    window.addEventListener("popstate", pop, true);
    return () => {
      window.removeEventListener("popstate", pop, true);
      this.clear();
    };
  }

  private watch() {
    const { signal } = this.events = new AbortController();
    const opt = { capture: true, passive: true, signal };
    for (const type of ["blur", "resize", "pagehide", "offline"]) window.addEventListener(type, this.clear, { signal });
    document.addEventListener("visibilitychange", this.clear, { signal });
    matchMedia(reduced).addEventListener("change", this.clear, { signal });
    document.addEventListener("pointermove", this.track, opt);
    document.addEventListener("pointerout", e => {
      if (!e.relatedTarget && (e.clientX <= 0 || e.clientY <= 0 || e.clientX >= innerWidth || e.clientY >= innerHeight)) this.track(e);
    }, opt);
    document.addEventListener("pointerdown", e => {
      this.track(e);
      // On touch, revealing a link under an inert second tap lets the
      // compatibility click hit that new link. Only finish for a real control.
      if (this.phase === "in" && entryAction(e.target)) this.finish();
    }, opt);
    document.addEventListener("keydown", e => {
      if (e.altKey || e.metaKey || e.ctrlKey || ["Alt", "Control", "Meta"].includes(e.key)) return;
      this.cursor = undefined;
      if (this.phase === "in") this.finish();
    }, opt);
    document.addEventListener("click", e => {
      if (location.pathname === libraryHome && e.target instanceof Element && e.target.closest('a[href="/"]') &&
        !e.defaultPrevented && !e.button && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) this.back();
    }, opt);
  }

  private finish() {
    this.access.clear();
    const returning = this.returning;
    this.onAttach = undefined;
    this.shifted?.cancel();
    this.shifted = undefined;
    cancelAnimationFrame(this.frame);
    if (this.home) {
      const { root, grid, card, board } = this.home;
      if (this.phase === "in" && root.dataset.bookSurface === "public") root.hidden = true;
      if (returning && this.settled && this.hover === lifted) {
        card.dataset.motion = "on";
        card.dataset.engaged = "";
      }
      delete card.dataset.turning;
      delete root.dataset.bookSurface;
      reset(root);
      reset(card);
      board.style.removeProperty("transform");
      grid.style.removeProperty("translate");
      root.style.removeProperty("top");
      root.style.removeProperty("width");
    }
    reset(document.documentElement);
    delete document.documentElement.dataset.bookFlight;
    this.home = undefined;
    this.phase = undefined;
    this.hold(false);
    if (returning) this.clear();
  }

  clear = () => {
    this.settled = false;
    if (this.phase) this.finish();
    this.events?.abort();
    this.events = undefined;
    this.origin = undefined;
    this.cursor = undefined;
    this.shelf = undefined;
    this.verified = false;
    this.hover = this.pose = closed;
    this.progress = 0;
  };
}
