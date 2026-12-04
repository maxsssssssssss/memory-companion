import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { StrictMode } from "react";
import { ReflectionSession } from "./reflection-session";

const shell = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn() },
  resultArrival: { current: null },
  session: {
    auth: { status: "authenticated", user: { id: "owner" } },
    reflectionId: "source",
    operation: "idle",
    state: "completed",
    errorMessage: null as string | null,
    sourceReadFailure: undefined as "missing" | "unavailable" | undefined,
    reload: vi.fn(),
    detail: {
      reflection: { id: "source", status: "completed" }, candidates: [], text: "此前留在会话里的摘录",
      upload: { id: "upload" }, processingPlan: { uploadId: "upload" },
      segments: [{ id: "s1", uploadId: "upload", speaker: "Speaker 1", text: "先前读到的录音文字" }]
    }
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => shell.router }));
vi.mock("./reflection-app-shell", () => ({ useReflectionApp: () => shell }));
vi.mock("./reflection-reading-result", () => ({ ReflectionReadingResult: ({ detail }: { detail: { text: string } }) => <p>{detail.text}</p> }));

const initialDetail = shell.session.detail;
beforeEach(() => {
  shell.session.reload.mockReset();
  shell.router.replace.mockReset();
  shell.session.state = "completed";
  shell.session.operation = "idle";
  shell.session.errorMessage = null;
  shell.session.sourceReadFailure = undefined;
  shell.session.detail = initialDetail;
});

describe("一起想的来源复盘", () => {
  it.each(["conversation", "matter"] as const)("opens and retries a %s source only after a fresh authorized read", kind => {
    const source = () => <StrictMode><ReflectionSession reflectionId="source" segmentId="s1" thinkOrigin={{ kind, id: "topic" }} /></StrictMode>;
    const view = render(source());
    const refresh = () => view.rerender(source());
    expect(screen.getByRole("heading", { name: "正在核对来源复盘" })).toBeVisible();
    expect(screen.queryByText("此前留在会话里的摘录")).toBeNull();
    expect(shell.session.reload).toHaveBeenCalledTimes(1);
    shell.session.operation = "loading";
    refresh();
    expect(screen.queryByText("此前留在会话里的摘录")).toBeNull();
    shell.session.operation = "idle";
    shell.session.state = "error";
    shell.session.errorMessage = "来源暂时无法读取。";
    refresh();
    expect(screen.getByRole("alert")).toHaveTextContent("来源暂时无法读取");
    expect(screen.getByRole("link", { name: "返回一起想" })).toHaveAttribute("href", "/reflection/think?" + kind + "=topic");
    expect(screen.queryByText("此前留在会话里的摘录")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "重新读取" }));
    expect(shell.session.reload).toHaveBeenCalledTimes(2);
    shell.session.state = "completed";
    shell.session.detail = { ...shell.session.detail, text: "本次成功核对的原话" };
    refresh();
    expect(screen.getByText("本次成功核对的原话")).toBeVisible();
  });
  it("retains the ordinary review's existing reading contract", () => {
    render(<ReflectionSession reflectionId="source" />);
    expect(screen.getByText("此前留在会话里的摘录")).toBeVisible();
  });
  it("returns a nested recording to the same card with its dated journal origin intact", () => {
    render(<ReflectionSession reflectionId="source" segmentId="s1" sourceCardId="card_1"
      cardReturnOrigin={{ kind: "return", scope: "weekly", endDate: "2026-08-24" }} />);
    expect(screen.getByRole("link", { name: "返回卡片" })).toHaveAttribute("href",
      "/reflection/cards/card_1?fromReturn=weekly&endDate=2026-08-24");
  });
  it.each([
    { props: { sourceMemoryId: "memory" }, back: "返回记忆详情" },
    { props: { sourceCardId: "card" }, back: "返回卡片" }
  ])("keeps the source inaccessible on re-entry until the formal read succeeds ($back)", ({ props, back }) => {
    const source = () => <ReflectionSession reflectionId="source" segmentId="s1" {...props} />;
    const view = render(source());
    expect(shell.session.reload).toHaveBeenCalledOnce();
    expect(screen.queryByText("此前留在会话里的摘录")).toBeNull();
    shell.session.state = "error";
    shell.session.errorMessage = "暂时无法读取";
    view.rerender(source());
    expect(screen.getByRole("link", { name: back })).toBeVisible();
    expect(screen.queryByText("此前留在会话里的摘录")).toBeNull();
  });
});

