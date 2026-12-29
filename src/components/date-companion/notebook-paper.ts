import { easing } from "./recap-motion";
import styles from "./notebook-paper.module.css";

export type Surface = "calendar" | "recap" | "journal";
type Stock = { rect: DOMRect; shade: string; band?: string; head?: number; radius?: string };
export type Desk = {
  surface: Surface;
  compact: boolean;
  single: boolean;
  rect: DOMRect;
  stock: Stock[];
  axis: number;
  anchor: number;
  review?: string;
  discussion?: string;
};

const find = (selector: string, root: ParentNode = document) => root.querySelector<HTMLElement>(selector);
const all = (selector: string, root: ParentNode = document) => Array.from(root.querySelectorAll<HTMLElement>(selector));
const box = (element: Element) => element.getBoundingClientRect();
const seen = (r: DOMRect) => r.width > 0 && r.bottom > 0 && r.y < innerHeight;
const px = (n: number) => n + "px";
const mix = (a:number,b:number,t:number) => a + (b-a)*t;
const clamp = (n:number) => Math.max(0,Math.min(n,1));
const part = (p:number,a:number,b:number) => clamp((p-a)/(b-a));
const unfold = easing(.22,.68,.26,1);
const lift = easing(.32,.04,.20,1);
const ink = easing(.20,.65,.30,1);
const fade = (p:number,a:number,b:number) => ink(part(p,a,b));
const headerParts = "main[data-screen] > :first-child";
function headerNodes() {
  const mast = find(headerParts);
  if (!mast) return [];
  return all(":scope > div:first-child > div:first-child, :scope > div:first-child > div:last-child > *, nav",mast);
}
export type Header = ReturnType<typeof measureHeader>;
export function measureHeader() {
  return headerNodes().map(box);
}

// The target already has its own fonts and gaps. Keep the brand with its
// product label, and the tabs with the avatar, even on the first paint.
export function moveHeader(before: Header, signal:AbortSignal) {
  const nodes = headerNodes();
  const after = nodes.map(box);
  const animations: Animation[] = [];
  const clear = () => animations.forEach(a=>a.cancel());
  signal.addEventListener("abort",clear);
  if (nodes.length !== 4 || before.length !== 4) return;
  const offsets=after.map((b,i)=>before[i].left-b.left);
  const oneRow=after[3].top < after[2].bottom;
  if (oneRow !== (before[3].top < before[2].bottom)) return;
  offsets[1]=offsets[0];
  if (oneRow) offsets[3]=offsets[2];
  // When the outer gutters grow, reserve room for a long relationship
  // label between the two groups. Leave wrapping to the real header.
  const next=oneRow ? 3 : 2;
  const name=find("[data-current-relationship]",nodes[1]);
  const leftEnd=name ? box(name).right : after[1].right;
  const clearance=Math.max(0,after[next].left-leftEnd-10);
  const scale=Math.min(1,clearance/Math.max(.01,offsets[0]-offsets[next]));
  nodes.forEach((node,i)=>{
    const a=before[i], b=after[i];
    if (!seen(a) || !seen(b) || Math.abs(a.y-b.y)>24) return;
    const dx = offsets[i]*scale, dy = a.top-b.top;
    if (Math.abs(dx)+Math.abs(dy)<.5) return;
    animations.push(node.animate([{translate:px(dx)+" "+px(dy)},{translate:"0px 0px"}],
      {duration:180,fill:"backwards",easing:"cubic-bezier(.22,.68,.26,1)"}));
  });
}

const surfaceSelector = {
  calendar:"[data-calendar]:not([data-turn])", recap:"[data-book-recap] [data-reader]",
  journal:".prep-app:not(.prep-opening) > .prep-book"
};

function visibleNotes(page:HTMLElement) {
  const list = find(".prep-notes-scroll",page);
  if (!list) return [];
  const window = box(list);
  if (!seen(window)) return [];
  const notes: HTMLElement[] = [];
  for (const el of all(".prep-note",list)) {
    const r=box(el);
    if (r.top >= window.bottom || notes.length===4) break;
    if (seen(r) && r.bottom > window.top) notes.push(el);
  }
  return notes;
}

