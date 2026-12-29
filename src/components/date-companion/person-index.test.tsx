import { createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DateCompanionSessionValue } from "@/lib/client/date-companion-session";
import { boundSourceKey, indexReader, indexRows, indexSources, type IndexContent } from "./person-index-model";
import { PersonIndex } from "./person-index";
import type { ScrapbookMaterial } from "./companion-person-scrapbook-model";

const date = "2026-10-08";
function fixture(): IndexContent {
  const sources = ["A", "B", "C"].map(id => ({
    id, date, uploadId: "session", quote: "原话" + id, sourceSegmentId: "line" + id, memoryEvidenceIds: [id]
  }));
  const archive: ScrapbookMaterial = {
    id: "draft", kind: "archive", text: "关于秋天的记录", date, sources: [], archiveSources: sources,
    archiveEntry: {
      id: "draft", date, title: "秋天", type: "event", status: "active", updatedAt: date,
      summary: "关于秋天的记录", sources, sourceOrigin: "direct_conversation", sourceStatement: "记录", shared: false
    }
  };
  return {
    person: undefined, isCurrent: true, meetings: [], materials: [
      archive, { id: "memory", kind: "recent", text: "原话B", date, verbatim: true,
        sources: [{ kind: "transcript", presentation: "direct_quote", quote: "原话B", segmentIds: ["lineB"],
          uploadId: "session", recordingDate: date, id: "snapshot", startSeconds: 3901, endSeconds: 3902 }] }
    ]
  };
}

function show(data: IndexContent, query = "") {
  const openSource = vi.fn();
  const props = { data, name: "夏", sectionHref: "/person", manage: "/settings", filter: "all" as const, query,
    complete: true, scope: "test", status: null, meetingHref: () => "/meeting", remember: vi.fn(), openSource,
    session: { mutationState: { status: "idle" }, searchState: { status: "idle" } } as DateCompanionSessionValue };
  const view = render(<PersonIndex {...props} />);
  return { ...view, props, openSource };
}

