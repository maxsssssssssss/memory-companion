import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { PromiseVM, SourceRefVM } from "@/lib/domain/date-companion";
import { CompanionPrepare, matchesPrepareSource } from "./companion-prepare";

const source: SourceRefVM = {
  id: "s", uploadId: "upload", segmentIds: ["segment"], recordingDate: "2026-12-16",
  startSeconds: 68, endSeconds: 75, quote: "一起选一张照片。", kind: "transcript",
  presentation: "direct_quote", canOpenTranscript: true, speakerLabel: "我"
};
const promise: PromiseVM = {
  id: "p", relationshipId: "r", originatingRecapItemId: "i", text: "下次带上照片", status: "open",
  version: 1, sources: [source]
};

describe("read-only preparation reader", () => {
  it("keeps the two disclosure states in sync and identifies the source before navigating", () => {
    const open = vi.fn();
    const view = render(<CompanionPrepare items={[]} openPromises={[promise]} onOpenSource={open}
      readingScope="local-session" notebookId="local/one"/>);
    expect(screen.getByRole("link", { name: "回到相处讨论" })).toHaveAttribute("href",
      "/date-companion/a/prepare?preparation=local%2Fone");
    const summary = screen.getByText("你答应过").closest("summary");
    expect(summary).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(screen.getByText("你答应过"));
    expect(summary).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByText("展开"));
    expect(screen.getByText("收起").closest("summary")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/我 · 直接原话 · 1:08/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "在完整文字稿中查看" }));
    expect(open).toHaveBeenCalledWith(source, "segment");
    expect(matchesPrepareSource("local-session", "upload", "segment")).toBe(true);
    expect(matchesPrepareSource("other-session", "upload", "segment")).toBe(false);
    expect(matchesPrepareSource("local-session", "upload", "wrong")).toBe(false);
    expect(matchesPrepareSource("local-session", "wrong", "segment")).toBe(false);
    expect(JSON.stringify(history.state)).not.toContain(source.quote);
    view.unmount();

    render(<CompanionPrepare items={[]} openPromises={[promise]} readingScope="other-session" newDraft />);
    expect(screen.getByText("你答应过").closest("summary")).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("link", { name: "回到相处讨论" })).toHaveAttribute("href",
      "/date-companion/a/prepare?draft=new");
  });

  it("omits empty evidence and does not manufacture a timestamp for an undated extract", () => {
    render(<CompanionPrepare items={[]} openPromises={[
      { ...promise, sources: [{ ...source, timeKnown: false, canOpenTranscript: false }] },
      { ...promise, id: "x", text: "没有可核对内容", sources: [{ ...source, quote: " " }] }
    ]} />);
    fireEvent.click(screen.getByText("你答应过"));
    fireEvent.click(screen.getByText("展开"));
    expect(screen.queryByText(/1:08|没有可核对内容/)).toBeNull();
    expect(screen.getByText("已保留可核对原话")).toBeInTheDocument();
    fireEvent.click(screen.getByText("收起"));
    expect(screen.getByText("展开").closest("summary")).toHaveAttribute("aria-expanded", "false");
  });
});
