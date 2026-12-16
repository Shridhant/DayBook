-- migrate:up

-- Several studios per salon (AGENTS.md §7 "Locations"): one website, menu, customer list and admin;
-- each studio has its own address, hours, closed days, artists' shifts, bookings, bills and cash
-- drawer. A salon with one studio has one row here and sees nothing extra.
--
-- The release before this one can't close bills or count the drawer against this schema (its
-- "on conflict" targets are gone), so deploy straight after migrating and don't roll back past it.

create table locations (
  id uuid primary key default uuidv7(),
  -- What customers pick: the area, e.g. "Safdarjung".
  name text not null unique check (char_length(name) between 2 and 60),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  -- Blank contact details fall back to the salon's own in salons/<salon>/site.ts (lib/locations.ts).
  address text check (char_length(address) <= 300),
  phone text check (char_length(phone) <= 30),
  whatsapp text check (whatsapp ~ '^[0-9]{10,15}$'),
  maps_url text check (maps_url ~ '^https://' and char_length(maps_url) <= 500),
  -- Blank billing details fall back to the salon's settings. Registration is per state, so studios
  -- in different states have different GSTINs. Every studio numbers its own bills.
  gstin text check (gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  billing_address text check (char_length(billing_address) <= 300),
  invoice_prefix text unique check (invoice_prefix ~ '^[A-Z0-9]{1,5}$'),
  cash_float_paise integer check (cash_float_paise between 0 and 10000000),
  -- Off: closed for good or not open yet. Hidden from customers; its history stays.
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger locations_updated_at before update on locations for each row execute function set_updated_at();

-- Everything so far belongs to the salon's first studio.
insert into locations (name, slug) values ('Main studio', 'main-studio');

-- The salon's first studio: where rows go that don't name one (single-studio salons, seed data).
create function default_location_id() returns uuid
language sql stable as $$
  select id from locations order by sort_order, created_at, id limit 1
$$;

alter table opening_hours add column location_id uuid not null default default_location_id() references locations (id) on delete cascade;
alter table opening_hours drop constraint opening_hours_pkey;
alter table opening_hours add primary key (location_id, weekday);

-- null = every studio (e.g. Diwali).
alter table salon_closures add column location_id uuid references locations (id) on delete cascade;
alter table salon_closures drop constraint salon_closures_date_key;
create unique index salon_closures_all_key on salon_closures (date) where location_id is null;
create unique index salon_closures_location_key on salon_closures (date, location_id) where location_id is not null;

-- An artist can work at one studio some days and another on others.
alter table staff_shifts add column location_id uuid not null default default_location_id() references locations (id) on delete restrict;
create index staff_shifts_location_idx on staff_shifts (location_id, weekday);

-- A studio's own price for a service; no row = the menu price.
create table service_location_prices (
  service_id uuid not null references services (id) on delete cascade,
  location_id uuid not null references locations (id) on delete cascade,
  price_paise integer not null check (price_paise >= 0),
  primary key (service_id, location_id)
);

alter table bookings add column location_id uuid not null default default_location_id() references locations (id) on delete restrict;
create index bookings_location_time_idx on bookings (location_id, starts_at);

-- Copied from the booking, like everything else on a bill.
alter table bills add column location_id uuid not null default default_location_id() references locations (id) on delete restrict;
alter table bills drop constraint bills_fy_seq_key;
alter table bills add constraint bills_location_fy_seq_key unique (location_id, fy, seq);
create index bills_location_closed_at_idx on bills (location_id, closed_at);

alter table invoice_counters add column location_id uuid not null default default_location_id() references locations (id) on delete restrict;
alter table invoice_counters drop constraint invoice_counters_pkey;
alter table invoice_counters add primary key (location_id, fy);

alter table day_closes add column location_id uuid not null default default_location_id() references locations (id) on delete restrict;
alter table day_closes drop constraint day_closes_date_key;
alter table day_closes add constraint day_closes_location_date_key unique (location_id, date);

-- Front desk logins can be kept to one studio; null = every studio. Restrict, not set null:
-- removing a studio must never widen what someone can see.
alter table users add column location_id uuid references locations (id) on delete restrict;

-- migrate:down

-- Only for a salon that still has one studio: with several, the old keys below would clash.
alter table users drop column location_id;
alter table day_closes drop constraint day_closes_location_date_key;
alter table day_closes drop column location_id;
alter table day_closes add constraint day_closes_date_key unique (date);
alter table invoice_counters drop constraint invoice_counters_pkey;
alter table invoice_counters drop column location_id;
alter table invoice_counters add primary key (fy);
alter table bills drop constraint bills_location_fy_seq_key;
alter table bills drop column location_id;
alter table bills add constraint bills_fy_seq_key unique (fy, seq);
alter table bookings drop column location_id;
drop table service_location_prices;
alter table staff_shifts drop column location_id;
drop index salon_closures_location_key;
drop index salon_closures_all_key;
alter table salon_closures drop column location_id;
alter table salon_closures add constraint salon_closures_date_key unique (date);
alter table opening_hours drop constraint opening_hours_pkey;
alter table opening_hours drop column location_id;
alter table opening_hours add primary key (weekday);
drop function default_location_id();
drop table locations;
