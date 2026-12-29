import type { RecapItemVM, SourceRefVM, TranscriptLineVM } from "@/lib/domain/date-companion";
import type { BookItem } from "./book-recap";

export type Chapter = RecapItemVM["kind"];
type Group = {kind:Chapter; title:string};
export type Section = Group & {rows:BookItem[]};

export function chaptersFor(groups:readonly Group[], entries:BookItem[]): Section[] {
  return groups.map(group => ({...group, rows:entries.filter(e => e.item.kind === group.kind)}))
    .filter(section => section.rows.length);
}

// Persisted titles are often just the group label. Keep the original paragraphs
// intact, including a one-line summary and a multi-sentence single paragraph.
export function paragraphs(entry:BookItem) {
  const text = entry.text.trim();
  const explicit = entry.item.title.trim();
  if (entry.pendingIdentity || (entry.title === explicit && !text.startsWith(explicit))) {
    return {heading:entry.title, body:text};
  }
  const [first,...rest] = text.split(/\r?\n/);
  return {heading:first,body:rest.join("\n").trim()};
}

export function stamp(source:{startSeconds:number;timeKnown?:boolean}) {
  if (source.timeKnown === false || !Number.isFinite(source.startSeconds) || source.startSeconds < 0) return "";
  const t = Math.floor(source.startSeconds);
  const pad = (n:number) => String(n).padStart(2,"0");
  return (t >= 3600 ? String(Math.floor(t/3600)) + ":" : "") + pad(Math.floor(t/60)%60) + ":" + pad(t%60);
}

export function indexLines(lines:readonly TranscriptLineVM[]) {
  const byId = new Map<string,TranscriptLineVM|null>();
  for (const line of lines) byId.set(line.id,byId.has(line.id) ? null : line);
  return byId;
}

export function resolveNote(source:SourceRefVM, byId:ReturnType<typeof indexLines>) {
  const direct = source.presentation === "direct_quote" && !!source.quote.trim();
  const basis = source.segmentIds.map(id => byId.get(id));
  const verified = !!basis.length && basis.every(line => line && line.uploadId === source.uploadId)
    && (!direct || (
      basis.map(line => line!.text).join(" ").trim() === source.quote.trim()
      && basis.every(line => !source.speakerId || source.speakerId === line!.speakerId)
      && (source.timeKnown === false || (
        source.startSeconds === basis[0]!.startSeconds && source.endSeconds === basis[basis.length - 1]!.endSeconds
      ))
    ));
  return {
    direct, links:verified ? source.segmentIds : [],
    changed:direct && !verified && basis.some(line => line !== undefined)
  };
}

export type Match = {kind:Chapter; id:string; part:"chapter"|"heading"|"body"|"source"; source?:string; offset:number; length:number};

export function findInRecap(sections:Section[], term:string) {
  const query = term.trim();
  const hits:Match[] = [];
  if (!query) return hits;
  const needle = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),"giu");
  for (const section of sections) {
    function scan(text:string,id:string,part:Match["part"],source?:string) {
      for (const match of text.matchAll(needle)) {
        hits.push({kind:section.kind,id,part,source,offset:match.index!,length:match[0].length});
      }
    }
    scan(section.title,section.rows[0].item.id,"chapter");
    for (const entry of section.rows) {
      const {heading,body} = paragraphs(entry);
      scan(heading,entry.item.id,"heading");
      scan(body,entry.item.id,"body");
      for (const source of entry.item.sources) scan(source.quote,entry.item.id,"source",source.id);
    }
  }
  return hits;
}

export type ReadingPoint = {
  id:string;
  before?:string;
  after?:string;
  source?:string;
  offset:number;
  focus?:string;
};
export type Position = {
  chapter:Chapter;
  points:Partial<Record<Chapter,ReadingPoint>>;
  open:Set<string>;
};

export function nearestRow(rows:BookItem[], point:ReadingPoint) {
  for (const id of [point.id,point.after,point.before]) {
    const found = rows.find(row => row.item.id === id);
    if (found) return found;
  }
  return rows[0];
}

export function nextSection(sections:Section[], wanted:Chapter, groups:readonly {kind:Chapter}[]) {
  const index = groups.findIndex(group => group.kind === wanted);
  return sections.find(s => groups.findIndex(group => group.kind === s.kind) >= index) || sections[0];
}

// Only opaque IDs and relative geometry survive an in-app visit. One active
// account / relationship / session generation at a time. No queries or text.
let currentScope:string | undefined;
const places = new Map<string,Position>();
export function retainRecapScope(scope?:string) {
  if (!scope || currentScope !== scope) places.clear();
  currentScope = scope;
}
export function readPosition(scope:string|undefined, record:string) {
  return scope && scope === currentScope ? places.get(record) : undefined;
}
export function savePosition(scope:string|undefined, record:string, value:Position | null) {
  if (!scope || currentScope !== scope) return;
  places.delete(record);
  if (value) places.set(record,value);
  if (places.size > 8) places.delete(places.keys().next().value!);
}
