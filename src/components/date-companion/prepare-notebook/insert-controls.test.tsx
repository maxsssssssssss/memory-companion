import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { InsertOptions } from "./insert-controls";

afterEach(cleanup);

it("keeps editing and removal local, closes with Escape and restores keyboard focus", () => {
  const edit = vi.fn();
  render(<InsertOptions id="page-a"><button onClick={edit}>修改</button></InsertOptions>);
  const trigger = screen.getByRole("button", { name: "这条准备的更多操作" });
  fireEvent.click(trigger);
  const action = screen.getByRole("button", { name: "修改" });
  action.focus();
  fireEvent.keyDown(action, { key: "Escape" });
  expect(document.activeElement).toBe(trigger);
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(edit).not.toHaveBeenCalled();
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole("button", { name: "修改" }));
  expect(edit).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("修改")).toBeNull();
});

it("closes the disclosure without taking focus from an outside control", () => {
  render(<><InsertOptions id="page-b"><button>放下</button></InsertOptions><button>历史</button></>);
  fireEvent.click(screen.getByRole("button", { name: "这条准备的更多操作" }));
  const next = screen.getByRole("button", { name: "历史" });
  fireEvent.pointerDown(next);
  next.focus();
  expect(screen.queryByText("放下")).toBeNull();
  expect(document.activeElement).toBe(next);
});
