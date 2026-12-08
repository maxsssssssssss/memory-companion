// Inspect the exported movie with normal browser playback and a separate close-up of the exit.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { chromium } = require("@playwright/test");
const assert = require("node:assert/strict");
const out = path.resolve(__dirname, "../output/work-review-archive-a-phase1");

async function reviewVideo() {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage();
    const movie = fs.readFileSync(path.join(out, "walkthrough.mp4")).toString("base64");
    await page.setContent('<video muted preload="auto" src="data:video/mp4;base64,' + movie + '"></video>');
    const stats = await page.locator("video").evaluate(async (video) => {
      const start = performance.now();
      let frames = 0;
      const sample = () => { frames++; if (!video.ended) video.requestVideoFrameCallback(sample); };
      video.requestVideoFrameCallback(sample);
      const ended = new Promise((resolve, reject) => {
        video.addEventListener("ended", resolve, { once: true });
        video.addEventListener("error", reject, { once: true });
      });
      video.playbackRate = 1;
      await video.play();
      await ended;
      const quality = video.getVideoPlaybackQuality();
      return { rate: video.playbackRate, seconds: video.duration, wallSeconds: (performance.now() - start) / 1000,
        width: video.videoWidth, height: video.videoHeight, displayedCallbacks: frames,
        totalFrames: quality.totalVideoFrames, droppedFrames: quality.droppedVideoFrames };
    });
    assert.equal(stats.rate, 1);
    assert.ok(Math.abs(stats.wallSeconds - stats.seconds) < 1);
    assert.ok(stats.displayedCallbacks >= stats.totalFrames * .9);
    const checks = JSON.parse(fs.readFileSync(path.join(out, "meeting-checks.json"))).checks;
    const time = (name) => checks.find(check => check.check === "recording: " + name).result / 1000;
    const ffmpeg = require("ffmpeg-static");
    const extract = (args) => {
      const result = spawnSync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", ...args], { cwd: out, encoding: "utf8" });
      if (result.status !== 0) throw new Error(result.stderr);
    };
    extract(["-i", "walkthrough.mp4", "-vf", "fps=2,scale=360:250,tile=5x4", "-frames:v", "1", "keyframes.jpg"]);
    extract(["-ss", String(time("source exit") - .12), "-i", "walkthrough.mp4", "-vf",
      "fps=25,crop=570:425:805:135,scale=285:212,tile=4x4", "-frames:v", "1", "source-exit.jpg"]);
    fs.writeFileSync(path.join(out, "playback-checks.json"), JSON.stringify({ passed: true, ...stats,
      expand: time("expand"), exit: time("source exit"), confirm: time("confirm") }, null, 2));
    console.log(JSON.stringify(stats));
  } finally { await browser.close(); }
}

reviewVideo().catch(error => { console.error(error); process.exitCode = 1; });
