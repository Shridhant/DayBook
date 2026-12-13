-- migrate:up

-- Billing at the counter (lib/billing.ts, server/billing.ts). The front desk checks a visit out:
-- a numbered bill (a GST tax invoice when the salon is registered) that records what was charged
-- and how it was paid. A closed bill never changes; a mistake is voided by the owner and billed
-- again, and the voided number stays in the series (GST invoice numbers must be consecutive).

alter table settings
  -- none: not registered (plain bill) · composition: bill of supply, no tax charged ·
  -- regular: tax invoice at 18%, split CGST + SGST (services are supplied at the salon).
  add column gst_mode text not null default 'regular' check (gst_mode in ('none', 'composition', 'regular')),
  add column gstin text check (gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  -- Legal name and address printed on bills; the salon's public name lives in lib/site.ts.
  add column legal_name text check (char_length(legal_name) <= 120),
  add column billing_address text check (char_length(billing_address) <= 300),
  -- Menu prices are what the customer pays (tax inside) unless this is off.
  add column prices_include_gst boolean not null default true,
  -- SAC 999722: beauty treatment services (manicure, pedicure…).
  add column sac_code text not null default '999722' check (sac_code ~ '^[0-9]{6}$'),
  -- Bill numbers: PREFIX/2627/0001 (≤ 16 characters, as GST requires).
  add column invoice_prefix text not null default 'INV' check (invoice_prefix ~ '^[A-Z0-9]{1,5}$'),
  add column front_desk_max_discount_percent smallint not null default 10
    check (front_desk_max_discount_percent between 0 and 100),
  -- Visits marked done before billing existed aren't flagged "to bill".
  add column billing_since date not null default (now() at time zone 'Asia/Kolkata')::date;

-- Next bill number per financial year (April–March), keyed by the year it starts in.
create table invoice_counters (
  fy smallint primary key check (fy between 2000 and 2999),
  last_number integer not null check (last_number > 0)
);

create table bills (
  id uuid primary key default uuidv7(),
  booking_id uuid not null references bookings (id) on delete restrict,
  customer_id uuid not null references customers (id) on delete restrict,
  number text not null unique,
  fy smallint not null,
  seq integer not null check (seq > 0),
  -- What the salon's settings were when the bill was made, so reprints never change.
  gst_mode text not null check (gst_mode in ('none', 'composition', 'regular')),
  gstin text,
  legal_name text,
  billing_address text,
  sac_code text not null,
  prices_include_gst boolean not null,
  gst_rate_percent smallint not null check (gst_rate_percent between 0 and 28),
  -- Money, all in paise (AGENTS.md §7). total = taxable + cgst + sgst + round_off.
  subtotal_paise integer not null check (subtotal_paise >= 0),
  discount_paise integer not null default 0 check (discount_paise >= 0 and discount_paise <= subtotal_paise),
  discount_reason text,
  taxable_paise integer not null check (taxable_paise >= 0),
  cgst_paise integer not null default 0 check (cgst_paise >= 0),
  sgst_paise integer not null default 0 check (sgst_paise >= 0),
  round_off_paise integer not null default 0 check (round_off_paise between -50 and 50),
  total_paise integer not null check (total_paise >= 0),
  -- Tips go to the artist and aren't part of the bill's value (no tax on them).
  tip_paise integer not null default 0 check (tip_paise >= 0),
  tip_staff_id uuid references staff (id) on delete restrict,
  status text not null default 'closed' check (status in ('closed', 'void')),
  closed_at timestamptz not null default now(),
  closed_by uuid references users (id) on delete set null,
  void_reason text,
  voided_at timestamptz,
  voided_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (fy, seq),
  check (total_paise = taxable_paise + cgst_paise + sgst_paise + round_off_paise),
  check ((tip_paise = 0) = (tip_staff_id is null)),
  check ((status = 'void') = (voided_at is not null))
);
-- One live bill per visit; voided ones stay alongside it.
create unique index bills_one_closed_per_booking on bills (booking_id) where status = 'closed';
create index bills_closed_at_idx on bills (closed_at);
create trigger bills_updated_at before update on bills for each row execute function set_updated_at();

create table bill_items (
  id uuid primary key default uuidv7(),
  bill_id uuid not null references bills (id) on delete cascade,
  position smallint not null,
  -- Null for a custom item, or a service deleted since.
  service_id uuid references services (id) on delete set null,
  staff_id uuid not null references staff (id) on delete restrict,
  name text not null,
  price_paise integer not null check (price_paise >= 0),
  -- This line's share of the bill discount, and its value after it (before rounding).
  discount_paise integer not null default 0 check (discount_paise >= 0),
  taxable_paise integer not null check (taxable_paise >= 0),
  tax_paise integer not null default 0 check (tax_paise >= 0),
  unique (bill_id, position)
);

create table bill_payments (
  id uuid primary key default uuidv7(),
  bill_id uuid not null references bills (id) on delete cascade,
  -- online: the booking amount already paid through Razorpay, net of refunds.
  method text not null check (method in ('online', 'cash', 'upi', 'card')),
  amount_paise integer not null check (amount_paise > 0),
  unique (bill_id, method)
);

-- migrate:down

drop table bill_payments;
drop table bill_items;
drop table bills;
drop table invoice_counters;
alter table settings
  drop column gst_mode,
  drop column gstin,
  drop column legal_name,
  drop column billing_address,
  drop column prices_include_gst,
  drop column sac_code,
  drop column invoice_prefix,
  drop column front_desk_max_discount_percent,
  drop column billing_since;
