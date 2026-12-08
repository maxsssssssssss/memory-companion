import {act,fireEvent,render,screen,waitFor,within,cleanup} from "@testing-library/react";
import {afterEach,describe,expect,it,vi} from "vitest";
import {WorkAgentPage} from "./work-agent-page";
import {ProjectReadingDialog} from "./work-project-evidence";
import WorkProjectRoute from "@/app/work-review/projects/[projectId]/page";
import type {WorkAgentProjectView,WorkAgentTaskView} from "@/lib/domain/work-agent";
// P3 has its own actual-editor suite. Keep these P1/P2 fixtures scoped to their API.
vi.mock("./work-preparation-panel",()=>{const reload=async()=>{};return {
  PreparationMaterial:()=>null,usePreparationArchive:()=>({reload,data:{preparations:[],tasks:[],meetings:[]},drafts:new Map()})
};});
async function showFacts(){fireEvent.click(await screen.findByRole("tab",{name:"工作脉络"}));}
function openComparison(){fireEvent.click(screen.getByText(/^项目比较 · /,{selector:"summary"}));}

function projectTranscript() {
  const source = {
    findingId: "finding_b", meetingId: "meeting_3", meetingTitle: "合成会议", meetingDate: "2026-10-27",
    fingerprint: "a".repeat(64),
    evidence: [{ segmentId: "segment_1", publicationId: "publication_1", text: "引用片段", startSeconds: 0, endSeconds: 20 }]
  };
  const transcript = "合成全文的定位片段";
  const full = {
    meeting: {
      id: source.meetingId, title: source.meetingTitle, meetingDate: source.meetingDate,
      sourceUploadId: "upload_1", version: 1, canonicalPublicationId: "publication_1",
      ingestionStatus: "transcript_ready", analysisStatus: "review_ready", reviewStatus: "completed",
      createdAt: "2026-10-27T08:00:00Z", updatedAt: "2026-10-27T08:00:00Z"
    },
    transcriptSegments: [{ id: "segment_1", uploadId: "upload_1", startSeconds: 0, endSeconds: 20, text: transcript }],
    candidates: [], findings: [], speakerAliases: []
  };
  return {source,transcript,full};
}

