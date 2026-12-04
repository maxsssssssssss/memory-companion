import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ThinkingProgressDrawer } from "./thinking-progress-drawer";

describe("ThinkingProgressDrawer", () => {
  it("keeps the same sheet across a reversed exit and disposes it after the final visual transition", async () => {
    const content = (open: boolean) => <ThinkingProgressDrawer title="修伞" open={open} animate onClose={() => {}}>
      <label>尚未提交<input defaultValue="第二项的草稿" /></label>
    </ThinkingProgressDrawer>;
    const { rerender } = render(content(true));
    const sheet = screen.getByRole("dialog", { name: "进展" }) as HTMLDialogElement;
    const field = screen.getByLabelText("尚未提交");
    let finish!: () => void;
    Object.defineProperty(sheet, "getAnimations", { value: () => [{ finished: new Promise<void>(resolve => { finish = resolve; }) }] });
    rerender(content(false));
    expect(sheet.open).toBe(false);
    expect(sheet).toContainElement(field);
    const earlierExit = finish;
    rerender(content(true));
    await act(async () => earlierExit());
    expect(screen.getByRole("dialog", { name: "进展" })).toBe(sheet);
    expect(screen.getByLabelText("尚未提交")).toBe(field);
    rerender(content(false));
    await act(async () => finish());
    expect(sheet).not.toBeInTheDocument();
  });

  it("closes without an animationend event and leaves a nested cancel to its own sheet", () => {
    const onClose = vi.fn();
    const view = (open: boolean) => <ThinkingProgressDrawer open={open} animate={false} onClose={onClose}>
      <dialog open aria-label="确认"><button type="button">取消</button></dialog>
    </ThinkingProgressDrawer>;
    const { rerender } = render(view(true));
    const child = screen.getByRole("dialog", { name: "确认" }), parent = screen.getByRole("dialog", { name: "进展" });
    fireEvent(child, new Event("cancel", { bubbles: true, cancelable: true }));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent(parent, new Event("cancel", { cancelable: true }));
    expect(onClose).toHaveBeenCalledOnce();
    rerender(view(false));
    expect(parent).not.toBeInTheDocument();
  });
});
