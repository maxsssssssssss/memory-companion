export type ReflectionRouteParams = Record<string, string | string[] | undefined>;

/** Preserve repeated parameters when forwarding a historical product link. */
export function reflectionRouteQuery(query?: ReflectionRouteParams) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (Array.isArray(value)) value.forEach(entry => params.append(key, entry));
    else if (value !== undefined) params.append(key, value);
  }
  return params;
}

export function withReflectionQuery(path: string, query: URLSearchParams) {
  return query.size ? path + "?" + query.toString() : path;
}
