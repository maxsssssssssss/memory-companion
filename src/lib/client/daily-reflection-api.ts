import { sessionFetch } from "./session-change";
import { createSessionLogout } from "./session-logout";
import { z } from "zod";

import { AuthUserSchema } from "@/lib/client/date-companion-api";
import { RecordingDateSchema } from "@/lib/domain/day-payload";
import {
  DailyReflectionClientReportedDurationMsSchema
} from "@/lib/domain/daily-reflection-duration";
import {
  DAILY_REFLECTION_INPUT_ACCOUNT_HEADER,
  DailyReflectionCandidateUpdateRequestSchema,
  DailyReflectionCandidateUpdateResponseSchema,
  DailyReflectionCardUpdateRequestSchema,
  DailyReflectionCardUpdateResponseSchema,
  DailyReflectionCandidateExcludeRequestSchema,
  DailyReflectionCandidateExcludeResponseSchema,
  DailyReflectionManualCandidateV2CreateRequestSchema,
  DailyReflectionManualCandidateV2CreateResponseSchema,
  DailyReflectionCandidateRevocationRequestSchema,
  DailyReflectionCandidateRevocationResponseSchema,
  DailyReflectionDetailResponseSchema,
  DailyReflectionHistoryResponseSchema,
  DailyReflectionOperationLookupResponseSchema,
  DailyReflectionOperationUploadStateSchema,
  DailyReflectionUploadFailureSchema,
  DailyReflectionUploadSourceSchema,
  DailyReflectionWorkingCardDetailResponseSchema,
  DailyReflectionWorkingCardLifecycleRequestSchema,
  DailyReflectionWorkingCardListQuerySchema,
  DailyReflectionWorkingCardListResponseSchema,
  DailyReflectionWorkingCardSaveRequestSchema,
  DailyReflectionWorkingCardUpdateRequestSchema,
  DailyReflectionV2FinalizeRequestSchema,
  DailyReflectionV2FinalizeResponseSchema,
  type DailyReflectionCandidateUpdateRequest,
  type DailyReflectionCandidateUpdateResponse,
  type DailyReflectionCardUpdateRequest,
  type DailyReflectionCardUpdateResponse,
  type DailyReflectionCandidateRevocationRequest,
  type DailyReflectionCandidateRevocationResponse,
  type DailyReflectionDetailResponse,
  type DailyReflectionHistoryItem,
  type DailyReflectionOperationLookupResponse,
  type DailyReflectionOperationUploadState,
  type DailyReflectionUploadFailure,
  type DailyReflectionUploadSource,
  type DailyReflectionWorkingCardDetailResponse,
  type DailyReflectionWorkingCardLifecycleRequest,
  type DailyReflectionWorkingCardListQuery,
  type DailyReflectionWorkingCardListResponse,
  type DailyReflectionWorkingCardSaveRequest,
  type DailyReflectionWorkingCardUpdateRequest,
  type DailyReflectionV2FinalizeRequest,
  type DailyReflectionV2FinalizeResponse
} from "@/lib/domain/daily-reflection-api";
import {
  DailyReflectionIdSchema,
  DailyReflectionStatusSchema,
  DailyReflectionVersionSchema,
  DailyReflectionV2CapturePurposeSchema,
  DailyReflectionV2InputAdapterSchema,
  DailyReflectionV2InputSchema,
  DailyReflectionV2SourceOriginSchema,
  type DailyReflectionV2Input
} from "@/lib/domain/daily-reflection";
import {
  DailyReflectionCardMemoryRevocationLookupResponseSchema,
  DailyReflectionCardMemoryRevocationRequestSchema,
  DailyReflectionCardMemoryRevocationResponseSchema,
  type DailyReflectionCardMemoryRevocationLookupResponse,
  type DailyReflectionCardMemoryRevocationRequest,
  type DailyReflectionCardMemoryRevocationResponse
} from "@/lib/domain/daily-reflection-memory-revocation";
import {
  DailyReflectionMemoryDetailResponseSchema,
  DailyReflectionMemoryListResponseSchema,
  type DailyReflectionMemoryDetailResponse,
  type DailyReflectionMemoryListResponse
} from "@/lib/domain/daily-reflection-memory-view";
import {
  DailyReflectionMemoryProposalAdmitRequestSchema,
  DailyReflectionMemoryProposalClientViewSchema,
  DailyReflectionMemoryProposalEvaluateRequestSchema,
  DailyReflectionWorkingCardMemoryLookupResponseSchema,
  DailyReflectionMemoryProposalConfirmationRequirementSchema,
  DailyReflectionMemoryProposalCreateRequestSchema,
  DailyReflectionMemoryProposalReasonSchema,
  DailyReflectionMemoryRecommendationResponseSchema,
  type DailyReflectionMemoryRecommendationResponse
} from "@/lib/domain/daily-reflection-memory-proposal";
import {
  DailyReflectionDailyReturnResponseSchema,
  DailyReflectionWeeklyReflectionResponseSchema,
  type DailyReflectionDailyReturnResponse,
  type DailyReflectionWeeklyReflectionResponse
} from "@/lib/domain/daily-reflection-return";
import {
  DailyReflectionQueryRequestSchema,
  DailyReflectionQueryResponseSchema,
  type DailyReflectionQueryRequest,
  type DailyReflectionQueryResponse
} from "@/lib/domain/daily-reflection-query";
import type { AuthUser } from "@/lib/domain/date-companion";
import { PipelineExecutionModeSchema } from "@/lib/domain/types";

export {
  DailyReflectionUploadSourceSchema,
  type DailyReflectionUploadSource
};

export type DailyReflectionUploadInput = Readonly<{
  file: File;
}> & DailyReflectionV2Input;

export type DailyReflectionBrowserRecordingInput = Readonly<{
  file: File;
  clientReportedDurationMs?: number;
}> & DailyReflectionV2Input;

const DailyReflectionMemoryProposalCreateResponseSchema = z.object({
  proposal: DailyReflectionMemoryProposalClientViewSchema,
  reused: z.boolean()
}).strict();