// Only rectangles, material tokens and public geometry survive a route change.
// Never retain the originating DOM, its text, a form or a bitmap.
export function measureDesk(surface:Surface): Desk | undefined {
  const root = find(surfaceSelector[surface]);
  if (!root) return;
  const rect = box(root);
  if (!seen(rect)) return;
  const single = matchMedia("(max-width:980px)").matches;
  const compact = single || matchMedia("(max-height:720px)").matches;
  const desk:Desk = { surface,rect,single,compact,stock:[],axis:rect.x+rect.width/2,anchor:rect.bottom };
  if (surface === "calendar") {
    for (const el of all("[data-calendar-slot],[data-home-history]",root)) {
      const r=box(el);
      const shade=el.dataset.layer==="back"?"#ede5f0":el.dataset.layer==="middle"?"#fae4db":"#fffbf7";
      desk.stock.push({rect:r,shade,radius:getComputedStyle(el).borderRadius});
    }
    const line = find("[data-preparation]");
    if (line && seen(box(line))) desk.anchor=box(line).top;
  } else if (surface === "recap") {
    for (const el of all("[data-book-group]",root)) {
      const head = box(find("header",el)!);
      const r = box(el);
      if (!seen(r)) continue;
      const css=getComputedStyle(el);
      desk.stock.push({rect:r,shade:css.backgroundColor,band:css.getPropertyValue("--tag"),head:head.height});
      if (el.dataset.active==="true") desk.anchor = Math.max(head.top,0)+head.height;
    }
    if (!desk.stock.length) return;
  } else {
    const right=find(".prep-right",root);
    if (!single && right) desk.axis = box(right).x;
    desk.review = root.dataset.review;
    desk.discussion = root.dataset.discussion;
    for (const el of visibleNotes(root)) {
      const rect = box(el), view = box(el.closest(".prep-notes-scroll")!);
      const y=Math.max(rect.y,view.top);
      desk.stock.push({rect:new DOMRect(rect.x,y,rect.width,Math.min(rect.bottom,view.bottom)-y),
        shade:["#fbe3df","#fff7ec","#eee2ef"][Number(el.dataset.slip)%3] ?? "#fdf3ed"});
    }
  }
  return desk;
}

function layer(parent:HTMLElement,cls:string,rect?:DOMRect) {
  const el = document.createElement("div");
  el.className = cls;
  if (rect) Object.assign(el.style,{left:px(rect.x),top:px(rect.y),width:px(rect.width),height:px(rect.height)});
  parent.append(el);
  return el;
}
function stage(signal:AbortSignal) {
  const el=layer(document.body,styles.desk);
  signal.addEventListener("abort",()=>el.remove());
  el.setAttribute("aria-hidden","true");
  el.inert=true;
  return el;
}
function stock(parent:HTMLElement,desk:Desk) {
  const sheets = desk.stock.map(({rect,shade,band,head,radius},i)=>{
    const el=layer(parent,styles.sheet,rect);
    el.style.backgroundColor=shade;
    if (radius) el.style.borderRadius=radius;
    if (desk.surface==="calendar") {
      if (i+1 === desk.stock.length) {
        layer(el,styles.corner);
        layer(el,styles.rule);
      }
      else el.style.height=px(rect.height+28);
    } else if (band && head) {
      const label=layer(el,styles.band);
      label.style.height=px(head);
      label.style.backgroundColor=band;
    } else {
      el.classList.add(styles.note);
    }
    return el;
  });
  return sheets;
}

function leaves(parent:HTMLElement,book:Desk) {
  const r=book.rect;
  const left=layer(parent,styles.left);
  const right=book.single ? null : layer(parent,styles.right);
  const spine=right && layer(parent,styles.spine);
  if (!right) left.classList.add(styles.single);
  const page=(el:HTMLElement,x:number,y:number,w:number,h:number,lift:number)=>{
    Object.assign(el.style,{left:px(x),top:px(y),width:px(Math.max(0,w)),height:px(Math.max(0,h)),
      borderRadius:px(17+lift*12)+" "+px(17+lift*12)+" 18px 18px / "+px(18+lift*15)+" "+px(18+lift*15)+" 14px 14px"});
    el.style.setProperty("--lift",String(lift));
  };
  return (l:number,rp:number,top:number,bottom:number,edge:number)=>{
    const a=book.axis;
    const w1=(a-r.left)*l, w2=(r.right-a)*rp;
    const h=bottom-top;
    page(left,a-w1,top,w1+(right?1:w2),h,edge);
    if (right && spine) {
      const delta=Math.max(0,l-rp)*Math.min(h*.16,58);
      page(right,a,top+delta,w2,h-delta,edge);
      Object.assign(spine.style,{left:px(a-25),top:px(top+delta+6),height:px(Math.max(0,h-delta-9)),opacity:String(clamp(h/90)*(.6+.4*edge))});
    }
  };
}

