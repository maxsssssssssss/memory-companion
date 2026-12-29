import { z } from "zod";
const Id = z.string().min(1).max(200);
export interface PreparationSource {
  id: string;
  interactionId: string;
  recordingDate: string;
  quote: string;
  speakerRole?: "self" | "companion";
  origin: "direct_conversation" | "user_reflection";
  valid: boolean;
  href: string;
  fingerprint: string;
}
export interface PreparationReviewLink {
  id: string;
  interactionId: string;
  recordingDate: string;
  linkedAt: string;
  available: boolean;
  originalMeetingId: string;
  nextMeetingId: string;
  originalItemIds: string[];
}
export interface PreparationItem {
  meetingId?: string;
  id: string;
  text: string;
  status: "suggested" | "selected" | "removed";
  sources: PreparationSource[];
  createdAt: string;
  sourceMessageId: string;
}
export interface PreparationMessage {
  meetingId?: string;
  reviewLinkId?: string;
  id: string;
  role: "user" | "assistant";
  text: string;
  kind: "message" | "feedback" | "correction";
  createdAt: string;
  sources: PreparationSource[];
  origin: "user_reflection" | "assistant";
}
export interface PreparationEvent {
  id: string;
  kind: string;
  text: string;
  createdAt: string;
  ordinal: number;
  data: Record<string, unknown>;
}
export interface PreparationView {
  currentMeetingId?: string;
  reviewLink?: PreparationReviewLink | null;
  id: string;
  relationshipId: string;
  version: number;
  title: string;
  status: "active" | "paused";
  interactionIds: string[];
  allowRetained: boolean;
  messages: PreparationMessage[];
  items: PreparationItem[];
  events: PreparationEvent[];
  updatedAt: string;
  createdAt: string;
  generationStatus: "idle" | "running" | "failed";
  generationMessage?: string;
  intent: string;
  date: string | null;
  constraints: string[];
}
/** Choice ownership comes from saved business decisions, never from a model summary. */
export function preparationChoiceState(view: Pick<PreparationView, "id" | "currentMeetingId" | "events">, item: PreparationItem):
  "current" | "earlier" | "withdrawn" | null {
  if (item.status === "selected") return (item.meetingId ?? view.id) === (view.currentMeetingId ?? view.id) ? "current" : "earlier";
  if (item.status === "removed" && view.events.some(event =>
    event.data.itemId === item.id && (event.kind === "select" || (event.kind === "remove" && event.data.previousStatus === "selected")))) return "withdrawn";
  return null;
}

/** The independent temporary review grant never changes the user's base selection. */
export function effectivePreparationInteractionIds(view: Pick<PreparationView, "interactionIds" | "reviewLink">) {
  if (!view.reviewLink?.available || view.interactionIds.includes(view.reviewLink.interactionId)) return view.interactionIds;
  return [...view.interactionIds, view.reviewLink.interactionId];
}

function anotherEncounter(text: string) {
  return /^(?:(?:后来|之后|这几天|这周|昨天|今天|周末|我们|我和\s*Ta|跟\s*Ta|和\s*Ta)[，,\s]*){0,3}(?:又见(?:了一(?:次面?|面)|面了|过一(?:次|面))|(?:第二次|第三次|又一次)(?:见完面|见面结束|见了面))(?=$|[。，,！!\s]|是|时|之后)/u.test(text)
    && !/[？?]|(?:没有|还没|计划|打算|要不要)/u.test(text.split(/[。！!\n]/u, 1)[0]);
}

/** Shared by the agent and the notice shown before a turn. Input text follows PreparationTurnSchema. */
export function preparationTurnEffects(parsed: Pick<PreparationMessage, "text" | "kind">) {
  const firstClause = parsed.text.split(/[，,。！？!?\n]/u, 1)[0];
  const reportedLastMeeting = /^(?:上次|那次)(?:见面(?:时|后)?)?(?:并)?没(?:有)?(?:聊|提|用)/u.test(firstClause)
    && !/[吗么吧]$/u.test(firstClause) && !/^[^，,。！!\n]*[？?]/u.test(parsed.text);
  const newEncounter = anotherEncounter(parsed.text);
  const feedback = newEncounter || reportedLastMeeting || /(?:回来(?:了|记一下)|后来(?:发生|我们|我|Ta|她|他)|没用上|见完(?:了|面)|实际发生|准备的内容)/u.test(parsed.text);
  const kind: PreparationMessage["kind"] = parsed.kind !== "message" ? parsed.kind : /^(?:不是|不对|纠正|我说错|其实|(?:我)?(?:改主意|改变主意)了)/u.test(parsed.text) ? "correction" : feedback ? "feedback" : "message";
  const unlinkCommand = /^(?:这次|本次|现在)?(?:请)?(?:(?:不再用|不用|别用)(?:这份|刚关联的|这次关联的)(?:相处记录|记录|复盘)|取消(?:本次|这次)?关联)(?:了)?(?=$|[。！，!,\s])/u.exec(parsed.text);
  const revokeHistory = /^(?:这次|本次|现在|我)?(?:不(?:用|想用|要用)|别用|撤回)(?:以前的?|之前的?|旧的?|全部的?|所有的?)?(?:历史(?:资料|记录)?|资料|记录)/u.test(parsed.text.trim());
  return { kind, newEncounter, unlinkCommand, revokeHistory };
}

export const PreparationCreateSchema = z.object({
  operationKey: z.string().trim().min(1).max(200), text: z.string().trim().min(1).max(6000),
  interactionIds: z.array(Id).max(100).default([]), allowRetained: z.boolean().default(false),
}).strict();
export const PreparationTurnSchema = z.object({
  operationKey: z.string().trim().min(1).max(200), expectedVersion: z.number().int().nonnegative(),
  text: z.string().trim().min(1).max(6000), kind: z.enum(["message", "feedback", "correction"]).default("message"),
}).strict();
export const PreparationRetrySchema = PreparationTurnSchema.pick({ operationKey: true, expectedVersion: true })
  .extend({ retryMessageId: Id }).strict();

export function unansweredSuggestionFailure(view: PreparationView) {
  const message = view.messages.at(-1);
  if (message?.role !== "user") return;
  // A scope edit changes what the next attempt may read, without answering the turn.
  for (let i = view.events.length - 1; i >= 0; i--) {
    const event = view.events[i];
    if (event.kind === "scope_changed") continue;
    return event.kind === "generation_stopped" && event.data.failureCode === "missing_suggestions"
      && event.data.messageId === message.id ? { message, event } : undefined;
  }
}
export function missingSuggestionTurn(view: PreparationView) {
  return view.generationStatus === "failed" ? unansweredSuggestionFailure(view)?.message : undefined;
}
export const PreparationMutationSchema = z.object({
  operationKey: z.string().trim().min(1).max(200), expectedVersion: z.number().int().nonnegative(),
  kind: z.enum(["select", "edit", "remove", "scope", "pause", "link_review", "unlink_review"]), itemId: Id.optional(), interactionId: Id.optional(),
  text: z.string().trim().min(1).max(2000).optional(), interactionIds: z.array(Id).max(100).optional(),
  allowRetained: z.boolean().optional(),
}).strict();
export const PreparationDeleteSchema = z.object({ operationKey: z.string().trim().min(1).max(200), expectedVersion: z.number().int().nonnegative() }).strict();
