"use client";

import { useEffect, useMemo, useState } from "react";
import { ProductEvidence } from "@/components/product-system/product-primitives";
import type { DailyReflectionManualCandidateDraft, DailyReflectionSessionValue } from "@/lib/client/daily-reflection-session";
import type { DailyReflectionCandidateDecision, DailyReflectionCandidateView, DailyReflectionDetailResponse } from "@/lib/domain/daily-reflection-api";
import { ReflectionConfirmDialog } from "./reflection-confirm-dialog";
import styles from "./reflection-candidate-review.module.css";
import reading from "./reflection-reading-result.module.css";

const CANDIDATE_TYPE_LABELS: Record<DailyReflectionCandidateView["candidateType"], string> = {
  event: "发生的事",
  commitment: "约定与行动",
  question: "仍待回答的问题",
  preference: "表达的偏好",
  summary: "这段内容的整理"
};

const CANDIDATE_KIND_LABELS = {
  insight: "一个发现",
  open_question: "还想继续想的问题",
  decision: "一个决定",
  user_action: "接下来要做的事"
} as const;

function candidateLabel(candidate: DailyReflectionCandidateView) {
  return "contractVersion" in candidate
    ? CANDIDATE_KIND_LABELS[candidate.candidateKind]
    : CANDIDATE_TYPE_LABELS[candidate.candidateType];
}

