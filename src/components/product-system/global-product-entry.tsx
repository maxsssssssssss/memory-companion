"use client";

import Link from "next/link";
import { useCallback, useLayoutEffect, useMemo, useState } from "react";

import { spreadFromAuth } from "./auth-spread";
import { EntryWait, useEntryReturn } from "./entry-navigation";
import { ProductAccountMenu } from "./product-account-menu";
import { useProductCapabilities } from "./product-capabilities";
import { PRODUCT_CATALOG, type ProductDefinition, type ProductId } from "./product-catalog";
import { readLastProduct, rememberLastProduct } from "./product-preference";
import { useEntryMotion } from "./use-entry-motion";
import { SpaceEntrySurface } from "./space-entry-surface";
import { GlobalWordmark } from "./global-wordmark";
import styles from "./product-system.module.css";

const summaries: Record<ProductId, string> = {
  date_companion: "珍藏相处的片刻",
  daily_reflection: "理清今天的思绪",
  office_review: "梳理会议与待办",
  learning_organizer: "整理材料，巩固所学"
};

function entryName(product: ProductDefinition) {
  return product.id === "office_review" ? "办公复盘" : product.name;
}

function EntryArrow() {
  return (
    <svg aria-hidden="true" className={styles.entryArrow} viewBox="0 0 30 22" fill="none">
      <path d="M1 11h27m-9-9 9 9-9 9" stroke="currentColor" strokeWidth="1.65" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

// The shared layout retains only public capabilities and dimensions.
type Slots = { account?: number; shortcut?: number };

function AccountContour({ width }: { width?: number }) {
  return (
    <span className={styles.accountContour} style={{ width }} data-account-contour="" aria-hidden="true">
      <span className={styles.accountInitial} />
    </span>
  );
}

function ShortcutContour({ width }: { width?: number }) {
  return (
    <span className={styles.continueLast} style={{ width }} data-recent-contour="" aria-hidden="true">
      <EntryArrow />
    </span>
  );
}

function publicSurface(available: (id: ProductId) => boolean, slots: Slots, recent: boolean) {
  // The four public materials are identical through auth and parallel reads.
  // Keep dimensions live on the separate header and shortcut slots.
  const grid = <EntryGrid available={available} />;
  return (returning: boolean) => (
    <EntryWait>
      <main className={styles.globalEntry}>
        <header className={styles.globalEntryHeader}>
          <GlobalWordmark />
          <AccountContour width={slots.account} />
        </header>
        <section className={styles.globalEntryIntro}>
          <h1>选择一个空间</h1>
          {recent ? <ShortcutContour width={slots.shortcut} /> : returning && <span className={styles.continueLast} />}
        </section>
        {grid}
      </main>
    </EntryWait>
  );
}

export function GlobalProductEntry({
  accountId,
  dailyReflectionEnabled,
  onArrived,
  onLogout,
  userLabel,
  workReviewEnabled
}: Readonly<{
  accountId: string;
  dailyReflectionEnabled: boolean;
  onArrived?: () => void;
  onLogout: () => Promise<void>;
  userLabel: string;
  workReviewEnabled?: boolean;
}>) {
  const capabilities = useProductCapabilities();
  const workReviewAvailable = workReviewEnabled ?? capabilities.workReviewEnabled;
  // The material flight belongs only to this route. The shared pointer and
  // return controllers should not load it on the anonymous entry.
  const arrive = useCallback((home: HTMLElement) => {
    if (onArrived) return spreadFromAuth(home, onArrived);
  }, [onArrived]);
  const root = useEntryMotion(accountId, dailyReflectionEnabled, workReviewAvailable, arrive);
  // The authenticated boundary only mounts this view on the client. Build
  // the optional second row before the return controllers measure the grid.
  const lastProduct = useMemo(() => {
    try { return readLastProduct(accountId); } catch { return null; }
  }, [accountId]);
  const available = useMemo(() => (id: ProductId) => id === "date_companion" || id === "learning_organizer"
    || (id === "daily_reflection" && dailyReflectionEnabled)
    || (id === "office_review" && workReviewAvailable), [dailyReflectionEnabled, workReviewAvailable]);
  const recent = PRODUCT_CATALOG.find(product => product.id === lastProduct && available(product.id));

  const [departing, setDeparting] = useState(false);
  const slots = useMemo<Slots>(() => ({}), [accountId]);
  useLayoutEffect(() => {
    if (departing || !root.current || typeof ResizeObserver === "undefined") return;
    const button = root.current.querySelector("header button");
    const link = root.current.querySelector("[data-continue]");
    const sizes = new ResizeObserver(entries => {
      for (const { target, borderBoxSize } of entries) {
        const width = borderBoxSize?.[0]?.inlineSize;
        if (width) slots[target === button ? "account" : "shortcut"] = width;
      }
    });
    if (button) sizes.observe(button);
    if (link) sizes.observe(link);
    return () => sizes.disconnect();
  }, [root, slots, recent, departing]);
  const surface = useMemo(() => publicSurface(available, slots, Boolean(recent)), [available, slots, recent]);
  const rememberPosition = useEntryReturn(root, accountId, surface);
  const select = (id: ProductId, shortcut: boolean, event: React.MouseEvent<HTMLAnchorElement>) => {
    rememberPosition(id, shortcut, event);
    rememberLastProduct(accountId, id);
  };

  return (
    <main ref={root} className={styles.globalEntry}>
      <header className={styles.globalEntryHeader}>
        <Link aria-label="Daily Brief 产品入口" className={styles.globalWordmark} href="/">
          <span aria-hidden="true">DB</span>
          <b>Daily Brief</b>
        </Link>
        {departing ? <AccountContour width={slots.account} /> :
          <ProductAccountMenu accountId={accountId} onLogout={onLogout} showLabel userLabel={userLabel} />}
      </header>

      <section className={styles.globalEntryIntro}>
        <h1>选择一个空间</h1>
        {recent?.href && (departing ? <ShortcutContour width={slots.shortcut} /> :
          <Link data-continue="" className={styles.continueLast} href={recent.href} onNavigate={() => setDeparting(true)} onClick={event => select(recent.id, true, event)}>
            继续上次使用 · <span>{entryName(recent)}<EntryArrow /></span>
          </Link>
        )}
      </section>

      <EntryGrid available={available} onNavigate={() => setDeparting(true)} onSelect={(id, event) => select(id, false, event)} />
    </main>
  );
}

function EntryGrid({ available, onSelect, onNavigate }: {
  onNavigate?: () => void;
  available: (id: ProductId) => boolean;
  onSelect?: (id: ProductId, event: React.MouseEvent<HTMLAnchorElement>) => void;
}) {
  return (
    <section aria-label="产品空间" className={styles.globalProductGrid}>
      {PRODUCT_CATALOG.map((product) => {
        const { id, href } = product;
        const enabled = href && available(id);
        const contents = (
          <SpaceEntrySurface product={id}>
            <div className={styles.entryCopy}>
              <h2>{entryName(product)}</h2>
              <p>{summaries[id]}</p>
            </div>
            {enabled ? <EntryArrow /> : <small>{href ? "暂未开放" : "开发中"}</small>}
          </SpaceEntrySurface>
        );
        if (!href || !enabled) {
          return (
            <article aria-disabled="true" className={styles.globalProductCard} data-product={id} key={id}>
              {contents}
            </article>
          );
        }
        if (!onSelect) {
          return <div className={styles.globalProductCard} data-product={id} key={id}>{contents}</div>;
        }
        return (
          <Link
            className={styles.globalProductCard}
            data-product={id}
            href={href}
            key={id}
            onNavigate={onNavigate}
            onClick={event => onSelect(id, event)}
          >
            {contents}
          </Link>
        );
      })}
    </section>
  );
}
