-- ============================================================================
-- Groeilijst voor bestaande projecten (eenmalig draaien)
-- ============================================================================
-- Plak dit hele bestand in de Supabase SQL Editor (dashboard -> SQL Editor
-- -> New query) en klik op "Run". Draai het in BEIDE projecten: eerst in
-- het testproject (testomgeving), daarna in het live project. Het script
-- is veilig om nog een keer te draaien: bestaande gegevens blijven staan.
--
-- De groeilijst is de plek voor aan te pakken klussen die nog geen datum
-- hebben. Iedereen met een account kan klussen toevoegen, bekijken en
-- bewerken (net als werkzaamheden in de planning). Verwijderen kan alleen
-- een beheerder of degene die de klus heeft toegevoegd, zodat niemand
-- zomaar andermans ideeën weghaalt. Inplannen gebeurt in de app: daar
-- wordt een echte werkzaamheid van gemaakt en het groeilijst-item wordt
-- als "ingepland" gemarkeerd, met een koppeling naar die werkzaamheid.
-- ============================================================================

create extension if not exists pgcrypto;

-- updated_at automatisch bijwerken (staat ook in schema.sql; hier opnieuw
-- zodat dit bestand ook los te draaien is).
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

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

-- Voor het geval de tabel al bestond zonder alle kolommen.
alter table public.backlog_items
  add column if not exists location text,
  add column if not exists category text,
  add column if not exists priority text not null default 'normaal',
  add column if not exists duration_minutes integer,
  add column if not exists notes text,
  add column if not exists status text not null default 'open',
  add column if not exists planned_task_id uuid references public.tasks (id) on delete set null,
  add column if not exists created_by uuid references auth.users (id) on delete set null,
  add column if not exists created_by_name text,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

create index if not exists backlog_items_status_idx
  on public.backlog_items (status);
create index if not exists backlog_items_created_at_idx
  on public.backlog_items (created_at desc);

drop trigger if exists backlog_items_updated_at on public.backlog_items;
create trigger backlog_items_updated_at
  before update on public.backlog_items
  for each row execute function public.set_updated_at();

-- Wie de klus toevoegde (en wanneer) blijft staan, ook als iemand anders
-- het item bewerkt. Zo blijft de verwijderregel hieronder eerlijk.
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
-- Row Level Security: alleen ingelogde teamleden. Lezen, toevoegen en
-- bewerken mag iedereen met een account; verwijderen alleen een beheerder
-- of de toevoeger zelf.
-- ----------------------------------------------------------------------------
alter table public.backlog_items enable row level security;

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

-- Realtime: nieuwe groeilijst-klussen meteen zichtbaar bij iedereen.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename = 'backlog_items'
  ) then
    alter publication supabase_realtime add table public.backlog_items;
  end if;
end;
$$;

-- Controle: aantal klussen op de groeilijst (0 is prima bij de start).
select count(*) as groeilijst_klussen from public.backlog_items;
