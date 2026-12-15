import Image from "next/image";
import { NailPolishIcon } from "@/components/ui/icons";
import { site } from "@/lib/site";
import { cn } from "@/lib/utils";

/** The salon's square mark (admin sidebar, login). Without a logo: the nail polish icon on a brand tile. */
export function BrandMark({ size, className }: { size: number; className?: string }) {
  if (site.logo) {
    return <Image src={site.logo.mark.src} alt="" width={size} height={size} className={cn("shrink-0 rounded-lg", className)} />;
  }
  return (
    <span
      aria-hidden
      style={{ width: size, height: size }}
      className={cn("flex shrink-0 items-center justify-center rounded-lg bg-accent text-white", className)}
    >
      <NailPolishIcon strokeWidth={1.6} style={{ width: size * 0.7, height: size * 0.7 }} />
    </span>
  );
}
