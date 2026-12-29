import { describe, it, expect } from "vitest";
import type { RecapItemVM, TranscriptLineVM } from "@/lib/domain/date-companion";
import type { BookItem } from "./book-recap";
import {
  chaptersFor, findInRecap, indexLines, nearestRow, nextSection, paragraphs,
  readPosition, resolveNote, retainRecapScope, savePosition, stamp, type Chapter
} from "./recap-index";

const groups = (["moment","mentioned","promise","continue"] as Chapter[]).map(kind=>({kind,title:kind}));
const make = (n:number,kind:Chapter="mentioned"):BookItem => {
  const text="相片 "+n+"\n正文。[12]的背面也写着[12]。";
  const item:RecapItemVM={
    id:String(n),kind,title:kind,proposedText:text,displayedText:text,disposition:"kept",
    sources:[{id:"source"+n,uploadId:"book",segmentIds:["line"+n],recordingDate:"2026-12-20",startSeconds:9438,
      endSeconds:9441,speakerId:"a",quote:"说起旧照片。",kind:"transcript",presentation:"direct_quote"}],
  };
  return {item,text,title:text.split("\n")[0],disposition:"kept",subjects:[],manuallyExcluded:false,pendingIdentity:false,exclusionReason:null};
};

describe("recap reading index",()=>{
  it("keeps chapter order, skips empty groups and never caps the final row",()=>{
    const rows=Array.from({length:113},(_,n)=>make(n+1));
    const sections=chaptersFor(groups,[make(115,"continue"),...rows]);
    expect(sections.map(s=>[s.kind,s.rows.length])).toEqual([["mentioned",113],["continue",1]]);
    expect(findInRecap(sections,"相片 113")).toEqual([{id:"113",kind:"mentioned",part:"heading",offset:0,length:6}]);
    expect(nextSection(sections,"promise",groups).kind).toBe("continue");
    expect(chaptersFor(groups,[])).toEqual([]);
  });
  it("uses the next available neighbor and not the former array index",()=>{
    const row={id:"12",before:"11",after:"13",offset:-20};
    expect(nearestRow([make(1),make(11),make(13)],row).item.id).toBe("13");
    expect(nearestRow([make(1),make(11)],row).item.id).toBe("11");
  });
  it("searches only the visible copy, individual occurrences and allowed sources",()=>{
    const first=make(1),hidden={...make(2),text:"需要核对",title:"待核对",pendingIdentity:true};
    const sections=chaptersFor(groups,[first,hidden]);
    expect(findInRecap(sections,"[12]").map(hit=>hit.offset)).toEqual([3,13]);
    expect(findInRecap(sections,"相片 2")).toHaveLength(0);
    expect(findInRecap(sections,"照片").map(hit=>hit.source)).toEqual(["source1","source2"]);
    expect(findInRecap(sections,"  ")).toHaveLength(0);
    expect(paragraphs({...first,text:"只有这一句。还有原段的下半句。"})).toEqual({heading:"只有这一句。还有原段的下半句。",body:""});
  });
  it("keeps source times absolute and withholds an unknown clock",()=>{
    expect([0,38,3599,3600,9438].map(startSeconds=>stamp({startSeconds}))).toEqual(["00:00","00:38","59:59","1:00:00","2:37:18"]);
    expect(stamp({startSeconds:0,timeKnown:false})).toBe("");
  });
  it("never relinks by text, changed time, duplicate segment or speaker",()=>{
    const source=make(1).item.sources[0];
    const line:TranscriptLineVM={id:"line1",text:source.quote,uploadId:"book",startSeconds:9438,endSeconds:9441,speakerId:"a"};
    expect(resolveNote(source,indexLines([line])).links).toEqual(["line1"]);
    for(const lines of [[line,line],[{...line,id:"line2"}],[{...line,uploadId:"other"}],[{...line,speakerId:"b"}],
      [{...line,startSeconds:9439}],[{...line,text:"另一句"}]]) {
      expect(resolveNote(source,indexLines(lines)).links).toEqual([]);
    }
  });
  it("drops reading state on scope replacement and rejects late cleanup",()=>{
    const position={chapter:"moment" as const,points:{},open:new Set(["one"])};
    retainRecapScope("a");
    savePosition("a","one",position);
    expect(readPosition("a","one")).toBe(position);
    expect(readPosition("a","two")).toBeUndefined();
    retainRecapScope("b");
    savePosition("a","one",position);
    expect(readPosition("b","one")).toBeUndefined();
    retainRecapScope("a");
    expect(readPosition("a","one")).toBeUndefined();
    retainRecapScope();
  });
});
