import { describe, expect, it, vi } from "vitest";

import { DailyReflectionApiError } from "@/lib/client/daily-reflection-api";
import type { DailyReflectionTranscriptSegmentView, DailyReflectionWorkingCardDetailView } from "@/lib/domain/daily-reflection-api";

import { readingTranscriptLine, saveReflectionReadingCard, verifyReflectionReadingSave } from "./reflection-reading-data";

const segment = {
  id: "segment_canonical_1", uploadId: "upload_canonical", startSeconds: 19.75, endSeconds: 23.125,
  speaker: "Speaker 2", text: "下周三先去看展览。", confidence: 0.9, sceneLabels: [], valueLabels: []
} satisfies DailyReflectionTranscriptSegmentView;

function receipt(status: DailyReflectionWorkingCardDetailView["status"], reflectionId = "reflection_1") {
  const card: DailyReflectionWorkingCardDetailView = {
    id: "card_1", title: "看展览", content: "下周三先去看展览。",
    sourceReflectionIds: [reflectionId], evidenceIds: [segment.id], evidence: [], cardKind: "idea",
    status, importance: 0.5, novelty: 0.5, relatedCardIds: [], tags: [], sourceUnavailable: false,
    visibility: "private", memoryLifecycleStatus: "not_admitted", memoryLifecycleVersion: 0, memoryLifecycleUpdatedAt: null,
    version: status === "saved" ? 2 : 1, createdAt: "2026-11-30T02:00:00.000Z", updatedAt: "2026-11-30T02:02:00.000Z"
  };
  return { card };
}

describe("formal reading result", () => {
  it("renders canonical time, numbered speakers and only confirmed names", () => {
    expect(readingTranscriptLine(segment)).toMatchObject({
      speakerId: "Speaker 2", speakerLabel: "说话人 2", speakerSearchAlias: "Speaker 2", startSeconds: 19.75, endSeconds: 23.125
    });
    const identity = { globalSpeakerId: "speaker_2", displayName: "周小满", confidence: 0.9, identityType: "known_contact" as const };
    expect(readingTranscriptLine({ ...segment, identity: { ...identity, source: "voiceprint" } }).speakerLabel).toBe("说话人 2");
    expect(readingTranscriptLine({ ...segment, identity: { ...identity, source: "manual_mapping" } }).speakerLabel).toBe("周小满");
    expect(readingTranscriptLine({ ...segment, speaker: undefined }).speakerLabel).toBeUndefined();
  });

  it("checks the same real working card after the write reply is lost", async () => {
    const signal = new AbortController().signal;
    const api = {
      saveWorkingCard: vi.fn().mockRejectedValue(new TypeError("terminated transport")),
      getWorkingCard: vi.fn().mockResolvedValue(receipt("saved"))
    };
    expect(await saveReflectionReadingCard(api, "reflection_1", "card_1", 7, signal)).toEqual({ phase: "saved", ...receipt("saved") });
    expect(api.saveWorkingCard).toHaveBeenCalledExactlyOnceWith("reflection_1", "card_1", { expectedVersion: 7 }, signal);
    expect(api.getWorkingCard).toHaveBeenCalledExactlyOnceWith("card_1", signal);
  });

  it("leaves a version conflict retryable without submitting with a guessed version", async () => {
    const signal = new AbortController().signal;
    const api = {
      saveWorkingCard: vi.fn().mockRejectedValue(new DailyReflectionApiError(409, "version_conflict")),
      getWorkingCard: vi.fn().mockResolvedValue(receipt("review_pending"))
    };
    expect(await saveReflectionReadingCard(api, "reflection_1", "card_1", 7, signal)).toMatchObject({ phase: "failed", conflict: true });
    expect(api.saveWorkingCard).toHaveBeenCalledTimes(1);
  });

  it("keeps unknown reads unconfirmed and does not treat another reflection's card as success", async () => {
    const signal = new AbortController().signal;
    const getter = vi.fn()
      .mockRejectedValueOnce(new DailyReflectionApiError(503, "unavailable"))
      .mockResolvedValueOnce(receipt("saved", "reflection_2"))
      .mockResolvedValueOnce(receipt("archived"));
    expect(await verifyReflectionReadingSave({ getWorkingCard: getter }, "reflection_1", "card_1", signal)).toMatchObject({ phase: "unconfirmed" });
    expect(await verifyReflectionReadingSave({ getWorkingCard: getter }, "reflection_1", "card_1", signal)).toMatchObject({ phase: "unconfirmed" });
    expect(await verifyReflectionReadingSave({ getWorkingCard: getter }, "reflection_1", "card_1", signal)).toMatchObject({ phase: "failed", card: { status: "archived" } });
  });
});
