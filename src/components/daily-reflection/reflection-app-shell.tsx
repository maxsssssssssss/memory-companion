"use client";

import { useInitialEntryRead, useReflectionIdentity } from "@/components/product-system/entry-navigation";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useLayoutEffect
} from "react";

import { hasSessionRecovery, isRevoking } from "@/lib/client/session-change";
import { DailyReflectionApiError } from "@/lib/client/daily-reflection-api";
import { ProductAccountMenu } from "@/components/product-system/product-account-menu";
import { ProductSwitcher } from "@/components/product-system/product-switcher";
import { ReturnReadingHandoff } from "./return-reading-handoff";
import { createDailyReflectionThinkingApi } from "@/lib/client/daily-reflection-thinking-api";
import type { DailyReflectionAiReviewApi } from "@/lib/client/daily-reflection-ai-review-api";
import {
  useDailyReflectionSession,
  type DailyReflectionSessionValue
} from "@/lib/client/daily-reflection-session";

import styles from "./daily-reflection.module.css";
import readingStyles from "./reflection-reading-shell.module.css";
import {
  ReflectionThinkingProvider,
  ReflectionThinkingQuickPanel,
  useReflectionThinking
} from "./reflection-thinking-panel";
import {
  ReflectionAiReviewProvider,
  useReflectionAiReview
} from "./reflection-ai-review-provider";
import {
  REFLECTION_DESKTOP_NAV,
  REFLECTION_MOBILE_NAV,
  REFLECTION_ROUTES,
  reflectionRouteIsActive,
  reflectionSessionPath
} from "./reflection-product";

type ReflectionAppContextValue = Readonly<{
  browserRecordingEnabled: boolean;
  handleApiError(error: unknown): boolean;
  resultArrival: RefObject<string | null>;
  session: DailyReflectionSessionValue;
  toySyncEnabled: boolean;
}>;

const ReflectionAppContext = createContext<ReflectionAppContextValue | null>(null);
const THINKING_API = createDailyReflectionThinkingApi();

export function useReflectionApp() {
  const value = useContext(ReflectionAppContext);
  if (!value) throw new Error("ReflectionAppShell is required");
  return value;
}

type ReflectionAppShellProps = Readonly<{
  aiReviewApi?: DailyReflectionAiReviewApi;
  browserRecordingEnabled: boolean;
  children: ReactNode;
  toySyncEnabled: boolean;
}>;

function ReflectionThinkingShellActions({ className }: { className: string }) {
  const { openPanel } = useReflectionThinking();
  return (
    <button
      className={className}
      onClick={(event) => openPanel(event.currentTarget)}
      type="button"
    >
      头脑风暴
    </button>
  );
}

const MOBILE_NAV_ICONS = [
  "M4 7h16v13H4zM4 11h16M8 4v5m8-5v5m-7 6h2m2 0h2",
  "M6 3h11a2 2 0 0 1 2 2v12M4 7h11a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Zm3 5h5m-5 4h4",
  "M12 5v14M5 12h14",
  "M5 4h12a2 2 0 0 1 2 2v14H6a2 2 0 0 1-2-2V5a1 1 0 0 1 1-1Zm3 4h7m-7 4h5m-9 4h15",
  "M4 6a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-5l-5 4v-4a3 3 0 0 1-3-3Zm4 4h.01m4 0h.01m4 0h.01"
];
const mobileMemoryIcon = "M5 21V4a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v17l-7-4-7 4ZM9 8h6m-6 4h6";

