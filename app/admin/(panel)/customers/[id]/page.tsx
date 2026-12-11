import { CalendarCheck, CalendarClock, IndianRupee, MessageCircle, Phone, StickyNote, UserRound, UserX } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { PageBody, PageHeader } from "@/components/admin/admin-shell";
import { BookingsTable } from "@/components/admin/bookings-table";
import { CustomerNotes } from "@/components/admin/customer-notes";
import { Button } from "@/components/ui/button";
import { Section, Stat } from "@/components/ui/card";
import { formatINR } from "@/lib/money";
import { formatIndianMobile, toE164 } from "@/lib/phone";
import { formatDate, formatTime, istToday, type DateKey } from "@/lib/time";
import { requirePageUser } from "@/server/admin/auth";
import { CUSTOMER_NOTES_MAX, getCustomerProfile } from "@/server/admin/customers";
import { getCatalog } from "@/server/catalog";

export const metadata: Metadata = { title: "Customer" };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export default async function CustomerPage({ params }: PageProps<"/admin/customers/[id]">) {
  await requirePageUser();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const [customer, catalog] = await Promise.all([getCustomerProfile(id), getCatalog()]);
  if (!customer) notFound();

  const now = new Date();
  const today = istToday(now);
  const dateLabel = (date: DateKey) => formatDate(date, { year: date.slice(0, 4) !== today.slice(0, 4) });
  const { stats } = customer;
  const artists = catalog.staff.map(({ id, name, serviceIds }) => ({ id, name, serviceIds }));
  const upcoming = customer.bookings
    .filter((b) => (b.status === "confirmed" || b.status === "pending") && new Date(b.startsAt) > now)
    .reverse(); // loaded latest first; soonest first reads better here
  const upcomingIds = new Set(upcoming.map((b) => b.id));
  const history = customer.bookings.filter((b) => !upcomingIds.has(b.id));
  const booked = stats.visits + stats.noShows;
  const phoneE164 = toE164(customer.phone);

  return (
    <>
      <PageHeader
        title={customer.name}
        description={`${formatIndianMobile(customer.phone)} · customer since ${dateLabel(customer.since)}`}
        actions={
          <>
            {phoneE164 && (
              <>
                <Button asChild>
                  <a href={`tel:${phoneE164}`}>
                    <Phone /> Call
                  </a>
                </Button>
                <Button asChild>
                  <a href={`https://wa.me/${phoneE164.slice(1)}`} target="_blank" rel="noopener noreferrer">
                    <MessageCircle /> WhatsApp
                  </a>
                </Button>
              </>
            )}
            <Button asChild variant="primary">
              <Link href={`/admin/bookings/new?customer=${customer.id}`}>Book again</Link>
            </Button>
          </>
        }
      />
      <PageBody>
        <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat
            icon={CalendarCheck}
            label="Visits"
            value={stats.visits}
            hint={stats.lastVisit ? `Last on ${dateLabel(stats.lastVisit)}` : "No visits marked done yet"}
          />
          <Stat icon={IndianRupee} label="Spent" value={formatINR(stats.spentPaise)} hint="Service value of visits marked done" />
          <Stat
            icon={UserX}
            label="No-shows"
            value={stats.noShows}
            hint={stats.noShows ? `Of ${plural(booked, "booked visit")}` : stats.cancelled ? plural(stats.cancelled, "cancellation") : "Always turned up"}
          />
          <Stat
            icon={CalendarClock}
            label="Next booking"
            value={stats.next ? <span className="text-lg">{dateLabel(stats.next.date)}</span> : "None"}
            hint={stats.next ? `${formatTime(stats.next.startMin)} with ${stats.next.staffName}` : "Nothing coming up"}
          />
        </div>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <div className="min-w-0">
            <Section icon={StickyNote} title="Notes">
              <CustomerNotes customerId={customer.id} initial={customer.notes ?? ""} maxLength={CUSTOMER_NOTES_MAX} />
            </Section>
            <Section icon={UserRound} title="Usually">
              <dl className="space-y-3 text-[13px]">
                <div>
                  <dt className="text-muted">Favourite artist</dt>
                  <dd className="font-medium">
                    {stats.favouriteArtist ? `${stats.favouriteArtist.name} · ${plural(stats.favouriteArtist.visits, "visit")}` : "Not yet known"}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted">Usual services</dt>
                  <dd className="font-medium">
                    {stats.usualServices.length ? stats.usualServices.map((s) => `${s.name} ×${s.count}`).join(", ") : "Not yet known"}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted">First visit</dt>
                  <dd className="font-medium">{stats.firstVisit ? dateLabel(stats.firstVisit) : "Not yet"}</dd>
                </div>
                {customer.email && (
                  <div>
                    <dt className="text-muted">Email</dt>
                    <dd className="truncate font-medium">{customer.email}</dd>
                  </div>
                )}
              </dl>
            </Section>
          </div>

          <div className="min-w-0 space-y-5">
            {upcoming.length > 0 && (
              <section>
                <h2 className="mb-2 text-[13px] font-semibold">Coming up</h2>
                <BookingsTable rows={upcoming} artists={artists} hideCustomer />
              </section>
            )}
            <section>
              <h2 className="mb-2 text-[13px] font-semibold">History</h2>
              {history.length ? (
                <BookingsTable rows={history} artists={artists} hideCustomer />
              ) : (
                <p className="card p-4 text-[13px] text-muted">No past bookings yet.</p>
              )}
            </section>
          </div>
        </div>
      </PageBody>
    </>
  );
}
