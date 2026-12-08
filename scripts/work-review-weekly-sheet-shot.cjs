// Capture an open weekly sheet in Playwright/Chrome after filling its content.
const { writeFile } = require("node:fs/promises");

async function captureWeeklySheet(dialog, filename) {
  await dialog.waitFor({ state: "visible" });
  const surface = await dialog.evaluate(async (element) => {
    await document.fonts.ready;
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    await frame();
    const ancestors = [];
    for (let node = element; node; node = node.parentElement) ancestors.push(node);
    const animations = () => ancestors.flatMap((node) => node.getAnimations());
    // A running entrance can be cancelled by a live reduced-motion change.
    // Recheck after the browser has painted its replacement or terminal style.
    const running = () => animations().filter((a) => a.playState === "running");
    for (let active = running(); active.length; active = running()) {
      if (active.some((a) => a.effect?.getComputedTiming().iterations === Infinity)) {
        throw new Error("The sheet has a repeating animation");
      }
      await Promise.allSettled(active.map((a) => a.finished));
      await frame();
    }
    if (!element.isConnected || element.closest("[data-leaving]") ||
        ancestors.some((node) => Number(getComputedStyle(node).opacity) < 1)) {
      throw new Error("Weekly sheet did not settle at full opacity");
    }
    return { background: getComputedStyle(element).backgroundColor, viewport: [innerWidth, innerHeight],
      dpr: devicePixelRatio, scroll: scrollY };
  });
  const page = dialog.page();
  const session = await page.context().newCDPSession(page);
  try {
    // The content surface is in device pixels; do not apply a CSS-pixel clip at native zoom.
    const { data } = await session.send("Page.captureScreenshot", {
      format: "png", fromSurface: true, captureBeyondViewport: false
    });
    const png = Buffer.from(data, "base64");
    await writeFile(filename, png);
    return { ...surface, pixels: [png.readUInt32BE(16), png.readUInt32BE(20)] };
  } finally {
    await session.detach();
  }
}

module.exports = { captureWeeklySheet };