function ReadingMobileNav({ pathname, browserRecordingEnabled, verified = true }: {
  pathname: string; browserRecordingEnabled: boolean; verified?: boolean;
}) {
  return <nav className={readingStyles.mobileNav} aria-label="日常复盘移动导航">
    {REFLECTION_MOBILE_NAV.map((item, index) => {
      const icon = <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round"
        strokeWidth="1.65" viewBox="0 0 24 24"><path d={MOBILE_NAV_ICONS[index]} /></svg>;
      if ("primary" in item) {
        if (!verified) return <span key={item.href} aria-hidden="true" />;
        if (!browserRecordingEnabled) return <span aria-hidden="true" key={item.href} />;
        if (pathname === REFLECTION_ROUTES.home) {
          return <button aria-label={item.label} className={readingStyles.mobileCapture} key={item.href}
            onClick={() => {
              const disc = document.getElementById("reflection-j-record");
              disc?.focus({ preventScroll: true });
              disc?.click();
            }} type="button">{icon}</button>;
        }
        return <Link aria-label={item.label} className={readingStyles.mobileCapture}
          href={`${REFLECTION_ROUTES.home}?capture=record`} key={item.href}>{icon}</Link>;
      }
      return <Link aria-current={reflectionRouteIsActive(pathname, item) ? "page" : undefined}
        href={item.href} key={item.href}>{icon}{verified ? <ReflectionAiReviewNavLabel label={item.label} /> : item.label}</Link>;
    })}
    <Link aria-current={reflectionRouteIsActive(pathname, { href: REFLECTION_ROUTES.memory, match: "prefix" }) ? "page" : undefined}
      href={REFLECTION_ROUTES.memory}>
      <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round"
        strokeWidth="1.65" viewBox="0 0 24 24"><path d={mobileMemoryIcon} /></svg>记忆
    </Link>
  </nav>;
}

function ReadingHeader({ pathname, user, logout }: {
  pathname: string;
  user?: { id: string; email: string; name?: string | null };
  logout?: () => Promise<void>;
}) {
  return <header className={readingStyles.header}>
    <div className={readingStyles.brand}>
      {user ? <ProductSwitcher accountId={user.id} brandLabel="Daily Brief" currentProduct="daily_reflection" />
        : <span className={readingStyles.pendingBrand}>Daily Brief <i aria-hidden="true">⌄</i></span>}
      <Link href={REFLECTION_ROUTES.home}>日常复盘</Link>
    </div>
    <nav className={readingStyles.desktopNav} aria-label="日常复盘主导航">
      {REFLECTION_DESKTOP_NAV.map(item => <Link aria-current={reflectionRouteIsActive(pathname, item) ? "page" : undefined}
        href={item.href} key={item.href}>{user ? <ReflectionAiReviewNavLabel label={item.label} /> : item.label}</Link>)}
    </nav>
    <div className={readingStyles.account}>
      {pathname !== REFLECTION_ROUTES.think && (user ? <ReflectionThinkingShellActions className={readingStyles.brainstorm} />
        : <span aria-hidden="true" className={`${readingStyles.brainstorm} ${readingStyles.reservedControl}`}>头脑风暴</span>)}
      {user && logout ? <ProductAccountMenu accountId={user.id} onLogout={logout} userLabel={user.name?.trim() || user.email} />
        : <span aria-hidden="true" className={readingStyles.reservedAccount} />}
    </div>
  </header>;
}

function ReflectionIdentityBoundary({ pathname, auth, retry, surface }: {
  pathname: string; auth: Exclude<DailyReflectionSessionValue["auth"], { status: "authenticated" }>;
  retry?: () => void; surface?: string;
}) {
  return <div className={`${styles.reflectionApp} ${readingStyles.shell}`} data-reflection-surface={surface}>
    <ReadingHeader pathname={pathname} />
    <main className={readingStyles.identity} data-reflection-auth={auth.status}>
      {auth.status === "error" ? <div role="alert">
        <h1>暂时无法进入</h1>
        <p>{auth.message}</p>
        <button onClick={retry} type="button">重新尝试</button>
      </div> : <p role="status" tabIndex={-1}>{auth.status === "anonymous" ? "正在返回登录页…" : "正在打开你的日常复盘…"}</p>}
    </main>
    <ReadingMobileNav browserRecordingEnabled={false} pathname={pathname} verified={false} />
  </div>;
}

function ForegroundIdentityBoundary({ pathname, surface }: { pathname: string; surface?: string }) {
  const modal = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = modal.current;
    if (!dialog) return;
    // Native modals escape an ancestor's inert state. Take the actual top layer
    // so a previously focused editor cannot submit under the identity check.
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
    dialog.querySelector<HTMLElement>("[role=status]")?.focus({ preventScroll: true });
    return () => { if (dialog.open) dialog.close?.(); };
  }, []);
  return <dialog className={readingStyles.identityOverlay} ref={modal} aria-label="核对登录状态"
    onCancel={event => event.preventDefault()}>
    <ReflectionIdentityBoundary pathname={pathname} auth={{ status: "checking" }} surface={surface} />
  </dialog>;
}

