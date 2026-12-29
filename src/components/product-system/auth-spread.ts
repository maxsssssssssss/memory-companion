import { EntryAccess } from "./entry-access";
import { productIds, type ProductId } from "./product-catalog";
import surface from "./space-entry-surface.module.css";
import entry from "./product-system.module.css";

// One clock, four different paths. Offsets are fractions of the interval
// before the last contact shadow settles. The grid determines every endpoint.
const objects = {
  date_companion:    { layer: "letter",  start: .105, end: .83, arc: 42, pace: 3.5 },
  daily_reflection:  { layer: "glass",   start: .16,  end: .90, arc: 24, pace: 3.1 },
  office_review:     { layer: "archive", start: .19,  end: .91, arc: 12, pace: 3.6 },
  learning_organizer: { layer: "book",    start: .13,  end: 1,   arc: 29, pace: 2.9 }
};

function measure(hold: HTMLElement, home: HTMLElement, id: ProductId) {
  const { layer } = objects[id];
  const from = hold.querySelector<HTMLElement>(`[data-auth-layer="${layer}"]`);
  const card = home.querySelector<HTMLElement>(`[data-product="${id}"]`);
  if (!from || !card) return;
  const box = from.getBoundingClientRect();
  const to = card.getBoundingClientRect();
  const css = getComputedStyle(from);
  const width = parseFloat(css.width);
  const height = parseFloat(css.height);
  if (!(width && height && to.width && to.height)) return;
  const matrix = new DOMMatrix(css.transform);
  // The public objects rotate around the top left. Recover that pivot
  // from the rotated bounding box, including any interrupted entry slide.
  return {
    id, from, card, to, fold: window.innerHeight + 32, z: css.zIndex, angle: Math.atan2(matrix.b, matrix.a),
    tx: matrix.e, ty: matrix.f,
    x: box.left - Math.min(0, height * matrix.c) - to.left,
    y: box.top - Math.min(0, width * matrix.b) - to.top,
    sx: width / to.width, sy: height / to.height
  };
}

type Pose = NonNullable<ReturnType<typeof measure>>;

function path(pose: Pose, rows: boolean, corner = false) {
  const { id, x, y, sx, sy, angle, tx, ty } = pose;
  const { arc, pace } = objects[id];
  const lower = id === "office_review" || id === "learning_organizer";
  // Sample the trajectory once. The compositor owns interpolation. In two
  // columns separate the lower row vertically before it sweeps to the left.
  const frames: Keyframe[] = [];
  for (let i = 0; i <= 32; i++) {
    const t = i / 32 * (corner ? .36 : 1);
    const p = 1 - (1 - t) ** pace * (1 + (pace - 1) * t);
    const bow = 4 * p * (1 - p);
    const dx = x * (1 - p + (rows && id === "office_review" ? .135 * bow : 0));
    // Do not sling a card down the entire document on a one-column page.
    // Once below the fold, the remaining distance resolves out of view.
    const below = Math.max(0, pose.to.top - pose.fold);
    const dy = (y + below) * (1 - p) - below * (1 - p ** 5)
      + bow * (rows ? (lower ? 38 : -7) : -arc);
    const turn = angle * (1 - p) ** 1.35;
    if (corner) {
      frames.push({
        transform: `translate(${dx - x + tx}px, ${dy - y + ty}px) rotate(${turn}rad) scale(${1 - i / 32})`
      });
      continue;
    }
    frames.push({
      transform: `translate(${dx}px, ${dy}px) rotate(${turn}rad) scale(${1 + (sx - 1) * (1 - p)}, ${1 + (sy - 1) * (1 - p)})`
    });
  }
  return frames;
}

const ease = "cubic-bezier(.22,.8,.26,1)";
const uncover = .095;

