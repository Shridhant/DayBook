import { adminRoute, FRONT_DESK } from "@/server/admin/http";
import { assertBookingAccess } from "@/server/admin/locations";
import { checkoutSchema } from "@/server/admin/schemas";
import { closeBill } from "@/server/billing";

/**
 * POST /api/admin/bookings/:id/checkout — closes the visit's bill (front desk). Prices and totals
 * are recomputed on the server; the body only says which services, the discount, tip and payments.
 */
export const POST = adminRoute({ roles: FRONT_DESK, body: checkoutSchema }, async ({ body, params, user }) => {
  await assertBookingAccess(user, params.id);
  return closeBill({
    bookingId: params.id,
    items: body.items.map((i) => (i.kind === "custom" ? { kind: "custom", name: i.name, pricePaise: i.price } : i)),
    discount: body.discount && (body.discount.type === "amount" ? { type: "amount", paise: body.discount.amount } : body.discount),
    discountReason: body.discountReason,
    tipPaise: body.tip,
    tipStaffId: body.tipStaffId,
    payments: body.payments.map((p) => ({ method: p.method, amountPaise: p.amount })),
    user,
  });
});
