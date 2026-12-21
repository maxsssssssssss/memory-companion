import { EntryAccess, entryAction } from "./entry-access";
import { clamp, easeOut, light, mix, pull, sheetBox, type Box, type Pull } from "./archive-path";
import { PRODUCT_CATALOG } from "./product-catalog";

export const officeHome = PRODUCT_CATALOG.find(p => p.id === "office_review")!.href;
const reduced = "(prefers-reduced-motion: reduce)";
const target = '[data-archive-ready] [data-archive-leaf="today-list-title"]';
type Phase = "wait" | "in" | "cancel" | "reverse" | "home";
const rest = { front: 0, rear: 0, contact: 0 };

function allowed() {
  return !document.hidden && !!window.matchMedia && !matchMedia(reduced).matches &&
    !document.querySelector('dialog[open],[role="dialog"][aria-modal="true"]');
}

function folder(root: HTMLElement) {
  const card = root.querySelector<HTMLElement>('[data-product="office_review"]:not([aria-disabled])');
  const grid = card?.closest("section");
  const front = card?.querySelector<HTMLElement>("[data-file-front]");
  const rear = card?.querySelector<HTMLElement>("[data-file-rear]");
  const lip = card?.querySelector<HTMLElement>("[data-file-board]");
  if (card && grid && front && rear && lip) return { root, grid, card, front, rear, lip };
}

function lift(el: HTMLElement) {
  const matrix = getComputedStyle(el).transform;
  return matrix === "none" ? 0 : -new DOMMatrixReadOnly(matrix).m42;
}

// Retain numbers only. A long list has no bearing on the upper edge, and
// allocating a compositor surface as tall as the whole list would be wasteful.
function destination() {
  const el = document.querySelector(target);
  if (!el) return;
  const { x, y, width, height } = el.getBoundingClientRect();
  if (width && height && y >= 0 && y < innerHeight - 12) {
    const frame = el.parentElement!.getBoundingClientRect();
    return { x, y, width, height: Math.min(height, innerHeight - y + 16),
      frame: { x: frame.x, y: frame.y, width: frame.width, height: Math.min(frame.height, innerHeight - frame.y + 24) },
      tone: getComputedStyle(el).backgroundColor };
  }
}

function props(el: HTMLElement, values: Record<string, string | number>) {
  for (const [name, value] of Object.entries(values)) el.style.setProperty("--file-" + name, String(value));
}

function reset(el: HTMLElement) {
  for (const key of Array.from(el.style)) if (key.startsWith("--file-")) el.style.removeProperty(key);
}

export class ArchiveTurn {
  private access = new EntryAccess();
  // Direct opacity avoids propagating four changing inherited variables through
  // every task. These handles exist only while the real route is opening.
  private lights: [HTMLElement, "cover" | "side" | "read" | "receiving"][] = [];

  private releaseLights() {
    for (const [node] of this.lights) node.style.removeProperty("opacity");
    this.lights = [];
  }

  private phase?: Phase;
  private active = false;
  private verified = false;
  private home?: ReturnType<typeof folder>;
  private origin?: { box: Box; top: number; grid: number; width: number; lip: number; room: number };
  private to?: ReturnType<typeof destination>;
  private cursor?: { x: number; y: number };
  private hover = rest;
  private start = rest;
  private page = rest;
  private progress = 0;
  private filing = 0;
  private started = 0;
  private events?: AbortController;
  private frame = 0;
  private onAttach?: () => void;
  private timeout = 0;
  private shifted?: Animation;
  private settled = false;

  constructor(private hold: (on: boolean) => void) {}

  private get returning() {
    return this.phase === "home" || this.phase === "cancel" || this.phase === "reverse";
  }

