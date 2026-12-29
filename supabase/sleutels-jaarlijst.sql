-- Kasteel Rosendael — sleutels/kleur bij jaarlijst-meetpunten
-- Bron: meterstanden_maandlijst_2027-met_sleutels.xlsx (kolom sleutel).
-- Eenmalig draaien in Supabase SQL Editor; veilig opnieuw te draaien.
-- Alleen live omgeving. Er wordt niets verwijderd; alleen sleutelvelden
-- van de genoemde jaarlijstregels worden gezet. De GLK-export blijft
-- zonder sleutels; ze verschijnen alleen in de app-opname en printlijst.
alter table public.meter_points add column if not exists sleutelnummer text;
alter table public.meter_points add column if not exists sleutelkleur text;

update public.meter_points set sleutelkleur='rood', sleutelnummer='5' where jaarlijst_volgorde in (19,20,21,22);
update public.meter_points set sleutelkleur='rood', sleutelnummer='23' where jaarlijst_volgorde in (23,24);
update public.meter_points set sleutelkleur='groen', sleutelnummer='15' where jaarlijst_volgorde in (25,26);
update public.meter_points set sleutelkleur=null, sleutelnummer='sleutelbos' where jaarlijst_volgorde in (29,30);
update public.meter_points set sleutelkleur='zwart', sleutelnummer='23' where jaarlijst_volgorde in (31,32,33);
update public.meter_points set sleutelkleur='blauw', sleutelnummer='4' where jaarlijst_volgorde in (34,35);
update public.meter_points set sleutelkleur='blauw', sleutelnummer='1' where jaarlijst_volgorde in (36);
update public.meter_points set sleutelkleur='zwart', sleutelnummer='36' where jaarlijst_volgorde in (40);
-- Orangerie: in het bestand één samengevoegde sleutelcel over alle regels.
update public.meter_points set sleutelkleur='oranje', sleutelnummer='bij Emma, ook in de rechter sleutelkast kasteel'
 where jaarlijst_sectie='ORANGERIE' and jaarlijst_volgorde between 46 and 76;
update public.meter_points set sleutelkleur=null, sleutelnummer='Karin' where jaarlijst_volgorde in (78);

select jaarlijst_sectie, jaarlijst_naam, sleutelkleur, sleutelnummer, count(*) as regels
from public.meter_points where sleutelnummer is not null and jaarlijst_sectie is not null
group by jaarlijst_sectie, jaarlijst_naam, sleutelkleur, sleutelnummer
order by min(jaarlijst_volgorde);
