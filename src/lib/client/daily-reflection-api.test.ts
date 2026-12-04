import { describe, expect, it, vi } from "vitest";

import {
  DailyReflectionApiError,
  DailyReflectionUploadSourceSchema,
  createDailyReflectionApi,
  reflectionUploadFailureMessage,
  type DailyReflectionBrowserRecordingInput,
  type DailyReflectionUploadInput
} from "./daily-reflection-api";
import { DailyReflectionUploadFailureCodeSchema, dailyReflectionUploadFailure } from "@/lib/domain/daily-reflection-upload-failure";

describe("safe upload failure metadata", () => {
  it("preserves a 503 classification and record ID without displaying raw server diagnostics", async () => {
    const failure = { code: "daily_reflection_duration_probe_timeout", retryable: true };
    const api = createDailyReflectionApi(async () => jsonResponse({ error: failure.code,
      message: "ffprobe stderr: secret path and transcript", reflectionId: "reflection_1", uploadId: "upload_1",
      retryable: true, uploadState: "reupload_allowed", uploadFailure: failure }, 503));
    await expect(api.upload(uploadInput())).rejects.toMatchObject({ status: 503, code: failure.code,
      reflectionId: "reflection_1", uploadState: "reupload_allowed", uploadFailure: failure,
      message: "服务器检查音频时超时，保存没有完成。请核对状态后重试上传。" });
  });

  it("keeps old errors compatible and rejects untrusted failure classifications", async () => {
    const oldApi = createDailyReflectionApi(async () => jsonResponse({ error: "daily_reflection_upload_persist_failed" }, 503));
    await expect(oldApi.upload(uploadInput())).rejects.toMatchObject({ code: "daily_reflection_upload_persist_failed", uploadFailure: undefined });
    const unsafeApi = createDailyReflectionApi(async () => jsonResponse({ error: "private-server-path",
      uploadFailure: { code: "private-server-path", retryable: true } }, 503));
    await expect(unsafeApi.upload(uploadInput())).rejects.toMatchObject({ code: "http_503", uploadFailure: undefined,
      message: "暂时无法完成操作，请稍后重试。" });
  });

  it("gives all finite save failures a specific Chinese next step", () => {
    for (const code of DailyReflectionUploadFailureCodeSchema.options) {
      const failure = dailyReflectionUploadFailure(code)!;
      expect(reflectionUploadFailureMessage(failure)).toMatch(/请/u);
      expect(reflectionUploadFailureMessage(failure)).not.toBe("暂时无法完成操作，请稍后重试。");
    }
  });
});

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

function reflection(status = "uploading") {
  return {
    id: "reflection_1",
    accountId: "user_1",
    uploadId: null,
    inputMethod: "file_upload",
    sourceOrigin: "user_reflection",
    processingProfile: "full_recording",
    ingestionContext: "daily_reflection",
    status,
    version: 0,
    idempotencyKey: "request_1",
    errorCode: null,
    errorMessage: null,
    createdAt: "2026-08-13T08:00:00.000Z",
    updatedAt: "2026-08-13T08:00:00.000Z"
  };
}

function processingDetail(extra: Record<string, unknown> = {}) {
  return {
    reflection: reflection(),
    processingPlan: null,
    job: null,
    upload: null,
    segments: [],
    effectiveOrigin: null,
    candidates: [],
    ...extra
  };
}

function uploadInput(overrides: Partial<DailyReflectionUploadInput> = {}) {
  return {
    file: new File([new Uint8Array([1, 2, 3])], "reflection.wav", {
      type: "audio/wav"
    }),
    operationKey: "upload_request_1",
    inputAdapter: "file_picker" as const,
    sourceOrigin: "user_reflection" as const,
    capturePurpose: "inspiration_capture" as const,
    recordingDate: "2026-08-13",
    ...overrides
  };
}

function browserRecordingInput(
  overrides: Partial<DailyReflectionBrowserRecordingInput> = {}
) {
  return {
    file: new File([new Uint8Array([1, 2, 3])], "reflection.webm", {
      type: "audio/webm"
    }),
    operationKey: "browser_request_1",
    inputAdapter: "browser_recorder" as const,
    sourceOrigin: "user_reflection" as const,
    capturePurpose: "inspiration_capture" as const,
    recordingDate: "2026-08-13",
    clientReportedDurationMs: 61_250,
    ...overrides
  };
}

function cardResponse() {
  return {
    id: "card_1",
    reflectionId: "reflection_1",
    cardKind: "insight" as const,
    proposedTitle: "一个重点",
    proposedText: "今天做出了一个决定。",
    userTitle: null,
    userText: null,
    sourceCandidateIds: ["hidden_1"],
    evidenceIds: ["segment_1"],
    clusterId: "cluster_1",
    clusterTitle: "决定",
    displayTier: "more" as const,
    rank: 1,
    confidence: 0.9,
    importance: 0.8,
    durability: 0.7,
    novelty: 0.6,
    epistemicStatus: "explicit_user_statement" as const,
    riskFlags: [],
    actionClaimed: false,
    reviewStatus: "not_proposed" as const,
    version: 0,
    createdAt: "2026-08-13T08:00:00.000Z",
    updatedAt: "2026-08-13T08:00:00.000Z"
  };
}

function workingCardResponse(status: "saved" | "archived" | "removed" = "saved") {
  return {
    card: {
      id: "card_1",
      sourceReflectionIds: ["reflection_1"],
      title: "一个工作卡片",
      content: "这张卡片保留了可核对的依据。",
      cardKind: "insight" as const,
      evidenceIds: ["segment_1"],
      status,
      importance: 0.8,
      novelty: 0.6,
      relatedCardIds: [],
      tags: ["复盘"],
      visibility: "private" as const,
      sourceUnavailable: false,
      memoryLifecycleStatus: "active" as const,
      memoryLifecycleVersion: 1,
      memoryLifecycleUpdatedAt: "2026-08-13T08:00:00.000Z",
      version: status === "saved" ? 1 : 2,
      createdAt: "2026-08-13T08:00:00.000Z",
      updatedAt: "2026-08-13T08:00:00.000Z",
      evidence: [{
        sourceSegmentId: "segment_1",
        uploadId: "upload_1",
        effectiveOrigin: "user_reflection" as const,
        startSeconds: 0,
        endSeconds: 8,
        text: "原始复盘依据。"
      }]
    }
  };
}

