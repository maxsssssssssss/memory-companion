import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  DailyReflectionDailyReturnResponse,
  DailyReflectionReturnItem,
  DailyReflectionWeeklyItem,
  DailyReflectionWeeklyReflectionResponse
} from "@/lib/domain/daily-reflection-return";

import { DailyReflectionReturn } from "./daily-reflection-return";
import { DailyReflectionApiError } from "@/lib/client/daily-reflection-api";
import { ReturnReadingHandoff } from "./return-reading-handoff";
import { ReflectionAiReviewProvider } from "./reflection-ai-review-provider";
import { consumeCaptureContextIntent } from "./reflection-capture-intent";

function evidence(cardId = "card_1", recordingDate = "2026-08-23") {
  return [{
    reflectionId: "reflection_1",
    cardId,
    recordingDate,
    sourceOrigin: "user_reflection" as const,
    sourceSegmentId: `segment_${cardId}`,
    startSeconds: 65,
    endSeconds: 72,
    snippet: "我决定先把这件事做完，再开始下一项。"
  }];
}

function dailyItem(
  id: string,
  type: DailyReflectionReturnItem["type"],
  title: string
): DailyReflectionReturnItem {
  const cardId = `card_${id}`;
  return {
    id,
    type,
    title,
    body: type === "reflection_prompt" ? "你之前提到这件事，现在情况有变化吗？" : `${title}的可核对内容。`,
    sourceMemoryIds: [`memory_${id}`],
    sourceCardIds: [cardId],
    evidenceIds: [`evidence_${id}`],
    evidence: evidence(cardId),
    epistemicStatuses: ["explicit_user_statement"],
    createdAt: "2026-08-24T01:00:00.000Z"
  };
}

function weeklyItem(
  id: string,
  type: DailyReflectionWeeklyItem["type"],
  title: string
): DailyReflectionWeeklyItem {
  const cardId = `card_${id}`;
  return {
    id,
    type,
    title,
    body: `${title}的有来源回顾。`,
    sourceCount: type === "repeated_theme" ? 2 : 1,
    dates: type === "repeated_theme" ? ["2026-08-22", "2026-08-23"] : ["2026-08-23"],
    sourceMemoryIds: type === "emerging_idea" ? [] : [`memory_${id}`],
    sourceCardIds: [cardId],
    evidenceIds: [`evidence_${id}`],
    evidence: evidence(cardId),
    epistemicStatuses: ["explicit_user_statement"],
    createdAt: "2026-08-24T01:00:00.000Z"
  };
}

function dailyResponse(overrides: Partial<DailyReflectionDailyReturnResponse> = {}): DailyReflectionDailyReturnResponse {
  return {
    referenceDate: "2026-08-24",
    timeZone: "Asia/Shanghai",
    openLoops: [dailyItem("open", "open_loop", "继续完成复盘")],
    resurfacedMemories: [dailyItem("past", "resurfaced_memory", "回看上周决定")],
    reflectionPrompts: [dailyItem("prompt", "reflection_prompt", "确认最近变化")],
    ...overrides
  };
}

function weeklyResponse(overrides: Partial<DailyReflectionWeeklyReflectionResponse> = {}): DailyReflectionWeeklyReflectionResponse {
  return {
    startDate: "2026-08-18",
    endDate: "2026-08-24",
    timeZone: "Asia/Shanghai",
    repeatedThemes: [weeklyItem("theme", "repeated_theme", "重复提到留出专注时间")],
    changedDecisions: [weeklyItem("decision", "changed_decision", "先后决定有变化")],
    openCommitments: [weeklyItem("commitment", "open_commitment", "仍待完成的事项")],
    emergingIdeas: [weeklyItem("idea", "emerging_idea", "新想法")],
    ...overrides
  };
}

function api(
  daily: Promise<DailyReflectionDailyReturnResponse> = Promise.resolve(dailyResponse()),
  weekly: Promise<DailyReflectionWeeklyReflectionResponse> = Promise.resolve(weeklyResponse())
) {
  return {
    getDailyReturn: vi.fn(() => daily),
    getWeeklyReflection: vi.fn(() => weekly)
  };
}

