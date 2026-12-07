// Run from a checkout with its normal dependencies installed, using Node 24.
const { spawnSync } = require("node:child_process");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const [mode = "serve", ...args] = process.argv.slice(2);
const commands = {
  build: ["node_modules/next/dist/bin/next", "build"],
  seed: ["node_modules/tsx/dist/cli.mjs", "scripts/work-review-archive-fixture.ts"],
  serve: ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "43872"],
  check: ["scripts/work-review-archive-acceptance.cjs"],
  replay: ["scripts/work-review-archive-replay.cjs"]
};
if (!Object.hasOwn(commands, mode)) throw new Error("Use build, seed, serve, check or replay.");
const env = {};
for (const [key, value] of Object.entries(process.env)) {
  if (/^(Path|SystemRoot|windir|COMSPEC|TEMP|TMP|PATHEXT|USERPROFILE|APPDATA|LOCALAPPDATA|HOMEDRIVE|HOMEPATH|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|PLAYWRIGHT_BROWSERS_PATH)$/i.test(key)) env[key] = value;
}
Object.assign(env, {
  APP_DATA_DIR: path.join(root, "tmp", "archive-a-data"),
  APP_STORAGE_MODE: "local", PIPELINE_EXECUTION_MODE: "inline", NEXT_TELEMETRY_DISABLED: "1",
  LANGSMITH_TRACING: "false", TZ: "Asia/Shanghai"
});
const run = command => spawnSync(process.execPath, command, { cwd: root, env, stdio: "inherit", windowsHide: true });
let result = run([...commands[mode], ...args]);
if (mode === "build" && result.status === 0) result = run(["scripts/sanitize-next-traces.mjs"]);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
