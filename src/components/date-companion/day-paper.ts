import { formatTimestamp } from "./companion-transcript";
import { easing } from "./recap-motion";
import calendar from "./meeting-calendar.module.css";
import styles from "./day-paper.module.css";

export type Ink={title:string;excerpt?:string|null;speaker?:string;time?:number|null};
export type Stage={root:HTMLElement; compact:boolean; paint:(phase:number,returnInk:number)=>void; clear:()=>void};
type Box={x:number;y:number;width:number;height:number};
const rect=(node:Element)=>node.getBoundingClientRect();
const visible=(b:Box)=>b.width>0 && b.y<innerHeight && b.y+b.height>0;
const px=(n:number)=>n+"px";
const mix=(a:number,b:number,t:number)=>a+(b-a)*t;
const part=(n:number,a:number,b:number)=>Math.max(0,Math.min(1,(n-a)/(b-a)));
const smooth=(n:number,a:number,b:number)=>{const p=part(n,a,b);return p*p*(3-2*p);};
const easePaper=easing(.28,.08,.20,1);
const easeInk=easing(.22,.64,.24,1);
const compact=()=>matchMedia("(max-width:980px), (max-height:720px)").matches;

function masthead() {
  const nav=document.querySelector("main > :first-child nav");
  return nav && rect(nav);
}

function type(node:Element) {
  const css=getComputedStyle(node);
  return {font:css.font,letterSpacing:css.letterSpacing,color:css.color,webkitTextStrokeWidth:css.webkitTextStrokeWidth};
}
function measureTitle(node:HTMLElement) {
  const range=document.createRange();
  range.selectNodeContents(node);
  const lines=range.getClientRects();
  const css=getComputedStyle(node);
  return {box:rect(node),ink:lines[0] ?? rect(node),single:lines.length===1 && node.scrollHeight<=node.clientHeight+1,
    font:type(node),size:parseFloat(css.fontSize),spacing:parseFloat(css.letterSpacing)||0};
}

export type CalendarFace=NonNullable<ReturnType<typeof calendarFace>>;
export function calendarFace(id:string) {
  const stack=document.querySelector<HTMLElement>("[data-calendar]:not([data-turn])");
  const page=stack?.querySelector<HTMLElement>("[data-meeting]");
  if (!stack || !page || page.dataset.meeting!==id || !visible(rect(page))) return;
  const heading=page.querySelector("h2")!;
  const day=page.querySelector("time")!;
  const excerpt=page.querySelector("blockquote,p")!;
  // Only the visible paths travel. The calendar's paint server lives in the
  // common layout. Never carry a second ID, clip definition or interactive node.
  const curl=stack.querySelector<SVGSVGElement>("[data-moving-curl]")!.cloneNode(true) as SVGSVGElement;
  curl.querySelector("defs")?.remove();
  curl.querySelector("use")?.remove();
  curl.querySelector("[id]")?.removeAttribute("id");
  curl.removeAttribute("data-moving-curl");
  const inset=getComputedStyle(page).boxShadow;
  // Index and preview strings come from the receiving live session.
  const slips=Array.from(stack.querySelectorAll<HTMLElement>("[data-calendar-slot]"),el=>({
    id:el.dataset.record!,layer:el.dataset.layer!,box:rect(el),
    date:el.querySelector("span > span")!.cloneNode(true)
  }));
  return {id,slips,inset,curl,
    long:heading.hasAttribute("data-length"),loading:excerpt.getAttribute("role")==="status",
    excerpt:rect(excerpt),nav:masthead(),arrow:page.querySelector("[data-read] svg")!.cloneNode(true),box:rect(page),title:measureTitle(heading),date:day.cloneNode(true),year:stack.dataset.years,
    time:rect(day),quote:!!page.querySelector("blockquote"),
    body:rect(heading.parentElement!),
    shadow:getComputedStyle(page.parentElement!).boxShadow, radius:getComputedStyle(page).borderRadius};
}

