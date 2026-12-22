import "server-only";
import { z } from "zod";
import { STAFF_ROLES } from "@/lib/auth-schema";
import { isInIndia, PERSON_KINDS } from "@/lib/attendance";
import { COUNTER_METHODS, GST_MODES, GSTIN_PATTERN } from "@/lib/billing";
import { STAFF_ACTIONS } from "@/lib/booking-status";
import { TIPS_PAYOUTS } from "@/lib/drawer";
import { MAX_FREE_IN_MIN, MAX_GROUP_SEATS, SEAT_NAME_MAX, SEAT_STATUSES } from "@/lib/seats";
import { isDateKey, timeToMinutes } from "@/lib/time";
import { rupeesSchema } from "./http";

/** Request bodies for admin routes (AGENTS.md §9: zod at every trust boundary). */

const text = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) => text(max).nullish().transform((v) => v || null);
const uploadPath = (kind: string) =>
  z.string().regex(new RegExp(`^/uploads/${kind}/[0-9a-f-]{36}\\.webp$`), "Upload the image first.");
/** A new upload of `kind`, or an image bundled in public/ (/site/…, /placeholders/…) kept as it is. */
const imageRef = (kind: string) =>
  z
    .union([uploadPath(kind), z.string().regex(/^\/(placeholders|site)\/[a-z0-9-]+\.(svg|webp|jpe?g|png)$/, "Upload the image first.")])
    .nullish()
    .transform((v) => v ?? null);
const time = z.string().regex(/^\d{2}:\d{2}$/, "Use HH:MM");
const dateKey = z.string().refine(isDateKey, "Enter a valid date");

export const moveSchema = z.object({ direction: z.enum(["up", "down"]) });

export const staffCreateSchema = z.object({
  name: text(60).min(2, "Enter a name"),
  specialties: optionalText(120),
  bio: optionalText(600),
});
export const staffUpdateSchema = z.object({
  name: text(60).min(2, "Enter a name").optional(),
  specialties: optionalText(120).optional(),
  bio: optionalText(600).optional(),
  photoPath: uploadPath("staff").nullable().optional(),
  active: z.boolean().optional(),
  showOnWebsite: z.boolean().optional(),
});
export const skillsSchema = z.object({ serviceIds: z.array(z.uuid()).max(200) });
export const shiftsSchema = z.object({
  shifts: z.array(z.object({ weekday: z.number().int().min(0).max(6), start: time, end: time, locationId: z.uuid("Choose a studio") })).max(21),
  force: z.boolean().default(false),
});
/** One date's own hours; `shifts` null = back to the usual week. */
export const dayHoursSchema = z.object({
  date: dateKey,
  shifts: z.array(z.object({ start: time, end: time, locationId: z.uuid("Choose a studio") })).max(6).nullable(),
  force: z.boolean().default(false),
});
export const staffOnlineSchema = z.object({ locationId: z.uuid("Choose a studio"), online: z.boolean() });
export const leaveSchema = z.object({
  startDate: dateKey,
  endDate: dateKey,
  startTime: time.optional(),
  endTime: time.optional(),
  reason: optionalText(200),
  force: z.boolean().default(false),
});
export const leaveDecisionSchema = z.object({
  approve: z.boolean(),
  note: optionalText(200),
  force: z.boolean().default(false),
});

/* Staff portal (technicians) */
export const staffLeaveRequestSchema = leaveSchema.omit({ force: true });
export const staffActionSchema = z.object({ action: z.enum(STAFF_ACTIONS) });

const optionalRupees = z.union([z.literal(""), z.null(), rupeesSchema]).transform((v) => (v === "" || v === null ? null : v));
export const serviceSchema = z.object({
  categoryId: z.uuid("Choose a category"),
  name: text(80).min(2, "Enter a name"),
  description: optionalText(300),
  price: rupeesSchema,
  priceIsFrom: z.boolean(),
  durationMin: z.number().int().min(5, "At least 5 minutes").max(600).multipleOf(5, "Use 5-minute steps"),
  bookingAmountOverride: optionalRupees,
  active: z.boolean(),
  staffIds: z.array(z.uuid()).max(100),
  imagePath: imageRef("services"),
  locationPrices: z
    .array(z.object({ locationId: z.uuid(), price: rupeesSchema }))
    .max(50)
    .refine((list) => new Set(list.map((p) => p.locationId)).size === list.length, "Give each studio one price")
    .default([]),
});
export const categorySchema = z.object({ name: text(40).min(2, "Enter a name") });
export const categoryUpdateSchema = z.object({
  name: text(40).min(2, "Enter a name").optional(),
  // Category photos are uploaded as kind "services" (owner-only, like the rest of the menu).
  imagePath: imageRef("services").optional(),
});

