import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ThinkingMattersApi } from "@/lib/client/reflection-thinking-matters-api";
import { ThinkingMatterViewSchema } from "@/lib/domain/reflection-thinking-matter";
import { ReflectionThinkingMatters } from "./reflection-thinking-matters";

const weekly = vi.hoisted(() => vi.fn());
vi.mock("@/lib/client/daily-reflection-api", () => ({
  createDailyReflectionApi: () => ({ getWeeklyReflection: weekly }),
}));
const scope = "?returnEntry=entry-1&returnScope=weekly&returnDate=2026-12-01";
const title = "下次修伞，要先确认哪些工具？";
const projection = { repeatedThemes: [], changedDecisions: [], openCommitments: [], emergingIdeas: [{
  id: "entry-1", title, body: "上次有两把伞需要替换伞骨。", sourceCardIds: ["card-1"], evidenceIds: ["e-1"],
  epistemicStatuses: ["reported_event"],
  evidence: [{ cardId: "card-1", sourceSegmentId: "s-1", recordingDate: "2026-11-30", snippet: "先把伞骨尺寸量好。" }],
}] };
const sample = ThinkingMatterViewSchema.parse({ matter: {
  id: "old", accountId: "account", question: "以前的问题", mode: "brainstorm", contextMode: "none", status: "active", version: 1,
  goal: "", understanding: "", judgments: [], suggestions: [], arrangements: [], activeGeneration: null,
  createdAt: "2026-11-30T00:00:00Z", updatedAt: "2026-11-30T00:00:00Z",
}, events: [] });
function service(): ThinkingMattersApi {
  const next = { ...sample, matter: { ...sample.matter, id: "created", question: title } };
  return { list: vi.fn(async () => [sample.matter]), get: vi.fn(async () => sample), create: vi.fn(async () => next),
    turn: vi.fn(async () => next), mutate: vi.fn(), recover: vi.fn(), linkCard: vi.fn(), unlinkCard: vi.fn() };
}

describe("a verified return entry in the matter workspace", () => {
  beforeEach(() => { sessionStorage.clear(); window.history.replaceState({}, "", "/reflection/think" + scope); weekly.mockReset(); });

  it("previews only the requested range, preserves the draft, and sends only the user's question with their chosen scope", async () => {
    weekly.mockResolvedValue(projection);
    const api = service();
    const first = render(<ReflectionThinkingMatters accountKey="account" api={api} mode="brainstorm" />);
    const useTopic = await screen.findByRole("button", { name: "用作讨论问题" });
    await waitFor(() => expect(useTopic).toBeEnabled());
    expect(weekly).toHaveBeenCalledWith({ endDate: "2026-12-01" }, expect.any(AbortSignal));
    expect(api.get).not.toHaveBeenCalled(); expect(api.create).not.toHaveBeenCalled(); expect(api.turn).not.toHaveBeenCalled();
    fireEvent.click(useTopic);
    const draft = screen.getByLabelText("你正在想什么");
    expect(draft).toHaveValue(title); expect(draft).toHaveFocus();
    fireEvent.change(draft, { target: { value: "我想先确认工具清单。" } });
    window.dispatchEvent(new Event("pagehide")); first.unmount();
    render(<ReflectionThinkingMatters accountKey="account" api={api} mode="brainstorm" />);
    await screen.findByRole("button", { name: "用作讨论问题" });
    const retained = screen.getByLabelText("你正在想什么");
    expect(retained).toHaveValue("我想先确认工具清单。"); expect(screen.getByRole("button", { name: "用作讨论问题" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "开始一起想" }));
    await waitFor(() => expect(api.turn).toHaveBeenCalledOnce());
    const created = vi.mocked(api.create).mock.calls[0][0];
    expect(created).toMatchObject({ question: "我想先确认工具清单。", contextMode: "none" });
    expect(created).not.toHaveProperty("sourceCardId"); expect(api.linkCard).not.toHaveBeenCalled();
    expect(window.location.search).toBe("?matter=created"); expect(screen.queryByRole("region", { name: "从回看带来的问题" })).not.toBeInTheDocument();
  });

  it("discards a late preview when the reader chooses a different matter", async () => {
    let done!: (projection: unknown) => void;
    weekly.mockImplementationOnce(() => new Promise(resolve => { done = resolve; }));
    const api = service();
    render(<ReflectionThinkingMatters accountKey="account" api={api} mode="brainstorm" />);
    await screen.findByText("正在核对回看条目…");
    fireEvent.change(screen.getByLabelText("选择正在想的事"), { target: { value: "old" } });
    await screen.findByLabelText("继续一起想");
    await act(async () => done(projection));
    expect(screen.queryByRole("button", { name: "用作讨论问题" })).not.toBeInTheDocument();
    expect(window.location.search).toBe("?matter=old"); expect(api.turn).not.toHaveBeenCalled();
  });
});