export type FoldedBook=NonNullable<ReturnType<typeof foldBook>>;
export function foldBook() {
  const reader=document.querySelector<HTMLElement>("[data-book-recap] [data-reader]");
  const title=document.querySelector<HTMLElement>("[data-book-recap] h1");
  if (!reader || !title || !reader.querySelector('[role="region"] [data-book-item]')) return;
  const narrow=compact();
  const area=rect(reader);
  if (!visible(area)) return;
  // Never keep a departing reader, source, form, selection or transcript.
  // Record the public chapter labels and the geometry of visible paper only.
  const sheets=Array.from(reader.querySelectorAll<HTMLElement>("[data-book-group]")).flatMap(el=>{
    const head=el.querySelector("header")!;
    const box=rect(head);
    if (!visible(box)) return [];
    const label=head.querySelector<HTMLElement>("h2 button span")!;
    const count=label.nextElementSibling!;
    const active=el.dataset.active==="true";
    const marker=rect(label).width ? label : head.querySelector("select") ?? head;
    const css=getComputedStyle(el);
    return [{box:rect(el),head:box,tag:css.getPropertyValue("--tag"),face:css.backgroundColor,
      text:label.textContent,amount:count.textContent,active,ink:rect(marker),font:type(marker),number:type(count)}];
  });
  if (!sheets.length) return;
  const top=Math.max(0,area.top);
  return {nav:masthead(),raw:area,box:{x:area.x,y:top,width:area.width,height:Math.min(innerHeight,area.bottom)-top},
    sheets,title:measureTitle(title),compact:narrow};
}

function layer(parent:Element,cls:string,box?:Box,tag="div") {
  const node=document.createElement(tag);
  node.className=cls;
  if (box) Object.assign(node.style,{position:"fixed",left:px(box.x),top:px(box.y),width:px(box.width),height:px(box.height)});
  parent.append(node);
  return node;
}
function calendarInk(node:HTMLElement,day:CalendarFace,read:(id:string)=>Ink|undefined,preview:boolean) {
  const holder=layer(node,calendar.stack+" "+styles.ink,day.box);
  if (day.year) holder.dataset.years=day.year;
  const ink=read(day.id);
  for (const slip of day.slips) {
    const sheet=layer(holder,calendar.slip,slip.box);
    sheet.dataset.layer=slip.layer;
    const line=layer(sheet,calendar.line);
    line.append(slip.date);
    layer(line,"",undefined,"span").textContent=read(slip.id)?.title ?? "";
    sheet.append(day.arrow.cloneNode(true));
  }
  const face=layer(node,calendar.stack+" "+styles.print,day.box);
  for (const slip of Array.from(holder.children) as HTMLElement[]) {
    slip.style.position="absolute";
    slip.style.top=px(parseFloat(slip.style.top)-day.box.y);
    slip.style.left=px(parseFloat(slip.style.left)-day.box.x);
  }
  const date=day.date as HTMLElement;
  face.append(date);
  Object.assign(date.style,{position:"absolute",left:px(day.time.x-day.box.x),top:px(day.time.y-day.box.y),
    width:px(day.time.width),height:px(day.time.height)});
  const body=layer(face,calendar.body,day.body);
  Object.assign(body.style,{position:"absolute",top:px(day.body.y-day.box.y),left:px(day.body.x-day.box.x)});
  // A pending sheet has already yielded the link and excerpt. Do not
  // print them for a second time when the response releases the paper.
  if (!preview) return {holder,body,date,face};
  // Keep the quote in normal flow. An absolutely positioned, clamped
  // blockquote clips the hanging opening mark at its own left edge.
  const spacer=layer(body,"",undefined,"h2");
  spacer.style.height=px(day.title.box.height);
  if (day.long) spacer.setAttribute("data-length","");
  if (day.loading) {
    layer(body,calendar.fallback,undefined,"p").style.height=px(day.excerpt.height);
  } else {
    layer(body,day.quote?"":calendar.fallback,undefined,day.quote?"blockquote":"p").textContent=
      ink?.excerpt || "暂无可展示的原话";
    const credit=[ink?.speaker,ink?.time!=null ? formatTimestamp(ink.time):null].filter(Boolean).join(" · ");
    if (day.quote && credit) layer(body,calendar.credit,undefined,"p").textContent=credit;
  }
  const action=layer(body,calendar.read);
  action.append("翻开复盘 ",day.arrow.cloneNode(true));
  return {holder,body,date,face};
}

function stock(day:CalendarFace,read:(id:string)=>Ink|undefined,preview:boolean) {
  const stage=document.createElement("div");
  stage.className=styles.stage;
  stage.inert=true;
  stage.setAttribute("aria-hidden","true");
  const print=calendarInk(stage,day,read,preview);
  const paper=layer(stage,styles.paper,day.box);
  paper.style.boxShadow=day.shadow+", "+day.inset;
  paper.style.borderRadius=day.radius;
  paper.append(day.curl);
  return {stage,print,paper,curl:day.curl};
}

