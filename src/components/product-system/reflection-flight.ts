import { EntryAccess, entryAction } from "./entry-access";
import { REFLECTION_ROUTES } from "../daily-reflection/reflection-product";
import { glassPath, visibleOrb, type GlassPose, type Orb } from "./glass-path";
import { GlassLens } from "./glass-lens";

const today = REFLECTION_ROUTES.home;
const homeDrop = 'a[data-product="daily_reflection"] [data-dew="large"]';
const peers = 'header, h1, [data-continue], [data-recent-contour], [data-product]:not([data-product="daily_reflection"])';
const sideDrops = '[data-dew]:not([data-dew="large"])';
const mic = '[data-record-glass="idle"]';
const bounds = (node?: Element | null) => node && visibleOrb(node.getBoundingClientRect(), innerWidth, innerHeight);

function allowed() {
  return !document.hidden && typeof Element.prototype.animate === "function" &&
    typeof window.matchMedia === "function" && !matchMedia("(prefers-reduced-motion: reduce)").matches &&
    !document.querySelector('dialog[open],[role="dialog"][aria-modal="true"]');
}

// The controller outlives the two route trees. Its travelling part has no
// button, input, account content, media stream or source page snapshot.
export class ReflectionFlight {
  private access = new EntryAccess();
  private accessFrame = 0;
  private lens?: GlassLens;
  private pose!: GlassPose;
  private started = 0;
  private homeTop = 0;
  private returning = false;
  private cancelled?: {
    peer: string;
    small: string;
    press: string;
    gridTop?: number;
    placeholder?: Animation;
  };
  private playing = false;
  private abort?: AbortController;
  private animations: Animation[] = [];
  private smallDrops: string[] = [];
  private verified: string | null = null;
  private owner: string | null = null;
  private preview?: HTMLElement;
  private timeout = 0;

  constructor(private hold: (active: boolean) => void) {}

  private begin(phase: "wait" | "home" | "reverse" | "cancel") {
    this.returning = phase !== "wait";
    this.started = performance.now();
    this.playing = false;
    document.documentElement.dataset.dewFlight = phase;
    this.lens ??= new GlassLens();
    if (phase === "reverse") {
      this.lens.turn();
    } else {
      this.pose = this.lens.freeze() ?? this.pose;
      this.lens.paint(this.pose);
    }
    if (phase === "home") this.animate(document.body, [
      { backgroundColor: "#e9f4e6" },
      { backgroundColor: "#faf9f5" }
    ], 285);
    this.abort?.abort();
    const { signal } = this.abort = new AbortController();
    for (const event of ["blur", "pagehide", "resize"]) window.addEventListener(event, this.stop, { signal });
    document.addEventListener("visibilitychange", this.stop, { signal });
    matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change", this.stop, { signal });
    // Never intercept native interaction. Reveal the live layer if used early.
    for (const event of ["pointerdown", "keydown", "wheel", "touchmove"]) {
      document.addEventListener(event, this.interrupt, { capture: true, passive: true, signal });
    }
    // A cancelled router request must not leave any decoration behind.
    clearTimeout(this.timeout);
    this.timeout = window.setTimeout(this.stop, 10000);
    return this.lens;
  }

  private interrupt = (event: Event) => {
    if (this.playing && event.type === "pointerdown" && !entryAction(event.target)) return;
    if (this.playing || this.returning || (event.target instanceof Element && event.target.closest('[data-reflection-surface]'))) {
      this.stop();
    }
  };

  private animate(el: Element, keyframes: Keyframe[], duration: number, delay = 0) {
    const animation = el.animate(keyframes, { duration, delay, easing: "cubic-bezier(.22,.68,.28,1)", fill: "both" });
    this.animations.push(animation);
    return animation;
  }

  // React may release the public surface on the next task. Retire it
  // synchronously before cancelling the fade to prevent a single home frame.
  private release = () => {
    if (this.preview) this.preview.hidden = true;
    this.preview = undefined;
    this.hold(false);
  };

