import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { DailyReflectionSessionValue } from "@/lib/client/daily-reflection-session";
import type { DailyReflectionCardView, DailyReflectionDetailResponse } from "@/lib/domain/daily-reflection-api";
import { ReflectionReadingResult } from "./reflection-reading-result";

const readSource = vi.hoisted(() => vi.fn());
vi.mock("@/lib/client/daily-reflection-api", async importOriginal => {
  const actual = await importOriginal<typeof import("@/lib/client/daily-reflection-api")>();
  return { ...actual, createDailyReflectionApi: () => ({ ...actual.createDailyReflectionApi(), get: readSource }) };
});
vi.mock("./reflection-j-dialog", () => ({
  ReflectionJDialog: ({ children, step, title, close }: {
    children: React.ReactNode;
    step: string | null;
    title: string;
    close: () => void;
  }) => step ? <section aria-label={title} role="dialog"><button onClick={close}>关闭</button>{children}</section> : null
}));

const now = "2026-12-01T01:20:00.000Z";
const sourceQuote = "我们把修伞活动放在图书馆的东侧长桌，这样下雨也能继续。";
const entry = {
  id: "card_1", reflectionId: "reflection_1", cardKind: "decision", proposedTitle: "用东侧长桌办修伞活动",
  proposedText: sourceQuote, userTitle: null, userText: null,
  sourceCandidateIds: ["candidate_1"], evidenceIds: ["segment_1"],
  clusterId: "cluster_1", clusterTitle: "修伞活动", displayTier: "primary", rank: 0,
  confidence: .8, importance: .8, durability: .7, novelty: .6, epistemicStatus: "explicit_user_statement",
  riskFlags: [], actionClaimed: false, reviewStatus: "pending", version: 1, createdAt: now, updatedAt: now,
  evidence: [{ sourceSegmentId: "segment_1", uploadId: "upload_1", effectiveOrigin: "direct_conversation", startSeconds: 1, endSeconds: 7, text: sourceQuote }]
} satisfies DailyReflectionCardView;

function detail(card = entry as DailyReflectionCardView, status: DailyReflectionDetailResponse["reflection"]["status"] = "review_pending") {
  return {
    reflection: { id: "reflection_1", status, version: 2, sourceOrigin: "direct_conversation" },
    upload: { id: "upload_1", recordingDate: "2026-12-01", durationSeconds: 7, originalName: "对话.wav" },
    processingPlan: { uploadId: "upload_1", inputAdapter: "file_picker" }, effectiveOrigin: "direct_conversation",
    segments: [{ id: "segment_1", uploadId: "upload_1", speaker: "Speaker 1", text: sourceQuote, startSeconds: 1, endSeconds: 7 }],
    candidates: [], cards: [card], workingCards: [], admissionResults: [], confirmation: null
  } as unknown as DailyReflectionDetailResponse;
}

function workflow(current: DailyReflectionDetailResponse) {
  return {
    detail: current, operation: "idle", errorMessage: null, reload: vi.fn(async () => {}),
    updateCard: vi.fn(async () => {}), saveWorkingCard: vi.fn(async () => true), finalize: vi.fn(async () => {})
  } satisfies Pick<DailyReflectionSessionValue, "detail" | "operation" | "errorMessage" | "reload" | "updateCard" | "saveWorkingCard" | "finalize">;
}

function result(current: DailyReflectionDetailResponse, review: ReturnType<typeof workflow> & Pick<DailyReflectionSessionValue, "finalizeReceiptPending"> = workflow(current)) {
  return <ReflectionReadingResult accountId="account_1" detail={current} workflow={review} onToday={vi.fn()} />;
}

beforeEach(() => {
  sessionStorage.clear();
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});

