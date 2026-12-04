import { DailyReflectionApiError, type DailyReflectionApi } from "@/lib/client/daily-reflection-api";
import type {
  DailyReflectionCardView,
  DailyReflectionDetailResponse,
  DailyReflectionTranscriptSegmentView,
  DailyReflectionWorkingCardDetailView
} from "@/lib/domain/daily-reflection-api";
import type { CompanionTranscriptLine } from "../date-companion/companion-transcript";

export const readingSourceLabels = {
  user_reflection: "我自己的复盘",
  direct_conversation: "我和其他人的真实交流",
  unknown: "来源未确认"
} as const;

export type ReadingSavePhase = "pending" | "saving" | "saved" | "failed" | "unconfirmed";
export type ReadingSaveResult = Readonly<{
  phase: Exclude<ReadingSavePhase, "saving">;
  card?: DailyReflectionWorkingCardDetailView;
  conflict?: boolean;
  unauthorized?: boolean;
  written?: boolean;
}>;

type ReadApi = Pick<DailyReflectionApi, "getWorkingCard">;
type SaveApi = ReadApi & Pick<DailyReflectionApi, "saveWorkingCard">;

export function readingTranscriptLine(segment: DailyReflectionTranscriptSegmentView): CompanionTranscriptLine {
  const { id, uploadId, speaker, identity, startSeconds, endSeconds, text } = segment;
  const confirmedName = identity?.source === "manual_mapping" ? identity.displayName?.trim() : undefined;
  const rawLabel = speaker?.trim();
  const numbered = rawLabel?.match(/^speaker[\s_-]+(\d+)$/iu);
  return {
    id,
    uploadId,
    speakerId: speaker,
    speakerLabel: confirmedName || (numbered ? `说话人 ${numbered[1]}` : rawLabel),
    speakerSearchAlias: numbered ? rawLabel : undefined,
    startSeconds,
    endSeconds,
    text
  };
}

export function readingSourceLines(detail: DailyReflectionDetailResponse) {
  const uploadId = detail.processingPlan?.uploadId;
  if (!uploadId || detail.upload?.id !== uploadId) return [];
  return detail.segments.filter((segment) => segment.uploadId === uploadId).map(readingTranscriptLine);
}

export function readingDisplayText(card: DailyReflectionCardView) {
  return { title: card.userTitle ?? card.proposedTitle, text: card.userText ?? card.proposedText };
}

export function confirmsReadingWorkingCard(
  card: DailyReflectionWorkingCardDetailView,
  reflectionId: string,
  cardId: string
) {
  return card.id === cardId && card.sourceReflectionIds.includes(reflectionId);
}

export async function verifyReflectionReadingSave(
  api: ReadApi,
  reflectionId: string,
  cardId: string,
  signal: AbortSignal
): Promise<ReadingSaveResult> {
  try {
    const { card } = await api.getWorkingCard(cardId, signal);
    if (!confirmsReadingWorkingCard(card, reflectionId, cardId)) return { phase: "unconfirmed" };
    if (card.status === "saved") return { phase: "saved", card };
    if (card.status === "archived" || card.status === "removed") return { phase: "failed", card };
    // This is current server state. The same versioned save can safely be retried
    // even if an earlier POST finishes after this GET.
    return { phase: "pending", card };
  } catch (error) {
    return {
      phase: "unconfirmed",
      unauthorized: error instanceof DailyReflectionApiError && error.status === 401
    };
  }
}

export async function saveReflectionReadingCard(
  api: SaveApi,
  reflectionId: string,
  cardId: string,
  expectedVersion: number,
  signal: AbortSignal
): Promise<ReadingSaveResult> {
  try {
    const { card } = await api.saveWorkingCard(reflectionId, cardId, { expectedVersion }, signal);
    if (confirmsReadingWorkingCard(card, reflectionId, cardId) && card.status === "saved") {
      return { phase: "saved", card, written: true };
    }
  } catch (error) {
    if (signal.aborted) return { phase: "unconfirmed" };
    if (error instanceof DailyReflectionApiError) {
      if (error.status === 401) return { phase: "unconfirmed", unauthorized: true };
      if (error.status === 409) {
        const result = await verifyReflectionReadingSave(api, reflectionId, cardId, signal);
        if (result.phase === "saved" || result.unauthorized) return result;
        return { ...result, phase: "failed", conflict: error.code === "version_conflict" };
      }
      if ([400, 403, 404, 422].includes(error.status)) return { phase: "failed" };
    }
  }
  return verifyReflectionReadingSave(api, reflectionId, cardId, signal);
}
