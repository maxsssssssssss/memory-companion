"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";

import { DailyReflectionApiError, type DailyReflectionApi, type DailyReflectionWorkingCardMemoryLookupResponse } from "@/lib/client/daily-reflection-api";
import type { DailyReflectionWorkingCardDetailView } from "@/lib/domain/daily-reflection-api";
import type { DailyReflectionMemoryProposalAcknowledgement, DailyReflectionMemoryProposalConfirmationRequirement } from "@/lib/domain/daily-reflection-memory-proposal";

import { reflectionSessionPath } from "../reflection-product";
import { CardReaderConfirmation } from "./card-reader-view";
import { CardIcon } from "./card-look";
import styles from "./card-reader.module.css";

const requirementCopy = {
  acknowledge_sensitive_content: "这可能包含敏感内容。只有确认后才会长期记住。",
  acknowledge_inference: "这部分包含系统整理出的推测。请确认它符合你的意思。",
  acknowledge_attribution_uncertainty: "这段表达的归属不明确。请确认它可以作为你的长期内容。",
  verify_fact_owner: "请先在复盘中确认内容归属，确认后才可继续。"
};
const rejectionCopy: Record<string, string> = {
  card_not_saved: "卡片尚未保存或已移出使用中。",
  source_unavailable: "原始来源不可用。",
  canonical_evidence_invalid: "原话依据未通过核对。",
  action_not_claimed: "这项行动还没有认领。",
  existing_person_path_required: "这张卡片当前无法作为人物事实保存。",
  subject_person_not_confirmed: "内容对应的人物还没有确认。",
  fact_epistemic_status_not_explicit: "内容不是明确陈述。",
  summary_score_below_threshold: "内容未达到长期记忆评估标准。"
};
const eligibilityCopy = {
  card_not_saved: "请先把卡片恢复到使用中。",
  source_unavailable: "原始来源不可用，无法长期记住。",
  mixed_sources: "这张卡片有多个来源，目前只支持长期记住来自单次复盘的卡片。",
  source_review_pending: "前往来源复盘，选择仅复盘或长期记住。",
  source_review_in_progress: "来源复盘仍在处理中。结束后可以重新核对。",
  source_review_excluded: "这条内容未列入来源复盘的长期使用范围。",
  source_confirmation_incompatible: "来源复盘的确认记录不支持从这张卡片发起长期使用。",
  source_contract_invalid: "无法核对来源录音和原话。",
  source_snapshot_changed: "卡片内容或原话与来源复盘确认时的版本不同。",
  action_not_claimed: "这项行动还未在来源复盘中认领。"
} satisfies Record<string, string>;

type PendingProposal = { proposalId: string; expectedVersion: number; cardVersion: number };
type MemoryRead = { data?: DailyReflectionWorkingCardMemoryLookupResponse; error?: string; loading: boolean };

import { keepCardOrigin, type CardOrigin } from "../return-source-origin";
import { useReturnReadingHandoff } from "../return-reading-handoff";