  depart(root: HTMLElement, owner: string) {
    if (this.lens || !allowed()) return;
    const source = root.querySelector<SVGSVGElement>(homeDrop);
    const box = bounds(source);
    if (!source || !box) return;
    this.homeTop = root.getBoundingClientRect().top;
    this.owner = owner;
    this.verified = null;
    this.pose = { ...box, volume: 0, icon: 0 };
    this.smallDrops = Array.from(root.querySelectorAll(sideDrops), el => getComputedStyle(el).transform);
    this.begin("wait");
    this.lens!.takeDrop(source);
    this.lens!.paint(this.pose);
    this.hold(true);
    this.dim(root);
    // Finite, local lift only. No guessed destination while auth is pending.
    const lift = Math.min(box.size * .15, (box.y - box.size * .74) / 2);
    const from = this.pose;
    this.lens!.move(195, t => {
      const f = 1 - (1 - t) ** 2;
      return { ...from, y: box.y - lift * f, size: box.size * (1 + .42 * f) };
    });
  }

  private dim(root: HTMLElement) {
    const elapsed = performance.now() - this.started;
    for (const node of root.querySelectorAll(peers)) {
      this.animate(node, [{ opacity: 1 }, { opacity: .27 }], 195, -elapsed);
    }
    root.querySelectorAll(sideDrops).forEach((el, i) => {
      const transform = this.smallDrops[i];
      this.animate(el, [{ transform, opacity: 1 }, { transform, opacity: 0 }], 123, -elapsed);
    });
    const glass = root.querySelector('[data-product="daily_reflection"]');
    if (glass) this.animate(glass, [{ transform: "translateY(0)" }, { transform: "translateY(1px)" }], 80, -elapsed);
  }

  // Called in layout effects, after the outgoing page unmounts and again
  // after the final first-read boundary releases the real, measurable route.
  route(path: string, pending: boolean) {
    if (path !== today && path !== "/") {
      this.clear();
      return;
    }
    if (!this.lens || this.playing) return;
    if (path === today && !this.returning) {
      const surface = document.querySelector<HTMLElement>("[data-entry-pending] main");
      if (surface && !surface.hasAttribute("data-lifting")) {
        surface.dataset.lifting = "";
        // The public surface is fixed. Keep the tapped card aligned even
        // when Next restores scroll on a short viewport.
        surface.style.setProperty("--home-top", this.homeTop + "px");
        this.animations = this.animations.filter(a => {
          const target = (a.effect as KeyframeEffect).target;
          if (target?.isConnected) return true;
          a.cancel();
          return false;
        });
        this.dim(surface);
      }
      if (pending || document.querySelector('[data-reflection-auth="checking"]')) return;
      this.land();
    }
  }

  identify(owner: string | null) {
    this.verified = owner;
    if (!owner || owner !== this.owner) this.clear();
  }

  private land() {
    const target = document.querySelector<HTMLElement>(mic);
    const stage = target?.closest<HTMLElement>('[data-reflection-surface="j-today"]');
    const box = bounds(target);
    this.preview = document.querySelector<HTMLElement>("[data-lifting]") ?? undefined;
    if (!this.owner || this.owner !== this.verified || !target || !stage || !box || !allowed()) {
      this.clear();
      return;
    }
    const elapsed = performance.now() - this.started;
    const duration = Math.max(elapsed > 300 ? 180 : 228, (innerWidth < 720 ? 374 : 418) - elapsed);
    this.pose = this.lens!.freeze() ?? this.pose;
    this.lens!.takeGlass(target);
    this.lens!.paint(this.pose);
    document.documentElement.dataset.dewFlight = "in";
    const wait = this.preview;
    if (wait) {
      this.animate(wait, [{ opacity: 1 }, { opacity: 0 }], duration * .43).onfinish = this.release;
      for (const text of wait.querySelectorAll("h2, p")) this.animate(text, [{opacity: 1}, {opacity: 0}], duration * .23);
    }
    const fade = this.animate(stage, [{ opacity: 0 }, { opacity: 1 }], duration * .66);
    let content: Animation | undefined;
    for (const group of stage.children) {
      content = this.animate(group, [{ opacity: 0 }, { opacity: 1 }], duration * .56, duration * .26);
    }
    this.access.hold(0, stage);
    this.access.hold(1, target.closest("button"));
    this.travel(target, box, duration);
    // Read the WAAPI clocks only. The symbol is painted by the travelling
    // lens, later than the text underneath it. Neither requires a layout read.
    const update = () => {
      const alpha = (fade.effect?.getComputedTiming().progress ?? 0) *
        (content?.effect?.getComputedTiming().progress ?? 0);
      if (this.access.reveal(alpha, this.lens?.iconOpacity() ?? 0)) {
        this.accessFrame = requestAnimationFrame(update);
      }
    };
    this.accessFrame = requestAnimationFrame(update);
  }

