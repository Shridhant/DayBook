-- migrate:up

-- Money at the counter (server/money.ts): closing the cash drawer each day, and tips.

alter table settings
  -- daily: artists take that day's tips from the drawer at closing, so expected cash drops by them ·
  -- later: tips stay in the drawer and Daybook adds up what each artist is owed until it's paid.
  add column tips_payout text not null default 'daily' check (tips_payout in ('daily', 'later')),
  -- Change kept in the drawer at the start of each day.
  add column cash_float_paise integer not null default 0 check (cash_float_paise between 0 and 10000000);

-- One count of the cash drawer per IST day. Figures are what they were at closing, so a bill voided
-- later doesn't change a day that was already counted. Closing again replaces the count.
create table day_closes (
  id uuid primary key default uuidv7(),
  date date not null unique,
  float_paise integer not null check (float_paise >= 0),
  cash_taken_paise integer not null check (cash_taken_paise >= 0),
  tips_paid_out_paise integer not null default 0 check (tips_paid_out_paise >= 0),
  expected_paise integer not null,
  counted_paise integer not null check (counted_paise >= 0),
  note text check (char_length(note) <= 500),
  closed_by uuid references users (id) on delete set null,
  closed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger day_closes_updated_at before update on day_closes for each row execute function set_updated_at();

-- Tips paid to an artist later (tips_payout = 'later'): everything up to `upto` is settled.
create table tip_payouts (
  id uuid primary key default uuidv7(),
  staff_id uuid not null references staff (id) on delete restrict,
  amount_paise integer not null check (amount_paise > 0),
  upto timestamptz not null,
  paid_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index tip_payouts_staff_idx on tip_payouts (staff_id, upto);
create index bills_tip_staff_idx on bills (tip_staff_id, closed_at) where tip_paise > 0;

-- migrate:down

drop index bills_tip_staff_idx;
drop table tip_payouts;
drop table day_closes;
alter table settings
  drop column tips_payout,
  drop column cash_float_paise;
