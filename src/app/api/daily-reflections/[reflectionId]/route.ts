import { NextResponse } from "next/server";

import { DailyReflectionDetailResponseSchema } from "@/lib/domain/daily-reflection-api";
import { DailyReflectionIdSchema } from "@/lib/domain/daily-reflection";
import {
  AudioUploadSchema,
  type AudioUpload,
  type TranscriptSegment
} from "@/lib/domain/types";
import {
  isUnauthenticatedError,
  requireAuthContext,
  unauthorizedResponse
} from "@/lib/server/auth/request-context";
import {
  cleanupDailyReflectionStagingAssets,
  cleanupDailyReflectionProvisionalAssets,
  DailyReflectionNotFoundError,
  DailyReflectionService,
  DailyReflectionVersionConflictError,
  getDailyReflectionMemoryProposalService,
  getDailyReflectionRepository,
  isDailyReflectionUploadRecord,
  isDailyReflectionUploadEnabled,
  parseDailyReflectionCanonicalTranscript,
  readDailyReflectionPublishedAsset,
  readDailyReflectionJob
} from "@/lib/server/daily-reflection";
import { deleteMemoryUploadAndRefreshIndex } from
  "@/lib/server/memory/upload-deletion";

function disabledOrMissing() {
  return NextResponse.json({ error: "daily_reflection_not_found" }, { status: 404 });
}

function detailUnavailable() {
  return NextResponse.json(
    { error: "daily_reflection_evidence_unavailable" },
    { status: 409 }
  );
}