afterEach(()=>{cleanup();history.replaceState(null,"","/");vi.unstubAllGlobals();});
function view():WorkAgentProjectView {
  const task:WorkAgentTaskView={task:{id:"task-example-1234",version:1,goal:"整理本次会议后续工作",status:"waiting",wait:{kind:"work_selection",refId:"preview_1",message:"选择修改"},
    budget:{maxCalls:16,maxInputChars:48000,maxOutputTokens:8000,maxComputeMs:600000,maxSteps:16,maxNoProgress:3},usage:{calls:2,inputTokens:null,outputTokens:null,unknownUsageCalls:2,computeMs:10,steps:2}},
    artifact:{id:"preview_1",taskId:"task-example-1234",taskVersion:1,meetingId:"meeting_3",state:"preview",createdAt:"2026-10-28T00:00:00Z",sources:[],applied:null,
      coverage:{meetingsRead:3,meetingsAvailable:3,findingsRead:10,findingsAvailable:10,todosRead:3,todosAvailable:3,limited:false,notice:"已读取3/3场会议；缺少记录不证明未完成。"},
      comparison:{items:[{category:"changed",text:"B正式替代A",status:"suggestion",sourceFindingIds:["finding_b"]},{category:"uncertain",text:"日志期限仍待核实",status:"uncertain",sourceFindingIds:["finding_logs"]}],changes:[]},
      preview:{id:"preview_1",fingerprint:"a".repeat(64),sourceFingerprint:"b".repeat(64),selectedKeys:null,changes:[
        {change:{key:"deploy",kind:"update_todo",todoId:"todo_1",title:"B方案部署",ownerLabel:"林晨",dueDate:"2026-10-30",label:"调整原部署待办",sourceFindingIds:["finding_b"]},before:JSON.stringify({title:"A方案部署",status:"open",owner:"林晨",due:"2026-10-28"}),after:JSON.stringify({title:"B方案部署",owner:"林晨",due:"2026-10-30"})},
        {change:{key:"vendor",kind:"complete_todo",todoId:"todo_2",label:"完成供应商等待",sourceFindingIds:["finding_logs"]},before:"等待供应商",after:"已完成"},
      ]}}};
  for(const item of task.artifact!.preview!.changes)item.review=item.change.key==="vendor"
    ?{status:"blocked",reason:"会议明确说尚未回复，完成操作与依据矛盾。",sourceFindingIds:["finding_logs"]}
    :{status:"confirmable",reason:"未发现明确矛盾，仍需用户核对。",sourceFindingIds:[]};
  return {project:{id:"project_1",name:"合成工单项目"},tasks:[task],threads:[],timeline:[],openLoops:[{id:"todo_2",kind:"todo",todoId:"todo_2",title:"供应商等待",status:"waiting",basis:"record",text:"供应商等待仍需核实",reasons:["等待记录尚未完成。"],sources:[],linkedTodos:[]}]};
}
describe("Work Agent actual confirmation page",()=>{
  it("opens the requested project tab before the browser URL has changed", async () => {
    history.replaceState(null, "", "/work-review/projects?section=review");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(view())));
    const route = await WorkProjectRoute({ params: Promise.resolve({ projectId: "project_1" }),
      searchParams: Promise.resolve({ section: "prepare" }) });
    render(route);
    expect(await screen.findByRole("tab", { name: "会前准备", selected: true })).toBeInTheDocument();
  });

  it("keeps the legacy preparation hash working on direct entry", async () => {
    history.replaceState(null, "", "/work-review/projects/project_1#work-preparation");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(view())));
    const route = await WorkProjectRoute({ params: Promise.resolve({ projectId: "project_1" }), searchParams: Promise.resolve({}) });
    render(route);
    expect(await screen.findByRole("tab", { name: "会前准备", selected: true })).toBeInTheDocument();
  });

  it("expands dated facts and radar evidence, filters waiting work, and marks invalid history",async()=>{
    const data=view();data.tasks=[];
    const source={findingId:"finding_b",meetingId:"meeting_3",meetingTitle:"合成M3",meetingDate:"2026-10-27"};
    data.timeline=[{id:"b",date:source.meetingDate,title:"B替代A",text:"因为配额不足，正式采用B。",status:"confirmed_relation",label:"替代决定",sources:[source],canRetract:true,eventId:"event_b"},
      {id:"lost",date:"2026-10-28",title:"历史关系依据已失效",text:"不再使用旧依据。",status:"source_invalid",label:"解决问题",sources:[],canRetract:false}];
    data.openLoops.push({id:"logs",title:"日志期限",kind:"question",status:"unresolved",basis:"record",text:"日志期限仍未解决",sources:[source],reasons:["尚无解决关系。"],linkedTodos:[]});
    const fetcher=vi.fn(async(url:string)=>url.includes("findingId=")?Response.json({source:{...source,body:"正式采用B",evidence:[{segmentId:"s",text:"原文：配额不足，正式采用B。",startSeconds:0,endSeconds:20,timestampQuality:"synthetic"}]}}):Response.json(data));
    vi.stubGlobal("fetch",fetcher);render(<WorkAgentPage projectId="project_1"/>);
    await showFacts();
    const timeline=await screen.findByRole("region",{name:"决策时间线"});
    fireEvent.click(within(timeline).getByText("查看历史与来源（2 条）"));
    fireEvent.click(within(timeline).getByText("2026-10-27",{selector:"time"}).closest("summary")!);
    fireEvent.click(within(timeline).getByRole("button",{name:/查看原文 · 合成M3/}));
    expect(await screen.findByRole("dialog")).toHaveTextContent("原文：配额不足");
    fireEvent.keyDown(document,{key:"Escape"});
    const radar=screen.getByRole("region",{name:"未闭环事项雷达"});
    expect(within(radar).getByText("日志期限")).toBeInTheDocument();
    fireEvent.click(within(radar).getByRole("button",{name:"等待他人"}));
    expect(within(radar).queryByText("日志期限")).not.toBeInTheDocument();
    expect(within(radar).getByText("供应商等待")).toBeInTheDocument();
    fireEvent.click(within(timeline).getByText("2026-10-28",{selector:"time"}).closest("summary")!);
    expect(within(timeline).getAllByRole("button",{name:"撤回错误关联"})).toHaveLength(1);
    expect(fetcher.mock.calls.at(-1)?.[0]).toContain("findingId=finding_b");
  });
  it("shows empty/loading/error states and drops the previous project's data during navigation",async()=>{
    const data=view();data.tasks=[];data.openLoops=[];
    let release!:(value:Response)=>void;
    vi.stubGlobal("fetch",vi.fn(async(url:string)=>url.includes("project_2")?new Promise<Response>(resolve=>{release=resolve;}):Response.json(data)));
    const page=render(<WorkAgentPage projectId="project_1"/>);
    expect(screen.getByText("正在读取项目成果…")).toBeInTheDocument();
    await showFacts();await screen.findByText("还没有可展示的历史");expect(screen.getByText("暂未发现需要关注的记录")).toBeInTheDocument();
    page.rerender(<WorkAgentPage projectId="project_2"/>);
    expect(screen.queryByText("合成工单项目")).not.toBeInTheDocument();
    release(Response.json({error:"forbidden"},{status:404}));
    await screen.findByText("需要核对");expect(screen.queryByText("正在读取项目成果…")).not.toBeInTheDocument();
    expect(screen.queryByRole("region",{name:"决策时间线"})).not.toBeInTheDocument();
  });
  it("does not show a late source response after changing projects",async()=>{
    let release!:(value:Response)=>void;
    const next=view();next.project={id:"project_2",name:"另一个项目"};next.tasks=[];
    vi.stubGlobal("fetch",vi.fn(async(url:string)=>url.includes("findingId=")?new Promise<Response>(resolve=>{release=resolve;}):Response.json(url.includes("project_2")?next:view())));
    const page=render(<WorkAgentPage projectId="project_1"/>);
    await screen.findByText("合成工单项目");openComparison();fireEvent.click(screen.getAllByRole("button",{name:"查看原文 1"})[0]);
    page.rerender(<WorkAgentPage projectId="project_2"/>);await screen.findByText("另一个项目");
    await act(async()=>release(Response.json({source:{meetingTitle:"旧项目原文",meetingDate:"2026-10-27",body:"旧项目内容",evidence:[]}})));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();expect(screen.queryByText("旧项目内容")).not.toBeInTheDocument();
  });
  it("rechecks open project transcript on focus and distinguishes a read failure from lost access", async () => {
    const {source,transcript,full} = projectTranscript();
    let sourceStatus = 200;
    let transcriptStatus = 200;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("findingId=")) return sourceStatus === 200
        ? Response.json({ source })
        : Response.json({ error: "work_agent_source_changed" }, { status: sourceStatus });
      if (url.includes("/meetings/")) return transcriptStatus === 200
        ? Response.json(full)
        : Response.json({ error: "internal_error" }, { status: transcriptStatus });
      return Response.json(view());
    }));
    render(<WorkAgentPage projectId="project_1"/>);
    await screen.findByText("合成工单项目");
    openComparison();
    fireEvent.click(screen.getAllByRole("button", { name: "查看原文 1" })[0]);
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(await within(dialog).findByRole("button", { name: /查看上下文/ }));
    expect(await within(dialog).findByText(transcript)).toBeInTheDocument();

    transcriptStatus = 500;
    source.fingerprint = "b".repeat(64);
    fireEvent.focus(window);
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("暂时无法读取");
    expect(within(dialog).queryByText(transcript)).not.toBeInTheDocument();
    transcriptStatus = 200;
    fireEvent.click(within(dialog).getByRole("button", { name: "重新读取原文" }));
    expect(await within(dialog).findByText(transcript)).toBeInTheDocument();

    sourceStatus = 409;
    fireEvent.focus(window);
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("状态已变化");
    expect(within(dialog).queryByText(transcript)).not.toBeInTheDocument();
  });
  it("revalidates a visible open transcript without a focus event and stops on close", async () => {
    vi.useFakeTimers();
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const {source,transcript,full} = projectTranscript();
    let sourceReads = 0, fullReads = 0, revoked = false;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("findingId=")) {
        sourceReads++;
        return revoked ? Response.json({error:"work_agent_source_changed"}, {status:409}) : Response.json({source});
      }
      fullReads++;
      return Response.json(full);
    }));
    const props = {url:"/api/work-reviews/projects/project_1/agent", revision:0, onClose:vi.fn()};
    try {
      const page = render(<ProjectReadingDialog {...props} reading={{id:source.findingId, segment:"segment_1"}}/>);
      const advance = (ms:number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
      await advance(0);
      const original = screen.getByText(transcript);
      await advance(5000);
      expect([sourceReads,fullReads]).toEqual([2,1]);
      expect(screen.getByText(transcript)).toBe(original);

      visibility.mockReturnValue("hidden");
      await advance(5000);
      expect([sourceReads,fullReads]).toEqual([2,1]);
      visibility.mockReturnValue("visible");
      revoked = true;
      await advance(5000);
      expect([sourceReads,fullReads]).toEqual([3,1]);
      expect(screen.getByRole("alert")).toHaveTextContent("状态已变化");
      expect(screen.queryByText(transcript)).not.toBeInTheDocument();

      page.rerender(<ProjectReadingDialog {...props} reading={null}/>);
      await advance(10000);
      expect([sourceReads,fullReads]).toEqual([3,1]);
    } finally {
      visibility.mockRestore();
      vi.useRealTimers();
    }
  });
  it("shows old/new state, submits only selected items and requires a final confirmation",async()=>{
    let data=view();const writes:Record<string,unknown>[]=[];
    vi.stubGlobal("fetch",vi.fn(async(_url:string,init?:RequestInit)=>{
      if(init?.method==="PATCH"){
        const body=JSON.parse(init.body as string);writes.push(body);
        if(body.action==="select"){
          data=structuredClone(data);data.tasks[0].artifact!.preview!.selectedKeys=body.selection.keys;
          data.tasks[0].task.wait={kind:"confirmation",message:"确认",refId:"approval_1"};
          data.tasks[0].task.approval={id:"approval_1",actionId:"approval_1",taskVersion:1,tool:"work.apply_confirmed_changes",fingerprint:"c".repeat(64),status:"pending",createdAt:"2026-10-28T00:00:00Z",title:"保存选中修改",summary:"固定预览",target:"project_1",content:"",sourceFingerprint:"b".repeat(64)};
        }else if(body.action==="approval"){
          data=structuredClone(data);data.tasks[0].task.status="ended";data.tasks[0].task.approval=undefined;
          data.tasks[0].artifact!.state="applied";data.tasks[0].artifact!.applied={selectedKeys:["deploy"],rejectedKeys:["vendor"],eventIds:[],todoIds:["todo_1"],confirmedAt:"2026-10-28T00:00:00Z"};
        }
        return Response.json({task:data.tasks[0]});
      }
      return Response.json(data);
    }));
    const rendered=render(<WorkAgentPage projectId="project_1"/>);
    await screen.findByRole("checkbox",{name:"调整原部署待办"});openComparison();await screen.findByText("B正式替代A",{exact:false});
    expect(screen.getByText(/内容：A方案部署/)).toBeInTheDocument();
    expect(screen.getByText(/内容：B方案部署/)).toBeInTheDocument();
    expect(screen.getByRole("checkbox",{name:"完成供应商等待"})).toBeDisabled();
    expect(screen.getByText(/完成操作与依据矛盾/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"选中全部"}));
    expect(screen.getByRole("checkbox",{name:"完成供应商等待"})).not.toBeChecked();
    fireEvent.click(screen.getByRole("button",{name:"预览所选修改 →"}));
    await screen.findByRole("button",{name:"确认应用修改"});
    expect(writes).toHaveLength(1);expect(writes[0]).toMatchObject({selection:{keys:["deploy"]}});
    fireEvent.click(screen.getByRole("button",{name:"确认应用修改"}));
    const dialog=screen.getByRole("dialog",{name:"确认应用修改"});
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(1);
    expect(within(dialog).getByRole("listitem")).toHaveTextContent("调整原部署待办 → 内容：B方案部署");
    expect(within(dialog).getByText("仅应用本次选中的修改。")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button",{name:"返回核对"}));
    expect(writes).toHaveLength(1);
    fireEvent.click(screen.getByRole("button",{name:"确认应用修改"}));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button",{name:"关闭"}));
    expect(writes).toHaveLength(1);
    fireEvent.click(screen.getByRole("button",{name:"确认应用修改"}));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button",{name:"应用 1 项修改"}));
    await screen.findByText("已应用 1 项，未采用 1 项");
    expect(screen.getByText("已应用",{exact:true})).toBeInTheDocument();
    expect(screen.queryByText("待用户确认",{exact:true})).not.toBeInTheDocument();
    expect(writes[1]).toMatchObject({action:"approval",fingerprint:"c".repeat(64),decision:"approve"});
    await showFacts();await screen.findByText("供应商等待仍需核实");
    fireEvent.click(screen.getByRole("tab",{name:"会后核对"}));
    rendered.unmount();render(<WorkAgentPage projectId="project_1"/>);
    await screen.findByText("已应用 1 项，未采用 1 项");expect(writes).toHaveLength(2);
  });
  it("disables uncertain edits and an already-selected legacy contradiction",async()=>{
    const data=view(),task=data.tasks[0];
    task.artifact!.preview!.changes[0].review={status:"needs_review",reason:"实际新内容无法确认，请调整后重新比较。",sourceFindingIds:[]};
    task.artifact!.preview!.selectedKeys=["vendor"];
    task.task.wait={kind:"confirmation",message:"确认",refId:"approval_1"};
    task.task.approval={id:"approval_1",actionId:"approval_1",taskVersion:1,tool:"work.apply_confirmed_changes",fingerprint:"c".repeat(64),status:"pending",createdAt:"2026-10-29T00:00:00Z",title:"保存",summary:"固定预览",target:"project_1",content:"",sourceFingerprint:"b".repeat(64)};
    const fetcher=vi.fn(async()=>Response.json(data));vi.stubGlobal("fetch",fetcher);
    render(<WorkAgentPage projectId="project_1"/>);
    expect(await screen.findByRole("button",{name:"确认应用修改"})).toBeDisabled();
    expect(screen.getByRole("checkbox",{name:"调整原部署待办"})).toBeDisabled();
    expect(screen.getByText(/实际新内容无法确认/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"确认应用修改"}));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("renders completed work separately from an unresolved independent question",async()=>{
    const data=view();
    const common={state:"open" as const,currentFindingId:null,events:[],linkedTodos:[{id:"test_todo",title:"回滚测试",status:"completed" as const}]};
    data.threads=[{...common,id:"work_thread",anchorFindingId:"test",title:"回滚测试",kind:"work"},
      {...common,id:"question_thread",anchorFindingId:"question",title:"回滚问题",kind:"question"}];
    data.openLoops.push({id:"question_thread",kind:"question",threadId:"question_thread",title:"回滚问题",status:"unresolved",basis:"confirmed_relation",text:"回滚问题：问题仍未解决；关联待办已完成。",reasons:[],sources:[],linkedTodos:[]});
    vi.stubGlobal("fetch",vi.fn(async()=>Response.json(data)));
    render(<WorkAgentPage projectId="project_1"/>);
    await showFacts();await screen.findByRole("heading",{name:"回滚测试 · 工作记录"});
    expect(screen.getByRole("heading",{name:"回滚问题 · 问题未解决"})).toBeInTheDocument();
    expect(screen.getAllByText("关联待办：回滚测试 · 已完成")).toHaveLength(2);
    expect(screen.getByText(/独立问题仍未解决/)).toBeInTheDocument();
    expect(screen.queryByText(/回滚测试.*尚无已确认的关闭关系/)).not.toBeInTheDocument();
  });
  it("keeps comparison-only results, explains limits and requests sources afresh",async()=>{
    const data=view();data.tasks[0].task.status="ended";data.tasks[0].task.wait=undefined;data.tasks[0].artifact!.preview=null;
    const fetcher=vi.fn(async(url:string)=>url.includes("findingId=")?Response.json({error:"source_changed"},{status:409}):Response.json(data));vi.stubGlobal("fetch",fetcher);
    render(<WorkAgentPage projectId="project_1" meetingId="meeting_3"/>);
    await screen.findByRole("button",{name:"选择并保存这次比较的后续工作"});
    expect(screen.getByText(/缺少记录不证明未完成/)).toBeInTheDocument();
    expect(screen.queryByRole("button",{name:"确认应用修改"})).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button",{name:"查看原文 1"})[0]);
    await waitFor(()=>expect(screen.getByText(/会议、待办或任务状态已变化/)).toBeInTheDocument());
    expect(screen.getByRole("dialog")).toHaveTextContent("重新读取原文");
    expect(fetcher.mock.calls.some(([url])=>url.endsWith("findingId=finding_b"))).toBe(true);
  });
});