  private run(phase: Phase, duration: number, sample: (t: number) => void) {
    this.phase = phase;
    document.documentElement.dataset.archiveFlight = phase;
    cancelAnimationFrame(this.frame);
    clearTimeout(this.timeout);
    this.timeout = window.setTimeout(this.clear, 12000);
    // Menu navigation can commit a frame after the click. Do not run the
    // filing stroke on an unmounted folder or lose its first edge.
    let start = phase === "home" ? undefined : performance.now();
    // A fresh return has no private content to bridge the cut. Mid-stroke
    // changes of direction instead inherit the last painted folder contrast.
    if (phase === "home") this.filing = 1;
    const from = this.filing;
    const to = phase === "home" || phase === "reverse" ? 1 : 0;
    const tick = (time: number) => {
      start ??= time;
      const t = clamp((time - start) / duration);
      if (from !== to) this.filing = mix(from, to, easeOut(clamp(t * duration / 84)));
      sample(t);
      this.paint();
      if (t < 1) this.frame = requestAnimationFrame(tick);
      else if (phase !== "wait") {
        this.settled = true;
        if (phase === "in" || (this.home?.card.matches("a") && !this.shifted)) this.finish();
      }
    };
    this.onAttach = undefined;
    if (phase === "home") this.onAttach = () => { this.frame = requestAnimationFrame(tick); };
    else this.frame = requestAnimationFrame(tick);
  }

  // One paint for both sheet edges, the fixed folder, the overlap and the
  // reading surface. A reversal can reuse the exact last submitted pose.
  private paint() {
    if (!this.home || !this.origin) return;
    const { root, front, rear, card } = this.home;
    const { box, lip } = this.origin;
    const t = this.progress;
    const l = light(t, this.filing);
    const sheet = sheetBox(box, this.to ?? box, lip, this.page.front, t);
    props(root, { peers: l.peers, ink: l.ink, header: l.header, ground: l.ground,
      brand: this.returning ? l.homeBrand : l.brand,
      backing: this.phase === "in" ? 0 : l.backing });
    props(card, { folder: l.folder, tab: l.tab, rim: l.rim, under: clamp((.30 - t) / .12),
      tone: l.tone, shadow: 1 - l.tone });
    // A transparent drop-shadow still sets up a filter pass in Chromium.
    const shade = l.tone === 0 ? "folder" : l.tone === 1 ? "sheet" : "blend";
    if (card.dataset.fileShade !== shade) card.dataset.fileShade = shade;
    rear.style.transform = `translateY(${-this.page.rear}px)`;
    front.style.transform = `translate(${sheet.x - box.x}px, ${sheet.y - box.y}px)`;
    front.style.width = sheet.width + "px";
    front.style.height = sheet.height + "px";
    front.style.opacity = String(this.phase === "in" ? l.moving : 1);
    props(front, { contact: this.page.contact * (1 - l.tone) });
    if (this.phase === "in") {
      this.access.reveal(l.cover, l.cover * l.receiving * l.read, l.side);
      for (const [node, channel] of this.lights) node.style.opacity = String(l[channel]);
    }
  }

  depart(root: HTMLElement, event: React.MouseEvent<HTMLAnchorElement>) {
    if (!allowed() || (this.phase && !this.returning)) return;
    const home = folder(root);
    if (!home) return;
    const { card, front, rear, lip, grid } = home;
    const r = card.getBoundingClientRect();
    if (r.top < 0 || r.top > innerHeight - 16 || !r.width || r.right > innerWidth + 1) return;
    const continuing = this.returning;
    if (!continuing) {
      const rect = front.getBoundingClientRect();
      const top = rect.y + lift(front);
      const box = { x: rect.x, y: top, width: rect.width, height: rect.height };
      let room = Math.min(32, top - 5);
      for (const el of grid.querySelectorAll("[data-product]")) {
        const above = el.getBoundingClientRect();
        if (above.bottom < top && above.left < rect.right && above.right > rect.left) {
          room = Math.min(room, (top - above.bottom) * .66);
        }
      }
      if (room < 5) return;
      this.clear();
      this.page = { front: top - rect.y, rear: lift(rear), contact: Number(getComputedStyle(front, "::after").opacity) };
      this.start = this.page;
      const canvas = root.getBoundingClientRect();
      this.origin = { box, top: canvas.top, grid: grid.getBoundingClientRect().top,
        width: canvas.width, lip: lip.getBoundingClientRect().top, room };
      this.watch();
    }
    if (!this.origin) return;
    this.active = true;
    this.verified = this.settled = false;
    this.started = performance.now();
    this.cursor = undefined;
    if (event.detail) this.track(event.nativeEvent);
    this.hold(true);
    const from = this.page;
    const p = this.progress;
    const wait = { front: Math.min(this.origin.room * .65, this.start.front + 11),
      rear: this.start.rear + 1.6, contact: .86 };
    this.run("wait", p ? 235 : 135, t => {
      // If a second read stalls during re-entry, return to a readable
      // folder instead of stranding an expanded blank page.
      this.progress = p * (1 - easeOut(clamp((t - .23) / .77)));
      this.page = pull(from, wait, easeOut(p ? clamp((t - .54) / .46) : t));
    });
    this.attach(root);
  }

