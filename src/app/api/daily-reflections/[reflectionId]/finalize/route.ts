import { randomUUID } from "node:crypto";

import { NextResponse } from "next/server";

import { DailyReflectionIdSchema, ReflectionConfirmationV2Schema } from "@/lib/domain/daily-reflection";
import {
  DailyReflectionFinalizeRequestSchema,
  DailyReflectionFinalizeResponseSchema,
  DailyReflectionV2FinalizeRequestSchema,
  DailyReflectionV2FinalizeResponseSchema
} from "@/lib/domain/daily-reflection-api";
import {
  isUnauthenticatedError,
  requireAuthContext,
  unauthorizedResponse
} from "@/lib/server/auth/request-context";
import {
  DailyReflectionConflictError,
  DailyReflectionMemoryAdmissionError,
  DailyReflectionMemoryProposalConfirmationRequiredError,
  DailyReflectionNotFoundError,
  DailyReflectionVersionConflictError,
  getDailyReflectionMemoryAdmissionService,
  getDailyReflectionMemoryProposalFinalizeService,
  getDailyReflectionRepository,
  isDailyReflectionUploadEnabled
} from "@/lib/server/daily-reflection";

const ADMISSION_LEASE_DURATION_MS = 60_000;

function missing() {
  return NextResponse.json({ error: "daily_reflection_not_found" }, { status: 404 });
}

