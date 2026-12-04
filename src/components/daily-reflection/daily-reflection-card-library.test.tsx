import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createDailyReflectionApi, type DailyReflectionApi } from "@/lib/client/daily-reflection-api";
import type {
  DailyReflectionWorkingCardDetailResponse,
  DailyReflectionWorkingCardView
} from "@/lib/domain/daily-reflection-api";

import { DailyReflectionCardLibrary } from "./daily-reflection-card-library";

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

function card(
  status: "saved" | "archived" | "removed" = "saved",
  sourceUnavailable = false,
  overrides: Partial<DailyReflectionWorkingCardView> = {}
): DailyReflectionWorkingCardView {
  return { ...cardBase(), status, sourceUnavailable, ...overrides };
}

function cardBase(): DailyReflectionWorkingCardView {
  return {
    id: "card_1",
    sourceReflectionIds: ["reflection_1"],
    title: "散步后的洞察",
    content: "散步让我更容易整理思路。",
    cardKind: "insight" as const,
    evidenceIds: ["segment_1"],
    status: "saved" as const,
    importance: 0.8,
    novelty: 0.7,
    relatedCardIds: [],
    tags: ["散步"],
    visibility: "private" as const,
    sourceUnavailable: false,
    memoryLifecycleStatus: "not_admitted" as const,
    memoryLifecycleVersion: 0,
    memoryLifecycleUpdatedAt: null,
    version: 1,
    createdAt: "2026-08-13T08:00:00.000Z",
    updatedAt: "2026-08-13T08:00:00.000Z"
  };
}

function detail(
  status: "saved" | "archived" | "removed" = "saved",
  sourceUnavailable = false,
  overrides: Partial<DailyReflectionWorkingCardView> = {}
): DailyReflectionWorkingCardDetailResponse {
  return {
    card: {
      ...card(status, sourceUnavailable, overrides),
      evidence: sourceUnavailable ? [] : [{
        sourceSegmentId: overrides.id === "card_2" ? "segment_2" : "segment_1",
        uploadId: overrides.id === "card_2" ? "upload_2" : "upload_1",
        effectiveOrigin: "user_reflection" as const,
        startSeconds: 5,
        endSeconds: 12,
        text: overrides.id === "card_2"
          ? "我还想继续想清楚这个问题。"
          : "散步以后，我觉得思路更清楚了。"
      }]
    }
  };
}

function listResponse(cards: DailyReflectionWorkingCardView[]) {
  return { cards, total: cards.length, limit: 50, offset: 0 };
}

function cardTwo() {
  return card("saved", false, {
    id: "card_2",
    title: "还没回答的问题",
    content: "我为什么总是在事情快完成时改变方向？",
    cardKind: "question",
    evidenceIds: ["segment_2"],
    sourceReflectionIds: ["reflection_2"]
  });
}

function memoryProposal(overrides: Record<string, unknown> = {}) {
  return {
    id: "proposal_1",
    cardId: "card_1",
    reflectionId: "reflection_1",
    title: "散步后的洞察",
    cardKind: "insight",
    actionClaimed: false,
    memoryType: "summary",
    content: "散步让我更容易整理思路。",
    evidenceIds: ["segment_1"],
    evidenceSnapshots: [{
      sourceSegmentId: "segment_1",
      uploadId: "upload_1",
      startSeconds: 0,
      endSeconds: 8,
      effectiveOrigin: "user_reflection"
    }],
    riskFlags: [],
    subjectPersonId: null,
    importance: 0.8,
    durability: 0.8,
    novelty: 0.7,
    sensitivity: 0.1,
    epistemicStatus: "explicit_user_statement",
    epistemicCaution: null,
    status: "pending",
    policyVersion: "unassessed",
    score: 0,
    reasons: [],
    confirmationRequirements: [],
    memoryId: null,
    sourceOrigin: "user_reflection",
    recordingDate: "2026-08-13",
    version: 0,
    createdAt: "2026-08-13T08:00:00.000Z",
    updatedAt: "2026-08-13T08:00:00.000Z",
    admittedAt: null,
    ...overrides
  };
}

function eligibleLookup(actionClaimed = false): Awaited<ReturnType<DailyReflectionApi["getWorkingCardMemoryProposal"]>> {
  return { proposal: null, publicationStatus: null, revoked: false, actionClaimed, eligibility: { status: "eligible" } };
}

function testApi(fetcher: typeof fetch, overrides: Partial<DailyReflectionApi> = {}): DailyReflectionApi {
  return {
    ...createDailyReflectionApi(fetcher),
    getWorkingCardMemoryProposal: vi.fn(async () => eligibleLookup()),
    evaluateMemoryProposal: vi.fn(async () => ({
      status: "approved", proposal: memoryProposal({ status: "approved" }),
      memoryId: null, reasons: [], confirmationRequirements: []
    })) as DailyReflectionApi["evaluateMemoryProposal"],
    ...overrides
  };
}

function findReader(title: string) {
  return screen.findByRole("dialog", { name: (name) => name.replace(/\s/gu, "") === title.replace(/\s/gu, "") });
}

async function openCard(title = card().title) {
  fireEvent.click(await screen.findByRole("button", { name: `打开卡片：${title}` }));
  return findReader(title);
}

async function startRemember() {
  const dialog = await openCard();
  fireEvent.click(await within(dialog).findByRole("button", { name: "长期记住" }));
  return dialog;
}

async function confirmRemember() {
  fireEvent.click(await screen.findByRole("button", { name: "确认长期记住" }));
}

function publishedLookup(proposal: ReturnType<typeof memoryProposal>) {
  return { proposal, publicationStatus: "published", revoked: false, actionClaimed: false } as Awaited<ReturnType<DailyReflectionApi["getWorkingCardMemoryProposal"]>>;
}

const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal");
const originalCloseDialog = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "close");
const originalAnimate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "animate");
beforeEach(() => {
  window.history.replaceState({}, "", "/reflection/cards");
  window.sessionStorage.clear();
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: function(this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value: function(this: HTMLDialogElement) { this.open = false; this.dispatchEvent(new Event("close")); } });
  Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, value: vi.fn(() => ({ cancel: vi.fn() })) });
  vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal("CSS", { escape: (value: string) => value });
  vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
});

