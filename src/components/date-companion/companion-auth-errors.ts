import type { CompanionAuthMode } from "./companion-login";

export const authMessages = new Map([
  ["invalid_credentials", "邮箱或密码不正确。"],
  ["invalid_login_input", "请检查邮箱和密码后再试。"],
  ["invalid_register_input", "请检查邮箱、密码和邀请码后再试。密码至少需要 8 位。"],
  ["invalid_invite_code", "邀请码不正确，请重新输入。"],
  ["invite_not_configured", "注册暂未开放，请联系管理员。"],
  ["user_exists", "这个邮箱已经注册过，可以直接登录。"],
  ["invalid_json", "提交的信息格式不正确，请重新填写。"],
  ["unauthenticated", "登录状态已失效，请重新登录。"]
]);

const localMessages = new Set([
  "暂时无法确认登录状态，请稍后刷新重试。",
  "暂时无法连接登录服务，请稍后再试。",
  "暂时无法连接注册服务，请稍后再试。"
]);

export function translatedAuthError(message: string, mode: CompanionAuthMode) {
  if (localMessages.has(message)) return message;
  return authMessages.get(message) ?? (mode === "register"
    ? "注册没有完成，请稍后再试。"
    : "登录没有完成，请稍后再试。");
}
