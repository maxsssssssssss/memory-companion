import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GlobalProductEntry } from "./global-product-entry";

const props = { accountId: "demo", userLabel: "Demo", onLogout: vi.fn(), dailyReflectionEnabled: true, workReviewEnabled: true };
const cancel = vi.fn();
const animate = vi.fn(() => ({ cancel }));
let preference: EventTarget & { matches: boolean };

function pointer(target: Element, name = "pointermove", pointerType = "mouse") {
  const event = new Event(name);
  Object.assign(event, { pointerType, isPrimary: true, buttons: 0, button: 0, clientX: 160, clientY: 35 });
  fireEvent(target, event);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  sessionStorage.clear();
  preference = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal("matchMedia", () => preference);
  Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, value: animate });
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(HTMLElement.prototype, "animate");
  vi.unstubAllGlobals();
  vi.useRealTimers();
  sessionStorage.clear();
});

describe("home material feedback", () => {
  it("only presents once per tab, with no repeat on refresh, remount or preference change", () => {
    const view = render(<GlobalProductEntry {...props} />);
    expect(animate).toHaveBeenCalledTimes(5);
    view.rerender(<GlobalProductEntry {...props} accountId="other" />);
    expect(cancel).toHaveBeenCalledTimes(5);
    view.unmount();
    render(<GlobalProductEntry {...props} />);
    expect(animate).toHaveBeenCalledTimes(5);
  });

  it("ignores short passes and touch movement, and lets the native link act while waiting", () => {
    render(<GlobalProductEntry {...props} />);
    const link = screen.getByRole("link", { name: /办公复盘/ });
    pointer(link);
    vi.advanceTimersByTime(55);
    expect(link).not.toHaveAttribute("data-engaged");
    pointer(link, "pointerleave");
    pointer(link, "pointermove", "touch");
    vi.advanceTimersByTime(130);
    expect(link).not.toHaveAttribute("data-engaged");
    pointer(link);
    pointer(link, "pointerdown");
    expect(link).toHaveAttribute("data-pressed");
    expect(link).toHaveAttribute("href", "/work-review");
    pointer(link, "pointercancel");
    vi.advanceTimersByTime(130);
    expect(link).not.toHaveAttribute("data-pressed");
    expect(link).not.toHaveAttribute("data-engaged");
  });

  it("reverses a partially raised fold without resetting it and rests immediately on motion reduction", () => {
    render(<GlobalProductEntry {...props} />);
    const link = screen.getByRole("link", { name: /约会陪伴/ });
    vi.spyOn(link, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 276, 334));
    const path = link.querySelector("[data-fold]")!;
    const rest = path.getAttribute("d");
    pointer(link);
    vi.advanceTimersByTime(168);
    const raised = path.getAttribute("d");
    expect(raised).not.toBe(rest);
    pointer(link, "pointerleave");
    expect(path.getAttribute("d")).toBe(raised);
    vi.advanceTimersByTime(64);
    const partial = path.getAttribute("d");
    expect(partial).not.toBe(rest);
    pointer(link);
    expect(link).toHaveAttribute("data-engaged");
    expect(path.getAttribute("d")).toBe(partial);
    preference.matches = true;
    preference.dispatchEvent(new Event("change"));
    vi.advanceTimersByTime(400);
    expect(path.getAttribute("d")).toBe(rest);
    expect(link).not.toHaveAttribute("data-motion");
  });

  it("clears floating light on window blur and invalidates pending timers on account change", () => {
    const view = render(<GlobalProductEntry {...props} />);
    const link = screen.getByRole("link", { name: /日常复盘/ });
    vi.spyOn(link, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 276, 334));
    pointer(link);
    vi.advanceTimersByTime(80);
    expect(link).toHaveAttribute("data-engaged");
    fireEvent.blur(window);
    expect(link).not.toHaveAttribute("data-engaged");
    expect(link.style.getPropertyValue("--light-x")).toBe("");
    pointer(link);
    view.rerender(<GlobalProductEntry {...props} accountId="another" />);
    vi.advanceTimersByTime(100);
    expect(link).not.toHaveAttribute("data-engaged");
  });

  it("never animates unavailable cards and honors reduced motion before mount", () => {
    preference.matches = true;
    render(<GlobalProductEntry {...props} workReviewEnabled={false} />);
    const book = screen.getByRole("link", { name: /学习整理/ });
    pointer(book);
    vi.advanceTimersByTime(150);
    expect(animate).not.toHaveBeenCalled();
    expect(book).not.toHaveAttribute("data-engaged");
    preference.matches = false;
    preference.dispatchEvent(new Event("change"));
    const closed = screen.getByRole("article");
    pointer(closed);
    vi.advanceTimersByTime(150);
    expect(closed).not.toHaveAttribute("data-engaged");
    fireEvent.keyDown(book, { key: "Enter" });
    expect(book).toHaveAttribute("data-pressed");
    fireEvent.keyUp(book, { key: "Enter" });
    expect(book).not.toHaveAttribute("data-pressed");
  });
});