afterEach(() => {
  for (const [name, original] of [["showModal", originalShowModal], ["close", originalCloseDialog]] as const) {
    if (original) Object.defineProperty(HTMLDialogElement.prototype, name, original);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, name);
  }
  if (originalAnimate) Object.defineProperty(HTMLElement.prototype, "animate", originalAnimate);
  else Reflect.deleteProperty(HTMLElement.prototype, "animate");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("DailyReflectionCardLibrary", () => {
  it.each([
    { origin: { kind: "return", scope: "weekly", endDate: "2026-08-24" } as const, label: "返回回看", query: "fromReturn=weekly&endDate=2026-08-24" },
    { origin: { kind: "matter", id: "matter_1" } as const, label: "返回一起想", query: "fromThinkMatter=matter_1" },
  ])("preserves the $label route through card quotes and closing", async ({ origin, label, query }) => {
    const api = testApi(vi.fn(), {
      listWorkingCards: vi.fn(async () => listResponse([card()])),
      getWorkingCard: vi.fn(async () => detail())
    });
    const back = vi.fn();
    window.history.replaceState({}, "", "/reflection/cards/card_1?" + query);
    render(<DailyReflectionCardLibrary api={api} initialCardId="card_1" origin={origin} onReturnToOrigin={back} />);
    const reader = within(await findReader(card().title));
    fireEvent.click(await reader.findByRole("button", { name: /查看原话/u }));
    expect(reader.getByRole("link", { name: "查看完整文字稿" })).toHaveAttribute("href",
      "/reflection/sessions/reflection_1?segment=segment_1&fromCard=card_1&" + query);
    fireEvent.click(reader.getByRole("button", { name: label }));
    expect(back).toHaveBeenCalledOnce();
  });

  it.each([
    ["source_review_pending", /来源复盘待确认/u],
    ["source_review_excluded", /未列入来源复盘的长期使用范围/u]
  ] as const)("explains %s without attempting authorization and links the matching source", async (reason, copy) => {
    const getWorkingCardMemoryProposal = vi.fn<DailyReflectionApi["getWorkingCardMemoryProposal"]>().mockResolvedValue({
      proposal: null, publicationStatus: null, revoked: false, actionClaimed: false,
      eligibility: { status: "blocked", reason, reflectionId: "reflection_1" }
    });
    const createWorkingCardMemoryProposal = vi.fn<DailyReflectionApi["createWorkingCardMemoryProposal"]>();
    const api = testApi(vi.fn(), {
      listWorkingCards: vi.fn(async () => listResponse([card()])),
      getWorkingCard: vi.fn(async () => detail()),
      getWorkingCardMemoryProposal, createWorkingCardMemoryProposal
    });
    render(<DailyReflectionCardLibrary api={api} />);
    const dialog = await openCard();
    expect(await within(dialog).findByText(copy)).toBeVisible();
    expect(within(dialog).queryByRole("button", { name: "长期记住" })).not.toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: "查看来源复盘" })).toHaveAttribute("href", "/reflection/sessions/reflection_1?fromCard=card_1");
    expect(createWorkingCardMemoryProposal).not.toHaveBeenCalled();
  });

  it("describes recap-only exclusion using the matching confirmation and keeps the source as a read-only entry", async () => {
    const api = testApi(vi.fn(), {
      listWorkingCards: vi.fn(async () => listResponse([card()])),
      getWorkingCard: vi.fn(async () => detail()),
      getWorkingCardMemoryProposal: vi.fn<DailyReflectionApi["getWorkingCardMemoryProposal"]>().mockResolvedValue({
        ...eligibleLookup(),
        eligibility: { status: "blocked", reason: "source_review_excluded", reflectionId: "reflection_1", sourceSaveIntent: "recap_only" }
      }),
      createWorkingCardMemoryProposal: vi.fn()
    });
    render(<DailyReflectionCardLibrary api={api} />);
    const dialog = within(await openCard());
    expect(await dialog.findByText(/这次只完成了复盘，未开启长期使用/u)).toBeVisible();
    expect(dialog.getByRole("link", { name: "查看来源复盘" })).toBeVisible();
    expect(dialog.queryByRole("button", { name: /长期记住|重新确认/u })).not.toBeInTheDocument();
    expect(api.createWorkingCardMemoryProposal).not.toHaveBeenCalled();
  });

  it("fails closed during the first read, on error, and when the service omits eligibility until a read-only retry confirms it", async () => {
    type Lookup = Awaited<ReturnType<DailyReflectionApi["getWorkingCardMemoryProposal"]>>;
    let fail!: (cause: Error) => void;
    const initial = new Promise<Lookup>((_resolve, reject) => { fail = reject; });
    const api = testApi(vi.fn(), {
      listWorkingCards: vi.fn(async () => listResponse([card()])),
      getWorkingCard: vi.fn(async () => detail()),
      getWorkingCardMemoryProposal: vi.fn<DailyReflectionApi["getWorkingCardMemoryProposal"]>()
        .mockReturnValueOnce(initial).mockResolvedValueOnce({ ...eligibleLookup(), eligibility: undefined }).mockResolvedValue(eligibleLookup()),
      createWorkingCardMemoryProposal: vi.fn()
    });
    render(<DailyReflectionCardLibrary api={api} />);
    const dialog = within(await openCard());
    expect(await dialog.findByText("正在核对")).toBeVisible();
    expect(dialog.queryByRole("button", { name: "长期记住" })).not.toBeInTheDocument();
    await act(async () => { fail(new Error("lookup unavailable")); });
    expect(await dialog.findByText("读取失败")).toBeVisible();
    expect(dialog.queryByText("暂不可长期使用")).not.toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: "重新核对状态" }));
    expect(await dialog.findByText("资格暂未核实")).toBeVisible();
    expect(dialog.queryByRole("button", { name: "长期记住" })).not.toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: "重新核对状态" }));
    expect(await dialog.findByRole("button", { name: "长期记住" })).toBeVisible();
    expect(api.createWorkingCardMemoryProposal).not.toHaveBeenCalled();
  });

  it.each([
    ["active", null, false, "已接纳，待核对发布", "撤回长期使用"],
    ["active", "unpublished", false, "正在发布", "撤回长期使用"],
    ["active", "published", false, "已长期记住", "撤回长期使用"],
    ["revocation_requested", "published", false, "撤回中", "继续撤回"],
    ["revocation_requested", "deleted", true, "已撤回", null]
  ] as const)("gives the current formal memory lifecycle precedence over source eligibility (%s, %s)", async (memoryLifecycleStatus, publicationStatus, revoked, label, action) => {
    const item = { ...card(), memoryLifecycleStatus };
    const admitted = memoryProposal({ status: "admitted", memoryId: "memory_1", admittedAt: "2026-08-13T08:01:00.000Z" });
    const api = testApi(vi.fn(), {
      listWorkingCards: vi.fn(async () => listResponse([item])),
      getWorkingCard: vi.fn(async () => detail("saved", false, item)),
      getWorkingCardMemoryProposal: vi.fn(async () => ({
        ...publishedLookup(admitted), publicationStatus, revoked,
        eligibility: { status: "blocked" as const, reason: "source_review_pending" as const, reflectionId: "reflection_1" }
      })),
      createWorkingCardMemoryProposal: vi.fn(), revokeWorkingCardMemory: vi.fn()
    });
    render(<DailyReflectionCardLibrary api={api} />);
    const dialog = within(await openCard());
    expect(await dialog.findByText(label)).toBeVisible();
    if (action) expect(await dialog.findByRole("button", { name: action })).toBeVisible();
    else expect(dialog.queryByRole("button", { name: /撤回/u })).not.toBeInTheDocument();
    expect(dialog.queryByRole("link", { name: "查看来源复盘" })).not.toBeInTheDocument();
    expect(dialog.queryByRole("button", { name: "长期记住" })).not.toBeInTheDocument();
    expect(api.createWorkingCardMemoryProposal).not.toHaveBeenCalled();
    expect(api.revokeWorkingCardMemory).not.toHaveBeenCalled();
  });

  it("rechecks a published card on foreground and a late lookup cannot undo its withdrawal", async () => {
    const published = publishedLookup(memoryProposal({ status: "admitted" }));
    let release!: (value: typeof published) => void;
    const getWorkingCardMemoryProposal = vi.fn<DailyReflectionApi["getWorkingCardMemoryProposal"]>()
      .mockResolvedValueOnce(published).mockRejectedValueOnce(new Error("lookup unavailable"))
      .mockReturnValueOnce(new Promise(resolve => { release = resolve; }))
      .mockResolvedValue({ ...published, revoked: true });
    const api = testApi(vi.fn(), { listWorkingCards: vi.fn(async () => listResponse([card()])),
      getWorkingCard: vi.fn(async () => detail("saved", false, { memoryLifecycleStatus: "active" })),
      getWorkingCardMemoryProposal, revokeWorkingCardMemory: vi.fn() });
    render(<DailyReflectionCardLibrary api={api} />);
    const dialog = within(await openCard());
    expect(await dialog.findByText("已长期记住")).toBeVisible();
    fireEvent(document, new Event("visibilitychange"));
    expect(await dialog.findByText("读取失败")).toBeVisible();
    expect(dialog.queryByText("已长期记住")).not.toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: "重新核对状态" }));
    fireEvent(document, new Event("visibilitychange"));
    expect(await dialog.findByText("已撤回")).toBeVisible();
    await act(async () => { release(published); });
    expect(dialog.getByText("已撤回")).toBeVisible();
    expect(dialog.queryByRole("button", { name: "撤回长期使用" })).not.toBeInTheDocument();
    expect(api.revokeWorkingCardMemory).not.toHaveBeenCalled();
  });

  it("uses a read-only check after a lost withdrawal response and keeps the re-read working card", async () => {
    const published = publishedLookup(memoryProposal({ status: "admitted" }));
    const api = testApi(vi.fn(), { listWorkingCards: vi.fn(async () => listResponse([card()])),
      getWorkingCard: vi.fn(async () => detail("saved", false, { memoryLifecycleStatus: "active" })),
      getWorkingCardMemoryProposal: vi.fn<DailyReflectionApi["getWorkingCardMemoryProposal"]>()
        .mockResolvedValueOnce(published).mockRejectedValueOnce(new Error("read unavailable")).mockResolvedValue({ ...published, revoked: true }),
      revokeWorkingCardMemory: vi.fn().mockRejectedValue(new Error("lost response")) });
    render(<DailyReflectionCardLibrary api={api} />);
    const dialog = within(await openCard());
    fireEvent.click(await dialog.findByRole("button", { name: "撤回长期使用" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "确认撤回" }));
    expect(await dialog.findByText("撤回结果待核对")).toBeVisible();
    expect(dialog.queryByText("已撤回")).not.toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: "重新核对状态" }));
    expect(await dialog.findByText("已撤回")).toBeVisible();
    expect(dialog.getByRole("button", { name: "修改卡片" })).toBeVisible();
    expect(api.revokeWorkingCardMemory).toHaveBeenCalledOnce();
  });

  it("does not reopen a forbidden reader when an older edit acknowledgement arrives", async () => {
    let denied = false;
    let release!: (value: DailyReflectionWorkingCardDetailResponse) => void;
    const fetcher = vi.fn<typeof fetch>(async (input) => String(input).includes("?")
      ? jsonResponse(listResponse([card()])) : denied ? jsonResponse({ error: "forbidden" }, 403) : jsonResponse(detail()));
    const api = testApi(fetcher, { updateWorkingCard: vi.fn(() => new Promise<DailyReflectionWorkingCardDetailResponse>(resolve => { release = resolve; })) });
    render(<DailyReflectionCardLibrary api={api} />);
    const element = await openCard();
    const dialog = within(element);
    fireEvent.click(await dialog.findByRole("button", { name: "修改卡片" }));
    fireEvent.change(dialog.getByLabelText("编辑卡片正文"), { target: { value: "保留本地草稿" } });
    fireEvent.click(dialog.getByRole("button", { name: "保存修改" }));
    denied = true;
    fireEvent(document, new Event("visibilitychange"));
    expect(await dialog.findByRole("button", { name: "重新尝试" })).toBeVisible();
    await act(async () => { release(detail("saved", false, { version: 2, content: "保留本地草稿" })); });
    expect(dialog.queryByText("已保存")).not.toBeInTheDocument();
    expect(dialog.queryByRole("button", { name: /查看原话/ })).not.toBeInTheDocument();
    expect(dialog.queryByText(card().title)).not.toBeInTheDocument();
  });

  it.each([false, true])("offers an ID-only Together-thinking entry only while the saved source is available (%s)", async sourceUnavailable => {
    const client = testApi(vi.fn(), {
      listWorkingCards: vi.fn(async () => listResponse([card("saved", sourceUnavailable)])),
      getWorkingCard: vi.fn(async () => detail("saved", sourceUnavailable)),
      getWorkingCardMemoryProposal: vi.fn<DailyReflectionApi["getWorkingCardMemoryProposal"]>(() => new Promise(() => undefined)),
    });
    render(<DailyReflectionCardLibrary api={client} initialCardId="card_1" />);
    const dialog = await findReader(card().title);
    if (sourceUnavailable) {
      expect(await within(dialog).findByRole("button", { name: "查看原话" })).toBeVisible();
      expect(within(dialog).queryByRole("link", { name: "一起想" })).not.toBeInTheDocument();
    }
    else {
      const entry = await within(dialog).findByRole("link", { name: "一起想" });
      expect(entry).toHaveAttribute("href", "/reflection/think?card=card_1");
      expect(entry.getAttribute("href")).not.toContain(card().content);
      expect(entry.getAttribute("href")).not.toContain(card().title);
    }
  });

  it("ignores an aborted list response after the sort request changes", async () => {
    let finishFirst!: (value: ReturnType<typeof listResponse>) => void;
    const first = new Promise<ReturnType<typeof listResponse>>((resolve) => { finishFirst = resolve; });
    const listWorkingCards = vi.fn<DailyReflectionApi["listWorkingCards"]>()
      .mockImplementationOnce(() => first)
      .mockResolvedValue(listResponse([cardTwo()]));
    render(<DailyReflectionCardLibrary api={testApi(vi.fn(), { listWorkingCards })} />);
    fireEvent.click(screen.getByRole("button", { name: "筛选" }));
    fireEvent.change(screen.getByRole("combobox", { name: "卡片排序" }), { target: { value: "created_asc" } });
    fireEvent.click(screen.getByRole("button", { name: "应用筛选" }));
    expect(await screen.findByRole("button", { name: `打开卡片：${cardTwo().title}` })).toBeVisible();
    expect(listWorkingCards.mock.calls[0]?.[1]?.aborted).toBe(true);
    await act(async () => { finishFirst(listResponse([card()])); await first; });
    expect(screen.getByRole("button", { name: `打开卡片：${cardTwo().title}` })).toBeVisible();
    expect(screen.queryByRole("button", { name: `打开卡片：${card().title}` })).not.toBeInTheDocument();
  });

  it("appends a real server offset and only shows counts and cards for the submitted query", async () => {
    const initial = Array.from({ length: 24 }, (_, index) => card("saved", false, { id: `card_${index + 10}`, title: `样本 ${index + 1}` }));
    let finishRefresh!: (value: ReturnType<typeof listResponse>) => void;
    const refresh = new Promise<ReturnType<typeof listResponse>>((resolve) => { finishRefresh = resolve; });
    const listWorkingCards = vi.fn<DailyReflectionApi["listWorkingCards"]>()
      .mockResolvedValueOnce({ cards: initial, total: 25, limit: 24, offset: 0 })
      .mockResolvedValueOnce({ cards: [cardTwo()], total: 25, limit: 24, offset: 24 })
      .mockImplementationOnce(() => refresh);
    render(<DailyReflectionCardLibrary api={testApi(vi.fn(), { listWorkingCards })} />);

    fireEvent.click(await screen.findByRole("button", { name: "继续加载" }));
    expect(await screen.findByRole("button", { name: `打开卡片：${cardTwo().title}` })).toBeVisible();
    expect(screen.getByRole("button", { name: "打开卡片：样本 1" })).toBeVisible();
    expect(listWorkingCards.mock.calls[1]?.[0]).toMatchObject({ offset: 24, limit: 24 });
    expect(screen.queryByRole("button", { name: "继续加载" })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("搜索卡片"), { target: { value: "不存在" } });
    fireEvent.click(screen.getByRole("button", { name: "搜索" }));
    expect(listWorkingCards.mock.calls[2]?.[0]).toMatchObject({ offset: 0, limit: 24, query: "不存在" });
    expect(screen.getByText("正在刷新卡片…")).toBeVisible();
    expect(screen.queryByLabelText("25 张卡片")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "打开卡片：样本 1" })).not.toBeInTheDocument();
    expect(screen.queryByText("没有符合条件的卡片")).not.toBeInTheDocument();
    await act(async () => { finishRefresh({ cards: [], total: 0, limit: 24, offset: 0 }); await refresh; });
    expect(await screen.findByRole("heading", { name: "没有符合条件的卡片" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "卡片库还是空的" })).not.toBeInTheDocument();
  });

  it("reads and edits the card while its memory status is still pending", async () => {
    const getWorkingCardMemoryProposal = vi.fn<DailyReflectionApi["getWorkingCardMemoryProposal"]>(
      () => new Promise(() => undefined)
    );
    const client = testApi(vi.fn(), {
      listWorkingCards: vi.fn(async () => listResponse([card()])),
      getWorkingCard: vi.fn(async () => detail()),
      getWorkingCardMemoryProposal
    });
    render(<DailyReflectionCardLibrary api={client} initialCardId="card_1" />);
    const dialog = await findReader(card().title);
    expect(within(dialog).getByText(card().content)).toBeVisible();
    fireEvent.click(within(dialog).getByRole("button", { name: "修改卡片" }));
    expect(within(dialog).getByDisplayValue(card().content)).toBeVisible();
    expect(getWorkingCardMemoryProposal).toHaveBeenCalledTimes(1);
  });

  it("opens a direct deep link over the Card Library and keeps Canonical Evidence", async () => {
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const path = String(input);
      if (path.startsWith("/api/daily-reflections/cards?")) return jsonResponse(listResponse([card()]));
      if (path === "/api/daily-reflections/cards/card_1" && init?.method === "GET") return jsonResponse(detail());
      return jsonResponse({ error: "not_found" }, 404);
    });

    render(<DailyReflectionCardLibrary api={testApi(fetcher)} initialCardId="card_1" />);

    const dialog = await findReader("散步后的洞察");
    expect(dialog).toHaveAttribute("open");
    expect(document.querySelector("main h1")).toHaveTextContent("卡片");
    expect(await screen.findByRole("button", { name: "打开卡片：散步后的洞察" })).toHaveAttribute(
      "aria-expanded",
      "true"
    );
    fireEvent.click(await within(dialog).findByRole("button", { name: "查看原话 · 1 段" }));
    expect(await within(dialog).findByText("散步以后，我觉得思路更清楚了。")).toBeVisible();
    expect(within(dialog).getByRole("link", { name: "查看完整文字稿" })).toHaveAttribute("href", "/reflection/sessions/reflection_1?segment=segment_1&fromCard=card_1");
    expect(window.location.pathname).toBe("/reflection/cards/card_1");
    expect(fetcher.mock.calls.filter(([path, init]) => String(path) === "/api/daily-reflections/cards/card_1" && init?.method === "GET")).toHaveLength(1);
  });

  it("links each mapped quote to its own transcript and avoids guessing a link for unmapped evidence", async () => {
    const first = detail().card.evidence[0]!;
    const multi = {
      ...detail("saved", false, { sourceReflectionIds: ["reflection_1", "reflection_2"], evidenceIds: ["segment_1", "segment_2", "segment_3"] }).card,
      evidence: [
        { ...first, sourceReflectionId: "reflection_1", speaker: "speaker_1", speakerDisplayName: "讲述者" },
        { ...first, sourceReflectionId: "reflection_2", speaker: "speaker_2", sourceSegmentId: "segment_2", uploadId: "upload_2", text: "另一段录音原话。" },
        { ...first, sourceSegmentId: "segment_3", uploadId: "upload_3", text: "这段没有明确的全文映射。" }
      ]
    };
    const api = testApi(vi.fn(), {
      listWorkingCards: vi.fn(async () => listResponse([card()])),
      getWorkingCard: vi.fn(async () => ({ card: multi }))
    });
    render(<DailyReflectionCardLibrary api={api} initialCardId={multi.id} />);
    const dialog = await findReader(multi.title);
    fireEvent.click(await within(dialog).findByRole("button", { name: "查看原话 · 3 段" }));
    const links = within(dialog).getAllByRole("link", { name: "查看完整文字稿" });
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/reflection/sessions/reflection_1?segment=segment_1&fromCard=card_1",
      "/reflection/sessions/reflection_2?segment=segment_2&fromCard=card_1"
    ]);
    expect(within(dialog).getByText(/讲述者 ·/u)).toBeVisible();
    expect(within(dialog).getByText(/说话人 2 ·/u)).toBeVisible();
    expect(within(dialog).getByText("这段没有明确的全文映射。")).toBeVisible();
  });

  it("restarts a direct deep-link detail request after StrictMode effect cleanup", async () => {
    let detailCalls = 0;
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const path = String(input);
      if (path.startsWith("/api/daily-reflections/cards?")) return jsonResponse(listResponse([card()]));
      if (path === "/api/daily-reflections/cards/card_1" && init?.method === "GET") {
        detailCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 12));
        return jsonResponse(detail());
      }
      return jsonResponse({ error: "not_found" }, 404);
    });

    render(
      <StrictMode>
        <DailyReflectionCardLibrary api={testApi(fetcher)} initialCardId="card_1" />
      </StrictMode>
    );

    const dialog = await findReader("散步后的洞察");
    expect(await within(dialog).findByRole("button", { name: "修改卡片" })).toBeVisible();
    expect(detailCalls).toBeGreaterThanOrEqual(2);
    expect(window.location.pathname).toBe("/reflection/cards/card_1");
  });

  it("opens from the Card, updates the URL, closes with Back, and restores focus", async () => {
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const path = String(input);
      if (path.startsWith("/api/daily-reflections/cards?")) return jsonResponse(listResponse([card()]));
      if (path === "/api/daily-reflections/cards/card_1" && init?.method === "GET") return jsonResponse(detail());
      return jsonResponse({ error: "not_found" }, 404);
    });
    render(<DailyReflectionCardLibrary api={testApi(fetcher)} />);

    const trigger = await screen.findByRole("button", { name: "打开卡片：散步后的洞察" });
    trigger.focus();
    fireEvent.click(trigger, { detail: 1 });

    const dialog = await findReader("散步后的洞察");
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "返回卡片" })).toHaveFocus());
    expect(window.location.pathname).toBe("/reflection/cards/card_1");
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(trigger.closest("article")).toHaveAttribute("data-current", "true");

    fireEvent.click(within(dialog).getByRole("button", { name: "返回卡片" }), { detail: 1 });

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "散步后的洞察" })).not.toBeInTheDocument());
    await waitFor(() => expect(trigger).toHaveFocus());
    await waitFor(() => expect(window.location.pathname).toBe("/reflection/cards"));
    expect(dialog).not.toHaveAttribute("open");
  });

  it("uses one dialog while route history switches Cards, then Escape closes it", async () => {
    const first = card();
    const second = cardTwo();
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const path = String(input);
      if (path.startsWith("/api/daily-reflections/cards?")) return jsonResponse(listResponse([first, second]));
      if (path === "/api/daily-reflections/cards/card_1" && init?.method === "GET") return jsonResponse(detail());
      if (path === "/api/daily-reflections/cards/card_2" && init?.method === "GET") return jsonResponse(detail("saved", false, second));
      return jsonResponse({ error: "not_found" }, 404);
    });
    render(<DailyReflectionCardLibrary api={testApi(fetcher)} />);

    fireEvent.click(await screen.findByRole("button", { name: "打开卡片：散步后的洞察" }));
    expect(await findReader("散步后的洞察")).toBeVisible();

    window.history.pushState({ __dailyReflectionCardOverlay: "card_2" }, "", "/reflection/cards/card_2");
    act(() => window.dispatchEvent(new PopStateEvent("popstate")));
    const dialog = await findReader("还没回答的问题");
    expect(screen.getAllByRole("dialog")).toHaveLength(1);

    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(await findReader("散步后的洞察")).toBeVisible();
    expect(window.location.pathname).toBe("/reflection/cards/card_1");
    window.history.replaceState({}, "", "/reflection/cards");
  });

  it("browser Back closes an expanded Card without losing the Library", async () => {
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const path = String(input);
      if (path.startsWith("/api/daily-reflections/cards?")) return jsonResponse(listResponse([card()]));
      if (path === "/api/daily-reflections/cards/card_1" && init?.method === "GET") return jsonResponse(detail());
      return jsonResponse({ error: "not_found" }, 404);
    });
    render(<DailyReflectionCardLibrary api={testApi(fetcher)} />);
    fireEvent.click(await screen.findByRole("button", { name: "打开卡片：散步后的洞察" }));
    expect(await findReader("散步后的洞察")).toBeVisible();

    window.history.replaceState({}, "", "/reflection/cards");
    act(() => window.dispatchEvent(new PopStateEvent("popstate")));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("heading", { name: "卡片" })).toBeVisible();
  });

  it("keeps the error state distinct from an empty Library and retries safely", async () => {
    let listCalls = 0;
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      if (!String(input).startsWith("/api/daily-reflections/cards?")) {
        return jsonResponse({ error: "not_found" }, 404);
      }
      listCalls += 1;
      return listCalls === 1
        ? jsonResponse({ error: "daily_reflection_cards_unavailable" }, 503)
        : jsonResponse(listResponse([card()]));
    });
    render(<DailyReflectionCardLibrary api={testApi(fetcher)} />);

    const alert = await screen.findByRole("alert");
    expect(screen.queryByText("卡片库还是空的")).not.toBeInTheDocument();
    fireEvent.click(within(alert).getByRole("button", { name: "重试" }));

    expect(await screen.findByRole("button", { name: "打开卡片：散步后的洞察" })).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(listCalls).toBe(2);
  });

  it("searches, sorts, filters, and applies the four-type presentation mapping", async () => {
    const legacyEvent = card("saved", false, {
      id: "card_event",
      title: "一段值得留下的经历",
      cardKind: "event"
    });
    const question = cardTwo();
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      if (String(input).startsWith("/api/daily-reflections/cards?")) {
        const group = new URL(String(input), "http://localhost").searchParams.get("typeGroup");
        return jsonResponse(listResponse(group === "insight" ? [card(), legacyEvent]
          : group === "question" ? [question] : group ? [] : [card(), legacyEvent, question]));
      }
      return jsonResponse({ error: "not_found" }, 404);
    });
    render(<DailyReflectionCardLibrary api={testApi(fetcher)} now={() => new Date("2026-08-24T00:00:00.000Z")} />);

    expect(await screen.findByLabelText("3 张卡片")).toBeVisible();
    const allTab = screen.getByRole("tab", { name: "全部" });
    allTab.focus();
    fireEvent.keyDown(allTab, { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: "洞察" })).toHaveFocus();
    expect(screen.getByRole("tab", { name: "洞察" })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByLabelText("2 张卡片")).toBeVisible();
    expect(screen.getByRole("button", { name: `打开卡片：${legacyEvent.title}` })).toBeVisible();
    fireEvent.keyDown(screen.getByRole("tab", { name: "洞察" }), { key: "End" });
    expect(screen.getByRole("tab", { name: "行动" })).toHaveFocus();
    fireEvent.click(screen.getByRole("tab", { name: "问题" }));
    expect(await screen.findByRole("button", { name: "打开卡片：还没回答的问题" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "打开卡片：散步后的洞察" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "筛选" }));
    fireEvent.change(screen.getByLabelText("卡片排序"), { target: { value: "title_asc" } });
    fireEvent.change(screen.getByLabelText("按状态筛选"), { target: { value: "removed" } });
    fireEvent.change(screen.getByLabelText("按创建时间筛选"), { target: { value: "30d" } });
    fireEvent.click(screen.getByRole("button", { name: "应用筛选" }));
    fireEvent.change(screen.getByLabelText("搜索卡片"), { target: { value: "散步" } });
    fireEvent.click(screen.getByRole("button", { name: "搜索" }));
    await waitFor(() => {
      const listCall = [...fetcher.mock.calls].reverse().find(([path]) => String(path).includes("cards?"));
      expect(String(listCall?.[0])).toContain("status=removed");
      expect(String(listCall?.[0])).toContain("sort=title_asc");
      expect(String(listCall?.[0])).toContain("q=%E6%95%A3%E6%AD%A5");
      expect(String(listCall?.[0])).toContain("from=2026-07-25T00%3A00%3A00.000Z");
      expect(String(listCall?.[0])).toContain("typeGroup=question");
      expect(String(listCall?.[0])).toContain("offset=0");
    });
  });

  it("shows independent Memory consent in the detail and creates and admits once", async () => {
    let current = detail();
    const admitted = memoryProposal({
      status: "admitted",
      policyVersion: "daily_reflection_memory_proposal_policy_v1",
      score: 0.82,
      reasons: ["policy_threshold_met"],
      memoryId: "memory_1",
      version: 3,
      admittedAt: "2026-08-13T08:01:00.000Z"
    });
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const path = String(input);
      if (path.startsWith("/api/daily-reflections/cards?")) {
        const { evidence: _evidence, ...summary } = current.card;
        return jsonResponse(listResponse([summary]));
      }
      if (path === "/api/daily-reflections/cards/card_1" && init?.method === "GET") {
        return jsonResponse(current);
      }
      if (path.endsWith("/cards/card_1/memory-proposals")) {
        return jsonResponse({ proposal: memoryProposal(), reused: false }, 201);
      }
      if (path.endsWith("/memory-proposals/proposal_1/admit")) {
        current = {
          card: {
            ...current.card,
            memoryLifecycleStatus: "active",
            memoryLifecycleVersion: 1,
            memoryLifecycleUpdatedAt: "2026-08-13T08:01:00.000Z"
          }
        };
        return jsonResponse({
          status: "admitted",
          proposal: admitted,
          memoryId: "memory_1",
          reasons: ["policy_threshold_met"],
          confirmationRequirements: []
        });
      }
      return jsonResponse({ error: "not_found" }, 404);
    });
    const getWorkingCardMemoryProposal = vi.fn<DailyReflectionApi["getWorkingCardMemoryProposal"]>(async () =>
      current.card.memoryLifecycleStatus === "active" ? publishedLookup(admitted)
        : eligibleLookup());
    render(<DailyReflectionCardLibrary api={testApi(fetcher, { getWorkingCardMemoryProposal })} />);

    expect(await screen.findByRole("button", { name: "打开卡片：散步后的洞察" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "长期记住" })).not.toBeInTheDocument();
    const dialog = await startRemember();
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
    await confirmRemember();

    expect(await within(dialog).findByText("已长期记住")).toBeVisible();
    expect(fetcher.mock.calls.filter(([path]) => String(path).endsWith("/cards/card_1/memory-proposals")))
      .toHaveLength(1);
    expect(fetcher.mock.calls.filter(([path]) => String(path).endsWith("/memory-proposals/proposal_1/admit")))
      .toHaveLength(1);
  });

  it("continues the same Proposal after explicit inference confirmation", async () => {
    const requirement = {
      code: "acknowledge_inference" as const,
      resolution: "acknowledgement" as const
    };
    const waiting = memoryProposal({
      policyVersion: "daily_reflection_memory_proposal_policy_v2",
      reasons: ["confirmation_required:acknowledge_inference"],
      confirmationRequirements: [requirement],
      version: 1
    });
    const admitted = memoryProposal({
      status: "admitted",
      policyVersion: "daily_reflection_memory_proposal_policy_v2",
      reasons: ["user_confirmation:acknowledge_inference"],
      confirmationRequirements: [],
      memoryId: "memory_1",
      version: 3,
      admittedAt: "2026-08-13T08:01:00.000Z"
    });
    let admitAttempt = 0;
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const path = String(input);
      if (path.startsWith("/api/daily-reflections/cards?")) return jsonResponse(listResponse([card()]));
      if (path === "/api/daily-reflections/cards/card_1" && init?.method === "GET") return jsonResponse(detail());
      if (path.endsWith("/cards/card_1/memory-proposals")) {
        return jsonResponse({ proposal: memoryProposal(), reused: false }, 201);
      }
      if (path.endsWith("/memory-proposals/proposal_1/admit")) {
        admitAttempt += 1;
        if (admitAttempt === 1) {
          return jsonResponse({
            status: "needs_confirmation",
            proposal: waiting,
            memoryId: null,
            reasons: waiting.reasons,
            confirmationRequirements: [requirement]
          });
        }
        expect(JSON.parse(String(init?.body))).toEqual({
          expectedVersion: 1,
          acknowledgements: ["acknowledge_inference"]
        });
        return jsonResponse({
          status: "admitted",
          proposal: admitted,
          memoryId: "memory_1",
          reasons: admitted.reasons,
          confirmationRequirements: []
        });
      }
      return jsonResponse({ error: "not_found" }, 404);
    });
    render(<DailyReflectionCardLibrary api={testApi(fetcher, {
      getWorkingCardMemoryProposal: vi.fn<DailyReflectionApi["getWorkingCardMemoryProposal"]>(async () => admitAttempt === 2
        ? publishedLookup(admitted) : eligibleLookup())
    })} />);

    const dialog = await startRemember();
    await confirmRemember();
    const warning = await screen.findByRole("alertdialog", { name: "长期记住前再确认" });
    const checkbox = await within(warning).findByRole("checkbox", {
      name: "这部分包含系统整理出的推测。请确认它符合你的意思。"
    });
    const confirm = within(warning).getByRole("button", { name: "确认并长期记住" });
    expect(confirm).toBeDisabled();
    fireEvent.click(checkbox);
    fireEvent.click(confirm);

    expect(await within(dialog).findByText("已长期记住")).toBeVisible();
    expect(fetcher.mock.calls.filter(([path]) => String(path).endsWith("/cards/card_1/memory-proposals")))
      .toHaveLength(1);
    expect(fetcher.mock.calls.filter(([path]) => String(path).endsWith("/memory-proposals/proposal_1/admit")))
      .toHaveLength(2);
  });

  it("fails closed when the server requires verified ownership", async () => {
    const requirement = {
      code: "verify_fact_owner" as const,
      resolution: "verified_owner" as const
    };
    const waiting = memoryProposal({
      policyVersion: "daily_reflection_memory_proposal_policy_v2",
      reasons: ["confirmation_required:verify_fact_owner"],
      confirmationRequirements: [requirement],
      version: 1
    });
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const path = String(input);
      if (path.startsWith("/api/daily-reflections/cards?")) return jsonResponse(listResponse([card()]));
      if (path === "/api/daily-reflections/cards/card_1" && init?.method === "GET") return jsonResponse(detail());
      if (path.endsWith("/cards/card_1/memory-proposals")) {
        return jsonResponse({ proposal: memoryProposal(), reused: false }, 201);
      }
      if (path.endsWith("/memory-proposals/proposal_1/admit")) {
        return jsonResponse({
          status: "needs_confirmation",
          proposal: waiting,
          memoryId: null,
          reasons: waiting.reasons,
          confirmationRequirements: [requirement]
        });
      }
      return jsonResponse({ error: "not_found" }, 404);
    });
    render(<DailyReflectionCardLibrary api={testApi(fetcher)} />);

    await startRemember();
    await confirmRemember();
    const warning = await screen.findByRole("alertdialog", { name: "长期记住前再确认" });
    expect(await within(warning).findByText(
      "请先在复盘中确认内容归属，确认后才可继续。"
    )).toBeVisible();
    expect(within(warning).getByRole("button", { name: "确认并长期记住" })).toBeDisabled();
    expect(fetcher.mock.calls.filter(([path]) => String(path).endsWith("/memory-proposals/proposal_1/admit")))
      .toHaveLength(1);
  });

  it("keeps a hard-rejected Card and explains that the Card itself remains", async () => {
    const rejected = memoryProposal({
      status: "rejected",
      policyVersion: "daily_reflection_memory_proposal_policy_v1",
      score: 0.25,
      reasons: ["summary_score_below_threshold"],
      version: 1
    });
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const path = String(input);
      if (path.startsWith("/api/daily-reflections/cards?")) return jsonResponse(listResponse([card()]));
      if (path === "/api/daily-reflections/cards/card_1") return jsonResponse(detail());
      if (path.endsWith("/cards/card_1/memory-proposals")) {
        return jsonResponse({ proposal: memoryProposal(), reused: false }, 201);
      }
      if (path.endsWith("/memory-proposals/proposal_1/admit")) {
        return jsonResponse({
          status: "rejected",
          proposal: rejected,
          memoryId: null,
          reasons: rejected.reasons,
          confirmationRequirements: []
        });
      }
      return jsonResponse({ error: "not_found" }, 404);
    });
    render(<DailyReflectionCardLibrary api={testApi(fetcher)} />);

    const dialog = await startRemember();
    await confirmRemember();
    expect(await within(dialog).findByText(/未通过长期记忆审核。卡片仍会保留。/u)).toBeVisible();
    expect(within(dialog).getByText(card().content)).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("fails closed for action Cards without a public claim and unavailable sources", async () => {
    const action = card("saved", false, {
      id: "card_action",
      cardKind: "action",
      title: "下周整理三条样本"
    });
    const unavailable = card("saved", true, {
      id: "card_unavailable",
      title: "来源已经不可用"
    });
    const fetcher = vi.fn<typeof fetch>(async (input) => String(input).startsWith("/api/daily-reflections/cards?")
      ? jsonResponse(listResponse([action, unavailable]))
      : jsonResponse({ error: "not_found" }, 404));
    const getWorkingCard = vi.fn<DailyReflectionApi["getWorkingCard"]>(async (id) =>
      id === action.id ? detail("saved", false, action) : detail("saved", true, unavailable));
    const getWorkingCardMemoryProposal = vi.fn<DailyReflectionApi["getWorkingCardMemoryProposal"]>(async (id) => ({
      ...eligibleLookup(), eligibility: {
        status: "blocked", reason: id === action.id ? "action_not_claimed" : "source_unavailable"
      }
    }));
    render(<DailyReflectionCardLibrary api={testApi(fetcher, { getWorkingCard, getWorkingCardMemoryProposal })} />);

    const actionDialog = await openCard(action.title);
    expect(await within(actionDialog).findByText("这项行动还未在来源复盘中认领。")).toBeVisible();
    expect(within(actionDialog).queryByRole("button", { name: "长期记住" })).not.toBeInTheDocument();
    fireEvent.click(within(actionDialog).getByRole("button", { name: "返回卡片" }));
    await waitFor(() => expect(actionDialog).not.toHaveAttribute("open"));
    const unavailableDialog = await openCard(unavailable.title);
    expect(await within(unavailableDialog).findByText("原始来源不可用，无法长期记住。")).toBeVisible();
    expect(within(unavailableDialog).queryByRole("button", { name: "长期记住" })).not.toBeInTheDocument();
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
  });

  it("reuses the same Proposal after a retryable admit failure", async () => {
    let admitAttempt = 0;
    let listCalls = 0;
    const admitted = memoryProposal({
      status: "admitted",
      policyVersion: "daily_reflection_memory_proposal_policy_v1",
      score: 0.82,
      reasons: ["policy_threshold_met"],
      memoryId: "memory_1",
      version: 3,
      admittedAt: "2026-08-13T08:01:00.000Z"
    });
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const path = String(input);
      if (path.startsWith("/api/daily-reflections/cards?")) {
        listCalls += 1;
        return jsonResponse(listResponse([card()]));
      }
      if (path === "/api/daily-reflections/cards/card_1") return jsonResponse(detail());
      if (path.endsWith("/cards/card_1/memory-proposals")) {
        return jsonResponse({ proposal: memoryProposal(), reused: false }, 201);
      }
      if (path.endsWith("/memory-proposals/proposal_1/admit")) {
        admitAttempt += 1;
        if (admitAttempt === 1) {
          return jsonResponse({
            error: "daily_reflection_memory_proposal_publication_failed",
            retryable: true
          }, 503);
        }
        if (admitAttempt === 2) {
          return jsonResponse({
            status: "admitted",
            proposal: admitted,
            memoryId: "memory_1",
            reasons: ["policy_threshold_met"],
            confirmationRequirements: []
          });
        }
        return jsonResponse({ error: "version_conflict", currentVersion: 4 }, 409);
      }
      return jsonResponse({ error: "not_found" }, 404);
    });
    render(<DailyReflectionCardLibrary api={testApi(fetcher, {
      getWorkingCardMemoryProposal: vi.fn<DailyReflectionApi["getWorkingCardMemoryProposal"]>(async () => admitAttempt === 2
        ? publishedLookup(admitted) : eligibleLookup())
    })} />);

    await startRemember();
    await confirmRemember();
    expect(await screen.findByRole("alert")).toHaveTextContent("长期使用暂未确认");
    await confirmRemember();
    expect(await screen.findByText("已长期记住")).toBeVisible();
    expect(fetcher.mock.calls.filter(([path]) => String(path).endsWith("/cards/card_1/memory-proposals")))
      .toHaveLength(1);
    expect(fetcher.mock.calls.filter(([path]) => String(path).endsWith("/memory-proposals/proposal_1/admit")))
      .toHaveLength(2);
    expect(listCalls).toBeGreaterThan(1);
  });

  it("refreshes server truth after a Proposal version conflict without retrying", async () => {
    let listCalls = 0;
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const path = String(input);
      if (path.startsWith("/api/daily-reflections/cards?")) {
        listCalls += 1;
        return jsonResponse(listResponse([card()]));
      }
      if (path === "/api/daily-reflections/cards/card_1") return jsonResponse(detail());
      if (path.endsWith("/cards/card_1/memory-proposals")) {
        return jsonResponse({ error: "version_conflict", currentVersion: 2 }, 409);
      }
      return jsonResponse({ error: "not_found" }, 404);
    });
    render(<DailyReflectionCardLibrary api={testApi(fetcher)} />);

    await startRemember();
    await confirmRemember();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "卡片或确认状态有更新。请核对后再继续。"
    );
    expect(fetcher.mock.calls.filter(([path]) => String(path).endsWith("/cards/card_1/memory-proposals")))
      .toHaveLength(1);
    expect(listCalls).toBeGreaterThan(1);
  });

  it("edits inside the expanded Card and preserves the versioned request contract", async () => {
    let current = detail();
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const path = String(input);
      if (path.startsWith("/api/daily-reflections/cards?")) {
        const { evidence: _evidence, ...summary } = current.card;
        return jsonResponse(listResponse([summary]));
      }
      if (path === "/api/daily-reflections/cards/card_1" && init?.method === "GET") return jsonResponse(current);
      if (path === "/api/daily-reflections/cards/card_1" && init?.method === "PATCH") {
        const payload = JSON.parse(String(init.body)) as { title: string; content: string; expectedVersion: number };
        current = { card: { ...current.card, title: payload.title, content: payload.content, version: 2 } };
        return jsonResponse(current);
      }
      return jsonResponse({ error: "not_found" }, 404);
    });
    render(<DailyReflectionCardLibrary api={testApi(fetcher)} />);
    fireEvent.click(await screen.findByRole("button", { name: "打开卡片：散步后的洞察" }));
    const dialog = await findReader("散步后的洞察");
    fireEvent.click(await within(dialog).findByRole("button", { name: "修改卡片" }));
    fireEvent.change(within(dialog).getByLabelText("编辑卡片标题"), { target: { value: "更新后的洞察" } });
    fireEvent.change(within(dialog).getByLabelText("编辑卡片正文"), { target: { value: "更新后的内容。" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存修改" }));

    expect(await findReader("更新后的洞察")).toBeVisible();
    const patchCall = fetcher.mock.calls.find(([path, init]) => String(path) === "/api/daily-reflections/cards/card_1" && init?.method === "PATCH");
    expect(JSON.parse(String(patchCall?.[1]?.body))).toEqual({ expectedVersion: 1, title: "更新后的洞察", content: "更新后的内容。" });
    expect(screen.queryByLabelText("编辑卡片标题")).not.toBeInTheDocument();
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
  });

  it("reloads server truth after a 409 conflict and does not retry the mutation", async () => {
    let getCount = 0;
    const serverDetail = detail("saved", false, { title: "服务器上的最新标题", content: "另一页面已经保存的正文。", version: 2 });
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const path = String(input);
      if (path.startsWith("/api/daily-reflections/cards?")) return jsonResponse(listResponse([card()]));
      if (path === "/api/daily-reflections/cards/card_1" && init?.method === "GET") {
        getCount += 1;
        return jsonResponse(getCount === 1 ? detail() : serverDetail);
      }
      if (path === "/api/daily-reflections/cards/card_1" && init?.method === "PATCH") return jsonResponse({ error: "working_card_version_conflict" }, 409);
      return jsonResponse({ error: "not_found" }, 404);
    });
    render(<DailyReflectionCardLibrary api={testApi(fetcher)} />);
    fireEvent.click(await screen.findByRole("button", { name: "打开卡片：散步后的洞察" }));
    const dialog = await findReader("散步后的洞察");
    fireEvent.click(await within(dialog).findByRole("button", { name: "修改卡片" }));
    fireEvent.change(within(dialog).getByLabelText("编辑卡片标题"), { target: { value: "冲突草稿" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存修改" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("草稿已保留");
    expect(within(dialog).getByLabelText("编辑卡片标题")).toHaveValue("冲突草稿");
    expect(within(dialog).getByRole("button", { name: "保存修改" })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "读取最新版本并继续编辑" })).toBeVisible();
    expect(fetcher.mock.calls.filter(([path, init]) => String(path) === "/api/daily-reflections/cards/card_1" && init?.method === "PATCH")).toHaveLength(1);
  });

  it("verifies a lost edit response by reading the saved version and sends no second PATCH", async () => {
    const original = detail();
    const written = detail("saved", false, { title: "服务器已保存的修改", version: original.card.version + 1 });
    const getWorkingCard = vi.fn<DailyReflectionApi["getWorkingCard"]>()
      .mockResolvedValueOnce(original).mockRejectedValueOnce(new TypeError("read interrupted"))
      .mockResolvedValue(written);
    const updateWorkingCard = vi.fn<DailyReflectionApi["updateWorkingCard"]>().mockRejectedValue(new TypeError("reply lost"));
    const api = testApi(vi.fn(), {
      listWorkingCards: vi.fn(async () => listResponse([card()])), getWorkingCard, updateWorkingCard,
      createWorkingCardMemoryProposal: vi.fn(), admitMemoryProposal: vi.fn()
    });
    render(<DailyReflectionCardLibrary api={api} initialCardId={original.card.id} />);
    const dialog = await findReader(original.card.title);
    fireEvent.click(await within(dialog).findByRole("button", { name: "修改卡片" }));
    fireEvent.change(within(dialog).getByLabelText("编辑卡片标题"), { target: { value: written.card.title } });
    const save = within(dialog).getByRole("button", { name: "保存修改" });
    fireEvent.click(save);
    fireEvent.click(save);
    const verify = await within(dialog).findByRole("button", { name: "核对保存结果" });
    expect(save).toBeDisabled();
    fireEvent.click(verify);
    expect(await findReader(written.card.title)).toBeVisible();
    expect(await within(dialog).findByText(/已核对，服务器已保存这次修改/u)).toBeVisible();
    expect(updateWorkingCard).toHaveBeenCalledExactlyOnceWith(original.card.id, {
      expectedVersion: original.card.version, title: written.card.title, content: written.card.content
    });
    expect(api.createWorkingCardMemoryProposal).not.toHaveBeenCalled();
    expect(api.admitMemoryProposal).not.toHaveBeenCalled();
  });

  it("isolates tab drafts by account and requires review when the server advances their version", async () => {
    const original = detail();
    let current = original;
    const updateWorkingCard = vi.fn<DailyReflectionApi["updateWorkingCard"]>();
    const api = testApi(vi.fn(), {
      listWorkingCards: vi.fn(async () => listResponse([card()])),
      getWorkingCard: vi.fn(async () => current), updateWorkingCard
    });
    const first = render(<DailyReflectionCardLibrary accountId="account_1" api={api} initialCardId={original.card.id} />);
    const reader = await findReader(original.card.title);
    fireEvent.click(await within(reader).findByRole("button", { name: "修改卡片" }));
    fireEvent.change(within(reader).getByLabelText("编辑卡片标题"), { target: { value: "仅在第一个账户的草稿" } });
    first.unmount();

    const other = render(<DailyReflectionCardLibrary accountId="account_2" api={api} initialCardId={original.card.id} />);
    const otherReader = await findReader(original.card.title);
    expect(await within(otherReader).findByRole("button", { name: "修改卡片" })).toBeVisible();
    expect(within(otherReader).queryByLabelText("编辑卡片标题")).not.toBeInTheDocument();
    other.unmount();

    current = detail("saved", false, { title: "服务端已改动", version: 2 });
    render(<DailyReflectionCardLibrary accountId="account_1" api={api} initialCardId={original.card.id} />);
    expect(await screen.findByLabelText("编辑卡片标题")).toHaveValue("仅在第一个账户的草稿");
    expect(screen.getByRole("alert")).toHaveTextContent(/有新版本/u);
    expect(screen.getByRole("button", { name: "保存修改" })).toBeDisabled();
    expect(updateWorkingCard).not.toHaveBeenCalled();
  });

  it("keeps the next card's draft when another card's PATCH response arrives late", async () => {
    const first = detail();
    const second = detail("saved", false, cardTwo());
    const written = detail("saved", false, { title: "第一张已保存", version: first.card.version + 1 });
    let finish!: (result: DailyReflectionWorkingCardDetailResponse) => void;
    const response = new Promise<DailyReflectionWorkingCardDetailResponse>((resolve) => { finish = resolve; });
    const api = testApi(vi.fn(), {
      listWorkingCards: vi.fn(async () => listResponse([card(), cardTwo()])),
      getWorkingCard: vi.fn(async (id: string) => id === first.card.id ? first : second),
      updateWorkingCard: vi.fn(() => response)
    });
    render(<DailyReflectionCardLibrary api={api} />);

    const firstReader = await openCard();
    fireEvent.click(await within(firstReader).findByRole("button", { name: "修改卡片" }));
    fireEvent.change(within(firstReader).getByLabelText("编辑卡片标题"), { target: { value: written.card.title } });
    fireEvent.click(within(firstReader).getByRole("button", { name: "保存修改" }));
    expect(api.updateWorkingCard).toHaveBeenCalledTimes(1);
    fireEvent.click(within(firstReader).getByRole("button", { name: "返回卡片" }));
    await waitFor(() => expect(firstReader).not.toHaveAttribute("open"));

    const secondReader = await openCard(second.card.title);
    fireEvent.click(await within(secondReader).findByRole("button", { name: "修改卡片" }));
    fireEvent.change(within(secondReader).getByLabelText("编辑卡片标题"), { target: { value: "第二张的新草稿" } });
    await act(async () => { finish(written); await response; });
    expect(secondReader).toHaveAttribute("data-card-reader", second.card.id);
    expect(within(secondReader).getByLabelText("编辑卡片标题")).toHaveValue("第二张的新草稿");
    expect(within(secondReader).queryByText("已保存")).not.toBeInTheDocument();
    expect(api.updateWorkingCard).toHaveBeenCalledTimes(1);
  });

  it("protects unsaved edits on close and dismisses an abandoned edit with one confirmation", async () => {
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const path = String(input);
      if (path.startsWith("/api/daily-reflections/cards?")) return jsonResponse(listResponse([card()]));
      if (path === "/api/daily-reflections/cards/card_1" && init?.method === "GET") return jsonResponse(detail());
      return jsonResponse({ error: "not_found" }, 404);
    });
    render(<DailyReflectionCardLibrary api={testApi(fetcher)} />);
    fireEvent.click(await screen.findByRole("button", { name: "打开卡片：散步后的洞察" }));
    const dialog = await findReader("散步后的洞察");
    fireEvent.click(await within(dialog).findByRole("button", { name: "修改卡片" }));
    fireEvent.change(within(dialog).getByLabelText("编辑卡片标题"), { target: { value: "还没保存的标题" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "返回卡片" }));

    const warning = screen.getByRole("alertdialog", { name: "放弃未保存的修改？" });
    expect(warning).toBeVisible();
    fireEvent.click(within(warning).getByRole("button", { name: "继续编辑" }));
    expect(within(dialog).getByLabelText("编辑卡片标题")).toHaveValue("还没保存的标题");
    fireEvent.click(within(dialog).getByRole("button", { name: "取消修改" }));
    fireEvent.click(within(screen.getByRole("alertdialog", { name: "放弃未保存的修改？" })).getByRole("button", { name: "放弃修改" }));
    expect(await within(dialog).findByRole("button", { name: "修改卡片" })).toBeVisible();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(dialog).toHaveAttribute("open");
  });

  it("keeps unavailable provenance safe and preserves archive, restore, remove, and revoke", async () => {
    let current: DailyReflectionWorkingCardDetailResponse = {
      card: {
        ...detail("saved", true).card,
        memoryLifecycleStatus: "active",
        memoryLifecycleVersion: 1,
        memoryLifecycleUpdatedAt: "2026-08-24T08:00:00.000Z"
      }
    };
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const path = String(input);
      if (path.startsWith("/api/daily-reflections/cards?")) {
        const { evidence: _evidence, ...summary } = current.card;
        const status = new URL(path, "http://localhost").searchParams.get("status");
        return jsonResponse(listResponse(status === summary.status ? [summary] : []));
      }
      if (path === "/api/daily-reflections/cards/card_1/revoke") {
        current = { card: { ...current.card, memoryLifecycleStatus: "revoked", memoryLifecycleVersion: 2 } };
        const { evidence: _evidence, ...publicCard } = current.card;
        return jsonResponse({ card: publicCard, lifecycleStatus: "revoked", operation: { status: "completed", attemptVersion: 1, requestedMemoryLifecycleVersion: 1, indexRefreshStatus: "not_required", errorCode: null, updatedAt: "2026-08-24T08:00:00.000Z", completedAt: "2026-08-24T08:00:00.000Z" }, receipt: { cardId: "card_1", proposalId: "proposal_1", outcome: "revoked", historicalMemoryId: "memory_1", removedMemoryEvidenceCount: 1, removedPersonSourceCount: 0, createdAt: "2026-08-24T08:00:00.000Z" }, reused: false });
      }
      if (path === "/api/daily-reflections/cards/card_1" && init?.method === "GET") return jsonResponse(current);
      const nextStatus = path.endsWith("/archive") ? "archived" : path.endsWith("/restore") ? "saved"
        : path === "/api/daily-reflections/cards/card_1" && init?.method === "DELETE" ? "removed" : undefined;
      if (nextStatus) {
        expect(JSON.parse(String(init?.body))).toEqual({ expectedVersion: current.card.version });
        current = { card: { ...current.card, status: nextStatus, version: current.card.version + 1 } };
        return jsonResponse(current);
      }
      return jsonResponse({ error: "not_found" }, 404);
    });
    render(<DailyReflectionCardLibrary api={testApi(fetcher)} initialCardId="card_1" />);
    const dialog = await findReader("散步后的洞察");
    fireEvent.click(await within(dialog).findByRole("button", { name: "查看原话" }));
    expect(within(dialog).getByText(/原话来源已不可用/u)).toBeVisible();
    expect(within(dialog).queryByRole("link", { name: "查看完整文字稿" })).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "更多操作" }));
    expect(within(dialog).getByRole("button", { name: "移除卡片" })).toBeDisabled();
    const withdraw = await within(dialog).findByRole("button", { name: "撤回长期使用" });
    fireEvent.click(withdraw);
    const withdrawal = () => screen.getByRole("alertdialog", { name: "撤回这张卡片的长期使用？" });
    expect(withdrawal()).toHaveTextContent("只停止长期使用，卡片和原始复盘仍保留。");
    fireEvent.click(within(withdrawal()).getByRole("button", { name: "取消" }));
    expect(fetcher.mock.calls.filter(([path]) => String(path).endsWith("/revoke"))).toHaveLength(0);
    fireEvent.click(withdraw);
    fireEvent.click(within(withdrawal()).getByRole("button", { name: "确认撤回" }));
    expect(await within(dialog).findByText("已撤回")).toBeVisible();
    const revokeCall = fetcher.mock.calls.find(([path]) => String(path).endsWith("/revoke"));
    expect(JSON.parse(String(revokeCall?.[1]?.body))).toEqual({ expectedMemoryLifecycleVersion: 1, idempotencyKey: "daily-reflection-card-revoke:card_1:v1" });

    async function changeStatus(action: string, confirm: string, status: "saved" | "archived" | "removed") {
      const menu = within(dialog).getByRole("button", { name: "更多操作" });
      if (menu.getAttribute("aria-expanded") !== "true") fireEvent.click(menu);
      fireEvent.click(within(dialog).getByRole("button", { name: action }));
      const prompt = await screen.findByRole("alertdialog");
      fireEvent.click(within(prompt).getByRole("button", { name: confirm }));
      await waitFor(() => expect(prompt).not.toHaveAttribute("open"));
      expect(current.card.status).toBe(status);
    }

    await changeStatus("归档卡片", "确认归档", "archived");
    await changeStatus("恢复卡片", "确认恢复", "saved");
    await changeStatus("移除卡片", "确认移除", "removed");
    await changeStatus("恢复卡片", "确认恢复", "saved");
    expect(await within(dialog).findByText("已撤回")).toBeVisible();
    expect(current.card.sourceUnavailable).toBe(true);
  });

  it("uses the reduced-motion fallback without a positional closing transition", async () => {
    vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const path = String(input);
      if (path.startsWith("/api/daily-reflections/cards?")) return jsonResponse(listResponse([card()]));
      if (path === "/api/daily-reflections/cards/card_1" && init?.method === "GET") return jsonResponse(detail());
      return jsonResponse({ error: "not_found" }, 404);
    });
    render(<DailyReflectionCardLibrary api={testApi(fetcher)} />);
    fireEvent.click(await screen.findByRole("button", { name: "打开卡片：散步后的洞察" }));
    const dialog = await findReader("散步后的洞察");
    expect(dialog).toHaveAttribute("open");
    expect(HTMLElement.prototype.animate).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "返回卡片" }));
    await waitFor(() => expect(dialog).not.toHaveAttribute("open"));
  });
});

