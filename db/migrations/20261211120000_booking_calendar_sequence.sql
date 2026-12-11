-- migrate:up
-- How many times a booking's time or artist has changed, by anyone. It's the SEQUENCE of the
-- customer's calendar invite, so calendar apps replace the old event. reschedule_count stays the
-- customer's own allowance: front-desk moves don't use it up.
alter table bookings add column calendar_sequence smallint not null default 0 check (calendar_sequence >= 0);
update bookings set calendar_sequence = reschedule_count where reschedule_count > 0;

-- migrate:down
alter table bookings drop column calendar_sequence;
