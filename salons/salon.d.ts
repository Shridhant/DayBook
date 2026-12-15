/**
 * `@salon/site` is the folder of the salon being built: next.config.ts points it at
 * `salons/<SALON>/site.ts`, so a salon's site never contains another salon's details.
 * Import `site` from `@/lib/site`, not this module.
 */
declare module "@salon/site" {
  import type { SalonConfig } from "@/lib/salon-config";
  export const salon: SalonConfig;
}
