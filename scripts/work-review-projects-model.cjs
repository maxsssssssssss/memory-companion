// Loopback-only Responses API fixture for the isolated project acceptance server.
const http=require("node:http"), fs=require("node:fs"), path=require("node:path");
const dir=path.resolve("tmp/project-archive-private");
function findActor(id){
  for(const name of fs.readdirSync(dir).filter(name=>/^(?:demo|checks|film|verify)(?:-[a-z0-9]+)?\.json$/.test(name))){
    const actor=JSON.parse(fs.readFileSync(path.join(dir,name),"utf8"));
    if(actor.project===id)return actor;
  }
}
function reply(input){
  if(input.tools){
    const observation=input.observation || {}, mode=input.authorizedScope?.mode;
    if(observation.applied || observation.comparisonSaved)return {finish:"本轮比较已保存。"};
    return {tool:mode==="prepare"?"work.prepare_meeting":mode==="review"?"work.review_preparation":"work.compare_meeting",args:{}};
  }
  const context=input.context;
  const actor=findActor(context?.project?.id);
  if(!actor)throw Error("Unknown synthetic project");
  if(input.agenda)return {items:input.agenda.map(item=>({agendaId:item.id,status:"completed",text:"已核对本次会议记录，部署已完成。",sourceFindingIds:[actor.findings.deploy_done]})),addedFindingIds:[actor.findings.new_question]};
  if(Object.hasOwn(input,"asOf")){
    const source=context.sources.find(s=>s.title==="B方案部署完成")??context.sources[0];
    return {agenda:[{id:"deployment",title:"B方案部署进度",question:"核实部署进展和交接安排",expectedOutcome:"确认本轮交接清单",ownerLabel:"林晨",priority:"high",sourceFindingIds:[source.findingId],todoIds:[],threadIds:[]}]};
  }
  if(context.meetingId===actor.meeting)return actor.comparison;
  const source=context.sources.find(s=>s.meetingId===context.meetingId);
  return {items:[{category:"added",text:source.body,status:"confirmed_fact",sourceFindingIds:[source.findingId]}],changes:[]};
}
http.createServer(async(req,res)=>{
  try {
    if(req.method!=="POST"||req.url!=="/v1/responses"){res.writeHead(404).end();return;}
    let raw="";for await(const chunk of req)raw+=chunk;
    const body=JSON.parse(raw);
    const message=body.input.findLast(m=>m.role==="user");
    const input=JSON.parse(typeof message.content==="string"?message.content:message.content[0].text);
    const value=reply(input);
    const event={type:"response.completed",response:{id:"synthetic-local",object:"response",status:"completed",error:null,incomplete_details:null,
      usage:{input_tokens:40,output_tokens:30,total_tokens:70},output:[{type:"message",role:"assistant",content:[{type:"output_text",text:JSON.stringify(value)}]}]}};
    res.writeHead(200,{"content-type":"text/event-stream"}).end("data: "+JSON.stringify(event)+"\n\n");
  }catch(e){console.error("Local model input was outside fixture",e.message);res.writeHead(422).end();}
}).listen(43885,"127.0.0.1");
