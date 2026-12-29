import { Stock } from "./person-directory";
import { IndexSheets, CoverTurn } from "./person-folio";
import { PaperTurn } from "./person-index-letter";
import { easing } from "./recap-motion";
import type { Page, Pair } from "./person-passage-model";
import "./person-paper.css";

type Box = { x:number; y:number; width:number; height:number };
type Scatter = Box & {angle:number; tint:string};
type Card = Box & { others:Scatter[]; angle:number; stock:string; tint:string; start:string; wash:string; band:boolean; name?:Box };
type Folder = Box & { pocket:Box; peach?:Box; purple?:Box; curve:number; name?:Box };
type Letter = Box & { turn:number; list:boolean; clip:Box };
export type Desks = { deck?: Card; folio?: Folder; index?: Letter };
const mix = (a:number,b:number,p:number) => a + (b - a) * p;
const portion = (p:number, a:number, b:number) => Math.min(1, Math.max(0,(p-a)/(b-a)));
const release = easing(.28,.38,.25,1);
const extend = easing(.32,.06,.29,.88);
const soften = (p:number, a:number, b:number) => {
  const t = portion(p,a,b);
  return t*t*(3-2*t);
};
const px = (x:number) => x.toFixed(2) + "px";
const get = (parent: ParentNode, s:string) => parent.querySelector<HTMLElement>(s);
const read = (el:Element):Box => {
  const {x,y,width,height} = el.getBoundingClientRect();
  return {x,y,width,height};
};
const visible = (r:Box) => r.width && r.height && r.y < innerHeight && r.y+r.height > 0;
export const pages = { deck: ".calling-cards", folio:".scrap-board", index:"[data-person-index]" };
export const cardFor = (id:string) => '[data-card-id="'+CSS.escape(id)+'"]';

function singleLine(node: HTMLElement | null) {
  if (!node || node.querySelector(".folio-joint") || node.parentElement?.querySelector(".cc-suffix") ||
      node.textContent?.includes("…")) return;
  const range = document.createRange();
  range.selectNodeContents(node);
  const box = readRange(range);
  if (visible(box) && box.height <= parseFloat(getComputedStyle(node).fontSize)*1.65) return box;
}
function readRange(range: Range) {
  const {x,y,width,height} = range.getBoundingClientRect();
  return {x,y,width,height};
}

// Read once per endpoint. Never retain a departing element, label or paragraph.
export function measurePage(page:Page, pair:Pair, desks:Desks) {
  const root = get(document, pages[page]);
  if (!root) return false;
  const rect = (s:string) => {
    const el = get(root,s);
    return el ? read(el) : undefined;
  };
  if (page === "deck") {
    const card = get(root,cardFor(pair.id));
    if (!card) return false;
    const r = read(card);
    if (!visible(r)) return false;
    const css = getComputedStyle(card), matrix = new DOMMatrixReadOnly(css.transform);
    const width = parseFloat(css.width), height = parseFloat(css.height);
    // Two nearest visible peers keep their place for the pickup. Only their
    // unprinted geometry and paper tone are needed.
    const others:Scatter[] = [];
    for (const other of root.querySelectorAll<HTMLElement>("[data-card-id]")) {
      if (card===other) continue;
      const b=read(other);
      if (!visible(b)) continue;
      const style=getComputedStyle(other), tilt=new DOMMatrixReadOnly(style.transform);
      const w=parseFloat(style.width), h=parseFloat(style.height);
      others.push({x:b.x+(b.width-w)/2,y:b.y+(b.height-h)/2,width:w,height:h,
        angle:Math.atan2(tilt.b,tilt.a)*180/Math.PI,tint:style.getPropertyValue("--tint")});
      if (others.length===2) break;
    }
    desks.deck = {others,x:r.x+(r.width-width)/2, y:r.y+(r.height-height)/2, width,height,
      angle:Math.atan2(matrix.b,matrix.a)*180/Math.PI, stock:card.parentElement!.dataset.stock!,
      tint:css.getPropertyValue("--tint"), wash:css.getPropertyValue("--wash"), start:css.getPropertyValue("--start"),
      band:!!get(card,".cc-ribbon"),name:singleLine(get(card,".cc-name"))};
  } else if (page === "folio") {
    const frame = rect(".folio-cover"), pocket = rect(".folio-pocket");
    if (!frame || !pocket || !visible(frame)) return false;
    desks.folio = {...frame,pocket,peach:rect(".folio-meeting .folio-stock"),purple:rect(".folio-shared .folio-stock"),
      curve:rect(".folio-turn")?.width ?? 0, name:singleLine(get(root,".folio-name h1"))};
  } else {
    const sheet = rect(".ix-letter"), rail = rect("[data-index-rail]");
    const clip = rect("[data-index-paper]") ?? rail;
    if (!clip || !visible(clip)) return false;
    desks.index = {...(sheet ?? clip), clip, list:!sheet, turn:rect(".ix-curl")?.width ?? 0};
  }
  return true;
}

