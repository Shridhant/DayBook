-- migrate:up

-- Only adds things, so the release that's still live keeps working until the switch.

-- Online booking paused at a studio (lib/pause.ts). `online_paused_until` is the last paused day;
-- blank while paused = until someone turns it back on. The front desk can still book.
alter table locations
  add column online_paused boolean not null default false,
  add column online_paused_until date,
  add constraint locations_pause_check check (online_paused or online_paused_until is null);

-- Artists customers can't pick online at a studio; the front desk still can. No row = bookable
-- online wherever they have hours. (`staff.active` off = no bookings at all: someone who has left.)
create table staff_online_off (
  staff_id uuid not null references staff (id) on delete cascade,
  location_id uuid not null references locations (id) on delete cascade,
  primary key (staff_id, location_id)
);

-- One date that differs from an artist's usual week: a row here replaces their weekly shifts that
-- day with its staff_day_shifts (none = not working).
create table staff_day_hours (
  staff_id uuid not null references staff (id) on delete cascade,
  date date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (staff_id, date)
);
create trigger staff_day_hours_updated_at before update on staff_day_hours for each row execute function set_updated_at();
create index staff_day_hours_date_idx on staff_day_hours (date);

create table staff_day_shifts (
  staff_id uuid not null,
  date date not null,
  location_id uuid not null references locations (id) on delete restrict,
  starts_at time not null,
  ends_at time not null check (ends_at > starts_at),
  primary key (staff_id, date, starts_at),
  foreign key (staff_id, date) references staff_day_hours (staff_id, date) on delete cascade
);
create index staff_day_shifts_date_idx on staff_day_shifts (date);

-- Who works where on a date: that date's own hours if it has them, else the usual week. Every
-- question about a date goes through this, never through staff_shifts directly.
create function staff_shifts_on(day date)
returns table (staff_id uuid, location_id uuid, starts_at time, ends_at time)
language sql stable as $$
  select sh.staff_id, sh.location_id, sh.starts_at, sh.ends_at
  from staff_shifts sh
  where sh.weekday = extract(dow from day)::int
    and not exists (select 1 from staff_day_hours h where h.staff_id = sh.staff_id and h.date = day)
  union all
  select d.staff_id, d.location_id, d.starts_at, d.ends_at
  from staff_day_shifts d
  where d.date = day
$$;

-- Whether an artist belongs to a studio: in their usual week, or on a day still to come.
create function staff_works_at(artist uuid, studio uuid) returns boolean
language sql stable as $$
  select exists (select 1 from staff_shifts sh where sh.staff_id = artist and sh.location_id = studio)
      or exists (select 1 from staff_day_shifts d where d.staff_id = artist and d.location_id = studio
                 and d.date >= (now() at time zone 'Asia/Kolkata')::date)
$$;

-- Minutes kept free between an artist's bookings at two different studios. 0 = off.
alter table settings add column studio_travel_min integer not null default 30 check (studio_travel_min between 0 and 180);

-- migrate:down

alter table settings drop column studio_travel_min;
drop function staff_works_at(uuid, uuid);
drop function staff_shifts_on(date);
drop table staff_day_shifts;
drop table staff_day_hours;
drop table staff_online_off;
alter table locations drop constraint locations_pause_check, drop column online_paused_until, drop column online_paused;
