"use client";

import { useArchiveIdentity, useInitialEntryRead } from "@/components/product-system/entry-navigation";
import { useRouter } from "next/navigation";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState
} from "react";

import { ProductAccountMenu } from "@/components/product-system/product-account-menu";
import { ProductState } from "@/components/product-system/product-primitives";
import { ProductSwitcher } from "@/components/product-system/product-switcher";
import {
  createWorkReviewApi,
  type WorkReviewApi,
  type WorkReviewCapabilities,
  type WorkReviewAuthUser
} from "@/lib/client/work-review-api";

import styles from "./work-review.module.css";
import a from "./work-archive.module.css";
import { WorkReviewNav } from "./work-review-nav";
import { DISABLED_WORK_REVIEW_CAPABILITIES } from "./work-review-v2";

export type WorkReviewFeatureFlags = Readonly<{
  analysisEnabled: boolean;
  followUpEnabled: boolean;
  todoEnabled: boolean;
  todoMeetingProjectionEnabled: boolean;
  uploadEnabled: boolean;
  verifierEnabled: boolean;
}>;

import type { WorkAgendaItem } from "@/lib/domain/work-preparation";
import type { WorkProjectScopeFilter } from "@/lib/domain/work-project";

type MeetingReturn = { scope: WorkProjectScopeFilter; rowId: string; scrollY: number; account: string };
export type ProjectPosition = {
  projectId: string; y: number; expanded: string[]; link: string | null; linkScope?: string; filter?: string;
};
type ProjectReturn = {
  account: string; address: string; position: ProjectPosition;
  preparation: string; preparationGoal: string; comparisonGoal: string;
  agendaDrafts: Map<string, {version: number; items: WorkAgendaItem[]}>;
  selections: Map<string, string[]>;
};
type WorkReviewContextValue = Readonly<{
  projectReturn?: React.RefObject<ProjectReturn | null>;
  meetingReturn?: React.RefObject<MeetingReturn | null>;
  api: WorkReviewApi;
  capabilities: WorkReviewCapabilities;
  capabilitiesStatus: "loading" | "ready" | "error";
  featureFlags: WorkReviewFeatureFlags;
  refreshCapabilities: () => void;
  user: WorkReviewAuthUser;
}>;

export const WorkReviewContext = createContext<WorkReviewContextValue | null>(null);

export function useWorkReview() {
  const value = useContext(WorkReviewContext);
  if (!value) throw new Error("WorkReviewShell is required");
  return value;
}

