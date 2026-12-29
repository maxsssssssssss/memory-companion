import { storeDailyReading } from "@/lib/client/draft-revocation";
import { ThinkingModeSchema, type ThinkingMode } from "@/lib/domain/daily-reflection-thinking";

type ConversationReading = {
  draft?: string;
  mode?: ThinkingMode;
  source?: { expanded: string[]; trigger: string; scrollTop: number; pageTop: number };
};

/** Only private UI state belongs here. Replies and their sources always come from the service. */
export function conversationReadingKey(accountId?: string, conversationId?: string) {
  if (!accountId || !conversationId) return null;
  return `daily-brief.thinking-reading.v1:${encodeURIComponent(accountId)}:${encodeURIComponent(conversationId)}`;
}

export function readConversationReading(key: string | null): ConversationReading {
  if (!key || typeof window === "undefined") return {};
  try {
    const raw = JSON.parse(sessionStorage.getItem(key) ?? "{}");
    const mode = ThinkingModeSchema.safeParse(raw.mode);
    const source = raw.source;
    return {
      draft: typeof raw.draft === "string" ? raw.draft.slice(0, 8_000) : undefined,
      mode: mode.success ? mode.data : undefined,
      source: source && Array.isArray(source.expanded) && source.expanded.every((id: unknown) => typeof id === "string")
        && typeof source.trigger === "string" && Number.isFinite(source.scrollTop) && Number.isFinite(source.pageTop)
        ? source : undefined
    };
  } catch { return {}; }
}

export function updateConversationReading(key: string | null, next: Partial<ConversationReading>) {
  if (!key || typeof window === "undefined") return;
  try { storeDailyReading(key, JSON.stringify({ ...readConversationReading(key), ...next })); }
  catch { /* Private storage can be unavailable. The live conversation still works. */ }
}
