import { Fragment } from "react";
import styles from "./learning.module.css";

/** Preserve the material's characters while keeping grouped digits together at a line break. */
export function LearningText({ children }: { children: string }) {
  return children.split(/((?:\d+[∶:]\s*)?\d{1,3}(?:[ \u202f]\d{3}){1,4}(?!\d))/u).map((part, index) =>
    index % 2 ? <span key={index} className={styles.numberGroup}>{part}</span> : <Fragment key={index}>{part}</Fragment>);
}

export function LearningSurfaceLoading({ title }: { title: string }) {
  return <section className={styles.atlasLoading} role="status" aria-busy="true">
    <span>{title}</span><div aria-hidden="true"><i /><i /><i /></div>
  </section>;
}
