import {
  CalendarCheck,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  History,
  IndianRupee,
  Mail,
  MessageCircle,
  Phone,
  StickyNote,
  UserRound,
  UserX,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { PageBody, PageHeader } from "@/components/admin/admin-shell";
import { BookingCards } from "@/components/admin/bookings-table";
import { CustomerNotes } from "@/components/admin/customer-notes";
import { Alert } from "@/components/ui/alert";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Section, Stat, StatEm, StatMoney } from "@/components/ui/card";
import { formatINR } from "@/lib/money";
import { formatIndianMobile, toE164 } from "@/lib/phone";
import { formatDate, formatMonthShort, formatTime, formatWeekdayShort, istToday, type DateKey } from "@/lib/time";
import { requirePageUser } from "@/server/admin/auth";
import { CUSTOMER_NOTES_MAX, getCustomerProfile } from "@/server/admin/customers";
import { getAdminScope } from "@/server/admin/locations";
import { getCatalog } from "@/server/catalog";

export const metadata: Metadata = { title: "Customer" };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export default async function CustomerPage({ params }: PageProps<"/admin/customers/[id]">) {
  const user = await requirePageUser();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const [customer, catalog, scope] = await Promise.all([getCustomerProfile(id), getCatalog(), getAdminScope(user)]);
  if (!customer) notFound();

  const today = istToday();
  const thisYear = today.slice(0, 4);
  const dateLabel = (date: DateKey) => formatDate(date, { year: !date.startsWith(thisYear) });
  const { stats } = customer;
  const nextStudio = customer.upcoming.find((b) => b.id === stats.next?.id)?.location;
  const artists = catalog.staff.map(({ id, name, serviceIds, locationIds }) => ({ id, name, serviceIds, locationIds }));
  const booked = stats.visits + stats.noShows;
  const pastCount = customer.totalBookings - customer.upcoming.length;
  const phoneE164 = toE164(customer.phone);
  const historyHref = `/admin/customers/${customer.id}/history`;

  return (
    <>
      <PageHeader title="Customer" description={customer.name} />
      <PageBody>
        <div className="mx-auto max-w-6xl">
          <Link href="/admin/customers" className="inline-flex items-center gap-1 text-xs text-muted hover:text-ink">
            <ChevronLeft className="size-3.5" aria-hidden />
            Customers
          </Link>

          <section className="card mt-3 p-5">
            <div className="flex flex-col gap-5 md:flex-row md:items-center">
              <div className="flex min-w-0 flex-1 items-center gap-4">
                <Avatar name={customer.name} size="lg" className="ring-4 ring-hover" />
                <div className="min-w-0">
                  <h2 className="truncate text-xl font-semibold tracking-tight">{customer.name}</h2>
                  <dl className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
                    <div className="flex items-center gap-1.5">
                      <dt>
                        <Phone className="size-3.5 text-muted" aria-label="Phone" />
                      </dt>
                      <dd className="font-medium tabular-nums">{formatIndianMobile(customer.phone)}</dd>
                    </div>
                    {customer.email && (
                      <div className="flex min-w-0 items-center gap-1.5">
                        <dt>
                          <Mail className="size-3.5 text-muted" aria-label="Email" />
                        </dt>
                        <dd className="truncate font-medium">{customer.email}</dd>
                      </div>
                    )}
                    <div className="flex gap-1.5">
                      <dt className="text-muted">Customer since</dt>
                      <dd className="font-medium">{dateLabel(customer.since)}</dd>
                    </div>
                  </dl>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 md:justify-end">
                {phoneE164 && (
                  <>
                    <Button asChild size="md">
                      <a href={`tel:${phoneE164}`}>
                        <Phone /> Call
                      </a>
                    </Button>
                    <Button asChild size="md">
                      <a href={`https://wa.me/${phoneE164.slice(1)}`} target="_blank" rel="noopener noreferrer">
                        <MessageCircle /> WhatsApp
                      </a>
                    </Button>
                  </>
                )}
                <Button asChild size="md" variant="primary">
                  <Link href={`/admin/bookings/new?customer=${customer.id}`}>Book again</Link>
                </Button>
              </div>
            </div>
          </section>

          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat
              icon={CalendarCheck}
              label="Visits"
              description="Marked done"
              value={stats.visits}
              unit={stats.visits === 1 ? "visit" : "visits"}
              footer={
                stats.lastVisit ? (
                  <>
                    Last on <StatEm>{dateLabel(stats.lastVisit)}</StatEm>
                  </>
                ) : (
                  "No visits marked done yet"
                )
              }
            />
            <Stat
              icon={IndianRupee}
              tone="green"
              label="Spent"
              description="Service value"
              value={<StatMoney paise={stats.spentPaise} />}
              unit="in total"
              footer={
                stats.visits ? (
                  <>
                    About <StatEm>{formatINR(Math.round(stats.spentPaise / stats.visits))}</StatEm> a visit
                  </>
                ) : (
                  "Service value of visits marked done"
                )
              }
            />
            <Stat
              icon={UserX}
              tone="orange"
              label="No-shows"
              description="Booked and didn't come"
              value={stats.noShows}
              unit={stats.noShows === 1 ? "no-show" : "no-shows"}
              footer={
                stats.noShows ? (
                  <>
                    Of <StatEm>{plural(booked, "booked visit")}</StatEm>
                  </>
                ) : stats.cancelled ? (
                  plural(stats.cancelled, "cancellation")
                ) : booked ? (
                  "Always turned up"
                ) : (
                  "Nothing to go on yet"
                )
              }
            />
            {stats.next ? (
              <Stat
                icon={CalendarClock}
                tone="blue"
                label="Next booking"
                description="Coming up"
                value={stats.next.date === today ? "Today" : `${Number(stats.next.date.slice(8))} ${formatMonthShort(stats.next.date)}`}
                unit={`${stats.next.date === today ? "" : `${formatWeekdayShort(stats.next.date)} `}at ${formatTime(stats.next.startMin)}`}
                footer={
                  <>
                    With <StatEm>{stats.next.staffName}</StatEm>
                    {scope.several && nextStudio && ` at ${nextStudio.name}`}
                  </>
                }
                // Another studio's calendar isn't theirs to open; the booking is in the list below.
                href={scope.options.some((l) => l.id === nextStudio?.id) ? `/admin/today?date=${stats.next.date}&booking=${stats.next.id}` : undefined}
              />
            ) : (
              <Stat icon={CalendarClock} tone="blue" label="Next booking" description="Coming up" value="None" unit="nothing booked" footer="Nothing coming up" />
            )}
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
            <div className="min-w-0 space-y-4">
              {customer.refundDue.length > 0 && (
                <Alert size="app" tone="warning" title={`Refund due on ${plural(customer.refundDue.length, "booking")}`}>
                  <p>Money was paid online and is owed back. Open the booking to refund it.</p>
                  <BookingCards rows={customer.refundDue} artists={artists} thisYear={thisYear} className="mt-2 -mb-1 text-ink" />
                </Alert>
              )}

              <Section
                icon={CalendarClock}
                title="Coming up"
                description={customer.upcoming.length ? plural(customer.upcoming.length, "booking") : undefined}
                className="mb-0"
              >
                {customer.upcoming.length ? (
                  <BookingCards rows={customer.upcoming} artists={artists} thisYear={thisYear} />
                ) : (
                  <p className="text-[13px] text-muted">Nothing booked.</p>
                )}
              </Section>

              <Section
                icon={History}
                title="History"
                description={pastCount > customer.recent.length ? `Latest ${customer.recent.length} of ${pastCount}` : undefined}
                actions={
                  customer.totalBookings > 0 && (
                    <Button asChild size="sm" variant="ghost" className="-mr-1.5">
                      <Link href={historyHref}>
                        All {plural(customer.totalBookings, "booking")} <ChevronRight />
                      </Link>
                    </Button>
                  )
                }
                className="mb-0"
              >
                {customer.recent.length ? (
                  <BookingCards rows={customer.recent} artists={artists} thisYear={thisYear} />
                ) : (
                  <p className="text-[13px] text-muted">No past bookings yet.</p>
                )}
              </Section>
            </div>

            <div className="min-w-0 space-y-4">
              <Section icon={StickyNote} title="Notes" className="mb-0">
                <CustomerNotes customerId={customer.id} initial={customer.notes ?? ""} maxLength={CUSTOMER_NOTES_MAX} />
              </Section>
              <Section icon={UserRound} title="Usually" className="mb-0">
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
                </dl>
              </Section>
            </div>
          </div>
        </div>
      </PageBody>
    </>
  );
}
