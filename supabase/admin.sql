-- ============================================================================
-- Onderhoudsplanner Kasteel Rozendaal — beheerders (admin-rollen)
-- ============================================================================
-- Eenmalig draaien in de Supabase SQL Editor (New query -> plakken -> Run)
-- als je project al bestond vóór de beheerdersfunctie. Nieuwe installs
-- krijgen dit al via supabase/schema.sql. Veilig om nog een keer te
-- draaien: bestaande gegevens en beheerders blijven staan.
--
-- Wat dit doet:
--   * Alle ingelogde teamleden kunnen teamleden en meetpunten LEZEN.
--   * Alleen beheerders kunnen teamleden en meetpunten toevoegen,
--     wijzigen of verwijderen (ook importeren).
--   * Werkzaamheden en meterstanden blijven voor alle ingelogden
--     bewerkbaar, zoals voorheen.
--   * Niemand kan zichzelf beheerder maken vanuit de app; alleen een
--     bestaande beheerder kan beheerdersrechten geven of afnemen, en de
--     laatste beheerder kan zichzelf niet degraderen.
--
-- JEZELF BEHEERDER MAKEN (eenmalig, na het draaien van dit script):
-- Maak eerst je account aan in de planner en log één keer in. Draai
-- daarna in de SQL Editor onderstaande regel, met je eigen e-mailadres
-- in plaats van de puntjes:
--
--   update public.profiles set is_admin = true where email = '...';
--
-- Staat er "0 rows" / wordt er niets bijgewerkt, dan bestaat je profiel
-- nog niet. Draai dan in plaats daarvan (ook met je eigen e-mailadres):
--
--   insert into public.profiles (id, email, display_name, is_admin)
--   select id, email, split_part(email, '@', 1), true
--   from auth.users where email = '...'
--   on conflict (id) do update set is_admin = true;
--
-- Daarna kun je in de planner (tabblad Team, sectie Beheerders) andere
-- accounts beheerder maken of hun beheerdersrechten afnemen.
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- Beheerdersvlag op het profiel
-- ----------------------------------------------------------------------------
alter table public.profiles
  add column if not exists is_admin boolean not null default false;

-- Meetpunten-tabel voor de zekerheid ook hier aanmaken, zodat dit script
-- ook werkt als supabase/meetpunten.sql nog niet is gedraaid.
create table if not exists public.meter_points (
  id uuid primary key default gen_random_uuid(),
  soort text not null
    check (soort in ('gas', 'elektriciteit', 'water', 'warmte', 'legionella', 'temperatuur')),
  plek text not null,
  eenheid text,
  norm text,
  notities text,
  actief boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (soort, plek)
);

create index if not exists meter_points_soort_plek_idx
  on public.meter_points (soort, plek);

-- ----------------------------------------------------------------------------
-- Helper: is de ingelogde gebruiker beheerder?
-- security definer, zodat de functie het profiel kan lezen zonder dat de
-- RLS-policies op profiles elkaar in de weg zitten (geen recursie).
-- ----------------------------------------------------------------------------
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

-- ----------------------------------------------------------------------------
-- Bescherming van is_admin:
--   * Alleen een beheerder mag beheerdersrechten wijzigen (via de app).
--     Directe SQL in de SQL Editor (geen ingelogde gebruiker) blijft
--     werken, zodat de eerste beheerder zichzelf kan aanwijzen.
--   * De laatste beheerder kan via de app niet worden gedegradeerd.
-- ----------------------------------------------------------------------------
create or replace function public.protect_profile_admin()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.is_admin is distinct from old.is_admin and auth.uid() is not null then
    if not public.is_admin() then
      raise exception 'Alleen een beheerder kan beheerdersrechten wijzigen.';
    end if;
    if old.is_admin and not new.is_admin
       and (select count(*) from public.profiles where is_admin) <= 1 then
      raise exception 'De laatste beheerder kan zichzelf niet degraderen. Maak eerst iemand anders beheerder.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_protect_admin on public.profiles;
create trigger profiles_protect_admin
  before update on public.profiles
  for each row execute function public.protect_profile_admin();

-- ----------------------------------------------------------------------------
-- Row Level Security
-- ----------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.team_members enable row level security;
alter table public.meter_points enable row level security;

-- Profielen: iedereen ingelogd leest; eigen profiel bijwerken mag, en een
-- beheerder mag profielen van anderen bijwerken (voor is_admin). De
-- trigger hierboven voorkomt dat een niet-beheerder is_admin wijzigt.
drop policy if exists "profiles: ingelogd lezen" on public.profiles;
create policy "profiles: ingelogd lezen"
  on public.profiles for select
  to authenticated
  using (true);

drop policy if exists "profiles: eigen profiel bijwerken" on public.profiles;
drop policy if exists "profiles: eigen of beheerder bijwerken" on public.profiles;
create policy "profiles: eigen of beheerder bijwerken"
  on public.profiles for update
  to authenticated
  using (auth.uid() = id or public.is_admin())
  with check (auth.uid() = id or public.is_admin());

-- Teamleden: lezen voor alle ingelogden, wijzigen alleen voor beheerders.
drop policy if exists "team_members: ingelogd alles" on public.team_members;
drop policy if exists "team_members: ingelogd lezen" on public.team_members;
create policy "team_members: ingelogd lezen"
  on public.team_members for select
  to authenticated
  using (true);

drop policy if exists "team_members: beheerder toevoegen" on public.team_members;
create policy "team_members: beheerder toevoegen"
  on public.team_members for insert
  to authenticated
  with check (public.is_admin());

drop policy if exists "team_members: beheerder wijzigen" on public.team_members;
create policy "team_members: beheerder wijzigen"
  on public.team_members for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "team_members: beheerder verwijderen" on public.team_members;
create policy "team_members: beheerder verwijderen"
  on public.team_members for delete
  to authenticated
  using (public.is_admin());

-- Meetpunten: lezen voor alle ingelogden, wijzigen alleen voor beheerders.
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

-- ----------------------------------------------------------------------------
-- Realtime voor profielen, zodat een nieuwe beheerder dat meteen ziet.
-- ----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename = 'profiles'
  ) then
    alter publication supabase_realtime add table public.profiles;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename = 'meter_points'
  ) then
    alter publication supabase_realtime add table public.meter_points;
  end if;
end;
$$;