  identify(valid: boolean) {
    if (!this.active) return;
    this.verified = valid;
    if (!valid) this.clear();
  }

  route(path: string, pending: boolean) {
    if (!this.active) return;
    if (path !== "/" && path !== officeHome) return this.clear();
    if (path !== officeHome) return;
    if (this.returning) return this.clear();
    if (this.phase !== "wait" || pending || !this.verified || !this.origin) return;
    const to = destination();
    if (!to || !allowed()) return this.clear();
    this.to = to;
    const leaf = document.querySelector<HTMLElement>(target)!;
    const columns = leaf.closest("[data-archive-ready]")!;
    const main = columns.closest("main");
    const header = main?.querySelector("header");
    const mast = main?.parentElement?.querySelector(":scope > header");
    const left = columns.firstElementChild;
    const right = columns.lastElementChild;
    this.access.hold(0, header, mast);
    this.access.hold(1, left);
    this.access.hold(2, right);
    for (const el of [header, mast, left]) {
      if (el instanceof HTMLElement) this.lights.push([el, "cover"]);
    }
    if (right instanceof HTMLElement && right !== left) this.lights.push([right, "side"]);
    this.lights.push([leaf, "receiving"]);
    for (const child of leaf.children) {
      if (child instanceof HTMLElement) this.lights.push([child, "read"]);
    }
    this.home?.front.style.setProperty("--file-paper", to.tone);
    const elapsed = performance.now() - this.started;
    const duration = Math.max(elapsed > 300 ? 188 : 218, (innerWidth < 720 ? 326 : 372) - elapsed);
    const from = this.page;
    const p = this.progress;
    const pulled = { front: Math.min(this.origin.room, this.start.front + 27),
      rear: this.start.rear + 2, contact: 1 };
    this.run("in", duration * (1 - .55 * p), t => {
      this.progress = mix(p, 1, t);
      this.page = pull(from, pulled, easeOut(clamp(t / .36)));
    });
    this.paint();
  }