function memoryProposalResponse(overrides: Record<string, unknown> = {}) {
  return {
    id: "proposal_1",
    cardId: "card_1",
    reflectionId: "reflection_1",
    title: "一个工作卡片",
    cardKind: "insight",
    actionClaimed: false,
    memoryType: "summary",
    content: "这张卡片保留了可核对的依据。",
    evidenceIds: ["segment_1"],
    evidenceSnapshots: [{
      sourceSegmentId: "segment_1",
      uploadId: "upload_1",
      startSeconds: 0,
      endSeconds: 8,
      effectiveOrigin: "user_reflection"
    }],
    riskFlags: [],
    subjectPersonId: null,
    importance: 0.8,
    durability: 0.8,
    novelty: 0.6,
    sensitivity: 0.1,
    epistemicStatus: "explicit_user_statement",
    epistemicCaution: null,
    status: "pending",
    policyVersion: "unassessed",
    score: 0,
    reasons: [],
    confirmationRequirements: [],
    memoryId: null,
    sourceOrigin: "user_reflection",
    recordingDate: "2026-08-13",
    version: 0,
    createdAt: "2026-08-13T08:00:00.000Z",
    updatedAt: "2026-08-13T08:00:00.000Z",
    admittedAt: null,
    ...overrides
  };
}

