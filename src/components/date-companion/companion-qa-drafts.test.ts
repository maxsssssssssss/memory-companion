import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearQaDrafts, emptyQaDraft, qaDraftKey, qaDraftWriter, readQaDraft, resumeQaDraft,
  revokeQaDrafts, watchQaDraftRevocation, writeQaDraft
} from "./companion-qa-drafts";

const owner = "qa/review";
const marker = "dailybrief.qa-paper.writer/" + encodeURIComponent(owner);
const person = qaDraftKey(owner, "relationship", "r", "p", 2);
const recording = qaDraftKey(owner, "recording", "r", "meeting");
const other = qaDraftKey("separate", "recording", "r", "meeting");
const draft = { ...emptyQaDraft, text: "未发送", end: 2 };
let release: () => void;

beforeEach(() => {
  vi.stubGlobal("BroadcastChannel", undefined);
  release = watchQaDraftRevocation();
});
afterEach(() => {
  release();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  clearQaDrafts(owner);
  sessionStorage.removeItem(other);
  localStorage.removeItem(marker);
});

describe("问答草稿与退出确认", () => {
  it("retires both scopes, protects unrelated keys and rejects late writes from a retired editor", () => {
    const old = qaDraftWriter(person);
    writeQaDraft(person, draft, old);
    writeQaDraft(recording, draft, old);
    sessionStorage.setItem(other, "unrelated");
    expect(localStorage.getItem(marker)).not.toContain(draft.text);
    revokeQaDrafts(owner);
    expect(sessionStorage.getItem(person)).toBeNull();
    expect(sessionStorage.getItem(recording)).toBeNull();
    expect(sessionStorage.getItem(other)).toBe("unrelated");
    const fresh = qaDraftWriter(person);
    writeQaDraft(person, { ...draft, text: "新稿" }, fresh);
    writeQaDraft(person, emptyQaDraft, old);
    window.dispatchEvent(new StorageEvent("storage", { key: marker, newValue: "late" }));
    expect(readQaDraft(person).text).toBe("新稿");
  });

  it("checks the durable receipt before a frozen tab can restore, even without an event", () => {
    const old = qaDraftWriter(person);
    writeQaDraft(person, draft, old);
    window.dispatchEvent(new Event("pageshow"));
    expect(readQaDraft(person)).toEqual(draft);
    expect(readQaDraft(recording)).toEqual(emptyQaDraft);
    expect(readQaDraft(qaDraftKey(owner, "relationship", "r", "p", 3))).toEqual(emptyQaDraft);
    localStorage.setItem(marker, String(Math.ceil((performance.timeOrigin + performance.now()) * 1000) + 1));
    expect(readQaDraft(person)).toEqual(emptyQaDraft);
    window.dispatchEvent(new Event("pageshow"));
    writeQaDraft(person, draft, old);
    expect(sessionStorage.getItem(person)).toBeNull();
  });

  it("clears legacy drafts on confirmation but does not infer logout from a recheck", () => {
    sessionStorage.setItem(person, JSON.stringify(draft));
    qaDraftWriter(person);
    window.dispatchEvent(new StorageEvent("storage", { key: "daily-brief:session-change", newValue: "recheck" }));
    expect(readQaDraft(person)).toEqual(draft);
    localStorage.setItem(marker, String(Math.ceil((performance.timeOrigin + performance.now()) * 1000) + 1));
    window.dispatchEvent(new StorageEvent("storage", { key: marker }));
    expect(sessionStorage.getItem(person)).toBeNull();
  });

  it("rechecks an initially denied store before saving new input", () => {
    const unavailable = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new DOMException("", "SecurityError"); });
    const editor = qaDraftWriter(person);
    writeQaDraft(person, draft, editor);
    expect(readQaDraft(person).text).toBe(draft.text);
    unavailable.mockRestore();
    writeQaDraft(person, { ...draft, text: "新的输入" }, editor);
    expect(JSON.parse(sessionStorage.getItem(person)!).text).toBe("新的输入");
  });

  it("relays a confirmed receipt after temporary storage failure without deleting subsequent drafts", () => {
    const editor = qaDraftWriter(person);
    writeQaDraft(person, draft, editor);
    const write = Storage.prototype.setItem;
    const blocked = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function(this: Storage, key, value) {
      if (this === localStorage) throw new DOMException("", "SecurityError");
      write.call(this, key, value);
    });
    revokeQaDrafts(owner);
    const receipt = sessionStorage.getItem(marker);
    expect(Number(receipt)).toBeGreaterThan(0);
    blocked.mockRestore();
    window.dispatchEvent(new Event("pageshow"));
    expect(localStorage.getItem(marker)).toBe(receipt);
    expect(sessionStorage.getItem(marker)).toBeNull();
    const newEditor = qaDraftWriter(person);
    writeQaDraft(person, draft, newEditor);
    sessionStorage.setItem(marker, receipt!);
    window.dispatchEvent(new Event("pageshow"));
    expect(readQaDraft(person)).toEqual(draft);
  });

  it("does not restore a previous document's draft before checking a fallback receipt", async () => {
    const value = { result: Math.floor((performance.timeOrigin + performance.now()) * 1000) };
    const db = { close: vi.fn(), transaction: () => {
      const tx = { objectStore: () => ({ get: () => value }), oncomplete: () => {} };
      queueMicrotask(() => { (value as typeof value & { onsuccess(): void }).onsuccess(); tx.oncomplete(); });
      return tx;
    } };
    vi.stubGlobal("indexedDB", { open: () => {
      const open = { result: db, onsuccess: () => {} };
      queueMicrotask(() => open.onsuccess());
      return open;
    } });
    sessionStorage.setItem(person, JSON.stringify(draft));
    const restore = vi.fn();
    resumeQaDraft(person, qaDraftWriter(person), restore);
    expect(restore).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(db.close).toHaveBeenCalled());
    expect(sessionStorage.getItem(person)).toBeNull();
    expect(restore).not.toHaveBeenCalled();
  });

  it("keeps local edits in memory if the shared stamp cannot be written", () => {
    const old = qaDraftWriter(person);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("", "QuotaExceededError"); });
    writeQaDraft(person, draft, old);
    expect(readQaDraft(person)).toEqual(draft);
    expect(sessionStorage.getItem(person)).toBeNull();
    revokeQaDrafts(owner);
    expect(readQaDraft(person)).toEqual(emptyQaDraft);
  });
});
