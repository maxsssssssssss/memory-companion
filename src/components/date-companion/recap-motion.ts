import type { Chapter } from "./recap-index";

// One clock per reader. A turn only owns paint. The reading hook owns the
// selected IDs, permissions and bookmarks even while a sheet is still moving.
export type WindowRows = {
  first:number; last:number; offset:number; top:number; height:number;
  count:string; above:boolean; below:boolean; clear:boolean;
};
type Edge = {
  x:number; y:number; width:number; height:number; head:number;
  size:number; title:number; middle:number; span:number; open:number;
};
type Edges = Map<Chapter,Edge>;
type Turn = {
  kind:"turn"; from:Edges; paper:Map<Chapter,WindowRows>;
  compact:boolean; direction:number; duration:number; previous:string;
};
export type Passage = Turn | Unfold;

const px=(n:number)=>n+"px";
const clamp=(n:number)=>Math.max(0,Math.min(1,n));
const mix=(a:number,b:number,t:number)=>a+(b-a)*t;
const cubic=(a:number,b:number,t:number)=>3*t*(1-t)*(a*(1-t)+b*t)+t*t*t;

// Solve x once for the whole frame, not separately for ink, light and paper.
export function easing(x1:number,y1:number,x2:number,y2:number) {
  return (time:number)=>{
    if (time<=0 || time>=1) return clamp(time);
    let low=0, high=1;
    for (let i=0;i<16;i++) {
      const t=(low+high)/2;
      if (cubic(x1,x2,t)<time) low=t; else high=t;
    }
    return cubic(y1,y2,(low+high)/2);
  };
}

const pull=easing(.30,.06,.22,1);
const short=easing(.22,.72,.22,1);
const reduced=()=>window.matchMedia?.("(prefers-reduced-motion: reduce), (forced-colors: active)").matches;
const sheets=(stack:HTMLElement)=>Array.from(stack.querySelectorAll<HTMLElement>("[data-book-group]"));
function measure(stack:HTMLElement) {
  const rect=stack.getBoundingClientRect();
  const result:Edges=new Map();
  for (const el of sheets(stack)) {
    const head=el.querySelector("header")!;
    const title=head.querySelector("h2")!;
    const box=el.getBoundingClientRect(), ink=title.querySelector("span")!.getBoundingClientRect();
    result.set(el.dataset.bookGroup as Chapter,{
      x:box.left-rect.left, y:box.top-rect.top, width:box.width, height:box.height,
      head:head.getBoundingClientRect().height,size:parseFloat(getComputedStyle(title).fontSize),
      title:ink.left-box.left, span:ink.width, middle:ink.top+ink.height/2-box.top,
      open:el.dataset.active==="true"?1:0
    });
  }
  return result;
}

