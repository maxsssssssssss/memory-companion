"use client";

import { type FormEvent, useEffect, useId, useRef, useState } from "react";

import { RegisterInputSchema, type RegisterInput } from "@/lib/client/date-companion-api";
import { AuthMaterials } from "./auth-materials";
import styles from "./companion-login.module.css";

export type CompanionAuthMode = "login" | "register";
export type CompanionLoginInput = { email: string; password: string };

type CompanionLoginProps = {
  busy?: boolean;
  leaving?: boolean;
  errorMessage?: string;
  errorCode?: string;
  mode: CompanionAuthMode;
  onClearError?: () => void;
  onLogin: (input: CompanionLoginInput) => Promise<void> | void;
  onModeChange: (mode: CompanionAuthMode) => void;
  onRegister: (input: RegisterInput) => Promise<void> | void;
};

function Arrow() {
  return (
    <svg aria-hidden="true" viewBox="0 0 26 20" fill="none">
      <path d="M1.5 10H24m-8-8 8 8-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function CompanionLogin({
  busy = false, leaving = false, errorMessage, errorCode, mode, onClearError, onLogin, onModeChange, onRegister
}: CompanionLoginProps) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [checkEmail, setCheckEmail] = useState(false);
  const [checkPassword, setCheckPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const pending = useRef(false);
  const emailInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const inviteInput = useRef<HTMLInputElement>(null);
  const id = useId();
  const isRegister = mode === "register";
  const isBusy = busy || submitting;
  const canSubmit = Boolean(email.trim() && password && (!isRegister || (password.length >= 8 && inviteCode.trim())));
  const validEmail = () => RegisterInputSchema.shape.email.safeParse(email.trim()).success;
  const emailError = checkEmail && email.trim() && !validEmail()
    ? "请输入有效的邮箱地址。" : errorCode === "user_exists" ? errorMessage : undefined;
  const passwordError = checkPassword && isRegister && password && password.length < 8
    ? "密码至少需要 8 位。" : undefined;
  const inviteError = isRegister && errorCode === "invalid_invite_code" ? errorMessage : undefined;
  const formError = emailError || inviteError ? undefined : errorMessage;
  const formErrorId = formError ? id + "-error" : undefined;

  useEffect(() => {
    if (!errorMessage || isBusy) return;
    if (inviteError) inviteInput.current?.focus();
    else if (emailError || !emailInput.current?.value) emailInput.current?.focus();
    else passwordInput.current?.focus();
  }, [errorMessage, errorCode, isBusy, inviteError, emailError]);

  function switchMode() {
    if (pending.current || isBusy) return;
    setPassword("");
    setInviteCode("");
    setCheckEmail(false);
    setCheckPassword(false);
    onModeChange(isRegister ? "login" : "register");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || pending.current || isBusy) return;
    if (!validEmail()) {
      setCheckEmail(true);
      emailInput.current?.focus();
      return;
    }
    pending.current = true;
    setSubmitting(true);
    try {
      const input = { email: email.trim(), password };
      if (isRegister) {
        const normalizedName = name.trim();
        await onRegister({
          ...input, inviteCode: inviteCode.trim(),
          ...(normalizedName ? { name: normalizedName } : {})
        });
      } else {
        await onLogin(input);
      }
    } finally {
      pending.current = false;
      setPassword("");
      setInviteCode("");
      setSubmitting(false);
    }
  }

  return (
    <section className={styles.stack} data-mode={mode} aria-labelledby={id + "-title"}>
      <AuthMaterials />
      <form className={styles.paper} data-entry-pending={leaving ? "" : undefined} inert={leaving} data-auth-layer="paper" aria-busy={isBusy}
        aria-labelledby={id + "-title"} aria-describedby={formErrorId} onSubmit={submit}>
        <div className={styles.top}>
          <h1 id={id + "-title"} aria-live="polite">
            <span aria-hidden={isRegister}>欢迎回来</span>
            <span aria-hidden={!isRegister}>创建账号</span>
          </h1>
          <button type="button" className={styles.switchMode} disabled={isBusy} onClick={switchMode}>
            {isRegister ? "登录" : "注册"}<Arrow />
          </button>
        </div>
        <div className={styles.field}>
          <label htmlFor={id + "-email"}>邮箱</label>
          <input id={id + "-email"} name="email" type="email" required autoComplete="email" inputMode="email"
            spellCheck={false} autoCapitalize="none" ref={emailInput} value={leaving ? "" : email} readOnly={isBusy}
            aria-invalid={emailError ? true : undefined}
            aria-describedby={emailError ? id + "-email-error" : undefined}
            onInvalid={event => {
              event.preventDefault();
              setCheckEmail(true);
              event.currentTarget.focus();
            }}
            onBlur={() => setCheckEmail(true)}
            onChange={event => {
              setEmail(event.target.value);
              setCheckEmail(false);
              if (errorMessage) onClearError?.();
            }} />
          {emailError && <p role="alert" id={id + "-email-error"}>{emailError}</p>}
        </div>
        <div className={styles.field}>
          <label htmlFor={id + "-password"}>密码<small id={id + "-hint"} aria-hidden={!isRegister}>（至少 8 位）</small></label>
          <input id={id + "-password"} name="password" type="password" required aria-label="密码"
            autoComplete={isRegister ? "new-password" : "current-password"} minLength={isRegister ? 8 : undefined}
            ref={passwordInput} value={leaving ? "" : password} readOnly={isBusy}
            aria-invalid={passwordError ? true : undefined}
            aria-describedby={passwordError ? id + "-short" : isRegister ? id + "-hint" : undefined}
            onBlur={() => setCheckPassword(true)}
            onChange={event => {
              setPassword(event.target.value);
              setCheckPassword(false);
              if (formError) onClearError?.();
            }} />
          {passwordError && <p role="alert" id={id + "-short"}>{passwordError}</p>}
        </div>
        <div className={styles.extra} inert={!isRegister} aria-hidden={!isRegister}>
          <div className={styles.clip}>
            <div className={styles.pair}>
              <div className={styles.field}>
                <label htmlFor={id + "-invite"}>邀请码</label>
                <input id={id + "-invite"} name="inviteCode" type="password" autoComplete="off"
                  maxLength={200} required={isRegister} disabled={!isRegister} readOnly={isBusy}
                  spellCheck={false} ref={inviteInput} value={leaving ? "" : inviteCode}
                  aria-invalid={inviteError ? true : undefined} aria-describedby={inviteError ? id + "-invite-error" : undefined}
                  onChange={event => {
                    setInviteCode(event.target.value);
                    if (inviteError || formError) onClearError?.();
                  }} />
                {inviteError && <p role="alert" id={id + "-invite-error"}>{inviteError}</p>}
              </div>
              <div className={styles.field}>
                <label htmlFor={id + "-name"}>昵称<small>（可选）</small></label>
                <input id={id + "-name"} name="name" type="text" autoComplete="name" maxLength={80}
                  disabled={!isRegister} readOnly={isBusy} value={leaving ? "" : name}
                  onChange={event => setName(event.target.value)} />
              </div>
            </div>
          </div>
        </div>
        {formError && <p className={styles.error} id={formErrorId} role="alert">{formError}</p>}
        <button className={styles.submit} type="submit" disabled={isBusy || !canSubmit}>
          <span aria-live="polite">{isBusy
            ? isRegister ? "注册中…" : "登录中…"
            : isRegister ? "注册并进入" : "登录"}</span>
          <Arrow />
        </button>
      </form>
    </section>
  );
}
