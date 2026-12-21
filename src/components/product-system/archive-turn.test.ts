import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { light, pull, sheetBox } from "./archive-path";
import { ArchiveTurn, officeHome } from "./archive-turn";

if (!officeHome) throw new Error("Office route is missing from the catalog");
const route = officeHome;
const lip = 406;
const source = { x: 750, y: 396, width: 253, height: 205 };
const landing = { x: 113, y: 266, width: 725, height: 103 };

describe("filing a single front sheet", () => {
  it.each([landing, { ...landing, height: 720 },
    { x: 25, y: 282, width: 340, height: 75 }])("keeps a straight, continuous edge and lands without overshoot %o", end => {
    const start = end.width < 400 ? { ...source, x: 28, width: 159 } : source;
    let last = sheetBox(start, end, lip, 25, 0);
    for (let i = 1; i <= 100; ++i) {
      const t = i / 100;
      const box = sheetBox(start, end, lip, 25, t);
      expect(box.x).toBeLessThanOrEqual(last.x);
      expect(box.y).toBeLessThanOrEqual(last.y);
      expect(box.x + box.width).toBeGreaterThan(last.x);
      if (light(t).ink > 0) expect(box).toEqual(last);
      if (light(t).moving < 1) expect(box).toEqual(end);
      last = box;
    }
    expect(last).toEqual(end);
  });

  it("occludes the extracted page at the mouth, then clears the tab before the new index appears", () => {
    for (let step = 0; step <= 200; step++) {
      const p = step / 200;
      const frame = light(p);
      if (p <= .25) expect(frame.tab).toBe(1);
      if (frame.cover > 0 || !frame.folder) expect(frame.tab).toBe(0);
      if (p < .74) expect(frame.moving).toBe(1);
      expect(frame.tab).toBeLessThanOrEqual(light(Math.max(p - .005, 0)).tab);
    }
  });

  it("establishes the receiving mouth without changing the travelling sheet or late filing", () => {
    const opening = light(.74, 1);
    expect(opening.folder).toBeGreaterThan(opening.tab);
    expect(opening.rim).toBeGreaterThan(0);
    expect(opening.backing).toBeLessThan(light(.74).cover);
    expect(opening.backing).toBeCloseTo(.6 * light(.74).cover);
    expect(opening.tab).toBeGreaterThan(.2);
    expect(opening.tab).toBeLessThan(.6);
    expect(opening.ink).toBe(0);
    for (let step = 0; step <= 74; step++) {
      const p = step / 100;
      const forward = light(p);
      const back = light(p, 1);
      expect(back.tone).toBe(forward.tone);
      expect(back.ink).toBe(forward.ink);
      if (p <= .25) expect(back).toEqual(forward);
    }
  });

  it("never shows both indices when opening again with a partly visible return folder", () => {
    for (const remaining of [.01, .05, .2, .5, .82, 1]) {
      for (let i = 0; i <= 100; i++) {
        const { tab, cover } = light(i / 100, remaining);
        expect(tab * cover).toBe(0);
      }
    }
  });

  it("keeps withdrawal, rear sheet and contact shadow together on a reversal", () => {
    const a = { front: 3, rear: 7, contact: .7 }, b = { front: 29, rear: 9, contact: 1 };
    for (const t of [.3, .55, .8]) {
      const mid = pull(a, b, t);
      expect(pull(mid, a, 0)).toEqual(mid);
      expect(pull(mid, b, 0)).toEqual(mid);
      expect(pull(mid, a, 1)).toEqual(a);
    }
  });
});