// Waiting and the active turn share the same geometry. When an interrupted
// route must read again, the held binding stays exactly where it was released.
function binding(spread:HTMLElement,outside:Desk,book:Desk) {
  const calendar=outside.surface==="calendar";
  const r=book.rect;
  const bookBottom = Math.min(innerHeight,r.bottom);
  const start = calendar ? Math.max(r.top+32, Math.min(bookBottom-6,outside.anchor,outside.rect.bottom-18)) :
    Math.min(bookBottom-24,Math.max(r.top+16,outside.anchor));
  const spreadStart = book.single ? .90 : calendar ? .62 : .77;
  const shape=leaves(spread,book);
  return (p:number)=>{
    // Leave a little real travel near the open endpoint, so a return
    // immediately changes the edge even before the sheets fold together.
    const l=.88*lift(part(p,0,.68))+.12*p;
    const b=book.single?l:.79*lift(part(p,.049,.735))+.21*p;
    // Clear the upper left title before the first note is uncovered.
    const height=.89*lift(part(p,0,.51))+.11*p;
    const left=mix(spreadStart,1,l), right=mix(spreadStart,1,b);
    const top=mix(start,r.top,height);
    const bottom=mix(start+1,r.bottom,calendar?l:height);
    const edge=Math.sin(Math.PI*p);
    shape(left,right,top,bottom,edge);
    return {top,bottom,x:book.axis-(book.axis-r.left)*left,right:book.axis+(r.right-book.axis)*right};
  };
}

function retreat(desk:Desk,index:number) {
  return desk.surface==="calendar" ? (index+1===desk.stock.length ? 1 : .29+.19*index) : .3+index*.14;
}

export function waitOnDesk(loading:HTMLElement,desk:Desk,start:number,signal:AbortSignal,
  pose:{outside?:Desk;journal?:Desk;p:number;linked:boolean}) {
  const root=stage(signal);
  root.dataset.paperWait=desk.surface;
  const {outside,journal}=pose;
  let raf=0;
  let amount=0;
  const shifts:Animation[]=[];
  const hint=layer(root,styles.hint);
  const anchor=desk.rect;
  hint.style.left=px(Math.max(10, Math.min(innerWidth-10,anchor.left+anchor.width/2)));
  hint.style.top=px(Math.max(68, Math.min(innerHeight-55,anchor.top+anchor.height*.63)));

  if (outside && journal) {
    const under=layer(root,styles.backing);
    stock(under,outside);
    under.style.opacity=String(1-fade(pose.p,.2,.52));
    const spread=layer(root,styles.binding);
    binding(spread,outside,journal)(pose.p);
    if (pose.linked) insertion(root,outside,journal)(pose.p);
  } else if (desk.surface==="journal") {
    leaves(root,desk)(1,1,anchor.top,anchor.bottom,0);
    stock(root,desk);
  } else {
    const under=layer(root,styles.backing);
    const sheets=stock(under,desk);
    const calendar=desk.surface==="calendar";
    amount=calendar?10:7;
    for (const [i,s] of sheets.entries()) {
      const y=amount*retreat(desk,i);
      shifts.push(s.animate([{transform:"translateY(0)"},{transform:"translateY("+px(-y)+")"}],
        {duration:190,easing:"cubic-bezier(.22,.68,.26,1)",fill:"both"}));
    }
    // Only measure the public shell, never mount a second notebook.
    const shell=find(".prep-book",loading);
    if (shell && seen(box(shell))) {
      const rect=box(shell);
      const axis=desk.single?rect.x+rect.width/2:find(".prep-right",shell)?.getBoundingClientRect().x;
      const book:Desk={...desk,surface:"journal",rect,axis:axis||rect.x+rect.width/2};
      const spread=layer(root,styles.binding);
      const shape=binding(spread,desk,book);
      const now=performance.now();
      const draw=(time:number)=>{
        if (signal.aborted) return;
        const u=clamp((time-now)/210);
        pose.p=mix(.068,calendar ? .225 : .232,unfold(u));
        const bounds=shape(pose.p);
        hint.style.left=px(desk.single ? book.axis : mix(bounds.x,book.axis,.54));
        hint.style.top=px(Math.max(50,Math.min(innerHeight-60,mix(bounds.top,bounds.bottom,.53))));
        under.style.opacity=String(1-fade(pose.p,.20,.52));
        if (u<1) raf=requestAnimationFrame(draw);
      };
      draw(now);
    }
  }
  const timer=setTimeout(()=>{hint.textContent=desk.surface==="journal"?"正在翻找复盘…":"正在翻开准备手帐…";},Math.max(0,200-performance.now()+start));
  loading.classList.add(styles.wait);
  return ()=>{
    cancelAnimationFrame(raf);
    const lift=amount*unfold(clamp(Number(shifts[0]?.currentTime ?? 0)/190));
    for(const animation of shifts) animation.cancel();
    clearTimeout(timer);
    loading.classList.remove(styles.wait);
    root.remove();
    return lift;
  };
}

