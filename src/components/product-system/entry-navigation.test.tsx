import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EntryNavigationProvider, useInitialEntryRead, useReturnSurface } from "./entry-navigation";
import { GlobalProductEntry } from "./global-product-entry";
import { productPreferenceKey } from "./product-preference";

const path = vi.hoisted(() => ({ current: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => path.current }));

function Home({ account = "a" }: { account?: string }) {
  return <GlobalProductEntry accountId={account} dailyReflectionEnabled onLogout={vi.fn()}
    userLabel={"private-" + account} workReviewEnabled />;
}

function Read({ pending }: { pending: boolean }) {
  useInitialEntryRead(pending);
  return <p>{pending ? "读取…" : "已就绪"}</p>;
}

function PendingHome() {
  return useReturnSurface() ?? <p>无返回位置</p>;
}

beforeEach(() => {
  path.current = "/";
  vi.stubGlobal("scrollTo", vi.fn());
  window.localStorage.setItem(productPreferenceKey("a"), "office_review");
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

describe("product entry navigation", () => {
  it("has the account-scoped shortcut in the first layout, even after switching users", () => {
    const frames: (string | null)[] = [];
    function Layout({ account }: { account: string }) {
      useLayoutEffect(() => {
        frames.push(document.querySelector("[data-continue]")?.getAttribute("href") ?? null);
      }, [account]);
      return <Home account={account} />;
    }
    const view = render(<Layout account="a" />);
    view.rerender(<Layout account="b" />);
    expect(frames).toEqual(["/work-review", null]);
  });

  it("falls back to the four real links when the preference is inaccessible", () => {
    const storage = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    try {
      const view = render(<Home />);
      expect(view.container.querySelectorAll("a[data-product]")).toHaveLength(4);
      expect(view.container.querySelector("[data-continue]")).toBeNull();
    } finally {
      storage.mockRestore();
    }
  });

  it("hands off checking to parallel first reads without exposing previous details or re-gating local refreshes", () => {
    const view = render(<EntryNavigationProvider><Home /></EntryNavigationProvider>);
    const progress = view.container.querySelector('[aria-label="正在加载"]');
    expect(progress).toBeInTheDocument();
    path.current = "/learning";
    view.rerender(<EntryNavigationProvider><Read key="auth" pending /></EntryNavigationProvider>);
    const surface = view.container.querySelector("[data-entry-pending]");
    expect(view.container.querySelectorAll('[aria-label="正在加载"]')).toHaveLength(1);
    expect(view.container.querySelector('[aria-label="正在加载"]')).toBe(progress);
    expect(surface?.querySelector("[inert]")).toBeInTheDocument();
    expect(surface?.querySelector("[data-account-contour]")).toHaveAttribute("aria-hidden", "true");
    expect(surface?.querySelector("[data-recent-contour]")).toHaveAttribute("aria-hidden", "true");
    expect(surface?.querySelector("[data-continue]")).toBeNull();
    expect(surface?.querySelector("a,button")).toBeNull();
    expect(surface).not.toHaveTextContent(/private-|继续上次使用/);
    expect(screen.queryByText("读取…")).not.toBeVisible();
    view.rerender(<EntryNavigationProvider><Read key="list" pending /><Read key="other" pending /></EntryNavigationProvider>);
    view.rerender(<EntryNavigationProvider><Read key="list" pending={false} /><Read key="other" pending /></EntryNavigationProvider>);
    expect(view.container.querySelector("[data-entry-pending]")).toBe(surface);
    view.rerender(<EntryNavigationProvider><Read key="list" pending={false} /></EntryNavigationProvider>);
    expect(screen.getByText("已就绪")).toBeVisible();
    expect(surface).not.toBeInTheDocument();
    expect(view.container.querySelector('[aria-label="正在加载"]')).toBe(progress);
    view.rerender(<EntryNavigationProvider><Read key="list" pending /></EntryNavigationProvider>);
    expect(screen.getByText("读取…")).toBeVisible();
  });

  it.each(["/date-companion/a/prepare", "/reflection/sessions/one", "/work-review/projects/one", "/learning/one"])(
    "drops private state on a session change at %s", route => {
      vi.stubGlobal("BroadcastChannel", undefined);
      path.current = route;
      const view = render(<EntryNavigationProvider><textarea aria-label="draft" /></EntryNavigationProvider>);
      const previous = screen.getByRole("textbox");
      fireEvent.change(previous, { target: { value: "private draft" } });
      fireEvent(window, new StorageEvent("storage", { key: "daily-brief:session-change", newValue: "invalidate" }));
      expect(previous).not.toBeInTheDocument();
      expect(screen.getByRole("textbox")).toHaveValue("");
      expect(view.container.querySelector("[data-entry-pending]")).toBeNull();
    }
  );

  it("does not borrow an entry view for deep links, failures or login", () => {
    path.current = "/learning";
    const view = render(<EntryNavigationProvider><Read pending /></EntryNavigationProvider>);
    expect(screen.getByText("读取…")).toBeVisible();
    path.current = "/";
    view.rerender(<EntryNavigationProvider><Home /></EntryNavigationProvider>);
    path.current = "/reflection";
    view.rerender(<EntryNavigationProvider><Read pending /></EntryNavigationProvider>);
    view.rerender(<EntryNavigationProvider><p role="alert">重试</p></EntryNavigationProvider>);
    expect(screen.getByRole("alert")).toBeVisible();
    path.current = "/date-companion";
    view.rerender(<EntryNavigationProvider>登录</EntryNavigationProvider>);
    path.current = "/";
    view.rerender(<EntryNavigationProvider><PendingHome /></EntryNavigationProvider>);
    expect(screen.getByText("无返回位置")).toBeVisible();
  });

  it("reserves a new shortcut row on the first return without disclosing its text", () => {
    window.localStorage.clear();
    const view = render(<EntryNavigationProvider><Home /></EntryNavigationProvider>);
    const link = screen.getByRole("link", { name: /学习整理/ });
    link.addEventListener("click", event => event.preventDefault());
    fireEvent.click(link);
    path.current = "/learning";
    view.rerender(<EntryNavigationProvider><Read pending /></EntryNavigationProvider>);
    expect(view.container.querySelector("h1 + span")).toBeNull();
    expect(view.container.querySelector("[data-recent-contour]")).toBeNull();
    path.current = "/";
    view.rerender(<EntryNavigationProvider><PendingHome /></EntryNavigationProvider>);
    expect(view.container.querySelector("h1 + span")).toBeEmptyDOMElement();
    expect(view.container).not.toHaveTextContent(/private-|继续上次使用/);
  });

  it.each(["a", "b"])("only restores a return point to its authenticated owner (%s)", async account => {
    const view = render(<EntryNavigationProvider><Home /></EntryNavigationProvider>);
    const link = screen.getByRole("link", { name: /学习整理/ });
    link.addEventListener("click", event => event.preventDefault());
    fireEvent.click(link);
    path.current = "/learning";
    view.rerender(<EntryNavigationProvider><Read pending={false} /></EntryNavigationProvider>);
    path.current = "/";
    view.rerender(<EntryNavigationProvider><PendingHome /></EntryNavigationProvider>);
    expect(view.container).not.toHaveTextContent(/private-|继续上次使用/);
    view.rerender(<EntryNavigationProvider><Home account={account} /></EntryNavigationProvider>);
    if (account === "a") {
      await waitFor(() => expect(screen.getByRole("link", { name: /^学习整理/ })).toHaveFocus());
      expect(window.scrollTo).toHaveBeenCalledOnce();
    } else {
      expect(window.scrollTo).not.toHaveBeenCalled();
      expect(screen.queryByText(/继续上次使用/)).toBeNull();
    }
  });
});
