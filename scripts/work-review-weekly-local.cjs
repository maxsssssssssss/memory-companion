// Local, isolated weekly review preview. Use the checkout's Node 24 installation.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const root = path.resolve(__dirname, "..");
const priv = path.join(root, "tmp", "weekly-paper-private");
const dist = "tmp/weekly-paper-delivery";
const [mode = "serve", ...args] = process.argv.slice(2);
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
  /^(path|systemroot|windir|comspec|temp|tmp|pathext|userprofile|appdata|localappdata|homedrive|homepath|number_of_processors|processor_architecture)$/i.test(k)));
Object.assign(env, {APP_DATA_DIR:path.join(priv,"data"), APP_STORAGE_MODE:"server", PIPELINE_EXECUTION_MODE:"queue",
  REDIS_URL:"redis://127.0.0.1:43904", PIPELINE_QUEUE_NAME:"weekly-paper-local", PIPELINE_RECOVERY_INTERVAL_MS:"10000",
  NEXT_TELEMETRY_DISABLED:"1", LANGSMITH_TRACING:"false", TZ:"Asia/Shanghai",
  DAILY_BRIEF_E2E_DIST_DIR:dist, DAILY_BRIEF_E2E_TSCONFIG:"tmp/weekly-paper-private/tsconfig.json"});
const scripts = {
  build:["node_modules/next/dist/bin/next","build"],
  serve:["node_modules/next/dist/bin/next","start","-H","127.0.0.1","-p","43894"],
  seed:["node_modules/tsx/dist/cli.mjs","scripts/work-review-weekly-fixture.ts","seed",...args],
  worker:["node_modules/tsx/dist/cli.mjs","scripts/work-review-weekly-fixture.ts","worker"]
};
async function open() {
  const {chromium,request} = require("@playwright/test");
  const client = await request.newContext({baseURL:"http://127.0.0.1:43894"});
  const {email,password,week} = JSON.parse(fs.readFileSync(path.join(priv,"demo.json"),"utf8"));
  try {
    const login = await client.post("/api/auth/login",{data:{email,password}});
    if (!login.ok()) throw Error("合成账号登录失败");
    const browser = await chromium.launch({channel:"chrome",headless:false});
    const session = login.headers()["set-cookie"].split(";")[0];
    const separator = session.indexOf("=");
    const context = await browser.newContext({viewport:null,timezoneId:"Asia/Shanghai"});
    await context.addCookies([{name:session.slice(0,separator),value:session.slice(separator+1),url:"http://127.0.0.1:43894",httpOnly:true,sameSite:"Lax"}]);
    const page = await context.newPage();
    await page.goto("http://127.0.0.1:43894/work-review/weekly?weekStart="+week+"&scope=all");
    await page.waitForEvent("close",{timeout:0});
    await browser.close();
  } finally { await client.dispose(); }
}
if (mode === "open") open().catch(e=>{console.error(e.message);process.exitCode=1;});
else {
  if (!Object.hasOwn(scripts,mode)) throw Error("Use build, seed, worker, serve or open.");
  fs.mkdirSync(priv,{recursive:true});
  if (mode === "build") fs.writeFileSync(path.join(priv,"tsconfig.json"),JSON.stringify({
    extends:"../../tsconfig.json",compilerOptions:{incremental:false,baseUrl:"../..",paths:{"@/*":["src/*"]}},
    include:["../../next-env.d.ts","../../src/**/*.ts","../../src/**/*.tsx","../../scripts/**/*.ts","../weekly-paper-delivery/types/**/*.ts"],
    exclude:["../../node_modules"]
  },null,2));
  const result = spawnSync(process.execPath,scripts[mode],{cwd:root,env,stdio:"inherit",windowsHide:true});
  if (result.error) throw result.error;
  process.exitCode=result.status??1;
}
