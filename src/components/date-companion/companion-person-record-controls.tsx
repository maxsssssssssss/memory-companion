"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useConfirmPress, useConfirmationSheet } from "./companion-withdrawal";

import { ProductDialog } from "@/components/product-system/product-primitives";
import type { DateCompanionMutationState, InteractionVM } from "@/lib/domain/date-companion";

import styles from "./date-companion.module.css";

const PERSON_DATE_FORMATTER = new Intl.DateTimeFormat("zh-CN", {
  day: "numeric",
  month: "numeric",
  timeZone: "Asia/Shanghai",
  year: "numeric"
});

function formatDate(value: string) {
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(value);
  const date = new Date(dateOnly ? `${value}T12:00:00+08:00` : value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 10);
  const parts = Object.fromEntries(PERSON_DATE_FORMATTER.formatToParts(date).map((part) => [part.type, part.value]));
  return `${parts.year} 年 ${parts.month} 月 ${parts.day} 日`;
}

// The upload id, meeting and version are distinct. A refreshed row must never
// silently replace the object that the user was asked to confirm.
function revision(row: InteractionVM) {
  return JSON.stringify([row.relationshipInteractionId, row.id, row.version, row.sourceUploadId, row.sourceState]);
}

export function PersonRecordControls({ confirmedInteractions, mutationState, onDeleteInteraction, open = false,
  titleFor = interaction => interaction.title || interaction.fileName }: {
  confirmedInteractions: InteractionVM[];
  mutationState: DateCompanionMutationState;
  onDeleteInteraction?: (interaction: InteractionVM) => Promise<void> | void;
  open?: boolean;
  titleFor?: (interaction: InteractionVM) => string;
}) {
  const [candidate, select] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const clear = useCallback(() => select(undefined), []);
  const { panel, closing, setClosing } = useConfirmationSheet(clear);
  const list = useRef<HTMLDetailsElement>(null);
  const press = useConfirmPress();
  const pending = useRef(false);
  const selected = confirmedInteractions.find(row => revision(row) === candidate);
  const next = useRef<{ id: string; neighbours: string[] } | null>(null);
  const busy = saving || mutationState.status === "saving";
  const dismiss = useCallback(() => {
    if (!pending.current) setClosing(true);
  }, [setClosing]);
  useLayoutEffect(() => {
    if (!selected && candidate) {
      select(undefined);
      if (!pending.current && !next.current) setNotice("记录已变化，请重新核对。");
    }
    const point = next.current;
    if (!point || confirmedInteractions.some(row => row.id === point.id)) return;
    next.current = null;
    setNotice("这次相处记录已移除。");
    const rows = Array.from(list.current?.querySelectorAll<HTMLElement>("[data-record]") ?? []);
    const target = point.neighbours.map(id => rows.find(el => el.dataset.record === id)).find(Boolean);
    const destination = target ?? list.current?.querySelector("summary") ?? document.getElementById("record-heading");
    destination?.focus({ preventScroll:true });
    destination?.scrollIntoView?.({ block:"nearest", behavior:"instant" });
  }, [candidate, confirmedInteractions, selected]);

  async function remove() {
    if (!selected?.relationshipInteractionId || !onDeleteInteraction || busy || closing || pending.current) return;
    const i = confirmedInteractions.indexOf(selected);
    next.current = { id:selected.id, neighbours:[confirmedInteractions[i + 1], confirmedInteractions[i - 1]]
      .filter(Boolean).map(row => row.id) };
    pending.current = true;
    setSaving(true);
    setError("");
    try {
      await onDeleteInteraction(selected);
      select(undefined);
    } catch (cause) {
      next.current = null;
      setError(cause instanceof Error && cause.message.trim() ? cause.message : "这次记录暂时没有移除成功。");
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return <>
    {notice && <p role="status">{notice}</p>}
    {confirmedInteractions.length > 0 && onDeleteInteraction ? (
      <details ref={list} className={styles.personRecordControls} open={open || undefined}>
        <summary>{open ? <><span className={styles.recordListClosed}>展开记录列表</span><span className={styles.recordListOpen}>收起记录列表</span></> : "管理相关记录"}</summary>
        <ul>{confirmedInteractions.map(row => (
          <li key={row.relationshipInteractionId ?? row.id}>
            <span tabIndex={-1} data-record={row.id}><b>{titleFor(row)}</b>
              <small>{formatDate(row.recordingDate)} · {row.status === "processing" ? "处理中" : row.status === "failed" ? "处理失败" : "已保存"}</small>
            </span>
            <button disabled={busy || !row.relationshipInteractionId} type="button" onClick={e => {
              if (e.detail > 1) return;
              setClosing(false);
              setError("");
              setNotice("");
              select(revision(row));
            }}>移除这次记录</button>
          </li>
        ))}</ul>
      </details>
    ) : <p>还没有可管理的已保存记录。</p>}
    {mutationState.status === "error" && mutationState.operation === "promise" && <p role="alert">{mutationState.message}</p>}
    {selected && <div className="ps-withdraw" ref={panel} data-closing={closing} inert={closing}
      onMouseDownCapture={e => { if (e.target === e.currentTarget.firstElementChild) e.preventDefault(); }}>
      <ProductDialog open interactive={!closing} onClose={dismiss} title="移除这次相处记录？" footer={<>
        <button aria-disabled={busy} onClick={dismiss} type="button">取消</button>
        <button className="ps-confirm" disabled={busy} {...press(candidate ?? "",busy,() => void remove())} type="button">{saving ? "正在移除…" : "确认移除记录"}</button>
      </>}>
        <p>将移除“{titleFor(selected)}”（{formatDate(selected.recordingDate)}）。</p>
        <p>整次相处记录和本机稿将被删除，相关片段和约定会重新整理。人物本身不会因此被删除。</p>
        <p className="ps-preserve">{selected.sourceState === "available" ? "这次录音和文字稿也会一并删除。" : ""}移除后无法撤销。</p>
        {error && <p role="alert">{error}</p>}
      </ProductDialog>
    </div>}
  </>;

}
