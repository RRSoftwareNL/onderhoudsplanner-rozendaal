-- ============================================================================
-- Onderhoudsplanner Kasteel Rozendaal — sleutelkleur bij meetpunten
-- ============================================================================
-- Eenmalig draaien in de Supabase SQL Editor (New query -> plakken -> Run)
-- als je project al bestond vóór de sleutelkleur-functie. Draai dit eerst
-- in het testproject en daarna in het live project. Nieuwe installs
-- krijgen deze kolom al via supabase/schema.sql. Veilig om nog een keer te
-- draaien: bestaande meetpunten, sleutelnummers en kleuren blijven staan.
--
-- Naast het sleutelnummer kan per meetpunt nu ook de kleur van de sleutel
-- worden vastgelegd (bijv. rood, blauw, groen), zodat de juiste sleutel
-- voor de toegangsruimte of meterkast sneller te vinden is. De kleur
-- verschijnt als gekleurd bolletje in de meetpuntenlijst, op de printbare
-- opnamelijst en in de Excel-export van de meterstanden. Invoeren kan
-- handmatig in de app (tabblad Meterstanden, sectie Meetpunten, alleen
-- beheerder; vrije tekst met suggesties) of via de Excel-import van
-- meetpunten met een kolom "Sleutelkleur" (ook "Kleur" wordt herkend).
-- ============================================================================

alter table public.meter_points
  add column if not exists sleutelkleur text;

-- Controle: toont de nieuwe kolom en het aantal meetpunten.
select
  (select count(*) from information_schema.columns
   where table_schema = 'public' and table_name = 'meter_points'
     and column_name = 'sleutelkleur') as sleutelkleur_kolom,
  (select count(*) from public.meter_points) as meetpunten;
