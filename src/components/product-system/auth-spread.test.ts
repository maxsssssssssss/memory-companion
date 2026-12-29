import { afterEach, describe, expect, it, vi } from "vitest";
import { spreadFromAuth } from "./auth-spread";
import { productIds } from "./product-catalog";

function setup() {
  const preference = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal("matchMedia", () => preference);
  vi.stubGlobal("DOMMatrix", class {
    a = 1; b = 0; c = 0; d = 1; e = 0; f = 0;
  });
  const jobs: Array<EventTarget & { cancel: ReturnType<typeof vi.fn>; currentTime: number; playbackRate: number }> = [];
  const timings = new Map<Element, KeyframeAnimationOptions>();
  const animate = vi.fn(function (this: Element, _frames: Keyframe[], options: KeyframeAnimationOptions) {
    timings.set(this, options);
    const job = Object.assign(new EventTarget(), { cancel: vi.fn(), currentTime: 0, playbackRate: 1 });
    jobs.push(job);
    return job;
  });
  Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, value: animate });
  document.body.innerHTML = `
    <div inert data-auth-hold><header></header><div data-auth-bundle></div>
      ${["letter", "glass", "archive", "book", "paper"].map(name =>
        `<div data-auth-layer="${name}" style="width:120px;height:150px;z-index:2"></div>`
      ).join("")}
    </div>
    <main><header><a></a><button></button></header><section><h1>选择一个空间</h1><a data-continue></a></section>
      ${productIds.map(id => `<a data-product="${id}"><div></div></a>`).join("")}
    </main>`;
  const home = document.querySelector("main")!;
  for (const card of home.querySelectorAll("[data-product]")) {
    vi.spyOn(card, "getBoundingClientRect").mockReturnValue(new DOMRect(200, 220, 260, 300));
  }
  const done = vi.fn();
  return { home, done, preference, jobs, animate, timings };
}

afterEach(() => {
  document.body.replaceChildren();
  Reflect.deleteProperty(HTMLElement.prototype, "animate");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("auth to real space links", () => {
  it.each(["resize", "popstate", "pagehide", "reduce", "cancel", "tab"])("settles once on %s and ignores stale completions", event => {
    const { home, done, preference, jobs } = setup();
    const dispose = spreadFromAuth(home, done);
    expect(home.querySelectorAll("[data-product][inert]")).toHaveLength(4);
    expect(document.activeElement).toBe(home.querySelector("h1"));
    if (event === "reduce") preference.dispatchEvent(new Event("change"));
    else if (event === "cancel") jobs[0].dispatchEvent(new Event("cancel"));
    else if (event === "tab") home.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab" }));
    else window.dispatchEvent(new Event(event));
    expect(done).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[data-auth-flight], main [inert], [data-spreading]")).toBeNull();
    expect(Array.from(home.querySelectorAll<HTMLElement>("[data-product]")).every(card => !card.style.visibility)).toBe(true);
    for (const job of jobs) {
      expect(job.cancel).toHaveBeenCalledOnce();
      job.dispatchEvent(new Event("finish"));
    }
    expect(done).toHaveBeenCalledTimes(1);
    dispose?.();
  });

  it.each([[1440, 9], [390, 7]])("keeps all tracks together across a cold raster gap at %i px", (width, count) => {
    const { home, jobs } = setup();
    Object.defineProperty(home, "clientWidth", { value: width });
    const raf = vi.spyOn(window, "requestAnimationFrame").mockReturnValue(1);
    const dispose = spreadFromAuth(home, vi.fn());
    const sample = (time: number) => raf.mock.calls.at(-1)![0](time);
    sample(10);
    sample(26);
    sample(346);
    expect(jobs.every(job => job.currentTime === 40)).toBe(true);
    for (let i = 3; i < count; i++) {
      expect(jobs.every(job => job.playbackRate < 1)).toBe(true);
      sample(346 + 16 * (i - 2));
    }
    expect(jobs.every(job => job.playbackRate === 1)).toBe(true);
    expect(raf).toHaveBeenCalledTimes(count);
    dispose?.();
    sample(500);
    expect(raf).toHaveBeenCalledTimes(count);
  });

  it.each([1440, 390])("keeps the letter painted and prepares the other links before uncovering them at %i px", width => {
    const { home, timings } = setup();
    Object.defineProperty(home, "clientWidth", { value: width });
    const raf = vi.spyOn(window, "requestAnimationFrame").mockReturnValue(1);
    const dispose = spreadFromAuth(home, vi.fn());
    const visible = () => productIds.filter(id => !home.querySelector<HTMLElement>(`[data-product="${id}"]`)!.style.visibility);
    const sample = (time: number) => raf.mock.calls.at(-1)![0](time);
    const bundle = document.querySelector("[data-auth-bundle]")!;
    const fade = timings.get(bundle)!.delay!;
    expect(visible()).toEqual(["date_companion"]);
    sample(0);
    sample(16);
    expect(visible()).toEqual(["date_companion", "learning_organizer"]);
    sample(32);
    expect(visible()).toHaveLength(3);
    expect(fade).toBeGreaterThan(32);
    sample(350);
    expect(visible()).toEqual(productIds);
    dispose?.();
  });

  it("ignores the route's queued scroll notification, then yields to a fresh scroll", () => {
    const { home, done } = setup();
    const dispose = spreadFromAuth(home, done);
    window.dispatchEvent(new Event("scroll"));
    expect(done).not.toHaveBeenCalled();
    vi.stubGlobal("scrollY", 18);
    window.dispatchEvent(new Event("scroll"));
    expect(done).toHaveBeenCalledOnce();
    dispose?.();
  });

  it("skips motion when already reduced", () => {
    const { home, done, preference, animate } = setup();
    preference.matches = true;
    spreadFromAuth(home, done);
    expect(animate).not.toHaveBeenCalled();
    expect(done).toHaveBeenCalledOnce();
    expect(document.querySelector("main [inert]")).toBeNull();
  });

  it("does not reveal or act on an unmounted identity", () => {
    const { home, done, jobs } = setup();
    const dispose = spreadFromAuth(home, done);
    dispose?.();
    window.dispatchEvent(new Event("resize"));
    jobs.forEach(job => job.dispatchEvent(new Event("finish")));
    expect(document.documentElement).not.toHaveAttribute("data-auth-flight");
    expect(done).not.toHaveBeenCalled();
  });
});
