-- ============================================================================
-- Onderhoudsplanner Kasteel Rozendaal — Supabase-schema
-- ============================================================================
-- Plak dit hele bestand in de Supabase SQL-editor (dashboard -> SQL Editor
-- -> New query) en klik op "Run". Het maakt alle tabellen, de beveiliging
-- (Row Level Security) en realtime aan. Het script is veilig om nog een
-- keer te draaien: bestaande tabellen en gegevens blijven staan.
--
-- Beveiligingsmodel: alleen ingelogde gebruikers (Supabase Auth,
-- e-mail/wachtwoord) kunnen iets lezen of schrijven. Wie niet is
-- ingelogd, ziet niets. Teamleden en meetpunten wijzigen kan alleen een
-- beheerder (profiles.is_admin); werkzaamheden, meterstanden en de
-- groeilijst blijven voor alle ingelogden bewerkbaar (groeilijst
-- verwijderen: alleen beheerder of toevoeger). Bestaande projecten: draai eenmalig
-- supabase/admin.sql en maak jezelf daarna beheerder (zie dat bestand).
-- Wie zich kan aanmelden, bepaal je zelf in het
-- dashboard onder Authentication -> Providers -> Email: zet
-- "Allow new users to sign up" uit als alleen uitgenodigde teamleden
-- een account mogen hebben. Uitnodigen kan dan altijd vanuit de planner
-- (tabblad Team, alleen beheerders, via de Edge Function invite-member;
-- zie README) of via Authentication -> Users -> Invite user.
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- Profielen: één rij per ingelogde gebruiker, automatisch aangemaakt
-- bij aanmelden (zie trigger onderaan).
-- ----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  display_name text,
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);

-- Voor bestaande projecten waar profiles al bestond zonder is_admin.
alter table public.profiles
  add column if not exists is_admin boolean not null default false;

-- Helper: is de ingelogde gebruiker beheerder? security definer, zodat
-- de functie het profiel kan lezen zonder RLS-recursie op profiles.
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

