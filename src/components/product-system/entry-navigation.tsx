"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";

import { watchQaDraftRevocation } from "../date-companion/companion-qa-drafts";
import { onSessionChange } from "@/lib/client/session-change";
import { AuthArrival, type Arrival } from "./auth-arrival";
import { listenForEntryInput } from "./entry-access";
import { PRODUCT_CATALOG, type ProductId } from "./product-catalog";
import { REFLECTION_ROUTES } from "../daily-reflection/reflection-product";
import { BookTurn, libraryHome } from "./book-turn";
import { ArchiveTurn, officeHome } from "./archive-turn";
import { bookHome, LetterTurn } from "./letter-turn";
import { ReflectionFlight } from "./reflection-flight";
import styles from "./product-system.module.css";

type ReturnPoint = {
  accountId: string;
  product: ProductId;
  shortcut: boolean;
  scrollY: number;
};

type EntryNavigation = {
  // This renderable contains only the public materials. Never retain an
  // authenticated screen, account menu, recent product or private data here.
  surface?: (returning: boolean) => ReactNode;
  point: ReturnPoint | null;
  flight: ReflectionFlight;
  letter: LetterTurn;
  archive: ArchiveTurn;
  book: BookTurn;
};

type EntryContext = {
  navigation: EntryNavigation;
  begin: () => (() => void) | undefined;
};

const Context = createContext<EntryContext | null>(null);

function isEntryOrProductPath(path: string) {
  return path === "/" || PRODUCT_CATALOG.some(p => p.href && (path === p.href || path.startsWith(p.href + "/")));
}

function LeavePrivateRoute() {
  const router = useRouter();
  useLayoutEffect(() => { router.replace("/date-companion"); }, [router]);
  return <EntryWait><main /></EntryWait>;
}

export function EntryNavigationProvider({ children }: { children: ReactNode }) {
  const path = usePathname();
  const [session, setSession] = useState(0);
  const [leaving, setLeaving] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const current = useRef(path);
  useLayoutEffect(watchQaDraftRevocation, []);
  const guarded = isEntryOrProductPath(path) && leaving !== path;
  if (leaving && path !== leaving) setLeaving(null);
  useLayoutEffect(() => { current.current = path; }, [path]);
  useLayoutEffect(() => {
    if (!guarded || !dialog.current) return;
    return onSessionChange(() => {
      const route = current.current;
      if (route !== "/" && window.location.pathname === route) setLeaving(route);
      setSession(value => value + 1);
    }, dialog.current);
  }, [guarded, session]);
  if (leaving === path) return <LeavePrivateRoute />;
  return <>
    <EntryRoutes key={session} path={path}>{children}</EntryRoutes>
    {guarded && <dialog ref={dialog} data-session-retry="" aria-label="核对登录状态">
      <p>暂时无法确认登录状态，请检查网络。</p>
      <button type="button">重试</button>
    </dialog>}
  </>;
}

function EntryRoutes({ children, path }: { children: ReactNode; path: string }) {
  const arrival = useRef<Arrival | null>(null);
  useLayoutEffect(() => {
    if (path !== "/") arrival.current = null;
  }, [path]);
  const live = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (live.current) return listenForEntryInput(live.current);
  }, []);
  const [keepGlass, setKeepGlass] = useState(false);
  const [keepArchive, setKeepArchive] = useState(false);
  const [keepBook, setKeepBook] = useState(false);
  const [keepLetter, setKeepLetter] = useState(false);
  const [navigation] = useState<EntryNavigation>(() => ({
    point: null, flight: new ReflectionFlight(setKeepGlass), letter: new LetterTurn(setKeepLetter),
    archive: new ArchiveTurn(setKeepArchive), book: new BookTurn(setKeepBook)
  }));
  const [reads, setReads] = useState(0);
  const [route, setRoute] = useState({ path, from: path });
  if (route.path !== path) setRoute({ path, from: route.path });
  const context = useMemo<EntryContext>(() => ({
    navigation,
    begin() {
      if (route.from !== "/" || !navigation.surface || !PRODUCT_CATALOG.some(product => product.href === path)) return;
      setReads(count => count + 1);
      return () => setReads(count => count - 1);
    }
  }), [navigation, path, route.from]);

  useLayoutEffect(() => {
    if (!isEntryOrProductPath(path)) {
      navigation.point = null;
      navigation.surface = undefined;
    }
  }, [navigation, path]);

  const pending = reads > 0 && path !== "/";
  useLayoutEffect(() => navigation.flight.listen(), [navigation]);
  useLayoutEffect(() => navigation.flight.route(path, pending), [navigation, path, pending]);
  useLayoutEffect(() => navigation.letter.listen(), [navigation]);
  useLayoutEffect(() => navigation.letter.route(path, pending), [navigation, path, pending]);
  useLayoutEffect(() => navigation.archive.listen(), [navigation]);
  useLayoutEffect(() => navigation.archive.route(path, pending), [navigation, path, pending]);
  useLayoutEffect(() => navigation.book.listen(), [navigation]);
  useLayoutEffect(() => navigation.book.route(path, pending), [navigation, path, pending]);
  return (
    <Context.Provider value={context}>
      {(pending || (keepGlass && path === REFLECTION_ROUTES.home) || (keepLetter && path === bookHome)
        || (keepArchive && path === officeHome) || (keepBook && path === libraryHome)) && navigation.surface?.(false)}
      <AuthArrival.Provider value={arrival}>
        <div ref={live} className={styles.entryRoute} hidden={pending}>{children}</div>
      </AuthArrival.Provider>
      {/* One clock from Link intent through the public first-read surface. */}
      <div className={styles.entryProgress} role="status" aria-label="正在加载" />
    </Context.Provider>
  );
}

