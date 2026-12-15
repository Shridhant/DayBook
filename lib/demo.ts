import { site } from "./site";

/**
 * Demo mode (`features.demoMode` in the salon's file): for the sales demo only. Shows a slim "demo"
 * strip on every page and test-payment hints at checkout. Never turn it on for a real salon.
 */
export const DEMO_MODE = site.features.demoMode;

/**
 * Sample bookings from `npm run db:demo` carry made-up Razorpay ids (`pay_demo…`) that Razorpay
 * has never seen. In demo mode their refunds are completed inside the app instead, so the whole
 * refund flow can be shown. Real payments always go to Razorpay.
 */
export function isSamplePayment(rzpPaymentId: string): boolean {
  return DEMO_MODE && rzpPaymentId.startsWith("pay_demo");
}