export const settingsSchema = z.object({
  bookingAmountType: z.enum(["fixed", "percent"]),
  bookingAmountFixed: rupeesSchema,
  bookingAmountPercent: z.number().int().min(0).max(100),
  cancelWindowHours: z.number().int().min(0).max(168),
  slotIntervalMin: z.union([z.literal(5), z.literal(10), z.literal(15), z.literal(20), z.literal(30), z.literal(60)]),
  bookingWindowDays: z.number().int().min(1).max(180),
  leadTimeMin: z.number().int().min(0).max(1440),
  holdMinutes: z.number().int().min(5).max(60),
  showCustomerPhoneToStaff: z.boolean(),
});
export const hoursSchema = z.object({
  locationId: z.uuid("Choose a studio"),
  hours: z
    .array(z.object({ weekday: z.number().int().min(0).max(6), open: z.boolean(), opensAt: time, closesAt: time }))
    .length(7)
    .refine((days) => new Set(days.map((d) => d.weekday)).size === 7, "Give each weekday once"),
});

/** `locationId` null closes every studio. */
export const closureSchema = z.object({ locationId: z.uuid().nullable(), date: dateKey, reason: optionalText(120), force: z.boolean().default(false) });

const portfolioImage = z.object({ path: uploadPath("portfolio"), width: z.number().int().positive(), height: z.number().int().positive() });
export const portfolioSchema = z.object({
  /** On edit: a newly uploaded photo replacing the current one (e.g. a sample picture). */
  image: portfolioImage.optional(),
  alt: text(160).min(3, "Describe the photo for screen readers and Google"),
  caption: optionalText(80),
  categoryId: z.uuid().nullish().transform((v) => v ?? null),
  featured: z.boolean(),
  active: z.boolean(),
});
export const portfolioCreateSchema = portfolioSchema.extend({ image: portfolioImage });

export const instagramSchema = z.object({
  url: text(300).min(1, "Paste the post or reel link"),
  caption: optionalText(120),
  placement: z.enum(["hero", "portfolio", "reviews"]),
  thumbnailPath: uploadPath("instagram").nullish().transform((v) => v ?? null),
  videoPath: z
    .string()
    .regex(/^\/uploads\/instagram\/[0-9a-f-]{36}\.(mp4|webm)$/, "Upload the video first.")
    .nullish()
    .transform((v) => v ?? null),
  active: z.boolean(),
});

export const testimonialSchema = z.object({
  name: text(60).min(2, "Enter a name"),
  quote: text(500).min(5, "Enter the review"),
  rating: z.number().int().min(1).max(5),
  serviceLabel: optionalText(60),
  visible: z.boolean(),
});

const password = z.string().min(10, "At least 10 characters").max(128);
export const teamCreateSchema = z.object({
  name: text(60).min(2, "Enter a name"),
  email: z.email("Enter a valid email").max(254),
  role: z.enum(STAFF_ROLES),
  password,
  staffId: z.uuid().nullish(),
  locationId: z.uuid().nullish(),
});
export const teamUpdateSchema = z.object({
  name: text(60).min(2).optional(),
  role: z.enum(STAFF_ROLES).optional(),
  active: z.boolean().optional(),
  staffId: z.uuid().nullable().optional(),
  locationId: z.uuid().nullable().optional(),
});
export const passwordSchema = z.object({ password });

/* ---------- Billing (server/billing.ts) ---------- */

export const checkoutSchema = z.object({
  items: z
    .array(
      z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("booked"), position: z.number().int().min(0).max(100) }),
        z.object({ kind: z.literal("service"), serviceId: z.uuid() }),
        z.object({ kind: z.literal("custom"), name: text(60).min(2, "Name the item"), price: rupeesSchema }),
      ]),
    )
    .min(1, "Add at least one service")
    .max(30),
  discount: z
    .discriminatedUnion("type", [
      z.object({ type: z.literal("amount"), amount: rupeesSchema }),
      z.object({ type: z.literal("percent"), percent: z.number().int("Use a whole percentage").min(0).max(100) }),
    ])
    .nullable(),
  discountReason: optionalText(120),
  tip: rupeesSchema,
  tipStaffId: z.uuid().nullable(),
  payments: z.array(z.object({ method: z.enum(COUNTER_METHODS), amount: rupeesSchema })).max(COUNTER_METHODS.length),
});

export const voidBillSchema = z.object({ reason: text(200).min(3, "Say why the bill is void") });

const gstin = z
  .string()
  .trim()
  .toUpperCase()
  .nullish()
  .transform((v) => v || null)
  .refine((v) => v === null || GSTIN_PATTERN.test(v), "That doesn't look like a GSTIN (15 characters, e.g. 07AAACB1234C1Z5)");

