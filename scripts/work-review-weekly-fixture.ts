// ASR, meeting extraction and weekly model replies below are synthetic. The preview
// uses the production repositories, weekly executor, queue and HTTP routes.
import { randomUUID } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import Redis from "ioredis";
import { createUser } from "../src/lib/server/auth/session";
import { WorkMeetingCandidateStructuredDataSchema } from "../src/lib/domain/work-review";
import { openWorkReviewDatabase } from "../src/lib/server/work-review/db";
import { WorkReviewRepository } from "../src/lib/server/work-review/repository";
import { WorkProjectRepository } from "../src/lib/server/work-review/project-repository";
import { WorkWeeklyService } from "../src/lib/server/work-review/weekly-service";
import { createFixtureWorkWeeklyRunExecutor, classifyWorkWeeklyGenerationRecovery, classifyWorkWeeklyQaRecovery } from "../src/lib/server/work-review/weekly-ai-runner";
import { createStructuredWorkWeeklySynthesizer, createStructuredWorkWeeklyClaimVerifier, type WorkWeeklyStructuredJsonRequest } from "../src/lib/server/work-review/weekly-ai-provider";
import { createStructuredWorkWeeklyQaAnswerer, createStructuredWorkWeeklyQaVerifier } from "../src/lib/server/work-review/weekly-qa-provider";
import { workWeeklyProfile } from "../src/lib/server/work-review/weekly-ai-test-fixture";
import { startWorkWeeklyRuntime } from "../src/lib/server/queue/work-weekly-runtime";
import { getPipelineQueueConfig } from "../src/lib/server/queue/config";
import { publishQueueWorkerStorageProbe } from "../src/lib/server/queue/storage-probe";

