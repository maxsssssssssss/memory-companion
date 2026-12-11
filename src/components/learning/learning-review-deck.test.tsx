import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ReviewCardMark, ReviewDeck } from "./learning-review-deck";

function TwoCards() {
  const [first, setFirst] = useState(true);
  return <ReviewDeck identity="same-session" failed={false}>
    <ReviewCardMark id={first ? "first" : "second"} />
    <h3 data-review-title="">{first ? "第一题" : "第二题"}</h3>
    <button data-turn={first ? "next" : "back"} onClick={() => setFirst(!first)}>{first ? "继续复习" : "上一题"}</button>
  </ReviewDeck>;
}

it("keeps the same opaque top sheet and retraces both sheets from their current playhead", () => {
  const animations: { element: Element; frames: Keyframe[]; timing: KeyframeAnimationOptions; currentTime: number }[] = [];
  const original = Object.getOwnPropertyDescriptor(Element.prototype, "animate");
  Object.defineProperty(Element.prototype, "animate", { configurable: true, value: function (this: Element, frames: Keyframe[], timing: KeyframeAnimationOptions) {
    const animation = { element: this, frames, timing, currentTime: 0, cancel: vi.fn(), finished: new Promise<void>(() => {}) };
    animations.push(animation);
    return animation;
  } });
  vi.stubGlobal("matchMedia", () => Object.assign(new EventTarget(), { matches: false }));
  try {
    render(<TwoCards />);
    fireEvent.click(screen.getByRole("button", { name: "继续复习" }));
    const [front, rear] = animations;
    expect(front.element).toHaveTextContent("第一题");
    expect(rear.element).toHaveTextContent("第二题");
    expect(front.timing).toMatchObject({ duration: 300, direction: "normal" });
    for (const frame of [...front.frames, ...rear.frames]) expect(Number(frame.opacity ?? 1)).toBe(1);

    front.currentTime = 105;
    const count = animations.length;
    fireEvent.click(screen.getByRole("button", { name: "上一题" }));
    const [cover, sink] = animations.slice(count);
    expect(cover.element).toHaveTextContent("第一题");
    expect(cover.frames).toEqual(front.frames);
    expect(sink.frames).toEqual(rear.frames);
    expect(cover.timing.direction).toBe("reverse");
    expect([cover.currentTime, sink.currentTime]).toEqual([195, 195]);

    cover.currentTime = 240;
    const reversingCount = animations.length;
    fireEvent.click(screen.getByRole("button", { name: "继续复习" }));
    const [pull, rise] = animations.slice(reversingCount);
    expect(pull.element).toHaveTextContent("第一题");
    expect(rise.element).toHaveTextContent("第二题");
    expect(pull.timing.direction).toBe("normal");
    expect([pull.currentTime, rise.currentTime]).toEqual([60, 60]);
  } finally {
    cleanup();
    vi.unstubAllGlobals();
    if (original) Object.defineProperty(Element.prototype, "animate", original);
    else Reflect.deleteProperty(Element.prototype, "animate");
  }
});