// The fold belongs to a verified source visit. Ordinary navigation never draws
// a new insert. Coordinates are relative to the open chapter and the real seam.
function insertion(parent:HTMLElement,reader:Desk,book:Desk) {
  const el=layer(parent,styles.insert);
  const from = reader.stock.find(s=>s.rect.height>(s.head ?? 0)+10) ?? reader.stock[0];
  el.style.setProperty("--tint",from.band || "#f6eaf3");
  const w=Math.min(book.single?172:360,book.rect.width*.32);
  const h=w*.52;
  const x=Math.min(from.rect.right-w-14,book.axis-w*.53);
  const y=Math.min(innerHeight-h-15,Math.max(16,reader.anchor-18));
  const end=book.single?book.rect.left+book.rect.width*.20:book.axis-w-44;
  return (p:number)=>{
    const t=lift(part(p,.03,.52)), e=Math.sin(Math.PI*t);
    const width=w*(.70+.30*t);
    const height=h*(.54+.46*t);
    const left=mix(x,end,t),top=mix(y,book.rect.top+book.rect.height*.29,t)-e*18;
    Object.assign(el.style,{width:px(width),height:px(height),transform:`translate3d(${left}px, ${top}px,0)`,
      opacity:String(fade(p,.03,.17)*(1-fade(p,.34,.50)))});
    el.style.clipPath=`path("M0 ${height*.15} Q ${width*.47} ${-7*e} ${width} ${height*.04} L ${width-6*e} ${height*.8} Q ${width*.97} ${height} ${width*.70} ${height-2} Q ${width*.2} ${height*(.96-.15*e)} 0 ${height} Q ${22*e} ${height*.5} 0 ${height*.15} Z")`;
  };
}


type Track = (p:number) => void;

