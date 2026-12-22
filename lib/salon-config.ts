/**
 * What each salon's folder (`salons/<name>/site.ts`) must fill in: its identity and which optional
 * features it has. Safe for client components (no secrets). Services, prices, artists, photos and
 * reviews are edited in the admin instead.
 *
 * Use the salon's REAL details. Anything left empty/null hides the matching button, badge or
 * section, so the site never shows made-up facts.
 */
type Hex = `#${string}`;

type ImageFile = { src: string; width: number; height: number };

/** Made from the salon's logo by `npm run brand:icons -- <salon>` (`salons/<salon>/logo.ts`). */
export type SalonLogo = {
  /** Site header. */
  wordmark: ImageFile;
  /** Square tile in the admin. */
  mark: ImageFile;
  /** Browser tab. */
  icon: ImageFile;
  /** Phone home screen. */
  appleIcon: ImageFile;
};

/**
 * Optional features, switched per salon. Every salon runs the same code: build a feature once, add
 * a switch here, and turn it on only for the salons that want it. TypeScript then asks for the
 * switch in every salon's file, so none is forgotten.
 */
export type SalonFeatures = {
  /** The sales demo's "demo, test payments" strip and hints (lib/demo.ts). Never for a real salon. */
  demoMode: boolean;
  /** Artists and the front desk clock in and out, with a location check (AGENTS.md §7 "Attendance"). */
  attendance: boolean;
  /** The studio's chairs on a board the front desk taps, shown live on the website (AGENTS.md §7 "Seats"). */
  seats: boolean;
};

export type SalonConfig = {
  name: string;
  colors: {
    /** Bright highlight: headline word, dots, underlines. */
    brand: Hex;
    /** Button fill. Must keep white text readable (contrast 4.5:1 or more). */
    accent: Hex;
    /** Small coloured text on the light background (eyebrows, links). A darker shade of `accent`. */
    accentDeep: Hex;
    /** Pale tint for selected rows and soft backgrounds. */
    accentSoft: Hex;
  };
  /** null shows the name (header) or a nail polish tile (admin) instead, and no browser-tab icon. */
  logo: SalonLogo | null;
  /** Hero headline: the `highlight` word is shown in the brand colour. */
  headline: { before: string; highlight: string; after: string };
  /** Wide hero photo in the salon's folder (landscape, ~1700px wide). null uses the first featured portfolio photo. */
  heroImage: { src: string; alt: string } | null;
  /** Registered business name for the policy pages (Razorpay checks it). Falls back to `name`. */
  legalName: string;
  /** Public contact email shown on the Contact and policy pages. */
  email: string;
  /** Eyebrow line in the hero, e.g. "Nail studio · Gurugram". */
  tagline: string;
  /** One sentence for Google results and link previews. */
  description: string;
  /** WhatsApp number in international format without "+", e.g. "919876543210". */
  whatsapp: string;
  /** Phone for tel: links, e.g. "+91 98765 43210". */
  phone: string;
  /** Single-line address for the Visit section, maps and calendar invites. */
  address: string;
  /** Google Maps link to the salon's listing (opens directions). */
  mapsUrl: string;
  /** Instagram profile URL, e.g. "https://www.instagram.com/yoursalon/". */
  instagramUrl: string;
  /** Google rating and review count, shown only when both are set. */
  googleRating: number | null;
  googleReviewCount: number | null;
  /** Link to the Google reviews page. */
  googleReviewsUrl: string;
  features: SalonFeatures;
};