// Only original, unprinted stock. No cloned IDs, live form controls, excerpts or names.
export function PaperSurfaces() {
  return <>
    <i className="pp-peer"/><i className="pp-peer"/>
    <div className="pp-folder folio-cover">
      <IndexSheets />
      <div className="folio-vellum" />
      <div className="folio-bind"><i/><i/></div>
      <div className="pp-swatch folio-shared"><span className="folio-stock"/></div>
      <div className="pp-swatch folio-meeting"><span className="folio-stock"/></div>
      <div className="folio-pocket" />
      <CoverTurn />
    </div>
    <div className="pp-reading"><div className="ix-liner"/><div className="ix-stock"/><PaperTurn/></div>
    <div className="pp-card"><Stock/><span className="pp-silk"/></div>
    <div className="pp-wait" />
  </>;
}

function place(node:HTMLElement,r:Box) {
  node.style.width = px(r.width);
  node.style.height = px(r.height);
  node.style.transform = "translate("+px(r.x)+","+px(r.y)+")";
}
function between(a:Box,b:Box,p:number):Box {
  return {x:mix(a.x,b.x,p),y:mix(a.y,b.y,p),width:mix(a.width,b.width,p),height:mix(a.height,b.height,p)};
}
const show = (node:HTMLElement, a:number) => {
  node.style.opacity = String(a);
  node.style.visibility = a <= 0 ? "hidden" : "";
};

