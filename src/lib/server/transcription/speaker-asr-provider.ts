import { randomUUID } from "crypto";
import { z } from "zod";
import type { TranscriptSegment } from "@/lib/domain/types";
import { classifySegment } from "@/lib/processing/classifier";
import {
  createTranscriptionAudioAccessCapability,
  DAILY_REFLECTION_AUDIO_CAPABILITY_SECRET_ENV,
  getDailyReflectionAudioCapabilitySecret,
  getWorkReviewAudioCapabilitySecret,
  TRANSCRIPTION_AUDIO_ACCESS_PURPOSE,
  TRANSCRIPTION_AUDIO_ACCESS_TTL_SECONDS,
  WORK_REVIEW_AUDIO_CAPABILITY_SECRET_ENV
} from "./audio-access-capability";
import { ChunkTranscriptionError, type ChunkTranscriptionAdapter } from "./chunks/adapter";
import { createTranscriptChunkFromLocalSegments } from "./chunks/transcript-merge";
import type { AudioAccessPolicy, TranscriptionProvider } from "./provider";

const SpeakerAsrTimestampPointSchema = z.object({
  start: z.number().finite().nullable().optional(),
  end: z.number().finite().nullable().optional()
}).passthrough();

const SpeakerAsrSentenceSchema = z.object({
  text: z.string().nullable().optional(),
  timestamp: z.array(SpeakerAsrTimestampPointSchema).nullable().optional(),
  timestamps: z.union([
    z.array(SpeakerAsrTimestampPointSchema),
    SpeakerAsrTimestampPointSchema
  ]).nullable().optional(),
  language: z.string().nullable().optional(),
  emotion: z.string().nullable().optional(),
  event: z.string().nullable().optional()
}).passthrough();

const SpeakerAsrResultDataSchema = z.object({
  asr_result: z.object({
    detected_language: z.string().nullable().optional(),
    total_sentences: z.number().int().nonnegative().nullable().optional(),
    sentences: z.array(SpeakerAsrSentenceSchema).nullable().optional()
  }).passthrough().nullable().optional(),
  speaker_result: z.array(z.object({
    speaker: z.string().nullable().optional(),
    text: z.string().nullable().optional()
  }).passthrough()).nullable().optional()
}).passthrough();

const SpeakerAsrResponseSchema = z.object({
  code: z.number().finite().nullable().optional(),
  message: z.string().nullable().optional(),
  data: SpeakerAsrResultDataSchema.nullable().optional()
}).passthrough();

type SpeakerAsrSubmitResponse = z.infer<typeof SpeakerAsrResponseSchema>;
type SpeakerAsrQueryResponse = SpeakerAsrSubmitResponse;
type SpeakerAsrSentence = z.infer<typeof SpeakerAsrSentenceSchema>;
type SpeakerAsrResultData = z.infer<typeof SpeakerAsrResultDataSchema>;

const BASE_URL_ENV = "SPEAKER_ASR_BASE_URL";
const AUDIO_BASE_URL_ENV = "SPEAKER_ASR_AUDIO_BASE_URL";
const AUDIO_URL_TEMPLATE_ENV = "SPEAKER_ASR_AUDIO_URL_TEMPLATE";
const AUDIO_ACCESS_TOKEN_ENV = "SPEAKER_ASR_AUDIO_ACCESS_TOKEN";
const SPEAKER_COUNT_ENV = "SPEAKER_ASR_SPEAKER";
const LANGUAGE_ENV = "SPEAKER_ASR_LANGUAGE";
const TIMEOUT_MS_ENV = "SPEAKER_ASR_TIMEOUT_MS";
const POLL_INTERVAL_MS_ENV = "SPEAKER_ASR_POLL_INTERVAL_MS";
const EMPTY_RESULT_GRACE_MS_ENV = "SPEAKER_ASR_EMPTY_RESULT_GRACE_MS";
const DEFAULT_LANGUAGE = "cn";
const DEFAULT_SPEAKER_COUNT = 0;
const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
const DEFAULT_POLL_INTERVAL_MS = 2_000;
const DEFAULT_EMPTY_RESULT_GRACE_MS = 30_000;
const SAFE_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