describe("formal reading and review surface", () => {
  it.each([
    ["retain_selected", "发布结果待核对"],
    ["recap_only", "完成结果待核对"]
  ] as const)("offers only a read to reconcile the unresolved %s submission", async (intent, label) => {
    const current = detail({ ...entry, reviewStatus: "kept" });
    const review = { ...workflow(current), finalizeReceiptPending: intent };
    render(result(current, review));
    const finish = screen.getByRole("region", { name: "完成这次复盘" });
    expect(within(finish).getByRole("status")).toHaveTextContent(label);
    expect(within(finish).getByRole("button", { name: "仅复盘" })).toBeDisabled();
    expect(within(finish).getByRole("button", { name: "完成这次复盘并长期记住" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "取消长期选择" })).toBeDisabled();
    expect(screen.queryByText("已长期记住")).not.toBeInTheDocument();
    fireEvent.click(within(finish).getByRole("button", { name: "核对提交结果" }));
    expect(review.reload).toHaveBeenCalledExactlyOnceWith(current.reflection.id);
    expect(review.finalize).not.toHaveBeenCalled();
    expect(review.updateCard).not.toHaveBeenCalled();
  });

  it("accepts a work-card checkbox as the very first interaction after opening", () => {
    const current = detail();
    const review = workflow(current);
    render(result(current, review));
    const check = screen.getByRole("checkbox", { name: /^选择：/u });
    expect(check).toBeChecked();
    fireEvent.click(check);
    expect(check).not.toBeChecked();
    expect(screen.getByRole("button", { name: "保存所选卡片" })).toBeDisabled();
    expect(review.updateCard).not.toHaveBeenCalled();
    expect(review.finalize).not.toHaveBeenCalled();
  });

  it("keeps a lost receipt from an admission retry in readback until its outcome is known", () => {
    const current = detail({ ...entry, reviewStatus: "kept" }, "admission_failed");
    const review = { ...workflow(current), finalizeReceiptPending: "retain_selected" as const };
    render(result(current, review));
    expect(screen.queryByRole("button", { name: "重试长期使用" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "核对提交结果" }));
    expect(review.reload).toHaveBeenCalledExactlyOnceWith(current.reflection.id);
    expect(review.finalize).not.toHaveBeenCalled();
  });

  it("lands on the result title and keeps entry actions separate from selection and submission", async () => {
    const current = detail();
    const review = workflow(current);
    render(result(current, review));
    const title = screen.getByRole("heading", { level: 1, name: "整理结果" });
    await waitFor(() => expect(title).toHaveFocus());
    const pick = screen.getByRole("checkbox", { name: /^选择：/u });
    const quote = screen.getByRole("button", { name: "查看原话" });
    const more = screen.getByRole("button", { name: /^条目操作：/u });
    const retain = screen.getByRole("button", { name: "长期记住" });
    expect(pick).toBeChecked();
    expect(retain).toHaveAttribute("aria-pressed", "false");
    for (const trigger of [quote, more, retain]) expect(trigger).toHaveAttribute("type", "button");
    fireEvent.click(more);
    const edit = screen.getByRole("button", { name: "修改" });
    edit.focus();
    fireEvent.keyDown(edit, { key: "Escape" });
    expect(more).toHaveFocus();
    expect(more).toHaveAttribute("aria-expanded", "false");
    expect(quote).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(more);
    fireEvent.click(screen.getByRole("button", { name: "修改" }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "修改条目正文" })).toHaveFocus());
    fireEvent.click(screen.getByRole("button", { name: "取消修改" }));
    await waitFor(() => expect(screen.getByRole("button", { name: /^条目操作：/u })).toHaveFocus());
    fireEvent.click(screen.getByRole("button", { name: "查看原话" }));
    expect(pick).toBeChecked();
    fireEvent.click(pick);
    expect(pick).not.toBeChecked();
    expect(screen.getByRole("button", { name: "查看原话" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "长期记住" })).toHaveAttribute("aria-pressed", "false");
    expect(review.updateCard).not.toHaveBeenCalled();
    expect(review.saveWorkingCard).not.toHaveBeenCalled();
    expect(review.finalize).not.toHaveBeenCalled();
  });

  it("uses the saved source text as-is and waits for server selection before offering final submission", async () => {
    const current = detail({ ...entry, userText: sourceQuote });
    const review = workflow(current);
    const view = render(result(current, review));
    const finalize = /完成这次复盘并长期记住/u;
    expect(screen.getByRole("button", { name: finalize })).toBeDisabled();
    expect(review.updateCard).not.toHaveBeenCalled();
    expect(review.finalize).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "长期记住" }));
    await waitFor(() => expect(review.updateCard).toHaveBeenCalledExactlyOnceWith({
      cardId: "card_1", reviewStatus: "kept", userTitle: null, userText: sourceQuote
    }));
    expect(review.finalize).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: finalize })).toBeDisabled();
    const confirmedChoice = detail({ ...entry, userText: sourceQuote, reviewStatus: "kept" });
    view.rerender(result(confirmedChoice, { ...review, detail: confirmedChoice }));
    expect(screen.getByRole("button", { name: finalize })).toBeEnabled();
    expect(screen.getByRole("region", { name: "完成这次复盘" })).toHaveTextContent(entry.proposedTitle);
    fireEvent.click(screen.getByRole("button", { name: finalize }));
    await waitFor(() => expect(review.finalize).toHaveBeenCalledExactlyOnceWith("retain_selected"));
  });

  it("keeps recap only independent and stops offering confirmation after completion", async () => {
    const current = detail({ ...entry, reviewStatus: "kept" });
    const review = workflow(current);
    const view = render(result(current, review));
    fireEvent.click(screen.getByRole("button", { name: "仅复盘" }));
    await waitFor(() => expect(review.finalize).toHaveBeenCalledExactlyOnceWith("recap_only"));
    expect(review.updateCard).not.toHaveBeenCalled();
    const terminal = detail({ ...entry, reviewStatus: "excluded" }, "completed");
    view.rerender(result(terminal, { ...review, detail: terminal }));
    expect(screen.getByRole("heading", { name: "本次复盘已完成" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "仅复盘" })).not.toBeInTheDocument();
  });

  it("allows a recap with no entries to complete without long-term use", async () => {
    const current = { ...detail(), cards: [] };
    const review = workflow(current);
    render(result(current, review));
    expect(screen.getByRole("heading", { name: "这次没有可保存的条目" })).toBeVisible();
    expect(screen.getByRole("button", { name: "完成这次复盘并长期记住" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "仅复盘" }));
    await waitFor(() => expect(review.finalize).toHaveBeenCalledExactlyOnceWith("recap_only"));
  });

  it("opens quotes at the card and preserves the disclosure and save range after full text", async () => {
    const current = detail();
    readSource.mockResolvedValueOnce(current);
    const review = workflow(current);
    render(result(current, review));
    const selection = screen.getByRole("checkbox", { name: /^选择：/u });
    fireEvent.click(selection);
    const quote = screen.getByRole("button", { name: "查看原话" });
    expect(quote).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(quote);
    expect(quote).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("说话人 1")).toBeVisible();
    const row = quote.closest("li")!;
    const full = within(row).getByRole("button", { name: "查看文字稿" });
    fireEvent.click(full);
    const dialog = screen.getByRole("dialog", { name: "这段录音的文字" });
    expect(await within(dialog).findByRole("searchbox", { name: /搜索这段录音的文字/u })).toBeVisible();
    expect(readSource).toHaveBeenCalledWith(current.reflection.id, expect.any(AbortSignal));
    fireEvent.click(within(dialog).getByRole("button", { name: "关闭" }));
    await waitFor(() => expect(full).toHaveFocus());
    expect(quote).toHaveAttribute("aria-expanded", "true");
    expect(selection).not.toBeChecked();
    expect(review.finalize).not.toHaveBeenCalled();
    expect(review.updateCard).not.toHaveBeenCalled();
  });
});

