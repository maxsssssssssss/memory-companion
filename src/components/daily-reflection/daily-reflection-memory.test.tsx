import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DailyReflectionApiError, type DailyReflectionApi } from "@/lib/client/daily-reflection-api";
import type { DailyReflectionMemoryView } from "@/lib/domain/daily-reflection-memory-view";
import { DailyReflectionMemory, MemoryListContinuity } from "./daily-reflection-memory";

const navigation = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => navigation }));

const memory: DailyReflectionMemoryView = {
  id: "memory_1", cardId: "card_1", reflectionId: "reflection_1", recordingDate: "2026-08-13",
  memoryType: "decision", cardKind: "decision", epistemicStatus: "explicit_user_statement", epistemicCaution: null,
  title: "决定先完成一个小版本", content: "先把最小版本完成，再继续扩展。", sourceCount: 1,
  evidence: [{
    reflectionId: "reflection_1", cardId: "card_1", recordingDate: "2026-08-13", sourceOrigin: "user_reflection",
    sourceSegmentId: "segment_1", startSeconds: 4, endSeconds: 12, snippet: "我决定先完成一个小版本。"
  }]
};
const earlier = {
  ...memory, id: "memory_2", cardId: "card_2", reflectionId: "reflection_2", recordingDate: "2026-07-21",
  memoryType: "preference", title: "先看重点再展开细节",
  evidence: [{ ...memory.evidence[0]!, reflectionId: "reflection_2", cardId: "card_2", sourceSegmentId: "segment_2" }]
} satisfies DailyReflectionMemoryView;
const cardActive = { id: "card_1", memoryLifecycleStatus: "active", memoryLifecycleVersion: 3 };

function api(overrides: Partial<DailyReflectionApi> = {}) {
  return {
    listMemories: vi.fn(async () => ({ memories: [memory, earlier], total: 2 })),
    getMemory: vi.fn(async () => ({ memory })),
    getWorkingCard: vi.fn(async () => ({ card: cardActive })),
    getWorkingCardMemoryRevocation: vi.fn(),
    revokeWorkingCardMemory: vi.fn(async () => ({
      card: { id: "card_1" }, lifecycleStatus: "revoked", operation: { status: "completed" }, receipt: { cardId: "card_1" }
    })),
    ...overrides
  } as unknown as DailyReflectionApi;
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
    close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } }
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
});

