import type { Metadata } from "next";
import { PageBody, PageHeader } from "@/components/admin/admin-shell";
import { LeaveRequests } from "@/components/admin/leave-requests";
import { StaffList } from "@/components/admin/staff-list";
import { requirePageUser } from "@/server/admin/auth";
import { getAdminScope, getStudioHours } from "@/server/admin/locations";
import { listLeaveRequests, listStaffAdmin } from "@/server/admin/staff-admin";

export const metadata: Metadata = { title: "Artists" };

export default async function StaffPage({ searchParams }: PageProps<"/admin/staff">) {
  const user = await requirePageUser();
  const all = (await searchParams).studio === "all";
  const [staff, requests] = await Promise.all([listStaffAdmin(user.locationId), listLeaveRequests(user.locationId)]);
  const { current, options, several } = await getAdminScope(user);
  // Follows the studio in the sidebar, unless "All studios" is picked.
  const at = several && !all ? { studio: current, hours: await getStudioHours(current.id) } : null;
  const shown = at ? staff.filter((s) => s.locationIds.includes(current.id)) : staff;
  return (
    <>
      <PageHeader title="Artists" description={[at && current.name, `${shown.filter((s) => s.active).length} active`].filter(Boolean).join(" · ")} />
      <PageBody>
        {requests.length > 0 && <LeaveRequests requests={requests} />}
        <StaffList staff={staff} canEdit={user.role === "owner"} studios={several ? options : []} at={at} />
      </PageBody>
    </>
  );
}
