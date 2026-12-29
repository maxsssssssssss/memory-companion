"use client";

import { type KeyboardEvent, useCallback, useLayoutEffect, useRef, useState } from "react";
import { ProductDialog } from "@/components/product-system/product-primitives";
import { changedWithdrawalPreview, type WithdrawalImpact, type WithdrawalReceipt } from "@/lib/client/date-companion-api";
export function preventRepeat(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
}

// A press that began while busy cannot confirm a replacement preview.
export function useConfirmPress() {
  const pressed = useRef<string | null>(null);
  return (revision:string, blocked:boolean, run:()=>void) => ({
    onPointerDown: () => { pressed.current = blocked ? null : revision; },
    onPointerCancel: () => { pressed.current = null; },
    onKeyDown: preventRepeat,
    onClick: (e:{detail:number}) => {
      const valid = e.detail === 0 || e.detail === 1 && pressed.current === revision;
      pressed.current = null;
      if (!blocked && valid) run();
    }
  });
}

export function Chevron() {
  return <svg viewBox="0 0 16 22" aria-hidden="true"><path d="m6 4 7 7-7 7" /></svg>;
}

type WithdrawalProps = {
  busy: boolean;
  enabled: boolean;
  person: string;
  read(signal: AbortSignal): Promise<WithdrawalImpact>;
  submit(version: string): Promise<WithdrawalReceipt>;
};

// Keep the opaque base behind the ink until it has gone. The dialog's own
// focus trap and scroll lock end immediately. Identity changes unmount it.
export function useConfirmationSheet(onClosed?: () => void) {
  const [closing, setClosing] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!closing) return;
    const animations = panel.current?.getAnimations?.({ subtree: true }) ?? [];
    let active = true;
    const done = () => { if (active) { setClosing(false); onClosed?.(); } };
    if (animations.length) void Promise.allSettled(animations.map(animation => animation.finished)).then(done);
    else done();
    return () => { active = false; };
  }, [closing, onClosed]);
  return { panel, closing, setClosing };
}

