import type { Metadata } from "next";
import { PageBody, PageHeader } from "@/components/admin/admin-shell";
import { BillingSettingsSection } from "@/components/admin/billing-settings";
import { StudiosSection } from "@/components/admin/studios-settings";
import { AttendanceSettingsSection } from "@/components/attendance/attendance-settings";
import { SettingsForm } from "@/components/admin/settings-form";
import { requirePageUser } from "@/server/admin/auth";
import { OWNER_ONLY } from "@/server/admin/http";
import { getStudioTravelMin, listLocations } from "@/server/admin/locations";
import { getSettingsAdmin } from "@/server/admin/settings-admin";
import { financialYear } from "@/lib/billing";
import { istToday } from "@/lib/time";
import { ATTENDANCE_ON, getAttendanceSettings } from "@/server/attendance";
import { getBillingSettings } from "@/server/billing";
import { getMoneySettings } from "@/server/money";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  await requirePageUser(OWNER_ONLY);
  const [settings, billing, drawer, studios, travelMin, attendance] = await Promise.all([
    getSettingsAdmin(),
    getBillingSettings(),
    getMoneySettings(),
    listLocations(),
    getStudioTravelMin(),
    ATTENDANCE_ON ? getAttendanceSettings() : null,
  ]);
  return (
    <>
      <PageHeader title="Settings" description="How customers book, pay and are billed. Click a row to change it." />
      <PageBody>
        <SettingsForm settings={settings} />
        <div className="mx-auto max-w-3xl">
          <StudiosSection studios={studios} gstMode={billing.gstMode} travelMin={travelMin} />
          {attendance && <AttendanceSettingsSection settings={attendance} />}
          <BillingSettingsSection settings={billing} drawer={drawer} fy={financialYear(istToday())} several={studios.length > 1} />
        </div>
      </PageBody>
    </>
  );
}