// The open spread is always p=1, irrespective of which route is mounted.
// Only the incoming edition carries live text. Paint never reads layout.
export function paperScene(outside:Desk,book:Desk,opening:boolean,linked:boolean,signal:AbortSignal,initialLift=0) {
  const surface = find(surfaceSelector[opening?"journal":outside.surface])!;
  const live = surface.closest<HTMLElement>(opening?".prep-app":outside.surface==="calendar"?"[data-book-home]":"[data-book-recap]")!;
  const calendar=outside.surface==="calendar";
  const root=stage(signal);
  root.dataset.paperPassage=opening?"open":"close";
  root.dataset.origin=outside.surface;
  const restore: (()=>void)[] = [];
  signal.addEventListener("abort",()=>{
    for(const undo of restore) undo();
  });
  const tracks:Track[]=[];
  function own(el:HTMLElement,prop:"opacity"|"translate"|"willChange"|"pointerEvents"|"clipPath") {
    const prev=el.style[prop];
    restore.push(()=>{el.style[prop]=prev;});
    return (v:string)=>{el.style[prop]=v;};
  }
  function reveal(el:HTMLElement|null,start:number,end:number,distance=0) {
    if(!el) return;
    const opacity=own(el,"opacity");
    if (distance) own(el,"willChange")("opacity, translate");
    const shift=distance?own(el,"translate"):null;
    tracks.push(p=>{
      const t=fade(p,start,end);
      opacity(String(t));
      shift?.("0 "+px((1-t)*distance));
    });
  }

  // A restored source dialog already owns the user's attention and the
  // native focus scope. Do not animate the dialog or the notes behind it.
  if (opening && find(".prep-native-source[open]",live)) {
    root.dataset.reading="";
    const opacity=own(surface,"opacity");
    return {root,paint:(p:number)=>{
      root.style.setProperty("--phase",String(p));
      opacity(String(.82+.18*fade(p,0,.85)));
    }};
  }
  const notes=opening?visibleNotes(live):[];
  const backing=layer(root,styles.backing);
  const sheets=opening ? stock(backing,outside) : [];
  const spread=layer(root,styles.binding);
  const shape=binding(spread,outside,book);
  const outlines=opening ? [] : stock(spread,book);
  const insert=!calendar && linked ? insertion(root,outside,book) : null;
  if (insert) root.dataset.linked="";
  const opacity=own(live,"opacity");
  own(live,"willChange")("opacity");
  const hit=own(live,"pointerEvents");
  const clip=opening ? own(surface,"clipPath") : null;
  if (opening) {
    live.classList.add(styles.above);
    restore.push(()=>live.classList.remove(styles.above));
    reveal(find(".prep-toolbar",live),.16,.42);
    reveal(find(".prep-mobile-tabs",live),.18,.43);
    reveal(find(".prep-left .prep-page-head",live),.238,.47);
    reveal(find(".prep-page-footer",live),.42,.72);
    if (book.single) reveal(find(".prep-notes-scroll",live),.29,.55);
    reveal(find(".prep-right .prep-page-head",live),.35,.57);
    reveal(find(".prep-side-tabs",live),.38,.65);
    reveal(find(".prep-chat-scroll",live),.395,.78);
    reveal(find(".prep-composer",live),.42,.80);
    notes.forEach((el,i)=>reveal(el,.288+i*.053,.598+i*.053,7));
  }
  // Compact scroll restoration must measure the real reader at rest.
  const anchoredReader = outside.surface === "recap" && outside.compact;
  const shift = opening || anchoredReader ? null : own(surface,"translate");
  const r=book.rect;
  const paint=(p:number)=>{
    const bounds=shape(p);
    const rise=mix(initialLift,book.single?8:13,lift(part(p,0,.42)));
    root.style.setProperty("--phase",String(p));
    backing.style.opacity=String(1-fade(p,.20,.52));
    for (const [i,s] of sheets.entries()) {
      const strength=retreat(outside,i);
      s.style.transform="translateY("+px(-rise*strength)+")";
    }
    insert?.(p);
    if (opening) {
      // Only reveal typeset, live paper inside the leaves that have formed.
      // Ease the clip past the stock at the end to release its real shadow.
      const margin=fade(p,.65,1)*56;
      clip?.(p===1?"":`inset(`+px(bounds.top-r.top-margin)+" "+px(r.right-bounds.right-margin)+" "+
        px(r.bottom-bounds.bottom-margin)+" "+px(bounds.x-r.left-margin)+" round 18px)");
      spread.style.opacity=String(1-fade(p,.395,.71));
      opacity(String(fade(p,.175,.45)));
      for (const track of tracks) track(p);
    } else {
      // Keep the exposed paper fully opaque over live ink. The moving
      // outline, not a cross-fade, uncovers each part of the destination.
      const base=part(p,.58,1);
      outlines.forEach((note,i)=>{
        const slip=book.stock[i].rect;
        note.style.opacity=String(base);
        const dy=-(1-base)*(slip.y-r.y)*.36;
        note.style.translate="0 "+px(dy);
        const cut=[bounds.top-slip.top-dy,slip.right-bounds.right,
          Math.max((1-base)*slip.height*.38,slip.bottom+dy-bounds.bottom),bounds.x-slip.left];
        note.style.clipPath="inset("+cut.map(v=>px(Math.max(0,v))).join(" ")+" round 10px)";
      });
      opacity(String(1-fade(p,.49,.975)));
      shift?.("0 "+px(-rise));
    }
    hit(opening ? (p<.40 ? "none":"") : (p>.34 ? "none":""));
  };
  return {root,paint};
}