const DailyReflectionMemoryProposalAdmissionResponseSchema = z.object({
  status: z.enum(["approved", "needs_confirmation", "rejected", "admitted", "already_exists"]),
  proposal: DailyReflectionMemoryProposalClientViewSchema,
  memoryId: DailyReflectionIdSchema.nullable(),
  reasons: z.array(DailyReflectionMemoryProposalReasonSchema).max(64),
  confirmationRequirements: z.array(
    DailyReflectionMemoryProposalConfirmationRequirementSchema
  ).max(4)
}).strict().superRefine((result, context) => {
  const admitted = result.status === "admitted" || result.status === "already_exists";
  if (result.status === "approved" && result.proposal.status !== "approved") {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["proposal", "status"],
      message: "approved evaluation requires an approved proposal"
    });
  }
  if (
    admitted !== (result.proposal.status === "admitted")
    || admitted !== (result.memoryId !== null)
    || (admitted && result.memoryId !== result.proposal.memoryId)
  ) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["status"],
      message: "admission result does not match proposal state"
    });
  }
  if (result.status === "rejected" && result.proposal.status !== "rejected") {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["proposal", "status"],
      message: "rejected result requires a rejected proposal"
    });
  }
  if (result.status === "rejected" && result.memoryId !== null) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["memoryId"],
      message: "rejected result cannot expose a Memory id"
    });
  }
  if (
    result.status === "needs_confirmation"
    && (
      result.proposal.status !== "pending"
      || result.memoryId !== null
      || result.confirmationRequirements.length === 0
    )
  ) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["confirmationRequirements"],
      message: "confirmation result requires a pending proposal and explicit requirements"
    });
  }
  if (
    result.status !== "needs_confirmation"
    && result.confirmationRequirements.length > 0
  ) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["confirmationRequirements"],
      message: "only confirmation results may expose requirements"
    });
  }
  if (
    JSON.stringify(result.confirmationRequirements)
    !== JSON.stringify(result.proposal.confirmationRequirements)
  ) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["confirmationRequirements"],
      message: "admission requirements must match the proposal"
    });
  }
});

export type DailyReflectionWorkingCardMemoryLookupResponse = z.infer<
  typeof DailyReflectionWorkingCardMemoryLookupResponseSchema
>;
export type DailyReflectionMemoryProposalCreateRequest = z.infer<
  typeof DailyReflectionMemoryProposalCreateRequestSchema
>;
export type DailyReflectionMemoryProposalCreateResponse = z.infer<
  typeof DailyReflectionMemoryProposalCreateResponseSchema
>;
export type DailyReflectionMemoryProposalAdmitRequest = z.infer<
  typeof DailyReflectionMemoryProposalAdmitRequestSchema
>;
export type DailyReflectionMemoryProposalAdmissionResponse = z.infer<
  typeof DailyReflectionMemoryProposalAdmissionResponseSchema
>;

const DailyReflectionUploadInputSchema = z.object({
  file: z.custom<File>(
    (value) => typeof File !== "undefined" && value instanceof File,
    "A recording file is required"
  ),
  operationKey: z.string().trim().min(1).max(512),
  inputAdapter: DailyReflectionV2InputAdapterSchema,
  sourceOrigin: DailyReflectionV2SourceOriginSchema,
  capturePurpose: DailyReflectionV2CapturePurposeSchema,
  recordingDate: RecordingDateSchema,
}).strict();

const DailyReflectionBrowserRecordingInputSchema = z.object({
  file: z.custom<File>(
    (value) => typeof File !== "undefined" && value instanceof File,
    "A browser recording file is required"
  ),
  operationKey: z.string().trim().min(1).max(512),
  inputAdapter: z.literal("browser_recorder"),
  sourceOrigin: DailyReflectionV2SourceOriginSchema,
  capturePurpose: DailyReflectionV2CapturePurposeSchema,
  recordingDate: RecordingDateSchema,
  clientReportedDurationMs: DailyReflectionClientReportedDurationMsSchema.optional()
}).strict();

const AuthResponseSchema = z.object({ user: AuthUserSchema }).strict();
const LogoutResponseSchema = z.object({ ok: z.literal(true) }).strict();
const DailyReflectionUploadReceiptSchema = z.object({
  reflectionId: DailyReflectionIdSchema,
  uploadId: DailyReflectionIdSchema,
  jobId: DailyReflectionIdSchema,
  operationKey: z.string().trim().min(1).max(512),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/u),
  capturePurpose: DailyReflectionV2CapturePurposeSchema,
  status: DailyReflectionStatusSchema,
  executionMode: PipelineExecutionModeSchema,
  queueJobId: DailyReflectionIdSchema.optional(),
  persistencePending: z.boolean().optional(),
  enqueueDeferred: z.boolean().optional(),
  warning: z.literal("pipeline_queue_unavailable").optional(),
  reused: z.boolean().optional()
}).strict();

export const DailyReflectionOperationReceiptSchema = DailyReflectionUploadReceiptSchema.extend(
  DailyReflectionV2InputSchema.shape
).strict();

const DailyReflectionActionReceiptSchema = z.object({
  reflectionId: DailyReflectionIdSchema,
  uploadId: DailyReflectionIdSchema,
  jobId: DailyReflectionIdSchema,
  status: DailyReflectionStatusSchema,
  executionMode: PipelineExecutionModeSchema,
  queueJobId: DailyReflectionIdSchema.optional(),
  enqueueDeferred: z.boolean().optional(),
  warning: z.literal("pipeline_queue_unavailable").optional()
}).strict();

const DailyReflectionCancelReceiptSchema = z.object({
  reflectionId: DailyReflectionIdSchema,
  status: z.literal("cancelled")
}).strict();

const ErrorCodeResponseSchema = z.object({
  error: z.string().trim().min(1).max(256),
  message: z.string().max(4_000).optional(),
  reflectionId: DailyReflectionIdSchema.optional(),
  uploadId: DailyReflectionIdSchema.optional(),
  currentVersion: z.number().int().nonnegative().optional(),
  retryable: z.boolean().optional(),
  uploadState: DailyReflectionOperationUploadStateSchema.optional(),
  uploadFailure: DailyReflectionUploadFailureSchema.nullable().optional()
}).strict();

export type DailyReflectionUploadReceipt = z.infer<
  typeof DailyReflectionOperationReceiptSchema
>;
export type DailyReflectionManualCandidateInput = z.infer<
  typeof DailyReflectionManualCandidateV2CreateRequestSchema
