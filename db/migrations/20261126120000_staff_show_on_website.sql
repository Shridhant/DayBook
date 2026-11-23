-- migrate:up
-- Whether an artist appears on the public website (team section and hero faces), separate from
-- `active` (bookable online). The owner can be shown on the site without taking bookings, or a new
-- artist can take bookings before they're on the site. Artists already inactive start hidden, so
-- former staff don't reappear on the website.
alter table staff add column show_on_website boolean not null default true;
update staff set show_on_website = active;

-- migrate:down
alter table staff drop column show_on_website;