const quietAiReviewApi = {
  get: vi.fn(async ({ scope, referenceDate }: { scope: "daily" | "weekly"; referenceDate: string }) => ({
    schemaVersion: 1 as const,
    exposureMode: "shadow" as const,
    scope,
    referenceDate,
    review: {
      schemaVersion: 1 as const,
      reviewId: `review_${scope}`,
      scope,
      startDate: referenceDate,
      endDate: referenceDate,
      status: "ready" as const,
      sourceFingerprint: "a".repeat(64),
      promptVersion: "ai-review-v1",
      model: "shadow-model",
      content: null,
      failureCode: null,
      providerStartedAt: "2026-08-24T08:00:00.000Z",
      completedAt: "2026-08-24T08:00:01.000Z",
      seenAt: null,
      updatedAt: "2026-08-24T08:00:01.000Z"
    }
  })),
  ensure: vi.fn(),
  getSummary: vi.fn(async () => ({
    schemaVersion: 1 as const,
    exposureMode: "shadow" as const,
    pendingCount: 0,
    unseenReadyCount: 0,
    items: []
  })),
  markSeen: vi.fn()
};

function renderReturn(element: ReactElement) {
  return render(
    <ReflectionAiReviewProvider accountId="account_1" api={quietAiReviewApi}>
      {element}
    </ReflectionAiReviewProvider>
  );
}


beforeEach(() => {
  sessionStorage.clear();
  window.history.replaceState(null, "", "/reflection/reflect");
  window.scrollTo = vi.fn();
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
});
afterEach(() => vi.unstubAllGlobals());

