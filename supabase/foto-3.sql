-- ============================================================================
-- Onderhoudsplanner Kasteel Rosendael — maximaal 3 foto's per klus
-- ============================================================================
-- Eenmalig draaien in de Supabase SQL Editor (New query -> plakken -> Run).
-- Er is alleen de live omgeving, dus dit gebeurt direct live. Veilig om
-- nog een keer te draaien (idempotent): er wordt niets verwijderd en
-- bestaande klussen, groeilijst-items en foto's blijven staan.
--
-- Dit script staat op zichzelf: supabase/foto.sql hoeft niet eerst te
-- zijn gedraaid. Wat het doet:
-- 1. Kolommen photo_path (oude enkele foto / eerste foto als terugval)
--    en photo_paths (text[], maximaal 3 paden) bij werkzaamheden
--    (tasks) en groeilijst (backlog_items).
-- 2. Bestaande enkele foto's overzetten: een gevulde photo_path wordt
--    de eerste (enige) foto in photo_paths, als daar nog niets staat.
-- 3. Controle in de database dat er nooit meer dan 3 foto's per klus
--    of groeilijst-item staan (check op cardinality <= 3).
-- 4. Private opslagbucket 'klusfotos' voor de foto's zelf (max 10 MB
--    per foto, alleen afbeeldingen). Private betekent: foto's zijn
--    alleen zichtbaar voor ingelogde teamleden, via een tijdelijke
--    link die de app per foto aanmaakt.
-- 5. Toegangsregels op die bucket: alleen ingelogde gebruikers mogen
--    foto's bekijken, toevoegen, vervangen en verwijderen.
--
-- Tot dit script is gedraaid werkt de planner gewoon door en blijft een
-- bestaande enkele foto zichtbaar; er past dan één foto bij een klus.
-- Een tweede of derde foto toevoegen lukt pas na dit script.
-- ============================================================================

-- 1. Fotokolommen bij werkzaamheden en groeilijst-items.
alter table public.tasks add column if not exists photo_path text;
alter table public.backlog_items add column if not exists photo_path text;
alter table public.tasks
  add column if not exists photo_paths text[] not null default '{}';
alter table public.backlog_items
  add column if not exists photo_paths text[] not null default '{}';

-- Voor het geval photo_paths al bestond zonder standaardwaarde:
-- lege plekken vullen en de standaardwaarde alsnog zetten.
alter table public.tasks alter column photo_paths set default '{}';
alter table public.backlog_items alter column photo_paths set default '{}';
update public.tasks set photo_paths = '{}' where photo_paths is null;
update public.backlog_items set photo_paths = '{}' where photo_paths is null;
alter table public.tasks alter column photo_paths set not null;
alter table public.backlog_items alter column photo_paths set not null;

-- 2. Bestaande enkele foto overzetten naar photo_paths (alleen als daar
--    nog niets staat, zodat opnieuw draaien niets overschrijft).
update public.tasks
set photo_paths = array[photo_path]
where photo_path is not null
  and cardinality(photo_paths) = 0;

update public.backlog_items
set photo_paths = array[photo_path]
where photo_path is not null
  and cardinality(photo_paths) = 0;

-- photo_path blijft voortaan de eerste foto als terugval.
update public.tasks
set photo_path = photo_paths[1]
where cardinality(photo_paths) > 0
  and photo_path is distinct from photo_paths[1];

update public.backlog_items
set photo_path = photo_paths[1]
where cardinality(photo_paths) > 0
  and photo_path is distinct from photo_paths[1];

-- 3. Maximaal 3 foto's per klus/groeilijst-item, afgedwongen in de
--    database zelf.
alter table public.tasks
  drop constraint if exists tasks_photo_paths_max_3;
alter table public.tasks
  add constraint tasks_photo_paths_max_3
  check (cardinality(photo_paths) <= 3);

alter table public.backlog_items
  drop constraint if exists backlog_items_photo_paths_max_3;
alter table public.backlog_items
  add constraint backlog_items_photo_paths_max_3
  check (cardinality(photo_paths) <= 3);

-- 4. Private bucket voor de foto's (10 MB = 10485760 bytes). Bestaat de
--    bucket al (foto.sql eerder gedraaid), dan worden de instellingen
--    hiermee opnieuw bevestigd; de foto's erin blijven staan.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'klusfotos',
  'klusfotos',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- 5. Toegangsregels: alleen ingelogde teamleden, alleen deze bucket.
drop policy if exists "klusfotos: ingelogd lezen" on storage.objects;
create policy "klusfotos: ingelogd lezen"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'klusfotos');

drop policy if exists "klusfotos: ingelogd toevoegen" on storage.objects;
create policy "klusfotos: ingelogd toevoegen"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'klusfotos');

drop policy if exists "klusfotos: ingelogd wijzigen" on storage.objects;
create policy "klusfotos: ingelogd wijzigen"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'klusfotos')
  with check (bucket_id = 'klusfotos');

drop policy if exists "klusfotos: ingelogd verwijderen" on storage.objects;
create policy "klusfotos: ingelogd verwijderen"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'klusfotos');

-- Controle: toont de fotokolommen, de max-3-controles en de bucket.
-- Verwacht: 4 regels (photo_path + photo_paths bij beide tabellen),
-- 2 constraints met cardinality <= 3 en 1 regel klusfotos met
-- public = false.
select table_name, column_name, data_type, udt_name
from information_schema.columns
where table_schema = 'public'
  and table_name in ('tasks', 'backlog_items')
  and column_name in ('photo_path', 'photo_paths')
order by table_name, column_name;

select conrelid::regclass as tabel, conname, pg_get_constraintdef(oid) as controle
from pg_constraint
where conname in ('tasks_photo_paths_max_3', 'backlog_items_photo_paths_max_3')
order by conname;

select id, name, public, file_size_limit, allowed_mime_types
from storage.buckets
where id = 'klusfotos';

-- Controle: hoeveel klussen/groeilijst-items hebben foto's, en klopt
-- photo_path overal met de eerste foto in photo_paths?
-- Verwacht: photo_path_ongelijk = 0 in beide regels.
select
  'tasks' as tabel,
  count(*) filter (where cardinality(photo_paths) > 0) as met_fotos,
  count(*) filter (
    where cardinality(photo_paths) > 0
      and photo_path is distinct from photo_paths[1]
  ) as photo_path_ongelijk
from public.tasks
union all
select
  'backlog_items' as tabel,
  count(*) filter (where cardinality(photo_paths) > 0) as met_fotos,
  count(*) filter (
    where cardinality(photo_paths) > 0
      and photo_path is distinct from photo_paths[1]
  ) as photo_path_ongelijk
from public.backlog_items;