>;
export type DailyReflectionManualCandidateResponse = z.infer<
  typeof DailyReflectionManualCandidateV2CreateResponseSchema
>;
export type DailyReflectionCandidateExcludeInput = z.infer<
  typeof DailyReflectionCandidateExcludeRequestSchema
>;
export type DailyReflectionCandidateExcludeResponse = z.infer<
  typeof DailyReflectionCandidateExcludeResponseSchema
>;
export type DailyReflectionActionReceipt = z.infer<
  typeof DailyReflectionActionReceiptSchema
>;
export type DailyReflectionCancelReceipt = z.infer<
  typeof DailyReflectionCancelReceiptSchema
>;

export interface DailyReflectionApi {
  getCurrentUser(signal?: AbortSignal): Promise<AuthUser | null>;
  logout(signal?: AbortSignal): Promise<void>;
  list(signal?: AbortSignal): Promise<DailyReflectionHistoryItem[]>;
  upload(
    input: DailyReflectionUploadInput,
    signal?: AbortSignal
  ): Promise<DailyReflectionUploadReceipt>;
  uploadBrowserRecording(
    input: DailyReflectionBrowserRecordingInput,
    signal?: AbortSignal
  ): Promise<DailyReflectionUploadReceipt>;
  get(
    reflectionId: string,
    signal?: AbortSignal
  ): Promise<DailyReflectionDetailResponse>;
  getOperation(
    operationKey: string,
    signal?: AbortSignal
  ): Promise<DailyReflectionOperationLookupResponse>;
  updateCards(
    reflectionId: string,
    input: DailyReflectionCardUpdateRequest,
    signal?: AbortSignal
  ): Promise<DailyReflectionCardUpdateResponse>;
  listWorkingCards(
    input?: Partial<DailyReflectionWorkingCardListQuery>,
    signal?: AbortSignal
  ): Promise<DailyReflectionWorkingCardListResponse>;
  getWorkingCard(
    cardId: string,
    signal?: AbortSignal
  ): Promise<DailyReflectionWorkingCardDetailResponse>;
  saveWorkingCard(
    reflectionId: string,
    cardId: string,
    input: DailyReflectionWorkingCardSaveRequest,
    signal?: AbortSignal
  ): Promise<DailyReflectionWorkingCardDetailResponse>;
  updateWorkingCard(
    cardId: string,
    input: DailyReflectionWorkingCardUpdateRequest,
    signal?: AbortSignal
  ): Promise<DailyReflectionWorkingCardDetailResponse>;
  archiveWorkingCard(
    cardId: string,
    input: DailyReflectionWorkingCardLifecycleRequest,
    signal?: AbortSignal
  ): Promise<DailyReflectionWorkingCardDetailResponse>;
  restoreWorkingCard(
    cardId: string,
    input: DailyReflectionWorkingCardLifecycleRequest,
    signal?: AbortSignal
  ): Promise<DailyReflectionWorkingCardDetailResponse>;
  removeWorkingCard(
    cardId: string,
    input: DailyReflectionWorkingCardLifecycleRequest,
    signal?: AbortSignal
  ): Promise<DailyReflectionWorkingCardDetailResponse>;
  getWorkingCardMemoryProposal(cardId: string, signal?: AbortSignal): Promise<DailyReflectionWorkingCardMemoryLookupResponse>;
  evaluateMemoryProposal(
    proposalId: string,
    input: z.infer<typeof DailyReflectionMemoryProposalEvaluateRequestSchema>,
    signal?: AbortSignal
  ): Promise<DailyReflectionMemoryProposalAdmissionResponse>;
  createWorkingCardMemoryProposal(
    cardId: string,
    input: DailyReflectionMemoryProposalCreateRequest,
    signal?: AbortSignal
  ): Promise<DailyReflectionMemoryProposalCreateResponse>;
  admitMemoryProposal(
    proposalId: string,
    input: DailyReflectionMemoryProposalAdmitRequest,
    signal?: AbortSignal
  ): Promise<DailyReflectionMemoryProposalAdmissionResponse>;
  getMemoryRecommendations(
    reflectionId: string,
    signal?: AbortSignal
  ): Promise<DailyReflectionMemoryRecommendationResponse>;
  getWorkingCardMemoryRevocation(
    cardId: string,
    signal?: AbortSignal
  ): Promise<DailyReflectionCardMemoryRevocationLookupResponse>;
  revokeWorkingCardMemory(
    cardId: string,
    input: DailyReflectionCardMemoryRevocationRequest,
    signal?: AbortSignal
  ): Promise<DailyReflectionCardMemoryRevocationResponse>;
  listMemories(signal?: AbortSignal): Promise<DailyReflectionMemoryListResponse>;
  getMemory(
    memoryId: string,
    signal?: AbortSignal
  ): Promise<DailyReflectionMemoryDetailResponse>;
  getDailyReturn(
    input?: { date?: string },
    signal?: AbortSignal
  ): Promise<DailyReflectionDailyReturnResponse>;
  getWeeklyReflection(
    input?: { endDate?: string },
    signal?: AbortSignal
  ): Promise<DailyReflectionWeeklyReflectionResponse>;
  queryReflection(
    input: DailyReflectionQueryRequest,
    signal?: AbortSignal
  ): Promise<DailyReflectionQueryResponse>;
  updateCandidates(
    reflectionId: string,
    input: DailyReflectionCandidateUpdateRequest,
    signal?: AbortSignal
  ): Promise<DailyReflectionCandidateUpdateResponse>;
  createManualCandidate(
    reflectionId: string,
    input: DailyReflectionManualCandidateInput,
    signal?: AbortSignal
  ): Promise<DailyReflectionManualCandidateResponse>;
  excludeCandidate(
    reflectionId: string,
    candidateId: string,
    input: DailyReflectionCandidateExcludeInput,
    signal?: AbortSignal
  ): Promise<DailyReflectionCandidateExcludeResponse>;
  finalize(
    reflectionId: string,
    input: DailyReflectionV2FinalizeRequest,
    signal?: AbortSignal
  ): Promise<DailyReflectionV2FinalizeResponse>;
  revokeCandidate(
    reflectionId: string,
    candidateId: string,
    input: DailyReflectionCandidateRevocationRequest,
    signal?: AbortSignal
  ): Promise<DailyReflectionCandidateRevocationResponse>;
  cancel(
    reflectionId: string,
    signal?: AbortSignal
  ): Promise<DailyReflectionCancelReceipt>;
  retry(
    reflectionId: string,
    signal?: AbortSignal
  ): Promise<DailyReflectionActionReceipt>;
  delete(reflectionId: string, signal?: AbortSignal): Promise<void>;
}