// Only a paired, still-authorized detail read can borrow the calendar shape.
// The original status stays accessible. Never suppress an error or retry UI.
export function waitOnPaper(day:CalendarFace,read:(id:string)=>Ink|undefined,start:number) {
  const root=document.querySelector<HTMLElement>("[data-book-detail-reading]");
  const status=root?.querySelector<HTMLElement>('[role="status"]');
  const label=read(day.id)?.title;
  if (!root || !status || !label || !root.querySelector("[data-directory-ink]")) return;
  const {stage,curl,print}=stock(day,read,false);
  const title=layer(stage,styles.waitTitle,day.title.box);
  title.textContent=label;
  Object.assign(title.style,day.title.font);
  curl.style.translate=compact()?"0 -1px":"0 -2px";
  const message=layer(print.face,styles.message);
  message.textContent=status.textContent;
  Object.assign(message.style,{
    top:px(day.loading ? day.excerpt.y-day.box.y : day.title.box.y+day.title.box.height-day.box.y+12),
    left:px(day.excerpt.x-day.box.x),width:px(day.excerpt.width),
    animationDelay:Math.max(0,start+200-performance.now())+"ms"
  });
  root.append(stage);
  root.classList.add(styles.waiting);
  return {root,clear:()=>{stage.remove();root.classList.remove(styles.waiting);}};
}

// After the router unmounts the reader, only the sheet stock and printed
// chapter tabs fold back. No DOM from the old private reading area survives.
function binding(node:HTMLElement,book:FoldedBook) {
  return book.sheets.map(sheet=>{
    const {box,head,ink}=sheet;
    const edge=layer(node,styles.sheet,{x:box.x,width:box.width,y:head.y,height:Math.min(innerHeight-head.y,box.height)});
    edge.style.backgroundColor=sheet.face;
    const band=layer(edge,styles.band);
    Object.assign(band.style,{backgroundColor:sheet.tag,height:px(head.height),paddingLeft:px(ink.x-box.x),...sheet.font});
    band.textContent=sheet.text;
    const count=layer(band,"",undefined,"span");
    count.textContent=sheet.amount;
    Object.assign(count.style,sheet.number);
    return {node:edge,box:head,extent:Math.min(innerHeight-head.y,box.height),left:box.x,right:box.x+box.width};
  });
}