function formatEvidenceTime(seconds: number | null | undefined) {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return null;
  const rounded = Math.max(0, Math.floor(seconds));
  return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, "0")}`;
}

function sortedCandidates(detail: DailyReflectionDetailResponse) {
  return [...detail.candidates]
    .sort((left, right) => left.ordinal - right.ordinal || left.id.localeCompare(right.id));
}

function candidateStatusLabel(status: DailyReflectionCandidateView["status"]) {
  if (status === "kept") return "已选择长期记住";
  if (status === "excluded") return "不保存";
  return "稍后再看";
}

function normalizedCandidateText(
  draftText: string,
  proposedText: string
): string | null {
  const trimmed = draftText.trim();
  return !trimmed || trimmed === proposedText ? null : trimmed;
}

type CandidateReviewCardProps = Readonly<{
  candidate: DailyReflectionCandidateView;
  busy: boolean;
  onDecision(decision: DailyReflectionCandidateDecision): Promise<void>;
  onDelete(candidateId: string): void;
  onSource(segmentId: string, trigger: HTMLElement): void;
}>;

function CandidateReviewCard({
  candidate,
  busy,
  onDecision,
  onDelete,
  onSource
}: CandidateReviewCardProps) {
  const [draftText, setDraftText] = useState(candidate.userText ?? candidate.proposedText);
  const [editing, setEditing] = useState(false);
  const [evidenceExpanded, setEvidenceExpanded] = useState(false);
  const label = candidateLabel(candidate);

  useEffect(() => {
    setDraftText(candidate.userText ?? candidate.proposedText);
    setEditing(false);
    setEvidenceExpanded(false);
  }, [candidate.id, candidate.proposedText, candidate.userText, candidate.version]);

  const decide = (status: DailyReflectionCandidateDecision["status"]) =>
    onDecision({
      candidateId: candidate.id,
      status,
      userText: editing ? normalizedCandidateText(draftText, candidate.proposedText) : candidate.userText,
      subjectPersonId: null,
      ...("contractVersion" in candidate ? { actionClaimed: candidate.actionClaimed } : {})
    });

  return (
    <li className={styles.candidateCard}>
      <div className={styles.meta}>
        <span className={reading["result-kind"]}>{label}</span>
        <span className={styles.status} data-retained={candidate.status === "kept"}>{candidateStatusLabel(candidate.status)}</span>
      </div>

      {editing ? (
        <div className={styles.editor}>
          <label className={styles.field}>
            <span>你想留下的文字</span>
            <textarea
              aria-label={`编辑${label}`}
              disabled={busy}
              maxLength={4_000}
              onChange={(event) => setDraftText(event.target.value)}
              rows={4}
              value={draftText}
            />
          </label>
          <div className={reading["result-source-meta"]}>
            <span>{draftText.trim().length}/4000</span>
            <button
              className={reading["result-link"]}
              disabled={busy || draftText === candidate.proposedText}
              onClick={() => setDraftText(candidate.proposedText)}
              type="button"
            >恢复最初整理</button>
          </div>
          <div className={reading["result-finish-actions"]}>
            <button
              className={reading["result-link"]}
              disabled={busy}
              onClick={() => {
                setDraftText(candidate.userText ?? candidate.proposedText);
                setEditing(false);
              }}
              type="button"
            >取消</button>
            <button
              className={reading["result-primary"]}
              disabled={busy || !draftText.trim()}
              onClick={() => void decide(candidate.status)}
              type="button"
            >保存编辑</button>
          </div>
        </div>
      ) : (
        <div className={styles.reading}>
          <h3>{label}</h3>
          <p>{candidate.userText ?? candidate.proposedText}</p>
        </div>
      )}

      {"contractVersion" in candidate && candidate.candidateKind === "user_action" ? (
        <label className={reading["result-claim"]}>
          <input
            checked={candidate.actionClaimed}
            disabled={busy || candidate.evidence.length === 0}
            onChange={(event) => void onDecision({
              candidateId: candidate.id,
              status: candidate.status,
              userText: normalizedCandidateText(draftText, candidate.proposedText),
              subjectPersonId: null,
              actionClaimed: event.target.checked
            })}
            type="checkbox"
          />
          <span>
            <b>这是我要做的</b>
            <small>{candidate.evidence.length > 0
              ? "由你明确认领后，才会作为行动保存。"
              : "没有可核对原话时，只能留在这次复盘。"}</small>
          </span>
        </label>
      ) : null}

      <div className={reading["result-source-meta"]}>
        <span>{candidate.sourceSegmentIds.length} 段原话</span>
        <button
          aria-expanded={evidenceExpanded}
          className={reading["result-link"]}
          onClick={() => setEvidenceExpanded((current) => !current)}
          type="button"
        >{evidenceExpanded ? "收起原话" : "展开全部原话"}</button>
      </div>
      {evidenceExpanded ? (
        candidate.evidence.length > 0 ? (
          <ol className={styles.evidenceList}>
            {candidate.evidence.map((evidence) => (
              <li key={evidence.sourceSegmentId}>
                <ProductEvidence
                  label="原话"
                  meta={formatEvidenceTime(evidence.startSeconds)}
                >{evidence.text}</ProductEvidence>
                <button
                  className={reading["result-link"]}
                  onClick={event => onSource(evidence.sourceSegmentId, event.currentTarget)}
                  type="button"
                >在完整文字稿中查看</button>
              </li>
            ))}
          </ol>
        ) : (
          <p className={reading["result-notice"]}>这条是你手写补充的内容，目前没有可核对原话。</p>
        )
      ) : null}
      <div className={reading["result-finish-actions"]}>
        {!editing ? (
          <button
            className={reading["result-secondary"]}
            disabled={busy}
            onClick={() => setEditing(true)}
            type="button"
          >编辑</button>
        ) : null}
        <button
          aria-pressed={candidate.status === "pending"}
          className={reading["result-secondary"]}
          disabled={busy}
          onClick={() => void decide("pending")}
          type="button"
        >稍后再看</button>
        <button
          aria-pressed={candidate.status === "excluded"}
          className={reading["result-secondary"]}
          disabled={busy}
          onClick={() => void decide("excluded")}
          type="button"
        >不保存</button>
        <button
          aria-pressed={candidate.status === "kept"}
          className={reading["result-secondary"]}
          disabled={busy}
          onClick={() => void decide("kept")}
          type="button"
        >{candidate.status === "kept" ? "保存修改" : "长期记住"}</button>
        {"contractVersion" in candidate ? (
          <button
            className={reading["result-link"]}
            disabled={busy || candidate.status === "excluded"}
            onClick={() => onDelete(candidate.id)}
            type="button"
          >删除这张卡</button>
        ) : null}
      </div>
    </li>
  );
}

type ManualCandidateComposerProps = Readonly<{
  busy: boolean;
  segments: DailyReflectionDetailResponse["segments"];
  onCreate(candidate: DailyReflectionManualCandidateDraft): void;
}>;

function ManualCandidateComposer({ busy, segments, onCreate }: ManualCandidateComposerProps) {
  const [open, setOpen] = useState(false);
  const [candidateKind, setCandidateKind] = useState<DailyReflectionManualCandidateDraft["candidateKind"]>("insight");
  const [text, setText] = useState("");
  const [evidenceIds, setEvidenceIds] = useState<string[]>([]);
  const [actionClaimed, setActionClaimed] = useState(false);
  const normalized = text.normalize("NFKC").trim();

  const toggleEvidence = (segmentId: string, checked: boolean) => {
    setEvidenceIds((current) => checked
      ? [...current, segmentId]
      : current.filter((id) => id !== segmentId));
  };

  return (
    <section className={styles.manual} aria-label="手写补充">
      <button
        aria-expanded={open}
        className={reading["result-secondary"]}
        disabled={busy}
        onClick={() => setOpen((current) => !current)}
        type="button"
      >{open ? "收起手写补充" : "手写补充一张卡片"}</button>
      {open ? (
        <div className={styles.editor}>
          <label>
            <span>这张卡片是什么</span>
            <select
              disabled={busy}
              onChange={(event) => {
                const next = event.target.value as DailyReflectionManualCandidateDraft["candidateKind"];
                setCandidateKind(next);
                if (next !== "user_action") setActionClaimed(false);
              }}
              value={candidateKind}
            >
              {Object.entries(CANDIDATE_KIND_LABELS).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </label>
          <label>
            <span>你想补充的内容</span>
            <textarea
              aria-label="手写卡片内容"
              disabled={busy}
              maxLength={20_000}
              onChange={(event) => setText(event.target.value)}
              value={text}
            />
          </label>
          <fieldset>
            <legend>可核对原话（可选）</legend>
            <p>不选择原话时，这张卡只能保留在本次复盘中。</p>
            <div className={styles.choices}>
              {segments.map((segment) => (
                <label key={segment.id}>
                  <input
                    checked={evidenceIds.includes(segment.id)}
                    disabled={busy}
                    onChange={(event) => toggleEvidence(segment.id, event.target.checked)}
                    type="checkbox"
                  />
                  <span>{segment.text}</span>
                </label>
              ))}
            </div>
          </fieldset>
          {candidateKind === "user_action" ? (
            <label className={reading["result-claim"]}>
              <input
                checked={actionClaimed}
                disabled={busy || evidenceIds.length === 0}
                onChange={(event) => setActionClaimed(event.target.checked)}
                type="checkbox"
              />
              <span><b>这是我要做的</b><small>只有选择了可核对原话，才能认领为行动。</small></span>
            </label>
          ) : null}
          <button
            className={reading["result-primary"]}
            disabled={busy || !normalized}
            onClick={() => onCreate({
              candidateKind,
              proposedText: normalized,
              evidenceIds,
              confidence: 1,
              caution: "这是你手写补充的内容，请按原话核对。",
              actionClaimed: candidateKind === "user_action" && actionClaimed
            })}
            type="button"
          >保存这张手写卡</button>
        </div>
      ) : null}
    </section>
  );
}

type ReflectionResultListProps = Readonly<{
  detail: DailyReflectionDetailResponse;
  activeCandidateId: string | null;
  busy: boolean;
  errorMessage: string | null;
  operation: DailyReflectionSessionValue["operation"];
  onRevoke(candidateId: string): void;
  onSource(candidate: DailyReflectionCandidateView, trigger: HTMLElement): void;
}>;

function ReflectionResultList({
  detail,
  activeCandidateId,
  busy,
  errorMessage,
  operation,
  onRevoke,
  onSource
}: ReflectionResultListProps) {
  const recapOnly = detail.confirmation !== null
    && "contractVersion" in detail.confirmation
    && detail.confirmation.saveIntent === "recap_only";
  const [confirmingCandidateId, setConfirmingCandidateId] = useState<string | null>(null);
  const resultByCandidate = new Map(
    detail.admissionResults.map((result) => [result.candidateId, result] as const)
  );
  const revoked = useMemo(
    () => new Set(detail.revokedCandidateIds ?? []),
    [detail.revokedCandidateIds]
  );
  const revocationStateAvailable = detail.rememberedCount !== undefined
    && detail.revokedCandidateIds !== undefined;
  useEffect(() => {
    if (confirmingCandidateId && revoked.has(confirmingCandidateId)) {
      setConfirmingCandidateId(null);
      return;
    }
    if (activeCandidateId && errorMessage && !revoked.has(activeCandidateId)) {
      setConfirmingCandidateId(activeCandidateId);
    }
  }, [activeCandidateId, confirmingCandidateId, errorMessage, revoked]);
  const candidates = sortedCandidates(detail);
  if (candidates.length === 0) {
    return <p className={reading["result-notice"]}>这次没有需要保存的内容。</p>;
  }
  const confirmingCandidate = confirmingCandidateId
    ? candidates.find((candidate) => candidate.id === confirmingCandidateId) ?? null
    : null;
  const confirmingIsPersisted = confirmingCandidate
    ? confirmingCandidate.status === "kept"
      && (resultByCandidate.get(confirmingCandidate.id)?.status === "admitted"
        || resultByCandidate.get(confirmingCandidate.id)?.status === "already_admitted")
      && !revoked.has(confirmingCandidate.id)
    : false;
  const confirmingRetry = confirmingCandidateId === activeCandidateId && Boolean(errorMessage);
  const confirmingBusy = confirmingCandidateId === activeCandidateId
    && operation === "revoking_candidate";
  return (
    <>
      <ol className={reading["result-items"]}>
      {candidates.map((candidate) => {
        const result = resultByCandidate.get(candidate.id);
        const persisted = candidate.status === "kept"
          && (result?.status === "admitted" || result?.status === "already_admitted");
        const wasRevoked = persisted && revoked.has(candidate.id);
        const remembered = persisted && !wasRevoked;
        const pendingSave = candidate.status === "kept" && !result
          && detail.reflection.status !== "completed";
        const resultLabel = candidate.status === "excluded"
          ? "你选择不保存"
          : recapOnly
            ? "只留在这次复盘"
          : wasRevoked
            ? "已撤销保存"
          : remembered
            ? "已长期记住"
            : pendingSave
              ? "正在保存"
              : result?.status === "retryable_error"
                ? "还需要重试"
                : "暂未保存";
        const retrying = activeCandidateId === candidate.id && Boolean(errorMessage);
        const revoking = activeCandidateId === candidate.id
          && operation === "revoking_candidate";
        const canRevoke = detail.reflection.status === "completed"
          && revocationStateAvailable
          && persisted
          && !wasRevoked;
        return (
          <li className={styles.candidateCard} key={candidate.id}>
            <div className={styles.meta}>
              <span className={reading["result-kind"]}>{candidateLabel(candidate)}</span>
              <span className={styles.status} data-retained={remembered}>
                {resultLabel}
              </span>
            </div>
            <p>{candidate.userText ?? candidate.proposedText}</p>
            <div className={reading["result-source-meta"]}>
              <span>{candidate.sourceSegmentIds.length} 段原话</span>
              <button className={reading["result-link"]} disabled={!candidate.sourceSegmentIds.length} onClick={event => onSource(candidate, event.currentTarget)} type="button">查看原话</button>
            </div>
            {canRevoke ? (
              <div className={reading["result-finish-actions"]}>
                <button
                  className={reading["result-secondary"]}
                  disabled={busy}
                  onClick={() => setConfirmingCandidateId(candidate.id)}
                  type="button"
                >{revoking ? "正在撤销…" : retrying ? "重试撤销" : "撤回长期使用"}</button>
              </div>
            ) : null}
          </li>
        );
      })}
      </ol>
      <ReflectionConfirmDialog
        busy={confirmingBusy}
        busyLabel="正在撤销…"
        cancelLabel="先保留"
        confirmLabel={confirmingRetry ? "重试撤销" : "确认撤销"}
        onCancel={() => setConfirmingCandidateId(null)}
        onConfirm={() => {
          if (confirmingCandidate) onRevoke(confirmingCandidate.id);
        }}
        open={Boolean(confirmingCandidate && confirmingIsPersisted)}
        role="alertdialog"
        title="只撤销这一条保存？"
      >
        <p>这只会撤销这一条长期保存，不会修改原始复盘文字，也不会删除整次复盘。查看原话仍会保留。</p>
        {confirmingRetry && errorMessage ? <p className={reading["result-field-error"]} role="alert">{errorMessage}</p> : null}
      </ReflectionConfirmDialog>
    </>
  );
}

export type CandidateWorkflow = Pick<DailyReflectionSessionValue, "acceptAllCandidates" | "updateCandidate" | "excludeCandidate" | "createManualCandidate" | "revokeCandidate" | "operation" | "activeCandidateId" | "errorMessage">;

export function candidateSelection(candidates: readonly DailyReflectionCandidateView[]) {
  const kept = candidates.filter(item => item.status === "kept");
  return {
    retained: kept.filter(item => item.evidence.length > 0 && !("contractVersion" in item && item.candidateKind === "user_action" && !item.actionClaimed)),
    missingEvidence: kept.some(item => item.evidence.length === 0)
  };
}

export function ReflectionCandidateReview({ detail, workflow, busy, onSource }: {
  detail: DailyReflectionDetailResponse;
  workflow: CandidateWorkflow;
  busy: boolean;
  onSource(segmentId: string, trigger: HTMLElement): void;
}) {
  const candidates = sortedCandidates(detail);
  if (detail.reflection.status !== "review_pending") {
    return <ReflectionResultList detail={detail} activeCandidateId={workflow.activeCandidateId} busy={busy}
      errorMessage={workflow.errorMessage} operation={workflow.operation} onRevoke={id => void workflow.revokeCandidate(id)}
      onSource={(item, trigger) => { if (item.sourceSegmentIds[0]) onSource(item.sourceSegmentIds[0], trigger); }} />;
  }
  return <>
    <button className={reading["result-secondary"]} type="button" disabled={busy || candidates.every(c => c.status === "kept")}
      onClick={() => void workflow.acceptAllCandidates()}>长期记住这些重点</button>
    <ol className={reading["result-items"]}>{candidates.map(candidate => <CandidateReviewCard key={candidate.id} busy={busy} candidate={candidate}
      onDecision={decision => workflow.updateCandidate(decision)} onDelete={id => void workflow.excludeCandidate(id)} onSource={onSource} />)}</ol>
    <ManualCandidateComposer busy={busy} segments={detail.segments} onCreate={candidate => void workflow.createManualCandidate(candidate)} />
  </>;
}
