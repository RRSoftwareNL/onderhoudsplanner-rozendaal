-- ============================================================================
-- Onderhoudsplanner Kasteel Rozendaal — sleutelnummers bij meetpunten
-- ============================================================================
-- Eenmalig draaien in de Supabase SQL Editor (New query -> plakken -> Run)
-- als je project al bestond vóór de sleutelnummer-functie. Nieuwe installs
-- krijgen deze kolom al via supabase/schema.sql. Veilig om nog een keer te
-- draaien: bestaande meetpunten en sleutelnummers blijven staan.
--
-- Voor het openen van toegangsruimten en meterkasten zijn genummerde
-- sleutels nodig. Per meetpunt kan nu het sleutelnummer worden vastgelegd;
-- het verschijnt in de meetpuntenlijst, op de printbare opnamelijst en in
-- de Excel-export van de meterstanden. Invoeren kan handmatig in de app
-- (tabblad Meterstanden, sectie Meetpunten, alleen beheerder) of via de
-- Excel-import van meetpunten met een kolom "Sleutelnummer" (ook "Sleutel"
-- of "Key" wordt herkend).
-- ============================================================================

alter table public.meter_points
  add column if not exists sleutelnummer text;
