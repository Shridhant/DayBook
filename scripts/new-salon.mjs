// Creates a new salon's folder, to be filled in with its real details:
//   npm run salon:new -- glambykaizen --name "Glam by Kaizen"
// This is the laptop half. Its database, settings and web address are set up on the server with
// deploy/new-salon.sh (DEPLOY.md, "Adding a salon").
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { name: { type: "string" } } });
const [salon] = positionals;
const name = values.name?.trim();

function fail(message) {
  console.error(`✗ ${message}`);
  process.exit(1);
}

// Same rule as deploy/lib.sh: it becomes a web address, a folder and a database name.
if (!salon || !/^[a-z][a-z0-9-]{1,29}$/.test(salon) || salon.endsWith("-")) {
  fail('Give a short name in small letters, e.g. npm run salon:new -- glambykaizen --name "Glam by Kaizen"');
}
if (!name) fail('--name is required: the salon\'s name as customers see it, e.g. --name "Glam by Kaizen"');
const dir = `salons/${salon}`;
if (existsSync(dir)) fail(`${dir} already exists.`);

mkdirSync(dir, { recursive: true });
writeFileSync(
  `${dir}/logo.ts`,
  `// No logo yet: put a transparent PNG at ${dir}/logo.png and run \`npm run brand:icons -- ${salon}\`.
import type { SalonLogo } from "@/lib/salon-config";

export const logo: SalonLogo | null = null;
`,
);
writeFileSync(
  `${dir}/site.ts`,
  `import type { SalonConfig } from "@/lib/salon-config";
import { logo } from "./logo";

/** Each field is explained in lib/salon-config.ts. Real details only: empty ones are hidden. */
export const salon: SalonConfig = {
  name: ${JSON.stringify(name)},
  colors: { brand: "#FF00AA", accent: "#D6008F", accentDeep: "#B8007B", accentSoft: "#FFE6F5" },
  logo,
  headline: { before: "Nails, done", highlight: "beautifully", after: "." },
  heroImage: null,
  legalName: "",
  email: "",
  tagline: "Nail studio",
  description: ${JSON.stringify(`${name}: nail art, extensions and care. See our work and book online.`)},
  whatsapp: "",
  phone: "",
  address: "",
  mapsUrl: "",
  instagramUrl: "",
  googleRating: null,
  googleReviewCount: null,
  googleReviewsUrl: "",
  features: { demoMode: false, attendance: false, seats: false },
};
`,
);
console.log(`✓ Created ${dir}/

Next:
  1. Fill in ${dir}/site.ts (colours, contact details, tagline).
  2. Put the logo (transparent PNG) at ${dir}/logo.png, then: npm run brand:icons -- ${salon}
  3. Look at it: SALON=${salon} npm run dev   (with the demo's services and bookings)
  4. Commit and push to main, then set it up on the server: DEPLOY.md, "Adding a salon".`);