describe("Card to Durable Memory explicit entry", () => {
  const fetchCards = async (input: RequestInfo | URL) => String(input).startsWith("/api/daily-reflections/cards?")
    ? jsonResponse(listResponse([card()])) : jsonResponse(detail());

  it("cancels the initial confirmation with zero Proposal or Memory writes", async () => {
    const api = testApi(fetchCards, { createWorkingCardMemoryProposal: vi.fn(), admitMemoryProposal: vi.fn() });
    render(<DailyReflectionCardLibrary api={api} />);
    await startRemember();
    expect(screen.getByRole("alertdialog", { name: "长期记住这张卡片？" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "先只保留卡片" }));
    expect(api.createWorkingCardMemoryProposal).not.toHaveBeenCalled();
    expect(api.evaluateMemoryProposal).not.toHaveBeenCalled();
    expect(api.admitMemoryProposal).not.toHaveBeenCalled();
  });

  it("shows the actual evaluation rejection and never calls Admission", async () => {
    const api = testApi(fetchCards, {
      createWorkingCardMemoryProposal: vi.fn(async () => ({ proposal: memoryProposal(), reused: false })) as DailyReflectionApi["createWorkingCardMemoryProposal"],
      evaluateMemoryProposal: vi.fn(async () => ({ status: "rejected", proposal: memoryProposal({ status: "rejected", reasons: ["canonical_evidence_invalid"], version: 2 }), memoryId: null, reasons: ["canonical_evidence_invalid"], confirmationRequirements: [] })) as DailyReflectionApi["evaluateMemoryProposal"],
      admitMemoryProposal: vi.fn()
    });
    render(<DailyReflectionCardLibrary api={api} />);
    await startRemember();
    await confirmRemember();
    expect(await screen.findByText(/原话依据未通过核对/)).toBeVisible();
    expect(screen.queryByText("已长期记住")).not.toBeInTheDocument();
    expect(api.admitMemoryProposal).not.toHaveBeenCalled();
  });

  it.each(["pending", "approved", "rejected", "admitted"] as const)("restores %s state from the server when a Card is reopened, without mutations", async (status) => {
    const api = testApi(fetchCards, {
      getWorkingCardMemoryProposal: vi.fn(async () => ({ proposal: memoryProposal({ status, reasons: status === "rejected" ? ["canonical_evidence_invalid"] : [], memoryId: status === "admitted" ? "memory_1" : null, admittedAt: status === "admitted" ? "2026-08-13T08:01:00.000Z" : null }), publicationStatus: "unpublished", revoked: false, actionClaimed: false })) as DailyReflectionApi["getWorkingCardMemoryProposal"],
      createWorkingCardMemoryProposal: vi.fn(), admitMemoryProposal: vi.fn()
    });
    render(<DailyReflectionCardLibrary api={api} initialCardId="card_1" />);
    const dialog = await findReader("散步后的洞察");
    const message = status === "admitted" ? "正在发布" : status === "rejected" ? "未通过长期记忆审核" : "待核对";
    expect(await within(dialog).findByText(message)).toBeVisible();
    expect(within(dialog).queryByText("已长期记住")).not.toBeInTheDocument();
    expect(api.createWorkingCardMemoryProposal).not.toHaveBeenCalled();
    expect(api.evaluateMemoryProposal).not.toHaveBeenCalled();
    expect(api.admitMemoryProposal).not.toHaveBeenCalled();
  });

  it("allows an already claimed action only after reading the stored claim and explicit confirmation", async () => {
    const action = { ...detail().card, cardKind: "action" as const };
    const api = testApi(fetchCards, {
      getWorkingCard: vi.fn(async () => ({ card: action })),
      getWorkingCardMemoryProposal: vi.fn(async () => eligibleLookup(true)),
      createWorkingCardMemoryProposal: vi.fn(async () => { throw new Error("stop before evaluation"); })
    });
    render(<DailyReflectionCardLibrary api={api} initialCardId="card_1" />);
    const dialog = await findReader("散步后的洞察");
    fireEvent.click(await within(dialog).findByRole("button", { name: "长期记住" }));
    await confirmRemember();
    await waitFor(() => expect(api.createWorkingCardMemoryProposal).toHaveBeenCalledWith("card_1", { expectedCardVersion: 1, memoryType: "commitment" }));
  });
});