function ReflectionAiReviewNavLabel({ label }: Readonly<{ label: string }>) {
  const { summary } = useReflectionAiReview();
  const count = summary?.exposureMode === "on" ? summary.unseenReadyCount : 0;
  return <>
    <span>{label}</span>
    {label === "回看" && count > 0 ? <>
      <span aria-hidden="true" className={styles.aiReviewUnreadDot} />
      <span className={styles.visuallyHidden}>{count} 份 AI 深度回看已完成</span>
    </> : null}
  </>;
}

function ReflectionAiReviewCompletionNotice() {
  const { completionNotice, dismissCompletionNotice } = useReflectionAiReview();
  if (!completionNotice) return null;
  const scopeLabel = completionNotice.scope === "weekly" ? "近七天" : "今天";
  return (
    <aside aria-live="polite" className={styles.aiReviewCompletionNotice} role="status">
      <div>
        <strong>{scopeLabel}的 AI 深度回看已完成</strong>
        <span>规则回看仍然保留，你可以随时核对来源。</span>
      </div>
      <Link href={`${REFLECTION_ROUTES.reflect}?scope=${completionNotice.scope}`} onClick={dismissCompletionNotice}>去看看</Link>
      <button aria-label="关闭 AI 深度回看完成提示" onClick={dismissCompletionNotice} type="button">×</button>
    </aside>
  );
}

/** The HttpOnly session can change in another tab. Revalidate on return without
 * remounting the current account's editor, recorder, dialogs or reading log. */
function useForegroundIdentity(session: DailyReflectionSessionValue) {
  const [checking, setChecking] = useState(false);
  const trigger = useRef<HTMLElement | null>(null);
  const returnScope = useRef<HTMLElement | null>(null);
  const auth = session.auth.status;
  const recheck = session.recheckAccount;
  useEffect(() => {
    if (auth !== "authenticated") { setChecking(false); return; }
    if (hasSessionRecovery()) return;
    let away = false;
    let request: AbortController | undefined;
    const leave = () => {
      if (!away) {
        trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        returnScope.current = trigger.current?.closest<HTMLElement>("[data-foreground-focus-scope]") ?? null;
      }
      away = true;
    };
    const resume = () => {
      if (!away || document.visibilityState === "hidden") return;
      away = false;
      request?.abort();
      const controller = new AbortController();
      request = controller;
      setChecking(true);
      void recheck(controller.signal).finally(() => {
        if (!controller.signal.aborted) setChecking(false);
      });
    };
    const visibility = () => {
      if (document.visibilityState === "hidden") {
        leave();
        request?.abort();
        setChecking(true);
      } else resume();
    };
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) { leave(); resume(); }
    };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("blur", leave);
    window.addEventListener("focus", resume);
    window.addEventListener("pageshow", restored);
    return () => {
      request?.abort();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("blur", leave);
      window.removeEventListener("focus", resume);
      window.removeEventListener("pageshow", restored);
    };
  }, [auth, recheck]);
  useLayoutEffect(() => {
    if (checking) return;
    const opener = trigger.current;
    const canResume = opener?.isConnected && !opener.closest("[inert], dialog:not([open])");
    if (document.activeElement === document.body || (opener === document.activeElement && !canResume)) {
      const fallback = returnScope.current?.isConnected
        ? returnScope.current.querySelector<HTMLElement>("[data-foreground-focus-fallback]") : null;
      (canResume ? opener : fallback)?.focus({ preventScroll: true });
    }
    trigger.current = null;
    returnScope.current = null;
  }, [checking]);
  return checking;
}

