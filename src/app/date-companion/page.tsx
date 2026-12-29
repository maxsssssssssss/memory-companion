import { CompanionAuthEntry } from "@/components/date-companion/companion-auth-entry";

export const metadata = {
  title: "登录与注册 · Daily Brief",
  description: "登录 Daily Brief 或创建账号。"
};

export default function DateCompanionLoginPage() {
  return <CompanionAuthEntry />;
}
