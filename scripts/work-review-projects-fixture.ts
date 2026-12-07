// Synthetic sources for the archive preview. Run against a dedicated local database only.
import { randomUUID } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createUser } from "../src/lib/server/auth/session";
import { openWorkReviewDatabase } from "../src/lib/server/work-review/db";
import { seedPreparationCase, createPreparationM4 } from "../src/lib/server/work-review/preparation-test-fixture";
import { openWorkAgentRuntime, startWorkAgent } from "../src/lib/server/work-review/agent-service";

const folder = resolve("tmp/project-archive-private");
if (resolve(process.env.APP_DATA_DIR ?? ".") !== resolve(folder, "data")) throw Error("Use the isolated project archive data directory");
const db = openWorkReviewDatabase();
async function seed(label: string) {
  const dest = resolve(folder, label + ".json");
  if (existsSync(dest)) return;
  const email = "project-" + randomUUID() + "@example.invalid", password = randomUUID();
  const user = await createUser({email, password, name:"项目档案验收"});
  if (label.endsWith("-empty")) {
    writeFileSync(dest, JSON.stringify({email, password}));
    return;
  }
  const f = await seedPreparationCase(db, user.id);
  f.projects.updateProject({accountId:user.id, projectId:f.project.id, expectedVersion:f.project.version, name:"客户工单同步一期", operationKey:randomUUID()});
  const aux=f.projects.createProject({accountId:user.id,name:"样例资料整理",description:"整理验收用的会议样例与检查清单。",operationKey:randomUUID()}).project;
  const archived=f.projects.createProject({accountId:user.id,name:"交付记录",operationKey:randomUUID(),description:null}).project;
  f.projects.updateProject({accountId:user.id,projectId:archived.id,status:"archived",expectedVersion:archived.version,operationKey:randomUUID()});
  const m4=createPreparationM4(f);
  // Give the review three real source-bound proposals. This fixture stops at user selection.
  const comparison=structuredClone(m4.comparison);
  comparison.changes[2].sourceFindingIds.push(f.findings.logs);
  const {runtime}=openWorkAgentRuntime(db,{decision:async()=>({tool:"work.compare_meeting",args:{}}),compare:async()=>comparison});
  const task=startWorkAgent(db,user.id,f.project.id,{id:randomUUID(),meetingId:m4.meetingId,goal:"整理第四轮会议的后续工作"});
  try { await runtime.advance(user.id,task.id); } finally { runtime.close(); }
  writeFileSync(dest,JSON.stringify({email,password,project:f.project.id,aux:aux.id,archived:archived.id,meeting:m4.meetingId,task:task.id,comparison,findings:m4.findings},null,2));
  console.log(label+" · 已创建独立合成项目及第四轮核对");
}
const labels = process.argv.length > 2 ? process.argv.slice(2) : ["demo", "checks", "film"];
try {
  for (const label of labels) {
    if (!/^(demo|checks|film|verify)(?:-[a-z0-9]+)?$/.test(label)) throw Error("Unknown fixture label");
    await seed(label);
  }
} finally { db.close(); }