export function ReflectionAppShell({
  aiReviewApi,
  browserRecordingEnabled,
  children,
  toySyncEnabled
}: ReflectionAppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const session = useDailyReflectionSession({ retainAcrossNavigation: true });
  useInitialEntryRead(pathname === REFLECTION_ROUTES.home && (session.auth.status === "checking"
    || (session.auth.status === "authenticated" && (!session.recordingRecoveryReady
      || session.historyState === "idle" || session.historyState === "loading"))));
  useReflectionIdentity(pathname !== REFLECTION_ROUTES.home || session.auth.status === "checking" ? undefined
    : session.auth.status === "authenticated" ? session.auth.user.id : null);
  const sessionRef = useRef(session);
  const resultArrival = useRef<string | null>(null);
  const content = useRef<HTMLDivElement | null>(null);
  const retryFocus = useRef(false);
  sessionRef.current = session;

  useEffect(() => {
    const id = resultArrival.current;
    if (id && pathname !== REFLECTION_ROUTES.home && pathname !== reflectionSessionPath(id)) {
      resultArrival.current = null;
    }
  }, [pathname]);

  const signingOut = useRef(false);
  useEffect(() => {
    if (session.auth.status !== "anonymous") return;
    if (signingOut.current) {
      router.replace("/date-companion");
      return;
    }
    const returnTo = pathname + window.location.search + window.location.hash;
    router.replace("/date-companion?" + new URLSearchParams({ returnTo }));
  }, [pathname, router, session.auth.status]);

  const accountId = session.auth.status === "authenticated" ? session.auth.user.id : null;
  const handleApiError = useCallback((error: unknown) => {
    if (!(error instanceof DailyReflectionApiError) || error.status !== 401 || hasSessionRecovery()) return false;
    const current = sessionRef.current.auth;
    if (!isRevoking() && current.status === "authenticated" && current.user.id === accountId) void sessionRef.current.initialize();
    return true;
  }, [accountId]);

  const context = useMemo<ReflectionAppContextValue>(() => ({
    browserRecordingEnabled,
    handleApiError,
    resultArrival,
    session,
    toySyncEnabled
  }), [browserRecordingEnabled, handleApiError, session, toySyncEnabled]);

  const cardsSurface = pathname === REFLECTION_ROUTES.cards || pathname.startsWith(`${REFLECTION_ROUTES.cards}/`);
  const memorySurface = pathname === REFLECTION_ROUTES.memory || pathname.startsWith(`${REFLECTION_ROUTES.memory}/`);
  const returnSurface = pathname === REFLECTION_ROUTES.reflect;
  const thinkSurface = pathname === REFLECTION_ROUTES.think;
  const surface = thinkSurface ? "think-a" : returnSurface ? "return-a" : memorySurface ? "memory-a" : cardsSurface ? "cards-a"
    : pathname === REFLECTION_ROUTES.home ? "j-today" : "a-reading";
  const checkingForeground = useForegroundIdentity(session);
  useLayoutEffect(() => {
    if (!retryFocus.current || session.auth.status === "checking") return;
    retryFocus.current = false;
    if (document.activeElement !== document.body) return;
    const target = session.auth.status === "authenticated"
      ? content.current?.querySelector<HTMLElement>("h1") ?? content.current?.querySelector<HTMLElement>("main") ?? content.current
      : document.querySelector<HTMLElement>("[data-reflection-auth=error] button");
    if (target) {
      if (target.tabIndex < 0) target.setAttribute("tabindex", "-1");
      target.focus({ preventScroll: true });
    }
  }, [session.auth.status]);
  if (session.auth.status !== "authenticated") {
    return <ReflectionIdentityBoundary pathname={pathname} auth={session.auth} surface={surface}
      retry={() => { retryFocus.current = true; void session.initialize(); }} />;
  }
  const logout = async () => {
    signingOut.current = true;
    try { await session.logout(); }
    catch (error) { signingOut.current = false; throw error; }
  };

  return (
    <>
      {checkingForeground && <ForegroundIdentityBoundary pathname={pathname} surface={surface} />}
      <div className={checkingForeground ? readingStyles.privatePending : undefined} aria-hidden={checkingForeground || undefined} inert={checkingForeground || undefined}>
        <ReflectionAppContext.Provider value={context}>
          <ReflectionAiReviewProvider accountId={session.auth.user.id} api={aiReviewApi} key={session.auth.user.id}>
            <ReflectionThinkingProvider accountId={session.auth.user.id} api={THINKING_API}>
              <div className={`${styles.reflectionApp} ${readingStyles.shell}`} data-reflection-surface={surface}>
                <ReadingHeader pathname={pathname} user={session.auth.user} logout={logout} />
                <ReflectionThinkingQuickPanel />
                <ReflectionAiReviewCompletionNotice />
                <div ref={content} className={readingStyles.content}><ReturnReadingHandoff>{children}</ReturnReadingHandoff></div>
                <ReadingMobileNav browserRecordingEnabled={browserRecordingEnabled} pathname={pathname} />
              </div>
            </ReflectionThinkingProvider>
          </ReflectionAiReviewProvider>
        </ReflectionAppContext.Provider>
      </div>
    </>
  );
}
