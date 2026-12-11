"use client";

import { MotionConfig } from "motion/react";
import type { ReactNode } from "react";

/** Follows the visitor's "reduce motion" setting: transforms and layout animations are skipped, fades stay. */
export function MotionProvider({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}
