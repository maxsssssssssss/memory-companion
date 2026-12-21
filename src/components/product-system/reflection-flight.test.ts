import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ReflectionFlight } from "./reflection-flight";

const animations: { node: Element; frames: Keyframe[]; updatePlaybackRate: ReturnType<typeof vi.fn> }[] = [];
let flight: ReflectionFlight;
let dispose: () => void;

function home() {
  const main = document.createElement("main");
  main.innerHTML = `
    <header></header>
    <section><a data-product="date_companion"></a>
    <a data-product="daily_reflection">
      <svg data-dew="large"><path /></svg><svg data-dew="small"></svg>
      <h2>日常复盘</h2><p>理清今天的思绪</p>
    </a></section>`;
  document.body.appendChild(main);
  return main;
}

function back() {
  window.dispatchEvent(new PopStateEvent("popstate"));
}

beforeEach(() => {
  vi.stubGlobal("innerWidth", 390);
  vi.stubGlobal("matchMedia", () => Object.assign(new EventTarget(), { matches: false }));
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(120, 180, 30, 30));
  Object.defineProperty(Element.prototype, "animate", {
    configurable: true,
    value(this: Element, frames: Keyframe[]) {
      const track = {
        node: this, frames, cancel: vi.fn(), updatePlaybackRate: vi.fn(),
        effect: { target: this, getComputedTiming: () => ({ progress: .5 }) }
      };
      animations.push(track);
      return track;
    }
  });
  flight = new ReflectionFlight(vi.fn());
  dispose = flight.listen();
});

afterEach(() => {
  dispose();
  document.body.replaceChildren();
  animations.length = 0;
  Reflect.deleteProperty(Element.prototype, "animate");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("interrupted reflection entry", () => {
  it("restores only dimmed layers across the public wait and authenticated home", () => {
    const start = home();
    flight.depart(start, "a");
    start.querySelector("header")!.style.opacity = ".44";
    back();
    start.remove();
    expect(document.documentElement.dataset.dewFlight).toBe("cancel");
    expect(animations.some(a => a.node === document.body)).toBe(false);
    for (const root of [home(), home()]) {
      flight.revealHome(root);
      const restored = animations.filter(a => root.contains(a.node));
      expect(restored.some(a => a.node === root || a.node.matches("h2,p"))).toBe(false);
      const peer = restored.find(a => a.node.matches('[data-product="date_companion"]'));
      expect(peer?.frames).toEqual([{ opacity: "0.44" }, { opacity: 1 }]);
      root.remove();
    }
    flight.route("/reflection", false);
    expect(document.documentElement.dataset.dewFlight).toBe("cancel");
    flight.identify("another");
    expect(document.documentElement).not.toHaveAttribute("data-dew-flight");
    expect(document.querySelector('[aria-hidden="true"]')).toBeNull();
  });

  it("keeps the glass and cards together when the first shortcut adds a row", async () => {
    const start = home();
    flight.depart(start, "a");
    back();
    start.remove();
    const next = home();
    const grid = next.querySelector("section")!;
    vi.spyOn(grid, "getBoundingClientRect").mockReturnValue(new DOMRect(120, 230, 30, 30));
    flight.revealHome(next);
    await Promise.resolve();
    const held = animations.find(a => a.node === grid && a.frames[0].translate === "0 -50px");
    expect(held).toBeDefined();
    flight.homeReady(next, "a");
    const shifts = animations.filter(a => a.frames.length === 2 && a.frames[0].translate === "0 -50px");
    expect(shifts.map(a => a.node)).toEqual([grid, document.querySelector('[aria-hidden="true"]')]);
    expect(shifts[0].frames).toEqual(shifts[1].frames);
  });

  it("turns the running optical tracks together when growth has started", () => {
    const start = home();
    flight.depart(start, "a");
    start.remove();
    document.body.insertAdjacentHTML("beforeend", `
      <main data-reflection-surface="j-today">
        <span data-record-glass="idle"><span data-glass-disc>
          <span data-glass-pointer-light><span></span></span><span data-glass-symbol></span>
        </span></span>
      </main>`);
    flight.identify("a");
    flight.route("/reflection", false);
    expect(document.documentElement.dataset.dewFlight).toBe("in");
    const active = animations.slice(-5);
    back();
    expect(document.documentElement.dataset.dewFlight).toBe("reverse");
    for (const track of active) expect(track.updatePlaybackRate).toHaveBeenCalledWith(expect.any(Number));
    expect(active.every(track => track.updatePlaybackRate.mock.calls[0][0] < 0)).toBe(true);

    // The mocked timeline is halfway through growth at the interruption.
    flight.homeReady(home(), "a");
    const returning = animations.slice(-5);
    expect(active[1].frames[20].opacity).toBeLessThan(1);
    for (const i of [1, 2, 3, 4]) {
      expect(returning[i].frames[0]).toEqual(active[i].frames[20]);
    }
  });
});