describe("DailyReflectionReturn", () => {
  it("restores an existing history entry without replaying the heading and animates a new visit", async () => {
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "animate");
    const animate = vi.fn(() => ({ cancel: vi.fn() }));
    Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, value: animate });
    try {
      window.history.replaceState({ otherState: "preserved" }, "");
      const first = renderReturn(<DailyReflectionReturn api={api()} />);
      await screen.findByText("2026 年 8 月 24 日");
      expect(animate).toHaveBeenCalledTimes(1);
      expect(window.history.state.otherState).toBe("preserved");
      first.unmount();

      const restored = renderReturn(<DailyReflectionReturn api={api()} />);
      await screen.findByText("2026 年 8 月 24 日");
      expect(animate).toHaveBeenCalledTimes(1);
      restored.unmount();

      window.history.pushState({}, "");
      renderReturn(<DailyReflectionReturn api={api()} />);
      await screen.findByText("2026 年 8 月 24 日");
      expect(animate).toHaveBeenCalledTimes(2);
    } finally {
      if (original) Object.defineProperty(HTMLElement.prototype, "animate", original);
      else Reflect.deleteProperty(HTMLElement.prototype, "animate");
    }
  });

  it("uses the service date and shows separate groups, continuing through the existing capture and Card paths", async () => {
    const client = api();
    renderReturn(<DailyReflectionReturn api={client} />);
    expect(await screen.findByText("2026 年 8 月 24 日")).toBeVisible();
    const opening = screen.getByRole("region", { name: "仍值得继续" });
    const prompt = screen.getByRole("region", { name: "现在是否有变化" });
    expect(within(opening).getByRole("heading", { name: "继续完成复盘" })).toBeVisible();
    expect(within(prompt).queryByRole("blockquote")).not.toBeInTheDocument();
    fireEvent.click(within(prompt).getByRole("button", { name: /查看来源/u }));
    expect(within(prompt).getByText("回看提问")).toBeVisible();
    const discuss = within(prompt).getByRole("link", { name: "一起想" });
    const handoff = new URL(discuss.getAttribute("href")!, "http://localhost");
    expect(handoff.pathname).toBe("/reflection/think");
    expect(handoff.searchParams.get("returnDate")).toBe("2026-08-24");
    expect(handoff.searchParams.get("returnScope")).toBe("daily");
    expect(handoff.searchParams.get("returnEntry")).toBeTruthy();
    expect(within(prompt).queryByRole("link", { name: "继续记录" })).not.toBeInTheDocument();
    fireEvent.click(within(prompt).getByRole("button", { name: /更多操作/u }));
    const continueLink = within(prompt).getByRole("link", { name: "继续记录" });
    expect(continueLink).toHaveAttribute("href", "/reflection?capture=continue");
    expect(within(prompt).getByRole("link", { name: "打开原卡片" })).toHaveAttribute("href", "/reflection/cards/card_prompt?fromReturn=daily");
    continueLink.addEventListener("click", (event) => event.preventDefault(), { once: true });
    fireEvent.click(continueLink);
    expect(consumeCaptureContextIntent("local")).toBe("确认最近变化：你之前提到这件事，现在情况有变化吗？");
    expect(client.getDailyReturn).toHaveBeenCalledWith({}, expect.any(AbortSignal));
    expect(client.getWeeklyReflection).not.toHaveBeenCalled();
  });

  it("supports Home and End without using the previous scope body or date", async () => {
    renderReturn(<DailyReflectionReturn api={api()} />);
    await screen.findByText("2026 年 8 月 24 日");
    const today = screen.getByRole("tab", { name: "今天" });
    const week = screen.getByRole("tab", { name: "近七天" });
    fireEvent.keyDown(today, { key: "End" });
    expect(week).toHaveAttribute("aria-selected", "true");
    expect(week).toHaveFocus();
    expect(screen.queryByRole("heading", { name: "继续完成复盘" })).not.toBeInTheDocument();
    expect(await screen.findByText("2026 年 8 月 18 日")).toBeVisible();
    fireEvent.keyDown(week, { key: "Home" });
    expect(today).toHaveAttribute("aria-selected", "true");
    expect(today).toHaveFocus();
    expect(await screen.findByRole("heading", { name: "继续完成复盘" })).toBeVisible();
  });

  it("renders the fixed prompt's related record verbatim, including questions inside its title and body", async () => {
    const relatedRecord = { title: "要问“情况有变化吗？”吗？", body: "你之前记录过“待确认”，现在情况是否有变化？\n请保留这段引语。" };
    const prompt = { ...dailyItem("prompt", "reflection_prompt", "规则模板标题"), relatedRecord };
    const previousPrompt = dailyItem("old", "reflection_prompt", "旧条目，情况有变化吗？");
    renderReturn(<DailyReflectionReturn api={api(Promise.resolve(dailyResponse({ reflectionPrompts: [prompt, previousPrompt] })))} />);
    const group = within(await screen.findByRole("region", { name: "现在是否有变化" }));
    expect(group.getByRole("heading", { name: relatedRecord.title })).toBeVisible();
    expect(group.getByText(relatedRecord.body, { normalizer: text => text })).toBeVisible();
    expect(group.queryByText(prompt.title)).not.toBeInTheDocument();
    expect(group.getByRole("heading", { name: previousPrompt.title })).toBeVisible();
    expect(group.getByText(previousPrompt.body)).toBeVisible();
    expect(screen.queryByRole("heading", { name: "今日回顾" })).not.toBeInTheDocument();
  });

  it("persists the tab in the address and forwards only that scope's explicit date to its projection", async () => {
    window.history.replaceState(null, "", "/reflection/reflect?scope=weekly&date=2026-08-21&endDate=2026-08-24");
    const client = api();
    renderReturn(<DailyReflectionReturn initialScope="weekly" date="2026-08-21" endDate="2026-08-24" api={client} />);
    const row = within(await screen.findByRole("region", { name: "反复出现的主题" }));
    fireEvent.click(row.getByRole("button", { name: /查看来源/u }));
    expect(row.getByRole("link", { name: "查看录音文字" })).toHaveAttribute("href",
      "/reflection/sessions/reflection_1?segment=segment_card_theme&fromReturn=weekly&date=2026-08-21&endDate=2026-08-24");
    expect(client.getWeeklyReflection).toHaveBeenCalledWith({ endDate: "2026-08-24" }, expect.any(AbortSignal));
    fireEvent.click(screen.getByRole("tab", { name: "今天" }));
    await screen.findByRole("heading", { name: "继续完成复盘" });
    expect(window.location.search).toBe("?scope=daily&date=2026-08-21&endDate=2026-08-24");
    expect(client.getDailyReturn).toHaveBeenCalledWith({ date: "2026-08-21" }, expect.any(AbortSignal));
  });

  it("reads the active projection again when visible and ignores a delayed, pre-withdrawal response", async () => {
    const empty = dailyResponse({ openLoops: [], reflectionPrompts: [], resurfacedMemories: [] });
    let release!: (response: DailyReflectionDailyReturnResponse) => void;
    const delayed = new Promise<DailyReflectionDailyReturnResponse>(resolve => { release = resolve; });
    const read = vi.fn().mockResolvedValueOnce(dailyResponse()).mockReturnValueOnce(delayed).mockResolvedValueOnce(empty);
    renderReturn(<DailyReflectionReturn api={{ ...api(), getDailyReturn: read }} />);
    await screen.findByRole("heading", { name: "继续完成复盘" });
    const hidden = vi.spyOn(document, "hidden", "get");
    try {
      for (let i = 0; i < 2; i++) {
        hidden.mockReturnValue(true); fireEvent(document, new Event("visibilitychange"));
        hidden.mockReturnValue(false); fireEvent(document, new Event("visibilitychange"));
      }
      await screen.findByText("今天暂无回看内容");
      expect(read).toHaveBeenCalledTimes(3);
      expect(read.mock.calls[1]?.[1].aborted).toBe(true);
      await act(async () => { release(dailyResponse()); await delayed; });
      expect(screen.queryByRole("heading", { name: "继续完成复盘" })).not.toBeInTheDocument();
    } finally { hidden.mockRestore(); }
  });

  it("keeps the reading state of two explicitly dated daily links separate", async () => {
    const client = { ...api(), getDailyReturn: vi.fn(async (input?: { date?: string }) =>
      dailyResponse({ referenceDate: input?.date ?? "2026-08-24" })) };
    const surface = (date: string) => <ReflectionAiReviewProvider accountId="account_1" api={quietAiReviewApi}>
      <DailyReflectionReturn date={date} api={client} />
    </ReflectionAiReviewProvider>;
    const view = render(surface("2026-08-21"));
    await screen.findByText("2026 年 8 月 21 日");
    const disclosure = () => within(screen.getByRole("region", { name: "仍值得继续" })).getByRole("button", { name: /查看来源/u });
    fireEvent.click(disclosure());
    view.rerender(surface("2026-08-22"));
    await screen.findByText("2026 年 8 月 22 日");
    expect(disclosure()).toHaveAttribute("aria-expanded", "false");
    view.rerender(surface("2026-08-21"));
    await screen.findByText("2026 年 8 月 21 日");
    expect(disclosure()).toHaveAttribute("aria-expanded", "true");
  });

  it("opens each real source inline and never uses the aggregate content as a quotation", async () => {
    const theme = weeklyItem("theme", "repeated_theme", "重复提到留出专注时间");
    const another = { ...evidence("card_other", "2026-08-22")[0]!, reflectionId: "reflection_2", startSeconds: 9 };
    theme.sourceCardIds.push(another.cardId);
    theme.evidenceIds.push(another.sourceSegmentId);
    theme.evidence.push(another);
    renderReturn(<DailyReflectionReturn initialScope="weekly" api={api(undefined, Promise.resolve(weeklyResponse({ repeatedThemes: [theme] })))} />);
    const group = await screen.findByRole("region", { name: "反复出现的主题" });
    const row = within(group);
    fireEvent.click(row.getByRole("button", { name: /更多操作/u }));
    expect(row.queryByRole("link", { name: "打开原卡片" })).not.toBeInTheDocument();
    const trigger = row.getByRole("button", { name: "查看来源 · 2 段" });
    for (let cycle = 0; cycle < 3; cycle++) {
      fireEvent.click(trigger);
      expect(trigger).toHaveAttribute("aria-expanded", "true");
      expect(row.getByText("规则归纳")).toBeVisible();
      expect(row.getAllByRole("link", { name: "查看录音文字" }).map((a) => a.getAttribute("href"))).toEqual([
        "/reflection/sessions/reflection_1?segment=segment_card_theme&fromReturn=weekly",
        "/reflection/sessions/reflection_2?segment=segment_card_other&fromReturn=weekly"
      ]);
      expect(row.getAllByRole("blockquote")).toHaveLength(2);
      fireEvent.click(trigger);
      expect(trigger).toHaveAttribute("aria-expanded", "false");
      expect(row.queryByRole("link", { name: "查看录音文字" })).not.toBeInTheDocument();
    }
  });

  it("ignores a late Week result after switching back to Today", async () => {
    let release!: (response: DailyReflectionWeeklyReflectionResponse) => void;
    const slow = new Promise<DailyReflectionWeeklyReflectionResponse>((resolve) => { release = resolve; });
    const getWeeklyReflection = vi.fn((_input: unknown, _signal: AbortSignal) => slow);
    renderReturn(<DailyReflectionReturn api={{ ...api(), getWeeklyReflection }} />);
    await screen.findByRole("heading", { name: "继续完成复盘" });
    fireEvent.click(screen.getByRole("tab", { name: "近七天" }));
    expect(await screen.findByText("正在读取近七天回顾")).toBeVisible();
    fireEvent.click(screen.getByRole("tab", { name: "今天" }));
    await screen.findByRole("heading", { name: "继续完成复盘" });
    expect(getWeeklyReflection.mock.calls[0]?.[1].aborted).toBe(true);
    await act(async () => { release(weeklyResponse()); await slow; });
    expect(screen.queryByText("重复提到留出专注时间")).not.toBeInTheDocument();
  });

  it("restores same-scope open state, reading point and source focus for the correct account", async () => {
    sessionStorage.setItem("daily-brief.reflection.return-reading.v1:owner", JSON.stringify({
      scope: "weekly", fromSource: true, ensuring: [],
      panels: { weekly: {
        stamp: "2026-08-24", expanded: { "rules:theme": true }, scroll: 175,
        focus: "rules:theme:card_theme:segment_card_theme"
      } }
    }));
    const view = renderReturn(<DailyReflectionReturn accountId="owner" api={api()} />);
    expect(await screen.findByRole("region", { name: "反复出现的主题" })).toBeVisible();
    const group = within(screen.getByRole("region", { name: "反复出现的主题" }));
    expect(group.getByRole("button", { name: "查看来源 · 1 段" })).toHaveAttribute("aria-expanded", "true");
    await waitFor(() => expect(group.getByRole("link", { name: "查看录音文字" })).toHaveFocus());
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 175, behavior: "instant" });
    view.unmount();
    renderReturn(<DailyReflectionReturn accountId="someone-else" api={api()} />);
    expect(await screen.findByRole("heading", { name: "继续完成复盘" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "今天" })).toHaveAttribute("aria-selected", "true");
  });

  it("keeps empty states honest and hides unsafe or source-free items", async () => {
    const unsafe = { ...dailyItem("unsafe", "open_loop", "不应展示"), epistemicStatuses: ["unknown"],
      evidenceIds: [], evidence: [] } satisfies DailyReflectionReturnItem;
    renderReturn(<DailyReflectionReturn api={api(
      Promise.resolve(dailyResponse({ openLoops: [unsafe], resurfacedMemories: [], reflectionPrompts: [] })),
      Promise.resolve(weeklyResponse({ repeatedThemes: [], changedDecisions: [], openCommitments: [], emergingIdeas: [] }))
    )} />);
    expect(await screen.findByText("今天暂无回看内容")).toBeVisible();
    expect(screen.queryByText("不应展示")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "近七天" }));
    expect(await screen.findByText("这段时间暂无回看线索")).toBeVisible();
  });

  it("only looks up AI state when an existing journal history entry is restored", async () => {
    window.history.replaceState({ dailyBriefReturnOpened: true }, "", "/reflection/reflect?scope=daily");
    const reviewApi = { ...quietAiReviewApi, get: vi.fn(async () => ({
      schemaVersion: 1 as const, scope: "daily" as const, referenceDate: "2026-08-24", exposureMode: "on" as const,
      review: null
    })), ensure: vi.fn() };
    render(<ReflectionAiReviewProvider accountId="owner" api={reviewApi}>
      <DailyReflectionReturn accountId="owner" initialScope="daily" api={api()} />
    </ReflectionAiReviewProvider>);
    await screen.findByText("还没有 AI 深度回看");
    expect(reviewApi.ensure).not.toHaveBeenCalled();
  });

  it("keeps the read surface while returning from an original Card, focuses More and drops inaccessible material", async () => {
    let rejectRead!: (reason: Error) => void;
    const slow = new Promise<DailyReflectionDailyReturnResponse>((_, reject) => { rejectRead = reject; });
    const read = vi.fn().mockResolvedValueOnce(dailyResponse()).mockReturnValueOnce(slow);
    const client = { ...api(), getDailyReturn: read };
    const tree = (atReturn: boolean) => <ReflectionAiReviewProvider accountId="reader" api={quietAiReviewApi}>
      <ReturnReadingHandoff>{atReturn
        ? <DailyReflectionReturn accountId="reader" api={client} />
        : <div>原卡片</div>}</ReturnReadingHandoff>
    </ReflectionAiReviewProvider>;
    const view = render(tree(true));
    const group = () => within(screen.getByRole("region", { name: "现在是否有变化" }));
    await screen.findByRole("heading", { name: "继续完成复盘" });
    fireEvent.click(group().getByRole("button", { name: /查看来源/u }));
    fireEvent.click(group().getByRole("button", { name: /更多操作/u }));
    document.addEventListener("click", event => event.preventDefault(), { once: true });
    fireEvent.click(group().getByRole("link", { name: "打开原卡片" }));
    view.rerender(tree(false));
    view.rerender(tree(true));
    expect(group().getByRole("button", { name: /查看来源/u })).toHaveAttribute("aria-expanded", "true");
    await waitFor(() => expect(group().getByRole("button", { name: /更多操作/u })).toHaveFocus());
    expect(group().queryByRole("link", { name: "打开原卡片" })).toBeNull();
    expect(screen.getByRole("status", { name: "" })).toHaveTextContent("正在读取今日回顾");
    expect(read).toHaveBeenCalledTimes(2);
    await act(async () => { rejectRead(new DailyReflectionApiError(403, "permission_denied")); await slow.catch(() => {}); });
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.queryByRole("heading", { name: "继续完成复盘" })).toBeNull();
    expect(screen.queryByRole("link", { name: "查看录音文字" })).toBeNull();
  });

  it("retries only the failed scope and restores focus to the same scope heading", async () => {
    const getDailyReturn = vi.fn().mockRejectedValueOnce(new Error("daily unavailable")).mockResolvedValueOnce(dailyResponse());
    const client = { ...api(), getDailyReturn };
    renderReturn(<DailyReflectionReturn api={client} />);
    const alert = await screen.findByRole("alert");
    expect(within(alert).queryByText("可重新读取该范围。")).not.toBeInTheDocument();
    const retry = within(alert).getByRole("button", { name: "重新读取" });
    retry.focus();
    fireEvent.click(retry);
    expect(await screen.findByRole("heading", { name: "继续完成复盘" })).toBeVisible();
    expect(screen.getByRole("heading", { name: /回看日期.*2026 年 8 月 24 日/u })).toHaveFocus();
    expect(getDailyReturn).toHaveBeenCalledTimes(2);
    expect(client.getWeeklyReflection).not.toHaveBeenCalled();
  });

  it("labels retained data when the foreground read fails and exposes read-only retry", async () => {
    const read = vi.fn().mockResolvedValueOnce(dailyResponse()).mockRejectedValueOnce(new Error("temporarily offline"))
      .mockResolvedValueOnce(dailyResponse({ openLoops: [], reflectionPrompts: [], resurfacedMemories: [] }));
    renderReturn(<DailyReflectionReturn api={{ ...api(), getDailyReturn: read }} />);
    await screen.findByRole("heading", { name: "继续完成复盘" });
    const hidden = vi.spyOn(document, "hidden", "get");
    try {
      hidden.mockReturnValue(true); fireEvent(document, new Event("visibilitychange"));
      hidden.mockReturnValue(false); fireEvent(document, new Event("visibilitychange"));
      const alert = await screen.findByRole("alert");
      expect(within(alert).getByText("以下是上次成功读取的同一范围，请按最新来源状态核对。")).toBeVisible();
      expect(screen.getByRole("heading", { name: "继续完成复盘" })).toBeVisible();
      fireEvent.click(within(alert).getByRole("button", { name: "重新读取" }));
      expect(await screen.findByText("今天暂无回看内容")).toBeVisible();
      expect(read).toHaveBeenCalledTimes(3);
    } finally { hidden.mockRestore(); }
  });
});
