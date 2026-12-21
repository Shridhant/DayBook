-- migrate:up

-- Only adds a table, so the release that's still live keeps working until the switch.

-- A seat is one artist working at a studio on a day. Its state normally follows the bookings; the
-- front desk can set it by hand (someone sat down without a booking, a break, not taking clients).
-- One row per artist, studio and day, so yesterday's status never carries over. No row = automatic.
-- It is only shown on the Seats page: it never changes bookings or availability.
create table seat_statuses (
  staff_id uuid not null references staff (id) on delete cascade,
  location_id uuid not null references locations (id) on delete cascade,
  date date not null,
  status text not null check (status in ('occupied', 'free', 'break', 'closed')),
  set_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (staff_id, location_id, date)
);
create trigger seat_statuses_updated_at before update on seat_statuses for each row execute function set_updated_at();
create index seat_statuses_day_idx on seat_statuses (location_id, date);

-- migrate:down

drop table seat_statuses;
