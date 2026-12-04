import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DailyReflectionWorkingCardView } from "@/lib/domain/daily-reflection-api";

import { CardReaderView } from "./card-reader-view";

const card: DailyReflectionWorkingCardView = {
  id: "card_1",
  sourceReflectionIds: ["reflection_1"],
  title: "报名时预先确认伞型",
  content: "报名表上加一个伞型选项，就能提前配好零件。",
  cardKind: "insight",
  evidenceIds: [],
  status: "saved",
  importance: 0.8,
  novelty: 0.7,
  relatedCardIds: [],
  tags: [],
  visibility: "private",
  sourceUnavailable: false,
  memoryLifecycleStatus: "not_admitted",
  memoryLifecycleVersion: 0,
  memoryLifecycleUpdatedAt: null,
  version: 1,
  createdAt: "2026-08-13T08:00:00.000Z",
  updatedAt: "2026-08-13T08:00:00.000Z"
};

function setupReader() {
  const props = {
    card: undefined,
    cardId: card.id,
    summary: card,
    animate: true,
    loading: true,
    quotesOpen: false,
    position: { y: 0, restoreKey: 1 },
    onClose: vi.fn(),
    onExited: vi.fn(),
    onRetry: vi.fn(),
    onEdit: vi.fn(),
    onDraft: vi.fn(),
    onCancelEdit: vi.fn(),
    onSave: vi.fn(),
    onVerify: vi.fn(),
    onQuotes: vi.fn(),
    onPosition: vi.fn(),
    onSource: vi.fn(),
    onLifecycle: vi.fn()
  };
  const view = render(<CardReaderView {...props} />);
  const dialog = screen.getByRole("dialog", { name: card.title });
  const heading = within(dialog).getByRole("heading", { name: card.title });
  const back = within(dialog).getByRole("button", { name: "返回卡片" });

  return { dialog, heading, back, onRetry: props.onRetry, onPosition: props.onPosition,
    update: (state: Partial<Parameters<typeof CardReaderView>[0]>) => view.rerender(<CardReaderView {...props} {...state} />) };
}

describe("CardReaderView first load", () => {
  const showModal = vi.fn(function (this: HTMLDialogElement) { this.open = true; });
  const original = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal");
  beforeEach(() => {
    showModal.mockClear();
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: showModal });
  });
  afterEach(() => {
    if (original) Object.defineProperty(HTMLDialogElement.prototype, "showModal", original);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
    vi.unstubAllGlobals();
  });

  it("fills the existing title and reading surface across first failure and retry", () => {
    const { dialog, heading, back, onRetry, update } = setupReader();
    expect(back).toHaveFocus();
    expect(within(dialog).getByRole("status")).toHaveTextContent("正在读取完整内容");
    update({ loading: false, error: "读取中断，请重试。" });
    expect(within(dialog).getByRole("alert")).toHaveTextContent("读取中断，请重试。");
    const retry = within(dialog).getByRole("button", { name: "重新尝试" });
    retry.focus();
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledOnce();
    update({ loading: true });
    expect(retry).toHaveFocus();
    expect(retry).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledOnce();
    update({ loading: false, card: { ...card, evidence: [] } });
    expect(showModal).toHaveBeenCalledOnce();
    expect(screen.getByRole("dialog", { name: card.title })).toBe(dialog);
    expect(within(dialog).getByRole("heading", { name: card.title })).toBe(heading);
    expect(within(dialog).getByRole("button", { name: "返回卡片" })).toBe(back);
    expect(heading).toHaveFocus();
    expect(within(dialog).getByText(card.content)).toBeVisible();
  });

  it("leaves focus on the user's chosen control when a retry succeeds", () => {
    const { dialog, back, update } = setupReader();
    update({ loading: false, error: "读取中断，请重试。" });
    fireEvent.click(within(dialog).getByRole("button", { name: "重新尝试" }));
    update({ loading: true });
    back.focus();
    update({ loading: false, card: { ...card, evidence: [] } });
    expect(back).toHaveFocus();
  });

  it("retains the painted content through close and ignores an interrupted exit after reopening", async () => {
    const { dialog, update } = setupReader();
    const sheet = dialog as HTMLDialogElement;
    sheet.close = () => { sheet.open = false; };
    let cancelTransition!: () => void;
    sheet.getAnimations = () => [{
      finished: new Promise((_, reject) => { cancelTransition = () => reject(new Error("Transition canceled")); })
    } as Animation];
    const detail = { ...card, evidence: [] };
    const show = () => update({ cardId: card.id, card: detail, loading: false, memory: <p>已长期记住</p> });
    const close = () => update({ cardId: undefined, loading: false });
    show();
    close();
    expect(sheet.open).toBe(false);
    expect(sheet).toHaveAttribute("inert");
    expect(sheet).toHaveTextContent("已长期记住");
    show();
    await act(async () => cancelTransition());
    expect(sheet.open).toBe(true);
    expect(sheet).toHaveTextContent("已长期记住");
    close();
    await act(async () => cancelTransition());
    expect(sheet).not.toHaveTextContent("已长期记住");
  });

  it("restores a clamped read point when delayed content adds space, until the user scrolls", () => {
    let resize: () => void = () => undefined;
    const disconnect = vi.fn();
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: () => void) { resize = callback; }
      observe() { return undefined; }
      disconnect = disconnect;
    });
    const { dialog, update, onPosition } = setupReader();
    const port = dialog.querySelector<HTMLElement>("[data-reader-scroll]")!;
    let top = 0;
    let limit = 160;
    Object.defineProperty(port, "scrollTop", { get: () => top, set: (next: number) => { top = Math.min(limit, next); } });

    update({ card: { ...card, evidence: [] }, loading: false, position: { y: 320, restoreKey: 2 } });
    expect(top).toBe(160);
    fireEvent.scroll(port);
    expect(onPosition).not.toHaveBeenCalled();
    limit = 480;
    resize();
    expect(top).toBe(320);
    fireEvent.scroll(port);
    expect(onPosition).toHaveBeenLastCalledWith(320);

    update({ card: { ...card, evidence: [] }, loading: false, position: { y: 640, restoreKey: 3 } });
    expect(top).toBe(480);
    fireEvent.wheel(port);
    expect(onPosition).toHaveBeenLastCalledWith(480);
    limit = 750;
    resize();
    expect(top).toBe(480);
    expect(disconnect).toHaveBeenCalledTimes(2);
  });
});
