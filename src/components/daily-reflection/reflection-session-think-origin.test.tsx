import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StrictMode } from "react";
import { ReflectionSession } from "./reflection-session";

const shell = vi.hoisted(() => ({
  resultArrival: { current: null },
  session: {
    auth: { status: "authenticated", user: { id: "owner" } },
    reflectionId: "source",
    operation: "idle",
    state: "completed",
    errorMessage: null as string | null,
    reload: vi.fn(),
    detail: { reflection: { id: "source", status: "completed" }, candidates: [], text: "此前留在会话里的摘录" }
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("./reflection-app-shell", () => ({ useReflectionApp: () => shell }));
vi.mock("./reflection-reading-result", () => ({ ReflectionReadingResult: ({ detail }: { detail: { text: string } }) => <p>{detail.text}</p> }));

describe("一起想的来源复盘", () => {
  beforeEach(() => {
    shell.session.reload.mockReset();
    shell.session.state = "completed";
    shell.session.operation = "idle";
    shell.session.errorMessage = null;
    shell.session.detail = { ...shell.session.detail, text: "此前留在会话里的摘录" };
  });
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
  it.each([
    { props: { sourceMemoryId: "memory" }, back: "返回记忆详情" },
    { props: { sourceCardId: "card" }, back: "返回卡片" },
    { props: { returnHref: "/reflection/reflect?scope=weekly" }, back: "返回回看" }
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
