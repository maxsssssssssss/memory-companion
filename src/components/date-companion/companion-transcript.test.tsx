import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { TranscriptLineVM } from "@/lib/domain/date-companion";

import { CompanionTranscript } from "./companion-transcript";

const scrollIntoView = vi.fn();

const lines: TranscriptLineVM[] = [
  {
    id: "segment-later",
    uploadId: "upload-1",
    startSeconds: 65,
    endSeconds: 72,
    speakerId: "speaker_b",
    text: "下次可以一起看那部电影。"
  },
  {
    id: "segment-earlier",
    uploadId: "upload-1",
    startSeconds: 5,
    endSeconds: 12,
    speakerId: "speaker_a",
    speakerLabel: "我",
    text: "我记得你喜欢手冲咖啡。"
  }
];

describe("CompanionTranscript", () => {
  beforeEach(() => {
    scrollIntoView.mockClear();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView
    });
  });

  it("sorts transcript lines by time and focuses the requested source segment", async () => {
    render(<CompanionTranscript highlightedSegmentId="segment-earlier" lines={lines} />);

    const renderedLines = screen.getAllByRole("listitem");
    expect(renderedLines[0]).toHaveAttribute("data-segment-id", "segment-earlier");
    expect(renderedLines[1]).toHaveAttribute("data-segment-id", "segment-later");

    const highlightedLine = document.getElementById("transcript-segment-earlier");
    expect(highlightedLine).toHaveAttribute("aria-current", "true");
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "center" }));
    expect(highlightedLine).toHaveFocus();
  });

  it("labels the saved excerpt search, chapters and filtered counts with the same scope", () => {
    render(<CompanionTranscript readerTitle="已保存的来源片段" scope="saved" lines={lines} />);
    expect(screen.getByRole("heading", {name: "已存片段"})).toBeVisible();
    expect(screen.getByText("已存 2 段")).toBeVisible();
    fireEvent.change(screen.getByRole("searchbox", {name: "搜索已保存的片段"}), {target: {value: "手冲"}});
    expect(screen.getByText("匹配 1 / 已存 2 段")).toBeVisible();
    expect(screen.queryByText("完整记录")).toBeNull();
  });

  it("searches only the loaded transcript and reports the filtered count", () => {
    render(<CompanionTranscript lines={lines} />);

    fireEvent.click(screen.getByRole("button", { name: "展开完整文字稿" }));
    expect(screen.getByRole("searchbox", { name: "搜索完整文字稿" }))
      .toHaveAttribute("placeholder", "在这次相处的文字稿里搜索");
    fireEvent.change(screen.getByRole("searchbox", { name: "搜索完整文字稿" }), {
      target: { value: "电影" }
    });

    expect(screen.getByText("下次可以一起看那部电影。")).toBeInTheDocument();
    expect(screen.queryByText("我记得你喜欢手冲咖啡。")).not.toBeInTheDocument();
    expect(screen.getByText("1 / 2 条")).toBeInTheDocument();
  });

  it("supports recording search copy and a speaker alias without inventing missing times", () => {
    const prompt = "搜索这段录音的文字";
    render(<CompanionTranscript readerTitle="这段录音的文字" fullSearchPrompt={prompt} countUnit="段" lines={[
      { ...lines[1], startSeconds: 0, speakerLabel: "说话人 1", speakerSearchAlias: "Speaker 1" },
      { id: "missing-time", uploadId: "upload-1", text: "没有时间资料的原话。" }
    ]} />);

    const search = screen.getByRole("searchbox", { name: prompt });
    expect(search).toHaveAttribute("placeholder", prompt);
    expect(screen.getByText("共 2 段")).toBeVisible();
    expect(screen.getAllByText("0:00")).toHaveLength(1);
    expect(screen.getByText("没有时间资料的原话。").closest("li")?.querySelector("time")).toBeNull();
    expect(screen.queryByText(/ – /)).not.toBeInTheDocument();
    fireEvent.change(search, { target: { value: "Speaker 1" } });
    expect(screen.getByText("1 / 2 段")).toBeVisible();
    expect(screen.getByText("说话人 1")).toBeVisible();
    expect(screen.queryByText("没有时间资料的原话。")).not.toBeInTheDocument();
  });

  it("keeps the full transcript collapsed by default and lets the user expand or collapse it", () => {
    render(<CompanionTranscript lines={lines} />);

    const expandButton = screen.getByRole("button", { name: "展开完整文字稿" });
    expect(expandButton).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("searchbox", { name: "搜索完整文字稿" })).not.toBeInTheDocument();
    expect(screen.queryByText("我记得你喜欢手冲咖啡。")).not.toBeInTheDocument();

    fireEvent.click(expandButton);
    const collapseButton = screen.getByRole("button", { name: "收起完整文字稿" });
    expect(collapseButton).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("searchbox", { name: "搜索完整文字稿" })).toBeInTheDocument();
    expect(screen.getByText("我记得你喜欢手冲咖啡。")).toBeInTheDocument();

    fireEvent.click(collapseButton);
    expect(screen.getByRole("button", { name: "展开完整文字稿" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("searchbox", { name: "搜索完整文字稿" })).not.toBeInTheDocument();
  });

  it("opens automatically and clears filtering when a source segment is requested", async () => {
    const { rerender } = render(<CompanionTranscript lines={lines} />);

    fireEvent.click(screen.getByRole("button", { name: "展开完整文字稿" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "搜索完整文字稿" }), {
      target: { value: "电影" }
    });
    fireEvent.click(screen.getByRole("button", { name: "收起完整文字稿" }));

    rerender(<CompanionTranscript highlightedSegmentId="segment-earlier" lines={lines} />);

    await waitFor(() => expect(screen.getByRole("button", { name: "收起完整文字稿" })).toHaveAttribute("aria-expanded", "true"));
    expect(screen.getByRole("searchbox", { name: "搜索完整文字稿" })).toHaveValue("");
    const highlightedLine = document.getElementById("transcript-segment-earlier");
    expect(highlightedLine).toHaveAttribute("aria-current", "true");
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "center" }));
    expect(highlightedLine).toHaveFocus();
  });

  it("locates an insert's source only within its owned scroll port, without moving dialog ancestors", async () => {
    const port = document.createElement("div");
    Object.defineProperty(port, "clientHeight", { value: 400 });
    port.getBoundingClientRect = () => ({ top: 100 } as DOMRect);
    port.scrollTop = 80;
    const before = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () {
      return this.dataset.segmentId === "segment-earlier" ? { top: 500, height: 80 } as DOMRect : before.call(this);
    };
    try {
      const { rerender } = render(<CompanionTranscript readingScrollRef={{ current: port }} readerTitle="完整记录" highlightedSegmentId="segment-earlier" lines={lines} />);
      const target = document.getElementById("transcript-segment-earlier");
      await waitFor(() => expect(target).toHaveFocus());
      expect(port.scrollTop).toBe(320);
      expect(scrollIntoView).not.toHaveBeenCalled();
      port.scrollTop = 120;
      rerender(<CompanionTranscript readingScrollRef={{ current: port }} readerTitle="完整记录" highlightedSegmentId="segment-earlier" lines={[...lines]} />);
      expect(port.scrollTop).toBe(120);
    } finally { HTMLElement.prototype.getBoundingClientRect = before; }
  });
});