describe("createDailyReflectionApi", () => {
  it("exports the exact public file-upload source contract", () => {
    expect(DailyReflectionUploadSourceSchema.options).toEqual([
      "user_reflection",
      "direct_conversation",
      "unknown"
    ]);
  });

  it("uses the real auth endpoints with same-origin credentials", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({
        user: { id: "user_1", email: "person@example.com" }
      }))
      .mockResolvedValueOnce(jsonResponse({ ok: true }));
    const api = createDailyReflectionApi(fetcher);

    await expect(api.getCurrentUser()).resolves.toEqual({
      id: "user_1",
      email: "person@example.com"
    });
    await expect(api.logout()).resolves.toBeUndefined();

    expect(fetcher).toHaveBeenNthCalledWith(1, "/api/auth/me", {
      method: "GET",
      signal: undefined,
      credentials: "same-origin"
    });
    expect(fetcher).toHaveBeenNthCalledWith(2, "/api/auth/logout", {
      method: "POST",
      signal: undefined,
      credentials: "same-origin"
    });
  });

  it("treats an auth check 401 as anonymous", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({ error: "unauthenticated" }, 401)
    );

    await expect(createDailyReflectionApi(fetcher).getCurrentUser())
      .resolves.toBeNull();
  });

  it("posts the complete V2 file input and validates the formal operation receipt", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      reflectionId: "reflection_1",
      uploadId: "upload_1",
      jobId: "job_1",
      operationKey: "upload_request_1",
      contentHash: "a".repeat(64),
      capturePurpose: "inspiration_capture",
      status: "uploading",
      executionMode: "inline"
    }, 201));
    const input = uploadInput({ sourceOrigin: "direct_conversation" });

    await expect(createDailyReflectionApi(fetcher).upload(input)).resolves.toMatchObject({
      reflectionId: "reflection_1",
      status: "uploading"
    });

    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe("/api/daily-reflections");
    expect(init).toMatchObject({ method: "POST", credentials: "same-origin" });
    expect(init?.body).toBeInstanceOf(FormData);
    expect(new Headers(init?.headers).has("Content-Type")).toBe(false);
    const body = init?.body as FormData;
    expect(body.get("file")).toBe(input.file);
    expect(body.get("sourceOrigin")).toBe("direct_conversation");
    expect(body.get("operationKey")).toBe("upload_request_1");
    expect(body.get("idempotencyKey")).toBe("upload_request_1");
    expect(body.get("inputAdapter")).toBe("file_picker");
    expect(body.get("capturePurpose")).toBe("inspiration_capture");
    expect(body.get("recordingDate")).toBe("2026-08-13");
    expect([...body.keys()].sort()).toEqual([
      "capturePurpose",
      "file",
      "idempotencyKey",
      "inputAdapter",
      "operationKey",
      "recordingDate",
      "sourceOrigin"
    ]);
  });

  it("posts the complete V2 browser input without client-selected processing profile", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      reflectionId: "reflection_browser_1",
      uploadId: "upload_browser_1",
      jobId: "job_browser_1",
      operationKey: "browser_request_1",
      contentHash: "b".repeat(64),
      capturePurpose: "inspiration_capture",
      status: "uploading",
      executionMode: "inline"
    }, 201));
    const input = browserRecordingInput();

    await expect(createDailyReflectionApi(fetcher, () => "account-a").uploadBrowserRecording(input))
      .resolves.toMatchObject({ reflectionId: "reflection_browser_1" });

    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe("/api/daily-reflections");
    expect(init).toMatchObject({ method: "POST", credentials: "same-origin" });
    expect(init?.body).toBeInstanceOf(FormData);
    expect(new Headers(init?.headers).has("Content-Type")).toBe(false);
    expect(new Headers(init?.headers).get("x-daily-reflection-input-account")).toBe("account-a");
    const body = init?.body as FormData;
    expect(body.get("file")).toBe(input.file);
    expect(body.get("inputMethod")).toBe("browser_recording");
    expect(body.get("operationKey")).toBe("browser_request_1");
    expect(body.get("idempotencyKey")).toBe("browser_request_1");
    expect(body.get("inputAdapter")).toBe("browser_recorder");
    expect(body.get("sourceOrigin")).toBe("user_reflection");
    expect(body.get("capturePurpose")).toBe("inspiration_capture");
    expect(body.get("recordingDate")).toBe("2026-08-13");
    expect(body.get("clientReportedDurationMs")).toBe("61250");
    expect(body.has("processingProfile")).toBe(false);
    expect([...body.keys()].sort()).toEqual([
      "capturePurpose",
      "clientReportedDurationMs",
      "file",
      "idempotencyKey",
      "inputAdapter",
      "inputMethod",
      "operationKey",
      "recordingDate",
      "sourceOrigin"
    ]);
  });

  it("omits optional browser duration and rejects forged create dimensions", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      reflectionId: "reflection_browser_1",
      uploadId: "upload_browser_1",
      jobId: "job_browser_1",
      operationKey: "browser_request_1",
      contentHash: "b".repeat(64),
      capturePurpose: "inspiration_capture",
      status: "uploading",
      executionMode: "inline"
    }, 201));
    const api = createDailyReflectionApi(fetcher);
    await api.uploadBrowserRecording(browserRecordingInput({
      clientReportedDurationMs: undefined
    }));
    const body = fetcher.mock.calls[0][1]?.body as FormData;
    expect(body.has("clientReportedDurationMs")).toBe(false);

    const forged = {
      ...browserRecordingInput(),
      sourceOrigin: "direct_conversation",
      processingProfile: "full_recording"
    } as unknown as DailyReflectionBrowserRecordingInput;
    await expect(api.uploadBrowserRecording(forged)).rejects.toMatchObject({
      status: 400,
      code: "invalid_upload_input"
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each([
    "manual_note",
    "ai_derived_observation",
    "legacy_unknown",
    "future_external_source"
  ])("rejects source value %s before sending an upload", async (sourceOrigin) => {
    const fetcher = vi.fn<typeof fetch>();
    const input = {
      ...uploadInput(),
      sourceOrigin
    } as unknown as DailyReflectionUploadInput;

    await expect(createDailyReflectionApi(fetcher).upload(input))
      .rejects.toMatchObject({
        name: "DailyReflectionApiError",
        status: 400,
        code: "invalid_upload_input"
      });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("uses the detail and action URLs and credentials", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(processingDetail()))
      .mockResolvedValueOnce(jsonResponse({
        reflectionId: "reflection/1",
        status: "cancelled"
      }))
      .mockResolvedValueOnce(jsonResponse({
        reflectionId: "reflection/1",
        uploadId: "upload_1",
        jobId: "job_1",
        status: "transcribing",
        executionMode: "queue",
        queueJobId: "queue_1"
      }, 202))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const api = createDailyReflectionApi(fetcher);

    await api.get("reflection/1");
    await api.cancel("reflection/1");
    await api.retry("reflection/1");
    await api.delete("reflection/1");

    expect(fetcher.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([
      ["/api/daily-reflections/reflection%2F1", "GET"],
      ["/api/daily-reflections/reflection%2F1/cancel", "POST"],
      ["/api/daily-reflections/reflection%2F1/retry", "POST"],
      ["/api/daily-reflections/reflection%2F1", "DELETE"]
    ]);
    for (const [, init] of fetcher.mock.calls) {
      expect(init?.credentials).toBe("same-origin");
    }
  });

  it("marks a toy directory upload with the request adapter while reusing file upload", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      reflectionId: "reflection_toy_1",
      uploadId: "upload_toy_1",
      jobId: "job_toy_1",
      operationKey: "upload_request_1",
      contentHash: "c".repeat(64),
      capturePurpose: "inspiration_capture",
      status: "uploading",
      executionMode: "inline"
    }, 201));
    const input = uploadInput({ inputAdapter: "toy_sync" });

    await createDailyReflectionApi(fetcher).upload(input);

    const body = fetcher.mock.calls[0][1]?.body as FormData;
    expect(body.get("inputAdapter")).toBe("toy_sync");
    expect(body.get("sourceOrigin")).toBe("user_reflection");
    expect(body.has("inputMethod")).toBe(false);
  });

  it("loads a strict source-aware recent Reflection list without accepting extra fields", async () => {
    const historyItem = {
      id: "reflection_1",
      status: "completed",
      inputMethod: "browser_recording",
      sourceOrigin: "user_reflection",
      recordingDate: "2026-08-13",
      sourceStatement: "你在 2026-08-13 的复盘中提到……",
      candidateCount: 2,
      pendingCount: 0,
      keptCount: 1,
      excludedCount: 1,
      rememberedCount: 1,
      notSavedCount: 1,
      subjectPersonIds: ["person_1"],
      transcriptAvailable: true,
      createdAt: "2026-08-13T08:00:00.000Z",
      updatedAt: "2026-08-13T08:05:00.000Z"
    };
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({ reflections: [historyItem] })
    );

    await expect(createDailyReflectionApi(fetcher).list()).resolves.toEqual([historyItem]);
    expect(fetcher).toHaveBeenCalledWith("/api/daily-reflections", {
      method: "GET",
      signal: undefined,
      credentials: "same-origin"
    });

    const invalid = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({ reflections: [{ ...historyItem, privatePath: "C:/private" }] })
    );
    await expect(createDailyReflectionApi(invalid).list())
      .rejects.toMatchObject({ code: "invalid_response" });
  });

  it("sends candidate decisions and the discriminated V2 finalize contract", async () => {
    const reviewedReflection = { ...reflection("review_pending"), version: 4 };
    const candidate = {
      id: "candidate_1",
      reflectionId: "reflection_1",
      ordinal: 0,
      proposedText: "今天完成了重要决定。",
      userText: "今天完成了决定。",
      status: "kept",
      candidateType: "event",
      sourceSegmentIds: ["segment_1"],
      subjectPersonId: null,
      subjectConfirmed: false,
      version: 1,
      createdAt: "2026-08-13T08:00:00.000Z",
      updatedAt: "2026-08-13T08:00:00.000Z"
    };
    const confirmation = {
      contractVersion: 2,
      id: "confirmation_1",
      reflectionId: "reflection_1",
      accountId: "user_1",
      fingerprint: "a".repeat(64),
      requestFingerprint: "b".repeat(64),
      idempotencyKey: "finalize-key-1",
      operationKey: "upload_request_1",
      sourceOrigin: "user_reflection",
      inputMethod: "file_upload",
      processingProfile: "full_recording",
      inputAdapter: "file_picker",
      capturePurpose: "inspiration_capture",
      recordingDate: "2026-08-13",
      saveIntent: "retain_selected",
      candidateSnapshots: [{
        contractVersion: 2,
        candidateId: "candidate_1",
        proposedText: "今天完成了重要决定。",
        userText: "今天完成了决定。",
        finalText: "今天完成了决定。",
        status: "kept",
        candidateKind: "insight",
        candidateType: "summary",
        evidenceIds: ["segment_1"],
        sourceSegmentIds: ["segment_1"],
        evidenceSnapshots: [{
          sourceSegmentId: "segment_1",
          uploadId: "upload_1",
          startSeconds: 0,
          endSeconds: 5,
          text: "今天完成了一个重要决定。",
          effectiveOrigin: "user_reflection"
        }],
        confidence: 0.8,
        caution: "请按你的实际感受判断。",
        actionClaimed: false,
        subjectPersonId: null
      }],
      createdAt: "2026-08-13T08:00:00.000Z"
    };
    const operation = {
      id: "operation_1",
      reflectionId: "reflection_1",
      confirmationId: "confirmation_1",
      accountId: "user_1",
      status: "confirmation_ready",
      admittedCount: 0,
      rejectedCount: 0,
      excludedCount: 0,
      errorCode: null,
      createdAt: "2026-08-13T08:00:00.000Z",
      updatedAt: "2026-08-13T08:00:00.000Z",
      completedAt: null
    };
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ reflection: reviewedReflection, candidates: [candidate] }))
      .mockResolvedValueOnce(jsonResponse({
        reflection: { ...reviewedReflection, status: "confirmation_ready", version: 5 },
        confirmation,
        admission: { exists: true, operation, results: [] },
        reused: false
      }));
    const api = createDailyReflectionApi(fetcher);

    await api.updateCandidates("reflection/1", {
      expectedVersion: 3,
      candidates: [{
        candidateId: "candidate_1",
        status: "kept",
        userText: "  今天完成了决定。  ",
        subjectPersonId: null,
        actionClaimed: false
      }]
    });
    await api.finalize("reflection/1", {
      expectedVersion: 4,
      operationKey: "upload_request_1",
      saveIntent: "retain_selected"
    });

    expect(fetcher.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([
      ["/api/daily-reflections/reflection%2F1/candidates", "PATCH"],
      ["/api/daily-reflections/reflection%2F1/finalize", "POST"]
    ]);
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({
      expectedVersion: 3,
      candidates: [{
        candidateId: "candidate_1",
        status: "kept",
        userText: "今天完成了决定。",
        subjectPersonId: null,
        actionClaimed: false
      }]
    });
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toEqual({
      expectedVersion: 4,
      operationKey: "upload_request_1",
      saveIntent: "retain_selected"
    });
  });

  it("parses recap-only as a finalize result without a long-term operation", async () => {
    const base = reflection("completed");
    const confirmation = {
      contractVersion: 2,
      id: "confirmation_recap",
      reflectionId: "reflection_1",
      accountId: "user_1",
      fingerprint: "c".repeat(64),
      requestFingerprint: "d".repeat(64),
      idempotencyKey: "upload_request_1",
      operationKey: "upload_request_1",
      sourceOrigin: "user_reflection",
      inputMethod: "file_upload",
      processingProfile: "full_recording",
      inputAdapter: "file_picker",
      capturePurpose: "inspiration_capture",
      recordingDate: "2026-08-13",
      saveIntent: "recap_only",
      candidateSnapshots: [{
        contractVersion: 2,
        candidateId: "candidate_1",
        proposedText: "今天想慢一点。",
        userText: null,
        finalText: "今天想慢一点。",
        status: "kept",
        candidateKind: "insight",
        candidateType: "summary",
        evidenceIds: [],
        sourceSegmentIds: [],
        evidenceSnapshots: [],
        confidence: 0.7,
        caution: "这是一次简短整理。",
        actionClaimed: false,
        subjectPersonId: null
      }],
      createdAt: "2026-08-13T08:00:00.000Z"
    };
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      reflection: base,
      confirmation,
      admission: { exists: false },
      reused: false
    }));

    await expect(createDailyReflectionApi(fetcher).finalize("reflection_1", {
      expectedVersion: 4,
      operationKey: "upload_request_1",
      saveIntent: "recap_only"
    })).resolves.toMatchObject({ admission: { exists: false } });
  });

  it("creates a manual V2 candidate and excludes one card through strict minimal contracts", async () => {
    const candidate = {
      contractVersion: 2,
      id: "candidate_2",
      reflectionId: "reflection_1",
      ordinal: 1,
      proposedText: "我想继续练习慢下来。",
      userText: null,
      status: "pending",
      candidateKind: "user_action",
      candidateType: "commitment",
      evidenceIds: ["segment_1"],
      sourceSegmentIds: ["segment_1"],
      confidence: 1,
      caution: "这是你手写补充的内容，请按原话核对。",
      actionClaimed: true,
      subjectPersonId: null,
      subjectConfirmed: false,
      version: 0,
      createdAt: "2026-08-13T08:00:00.000Z",
      updatedAt: "2026-08-13T08:00:00.000Z"
    };
    const reviewed = { ...reflection("review_pending"), version: 5 };
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({
        reflection: reviewed,
        candidate,
        retentionEligibility: "retain_selected"
      }, 201))
      .mockResolvedValueOnce(jsonResponse({
        reflection: { ...reviewed, version: 6 },
        candidate: { ...candidate, status: "excluded", version: 1 },
        disposition: "excluded",
        recoverable: true
      }));
    const api = createDailyReflectionApi(fetcher);

    await api.createManualCandidate("reflection/1", {
      expectedVersion: 4,
      candidateKind: "user_action",
      proposedText: " 我想继续练习慢下来。 ",
      evidenceIds: ["segment_1"],
      confidence: 1,
      caution: "这是你手写补充的内容，请按原话核对。",
      actionClaimed: true
    });
    await api.excludeCandidate("reflection/1", "candidate/2", { expectedVersion: 5 });

    expect(fetcher.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([
      ["/api/daily-reflections/reflection%2F1/candidates", "POST"],
      ["/api/daily-reflections/reflection%2F1/candidates/candidate%2F2", "DELETE"]
    ]);
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toMatchObject({
      proposedText: "我想继续练习慢下来。",
      evidenceIds: ["segment_1"],
      actionClaimed: true
    });
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toEqual({ expectedVersion: 5 });
  });

  it("rejects a claimed manual action without canonical Evidence before sending", async () => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(createDailyReflectionApi(fetcher).createManualCandidate("reflection_1", {
      expectedVersion: 4,
      candidateKind: "user_action",
      proposedText: "我要做这件事。",
      evidenceIds: [],
      confidence: 1,
      caution: "这是你手写补充的内容，请按原话核对。",
      actionClaimed: true
    })).rejects.toMatchObject({ code: "invalid_manual_candidate_v2" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("revokes one saved candidate through a strict minimal contract", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      reflectionId: "reflection/1",
      candidateId: "candidate/1",
      reflectionStatus: "completed",
      reflectionVersion: 9,
      revocationStatus: "completed",
      outcome: "revoked",
      rememberedCount: 1,
      reused: false
    }));
    const api = createDailyReflectionApi(fetcher);

    await expect(api.revokeCandidate("reflection/1", "candidate/1", {
      expectedVersion: 8,
      idempotencyKey: "stable-revoke-key"
    })).resolves.toMatchObject({
      candidateId: "candidate/1",
      rememberedCount: 1
    });

    expect(fetcher).toHaveBeenCalledWith(
      "/api/daily-reflections/reflection%2F1/candidates/candidate%2F1/revoke",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedVersion: 8,
          idempotencyKey: "stable-revoke-key"
        }),
        signal: undefined,
        credentials: "same-origin"
      }
    );
  });

  it("rejects invalid candidate revocation input and unsafe responses", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const api = createDailyReflectionApi(fetcher);
    await expect(api.revokeCandidate("reflection_1", "candidate_1", {
      expectedVersion: -1,
      idempotencyKey: ""
    })).rejects.toMatchObject({
      status: 400,
      code: "invalid_candidate_revocation_input"
    });
    expect(fetcher).not.toHaveBeenCalled();
    await expect(api.revokeCandidate(
      "reflection_1",
      "candidate_1",
      {
        expectedVersion: 8,
        idempotencyKey: "stable-revoke-key",
        quote: "client-forged transcript"
      } as never
    )).rejects.toMatchObject({
      status: 400,
      code: "invalid_candidate_revocation_input"
    });
    expect(fetcher).not.toHaveBeenCalled();

    const unsafe = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      reflectionId: "reflection_1",
      candidateId: "candidate_1",
      reflectionStatus: "completed",
      reflectionVersion: 9,
      revocationStatus: "completed",
      outcome: "revoked",
      rememberedCount: 0,
      reused: false,
      internalReceipt: "private"
    }));
    await expect(createDailyReflectionApi(unsafe).revokeCandidate(
      "reflection_1",
      "candidate_1",
      { expectedVersion: 8, idempotencyKey: "stable-revoke-key" }
    )).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("bounds candidate revocation conflicts and retryable failures", async () => {
    const conflict = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      error: "version_conflict",
      currentVersion: 9,
      message: "private database detail"
    }, 409));
    const retryable = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      error: "daily_reflection_candidate_revocation_failed",
      retryable: true,
      message: "private storage path"
    }, 503));
    const input = { expectedVersion: 8, idempotencyKey: "stable-revoke-key" };

    const conflictError = await createDailyReflectionApi(conflict)
      .revokeCandidate("reflection_1", "candidate_1", input)
      .catch((error: unknown) => error);
    const retryableError = await createDailyReflectionApi(retryable)
      .revokeCandidate("reflection_1", "candidate_1", input)
      .catch((error: unknown) => error);

    expect(conflictError).toMatchObject({
      status: 409,
      code: "version_conflict",
      message: "这份复盘已经在其他页面更新，请重新加载最新内容。"
    });
    expect(retryableError).toMatchObject({
      status: 503,
      code: "daily_reflection_candidate_revocation_failed",
      message: "这条内容暂时没有撤销成功，请稍后重试。"
    });
    expect(String(conflictError)).not.toContain("private database detail");
    expect(String(retryableError)).not.toContain("private storage path");
  });

  it("normalizes blank candidate edits and bounds 409 conflict details", async () => {
    const conflict = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      error: "version_conflict",
      currentVersion: 3,
      message: "private repository state"
    }, 409));
    const api = createDailyReflectionApi(conflict);

    const error = await api.updateCandidates("reflection_1", {
      expectedVersion: 2,
      candidates: [{
        candidateId: "candidate_1",
        status: "excluded",
        userText: "   ",
        subjectPersonId: null
      }]
    }).catch((cause: unknown) => cause);

    expect(JSON.parse(String(conflict.mock.calls[0][1]?.body))).toMatchObject({
      candidates: [{ userText: null }]
    });
    expect(error).toMatchObject({
      status: 409,
      code: "version_conflict",
      message: "这份复盘已经在其他页面更新，请重新加载最新内容。"
    });
    expect(String(error)).not.toContain("private repository state");
  });

  it("looks up only the bounded operation receipt and rejects extra response fields", async () => {
    const safe = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      found: true,
      uploadState: "accepted",
      reflectionId: "reflection_1",
      uploadId: "upload_1",
      jobId: "job_1",
      contentHash: "a".repeat(64),
      status: "review_pending"
    }));
    await expect(createDailyReflectionApi(safe).getOperation("operation / 1"))
      .resolves.toMatchObject({ found: true, reflectionId: "reflection_1" });
    expect(safe).toHaveBeenCalledWith(
      "/api/daily-reflections/operations/operation%20%2F%201",
      expect.objectContaining({ method: "GET", credentials: "same-origin" })
    );

    const unsafe = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      found: false,
      transcript: "must never be returned"
    }));
    await expect(createDailyReflectionApi(unsafe).getOperation("operation_1"))
      .rejects.toMatchObject({ code: "invalid_response" });
  });

  it.each(["still_persisting", "accepted", "reupload_allowed", "unresolved", "terminated"])(
    "parses the formal %s operation upload state", async (uploadState) => {
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
        found: true, uploadState, reflectionId: "reflection_1", uploadId: "upload_1", jobId: "job_1",
        contentHash: "a".repeat(64), status: "uploading"
      }));
      await expect(createDailyReflectionApi(fetcher).getOperation("original-key"))
        .resolves.toMatchObject({ found: true, uploadState });
    }
  );

  it.each([undefined, "unknown"])("rejects a legacy or unknown upload state (%s)", async (uploadState) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      found: true, uploadState, reflectionId: "reflection_1", uploadId: "upload_1", jobId: "job_1",
      contentHash: "a".repeat(64), status: "review_pending"
    }));
    await expect(createDailyReflectionApi(fetcher).getOperation("original-key"))
      .rejects.toMatchObject({ code: "invalid_response" });
  });

  it("promotes a Card through the strict versioned API without claiming an action", async () => {
    const promoted = { ...cardResponse(), displayTier: "primary" as const, reviewStatus: "pending" as const };
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      reflection: { ...reflection("review_pending"), version: 2 },
      cards: [promoted]
    }));
    const api = createDailyReflectionApi(fetcher);

    await expect(api.updateCards("reflection_1", {
      expectedVersion: 1,
      cards: [{
        cardId: "card_1",
        reviewStatus: "pending",
        userTitle: "   ",
        userText: null,
        promoteToPrimary: true
      }]
    })).resolves.toMatchObject({ cards: [{ displayTier: "primary" }] });
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({
      expectedVersion: 1,
      cards: [{
        cardId: "card_1",
        reviewStatus: "pending",
        userTitle: null,
        userText: null,
        promoteToPrimary: true
      }]
    });

    const invalidFetcher = vi.fn<typeof fetch>();
    await expect(createDailyReflectionApi(invalidFetcher).updateCards("reflection_1", {
      expectedVersion: 1,
      cards: [{
        cardId: "card_1",
        reviewStatus: "kept",
        userTitle: null,
        userText: "x".repeat(4_001)
      }]
    })).rejects.toMatchObject({ status: 400, code: "invalid_card_update" });
    expect(invalidFetcher).not.toHaveBeenCalled();
  });

  it("uses strict scoped Working Card list and lifecycle contracts", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({
        cards: [{ ...workingCardResponse().card, evidence: undefined }].map(({ evidence: _evidence, ...card }) => card),
        total: 1,
        limit: 50,
        offset: 0
      }))
      .mockResolvedValueOnce(jsonResponse(workingCardResponse()))
      .mockResolvedValueOnce(jsonResponse(workingCardResponse()))
      .mockResolvedValueOnce(jsonResponse(workingCardResponse("archived")))
      .mockResolvedValueOnce(jsonResponse(workingCardResponse()))
      .mockResolvedValueOnce(jsonResponse(workingCardResponse("removed")));
    const api = createDailyReflectionApi(fetcher);

    await expect(api.listWorkingCards({
      query: "30%",
      cardKind: "insight",
      status: "saved",
      sort: "created_desc",
      limit: 50,
      offset: 0
    })).resolves.toMatchObject({ total: 1, cards: [{ id: "card_1" }] });
    expect(String(fetcher.mock.calls[0][0])).toBe(
      "/api/daily-reflections/cards?type=insight&status=saved&q=30%25&sort=created_desc&limit=50&offset=0"
    );

    await expect(api.getWorkingCard("card_1"))
      .resolves.toMatchObject({ card: { evidenceIds: ["segment_1"] } });
    await api.saveWorkingCard("reflection_1", "card_1", { expectedVersion: 0 });
    await api.archiveWorkingCard("card_1", { expectedVersion: 1 });
    await api.restoreWorkingCard("card_1", { expectedVersion: 2 });
    await api.removeWorkingCard("card_1", { expectedVersion: 1 });

    expect(fetcher.mock.calls.slice(2).map(([path, init]) => [path, init?.method])).toEqual([
      ["/api/daily-reflections/reflection_1/cards/card_1/save", "POST"],
      ["/api/daily-reflections/cards/card_1/archive", "POST"],
      ["/api/daily-reflections/cards/card_1/restore", "POST"],
      ["/api/daily-reflections/cards/card_1", "DELETE"]
    ]);
  });

  it("sends a presentation kind group without broadening the exact kind filter", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ cards: [], total: 11, limit: 4, offset: 12 }));
    const api = createDailyReflectionApi(fetcher);
    await expect(api.listWorkingCards({ cardKindGroup: "insight", status: "saved", limit: 4, offset: 12 }))
      .resolves.toMatchObject({ total: 11, offset: 12 });
    expect(String(fetcher.mock.calls[0][0])).toBe(
      "/api/daily-reflections/cards?typeGroup=insight&status=saved&sort=updated_desc&limit=4&offset=12"
    );
    await expect(api.listWorkingCards({ cardKindGroup: "insight", cardKind: "idea" }))
      .rejects.toMatchObject({ status: 400, code: "invalid_working_card_query" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("creates then admits one Working Card Memory Proposal with returned versions", async () => {
    const pending = memoryProposalResponse();
    const admitted = memoryProposalResponse({
      status: "admitted",
      policyVersion: "daily_reflection_memory_proposal_policy_v1",
      score: 0.82,
      reasons: ["policy_threshold_met"],
      memoryId: "memory_1",
      version: 3,
      admittedAt: "2026-08-13T08:01:00.000Z"
    });
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ proposal: pending, reused: false }, 201))
      .mockResolvedValueOnce(jsonResponse({
        status: "admitted",
        proposal: admitted,
        memoryId: "memory_1",
        reasons: ["policy_threshold_met"],
        confirmationRequirements: []
      }));
    const api = createDailyReflectionApi(fetcher);

    const created = await api.createWorkingCardMemoryProposal("card_1", {
      expectedCardVersion: 1,
      memoryType: "summary"
    });
    await expect(api.admitMemoryProposal(created.proposal.id, {
      expectedVersion: created.proposal.version,
      acknowledgements: []
    })).resolves.toMatchObject({ status: "admitted", memoryId: "memory_1" });

    expect(fetcher.mock.calls.map(([path, init]) => [path, init?.method])).toEqual([
      ["/api/daily-reflections/cards/card_1/memory-proposals", "POST"],
      ["/api/daily-reflections/memory-proposals/proposal_1/admit", "POST"]
    ]);
    expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toEqual({
      expectedCardVersion: 1,
      memoryType: "summary"
    });
    expect(JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body))).toEqual({
      expectedVersion: 0,
      acknowledgements: []
    });
    expect(fetcher.mock.calls.every(([, init]) => init?.credentials === "same-origin"))
      .toBe(true);

    const replay = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      status: "already_exists",
      proposal: admitted,
      memoryId: "memory_1",
      reasons: ["policy_threshold_met"],
      confirmationRequirements: []
    }));
    await expect(createDailyReflectionApi(replay).admitMemoryProposal("proposal_1", {
      expectedVersion: 3,
      acknowledgements: []
    })).resolves.toMatchObject({ status: "already_exists", memoryId: "memory_1" });
  });

  it("keeps one Proposal while resolving explicit Memory confirmations", async () => {
    const requirement = {
      code: "acknowledge_inference" as const,
      resolution: "acknowledgement" as const
    };
    const waiting = memoryProposalResponse({
      policyVersion: "daily_reflection_memory_proposal_policy_v2",
      reasons: ["confirmation_required:acknowledge_inference"],
      confirmationRequirements: [requirement],
      version: 1
    });
    const admitted = memoryProposalResponse({
      status: "admitted",
      policyVersion: "daily_reflection_memory_proposal_policy_v2",
      reasons: ["user_confirmation:acknowledge_inference"],
      confirmationRequirements: [],
      memoryId: "memory_1",
      version: 3,
      admittedAt: "2026-08-13T08:01:00.000Z"
    });
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({
        status: "needs_confirmation",
        proposal: waiting,
        memoryId: null,
        reasons: waiting.reasons,
        confirmationRequirements: [requirement]
      }))
      .mockResolvedValueOnce(jsonResponse({
        status: "admitted",
        proposal: admitted,
        memoryId: "memory_1",
        reasons: admitted.reasons,
        confirmationRequirements: []
      }));
    const api = createDailyReflectionApi(fetcher);

    await expect(api.admitMemoryProposal("proposal_1", {
      expectedVersion: 0,
      acknowledgements: []
    })).resolves.toMatchObject({
      status: "needs_confirmation",
      proposal: { id: "proposal_1", version: 1 }
    });
    await expect(api.admitMemoryProposal("proposal_1", {
      expectedVersion: 1,
      acknowledgements: ["acknowledge_inference"]
    })).resolves.toMatchObject({ status: "admitted", memoryId: "memory_1" });

    expect(fetcher.mock.calls.map(([path]) => path)).toEqual([
      "/api/daily-reflections/memory-proposals/proposal_1/admit",
      "/api/daily-reflections/memory-proposals/proposal_1/admit"
    ]);
    expect(JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body))).toEqual({
      expectedVersion: 1,
      acknowledgements: ["acknowledge_inference"]
    });
  });

  it("reads strict server-owned Memory recommendations without selecting them", async () => {
    const response = {
      reflectionId: "reflection_1",
      policyVersion: "daily_reflection_memory_recommendation_v1",
      recommendationFingerprint: "a".repeat(64),
      maxRecommendations: 5,
      eligibleCount: 2,
      recommendations: [{
        cardId: "card_1",
        memoryType: "summary",
        rank: 1,
        score: 0.82,
        clusterId: "cluster_1",
        sourceOrigin: "user_reflection",
        reasons: ["canonical_evidence_valid"],
        defaultSelected: false
      }]
    };
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(response));

    await expect(createDailyReflectionApi(fetcher).getMemoryRecommendations("reflection_1"))
      .resolves.toEqual(response);
    expect(fetcher).toHaveBeenCalledWith(
      "/api/daily-reflections/reflection_1/memory-recommendations",
      { method: "GET", signal: undefined, credentials: "same-origin" }
    );

    const unsafe = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      ...response,
      recommendations: [{ ...response.recommendations[0], defaultSelected: true }]
    }));
    await expect(createDailyReflectionApi(unsafe).getMemoryRecommendations("reflection_1"))
      .rejects.toMatchObject({ code: "invalid_response" });
  });

  it("rejects invalid Proposal input and unsafe or inconsistent public responses", async () => {
    const noTransport = vi.fn<typeof fetch>();
    await expect(createDailyReflectionApi(noTransport).createWorkingCardMemoryProposal(
      "card_1",
      { expectedCardVersion: 1, memoryType: "insight" as never }
    )).rejects.toMatchObject({
      status: 400,
      code: "invalid_daily_reflection_memory_proposal"
    });
    expect(noTransport).not.toHaveBeenCalled();

    const unsafe = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      proposal: { ...memoryProposalResponse(), accountId: "must_not_leak" },
      reused: false
    }));
    await expect(createDailyReflectionApi(unsafe).createWorkingCardMemoryProposal(
      "card_1",
      { expectedCardVersion: 1, memoryType: "summary" }
    )).rejects.toMatchObject({ code: "invalid_response" });

    const inconsistent = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      status: "admitted",
      proposal: memoryProposalResponse(),
      memoryId: "memory_1",
      reasons: [],
      confirmationRequirements: []
    }));
    await expect(createDailyReflectionApi(inconsistent).admitMemoryProposal(
      "proposal_1",
      { expectedVersion: 0, acknowledgements: [] }
    )).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("rejects technical fields and unavailable-source Evidence in Working Card responses", async () => {
    const technical = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      ...workingCardResponse(),
      card: { ...workingCardResponse().card, providerModel: "must-not-leak" }
    }));
    await expect(createDailyReflectionApi(technical).getWorkingCard("card_1"))
      .rejects.toMatchObject({ code: "invalid_response" });

    const unavailable = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      ...workingCardResponse(),
      card: {
        ...workingCardResponse().card,
        sourceUnavailable: true
      }
    }));
    await expect(createDailyReflectionApi(unavailable).getWorkingCard("card_1"))
      .rejects.toMatchObject({ code: "invalid_response" });
  });

  it("uses strict Card Memory revoke and Return read contracts", async () => {
    const { evidence: _evidence, ...card } = workingCardResponse().card;
    const revokedCard = {
      ...card,
      memoryLifecycleStatus: "revoked" as const,
      memoryLifecycleVersion: 2
    };
    const revocation = {
      card: revokedCard,
      lifecycleStatus: "revoked" as const,
      operation: {
        status: "completed" as const,
        attemptVersion: 1,
        requestedMemoryLifecycleVersion: 1,
        indexRefreshStatus: "not_required" as const,
        errorCode: null,
        updatedAt: "2026-08-13T08:00:00.000Z",
        completedAt: "2026-08-13T08:00:00.000Z"
      },
      receipt: {
        cardId: "card_1",
        proposalId: "proposal_1",
        outcome: "revoked" as const,
        historicalMemoryId: "memory_1",
        removedMemoryEvidenceCount: 1,
        removedPersonSourceCount: 0,
        createdAt: "2026-08-13T08:00:00.000Z"
      },
      reused: false
    };
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ found: true, result: revocation }))
      .mockResolvedValueOnce(jsonResponse(revocation))
      .mockResolvedValueOnce(jsonResponse({
        referenceDate: "2026-08-24",
        timeZone: "Asia/Shanghai",
        openLoops: [], resurfacedMemories: [], reflectionPrompts: []
      }))
      .mockResolvedValueOnce(jsonResponse({
        startDate: "2026-08-18",
        endDate: "2026-08-24",
        timeZone: "Asia/Shanghai",
        repeatedThemes: [], changedDecisions: [], openCommitments: [], emergingIdeas: []
      }))
      .mockResolvedValueOnce(jsonResponse({
        answer: "现有可信记录里没有足够证据回答这个问题。",
        intent: "memory_exploration",
        confidence: 0,
        insufficientEvidence: true,
        claims: [],
        resurfacing: null,
        createdAt: "2026-08-24T12:00:00.000Z"
      }));
    const api = createDailyReflectionApi(fetcher);

    await expect(api.getWorkingCardMemoryRevocation("card_1"))
      .resolves.toMatchObject({ found: true });
    await expect(api.revokeWorkingCardMemory("card_1", {
      expectedMemoryLifecycleVersion: 1,
      idempotencyKey: "revoke_card_1"
    })).resolves.toMatchObject({ lifecycleStatus: "revoked" });
    await api.getDailyReturn({ date: "2026-08-24" });
    await api.getWeeklyReflection({ endDate: "2026-08-24" });
    await api.queryReflection({ query: "回顾晨间写作", scope: "all" });

    expect(fetcher.mock.calls.map(([path, init]) => [path, init?.method])).toEqual([
      ["/api/daily-reflections/cards/card_1/revoke", "GET"],
      ["/api/daily-reflections/cards/card_1/revoke", "POST"],
      ["/api/daily-reflections/returns/daily?date=2026-08-24", "GET"],
      ["/api/daily-reflections/returns/weekly?endDate=2026-08-24", "GET"],
      ["/api/daily-reflections/query", "POST"]
    ]);
    expect(JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body))).toEqual({
      expectedMemoryLifecycleVersion: 1,
      idempotencyKey: "revoke_card_1"
    });
    expect(JSON.parse(String(fetcher.mock.calls[4]?.[1]?.body))).toEqual({
      query: "回顾晨间写作",
      scope: "all"
    });
  });

  it("fails before transport for an invalid explainable query", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const api = createDailyReflectionApi(fetcher);
    await expect(api.queryReflection({ query: " ", scope: "all" }))
      .rejects.toMatchObject({ code: "invalid_daily_reflection_query" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("strictly parses detail and action responses", async () => {
    const detailFetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(processingDetail({ unexpected: true }))
    );
    const receiptFetcher = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      reflectionId: "reflection_1",
      uploadId: "upload_1",
      jobId: "job_1",
      status: "uploading",
      executionMode: "inline",
      unexpected: true
    }, 201));

    await expect(createDailyReflectionApi(detailFetcher).get("reflection_1"))
      .rejects.toMatchObject({ code: "invalid_response" });
    await expect(createDailyReflectionApi(receiptFetcher).upload(uploadInput()))
      .rejects.toMatchObject({ code: "invalid_response" });
  });

  it("reads account-scoped memory views through strict list and detail contracts", async () => {
    const memory = {
      id: "memory_1",
      cardId: "card_1",
      reflectionId: "reflection_1",
      recordingDate: "2026-08-13",
      memoryType: "decision",
      cardKind: "decision",
      epistemicStatus: "explicit_user_statement",
      epistemicCaution: null,
      title: "决定先完成一个小版本",
      content: "先把最小版本完成，再继续扩展。",
      sourceCount: 1,
      evidence: [{
        reflectionId: "reflection_1",
        cardId: "card_1",
        recordingDate: "2026-08-13",
        sourceOrigin: "user_reflection",
        sourceSegmentId: "segment_1",
        startSeconds: 4,
        endSeconds: 12,
        snippet: "我决定先完成一个小版本。"
      }]
    };
    const fetcher = vi.fn<typeof fetch>(async (input) => String(input).endsWith("/memory_1")
      ? jsonResponse({ memory })
      : jsonResponse({ memories: [memory], total: 1 }));
    const api = createDailyReflectionApi(fetcher);

    await expect(api.listMemories()).resolves.toEqual({ memories: [memory], total: 1 });
    await expect(api.getMemory("memory_1")).resolves.toEqual({ memory });
    expect(fetcher.mock.calls.map(([input, init]) => [String(input), init?.method])).toEqual([
      ["/api/daily-reflections/memories", "GET"],
      ["/api/daily-reflections/memories/memory_1", "GET"]
    ]);

    const unsafe = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      memories: [{ ...memory, confidence: 0.99 }],
      total: 1
    }));
    await expect(createDailyReflectionApi(unsafe).listMemories())
      .rejects.toMatchObject({ code: "invalid_response" });
  });

  it("maps 401 and known failures to bounded user-facing errors", async () => {
    const unauthorized = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      error: "unauthenticated",
      message: "sensitive server detail"
    }, 401));
    const tooLarge = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      error: "file_too_large",
      message: "private path and stack trace"
    }, 400));

    const authError = await createDailyReflectionApi(unauthorized)
      .get("reflection_1")
      .catch((error: unknown) => error);
    const uploadError = await createDailyReflectionApi(tooLarge)
      .upload(uploadInput())
      .catch((error: unknown) => error);

    expect(authError).toBeInstanceOf(DailyReflectionApiError);
    expect(authError).toMatchObject({
      status: 401,
      code: "unauthenticated",
      message: "登录已失效，请重新登录。"
    });
    expect(uploadError).toMatchObject({
      status: 400,
      code: "file_too_large",
      message: "音频文件不能超过 300MB。"
    });
    expect(String(uploadError)).not.toContain("private path");
  });

  it("preserves abort errors while bounding other transport failures", async () => {
    const controller = new AbortController();
    controller.abort();
    const aborted = vi.fn<typeof fetch>().mockRejectedValue(
      new DOMException("aborted", "AbortError")
    );
    const offline = vi.fn<typeof fetch>().mockRejectedValue(
      new TypeError("internal network diagnostics")
    );

    await expect(createDailyReflectionApi(aborted).get("reflection_1", controller.signal))
      .rejects.toMatchObject({ name: "AbortError" });
    await expect(createDailyReflectionApi(offline).get("reflection_1"))
      .rejects.toMatchObject({
        name: "DailyReflectionApiError",
        status: 0,
        code: "network_error",
        message: "网络连接失败，请检查网络后重试。"
      });
  });
});