export function WorkReviewShell({
  analysisEnabled,
  api,
  children,
  dailyReflectionEnabled,
  followUpEnabled,
  todoEnabled,
  todoMeetingProjectionEnabled,
  uploadEnabled,
  verifierEnabled
}: Readonly<WorkReviewFeatureFlags & {
  api?: WorkReviewApi;
  children: ReactNode;
  dailyReflectionEnabled: boolean;
}>) {
  const router = useRouter();
  const projectReturn = useRef<ProjectReturn | null>(null);
  const meetingReturn = useRef<MeetingReturn | null>(null);
  const client = useMemo(() => api ?? createWorkReviewApi(), [api]);
  const [auth, setAuth] = useState<
    | { status: "checking" }
    | { status: "authenticated"; user: WorkReviewAuthUser }
    | { status: "anonymous" }
    | { status: "error" }
  >({ status: "checking" });
  const [attempt, setAttempt] = useState(0);
  const [capabilities, setCapabilities] = useState<WorkReviewCapabilities>(
    DISABLED_WORK_REVIEW_CAPABILITIES
  );
  const [capabilitiesStatus, setCapabilitiesStatus] = useState<"loading" | "ready" | "error">("loading");
  useArchiveIdentity(auth.status === "checking" ? undefined :
    auth.status !== "authenticated" || !todoEnabled || capabilitiesStatus === "error" ? null : auth.user.id);
  useInitialEntryRead(auth.status === "checking" || (auth.status === "authenticated" && capabilitiesStatus === "loading"));
  const [capabilitiesAttempt, setCapabilitiesAttempt] = useState(0);
  const refreshCapabilities = useCallback(() => {
    setCapabilitiesAttempt((value) => value + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setAuth({ status: "checking" });
    void client.getCurrentUser(controller.signal).then((user) => {
      if (controller.signal.aborted) return;
      if (!user) {
        setAuth({ status: "anonymous" });
        const returnTo = window.location.pathname + window.location.search + window.location.hash;
        router.replace("/date-companion?" + new URLSearchParams({returnTo}));
        return;
      }
      setAuth({ status: "authenticated", user });
    }).catch((error: unknown) => {
      if (controller.signal.aborted || error instanceof DOMException && error.name === "AbortError") return;
      setAuth({ status: "error" });
    });
    return () => controller.abort();
  }, [attempt, client, router]);

  useEffect(() => {
    const controller = new AbortController();
    setCapabilities(DISABLED_WORK_REVIEW_CAPABILITIES);
    if (auth.status !== "authenticated") {
      setCapabilitiesStatus("loading");
      return () => controller.abort();
    }
    if (!client.getCapabilities) {
      setCapabilitiesStatus("ready");
      return () => controller.abort();
    }
    setCapabilitiesStatus("loading");
    void client.getCapabilities(controller.signal).then((next) => {
      if (controller.signal.aborted) return;
      setCapabilities(next);
      setCapabilitiesStatus("ready");
    }).catch((error: unknown) => {
      if (controller.signal.aborted || error instanceof DOMException && error.name === "AbortError") return;
      setCapabilities(DISABLED_WORK_REVIEW_CAPABILITIES);
      setCapabilitiesStatus("error");
    });
    return () => controller.abort();
  }, [auth.status, capabilitiesAttempt, client]);

  if (auth.status !== "authenticated") {
    const failed = auth.status === "error";
    return (
      <div className={`${styles.app} ${a.shell}`}>
        <main className={styles.centeredState}>
          <ProductState
            action={failed ? (
              <button className={styles.secondaryButton} onClick={() => setAttempt((value) => value + 1)} type="button">
                重新尝试
              </button>
            ) : undefined}
            description={failed ? "请检查网络后再试。" : undefined}
            title={failed ? "暂时无法进入工作复盘" : auth.status === "anonymous" ? "正在返回登录页…" : "正在进入工作复盘…"}
            tone={failed ? "error" : "loading"}
          />
        </main>
      </div>
    );
  }

  const featureFlags = {
    analysisEnabled,
    followUpEnabled,
    todoEnabled,
    todoMeetingProjectionEnabled,
    uploadEnabled,
    verifierEnabled
  };
  const userLabel = auth.user.name?.trim() || auth.user.email;
  return (
    <WorkReviewContext.Provider value={{
      api: client,
      meetingReturn, projectReturn,
      capabilities,
      capabilitiesStatus,
      featureFlags,
      refreshCapabilities,
      user: auth.user
    }}>
      <div className={`${styles.app} ${a.shell}`}>
        <header className={a.mast}><div className={a.bar}>
          <ProductSwitcher
            accountId={auth.user.id}
            currentProduct="office_review"
            brandLabel="Daily Brief · 办公复盘"
            dailyReflectionEnabled={dailyReflectionEnabled}
            workReviewEnabled
          />
          <WorkReviewNav projectsEnabled={capabilities.projects} todoEnabled={todoEnabled} weeklyEnabled={capabilities.weekly} />
          <div className={styles.topBarTools}>
            <ProductAccountMenu
              accountId={auth.user.id}
              onLogout={async () => {
                await client.logout();
                router.replace("/date-companion");
              }}
              userLabel={userLabel}
            />
          </div>
        </div></header>
        {children}
      </div>
    </WorkReviewContext.Provider>
  );
}