const ERROR_MESSAGES: Readonly<Record<string, string>> = {
  unauthenticated: "登录已失效，请重新登录。",
  feature_disabled: "日常复盘暂时不可用。",
  daily_reflection_not_found: "这条复盘不存在或已被删除。",
  invalid_reflection_id: "复盘记录无效，请返回后重试。",
  invalid_upload_input: "请选择来源、录音日期和音频文件。",
  invalid_multipart: "录音上传内容无效，请重新选择文件。",
  missing_file: "请选择要上传的音频文件。",
  empty_file: "所选音频文件为空。",
  file_too_large: "音频文件不能超过 300MB。",
  unsupported_audio_format: "暂不支持这种音频格式。",
  invalid_source_origin: "请选择这段录音的来源。",
  invalid_idempotency_key: "上传请求无效，请重新尝试。",
  invalid_upload_body: "无法读取所选音频，请重新选择文件。",
  daily_reflection_idempotency_conflict: "这次上传与已有记录不一致，请重新选择文件。",
  daily_reflection_cancelled: "这条复盘已取消。",
  daily_reflection_upload_persist_failed: "录音保存失败，原音频尚未确认保存。请核对状态后重试上传。",
  daily_reflection_audio_no_track: "音频中没有可读取的音轨，请重新选择有声音的原文件或重新录制。",
  daily_reflection_audio_invalid: "音频损坏或不完整，无法保存。请重新选择完整的原文件或重新录制。",
  daily_reflection_audio_codec_unsupported: "暂不支持这段音频的编码，请选择其他受支持的原文件。",
  daily_reflection_profile_input_invalid: "这段音频不符合当前录入方式，请删除失败记录后重新选择文件。",
  daily_reflection_input_method_invalid: "这次录入方式无效，请删除失败记录后重新录制或选择文件。",
  daily_reflection_duration_missing: "无法取得有效音频时长，请选择完整的原文件或重新录制。",
  daily_reflection_duration_invalid: "音频时长无效，请选择完整的原文件或重新录制。",
  daily_reflection_duration_too_short: "录音太短，无法整理。请重新录制一段更完整的内容。",
  daily_reflection_duration_probe_timeout: "服务器检查音频时超时，保存没有完成。请核对状态后重试上传。",
  daily_reflection_duration_decode_timeout: "服务器读取音频时超时，保存没有完成。请核对状态后重试上传。",
  daily_reflection_duration_tool_unavailable: "服务器的音频处理工具暂不可用，保存没有完成。请保留原文件并稍后重试。",
  daily_reflection_duration_probe_failed: "服务器未能读取音频时长，保存没有完成。请保留原文件并核对状态后重试。",
  daily_reflection_upload_lease_lost: "本次保存已中断，原音频尚未确认保存。请核对状态后重试上传。",
  daily_reflection_upload_interrupted: "上传已中断，原音频尚未确认保存。请核对状态后重试上传。",
  daily_reflection_evidence_unavailable: "复盘内容暂时无法加载，请稍后重试。",
  daily_reflection_cannot_cancel_failed: "处理已停止，可重试或删除这条记录。",
  daily_reflection_retry_requires_failed: "当前记录无需重试。",
  daily_reflection_retry_requires_upload_binding: "原录音已不可用，无法重试。",
  daily_reflection_cancel_conflict: "取消未完成，请刷新后重试。",
  daily_reflection_delete_conflict: "删除未完成，请刷新后重试。",
  daily_reflection_cleanup_failed: "清理录音未完成，请稍后重试。",
  invalid_candidate_update: "这条内容的选择无法保存，请重新检查后再试。",
  invalid_manual_candidate_v2: "手写内容还不完整，请检查后再试。",
  invalid_candidate_exclusion: "这张卡片暂时无法删除，请重新加载后再试。",
  daily_reflection_candidate_limit_exceeded: "这次复盘已经有足够多的卡片了。",
  daily_reflection_candidate_already_excluded: "这张卡片已经移出本次选择。",
  daily_reflection_confirmation_evidence_unavailable: "可核对的原话暂时不可用，请重新加载后再试。",
  invalid_finalize_input: "这次确认无法提交，请重新加载后再试。",
  version_conflict: "这份复盘已经在其他页面更新，请重新加载最新内容。",
  daily_reflection_subject_invalid: "所选人物已经不可用，请重新加载最新内容。",
  daily_reflection_review_not_editable: "这份复盘已经不能继续修改，请重新加载最新内容。",
  daily_reflection_candidate_finalized: "这条内容已经完成确认，请重新加载最新内容。",
  daily_reflection_candidates_pending: "还有内容没有选择是否记住，请先完成确认。",
  daily_reflection_finalize_idempotency_conflict: "这次确认状态已经变化，请重新加载最新内容。",
  invalid_candidate_revocation_target: "这条内容无法撤销，请重新加载最新内容。",
  invalid_candidate_revocation_input: "撤销请求无效，请重新加载后再试。",
  daily_reflection_candidate_revocation_conflict: "撤销状态正在变化，请稍后重试。",
  daily_reflection_candidate_revocation_failed: "这条内容暂时没有撤销成功，请稍后重试。",
  daily_reflection_candidate_revocation_memory_failed: "这条内容暂时没有撤销成功，请稍后重试。",
  daily_reflection_candidate_revocation_receipt_failed: "撤销结果暂时没有确认，请稍后重试。",
  daily_reflection_candidate_revocation_index_refresh_failed: "这条内容已开始撤销，请稍后重试确认结果。",
  daily_reflection_working_card_not_found: "这张卡片不存在或已不可用。",
  daily_reflection_working_card_evidence_unavailable: "这张卡片的原始依据已不可用，无法保存。",
  daily_reflection_working_card_archived: "这张卡片已归档，请先恢复后再操作。",
  daily_reflection_working_card_not_editable: "这张卡片当前不能编辑。",
  daily_reflection_working_card_relation_invalid: "关联的卡片不存在或已移除。",
  daily_reflection_working_card_transition_invalid: "这张卡片当前不能执行该操作。",
  invalid_daily_reflection_memory_proposal: "这张卡片暂时无法申请长期记住，请重新加载后再试。",
  invalid_memory_proposal_admission: "这张卡片暂时无法进入长期记忆，请重新加载后再试。",
  daily_reflection_memory_proposal_source_invalid: "这张卡片的原始依据已不可用，无法长期记住。",
  daily_reflection_memory_proposal_revoked: "这张卡片对应的长期记忆已经撤销。",
  daily_reflection_memory_proposal_publication_failed: "长期记忆还没有完成保存，请稍后重试。",
  daily_reflection_memory_proposal_admission_failed: "长期记忆还没有完成保存，请稍后重试。",
  invalid_working_card_memory_revocation: "撤销长期记忆来源的请求无效，请重新加载后再试。",
  daily_reflection_card_memory_revocation_failed: "这张卡片的长期记忆来源暂时没有撤销成功，请稍后重试。",
  daily_reflection_card_memory_revocation_index_refresh_failed: "撤销已完成，检索刷新仍在重试中。",
  invalid_daily_return_query: "回看日期无效，请刷新后再试。",
  invalid_weekly_reflection_query: "周回顾日期无效，请刷新后再试。",
  invalid_response: "服务器返回了无法识别的数据，请稍后重试。",
  network_error: "网络连接失败，请检查网络后重试。"
};

