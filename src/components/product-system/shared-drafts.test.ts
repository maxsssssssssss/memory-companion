import { learningApi } from "@/lib/client/learning-api";
import { afterEach, expect, it, vi } from "vitest";
import { applyPrivateLogout, bindDraftSession, boundary, stopDraftSession } from "@/lib/client/draft-revocation";
import { FORMAL_NOTEBOOK_DRAFT_NAMESPACE } from "@/lib/client/date-companion-notebook-storage";
import { safeProductReturn } from "@/lib/domain/product-return";
import { activateQaDraftAccount, emptyQaDraft, qaDraftKey, qaDraftWriter, readQaDraft, revokeQaDrafts, watchQaDraftRevocation, writeQaDraft } from "../date-companion/companion-qa-drafts";
import { readMatterReading, saveMatterReading } from "../daily-reflection/thinking-matter-reading";

afterEach(() => {
  vi.unstubAllGlobals();
  stopDraftSession();
  localStorage.clear();
  sessionStorage.clear();
});

it("removes personal searches from login and nested recap links, retaining the private route shape and authorized selection", () => {
  expect(safeProductReturn("/date-companion/a/people?q=test&q=test2")).not.toContain("q=");
  expect(safeProductReturn("/date-companion/a/recap?interaction=sample")).toContain("interaction=sample");
  expect(safeProductReturn("//evil.invalid/")).toBeNull();
  for (const path of ["/date-companion/a/person", "/date-companion/a/people/ta"]) {
    const target = path + "?section=archive&q=private";
    expect(safeProductReturn(target)).toBe(path + "?section=archive");
    const back = new URLSearchParams({ interaction: "sample", returnTo: target });
    const recap = safeProductReturn("/date-companion/a/recap?" + back);
    expect(new URL(recap!, "http://localhost").searchParams.get("returnTo")).toBe(path + "?section=archive");
  }
});

it("retires daily drafts before unmount, including comparison, edits and legacy chat for this account only", () => {
  const account = "sample/a";
  localStorage.setItem("dailybrief.qa-paper.writer/" + encodeURIComponent(account), "damaged");
  const keys = ["reflection:think:comparison:", "daily-brief.thinking-reading.v1:", "daily-brief.reflection.reading.v1:"];
  for (const key of keys) {
    sessionStorage.setItem(key + "sample%2Fa:id", "private");
    sessionStorage.setItem(key + "sample%2Fab:id", "other");
  }
  const handoff = "daily-reflection:thinking-handoff:v2";
  sessionStorage.setItem(handoff, JSON.stringify({ accountId: account }));
  const draft = { draft: "draft", feedback: false, newHistory: false, progressOpen: false,
    messageTop: 0, progressTop: 0, follow: true, expanded: [] };
  saveMatterReading(account, "new", draft);
  expect(readMatterReading(account, "new")?.draft).toBe("draft");
  revokeQaDrafts(account);
  saveMatterReading(account, "new", draft);
  expect(readMatterReading(account, "new")).toBeUndefined();
  for (const key of keys) {
    expect(sessionStorage.getItem(key + "sample%2Fa:id")).toBeNull();
    expect(sessionStorage.getItem(key + "sample%2Fab:id")).toBe("other");
  }
  expect(sessionStorage.getItem(handoff)).toBeNull();
});

it("ignores a delayed copy of a confirmed logout after the same user has started a new draft", async () => {
  const owner = "same-user";
  await bindDraftSession(owner, () => true);
  const draft = { draft: "new", feedback: false, newHistory: false, progressOpen: false,
    messageTop: 0, progressTop: 0, follow: true, expanded: [] };
  const key = FORMAL_NOTEBOOK_DRAFT_NAMESPACE + ":" + owner + ":one";
  localStorage.setItem(key, "old");
  revokeQaDrafts(owner);
  const at = boundary(owner)!;
  expect(at).toBeGreaterThan(0);
  expect(localStorage.getItem(key)).toBeNull();
  await bindDraftSession(owner, () => true);
  localStorage.setItem(key, "new");
  saveMatterReading(owner, "new", draft);
  applyPrivateLogout(owner, at);
  expect(localStorage.getItem(key)).toBe("new");
  expect(readMatterReading(owner, "new")?.draft).toBe("new");
});

