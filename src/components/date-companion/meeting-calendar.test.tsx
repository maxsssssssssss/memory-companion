import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MeetingCalendar, type CalendarEntry } from "./meeting-calendar";
import { exchange, paperGeometry, reducedQuery } from "./calendar-motion";
import { forgetCalendar, keepBookHomeReadingFor, readCalendar, rememberCalendar } from "./book-home-reading-state";

const book = {scopeKey:"local",personKey:"current",lastSaved:null,href:(path:string)=>path};
const records: CalendarEntry[] = ["06","13","20"].map(id => ({
  id,date:"2026-12-" + id,title:"见面 " + id,quote:{text:"原话 " + id,speaker:"Ta",startSeconds:6}
}));
let reduced = false;
const listeners = new Set<() => void>();
beforeEach(() => {
  reduced = false;
  vi.stubGlobal("matchMedia", (q:string) => ({
    get matches(){return q === reducedQuery && reduced;},
    addEventListener: (_:string,fn:()=>void) => listeners.add(fn),
    removeEventListener: (_:string,fn:()=>void) => listeners.delete(fn)
  }));
});
afterEach(() => {cleanup(); forgetCalendar(); vi.unstubAllGlobals(); vi.restoreAllMocks(); listeners.clear();});
const click = (slot:number) => fireEvent.click(screen.getAllByRole("button")[slot]);
const front = () => screen.getByRole("link").getAttribute("href")?.split("=").at(-1);

