import type { Metadata } from "next";
import { PageBody, PageHeader } from "@/components/admin/admin-shell";
import { BillingSettingsSection } from "@/components/admin/billing-settings";
import { SettingsForm } from "@/components/admin/settings-form";
import { requirePageUser } from "@/server/admin/auth";
import { OWNER_ONLY } from "@/server/admin/http";
import { getSettingsAdmin } from "@/server/admin/settings-admin";
import { financialYear } from "@/lib/billing";
import { istToday } from "@/lib/time";
import { getBillingSettings } from "@/server/billing";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  await requirePageUser(OWNER_ONLY);
  const [settings, billing] = await Promise.all([getSettingsAdmin(), getBillingSettings()]);
  return (
    <>
      <PageHeader title="Settings" description="How customers book, pay and are billed. Click a row to change it." />
      <PageBody>
        <SettingsForm settings={settings} />
        <div className="mx-auto max-w-3xl">
          <BillingSettingsSection settings={billing} fy={financialYear(istToday())} />
        </div>
      </PageBody>
    </>
  );
}
