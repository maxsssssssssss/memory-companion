import { act, cleanup, fireEvent, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPreviewFixture } from "../prepare-preview/fixtures";
import type { PreviewAdapter, PreviewSnapshot } from "./model";
import { chatFocusDelta } from "./notebook-scroll";
import { landingTime } from "./insert-motion";
import { useNotebookHandoff, useNotebookReducedMotion } from "./notebook-handoff";

const bounds = (x: number, y: number, width: number, height: number) => ({ x, y, left: x, top: y, right: x + width, bottom: y + height, width, height, toJSON() {} } as DOMRect);

describe("successful notebook paper handoff", () => {
  let snapshot: PreviewSnapshot;
  let adapter: PreviewAdapter;
  let source: HTMLElement, trigger: HTMLButtonElement, target: HTMLElement;
  let book: HTMLElement, left: HTMLDivElement, chat: HTMLDivElement;
  let animate: ReturnType<typeof vi.fn>, cancellations: Array<ReturnType<typeof vi.fn>>;

  beforeEach(() => {
    vi.stubGlobal("CSS", { ...CSS, supports: () => true });
    snapshot = createPreviewFixture("three-candidates", "handoff-test", "relation-test");
    adapter = { getSnapshot: () => snapshot, getDiscussion: (id: string) => snapshot.discussions.find(value => value.id === id) ?? null } as PreviewAdapter;
    document.body.innerHTML = '<div><div class="prep-mobile-tabs"><button role="tab">留下的准备 · 0</button></div><main class="prep-book"><div class="left"></div><div class="chat"><div class="prep-candidate"><div class="prep-note-content">同条原文</div><button id="choice-item-candidate">留下这条</button></div></div></main></div>';
    book = document.querySelector("main")!; left = document.querySelector(".left")!; chat = document.querySelector(".chat")!;
    source = document.querySelector(".prep-candidate")!; trigger = source.querySelector("button")!;
    target = document.createElement("article"); target.id = "note-item-candidate"; target.className = "prep-note";
    target.innerHTML = '<div class="prep-note-content"><p class="prep-note-text">同条原文</p></div><div class="prep-note-actions"></div>';
    vi.spyOn(target.firstElementChild!, "getBoundingClientRect").mockReturnValue(bounds(180, 387, 400, 80));
    vi.spyOn(source.querySelector(".prep-note-content")!, "getBoundingClientRect").mockReturnValue(bounds(680, 265, 400, 60));
    vi.spyOn(source, "getBoundingClientRect").mockReturnValue(bounds(660, 222, 440, 150));
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue(bounds(160, 360, 440, 200));
    vi.spyOn(chat, "getBoundingClientRect").mockReturnValue(bounds(640, 180, 480, 500));
    vi.spyOn(left, "getBoundingClientRect").mockReturnValue(bounds(140, 280, 480, 500));
    vi.stubGlobal("innerWidth", 1440); vi.stubGlobal("innerHeight", 1000);
    cancellations = [];
    animate = vi.fn(() => {
      const cancel = vi.fn(); cancellations.push(cancel);
      return { cancel, finished: new Promise<void>(() => {}) } as unknown as Animation;
    });
    vi.stubGlobal("Animation", class {});
    Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, value: animate });
  });
  afterEach(() => { cleanup(); document.body.innerHTML = ""; vi.restoreAllMocks(); vi.unstubAllGlobals(); delete (HTMLElement.prototype as Partial<HTMLElement>).animate; });

  function mount(disabled = false) {
    const refs = { book: { current: book }, left: { current: left }, chat: { current: chat } };
    return renderHook(({ reduced, blocked }) => useNotebookHandoff({ adapter, ...refs, disabled: reduced, blocked }), { initialProps: { reduced: disabled, blocked: false } });
  }
  function selected(id = "item-candidate") {
    snapshot.discussions[0].items.find(item => item.id === id)!.status = "selected";
    if (id === "item-candidate") { left.append(target); trigger.textContent = "已留下"; }
  }
  function systemPreference() {
    let reduced = false;
    const listeners = new Set<() => void>();
    vi.stubGlobal("matchMedia", vi.fn(() => ({
      get matches() { return reduced; }, media: "(prefers-reduced-motion: reduce)",
      addEventListener: (_event: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_event: string, listener: () => void) => listeners.delete(listener),
    })));
    return (value: boolean, dispatch = true) => {
      reduced = value;
      if (dispatch) act(() => listeners.forEach(listener => listener()));
    };
  }

  it("requires a confirmed same-item success, then consumes duplicate callbacks once", () => {
    const { result } = mount();
    const ticket = result.current.prepare(snapshot.discussions[0].items[0], trigger, false);
    expect(result.current.suppressEntrance("item-candidate")).toBe(true);
    act(() => result.current.confirm(ticket));
    expect(animate).not.toHaveBeenCalled(); // still only suggested
    selected();
    act(() => result.current.confirm(ticket));
    const copy = document.querySelector(".prep-bridge");
    expect(copy).toHaveAttribute("aria-hidden", "true");
    expect(copy).toHaveStyle({ width: "204px", left: "462px" });
    expect(copy?.textContent).toBe("");
    expect(copy?.querySelector("button,[id],input,[tabindex]")).toBeNull();
    expect(document.querySelector(".prep-handoff-copy")).toBeNull();
    expect(source).toHaveTextContent("同条原文");
    expect(target).toHaveTextContent("同条原文");
    expect(source).toHaveAttribute("data-handoff", "cross");
    expect(target).toBeVisible();
    const count = animate.mock.calls.length;
    act(() => result.current.confirm(ticket));
    expect(animate).toHaveBeenCalledTimes(count);
    expect(document.querySelectorAll(".prep-bridge")).toHaveLength(1);
  });

  it("does not animate a failed receipt; a fresh retry may succeed", () => {
    const { result } = mount();
    const item = snapshot.discussions[0].items[0];
    const failed = result.current.prepare(item, trigger, false);
    result.current.reject(failed);
    expect(animate).not.toHaveBeenCalled();
    const retry = result.current.prepare(item, trigger, false);
    selected(); act(() => result.current.confirm(retry));
    expect(source).toHaveAttribute("data-handoff", "cross");
  });

  it("joins the gutter and then unveils one real note without wiping its ink", () => {
    const { result } = mount();
    const ticket = result.current.prepare(snapshot.discussions[0].items[0], trigger, false);
    selected(); act(() => result.current.confirm(ticket));
    const tracks = animate.mock.calls;
    const edge = tracks.find(([frames]) => frames[0].clipPath?.startsWith("path"));
    const reveal = tracks.find(([frames]) => frames[0].clipPath?.startsWith("polygon"));
    const words = tracks.find(([frames]) => frames[0].transform === "translate(0px,2px)");
    expect(edge?.[1].duration).toBe(114 + 60);
    expect(reveal?.[1].duration).toBe(344);
    expect(reveal?.[0][0].opacity).toBe(0);
    expect(reveal?.[0].at(-1).opacity).toBe(1);
    expect(words?.[0][1].opacity).toBe(0);
    for (const frame of reveal?.[0] ?? []) {
      const edge = parseFloat(frame.clipPath.slice(8));
      if (edge >= 16) expect(frame["--paper-ink"]).toBe("hidden");
    }
    expect(reveal?.[0].at(-1)["--paper-ink"]).toBe("visible");
    expect(words?.[0][1].offset * 344).toBeGreaterThan(208);
    expect(target).toBeVisible();
    expect(target.style.opacity).toBe("");
  });

  it("fans the front ahead of the root, then tucks it into the new paper before the ink appears", () => {
    const { result } = mount();
    const ticket = result.current.prepare(snapshot.discussions[0].items[0], trigger, false);
    selected(); act(() => result.current.confirm(ticket));
    const tracks = animate.mock.calls;
    const [frames, timing] = tracks.find(([f]) => f[0].clipPath?.startsWith("path"))!;
    const [face] = tracks.find(([f]) => f[0].clipPath?.startsWith("polygon"))!;
    const [words] = tracks.find(([f]) => f[0].transform === "translate(0px,2px)")!;
    const contact = landingTime(0, 0, 360)!;
    const at = (ms: number) => frames.find((f: Keyframe) => Math.abs((f.offset ?? -1) * timing.duration - ms) < .01);
    // Measure the cubic's contact point, curved nose and the two ends of
    // the root in the actual clip path delivered to the browser.
    const points = (ms: number) => at(ms).clipPath.match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi).map(Number);
    const path = points(contact);
    const height = path[17] - path[7];
    expect(height).toBeGreaterThan(26 * 1.4);
    expect(height).toBeLessThan(26 * 1.8);
    expect(path[23] - path[1]).toBeLessThan(height / 2);
    expect(path[12]).toBeLessThan(path[6]);
    expect(path[0] + 462).toBeGreaterThanOrEqual(660);
    const faceAt = (ms: number) => face.find((f: Keyframe) => Math.abs((f.offset ?? -1) * 344 - ms) < .01);
    expect(path[12] + 462).toBeCloseTo(parseFloat(faceAt(contact).clipPath.slice(8)) + 160, 0);
    for (const ms of [contact + 15, contact + 30, contact + 45]) {
      const shift = parseFloat(at(ms).transform.slice("translate(".length));
      const leading = parseFloat(faceAt(ms).clipPath.split(",")[8]);
      expect(points(ms)[12] + shift + 462).toBeCloseTo(leading + 160, 1);
    }
    expect(at(contact).opacity).toBeGreaterThan(.95);
    expect(faceAt(contact + 10).opacity).toBe(1);
    expect(points(contact + 10)[0] + 462).toBeGreaterThanOrEqual(660);
    expect(points(contact + 30)[0] + 462).toBeLessThan(600);
    expect(at(timing.duration).opacity).toBe(0);
    expect(timing.duration).toBeLessThan(words[1].offset * 344);
  });

  it("clears the return shell, never retaining a copy of the removed item", () => {
    const items = Array.from({ length: 3 }, (_, index) => {
      const card = document.createElement("article");
      card.className = "prep-note";
      card.id = "previous-" + index;
      card.innerHTML = '<span class="prep-slip" aria-hidden="true"></span>';
      left.append(card);
      return vi.spyOn(card, "getBoundingClientRect").mockReturnValue(bounds(160, 281 + 25 * index, 440, 22));
    });
    selected();
    const { result } = mount();
    const ticket = result.current.prepare(snapshot.discussions[0].items[0], trigger, false, "drop", true);
    items.forEach((box, i) => box.mockReturnValue(bounds(160, 281 + 45 * i, 440, 42)));
    target.remove();
    snapshot.discussions[0].items[0].status = "removed";
    act(() => result.current.confirm(ticket));
    expect(document.querySelector(".prep-bridge,.prep-unfurl")).toBeNull();
    expect(result.current.suppressEntrance("item-candidate")).toBe(false);
    expect(left.textContent).toBe("");
    expect(left.querySelector(".prep-returning")).toHaveAttribute("aria-hidden", "true");
    expect(animate.mock.calls.filter(([, options]) => options.duration === 304)).toHaveLength(3);
    fireEvent.wheel(chat);
    expect(left.querySelector(".prep-returning")).toBeNull();
    expect(cancellations.every(cancel => cancel.mock.calls.length)).toBe(true);
  });

  it("only reveals clipped controls in the available discussion window", () => {
    expect(chatFocusDelta(301, 654, 698, 742)).toBe(97);
    expect(chatFocusDelta(301, 654, 280, 324)).toBe(-30);
    expect(chatFocusDelta(301, 654, 610, 654)).toBe(0);
    expect(chatFocusDelta(301, 341, 288, 332)).toBe(0);
    expect(chatFocusDelta(301, 348, 309, 353)).toBe(8);
  });

  it("waits for a cleared landing at the density threshold", () => {
    expect(landingTime(763, 891, 780)).toBeGreaterThanOrEqual(202);
    expect(landingTime(763, 891, 780)).toBeLessThanOrEqual(220);
    expect(landingTime(777, 891, 780)).toBeNull();
    expect(landingTime(680, 680, 780)).toBe(114);
  });

  it("falls back locally when an adjacent note action occupies the landing corridor", () => {
    const adjacent = document.createElement("article"); adjacent.className="prep-note"; adjacent.id="earlier"; left.append(adjacent);
    vi.spyOn(adjacent, "getBoundingClientRect").mockReturnValue(bounds(190, 322, 240, 44));
    const { result } = mount();
    const ticket = result.current.prepare(snapshot.discussions[0].items[0], trigger, false);
    selected(); act(() => result.current.confirm(ticket));
    expect(source).toHaveAttribute("data-handoff", "local");
    expect(document.querySelector(".prep-bridge")).toBeNull();
    expect(target).toBeVisible();
  });

  it("does not restart a handoff from a stale button after the item is already selected", () => {
    const { result } = mount();
    const stale = { ...snapshot.discussions[0].items[0] };
    selected();
    expect(result.current.prepare(stale, trigger, false)).toBeNull();
    expect(animate).not.toHaveBeenCalled();
  });

  it.each(["offscreen", "mobile"])("keeps paper local for %s and never changes a read point", mode => {
    if (mode === "mobile") vi.stubGlobal("innerWidth", 390);
    else vi.spyOn(target, "getBoundingClientRect").mockReturnValue(bounds(160, 900, 440, 200));
    chat.scrollTop = 140; left.scrollTop = 42;
    const { result } = mount();
    const ticket = result.current.prepare(snapshot.discussions[0].items[0], trigger, false);
    selected(); act(() => result.current.confirm(ticket));
    expect(document.querySelector(".prep-bridge")).toBeNull();
    expect(source).toHaveAttribute("data-handoff", "local");
    expect(source.querySelector(".prep-handoff-local-paper")).toBeNull();
    expect(target.querySelector(".prep-unfurl")).toBeNull();
    expect(chat.scrollTop).toBe(140); expect(left.scrollTop).toBe(42);
  });

  it.each(["keyboard", "reduce", "unsupported"])("keeps content and focus immediate for %s", mode => {
    const { result } = mount(mode === "reduce");
    if (mode === "unsupported") Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, value: undefined });
    trigger.focus();
    const ticket = result.current.prepare(snapshot.discussions[0].items[0], trigger, mode === "keyboard");
    selected();
    const replacement = trigger.cloneNode(true) as HTMLButtonElement;
    trigger.replaceWith(replacement);
    act(() => result.current.confirm(ticket));
    expect(animate).not.toHaveBeenCalled();
    expect(replacement).toHaveFocus(); expect(target).toBeVisible();
  });

  it("keeps the replacement focus for one held activation, without repeating selection", () => {
    const { result } = mount();
    trigger.focus();
    const ticket = result.current.prepare(snapshot.discussions[0].items[0], trigger, true);
    trigger.blur();
    fireEvent.keyDown(document.body, { key: "Enter", repeat: true });
    selected();
    const replacement = trigger.cloneNode(true) as HTMLButtonElement;
    trigger.replaceWith(replacement);
    act(() => result.current.confirm(ticket));
    expect(replacement).toHaveFocus();
    expect(animate).not.toHaveBeenCalled();
  });

  it("lets continued reading cancel a pending decorative receipt without cancelling selection", () => {
    const { result } = mount();
    const ticket = result.current.prepare(snapshot.discussions[0].items[0], trigger, false);
    fireEvent.wheel(chat);
    selected(); act(() => result.current.confirm(ticket));
    expect(animate).not.toHaveBeenCalled();
    expect(snapshot.discussions[0].items[0].status).toBe("selected");
    expect(target).toBeVisible();
  });

  it.each(["focus", "input"])("protects editing started through %s without pointer or keyboard events", mode => {
    const field = document.createElement("textarea"); document.body.append(field);
    const { result } = mount();
    if (mode === "input") field.focus();
    const ticket = result.current.prepare(snapshot.discussions[0].items[0], trigger, false);
    if (mode === "focus") field.focus();
    else fireEvent.input(field, { target: { value: "辅助技术输入中的草稿" } });
    selected(); act(() => result.current.confirm(ticket));
    expect(animate).not.toHaveBeenCalled(); expect(field).toHaveFocus();
    expect(snapshot.discussions[0].items[0].status).toBe("selected");
  });

  it("ends an already active paper when focus moves directly to the composer", () => {
    const field = document.createElement("textarea"); document.body.append(field);
    const { result } = mount();
    const ticket = result.current.prepare(snapshot.discussions[0].items[0], trigger, false);
    selected(); act(() => result.current.confirm(ticket));
    expect(document.querySelector(".prep-bridge")).not.toBeNull();
    field.focus();
    expect(document.querySelector(".prep-bridge")).toBeNull();
    expect(field).toHaveFocus(); expect(target).toBeVisible();
  });

  it("ignores queued pre-receipt scroll events but cancels an actually changed flight read point", () => {
    const { result } = mount();
    const ticket = result.current.prepare(snapshot.discussions[0].items[0], trigger, false);
    chat.scrollTop = 120; fireEvent.scroll(chat);
    selected(); act(() => result.current.confirm(ticket));
    expect(source).toHaveAttribute("data-handoff", "cross");
    fireEvent.scroll(chat); // same read point, queued from before success
    expect(document.querySelector(".prep-bridge")).not.toBeNull();
    chat.scrollTop = 135; fireEvent.scroll(chat);
    expect(document.querySelector(".prep-bridge")).toBeNull();
    expect(snapshot.discussions[0].items[0].status).toBe("selected");
  });

  it.each(["prepare", "receipt"])("reads the current system preference at %s even before React receives change", phase => {
    const reduce = systemPreference();
    const { result } = mount(false);
    if (phase === "prepare") reduce(true, false);
    const ticket = result.current.prepare(snapshot.discussions[0].items[0], trigger, false);
    if (phase === "receipt") reduce(true, false);
    selected(); act(() => result.current.confirm(ticket));
    expect(animate).not.toHaveBeenCalled();
    expect(target).toBeVisible();
  });

  it("immediately cancels an active paper on system preference change without a prop rerender", () => {
    const reduce = systemPreference();
    const { result } = mount(false);
    const ticket = result.current.prepare(snapshot.discussions[0].items[0], trigger, false);
    selected(); act(() => result.current.confirm(ticket));
    expect(source).toHaveAttribute("data-handoff", "cross");
    reduce(true);
    expect(document.querySelector(".prep-bridge")).toBeNull();
    expect(cancellations.every(cancel => cancel.mock.calls.length)).toBe(true);
    const count = animate.mock.calls.length;
    reduce(false); expect(animate).toHaveBeenCalledTimes(count);
  });

  it("does not revive a pending paper if reduced motion was enabled then disabled before the receipt", () => {
    const reduce = systemPreference();
    const { result } = mount(false);
    const ticket = result.current.prepare(snapshot.discussions[0].items[0], trigger, false);
    reduce(true); reduce(false);
    selected(); act(() => result.current.confirm(ticket));
    expect(animate).not.toHaveBeenCalled(); expect(target).toBeVisible();
  });

  it("updates the mounted notebook preference in both directions", () => {
    const reduce = systemPreference();
    const { result } = renderHook(() => useNotebookReducedMotion());
    expect(result.current).toBe(false);
    reduce(true); expect(result.current).toBe(true);
    reduce(false); expect(result.current).toBe(false);
  });

  it.each(["account", "relationship", "discussion", "logout"])("rejects a late success after %s changes", scope => {
    const { result, rerender } = mount();
    const ticket = result.current.prepare(snapshot.discussions[0].items[0], trigger, false);
    selected();
    if (scope === "account") snapshot.accountId = "other-account";
    if (scope === "relationship") snapshot.relationshipId = "other-relation";
    if (scope === "discussion") snapshot.currentDiscussionId = "discussion-earlier";
    if (scope === "logout") snapshot.loggedOut = true;
    rerender({ reduced: false, blocked: false });
    act(() => result.current.confirm(ticket));
    expect(animate).not.toHaveBeenCalled();
  });

  it("cancels a paper edge on the next input, reduced preference, source opening, or unmount", () => {
    const { result, rerender, unmount } = mount();
    const start = (id: string) => {
      const item = snapshot.discussions[0].items.find(value => value.id === id)!;
      const ticket = result.current.prepare(item, trigger, false);
      selected(id); act(() => result.current.confirm(ticket));
    };
    start("item-candidate");
    fireEvent.keyDown(document, { key: "a" });
    expect(document.querySelector(".prep-bridge")).toBeNull();
    expect(cancellations.every(cancel => cancel.mock.calls.length)).toBe(true);
    start("candidate-2");
    expect(source).toHaveAttribute("data-handoff", "local");
    rerender({ reduced: false, blocked: true });
    expect(source.querySelector(".prep-handoff-local-paper")).toBeNull();
    rerender({ reduced: false, blocked: false });
    start("candidate-3");
    rerender({ reduced: true, blocked: false });
    expect(source.querySelector(".prep-handoff-local-paper")).toBeNull();
    unmount(); expect(document.querySelector(".prep-bridge")).toBeNull();
  });
});
