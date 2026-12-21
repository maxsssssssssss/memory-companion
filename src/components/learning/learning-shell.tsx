"use client";

import { useBookIdentity, useInitialEntryRead } from "@/components/product-system/entry-navigation";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { hasSessionRecovery } from "@/lib/client/session-change";
import { createDateCompanionApi } from "@/lib/client/date-companion-api";
import { ProductAccountMenu } from "@/components/product-system/product-account-menu";
import { ProductSwitcher } from "@/components/product-system/product-switcher";
import { ProductState } from "@/components/product-system/product-primitives";
import { LearningSurfaceLoading } from "./learning-text";
import styles from "./learning.module.css";
import { LearningReadingAccount } from "./learning-reading-state";

export function LearningShell({ children, dailyReflectionEnabled }: { children: ReactNode; dailyReflectionEnabled: boolean }) {
  const router = useRouter();
  const api = useMemo(() => createDateCompanionApi(), []);
  const [user, setUser] = useState<Awaited<ReturnType<typeof api.getCurrentUser>>>(null);
  const [error, setError] = useState(false);
  useInitialEntryRead(!user && !error);
  useBookIdentity(error ? null : user?.id);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let latest = 0;
    const check = async () => {
      const ticket = ++latest;
      try {
        const result = await api.getCurrentUser(controller.signal);
        if (controller.signal.aborted || ticket !== latest) return;
        setUser(result);
        setError(false);
        if (!result) {
          const { pathname, search, hash } = window.location;
          router.replace("/date-companion?" + new URLSearchParams({ returnTo: pathname + search + hash }));
        }
      } catch {
        if (!controller.signal.aborted && ticket === latest) setError(true);
      }
    };
    void check();
    if (!hasSessionRecovery()) window.addEventListener("focus", check);
    return () => { controller.abort(); window.removeEventListener("focus", check); };
  }, [api, attempt, router]);
  return (
    <div data-learning-root="" className={styles.app}>
      {user ? <Fragment key={user.id}>
        <header className={styles.shellHeader}>
          <div className={styles.brandGroup}><Link href="/" className={styles.wordmark}>Daily Brief</Link>
            <ProductSwitcher accountId={user.id} currentProduct="learning_organizer" dailyReflectionEnabled={dailyReflectionEnabled} />
          </div>
          <div id="learning-task-bar" className={styles.taskSlot} />
          <Link href="/learning" className={styles.headerList}>我的学习页</Link>
          <ProductAccountMenu accountId={user.id} userLabel={user.name || user.email} onLogout={async () => {
            await api.logout(); setUser(null); router.replace("/date-companion");
          }} />
        </header>
        <main className={styles.main}>
          {error ? <p role="alert">暂时无法刷新登录状态，待保存材料仍在当前页。请检查网络后重试。</p> : null}
          <nav aria-label="学习整理导航"><Link href="/learning">我的学习页</Link></nav>
          <LearningReadingAccount.Provider value={user.id}>{children}</LearningReadingAccount.Provider>
        </main>
      </Fragment> : <main className={styles.main}>
        {error ? <ProductState title="暂时无法确认登录状态" tone="error" action={<button type="button" onClick={() => setAttempt((value) => value + 1)}>重试</button>} />
          : <LearningSurfaceLoading title="正在进入学习整理…" />}
      </main>}
    </div>
  );
}