export function travel(day:CalendarFace,book:FoldedBook,forward:boolean,signal:AbortSignal,
                       finish:()=>void,read:(id:string)=>Ink|undefined,resumed:boolean):Stage {
  const root=document.querySelector<HTMLElement>(forward?"[data-book-recap]":"[data-book-home]")!;
  const actual=root.querySelector<HTMLElement>(forward?"h1":"[data-meeting] h2")!;
  const reader=root.querySelector<HTMLElement>("[data-reader]");
  const a=day.box,b=book.box,narrow=book.compact;
  const from=day.title,to=book.title;
  const same=actual.textContent===read(day.id)?.title && visible(from.box) && visible(to.box) && from.single && to.single;
  const {stage,print,paper,curl}=stock(day,read,!resumed);
  const covers=forward ? Array.from(reader!.querySelectorAll<HTMLElement>("[data-book-group]"))
    .filter(el=>visible(rect(el.querySelector("header")!))).map(node=>{
      const box=rect(node),head=rect(node.querySelector("header")!);
      return {node,box:head,extent:box.height,left:box.left,right:box.right};
    }) : binding(stage,book);
  const heading=layer(stage,styles.heading);
  heading.textContent=actual.textContent;
  const oldStyles=new Map<HTMLElement,string|null>();
  function style(el:HTMLElement) {
    if (!oldStyles.has(el)) oldStyles.set(el,el.getAttribute("style"));
    return el.style;
  }
  const clear=()=>{
    stage.remove();
    root.classList.remove(styles.arriving);
    root.removeAttribute("data-journey");
    for (const [el,value] of oldStyles) {
      if (value===null) el.removeAttribute("style");
      else el.setAttribute("style",value);
    }
  };
  const options={signal,capture:true};
  // Only guard the moving surfaces. A visible control can take over on
  // pointerdown. A second press from a double click must not land on a ribbon.
  const guard=(e:MouseEvent)=>{
    if (!(e.target instanceof Element)) return;
    if (e.detail>1 && e.target.closest("a,button,summary,input,select,label")) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (e.type==="click") finish();
  };
  root.addEventListener("mousedown",guard,options);
  root.addEventListener("click",guard,options);
  root.addEventListener("pointerdown",e=>{
    if (!(e.target instanceof Element)) return;
    if (e.target.matches('[role=region],select,input,textarea')) finish();
  },options);
  root.addEventListener("focusin",e=>{
    if (e.target instanceof Element && e.target.matches(":focus-visible:not([data-read])")) finish();
  },options);
  root.append(stage);
  root.classList.add(styles.arriving);
  root.dataset.journey=forward?"open":"return";
  const outer=Array.from(root.children).filter(el=>el!==stage && (forward?el!==reader:!el.matches("[data-calendar]"))) as HTMLElement[];
  const titleStyle=style(actual);
  const mast=document.querySelector<HTMLElement>("main > :first-child");
  const header=day.nav && book.nav && visible(day.nav) && visible(book.nav) && mast
    ? {style:style(mast),dx:book.nav.x-day.nav.x,dy:book.nav.y-day.nav.y}:null;

  const clips=forward ? root.querySelector<HTMLElement>("aside") : null;
  const targetDate=clips?.querySelector<HTMLElement>("header > div");
  const surface=root.querySelector<HTMLElement>("[data-calendar]");
  if (surface) style(surface).opacity="0";
  let previous=-1;
  const paint=(t:number,returnInk:number)=>{
    // On return, put the edge down early enough for the real face to
    // own the last ~65 ms. The lower edge follows the opening text block.
    const rest=mix(.055,.118,returnInk);
    const p=easePaper(part(t,rest,.86));
    const rise=easePaper(part(t,rest+.014,narrow ? .51 : .79));
    const rightward=easePaper(part(t,rest,.89));
    const bottom=smooth(t,narrow?.27:.25,narrow?.8:.758);
    const x=mix(a.x,b.x,p),y=mix(a.y,b.y,rise);
    const right=mix(a.x+a.width,b.x+b.width,rightward);
    const end=mix(a.y+a.height,b.y+b.height,bottom);
    const lift=smooth(t,rest,.20)*(1-smooth(t,.20,.46));
    const open=smooth(t,.115,.254);
    if (header) {
      const offset=p-Number(forward);
      header.style.translate=px(header.dx*offset)+" "+px(header.dy*offset);
    }
    const light=smooth(t,.5,.86);
    const paperFade=smooth(t,.68,.96);
    Object.assign(paper.style,{left:px(x),top:px(y),width:px(right-x),height:px(end-y),
      borderRadius:t<.135?day.radius:`20px 20px `+px(mix(a.width*.136,24,smooth(t,.08,.4)))+" 20px / 20px 20px "+px(mix(a.height*.21,24,smooth(t,.08,.4)))+" 20px",
      opacity:String(1-paperFade)});
    curl.style.opacity=String(1-smooth(t,.12,.38));
    const press=(1-returnInk)*(1-smooth(t,.09,.2));
    curl.style.transform="translateY("+px(-mix(lift*(narrow?1.6:3),narrow?1:2,press))+")";
    paper.style.setProperty("--contact",String(lift));
    // A mounted reader supplies actual ink as the tabs separate. On exit
    // the router removes that ink immediately. Reveal the destination ink
    // beneath the closing tabs, rather than retaining an outgoing page.
    // In the stacked calendar the day sits directly above the title.
    // Clear it before the title crosses that baseline, on both journeys.
    const dateClip=day.time.y+day.time.height<=day.title.box.y+1
      ? smooth(t,.075,.193)
      : mix(smooth(t,.26,.441),smooth(t,.54,.84),returnInk);
    const excerpt=mix(smooth(t,.28,.46),smooth(t,.56,.85),returnInk);
    print.holder.style.opacity=String(1-open);
    print.date.style.opacity=String(1-dateClip);
    print.body.style.opacity=String(1-excerpt);

    const surrounding=forward?smooth(t,.46,.68):1-smooth(t,.08,.31);
    for (const el of outer) {
      style(el).opacity=String(surrounding);
      style(el).pointerEvents=surrounding<.72?"none":"";
    }
    if (surface) {
      // Hand back to the native paper only once every edge is at rest.
      const landed=t<.112;
      stage.style.display=landed?"none":"";
      style(surface).opacity=landed?"":"0";
      style(surface).pointerEvents=t>.13?"none":"";
    }
    if (targetDate) style(targetDate).opacity=String(smooth(t,.41,.61));

    const tx=easeInk(part(t,.19,mix(.623,.785,returnInk))),ty=easeInk(part(t,.197,mix(.635,.797,returnInk)));
    titleStyle.opacity=surface && t<.112?"":"0";
    const endType=t>=.355;
    if (Number(endType)!==previous) {
      previous=Number(endType);
      Object.assign(heading.style,endType?to.font:from.font);
    }
    if (same) {
      const size=mix(from.size,to.size,ty);
      const base=mix(from.ink.y+from.ink.height/2,to.ink.y+to.ink.height/2,ty);
      Object.assign(heading.style,{fontSize:px(size),letterSpacing:px(mix(from.spacing,to.spacing,tx)),
        lineHeight:"1", transform:"translate("+px(mix(from.ink.x,to.ink.x,tx))+","+px(base-size/2)+")"});
    } else {
      const view=endType?to:from;
      heading.style.whiteSpace="normal";
      heading.style.width=px(view.box.width);
      heading.style.height=px(view.box.height);
      heading.style.transform="translate("+px(view.box.x)+","+px(view.box.y+(endType?10*(1-ty):-12*ty))+")";
      heading.style.opacity=String(!visible(view.box)?0:endType?smooth(t,.355,.48):1-smooth(t,.23,.355));
    }
    // Each tab peels off from the moving paper edge. Interpolate the
    // *gaps*, not four independent offsets, so neighbours never cross.
    let edgeY=y;
    let last=b.y;
    const start=smooth(t,.299,.387);
    // A departed reading area has no remaining ink. Close its large gap
    // first. The short gaps still follow the original shared tab sequence.
    const fold=part(t,.42,1)**3.05;
    const positions=covers.map(({box},i)=>{
      const gap=box.y-last;
      const k=.155+i*.036;
      const split=gap>box.height*1.8 ? mix(smooth(t,k,.663),fold,returnInk) : easePaper(part(t,k,k+.38));
      const seam=i ? Math.min(gap,covers[i-1].box.height*.8) : 0;
      edgeY+=mix(seam,gap,split);
      last=box.y;
      return narrow?box.y:edgeY;
    });
    const tail=covers.at(-1)!.box;
    const bundle=positions.at(-1)!+tail.height;
    const guardBottom=mix(y,end,easePaper(part(t,narrow ? .366 : .243,narrow ? .637 : .627)));
    const lastOpen=narrow || book.sheets.at(-1)?.active;
    const lowerEdge=lastOpen ? mix(guardBottom,Math.min(guardBottom,mix(bundle,end,fold)),returnInk)
      : Math.min(guardBottom,bundle+2+light*25);
    // Calendar text can only emerge *behind* the last retreating edge.
    // Blend the occlusion on an interrupted open instead of resetting it.
    const visibleBottom=Math.max(y,lowerEdge);
    const occlusion=mix(y,visibleBottom+light*30,returnInk);
    print.face.style.clipPath="inset("+px(Math.max(0,occlusion-a.y))+" 0 0)";
    if (reader) {
      const lower=visibleBottom;
      const margin=30*light;
      style(reader).clipPath=`inset(${px(y-book.raw.y-margin)} ${px(b.x+b.width-right-margin)} ${px(book.raw.bottom-lower-margin)} ${px(x-b.x-margin)} round 20px)`;
    }
    covers.forEach(({node,box,extent,left,right:side},i)=>{
      const dy=positions[i]-box.y;
      const edge=style(node);
      if (!narrow) edge.transform="translateY("+px(dy)+")";
      const next=positions[i+1];
      if (!forward) edge.opacity=String(mix(1,start,returnInk));
      if ((!narrow && next!==undefined) || !forward) {
        const lower=next===undefined ? visibleBottom : Math.min(visibleBottom,next+18);
        const cut=Math.max(0,positions[i]+extent-lower);
        const outset=light*30;
        edge.clipPath="inset("+px(Math.max(0,y-positions[i])-outset)+" "+px(Math.max(0,side-right)-outset)+" "+px(cut-outset)+" "+px(Math.max(0,x-left)-outset)+" round 22px)";
      }
    });
  };
  return {root,compact:narrow,paint,clear};
}