describe("home reading stack", () => {
  it("exchanges just the two selected slots and is involutive", () => {
    const ids = records.map(r=>r.id);
    expect(exchange(ids, 0)).toEqual(["20","13","06"]);
    expect(exchange(ids, 1)).toEqual(["06","20","13"]);
    for(const i of [0,1]) expect(exchange(exchange(ids,i),i)).toEqual(ids);
    expect(exchange(ids,2)).toBe(ids);
  });
  it("keeps the fold finite in both aspect ratios right to the last corner", () => {
    for(const phone of [false,true]) {
      for(let i=0;i<=100;i++) {
        const f=paperGeometry(i/100,0,phone);
        expect(f.face + f.flap + f.ridge).not.toMatch(/NaN|Infinity/);
        expect(f.face).toContain(f.fold.slice(f.fold.indexOf("C")));
      }
    }
  });
  it("keeps the reverse tangent below the face as the lower corner opens", () => {
    for(const narrow of [true,false]) for(const hover of [0,1]) {
      for(let i=0;i<=450;i+=2) {
        const {flap}=paperGeometry(i/1000,hover,narrow);
        const coords=flap.match(/-?[0-9.]+/g)!.map(Number);
        const [x,y,frontX,frontY]=coords;
        const [backX,backY]=coords.slice(-4);
        expect((y-frontY)*(backX-x)).toBeGreaterThanOrEqual((y-backY)*(frontX-x));
      }
    }
  });
  it.each([0,1,2,3])("never pads a stack of %i real records", n => {
    render(<MeetingCalendar entries={records.slice(0,n)} book={book}/>);
    expect(screen.queryAllByRole("button")).toHaveLength(Math.max(n-1,0));
    expect(screen.queryAllByRole("article")).toHaveLength(n?1:0);
  });
  it("separates a summary from direct evidence and omits a missing attribution and offset", () => {
    reduced = true;
    render(<MeetingCalendar book={book} entries={[
      {...records[0],quote:{text:"留下的原话"}},
      {...records[1],date:records[0].date,quote:undefined,summary:"用户写的摘要"}
    ]}/>);
    expect(document.querySelector("blockquote")).toBeNull();
    expect(screen.getByText("用户写的摘要")).toBeVisible();
    click(0);
    expect(document.querySelector("blockquote")?.textContent).toBe("留下的原话");
    expect(screen.queryByText(/0:00|Ta/)).toBeNull();
    expect(front()).toBe("06");
    expect(screen.getByRole("link")).toHaveFocus();
  });
  it("settles on the final intent, retires a live reversal and leaves one accessible article", () => {
    const view=render(<MeetingCalendar entries={records} book={book}/>);
    click(1);click(1);click(0);
    expect(screen.getAllByRole("article")).toHaveLength(1);
    expect(document.querySelector("[data-turn]")).toBeTruthy();
    act(()=>{reduced=true;for(const listener of [...listeners])listener();});
    expect(front()).toBe("06");
    expect(document.querySelectorAll("[data-peeling],[data-beneath],[data-turn]")).toHaveLength(0);
    view.unmount();expect(listeners.size).toBe(0);
  });
  it("keeps an early choice on first verification, resets it on a real mapping change", () => {
    reduced=true;
    const view=render(<MeetingCalendar entries={records} book={{...book,verifyingPerson:true}}/>);
    click(1);
    view.rerender(<MeetingCalendar entries={records} book={book}/>);
    expect(front()).toBe("13");
    view.rerender(<MeetingCalendar entries={records} book={{...book,personKey:"new"}}/>);
    expect(front()).toBe("20");
  });
  it.each([.25,.44,.5,.75])("reverses from %s with a shared edge and no missing index", fraction => {
    let frame!: FrameRequestCallback;
    vi.spyOn(performance,"now").mockReturnValue(0);
    vi.stubGlobal("requestAnimationFrame",(cb:FrameRequestCallback)=>{frame=cb;return 1;});
    vi.stubGlobal("cancelAnimationFrame",vi.fn());
    render(<MeetingCalendar entries={records} book={book}/>);
    const tabs = screen.getAllByRole("button");
    const style = tabs[1].style;
    const pose = () => [style.getPropertyValue("--cut"),style.getPropertyValue("--sink"),
      style.getPropertyValue("--land"),document.querySelector('[data-curve="flap"]')?.getAttribute("d")];
    click(1);
    act(()=>frame(448*fraction));
    const mid=pose();
    expect(mid[0]).toMatch(/%$/);
    if (fraction===.44) {
      expect(parseFloat(mid[0]!)).toBeGreaterThan(30);
      expect(parseFloat(mid[0]!)).toBeLessThan(50);
      expect(parseFloat(mid[1]!)).toBeGreaterThan(0);
      expect(parseFloat(mid[2]!)).toBeLessThan(0);
    }
    expect(tabs[1].querySelectorAll(":scope > svg")).toHaveLength(1);
    expect(tabs[1].textContent).toContain("见面 13");
    expect(tabs[1].textContent).toContain("见面 20");
    expect(tabs[0].getAttribute("style")).toBeNull();
    click(1);
    expect(pose()).toEqual(mid);
    act(()=>frame(448*fraction+376*(fraction-.12)));
    expect(pose()[0]).toBe("0%");
    act(()=>frame((448+376)*fraction+1));
    expect(front()).toBe("20");
    expect(style.getPropertyValue("--cut")).toBe("");
    expect(document.querySelector("[data-turn]")).toBeNull();
  });
  it("uses the same fold and inscriptions when the last page covers the first", () => {
    let frame!: FrameRequestCallback;
    vi.spyOn(performance,"now").mockReturnValue(0);
    vi.stubGlobal("requestAnimationFrame",(cb:FrameRequestCallback)=>{frame=cb;return 1;});
    vi.stubGlobal("cancelAnimationFrame",vi.fn());
    render(<MeetingCalendar entries={records} book={book}/>);
    const tab=screen.getAllByRole("button")[0];
    const sample=()=>[tab.textContent,tab.style.getPropertyValue("--cut"),
      document.querySelector('[data-curve="face"]')?.getAttribute("d")];
    click(0);
    act(()=>frame(.45*448));
    const a=sample();
    act(()=>frame(449));
    expect(front()).toBe("06");
    click(0);
    act(()=>frame(.55*376));
    expect(sample()).toEqual(a);
    act(()=>frame(377));
    expect(front()).toBe("20");
  });
  it.each(["2025-12-31","2026-01-01","2026-02-28","2026-12-06","2026-12-13","2026-12-20"])("keeps chronological date markup for %s", date=>{
    const [year,month,day]=date.split("-").map(Number);
    render(<MeetingCalendar entries={[{...records[1],date:"2024-09-03"},{...records[2],date}]} book={book}/>);
    const time=document.querySelector("article time")!;
    expect(time).toHaveAttribute("datetime", date);
    expect(time.children[0].textContent).toBe(year + " 年 " + month + " 月");
    expect(time.children[1].firstChild?.textContent).toBe(day + " 日");
    expect(time.children[2].textContent).toMatch(/^星期/);
  });
  it("brings a failed entry to the front with a single retry and a separate detail action",()=>{
    const retry=vi.fn();
    reduced=true;
    render(<MeetingCalendar entries={[{...records[0],failed:true},records[1]]} book={{...book,onRetryHistory:retry}}/>);
    expect(screen.getByRole("button")).toHaveAccessibleName(/暂未加载/);
    click(0);
    expect(screen.getByRole("alert")).toHaveTextContent("这次见面的内容暂时没能加载。");
    const button=screen.getByRole("button",{name:"重新读取"});
    expect(button).toHaveFocus();
    fireEvent.click(button);
    expect(retry).toHaveBeenCalledOnce();
    expect(front()).toBe("06");
    expect(screen.getByRole("link")).toHaveFocus();
  });
  it("never returns another account or mapping's reading point", () => {
    rememberCalendar({scopeKey:"local",personKey:"current",previous:1,order:["06","20","13"],y:75});
    expect(readCalendar("local","current")?.order[2]).toBe("13");
    expect(readCalendar("local","other")).toBeNull();
    keepBookHomeReadingFor("other");
    expect(readCalendar("local","current")).toBeNull();
  });
});
