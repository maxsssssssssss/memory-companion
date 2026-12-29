import { canonicalCompanionPath } from "./date-companion-book-navigation";
import { LearningId } from "./learning";

export function safeProductReturn(value: string | null | undefined) {
  if (!value?.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u001f\u007f]/u.test(value)) return null;
  const url = new URL(value, "http://localhost");
  if (url.origin !== "http://localhost") return null;
  if (/^\/work-review(?:\/(?:todos|weekly|(?:meetings|projects)(?:\/[\w-]+)?))?\/?$/u.test(url.pathname))
    return url.pathname + url.search + url.hash;
  if (/^\/reflection(?:\/(?:(?:sessions|cards|memory)(?:\/[^/]+)?|reflect|think|capture|ask))?\/?$/u.test(url.pathname))
    return url.pathname + url.search + url.hash;
  const learningPageId = /^\/learning\/([^/]+)\/?$/u.exec(url.pathname)?.[1];
  if (/^\/learning\/?$/u.test(url.pathname) || LearningId.safeParse(learningPageId).success)
    return url.pathname + url.search + url.hash;
  // Never carry private search text across an authentication boundary.
  // A recap can itself contain a return link into the person's archive.
  url.searchParams.delete("q");
  const back = url.searchParams.get("returnTo");
  if (back) {
    url.searchParams.delete("returnTo");
    if (/^\/date-companion\/a\/(?:person|people(?:\/[^/?#]+)?|prepare)\/?(?:[?#]|$)/u.test(back) &&
        !/[\\\u0000-\u001f\u007f]/u.test(back)) {
      const target = new URL(back, url);
      target.searchParams.delete("q");
      target.searchParams.delete("returnTo");
      url.searchParams.set("returnTo", canonicalCompanionPath(target));
    }
  }
  return /^\/date-companion\/a(?:\/(?:home|person|recap|prepare|people(?:\/[^/]+)?))?\/?$/u.test(url.pathname)
    ? canonicalCompanionPath(url) : null;
}