function readStringEnv(name: string) {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

function readNumberEnv(name: string, defaultValue: number) {
  const value = readStringEnv(name);
  if (!value) {
    return defaultValue;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : defaultValue;
}

function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ChunkTranscriptionError("speaker_asr_aborted", "speaker-asr request was aborted", true));
      return;
    }
    const timeout = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timeout);
        reject(new ChunkTranscriptionError("speaker_asr_aborted", "speaker-asr request was aborted", true));
      },
      { once: true }
    );
  });
}

function trimBaseUrl(url: string) {
  return url.replace(/\/+$/, "");
}

function requireBaseUrl() {
  const baseUrl = readStringEnv(BASE_URL_ENV);
  if (!baseUrl) {
    throw new Error(`${BASE_URL_ENV} is required when using speaker-asr transcription provider`);
  }

  return trimBaseUrl(baseUrl);
}

function getSpeakerCount() {
  const speakerCount = readNumberEnv(SPEAKER_COUNT_ENV, DEFAULT_SPEAKER_COUNT);
  if (speakerCount === -1 || speakerCount === 0 || (speakerCount >= 1 && speakerCount <= 10)) {
    return speakerCount;
  }

  return DEFAULT_SPEAKER_COUNT;
}

function getLanguageList() {
  const rawLanguage = readStringEnv(LANGUAGE_ENV) ?? DEFAULT_LANGUAGE;
  return rawLanguage
    .split(",")
    .map((language) => language.trim())
    .filter(Boolean);
}

function parseUserIdFromUploadPath(filePath: string) {
  const parts = filePath.split(/[\\/]+/);
  const usersIndex = parts.lastIndexOf("users");
  const userId = usersIndex >= 0 ? parts[usersIndex + 1] : undefined;

  return userId && SAFE_ID_PATTERN.test(userId) ? userId : undefined;
}

function appendChunkId(url: string, chunkId: string | undefined) {
  if (!chunkId) {
    return url;
  }
  const parsed = new URL(url);
  parsed.searchParams.set("chunkId", chunkId);
  return parsed.toString();
}

function appendTranscriptionCapability(input: {
  url: string;
  secret: string;
  userId: string;
  uploadId: string;
  chunkId?: string;
}) {
  const parsed = new URL(input.url);
  const expiresAtSeconds = Math.floor(Date.now() / 1_000)
    + TRANSCRIPTION_AUDIO_ACCESS_TTL_SECONDS;
  parsed.searchParams.set("purpose", TRANSCRIPTION_AUDIO_ACCESS_PURPOSE);
  parsed.searchParams.set("expires", String(expiresAtSeconds));
  parsed.searchParams.set(
    "capability",
    createTranscriptionAudioAccessCapability(input.secret, {
      ...input,
      expiresAtSeconds
    })
  );
  if (input.chunkId) parsed.searchParams.set("chunkId", input.chunkId);
  return parsed.toString();
}

type SpeakerAsrAudioInput = {
  uploadId: string;
  filePath: string;
  userId?: string;
  chunkId?: string;
  audioAccessPolicy?: AudioAccessPolicy;
};

function buildLegacyAudioUrl(input: SpeakerAsrAudioInput, userId: string | undefined) {
  const accessToken = readStringEnv(AUDIO_ACCESS_TOKEN_ENV);
  const template = readStringEnv(AUDIO_URL_TEMPLATE_ENV);

  if (template) {
    if (input.chunkId && !template.includes("{chunkId}")) {
      throw new ChunkTranscriptionError(
        "speaker_asr_chunk_url_template_invalid",
        `${AUDIO_URL_TEMPLATE_ENV} must include {chunkId} for chunked transcription`,
        false
      );
    }
    if (template.includes("{token}") && !accessToken) {
      throw new Error(
        `${AUDIO_ACCESS_TOKEN_ENV} is required by ${AUDIO_URL_TEMPLATE_ENV}`
      );
    }
    return template
      .replaceAll("{uploadId}", encodeURIComponent(input.uploadId))
      .replaceAll("{userId}", encodeURIComponent(userId ?? ""))
      .replaceAll("{chunkId}", encodeURIComponent(input.chunkId ?? ""))
      .replaceAll("{token}", encodeURIComponent(accessToken ?? ""));
  }

  const audioBaseUrl = readStringEnv(AUDIO_BASE_URL_ENV);
  if (!audioBaseUrl || !accessToken || !userId) {
    throw new Error(
      `${AUDIO_BASE_URL_ENV}, ${AUDIO_ACCESS_TOKEN_ENV}, and a user-scoped upload file path are required to build speaker-asr audio_url`
    );
  }

  const url = `${trimBaseUrl(audioBaseUrl)}/api/internal/audio/${encodeURIComponent(userId)}/${encodeURIComponent(input.uploadId)}?token=${encodeURIComponent(accessToken)}`;
  return appendChunkId(url, input.chunkId);
}

