"use client";

import { useRef, useState } from "react";

import { clearFormalNotebookDraftsForAccount } from "@/lib/client/date-companion-notebook-storage";
import { LogoutFailure } from "@/lib/client/session-logout";
import { acknowledgeLocalLogout, announceSessionChange, loginFence, sessionGeneration, recheckThisDocument } from "@/lib/client/session-change";
import { ProductAccountPopover } from "./product-account-popover";
import styles from "./product-system.module.css";

export function ProductAccountMenu({
  accountId,
  onLogout,
  showLabel = false,
  paperMotion,
  userLabel
}: Readonly<{
  accountId: string;
  onLogout: () => Promise<void>;
  showLabel?: boolean;
  paperMotion?: boolean;
  userLabel: string;
}>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pending = useRef(false);
  const logout = async () => {
    if (pending.current) return;
    pending.current = true;
    const generation = sessionGeneration();
    const login = loginFence();
    const origin = window.location.pathname;
    setBusy(true);
    setError(null);
    try {
      await onLogout();
      if (generation !== sessionGeneration()) return;
      if (login !== loginFence()) throw new LogoutFailure("replaced");
      clearFormalNotebookDraftsForAccount(accountId);
      acknowledgeLocalLogout();
      // The original shell may have unmounted before its redirect ran.
      if (window.location.pathname !== origin) recheckThisDocument();
    } catch (error) {
      if (generation !== sessionGeneration()) return;
      pending.current = false;
      if (error instanceof LogoutFailure) {
        if (error.state === "replaced") recheckThisDocument();
        if (error.state === "unknown" || error.state === "expired") announceSessionChange("recheck");
      }
      setError(error instanceof LogoutFailure && error.state === "unknown"
        ? "暂时无法确认登录状态，请重试。" : "暂时无法退出，请再试一次。");
      setBusy(false);
    }
  };

  return <ProductAccountPopover userLabel={userLabel} showLabel={showLabel} paperMotion={paperMotion}>
    {error ? <span className={styles.accountError} role="alert">{error}</span> : null}
    <button disabled={busy} onClick={() => void logout()} type="button">
      <span aria-live="polite">{busy ? "正在退出…" : "退出登录"}</span>
    </button>
  </ProductAccountPopover>;
}
