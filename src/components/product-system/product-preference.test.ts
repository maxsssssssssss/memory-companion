// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { productPreferenceKey, readLastProduct, rememberLastProduct } from "./product-preference";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("allows navigation without browser storage during server rendering", () => {
  expect(typeof window).toBe("undefined");
  expect(readLastProduct("a")).toBeNull();
  expect(() => rememberLastProduct("a", "office_review")).not.toThrow();
});

it("handles an inaccessible localStorage property and retries on the next use", () => {
  let denied = true;
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value)
  };
  vi.stubGlobal("window", {
    get localStorage() {
      if (denied) throw new DOMException("Storage denied", "SecurityError");
      return storage;
    }
  });

  expect(readLastProduct("a")).toBeNull();
  rememberLastProduct("a", "daily_reflection");
  expect(data.size).toBe(0);
  denied = false;
  rememberLastProduct("a", "office_review");
  expect(readLastProduct("a")).toBe("office_review");
  expect(readLastProduct("b")).toBeNull();
});

it("treats failed reads and invalid preferences as no recent product", () => {
  expect(readLastProduct("a", { getItem() { throw new Error("Read denied"); } })).toBeNull();
  expect(readLastProduct("a", { getItem: () => "unknown" })).toBeNull();
});

it.each(["QuotaExceededError", "SecurityError"])("keeps existing data on %s and permits a later update", (name) => {
  const data = new Map([
    [productPreferenceKey("a"), "date_companion"],
    [productPreferenceKey("b"), "daily_reflection"],
    ["unrelated-draft", "keep"]
  ]);
  const original = new Map(data);
  let denied = true;
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem(key: string, value: string) {
      if (denied) throw new DOMException("Write denied", name);
      data.set(key, value);
    }
  };

  rememberLastProduct("a", "learning_organizer", storage);
  rememberLastProduct("c", "office_review", storage);
  expect(data).toEqual(original);
  expect(readLastProduct("a", storage)).toBe("date_companion");
  expect(readLastProduct("c", storage)).toBeNull();

  denied = false;
  rememberLastProduct("a", "learning_organizer", storage);
  expect(data).toEqual(original.set(productPreferenceKey("a"), "learning_organizer"));
});
