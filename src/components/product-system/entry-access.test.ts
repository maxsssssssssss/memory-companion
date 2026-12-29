import { afterEach, describe, expect, it, vi } from "vitest";

import { EntryAccess, listenForEntryInput } from "./entry-access";

afterEach(() => { document.body.replaceChildren(); });

describe("entry handoff", () => {
  it("exposes separate lanes as each becomes legible and restores only owned inert regions", () => {
    const access = new EntryAccess();
    const [header, page, side, modal] = Array.from({ length: 4 }, () => document.createElement("section"));
    modal.setAttribute("inert", "");
    access.hold(0, header, modal);
    access.hold(1, page);
    access.hold(2, side);
    expect(access.reveal(.51, .49, 0)).toBe(true);
    expect(header.hasAttribute("inert")).toBe(false);
    expect(page.hasAttribute("inert")).toBe(true);
    access.reveal(1, .5, .25);
    expect(page.hasAttribute("inert")).toBe(false);
    expect(side.hasAttribute("inert")).toBe(true);
    access.clear();
    expect(side.hasAttribute("inert")).toBe(false);
    expect(modal.hasAttribute("inert")).toBe(true);
  });

  it("rejects a compatibility click from a press on the pending surface, never a fresh tap", () => {
    const route = document.body.appendChild(document.createElement("div"));
    const button = route.appendChild(document.createElement("button"));
    const click = vi.fn();
    button.addEventListener("click", click);
    const dispose = listenForEntryInput(route);
    const down = (el: Element) => el.dispatchEvent(Object.assign(new Event("pointerdown", { bubbles: true }), { isPrimary: true }));
    const tap = (type = "click") => button.dispatchEvent(new MouseEvent(type, { bubbles: true, detail: 1, cancelable: true }));
    try {
      route.hidden = true;
      down(document.body);
      route.hidden = false;
      expect(tap("mousedown")).toBe(false);
      expect(tap()).toBe(false);
      expect(click).not.toHaveBeenCalled();
      down(button);
      expect(tap("mousedown")).toBe(true);
      expect(tap()).toBe(true);
      button.click();
      expect(click).toHaveBeenCalledTimes(2);
    } finally { dispose(); }
  });

  it("guards a touch begun on a flying material even after release", () => {
    const route = document.body.appendChild(document.createElement("div"));
    const link = route.appendChild(document.createElement("a"));
    link.href = "#home";
    const dispose = listenForEntryInput(route);
    const down = (node: Element) => node.dispatchEvent(Object.assign(new Event("pointerdown", { bubbles: true }), { isPrimary: true }));
    const click = () => link.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1, cancelable: true }));
    try {
      document.documentElement.dataset.authFlight = "spread";
      down(route);
      delete document.documentElement.dataset.authFlight;
      expect(click()).toBe(false);
      down(link);
      expect(click()).toBe(true);
    } finally {
      delete document.documentElement.dataset.authFlight;
      dispose();
    }
  });

  it("ends an Enter repeat at keyup without swallowing a new activation or navigation keys", () => {
    const route = document.body.appendChild(document.createElement("div"));
    const link = route.appendChild(document.createElement("a"));
    link.dataset.product = "office_review";
    const dispose = listenForEntryInput(route);
    const key = (el: Element, repeat: boolean, name = "Enter") => el.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: name, repeat }));
    try {
      expect(key(link, false)).toBe(true);
      expect(key(document.body, true)).toBe(false);
      expect(key(document.body, true, "ArrowLeft")).toBe(true);
      document.body.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true }));
      expect(key(document.body, false)).toBe(true);
      expect(key(document.body, true)).toBe(true);
    } finally { dispose(); }
  });
});