type Run = {notes?:Map<string,number>; pose?:Edges; stop:()=>void};
type Paint = (el:HTMLElement|SVGElement)=>CSSStyleDeclaration;
function turnPages(plan:Turn,stack:HTMLElement,paint:Paint,run:Run) {
  if (plan.compact) {
    const area=stack.querySelector<HTMLElement>('[role="region"]')!;
    const rect=area.getBoundingClientRect();
    const start=Math.max(0,area.previousElementSibling!.getBoundingClientRect().bottom-rect.top);
    const ink=paint(area.firstElementChild as HTMLElement);
    const face=paint(area);
    face.setProperty("--old-paper",plan.previous);
    face.setProperty("--joint",px(start));
    return (time:number)=>{
      const left=1-short(time);
      const slip=16*plan.direction*left;
      ink.transform="translateY("+px(slip)+")";
      ink.clipPath="inset("+px(Math.max(0,start+24*left-slip))+" 0 0)";
      face.setProperty("--slip",px(left*24));
      face.setProperty("--pressure",String(left));
    };
  }
  const end=measure(stack);
  const width=stack.getBoundingClientRect().width;
  const paths=sheets(stack).map(el=>{
    const key=el.dataset.bookGroup as Chapter;
    const a=plan.from.get(key)!, b=end.get(key)!;
    const area=el.querySelector<HTMLElement>("[data-reading-area]");
    const outgoing=plan.paper.get(key);
    const body=outgoing ?? (area && {top:b.head,height:area.getBoundingClientRect().height});
    return {el,key,a,b,area,body};
  });
  // Read both layouts before any writes. Keep text at its typeset width
  // and maintain native scroll ranges while the covers overlap.
  const pose=run.pose=new Map(end);
  paint(stack).height=px(stack.getBoundingClientRect().height);
  // The upper edge travels with the combined open space above it. This
  // stays continuous even for a closed tab carried along on a long pull.
  let aboveStart=0, aboveEnd=0;
  const tracks=paths.map(({el,key,a,b,area,body})=>{
    const startLevel=aboveStart, endLevel=aboveEnd;
    aboveStart+=a.open;
    aboveEnd+=b.open;
    const style=paint(el);
    style.position="absolute";
    style.top="0";
    style.margin="0";
    style.left="0";
    style.minHeight="0";
    if (area) style.padding="0";
    const head=paint(el.querySelector("header")!);
    const title=paint(el.querySelector("h2")!);
    const button=paint(el.querySelector("h2 button")!);
    const labelText=paint(el.querySelector("h2 span")! as HTMLElement);
    const count=el.querySelector("output");
    const progress=count && paint(count);
    const tool=el.querySelector<HTMLElement>("header > button");
    const search=tool && paint(tool);
    const face=area && paint(area);
    const offset=body?.top ?? 0;
    const height=body?.height ?? 0;
    if (face) {
      face.left="0";
      face.width=px(width);
      face.top=px(offset);
      face.height=px(height);
    }
    if (progress) progress.top=px(offset+height);
    const active=!!body;
    const fade=area?.hasAttribute("data-below");
    return (t:number)=>{
      const x=mix(a.x,b.x,t),y=mix(a.y,b.y,t);
      const w=mix(a.width,b.width,t),h=mix(a.height,b.height,t);
      const size=mix(a.size,b.size,t),label=mix(a.title,b.title,t);
      const middle=mix(a.middle,b.middle,t),headHeight=mix(a.head,b.head,t);
      const span=mix(a.span,b.span,t),open=mix(a.open,b.open,t);
      pose.set(key,{x,y,width:w,height:h,head:headHeight,size,title:label,middle,span,open});
      style.transform="translate("+px(x)+","+px(y)+")";
      style.width=px(w);
      style.height=px(h);
      if (startLevel!==endLevel || (startLevel>0 && startLevel<1)) {
        const level=clamp(mix(startLevel,endLevel,t));
        head.setProperty("--lift",String(4*level*(1-level)));
      }
      if (!active) return;
      if (search) search.pointerEvents=open>.68?"auto":"none";
      style.setProperty("--wing",px(36+106*open));
      style.setProperty("--tab",String(clamp((open-.12)*2)));
      style.setProperty("--tool",String(clamp((open-.54)*4)));
      style.setProperty("--direction",String(clamp((.46-open)*4)));
      style.setProperty("--corner",String(clamp((open-.88)*9)));
      head.height=px(headHeight);
      head.paddingLeft=px(label);
      head.paddingTop=px(Math.max(0,2*middle-headHeight));
      title.fontSize=px(size);
      labelText.width=px(span);
      labelText.whiteSpace="nowrap";
      button.minHeight="0";
      if (face) {
        face.transform="translateX("+px(-x)+")";
        // A quick redirect can start halfway up. The opposite endpoint is
        // then *not* a full sheet. Clip to the current opaque edge itself.
        const exposed=Math.max(0,h-offset-16*clamp(4*(1-open)));
        const trim=Math.max(0,height-exposed);
        face.clipPath="inset(0 "+px(x+1)+" "+px(trim)+" "+px(x+1)+")";
        // The ink and the paper-coloured fade share the same moving edge.
        if (fade) face.setProperty("--trim",px(-trim));
      }
      if (progress) progress.opacity=String(clamp((open-.96)*25));
    };
  });
  let first=true;
  return (time:number)=>{
    const t=pull(time);
    tracks.forEach(track=>track(t));
    if (first) {
      for (const {area,key} of paths) if (area && plan.paper.has(key)) area.scrollTop=0;
      first=false;
    }
  };
}

type Unfold = {
  kind:"notes"; compact:boolean; id:string; scroll:number; top:number; bottom:number;
  entries:Map<string, {item:HTMLElement; open:boolean; start:number}>;
};
const reveal=easing(.24,.70,.22,1);
const gather=easing(.36,.04,.30,1);

