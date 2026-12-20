-- ============================================================================
-- Onderhoudsplanner Kasteel Rozendaal — warmte (GJ) als metersoort
-- ============================================================================
-- Eenmalig draaien in de Supabase SQL Editor (New query -> plakken -> Run)
-- als je project al bestond vóór de warmte-soort. Draai dit eerst in het
-- testproject en daarna in het live project. Nieuwe installs krijgen dit
-- al via supabase/schema.sql. Veilig om nog een keer te draaien: bestaande
-- meetpunten en meterstanden blijven staan.
--
-- Naast gas, elektriciteit en water kan nu ook warmte worden opgenomen,
-- in GJ (gigajoule), bijvoorbeeld van een warmtemeter/stadsverwarming.
-- Warmte doet mee in de invoer, meetpunten, geschiedenis, verbruik,
-- printbare opnamelijst, Excel-export en Excel-import.
-- ============================================================================

-- Meetpunten: soort warmte toestaan. De bestaande check-constraint wordt
-- vervangen door een versie mét warmte (naam-onafhankelijk, dus ook als
-- de constraint in jouw project anders heet).
do $$
declare
  c record;
begin
  for c in
    select conname
    from pg_constraint
    where conrelid = 'public.meter_points'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%soort%'
      and pg_get_constraintdef(oid) ilike '%legionella%'
  loop
    execute format('alter table public.meter_points drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.meter_points
  drop constraint if exists meter_points_soort_check;
alter table public.meter_points
  add constraint meter_points_soort_check
  check (soort in ('gas', 'elektriciteit', 'water', 'warmte', 'legionella', 'temperatuur'));

-- Meterstanden: kind warmte toestaan, op dezelfde manier.
do $$
declare
  c record;
begin
  for c in
    select conname
    from pg_constraint
    where conrelid = 'public.meter_readings'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%kind%'
      and pg_get_constraintdef(oid) ilike '%legionella%'
  loop
    execute format('alter table public.meter_readings drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.meter_readings
  drop constraint if exists meter_readings_kind_check;
alter table public.meter_readings
  add constraint meter_readings_kind_check
  check (kind in ('gas', 'elektriciteit', 'water', 'warmte', 'legionella', 'temperatuur'));

-- Controle: toont dat warmte in beide constraints staat en de aantallen.
select
  (select count(*) from pg_constraint
   where conrelid = 'public.meter_points'::regclass
     and pg_get_constraintdef(oid) ilike '%warmte%') as warmte_bij_meetpunten,
  (select count(*) from pg_constraint
   where conrelid = 'public.meter_readings'::regclass
     and pg_get_constraintdef(oid) ilike '%warmte%') as warmte_bij_meterstanden,
  (select count(*) from public.meter_points) as meetpunten,
  (select count(*) from public.meter_readings) as meterstanden;
