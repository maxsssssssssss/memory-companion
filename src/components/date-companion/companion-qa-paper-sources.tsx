import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { DayPayload } from "@/lib/domain/day-payload";
import type { SourceRefVM } from "@/lib/domain/date-companion";
import type { QuestionAnswer, TranscriptSegment } from "@/lib/domain/types";
import { dateCompanionParticipantKey, type DateCompanionSpeakerReadingSource } from "@/lib/domain/date-companion-speaker";
import { recordingQaPaperSources, resolveQaPaperCitation } from "@/lib/client/date-companion-qa-evidence";
import type { DcInteractionRead } from "@/lib/domain/date-companion-stage2";
import { formatTimestamp } from "./companion-transcript";

export type PaperCitation = NonNullable<QuestionAnswer["citations"]>[number];
export type PaperEvidence = ReturnType<typeof resolveQaPaperCitation>;
export type QaSourceSpeakerLabel = (source: DateCompanionSpeakerReadingSource) => string | undefined;
const evidenceNames = { quote: "保存的原话", "self-report": "保存的自述", derived: "材料概括", unavailable: "依据暂不可核验" };

export function useRecordingQaCatalog(open: boolean, uploadId?: string, revision?: object, review?: DcInteractionRead,
  sourceDay?: (id: string) => DayPayload | null, exited = false) {
  const [read, setRead] = useState<{uploadId: string; revision?: object; review?: DcInteractionRead; sources: SourceRefVM[]}>();
  useLayoutEffect(() => { if (exited) setRead(undefined); }, [exited]);
  useEffect(() => {
    if (!open || !uploadId || !sourceDay) return;
    let current = true;
    const publish = (sources: SourceRefVM[]) => { if (current) setRead({uploadId, revision, review, sources}); };
    const day = sourceDay(uploadId);
    if (day) void recordingQaPaperSources(day, review).then(publish, () => publish([]));
    else publish([]);
    return () => { current = false; };
  }, [open, uploadId, revision, review, sourceDay]);
  return read?.uploadId === uploadId && read?.revision === revision && read?.review === review ? read?.sources : undefined;
}

function recordingTime(seconds: number | undefined) {
  return typeof seconds === "number" && Number.isFinite(seconds) && seconds >= 0 ? formatTimestamp(seconds) : undefined;
}

function lineSpeaker(line: TranscriptSegment, confirmedLabel: QaSourceSpeakerLabel) {
  const speakerId = dateCompanionParticipantKey(line);
  if (!speakerId) return "说话人未识别";
  const label = confirmedLabel({
    uploadId: line.uploadId, speakerId, segmentIds: [line.id],
    quote: line.text, startSeconds: line.startSeconds, endSeconds: line.endSeconds
  });
  if (label) return label;
  const raw = line.speaker?.trim();
  // Keep an existing diarization marker. Free-form names and local aliases
  // cannot establish who spoke in this recording.
  if (raw && /^(?:(?:speaker|spk|voice|说话人|发言人)[\s_-]*[a-z\d_-]+|[a-z]|\d+)$/iu.test(raw)) {
    return `${raw}（身份待核对）`;
  }
  return "说话人待核对";
}

function sourceMetadata(source: SourceRefVM | undefined, kind: PaperEvidence["kind"], confirmedLabel: QaSourceSpeakerLabel) {
  if (!source) return "";
  return [kind === "quote" ? confirmedLabel(source) : undefined, source.recordingDate?.replaceAll("-", "."),
    source.timeKnown === true ? recordingTime(source.startSeconds) : undefined].filter(Boolean).join(" · ");
}

// A citation number is only a display order. Re-resolve the binding after
// a catalog refresh instead of opening whichever row now occupies that slot.
export function citationKey(citation: PaperCitation) {
  return JSON.stringify([citation.id, citation.sourceSegmentIds]);
}
export function sourceKey(source: SourceRefVM) {
  return JSON.stringify([source.uploadId, source.id, source.segmentIds]);
}