-- Alleen een beheerder mag beheerdersrechten wijzigen via de app, en de
-- laatste beheerder kan zichzelf niet degraderen. Directe SQL in de
-- SQL Editor (geen ingelogde gebruiker) blijft werken, zodat de eerste
-- beheerder zichzelf kan aanwijzen:
--   update public.profiles set is_admin = true where email = '...';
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
-- Teamleden van het onderhoudsteam. Dit zijn de mensen aan wie klussen
-- worden toegewezen; ze hoeven niet allemaal een login te hebben.
-- ----------------------------------------------------------------------------
create table if not exists public.team_members (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  role text,
  email text,
  phone text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- Werkzaamheden.
--   recurrence: none | weekly | biweekly | monthly | monthly_first_thursday
--               | quarterly | semiannual | yearly
--   priority:   laag | normaal | hoog
--   status:     open | afgerond
-- ----------------------------------------------------------------------------
create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  location text,
  category text,
  due_date date,
  priority text not null default 'normaal'
    check (priority in ('laag', 'normaal', 'hoog')),
  duration_minutes integer check (duration_minutes is null or duration_minutes > 0),
  recurrence text not null default 'none'
    check (recurrence in (
      'none', 'weekly', 'biweekly', 'monthly', 'monthly_first_thursday',
      'quarterly', 'semiannual', 'yearly'
    )),
  notes text,
  status text not null default 'open'
    check (status in ('open', 'afgerond')),
  completed_at timestamptz,
  completed_by text,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- Toewijzingen: meerdere personen per klus.
-- ----------------------------------------------------------------------------
create table if not exists public.task_assignees (
  task_id uuid not null references public.tasks (id) on delete cascade,
  team_member_id uuid not null references public.team_members (id) on delete cascade,
  primary key (task_id, team_member_id)
);


-- ----------------------------------------------------------------------------
-- Groeilijst: aan te pakken klussen zonder datum, later in te plannen.
-- Inplannen maakt er in de app een echte werkzaamheid van; het item wordt
-- dan "ingepland" met een koppeling naar die werkzaamheid.
--   priority: laag | normaal | hoog
--   status:   open | ingepland | afgerond
-- Bestaande projecten: draai supabase/groeilijst.sql eenmalig apart
-- (in test én live).
-- ----------------------------------------------------------------------------
create table if not exists public.backlog_items (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  location text,
  category text,
  priority text not null default 'normaal'
    check (priority in ('laag', 'normaal', 'hoog')),
  duration_minutes integer check (duration_minutes is null or duration_minutes > 0),
  notes text,
  status text not null default 'open'
    check (status in ('open', 'ingepland', 'afgerond')),
  planned_task_id uuid references public.tasks (id) on delete set null,
  created_by uuid references auth.users (id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- Meterstanden en metingen. Alles wordt alleen opgenomen op de
-- 1e donderdag van de maand (de app vult die datum voor en waarschuwt
-- bij een andere datum, maar blokkeert niet).
--   kind: gas (m3) | elektriciteit (kWh) | water (m3) | warmte (GJ)
--         | legionella (doorspoelen ja/nee + watertemperatuur + duur)
--         | temperatuur (graden C)
-- Bij gas/elektriciteit/water/warmte/temperatuur staat de stand of waarde in
-- "value". Bij legionella: flushed (doorgespoeld), flush_minutes en
-- water_temperature_c.
-- ----------------------------------------------------------------------------
create table if not exists public.meter_readings (
  id uuid primary key default gen_random_uuid(),
  kind text not null
    check (kind in ('gas', 'elektriciteit', 'water', 'warmte', 'legionella', 'temperatuur')),
  reading_date date not null,
  location text,
  value numeric,
  flushed boolean,
  flush_minutes integer check (flush_minutes is null or flush_minutes >= 0),
  water_temperature_c numeric,
  recorded_by text,
  notes text,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);


-- ----------------------------------------------------------------------------
-- Meetpunten: de vaste opnameplekken (meters, tappunten, meetplekken).
-- De app gebruikt deze lijst voor de printbare opnamelijst en als
-- keuzelijst bij het invoeren; importeren uit Excel/CSV kan in de app.
-- Bestaande projecten: draai supabase/meetpunten.sql eenmalig apart.
-- ----------------------------------------------------------------------------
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

-- Jaarlijst GLK: zie supabase/jaarlijst.sql (secties, volgorde en de
-- 2026-standen uit het GLK-bestand staan alleen in dat script).
alter table public.meter_points
  add column if not exists jaarlijst_sectie text,
  add column if not exists jaarlijst_volgorde integer,
  add column if not exists jaarlijst_naam text,
  add column if not exists jaarlijst_soort text,
  add column if not exists jaarlijst_subsoort text,
  add column if not exists jaarlijst_meternummer text;
alter table public.meter_readings
  add column if not exists meter_point_id uuid references public.meter_points(id) on delete set null,
  add column if not exists waarde_tekst text;
create unique index if not exists meter_readings_punt_datum_idx
  on public.meter_readings (meter_point_id, reading_date)
  where meter_point_id is not null;

create index if not exists tasks_due_date_idx on public.tasks (due_date);
create index if not exists tasks_status_idx on public.tasks (status);
create index if not exists task_assignees_member_idx
  on public.task_assignees (team_member_id);
create index if not exists backlog_items_status_idx
  on public.backlog_items (status);
create index if not exists backlog_items_created_at_idx
  on public.backlog_items (created_at desc);
create index if not exists meter_readings_kind_date_idx
  on public.meter_readings (kind, reading_date desc);

-- ----------------------------------------------------------------------------
-- updated_at automatisch bijwerken
-- ----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists team_members_updated_at on public.team_members;
create trigger team_members_updated_at
  before update on public.team_members
  for each row execute function public.set_updated_at();

drop trigger if exists tasks_updated_at on public.tasks;
create trigger tasks_updated_at
  before update on public.tasks
  for each row execute function public.set_updated_at();

drop trigger if exists meter_points_updated_at on public.meter_points;
create trigger meter_points_updated_at
  before update on public.meter_points
  for each row execute function public.set_updated_at();

drop trigger if exists meter_readings_updated_at on public.meter_readings;
create trigger meter_readings_updated_at
  before update on public.meter_readings
  for each row execute function public.set_updated_at();

drop trigger if exists backlog_items_updated_at on public.backlog_items;
create trigger backlog_items_updated_at
  before update on public.backlog_items
  for each row execute function public.set_updated_at();

-- Wie de klus toevoegde (en wanneer) blijft staan, ook als iemand anders
-- het item bewerkt. Zo blijft de verwijderregel eerlijk.
create or replace function public.protect_backlog_creator()
returns trigger
language plpgsql
as $$
begin
  new.created_by = old.created_by;
  new.created_by_name = old.created_by_name;
  new.created_at = old.created_at;
  return new;
end;
$$;

drop trigger if exists backlog_items_protect_creator on public.backlog_items;
create trigger backlog_items_protect_creator
  before update on public.backlog_items
  for each row execute function public.protect_backlog_creator();

-- ----------------------------------------------------------------------------
-- Profiel automatisch aanmaken als iemand zich aanmeldt
-- ----------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'display_name', split_part(new.email, '@', 1))
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ----------------------------------------------------------------------------
-- Row Level Security: alleen ingelogde teamleden kunnen lezen/schrijven.
-- Teamleden en meetpunten wijzigen kan alleen een beheerder; taken en
-- meterstanden blijven voor alle ingelogden bewerkbaar. Dit is de echte
-- beveiliging, want de database is direct vanuit de browser bereikbaar
-- met de anon key.
-- ----------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.team_members enable row level security;
alter table public.tasks enable row level security;
alter table public.task_assignees enable row level security;
alter table public.meter_readings enable row level security;
alter table public.meter_points enable row level security;
alter table public.backlog_items enable row level security;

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

drop policy if exists "tasks: ingelogd alles" on public.tasks;
create policy "tasks: ingelogd alles"
  on public.tasks for all
  to authenticated
  using (true)
  with check (true);

drop policy if exists "task_assignees: ingelogd alles" on public.task_assignees;
create policy "task_assignees: ingelogd alles"
  on public.task_assignees for all
  to authenticated
  using (true)
  with check (true);

drop policy if exists "meter_readings: ingelogd alles" on public.meter_readings;
create policy "meter_readings: ingelogd alles"
  on public.meter_readings for all
  to authenticated
  using (true)
  with check (true);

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


drop policy if exists "backlog_items: ingelogd lezen" on public.backlog_items;
create policy "backlog_items: ingelogd lezen"
  on public.backlog_items for select
  to authenticated
  using (true);

drop policy if exists "backlog_items: ingelogd toevoegen" on public.backlog_items;
create policy "backlog_items: ingelogd toevoegen"
  on public.backlog_items for insert
  to authenticated
  with check (created_by = auth.uid());

drop policy if exists "backlog_items: ingelogd wijzigen" on public.backlog_items;
create policy "backlog_items: ingelogd wijzigen"
  on public.backlog_items for update
  to authenticated
  using (true)
  with check (true);

drop policy if exists "backlog_items: beheerder of toevoeger verwijderen" on public.backlog_items;
create policy "backlog_items: beheerder of toevoeger verwijderen"
  on public.backlog_items for delete
  to authenticated
  using (public.is_admin() or created_by = auth.uid());

-- ----------------------------------------------------------------------------
-- Realtime: wijzigingen in werkzaamheden en meterstanden meteen zichtbaar
-- bij iedereen die de app open heeft, zonder verversen.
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
      and schemaname = 'public' and tablename = 'tasks'
  ) then
    alter publication supabase_realtime add table public.tasks;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename = 'meter_readings'
  ) then
    alter publication supabase_realtime add table public.meter_readings;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename = 'meter_points'
  ) then
    alter publication supabase_realtime add table public.meter_points;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename = 'team_members'
  ) then
    alter publication supabase_realtime add table public.team_members;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename = 'task_assignees'
  ) then
    alter publication supabase_realtime add table public.task_assignees;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename = 'backlog_items'
  ) then
    alter publication supabase_realtime add table public.backlog_items;
  end if;
end;
$$;
