import { EntryAccess, entryAction } from "./entry-access";
import { letterCorner } from "./letter-fold";
import { closeLetter, letterLight, openLetter, restingLetter, touchLetter, type LetterPose } from "./letter-path";
import { PRODUCT_CATALOG } from "./product-catalog";
import { resumeLetter } from "./use-entry-motion";

export const bookHome = PRODUCT_CATALOG.find(p => p.id === "date_companion")!.href;
const selector = '[data-product="date_companion"]';
const page = 'main[data-edition="book-home"]';
const reduced = "(prefers-reduced-motion: reduce)";
type Phase = "wait" | "in" | "home" | "reverse" | "cancel";

function allowed() {
  return !document.hidden && !!window.matchMedia && !matchMedia(reduced).matches &&
    !document.querySelector('dialog[open],[role="dialog"][aria-modal="true"]');
}

function material(root: HTMLElement) {
  const card = root.querySelector<HTMLElement>(selector);
  const grid = card?.closest("section");
  if (!card || !grid) return;
  return { root, grid, card, corner: letterCorner(card) };
}

// The only information carried back from the journal is the visible paper
// rectangle, its ink-free backing colour and shadow. Never snapshot content.
function pagePaper() {
  const sheet = document.querySelector(page + " [data-home-history]");
  if (!sheet) return;
  const { x, y, width, height } = sheet.getBoundingClientRect();
  if (!width || !height || y >= innerHeight || y + height <= 0) return;
  const { backgroundColor, boxShadow } = getComputedStyle(sheet);
  return { x, y, width, height, backgroundColor, boxShadow };
}

export class LetterTurn {
  private access = new EntryAccess();
  private phase?: Phase;
  private fromHome = false;
  private verified = false;
  private started = 0;
  private pose = restingLetter;
  private home?: ReturnType<typeof material>;
  private origin = { width: 0, top: 0, grid: 0 };
  private pointer?: { x: number; y: number };
  private hover: number | null = null;
  private backing?: HTMLElement;
  private tone = "";
  private frame = 0;
  private timeout = 0;
  private events?: AbortController;
  private shifts: Animation[] = [];
  private settled = false;

  constructor(private hold: (on: boolean) => void) {}

  private get returning() {
    return this.phase === "cancel" || this.phase === "reverse" || this.phase === "home";
  }

  private setPhase(phase: Phase) {
    this.phase = phase;
    document.documentElement.dataset.letterFlight = phase;
    clearTimeout(this.timeout);
    this.timeout = window.setTimeout(this.clear, 12000);
  }

  // Path, clipping, light and opacity are committed together. On reversal
  // the last painted pose remains authoritative even if the route unmounts.
  private run(duration: number, sample: (from: LetterPose, t: number) => LetterPose, done?: () => void) {
    cancelAnimationFrame(this.frame);
    const start = performance.now();
    const from = this.pose;
    const tick = (time: number) => {
      const t = Math.max(0, Math.min(1, (time - start) / duration));
      this.pose = sample(from, t);
      this.paint();
      if (t < 1) this.frame = requestAnimationFrame(tick);
      else done?.();
    };
    this.frame = requestAnimationFrame(tick);
  }

  private paint() {
    if (!this.home) return;
    const { root, card, corner } = this.home;
    const { lift, press, quiet } = this.pose;
    const light = letterLight(this.pose);
    corner.paint(lift, light.flat, light.wash);
    const css = card.style;
    css.translate = `0 ${press * .8}px`;
    css.opacity = String(light.card);
    css.setProperty("--contact-y", 7 - 2 * press + "px");
    css.setProperty("--contact-blur", 6 - 2 * press + "px");
    css.setProperty("--fold-x", -light.reach + "cqi");
    css.setProperty("--fold-y", 2 * light.reach + "cqi");
    css.setProperty("--fold-shade", String(light.shade));
    css.setProperty("--rim-shade", String(light.rim));
    css.setProperty("--paper-flat", String(light.flat));
    css.setProperty("--letter-ink", String(light.ink));
    root.style.setProperty("--entry-peers", String(1 - quiet));
    root.style.setProperty("--entry-paper", String(light.ground));
    if (this.backing) this.backing.style.opacity = String(light.leaf);
    if (this.phase === "in") {
      const stage = document.querySelector<HTMLElement>(page);
      this.access.reveal(light.reading);
      stage?.toggleAttribute("data-journal-opening", light.reading < .05);
      stage?.style.setProperty("--journal-ink", String(light.reading));
      stage?.style.setProperty("--journal-leaf", String(light.leaf));
    }
  }

