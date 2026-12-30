-- ============================================================================
-- Onderhoudsplanner Kasteel Rosendael — foto bij klussen en groeilijst
-- ============================================================================
-- Eenmalig draaien in de Supabase SQL Editor (New query -> plakken -> Run).
-- Er is alleen de live omgeving, dus dit gebeurt direct live. Veilig om
-- nog een keer te draaien: er wordt niets verwijderd en bestaande klussen,
-- groeilijst-items en foto's blijven staan.
--
-- Wat dit script doet:
-- 1. Kolom photo_path bij werkzaamheden (tasks) en groeilijst
--    (backlog_items): het pad van de foto in de opslag hieronder.
-- 2. Private opslagbucket 'klusfotos' voor de foto's zelf (max 10 MB per
--    foto, alleen afbeeldingen). Private betekent: foto's zijn alleen
--    zichtbaar voor ingelogde teamleden, via een tijdelijke link die de
--    app per foto aanmaakt.
-- 3. Toegangsregels op die bucket: alleen ingelogde gebruikers mogen
--    foto's bekijken, toevoegen, vervangen en verwijderen.
--
-- Tot dit script is gedraaid werkt de planner gewoon door, alleen het
-- toevoegen van een foto lukt dan nog niet.
-- ============================================================================

-- 1. Fotopad bij werkzaamheden en groeilijst-items.
alter table public.tasks add column if not exists photo_path text;
alter table public.backlog_items add column if not exists photo_path text;

-- 2. Private bucket voor de foto's (10 MB = 10485760 bytes).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'klusfotos',
  'klusfotos',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do nothing;

-- 3. Toegangsregels: alleen ingelogde teamleden, alleen deze bucket.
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

-- Controle: toont de twee nieuwe kolommen en de bucket.
-- Verwacht: 2 regels met photo_path en 1 regel klusfotos met public = false.
select table_name, column_name, data_type
from information_schema.columns
where table_schema = 'public'
  and table_name in ('tasks', 'backlog_items')
  and column_name = 'photo_path'
order by table_name;

select id, name, public, file_size_limit, allowed_mime_types
from storage.buckets
where id = 'klusfotos';
