import { storeDailyReading } from "@/lib/client/draft-revocation";
import { z } from "zod";

import type { DailyReflectionWorkingCardDetailView } from "@/lib/domain/daily-reflection-api";

import { defaultCardLibraryFilters, type CardLibraryFilters } from "./card-library-view";
import type { CardReaderDraft } from "./card-reader-view";

export const CARD_PAGE_SIZE = 24;
const draftText = { title: z.string().max(240), content: z.string().max(20_000) };
const submittedEdit = z.object({ ...draftText, baseVersion: z.number().int().nonnegative() });
const libraryState = z.object({
  filters: z.object({
    kind: z.enum(["all", "insight", "question", "decision", "action"]),
    query: z.string().max(200), status: z.enum(["saved", "archived", "removed"]),
    period: z.enum(["all", "30d"]), sort: z.enum(["updated_desc", "created_desc", "created_asc", "title_asc"])
  }),
  viewed: z.number().int().min(CARD_PAGE_SIZE),
  listY: z.number().nonnegative(),
  reading: z.record(z.string(), z.object({ y: z.number().nonnegative(), quotes: z.boolean(),
    focusQuoteId: z.string().optional(), focusMemorySource: z.boolean().optional(), openingHeight: z.number().positive().optional() })),
  drafts: z.record(z.string(), submittedEdit.extend({
    pending: submittedEdit.optional(),
    selection: z.object({ field: z.enum(["title", "content"]), start: z.number().int().nonnegative(),
      end: z.number().int().nonnegative(), direction: z.enum(["forward", "backward", "none"]) }).optional()
  }))
});

export type CardLibrarySession = z.infer<typeof libraryState>;
export type SubmittedCardEdit = z.infer<typeof submittedEdit>;

function sessionKey(accountId: string) {
  return `daily-reflection:cards-a:${encodeURIComponent(accountId)}:v1`;
}

export function readCardLibrarySession(accountId?: string) {
  if (accountId && typeof window !== "undefined") {
    try {
      const json = sessionStorage.getItem(sessionKey(accountId));
      if (json) {
        const parsed = libraryState.safeParse(JSON.parse(json));
        if (parsed.success) return { value: parsed.data, restored: true };
      }
    } catch { /* An unavailable or older storage entry does not block reading. */ }
  }
  const value: CardLibrarySession = { filters: defaultCardLibraryFilters, viewed: CARD_PAGE_SIZE, listY: 0, reading: {}, drafts: {} };
  return { value, restored: false };
}

export function storeCardLibrarySession(accountId: string | undefined, value: CardLibrarySession) {
  if (accountId) {
    try { storeDailyReading(sessionKey(accountId), JSON.stringify(value)); }
    catch { /* Keep the in-memory reading state if storage is unavailable. */ }
  }
}

export function sameCardText(a: CardReaderDraft, b: CardReaderDraft) {
  return a.title.trim() === b.title.trim() && a.content.trim() === b.content.trim();
}

export function cardSaveOutcome(card: DailyReflectionWorkingCardDetailView, edit: SubmittedCardEdit) {
  if (card.version === edit.baseVersion + 1 && sameCardText(card, edit)) return "applied";
  return card.version === edit.baseVersion ? "unchanged" : "conflict";
}

export function sameCardFilters(first: CardLibraryFilters, second: CardLibraryFilters) {
  return first.kind === second.kind && first.query === second.query && first.status === second.status
    && first.period === second.period && first.sort === second.sort;
}
