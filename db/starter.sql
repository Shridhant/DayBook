-- A new salon's first data, loaded once by deploy/new-salon.sh after the migrations: just enough for
-- the admin to start from. Services, artists, shifts and photos are added in the admin; booking
-- amount, cancellation and billing rules start from the settings defaults in the migrations.
insert into opening_hours (weekday, opens_at, closes_at)
select d, '11:00', '20:00' from generate_series(0, 6) as d;