describe("archive handoff", () => {
  let turn: ArchiveTurn, off: () => void, root: HTMLElement, front: HTMLElement;
  const phase = () => document.documentElement.dataset.archiveFlight;
  const click = { detail: 0, nativeEvent: new MouseEvent("click") } as React.MouseEvent<HTMLAnchorElement>;
  const media = Object.assign(new EventTarget(), { matches: false });
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("matchMedia", () => media);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function(this: Element) {
      if (this.hasAttribute("data-archive-leaf")) return new DOMRect(20, 145, 520, 110);
      return new DOMRect(390, this.hasAttribute("data-file-board") ? 320 : 307, 230, 284);
    });
    vi.spyOn(window, "getComputedStyle").mockReturnValue({ transform: "none", opacity: "0" } as CSSStyleDeclaration);
    root = document.createElement("main");
    root.innerHTML = '<section><a data-product="office_review"><span data-file-rear></span><span data-file-front></span><span data-file-board></span></a></section>';
    front = root.querySelector("[data-file-front]")!;
    document.body.append(root);
    turn = new ArchiveTurn(vi.fn());
    off = turn.listen();
    turn.depart(root, click);
  });
  afterEach(() => {
    off();
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  function ready() {
    const page = document.createElement("main");
    page.innerHTML = '<section data-archive-ready><div data-archive-leaf="today-list-title">private</div></section>';
    document.body.append(page);
    turn.identify(true);
    turn.route(route, false);
    return page;
  }
  it.each(["settle", "reverse"])("releases local sheet opacity and input protection on %s", action => {
    const page = document.createElement("main");
    page.innerHTML = '<header></header><div data-archive-ready><section><div data-archive-leaf="today-list-title"><ul><li>private</li></ul></div></section><aside></aside></div>';
    document.body.append(page);
    turn.identify(true);
    turn.route(route, false);
    vi.advanceTimersByTime(96);
    const sheet = page.querySelector("section")!;
    expect(sheet.hasAttribute("inert")).toBe(true);
    expect(page.querySelector("ul")!.style.opacity).toBe("0");
    expect(page.querySelector("li")!.style.opacity).toBe("");
    expect(document.documentElement.style.getPropertyValue("--file-read")).toBe("");
    if (action === "reverse") window.dispatchEvent(new PopStateEvent("popstate"));
    else vi.advanceTimersByTime(450);
    for (const node of page.querySelectorAll<HTMLElement>("*")) {
      expect(node.style.opacity).toBe("");
      expect(node.hasAttribute("inert")).toBe(false);
    }
  });

  it("only pulls locally during a slow read, including a cancelled keyboard entry", () => {
    turn.identify(true);
    turn.route(route, true);
    vi.advanceTimersByTime(2500);
    expect(phase()).toBe("wait");
    expect(root.style.getPropertyValue("--file-ink")).toBe("1");
    expect(front.style.width).toBe("230px");
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(phase()).toBe("cancel");
    vi.advanceTimersByTime(200);
    expect(phase()).toBeUndefined();
    expect(front.style.transform).toBe("");
    turn.route(route, false);
    expect(phase()).toBeUndefined();
  });
  it("keeps the painted paper across a mid-stroke reversal and re-entry", () => {
    const page = ready();
    vi.advanceTimersByTime(180);
    const pose = front.style.cssText;
    expect(phase()).toBe("in");
    expect(parseFloat(front.style.width)).toBeGreaterThan(230);
    window.dispatchEvent(new PopStateEvent("popstate"));
    page.remove();
    turn.attach(root);
    expect(phase()).toBe("reverse");
    expect(front.style.cssText).toBe(pose);
    vi.advanceTimersByTime(48);
    const width = front.style.width;
    turn.depart(root, click);
    expect(front.style.width).toBe(width);
    expect(phase()).toBe("wait");
  });
  it("waits for the returning public folder before measuring out the menu stroke", () => {
    const page = ready();
    vi.advanceTimersByTime(450);
    window.dispatchEvent(new PopStateEvent("popstate"));
    vi.advanceTimersByTime(80);
    page.remove();
    turn.attach(root);
    expect(front.style.width).toBe("520px");
    vi.advanceTimersByTime(18);
    expect(front.style.width).toBe("520px");
    vi.advanceTimersByTime(320);
    expect(phase()).toBeUndefined();
  });

  it("carries the folder contrast through a reversal and a second click", () => {
    const page = ready();
    const card = front.parentElement!;
    const contrast = () => ["--file-folder", "--file-tab", "--file-rim"].map(key => card.style.getPropertyValue(key));
    vi.advanceTimersByTime(176);
    const entering = contrast();
    window.dispatchEvent(new PopStateEvent("popstate"));
    page.remove();
    turn.attach(root);
    expect(contrast()).toEqual(entering);
    vi.advanceTimersByTime(32);
    const returning = contrast();
    expect(+returning[1]).toBeGreaterThan(+entering[1]);
    turn.depart(root, click);
    expect(contrast()).toEqual(returning);
    ready();
    expect(contrast()).toEqual(returning);
    vi.advanceTimersByTime(384);
    expect(contrast()).toEqual(["", "", ""]);
  });

  it("restores a bare sheet with no task nodes on back", () => {
    const page = ready();
    vi.advanceTimersByTime(430);
    expect(phase()).toBeUndefined();
    window.dispatchEvent(new PopStateEvent("popstate"));
    page.remove();
    turn.attach(root);
    expect(phase()).toBe("home");
    expect(+front.parentElement!.style.getPropertyValue("--file-tab")).toBeGreaterThan(.2);
    expect(+front.parentElement!.style.getPropertyValue("--file-folder")).toBeGreaterThan(.18);
    expect(front.style.width).toBe("520px");
    expect(document.body.textContent).not.toContain("private");
    vi.advanceTimersByTime(340);
    expect(document.querySelector("[data-file-surface]")).toBeNull();
  });
  it.each(["account", "missing", "reduce", "another route"])("releases the material on %s", reason => {
    turn.identify(reason !== "account");
    if (reason === "missing") turn.route(route, false);
    if (reason === "reduce") media.dispatchEvent(new Event("change"));
    if (reason === "another route") turn.route("/learning", false);
    expect(phase()).toBeUndefined();
    expect(root.hasAttribute("data-file-surface")).toBe(false);
    expect(front.style.width).toBe("");
  });
});
