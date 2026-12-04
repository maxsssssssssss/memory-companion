"use client";

import Link from "next/link";
import {
  type MouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState
} from "react";

import {
  DailyReflectionAiReviewApiError,
  type DailyReflectionAiReviewOperationView,
  type DailyReflectionAiReviewScope
} from "@/lib/client/daily-reflection-ai-review-api";
import type { DailyReflectionReturnEvidence } from "@/lib/domain/daily-reflection-return";

import { CardIcon, CardTitleText } from "./cards-a/card-look";
import styles from "./daily-reflection-return.module.css";
import { reflectionSessionPath } from "./reflection-product";
import { useReflectionAiReview } from "./reflection-ai-review-provider";
import type { ReturnAiLookup } from "./return-reading-handoff";

const REVIEW_POLL_INTERVAL_MS = 2_500;
const PENDING_STATUSES = new Set(["queued", "processing", "validating"]);
const timeInShanghai = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric", month: "long", day: "numeric",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Shanghai"
});
const STATUS_COPY = {
  queued: "AI 深度回看正在等待整理",
  processing: "AI 正在综合这段时间的线索",
  validating: "AI 正在核对来源"
} as const;

type Review = DailyReflectionAiReviewOperationView;
type Mode = "on" | "shadow" | "off";
type Lookup = ReturnAiLookup;
type LookupIssue = "read_failure" | "unconfirmed" | "changed";
type DailyReflectionAiReviewProps = Readonly<{
  hasRuleContent: boolean;
  quickViewOpen: boolean;
  referenceDate: string;
  rules: ReactNode;
  scope: DailyReflectionAiReviewScope;
  allowAutomaticEnsure?: boolean;
  resumedLookup?: Lookup;
  onLookup?(value: Lookup): void;
  ensuredKeys?: Set<string>;
  onEnsureAttempt?(key: string): void;
  onEnsureVerified?(key: string): void;
  openSections?: Readonly<Record<string, boolean>>;
  onOpenSection?(id: string, open: boolean): void;
  sourceLink?(evidence: DailyReflectionReturnEvidence): string;
  onSourceOpen?(id: string, event: MouseEvent<HTMLAnchorElement>): void;
}>;