it("keeps an earlier candidate on the A reader and performs its original explicit candidate decision", async () => {
  const base = detail();
  const candidate = { id: "original-candidate", status: "pending" as const, version: 1, proposedText: sourceQuote, userText: null,
    candidateType: "summary" as const, ordinal: 0, sourceSegmentIds: ["segment_1"], subjectPersonId: null, subjectConfirmed: false,
    reflectionId: base.reflection.id, createdAt: now, updatedAt: now, evidence: entry.evidence };
  const current: DailyReflectionDetailResponse = { ...base, cards: [], candidates: [candidate] };
  const review = workflow(current);
  const decisions = { ...review, acceptAllCandidates: vi.fn(), updateCandidate: vi.fn(), excludeCandidate: vi.fn(), createManualCandidate: vi.fn(),
    revokeCandidate: vi.fn(), activeCandidateId: null };
  const show = (r: DailyReflectionDetailResponse) => <ReflectionReadingResult accountId="account_1" detail={r} workflow={{...review, detail:r}}
    candidateWorkflow={decisions} onToday={vi.fn()} />;
  const view = render(show(current));
  expect(screen.getByRole("heading", { name: "整理结果" })).toBeVisible();
  expect(screen.getByText(sourceQuote)).toBeVisible();
  expect(screen.getByRole("button", { name: "完成这次复盘并长期记住" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "长期记住" }));
  expect(decisions.updateCandidate).toHaveBeenCalledExactlyOnceWith({ candidateId: candidate.id, status: "kept", userText: null, subjectPersonId: null });
  expect(review.finalize).not.toHaveBeenCalled();
  expect(review.updateCard).not.toHaveBeenCalled();
  const kept = { ...current, reflection: { ...current.reflection, version: current.reflection.version + 1 }, candidates: [{ ...candidate, status: "kept" as const }] };
  view.rerender(show(kept));
  fireEvent.click(await screen.findByRole("button", { name: "完成这次复盘并长期记住" }));
  await waitFor(() => expect(review.finalize).toHaveBeenCalledExactlyOnceWith("retain_selected"));
});