  // The coordinator swaps the interactive link for its inert material, then
  // swaps it back after authentication. Both use the same viewport origin.
  attach(root: HTMLElement) {
    if (!this.phase || !this.origin) return;
    const home = folder(root);
    if (!home) return this.clear();
    this.home = home;
    const preview = !!root.closest("[data-entry-pending]");
    root.dataset.fileSurface = preview ? "public" : "live";
    if (preview) {
      root.style.width = this.origin.width + "px";
      root.style.top = this.origin.top + "px";
    }
    home.card.dataset.turning = "";
    delete home.card.dataset.engaged;
    if (this.returning) {
      this.align();
      this.updateHover();
    }
    if (this.to) {
      const { frame, tone } = this.to;
      props(root, { x: frame.x + "px", y: frame.y + "px", w: frame.width + "px", h: frame.height + "px" });
      home.front.style.setProperty("--file-paper", tone);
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
    if (!this.returning || !this.home || this.home.root !== root) return;
    const offset = this.align();
    const { grid } = this.home;
    if (this.phase === "home" && this.origin && Math.abs(offset) > .5) {
      // With a new shortcut the empty folder may sit lower than on departure.
      // Keep the free edge at the reading surface and land on the real opening.
      grid.style.removeProperty("translate");
      this.origin.grid -= offset;
      this.origin.box.y -= offset;
      this.origin.lip -= offset;
      this.paint();
    } else if (Math.abs(offset) > .5) {
      // The very first visit may have created a second line for the shortcut.
      grid.style.removeProperty("translate");
      const shift = this.shifted = grid.animate([{ translate: `0 ${offset}px` }, { translate: "none" }],
        { duration: 168, easing: "cubic-bezier(.24,.65,.3,1)" });
      shift.onfinish = () => {
        this.shifted = undefined;
        this.updateHover();
        if (this.settled && this.returning) this.finish();
      };
    }
    this.updateHover();
    if (this.settled && !this.shifted) this.finish();
  }

  private updateHover() {
    if (!this.home || !this.returning) return;
    const r = this.home.card.getBoundingClientRect(), p = this.cursor;
    this.hover = p && matchMedia("(any-hover: hover)").matches &&
      p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom
      ? { front: Math.min(5, .02 * r.width), rear: Math.min(8.5, .034 * r.width), contact: 1 }
      : rest;
  }

  private back() {
    if (!this.active || this.returning) return;
    if (!allowed()) return this.clear();
    this.access.clear();
    this.releaseLights();
    const cancel = this.phase === "wait" && !this.progress;
    const reverse = !!this.phase && !cancel;
    if (!cancel && !reverse) {
      this.to = destination();
      if (!this.verified || !this.to) return this.clear();
      this.progress = .74;
    }
    const p = Math.min(.74, this.progress);
    const from = this.page;
    this.settled = false;
    const duration = cancel ? 156 : (innerWidth < 720 ? 240 : 272) * (.47 + .53 * p / .74);
    this.run(cancel ? "cancel" : reverse ? "reverse" : "home", duration, t => {
      this.progress = p * (1 - easeOut(t * .67)) * (1 - t ** 4);
      const settle = cancel ? easeOut(t) : easeOut(clamp((t - .48 * p / .74) / (1 - .48 * p / .74)));
      this.page = pull(from, this.hover, settle);
    });
    this.updateHover();
  }

  private track = (event: MouseEvent) => {
    this.cursor = ("pointerType" in event && event.pointerType === "touch") || event.type === "pointerout"
      ? undefined : { x: event.clientX, y: event.clientY };
    if (this.returning) this.updateHover();
  };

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
      if (this.phase === "in" && entryAction(e.target)) this.finish();
    }, opt);
    document.addEventListener("keydown", event => {
      if (event.altKey || event.metaKey || event.ctrlKey || ["Alt", "Control", "Meta"].includes(event.key)) return;
      this.cursor = undefined;
      if (this.phase === "in") this.finish();
    }, opt);
    document.addEventListener("click", e => {
      if (location.pathname === officeHome && e.target instanceof Element && e.target.closest('a[href="/"]') &&
        !e.defaultPrevented && !e.button && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) this.back();
    }, opt);
  }

  private finish() {
    this.access.clear();
    this.releaseLights();
    const returning = this.returning;
    this.onAttach = undefined;
    this.shifted?.cancel();
    this.shifted = undefined;
    cancelAnimationFrame(this.frame);
    clearTimeout(this.timeout);
    if (this.home) {
      const { root, grid, card, front, rear } = this.home;
      if (this.phase === "in" && root.dataset.fileSurface === "public") root.hidden = true;
      if (returning && this.settled && this.hover !== rest) {
        card.dataset.motion = "on";
        card.dataset.engaged = "";
      }
      delete card.dataset.turning;
      delete card.dataset.fileShade;
      delete root.dataset.fileSurface;
      for (const node of [root, card, front]) reset(node);
      for (const prop of ["transform", "width", "height", "opacity"]) front.style.removeProperty(prop);
      rear.style.removeProperty("transform");
      grid.style.removeProperty("translate");
      root.style.removeProperty("top");
      root.style.removeProperty("width");
    }
    const html = document.documentElement;
    delete html.dataset.archiveFlight;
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
    this.to = undefined;
    this.active = this.verified = false;
    this.hover = this.page = this.start = rest;
    this.progress = this.filing = 0;
  };
}
