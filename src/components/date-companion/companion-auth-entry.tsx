"use client";

import { useContext, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useRouter, useSearchParams } from "next/navigation";

import { useDateCompanionSession } from "@/lib/client/date-companion-session";
import { onSessionChange } from "@/lib/client/session-change";
import { safeProductReturn } from "@/lib/domain/product-return";
import { AuthArrival } from "@/components/product-system/auth-arrival";
import { AuthMaterials } from "./auth-materials";
import { GlobalWordmark } from "@/components/product-system/global-wordmark";
import entry from "@/components/product-system/product-system.module.css";
import { activateQaDraftAccount } from "./companion-qa-drafts";
import { translatedAuthError } from "./companion-auth-errors";
import { CompanionLogin, type CompanionAuthMode } from "./companion-login";
import styles from "./companion-login.module.css";

export function CompanionAuthEntry() {
  const root = useRef<HTMLElement>(null);
  const [revision, setRevision] = useState(0);
  // A peer's identity change invalidates even an unfinished form. Re-read /me
  // with a new controller. The notice itself never establishes identity.
  useEffect(() => onSessionChange(notice => {
    if (notice === "invalidate") setRevision(value => value + 1);
  }), []);
  return (
    <main ref={root} className={`${entry.globalEntry} ${styles.page}`}>
      <header className={entry.globalEntryHeader}><GlobalWordmark /></header>
      <AuthSession key={revision} root={root} />
    </main>
  );
}

// Only decorative geometry crosses the route. In particular the waiting
// sheet has no inputs, control clones, account text or submission handlers.
function publicStack(root: HTMLElement, mode: CompanionAuthMode) {
  const paper = root.querySelector<HTMLElement>("[data-auth-layer=paper]");
  if (!paper) return null;
  const { top, left, height, width } = paper.getBoundingClientRect();
  // Continue the ink fade across a fast route commit. Take only rectangles
  // (no values, labels or elements) and never restart it after a slow read.
  const start = performance.now();
  const rules = Array.from(paper.querySelectorAll("input:enabled, button[type=submit]"), field => {
    const rect = field.getBoundingClientRect();
    return { top: rect.top - top, left: rect.left - left, width: rect.width, height: rect.height };
  });
  const poses = Array.from(root.querySelectorAll<HTMLElement>("[data-auth-layer]:not([data-auth-layer=paper])"),
    layer => getComputedStyle(layer).transform);
  return (
    <div className={`${entry.globalEntry} ${styles.hold}`} data-auth-hold="" aria-hidden="true" inert>
      <header className={entry.globalEntryHeader} style={{ transform: `translateY(${-window.scrollY}px)` }}>
        <GlobalWordmark />
      </header>
      <div className={styles.stack} style={{ top, width }}>
        <AuthMaterials poses={poses} />
        <div data-auth-layer="paper" className={styles.paper} style={{ height }}>
          <div className={styles.ink} ref={node => {
            if (node) node.style.animationDelay = `${start - performance.now()}ms`;
          }}>
            <div className={styles.top}><span>{mode === "register" ? "创建账号" : "欢迎回来"}</span></div>
            {rules.map((rect, i) => <i key={i} style={rect} />)}
          </div>
        </div>
      </div>
    </div>
  );
}

function AuthSession({ root }: { root: RefObject<HTMLElement | null> }) {
  const arrival = useContext(AuthArrival);
  const router = useRouter();
  const destination = safeProductReturn(useSearchParams()?.get("returnTo")) ?? "/";
  const { auth, login, register, clearAuthError } = useDateCompanionSession({ identityOnly: true });
  const account = auth.status === "authenticated" ? auth.user.id : null;
  const [mode, setMode] = useState<CompanionAuthMode | null>(null);

  useLayoutEffect(() => {
    if (!arrival) return;
    const surface = account && mode && destination === "/" && root.current ? publicStack(root.current, mode) : null;
    arrival.current = account && surface ? { account, surface } : null;
  }, [account, arrival, destination, mode, root]);

  useEffect(() => {
    if (!account) return;
    activateQaDraftAccount(account);
    router.replace(destination);
  }, [account, destination, router]);

  // Only the first identity check owns the full-page status. Once mounted,
  // the form stays in place through checking, failure and the route handoff.
  if (mode === null) {
    if (auth.status === "checking" || auth.status === "authenticated") {
      return <p className={styles.status} role="status">
        {account ? "正在进入你的空间…" : "正在确认你的私人空间…"}
      </p>;
    }
    setMode("login");
  }
  const issue = auth.status === "error" ? auth.message : undefined;
  return (
    <CompanionLogin
      busy={auth.status === "checking" || account !== null}
      leaving={account !== null}
      errorMessage={issue ? translatedAuthError(issue, mode ?? "login") : undefined}
      errorCode={issue}
      mode={mode ?? "login"}
      onClearError={clearAuthError}
      onModeChange={next => {
        clearAuthError();
        setMode(next);
      }}
      onLogin={login}
      onRegister={register}
    />
  );
}