describe("person experience index", () => {
  beforeEach(() => {
    Object.defineProperty(window, "matchMedia", { configurable: true, value: () =>
      ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) });
  });

  it("preserves simultaneous entries, normalizes local dates and unions the original search results", () => {
    const data = fixture();
    expect(indexRows(data, "２０２６.１０.０８", new Set()).matched).toHaveLength(2);
    expect(indexRows(data, "秋天", new Set(["memory"])).matched.map(r => r.id)).toEqual(["draft", "memory"]);
  });

  it("only displays a known offset for the exact admitted fragment, including hour-long recordings", () => {
    const data = fixture();
    const times = () => indexSources(data.materials[0], data).map(s => s.seconds);
    expect(times()).toEqual([undefined, 3901, undefined]);
    data.materials[1].sources[0].timeKnown = false;
    expect(times()).toEqual([undefined, undefined, undefined]);
    data.isCurrent = false;
    data.materials[1].sources[0].timeKnown = true;
    expect(times()).toEqual([undefined, undefined, undefined]);
  });

  it("does not reassign the second link on reorder, revocation or a changed segment", () => {
    const data = fixture();
    const item = data.materials[0];
    const link = boundSourceKey(item, indexSources(item, data)[1].binding);
    item.archiveSources!.reverse();
    expect(indexReader(data, link)?.binding?.segmentId).toBe("lineB");
    item.archiveSources![1].sourceSegmentId = "lineA";
    expect(indexReader(data, link)).toBeUndefined();
    item.archiveSources![1].sourceSegmentId = "lineB";
    item.archiveSources![1].memoryEvidenceIds = ["new"];
    expect(indexReader(data, link)).toBeUndefined();
    expect(indexReader(data, '["fragment",')).toBeUndefined();
  });

  it("quotes only the single eligible line, never the multi-source summary, with a separate action per fragment", () => {
    const data = fixture();
    const { openSource } = show(data);
    const letter = within(screen.getByRole("region", { name: "阅读所选经历" }));
    expect(letter.getByText("关于秋天的记录")).toBeVisible();
    expect(letter.queryByText("“")).toBeNull();
    fireEvent.click(letter.getAllByRole("button")[1]);
    expect(indexReader(data, openSource.mock.calls[0][0])?.binding?.id).toBe("B");
    fireEvent.click(screen.getByRole("button", { name: /Ta 提到的.*原话B/ }));
    expect(letter.getByText("“")).toBeVisible();
    expect(letter.getAllByRole("button")).toHaveLength(1);
    fireEvent.click(letter.getByRole("button"));
    expect(indexReader(data, openSource.mock.calls[1][0])?.binding?.id).toBe("snapshot");
  });

  function promiseFixture() {
    const data = fixture();
    const promise = { id: "walk", relationshipId: "rel", originatingRecapItemId: "recap",
      text: "周末走走", status: "open" as const, version: 2, sources: [] };
    data.materials = [{ id: promise.id, kind: "promise", text: promise.text, date, sources: [], promise }];
    return { ...show(data), data, promise };
  }

  it("keeps the pending notice in place during a promise press without saving on press or cancellation", () => {
    const { props, rerender } = promiseFixture();
    const save = vi.fn();
    props.session.updatePromise = save;
    const pending = <div className="scrap-read-status"><p role="status">正在读取人物档案…</p></div>;
    for (const finish of [fireEvent.pointerCancel, fireEvent.pointerUp]) {
      rerender(<PersonIndex {...props} complete={false} status={pending} />);
      const button = screen.getAllByRole("button", { name: /标为已完成/ })[0];
      const press = createEvent.pointerDown(button);
      Object.defineProperties(press, { isPrimary: { value: true }, button: { value: 0 } });
      fireEvent(button, press);
      rerender(<PersonIndex {...props} />);
      expect(screen.getByText("正在读取人物档案…")).toBeVisible();
      finish(document.body);
      expect(screen.queryByText("正在读取人物档案…")).toBeNull();
      expect(save).not.toHaveBeenCalled();
    }
  });

  it("keeps both promise controls on one intent even if a fast receipt arrives between pointer clicks", async () => {
    const { data, promise, props, rerender } = promiseFixture();
    const save = vi.fn().mockResolvedValue(undefined);
    props.session.updatePromise = save;
    const controls = () => screen.getAllByRole("button", { name: /周末走走/ }).filter(el => el.hasAttribute("aria-pressed"));
    expect(controls()).toHaveLength(2);
    fireEvent.click(controls()[0], { detail: 1 });
    expect(controls()[1]).toBeDisabled();
    await waitFor(() => expect(controls()[0]).toBeEnabled());
    const saved = { ...data.materials[0], promise: { ...promise, status: "done" as const, version: 3 } };
    rerender(<PersonIndex {...props} data={{ ...data, materials: [saved] }} />);
    fireEvent.click(controls()[0], { detail: 2 });
    fireEvent.click(controls()[0], { detail: 3 });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith("walk", 2, "done", { reconcile: false });
    fireEvent.click(controls()[1], { detail: 0 });
    await waitFor(() => expect(controls()[0]).toBeEnabled());
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith("walk", 3, "open", { reconcile: false });
  });

  it("allows an immediate retry at the same spot and restores a disabled keyboard trigger", async () => {
    const { props } = promiseFixture();
    const save = vi.fn().mockRejectedValueOnce(new Error("保存失败")).mockResolvedValueOnce(undefined);
    props.session.updatePromise = save;
    const button = screen.getAllByRole("button", { name: /标为已完成/ })[1];
    button.focus();
    fireEvent.click(button, { detail: 0 });
    button.blur(); // jsdom does not blur native buttons on disabled changes
    await waitFor(() => expect(button).toHaveAccessibleName(/重试保存/));
    expect(button).toHaveFocus();
    const tap = createEvent.click(button, { detail: 2 });
    Object.defineProperty(tap, "pointerType", { value: "touch" });
    fireEvent(button, tap);
    await waitFor(() => expect(button).toBeEnabled());
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith("walk", 2, "done", { reconcile: true });
  });

  it("does not turn the second click of a failed mouse gesture into a silent retry", async () => {
    const { props } = promiseFixture();
    const save = vi.fn().mockRejectedValueOnce(new Error("保存失败")).mockResolvedValueOnce(undefined);
    props.session.updatePromise = save;
    const button = screen.getAllByRole("button", { name: /标为已完成/ })[0];
    const mouse = (detail: number) => {
      const event = createEvent.click(button, { detail });
      Object.defineProperty(event, "pointerType", { value: "mouse" });
      fireEvent(button, event);
    };
    mouse(1);
    await waitFor(() => expect(button).toHaveAccessibleName(/重试保存/));
    mouse(2);
    mouse(3);
    expect(save).toHaveBeenCalledTimes(1);
    mouse(1);
    await waitFor(() => expect(button).toBeEnabled());
    expect(save).toHaveBeenLastCalledWith("walk", 2, "done", { reconcile: true });
  });

  it("shows edge hints only towards more records and keeps the extra category and the full accessible name", () => {
    const data = fixture();
    data.materials.push({ id: "other", kind: "suggestion", date, text: "去看看照片", sources: [] });
    const { props, rerender } = show(data);
    const name = "一同旅行的朋友 · Summer 👨‍👩‍👧‍👦";
    rerender(<PersonIndex {...props} name={name} />);
    expect(screen.getByRole("link", { name: "返回" + name })).toHaveAttribute("href", "/person");
    expect(screen.getByRole("button", { name: "续聊建议" })).toHaveTextContent("1");
    expect(screen.getByRole("button", { name: "共同经历" })).toHaveTextContent("0");
    const rail = screen.getByRole("region", { name: /已读经历，按记录日期/ });
    Object.defineProperties(rail, { clientHeight: { value: 200 }, scrollHeight: { value: 500 } });
    const earlier = () => screen.queryByRole("button", { name: "更早的经历" });
    fireEvent.scroll(rail);
    expect(rail).not.toHaveAttribute("data-above");
    expect(earlier()).toBeEnabled();
    fireEvent.scroll(rail, { target: { scrollTop: 40 } });
    expect(rail).toHaveAttribute("data-above");
    expect(earlier()).toBeEnabled();
    fireEvent.scroll(rail, { target: { scrollTop: 299.8 } });
    expect(earlier()).toBeNull();
    const strip = screen.getByRole("group", { name: "按内容筛选" });
    Object.defineProperties(strip, { clientWidth: { value: 310 }, scrollWidth: { value: 600 } });
    fireEvent.scroll(strip);
    expect(strip).not.toHaveAttribute("data-before");
    expect(strip).toHaveAttribute("data-after");
    fireEvent.scroll(strip, { target: { scrollLeft: 80 } });
    expect(strip).toHaveAttribute("data-before");
    expect(strip).toHaveAttribute("data-after");
    fireEvent.scroll(strip, { target: { scrollLeft: 290 } });
    expect(strip).not.toHaveAttribute("data-after");
    expect(strip).toHaveAttribute("data-before");
  });

  it("removes the selected prose and source buttons when nothing matches", () => {
    const { rerender, props } = show(fixture());
    rerender(<PersonIndex {...props} query="雨" />);
    expect(screen.queryByRole("article")).toBeNull();
    expect(screen.getByRole("button", { name: "清除筛选" })).toBeEnabled();
    expect(screen.queryByText("关于秋天的记录")).toBeNull();
  });
});