function buildCapabilityAudioUrl(
  input: SpeakerAsrAudioInput,
  userId: string | undefined,
  capabilitySecret: string | undefined,
  capabilitySecretEnv: string
) {
  const template = readStringEnv(AUDIO_URL_TEMPLATE_ENV);

  if (template) {
    if (template.includes("{token}")) {
      throw new ChunkTranscriptionError(
        "speaker_asr_audio_url_template_secret_exposure",
        `${AUDIO_URL_TEMPLATE_ENV} must not contain {token}`,
        false
      );
    }
    if (input.chunkId && !template.includes("{chunkId}")) {
      throw new ChunkTranscriptionError(
        "speaker_asr_chunk_url_template_invalid",
        `${AUDIO_URL_TEMPLATE_ENV} must include {chunkId} for chunked transcription`,
        false
      );
    }
    const expanded = template
      .replaceAll("{uploadId}", encodeURIComponent(input.uploadId))
      .replaceAll("{userId}", encodeURIComponent(userId ?? ""))
      .replaceAll("{chunkId}", encodeURIComponent(input.chunkId ?? ""));
    return capabilitySecret && userId
      ? appendTranscriptionCapability({
        url: expanded,
        secret: capabilitySecret,
        userId,
        uploadId: input.uploadId,
        ...(input.chunkId ? { chunkId: input.chunkId } : {})
      })
      : (() => {
        throw new Error(
          `${capabilitySecretEnv} and a user-scoped upload file path are required to build speaker-asr audio_url`
        );
      })();
  }

  const audioBaseUrl = readStringEnv(AUDIO_BASE_URL_ENV);
  if (!audioBaseUrl || !capabilitySecret || !userId) {
    throw new Error(
      `${AUDIO_BASE_URL_ENV}, ${capabilitySecretEnv}, and a user-scoped upload file path are required to build speaker-asr audio_url`
    );
  }

  const url = `${trimBaseUrl(audioBaseUrl)}/api/internal/audio/${encodeURIComponent(userId)}/${encodeURIComponent(input.uploadId)}`;
  return appendTranscriptionCapability({
    url: appendChunkId(url, input.chunkId),
    secret: capabilitySecret,
    userId,
    uploadId: input.uploadId,
    ...(input.chunkId ? { chunkId: input.chunkId } : {})
  });
}

function buildAudioUrl(input: SpeakerAsrAudioInput) {
  const userId = input.userId ?? parseUserIdFromUploadPath(input.filePath);
  const policy = input.audioAccessPolicy ?? "legacy_bearer";
  if (policy === "daily_reflection_capability") {
    return buildCapabilityAudioUrl(
      input,
      userId,
      getDailyReflectionAudioCapabilitySecret(),
      DAILY_REFLECTION_AUDIO_CAPABILITY_SECRET_ENV
    );
  }
  if (policy === "work_review_capability") {
    return buildCapabilityAudioUrl(
      input,
      userId,
      getWorkReviewAudioCapabilitySecret(),
      WORK_REVIEW_AUDIO_CAPABILITY_SECRET_ENV
    );
  }
  return buildLegacyAudioUrl(input, userId);
}

async function parseJsonResponse(response: Response): Promise<SpeakerAsrSubmitResponse> {
  const rawBody = await response.text();
  if (!rawBody) {
    return {};
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    throw new ChunkTranscriptionError(
      "speaker_asr_invalid_response",
      "speaker-asr provider returned an invalid response",
      false
    );
  }
  const parsed = SpeakerAsrResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new ChunkTranscriptionError(
      "speaker_asr_invalid_response",
      "speaker-asr provider returned an invalid response",
      false
    );
  }
  return parsed.data;
}