export function paintPaper(stage:HTMLElement,desks:Desks, pair:Pair, small:boolean) {
  const {deck,folio,index} = desks;
  const part = (s:string) => get(stage,s)!;
  const card = part(".pp-card"), folder = part(".pp-folder"), reading = part(".pp-reading");
  const stamp = part(".cc-press");
  const ribbon = part(".pp-silk"), back = part(".folio-index"), bind = part(".folio-bind");
  const lip = part(".folio-pocket"), corner = part(".folio-turn");
  const lilac = part(".folio-shared"), apricot = part(".folio-meeting"), liner = part(".ix-liner");
  const purple = folio?.purple, peach = folio?.peach;
  const full = !!(deck && folio || index && folio || index && deck);
  const insert = pair.path === "insert";
  const smallTab = get(back,".folio-tab use:last-child")!;
  const sheet = index && !index.list;
  const peers = Array.from(stage.querySelectorAll<HTMLElement>(".pp-peer"));
  peers.forEach((node,i)=>{
    const peer = deck?.others[i];
    show(node,0);
    if (!peer) return;
    place(node,peer);
    node.style.transform+=" rotate("+peer.angle+"deg)";
    node.style.setProperty("--tone",peer.tint);
  });
  const wait = part(".pp-wait");
  wait.style.cssText = "";
  if (deck) {
    // The wait belongs to the selected card, not the centre of the viewport.
    const y = deck.y+deck.height*.674;
    wait.style.top = px(y > innerHeight-38 ? Math.max(88,deck.y-40) : Math.max(84,y));
    wait.style.left=px(deck.x);
    wait.style.width=px(deck.width);
    wait.style.rotate=deck.angle+"deg";
    card.dataset.stock = deck.stock;
    card.style.setProperty("--tint",deck.tint);
    card.style.setProperty("--wash",deck.wash);
    card.style.setProperty("--start",deck.start);
  }
  if (folio) {
    folder.style.setProperty("--curve",px(folio.curve));
    place(folder,folio);
  }
  if (sheet) {
    reading.style.setProperty("--turn",px(index.turn));
    place(reading,index);
  }
  show(card,0); show(folder,0); show(reading,0);
  const lifted = (box:Box) => Math.max(0,box.y+box.height-(folio?.pocket.y ?? 0)) + (small ? 7 : 16);
  const backing = (b:Box, progress:number) => {
    // Move the whole lower edge above the lip first. As the pockets separate,
    // the lip withdraws downwards. Its z order never changes, even on reversal.
    const lift = release(portion(progress,.035,.39));
    const raised = {...b,y:b.y-lift*lifted(b)};
    if (!sheet) return raised;
    const dest = b === purple ? {x:index.x-8,y:index.y-12,width:index.width-5,height:index.height+12} : index;
    return between(raised,dest,extend(portion(progress,.30,b === purple ? .83 : .95)));
  };
  return (p:number) => {
    stage.dataset.phase = p.toFixed(4);
    const lift = soften(p,0,.125);
    // Register the brass eyelets before the real cover begins to receive ink.
    // Even an empty, short cover must meet its own binding, not a moving copy.
    const open = soften(p,.105,deck && folio ? .48 : .65);
    // In compact list mode there is no reading sheet. Return directly through
    // the visible folder edge, without a blank off-screen right-hand page.
    const monthList = !!index?.list && insert;
    const unfolding = monthList ? .43*p : p;
    if (deck) deck.others.forEach((_,i)=>show(peers[i],pair.forward ? 1-soften(p,.015,.255) : soften(1-p,.425,.695)*(1-soften(1-p,.76,.92))));
    if (deck && p>.48) show(card,0);
    else if (deck) {
      const target = folio ?? index;
      const r = target ? between(deck,target,open) : {...deck};
      r.y -= lift*(1-open)*(small?3:6);
      place(card,r);
      card.style.transform += " rotate("+mix(deck.angle,0,soften(p,.08,.42))+"deg)";
      show(card,1-soften(p,.21,.48));
      show(ribbon,deck.band ? 1-soften(p,.12,.26) : 0);
      ribbon.style.width = px(deck.width*(small?.245:.2235));
      show(stamp,1-soften(p,.1,.25));
    }
    if (insert && unfolding>=.6) show(folder,0);
    else if (folio) {
      const f = insert ? folio : between(deck ?? folio,folio,open);
      if (!insert) {
        place(folder,f);
        folder.style.transform += " rotate("+mix(deck?.angle ?? 0,0,soften(p,.08,.42))+"deg)";
      }
      const out = insert ? soften(unfolding,.335,.56) : 0;
      const ready = insert ? 1 : soften(p,.215,.385);
      show(folder,ready*(1-out));
      const unveil = insert ? 1 : soften(p,.28,.55);
      const withdraw = insert ? soften(unfolding,.285,.465) : 0;
      const raised = insert ? soften(p,0,.16)*(1-withdraw) : 0;
      if (insert) {
        folder.style.clipPath = out ? monthList ? "inset("+px(-84+out*f.height*.58)+" -30px -60px -30px round 12px)" :
          "inset(-150px -50px -60px "+(out*54-3)+"% round 16px)" : "";
        bind.style.translate = px(-out*48)+" 0";
      }
      bind.style.clipPath = "inset(-10px "+(100*(1-unveil))+"% -10px -6px)";
      show(bind,unveil);
      show(back,unveil);
      back.style.transform = "translateY("+(66*(1-unveil))+"%)";
      smallTab.style.transform = "translateY("+(insert?0:18*(1-soften(p,.37,.66)))+"%)";
      show(lip,insert ? 1-withdraw : soften(p,.44,.74));
      lip.style.transform = "translateY("+px((withdraw+1-unveil)*folio.pocket.height)+")";
      show(corner,insert ? 1-soften(unfolding,.28,.52) : soften(p,.51,.81));
      corner.style.transform = "translate("+px(raised*-4)+","+px(raised*(small?-3:-7)+12*(1-unveil))+") rotate("+raised*-1.7+"deg)";
      for (const node of [lilac,apricot]) {
        const b = node === lilac ? purple : peach;
        if (!b) { show(node,0); continue; }
        const phase = node === lilac ? Math.max(0,unfolding-.045) : unfolding;
        const r = insert ? backing(b,phase) : b;
        const appear = node === lilac ? soften(p,.38,.64) : soften(p,.44,.70);
        place(node,{...r, x:r.x-f.x,y:r.y-f.y+(insert?0:(1-appear)*20)});
        show(node,insert ? 1-soften(unfolding,.415,.60) : appear);
      }
    }
    if (sheet && full && p<.23) show(reading,0);
    else if (sheet) {
      const source = insert ? peach ?? purple : deck;
      const extent = insert ? soften(p,source ? .335:.23,.525) : soften(p,.23,.48);
      if (source) {
        const paper = insert ? backing(source,p) : between(source,index,open);
        place(reading,paper);
        if (insert && purple) {
          const b = backing(purple,Math.max(0,p-.045));
          const delta = 1-soften(p,.36,.67);
          liner.style.translate = px((b.x-paper.x)*delta)+" "+px((b.y-paper.y)*delta);
        }
      }
      const cut = Math.max(0,index.clip.y-index.y-18);
      const bottom = Math.max(0,index.y+index.height-index.clip.y-index.clip.height-12);
      if (cut || bottom) reading.style.clipPath = "inset("+px(cut*open)+" -30px "+px(bottom*open)+" -30px)";
      // Keep the free corner in motion while the sheet returns to the lip.
      const tension = soften(p,.44,.62)*(1-soften(p,.72,1));
      reading.style.translate= "0 "+px(-tension*4);
      show(reading,full?extent:1);
    }
  };
}

