-- migrate:up

-- Only adds things, so the release that's still live keeps working until the switch.

-- Where each studio is, to check that someone clocking in is there. Blank = not checked.
alter table locations
  add column latitude numeric(9, 6),
  add column longitude numeric(9, 6),
  add constraint locations_pin_check check (
    (latitude is null) = (longitude is null) and latitude between -90 and 90 and longitude between -180 and 180
  );

alter table settings
  -- How far from the pin still counts as "at the studio", in metres.
  add column attendance_radius_m integer not null default 150 check (attendance_radius_m between 50 and 2000),
  -- Minutes after the shift starts before someone counts as late.
  add column attendance_late_min integer not null default 10 check (attendance_late_min between 0 and 120),
  -- attendance_rota is complete up to and including this day.
  add column attendance_recorded_to date;

-- One stretch of work: clocked in, then out. An artist is their staff row (they may have no login);
-- the front desk is their login. A day can have several (two studios, a long break).
create table attendance (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid references staff (id) on delete cascade,
  user_id uuid references users (id) on delete cascade,
  -- The working day it belongs to, in India (lib/attendance.ts clockDay).
  date date not null,
  location_id uuid not null references locations (id) on delete restrict,
  in_at timestamptz not null,
  out_at timestamptz,
  -- self = their own tap, desk = the front desk marked them, owner = the owner set the time.
  in_via text not null check (in_via in ('self', 'desk', 'owner')),
  out_via text check (out_via in ('self', 'desk', 'owner')),
  in_by uuid references users (id) on delete set null,
  out_by uuid references users (id) on delete set null,
  -- What the location check said (own taps only). Coordinates are never stored, just how far away.
  in_place text check (in_place in ('near', 'away', 'unsure', 'off', 'unset')),
  out_place text check (out_place in ('near', 'away', 'unsure', 'off', 'unset')),
  in_distance_m integer check (in_distance_m >= 0),
  out_distance_m integer check (out_distance_m >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (num_nonnulls(staff_id, user_id) = 1),
  check (out_at >= in_at),
  check ((out_at is null) = (out_via is null))
);
create trigger attendance_updated_at before update on attendance for each row execute function set_updated_at();
-- Nobody is in twice, however fast they tap.
create unique index attendance_one_open on attendance (coalesce(staff_id, user_id), date) where out_at is null;
create index attendance_date_idx on attendance (date);

-- The hours each artist was meant to work, saved once the day is over. The usual week only says
-- what it is now, so without this a changed shift would rewrite who was late or absent last month.
create table attendance_rota (
  staff_id uuid not null references staff (id) on delete cascade,
  date date not null,
  starts_at time not null,
  ends_at time not null,
  primary key (staff_id, date)
);
create index attendance_rota_date_idx on attendance_rota (date);

-- migrate:down

drop table attendance_rota;
drop table attendance;
alter table settings drop column attendance_recorded_to, drop column attendance_late_min, drop column attendance_radius_m;
alter table locations drop constraint locations_pin_check, drop column longitude, drop column latitude;
