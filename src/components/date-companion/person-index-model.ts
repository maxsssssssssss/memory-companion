import type { InteractionVM, SourceRefVM } from "@/lib/domain/date-companion";
import { bookMeetingTitle } from "./book-recap";
import { scrapbookReaderKey, type ScrapbookMaterial, type personScrapbookContent } from "./companion-person-scrapbook-model";

export type IndexContent = ReturnType<typeof personScrapbookContent>;
export type IndexRow = {
  key: string;
  kind: "meeting" | ScrapbookMaterial["kind"];
  date: string;
  id: string;
  text: string;
  summary?: string | null;
  meeting?: InteractionVM;
  material?: ScrapbookMaterial;
};

export const categories = {
  all: "全部", meeting: "见面", recent: "Ta 提到的", shared: "我们一起",
  promise: "约定", archive: "人物资料", suggestion: "续聊建议"
};
export const filterNames = {
  all: "全部", meeting: "历次见面", recent: "最近提到", shared: "共同经历",
  promise: "明确约定", archive: "人物档案", suggestion: "续聊建议"
};
export type Filter = keyof typeof categories;
export const dotted = (iso: string) => iso.slice(0, 10).replaceAll("-", ".");
const normalize = (value: string) => value.normalize("NFKC").trim().toLocaleLowerCase("zh-CN");

export function indexRows(data: IndexContent, query: string, searchIds: ReadonlySet<string>) {
  const needle = normalize(query);
  const entries: IndexRow[] = [
    ...data.meetings.map(meeting => ({
      kind: "meeting" as const, key: "meeting:" + meeting.relationshipInteractionId,
      id: meeting.relationshipInteractionId!, date: meeting.recordingDate, text: bookMeetingTitle(meeting),
      summary: meeting.savedExcerpt, meeting
    })),
    ...data.materials.map(material => ({
      kind: material.kind, key: material.kind + ":" + material.id, id: material.id,
      date: material.date, text: material.text, summary: material.archiveEntry?.title, material
    }))
  ];
  entries.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  const matched = entries.filter(row => !needle ||
    normalize([row.text, row.summary, row.date, dotted(row.date), filterNames[row.kind], categories[row.kind]].join(" ")).includes(needle) ||
    !!row.material && searchIds.has(row.material.promise?.originatingRecapItemId ?? row.id));
  return { entries, matched };
}

export type Binding = { id: string; uploadId: string; segmentId: string };
export type IndexSource = {
  binding: Binding;
  date: string;
  meeting?: InteractionVM;
  seconds?: number;
  direct: boolean;
};

// The archive projection has no recording offsets. Only borrow an offset
// from an already admitted, unambiguous match in this person's relationship.
export function indexSources(item: ScrapbookMaterial, data: IndexContent): IndexSource[] {
  const time = (source?: SourceRefVM) => source && source.timeKnown !== false &&
    Number.isFinite(source.startSeconds) && source.startSeconds >= 0 ? source.startSeconds : undefined;
  const meeting = (upload: string) => {
    const records = data.meetings.filter(m => m.sourceUploadId === upload);
    return data.isCurrent && records.length === 1 ? records[0] : undefined;
  };
  if (item.archiveEntry) {
    const admitted = data.isCurrent ? data.materials.flatMap(m => m.sources) : [];
    return (item.archiveSources ?? []).map(s => {
      const match = admitted.filter(r => r.uploadId === s.uploadId && r.segmentIds.length === 1 &&
        r.segmentIds[0] === s.sourceSegmentId && r.quote.normalize("NFKC").trim() === s.quote.normalize("NFKC").trim());
      return {
        binding: { id: s.id, uploadId: s.uploadId, segmentId: s.sourceSegmentId },
        date: s.date, meeting: meeting(s.uploadId),
        seconds: match.length && match.every(r => time(r) === time(match[0])) ? time(match[0]) : undefined,
        direct: item.archiveEntry!.sourceOrigin === "direct_conversation"
      };
    }).sort((a, b) => b.date.localeCompare(a.date));
  }
  return item.sources.flatMap(s => s.segmentIds.length === 1 ? [{
    binding: { id: s.id, uploadId: s.uploadId, segmentId: s.segmentIds[0] },
    date: s.recordingDate, meeting: meeting(s.uploadId), seconds: time(s),
    direct: s.presentation === "direct_quote" && (!s.sourceOrigin || s.sourceOrigin === "direct_conversation")
  }] : []);
}

// Existing links continue to open the whole insert. Only a targeted row
// narrows that same grant, and never substitutes a different fragment.
export function boundSourceKey(material: ScrapbookMaterial, source: Binding) {
  return JSON.stringify(["fragment", scrapbookReaderKey(material), source.id, source.uploadId, source.segmentId]);
}

export function indexReader(data: IndexContent, key: string) {
  const original = data.materials.find(m => scrapbookReaderKey(m) === key);
  if (original) return { material: original };
  if (!key.startsWith('["fragment",')) return;
  let pointer: unknown;
  try { pointer = JSON.parse(key); } catch { return; }
  if (!Array.isArray(pointer)) return;
  const material = data.materials.find(m => scrapbookReaderKey(m) === pointer[1]);
  if (!material) return;
  const source = indexSources(material, data).find(s => boundSourceKey(material, s.binding) === key);
  if (source) return { material, binding: source.binding };
}