// Once real stock occupies the same outline, reveal its ink by reading group.
// Only the new page owns text, inputs and focus, even while going backwards.
export function letterpress(stage:HTMLElement, desks:Desks, to:Page, pair:Pair, small:boolean) {
  const root = get(document,pages[to])!;
  const selected = to === "deck" ? get(root,cardFor(pair.id)) : null;
  const heading = to === "deck" ? selected && get(selected,".cc-name") : get(root,".folio-name h1");
  const from = desks.deck?.name, dest = desks.folio?.name;
  const anchor = from && dest && Math.abs(dest.x-from.x) < innerWidth*.4 &&
    Math.max(from.width,dest.width) < 2*Math.min(from.width,dest.width) && from.y > -20 && dest.y > -20;
  selected?.setAttribute("data-returning",anchor && pair.path==="card" ? "title" : "");
  root.dataset.reveal = to;
  const shift = (p:number) => {
    if (!heading || !anchor || to === "index") return;
    const offset = to === "deck" ? -p : (1-p);
    const dx = (from!.x - dest!.x)*offset;
    const dy = (from!.y - dest!.y)*offset;
    heading.style.translate = px(dx)+" "+px(dy);
    heading.style.rotate = (desks.deck!.angle * offset)+"deg";
  };
  const strip = to==="index" && !desks.index?.list && pair.path==="insert" ?
    get(root,".ix-directory")?.getBoundingClientRect() : undefined;
  return {
    paint(p:number) {
      const d = pair.forward ? p : 1-p;
      const card = pair.path === "card", list = desks.index?.list;
      const start = to === "deck" ? .68 : to === "index" ? list ? .20 : .655 : card ? .485 : list ? .30 : .66;
      const amount = soften(d,start,start+.19);
      // An empty cover, a long scrolled letter and the compact month index
      // all have different visible edges. The first readable line is real.
      const press = (k:string,v:number) => root.style.setProperty("--pp-"+k,String(v));
      press("paper", amount);
      if (to==="folio" && !card && desks.folio) {
        const {pocket,peach,purple}=desks.folio;
        for (const [k,r] of [["peach",peach],["purple",purple]] as const) {
          if (!r) continue;
          const high = Math.max(0,r.y+r.height-pocket.y)+(small?7:16);
          press(k,-high*release(portion((list ? .43*p : p)-(k==="peach"?0:.045),.035,.39)));
        }
        press("turn",soften(p,0,.16)*(1-soften(p,.32,.54)));
      }
      // Ink follows the retreating edge of the opaque sleeve. It must not
      // be visible through the backing while both sheets are on screen.
      if (strip && desks.folio) {
        const edge=desks.folio.x+desks.folio.width*(soften(p,.335,.56)*.54-.03);
        root.style.setProperty("--pp-trim",px(Math.max(-18,strip.right-edge+6)));
      }
      press("rail", list ? soften(d,.26,.47) : soften(d,.415,.615));
      press("cut",to==="folio" && !card ? 18*(1-soften(d,.73,.945)) : 0);
      press("peers",soften(d,.77,.94));
      press("early", soften(d,to === "deck" ? .43 : .095,to === "deck" ? .66 : .37));
      press("lead",soften(d,start+.035,start+.21));
      press("notes",soften(d,start+.09,start+.26));
      press("label",anchor && card && to==="folio" ? 1 : soften(d,.085,.305));
      press("offset", (1-soften(d,.31,.64))*(small?4:8));
      if (to==="folio") shift(soften(p,.105,.50));
      if (to==="deck" && anchor) {
        // Compensate for the receiving card's local tilt around its own name.
        const angle = desks.deck!.angle*Math.PI/180;
        const dx=dest!.x-from!.x,dy=dest!.y-from!.y;
        const path=soften(p,.14,.51);
        heading!.style.translate=px((dx*Math.cos(angle)+dy*Math.sin(angle))*path)+" "+px((dy*Math.cos(angle)-dx*Math.sin(angle))*path);
        heading!.style.rotate= -desks.deck!.angle*path+"deg";
      }
      root.toggleAttribute("data-drying",d < start+.15);
      const handoff = to === "deck" ? [.70,.88] : to === "index" && list ? [.15,.355] : [start+.008,start+.165];
      show(stage,1-soften(d,handoff[0],handoff[1]));
    },
    clear() {
      delete root.dataset.reveal;
      delete root.dataset.drying;
      for (const key of ["paper","peers","early","rail","lead","notes","label","offset","turn","peach","purple","cut","trim"]) root.style.removeProperty("--pp-"+key);
      selected?.removeAttribute("data-returning");
      heading?.style.removeProperty("translate");
      heading?.style.removeProperty("rotate");
    }
  };
}
