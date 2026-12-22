import type { SalonConfig } from "@/lib/salon-config";
import hero from "./hero.png";
import { logo } from "./logo";

/** The sales demo at daybook.cembers.in. */
export const salon: SalonConfig = {
  name: "The Nail Studio",
  // brand is the logo's pink; accent is a deeper shade so white button text stays readable (5:1).
  colors: { brand: "#F6407C", accent: "#D81B55", accentDeep: "#B00E40", accentSoft: "#FFE8EF" },
  logo,
  headline: { before: "Nails, done", highlight: "beautifully", after: "." },
  heroImage: { src: hero.src, alt: "A client painting her nails on a pink bed, surrounded by beauty products" },
  legalName: "",
  email: "",
  tagline: "Nail studio · Delhi NCR",
  description: "Nail art, extensions and care in Delhi NCR. See our work and book online.",
  whatsapp: "",
  phone: "",
  address: "",
  mapsUrl: "",
  instagramUrl: "",
  googleRating: null,
  googleReviewCount: null,
  googleReviewsUrl: "",
  features: { demoMode: true, attendance: true, seats: true },
};
