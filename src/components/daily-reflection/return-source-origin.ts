import { keepThinkOrigin, readThinkOrigin, thinkOriginPath, type ThinkOrigin } from "./thinking-source-origin";

type Query = Record<string, string | string[] | undefined>;
export type ReturnOrigin = { kind: "return"; scope: "daily" | "weekly"; date?: string; endDate?: string };
export type CardOrigin = ThinkOrigin | ReturnOrigin;

export function readReturnOrigin(query?: Query): ReturnOrigin | undefined {
  const scope = query?.fromReturn;
  if (scope !== "daily" && scope !== "weekly") return;
  const date = (value: Query[string]) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(value) ? value : undefined;
  return { kind: "return", scope, date: date(query?.date), endDate: date(query?.endDate) };
}

export function readCardOrigin(query?: Query): CardOrigin | undefined {
  return readThinkOrigin(query) ?? readReturnOrigin(query);
}

function rangeParams(origin: ReturnOrigin, field: "fromReturn" | "scope") {
  const query = new URLSearchParams({ [field]: origin.scope });
  if (origin.date) query.set("date", origin.date);
  if (origin.endDate) query.set("endDate", origin.endDate);
  return query;
}

export function cardOriginPath(origin: CardOrigin) {
  return origin.kind === "return" ? `/reflection/reflect?${rangeParams(origin, "scope")}` : thinkOriginPath(origin);
}

export function keepCardOrigin(href: string, origin?: CardOrigin) {
  if (origin?.kind !== "return") return keepThinkOrigin(href, origin);
  return href + (href.includes("?") ? "&" : "?") + rangeParams(origin, "fromReturn");
}