// A fresh D3D shader cache can stall the first raster for hundreds of ms.
// During the reveal only, advance all tracks with the frames we actually get.
// A small positive rate keeps them composited (pausing forces re-rasterization)
// without letting the compositor race ahead of the next frame on a cold start.
function paceReveal(tracks: Animation[], duration: number, signal: AbortSignal, backs: HTMLElement[]) {
  let previous: number | undefined;
  let elapsed = 0;
  // The letter is already exposed. The other three real links are still
  // covered by their source bundle. Split their first raster across frames
  // without delaying any travel, even if we only get one or two frames.
  for (const card of backs) card.style.visibility = "hidden";
  const reveal = () => backs.shift()?.style.removeProperty("visibility");
  for (const track of tracks) track.playbackRate = .01;
  function advance(now: number) {
    if (signal.aborted) return;
    if (previous !== undefined) elapsed += Math.min(24, now - previous);
    previous = now;
    if (elapsed > 0 && backs.length) reveal();
    if (elapsed >= duration * uncover) while (backs.length) reveal();
    const release = elapsed >= duration * .25;
    for (const track of tracks) {
      if (track.playState === "idle" || track.playState === "finished") continue;
      track.currentTime = elapsed;
      if (release) track.playbackRate = 1;
    }
    if (!release) frame = requestAnimationFrame(advance);
  }
  let frame = requestAnimationFrame(advance);
  signal.addEventListener("abort", () => {
    cancelAnimationFrame(frame);
    while (backs.length) reveal();
  }, { once: true });
}