export function CardLibraryMemory({ api, card, origin, onChange, onAuthError, onSourceReview, restoreSourceFocus }: Readonly<{
  api: DailyReflectionApi;
  card: DailyReflectionWorkingCardDetailView;
  onChange(): Promise<unknown>;
  onAuthError?: (cause: unknown) => boolean;
  origin?: CardOrigin;
  onSourceReview(event: MouseEvent<HTMLAnchorElement>): void;
  restoreSourceFocus?: boolean;
}>) {
  const [lookup, setLookup] = useState<MemoryRead>({ loading: true });
  const [dialog, setDialog] = useState<"remember" | "revoke">();
  const [requirements, setRequirements] = useState<DailyReflectionMemoryProposalConfirmationRequirement[]>([]);
  const [acknowledged, setAcknowledged] = useState<DailyReflectionMemoryProposalAcknowledgement[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean; reviewRevoke?: boolean }>();
  const reading = useRef<AbortController | null>(null);
  const operation = useRef(false);
  const mounted = useRef(false);
  const pending = useRef<PendingProposal | null>(null);
  const section = useRef<HTMLDivElement>(null);
  const returnToStatus = useRef(false);
  const restoredFocus = useRef(false);
  const initialFocus = useRef<Element | null>(null);
  const lastCardVersion = useRef(card.version);

  const readMemory = useCallback(async () => {
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    setLookup((value) => ({ data: value.data, loading: true }));
    try {
      const data = await api.getWorkingCardMemoryProposal(card.id, controller.signal);
      if (controller.signal.aborted) return undefined;
      setLookup({ data, loading: false });
      return data;
    } catch (cause) {
      if (!controller.signal.aborted && !onAuthError?.(cause)) {
        setLookup((value) => ({ data: value.data, loading: false, error: "长期使用状态暂时无法读取。" }));
      }
      return undefined;
    }
  }, [api, card.id, onAuthError]);

  useEffect(() => {
    mounted.current = true;
    initialFocus.current = document.activeElement;
    void readMemory();
    function onPageShow(event: PageTransitionEvent) {
      if (event.persisted) void readMemory();
    }
    function onVisibility() {
      if (!document.hidden) void readMemory();
    }
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      mounted.current = false;
      reading.current?.abort();
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [readMemory]);

  useEffect(() => {
    if (!restoreSourceFocus || lookup.loading || restoredFocus.current) return;
    restoredFocus.current = true;
    if (document.activeElement !== initialFocus.current) return;
    const target = section.current?.querySelector<HTMLElement>("[data-memory-action]")
      ?? section.current?.querySelector<HTMLElement>("[data-memory-status]");
    target?.focus({ preventScroll: true });
  }, [lookup.loading, restoreSourceFocus]);

  useEffect(() => {
    if (lastCardVersion.current === card.version) return;
    lastCardVersion.current = card.version;
    if (pending.current && pending.current.cardVersion !== card.version) {
      pending.current = null;
      setRequirements([]);
      setAcknowledged([]);
    }
    void readMemory();
  }, [card.version, readMemory]);

  const data = lookup.data;
  const proposal = data?.proposal;
  const admitted = proposal?.status === "admitted";
  const published = admitted && data?.publicationStatus === "published";
  const awaitingPublication = admitted && !published;
  const active = card.memoryLifecycleStatus === "active";
  const revoking = card.memoryLifecycleStatus === "revocation_requested";
  const revoked = card.memoryLifecycleStatus === "revoked" || data?.revoked || data?.publicationStatus === "deleted";
  const hasLifecycle = admitted || active || revoking || revoked;
  const currentRead = !lookup.loading && !lookup.error;
  const missingSource = card.sourceUnavailable || !card.evidenceIds.length;
  const blocked = currentRead && !hasLifecycle && data?.eligibility?.status === "blocked" ? data.eligibility : undefined;
  const canRemember = Boolean(currentRead && !hasLifecycle && data?.eligibility?.status === "eligible" && card.status === "saved" && !missingSource
    && (card.cardKind !== "action" || data.actionClaimed));
  const needsRevokeCheck = Boolean(message?.reviewRevoke && !revoked);
  const canRevoke = currentRead && !revoked && !needsRevokeCheck && (active || revoking);
  const reviewSource = blocked && blocked.reason !== "card_not_saved" && blocked.reason !== "source_unavailable" ? blocked.reflectionId : undefined;
  const blockedCopy = blocked?.reason === "source_review_excluded" && blocked.sourceSaveIntent === "recap_only"
    ? "这次只完成了复盘，未开启长期使用。这张卡片目前无法授权。"
    : blocked && eligibilityCopy[blocked.reason];
  const needsRead = lookup.error || needsRevokeCheck || (currentRead && !revoked && (awaitingPublication || (active && !admitted)
    || revoking || (!hasLifecycle && !data?.eligibility) || blocked?.reason === "source_review_in_progress"));
  const ownerRequired = requirements.some((item) => item.resolution === "verified_owner");
  const allAcknowledged = requirements.every((item) => item.code !== "verify_fact_owner" && acknowledged.includes(item.code));

  let status = "尚未授权";
  if (revoked) status = "已撤回";
  else if (revoking || (busy && dialog === "revoke")) status = "撤回中";
  else if (needsRevokeCheck) status = "撤回结果待核对";
  else if (lookup.error) status = "读取失败";
  else if (published) status = "已长期记住";
  else if (awaitingPublication) status = data?.publicationStatus === "unpublished" ? "正在发布" : "已接纳，待核对发布";
  else if (busy) status = "处理中";
  else if (lookup.loading) status = "正在核对";
  else if (requirements.length) status = "需要确认";
  else if (blocked?.reason === "source_review_pending") status = "来源复盘待确认";
  else if (blocked) status = "暂不可长期使用";
  else if (proposal?.status === "rejected") status = "未通过长期记忆审核";
  else if (proposal || active) status = "待核对";
  else if (!data?.eligibility) status = "资格暂未核实";

  useLayoutEffect(() => {
    if (revoked && dialog === "revoke" && !busy) {
      returnToStatus.current = true;
      setDialog(undefined);
    }
  }, [busy, dialog, revoked]);

  useLayoutEffect(() => {
    if (!returnToStatus.current || dialog || busy || (!revoked && lookup.loading)) return;
    returnToStatus.current = false;
    const activeElement = document.activeElement;
    if (activeElement === document.body || activeElement === section.current?.closest("dialog")
      || activeElement?.closest("dialog:not([open]), [inert]")) {
      section.current?.querySelector<HTMLElement>("[data-memory-status]")?.focus({ preventScroll: true });
    }
  }, [busy, dialog, lookup.loading, revoked]);

  async function checkStatus() {
    returnToStatus.current = true;
    const [checked] = await Promise.all([readMemory(), onChange()]);
    if (mounted.current && checked && message?.reviewRevoke) setMessage(undefined);
  }

  const returnHandoff = useReturnReadingHandoff();
  async function remember() {
    if (!canRemember || operation.current || ownerRequired || !allAcknowledged) return;
    if (returnHandoff) returnHandoff.current = null;
    returnToStatus.current = true;
    operation.current = true;
    setBusy(true);
    setMessage(undefined);
    const cardVersion = card.version;
    const memoryType = card.cardKind === "insight" || card.cardKind === "idea" ? "summary"
      : card.cardKind === "action" ? "commitment" : card.cardKind;
    try {
      let active = pending.current;
      let evaluation: Awaited<ReturnType<DailyReflectionApi["evaluateMemoryProposal"]>> | undefined;
      if (!active || active.cardVersion !== cardVersion) {
        const created = await api.createWorkingCardMemoryProposal(card.id, { expectedCardVersion: cardVersion, memoryType });
        if (created.proposal.status !== "admitted") {
          evaluation = await api.evaluateMemoryProposal(created.proposal.id, { expectedVersion: created.proposal.version });
        }
        active = { proposalId: created.proposal.id, expectedVersion: evaluation?.proposal.version ?? created.proposal.version, cardVersion };
        pending.current = active;
      }
      const result = evaluation && evaluation.status !== "approved" ? evaluation
        : await api.admitMemoryProposal(active.proposalId, { expectedVersion: active.expectedVersion, acknowledgements: acknowledged });
      if (!mounted.current) return;
      if (result.status === "admitted" || result.status === "already_exists") {
        pending.current = null;
        setRequirements([]);
        setAcknowledged([]);
        setDialog(undefined);
        await Promise.all([readMemory(), onChange()]);
      } else if (result.status === "needs_confirmation") {
        pending.current = { proposalId: result.proposal.id, expectedVersion: result.proposal.version, cardVersion };
        setRequirements(result.confirmationRequirements);
        setAcknowledged((previous) => previous.filter((item) => result.confirmationRequirements.some((requirement) => requirement.code === item)));
      } else if (result.status === "rejected") {
        pending.current = null;
        setRequirements([]);
        setAcknowledged([]);
        setDialog(undefined);
        setMessage({ text: `未通过长期记忆审核。卡片仍会保留。${result.reasons.map((reason) => rejectionCopy[reason] ?? "未满足长期记忆条件。").join("")}` });
        await readMemory();
      } else {
        setMessage({ error: true, text: "长期使用还未完成，可以重新核对。" });
      }
    } catch (cause) {
      if (!mounted.current || onAuthError?.(cause)) return;
      if (cause instanceof DailyReflectionApiError && cause.status === 409) {
        pending.current = null;
        setRequirements([]);
        setAcknowledged([]);
        setDialog(undefined);
        setMessage({ error: true, text: cause.code === "daily_reflection_memory_proposal_confirmation_ineligible"
          ? "这次复盘尚未满足长期使用条件。卡片和原话仍会保留。"
          : "卡片或确认状态有更新。请核对后再继续。" });
        await Promise.all([readMemory(), onChange()]);
      } else {
        setMessage({ error: true, text: "长期使用暂未确认，正在核对已保存的状态。" });
        const checked = await readMemory();
        if (checked?.publicationStatus === "published" && !checked.revoked) {
          setDialog(undefined);
          setMessage(undefined);
          await onChange();
        }
      }
    } finally {
      operation.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function revoke() {
    if (!canRevoke || operation.current) return;
    if (returnHandoff) returnHandoff.current = null;
    returnToStatus.current = true;
    operation.current = true;
    setBusy(true);
    setMessage(undefined);
    try {
      let expectedMemoryLifecycleVersion = card.memoryLifecycleVersion;
      if (revoking) {
        const recovery = await api.getWorkingCardMemoryRevocation(card.id);
        if (!recovery.found) throw new Error("撤回进度暂时无法读取，请重新核对。");
        expectedMemoryLifecycleVersion = recovery.result.operation.requestedMemoryLifecycleVersion;
      }
      const result = await api.revokeWorkingCardMemory(card.id, {
        expectedMemoryLifecycleVersion,
        idempotencyKey: `daily-reflection-card-revoke:${card.id}:v${expectedMemoryLifecycleVersion}`
      });
      if (mounted.current && !(result.card.id === card.id && result.lifecycleStatus === "revoked"
        && result.operation.status === "completed" && result.receipt?.cardId === card.id)) {
        setMessage({ error: true, reviewRevoke: true, text: "请核对当前的长期使用状态。" });
      }
    } catch (cause) {
      if (mounted.current && !onAuthError?.(cause)) {
        setMessage({ error: true, reviewRevoke: true, text: "请核对当前的长期使用状态。" });
      }
    } finally {
      if (mounted.current) {
        setDialog(undefined);
        const [checked] = await Promise.all([readMemory(), onChange()]);
        if (mounted.current) {
          if (checked?.revoked || checked?.publicationStatus === "deleted") setMessage(undefined);
          setBusy(false);
        }
      }
      operation.current = false;
    }
  }

  return <div className={styles.memoryIntegration} ref={section}>
    <div>
      <p role="status" tabIndex={-1} data-memory-status data-foreground-focus-fallback={revoked ? "" : undefined}>{status}</p>
      {lookup.error ? <p role="alert">{lookup.error}</p> : null}
      {message && !dialog && !(revoked && message.reviewRevoke) ? <p role={message.error ? "alert" : "status"}>{message.text}</p> : null}
      {blockedCopy && <p className={styles.memoryReason}>{blockedCopy}</p>}
    </div>
    {(reviewSource || canRevoke || canRemember || needsRead) && <div className={styles.memoryControls}>
      {reviewSource && <Link data-memory-action className={styles.memoryAction} prefetch={false}
        href={keepCardOrigin(`${reflectionSessionPath(reviewSource)}?fromCard=${encodeURIComponent(card.id)}`, origin)} onClick={onSourceReview}>查看来源复盘 <CardIcon name="arrow" /></Link>}
      {canRemember && <button data-memory-action className={styles.memoryAction} type="button" disabled={busy}
        onClick={() => setDialog("remember")}>{requirements.length ? "继续确认" : "长期记住"} <CardIcon name="arrow" /></button>}
      {canRevoke && <button data-memory-action className={styles.memoryAction} type="button" disabled={busy}
        onClick={() => setDialog("revoke")}>{revoking ? "继续撤回" : "撤回长期使用"} <CardIcon name="arrow" /></button>}
      {needsRead && <button data-memory-action className={styles.memoryAction} type="button" disabled={busy || lookup.loading}
        onClick={() => void checkStatus()}>重新核对状态</button>}
    </div>}
    <CardReaderConfirmation open={Boolean(dialog)} title={dialog === "revoke" ? "撤回这张卡片的长期使用？" : requirements.length ? "长期记住前再确认" : "长期记住这张卡片？"}
      busy={busy} confirmDisabled={dialog === "revoke" ? !canRevoke : !canRemember || !allAcknowledged || ownerRequired}
      confirmLabel={dialog === "revoke" ? "确认撤回" : requirements.length ? "确认并长期记住" : "确认长期记住"}
      cancelLabel={dialog === "revoke" ? "取消" : "先只保留卡片"}
      onCancel={() => setDialog(undefined)} onConfirm={() => void (dialog === "revoke" ? revoke() : remember())}>
      {dialog === "revoke" ? <p>只停止长期使用，<span className={styles.revokeConsequence}>卡片和原始复盘仍保留。</span></p>
        : <p>「{card.title}」通过审核并发布后，可在长期记忆中查到。你可以撤回。</p>}
      {dialog === "remember" && requirements.map((item) => {
        const code = item.code;
        return code === "verify_fact_owner" || item.resolution === "verified_owner" ? <p key={code}>{requirementCopy[code]}</p>
          : <label key={code}><input type="checkbox" disabled={busy || ownerRequired} checked={acknowledged.includes(code)} onChange={(event) => {
            const checked = event.currentTarget.checked;
            setAcknowledged((previous) => checked ? [...new Set([...previous, code])] : previous.filter((value) => value !== code));
          }} />{requirementCopy[code]}</label>;
      })}
      {message && dialog ? <p role={message.error ? "alert" : "status"}>{message.text}</p> : null}
    </CardReaderConfirmation>
  </div>;
}