export function CompanionWithdrawal({ busy, enabled, person, read, submit }: WithdrawalProps) {
  const [open, setOpen] = useState(false);
  const { panel, closing, setClosing } = useConfirmationSheet();
  const [unknown, setUnknown] = useState(false);
  const [impact, setImpact] = useState<WithdrawalImpact | null>(null);
  const [receipt, setReceipt] = useState<WithdrawalReceipt | null>(null);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const request = useRef<AbortController | null>(null);
  const press = useConfirmPress();
  const submitting = useRef(false);
  const closeControl = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => () => request.current?.abort(), []);
  useLayoutEffect(() => {
    if (open && (receipt || message) && !saving) closeControl.current?.focus({ preventScroll: true });
  }, [open, receipt, message, saving]);

  async function preview() {
    if (!enabled || busy || submitting.current) return;
    setClosing(false);
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setOpen(true);
    setUnknown(false);
    setImpact(null);
    setReceipt(null);
    setMessage("");
    try {
      const result = await read(controller.signal);
      if (!controller.signal.aborted) setImpact(result);
    } catch {
      if (!controller.signal.aborted) setMessage("暂时无法读取撤回范围。");
    }
  }
  const close = useCallback(() => {
    if (submitting.current) return;
    request.current?.abort();
    setClosing(true);
    setOpen(false);
  }, []);
  async function confirm(version: string, retry: boolean) {
    if (!impact || !open || busy || !enabled || submitting.current || !version ||
      version !== (retry ? impact.pendingCleanup?.previewVersion : impact.preview.version)) return;
    setUnknown(false);
    submitting.current = true;
    setSaving(true);
    setMessage("");
    try {
      const result = await submit(version);
      if (request.current?.signal.aborted) return;
      if (result.previewVersion && result.previewVersion !== version) throw new Error("范围不一致");
      setReceipt(result);
      setImpact({
        preview: retry ? impact.preview : { ...impact.preview, totalCount: 0, retainedCount: 0, processingCount: 0 },
        ...(result.retryable ? { pendingCleanup: { ...result, previewVersion: version } } : {})
      });
    } catch (error) {
      if (request.current?.signal.aborted) return;
      const updated = changedWithdrawalPreview(error);
      if (updated) {
        setReceipt(null);
        setImpact({ ...impact, preview: updated });
        setMessage("长期资料范围已变化，请核对下方的新场次后再确认。");
      } else {
        setUnknown(true);
        setMessage("尚未取得本次操作的回执，可按原范围重试。");
      }
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }
  return <>
    <button className="ps-row" id="purge-title" type="button" aria-haspopup="dialog" disabled={busy || !enabled}
      aria-labelledby="withdraw-label" aria-describedby="withdraw-note" onClick={() => void preview()}>
      <span><span id="withdraw-label">查看撤回影响</span>
        <span id="withdraw-note">撤回长期资料不会删除复盘和录音。</span>
      </span><Chevron />
    </button>
    <div ref={panel} className="ps-withdraw" data-closing={closing} inert={closing}
      onMouseDownCapture={event => {
        // The shared dialog restores focus on dismiss. Don't let the backdrop's
        // subsequent native mousedown blur that control again.
        if (event.target === event.currentTarget.firstElementChild) event.preventDefault();
      }}>
    <ProductDialog open={open || closing} interactive={open} onClose={close} title={unknown ? "撤回结果尚未确认" : receipt ? "撤回结果" : "撤回这段关系的长期资料？"} footer={<>
      <button ref={closeControl} aria-disabled={saving} onClick={close} type="button">{receipt ? "关闭" : "取消"}</button>
      {impact?.pendingCleanup && <button aria-disabled={saving} type="button" {...press("retry:"+impact.pendingCleanup.previewVersion, saving || busy, () => void confirm(impact.pendingCleanup!.previewVersion, true))}>重试上次清理</button>}
      {impact && impact.preview.totalCount > 0 && <button className="ps-confirm" aria-disabled={saving}
        {...press(impact.preview.version, saving || busy, () => void confirm(impact.preview.version, false))} type="button">{saving ? "正在处理…" : "确认撤回长期资料"}</button>}
    </>}>
      <p>当前关系 · <bdi>{person}</bdi></p>
      <p className="ps-preserve">撤回长期资料不会删除复盘和录音。</p>
      {message && <p role="alert">{message}</p>}
      {!impact ? message ? <button type="button" onClick={() => void preview()}>重新读取范围</button> : <p role="status" className="ps-wait">正在核对已授权的相处场次…</p> : <>
        {receipt && !unknown && <p role="status">{receipt.totalCount} 场资料已停止长期使用。已清理 {receipt.completedCount} 场。
          {receipt.failedCount > 0 && <span>{receipt.failedCount} 场清理未完成。</span>}
          {receipt.totalCount > receipt.completedCount + receipt.failedCount && <span>还有 {receipt.totalCount - receipt.completedCount - receipt.failedCount} 场待清理。</span>}
          {receipt.retryable && "其余场次可重试清理。"}</p>}
        {unknown && <button type="button" onClick={() => void preview()}>重新读取范围</button>}
        {!receipt && impact.pendingCleanup && <p role="status">上次撤回已停止使用，还有资料等待清理。</p>}
        {impact.preview.totalCount > 0 ? <>
          <p>共&nbsp;{impact.preview.totalCount}&nbsp;场 · 已纳入&nbsp;{impact.preview.retainedCount}&nbsp;场 · 仅在处理&nbsp;{impact.preview.processingCount}&nbsp;场</p>
          <p>确认后立即停止使用<span className="ps-term">这些场次</span>的旧长期授权。以后可在<span className="ps-term">单场复盘</span>中重新选择并授权。</p>
        </> : !receipt && !impact.pendingCleanup && <p>这段关系目前没有可撤回的长期授权。</p>}
      </>}
    </ProductDialog>
    </div>
  </>;
}
