export const REFLECTION_ROUTES = {
  home: "/reflection",
  capture: "/reflection/capture",
  cards: "/reflection/cards",
  memory: "/reflection/memory",
  reflect: "/reflection/reflect",
  think: "/reflection/think",
  legacyAsk: "/reflection/ask"
} as const;

export const REFLECTION_DESKTOP_NAV = [
  { href: REFLECTION_ROUTES.home, label: "今天", match: "exact" },
  { href: REFLECTION_ROUTES.cards, label: "卡片", match: "prefix" },
  { href: REFLECTION_ROUTES.memory, label: "记忆", match: "prefix" },
  { href: REFLECTION_ROUTES.reflect, label: "回看", match: "prefix" },
  { href: REFLECTION_ROUTES.think, label: "一起想", match: "prefix" }
] as const;

export const REFLECTION_MOBILE_NAV = [
  { href: REFLECTION_ROUTES.home, label: "今天", icon: "今", match: "exact" },
  { href: REFLECTION_ROUTES.cards, label: "卡片", icon: "卡", match: "prefix" },
  { href: REFLECTION_ROUTES.capture, label: "开始讲述", icon: "+", match: "prefix", primary: true },
  { href: REFLECTION_ROUTES.reflect, label: "回看", icon: "回", match: "prefix" },
  { href: REFLECTION_ROUTES.think, label: "一起想", icon: "想", match: "prefix" }
] as const;

export function reflectionSessionPath(reflectionId: string) {
  return `/reflection/sessions/${encodeURIComponent(reflectionId)}`;
}

export function reflectionCardPath(cardId: string) {
  return `/reflection/cards/${encodeURIComponent(cardId)}`;
}

export function reflectionMemoryPath(memoryId: string) {
  return `/reflection/memory/${encodeURIComponent(memoryId)}`;
}

export function reflectionRouteIsActive(
  pathname: string,
  item: { href: string; match: "exact" | "prefix" }
) {
  return item.match === "exact"
    ? pathname === item.href
    : pathname === item.href || pathname.startsWith(`${item.href}/`);
}