describe("Memory Proposal lookup and evaluation client", () => {
  it("reads without writes and passes the evaluated version into existing Admission", async () => {
    const approved = memoryProposalResponse({ status: "approved", version: 4 });
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ proposal: null, publicationStatus: null, revoked: false, actionClaimed: false }))
      .mockResolvedValueOnce(jsonResponse({ status: "approved", proposal: approved, memoryId: null, reasons: [], confirmationRequirements: [] }));
    const api = createDailyReflectionApi(fetcher);
    await expect(api.getWorkingCardMemoryProposal("card_1")).resolves.toMatchObject({ proposal: null });
    await expect(api.evaluateMemoryProposal("proposal_1", { expectedVersion: 3 })).resolves.toMatchObject({ status: "approved", proposal: { version: 4 }, memoryId: null });
    expect(fetcher.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([
      ["/api/daily-reflections/cards/card_1/memory-proposals", "GET"],
      ["/api/daily-reflections/memory-proposals/proposal_1/evaluate", "POST"]
    ]);
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toEqual({ expectedVersion: 3 });
    expect(fetcher.mock.calls.every(([, init]) => init?.credentials === "same-origin")).toBe(true);
  });

  it("rejects invalid evaluation versions without transport", async () => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(createDailyReflectionApi(fetcher).evaluateMemoryProposal("proposal_1", { expectedVersion: -1 })).rejects.toMatchObject({ status: 400 });
    expect(fetcher).not.toHaveBeenCalled();
  });
});