  depart(root: HTMLElement, event: React.MouseEvent<HTMLAnchorElement>) {
    if (!allowed() || !event.detail || (this.phase && !this.returning)) return;
    const home = material(root);
    if (!home) return;
    const { top, right, width } = home.card.getBoundingClientRect();
    if (!width || top < -1 || top >= innerHeight || right > innerWidth + 1) return;
    const lift = home.corner.lift;
    const pose = this.returning ? this.pose : { ...restingLetter, lift };
    this.clear();
    this.fromHome = true;
    this.pose = pose;
    const canvas = root.getBoundingClientRect();
    this.origin = { top: canvas.top, width: canvas.width,
      grid: home.grid.getBoundingClientRect().top };
    this.started = performance.now();
    this.setPhase("wait");
    this.watch();
    this.track(event.nativeEvent);
    this.hold(true);
    this.attach(root, home);
    this.run(174, touchLetter);
  }

  identify(sameAccount: boolean) {
    this.verified = sameAccount;
    if (!sameAccount && this.fromHome) this.clear();
  }

  route(path: string, pending: boolean) {
    if (!this.fromHome) return;
    if (path !== "/" && path !== bookHome) return this.clear();
    if (path !== bookHome || this.phase !== "wait" || pending || !this.verified) return;
    const stage = document.querySelector<HTMLElement>(page);
    // Child layout effects may still be registering the first read.
    if (!stage || stage.closest("[hidden]")) return;
    const leaf = stage.querySelector("[data-home-history]");
    if (!this.home || !leaf || !allowed()) return this.clear();
    this.tone = getComputedStyle(leaf).backgroundColor;
    this.home.card.style.setProperty("--leaf-tone", this.tone);
    const elapsed = performance.now() - this.started;
    const narrow = innerWidth < 720;
    const duration = Math.max(elapsed > 300 ? 205 : 244, (narrow ? 376 : 438) - elapsed);
    this.access.hold(0, stage.firstElementChild, stage.querySelector("[data-book-home]"));
    this.setPhase("in");
    this.paint();
    this.run(duration, (from, t) => openLetter(from, t, narrow), () => this.finish());
  }

  // Called before paint for both the inert, account-free waiting layout
  // and the authenticated home. The spread reserves a scrollbar gutter.
  attach(root: HTMLElement, current?: ReturnType<typeof material>) {
    if (!this.phase) return;
    const home = current ?? material(root);
    if (!home) return;
    this.home = home;
    const { grid, card } = home;
    const preview = !!root.closest("[data-entry-pending]");
    root.dataset.letterSurface = preview ? "public" : "live";
    if (preview) {
      root.style.top = this.origin.top + "px";
      root.style.width = this.origin.width + "px";
    }
    card.dataset.turning = "";
    if (this.tone) card.style.setProperty("--leaf-tone", this.tone);
    this.paint();
    if (!this.returning) return;
    this.updateHover();
    // A first trip can create a new recent-link row. Align the public
    // grid until the real shortcut and restored scroll are both known.
    const align = () => {
      if (this.home !== home || !this.returning || this.phase === "home") return;
      const offset = this.origin.grid - grid.getBoundingClientRect().top;
      if (Math.abs(offset) > 1) grid.style.translate = `0 ${offset}px`;
    };
    if (preview) align();
    else queueMicrotask(align);
  }

  homeReady(root: HTMLElement) {
    if (!this.returning || !this.home || this.home.root !== root) return;
    const { grid } = this.home;
    grid.style.removeProperty("translate");
    const offset = this.origin.grid - grid.getBoundingClientRect().top;
    if (this.phase !== "home" && Math.abs(offset) > 1) {
      const timing = { duration: 190, easing: "cubic-bezier(.24,.65,.3,1)" };
      this.shifts.push(grid.animate([{ translate: `0 ${offset}px` }, { translate: "none" }], timing));
      const recent = root.querySelector("[data-continue]");
      if (recent) this.shifts.push(recent.animate([{ opacity: 0 }, { opacity: 1 }], timing));
      this.shifts[0].onfinish = () => {
        this.shifts = [];
        if (this.settled) this.finish();
      };
    }
    this.updateHover();
    if (this.settled && !this.shifts.length) this.finish();
  }

  private updateHover() {
    const card = this.home?.card;
    if (!card || !this.returning) return;
    const r = card.getBoundingClientRect();
    const p = matchMedia("(any-hover: hover)").matches && this.pointer;
    this.hover = p && p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom
      ? 2 * ((p.x - r.left) / r.width - (p.y - r.top) / r.height) : null;
  }

