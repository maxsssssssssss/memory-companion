import { describe, expect, it } from "vitest";
import { durationOf, pairOf, peoplePage, travel } from "./person-passage-model";

const person = "p-one";
const entries = [{id:person},{id:"p-two"}];
const page = (path:string, sole?:string) => peoplePage(new URL("http://localhost/date-companion/a/people"+path),sole);
const deck = page("?section=directory");
const home = page("/p-one");
const archive = page("/p-one?section=archive");

describe("person paper navigation", () => {
  it("uses the actual single-person landing page while keeping explicit directory links", () => {
    expect(page("",person)).toEqual(home);
    expect(page("?section=directory",person)).toEqual(deck);
    expect(page("")).toEqual(deck);
    expect(pairOf(archive,page("",person),entries)?.path).toBe("insert");
  });
  it("rejects other identities, missing cards, overlays and management routes", () => {
    expect(pairOf(home,page("/p-two?section=archive"),entries)).toBeUndefined();
    expect(pairOf(deck,home,entries.slice(1))).toBeUndefined();
    for (const path of ["?section=manage","/p-one?section=records","/p-one?personSource=abc",
      "/p-one?personFull=abc","/p-one?resumeMeeting=m","#trust-controls","/%ef"]) {
      expect(page(path)).toBeUndefined();
    }
  });
  for (const [a,b,ms] of [[deck,home,[420,320,310,245]],[home,archive,[390,305,290,235]],
    [deck,archive,[315,250,230,185]]] as const) {
    it("stays on the same physical timeline for "+ms[0]+"ms", () => {
      const forward = pairOf(a,b,entries)!;
      const reverse = pairOf(b,a,entries)!;
      expect([false,true].flatMap(compact => [durationOf(forward,compact),durationOf(reverse,compact)])).toEqual(ms);
      expect(reverse).toEqual({...forward,forward:false});
      for (const start of [.2,.5,.8]) {
        expect(travel(start,false,0,ms[1])).toBe(start);
        expect(travel(start,false,start*ms[1],ms[1])).toBeCloseTo(0);
        expect(travel(start,true,(1-start)*ms[0],ms[0])).toBeCloseTo(1);
      }
    });
  }
});
