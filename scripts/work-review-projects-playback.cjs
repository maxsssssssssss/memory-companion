const fs=require("node:fs"),path=require("node:path"),{spawnSync}=require("node:child_process"),assert=require("node:assert/strict");
const ffmpeg=require("ffmpeg-static"),{chromium}=require("@playwright/test");
const out=path.resolve("output/work-review-archive-a-phase3"),movie="walkthrough.mp4";
function convert(args){const r=spawnSync(ffmpeg,["-hide_banner","-loglevel","error","-y",...args],{cwd:out,windowsHide:true,encoding:"utf8",maxBuffer:2000000});if(r.status!==0)throw Error(r.stderr);}
async function inspect(){
  convert(["-i",path.resolve("tmp/project-archive-private/walkthrough.webm"),"-c:v","libx264","-crf","18","-preset","fast","-pix_fmt","yuv420p","-movflags","+faststart",movie]);
  const record=JSON.parse(fs.readFileSync(path.join(out,"checks/film.json"),"utf8")),marks=record.points.slice();
  const markAfterRead=(after,label)=>{
    const read=record.network.find(e=>e.ms>after && e.method==="GET" && e.path.endsWith("/agent"));
    if(read)marks.push({label,ms:read.ms});
  };
  markAfterRead(marks.find(m=>m.label==="换签等待").ms,"换签结果");
  markAfterRead(record.network.find(e=>e.action==="approval").ms,"确认读回退场");
  const strips=[];
  for(const [label,name] of [["换签等待","switch"],["换签结果","switch-result"],["展开依据","basis"],["原文退场","source-exit"],["固定预览","preview"],["退出核对","exit"],["最终确认","approval"],["确认读回退场","approval-result"],["顶栏离开","leave"]]){
    const centre=marks.find(m=>m.label===label).ms/1000;const frame=Math.max(0,Math.round(centre*25)-15);
    convert(["-i",movie,"-vf","select=between(n\\,"+frame+"\\,"+(frame+23)+"),scale=288:200,tile=6x4","-frames:v","1","-q:v","2","screens/film-"+name+".jpg"]);
    strips.push({label,startFrame:frame,endFrame:frame+23,intervalMs:40});
  }
  convert(["-i",movie,"-vf","fps=1,scale=360:250,tile=4x4","-frames:v","1","-q:v","2","screens/film-sequence.jpg"]);
 const browser=await chromium.launch({channel:"chrome",headless:true});let stats;
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  await page.setContent('<video muted style="width:100vw" src="data:video/mp4;base64,'+fs.readFileSync(path.join(out,movie)).toString("base64")+'"></video>');
  stats=await page.locator("video").evaluate(async v=>{
   const done=new Promise((resolve,reject)=>{v.onended=resolve;v.onerror=reject;});let received=0;
   function frame(){received++; if(!v.ended)v.requestVideoFrameCallback(frame);}v.requestVideoFrameCallback(frame);
   v.playbackRate=1;await v.play();const start=performance.now();await done;const q=v.getVideoPlaybackQuality();
   return {rate:v.playbackRate,seconds:v.duration,wallSeconds:(performance.now()-start)/1000,width:v.videoWidth,height:v.videoHeight,presentedCallbacks:received,totalFrames:q.totalVideoFrames,droppedFrames:q.droppedVideoFrames};
  });
 }finally{await browser.close();}
 assert.ok(Math.abs(stats.seconds-stats.wallSeconds)<1 && stats.rate===1 && stats.presentedCallbacks>=stats.totalFrames*.90);

  fs.writeFileSync(path.join(out,"checks/playback.json"),JSON.stringify({stats,strips,marks},null,2));console.log(stats);
}
inspect().catch(e=>{console.error(e);process.exitCode=1});
