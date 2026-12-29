import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { CompanionLogin, type CompanionAuthMode } from "./companion-login";

function AuthHarness({
  errorMessage,
  errorCode,
  onLogin = vi.fn(),
  onRegister = vi.fn()
}: {
  errorMessage?: string;
  errorCode?: string;
  onLogin?: React.ComponentProps<typeof CompanionLogin>["onLogin"];
  onRegister?: React.ComponentProps<typeof CompanionLogin>["onRegister"];
}) {
  const [mode, setMode] = useState<CompanionAuthMode>("login");
  return (
    <CompanionLogin
      errorMessage={errorMessage}
      errorCode={errorCode}
      mode={mode}
      onLogin={onLogin}
      onModeChange={setMode}
      onRegister={onRegister}
    />
  );
}

describe("CompanionLogin", () => {
  it("exposes both real auth modes and submits entered login credentials", async () => {
    const onLogin = vi.fn();

    render(<AuthHarness onLogin={onLogin} />);

    expect(screen.getByRole("heading", { name: "欢迎回来" })).toBeVisible();
    expect(screen.getByRole("button", { name: "注册" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /演示/ })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("邮箱"), {
      target: { value: "  user@example.com  " }
    });
    fireEvent.change(screen.getByLabelText("密码"), {
      target: { value: "real-password" }
    });
    fireEvent.click(screen.getByRole("button", { name: "登录" }));

    expect(onLogin).toHaveBeenCalledTimes(1);
    expect(onLogin).toHaveBeenCalledWith({
      email: "user@example.com",
      password: "real-password"
    });
    await waitFor(() => expect(screen.getByLabelText("密码")).toHaveValue(""));
  });

  it("submits the actual registration contract and clears sensitive fields when modes change", async () => {
    const onRegister = vi.fn(async () => undefined);
    render(<AuthHarness onRegister={onRegister} />);

    fireEvent.click(screen.getByRole("button", { name: "注册" }));
    expect(screen.getByRole("heading", { name: "创建账号" })).toBeVisible();
    expect(screen.getByLabelText("昵称（可选）")).toBeVisible();
    expect(screen.getByLabelText("邀请码")).toBeVisible();

    fireEvent.change(screen.getByLabelText("昵称（可选）"), { target: { value: "  小林  " } });
    fireEvent.change(screen.getByLabelText("邮箱"), { target: { value: "  new@example.com  " } });
    fireEvent.change(screen.getByLabelText("密码"), { target: { value: "password-123" } });
    fireEvent.change(screen.getByLabelText("邀请码"), { target: { value: "  invitation  " } });
    fireEvent.click(screen.getByRole("button", { name: "注册并进入" }));

    await waitFor(() => expect(onRegister).toHaveBeenCalledTimes(1));
    expect(onRegister).toHaveBeenCalledWith({
      email: "new@example.com",
      password: "password-123",
      name: "小林",
      inviteCode: "invitation"
    });
    await waitFor(() => expect(screen.getByLabelText("密码")).toHaveValue(""));
    expect(screen.getByLabelText("邀请码")).toHaveValue("");

    fireEvent.change(screen.getByLabelText("密码"), { target: { value: "another-secret" } });
    fireEvent.change(screen.getByLabelText("邀请码"), { target: { value: "another-invite" } });
    fireEvent.click(screen.getByRole("button", { name: "登录" }));

    expect(screen.getByLabelText("密码")).toHaveValue("");
    const hidden = screen.getByLabelText("邀请码");
    expect(hidden).toBeDisabled();
    expect(hidden).toHaveValue("");
    expect(hidden.closest("[inert]")).toHaveAttribute("aria-hidden", "true");
    expect(new FormData(hidden.closest("form")!).has("inviteCode")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "注册" }));
    expect(screen.getByLabelText("邀请码")).toHaveValue("");
    expect(screen.getByLabelText("昵称（可选）")).toHaveValue("  小林  ");
    expect(screen.getByLabelText("邮箱")).toHaveValue("new@example.com");
  });

  it("prevents duplicate registration submissions while the request is pending", async () => {
    let finish!: () => void;
    const onRegister = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    render(<AuthHarness onRegister={onRegister} />);

    fireEvent.click(screen.getByRole("button", { name: "注册" }));
    fireEvent.change(screen.getByLabelText("邮箱"), { target: { value: "new@example.com" } });
    fireEvent.change(screen.getByLabelText("密码"), { target: { value: "password-123" } });
    fireEvent.change(screen.getByLabelText("邀请码"), { target: { value: "invitation" } });
    const submit = screen.getByRole("button", { name: "注册并进入" });
    fireEvent.click(submit);
    fireEvent.submit(submit.closest("form")!);

    expect(onRegister).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "注册中…" })).toBeDisabled();
    finish();
    await waitFor(() => expect(screen.getByRole("button", { name: "注册并进入" })).toBeDisabled());
  });

  it("switches the single named form via a native button without losing focus or field identity", () => {
    render(<AuthHarness />);
    expect(screen.getByRole("heading", { level: 1, name: "欢迎回来" })).toBeVisible();
    expect(screen.queryByText(/约会陪伴与日常复盘|演示身份/u)).not.toBeInTheDocument();
    const toggle = screen.getByRole("button", { name: "注册" });
    const email = screen.getByLabelText("邮箱");
    const password = screen.getByLabelText("密码");
    expect(toggle).toHaveAttribute("type", "button");
    toggle.focus();
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "登录" })).toHaveFocus();
    expect(screen.getByRole("form", { name: "创建账号" })).toBeVisible();
    expect(screen.getByLabelText("邮箱")).toBe(email);
    expect(screen.getByLabelText("密码")).toBe(password);
    expect(password).toHaveAttribute("autocomplete", "new-password");
    fireEvent.click(toggle);
    expect(screen.getByRole("form", { name: "欢迎回来" })).toBeVisible();
    expect(password).toHaveAttribute("autocomplete", "current-password");
    expect(screen.getByRole("button", { name: "注册" })).toHaveFocus();
  });

  it("rejects a browser-valid single-label domain before submission and recovers on edit", () => {
    const onRegister = vi.fn();
    render(<AuthHarness onRegister={onRegister} />);
    fireEvent.click(screen.getByRole("button", { name: "注册" }));
    const email = screen.getByLabelText("邮箱");
    fireEvent.change(email, { target: { value: "user@local" } });
    fireEvent.change(screen.getByLabelText("密码"), { target: { value: "1234567" } });
    fireEvent.blur(screen.getByLabelText("密码"));
    expect(screen.getByRole("alert")).toHaveTextContent("至少需要 8 位");
    fireEvent.change(screen.getByLabelText("密码"), { target: { value: "12345678" } });
    fireEvent.change(screen.getByLabelText("邀请码"), { target: { value: "invitation" } });
    fireEvent.click(screen.getByRole("button", { name: "注册并进入" }));
    expect(onRegister).not.toHaveBeenCalled();
    expect(email).toHaveFocus();
    expect(email).toHaveAccessibleDescription("请输入有效的邮箱地址。");
    expect(screen.getByLabelText("密码")).not.toHaveAttribute("aria-invalid");
    fireEvent.change(email, { target: { value: "user@example.com" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("associates safe authentication errors with affected fields", () => {
    render(<AuthHarness errorCode="user_exists" errorMessage="这个邮箱已经注册过，可以直接登录。" />);
    fireEvent.click(screen.getByRole("button", { name: "注册" }));

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("这个邮箱已经注册过，可以直接登录。");
    expect(screen.getByLabelText("邮箱")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("邮箱")).toHaveAttribute("aria-describedby", alert.id);
    expect(screen.getByLabelText("邮箱")).toHaveFocus();
    expect(screen.getByLabelText("密码")).not.toHaveAttribute("aria-invalid");
    expect(screen.getByLabelText("密码")).not.toHaveAttribute("aria-describedby", alert.id);
  });

  it("announces rejected credentials once at form level without blaming either field", () => {
    const view = render(<AuthHarness />);
    const email = screen.getByLabelText("邮箱");
    const password = screen.getByLabelText("密码");
    fireEvent.change(email, { target: { value: "reader@example.test" } });
    view.rerender(<AuthHarness errorCode="invalid_credentials" errorMessage="邮箱或密码不正确。" />);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/^邮箱或密码不正确。$/);
    expect(screen.getByRole("form")).toHaveAttribute("aria-describedby", alert.id);
    expect(screen.getByRole("form")).toHaveAccessibleDescription("邮箱或密码不正确。");
    expect(email).toHaveValue("reader@example.test");
    expect(password).toHaveFocus();
    for (const field of [email, password]) {
      expect(field).not.toHaveAttribute("aria-invalid");
      expect(field).not.toHaveAttribute("aria-describedby");
    }
    view.rerender(<AuthHarness />);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("form")).not.toHaveAttribute("aria-describedby");
  });
});
