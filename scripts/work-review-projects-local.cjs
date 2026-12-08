// Start or reopen the isolated project acceptance preview with the checkout's installed Node 24 dependencies.
const {spawnSync} = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const privateDir = path.join(root, "tmp", "project-archive-private");
const buildDir = "tmp/archive-project-delivery";
const [mode = "serve", ...args] = process.argv.slice(2);
const env = {};
for (const [key, value] of Object.entries(process.env)) {
  if (/^(path|systemroot|windir|comspec|temp|tmp|pathext|userprofile|appdata|localappdata|homedrive|homepath|number_of_processors|processor_architecture|playwright_browsers_path)$/i.test(key)) env[key] = value;
}
Object.assign(env, {
  APP_DATA_DIR:path.join(privateDir, "data"), APP_STORAGE_MODE:"local", PIPELINE_EXECUTION_MODE:"inline",
  NEXT_TELEMETRY_DISABLED:"1", LANGSMITH_TRACING:"false", TZ:"Asia/Shanghai",
  OPENAI_API_KEY:"local-synthetic-only", OPENAI_BASE_URL:"http://127.0.0.1:43885/v1",
  WORK_REVIEW_EXTRACTOR_PROVIDER:"openai-compatible-structured-json", WORK_REVIEW_EXTRACTOR_MODEL:"synthetic-project-review",
  DAILY_BRIEF_E2E_DIST_DIR:buildDir, DAILY_BRIEF_E2E_TSCONFIG:"tmp/project-archive-private/tsconfig.json"
});
const commands = {
  seed:["node_modules/tsx/dist/cli.mjs","scripts/work-review-projects-fixture.ts",...args],
  build:["node_modules/next/dist/bin/next","build"],
  serve:["node_modules/next/dist/bin/next","start","-H","127.0.0.1","-p","43884"],
  model:["scripts/work-review-projects-model.cjs"],
  check:["scripts/work-review-projects-check.cjs",...args],
  playback:["scripts/work-review-projects-playback.cjs"]
};
async function openDemo(){
  const {request,chromium} = require("@playwright/test");
  const baseURL = "http://127.0.0.1:43884";
  const {email,password} = JSON.parse(fs.readFileSync(path.join(privateDir,"demo.json"),"utf8"));
  const client = await request.newContext({baseURL});
  try {
    const login = await client.post("/api/auth/login",{data:{email,password}});
    if (!login.ok()) throw Error("合成账号登录失败（"+login.status()+"）");
    const browser = await chromium.launch({channel:"chrome",headless:false});
    const page = await browser.newPage({storageState:await client.storageState(),viewport:null});
    await page.goto(baseURL+"/work-review/projects");
    await new Promise(resolve=>page.once("close",resolve));
    await browser.close();
  } finally { await client.dispose(); }
}
if (mode === "open") {
  openDemo().catch(e=>{console.error(e.message);process.exitCode=1;});
} else {
  if (!Object.hasOwn(commands, mode)) throw Error("Use seed, build, model, serve, open, check or playback.");
  fs.mkdirSync(privateDir,{recursive:true});
  if (!fs.existsSync(path.join(privateDir,".gitignore"))) fs.writeFileSync(path.join(privateDir,".gitignore"),"*\n");
  if (mode === "build") fs.writeFileSync(path.join(privateDir,"tsconfig.json"),JSON.stringify({
    extends:"../../tsconfig.json",compilerOptions:{incremental:false,baseUrl:"../..",paths:{"@/*":["src/*"]}},
    include:["../../next-env.d.ts","../../src/**/*.ts","../../src/**/*.tsx","../../scripts/**/*.ts","../archive-project-delivery/types/**/*.ts"],
    exclude:["../../node_modules"]
  },null,2));
  const result=spawnSync(process.execPath,commands[mode],{env,cwd:root,stdio:"inherit",windowsHide:true});
  if (result.error) throw result.error;
  process.exitCode=result.status??1;
}