function assertAccepted(payload: SpeakerAsrSubmitResponse, action: "submit" | "query") {
  if (payload.code !== 0) {
    throw new ChunkTranscriptionError(
      `speaker_asr_${action}_failed`,
      `speaker-asr ${action} failed: code=${payload.code ?? "unknown"} message=${payload.message ?? "unknown"}`,
      true
    );
  }
}

function isRetryableHttpStatus(status: number) {
  return status === 408 || status === 429 || status >= 500;
}

async function submitSpeakerAsr(input: {
  audioUrl?: string;
  uploadId: string;
  recordId?: string;
  filePath: string;
  userId?: string;
  chunkId?: string;
  audioAccessPolicy?: AudioAccessPolicy;
  reqId: string;
  signal?: AbortSignal;
}) {
  const response = await fetch(`${requireBaseUrl()}/api/ai/non-realtime-asr`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: input.signal,
    body: JSON.stringify({
      req_id: input.reqId,
      audio_url: input.audioUrl ?? buildAudioUrl(input),
      record_id: input.recordId ?? input.uploadId,
      user_id: input.userId ?? parseUserIdFromUploadPath(input.filePath) ?? input.uploadId,
      language: getLanguageList(),
      speaker: getSpeakerCount()
    })
  });
  const payload = await parseJsonResponse(response);

  if (!response.ok) {
    throw new ChunkTranscriptionError(
      "speaker_asr_submit_http",
      `speaker-asr submit failed: http=${response.status} message=${payload.message ?? response.statusText}`,
      isRetryableHttpStatus(response.status)
    );
  }
  assertAccepted(payload, "submit");

  return payload;
}

async function querySpeakerAsr(reqId: string, signal?: AbortSignal) {
  const response = await fetch(`${requireBaseUrl()}/api/ai/non-realtime-asr/query?reqid=${encodeURIComponent(reqId)}`, {
    signal
  });
  const payload: SpeakerAsrQueryResponse = await parseJsonResponse(response);

  if (!response.ok) {
    throw new ChunkTranscriptionError(
      "speaker_asr_query_http",
      `speaker-asr query failed: http=${response.status} message=${payload.message ?? response.statusText}`,
      isRetryableHttpStatus(response.status)
    );
  }

  return payload;
}

function hasUsableSpeakerAsrResult(data: SpeakerAsrResultData | null | undefined) {
  const hasSentence = data?.asr_result?.sentences?.some(
    (sentence) => Boolean(sentence.text?.trim())
  );
  const hasSpeakerText = data?.speaker_result?.some(
    (item) => Boolean(item.text?.trim())
  );
  return Boolean(hasSentence || hasSpeakerText);
}

async function waitForSpeakerAsr(
  reqId: string,
  signal?: AbortSignal,
  initialEmptyResultAt?: number
) {
  const startedAt = Date.now();
  const timeoutMs = Math.max(30_000, readNumberEnv(TIMEOUT_MS_ENV, DEFAULT_TIMEOUT_MS));
  const pollIntervalMs = Math.max(500, readNumberEnv(POLL_INTERVAL_MS_ENV, DEFAULT_POLL_INTERVAL_MS));
  const emptyResultGraceMs = Math.max(
    500,
    readNumberEnv(EMPTY_RESULT_GRACE_MS_ENV, DEFAULT_EMPTY_RESULT_GRACE_MS)
  );
  let emptyResultAt = initialEmptyResultAt;

  while (Date.now() - startedAt <= timeoutMs) {
    const payload = await querySpeakerAsr(reqId, signal);
    if (payload.code === 0 && hasUsableSpeakerAsrResult(payload.data)) {
      return payload.data ?? {};
    }
    if (payload.code === 0) {
      emptyResultAt ??= Date.now();
      if (Date.now() - emptyResultAt >= emptyResultGraceMs) {
        throw new ChunkTranscriptionError(
          "speaker_asr_empty_transcript",
          `speaker-asr provider returned no transcript text after ${emptyResultGraceMs}ms grace`,
          true
        );
      }
      await sleep(pollIntervalMs, signal);
      continue;
    }
    if (payload.code === 2) {
      await sleep(pollIntervalMs, signal);
      continue;
    }

    throw new ChunkTranscriptionError(
      "speaker_asr_query_failed",
      `speaker-asr query failed: code=${payload.code ?? "unknown"} message=${payload.message ?? "unknown"}`,
      true
    );
  }

  throw new ChunkTranscriptionError(
    "speaker_asr_query_timeout",
    `speaker-asr query timed out after ${timeoutMs}ms`,
    true
  );
}

