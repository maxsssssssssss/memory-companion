import { preparationTurnEffects, type PreparationView } from "@/lib/domain/date-companion-preparation";

type Action = { review: string } | { input?: string; feedback?: boolean };

// A feedback turn which starts a meeting gives it the user message's ID.
// A subsequent link consumes that pending review, even if later unlinked.
// Only the existing public meeting history is needed for the preview.
function awaitingReview(view: PreparationView) {
  const current = view.currentMeetingId;
  return current !== undefined &&
    view.messages.some(message => message.role === "user" && message.id === current) &&
    !view.events.some(event => event.kind === "review_linked" && event.data.nextMeetingId === current);
}

export function startsNextMeeting(view: PreparationView | null, action: Action): boolean {
  if (!view) return false;
  if ("review" in action) {
    if (!action.review || view.reviewLink || awaitingReview(view)) return false;
    const unlinked = view.events.filter(event => event.kind === "review_unlinked");
    // Reopening a previous grant reuses its meeting or is rejected as stale.
    if (unlinked.some(event => event.data.interactionId === action.review)) return false;
    const current = view.currentMeetingId ?? view.id;
    return unlinked.at(-1)?.data.nextMeetingId !== current ||
      view.items.some(item => item.status === "selected" && (item.meetingId ?? view.id) === current);
  }

  const effects = preparationTurnEffects({
    text: action.input?.trim() ?? "",
    kind: action.feedback ? "feedback" : "message"
  });
  return effects.newEncounter || (effects.kind === "feedback" && !awaitingReview(view) &&
    (!view.reviewLink || !!effects.unlinkCommand || effects.revokeHistory));
}

export function meetingNotice(action: "关联" | "发送", count: number) {
  const moved = count > 0 ? "这 " + count + " 条准备会移到「以前留下的」。" : "";
  return action + "后开始准备下一场，日期先待定。" + moved;
}