function formatTimestamp(seconds: number) {
  const rounded = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(rounded / 3_600);
  const minutes = Math.floor((rounded % 3_600) / 60);
  const remaining = rounded % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remaining).padStart(2, "0")}`
    : `${minutes}:${String(remaining).padStart(2, "0")}`;
}

function sourceContext({ sourceOrigin, recordingDate }: DailyReflectionReturnEvidence) {
  return sourceOrigin === "user_reflection" ? recordingDate + " 的个人复盘" : recordingDate + " 的交流";
}

function defaultSourceLink(evidence: DailyReflectionReturnEvidence) {
  return reflectionSessionPath(evidence.reflectionId) + "?segment=" + encodeURIComponent(evidence.sourceSegmentId);
}

function Disclosure({ id, label, open, onToggle, children, inactive = false }: Readonly<{
  id: string; label: string; open: boolean; onToggle(open: boolean): void; children: ReactNode; inactive?: boolean;
}>) {
  const panelId = useId();
  const [animate, setAnimate] = useState(false);
  const expanded = inactive || open;
  return (
    <div className={inactive ? undefined : styles.sources} data-open={expanded} data-animate={!inactive && animate}>
      {!inactive && <button aria-controls={panelId} aria-expanded={open}
        data-return-focus={id}
        className={styles.sourceTrigger} type="button"
        onClick={(event) => {
          setAnimate(event.detail > 0);
          onToggle(!open);
        }}
      >
        {label}<CardIcon name="chevron" />
      </button>}
      <div className={inactive ? undefined : styles.sourceRows} id={panelId} inert={!expanded} aria-hidden={!expanded}>
        <div className={inactive ? undefined : styles.sourceClip}>{children}</div>
      </div>
    </div>
  );
}

function AiReviewReady({ review, isOpen, toggle, sourceLink, onSourceOpen }: Readonly<{
  review: Review;
  isOpen(id: string): boolean;
  toggle(id: string, open: boolean): void;
  sourceLink: NonNullable<DailyReflectionAiReviewProps["sourceLink"]>;
  onSourceOpen?: DailyReflectionAiReviewProps["onSourceOpen"];
}>) {
  const heading = useId();
  if (!review.content) return null;
  return (
    <section aria-labelledby={heading} className={styles.chapter} data-return-ai-ready={review.reviewId}>
      <header className={styles.aiHeader}>
        <h3 className={styles.chapterHeading} id={heading}>AI 深度回看</h3>
        {review.completedAt && <time dateTime={review.completedAt}>
          生成于 {timeInShanghai.format(new Date(review.completedAt))}
        </time>}
      </header>
      <p className={styles.entryMeta}>AI 综合理解 · 依据已核对的来源</p>
      <ol className={styles.aiObservations}>
        {review.content.observations.map((observation, index) => {
          const id = "ai:" + review.reviewId + ":" + index;
          return (
            <li className={styles.aiObservation} key={id}>
              <p className={styles.entryBody}>{observation.modelInterpretation.text}</p>
              {observation.followUpQuestion && <div className={styles.aiQuestion}>
                <span>AI 建议继续想</span>
                <p>{observation.followUpQuestion.text}</p>
              </div>}
              <Disclosure id={id} label={observation.canonicalSources.length + " 条已核对来源"}
                open={isOpen(id)} onToggle={(open) => toggle(id, open)}
              >
                <div className={styles.sourceList}>
                  {observation.canonicalSources.map((source) => (
                    <section aria-label={source.title} className={styles.sourceItem} key={source.sourceId}>
                      <h4 aria-label={source.title} className={styles.entryTitle}><CardTitleText title={source.title} /></h4>
                      <p className={styles.sourceMeta}>回看依据 · {source.recordingDates.join("、")}</p>
                      <p className={styles.entryBody}>{source.content}</p>
                      <ol className={styles.sourceList}>
                        {source.evidence.map((evidence) => {
                          const sourceKey = id + ":" + source.sourceId + ":" + evidence.sourceSegmentId;
                          return (
                            <li className={styles.sourceItem} key={sourceKey}>
                              <div className={styles.sourceMeta}>
                                <span>{sourceContext(evidence)}</span>
                                <span>{formatTimestamp(evidence.startSeconds)}</span>
                              </div>
                              <blockquote className={styles.sourceQuote}>{evidence.snippet}</blockquote>
                              <Link className={styles.sourceLink} data-return-focus={sourceKey}
                                href={sourceLink(evidence)} onClick={(event) => onSourceOpen?.(sourceKey, event)}
                              >
                                查看原话<CardIcon name="arrow" />
                              </Link>
                            </li>
                          );
                        })}
                      </ol>
                    </section>
                  ))}
                </div>
              </Disclosure>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export function DailyReflectionAiReview({
  hasRuleContent, quickViewOpen, referenceDate, rules, scope,
  allowAutomaticEnsure = true, ensuredKeys: providedEnsuredKeys, onEnsureAttempt, onEnsureVerified, openSections, onOpenSection,
  sourceLink = defaultSourceLink, onSourceOpen, resumedLookup, onLookup
}: DailyReflectionAiReviewProps) {
  const { api, markSeen, reviewUpdated } = useReflectionAiReview();
  const key = scope + ":" + referenceDate;
  const [lookup, setLookup] = useState<Lookup | null>(() => resumedLookup?.key === key ? resumedLookup : null);
  const [verifiedHere, setVerifiedHere] = useState(false);
  const [issue, setIssue] = useState<{ key: string; type: LookupIssue } | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [defaultRulesOpen, setDefaultRulesOpen] = useState(false);
  const [localOpenSections, setLocalOpenSections] = useState<Record<string, boolean>>({});
  const generation = useRef(0);
  const activeRequest = useRef<AbortController | null>(null);
  const pollTimer = useRef<number | null>(null);
  const ensuredHere = useRef(new Set<string>());
  const localUnverifiedKeys = useRef(new Set<string>());
  const unverifiedKeys = providedEnsuredKeys ?? localUnverifiedKeys.current;
  const seenReviewIds = useRef(new Set<string>());
  const rulesWrapper = useRef<HTMLDivElement | null>(null);
  const region = useRef<HTMLDivElement | null>(null);
  const verifyTrigger = useRef<HTMLButtonElement | null>(null);
  const anchorTop = useRef<number | null>(null);
  const previouslyReady = useRef(false);
  const quickViewOpenRef = useRef(quickViewOpen);
  const onEnsureAttemptRef = useRef(onEnsureAttempt);
  const onEnsureVerifiedRef = useRef(onEnsureVerified);
  const onLookupRef = useRef(onLookup);
  onLookupRef.current = onLookup;
  const current = lookup?.key === key ? lookup : undefined;
  const review = current?.review ?? null;
  const exposureMode = current?.mode;
  const currentIssue = issue?.key === key ? issue.type : undefined;
  quickViewOpenRef.current = quickViewOpen;
  onEnsureAttemptRef.current = onEnsureAttempt;
  onEnsureVerifiedRef.current = onEnsureVerified;

  const clearPoll = useCallback(() => {
    if (pollTimer.current !== null) window.clearTimeout(pollTimer.current);
    pollTimer.current = null;
  }, []);

  const commitReview = useCallback((next: Review | null, mode: Mode) => {
    const ready = mode === "on" && next?.status === "ready" && Boolean(next.content);
    if (ready && !previouslyReady.current) {
      const rulesTop = rulesWrapper.current?.getBoundingClientRect().top ?? 0;
      const readerIsInsideRules = rulesTop < -96;
      anchorTop.current = readerIsInsideRules ? rulesTop : null;
      setDefaultRulesOpen(quickViewOpenRef.current || readerIsInsideRules);
    }
    previouslyReady.current = ready;
    const result = { key, mode, review: next };
    setLookup(result);
    setVerifiedHere(true);
    onLookupRef.current?.(result);
  }, [key]);

  const load = useCallback(async (
    requestGeneration: number, permitEnsure: boolean, manual = false
  ) => {
    clearPoll();
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    if (manual) setRetrying(true);
    let shouldPoll = hasRuleContent;
    let submitting = false;
    const isCurrent = () => !controller.signal.aborted && requestGeneration === generation.current;
    const matchesRange = (candidate: Review) => candidate.scope === scope && candidate.endDate === referenceDate;
    function verifyAttempt() {
      if (unverifiedKeys.delete(key)) onEnsureVerifiedRef.current?.(key);
    }
    try {
      const found = await api.get({ scope, referenceDate }, controller.signal);
      if (!isCurrent()) return;
      if (found.scope !== scope || found.referenceDate !== referenceDate || (found.review && !matchesRange(found.review))) {
        setIssue({ key, type: "read_failure" });
        return;
      }
      let next = found.review;
      commitReview(next, found.exposureMode);
      if (next && next.status !== "stale") verifyAttempt();
      setIssue((previous) => previous?.key === key && !next && previous.type === "unconfirmed" ? previous : null);
      if (
        permitEnsure && allowAutomaticEnsure && hasRuleContent &&
        (!next || next.status === "stale") && !ensuredHere.current.has(key) && !unverifiedKeys.has(key)
      ) {
        ensuredHere.current.add(key);
        unverifiedKeys.add(key);
        submitting = true;
        onEnsureAttemptRef.current?.(key);
        next = await api.ensure({ scope, referenceDate }, controller.signal);
        if (!isCurrent()) return;
        if (!matchesRange(next)) {
          setIssue({ key, type: "unconfirmed" });
          return;
        }
        commitReview(next, found.exposureMode);
        if (next.status !== "stale") verifyAttempt();
        reviewUpdated();
      }
      shouldPoll = hasRuleContent && (unverifiedKeys.has(key) || (next !== null && PENDING_STATUSES.has(next.status)));
      if (!submitting && (next?.status === "ready" || next?.status === "failed")) reviewUpdated();
    } catch (error) {
      if (!isCurrent() || (error instanceof DOMException && error.name === "AbortError")) return;
      if (error instanceof DailyReflectionAiReviewApiError && (error.status === 404 || error.status === 410)) {
        verifyAttempt();
        commitReview(null, "off");
        setIssue(null);
        shouldPoll = false;
      } else if (error instanceof DailyReflectionAiReviewApiError && (error.status === 401 || error.status === 403)) {
        commitReview(null, "on");
        setIssue({ key, type: "read_failure" });
        shouldPoll = false;
      } else if (submitting) {
        const changed = error instanceof DailyReflectionAiReviewApiError && error.status === 409;
        if (changed) verifyAttempt();
        setIssue({ key, type: changed ? "changed" : "unconfirmed" });
      } else setIssue({ key, type: "read_failure" });
    } finally {
      if (activeRequest.current === controller) {
        activeRequest.current = null;
        if (isCurrent()) setRetrying(false);
        if (shouldPoll && isCurrent() && document.visibilityState !== "hidden") {
          pollTimer.current = window.setTimeout(() => void load(requestGeneration, permitEnsure), REVIEW_POLL_INTERVAL_MS);
        }
      }
    }
  }, [allowAutomaticEnsure, api, clearPoll, commitReview, hasRuleContent, key, referenceDate, reviewUpdated, scope, unverifiedKeys]);

  useEffect(() => {
    generation.current += 1;
    const requestGeneration = generation.current;
    previouslyReady.current = false;
    anchorTop.current = null;
    setRetrying(false);
    setDefaultRulesOpen(false);
    setLocalOpenSections({});
    if (document.visibilityState !== "hidden") void load(requestGeneration, true);
    return () => {
      generation.current += 1;
      clearPoll();
      activeRequest.current?.abort();
      activeRequest.current = null;
    };
  }, [clearPoll, key, load]);

  useEffect(() => {
    const resume = () => {
      if (document.visibilityState === "hidden") {
        clearPoll();
        activeRequest.current?.abort();
        return;
      }
      if (exposureMode !== "off") {
        // Recheck the saved result against its sources on return to the tab.
        void load(generation.current, exposureMode === undefined && !currentIssue);
      }
    };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("focus", resume);
    return () => {
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("focus", resume);
    };
  }, [clearPoll, currentIssue, exposureMode, load]);

  const ready = hasRuleContent && exposureMode === "on" && review?.status === "ready" && Boolean(review.content);
  useLayoutEffect(() => {
    if (anchorTop.current === null || !rulesWrapper.current || !ready) return;
    const previousTop = anchorTop.current;
    anchorTop.current = null;
    const delta = rulesWrapper.current.getBoundingClientRect().top - previousTop;
    if (Math.abs(delta) > 1) window.scrollBy({ behavior: "auto", top: delta });
  }, [ready]);

  useLayoutEffect(() => {
    if (retrying || !verifyTrigger.current) return;
    const trigger = verifyTrigger.current;
    verifyTrigger.current = null;
    if (!trigger.isConnected && document.activeElement === document.body) region.current?.focus({ preventScroll: true });
  }, [currentIssue, retrying, review?.status]);

  useEffect(() => {
    if (!verifiedHere || !ready || !review || review.seenAt !== null || seenReviewIds.current.has(review.reviewId)
      || document.visibilityState !== "visible") return;
    seenReviewIds.current.add(review.reviewId);
    void markSeen(review.reviewId);
  }, [markSeen, ready, review, verifiedHere]);

  const status = !hasRuleContent || exposureMode === "off" || exposureMode === "shadow" ? null
    : currentIssue === "unconfirmed" ? "未收到生成回执，正在核对"
    : currentIssue === "changed" ? "回看来源发生变化，正在核对"
    : currentIssue === "read_failure" ? "暂时没有读到最新回看"
    : review?.status && PENDING_STATUSES.has(review.status) ? STATUS_COPY[review.status as keyof typeof STATUS_COPY]
    : review?.status === "failed" ? "这次 AI 深度回看暂时没有生成"
    : review?.status === "stale" ? "这份深度回看的来源已变化"
    : exposureMode === "on" && !review ? "还没有 AI 深度回看"
    : null;

  function isOpen(id: string) {
    return openSections?.[id] ?? localOpenSections[id] ?? (id === "rules" && defaultRulesOpen);
  }

  function toggle(id: string, open: boolean) {
    setLocalOpenSections((previous) => ({ ...previous, [id]: open }));
    onOpenSection?.(id, open);
  }

  return (
    <div className={styles.aiReview} ref={region} tabIndex={-1}
      data-return-ai-phase={ready ? "ready" : retrying ? "checking" : review?.status ?? exposureMode ?? "reading"}>
      {status && <div className={styles.aiStatus}>
        <div role="status">
          <strong>{status}</strong>
          <p>{currentIssue && ready ? "保留上次可读的结果。快速回看仍然可用。"
            : "快速回看可直接阅读。"}</p>
        </div>
        {(currentIssue || review?.status === "stale") && <button className={styles.textAction}
          aria-disabled={retrying || undefined} type="button" onClick={(event) => {
            if (!retrying) {
              verifyTrigger.current = event.currentTarget;
              void load(generation.current, false, true);
            }
          }}
        >
          {retrying ? "正在核对…" : "重新核对"}
        </button>}
      </div>}
      {ready && review && <AiReviewReady review={review} isOpen={isOpen} toggle={toggle}
        sourceLink={sourceLink} onSourceOpen={onSourceOpen} />}
      <div className={styles.aiRules} ref={rulesWrapper}>
        <Disclosure id="rules" label="查看快速回看" inactive={!ready} open={isOpen("rules")}
          onToggle={(open) => toggle("rules", open)}
        >
          {rules}
        </Disclosure>
      </div>
    </div>
  );
}
