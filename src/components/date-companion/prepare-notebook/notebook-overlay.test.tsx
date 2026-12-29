import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, it } from "vitest";
import { NotebookOverlay } from "./notebook-interactions";

function Menu() {
  const [open, setOpen] = useState(false);
  return <>
    <button onClick={() => setOpen(true)}>更多讨论操作</button>
    <NotebookOverlay title="本段讨论" open={open} onClose={() => setOpen(false)}>
      <button>先留着</button>
    </NotebookOverlay>
  </>;
}

it("retires the closing menu at the focus handoff and releases a rapidly reused overlay", () => {
  render(<Menu/>);
  const trigger = screen.getByText("更多讨论操作");
  trigger.focus();
  fireEvent.click(trigger);
  const layer = screen.getByRole("dialog").parentElement!;
  expect(screen.getByRole("button", { name: "关闭" })).toHaveFocus();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(trigger).toHaveFocus();
  expect(!layer.isConnected || layer.inert).toBe(true);
  fireEvent.click(trigger);
  expect(screen.getByRole("dialog").parentElement!.inert).toBe(false);
  expect(screen.getByRole("button", { name: "关闭" })).toHaveFocus();
});