function referenceDate(date?: string) {
  if (!date) return undefined;
  return (date.startsWith(new Date().getFullYear() + "-") ? date.slice(5) : date).replaceAll("-", ".");
}
function inQuotes(value: string) {
  return /^(?:“[\s\S]*”|「[\s\S]*」|"[\s\S]*")$/u.test(value) ? value : "“" + value + "”";
}

export function QaPaperCitations({ answer, sources, sourceSpeakerLabel, expanded, onExpand, onOpen, dense }: {
  answer: QuestionAnswer; sources: readonly SourceRefVM[]; expanded: boolean; dense: boolean;
  sourceSpeakerLabel: QaSourceSpeakerLabel;
  onExpand: () => void; onOpen: (key: string, button: HTMLButtonElement, keyboard: boolean) => void;
}) {
  const moreId = useId();
  const citations = answer.citations ?? [];
  const many = citations.length > 1;
  const numbered = dense && many;
  const [revealed, setRevealed] = useState(false);
  const more = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (expanded || !revealed) return;
    const transitions = more.current?.getAnimations?.() ?? [];
    if (!transitions.length) { setRevealed(false); return; }
    let active = true;
    void Promise.allSettled(transitions.map(item => item.finished)).then(() => {
      if (active) setRevealed(false);
    });
    return () => { active = false; };
  }, [expanded, revealed]);
  if (!citations.length) return null;
  const disclosure = many && <button type="button" className="qa-disclosure" aria-controls={moreId} aria-expanded={expanded}
    aria-label={expanded ? "收起更多依据" : `展开其余 ${citations.length - 1} 条依据`}
    onClick={() => { setRevealed(true); onExpand(); }}>
    {numbered ? citations.length + " 条依据" : expanded ? "收起依据" : "展开依据"}
    <span aria-hidden="true" className="qa-chevron"/>
  </button>;
  const item = (citation: PaperCitation, index: number) => {
    const evidence = resolveQaPaperCitation(citation, sources);
    const key = citationKey(citation);
    if (evidence.kind === "unavailable") return <div key={key} className="qa-source-unavailable">
      这条依据已无法核验。{index === 0 && !numbered && disclosure}
    </div>;
    const literal = evidence.kind === "quote";
    const source = evidence.sources.length === 1 ? evidence.sources[0] : undefined;
    const date = referenceDate(source?.recordingDate);
    const person = literal && source ? sourceSpeakerLabel(source) || "说话人待核对" : evidenceNames[evidence.kind];
    const at = source?.timeKnown ? recordingTime(source.startSeconds)?.replace(/^(\d):/u, "0$1:") : undefined;
    const quote = literal || evidence.kind === "self-report";
    const line = inQuotes(evidence.text);
    const id = moreId + "-" + index;
    const under = Array.from(person).length > 5 || Boolean(date && date.length > 5);
    return <div key={key} className="qa-evidence-item" data-under={under || undefined}
      data-short={line.length <= 46 || undefined}>
      {numbered && <i aria-hidden="true">{String(index + 1).padStart(2, "0")}</i>}
      {quote ? <blockquote id={id}>{!numbered && line.startsWith("“")
        ? <><span aria-hidden="true" className="qa-initial">“</span>{line.slice(1)}</> : line}</blockquote> : <p id={id}>{evidence.text}</p>}
      <span className="qa-trail">
        {index === 0 && !numbered && disclosure}
        <span className="qa-evidence-meta" id={id + "-meta"}>
          {date && <time>{date}</time>}<span>{person}</span>{at && <time>{at}</time>}
        </span>
      </span>
      <button type="button" className="qa-cite" aria-describedby={id + " " + id + "-meta"}
        aria-label={(literal ? "查看原话" : "查看依据") + "，第 " + (index + 1) + " 条"}
        onClick={e => onOpen(key, e.currentTarget, e.detail === 0)}>
        <svg aria-hidden="true" width="23" height="18" viewBox="0 0 24 18">
          <path d="M1 9H22M15 2L22 9L15 16" stroke="currentColor" fill="none" strokeWidth="1.6"/>
        </svg>
      </button>
    </div>;
  };
  return <section className="qa-evidence" aria-label="回答依据" data-numbered={numbered} data-single={!many}>
    {!numbered && <span className="qa-sr">{citations.length} 条依据</span>}
    {numbered && disclosure}
    {item(citations[0], 0)}
    {many && <div className="qa-more" id={moreId} ref={more} data-open={expanded} inert={!expanded} aria-hidden={!expanded}>
      <div>{(expanded || revealed) && citations.slice(1).map((citation, i) => item(citation, i + 1))}</div>
    </div>}
  </section>;
}