describe("回看来源的文字稿过场", () => {
  const returnHref = "/reflection/reflect?scope=weekly&endDate=2026-12-04";
  const source = () => <StrictMode><ReflectionSession reflectionId="source" segmentId="s1" returnHref={returnHref} /></StrictMode>;
  const dialog = () => screen.getByRole("dialog", { name: "这段录音的文字" });
  const nativeShow = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal");
  const nativeClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "close");

  beforeAll(() => {
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value(this: HTMLDialogElement) { this.open = true; } });
    Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value(this: HTMLDialogElement) { this.open = false; } });
  });
  afterAll(() => {
    for (const [name, descriptor] of [["showModal", nativeShow], ["close", nativeClose]] as const) {
      if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, name, descriptor);
      else Reflect.deleteProperty(HTMLDialogElement.prototype, name);
    }
  });

  function finishRead(segmentId = "s1") {
    shell.session.state = "completed";
    shell.session.operation = "idle";
    shell.session.errorMessage = null;
    shell.session.detail = { ...initialDetail, segments: [{ ...initialDetail.segments[0]!, id: segmentId, text: "刚核对的录音文字" }] };
  }

  it("keeps one reader from the first render through a temporary error, retry and successful segment read", () => {
    const view = render(source());
    const reader = dialog();
    const close = within(reader).getByRole("button", { name: "关闭" });
    expect(shell.session.reload).toHaveBeenCalledExactlyOnceWith("source");
    expect(screen.queryByText("先前读到的录音文字")).not.toBeInTheDocument();
    expect(within(reader).getByRole("status")).toBeVisible();
    shell.session.state = "error";
    shell.session.errorMessage = "暂时无法读取这条复盘，请稍后重试。";
    view.rerender(source());
    expect(dialog()).toBe(reader);
    expect(within(reader).getByRole("alert")).toBeVisible();
    expect(screen.queryByText("先前读到的录音文字")).not.toBeInTheDocument();
    fireEvent.click(within(reader).getByRole("button", { name: "重新读取" }));
    expect(shell.session.reload.mock.calls).toEqual([["source"], ["source"]]);
    shell.session.operation = "loading";
    shell.session.state = "loading";
    view.rerender(source());
    expect(within(reader).getByRole("status")).toBeVisible();
    finishRead();
    view.rerender(source());
    expect(dialog()).toBe(reader);
    expect(within(reader).getByRole("button", { name: "关闭" })).toBe(close);
    expect(within(reader).getByText("刚核对的录音文字")).toBeVisible();
    expect(screen.queryByText("先前读到的录音文字")).not.toBeInTheDocument();
  });

  it.each(["missing", "unavailable"] as const)("removes the transcript on a terminal %s projection within the same reader", failure => {
    const view = render(source());
    const reader = dialog();
    finishRead();
    view.rerender(source());
    expect(within(reader).getByText("刚核对的录音文字")).toBeVisible();
    shell.session.state = "error";
    shell.session.sourceReadFailure = failure;
    view.rerender(source());
    expect(dialog()).toBe(reader);
    expect(within(reader).getByRole("alert")).toHaveTextContent(failure === "missing" ? /找不到|不存在|已删除/ : /不可用|无权/);
    expect(screen.queryByText("刚核对的录音文字")).not.toBeInTheDocument();
    expect(within(reader).queryByRole("searchbox")).not.toBeInTheDocument();
  });

  it("keeps unrelated lines inaccessible when the requested segment has gone", () => {
    const view = render(source());
    const reader = dialog();
    finishRead("other-segment");
    view.rerender(source());
    expect(dialog()).toBe(reader);
    expect(screen.queryByText("刚核对的录音文字")).not.toBeInTheDocument();
    expect(within(reader).getByRole("alert")).toBeVisible();
  });

  it.each(["close", "cancel"])("honors %s during the source read even if the response arrives before return navigation commits", action => {
    const view = render(source());
    const reader = dialog();
    if (action === "close") fireEvent.click(within(reader).getByRole("button", { name: "关闭" }));
    else fireEvent(reader, new Event("cancel", { cancelable: true }));
    expect(shell.router.replace).toHaveBeenCalledExactlyOnceWith(returnHref, { scroll: false });
    finishRead();
    view.rerender(source());
    expect(screen.queryByText("刚核对的录音文字")).not.toBeInTheDocument();
    expect(shell.router.replace).toHaveBeenCalledOnce();
    expect(shell.session.reload).toHaveBeenCalledOnce();
  });
});
