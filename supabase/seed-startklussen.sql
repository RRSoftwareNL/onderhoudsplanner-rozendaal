-- ============================================================================
-- Onderhoudsplanner Kasteel Rozendaal — optionele startklussen
-- ============================================================================
-- Draai dit alleen als je wilt, ná schema.sql, in dezelfde SQL Editor.
-- Het zet de meteropname op donderdag 7 januari 2027 (1e donderdag) en de
-- tien vaste klussen uit de eerdere planner/spreadsheet in de planning.
-- Datum en teamleden kies je daarna zelf in de app; schrap wat niet past.
-- Veilig om nog een keer te draaien: een klus met dezelfde titel wordt
-- niet opnieuw toegevoegd.
-- ============================================================================

insert into public.tasks
  (title, location, category, due_date, priority, duration_minutes, recurrence, notes)
select v.title, v.location, v.category, v.due_date, v.priority,
       v.duration_minutes, v.recurrence, v.notes
from (values
  ('Meterstanden opnemen, legionella doorspoelen en temperatuur meten',
   'Hoofdgebouw / meetpunten', 'Installaties', date '2027-01-07', 'hoog',
   null, 'monthly_first_thursday',
   'Alleen op de 1e donderdag van de maand: gas, elektriciteit, water, warmte (GJ), legionella doorspoelen én temperatuur meten.'),
  ('Dakgoten schoonmaken', 'Dak', 'Bouwkundig', null, 'normaal', 240,
   'semiannual', 'Voorstel: datum en teamleden nog kiezen; schrap wat niet past.'),
  ('Dak en leien controleren', 'Dak', 'Bouwkundig', null, 'hoog', 180,
   'yearly', 'Voorstel: datum en teamleden nog kiezen; schrap wat niet past.'),
  ('Paden in het park controleren en blad ruimen', 'Tuin & park', 'Tuin & park',
   null, 'normaal', 240, 'monthly',
   'Voorstel: datum en teamleden nog kiezen; schrap wat niet past.'),
  ('Waterwerken en Bedriegertjes controleren', 'Tuin & park', 'Installaties',
   null, 'normaal', 120, 'monthly',
   'Voorstel: datum en teamleden nog kiezen; schrap wat niet past.'),
  ('Schelpengalerij en theekoepel nalopen', 'Tuin & park', 'Bouwkundig',
   null, 'laag', 120, 'quarterly',
   'Voorstel: datum en teamleden nog kiezen; schrap wat niet past.'),
  ('Oranjerie en kuipplanten verzorgen', 'Oranjerie', 'Tuin & park',
   null, 'normaal', 120, 'monthly',
   'Voorstel: datum en teamleden nog kiezen; schrap wat niet past.'),
  ('Vorstbeveiliging leidingen en buitenkranen controleren', 'Hoofdgebouw',
   'Installaties', null, 'hoog', 120, 'yearly',
   'Voorstel: vóór de winter; datum en teamleden nog kiezen.'),
  ('Brandblussers en noodverlichting controleren', 'Hoofdgebouw', 'Veiligheid',
   null, 'hoog', 120, 'semiannual',
   'Voorstel: datum en teamleden nog kiezen; schrap wat niet past.'),
  ('Schilderwerk buiten nalopen', 'Hoofdgebouw', 'Schilderwerk',
   null, 'laag', 180, 'yearly',
   'Voorstel: datum en teamleden nog kiezen; schrap wat niet past.'),
  ('Hekken en toegangen controleren', 'Tuin & park', 'Veiligheid',
   null, 'normaal', 120, 'quarterly',
   'Voorstel: datum en teamleden nog kiezen; schrap wat niet past.')
) as v(title, location, category, due_date, priority, duration_minutes, recurrence, notes)
where not exists (
  select 1 from public.tasks t where t.title = v.title
);