async function context(request: Request, rawReflectionId: string) {
  if (!isDailyReflectionUploadEnabled()) return { response: disabledOrMissing() } as const;
  const parsed = DailyReflectionIdSchema.safeParse(rawReflectionId);
  if (!parsed.success) {
    return {
      response: NextResponse.json({ error: "invalid_reflection_id" }, { status: 400 })
    } as const;
  }
  try {
    return {
      authContext: await requireAuthContext(request),
      reflectionId: parsed.data
    } as const;
  } catch (error) {
    if (isUnauthenticatedError(error)) return { response: unauthorizedResponse() } as const;
    throw error;
  }
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ reflectionId: string }> }
) {
  const resolved = await context(request, (await params).reflectionId);
  if ("response" in resolved) return resolved.response;
  const repository = getDailyReflectionRepository();
  const service = new DailyReflectionService(repository);
  let view;
  try {
    view = service.get(resolved.authContext.user.id, resolved.reflectionId);
  } catch (error) {
    if (error instanceof DailyReflectionNotFoundError) return disabledOrMissing();
    throw error;
  }
  if (view.reflection.status === "deleted") return disabledOrMissing();

  const plan = view.processingPlan;
  let upload: AudioUpload | null = null;
  let segments: TranscriptSegment[] = [];
  let invalidPublishedAsset = false;

  if (plan) {
    const [rawUpload, rawSegments] = await Promise.all([
      readDailyReflectionPublishedAsset<unknown>({
        repository,
        store: resolved.authContext.store,
        accountId: resolved.authContext.user.id,
        reflectionId: resolved.reflectionId,
        uploadId: plan.uploadId,
        assetKind: "upload"
      }),
      readDailyReflectionPublishedAsset<unknown>({
        repository,
        store: resolved.authContext.store,
        accountId: resolved.authContext.user.id,
        reflectionId: resolved.reflectionId,
        uploadId: plan.uploadId,
        assetKind: "segments"
      })
    ]);

    if (rawUpload !== null) {
      const parsedUpload = AudioUploadSchema.safeParse(rawUpload);
      if (
        !isDailyReflectionUploadRecord(rawUpload)
        || rawUpload.id !== plan.uploadId
        || rawUpload.reflectionId !== resolved.reflectionId
        || rawUpload.ingestionContext !== plan.ingestionContext
        || !parsedUpload.success
      ) {
        invalidPublishedAsset = true;
      } else {
        upload = parsedUpload.data;
      }
    }

    if (rawSegments !== null) {
      const canonical = parseDailyReflectionCanonicalTranscript(rawSegments, plan.uploadId);
      const awaitingTranscript = (
        view.reflection.status === "created"
        || view.reflection.status === "uploading"
        || view.reflection.status === "transcribing"
        || view.reflection.status === "extracting"
      ) && Array.isArray(rawSegments) && rawSegments.length === 0;
      if (canonical) {
        segments = canonical;
      } else if (!awaitingTranscript) {
        invalidPublishedAsset = true;
      }
    }
  }

  const segmentById = new Map(segments.map((segment) => [segment.id, segment] as const));
  if (segmentById.size !== segments.length) invalidPublishedAsset = true;
  const evidenceFreeV2Recap = view.confirmation !== null
    && "contractVersion" in view.confirmation
    && view.confirmation.contractVersion === 2
    && view.confirmation.saveIntent === "recap_only"
    && view.confirmation.candidateSnapshots.every(
      (candidate) => candidate.evidenceIds.length === 0
    );
  if (
    invalidPublishedAsset
    || (
      (
        view.reflection.status === "review_pending"
        || view.reflection.status === "confirmation_ready"
        || view.reflection.status === "admitting"
        || view.reflection.status === "completed"
        || view.reflection.status === "admission_failed"
      )
      && (!plan || !upload || (segments.length === 0 && !evidenceFreeV2Recap))
    )
    || (
      view.candidates.length > 0
      && (!plan || view.candidates.some((candidate) =>
        candidate.sourceSegmentIds.some((sourceId) => !segmentById.has(sourceId))))
    )
    || (
      view.cards.length > 0
      && (!plan || view.cards.some((card) =>
        card.evidenceIds.some((evidenceId) => !segmentById.has(evidenceId))))
    )
  ) {
    return detailUnavailable();
  }
  const job = await readDailyReflectionJob(
    resolved.authContext.store,
    resolved.reflectionId
  );
  const revokedCandidateIds = repository.listCandidateRevocationReceipts(
    resolved.authContext.user.id,
    resolved.reflectionId
  )
    .filter((receipt) => receipt.outcome === "revoked")
    .map((receipt) => receipt.candidateId);
  // Finalize requires the owned reflection's original operation key. The review
  // can be opened on a device that did not keep the upload receipt.
  const reviewOperationKey = view.reflection.status === "review_pending"
    ? repository.getReflectionV2Input(resolved.authContext.user.id, resolved.reflectionId)?.operationKey
    : undefined;
  const admissionResults = view.admissionResults.map((entry) => {
    if (view.reflection.status !== "admission_failed" || entry.status !== "retryable_error") return entry;
    const proposal = getDailyReflectionMemoryProposalService().getByCard(resolved.authContext.user.id, entry.candidateId);
    return proposal?.reflectionId === resolved.reflectionId && proposal.status === "pending"
      && proposal.reasons.includes("confirmation_required:verify_fact_owner")
      ? { ...entry, errorCode: "verify_fact_owner" } : entry;
  });
  return NextResponse.json(DailyReflectionDetailResponseSchema.parse({
    ...repository.getUploadRecovery(resolved.authContext.user.id, resolved.reflectionId),
    reflection: view.reflection,
    reviewOperationKey,
    processingPlan: plan,
    job,
    upload,
    segments,
    effectiveOrigin: plan?.sourceOrigin ?? null,
    confirmation: view.confirmation,
    admissionOperation: view.admissionOperation,
    admissionResults,
    rememberedCount: repository.getRememberedCandidateCount(
      resolved.authContext.user.id,
      resolved.reflectionId
    ),
    revokedCandidateIds,
    workingCards: repository.listSavedWorkingCardStatesForReflection(
      resolved.authContext.user.id,
      resolved.reflectionId
    ),
    candidates: view.cards.length > 0 ? [] : view.candidates.map((candidate) => ({
      ...candidate,
      evidence: candidate.sourceSegmentIds.map((sourceSegmentId) => {
        const segment = segmentById.get(sourceSegmentId)!;
        return {
          sourceSegmentId,
          uploadId: segment.uploadId,
          effectiveOrigin: plan!.sourceOrigin,
          startSeconds: segment.startSeconds,
          endSeconds: segment.endSeconds,
          text: segment.text
        };
      })
    })),
    cards: view.cards.map((card) => ({
      ...card,
      evidence: card.evidenceIds.map((evidenceId) => {
        const segment = segmentById.get(evidenceId)!;
        return {
          sourceSegmentId: evidenceId,
          uploadId: segment.uploadId,
          effectiveOrigin: plan!.sourceOrigin,
          startSeconds: segment.startSeconds,
          endSeconds: segment.endSeconds,
          text: segment.text
        };
      })
    }))
  }));
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ reflectionId: string }> }
) {
  const resolved = await context(request, (await params).reflectionId);
  if ("response" in resolved) return resolved.response;
  const repository = getDailyReflectionRepository();
  const service = new DailyReflectionService(repository);
  let view;
  try {
    view = service.get(resolved.authContext.user.id, resolved.reflectionId);
  } catch (error) {
    if (error instanceof DailyReflectionNotFoundError) return disabledOrMissing();
    throw error;
  }
  const provisional = repository.getProvisionalUploadOwnership(
    resolved.authContext.user.id,
    resolved.reflectionId
  );
  const uploadId = view.processingPlan?.uploadId
    ?? view.reflection.uploadId
    ?? provisional?.uploadId;
  if (view.reflection.status !== "deleted") {
    repository.markAdmissionDeleteRequested(
      resolved.authContext.user.id,
      resolved.reflectionId
    );
    if (uploadId) {
      try {
        await deleteMemoryUploadAndRefreshIndex({
          userId: resolved.authContext.user.id,
          uploadId,
          indexRefreshFailure: "throw"
        });
      } catch {
        return NextResponse.json({
          error: "daily_reflection_memory_cleanup_failed",
          reflectionId: resolved.reflectionId,
          retryable: true
        }, { status: 503 });
      }
    }
  }
  for (let attempt = 0; attempt < 3 && view.reflection.status !== "deleted"; attempt += 1) {
    try {
      service.updateStatus({
        accountId: resolved.authContext.user.id,
        reflectionId: resolved.reflectionId,
        expectedVersion: view.reflection.version,
        status: "deleted"
      });
    } catch (error) {
      if (!(error instanceof DailyReflectionVersionConflictError)) throw error;
    }
    view = service.get(resolved.authContext.user.id, resolved.reflectionId);
  }
  if (view.reflection.status !== "deleted") {
    return NextResponse.json({
      error: "daily_reflection_delete_conflict",
      retryable: true
    }, { status: 503 });
  }
  if (uploadId) {
    try {
      if (view.processingPlan) {
        await cleanupDailyReflectionStagingAssets({
          store: resolved.authContext.store,
          repository,
          accountId: resolved.authContext.user.id,
          reflectionId: resolved.reflectionId,
          uploadId,
          uploadsRootDir: resolved.authContext.uploadsRootDir,
          removeUpload: true
        });
      } else if (provisional) {
        await cleanupDailyReflectionProvisionalAssets({
          store: resolved.authContext.store,
          repository,
          accountId: resolved.authContext.user.id,
          reflectionId: resolved.reflectionId,
          uploadId: provisional.uploadId,
          uploadsRootDir: resolved.authContext.uploadsRootDir,
          maxAttemptVersion: provisional.attemptVersion,
          tombstone: true
        });
      } else {
        throw new Error("daily_reflection_cleanup_ownership_missing");
      }
    } catch {
      return NextResponse.json({
        error: "daily_reflection_cleanup_failed",
        reflectionId: resolved.reflectionId,
        retryable: true
      }, { status: 503 });
    }
  }
  repository.deleteConfirmationArtifacts(
    resolved.authContext.user.id,
    resolved.reflectionId
  );
  repository.deleteCandidates(resolved.authContext.user.id, resolved.reflectionId);
  return new NextResponse(null, { status: 204 });
}
