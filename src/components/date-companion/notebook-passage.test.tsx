import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetCalendar, readCalendar } from "./book-home-reading-state";
import { NotebookPassageProvider, paperLocation, passageTime, useNotebookPassage } from "./notebook-passage";
import { measureDesk, moveHeader, paperScene } from "./notebook-paper";
import * as session from "@/lib/client/session-change";

const home="/date-companion/a";
const journal=home+"/prepare?preparation=bind";
const recap=home+"/recap?interaction=d";
const page=(path:string)=>paperLocation(new URL(path,location.origin));
const route={scope:"test",person:"person@2",screen:"calendar" as const,records:["a","b","c"],denied:false};
const point=()=>readCalendar(route.scope,route.person);

afterEach(()=>{
  cleanup();
  forgetCalendar();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  history.replaceState(null,"","/");
});

describe("preparation passage boundaries",()=>{
  it.each([home+"/prepare?section=records",home+"/people",home+"/recap",home+"/recap?recording=x",home+"?section=recaps"])("leaves %s to the regular router",path=>{
    expect(page(path)).toBeUndefined();
  });
  it("requires an explicit return to a preparation for source matching",()=>{
    expect(page(recap)?.source).toBeNull();
    expect(page(recap+"&returnTo="+encodeURIComponent("https://other.test"+journal))?.source).toBeNull();
    expect(page(recap+"&segment=t&returnTo="+encodeURIComponent(journal)+"#full-transcript")?.source).toBe("bind");
  });
  it("keeps compact durations independent of note count",()=>{
    for (const [surface,desktop,phone] of [["calendar",[448,344],[336,264]],["recap",[416,328],[312,248]]] as const) {
      expect([true,false].map(open=>passageTime(surface,open,false))).toEqual(desktop);
      expect([true,false].map(open=>passageTime(surface,open,true))).toEqual(phone);
    }
  });
});

function mount(waiting=false) {
  const nav=Object.assign(new EventTarget(),{currentEntry:{key:"calendar"}});
  vi.stubGlobal("navigation",nav);
  vi.stubGlobal("matchMedia",()=>Object.assign(new EventTarget(),{matches:false}));
  history.replaceState(null,"",home);
  let api!:NonNullable<ReturnType<typeof useNotebookPassage>>;
  function Screen() {
    api=useNotebookPassage()!;
    return <main data-screen="test" data-book-home="">
      <div data-calendar="" data-previous="1">
        <button data-calendar-slot="" data-record="a"/>
        <button data-calendar-slot="" data-record="c"/>
        <article data-home-history="" data-interaction-id="b"/>
      </div>
      <div className={waiting ? "prep-app prep-opening" : "prep-app"}><div className="prep-book" data-discussion="bind"/></div>
    </main>;
  }
  const view=render(<NotebookPassageProvider><Screen/></NotebookPassageProvider>);
  vi.spyOn(HTMLElement.prototype,"getBoundingClientRect").mockImplementation(()=>new DOMRect(50,150,650,400));
  vi.spyOn(performance,"now").mockReturnValue(0);
  let raf:FrameRequestCallback=()=>{};
  vi.stubGlobal("requestAnimationFrame",(f:FrameRequestCallback)=>{raf=f;return 3;});
  vi.stubGlobal("cancelAnimationFrame",vi.fn());
  const move=(key:string,path:string,navigationType="traverse")=>{
    const from={key:nav.currentEntry.key,url:location.href};
    history.replaceState(null,"",path);
    nav.currentEntry={key};
    nav.dispatchEvent(Object.assign(new Event("currententrychange"),{from,navigationType}));
  };
  api.sync(route);
  move("discussion",journal,"push");
  api.sync({...route,screen:"journal"});
  return {api,move,view,advance:(time:number)=>raf(time)};
}

const layer=()=>document.querySelector<HTMLElement>("[data-paper-passage]");
const phase=()=>layer()?.style.getPropertyValue("--phase");

it.each(["wheel","Tab","error boundary"])("does not replay a late arrival after %s during loading",async reason=>{
  const original=Object.getOwnPropertyDescriptor(HTMLElement.prototype,"animate");
  const cancel=vi.fn();
  Object.defineProperty(HTMLElement.prototype,"animate",{configurable:true,value:()=>({currentTime:30,cancel})});
  try {
    const {view,advance,api}=mount(true);
    const wait=view.container.querySelector(".prep-opening")!;
    expect(document.querySelector("[data-paper-wait]")).not.toBeNull();
    if (reason==="error boundary") view.rerender(
      <NotebookPassageProvider><p role="alert">Failed to open</p></NotebookPassageProvider>
    );
    else window.dispatchEvent(reason==="Tab" ? new KeyboardEvent("keydown",{key:"Tab"}) : new Event("wheel"));
    await Promise.resolve();
    expect(layer()).toBeNull();
    expect(cancel).toHaveBeenCalled();
    wait.classList.remove("prep-opening");
    api.sync({...route,screen:"journal"});
    advance(210);
    expect(layer()).toBeNull();
  } finally {
    if (original) Object.defineProperty(HTMLElement.prototype,"animate",original);
    else Reflect.deleteProperty(HTMLElement.prototype,"animate");
  }
});

it("keeps the compact reader still while the wordless paper moves",()=>{
  const {advance}=mount();
  advance(500);
  vi.stubGlobal("matchMedia",()=>({matches:true}));
  const {container}=render(<main data-book-recap="">
    <div data-reader=""><section data-book-group="" data-active="true"><header/></section></div>
  </main>);
  const controller=new AbortController();
  const reader=container.querySelector<HTMLElement>("[data-reader]")!;
  const scene=paperScene(measureDesk("recap")!,measureDesk("journal")!,false,false,controller.signal);
  for(const p of [1,.81,.5,.24,.04,0]){
    scene.paint(p);
    expect(reader.style.translate || "").toBe("");
  }
  controller.abort();
  expect(layer()).toBeNull();
});

