import { salon } from "@salon/site";
import type { SalonConfig } from "./salon-config";

/**
 * The salon this site is built for: name, colours, logo, contact details and feature switches. The
 * values live in `salons/<SALON>/site.ts` (each field is explained in lib/salon-config.ts). Safe
 * for client components.
 */
export const site: SalonConfig = salon;

export function whatsappLink(message: string): string | null {
  if (!site.whatsapp) return null;
  return `https://wa.me/${site.whatsapp}?text=${encodeURIComponent(message)}`;
}

export function telLink(): string | null {
  return site.phone ? `tel:${site.phone.replace(/[^\d+]/g, "")}` : null;
}

const HEX = /^#[0-9a-f]{6}$/i;

/**
 * CSS that applies `site.colors` over the defaults in app/globals.css (injected by the root
 * layout). The selectors are more specific than `:root` / `.dark`, so it wins whatever the order.
 */
export function brandCss(colors: SalonConfig["colors"] = site.colors): string {
  for (const value of Object.values(colors)) {
    if (!HEX.test(value)) throw new Error(`Salon colours must be 6-digit hex like #D6008F (got ${value}).`);
  }
  const { brand, accent, accentDeep, accentSoft } = colors;
  return (
    `html:root:not(.dark){--brand:${brand};--accent:${accent};--accent-hover:${accentDeep};--accent-soft:${accentSoft}}` +
    `html.dark{--brand:${brand};--accent:${accent};--accent-hover:${brand};--accent-soft:color-mix(in srgb,${brand} 14%,transparent)}`
  );
}