/** A studio (owner). Blank details fall back to the salon's (lib/locations.ts, getStudioBilling). */
export const locationSchema = z.object({
  name: text(60).min(2, "Enter the area, e.g. Safdarjung"),
  address: optionalText(300),
  phone: optionalText(30),
  whatsapp: z
    .string()
    .nullish()
    .transform((v) => v?.replace(/[\s()+-]/g, "") || null)
    .refine((v) => v === null || /^[0-9]{10,15}$/.test(v), "Enter the number with country code, e.g. 919876543210")
    .transform((v) => (v?.length === 10 ? `91${v}` : v)),
  mapsUrl: optionalText(500).refine((v) => v === null || /^https:\/\/\S+$/.test(v), "Paste the full Google Maps link, starting with https://"),
  gstin,
  billingAddress: optionalText(300),
  invoicePrefix: z
    .string()
    .trim()
    .toUpperCase()
    .nullish()
    .transform((v) => v || null)
    .refine((v) => v === null || /^[A-Z0-9]{1,5}$/.test(v), "1–5 letters or digits"),
  cashFloat: z.union([z.literal(""), z.null(), rupeesSchema.refine((p) => p <= 10_000_000, "That's more than ₹1,00,000")]).transform((v) => (v === "" ? null : v)),
});
export const locationActiveSchema = z.object({ active: z.boolean() });
/** `locationId` null = every studio. */
export const pauseSchema = z.object({
  locationId: z.uuid().nullable(),
  pause: z.discriminatedUnion("mode", [
    z.object({ mode: z.enum(["today", "open", "off"]) }),
    z.object({ mode: z.literal("until"), date: dateKey }),
  ]),
});
export const travelSchema = z.object({ minutes: z.number().int().min(0).max(180).multipleOf(5, "Use 5-minute steps") });

/* ---------- Attendance ---------- */

const person = z.object({ kind: z.enum(PERSON_KINDS), id: z.uuid() });
const clockAction = z.enum(["in", "out"]);
const clockTime = z.string().regex(/^(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)$/, "Use HH:MM").transform(timeToMinutes);
const stretch = { in: clockTime, out: clockTime.nullable() };
export const clockSchema = z.object({
  action: clockAction,
  /** null: the phone gave no location, or nothing to compare it with. */
  fix: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracy: z.number().min(0).max(1e7) }).nullable(),
});
export const clockForSchema = z.object({ person, action: clockAction, locationId: z.uuid("Choose a studio") });
export const stretchAddSchema = z.object({ person, date: dateKey, locationId: z.uuid("Choose a studio"), ...stretch });
export const stretchEditSchema = z.object(stretch);
export const attendanceSettingsSchema = z.object({ radiusM: z.number().int().min(50).max(2000), lateMin: z.number().int().min(0).max(120) });
export const studioPinSchema = z.object({
  pin: z.object({ lat: z.number(), lng: z.number() }).refine(isInIndia, "That isn't in India. Check the two numbers aren't swapped.").nullable(),
});

export const billingSettingsSchema = z.object({
  gstMode: z.enum(GST_MODES),
  gstin,
  legalName: optionalText(120),
  billingAddress: optionalText(300),
  pricesIncludeGst: z.boolean(),
  sacCode: z.string().regex(/^[0-9]{6}$/, "SAC codes are 6 digits"),
  invoicePrefix: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{1,5}$/, "1–5 letters or digits"),
  frontDeskMaxDiscountPercent: z.number().int().min(0).max(100),
});

export const drawerSettingsSchema = z.object({
  tipsPayout: z.enum(TIPS_PAYOUTS),
  cashFloat: rupeesSchema.refine((p) => p <= 10_000_000, "That's more than ₹1,00,000"),
});

export const closeDaySchema = z.object({
  locationId: z.uuid("Choose a studio"),
  date: dateKey,
  counted: rupeesSchema,
  note: optionalText(500),
});

/** `amount` is the owed figure the owner saw, in paise (not typed by them). */
export const payTipsSchema = z.object({ staffId: z.uuid(), amountPaise: z.number().int().positive() });

/* ---------- Seats ---------- */

const seatName = z.string().trim().min(1, "Enter a name").max(SEAT_NAME_MAX, `Keep it to ${SEAT_NAME_MAX} characters`);
const seatCount = z
  .number("Enter how many seats")
  .int("Enter a whole number")
  .min(1, "Add at least one seat")
  .max(MAX_GROUP_SEATS, `A group can have up to ${MAX_GROUP_SEATS} seats`);

export const seatGroupCreateSchema = z.object({ locationId: z.uuid("Choose a studio"), name: seatName, count: seatCount });
export const seatGroupRenameSchema = z.object({ name: seatName });
export const seatAddSchema = z.object({ count: seatCount });

export const seatUpdateSchema = z
  .object({ name: seatName.optional(), showOnWebsite: z.boolean().optional() })
  .refine((v) => v.name !== undefined || v.showOnWebsite !== undefined, "Nothing to change");

/** `freeInMin` only counts with occupied: roughly when the seat will be free again (null = not sure). */
export const seatStatusSchema = z.object({
  status: z.enum(SEAT_STATUSES),
  freeInMin: z.number().int().min(5).max(MAX_FREE_IN_MIN).nullable().default(null),
});

export const seatsPublicSchema = z.object({ locationId: z.uuid("Choose a studio"), isPublic: z.boolean() });
