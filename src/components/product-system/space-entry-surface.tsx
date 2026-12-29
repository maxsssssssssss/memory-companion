import { type ReactNode, useId } from "react";

import type { ProductId } from "./product-catalog";
import { letterFold } from "./letter-fold";
import styles from "./space-entry-surface.module.css";

export function DateLetterSurface({ taped = true }: { taped?: boolean }) {
  const id = useId();
  const { turn, lip, shade } = letterFold(0);
  return (
    <div aria-hidden="true" className={styles.letter}>
      {taped && <span className={styles.underleaf} />}
      <span className={styles.sheet} data-sheet="">
        <span className={styles.fibres} />
        <span className={styles.impression} />
      </span>
      {taped && <span className={styles.tape} />}
      <svg className={styles.curlShadow} viewBox="0 0 80 80">
        <path data-shade="" fill="#833a2b" d={shade} />
      </svg>
      <svg className={styles.curl} viewBox="0 0 80 80">
        <defs>
          <path id={`${id}-back`} data-fold="" d={turn} />
          <clipPath id={`${id}-clip`}><use href={`#${id}-back`} /></clipPath>
          <linearGradient id={`${id}-turn`} x1=".08" y1=".92" x2=".77" y2=".23">
            <stop stopColor="#ad564d" />
            <stop offset=".31" stopColor="#d6887d" />
            <stop offset=".54" stopColor="#efb5a8" />
            <stop offset=".69" stopColor="#ffdfd4" />
            <stop offset=".84" stopColor="#ffece1" />
            <stop offset="1" stopColor="#e1a195" />
          </linearGradient>
          <radialGradient id={`${id}-lip`} cx=".49" cy=".45" r=".59">
            <stop offset=".45" stopColor="#af5146" stopOpacity="0" />
            <stop offset=".8" stopColor="#a4473d" stopOpacity=".22" />
            <stop offset="1" stopColor="#7d3027" stopOpacity=".52" />
          </radialGradient>
        </defs>
        <use href={`#${id}-back`} fill={`url(#${id}-turn)`} />
        <use href={`#${id}-back`} fill={`url(#${id}-lip)`} />
        <use data-paper-tone="" href={`#${id}-back`} fill="var(--leaf-tone, #fbf7f2)" opacity="0" />
        <g clipPath={`url(#${id}-clip)`}>
          <image className={styles.grain} href="/companion-home/fiber.webp" x="-96" y="-52" width="218" height="218" />
        </g>
        <path data-lip="" stroke="#fff3e4" strokeOpacity=".46" strokeWidth=".78" fill="none" d={lip} />
      </svg>
    </div>
  );
}

export function DewDrop({ size }: { size: "large" | "medium" | "small" }) {
  const id = useId();
  return (
    <svg className={styles.drop} data-dew={size} viewBox="0 0 100 100">
      <defs>
        <radialGradient id={`${id}-lens`} cx=".55" cy=".81" r=".84">
          <stop stopColor="white" stopOpacity=".99" />
          <stop offset=".29" stopColor="#fcfff9" stopOpacity=".85" />
          <stop offset=".59" stopColor="#c9efce" stopOpacity=".36" />
          <stop offset=".86" stopColor="#77c68b" stopOpacity=".65" />
          <stop offset="1" stopColor="#3b9c58" stopOpacity=".91" />
        </radialGradient>
        <linearGradient id={`${id}-rim`} x1=".35" y1="0" x2=".63" y2="1">
          <stop stopColor="#35984c" />
          <stop offset=".37" stopColor="#e5ffda" stopOpacity=".5" />
          <stop offset=".88" stopColor="#fff" />
          <stop offset="1" stopColor="#edffdd" />
        </linearGradient>
      </defs>
      <circle cx="50" cy="50" r="48" fill={`url(#${id}-lens)`} stroke={`url(#${id}-rim)`} strokeWidth="2" />
      <path className={styles.sheen} fill="#fff" d="M18 35C21 17 46 6 56 15Q61 19 54 21C35 23 31 32 22 36Q17 39 18 35Z" />
      <path stroke="#f4fff2" strokeWidth="2" opacity=".8" fill="none" d="M12 27C29-.5 74-3 89 31M87 38Q96 50 88 64" />
      <path className={styles.caustic} fill="#fff" opacity=".72" d="M15 72C32 84 69 78 90 55C85 95 39 112 15 72Z" />
    </svg>
  );
}

function ReflectionGlassSurface() {
  return (
    <div aria-hidden="true" className={styles.glass}>
      <span className={styles.pane} />
      <span className={styles.glint} />
      <span className={styles.refraction} />
      <span className={styles.reflection} />
      <DewDrop size="large" />
      <DewDrop size="medium" />
      <DewDrop size="small" />
    </div>
  );
}

export function ArchiveIndex({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="0 0 110 42" preserveAspectRatio="none">
      <path fill="currentColor" d="M0 42V19Q0 16 4 13C8 10 7 0 19 0H84C101 0 93 21 110 23V42Z" />
    </svg>
  );
}

function WorkArchiveSurface() {
  return (
    <div aria-hidden="true" className={styles.archive}>
      <span className={styles.backboard} />
      <span data-file-rear="" className={styles.firstPage} />
      <span data-file-front="" className={styles.secondPage} />
      <ArchiveIndex className={styles.indexTab} />
      <span className={styles.paperShadow} />
      <span data-file-board="" className={styles.front} />
    </div>
  );
}

function LearningBookSurface({ children }: { children: ReactNode }) {
  // The printed elements and the board share one projection. The binding
  // belongs to the stationary block, above the left edge of the board.
  return (
    <>
      <div aria-hidden="true" className={styles.book}>
        <span className={styles.pages} />
        <span className={styles.flyleaf} />
        <span className={styles.spine} />
      </div>
      <div data-book-board="" className={styles.cover}>
        <div className={styles.printFace}>
          <span aria-hidden="true" className={styles.weave}>
            <span className={styles.deboss} />
          </span>
          {children}
        </div>
        <span aria-hidden="true" className={styles.foreEdge} />
        <span aria-hidden="true" className={styles.pastedown} />
      </div>
      <span aria-hidden="true" className={styles.joint} />
    </>
  );
}

export function SpaceEntrySurface({ product, children }: { product: ProductId; children: ReactNode }) {
  if (product === "learning_organizer") return <LearningBookSurface>{children}</LearningBookSurface>;
  const Surface = {
    date_companion: DateLetterSurface,
    daily_reflection: ReflectionGlassSurface,
    office_review: WorkArchiveSurface
  }[product];
  return <><Surface />{children}</>;
}
