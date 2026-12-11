import { z } from "zod";
import { CUSTOMER_NOTES_MAX, updateCustomerNotes } from "@/server/admin/customers";
import { adminRoute, FRONT_DESK } from "@/server/admin/http";

/** PATCH /api/admin/customers/[id] { notes } — the studio's notes about a customer. */

const bodySchema = z.object({
  notes: z.string().max(CUSTOMER_NOTES_MAX, `Notes can be up to ${CUSTOMER_NOTES_MAX} characters.`),
});

export const PATCH = adminRoute({ roles: FRONT_DESK, body: bodySchema }, ({ body, params }) => updateCustomerNotes(params.id, body.notes));