function normalizeText(text: string) {
  return text.replace(/\s+/g, "").replace(/[，。！？；、,.!?;:"“”‘’'（）()]/g, "").trim();
}

function timestampRange(sentence: SpeakerAsrSentence, fallbackIndex: number) {
  const rawTimestamps = sentence.timestamp ?? sentence.timestamps;
  const points = Array.isArray(rawTimestamps)
    ? rawTimestamps
    : rawTimestamps && typeof rawTimestamps === "object"
      ? [rawTimestamps]
      : [];
  const starts = points.map((point) => point.start).filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  const ends = points.map((point) => point.end).filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  const startMs = starts.length > 0 ? Math.min(...starts) : fallbackIndex * 1_000;
  const endMs = ends.length > 0 ? Math.max(...ends) : startMs + 1_000;
  const startSeconds = Math.max(0, startMs / 1_000);
  const endSeconds = Math.max(startSeconds + 0.1, endMs / 1_000);

  return { startSeconds, endSeconds };
}

function speakerMatcher(
  speakerResult: NonNullable<SpeakerAsrResultData["speaker_result"]>,
  keepUnmatchedLabel: boolean
) {
  const spans = speakerResult
    .map((item) => ({
      speaker: item.speaker?.trim() || undefined,
      remainingText: normalizeText(item.text ?? "")
    }))
    .filter((item) => item.speaker && item.remainingText.length > 0);
  let cursor = 0;

  return (text: string) => {
    const normalized = normalizeText(text);
    if (!normalized) {
      return keepUnmatchedLabel ? spans[cursor]?.speaker : undefined;
    }

    while (cursor < spans.length && spans[cursor].remainingText.length === 0) {
      cursor += 1;
    }

    const current = spans[cursor];
    if (!current) {
      return undefined;
    }

    const matchIndex = current.remainingText.indexOf(normalized);
    if (matchIndex >= 0) {
      current.remainingText = current.remainingText.slice(matchIndex + normalized.length);
      return current.speaker;
    }

    const laterIndex = spans.findIndex((span, index) => index > cursor && span.remainingText.includes(normalized));
    if (laterIndex >= 0) {
      cursor = laterIndex;
      spans[cursor].remainingText = spans[cursor].remainingText.replace(normalized, "");
      return spans[cursor].speaker;
    }

    // A sentence crossing speaker spans cannot be attributed to either speaker.
    return keepUnmatchedLabel ? current.speaker : undefined;
  };
}

function segmentsFromSpeakerResult(uploadId: string, speakerResult: NonNullable<SpeakerAsrResultData["speaker_result"]>) {
  return speakerResult
    .filter((item) => item.text?.trim())
    .map((item, index) =>
      classifySegment({
        id: `${uploadId}_seg_${index + 1}`,
        uploadId,
        startSeconds: index,
        endSeconds: index + 1,
        speaker: item.speaker?.trim(),
        text: item.text?.trim() ?? "",
        confidence: 0.68,
        sceneLabels: [],
        valueLabels: []
      })
    );
}

function buildSegmentsFromSpeakerAsr(
  uploadId: string,
  data: SpeakerAsrResultData,
  audioAccessPolicy: AudioAccessPolicy | undefined
): TranscriptSegment[] {
  const sentences = data.asr_result?.sentences?.filter((sentence) => sentence.text?.trim()) ?? [];
  const speakerResult = data.speaker_result ?? [];
  const keepUnmatchedLabel = audioAccessPolicy === undefined || audioAccessPolicy === "legacy_bearer";
  const matchSpeaker = speakerMatcher(speakerResult, keepUnmatchedLabel);

  if (sentences.length === 0) {
    return segmentsFromSpeakerResult(uploadId, speakerResult);
  }

  return sentences.map((sentence, index) => {
    const text = sentence.text?.trim() ?? "";
    const { startSeconds, endSeconds } = timestampRange(sentence, index);

    return classifySegment({
      id: `${uploadId}_seg_${index + 1}`,
      uploadId,
      startSeconds,
      endSeconds,
      speaker: matchSpeaker(text),
      text,
      confidence: 0.72,
      sceneLabels: [],
      valueLabels: []
    });
  });
}

async function executeSpeakerAsr(input: {
  uploadId: string;
  recordId?: string;
  filePath: string;
  userId?: string;
  chunkId?: string;
  audioAccessPolicy?: AudioAccessPolicy;
  reqId: string;
  signal?: AbortSignal;
}) {
  const submitted = await submitSpeakerAsr(input);
  return hasUsableSpeakerAsrResult(submitted.data)
    ? (submitted.data ?? {})
    : await waitForSpeakerAsr(
        input.reqId,
        input.signal,
        submitted.code === 0 ? Date.now() : undefined
      );
}

/** Transport-only entry for product-owned audio. Callers own the signed URL,
 * durable request ID, recovery and timestamp validation. No identity resolution. */
export async function requestCompanyAsr(input: {
  requestId: string; materialId: string; userId: string; audioUrl: string;
  resume: boolean; signal: AbortSignal;
}) {
  if (input.resume) return waitForSpeakerAsr(input.requestId, input.signal);
  const submitted = await submitSpeakerAsr({ uploadId: input.materialId, recordId: input.requestId,
    filePath: "", userId: input.userId, reqId: input.requestId, audioUrl: input.audioUrl, signal: input.signal });
  return hasUsableSpeakerAsrResult(submitted.data) ? submitted.data! : waitForSpeakerAsr(input.requestId, input.signal);
}

export const speakerAsrTranscriptionProvider: TranscriptionProvider = {
  async transcribe(input) {
    const reqId = `daily_brief_${input.uploadId}_${randomUUID()}`;
    const data = await executeSpeakerAsr({
      ...input,
      userId: parseUserIdFromUploadPath(input.filePath),
      reqId
    });
    const segments = buildSegmentsFromSpeakerAsr(input.uploadId, data ?? {}, input.audioAccessPolicy);

    if (segments.length === 0) {
      throw new Error("speaker-asr provider returned no transcript segments");
    }

    return segments;
  }
};

export const speakerAsrChunkTranscriptionAdapter: ChunkTranscriptionAdapter = {
  name: "speaker-asr",
  async transcribeChunk({ chunk, userId, audioAccessPolicy, signal }) {
    const filePath = chunk.source.path;
    if (!filePath) {
      throw new ChunkTranscriptionError("chunk_audio_missing", "audio chunk path is missing", false);
    }
    const reqId = `daily_brief_${chunk.id}_${randomUUID()}`;
    const data = await executeSpeakerAsr({
      uploadId: chunk.uploadId,
      recordId: chunk.id,
      filePath,
      userId: userId ?? parseUserIdFromUploadPath(filePath),
      chunkId: chunk.source.type === "generated_chunk" ? chunk.id : undefined,
      audioAccessPolicy,
      reqId,
      signal
    });
    const localSegments = buildSegmentsFromSpeakerAsr(chunk.uploadId, data ?? {}, audioAccessPolicy);
    if (localSegments.length === 0) {
      throw new ChunkTranscriptionError(
        "speaker_asr_empty_transcript",
        "speaker-asr provider returned no transcript segments for chunk",
        true
      );
    }

    const requestedSpeakerCount = getSpeakerCount();
    const speakerResult = data.speaker_result ?? [];
    const providerLabels = speakerResult.flatMap((item) =>
      item.speaker?.trim() ? [item.speaker.trim()] : []
    );
    const distinctProviderLabels = new Set(providerLabels);
    const providerLabelCounts = new Map<string, number>();
    for (const label of providerLabels) {
      providerLabelCounts.set(label, (providerLabelCounts.get(label) ?? 0) + 1);
    }
    return createTranscriptChunkFromLocalSegments({
      chunk,
      localSegments,
      providerMetadata: {
        provider: "speaker-asr",
        requestId: reqId,
        requestedSpeakerCount,
        speakerResultItemCount: speakerResult.length,
        distinctSpeakerLabelCount: distinctProviderLabels.size,
        speakerLabelCoverage:
          localSegments.length > 0
            ? localSegments.filter((segment) => Boolean(segment.speaker?.trim())).length /
              localSegments.length
            : 0,
        dominantSpeakerLabelRatio:
          providerLabels.length > 0
            ? Math.max(...providerLabelCounts.values()) / providerLabels.length
            : 0
      }
    });
  }
};
