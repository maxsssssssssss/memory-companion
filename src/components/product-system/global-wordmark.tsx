import styles from "./product-system.module.css";

/** Unlinked brand for the public header and identity checks. */
export function GlobalWordmark() {
  return <span className={styles.globalWordmark}><span>DB</span><b>Daily Brief</b></span>;
}
