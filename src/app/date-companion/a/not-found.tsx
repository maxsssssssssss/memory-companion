import Link from "next/link";
import home from "@/components/date-companion/book-home-chrome.module.css";

export default function MissingCompanionPage() {
  return <main className={home.paperState}>
    <section>
      <h1>找不到这个约会陪伴页面</h1>
      <p>请检查地址，或从见面日历重新打开。</p>
      <Link href="/date-companion/a">返回见面日历</Link>
    </section>
  </main>;
}
