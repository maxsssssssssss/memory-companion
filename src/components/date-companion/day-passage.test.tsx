import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { DayPassageProvider, sameDay, useDayPassage } from "./day-passage";
import { forgetCalendar, readCalendar, rememberCalendar } from "./book-home-reading-state";
import { travel } from "./day-paper";
import * as session from "@/lib/client/session-change";

const point = { scopeKey: "account/relationship", personKey: "verified@1", y: 83,
  previous: 1, order: ["a", "c", "b"] };
const pair = { home: "entry1", book: "entry2", epoch: 7, scope: "scope", id: "b", point };
const current = { scope: "scope", person: point.personKey, screen: "calendar" as const,
  requested: null, loaded: true, denied: false, records: ["a", "b", "c"] };

afterEach(() => {
  cleanup();
  forgetCalendar();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  history.replaceState(null, "", "/");
});

describe("calendar → recap ownership", () => {
  it("accepts a non-latest paper without sorting the recorded order", () => {
    expect(sameDay(pair,current,7)).toBe(true);
    expect(point.order).toEqual(["a","c","b"]);
  });
  it.each([
    {scope:"other"}, {person:"verified@2"}, {denied:true},
    {records:["a","c","d"]}, {records:["b","a"]}, {records:["b","d","c"]}
  ])("drops mismatched or withdrawn sources %j", change => {
    expect(sameDay(pair,{...current,...change},7)).toBe(false);
  });
  it("does not cross an authentication revision, even with the same IDs", () => {
    const epoch=vi.spyOn(session,"sessionGeneration").mockReturnValue(7);
    rememberCalendar(point);
    expect(readCalendar(point.scopeKey,point.personKey)).toBe(point);
    epoch.mockReturnValue(8);
    expect(sameDay(pair,current,8)).toBe(false);
    expect(readCalendar(point.scopeKey,point.personKey)).toBeNull();
  });
  it("a late disposal cannot erase a newer one-shot restore", () => {
    rememberCalendar(point);
    const later={...point,order:["b","c","a"]};
    rememberCalendar(later);
    forgetCalendar(point);
    expect(readCalendar(point.scopeKey,point.personKey)).toBe(later);
    expect(readCalendar(point.scopeKey,"other")).toBeNull();
  });
});

const hold=vi.hoisted(()=>({ start:vi.fn(), clear:vi.fn() }));
const drawing=vi.hoisted(()=>({ paint:vi.fn(), clear:vi.fn() }));
vi.mock("./day-paper",()=>({
  calendarFace:()=>({}), foldBook:()=>({}),
  waitOnPaper:()=>{hold.start();return {root:document.body,clear:hold.clear};},
  travel:vi.fn(()=>({root:document.body,compact:false,...drawing}))
}));

function visit(loaded=true) {
  const home="/date-companion/a";
  const detail=home+"/recap?interaction=b";
  const nav=Object.assign(new EventTarget(),{currentEntry:{key:"origin"}});
  vi.stubGlobal("navigation",nav);
  vi.stubGlobal("matchMedia",()=>Object.assign(new EventTarget(),{matches:false}));
  vi.spyOn(performance,"now").mockReturnValue(0);
  let tick:FrameRequestCallback=()=>{};
  vi.stubGlobal("requestAnimationFrame",(f:FrameRequestCallback)=>{tick=f;return 1;});
  vi.stubGlobal("cancelAnimationFrame",vi.fn());
  history.replaceState(null,"",home);
  let controller!:NonNullable<ReturnType<typeof useDayPassage>>;
  function Calendar() {
    controller=useDayPassage()!;
    return <div data-calendar=""><a data-read="" href={detail}>打开</a></div>;
  }
  const {container}=render(<DayPassageProvider><Calendar/></DayPassageProvider>);
  const move=(key:string,path:string,kind="traverse")=>{
    history.replaceState(null,"",path);
    nav.currentEntry.key=key;
    nav.dispatchEvent(Object.assign(new Event("currententrychange"),{navigationType:kind}));
  };
  const recap={...current,screen:"recap" as const,requested:"b",selected:"b"};
  hold.start.mockClear();
  hold.clear.mockClear();
  drawing.paint.mockClear();
  drawing.clear.mockClear();
  controller.sync(current,()=>undefined);
  controller.open(point,container.querySelector("a")!);
  move("detail",detail,"push");
  controller.sync({...recap,loaded},()=>undefined);
  return {controller,move,home,detail,recap,frame:()=>tick};
}