function unfoldNotes(plan:Unfold,area:HTMLElement,paint:Paint,run:Run) {
  const host=plan.compact ? document.documentElement : area;
  const items=Array.from(plan.entries,([id,entry])=>{
    const {item}=entry;
    const pane=item.querySelector<HTMLElement>("[data-reveal]")!;
    const paper=pane.querySelector<HTMLElement>("[data-sources]")?.parentElement;
    const arrow=item.querySelector<SVGSVGElement>('[data-reading-focus="notes"] svg')!;
    const editor=item.querySelector<HTMLElement>("[data-recap-feedback]");
    const movable=editor?.querySelector("button") && !editor.querySelector("textarea") ? editor : null;
    const edit=movable?.getBoundingClientRect().height ?? 0;
    const box=pane.getBoundingClientRect();
    const trim=paper ? parseFloat(getComputedStyle(paper).marginBottom) : 0;
    const height=box.height+edit;
    const sheet=paper?.getBoundingClientRect().height ?? 0;
    const view=plan.bottom-plan.top;
    const cap=Math.min(height,Math.max(view+60,plan.bottom-box.top+60));
    const rank=height>view ? 3 : sheet>201 ? 2 : sheet>103 ? 1 : 0;
    const {open,start}=entry;
    const initial=start<0 ? cap : Math.min(cap,start);
    const distance=open ? cap-initial : initial;
    const times=plan.compact ? (open?[164,210,226,236]:[132,164,178,184]) : (open?[192,248,268,280]:[148,188,204,210]);
    const ms=times[rank]*Math.sqrt(clamp(distance/Math.max(cap,1)));
    return {id,open,pane,paper,arrow,movable,edit,trim,height,sheet,cap,initial,ms,
      row:item.getBoundingClientRect(),end:box.bottom-trim};
  });
  const focus=items.find(item=>item.id===plan.id)!;
  let change=0;
  if (focus.open) {
    // Reserve context and the first quotation, never chase the last line
    // of a note taller than the visible reading window.
    // Closing panels above this tap exist only for paint. Remove their
    // full measured contribution when locating the final row.
    const retiring=items.reduce((sum,item)=>
      !item.open && item.row.top<focus.row.top ? sum+item.height : sum,0);
    const whole=focus.end-focus.row.top;
    const room=plan.bottom-plan.top;
    const first=focus.paper?.querySelector("figure")?.getBoundingClientRect();
    const end=whole<=room ? focus.end : first?.bottom ?? focus.end;
    const edge=whole<=room || plan.compact ? plan.bottom : plan.bottom-22;
    change=Math.max(0,Math.min(end-retiring-edge,focus.row.top-retiring-plan.top));
  }
  const maximum=Math.max(0,host.scrollHeight-host.clientHeight-items.reduce((n,item)=>n+(item.open?0:item.height),0));
  const destination=Math.min(plan.scroll+change,maximum);
  const exposure=run.notes=new Map<string,number>();
  const tracks=items.map(({id,open,pane,paper,arrow,movable,edit,trim,height,sheet,cap,initial,ms})=>{
    const panel=paint(pane);
    const style=paper && paint(paper);
    const tip=Math.max(1,Math.min(sheet,65));
    const actions=movable && paint(movable);
    const icon=paint(arrow);
    return (now:number)=>{
      const ratio=ms===0?1:(open?reveal:gather)(now/ms);
      const size=mix(initial,open?cap:0,ratio);
      const p=clamp(size/Math.max(cap,1));
      exposure.set(id,size);
      icon.transform="rotate("+(-180*(open ? 1-p : -p))+"deg)";
      const gap=trim*clamp(size/Math.max(1,Math.min(height-edit,cap)));
      panel.height=px(Math.max(0,size-Math.max(0,size-height+edit)));
      if (style) {
        const length=Math.max(0,Math.min(sheet,size-gap));
        // Bend the leading edge, never the type. The turn of the corner
        // trails the paper, retracing the same shape at a given exposure.
        const progress=clamp(length/Math.max(sheet,1));
        const fold=4*p*(1-p);
        const seat=Math.min(length/tip,.22+.78*progress**2.25);
        style.height=px(length);
        style.marginBottom=px(gap);
        style.setProperty("--bow",px(fold*(plan.compact?2.75:4.5)));
        style.setProperty("--roll",String(fold));
        style.setProperty("--seat",String(seat));
        style.setProperty("--curl",String(sheet>cap ? 0 : clamp(length/20)));
      }
      if (actions) {
        const shown=Math.max(0,size-height+edit);
        actions.height=px(shown);
        actions.overflow="clip";
      }
      return ratio;
    };
  });
  return {
    duration:Math.max(...items.map(item=>item.ms)),
    render:(time:number)=>{
      let amount=1;
      tracks.forEach((track,i)=>{const phase=track(time);if (items[i]===focus) amount=phase;});
      if (destination!==plan.scroll) host.scrollTop=mix(plan.scroll,destination,amount);
    }
  };
}


