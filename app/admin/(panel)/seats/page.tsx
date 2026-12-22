import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/admin/admin-shell";
import { SeatBoard } from "@/components/admin/seat-board";
import { requirePageUser } from "@/server/admin/auth";
import { getAdminScope } from "@/server/admin/locations";
import { getSeatBoard, getSeatsVersion, SEATS_ON } from "@/server/seats";

export const metadata: Metadata = { title: "Seats" };

/** The studio's chairs, tapped free or occupied, shown live on the website (owner and front desk). */
export default async function SeatsPage() {
  const user = await requirePageUser();
  if (!SEATS_ON) notFound();
  const scope = await getAdminScope(user);
  const studio = scope.current;
  const [board, version] = await Promise.all([getSeatBoard(studio.id), getSeatsVersion(studio.id)]);

  return (
    <>
      <PageHeader title="Seats" description={scope.several ? `${studio.name} · tap a seat to change it` : "Tap a seat to change it"} />
      <PageBody>
        <SeatBoard key={studio.id} locationId={studio.id} studioActive={studio.active} board={board} version={version} />
      </PageBody>
    </>
  );
}