export function spreadFromAuth(home: HTMLElement, done: () => void) {
  const hold = document.querySelector<HTMLElement>("[data-auth-hold]");
  const paper = hold?.querySelector<HTMLElement>("[data-auth-layer=paper]");
  const header = home.querySelector("header");
  const heading = home.querySelector("h1");
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  const focus = () => {
    if (!heading || document.activeElement !== document.body) return;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    heading.addEventListener("blur", () => heading.removeAttribute("tabindex"), { once: true });
  };
  if (!hold || !paper || !header || !heading || !reduced || reduced.matches || document.hidden ||
      !home.animate || typeof DOMMatrix === "undefined") {
    done();
    focus();
    return;
  }

  focus();
  const initialScroll = window.scrollY;
  const poses = productIds.map(id => measure(hold, home, id)).filter((item): item is Pose => !!item);
  if (poses.length !== productIds.length) { done(); return; }
  const rows = poses[2].to.top > poses[0].to.top + 1;
  const compact = home.clientWidth < 700;
  const duration = compact ? 395 : 510;
  const height = paper.getBoundingClientRect().height;
  const offset = (hold.querySelector("header")?.getBoundingClientRect().top ?? 0) - header.getBoundingClientRect().top;
  const intro = heading.parentElement!;
  const account = header.lastElementChild;
  const access = new EntryAccess();
  const animations: Animation[] = [];
  const controller = new AbortController();
  const { signal } = controller;
  const root = document.documentElement;

  function play(node: Element | null, keys: Keyframe[], start: number, end: number, easing = ease) {
    if (!node) return;
    const animation = node.animate(keys, {
      fill: "both", duration: (end - start) * duration, delay: start * duration, easing
    });
    animation.addEventListener("cancel", settle, { signal });
    animations.push(animation);
    return animation;
  }

  function clear() {
    controller.abort();
    animations.forEach(animation => animation.cancel());
    access.clear();
    for (const { card } of poses) {
      card.style.removeProperty("transform-origin");
      card.style.removeProperty("z-index");
    }
    delete home.dataset.spreading;
    delete root.dataset.authFlight;
  }
  function settle() {
    if (signal.aborted) return;
    clear();
    hold?.setAttribute("hidden", "");
    done();
  }

  root.dataset.authFlight = "spread";
  home.dataset.spreading = "";
  hold.dataset.release = "";
  access.hold(0, account, intro.querySelector("[data-continue]"));
  access.hold(1, ...poses.map(pose => pose.card));
  try {
    // The opaque leading edge still occludes the cards as they separate.
    // Only the back of the unprinted sheet softens into the desk.
    play(paper, [
      { transform: "translateY(0) scaleY(1)", opacity: 1 },
      { transform: `translateY(${height * .54}px) scaleY(.72)`, opacity: 1, offset: .62 },
      { transform: `translateY(${height * .96}px) scaleY(.28)`, opacity: 0 }
    ], 0, .52, "cubic-bezier(.37,.09,.4,1)");
    const bundle = hold.querySelector("[data-auth-bundle]");
    play(bundle, [{ opacity: 1 }, { opacity: 0 }], uncover, .14, "ease-in-out");
    if (offset) play(header, [{ transform: `translateY(${offset}px)` }, { transform: "none" }], 0, .55);
    play(account, [{ opacity: 0 }, { opacity: 1 }], .54, .80);
    const title = play(intro, [
      { opacity: 0, transform: "translateY(4px)" }, { opacity: 1, transform: "none" }
    ], rows ? .51 : .56, .80)!;
    title.addEventListener("finish", () => access.reveal(1, 0), { signal });

    for (const pose of poses) {
      const { id, card, z, to, sx, sy } = pose;
      const { start, end } = objects[id];
      card.style.transformOrigin = "0 0";
      card.style.zIndex = z;
      const travel = play(card, path(pose, rows), start, end, "linear")!;
      if (id === "learning_organizer") {
        travel.addEventListener("finish", settle, { signal });
        play(card.querySelector("." + surface.joint), [
          { transform: "translateX(4px)" }, { transform: "none" }
        ], start, end);
      } else if (id === "office_review") {
        // Release the four links once the inner pair has settled. The
        // binding can finish softly under an already intentional new press.
        travel.addEventListener("finish", () => access.reveal(1, 1), { signal });
        for (const [part, y] of [["rear", 4], ["front", 2]] as const) {
          play(card.querySelector(`[data-file-${part}]`), [
            { transform: `translateY(${y}px)` }, { transform: "none" }
          ], start + .09, end, "cubic-bezier(.28,.45,.22,1)");
        }
        play(card.querySelector("." + surface.indexTab), [
          { transform: `scale(.95,${Math.min(1.6, sx / sy)})`, transformOrigin: "0 0" },
          { transform: "none", transformOrigin: "0 0" }
        ], start, .74);
      } else if (id === "daily_reflection") {
        for (const drop of card.querySelectorAll("[data-dew]")) {
          if (drop.getAttribute("data-dew") === "medium") {
            play(drop, [{ opacity: 0 }, { opacity: 1 }], .31, .65);
          } else {
            const large = drop.getAttribute("data-dew") === "large";
            const dx = to.width * (large ? -.063 : -.04);
            const dy = large ? 0 : .064 * to.height - .096 * to.width;
            play(drop, [
              { transform: `translate(${dx}px,${dy}px) scaleY(${sx / sy})` }, { transform: "none" }
            ], start, end, "cubic-bezier(.28,.6,.28,1)");
          }
        }
      } else {
        // The folded left corner relaxes before the taped right corner
        // becomes visible behind the glass. Only the curl moves, not a
        // second copy of the sheet.
        const flat = start + (end - start) * .36;
        const cut = (edge: number) => `polygon(-40px ${edge + 40}px, ${edge + 40}px -40px,
          120% -40px, 120% 120%, -40px 120%)`;
        play(pose.from, path(pose, rows, true), start, flat, "linear");
        play(card.firstElementChild, [
          { clipPath: cut(to.width * .175) }, { clipPath: cut(0), offset: .79 }, { clipPath: cut(-80) }
        ], start, flat + .07, "linear");
        play(card.querySelector("." + surface.tape), [{ opacity: 0 }, { opacity: 1 }], .26, .59);
        for (const part of card.querySelectorAll(`.${surface.curl}, .${surface.curlShadow}`)) {
          play(part, [
            { transform: "translateY(2px) rotate(2deg)" }, {}
          ], start, .73);
        }
      }
      const textStart = Math.max(start + (end - start) * .56,
        rows && to.top > poses[0].to.top ? .62 : .51);
      for (const part of card.querySelectorAll(`.${entry.entryCopy}, .${entry.entryArrow}, small`)) {
        play(part, [{ opacity: 0, translate: "0 4px" }, { opacity: 1, translate: "0 0" }], textStart, textStart + .25);
      }
    }

    const backs = bundle ? poses.filter(p => p.id !== "date_companion")
      .sort((a, b) => objects[a.id].start - objects[b.id].start).map(p => p.card) : [];
    paceReveal(animations, duration, signal, backs);
    window.addEventListener("resize", settle, { signal });
    window.visualViewport?.addEventListener("resize", settle, { signal });
    window.addEventListener("pagehide", settle, { signal });
    // The route's own scroll restoration can post a deferred scroll event
    // after measurement, even though the measured position hasn't changed.
    window.addEventListener("scroll", () => {
      if (Math.abs(window.scrollY - initialScroll) > .5) settle();
    }, { signal, passive: true });
    window.addEventListener("popstate", settle, { signal });
    document.addEventListener("visibilitychange", settle, { signal });
    reduced.addEventListener("change", settle, { signal });
    home.addEventListener("keydown", event => {
      if (event.key === "Tab" || event.key === "Escape") settle();
    }, { signal });
    home.addEventListener("pointerdown", event => {
      if (event.target instanceof Element && event.target.closest("a,button")) settle();
    }, { signal });
  } catch {
    // Animation support is optional. Navigation already succeeded.
    settle();
  }
  return clear;
}