export function createRecapMotion(publish:(p:Passage|null)=>void) {
  let live:Run|undefined;
  let job:Passage|null=null;

  function stop(unmount=false) {
    const current=live;
    live=undefined;
    current?.stop();
    if (job && !unmount) publish(null);
    job=null;
  }

  function prepareTurn(scroll:HTMLElement,from:Chapter,to:Chapter,compact:boolean,rows:WindowRows) {
    const stack=scroll.closest<HTMLElement>("[data-reader]");
    if (!stack || reduced() || document.hidden || stack.querySelector('[role="search"]') || !stack.clientHeight) {
      stop();
      return;
    }
    const order=sheets(stack).map(n=>n.dataset.bookGroup);
    const gap=order.indexOf(to)-order.indexOf(from);
    if (!gap) return;
    const deep=Math.abs(gap)>1;
    const length=gap>0 ? (compact ? deep?268:250 : deep?392:360)
      : (compact ? deep?236:220 : deep?344:312);
    const paper=new Map(job?.kind==="turn"?job.paper:undefined);
    const start=live?.pose;
    const previous=getComputedStyle(scroll).getPropertyValue("--face");
    stop();
    const edges=start ?? measure(stack);
    const distance=clamp(1-(edges.get(to)?.open ?? 0));
    if (!compact) paper.set(from,rows);
    paper.delete(to);
    job={kind:"turn",from:edges,paper,compact,previous,direction:Math.sign(gap),
      duration:length*Math.sqrt(distance)};
    publish(job);
  }

  function prepareNotes(scroll:HTMLElement,item:HTMLElement,open:boolean,compact:boolean,top:number,bottom:number) {
    const id=item.dataset.bookItem!;
    const entries=new Map(job?.kind==="notes" ? job.entries : []);
    const current=live?.notes;
    const offset=compact ? window.scrollY : scroll.scrollTop;
    stop();
    if (reduced() || document.hidden || !scroll.clientHeight || !item.querySelector('[data-reading-focus="notes"]')) return;
    entries.set(id,{item,open,start:open?0:-1});
    for (const [key,entry] of entries) {
      if (!entry.item.isConnected) entries.delete(key);
      else entry.start=current?.get(key) ?? entry.start;
    }
    job={kind:"notes",id,entries,scroll:offset,compact,top,bottom};
    publish(job);
  }


  function play(area:HTMLElement,after:()=>void) {
    const plan=job;
    const stack=area.closest<HTMLElement>("[data-reader]");
    if (!plan || !stack || live) return;
    const local=new Map<HTMLElement|SVGElement,string|null>();
    const paint:Paint=el=>{
      if (!local.has(el)) local.set(el,el.getAttribute("style"));
      return el.style;
    };
    let frame=0;
    const events=new AbortController();
    const run:Run={stop:()=>{
      cancelAnimationFrame(frame);
      events.abort();
      delete stack.dataset.motion;
      for (const [el,old] of local) {
        if (!old) el.removeAttribute("style"); else el.setAttribute("style",old);
      }
    }};
    live=run;
    const finish=()=>{
      if (live!==run) return;
      stop();
      if (area.isConnected) after();
    };
    try {
      let duration:number;
      let draw:(time:number)=>void;
      if (plan.kind==="turn") {
        duration=plan.duration;
        draw=turnPages(plan,stack,paint,run);
        stack.dataset.motion=plan.compact?"slip":"turn";
      } else {
        stack.dataset.motion="notes";
        const notes=unfoldNotes(plan,area,paint,run);
        duration=notes.duration;
        draw=t=>notes.render(t*duration);
      }
      if (!duration) return finish();
      const start=performance.now();
      const advance=(now:number)=>{
        if (live!==run) return;
        const time=clamp((now-start)/duration);
        try {
          draw(time);
          if (time>=1) finish();
          else frame=requestAnimationFrame(advance);
        } catch { finish(); }
      };
      const options={signal:events.signal,passive:true,capture:true};
      window.addEventListener("resize",finish,options);
      window.visualViewport?.addEventListener("resize",finish,options);
      window.addEventListener("wheel",finish,options);
      document.addEventListener("pointerdown",event=>{
        const target=event.target;
        if (!(target instanceof Element) || target.closest("h2 button,[data-chapter-jump] select")) return;
        if (target===area || !stack.contains(target)) finish();
      },options);
      document.addEventListener("focusin",event=>{
        if (event.target instanceof Element && event.target.closest("[data-reveal]")) finish();
      },options);
      window.addEventListener("touchmove",finish,options);
      window.addEventListener("pagehide",finish,options);
      window.addEventListener("keydown",finish,options);
      document.addEventListener("visibilitychange",finish,options);
      document.fonts?.addEventListener("loadingdone",finish,options);
      window.matchMedia?.("(prefers-reduced-motion: reduce), (forced-colors: active)").addEventListener("change",finish,options);
      advance(start);
    } catch { finish(); }
  }
  return {prepareTurn,prepareNotes,play,stop,active:()=>!!live, movingPages:()=>live && job?.kind==="turn"};
}
