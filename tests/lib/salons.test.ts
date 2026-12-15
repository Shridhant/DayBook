import { describe, expect, it } from "vitest";
import type { SalonConfig } from "@/lib/salon-config";

const salons = Object.entries(import.meta.glob<{ salon: SalonConfig }>("../../salons/*/site.ts", { eager: true })).map(
  ([path, module]) => [path.split("/").at(-2) as string, module.salon] as const,
);

/** WCAG contrast of white text on a colour. */
function contrastWithWhite(hex: string): number {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}

// A mistake in one salon's file should fail here, not on its live site.
describe.each(salons)("salons/%s", (folder, salon) => {
  it("has a name and valid colours, with readable white text on buttons", () => {
    expect(salon.name.trim()).not.toBe("");
    for (const value of Object.values(salon.colors)) expect(value).toMatch(/^#[0-9a-f]{6}$/i);
    expect(contrastWithWhite(salon.colors.accent)).toBeGreaterThanOrEqual(4.5);
  });

  it("is in demo mode only if it's the demo", () => {
    expect(salon.features.demoMode).toBe(folder === "demo");
  });

  it("has a WhatsApp number wa.me accepts, if any", () => {
    expect(salon.whatsapp).toMatch(/^(91[6-9]\d{9})?$/);
  });
});