function fallbackErrorMessage(status: number): string {
  if (status === 401) return ERROR_MESSAGES.unauthenticated;
  if (status === 404) return "请求的复盘记录不可用。";
  if (status === 409) return "这份复盘已经在其他页面更新，请重新加载最新内容。";
  if (status >= 400 && status < 500) return "请求内容有误，请检查后重试。";
  return "暂时无法完成操作，请稍后重试。";
}

function errorMessage(status: number, code: string): string {
  return ERROR_MESSAGES[code] ?? fallbackErrorMessage(status);
}

export class DailyReflectionApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly uploadState?: DailyReflectionOperationUploadState;
  readonly uploadFailure?: DailyReflectionUploadFailure | null;
  readonly reflectionId?: string;

  constructor(
    status: number,
    code: string,
    message: string = errorMessage(status, code),
    options?: ErrorOptions & { uploadState?: DailyReflectionOperationUploadState; uploadFailure?: DailyReflectionUploadFailure | null; reflectionId?: string }
  ) {
    super(message, options);
    this.name = "DailyReflectionApiError";
    this.status = status;
    this.code = code;
    this.uploadState = options?.uploadState;
    this.uploadFailure = options?.uploadFailure;
    this.reflectionId = options?.reflectionId;
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

async function responsePayload(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch (cause) {
    throw new DailyReflectionApiError(
      response.status,
      "invalid_response",
      errorMessage(response.status, "invalid_response"),
      { cause }
    );
  }
}

function responseError(response: Response, payload: unknown): DailyReflectionApiError {
  const parsed = ErrorCodeResponseSchema.safeParse(payload);
  const code = response.status === 401
    ? "unauthenticated"
    : parsed.success
      ? parsed.data.error
      : `http_${response.status}`;
  return new DailyReflectionApiError(response.status, code, undefined, parsed.success ? {
    uploadState: parsed.data.uploadState, uploadFailure: parsed.data.uploadFailure, reflectionId: parsed.data.reflectionId
  } : undefined);
}

export function reflectionUploadFailureMessage(failure: DailyReflectionUploadFailure): string {
  return errorMessage(503, failure.code);
}

async function parseJsonResponse<Schema extends z.ZodTypeAny>(
  response: Response,
  schema: Schema
): Promise<z.output<Schema>> {
  const payload = await responsePayload(response);
  if (!response.ok) throw responseError(response, payload);
  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    throw new DailyReflectionApiError(
      response.status,
      "invalid_response",
      errorMessage(response.status, "invalid_response"),
      { cause: parsed.error }
    );
  }
  return parsed.data;
}

function reflectionPath(reflectionId: string): string {
  const parsed = DailyReflectionIdSchema.safeParse(reflectionId);
  if (!parsed.success) {
    throw new DailyReflectionApiError(400, "invalid_reflection_id");
  }
  return `/api/daily-reflections/${encodeURIComponent(parsed.data)}`;
}

function candidatePath(reflectionId: string, candidateId: string): string {
  const parsed = DailyReflectionIdSchema.safeParse(candidateId);
  if (!parsed.success) {
    throw new DailyReflectionApiError(400, "invalid_candidate_revocation_target");
  }
  return `${reflectionPath(reflectionId)}/candidates/${encodeURIComponent(parsed.data)}`;
}

function workingCardPath(cardId: string): string {
  const parsed = DailyReflectionIdSchema.safeParse(cardId);
  if (!parsed.success) {
    throw new DailyReflectionApiError(400, "invalid_working_card_id");
  }
  return `/api/daily-reflections/cards/${encodeURIComponent(parsed.data)}`;
}