// Auth and first reads can hand off in the same commit. Count them in layout
// effects so the intermediate states never paint. Later refreshes stay local.
export function useInitialEntryRead(waiting: boolean) {
  const context = useContext(Context);
  const initial = useRef(true);
  useLayoutEffect(() => {
    if (!waiting) initial.current = false;
    if (initial.current) return context?.begin();
  }, [context, waiting]);
}

export function useEntryReturn(
  root: RefObject<HTMLElement | null>, accountId: string, surface: EntryNavigation["surface"]
) {
  const navigation = useContext(Context)?.navigation;
  useLayoutEffect(() => {
    if (!navigation) return;
    navigation.surface = surface;
  }, [navigation, surface]);
  useLayoutEffect(() => {
    if (!navigation) return;
    if (root.current) {
      navigation.flight.revealHome(root.current);
      navigation.letter.attach(root.current);
      navigation.archive.attach(root.current);
      navigation.book.attach(root.current);
    }
    const point = navigation.point;
    if (!point) return;
    navigation.point = null;
    if (point.accountId !== accountId) { navigation.flight.clear(); navigation.letter.clear(); navigation.archive.clear(); navigation.book.clear(); return; }
    const frame = requestAnimationFrame(() => {
      const target = root.current?.querySelector<HTMLElement>(point.shortcut
        ? "[data-continue]" : `a[data-product="${point.product}"]`);
      target?.focus({ preventScroll: true });
      window.scrollTo({ top: point.scrollY, behavior: "instant" });
      if (root.current) {
        navigation.flight.homeReady(root.current, accountId);
        navigation.letter.homeReady(root.current);
        navigation.archive.homeReady(root.current);
        navigation.book.homeReady(root.current);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [accountId, navigation, root]);

  return (product: ProductId, shortcut: boolean, event: React.MouseEvent<HTMLAnchorElement>) => {
    // Read the return position before depart() dirties the card and the root.
    const scrollY = window.scrollY;
    if (root.current && !event.defaultPrevented && !event.metaKey && !event.altKey
      && !event.shiftKey && !event.ctrlKey && event.button === 0) {
      if (product === "learning_organizer") navigation?.book.depart(root.current, event);
      else navigation?.book.clear();
      if (product === "office_review") navigation?.archive.depart(root.current, event);
      else navigation?.archive.clear();
      if (product !== "date_companion") navigation?.letter.clear();
      if (product === "daily_reflection") navigation?.flight.depart(root.current, accountId);
      if (product === "date_companion") navigation?.letter.depart(root.current, event);
    }
    if (navigation) navigation.point = { accountId, product, shortcut, scrollY };
  };
}

export function useReflectionIdentity(identity: string | null | undefined) {
  const flight = useContext(Context)?.navigation.flight;
  useLayoutEffect(() => {
    if (identity !== undefined) flight?.identify(identity);
  }, [flight, identity]);
}

// Compare identity here. No account id or journal data goes to the paper.
export function useLetterIdentity(identity: string | null | undefined) {
  const navigation = useContext(Context)?.navigation;
  useLayoutEffect(() => {
    if (!navigation || identity === undefined) return;
    navigation.letter.identify(!!identity && identity === navigation.point?.accountId);
  }, [navigation, identity]);
}

export function useArchiveIdentity(identity: string | null | undefined) {
  const navigation = useContext(Context)?.navigation;
  useLayoutEffect(() => {
    if (navigation && identity !== undefined) {
      navigation.archive.identify(!!identity && identity === navigation.point?.accountId);
    }
  }, [navigation, identity]);
}

export function useBookIdentity(identity: string | null | undefined) {
  const navigation = useContext(Context)?.navigation;
  useLayoutEffect(() => {
    if (navigation && identity !== undefined) {
      navigation.book.identify(!!identity && identity === navigation.point?.accountId);
    }
  }, [navigation, identity]);
}

export function useReturnSurface(failed = false) {
  const navigation = useContext(Context)?.navigation;
  useLayoutEffect(() => {
    if (failed) {
      navigation?.flight.clear();
      navigation?.letter.clear();
      navigation?.archive.clear();
      navigation?.book.clear();
    }
  }, [failed, navigation]);
  return navigation?.surface?.(Boolean(navigation.point));
}

export function EntryWait({ children }: { children: ReactNode }) {
  const flight = useContext(Context)?.navigation.flight;
  const letter = useContext(Context)?.navigation.letter;
  const archive = useContext(Context)?.navigation.archive;
  const book = useContext(Context)?.navigation.book;
  const wait = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (wait.current) flight?.revealHome(wait.current);
    const root = wait.current?.querySelector("main");
    if (root) {
      letter?.attach(root);
      archive?.attach(root);
      book?.attach(root);
    }
  }, [flight, letter, archive, book]);
  return (
    <div ref={wait} data-entry-pending="" aria-busy="true">
      <div inert aria-hidden="true">{children}</div>
    </div>
  );
}
