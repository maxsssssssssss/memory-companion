import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { letterCorner, letterFold } from "./letter-fold";
import { closeLetter, letterLight, openLetter, restingLetter, touchLetter } from "./letter-path";
import { bookHome, LetterTurn } from "./letter-turn";

describe("letter geometry", () => {
  it("keeps both tangencies and a shared lip at rest, hover and full extension", () => {
    expect(letterFold(0).lip).toBe("M0 0C25 1 12 50 22 62S76 57 80 80");
    for (const lift of [0, 6, 14, 22, 43, 55]) {
      const { turn, lip, shade } = letterFold(lift, .4);
      expect(lip.startsWith(`M${-lift} 0`)).toBe(true);
      expect(lip.endsWith(`80 ${80 + lift}`)).toBe(true);
      expect(turn.startsWith(lip)).toBe(true);
      expect(shade).toContain(`80 ${80 + lift}V`);
    }
  });

  it.each([true, false])("carries every fold and optical channel through a reversal (narrow %s)", narrow => {
    const wait = touchLetter({ ...restingLetter, lift: 7 }, .48);
    expect(openLetter(wait, 0, narrow)).toEqual(wait);
    const open = openLetter(wait, 1, narrow);
    expect(open.lift).toBe(narrow ? 43 : 55);
    for (const t of [.12, .31, .55, .8, 1]) {
      const pose = openLetter(wait, t, narrow);
      expect(closeLetter(pose, 0, null)).toEqual(pose);
      expect(letterLight(closeLetter(pose, 0, null))).toEqual(letterLight(pose));
      expect(closeLetter(pose, 1, null)).toEqual(restingLetter);
      expect(closeLetter(pose, 1, 1).lift).toBeCloseTo(13);
      expect(touchLetter(pose, 0)).toEqual(pose);
    }
  });

  it("keeps the crease legible until the journal edge takes over without changing its geometry", () => {
    const pose = { ...restingLetter, turn: .62, lift: 55 };
    const light = letterLight(pose);
    expect(light.leaf).toBeGreaterThan(.95);
    expect(light.reading).toBeLessThan(.06);
    expect(light.flat).toBeCloseTo(.869, 2);
    expect(light.shade * light.card).toBeGreaterThan(.16);
    const { el, corner } = home();
    try {
      corner.paint(pose.lift, light.flat, light.wash);
      expect(el.querySelector("[data-fold]")?.getAttribute("d")).toBe(letterFold(55, light.flat).turn);
      expect(Number(el.querySelector("[data-paper-tone]")?.getAttribute("opacity"))).toBeLessThan(.26);
    } finally {
      el.remove();
    }
    expect(letterLight({ ...pose, turn: 1 })).toMatchObject({ card: 0, wash: 1, reading: 1 });
  });

  it("never unveils the journal or loses the title during a wait or its cancellation", () => {
    const wait = touchLetter(restingLetter, 1);
    expect(wait.lift).toBe(22);
    for (const t of [0, .1, .5, .95, 1]) {
      expect(letterLight(closeLetter(wait, t, null))).toMatchObject({
        ground: 1, card: 1, ink: 1, reading: 0, leaf: 0, flat: 0
      });
    }
  });
});

function home() {
  const el = document.createElement("main");
  el.innerHTML = `<section><a data-product="date_companion"><span data-sheet></span>
    <svg><linearGradient/><path data-fold/><path data-lip/><path data-shade/><use data-paper-tone/></svg>
    <h2>约会陪伴</h2></a></section>`;
  document.body.append(el);
  const corner = letterCorner(el.querySelector("a")!);
  corner.paint(0);
  return { el, corner };
}

function journal() {
  const el = document.createElement("main");
  el.dataset.edition = "book-home";
  el.innerHTML = '<article data-home-history data-interaction-id="private">private note</article>';
  document.body.append(el);
  return el;
}

describe("letter navigation lifecycle", () => {
  let turn: LetterTurn;
  let dispose: () => void;
  const phase = () => document.documentElement.dataset.letterFlight;
  const click = { detail: 1, nativeEvent: new MouseEvent("click") } as React.MouseEvent<HTMLAnchorElement>;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("matchMedia", () => Object.assign(new EventTarget(), { matches: false }));
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(24, 120, 230, 290));
    turn = new LetterTurn(vi.fn());
    dispose = turn.listen();
  });
  afterEach(() => {
    dispose();
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("uses the clicked pose and returns locally even if the first read is late", () => {
    const source = home();
    source.corner.paint(6.4);
    turn.depart(source.el, click);
    source.el.remove();
    const preview = home();
    turn.attach(preview.el);
    expect(preview.corner.lift).toBe(6.4);
    vi.advanceTimersByTime(300);
    expect(preview.corner.lift).toBe(22);
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(phase()).toBe("cancel");
    expect(document.querySelector("[data-letter-backing]")).toBeNull();
    turn.route(bookHome!, false);
    expect(phase()).toBe("cancel");
    vi.advanceTimersByTime(260);
    expect(phase()).toBeUndefined();
    expect(preview.corner.lift).toBe(0);
  });

  it("restores the fold over a feathered, ink-free backing on a settled return", () => {
    const source = home();
    turn.depart(source.el, click);
    turn.identify(true);
    source.el.remove();
    const stage = journal();
    stage.querySelector("article")!.style.boxShadow = "0 2px 4px black";
    turn.route(bookHome!, false);
    vi.advanceTimersByTime(480);
    window.dispatchEvent(new PopStateEvent("popstate"));
    stage.remove();
    const target = home();
    turn.attach(target.el);
    const paper = document.querySelector<HTMLElement>("[data-letter-backing]")!;
    expect(phase()).toBe("home");
    expect(paper.childNodes).toHaveLength(0);
    expect(paper.style.maskImage).toContain("transparent");
    expect(paper.style.boxShadow).toBe("");
    expect(target.corner.lift).toBe(55);
    vi.advanceTimersByTime(370);
    expect(document.querySelector("[data-letter-backing]")).toBeNull();
    expect(phase()).toBeUndefined();
  });

  it("continues from the joint geometry and light after the route changes twice", () => {
    const source = home();
    turn.depart(source.el, click);
    turn.identify(true);
    const stage = journal();
    turn.route(bookHome!, false);
    vi.advanceTimersByTime(195);
    const before = source.corner.lift;
    const light = source.el.querySelector("a")!.style.getPropertyValue("--paper-flat");
    expect(before).toBeGreaterThan(22);
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(phase()).toBe("reverse");
    const backing = document.querySelector<HTMLElement>("[data-letter-backing]")!;
    expect(backing).toHaveAttribute("aria-hidden", "true");
    expect(backing.outerHTML).not.toContain("private");
    expect(backing.style.maskImage).toBe("");
    source.el.remove();
    stage.remove();
    const target = home();
    turn.attach(target.el);
    expect(target.corner.lift).toBe(before);
    expect(target.el.querySelector("a")!.style.getPropertyValue("--paper-flat")).toBe(light);
    vi.advanceTimersByTime(90);
    expect(target.corner.lift).toBeLessThan(before);
    turn.depart(target.el, click);
    expect(phase()).toBe("wait");
    expect(document.querySelector("[data-letter-backing]")).toBeNull();
  });

  it("drops the decoration immediately when the identity no longer matches or the page loses focus", () => {
    const { el } = home();
    turn.depart(el, click);
    turn.identify(false);
    expect(phase()).toBeUndefined();
    turn.depart(el, click);
    window.dispatchEvent(new Event("blur"));
    expect(el.querySelector("[data-turning]")).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});
