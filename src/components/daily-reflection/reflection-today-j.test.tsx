import { render, screen, fireEvent, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { DailyReflectionSessionValue, ReflectionRecordingRecovery } from "@/lib/client/daily-reflection-session";
import type { DailyReflectionHistoryItem } from "@/lib/domain/daily-reflection-api";
import { ReflectionTodayJ } from "./reflection-today-j";

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
const resultArrival = { current: null as string | null };
let session: Partial<DailyReflectionSessionValue>;

vi.mock("next/navigation", () => ({ useRouter: () => navigation }));
vi.mock("./reflection-app-shell", () => ({
  useReflectionApp: () => ({ session, resultArrival, browserRecordingEnabled: false, toySyncEnabled: true })
}));
vi.mock("./reflection-j-dialog", () => ({
  ReflectionJDialog: ({ children, step, title }: {
    children: React.ReactNode;
    step: string | null;
    title: string;
  }) => step ? <section aria-label={title} role="dialog">{children}</section> : null
}));

const draft: ReflectionRecordingRecovery = {
  accountId: "account_1",
  operationKey: "original_operation",
  file: new File(["audio"], "会后录音.wav", { type: "audio/wav" }),
  sourceOrigin: "direct_conversation",
  recordingDate: "2026-11-26",
  inputAdapter: "browser_recorder",
  reflectionId: null,
  phase: "draft",
  localCopy: "saved",
  errorMessage: null
};

beforeEach(() => {
  vi.clearAllMocks();
  resultArrival.current = null;
  session = {
    auth: { status: "authenticated", user: { id: "account_1", email: "mock@trial.invalid" } },
    recordingRecovery: draft,
    recordingRecoveryReady: true,
    history: [],
    historyState: "ready",
    refreshHistory: vi.fn(async () => {}),
    operation: "idle",
    retryRecordingUpload: vi.fn(async () => {})
  };
});

describe("J recording submission handoff", () => {
  it("keeps the dated submitting surface until the accepted route takes over", () => {
    const view = render(<ReflectionTodayJ dateKey="2026-11-30" initialCapture="resume" />);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "开始整理" }));
    expect(screen.getByRole("heading", { name: "正在提交录音" })).toBeVisible();
    expect(view.container.querySelector("[data-reflection-submission-date] time")).toHaveAttribute("datetime", draft.recordingDate);

    const accepted: ReflectionRecordingRecovery = {
      ...draft, file: null, phase: "saved", reflectionId: "accepted_task", uploadState: "accepted"
    };
    session = { ...session, recordingRecovery: accepted };
    view.rerender(<ReflectionTodayJ dateKey="2026-11-30" initialCapture="resume" />);

    expect(navigation.push).toHaveBeenCalledWith("/reflection/sessions/accepted_task", { scroll: false });
    expect(resultArrival.current).toBe("accepted_task");
    expect(screen.getByRole("heading", { name: "正在读取这次复盘" })).toBeVisible();
    expect(screen.queryByRole("navigation", { name: "其他记录方式" })).not.toBeInTheDocument();
    expect(view.container.querySelector("[data-reflection-submission-date] time")).toHaveAttribute("datetime", draft.recordingDate);
    session = { ...session, recordingRecovery: { ...accepted } };
    view.rerender(<ReflectionTodayJ dateKey="2026-11-30" initialCapture="resume" />);
    expect(navigation.push).toHaveBeenCalledTimes(1);
    expect(session.retryRecordingUpload).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "返回今天" }));
    expect(resultArrival.current).toBeNull();
    expect(navigation.replace).toHaveBeenCalledWith("/reflection", { scroll: false });
    expect(screen.getByRole("navigation", { name: "其他记录方式" })).toBeVisible();
  });

  it("follows the same task after an explicit recovery lookup confirms receipt", () => {
    session.recordingRecovery = { ...draft, phase: "interrupted", uploadState: "unresolved" };
    session.retryRecordingUpload = vi.fn(async () => {
      session.recordingRecovery = { ...draft, phase: "checking" };
    });
    const view = render(<ReflectionTodayJ dateKey="2026-11-30" initialCapture="resume" />);
    const recovery = screen.getByRole("dialog", { name: "继续这次复盘" });
    fireEvent.click(within(recovery).getByRole("button", { name: "核对进度并继续上传" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(session.retryRecordingUpload).toHaveBeenCalledTimes(1);
    session = { ...session, recordingRecovery: {
      ...draft, file: null, phase: "saved", reflectionId: "recovered_task", uploadState: "accepted"
    } };
    view.rerender(<ReflectionTodayJ dateKey="2026-11-30" initialCapture="resume" />);
    expect(navigation.push).toHaveBeenCalledExactlyOnceWith("/reflection/sessions/recovered_task", { scroll: false });
    expect(screen.getByRole("heading", { name: "正在读取这次复盘" })).toBeVisible();
  });
});

function item(id: string, recordingName: string, status: DailyReflectionHistoryItem["status"]): DailyReflectionHistoryItem {
  return {
    id, status, inputMethod: "file_upload", sourceOrigin: "user_reflection", recordingDate: "2026-11-30",
    recordingName: `${recordingName}.wav`, sourceStatement: "本地样本", candidateCount: 0, pendingCount: 0,
    keptCount: 0, excludedCount: 0, rememberedCount: 0, notSavedCount: 0, subjectPersonIds: [],
    transcriptAvailable: true, createdAt: "2026-11-30T09:30:00.000Z", updatedAt: "2026-11-30T09:32:00.000Z"
  };
}

describe("today records and capture choices", () => {
  it("links directly to current unfinished work and completed records without exposing a progress percentage", () => {
    session = { ...session, recordingRecovery: null, history: [
      item("old", "完成的记录", "completed"), item("next", "待看一遍", "review_pending"), item("current", "本次对话", "transcribing")
    ] };
    render(<ReflectionTodayJ dateKey="2026-11-30" />);

    expect(screen.getByRole("heading", { name: "今天", level: 1 })).toBeVisible();
    expect(screen.getByRole("button", { name: "上传录音" })).toBeEnabled();
    const continuing = screen.getByRole("region", { name: "继续复盘" });
    expect(within(continuing).getAllByRole("link")[0]).toHaveTextContent("正在转写");
    expect(within(continuing).getByRole("link", { name: /本次对话.*正在转写/u })).toHaveAttribute("href", "/reflection/sessions/current");
    expect(within(continuing).getByRole("link", { name: /待看一遍.*待确认/u })).toBeVisible();
    expect(within(continuing).queryByText(/%/u)).not.toBeInTheDocument();
    const recent = screen.getByRole("region", { name: "最近复盘" });
    expect(within(recent).getByRole("link", { name: /完成的记录.*已完成/u })).toBeVisible();
    expect(within(recent).getByRole("link", { name: "查看最近记录" })).toHaveAttribute("href", "/reflection/sessions");
  });

  it("distinguishes initial loading, read failures and a confirmed empty history", () => {
    session = { ...session, historyState: "loading" };
    const { rerender } = render(<ReflectionTodayJ dateKey="2026-11-30" />);
    expect(screen.getByText("正在读取最近复盘…")).toBeVisible();
    expect(screen.queryByText(/还没有复盘记录/u)).not.toBeInTheDocument();

    session = { ...session, historyState: "error" };
    rerender(<ReflectionTodayJ dateKey="2026-11-30" />);
    expect(screen.getByRole("alert")).toHaveTextContent("暂时无法读取最近复盘。");
    fireEvent.click(screen.getByRole("button", { name: "重新读取" }));
    expect(session.refreshHistory).toHaveBeenCalledOnce();

    session = { ...session, historyState: "ready" };
    rerender(<ReflectionTodayJ dateKey="2026-11-30" />);
    expect(screen.getByText(/还没有复盘记录/u)).toBeVisible();
  });
});
