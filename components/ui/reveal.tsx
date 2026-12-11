"use client";

import {
  motion,
  useInView,
  useReducedMotion,
  useScroll,
  useTransform,
  type HTMLMotionProps,
  type Transition,
} from "motion/react";
import { Fragment, useRef, type ReactNode } from "react";
import { LETTER_STAGGER, LIST_STAGGER, REDUCED_FADE, SITE_DURATION, SITE_EASE, SITE_VIEWPORT } from "@/lib/motion";
import { cn } from "@/lib/utils";

/**
 * Public-site motion (DESIGN.md §11.6): one ease, long durations, everything reveals once.
 * `<MotionConfig reducedMotion="user">` (root layout) drops the transforms when the visitor asks
 * for less motion; these components also cut timings down to a short opacity fade.
 */

function useSiteTransition() {
  const reduce = useReducedMotion();
  return (duration: number, delay = 0): Transition =>
    reduce ? { duration: REDUCED_FADE } : { duration, delay, ease: SITE_EASE };
}

/** Lines, letters and images slide out from under an overflow-hidden mask. The padding keeps descenders visible. */
const MASK = "-mb-[0.12em] overflow-hidden pb-[0.12em]";

/** Fade and 24px lift, once, when in view. */
export function Reveal({
  children,
  delay = 0,
  className,
  as = "div",
}: {
  children: ReactNode;
  delay?: number;
  className?: string;
  as?: "div" | "p" | "li" | "section" | "article";
}) {
  const t = useSiteTransition();
  const Comp = motion[as];
  return (
    <Comp
      className={className}
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={SITE_VIEWPORT}
      transition={t(SITE_DURATION.reveal, delay)}
    >
      {children}
    </Comp>
  );
}

/**
 * A line (or a short wrapped title) that rises from behind its own bottom edge.
 * The outer span is what's watched: the inner one starts clipped, so it never counts as visible.
 */
export function MaskLine({ children, delay = 0, className }: { children: ReactNode; delay?: number; className?: string }) {
  const t = useSiteTransition();
  return (
    <motion.span className={cn("block", MASK, className)} initial="hidden" whileInView="shown" viewport={SITE_VIEWPORT}>
      <motion.span className="block" variants={{ hidden: { y: "110%" }, shown: { y: 0, transition: t(SITE_DURATION.line, delay) } }}>
        {children}
      </motion.span>
    </motion.span>
  );
}

/**
 * Hero headline: every `<Letters>` inside slides up one letter at a time, in reading order.
 * Screen readers get `label` as plain text instead of single letters.
 */
export function LetterStagger({
  label,
  children,
  delay = 0,
  className,
}: {
  label: string;
  children: ReactNode;
  delay?: number;
  className?: string;
}) {
  const reduce = useReducedMotion();
  return (
    <>
      <span className="sr-only">{label}</span>
      <motion.span
        aria-hidden
        className={cn("block", className)}
        initial="hidden"
        whileInView="shown"
        viewport={SITE_VIEWPORT}
        variants={{ shown: { transition: reduce ? {} : { staggerChildren: LETTER_STAGGER, delayChildren: delay } } }}
      >
        {children}
      </motion.span>
    </>
  );
}

/** Text split into letters for `<LetterStagger>`. Words stay unbroken, so lines still wrap between words. */
export function Letters({ text }: { text: string }) {
  const t = useSiteTransition();
  const letter = { hidden: { y: "110%" }, shown: { y: 0, transition: t(SITE_DURATION.letter) } };
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((word, i) => (
      <Fragment key={i}>
        {i > 0 && " "}
        {/* align-top: an overflow-hidden inline-block would otherwise sit on its bottom edge, not the baseline. */}
        <span className={cn("inline-block align-top", MASK)}>
          {Array.from(word, (ch, j) => (
            <motion.span key={j} className="inline-block" variants={letter}>
              {ch}
            </motion.span>
          ))}
        </span>
      </Fragment>
    ));
}

/**
 * Image frame: a clip-path wipe upwards while the picture inside settles from 1.15× (the zoom
 * outlasts the wipe), then a gentle scroll parallax. Give it the frame's size and position
 * (e.g. `absolute inset-0`) and put a `fill` image inside.
 *
 * `parallax` is how far (in % of the frame's height) the picture drifts up or down; the picture
 * overhangs the frame by that much so its edges never show.
 */
export function RevealImage({
  children,
  className,
  parallax = 8,
  delay = 0,
}: {
  children: ReactNode;
  className?: string;
  parallax?: number;
  delay?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const inView = useInView(ref, SITE_VIEWPORT);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start end", "end start"] });
  // `y` is a % of the overhanging layer's own height, which is (100 + 2 × parallax)% of the frame.
  const drift = (parallax / (100 + 2 * parallax)) * 100;
  const y = useTransform(scrollYProgress, [0, 1], [`${-drift}%`, `${drift}%`]);
  const ease = (duration: number): Transition => (reduce ? { duration: 0 } : { duration, delay, ease: SITE_EASE });

  return (
    <motion.div
      ref={ref}
      className={cn("relative overflow-hidden", className)}
      initial="veiled"
      animate={inView ? "unveiled" : "veiled"}
      variants={{
        veiled: { clipPath: "inset(100% 0% 0% 0%)" },
        // Cleared afterwards so focus rings and shadows of what's inside aren't clipped.
        unveiled: { clipPath: "inset(0% 0% 0% 0%)", transitionEnd: { clipPath: "none" }, transition: ease(SITE_DURATION.wipe) },
      }}
    >
      <motion.div className="absolute inset-x-0" style={{ top: `${-parallax}%`, bottom: `${-parallax}%`, y: reduce ? 0 : y }}>
        <motion.div
          className="absolute inset-0"
          variants={{ veiled: { scale: 1.15 }, unveiled: { scale: 1, transition: ease(SITE_DURATION.zoom) } }}
        >
          {children}
        </motion.div>
      </motion.div>
    </motion.div>
  );
}

/**
 * A list whose `<StaggerItem>`s fade up 70ms apart once it comes into view. Items added later
 * (a filter or tab change) fade up on their own.
 */
export function Stagger({ children, delay = 0, ...props }: HTMLMotionProps<"ul"> & { delay?: number }) {
  const ref = useRef<HTMLUListElement>(null);
  const reduce = useReducedMotion();
  // `animate` (not `whileInView`) so items mounted later inherit "shown" and animate in.
  const inView = useInView(ref, SITE_VIEWPORT);
  return (
    <motion.ul
      ref={ref}
      initial="hidden"
      animate={inView ? "shown" : "hidden"}
      variants={{ shown: { transition: reduce ? {} : { staggerChildren: LIST_STAGGER, delayChildren: delay } } }}
      {...props}
    >
      {children}
    </motion.ul>
  );
}

/** One item of a `<Stagger>` list: fade and 14px lift. */
export function StaggerItem({ children, ...props }: HTMLMotionProps<"li">) {
  const t = useSiteTransition();
  return (
    <motion.li
      variants={{ hidden: { opacity: 0, y: 14 }, shown: { opacity: 1, y: 0, transition: t(SITE_DURATION.item) } }}
      {...props}
    >
      {children}
    </motion.li>
  );
}
