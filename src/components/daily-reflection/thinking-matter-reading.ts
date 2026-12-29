import { storeDailyReading } from "@/lib/client/draft-revocation";
import { ThinkingModeSchema, type ThinkingMode } from "@/lib/domain/daily-reflection-thinking";

// Only local input and reading coordinates belong here. The server supplies
// the current discussion, source availability and saved scope on every return.
export type MatterReading = {
  draft: string;
  feedback: boolean;
  feedbackTarget?: { id: string; version: number };
  mode?: ThinkingMode;
  card?: { id: string; version: number };
  newHistory: boolean;
  progressOpen: boolean;
  messageTop: number;
  progressTop: number;
  follow: boolean;
  focus?: string;
  expanded: string[];
  goal?: { text: string; version: number };
  correction?: { text: string; reason: string; question: string; version: number };
  createIntent?: { signature: string; key: string };
  turnIntent?: { signature: string; key: string };
  submitted?: { id: string; version: number; text: string };
};

function key(account: string, matter: string) {
  return `reflection:think:reading:${encodeURIComponent(account)}:${encodeURIComponent(matter)}`;
}

export function readMatterReading(account: string | undefined, matter: string): MatterReading | undefined {
  if (!account) return;
  try {
    const item = JSON.parse(sessionStorage.getItem(key(account, matter)) ?? "null") as MatterReading | null;
    if (item && typeof item.draft === "string" && Array.isArray(item.expanded) && item.expanded.every(part => typeof part === "string")) {
      if (!ThinkingModeSchema.safeParse(item.mode).success) delete item.mode;
      return item;
    }
  } catch { /* Storage may be disabled. */ }
}

export function saveMatterReading(account: string | undefined, matter: string, reading: MatterReading) {
  if (!account) return;
  try { storeDailyReading(key(account, matter), JSON.stringify(reading)); } catch { /* Keep the live view usable. */ }
}

export function clearMatterReading(account: string | undefined, matter: string) {
  if (!account) return;
  try { sessionStorage.removeItem(key(account, matter)); } catch { /* Storage may be disabled. */ }
}
