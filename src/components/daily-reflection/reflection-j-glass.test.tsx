import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { GlassLens } from "../product-system/glass-lens";
import optics from "./optics/reflection-glass.module.css";
import { ReflectionJGlass } from "./reflection-j-glass";

describe("reflection glass handoff", () => {
  it("carries the two optical layers and the last pointer pose without copying a control", () => {
    const { container, unmount } = render(
      <button type="button">
        <span data-record-glass="idle"><ReflectionJGlass activeStream={null} /></span>
      </button>
    );
    const stage = container.querySelector<HTMLElement>("[data-record-glass]")!;
    const light = stage.querySelector<HTMLElement>("[data-glass-pointer-light]")!;
    light.style.transform = "translate(4px, -2px)";
    const lens = new GlassLens();
    try {
      lens.takeGlass(stage);
      unmount();
      const reflection = lens.element.querySelector<HTMLElement>("[data-glass-pointer-light]")!;
      const disc = lens.element.querySelector("[data-glass-disc]")!;
      expect(disc.firstElementChild).toHaveClass(optics.refraction);
      expect(reflection.firstElementChild).toHaveClass(optics.glint);
      expect(reflection.style.transform).toBe("translate(4px, -2px)");
      expect(lens.element).toHaveAttribute("aria-hidden", "true");
      expect(lens.element.querySelector("button, [data-record-glass], img, filter")).toBeNull();
      lens.paint({ x: 80, y: 110, size: 96, volume: .65, icon: .3 });
      expect(disc.querySelector("[data-glass-symbol]")).toHaveStyle({ opacity: "0.3" });
      expect(reflection.style.transform).toBe("translate(4px, -2px)");
    } finally {
      lens.element.remove();
    }
  });
});