  private back() {
    if (!this.fromHome || this.returning || !allowed()) return;
    this.access.clear();
    const waiting = this.phase === "wait";
    const leaf = waiting ? null : pagePaper();
    if (!waiting && !this.phase && (!this.verified || !leaf ||
      document.querySelector('[data-upload-fold][data-open="true"],[data-home-current]'))) return this.clear();
    this.setPhase(waiting ? "cancel" : this.phase === "in" ? "reverse" : "home");
    cancelAnimationFrame(this.frame);
    if (leaf) {
      const blank = this.backing = document.createElement("div");
      blank.inert = true;
      blank.setAttribute("aria-hidden", "true");
      blank.dataset.letterBacking = "";
      Object.assign(blank.style, {
        position: "fixed", pointerEvents: "none", left: leaf.x + "px", top: leaf.y + "px",
        width: leaf.width + "px", height: leaf.height + "px", backgroundColor: leaf.backgroundColor,
        opacity: String(letterLight(this.pose).leaf)
      });
      // A settled journal can overlap several home titles. Carry its warm
      // centre without projecting the bottom edge through their ink.
      // A mid-turn reversal still needs the exact edge already on screen.
      if (this.phase === "home") {
        blank.style.maskImage = "radial-gradient(ellipse closest-side, black 38%, transparent)";
      } else {
        blank.style.boxShadow = leaf.boxShadow;
      }
      document.body.prepend(blank);
    }
    this.updateHover();
    const duration = waiting ? 184 : (innerWidth < 720 ? 295 : 338) * (.51 + .49 * this.pose.turn);
    // The private page goes away at once. Let the returning fold already
    // show through the bare paper, never start a full return from blank.
    if (this.phase === "home") this.pose = { ...this.pose, quiet: .86, turn: .62 };
    this.run(duration, (from, t) => {
      const next = closeLetter(from, t, this.hover);
      // Leaving the link late in the return must not remove a whole
      // hover's worth of curl in one frame.
      if (this.pose.lift <= 16 && t > .55) {
        next.lift = Math.max(this.pose.lift - 4, Math.min(this.pose.lift + 4, next.lift));
      }
      return next;
    }, () => {
      // The real link may still be waiting for home authentication.
      this.settled = true;
      if (this.home?.card.matches("a") && !this.shifts.length) this.finish();
    });
  }

  private track = (event: MouseEvent) => {
    this.pointer = ("pointerType" in event && event.pointerType === "touch") ||
      (event.type === "pointerout" && !event.relatedTarget) ? undefined : { x: event.clientX, y: event.clientY };
    if (this.returning) this.updateHover();
  };

  // Install with the persistent layout, before Next can synchronously
  // replace the page during popstate. A listener added on click is too late.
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
    const options = { signal, capture: true, passive: true };
    for (const event of ["blur", "pagehide", "resize", "offline"]) window.addEventListener(event, this.clear, { signal });
    document.addEventListener("visibilitychange", this.clear, { signal });
    matchMedia(reduced).addEventListener("change", this.clear, { signal });

    document.addEventListener("pointermove", this.track, options);
    document.addEventListener("pointerout", event => {
      if (!event.relatedTarget && (event.clientX <= 0 || event.clientY <= 0 ||
        event.clientX >= innerWidth || event.clientY >= innerHeight)) this.track(event);
    }, options);
    document.addEventListener("pointerdown", event => {
      this.track(event);
      if (this.phase === "in" && entryAction(event.target)?.closest(page)) this.finish();
    }, options);
    document.addEventListener("keydown", () => {
      if (this.phase === "in") this.finish();
    }, options);
    document.addEventListener("click", event => {
      if (location.pathname === bookHome && event.target instanceof Element && event.target.closest('a[href="/"]') &&
        !event.defaultPrevented && !event.button && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) this.back();
    }, options);
  }

  private finish() {
    this.access.clear();
    const returning = this.returning;
    const { card, root, grid } = this.home ?? {};
    if (root) {
      // React may release the inert surface a task later. Don't let it
      // flash through at full opacity after removing the inline pose.
      if (this.phase === "in" && root.dataset.letterSurface === "public") root.hidden = true;
      delete root.dataset.letterSurface;
      root.style.removeProperty("--entry-peers");
      root.style.removeProperty("--entry-paper");
      root.style.removeProperty("width");
      root.style.removeProperty("top");
      grid?.style.removeProperty("translate");
    }
    if (card) {
      delete card.dataset.turning;
      for (const name of ["translate", "opacity", "--contact-y", "--contact-blur", "--fold-x", "--fold-y",
        "--fold-shade", "--rim-shade", "--paper-flat", "--letter-ink", "--leaf-tone"]) card.style.removeProperty(name);
      if (card.isConnected && card.matches("a")) resumeLetter(card, returning ? this.hover : null, returning && this.settled ? this.pose.lift : 0);
      else if (card.isConnected) this.home?.corner.paint(0);
    }
    const stage = document.querySelector<HTMLElement>(page);
    stage?.removeAttribute("data-journal-opening");
    stage?.style.removeProperty("--journal-ink");
    stage?.style.removeProperty("--journal-leaf");
    this.backing?.remove();
    this.backing = undefined;
    this.shifts.forEach(a => a.cancel());
    this.shifts = [];
    this.settled = false;
    this.home = undefined;
    this.phase = undefined;
    this.hover = null;
    delete document.documentElement.dataset.letterFlight;
    clearTimeout(this.timeout);
    cancelAnimationFrame(this.frame);
    this.hold(false);
    if (returning) this.forget();
  }

  private forget() {
    this.events?.abort();
    this.events = undefined;
    this.fromHome = this.verified = false;
    this.tone = "";
    this.pointer = undefined;
  }

  clear = () => {
    this.hover = null;
    this.settled = false;
    if (this.phase) this.finish();
    this.forget();
  };
}
