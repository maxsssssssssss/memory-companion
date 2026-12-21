import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { bindingLight, opening, openSpread, peek, waiting } from "./book-path";
import { BookTurn, libraryHome } from "./book-turn";

if (!libraryHome) throw new Error("Missing learning catalog route");
const route = libraryHome;

describe("bound volume", () => {
  it("runs one continuous stroke and hides its type before the edge faces us", () => {
    expect(opening(peek)).toEqual(waiting);
    for (let i = 160; i <= 1000; i++) {
      const t = i / 1000, { angle, scale } = opening(t), light = bindingLight(t, angle);
      expect(angle).toBeGreaterThanOrEqual(opening(t - .001).angle);
      expect(angle).toBeLessThanOrEqual(142);
      expect(scale).toBeGreaterThanOrEqual(.966);
      if (angle >= 86) {
        expect(light.print).toBe(0);
        expect(light.peers).toBe(0);
        expect(light.edge).toBe(1);
      }
      if (light.shelf > 0) expect(light.print).toBe(0);
      if (light.rest > 0) expect(light.shelf).toBeGreaterThanOrEqual(light.rest);
    }
    expect(bindingLight(1, 142)).toMatchObject({ volume: 0, wash: 0, shelf: 1, reach: 1, rest: 1 });
  });
  it("shows a spread and a spine immediately after a private shelf unmounts", () => {
    const pose = opening(openSpread);
    expect(pose.angle).toBeGreaterThan(115);
    expect(bindingLight(openSpread, pose.angle).volume).toBeGreaterThan(.65);
    expect(bindingLight(openSpread, pose.angle).paper).toBe(1);
  });
});

describe("learning shelf handoff", () => {
  let unlisten: () => void;
  let turn: BookTurn, root: HTMLElement, board: HTMLElement;
  const phase = () => document.documentElement.dataset.bookFlight;
  const click = { detail: 0, nativeEvent: new MouseEvent("click") } as React.MouseEvent<HTMLAnchorElement>;
  const media = Object.assign(new EventTarget(), { matches: false });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("matchMedia", () => media);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function(this: Element) {
      return this.hasAttribute("data-book-shelf") ? new DOMRect(20, 140, 610, 320) : new DOMRect(530, 310, 255, 320);
    });
    vi.spyOn(window, "getComputedStyle").mockReturnValue({ transform: "none", opacity: "0" } as CSSStyleDeclaration);
    root = document.createElement("main");
    root.innerHTML = '<section><a data-product="learning_organizer"><div data-book-board><div><span></span></div></div></a></section>';
    board = root.querySelector("[data-book-board]")!;
    document.body.append(root);
    turn = new BookTurn(vi.fn());
    unlisten = turn.listen();
    turn.depart(root, click);
  });
  afterEach(() => {
    unlisten();
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  function ready(tag = "ul") {
    const page = document.createElement(tag);
    page.dataset.bookShelf = "";
    page.textContent = "private";
    document.body.append(page);
    turn.identify(true);
    turn.route(route, false);
    return page;
  }
  function back() { window.dispatchEvent(new PopStateEvent("popstate")); }
  it("holds a readable small lift before authorization and ignores late completions", () => {
    turn.route(route, false);
    vi.advanceTimersByTime(2700);
    expect(phase()).toBe("wait");
    expect(board.style.transform).toContain("-17deg");
    expect(root.style.getPropertyValue("--binding-peers")).toBe("1");
    expect(board.parentElement!.style.getPropertyValue("--binding-ink")).toBe("1");
    back();
    expect(phase()).toBe("cancel");
    vi.advanceTimersByTime(176);
    ready();
    expect(phase()).toBeUndefined();
    expect(board.style.transform).toBe("");
  });
  it.each(["form", "ul"])("settles on the actual %s and keeps no private DOM after back", tag => {
    const page = ready(tag);
    vi.advanceTimersByTime(480);
    expect(phase()).toBeUndefined();
    expect(root.hasAttribute("data-book-surface")).toBe(false);
    back();
    expect(phase()).toBeUndefined(); // no closing surface on the private route
    page.remove();
    turn.attach(root);
    expect(phase()).toBe("home");
    expect(board.style.transform).toContain("rotateY(-1");
    expect(document.body.textContent).not.toContain("private");
    vi.advanceTimersByTime(392);
    expect(phase()).toBeUndefined();
    expect(document.querySelector("[data-turning]")).toBeNull();
  });
  it.each([125, 185, 234, 300])("keeps the visible faces and shadow on reversal at %i ms and re-entry", ms => {
    const page = ready();
    vi.advanceTimersByTime(ms);
    const pose = () => [board.style.transform, board.parentElement!.style.cssText, root.style.getPropertyValue("--binding-wash")];
    const last = pose();
    back();
    page.remove();
    turn.attach(root);
    expect(phase()).toBe("reverse");
    expect(pose()).toEqual(last);
    vi.advanceTimersByTime(48);
    const midway = pose();
    expect(midway).not.toEqual(last);
    turn.depart(root, click);
    expect(pose()).toEqual(midway);
    ready();
    expect(pose()).toEqual(midway);
    vi.advanceTimersByTime(500);
    expect(phase()).toBeUndefined();
  });
  it("does not reveal a course under a second tap on a still invisible list", () => {
    const shelf = ready();
    vi.advanceTimersByTime(140);
    const hit = () => document.documentElement.style.getPropertyValue("--binding-hit");
    expect(hit()).toBe("none");
    shelf.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(phase()).toBe("in");
    expect(hit()).toBe("none");
    vi.advanceTimersByTime(260);
    expect(hit()).toBe("auto");
    const link = document.createElement("a");
    link.href = "/learning/example";
    shelf.appendChild(link);
    link.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(phase()).toBeUndefined();
    expect(hit()).toBe("");
  });
  it.each(["identity", "error", "reduce", "resize", "offline", "blur", "subpage"])("cleans up on %s", condition => {
    turn.identify(condition !== "identity");
    if (condition === "error") turn.route(route, false);
    if (condition === "reduce") media.dispatchEvent(new Event("change"));
    if (condition === "subpage") turn.route(route + "/deeper", false);
    if (["resize", "offline", "blur"].includes(condition)) window.dispatchEvent(new Event(condition));
    vi.advanceTimersByTime(250);
    expect(phase()).toBeUndefined();
    expect(board.style.transform).toBe("");
    expect(document.querySelector("[data-turning], [data-book-surface]")).toBeNull();
  });
});