  private travel(target: Element, box: Orb, duration: number) {
    this.playing = true;
    const from = this.lens!.freeze() ?? this.pose;
    const narrow = innerWidth < 720;
    // freeze() can sample this path after back() has changed direction.
    // Read the same optical pose that was sent to the compositor.
    const returning = this.returning;
    this.lens!.move(duration, t => glassPath(from, box, returning, narrow, t), () => {
      // A late font or history scroll may have moved the anchor.
      const live = bounds(target);
      if (live && duration > 100 && Math.hypot(box.x - live.x, box.y - live.y, box.size - live.size) > .5) {
        this.travel(target, live, 85);
      } else {
        this.stop();
      }
    });
  }

  private back = () => {
    if (location.pathname !== "/" && location.pathname !== today) return;
    if (!this.owner || this.returning || !allowed()) return;
    this.releaseAccess();
    if (this.lens && !this.playing) {
      // No Today surface has been shown. Undo only the local lift and dim.
      const surface = document.querySelector("[data-lifting]") ?? document;
      const peer = surface.querySelector(peers);
      const small = surface.querySelector(sideDrops);
      const glass = surface.querySelector('[data-product="daily_reflection"]');
      this.cancelled = {
        peer: peer ? getComputedStyle(peer).opacity : "1",
        small: small ? getComputedStyle(small).opacity : "1",
        press: glass ? getComputedStyle(glass).transform : "none",
        gridTop: glass?.closest("section")?.getBoundingClientRect().top
      };
      this.begin("cancel");
      this.release();
      return;
    }
    const stage = document.querySelector<HTMLElement>(mic);
    if (this.lens) {
      // The incoming home paints its warm background over the same optical
      // background as Today. Do not retain any private page content.
      const shell = stage?.closest('[data-reflection-surface="j-today"]');
      const backgroundImage = shell && getComputedStyle(shell).backgroundImage;
      this.begin("reverse");
      if (backgroundImage) this.animate(document.body, [{ backgroundImage }, { backgroundImage }], 250);
      this.release();
      return;
    }
    const box = bounds(stage?.querySelector("[data-glass-disc]"));
    if (!stage || !box || this.owner !== this.verified || stage.closest("[inert]")) return;
    this.pose = { ...box, icon: 1, volume: 1 };
    const lens = this.begin("home");
    lens.takeGlass(stage);
    lens.paint(this.pose);
    const from = this.pose;
    lens.move(105, t => ({ ...from, icon: from.icon * (1 - t) ** 2, size: from.size * (1 - .075 * t) }));
    this.release();
  };

  homeReady(root: HTMLElement, accountId: string) {
    if (!this.returning || !this.lens || this.playing) return;
    this.cancelled?.placeholder?.cancel();
    const source = root.querySelector<SVGSVGElement>(homeDrop);
    const box = bounds(source);
    if (this.owner !== accountId || !source || !box || !allowed()) {
      this.clear();
      return;
    }
    let offset = 0;
    const grid = source.closest("section");
    if (this.cancelled) {
      // Measure the resting anchor, without the last pixel of the press.
      const card = source.closest("a")!;
      const transform = getComputedStyle(card).transform;
      if (transform && transform !== "none") box.y -= new DOMMatrixReadOnly(transform).m42;
      if (grid && this.cancelled.gridTop != null) offset = this.cancelled.gridTop - grid.getBoundingClientRect().top;
    }
    if (!this.smallDrops.length || this.pose.volume > .98) this.lens.takeDrop(source);
    this.lens.paint(this.pose);
    const elapsed = performance.now() - this.started;
    const duration = this.cancelled ? Math.max(65, 195 - elapsed) : Math.max(140, (innerWidth < 720 ? 307 : 340) - elapsed);
    if (grid && Math.abs(offset) > 1) {
      // The first recent shortcut adds a row on phones. Return the drop
      // locally, then compose the same measured translation on both layers.
      const from = this.lens.freeze() ?? this.pose;
      this.pose = { ...from, y: from.y - offset };
      const shift = [{ translate: `0 ${offset}px` }, { translate: "none" }];
      this.animate(grid, shift, 195);
      this.animate(this.lens.element, shift, 195);
      const shortcut = root.querySelector("[data-continue]");
      if (shortcut) this.animate(shortcut, [
        { opacity: 0, translate: `0 ${offset * .35}px` }, { opacity: 1, translate: "none" }
      ], 195);
    }
    this.travel(source, box, Math.abs(offset) > 1 ? 195 : duration);
  }

