import { describe, expect, it } from "vitest";
import { preparationTurnEffects, type PreparationView } from "@/lib/domain/date-companion-preparation";
import { meetingNotice, startsNextMeeting } from "./meeting-impact";

const view: PreparationView = {
  id: "a", relationshipId: "r", version: 1, title: "散步", currentMeetingId: "a", status: "active",
  interactionIds: ["recap"], allowRetained: false, messages: [], items: [], events: [],
  createdAt: "", updatedAt: "", generationStatus: "idle", intent: "", date: "2026-12-15", constraints: []
};
const afterFeedback: PreparationView = {
  ...view, currentMeetingId: "b", messages: [{
    kind: "feedback", role: "user", id: "b", meetingId: "b", sources: [], text: "后来我们去了海边。",
    origin: "user_reflection", createdAt: ""
  }]
};
const linked: PreparationView = {
  ...afterFeedback,
  reviewLink: {
    id: "one", interactionId: "recap", available: true, nextMeetingId: "b",
    originalMeetingId: "a", originalItemIds: [], linkedAt: "", recordingDate: "2026-12-16"
  },
  events: [{
    kind: "review_linked", id: "linked", ordinal: 2, createdAt: "", text: "",
    data: { interactionId: "recap", nextMeetingId: "b" }
  }]
};

describe("advance notices for the formal preparation notebook", () => {
  it.each([
    ["上次见面并没有聊过那幅画", "feedback", false],
    ["上次没有聊过那幅画吗？", "message", false],
    ["后来我们绕湖走了一圈", "feedback", false],
    ["其实后来我们去了海边", "correction", false],
    ["我们又见了一次面。", "feedback", true],
    ["我们又见了一次面？", "message", false],
    ["不用这份记录了。", "message", false],
  ] as const)("preserves the agent classification for %s", (text, kind, newEncounter) => {
    expect(preparationTurnEffects({ text, kind: "message" })).toMatchObject({ kind, newEncounter });
  });

  it("preserves explicit kinds and keeps commands distinct from reports", () => {
    expect(preparationTurnEffects({ text: "其实后来我们去了海边", kind: "feedback" }).kind).toBe("feedback");
    expect(preparationTurnEffects({ text: "不用这份记录了。", kind: "message" }).unlinkCommand?.[0]).toBe("不用这份记录了");
    expect(preparationTurnEffects({ text: "不用以前的资料", kind: "feedback" }).revokeHistory).toBe(true);
    expect(preparationTurnEffects({ text: "上次没用上", kind: "message" }).revokeHistory).toBe(false);
  });

  it("counts current choices only and distinguishes the review grant from the selected scope", () => {
    expect(startsNextMeeting(view, { review: "" })).toBe(false);
    expect(startsNextMeeting(view, { review: "recap" })).toBe(true);
    expect(startsNextMeeting({ ...view, interactionIds: [] }, { review: "recap" })).toBe(true);
    expect(startsNextMeeting(null, { feedback: true })).toBe(false);
    expect(meetingNotice("关联", 3)).toContain("3 条准备会移到「以前留下的」");
    expect(meetingNotice("发送", 0)).not.toContain("以前留下的");
  });

  it("does not advance twice on subsequent feedback or when linking an already reported meeting", () => {
    expect(startsNextMeeting(view, { feedback: true })).toBe(true);
    expect(startsNextMeeting(view, { input: " 后来我们去了海边 " })).toBe(true);
    expect(startsNextMeeting(view, { input: "上次没用上吗？" })).toBe(true); // Agent also recognizes 没用上.
    expect(startsNextMeeting(afterFeedback, { feedback: true })).toBe(false);
    expect(startsNextMeeting(afterFeedback, { review: "recap" })).toBe(false);
    expect(startsNextMeeting(linked, { feedback: true })).toBe(false);
    expect(startsNextMeeting(linked, { review: "recap" })).toBe(false);
    expect(startsNextMeeting(linked, { input: "我们又见了一次面。" })).toBe(true);
    expect(startsNextMeeting(linked, { input: "不用这份记录了。", feedback: true })).toBe(true);
  });

  it("distinguishes reopening, correction and a later meeting after a link was relinquished", () => {
    const detached: PreparationView = {
      ...linked, reviewLink: null,
      events: [...linked.events, { ...linked.events[0], ordinal: 3, kind: "review_unlinked" }]
    };
    expect(startsNextMeeting(detached, { review: "recap" })).toBe(false);
    expect(startsNextMeeting(detached, { review: "other" })).toBe(false);
    expect(startsNextMeeting(detached, { feedback: true })).toBe(true);
    const newChoice: PreparationView = { ...detached, items: [{
      id: "c", status: "selected", meetingId: "b", sourceMessageId: "m", sources: [], text: "画展", createdAt: ""
    }] };
    expect(startsNextMeeting(newChoice, { review: "other" })).toBe(true);
    expect(startsNextMeeting(newChoice, { review: "recap" })).toBe(false);
  });
});
