import styles from "./reflection-today-j.module.css";

const weekdayFormat = new Intl.DateTimeFormat("zh-CN", { timeZone: "UTC", weekday: "long" });

export function ReflectionJDate({ dateKey }: Readonly<{ dateKey?: string | null }>) {
  if (!dateKey) return <div className={styles.date}>
    <span className={styles.dateValue}>本次复盘</span>
    <span aria-hidden="true" className={styles.weekday}>&nbsp;</span>
  </div>;

  const [, month, day] = dateKey.split("-");
  return <time className={styles.date} dateTime={dateKey}>
    <span className={styles.dateValue}><span>{Number(month)} 月</span>{" "}<span>{Number(day)} 日</span></span>
    <span className={styles.weekday}>{weekdayFormat.format(new Date(`${dateKey}T00:00:00Z`))}</span>
  </time>;
}
