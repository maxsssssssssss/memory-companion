/** A strictly local navigation reference. Source APIs still verify the signed-in account. */
export type ThinkOrigin = { kind: "matter" | "conversation"; id: string };
type Query = Record<string, string | string[] | undefined>;

export function readThinkOrigin(query?: Query): ThinkOrigin | undefined {
  const matter = query?.fromThinkMatter;
  const conversation = query?.fromThinkConversation;
  if (typeof matter === "string" && /^[A-Za-z0-9_-]{1,200}$/u.test(matter)) return { kind: "matter", id: matter };
  if (typeof conversation === "string" && /^[A-Za-z0-9_-]{1,160}$/u.test(conversation)) return { kind: "conversation", id: conversation };
}

export function thinkOriginPath(origin: ThinkOrigin) {
  return "/reflection/think?" + new URLSearchParams({ [origin.kind]: origin.id });
}

export function keepThinkOrigin(href: string, origin?: ThinkOrigin) {
  if (!origin) return href;
  const name = origin.kind === "matter" ? "fromThinkMatter" : "fromThinkConversation";
  return href + (href.includes("?") ? "&" : "?") + new URLSearchParams({ [name]: origin.id });
}
