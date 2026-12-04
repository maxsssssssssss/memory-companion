import type { DailyReflectionWorkingCardView } from "@/lib/domain/daily-reflection-api";
import type { DailyReflectionWorkingCardKind } from "@/lib/domain/daily-reflection-working-card";

import styles from "./card-look.module.css";

const iconPaths = {
  arrow: "M3.75 12h16.5m-6-6 6 6-6 6",
  back: "M20.25 12H3.75m6-6-6 6 6 6",
  search: "M19 10.75a8.25 8.25 0 1 1-16.5 0 8.25 8.25 0 0 1 16.5 0ZM17 17l4 4",
  sliders: "M2 6h11m4 0h5M2 12h4m4 0h12M2 18h11m4 0h5M16 6a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Zm-6.5 6a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Zm6.5 6a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Z",
  chevron: "m5.5 9 6.5 6.5L18.5 9",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  edit: "m14.5 5 4.5 4.5M4 20l4.8-1 12-12a1.8 1.8 0 0 0 0-2.55l-1.25-1.25a1.8 1.8 0 0 0-2.55 0l-12 12L4 20Z",
  close: "m6 6 12 12M18 6 6 18"
};

export function CardIcon({ name }: Readonly<{ name: keyof typeof iconPaths }>) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth={name === "more" ? 2.7 : 1.65} strokeLinecap="round" strokeLinejoin="round">
    <path d={iconPaths[name]} />
  </svg>;
}

const titleWords = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("zh-CN", { granularity: "word" }) : null;

export function CardTitleText({ title }: Readonly<{ title: string }>) {
  if (!titleWords) return title;
  return Array.from(titleWords.segment(title), ({ index, segment }) => /^\p{Script=Han}{2,8}$/u.test(segment)
    ? <span className={styles["cards-title-word"]} key={index}>{segment}</span>
    : segment);
}

const dateFormatter = new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", day: "2-digit" });

export function CardDate({ card, full = false }: Readonly<{
  card: Pick<DailyReflectionWorkingCardView, "updatedAt" | "createdAt">;
  full?: boolean;
}>) {
  const updated = card.updatedAt !== card.createdAt;
  const value = updated ? card.updatedAt : card.createdAt;
  const date = dateFormatter.format(new Date(value)).replaceAll("-", ".");
  return <time dateTime={value}>{updated ? "更新于" : "创建于"} {full ? date : date.slice(5)}</time>;
}

export const cardKinds = { insight: "洞察", question: "问题", decision: "决定", action: "行动" } as const;

export function cardKindLabel(kind: DailyReflectionWorkingCardKind) {
  return kind === "idea" || kind === "event" ? cardKinds.insight : cardKinds[kind];
}
