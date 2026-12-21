import type { ComponentProps } from "react";
import { MotionConfig } from "motion/react";
import { Notebook } from "./notebook";

export function FormalEditor(props: ComponentProps<typeof Notebook>) {
  return <MotionConfig reducedMotion="user"><Notebook {...props} embedded formalMode /></MotionConfig>;
}
