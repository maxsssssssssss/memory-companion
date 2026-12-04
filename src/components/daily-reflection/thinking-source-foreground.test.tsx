import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DailyReflectionApiError, type DailyReflectionApi } from "@/lib/client/daily-reflection-api";
import { createThinkingMattersApi } from "@/lib/client/reflection-thinking-matters-api";
import { ReflectionThinkingMatters } from "./reflection-thinking-matters";

type CardRead = DailyReflectionApi["getWorkingCard"];
const preview: Awaited<ReturnType<CardRead>> = { card: {
  id: "card_seed", title: "前台核对的卡片", content: "虚构记录", cardKind: "question", status: "saved",
  evidenceIds: [], evidence: [], sourceReflectionIds: ["reflection_seed"], sourceUnavailable: false,
  importance: 0.5, novelty: 0.5, relatedCardIds: [], tags: [], visibility: "private",
  memoryLifecycleStatus: "not_admitted", memoryLifecycleVersion: 0, memoryLifecycleUpdatedAt: null,
  version: 3, createdAt: "2026-12-01T09:00:00Z", updatedAt: "2026-12-01T09:00:00Z",
} };

function returnToTab() {
  for (const state of ["hidden", "visible"]) {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
    fireEvent(document, new Event("visibilitychange"));
  }
  Reflect.deleteProperty(document, "visibilityState");
}

async function openPreview() {
  window.history.replaceState({}, "", "/reflection/think?card=card_seed");
  const api = { ...createThinkingMattersApi(), list: vi.fn(async () => []), create: vi.fn(), linkCard: vi.fn(), turn: vi.fn(), mutate: vi.fn() };
  const getWorkingCard = vi.fn<CardRead>().mockResolvedValue(preview);
  render(<ReflectionThinkingMatters api={api} cardApi={{ getWorkingCard }} mode="brainstorm" />);
  const dialog = within(await screen.findByRole("dialog", { name: "进展" }));
  const allow = dialog.getByLabelText("允许这件事使用这张卡片");
  await waitFor(() => expect(allow).toBeEnabled());
  fireEvent.click(allow);
  return { dialog, getWorkingCard, allow, api };
}

describe("card preview revalidation in the progress drawer", () => {
  it.each([404, 410])("removes missing sources and their grant control after %i; late data cannot restore them", async status => {
    const { dialog, getWorkingCard, api } = await openPreview();
    let release!: (value: typeof preview) => void;
    getWorkingCard.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    returnToTab();
    await waitFor(() => expect(release).toBeDefined());
    getWorkingCard.mockRejectedValueOnce(new DailyReflectionApiError(status, "missing_source"));
    returnToTab();
    await dialog.findByText("这张卡片或原始来源目前不可用，不会使用旧摘录。");
    await act(async () => release(preview));
    expect(dialog.queryByText(preview.card.title)).toBeNull();
    expect(dialog.queryByLabelText("允许这件事使用这张卡片")).toBeNull();
    expect(dialog.queryByRole("button", { name: "重新核对资料" })).toBeNull();
    fireEvent.click(dialog.getByRole("button", { name: "重新核对卡片" }));
    await dialog.findByText(preview.card.title);
    expect(dialog.getByLabelText("允许这件事使用这张卡片")).not.toBeChecked();
    for (const write of [api.create, api.linkCard, api.turn, api.mutate]) expect(write).not.toHaveBeenCalled();
  });

  it("shows retry on a transient 503 and restores only the matching version", async () => {
    const { dialog, getWorkingCard, allow, api } = await openPreview();
    getWorkingCard.mockRejectedValueOnce(new DailyReflectionApiError(503, "unavailable"));
    returnToTab();
    const retry = await dialog.findByRole("button", { name: "重新核对资料" });
    expect(allow).toBeDisabled();
    expect(dialog.queryByText(preview.card.title)).toBeNull();
    expect(dialog.queryByText(/原始来源目前不可用/)).toBeNull();
    fireEvent.click(retry);
    await dialog.findByText(preview.card.title);
    expect(allow).toBeEnabled();
    expect(allow).toBeChecked();
    expect(api.linkCard).not.toHaveBeenCalled(); expect(api.create).not.toHaveBeenCalled();
  });
});