export function createDailyReflectionApi(
  fetchImpl: typeof fetch = fetch,
  getInputAccount?: () => string | null
): DailyReflectionApi {
  function inputAccountHeaders() {
    const accountId = getInputAccount?.();
    return accountId ? { [DAILY_REFLECTION_INPUT_ACCOUNT_HEADER]: accountId } : undefined;
  }

  const sameOrigin = async (
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> => {
    try {
      return await sessionFetch(input, { ...init, credentials: "same-origin" }, fetchImpl);
    } catch (cause) {
      if (isAbortError(cause) || init?.signal?.aborted) throw cause;
      throw new DailyReflectionApiError(
        0,
        "network_error",
        errorMessage(0, "network_error"),
        { cause }
      );
    }
  };

  const session = createSessionLogout(sameOrigin);
  return {
    async getCurrentUser(signal) {
      return session.identify(signal, async response => {
        if (response.status === 401) {
          await response.body?.cancel().catch(() => undefined);
          return null;
        }
        return (await parseJsonResponse(response, AuthResponseSchema)).user;
      });
    },

    async logout(signal) {
      await session.logout(signal, response => parseJsonResponse(response, LogoutResponseSchema));
    },

    async list(signal) {
      const response = await sameOrigin("/api/daily-reflections", {
        method: "GET",
        signal
      });
      return (await parseJsonResponse(response, DailyReflectionHistoryResponseSchema)).reflections;
    },

    async upload(input, signal) {
      const parsedInput = DailyReflectionUploadInputSchema.safeParse(input);
      if (!parsedInput.success) {
        throw new DailyReflectionApiError(
          400,
          "invalid_upload_input",
          errorMessage(400, "invalid_upload_input"),
          { cause: parsedInput.error }
        );
      }
      const body = new FormData();
      body.set("file", parsedInput.data.file);
      body.set("sourceOrigin", parsedInput.data.sourceOrigin);
      body.set("operationKey", parsedInput.data.operationKey);
      body.set("idempotencyKey", parsedInput.data.operationKey);
      body.set("recordingDate", parsedInput.data.recordingDate);
      body.set("inputAdapter", parsedInput.data.inputAdapter);
      body.set("capturePurpose", parsedInput.data.capturePurpose);
      const response = await sameOrigin("/api/daily-reflections", {
        method: "POST",
        body,
        headers: inputAccountHeaders(),
        signal
      });
      const serverReceipt = await parseJsonResponse(response, DailyReflectionUploadReceiptSchema);
      if (
        serverReceipt.operationKey !== parsedInput.data.operationKey
        || serverReceipt.capturePurpose !== parsedInput.data.capturePurpose
      ) {
        throw new DailyReflectionApiError(response.status, "invalid_response");
      }
      return DailyReflectionOperationReceiptSchema.parse({
        ...serverReceipt,
        operationKey: parsedInput.data.operationKey,
        inputAdapter: parsedInput.data.inputAdapter,
        sourceOrigin: parsedInput.data.sourceOrigin,
        capturePurpose: parsedInput.data.capturePurpose,
        recordingDate: parsedInput.data.recordingDate
      });
    },

    async uploadBrowserRecording(input, signal) {
      const parsedInput = DailyReflectionBrowserRecordingInputSchema.safeParse(input);
      if (!parsedInput.success) {
        throw new DailyReflectionApiError(
          400,
          "invalid_upload_input",
          errorMessage(400, "invalid_upload_input"),
          { cause: parsedInput.error }
        );
      }
      const body = new FormData();
      body.set("file", parsedInput.data.file);
      body.set("inputMethod", "browser_recording");
      body.set("operationKey", parsedInput.data.operationKey);
      body.set("idempotencyKey", parsedInput.data.operationKey);
      body.set("recordingDate", parsedInput.data.recordingDate);
      body.set("inputAdapter", parsedInput.data.inputAdapter);
      body.set("sourceOrigin", parsedInput.data.sourceOrigin);
      body.set("capturePurpose", parsedInput.data.capturePurpose);
      if (parsedInput.data.clientReportedDurationMs !== undefined) {
        body.set(
          "clientReportedDurationMs",
          String(parsedInput.data.clientReportedDurationMs)
        );
      }
      const response = await sameOrigin("/api/daily-reflections", {
        method: "POST",
        body,
        headers: inputAccountHeaders(),
        signal
      });
      const serverReceipt = await parseJsonResponse(response, DailyReflectionUploadReceiptSchema);
      if (
        serverReceipt.operationKey !== parsedInput.data.operationKey
        || serverReceipt.capturePurpose !== parsedInput.data.capturePurpose
      ) {
        throw new DailyReflectionApiError(response.status, "invalid_response");
      }
      return DailyReflectionOperationReceiptSchema.parse({
        ...serverReceipt,
        operationKey: parsedInput.data.operationKey,
        inputAdapter: parsedInput.data.inputAdapter,
        sourceOrigin: parsedInput.data.sourceOrigin,
        capturePurpose: parsedInput.data.capturePurpose,
        recordingDate: parsedInput.data.recordingDate
      });
    },

    async get(reflectionId, signal) {
      const response = await sameOrigin(reflectionPath(reflectionId), {
        method: "GET",
        signal
      });
      return parseJsonResponse(response, DailyReflectionDetailResponseSchema);
    },

    async getOperation(operationKey, signal) {
      const parsed = z.string().trim().min(1).max(512).safeParse(operationKey);
      if (!parsed.success) {
        throw new DailyReflectionApiError(400, "invalid_operation_key");
      }
      const response = await sameOrigin(
        `/api/daily-reflections/operations/${encodeURIComponent(parsed.data)}`,
        { method: "GET", signal }
      );
      return parseJsonResponse(response, DailyReflectionOperationLookupResponseSchema);
    },

    async updateCards(reflectionId, input, signal) {
      const parsedInput = DailyReflectionCardUpdateRequestSchema.safeParse(input);
      if (!parsedInput.success) {
        throw new DailyReflectionApiError(
          400,
          "invalid_card_update",
          errorMessage(400, "invalid_card_update"),
          { cause: parsedInput.error }
        );
      }
      const response = await sameOrigin(`${reflectionPath(reflectionId)}/cards`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsedInput.data),
        signal
      });
      return parseJsonResponse(response, DailyReflectionCardUpdateResponseSchema);
    },

    async listWorkingCards(input = {}, signal) {
      const parsedInput = DailyReflectionWorkingCardListQuerySchema.safeParse(input);
      if (!parsedInput.success) {
        throw new DailyReflectionApiError(400, "invalid_working_card_query");
      }
      const query = new URLSearchParams();
      if (parsedInput.data.reflectionId) query.set("reflectionId", parsedInput.data.reflectionId);
      if (parsedInput.data.cardKind) query.set("type", parsedInput.data.cardKind);
      if (parsedInput.data.cardKindGroup) query.set("typeGroup", parsedInput.data.cardKindGroup);
      if (parsedInput.data.status) query.set("status", parsedInput.data.status);
      if (parsedInput.data.query) query.set("q", parsedInput.data.query);
      if (parsedInput.data.createdFrom) query.set("from", parsedInput.data.createdFrom);
      if (parsedInput.data.createdTo) query.set("to", parsedInput.data.createdTo);
      query.set("sort", parsedInput.data.sort);
      query.set("limit", String(parsedInput.data.limit));
      query.set("offset", String(parsedInput.data.offset));
      const response = await sameOrigin(`/api/daily-reflections/cards?${query}`, {
        method: "GET",
        signal
      });
      return parseJsonResponse(response, DailyReflectionWorkingCardListResponseSchema);
    },

    async getWorkingCard(cardId, signal) {
      const response = await sameOrigin(workingCardPath(cardId), {
        method: "GET",
        signal
      });
      return parseJsonResponse(response, DailyReflectionWorkingCardDetailResponseSchema);
    },

    async saveWorkingCard(reflectionId, cardId, input, signal) {
      const parsedInput = DailyReflectionWorkingCardSaveRequestSchema.safeParse(input);
      if (!parsedInput.success) {
        throw new DailyReflectionApiError(400, "invalid_working_card_save");
      }
      const path = `${reflectionPath(reflectionId)}/cards/${encodeURIComponent(
        DailyReflectionIdSchema.parse(cardId)
      )}/save`;
      const response = await sameOrigin(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsedInput.data),
        signal
      });
      return parseJsonResponse(response, DailyReflectionWorkingCardDetailResponseSchema);
    },

    async updateWorkingCard(cardId, input, signal) {
      const parsedInput = DailyReflectionWorkingCardUpdateRequestSchema.safeParse(input);
      if (!parsedInput.success) {
        throw new DailyReflectionApiError(400, "invalid_working_card_update");
      }
      const response = await sameOrigin(workingCardPath(cardId), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsedInput.data),
        signal
      });
      return parseJsonResponse(response, DailyReflectionWorkingCardDetailResponseSchema);
    },

    async archiveWorkingCard(cardId, input, signal) {
      const parsedInput = DailyReflectionWorkingCardLifecycleRequestSchema.safeParse(input);
      if (!parsedInput.success) {
        throw new DailyReflectionApiError(400, "invalid_working_card_archive");
      }
      const response = await sameOrigin(`${workingCardPath(cardId)}/archive`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsedInput.data),
        signal
      });
      return parseJsonResponse(response, DailyReflectionWorkingCardDetailResponseSchema);
    },

    async restoreWorkingCard(cardId, input, signal) {
      const parsedInput = DailyReflectionWorkingCardLifecycleRequestSchema.safeParse(input);
      if (!parsedInput.success) {
        throw new DailyReflectionApiError(400, "invalid_working_card_restore");
      }
      const response = await sameOrigin(`${workingCardPath(cardId)}/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsedInput.data),
        signal
      });
      return parseJsonResponse(response, DailyReflectionWorkingCardDetailResponseSchema);
    },

    async removeWorkingCard(cardId, input, signal) {
      const parsedInput = DailyReflectionWorkingCardLifecycleRequestSchema.safeParse(input);
      if (!parsedInput.success) {
        throw new DailyReflectionApiError(400, "invalid_working_card_remove");
      }
      const response = await sameOrigin(workingCardPath(cardId), {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsedInput.data),
        signal
      });
      return parseJsonResponse(response, DailyReflectionWorkingCardDetailResponseSchema);
    },

    async getWorkingCardMemoryProposal(cardId, signal) {
      const response = await sameOrigin(`${workingCardPath(cardId)}/memory-proposals`, {
        method: "GET", signal
      });
      return parseJsonResponse(response, DailyReflectionWorkingCardMemoryLookupResponseSchema);
    },

    async evaluateMemoryProposal(proposalId, input, signal) {
      const proposal = DailyReflectionIdSchema.safeParse(proposalId);
      const parsedInput = DailyReflectionMemoryProposalEvaluateRequestSchema.safeParse(input);
      if (!proposal.success || !parsedInput.success) {
        throw new DailyReflectionApiError(400, "invalid_memory_proposal_evaluation");
      }
      const response = await sameOrigin(
        `/api/daily-reflections/memory-proposals/${encodeURIComponent(proposal.data)}/evaluate`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(parsedInput.data),
          signal
        }
      );
      return parseJsonResponse(response, DailyReflectionMemoryProposalAdmissionResponseSchema);
    },

    async createWorkingCardMemoryProposal(cardId, input, signal) {
      const parsedInput = DailyReflectionMemoryProposalCreateRequestSchema.safeParse(input);
      if (!parsedInput.success) {
        throw new DailyReflectionApiError(
          400,
          "invalid_daily_reflection_memory_proposal"
        );
      }
      const response = await sameOrigin(`${workingCardPath(cardId)}/memory-proposals`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsedInput.data),
        signal
      });
      return parseJsonResponse(
        response,
        DailyReflectionMemoryProposalCreateResponseSchema
      );
    },

    async admitMemoryProposal(proposalId, input, signal) {
      const proposal = DailyReflectionIdSchema.safeParse(proposalId);
      const parsedInput = DailyReflectionMemoryProposalAdmitRequestSchema.safeParse(input);
      if (!proposal.success || !parsedInput.success) {
        throw new DailyReflectionApiError(400, "invalid_memory_proposal_admission");
      }
      const response = await sameOrigin(
        `/api/daily-reflections/memory-proposals/${encodeURIComponent(proposal.data)}/admit`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(parsedInput.data),
          signal
        }
      );
      return parseJsonResponse(
        response,
        DailyReflectionMemoryProposalAdmissionResponseSchema
      );
    },

    async getMemoryRecommendations(reflectionId, signal) {
      const response = await sameOrigin(
        `${reflectionPath(reflectionId)}/memory-recommendations`,
        { method: "GET", signal }
      );
      return parseJsonResponse(
        response,
        DailyReflectionMemoryRecommendationResponseSchema
      );
    },

    async getWorkingCardMemoryRevocation(cardId, signal) {
      const response = await sameOrigin(`${workingCardPath(cardId)}/revoke`, {
        method: "GET",
        signal
      });
      return parseJsonResponse(
        response,
        DailyReflectionCardMemoryRevocationLookupResponseSchema
      );
    },

    async revokeWorkingCardMemory(cardId, input, signal) {
      const parsedInput = DailyReflectionCardMemoryRevocationRequestSchema.safeParse(input);
      if (!parsedInput.success) {
        throw new DailyReflectionApiError(
          400,
          "invalid_working_card_memory_revocation"
        );
      }
      const response = await sameOrigin(`${workingCardPath(cardId)}/revoke`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsedInput.data),
        signal
      });
      return parseJsonResponse(
        response,
        DailyReflectionCardMemoryRevocationResponseSchema
      );
    },

    async listMemories(signal) {
      const response = await sameOrigin("/api/daily-reflections/memories", {
        method: "GET",
        signal
      });
      return parseJsonResponse(response, DailyReflectionMemoryListResponseSchema);
    },

    async getMemory(memoryId, signal) {
      const id = DailyReflectionIdSchema.parse(memoryId);
      const response = await sameOrigin(`/api/daily-reflections/memories/${encodeURIComponent(id)}`, {
        method: "GET",
        signal
      });
      return parseJsonResponse(response, DailyReflectionMemoryDetailResponseSchema);
    },

    async getDailyReturn(input = {}, signal) {
      const parsed = z.object({ date: z.string().date().optional() }).strict()
        .safeParse(input);
      if (!parsed.success) throw new DailyReflectionApiError(400, "invalid_daily_return_query");
      const query = new URLSearchParams();
      if (parsed.data.date) query.set("date", parsed.data.date);
      const suffix = query.size > 0 ? `?${query}` : "";
      const response = await sameOrigin(`/api/daily-reflections/returns/daily${suffix}`, {
        method: "GET",
        signal
      });
      return parseJsonResponse(response, DailyReflectionDailyReturnResponseSchema);
    },

    async getWeeklyReflection(input = {}, signal) {
      const parsed = z.object({ endDate: z.string().date().optional() }).strict()
        .safeParse(input);
      if (!parsed.success) {
        throw new DailyReflectionApiError(400, "invalid_weekly_reflection_query");
      }
      const query = new URLSearchParams();
      if (parsed.data.endDate) query.set("endDate", parsed.data.endDate);
      const suffix = query.size > 0 ? `?${query}` : "";
      const response = await sameOrigin(`/api/daily-reflections/returns/weekly${suffix}`, {
        method: "GET",
        signal
      });
      return parseJsonResponse(response, DailyReflectionWeeklyReflectionResponseSchema);
    },

    async queryReflection(input, signal) {
      const parsed = DailyReflectionQueryRequestSchema.safeParse(input);
      if (!parsed.success) {
        throw new DailyReflectionApiError(400, "invalid_daily_reflection_query");
      }
      const response = await sameOrigin("/api/daily-reflections/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
        signal
      });
      return parseJsonResponse(response, DailyReflectionQueryResponseSchema);
    },

    async updateCandidates(reflectionId, input, signal) {
      const parsedInput = DailyReflectionCandidateUpdateRequestSchema.safeParse(input);
      if (!parsedInput.success) {
        throw new DailyReflectionApiError(
          400,
          "invalid_candidate_update",
          errorMessage(400, "invalid_candidate_update"),
          { cause: parsedInput.error }
        );
      }
      const response = await sameOrigin(`${reflectionPath(reflectionId)}/candidates`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsedInput.data),
        signal
      });
      return parseJsonResponse(response, DailyReflectionCandidateUpdateResponseSchema);
    },

    async createManualCandidate(reflectionId, input, signal) {
      const parsedInput = DailyReflectionManualCandidateV2CreateRequestSchema.safeParse(input);
      if (!parsedInput.success) {
        throw new DailyReflectionApiError(
          400,
          "invalid_manual_candidate_v2",
          errorMessage(400, "invalid_manual_candidate_v2"),
          { cause: parsedInput.error }
        );
      }
      const response = await sameOrigin(`${reflectionPath(reflectionId)}/candidates`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsedInput.data),
        signal
      });
      return parseJsonResponse(response, DailyReflectionManualCandidateV2CreateResponseSchema);
    },

    async excludeCandidate(reflectionId, candidateId, input, signal) {
      const parsedInput = DailyReflectionCandidateExcludeRequestSchema.safeParse(input);
      if (!parsedInput.success) {
        throw new DailyReflectionApiError(
          400,
          "invalid_candidate_exclusion",
          errorMessage(400, "invalid_candidate_exclusion"),
          { cause: parsedInput.error }
        );
      }
      const response = await sameOrigin(candidatePath(reflectionId, candidateId), {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsedInput.data),
        signal
      });
      return parseJsonResponse(response, DailyReflectionCandidateExcludeResponseSchema);
    },

    async finalize(reflectionId, input, signal) {
      const parsedInput = DailyReflectionV2FinalizeRequestSchema.safeParse(input);
      if (!parsedInput.success) {
        throw new DailyReflectionApiError(
          400,
          "invalid_finalize_input",
          errorMessage(400, "invalid_finalize_input"),
          { cause: parsedInput.error }
        );
      }
      const response = await sameOrigin(`${reflectionPath(reflectionId)}/finalize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsedInput.data),
        signal
      });
      return parseJsonResponse(response, DailyReflectionV2FinalizeResponseSchema);
    },

    async revokeCandidate(reflectionId, candidateId, input, signal) {
      const parsedInput = DailyReflectionCandidateRevocationRequestSchema.safeParse(input);
      if (!parsedInput.success) {
        throw new DailyReflectionApiError(
          400,
          "invalid_candidate_revocation_input",
          errorMessage(400, "invalid_candidate_revocation_input"),
          { cause: parsedInput.error }
        );
      }
      const response = await sameOrigin(`${candidatePath(reflectionId, candidateId)}/revoke`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsedInput.data),
        signal
      });
      return parseJsonResponse(response, DailyReflectionCandidateRevocationResponseSchema);
    },

    async cancel(reflectionId, signal) {
      const response = await sameOrigin(`${reflectionPath(reflectionId)}/cancel`, {
        method: "POST",
        signal
      });
      return parseJsonResponse(response, DailyReflectionCancelReceiptSchema);
    },

    async retry(reflectionId, signal) {
      const response = await sameOrigin(`${reflectionPath(reflectionId)}/retry`, {
        method: "POST",
        signal
      });
      return parseJsonResponse(response, DailyReflectionActionReceiptSchema);
    },

    async delete(reflectionId, signal) {
      const response = await sameOrigin(reflectionPath(reflectionId), {
        method: "DELETE",
        signal
      });
      if (!response.ok) {
        throw responseError(response, await responsePayload(response));
      }
      if (response.status !== 204) {
        throw new DailyReflectionApiError(response.status, "invalid_response");
      }
    }
  };
}
