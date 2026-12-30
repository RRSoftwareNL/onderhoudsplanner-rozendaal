-- ============================================================================
-- Onderhoudsplanner Kasteel Rosendael — bestanden bij klus/groeilijst
-- ============================================================================
-- Eenmalig draaien in de Supabase SQL Editor (New query -> plakken -> Run).
-- Alleen live omgeving, dus direct live. Idempotent: veilig opnieuw draaien,
-- er wordt niets verwijderd.
--
-- Maximaal 3 bestanden per klus of groeilijst-item, elk maximaal 10 MB.
-- Toegestaan: PDF, Word (doc/docx), Excel (xls/xlsx), tekst (txt) en CSV.
-- Bestanden staan in de private bucket 'klusbestanden': alleen ingelogde
-- teamleden kunnen ze bekijken, toevoegen en verwijderen, via tijdelijke
-- ondertekende links die de app per bestand aanmaakt.
-- Tot dit script is gedraaid werkt de planner gewoon door; alleen een
-- bestand toevoegen lukt dan nog niet en de app meldt dat.
-- ============================================================================

alter table public.tasks
  add column if not exists attachment_paths text[] not null default '{}';
alter table public.backlog_items
  add column if not exists attachment_paths text[] not null default '{}';

alter table public.tasks alter column attachment_paths set default '{}';
alter table public.backlog_items alter column attachment_paths set default '{}';
update public.tasks set attachment_paths = '{}' where attachment_paths is null;
update public.backlog_items set attachment_paths = '{}' where attachment_paths is null;
alter table public.tasks alter column attachment_paths set not null;
alter table public.backlog_items alter column attachment_paths set not null;

alter table public.tasks
  drop constraint if exists tasks_attachment_paths_max_3;
alter table public.tasks
  add constraint tasks_attachment_paths_max_3
  check (cardinality(attachment_paths) <= 3);

alter table public.backlog_items
  drop constraint if exists backlog_items_attachment_paths_max_3;
alter table public.backlog_items
  add constraint backlog_items_attachment_paths_max_3
  check (cardinality(attachment_paths) <= 3);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'klusbestanden',
  'klusbestanden',
  false,
  10485760,
  array[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/plain',
    'text/csv'
  ]
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "klusbestanden: ingelogd lezen" on storage.objects;
create policy "klusbestanden: ingelogd lezen"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'klusbestanden');

drop policy if exists "klusbestanden: ingelogd toevoegen" on storage.objects;
create policy "klusbestanden: ingelogd toevoegen"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'klusbestanden');

drop policy if exists "klusbestanden: ingelogd wijzigen" on storage.objects;
create policy "klusbestanden: ingelogd wijzigen"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'klusbestanden')
  with check (bucket_id = 'klusbestanden');

drop policy if exists "klusbestanden: ingelogd verwijderen" on storage.objects;
create policy "klusbestanden: ingelogd verwijderen"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'klusbestanden');

-- Controle: verwacht 2 kolommen attachment_paths, 2 max-3-constraints
-- en 1 bucket klusbestanden met public = false.
select table_name, column_name, data_type, udt_name
from information_schema.columns
where table_schema = 'public'
  and table_name in ('tasks', 'backlog_items')
  and column_name = 'attachment_paths'
order by table_name;

select conrelid::regclass as tabel, conname, pg_get_constraintdef(oid) as controle
from pg_constraint
where conname in ('tasks_attachment_paths_max_3', 'backlog_items_attachment_paths_max_3')
order by conname;

select id, name, public, file_size_limit, allowed_mime_types
from storage.buckets
where id = 'klusbestanden';
