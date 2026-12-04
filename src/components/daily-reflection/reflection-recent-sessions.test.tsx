import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { DailyReflectionHistoryItem } from "@/lib/domain/daily-reflection-api";
import { ReflectionRecentSessions } from "./reflection-recent-sessions";

const state = vi.hoisted(() => ({
  session: {
    history: [] as DailyReflectionHistoryItem[],
    historyState: "ready",
    refreshHistory: vi.fn()
  }
}));

vi.mock("./reflection-app-shell", () => ({ useReflectionApp: () => state }));

function historyItem(overrides: Partial<DailyReflectionHistoryItem>): DailyReflectionHistoryItem {
  return {
    id: "reflection_1",
    status: "review_pending",
    inputMethod: "file_upload",
    sourceOrigin: "user_reflection",
    recordingDate: "2026-11-28",
    sourceStatement: "验收录音",
    candidateCount: 0,
    pendingCount: 0,
    keptCount: 0,
    excludedCount: 0,
    rememberedCount: 0,
    notSavedCount: 0,
    subjectPersonIds: [],
    transcriptAvailable: true,
    createdAt: "2026-11-30T08:30:01.000Z",
    updatedAt: "2026-11-30T08:34:00.000Z",
    ...overrides
  };
}

describe("recent reflections in the reading UI", () => {
  it("identifies recordings from the same day without changing their order or links", () => {
    const longName = "同日长录音文件名".repeat(12) + ".wav";
    const browserName = "daily-reflection-2026-11-28.webm";
    state.session.history = [
      historyItem({ id: "named", recordingName: longName, sourceOrigin: "direct_conversation", durationSeconds: 65.8 }),
      historyItem({ id: "browser_later", recordingName: browserName, durationSeconds: 18, createdAt: "2026-11-30T09:30:02.000Z" }),
      historyItem({ id: "browser_earlier", recordingName: browserName, durationSeconds: 18 })
    ];
    render(<ReflectionRecentSessions />);

    const links = within(screen.getByRole("list")).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/reflection/sessions/named", "/reflection/sessions/browser_later", "/reflection/sessions/browser_earlier"
    ]);
    expect(links[0]).toHaveTextContent(longName);
    expect(links[0]).toHaveTextContent("2026-11-28");
    expect(links[0]).toHaveTextContent("真实交流");
    expect(links[0]).toHaveTextContent("时长 01:05");
    expect(links[0]).not.toHaveTextContent("创建于");
    expect(links[1]).toHaveTextContent("2026-11-28 的复盘");
    expect(links[1]).toHaveTextContent("独自复盘");
    expect(links[1]).toHaveTextContent("创建于");
    expect(links[1].querySelector("time")?.dateTime).toBe("2026-11-30T09:30:02.000Z");
    expect(links[2].querySelector("time")?.dateTime).toBe("2026-11-30T08:30:01.000Z");
    expect(screen.queryByText(browserName)).not.toBeInTheDocument();
  });

  it("uses actual creation time as a separately labelled fallback when recording metadata is absent", () => {
    state.session.history = [historyItem({ recordingDate: null, sourceOrigin: "unknown" })];
    render(<ReflectionRecentSessions />);

    const link = screen.getByRole("link", { name: /复盘记录/u });
    expect(link).toHaveTextContent("创建于");
    expect(link).not.toHaveTextContent("2026-11-30 的复盘");
    expect(link).not.toHaveTextContent(/时长|独自复盘|真实交流/u);
    expect(link.querySelector("time")?.dateTime).toBe("2026-11-30T08:30:01.000Z");
  });
});