export function verifiedDay(source: SourceRefVM, read: (uploadId: string) => DayPayload | null) {
  if (!source.canOpenTranscript || source.sourceOrigin === "user_reflection" || source.segmentIds.length !== 1) return null;
  const day = read(source.uploadId);
  if (day?.upload.id !== source.uploadId ||
    (day.upload.recordingDate && source.recordingDate && day.upload.recordingDate !== source.recordingDate)) return null;
  const matches = day.segments.filter(line => line.uploadId === source.uploadId && line.id === source.segmentIds[0]);
  if (matches.length !== 1) return null;
  const segment = matches[0];
  const normalize = (text: string) => text.replace(/\s+/gu, " ").trim();
  if (normalize(segment.text) !== normalize(source.quote)
    || (source.speakerId && dateCompanionParticipantKey(segment) !== source.speakerId && segment.speaker !== source.speakerId)
    || (source.timeKnown && (segment.startSeconds !== source.startSeconds || segment.endSeconds !== source.endSeconds))) return null;
  return day;
}

export function QaReadingPaper({ evidence, day, fullSource, sourceDay, sourceSpeakerLabel, onFull, animated, headingId }: {
  evidence: PaperEvidence | null; sourceDay: (uploadId: string) => DayPayload | null;
  sourceSpeakerLabel: QaSourceSpeakerLabel;
  day: DayPayload | null; fullSource?: SourceRefVM; onFull: (index: number, button: HTMLButtonElement) => void;
  animated: boolean; headingId: string;
}) {
  if (!evidence || evidence.kind === "unavailable") return <section className="qa-reading-paper">
    <h3 id={headingId} tabIndex={-1}>这条依据已无法核验</h3></section>;
  const readingFull = fullSource && evidence.kind !== "self-report";
  return <article className="qa-reading-paper">
    {animated && <span className="qa-paper-edge" aria-hidden="true" data-arrive="true"/>}
    <h3 id={headingId} tabIndex={-1}>{readingFull ? "完整文字稿" : evidenceNames[evidence.kind]}</h3>
    {readingFull ? day ? <>
      <p className="qa-reading-kicker">{[day.upload.originalName, day.upload.recordingDate?.replaceAll("-", ".")].filter(Boolean).join(" · ")}</p>
      {day.segments.filter(line => line.uploadId === day.upload.id).map(line => <section key={line.id} className="qa-segment" tabIndex={-1}
        data-target={line.id === fullSource.segmentIds[0]}>
        <small>{[lineSpeaker(line, sourceSpeakerLabel), recordingTime(line.startSeconds)].filter(Boolean).join(" · ")}</small><p>{line.text}</p></section>)}
    </> : <p>这份全文目前不可用。</p> : <>
      {evidence.kind === "derived" ? <p>{evidence.text}</p> : <blockquote>{inQuotes(evidence.text)}</blockquote>}
      {evidence.sources.map((source, index) => <div className="qa-source-entry" key={source.uploadId + "/" + source.id}>
        {evidence.kind === "derived" && <blockquote>{source.quote}</blockquote>}
        <p className="qa-reading-kicker">{sourceMetadata(source, evidence.kind, sourceSpeakerLabel)}</p>
        {evidence.kind !== "self-report" && verifiedDay(source, sourceDay) ? <button type="button" className="qa-link"
          onClick={e => onFull(index, e.currentTarget)}>{evidence.sources.length > 1 ? `查看第 ${index + 1} 条依据的全文` : "查看完整文字稿"} →</button>
          : <p className="qa-source-unavailable">可在这里阅读已保存的片段，当前无法定位全文。</p>}
      </div>)}
    </>}
  </article>;
}