it("continues the same pose on back and forward, ignoring obsolete frames",()=>{
  const {controller,move,home,detail,recap,frame}=visit();
  const stale=frame();
  stale(230);
  expect(drawing.paint.mock.lastCall?.[0]).toBe(.5);
  move("origin",home);
  controller.sync(current,()=>undefined);
  expect(drawing.paint.mock.lastCall?.[0]).toBe(.5);
  expect(readCalendar(point.scopeKey,point.personKey)).toBe(point);
  frame()(88);
  stale(460);
  expect(drawing.paint.mock.lastCall?.[0]).toBe(.25);
  move("detail",detail);
  controller.sync(recap,()=>undefined);
  expect(drawing.paint.mock.lastCall?.[0]).toBe(.25);
  expect(drawing.clear).toHaveBeenCalledTimes(2);
});

it.each([["b",true],["elsewhere",false]] as const)("preserves only the paired meeting under transcript replacement %s",(target,keep)=>{
  const {controller,move,home,detail,frame}=visit();
  frame()(460);
  move("detail",home+"/recap?interaction="+target+"&segment=line17#full-transcript","replace");
  move("detail",detail,"replace");
  move("origin",home);
  controller.sync(current,()=>undefined);
  expect(readCalendar(point.scopeKey,point.personKey)).toBe(keep?point:null);
});

it("same URL on an unrelated entry cannot start a return",()=>{
  const {controller,move,home,frame}=visit();
  frame()(460);
  move("unrelated",home);
  controller.sync(current,()=>undefined);
  expect(drawing.paint.mock.lastCall?.[0]).toBe(1);
  expect(readCalendar(point.scopeKey,point.personKey)).toBeNull();
});

it("withdrawal disposes the drawing and invalidates a pending paint",()=>{
  const {controller,recap,frame}=visit();
  const stale=frame();
  controller.sync({...recap,denied:true},()=>undefined);
  stale(400);
  expect(drawing.clear).toHaveBeenCalledOnce();
  expect(drawing.paint).toHaveBeenCalledOnce();
});

it("keeps one waiting sheet and resumes in 208ms only when the selected recap is ready",()=>{
  const {controller,recap,frame}=visit(false);
  controller.sync({...recap,loaded:false},()=>undefined);
  window.dispatchEvent(new WheelEvent("wheel"));
  window.dispatchEvent(new KeyboardEvent("keydown",{key:"Alt"}));
  expect(hold.clear).not.toHaveBeenCalled();
  expect(hold.start).toHaveBeenCalledOnce();
  expect(drawing.paint).not.toHaveBeenCalled();
  vi.mocked(performance.now).mockReturnValue(1000);
  controller.sync(recap,()=>undefined);
  expect(hold.clear).toHaveBeenCalledOnce();
  expect(vi.mocked(travel).mock.lastCall?.[6]).toBe(true);
  frame()(1104);
  expect(drawing.paint.mock.lastCall?.[0]).toBe(.5);
  frame()(1208);
  expect(drawing.clear).toHaveBeenCalledOnce();
});

it("backs out of a pending read without opening the book or replaying a late completion",()=>{
  const {controller,move,home,recap}=visit(false);
  move("origin",home);
  controller.sync(current,()=>undefined);
  controller.sync(recap,()=>undefined);
  expect(hold.clear).toHaveBeenCalledOnce();
  expect(drawing.paint).not.toHaveBeenCalled();
  expect(readCalendar(point.scopeKey,point.personKey)).toBe(point);
});

it.each([{denied:true},{person:"new"},{scope:"other"},{selected:"a"}])(
  "disposes pending paper immediately when access or selection changes %j",change=>{
    const {controller,recap}=visit(false);
    controller.sync({...recap,loaded:false,...change},()=>undefined);
    expect(hold.clear).toHaveBeenCalledOnce();
    controller.sync(recap,()=>undefined);
    expect(drawing.paint).not.toHaveBeenCalled();
  }
);

it("unmounts a waiting passage without leaving the next session a callback",()=>{
  visit(false);
  cleanup();
  expect(hold.clear).toHaveBeenCalledOnce();
  expect(drawing.paint).not.toHaveBeenCalled();
});