function conflict(error: string, retryable = false) {
  return NextResponse.json({ error, retryable }, { status: 409 });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ reflectionId: string }> }
) {
  if (!isDailyReflectionUploadEnabled()) return missing();
  const reflectionId = DailyReflectionIdSchema.safeParse((await params).reflectionId);
  if (!reflectionId.success) {
    return NextResponse.json({ error: "invalid_reflection_id" }, { status: 400 });
  }

  let authContext;
  try {
    authContext = await requireAuthContext(request);
  } catch (error) {
    if (isUnauthenticatedError(error)) return unauthorizedResponse();
    throw error;
  }
  const rawPayload = await request.json().catch(() => null);
  const v2Payload = DailyReflectionV2FinalizeRequestSchema.safeParse(rawPayload);
  const v1Payload = DailyReflectionFinalizeRequestSchema.safeParse(rawPayload);
  if (!v2Payload.success && !v1Payload.success) {
    return NextResponse.json({ error: "invalid_finalize_input" }, { status: 400 });
  }

  const repository = getDailyReflectionRepository();
  if (v2Payload.success) {
    let finalized;
    try {
      if (v2Payload.data.retryConfirmationId) {
        // The original request fingerprint includes its original version, which a
        // new browser never submitted. Resume only an existing, frozen operation.
        const accountId = authContext.user.id;
        const id = reflectionId.data;
        const reflection = repository.getReflection(accountId, id);
        const confirmation = ReflectionConfirmationV2Schema.safeParse(repository.getConfirmation(accountId, id)).data;
        const operation = repository.getAdmissionOperation(accountId, id);
        if (reflection.version !== v2Payload.data.expectedVersion) {
          throw new DailyReflectionVersionConflictError(reflection.version);
        }
        if (reflection.status !== "admission_failed" || operation?.status !== "admission_failed"
          || !confirmation
          || confirmation.id !== v2Payload.data.retryConfirmationId || operation.confirmationId !== confirmation.id
          || confirmation.operationKey !== v2Payload.data.operationKey
          || confirmation.saveIntent !== "retain_selected" || v2Payload.data.saveIntent !== confirmation.saveIntent) {
          return conflict("daily_reflection_finalize_idempotency_conflict");
        }
        finalized = { confirmation, operation, reused: true };
      } else finalized = repository.finalizeReviewV2({
        accountId: authContext.user.id,
        reflectionId: reflectionId.data,
        expectedVersion: v2Payload.data.expectedVersion,
        operationKey: v2Payload.data.operationKey,
        saveIntent: v2Payload.data.saveIntent
      });
    } catch (error) {
      if (error instanceof DailyReflectionNotFoundError) return missing();
      if (error instanceof DailyReflectionVersionConflictError) {
        return NextResponse.json(
          { error: "version_conflict", currentVersion: error.currentVersion },
          { status: 409 }
        );
      }
      if (error instanceof DailyReflectionConflictError) {
        return conflict(error.code);
      }
      throw error;
    }

    if (v2Payload.data.saveIntent === "recap_only") {
      if (finalized.operation !== null) {
        return conflict("daily_reflection_v2_admission_contract_conflict", true);
      }
      return NextResponse.json(DailyReflectionV2FinalizeResponseSchema.parse({
        reflection: repository.getReflection(authContext.user.id, reflectionId.data),
        confirmation: finalized.confirmation,
        admission: { exists: false },
        reused: finalized.reused
      }));
    }

    try {
      const executionMethod = repository.getAdmissionExecutionMethod(
        authContext.user.id,
        reflectionId.data
      );
      const admissionService = executionMethod === "memory_proposal_v1"
        ? getDailyReflectionMemoryProposalFinalizeService()
        : executionMethod === "legacy_direct_v1"
          ? getDailyReflectionMemoryAdmissionService()
          : null;
      if (!admissionService) {
        return conflict("daily_reflection_v2_admission_contract_conflict", true);
      }
      await admissionService.admitUnderLease({
        accountId: authContext.user.id,
        reflectionId: reflectionId.data,
        leaseOwner: `daily-reflection-finalize:${randomUUID()}`,
        leaseDurationMs: ADMISSION_LEASE_DURATION_MS
      });
    } catch (error) {
      if (error instanceof DailyReflectionNotFoundError) return missing();
      if (error instanceof DailyReflectionMemoryProposalConfirmationRequiredError) {
        return NextResponse.json({
          error: error.code,
          proposalId: error.proposalId,
          cardId: error.cardId,
          confirmationRequirements: error.confirmationRequirements,
          retryable: false
        }, { status: 409 });
      }
      if (error instanceof DailyReflectionConflictError) {
        if (
          error.code === "daily_reflection_admission_busy"
          || error.code === "daily_reflection_admission_claim_conflict"
          || error.code === "daily_reflection_admission_lease_lost"
        ) {
          return conflict("daily_reflection_admission_in_progress", true);
        }
        if (error.code === "daily_reflection_delete_requested") return missing();
      }
      if (error instanceof DailyReflectionMemoryAdmissionError || error instanceof Error) {
        return NextResponse.json({
          error: "daily_reflection_memory_admission_failed",
          retryable: true
        }, { status: 503 });
      }
      throw error;
    }
    const operation = repository.getAdmissionOperation(
      authContext.user.id,
      reflectionId.data
    );
    if (!operation) {
      return conflict("daily_reflection_v2_admission_contract_conflict", true);
    }
    return NextResponse.json(DailyReflectionV2FinalizeResponseSchema.parse({
      reflection: repository.getReflection(authContext.user.id, reflectionId.data),
      confirmation: finalized.confirmation,
      admission: {
        exists: true,
        operation,
        results: repository.listAdmissionResults(authContext.user.id, operation.id)
      },
      reused: finalized.reused
    }));
  }

  if (!v1Payload.success) {
    return NextResponse.json({ error: "invalid_finalize_input" }, { status: 400 });
  }
  const payload = v1Payload.data;
  let finalized;
  try {
    finalized = repository.finalizeReview({
      accountId: authContext.user.id,
      reflectionId: reflectionId.data,
      expectedVersion: payload.expectedVersion,
      idempotencyKey: payload.idempotencyKey
    });
  } catch (error) {
    if (error instanceof DailyReflectionNotFoundError) return missing();
    if (error instanceof DailyReflectionVersionConflictError) {
      return NextResponse.json(
        { error: "version_conflict", currentVersion: error.currentVersion },
        { status: 409 }
      );
    }
    if (error instanceof DailyReflectionConflictError) {
      return conflict("daily_reflection_finalize_conflict");
    }
    throw error;
  }

  try {
    await getDailyReflectionMemoryAdmissionService().admitUnderLease({
      accountId: authContext.user.id,
      reflectionId: reflectionId.data,
      leaseOwner: `daily-reflection-finalize:${randomUUID()}`,
      leaseDurationMs: ADMISSION_LEASE_DURATION_MS
    });
  } catch (error) {
    if (error instanceof DailyReflectionNotFoundError) return missing();
    if (error instanceof DailyReflectionConflictError) {
      if (
        error.code === "daily_reflection_admission_busy"
        || error.code === "daily_reflection_admission_claim_conflict"
        || error.code === "daily_reflection_admission_lease_lost"
      ) {
        return conflict("daily_reflection_admission_in_progress", true);
      }
      if (error.code === "daily_reflection_delete_requested") return missing();
    }
    if (error instanceof DailyReflectionMemoryAdmissionError || error instanceof Error) {
      return NextResponse.json({
        error: "daily_reflection_memory_admission_failed",
        retryable: true
      }, { status: 503 });
    }
    throw error;
  }

  const reflection = repository.getReflection(authContext.user.id, reflectionId.data);
  const confirmation = repository.getConfirmation(authContext.user.id, reflectionId.data);
  const admissionOperation = repository.getAdmissionOperation(
    authContext.user.id,
    reflectionId.data
  );
  if (!confirmation || !admissionOperation) {
    return conflict("daily_reflection_finalize_conflict", true);
  }
  return NextResponse.json(DailyReflectionFinalizeResponseSchema.parse({
    reflection,
    confirmation,
    admissionOperation,
    admissionResults: repository.listAdmissionResults(
      authContext.user.id,
      admissionOperation.id
    ),
    reused: finalized.reused
  }));
}
