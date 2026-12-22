-- migrate:up

-- Only adds things, so the release that's still live keeps working until the switch. The old
-- artist-based seat_statuses table (20261221120000) is no longer used; drop it in a later release.

-- Seats are the studio's real chairs and stations, in groups the front desk names ("Nails",
-- "Pedicure", "Hair"). Their status is set by hand; it never changes bookings or availability.
create table seat_groups (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references locations (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 40),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger seat_groups_updated_at before update on seat_groups for each row execute function set_updated_at();
create unique index seat_groups_name_key on seat_groups (location_id, lower(btrim(name)));

create table seats (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references seat_groups (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 40),
  -- free | occupied | break | out (not in use). Occupied and break lapse to free the next day
  -- (lib/seats.ts seatNow); out stays until someone changes it.
  status text not null default 'free' check (status in ('free', 'occupied', 'break', 'out')),
  -- When the front desk expects an occupied seat to be free again; shown to customers.
  free_at timestamptz,
  status_at timestamptz not null default now(),
  status_by uuid references users (id) on delete set null,
  show_on_website boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (free_at is null or status = 'occupied')
);
create trigger seats_updated_at before update on seats for each row execute function set_updated_at();
create unique index seats_name_key on seats (group_id, lower(btrim(name)));

-- The studio's live seats are shown on the website (home page and /live). Off until the front desk
-- turns it on, so a half-made board never shows.
alter table locations add column seats_public boolean not null default false;

-- migrate:down

alter table locations drop column seats_public;
drop table seats;
drop table seat_groups;
