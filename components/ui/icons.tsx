import type { SVGProps } from "react";

/**
 * Salon-specific line icons, drawn on lucide's 24px grid with round caps so they sit beside
 * lucide icons. They use currentColor, so they follow the text/brand colour in both themes.
 */

/** A finger with a polish brush and two sparkles: "any artist", nail services. */
export function NailPolishIcon({ strokeWidth = 1.3, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <path d="M7.3 22v-7.7c0-1.2.4-2 1.1-2.6" />
      <path d="M14.1 11.9c.4.5.6 1.2.6 2.1" />
      <path d="M14.7 22v-5.6" />
      <path d="M14.1 10.1v2.1c0 1.7-1.3 3-2.85 3S8.4 13.9 8.4 12.2V8.9" />
      <path d="M9.6 7c.5-.8 1.4-1.2 2.1-.7" />
      <g transform="translate(10.8 10.1) rotate(47)">
        <path d="M-1.2 0c0 1 1.2 1.3 1.2 1.3s1.2-.3 1.2-1.3v-1.6h-2.4z" />
        <path d="M-.75-1.6v-2.7M.75-1.6v-2.7" />
        <rect x="-1.35" y="-10.6" width="2.7" height="6.3" rx=".7" />
      </g>
      <path d="M4.7 3.6Q4.95 5.75 7.1 6Q4.95 6.25 4.7 8.4Q4.45 6.25 2.3 6Q4.45 5.75 4.7 3.6z" />
      <path d="M19.2 10.2Q19.45 12.35 21.6 12.6Q19.45 12.85 19.2 15Q18.95 12.85 16.8 12.6Q18.95 12.35 19.2 10.2z" />
    </svg>
  );
}