describe("DailyReflectionMemory", () => {
  it("retains the filtered list for a route return and replaces it with the current active set", async () => {
    let finish!: (result: { memories: DailyReflectionMemoryView[]; total: number }) => void;
    const pending = new Promise<{ memories: DailyReflectionMemoryView[]; total: number }>(resolve => { finish = resolve; });
    const listMemories = vi.fn<DailyReflectionApi["listMemories"]>().mockResolvedValueOnce({ memories: [memory, earlier], total: 2 }).mockReturnValueOnce(pending);
    const client = api({ listMemories });
    const route = (id?: string) => <MemoryListContinuity>
      <DailyReflectionMemory api={client} memoryId={id} key={id ?? "list"} />
    </MemoryListContinuity>;
    const view = render(route());
    expect(screen.getByText("正在读取长期记忆")).toBeVisible();
    await screen.findByRole("link", { name: memory.title });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "decision" } });
    // The page component unmounts between the two routes; the memory layout stays.
    sessionStorage.setItem("daily-brief.reflection.memory.v1:local:list", JSON.stringify({
      query: "小版本", type: "decision", top: 0, focus: memory.id, expanded: false
    }));
    view.rerender(route(memory.id));
    await screen.findByRole("heading", { name: memory.title });
    view.rerender(route());
    expect(screen.queryByText("正在读取长期记忆")).not.toBeInTheDocument();
    expect(screen.getByRole("searchbox")).toHaveValue("小版本");
    expect(screen.getByRole("combobox")).toHaveValue("decision");
    expect(screen.getByText("2 条已生效 · 核对中")).toBeVisible();
    await waitFor(() => expect(screen.getByRole("link", { name: memory.title })).toHaveFocus());
    await act(async () => { finish({ memories: [earlier], total: 1 }); await pending; });
    expect(screen.queryByRole("link", { name: memory.title })).not.toBeInTheDocument();
    expect(screen.getByRole("searchbox")).toHaveFocus();
    expect(screen.getByText("0 条匹配")).toBeVisible();
    expect(listMemories).toHaveBeenCalledTimes(2);
  });

  it("excludes an unavailable detail from the return list even before revalidation resolves", async () => {
    const listMemories = vi.fn<DailyReflectionApi["listMemories"]>()
      .mockResolvedValueOnce({ memories: [memory, earlier], total: 2 }).mockImplementationOnce(() => new Promise(() => {}));
    const client = api({ listMemories, getMemory: vi.fn().mockRejectedValue(new DailyReflectionApiError(404, "missing")) });
    const route = (id?: string) => <MemoryListContinuity><DailyReflectionMemory api={client} key={id ?? "list"} memoryId={id} /></MemoryListContinuity>;
    const view = render(route());
    await screen.findByRole("link", { name: memory.title });
    view.rerender(route(memory.id));
    await screen.findByText("这条记忆暂时无法查看");
    expect(screen.queryByRole("link", { name: "查看录音文字" })).not.toBeInTheDocument();
    view.rerender(route());
    expect(screen.queryByRole("link", { name: memory.title })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: earlier.title })).toBeVisible();
  });

  it("ignores a late response after navigating to a different memory", async () => {
    let finishFirst!: (value: { memory: DailyReflectionMemoryView }) => void;
    const first = new Promise<{ memory: DailyReflectionMemoryView }>((resolve) => { finishFirst = resolve; });
    const getMemory = vi.fn<DailyReflectionApi["getMemory"]>().mockImplementationOnce(() => first).mockResolvedValue({ memory: earlier });
    const client = api({ getMemory });
    const view = render(<DailyReflectionMemory api={client} memoryId={memory.id} />);
    view.rerender(<DailyReflectionMemory api={client} memoryId={earlier.id} />);
    expect(await screen.findByRole("heading", { name: earlier.title })).toBeVisible();
    expect(getMemory.mock.calls[0]?.[1]?.aborted).toBe(true);
    await act(async () => { finishFirst({ memory }); await first; });
    expect(screen.queryByRole("heading", { name: memory.title })).not.toBeInTheDocument();
  });

  it("filters the complete list by text and type without repeating the newest rows", async () => {
    const client = api();
    render(<DailyReflectionMemory api={client} />);
    await screen.findByText("2 条已生效");
    expect(screen.getByRole("heading", { name: "2026 年 8 月" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "2026 年 7 月" })).toBeVisible();
    expect(screen.getByRole("link", { name: memory.title })).toHaveAttribute("href", "/reflection/memory/memory_1");
    const search = screen.getByRole("searchbox", { name: "搜索长期记忆" });
    fireEvent.change(search, { target: { value: "重点" } });
    expect(screen.getByRole("link", { name: earlier.title })).toBeVisible();
    expect(screen.queryByRole("link", { name: memory.title })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: "按类型筛选" }), { target: { value: "decision" } });
    expect(screen.getByRole("heading", { name: "没有找到相符的记忆" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "清除筛选" }));
    expect(search).toHaveFocus();
    expect(screen.getByRole("link", { name: memory.title })).toBeVisible();
    expect(client.listMemories).toHaveBeenCalledOnce();
    expect(client.revokeWorkingCardMemory).not.toHaveBeenCalled();
  });

  it("refreshes the visible list once and keeps its filter when an older read arrives after withdrawal", async () => {
    let hidden = false;
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
    const visibility = (next: boolean) => {
      hidden = next;
      fireEvent(document, new Event("visibilitychange"));
    };
    const original = { memories: [memory, earlier], total: 2 };
    let resolveOld!: (result: typeof original) => void;
    const delayed = new Promise<typeof original>((resolve) => { resolveOld = resolve; });
    const listMemories = vi.fn<DailyReflectionApi["listMemories"]>()
      .mockResolvedValueOnce(original).mockReturnValueOnce(delayed)
      .mockResolvedValue({ memories: [earlier], total: 1 });
    const client = api({ listMemories });
    render(<DailyReflectionMemory api={client} />);
    await screen.findByText("2 条已生效");
    const search = screen.getByRole("searchbox", { name: "搜索长期记忆" });
    search.focus();
    fireEvent.change(search, { target: { value: "决定先" } });
    visibility(true);
    visibility(false);
    visibility(true);
    visibility(false);
    fireEvent(window, new PageTransitionEvent("pageshow", { persisted: true }));
    await screen.findByText("1 条已生效");
    expect(listMemories).toHaveBeenCalledTimes(3);
    expect(listMemories.mock.calls[1]?.[0]?.aborted).toBe(true);
    await act(async () => { resolveOld(original); await delayed; });
    expect(screen.getByText("0 条匹配")).toBeVisible();
    expect(screen.queryByRole("link", { name: memory.title })).not.toBeInTheDocument();
    expect(search).toHaveValue("决定先");
    expect(search).toHaveFocus();
    expect(client.revokeWorkingCardMemory).not.toHaveBeenCalled();
  });

  it("restores search, type, scroll and row focus only for the current account", async () => {
    sessionStorage.setItem("daily-brief.reflection.memory.v1:account-a:list", JSON.stringify({
      query: "重点", type: "preference", top: 108, focus: earlier.id, expanded: false
    }));
    const client = api();
    const view = render(<DailyReflectionMemory accountId="account-a" api={client} />);
    const row = await screen.findByRole("link", { name: earlier.title });
    await waitFor(() => expect(row).toHaveFocus());
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 108, behavior: "instant" });
    expect(screen.getByRole("searchbox", { name: "搜索长期记忆" })).toHaveValue("重点");
    view.unmount();
    render(<DailyReflectionMemory accountId="account-b" api={client} />);
    expect(await screen.findByRole("link", { name: memory.title })).toBeVisible();
    expect(screen.getByRole("searchbox", { name: "搜索长期记忆" })).toHaveValue("");
  });

  it("opens only canonical evidence links and leaves unknown evidence nature distinct", async () => {
    const item = { ...memory, epistemicStatus: "unknown" as const, sourceCount: 2,
      evidence: [memory.evidence[0]!, earlier.evidence[0]!] };
    const client = api({ getMemory: vi.fn(async () => ({ memory: item })) });
    render(<DailyReflectionMemory api={client} memoryId={memory.id} />);
    expect(await screen.findByRole("heading", { name: memory.title })).toBeVisible();
    expect(screen.getByText("依据性质未确定")).toBeVisible();
    const disclosure = screen.getByRole("button", { name: "查看原话 · 2 段" });
    for (let i = 0; i < 3; i++) {
      fireEvent.click(disclosure);
      expect(disclosure).toHaveAttribute("aria-expanded", "true");
      expect(screen.getAllByRole("link", { name: "查看录音文字" }).map((link) => link.getAttribute("href"))).toEqual([
        "/reflection/sessions/reflection_1?segment=segment_1&fromMemory=memory_1",
        "/reflection/sessions/reflection_2?segment=segment_2&fromMemory=memory_1"
      ]);
      fireEvent.click(disclosure);
      expect(screen.queryByRole("link", { name: "查看录音文字" })).not.toBeInTheDocument();
    }
    expect(client.getWorkingCard).not.toHaveBeenCalled();
    expect(client.revokeWorkingCardMemory).not.toHaveBeenCalled();
  });

  it("does not render a false empty result while a read failed", async () => {
    const listMemories = vi.fn().mockRejectedValueOnce(new Error("private database details"))
      .mockResolvedValueOnce({ memories: [], total: 0 });
    render(<DailyReflectionMemory api={api({ listMemories })} />);
    expect(await screen.findByRole("heading", { name: "暂时读不到长期记忆" })).toBeVisible();
    expect(screen.queryByText("0 条已生效")).not.toBeInTheDocument();
    expect(screen.queryByText(/private database details/u)).not.toBeInTheDocument();
    const retry = screen.getByRole("button", { name: "重新读取" });
    retry.focus();
    fireEvent.click(retry);
    expect(await screen.findByRole("heading", { name: "还没有长期记忆" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "长期记忆" })).toHaveFocus();
    expect(listMemories).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["explicit_user_statement", "你明确表达过"],
    ["reported_event", "你记录过的经历"],
    ["ai_inference", "根据原话整理的推测"],
    ["unknown", "依据性质未确定"]
  ] as const)("describes the evidence disclosure with its source nature (%s)", async (epistemicStatus, description) => {
    const item = { ...memory, epistemicStatus, content: "你记录过的经历。\n\n这段是发布时的原文。" };
    render(<DailyReflectionMemory memoryId={item.id} api={api({ getMemory: vi.fn(async () => ({ memory: item })) })} />);
    expect(await screen.findByRole("heading", { name: item.title })).toBeVisible();
    expect(screen.getByRole("button", { name: "查看原话 · 1 段" })).toHaveAccessibleDescription(description);
    expect(screen.getByText(item.content, { normalizer: (s) => s })).toBeVisible();
    expect(screen.getByText("已长期记住")).toBeVisible();
  });

  it("returns keyboard focus to the back link when a foreground read removes an open source", async () => {
    let hidden = false;
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
    const getMemory = vi.fn<DailyReflectionApi["getMemory"]>().mockResolvedValueOnce({ memory })
      .mockRejectedValueOnce(new DailyReflectionApiError(404, "missing"));
    render(<DailyReflectionMemory api={api({ getMemory })} memoryId={memory.id} />);
    await screen.findByRole("heading", { name: memory.title });
    fireEvent.click(screen.getByRole("button", { name: "查看原话 · 1 段" }));
    screen.getByRole("link", { name: "查看录音文字" }).focus();
    hidden = true; fireEvent(document, new Event("visibilitychange"));
    hidden = false; fireEvent(document, new Event("visibilitychange"));
    await screen.findByRole("heading", { name: "这条记忆暂时无法查看" });
    expect(screen.queryByRole("link", { name: "查看录音文字" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "返回记忆列表" })).toHaveFocus();
  });

  it("waits for the completed matching receipt after one explicit withdrawal", async () => {
    const client = api();
    render(<DailyReflectionMemory api={client} memoryId={memory.id} />);
    await screen.findByRole("heading", { name: memory.title });
    fireEvent.click(screen.getByRole("button", { name: "撤回长期使用" }));
    const dialog = screen.getByRole("alertdialog", { name: "撤回这条长期记忆？" });
    expect(dialog.querySelector("p")).toHaveTextContent("只停止长期使用，卡片和原始复盘仍保留。");
    expect(screen.getByText("卡片和原始复盘仍保留。").closest("dialog")).toBe(dialog);
    expect(client.revokeWorkingCardMemory).not.toHaveBeenCalled();
    const confirm = within(dialog).getByRole("button", { name: "确认撤回" });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(await screen.findByRole("heading", { name: "已撤回长期使用" })).toBeVisible();
    expect(client.revokeWorkingCardMemory).toHaveBeenCalledExactlyOnceWith(
      "card_1", { expectedMemoryLifecycleVersion: 3, idempotencyKey: "daily-reflection-card-revoke:card_1:v3" }, expect.any(AbortSignal)
    );
    fireEvent.click(screen.getByRole("button", { name: "返回列表" }));
    expect(navigation.replace).toHaveBeenCalledWith("/reflection/memory");
  });

  it("keeps the snapshot readable when the outcome is unknown and checks it without resubmitting", async () => {
    const client = api({
      getWorkingCard: vi.fn().mockResolvedValueOnce({ card: cardActive })
        .mockRejectedValueOnce(new DailyReflectionApiError(503, "offline"))
        .mockResolvedValueOnce({ card: { ...cardActive, memoryLifecycleStatus: "revoked", memoryLifecycleVersion: 5 } }),
      revokeWorkingCardMemory: vi.fn().mockRejectedValueOnce(new Error("response lost"))
    });
    render(<DailyReflectionMemory api={client} memoryId={memory.id} />);
    await screen.findByRole("heading", { name: memory.title });
    fireEvent.click(screen.getByRole("button", { name: "撤回长期使用" }));
    fireEvent.click(screen.getByRole("button", { name: "确认撤回" }));
    await screen.findByText("暂时无法核对撤回状态。");
    expect(screen.getByText(memory.content)).toBeVisible();
    expect(screen.queryByText("已长期记住")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "核对撤回状态" }));
    expect(await screen.findByRole("heading", { name: "已撤回长期使用" })).toBeVisible();
    expect(client.revokeWorkingCardMemory).toHaveBeenCalledOnce();
  });
});