  revealHome(root: HTMLElement) {
    if (!this.returning || !this.lens) return;
    if (this.cancelled) {
      const cancel = this.cancelled;
      const { peer, small, press, gridTop } = cancel;
      const elapsed = performance.now() - this.started;
      const surface = root.querySelector<HTMLElement>("main");
      const keepGridPosition = () => {
        if (this.cancelled !== cancel || this.playing || gridTop == null || !root.isConnected) return;
        const grid = root.querySelector("[data-product]")?.closest("section");
        if (!grid) return;
        const offset = gridTop - grid.getBoundingClientRect().top;
        if (Math.abs(offset) > 1) {
          cancel.placeholder = this.animate(grid, [{ translate: `0 ${offset}px` }], 0);
        }
      };
      if (surface) {
        surface.dataset.lifting = "";
        surface.style.setProperty("--home-top", this.homeTop + "px");
        // Do not let an empty shortcut placeholder displace the cards
        // before we know whether the signed-in home has a shortcut.
        keepGridPosition();
        // While home re-authenticates, only use the public card geometry.
        const box = bounds(surface.querySelector('[data-dew="large"]'));
        const from = this.pose;
        if (box) this.lens.move(195, t => glassPath(from, box, true, innerWidth < 720, t));
      } else {
        // The real home resolves its shortcut in a layout effect. Keep the
        // grid aligned through that commit, before scroll/focus restoration.
        queueMicrotask(keepGridPosition);
      }
      for (const node of root.querySelectorAll(peers)) {
        this.animate(node, [{ opacity: peer }, { opacity: 1 }], 180, -elapsed);
      }
      for (const node of root.querySelectorAll(sideDrops)) {
        this.animate(node, [{ opacity: small }, { opacity: 1 }], 145, -elapsed);
      }
      const glass = root.querySelector('[data-product="daily_reflection"]');
      if (glass) this.animate(glass, [{ transform: press }, { transform: "none" }], 100, -elapsed);
      return;
    }
    const elapsed = Math.max(0, performance.now() - this.started - 12);
    this.animate(root, [{ opacity: .1 }, { opacity: 1 }], 250, -elapsed);
    const narrow = innerWidth < 720;
    if (narrow) {
      // The return arc passes the first character on two-column phones.
      for (const text of root.querySelectorAll('[data-product="daily_reflection"] :is(h2,p)')) {
        this.animate(text, [{ opacity: 0 }, { opacity: 1 }], 130, 94 - elapsed);
      }
    }
    for (const other of root.querySelectorAll(sideDrops)) {
      const near = narrow && other.getAttribute("data-dew") === "small";
      this.animate(other, [{ opacity: 0 }, { opacity: 1 }], near ? 68 : 85, (near ? 225 : 193) - elapsed);
    }
  }

  listen() {
    const pop = () => { if (location.pathname === "/") this.back(); };
    const click = (e: MouseEvent) => {
      if (location.pathname === today && e.target instanceof Element && e.target.closest('a[href="/"]')
        && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && e.button === 0 && !e.defaultPrevented) this.back();
    };
    window.addEventListener("popstate", pop, true);
    document.addEventListener("click", click, true);
    return () => {
      window.removeEventListener("popstate", pop, true);
      document.removeEventListener("click", click, true);
      this.clear();
    };
  }

  private releaseAccess() {
    cancelAnimationFrame(this.accessFrame);
    this.access.clear();
  }

  stop = () => {
    this.releaseAccess();
    this.release();
    clearTimeout(this.timeout);
    this.abort?.abort();
    this.animations.forEach(item => item.cancel());
    this.animations = [];
    this.lens?.cancel();
    this.lens?.element.remove();
    this.lens = undefined;
    this.smallDrops = [];
    this.cancelled = undefined;
    this.playing = false;
    if (this.returning) this.owner = null;
    this.returning = false;
    delete document.documentElement.dataset.dewFlight;
  };

  clear = () => {
    if (this.lens) this.stop();
    this.verified = this.owner = null;
  };
}