it("uses the real client create/evaluate/admit transport only after confirmation, with the evaluated version", async () => {
  let active = false;
  const admitted = memoryProposal({ status: "admitted", memoryId: "memory_1", admittedAt: "2026-08-13T08:01:00.000Z", version: 5 });
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    if (url.startsWith("/api/daily-reflections/cards?")) return jsonResponse(listResponse([card("saved", false, { memoryLifecycleStatus: active ? "active" : "not_admitted" })]));
    if (url === "/api/daily-reflections/cards/card_1") return jsonResponse(detail("saved", false, { memoryLifecycleStatus: active ? "active" : "not_admitted" }));
    if (url.endsWith("/cards/card_1/memory-proposals") && init?.method === "GET") return jsonResponse(active ? publishedLookup(admitted)
      : eligibleLookup());
    if (url.endsWith("/cards/card_1/memory-proposals")) return jsonResponse({ proposal: memoryProposal(), reused: false }, 201);
    if (url.endsWith("/evaluate")) return jsonResponse({ status: "approved", proposal: memoryProposal({ status: "approved", version: 2 }), memoryId: null, reasons: [], confirmationRequirements: [] });
    if (url.endsWith("/admit")) {
      expect(JSON.parse(String(init?.body))).toEqual({ expectedVersion: 2, acknowledgements: [] });
      active = true;
      return jsonResponse({ status: "admitted", proposal: admitted, memoryId: "memory_1", reasons: [], confirmationRequirements: [] });
    }
    return jsonResponse({ error: "not_found" }, 404);
  });
  render(<DailyReflectionCardLibrary api={createDailyReflectionApi(fetcher)} />);
  await startRemember();
  expect(fetcher.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
  await confirmRemember();
  expect(await screen.findByText("已长期记住")).toBeVisible();
  expect(fetcher.mock.calls.filter(([, init]) => init?.method === "POST").map(([url]) => String(url))).toEqual([
    "/api/daily-reflections/cards/card_1/memory-proposals",
    "/api/daily-reflections/memory-proposals/proposal_1/evaluate",
    "/api/daily-reflections/memory-proposals/proposal_1/admit"
  ]);
});

it.each([
  card("archived"), card("removed"), card("saved", true),
  card("saved", false, { memoryLifecycleStatus: "revoked" }),
  card("saved", false, { memoryLifecycleStatus: "revocation_requested" })
])("offers no promotion for ineligible lifecycle $status / $memoryLifecycleStatus / source=$sourceUnavailable", async (item) => {
  const fetcher = vi.fn<typeof fetch>(async () => jsonResponse(listResponse([item])));
  const getWorkingCard = vi.fn<DailyReflectionApi["getWorkingCard"]>(async () =>
    detail(item.status as "saved" | "archived" | "removed", item.sourceUnavailable, item));
  render(<DailyReflectionCardLibrary api={testApi(fetcher, { getWorkingCard })} />);
  const dialog = await openCard();
  await within(dialog).findByRole("heading", { name: "长期使用" });
  expect(within(dialog).queryByRole("button", { name: "长期记住" })).not.toBeInTheDocument();
  expect(fetcher.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
});
