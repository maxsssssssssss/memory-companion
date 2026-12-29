export type Page = "deck" | "folio" | "index";
export type Place = { page: Page; id: string | null };

export function peoplePage(url: URL, solePerson?:string | null): Place | undefined {
  const match = /^\/date-companion\/a\/people(?:\/([^/]+))?$/.exec(url.pathname);
  const section = url.searchParams.get("section");
  if (!match || url.hash || ["personSource", "personFull", "resumeMeeting"].some(k => url.searchParams.has(k))) return;
  if (!match[1] && !section && solePerson) return {page:"folio", id:solePerson};
  if (!match[1]) return !section || section === "directory" ? { page: "deck", id: null } : undefined;
  if (section && section !== "archive") return;
  try {
    return { page: section ? "index" : "folio", id: decodeURIComponent(match[1]) };
  } catch { return; }
}

export function pairOf(from: Place | undefined, to: Place | undefined, people: readonly {id:string}[]) {
  if (!from || !to || from.page === to.page || from.id && to.id && from.id !== to.id) return;
  const id = from.id ?? to.id;
  if (!id || !people.some(person => person.id === id)) return;
  const forward = from.page === "deck" || to.page === "index";
  const path = from.page !== "folio" && to.page !== "folio" ? "across" :
    from.page === "deck" || to.page === "deck" ? "card" : "insert";
  return { id, forward, path } as const;
}

export type Pair = NonNullable<ReturnType<typeof pairOf>>;
export function durationOf({path, forward}: Pair, small: boolean) {
  const times = {
    card: [420,320,310,245],
    insert: [390,305,290,235],
    across: [315,250,230,185]
  };
  return times[path][(small ? 2 : 0) + (forward ? 0 : 1)];
}

// A turn always starts at the last painted time (not an already eased distance).
export function travel(phase: number, forward: boolean, elapsed: number, duration: number) {
  return Math.min(1, Math.max(0, phase + (forward ? 1 : -1) * Math.max(0,elapsed) / duration));
}
