// Local acceptance data. The application continues to use its normal authenticated API.
import { randomUUID, createHash } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createUser, getUserUploadsRootDir } from "../src/lib/server/auth/session";
import { openWorkReviewDatabase } from "../src/lib/server/work-review/db";
import { WorkReviewRepository } from "../src/lib/server/work-review/repository";
import { WorkProjectRepository } from "../src/lib/server/work-review/project-repository";
import { WorkTodoRepository } from "../src/lib/server/work-review/todo-repository";
import { WorkMeetingCandidateStructuredDataSchema } from "../src/lib/domain/work-review";
const root = resolve("tmp/archive-a-data");
if (resolve(process.env.APP_DATA_DIR ?? ".") !== root)
    throw Error("Select the isolated archive fixture directory");
const db = openWorkReviewDatabase();
const repo = new WorkReviewRepository(db), projects = new WorkProjectRepository(db), todos = new WorkTodoRepository(db);
const now = new Date();
const day = (offset: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now.getTime() + offset * 86400000));
const key = randomUUID;
const rows = [
    { kind: "decision", title: "本轮只核对样例范围", body: "这次先核对四条样例，验收清单由两人交叉检查。" },
    { kind: "action_item", title: "整理下一轮检查清单", body: "我会整理检查清单，交付日期等范围确认后再定。" },
    { kind: "open_question", title: "补充样例的日期待定", body: "样例什么时候能够补齐？还需要向协作方确认。" },
    { kind: "proposal", title: "保留旧版对照", body: "建议留一份旧版清单，下次开会时再决定。" }
] as const;
async function seed(label: string) {
    const email = "archive-" + label + "-" + key().slice(0, 7) + "@example.invalid";
    const password = "Archive-" + key().slice(0, 10);
    const user = await createUser({ name: "档案夹验收", email, password });
    const accountId = user.id;
    const project = projects.createProject({ accountId, operationKey: key(), name: "样例资料整理", description: "本地合成验收" }).project;
    const secondary = projects.createProject({ accountId, operationKey: key(), name: "交付核对", description: "本地合成验收" }).project;
    const meeting = (title: string) => {
        const uploadId = key();
        const pcm = Buffer.alloc(44 + 84000 * 16);
        pcm.write("RIFF");
        pcm.writeUInt32LE(pcm.length - 8, 4);
        pcm.write("WAVEfmt ", 8);
        pcm.writeUInt32LE(16, 16);
        pcm.writeUInt16LE(1, 20);
        pcm.writeUInt16LE(1, 22);
        pcm.writeUInt32LE(8000, 24);
        pcm.writeUInt32LE(16000, 28);
        pcm.writeUInt16LE(2, 32);
        pcm.writeUInt16LE(16, 34);
        pcm.write("data", 36);
        pcm.writeUInt32LE(pcm.length - 44, 40);
        const uploads = getUserUploadsRootDir(accountId);
        mkdirSync(uploads, { recursive: true });
        const filePath = resolve(uploads, uploadId + ".wav");
        writeFileSync(filePath, pcm);
        const hash = createHash("sha256").update(pcm).digest("hex");
        const meetingId = repo.reserveMeeting({ accountId, idempotencyKey: key(), sourceUploadId: uploadId, contentHash: hash, title, meetingDate: day(0) }).meeting.id;
        repo.publishSourceUpload({ accountId, meetingId, uploadId, originalName: "fixture.wav", mimeType: "audio/wav", sizeBytes: pcm.length, recordingDate: day(0), filePath, contentHash: hash });
        const fence = (stage: "transcription" | "meeting_analysis") => {
            repo.queueStage({ accountId, meetingId, stage });
            return repo.claimProcessingAttempt({ accountId, meetingId, stage, leaseOwner: "archive-fixture", leaseDurationMs: 60000, pipelineVersion: "fixture", providerProfile: "offline" })!;
        };
        const ids = rows.map(() => key());
        const pub = repo.publishCanonicalTranscript({ accountId, meetingId, fence: fence("transcription"), segments: rows.map((r, i) => ({ id: ids[i], uploadId, startSeconds: i * 21, endSeconds: i * 21 + 18, speaker: "Speaker " + (i % 2 + 1), text: r.body, confidence: 1, sceneLabels: [], valueLabels: [] })) }).publication;
        const stage = fence("meeting_analysis");
        repo.markAnalysisVerifying({ accountId, meetingId, fence: stage });
        const candidates = repo.publishAnalysisResult({ accountId, meetingId, fence: stage, canonicalContentDigest: pub.contentDigest, candidates: rows.map((r, i) => ({ kind: r.kind, title: r.title, body: r.body, structuredData: WorkMeetingCandidateStructuredDataSchema.parse({ decisionFinality: r.kind === "decision" ? "final" : null, actionBasis: r.kind === "action_item" ? "explicit_commitment" : null }), publicationAction: "show_as_candidate", riskLevel: "high", generatorProfile: "offline-synthetic", generatorPromptVersion: "fixture", evidenceSegmentIds: [ids[i]], timestampQualityBySegmentId: { [ids[i]]: "synthetic" }, claims: [] })) });
        const decision = candidates.find(c => c.kind === "decision")!;
        repo.reviewCandidate({ accountId, meetingId, candidateId: decision.id, operationKey: key(), expectedVersion: decision.version, action: "accept" });
        projects.setMeetingProjects({ accountId, meetingId, expectedVersion: repo.getMeeting(accountId, meetingId).version, operationKey: key(), projectIds: [project.id] });
        return meetingId;
    };
    const main = meeting("样例验收范围会"), alternate = meeting("第二轮 · 交接核对");
    const task = (title: string, kind: "self" | "waiting_for_other", due: string | null, inToday: boolean, important: boolean, hasProject: boolean) => todos.createManualTodo({ accountId, operationKey: key(), title, kind, ownerLabel: kind === "self" ? null : "协作方", notes: null, currentDueDate: due, myDayDate: inToday ? day(0) : null, isImportant: important, projectIds: hasProject ? [project.id] : [] });
    task("核对本轮验收清单", "self", null, true, true, true);
    task("等待协作方补充样例", "waiting_for_other", day(0), false, false, true);
    task("等供应商回复", "waiting_for_other", day(-4), false, false, false);
    task("同步延迟监控", "self", day(-2), false, false, false);
    return { email, password, accountId, meeting: main, alternate, project: project.id, secondProject: secondary.id };
}
const existing = process.argv.includes("--test-only") ? JSON.parse(readFileSync("tmp/archive-a-private/accounts.json", "utf8")) : null;
const fixtures = { demo: existing?.demo ?? await seed("reader"), tests: await seed("checks") };
mkdirSync("tmp/archive-a-private", { recursive: true });
writeFileSync("tmp/archive-a-private/accounts.json", JSON.stringify(fixtures, null, 2));
console.log("Prepared reader and independent browser-test accounts", fixtures.demo.meeting);
db.close();