it("remeasures a real stack without retaining the departing titles",()=>{
  const {view}=mount();
  expect(measureDesk("calendar")?.stock).toHaveLength(3);
  expect(layer()?.textContent).toBe("");
  expect(layer()?.getAttribute("aria-hidden")).toBe("true");
  expect(layer()?.querySelector("button,input,a,[id]")).toBeNull();
  view.unmount();
  expect(layer()).toBeNull();
});

it("does not mistake a removed link's blur for a window blur",()=>{
  const {advance}=mount();
  document.querySelector("button")!.dispatchEvent(new Event("blur"));
  advance(224);
  expect(Number(phase())).toBeCloseTo(.5);
  window.dispatchEvent(new Event("blur"));
  expect(layer()).toBeNull();
  advance(350);
  expect(layer()).toBeNull();
});

it.each([.2,.5,.8])("uses the displayed phase on an interrupted return at %d",p=>{
  const {api,move,advance}=mount();
  advance(p*448);
  const old=phase();
  move("calendar",home);
  api.sync(route);
  expect(Number(old)).toBeCloseTo(p);
  expect(phase()).toBe(old);
  expect(point()?.order).toEqual(["a","c","b"]);
  advance(344);
  expect(layer()).toBeNull();
});

it("restores the paired stack on an explicit home link without inserting a browser entry",()=>{
  const {move,advance}=mount();
  advance(500);
  move("pushed",home,"push");
  expect(point()?.previous).toBe(1);
});

it.each([{person:"changed"},{scope:"other"},{denied:true},{records:["a","b","new"]}])("cannot restore a withdrawn calendar %j", change=>{
  const {api,move}=mount();
  api.sync({...route,...change,screen:"journal"});
  move("calendar",home);
  expect(point()).toBeNull();
});

it("aborts on session generation change even when the same account signs in again",()=>{
  const epoch=vi.spyOn(session,"sessionGeneration").mockReturnValue(8);
  const {advance,move}=mount();
  expect(layer()).not.toBeNull();
  epoch.mockReturnValue(9);
  advance(100);
  move("calendar",home);
  expect(layer()).toBeNull();
  expect(point()).toBeNull();
});

it("moves a resized navigation rail with its avatar instead of moving it through the last label",()=>{
  const {container}=render(<main data-screen="test"><div><div>
    <div/><div><span><b data-current-relationship=""/></span><div/></div>
  </div><nav/></div></main>);
  const mast=container.querySelector("main")!.firstElementChild!;
  const nodes=Array.from(mast.querySelectorAll<HTMLElement>(":scope > div:first-child > div:first-child, :scope > div:first-child > div:last-child > *, nav"));
  const cancel=vi.fn();
  const animate=vi.fn(()=>({cancel}));
  const after=[new DOMRect(60,10,190,50),new DOMRect(280,10,160,50),new DOMRect(1430,10,50,50),new DOMRect(875,10,527,50)];
  nodes.forEach((n,i)=>{
    vi.spyOn(n,"getBoundingClientRect").mockReturnValue(after[i]);
    Object.defineProperty(n,"animate",{value:animate});
  });
  const controller=new AbortController();
  moveHeader([new DOMRect(170,10,166,50),new DOMRect(365,10,151,50),new DOMRect(1300,10,44,50),
    new DOMRect(790,10,474,50)],controller.signal);
  expect(animate.mock.calls).toHaveLength(4);
  const starts=animate.mock.calls.map(call=>(call as unknown as [Keyframe[]])[0][0].translate);
  expect(starts[2]).toBe("-130px 0px");
  expect(starts[3]).toEqual(starts[2]);
  expect(starts[0]).toEqual(starts[1]);
  controller.abort();
  expect(cancel).toHaveBeenCalledTimes(4);
});

it("uncovers the calendar by its edge while the returning leaves stay opaque",()=>{
  const {advance}=mount();
  advance(448);
  const control=new AbortController();
  const scene=paperScene(measureDesk("calendar")!,measureDesk("journal")!,false,false,control.signal);
  const spread=scene.root.children[1] as HTMLElement;
  const page=spread.firstElementChild as HTMLElement;
  let previous=Infinity;
  for(const phase of [1,.85,.52,.38,.20,.09]) {
    scene.paint(phase);
    expect(Number(spread.style.opacity||1)).toBe(1);
    expect(parseFloat(page.style.height)).toBeLessThan(previous);
    previous=parseFloat(page.style.height);
  }
  control.abort();
  expect(layer()).toBeNull();
});

it("keeps a restored evidence dialog independent from the moving spread",()=>{
  const {advance,view}=mount();
  advance(448);
  const app=view.container.querySelector<HTMLElement>(".prep-app")!;
  const dialog=document.createElement("dialog");
  dialog.className="prep-native-source";
  dialog.open=true;
  app.append(dialog);
  const control=new AbortController();
  const scene=paperScene(measureDesk("calendar")!,measureDesk("journal")!,true,true,control.signal);
  scene.paint(.21);
  expect(scene.root.childElementCount).toBe(0);
  expect(app.style.opacity).toBe("");
  expect(app.style.pointerEvents).toBe("");
  expect(dialog.style.opacity).toBe("");
  control.abort();
  expect(app.firstElementChild!.getAttribute("style")||"").toBe("");
  dialog.remove();
});