it("also writes the confirmed boundary for a peer without web storage or broadcasts", async () => {
  const put = vi.fn();
  const db = { close() {}, transaction: () => {
    const value = { result: 0, onsuccess() {} };
    const tx = { objectStore: () => ({ get: () => value, put }), oncomplete() {} };
    queueMicrotask(() => { value.onsuccess(); tx.oncomplete(); });
    return tx;
  }};
  vi.stubGlobal("indexedDB", { open: () => {
    const request = { result: db, onsuccess() {} };
    queueMicrotask(() => request.onsuccess());
    return request;
  }});
  revokeQaDrafts("asymmetric");
  await Promise.resolve();
  await Promise.resolve();
  expect(put).toHaveBeenCalledWith(boundary("asymmetric"), "asymmetric");
});

it.each(["focus", "resume"])("checks a confirmed daily logout on %s without a visibility or storage event", async event => {
  const account = event + "-receipt";
  const target = event === "focus" ? window : document;
  const key = "reflection:think:reading:" + account + ":new";
  const other = "reflection:think:reading:someone-else:new";
  vi.stubGlobal("BroadcastChannel", undefined);
  const stop = watchQaDraftRevocation();
  try {
    await bindDraftSession(account, () => true);
    sessionStorage.setItem(key, "old");
    sessionStorage.setItem(other, "other");
    receiptOnly(100);
    target.dispatchEvent(new Event(event));
    await vi.waitFor(() => expect(sessionStorage.getItem(key)).toBeNull());
    expect(sessionStorage.getItem(other)).toBe("other");
    await bindDraftSession(account, () => true);
    sessionStorage.setItem(key, "fresh");
    target.dispatchEvent(new Event(event));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(sessionStorage.getItem(key)).toBe("fresh");
  } finally { stop(); }
});

function receiptOnly(cutoff: number) {
  const db = { close() {}, transaction: () => {
    const value = { result: cutoff, onsuccess() {} };
    const tx = { objectStore: () => ({ get: () => value }), oncomplete() {} };
    queueMicrotask(() => { value.onsuccess(); tx.oncomplete(); });
    return tx;
  }};
  vi.stubGlobal("indexedDB", { open: () => {
    const request = { result: db, onsuccess() {} };
    queueMicrotask(() => request.onsuccess());
    return request;
  }});
}

it("retires live questions at sign-in when a visible peer could only record the receipt in IndexedDB", async () => {
  const account = "visible-peer";
  const key = qaDraftKey(account, "relationship", "sample");
  const stop = watchQaDraftRevocation();
  const old = qaDraftWriter(key);
  writeQaDraft(key, { ...emptyQaDraft, text: "原稿" }, old);
  expect(readQaDraft(key).text).toBe("原稿");
  const cutoff = old.since + 1;
  receiptOnly(cutoff);
  try {
    await bindDraftSession(account, () => true);
    activateQaDraftAccount(account);
    expect(readQaDraft(key).text).toBe("");
    expect(sessionStorage.getItem(key)).toBeNull();
    writeQaDraft(key, { ...emptyQaDraft, text: "新稿" }, qaDraftWriter(key));
    writeQaDraft(key, { ...emptyQaDraft, text: "迟到" }, old);
    await bindDraftSession(account, () => true);
    expect(readQaDraft(key).text).toBe("新稿");
  } finally { stop(); }
});

it.each(["open", "post"])("keeps a completed learning receipt if channel %s is denied", async failure => {
  vi.stubGlobal("BroadcastChannel", class {
    constructor() { if (failure === "open") throw new DOMException("", "SecurityError"); }
    postMessage() { throw new DOMException("", "SecurityError"); }
    close() {}
  });
  const fetch = vi.fn().mockResolvedValue(Response.json({ ok: true }));
  vi.stubGlobal("fetch", fetch);
  await expect(learningApi.deleteMaterial("sample", "document")).resolves.toEqual({ ok: true });
  expect(fetch).toHaveBeenCalledOnce();
});