const priv = resolve("tmp/weekly-paper-private");
if (resolve(process.env.APP_DATA_DIR ?? ".") !== resolve(priv,"data") || process.env.REDIS_URL !== "redis://127.0.0.1:43904") throw Error("Select the isolated weekly preview.");
const db = openWorkReviewDatabase();
const service = new WorkWeeklyService(db);
const repository = service.runtimeRepository();
const records = [
  ["检查清单", "本周核对了四份样例，验收清单由两人交叉检查。", "overview"],
  ["验收范围", "会议确定先验收四份样例，补充样例的交付日期仍待核实。", "decisions"],
  ["表述与出处", "核对记录保留原来的段落顺序，每项结论旁都留有可回看的出处。", "in_progress"]
] as const;
type Claim = {id:string;text:string;sourceRefs:string[]};
type Source = {sourceRef:string;sourceKind:string;value:{sourceRef:string;body?:string;text?:string};supportingEvidence?:{sourceRef:string}[]};
type QaUnit = { value: { finding?: { body: string; sourceRef: string; evidenceRefs: string[] } } };
const model: WorkWeeklyStructuredJsonRequest = async input => {
  const message = Array.isArray(input.requestInput) ? input.requestInput[1] : null;
  if (!message || !("content" in message) || typeof message.content !== "string") throw Error("Invalid local model input");
  const pack = JSON.parse(message.content) as {sources:Source[];units:QaUnit[];items:{claim:Claim}[];
    coverageSources:{source:{sourceRef:string};sourceText:string;candidateClaims:{claim:Claim}[]}[]};
  if (input.profile.role === "synthesizer") return {items:pack.sources.flatMap(source=>{
    const row = records.find(entry=>entry[1]===source.value.body);
    return row ? [{section:row[2],text:row[1],claimType:"fact",isInterpretation:false,
      sourceRefs:[...(source.supportingEvidence??[]).map(e=>e.sourceRef),source.sourceRef]}] : [];
  })};
  if (input.profile.role === "qa_answerer") {
    const finding = pack.units.map(unit => unit.value.finding)
      .find(item => item && records.some(record => record[1] === item.body));
    if (!finding) return {status:"insufficient_evidence",answer:"",claims:[],relevantSourceRefs:[]};
    const refs = [finding.evidenceRefs[0] ?? finding.sourceRef];
    const text = finding.body;
    return {status:"answered",answer:text,claims:[{id:"reply_1",text,claimType:"fact",sourceRefs:refs}],relevantSourceRefs:refs};
  }
  const items = pack.items.map(({claim})=>({claimId:claim.id,verdict:"entailed",issueCodes:[],supportedSourceRefs:claim.sourceRefs}));
  if (input.profile.role==="qa_verifier") return {items};
  return {items,disputes:[],coverage:pack.coverageSources.map(({source,sourceText,candidateClaims})=>{
    const claim=candidateClaims.find(c=>sourceText.includes(c.claim.text))?.claim;
    if (!claim) throw Error("Unmatched synthetic source");
    return {sourceRef:source.sourceRef,status:"covered",reasonCode:"covered",claimIds:[claim.id],matches:[{claimId:claim.id,sourceExcerpt:claim.text,claimExcerpt:claim.text}]};
  })};
};
const executor = createFixtureWorkWeeklyRunExecutor({repository,loadSnapshot:({accountId,weeklyReviewId})=>
  service.buildSnapshot(accountId,repository.getReview(accountId,weeklyReviewId).scope),
  synthesizer:createStructuredWorkWeeklySynthesizer({profile:workWeeklyProfile("synthesizer"),requestStructuredJson:model}),
  weeklyVerifier:createStructuredWorkWeeklyClaimVerifier({profile:workWeeklyProfile("verifier"),requestStructuredJson:model}),
  qaAnswerer:createStructuredWorkWeeklyQaAnswerer({profile:workWeeklyProfile("qa_answerer"),requestStructuredJson:model}),
  qaVerifier:createStructuredWorkWeeklyQaVerifier({profile:workWeeklyProfile("qa_verifier"),requestStructuredJson:model})
});
async function seed(label:string) {
  if (!/^(demo|checks|film|sources|empty|inner)(?:-[a-z0-9]+)?$/.test(label)) throw Error("Unknown fixture label");
  const dest=resolve(priv,label+".json");
  if (existsSync(dest)) return;
  const email="weekly-"+randomUUID()+"@example.invalid", password=randomUUID();
  const accountId=(await createUser({email,password,name:"周回顾验收"})).id;
  const now=new Date(), monday=new Date(now);
  monday.setDate(now.getDate()-(now.getDay()+6)%7);
  const day=(d:Date)=>new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"}).format(d);
  const week=day(monday);
  const projects=new WorkProjectRepository(db), meetings=new WorkReviewRepository(db);
  const project=projects.createProject({accountId,operationKey:randomUUID(),name:"样例资料整理",description:null}).project.id;
  if (label.startsWith("empty")) {writeFileSync(dest,JSON.stringify({email,password,accountId,week,project}));return;}
  const upload=randomUUID();
  const meeting=meetings.reserveMeeting({accountId,idempotencyKey:upload,contentHash:"a".repeat(64),sourceUploadId:upload,title:"样例范围核对会",meetingDate:day(now),projectIds:[project]}).meeting;
  meetings.publishSourceUpload({accountId,meetingId:meeting.id,uploadId:upload,originalName:"synthetic.wav",mimeType:"audio/wav",sizeBytes:64,recordingDate:day(now),filePath:resolve(priv,"synthetic.wav"),contentHash:"a".repeat(64)});
  const fence=(stage:"transcription"|"meeting_analysis")=>{
    meetings.queueStage({accountId,meetingId:meeting.id,stage});
    return meetings.claimProcessingAttempt({accountId,meetingId:meeting.id,stage,leaseOwner:"local_weekly",leaseDurationMs:60000,pipelineVersion:"fixture",providerProfile:"fixture"})!;
  };
  const lines=["先确认这一周的记录。",...records.map(r=>r[1]),"我们下次再看补充材料。"];
  const segments=lines.map((text,i)=>({id:randomUUID(),uploadId:upload,startSeconds:i*8,endSeconds:i*8+7,speaker:"发言人 "+(i%2+1),text,confidence:1,sceneLabels:[],valueLabels:[]}));
  const transcript=meetings.publishCanonicalTranscript({accountId,meetingId:meeting.id,fence:fence("transcription"),segments});
  const analysis=fence("meeting_analysis");
  meetings.markAnalysisVerifying({accountId,meetingId:meeting.id,fence:analysis});
  const candidates=meetings.publishAnalysisResult({accountId,meetingId:meeting.id,fence:analysis,canonicalContentDigest:transcript.publication.contentDigest,
    candidates:records.map(([title,body],i)=>{
      const ids=[segments[i+1]!.id];
      return {kind:"discussion_topic",title,body,structuredData:WorkMeetingCandidateStructuredDataSchema.parse({
        decisionFinality:null,rawActorLabel:null,candidateOwner:null,dueAt:null,originalDueExpression:null,actionBasis:null,relatedCommitmentCandidateId:null,planStages:[]}),
        publicationAction:"show_as_candidate",riskLevel:"low",generatorProfile:"fixture",generatorPromptVersion:"local_v1",evidenceSegmentIds:ids,
        timestampQualityBySegmentId:{[ids[0]!]:"provider_exact"},claims:[{claimType:"topic",text:body,evidenceSegmentIds:ids,
        evaluation:{supportVerdict:"entailed",issueCodes:[],riskLevel:"low",publicationAction:"show_as_candidate",confirmationRequired:true,supportedEvidenceIds:ids,generatorProfile:"fixture",verifierProfile:"fixture",verifierPromptVersion:"local_v1",policyVersion:"fixture"}}]};
    })});
  for(const c of candidates) meetings.reviewCandidate({accountId,meetingId:meeting.id,candidateId:c.id,action:"accept",expectedVersion:c.version,operationKey:randomUUID()});
  writeFileSync(dest,JSON.stringify({email,password,accountId,week,project,meeting:meeting.id}));
}
if (process.argv[2]==="worker") {
  const config=getPipelineQueueConfig(), redis=new Redis(config.redisUrl);
  await publishQueueWorkerStorageProbe({config,redis,workerId:"weekly-paper-local"});
  await redis.quit();
  const worker=await startWorkWeeklyRuntime({config,dependencies:{createRuntimeService:async()=>({
    listGenerationRuns:(now,limit)=>repository.listRecoverableGenerationRuns(now,limit),listQaRuns:(now,limit)=>repository.listRecoverableQaRuns(now,limit),
    classifyGenerationRun:classifyWorkWeeklyGenerationRecovery,classifyQaRun:classifyWorkWeeklyQaRecovery,
    runGeneration:req=>executor.runGeneration(req),runQa:req=>executor.runQa(req),
    terminateGenerationUnknownOutcome:req=>executor.terminateGenerationUnknownOutcome(req),terminateQaUnknownOutcome:req=>executor.terminateQaUnknownOutcome(req)
  })}});
  await worker?.runPromise;
} else {try {for (const label of process.argv.slice(3).length?process.argv.slice(3):["demo","checks","film","sources","inner","empty"]) await seed(label);} finally {db.close();}}
