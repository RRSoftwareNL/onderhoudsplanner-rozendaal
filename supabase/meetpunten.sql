-- ============================================================================
-- Onderhoudsplanner Kasteel Rozendaal — meetpunten
-- ============================================================================
-- Eenmalig draaien in de Supabase SQL Editor (New query -> plakken -> Run)
-- als je project al bestond vóór de meetpunten-functie. Nieuwe installs
-- krijgen deze tabel al via supabase/schema.sql. Veilig om nog een keer
-- te draaien: bestaande meetpunten blijven staan.
--
-- Een meetpunt is een vaste opnameplek: een meter, tappunt of meetplek.
-- De app gebruikt deze lijst voor de printbare opnamelijst en als
-- keuzelijst bij het invoeren van een opname. Meetpunten kun je in de
-- app handmatig beheren of importeren uit Excel/CSV.
-- ============================================================================

create extension if not exists pgcrypto;

create table if not exists public.meter_points (
  id uuid primary key default gen_random_uuid(),
  soort text not null
    check (soort in ('gas', 'elektriciteit', 'water', 'warmte', 'legionella', 'temperatuur')),
  plek text not null,
  eenheid text,
  norm text,
  sleutelnummer text,
  sleutelkleur text,
  notities text,
  actief boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (soort, plek)
);

create index if not exists meter_points_soort_plek_idx
  on public.meter_points (soort, plek);

-- Genummerde sleutel voor de toegangsruimte/meterkast van dit meetpunt.
-- Bestaande projecten: draai supabase/sleutels.sql eenmalig apart.
alter table public.meter_points
  add column if not exists sleutelnummer text;

-- Kleur van die sleutel (bijv. rood, blauw), zodat de juiste sleutel
-- sneller te vinden is. Bestaande projecten: draai
-- supabase/sleutelkleur.sql eenmalig apart.
alter table public.meter_points
  add column if not exists sleutelkleur text;

-- updated_at automatisch bijwerken (functie bestaat al via schema.sql;
-- hier opnieuw gedefinieerd zodat dit bestand ook los werkt).
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists meter_points_updated_at on public.meter_points;
create trigger meter_points_updated_at
  before update on public.meter_points
  for each row execute function public.set_updated_at();

-- Alle ingelogde teamleden kunnen meetpunten lezen; alleen beheerders
-- kunnen ze wijzigen. Vereist de beheerdersfunctie uit schema.sql of
-- admin.sql; draai een van die bestanden eerst als is_admin() ontbreekt.
alter table public.profiles
  add column if not exists is_admin boolean not null default false;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select p.is_admin from public.profiles p where p.id = auth.uid()),
    false
  );
$$;

revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to authenticated;

alter table public.meter_points enable row level security;

drop policy if exists "meter_points: ingelogd alles" on public.meter_points;
drop policy if exists "meter_points: ingelogd lezen" on public.meter_points;
create policy "meter_points: ingelogd lezen"
  on public.meter_points for select
  to authenticated
  using (true);

drop policy if exists "meter_points: beheerder toevoegen" on public.meter_points;
create policy "meter_points: beheerder toevoegen"
  on public.meter_points for insert
  to authenticated
  with check (public.is_admin());

drop policy if exists "meter_points: beheerder wijzigen" on public.meter_points;
create policy "meter_points: beheerder wijzigen"
  on public.meter_points for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "meter_points: beheerder verwijderen" on public.meter_points;
create policy "meter_points: beheerder verwijderen"
  on public.meter_points for delete
  to authenticated
  using (public.is_admin());

-- Realtime: een import of wijziging meteen zichtbaar bij iedereen.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename = 'meter_points'
  ) then
    alter publication supabase_realtime add table public.meter_points;
  end if;
end;
$$;
