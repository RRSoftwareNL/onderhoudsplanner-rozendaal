# Onderhoudsplanner Kasteel Rosendael

De onderhoudsplanner voor het onderhoudsteam van kasteel Rosendael, als echte
web-app met gedeelde opslag: iedereen logt in, ziet dezelfde planning en
wijzigingen zijn meteen bij iedereen zichtbaar.

Gebouwd volgens het vierlagenmodel:

| Laag | Dienst | Taak |
| --- | --- | --- |
| Frontend | React + TypeScript + Vite (deze code) | Wat het team ziet, in de browser en als PWA op het beginscherm |
| Versiebeheer | GitHub | Kluis met alle versies van de code; werken op een branch, `main` is de echte versie |
| Hosting | Vercel | Bouwt bij elke wijziging automatisch de site en zet die online, met testlink per branch |
| Backend / opslag | Supabase | Inloggen (e-mail/wachtwoord), database en realtime updates, zonder eigen server |

Repository: `github.com/RRSoftwareNL/onderhoudsplanner-rozendaal` (persoonlijk GitHub-account van Rob).

## Wat kan de app?

- **Inloggen** via Supabase Auth (e-mail/wachtwoord). Alleen ingelogde
  teamleden kunnen iets zien of wijzigen. Wie via een uitnodigingslink
  (verstuurd door een beheerder vanuit tabblad **Team**) of een
  herstellink binnenkomt, krijgt eerst
  het scherm **Kies een wachtwoord** (minimaal 8 tekens, twee keer
  invullen) en gaat daarna de planner in. Op het inlogscherm staat
  **Wachtwoord vergeten?**: daarmee vraag je per e-mail een link aan om
  een nieuw wachtwoord te kiezen (de melding is altijd dezelfde, zodat
  niet te zien is of een adres een account heeft). Ingelogd kun je je
  wachtwoord wijzigen onderaan het tabblad **Team** bij
  **Mijn wachtwoord**. Voorwaarde: in Supabase staan onder
  **Authentication → URL Configuration** de Site URL en Redirect URLs op
  het adres van de planner (zie stap 4, punt 5).
- **Beheerders**: alleen beheerders kunnen teamleden en meetpunten
  toevoegen, wijzigen, verwijderen of importeren. Iedereen met een
  account kan alles bekijken en werkzaamheden en meterstanden bewerken.
  Een beheerder herken je aan de badge **Beheerder**; in het tabblad
  Team kan een beheerder een teamlid **medebeheerder** maken of de
  beheerdersrechten weer intrekken (met bevestiging), zowel op de kaart
  van het teamlid zelf als in de sectie **Beheerders** met alle
  accounts. Dat kan alleen als het teamlid een account heeft met
  hetzelfde e-mailadres; nodig hem of haar anders eerst uit met de
  knop **Stuur uitnodiging** op de kaart van het teamlid.
  De laatste beheerder kan zichzelf niet degraderen. Bestaande
  projecten draaien eenmalig [`supabase/admin.sql`](supabase/admin.sql)
  in de SQL Editor en maken daarna de eerste beheerder aan met
  `update public.profiles set is_admin = true where email = '...';`
  (eigen e-mailadres invullen; volledige instructie staat bovenaan
  `admin.sql`). Nieuwe installs krijgen dit al via `schema.sql`, maar
  ook dan moet de eerste beheerder eenmalig zo worden aangewezen.
- **Melding bij een nieuw account**: beheerders zien in het tabblad
  **Team** de sectie **Nieuwe accounts**, met een rode teller op het
  tabblad. Daarin staan accounts van de afgelopen 14 dagen en accounts
  waarvan het e-mailadres nog niet bij een teamlid in de teamlijst
  staat. De lijst werkt realtime bij (Supabase realtime op
  `profiles`). Met de knop **Zet browsermeldingen aan** krijgt een
  beheerder op dat apparaat ook een browsermelding zodra er een nieuw
  account bijkomt terwijl de planner openstaat; daarvoor moet de
  browser meldingen toestaan. Bestaande projecten draaien eenmalig
  [`supabase/melding-nieuw-account.sql`](supabase/melding-nieuw-account.sql)
  om `created_at` en realtime op `profiles` zeker te stellen. Een
  **E-mailmelding alleen naar beheerders** staat klaar als Edge
  Function in
  [`supabase/functions/notify-new-account/`](supabase/functions/notify-new-account/index.ts):
  een Database Webhook op `public.profiles` (INSERT) roept hem aan,
  hij haalt de beheerders vers uit `profiles` (`is_admin = true`) en
  mailt alleen hen via Resend (gratis tier). Eenmalig zelf instellen:
  Resend-account + API-sleutel + geverifieerd domein, functie
  deployen via het Supabase-dashboard, secrets `RESEND_API_KEY`,
  `EMAIL_FROM` en `WEBHOOK_SECRET` zetten, webhook aanmaken met
  header `x-webhook-secret`. Exacte stappen staan bovenaan
  `supabase/melding-nieuw-account.sql`; er staan geen sleutels of
  adressen in de code. Zonder geverifieerd domein kan Resend alleen
  naar het eigen Resend-accountadres mailen.
- **Overzicht**: te laat, vandaag en komende 7 dagen, plus de laatste
  meteropname per soort.
- **Planning**: werkzaamheden met plek, categorie, datum, prioriteit,
  geschatte duur, herhaling (inclusief maandelijks op de 1e donderdag),
  notities en **meerdere personen per klus**. Afronden met één tik;
  een terugkerende klus wordt automatisch opnieuw ingepland met dezelfde
  groep. Zoeken en filteren op status en teamlid.
- **Groeilijst**: aan te pakken klussen zonder datum, om later in te
  plannen. Iedereen met een account kan klussen toevoegen en bewerken
  (titel, plek, categorie, prioriteit, geschatte duur, notities; wie het
  toevoegde en wanneer staat erbij); verwijderen kan alleen een beheerder
  of de toevoeger zelf. Zoeken, filteren op status/categorie en sorteren
  op prioriteit of datum toegevoegd. Met **Inplannen** maak je er een
  echte werkzaamheid van (datum en teamleden kiezen, gegevens worden
  overgenomen); het item wordt dan als ingepland gemarkeerd met een
  koppeling naar die werkzaamheid. Met **Print groeilijst** print je een
  A4-lijst (logo links, open klussen gesorteerd op prioriteit, kolommen
  klus/plek/prioriteit/notities en lege regels om met pen bij te
  schrijven). Bestaande Supabase-projecten draaien eenmalig
  [`supabase/groeilijst.sql`](supabase/groeilijst.sql) in de SQL Editor,
  eerst in het testproject en daarna live (nieuwe installs krijgen de
  tabel al via `schema.sql`).
- **Foto's bij een klus**: bij elke werkzaamheid en elk groeilijst-item
  kunnen maximaal **3 foto's** worden gezet (**📷 Foto's toevoegen**;
  meerdere bestanden tegelijk kiezen kan, de teller toont `x/3`, elke
  foto heeft een eigen **Foto weg**-knop; max 10 MB per foto,
  JPG/PNG/WebP/GIF). De foto's staan als miniaturen op de kaart en
  openen groot bij aanklikken. Foto's staan in een afgeschermde
  Supabase-opslag (bucket `klusfotos`, alleen ingelogde teamleden); in
  de tabel staan alleen de paden (`photo_paths`, met `photo_path` als
  eerste foto/terugval voor een bestaande enkele foto). Bij inplannen
  van een groeilijst-item gaan alle foto's mee naar de werkzaamheid
  (als eigen kopieën); bij een terugkerende klus gaan de foto's ook
  als eigen kopieën mee naar de volgende keer.
  **Eenmalige SQL-stap (checklist):** draai
  [`supabase/foto-3.sql`](supabase/foto-3.sql) één keer in de Supabase
  SQL Editor (alleen live; idempotent, mag veilig opnieuw, en staat op
  zichzelf — het oudere `supabase/foto.sql` hoeft niet eerst). Het
  script zet een bestaande enkele foto over naar `photo_paths` en
  dwingt in de database maximaal 3 foto's af. Tot dat script is
  gedraaid werkt de planner gewoon door en blijft een bestaande enkele
  foto zichtbaar; er past dan één foto bij een klus en een tweede of
  derde foto lukt pas na het script.
- **Bestanden bij een klus**: bij elke werkzaamheid en elk
  groeilijst-item kunnen maximaal **3 bestanden** worden gezet
  (**📎 Bestand toevoegen**; PDF, Word, Excel, tekst of CSV, max
  10 MB per bestand, teller `x/3`, elk bestand een eigen
  **Bestand weg**-knop). Klikken op de bestandsnaam opent het bestand
  in een nieuw tabblad. Bestanden staan in een afgeschermde
  Supabase-opslag (bucket `klusbestanden`, alleen ingelogde
  teamleden); in de tabel staan alleen de paden
  (`attachment_paths`). Bij inplannen van een groeilijst-item en bij
  een terugkerende klus gaan de bestanden als eigen kopieën mee.
  **Eenmalige SQL-stap:** draai
  [`supabase/bestand.sql`](supabase/bestand.sql) één keer in de
  Supabase SQL Editor (alleen live; idempotent). Tot dat script is
  gedraaid werkt de planner gewoon door; alleen een bestand
  toevoegen lukt dan nog niet en de app meldt dat.
- **Meterstanden**: gas (m³), elektriciteit (kWh), water (m³), warmte
  (GJ), legionella doorspoelen (ja/nee, duur, watertemperatuur) en
  temperatuur (°C). Bestaande Supabase-projecten draaien eenmalig
  [`supabase/warmte.sql`](supabase/warmte.sql) om warmte in de database
  toe te staan (eerst in het testproject, daarna live; nieuwe installs
  krijgen dit al via `schema.sql`).
  Alles wordt maandelijks opgenomen, normaal op de **1e donderdag van de
  maand**. De planning is daarbij leidend: staat de meteropname-klus in de
  planning op een aangepaste datum, dan tonen de kop, het overzicht, dit
  tabblad, de opnamelijst en het week-/maandoverzicht die geplande datum
  (met vermelding dat het een aangepaste datum is), in plaats van de
  berekende 1e donderdag. Staat er geen meteropname-klus in de planning,
  dan geldt de gewone 1e-donderdagregel. De app waarschuwt als de opname
  van de afgelopen (geplande) opnamedag ontbreekt en rekent het verbruik
  sinds de vorige stand op dezelfde plek uit. Komma-invoer werkt
  (bijv. `61,5`).
  Met de knop **Exporteer naar Excel** in dit tabblad download je alle
  opnames als `.xlsx`-bestand
  (`meterstanden-kasteel-rozendaal-JJJJ-MM-DD.xlsx`), gesorteerd op datum
  en soort, met verbruik sinds de vorige stand op dezelfde plek en het
  sleutelnummer en de sleutelkleur van het meetpunt als die zijn vastgelegd.
  Met **Print opnamelijst** print je een A4-lijst om met pen langs de
  meters en tappunten te lopen, met per meetpunt het sleutelnummer en de
  sleutelkleur van de toegangsruimte/meterkast en de vorige stand erbij
  als die bekend is.
  **Jaarlijst meterstanden (GLK)**: bovenaan het tabblad Meterstanden staat de
jaarlijst in het format van de facilitaire afdeling van GLK
(Noordvleugel/Kasteel/Orangerie/Kerk, 83 regels). Invoer per maand op
telefoon/tablet (x of ?? mag), met sleutel en kleur uit de maandlijst 2027 bij de opnameregels (eenmalig `supabase/sleutels-jaarlijst.sql`; GLK-export zonder sleutels), export als
`Rosendael_meterstanden_jaarlijst_JJJJ.xlsx` in hetzelfde format; de lijst
groeit elke maand verder. Met **Print printlijst JJJJ (met sleutels)** print je dezelfde 83 regels als printlijst voor het bovenaan gekozen jaar en de gekozen maand (A4 liggend, met sleutel/kleur, vorige stand en lege invulkolom); die wordt uit de app-data gemaakt, er hoeft geen los bestand te worden geüpload. Eenmalig aanzetten met `supabase/jaarlijst.sql`
(zet ook de standen van 2026 klaar).

Bestaande standen importeer je met **Importeer meterstanden uit Excel**
  (.xlsx of .csv, eerste werkblad). Drie indelingen worden herkend:
  **lang** (kolommen Datum, Soort, Plek, Stand, eventueel Eenheid,
  Opgenomen door en Notities), **breed** (datums in de eerste kolom, per
  meetpunt een kolom; de soort wordt uit de koptekst afgeleid en is in het
  voorbeeldscherm per kolom aan te passen) en **maandkolommen**
  (meetpunten als rijen, maanden zoals `jan-26` als koppen; alleen maand
  en jaar bekend betekent de 1e donderdag van die maand). Datums mogen
  Excel-datums, `dd-mm-jjjj`, `dd/mm/jjjj`, `jjjj-mm-dd` of Nederlandse
  maandnamen zijn; getallen mogen komma of punt hebben. De app toont eerst
  een voorbeeld met aantal, periode, soorten, overgeslagen rijen/cellen en
  duplicaten (zelfde soort + plek + datum worden overgeslagen); pas na
  bevestiging wordt er geïmporteerd. Ontbrekende meetpunten worden
  automatisch aangemaakt.
- **Meetpunten**: de vaste opnameplekken (meters, legionella-
  controleplekken, temperatuurplekken) beheer je in het tabblad
  Meterstanden, handmatig of via **Importeer meetpunten uit Excel**
  (.xlsx of .csv). Per meetpunt kunnen het **sleutelnummer** en de
  **sleutelkleur** van de toegangsruimte of meterkast worden vastgelegd
  (genummerde, gekleurde sleutels); nummer en kleur staan in de
  meetpuntenlijst (met gekleurd bolletje), op de printbare opnamelijst en
  in de Excel-export van de meterstanden. De kleur is vrije tekst met
  suggesties (rood, blauw, groen, geel, zwart, wit, oranje, paars, grijs,
  bruin). Excel-indeling: eerste rij koppen
  `Soort, Plek, Eenheid, Norm, Sleutelnummer, Sleutelkleur, Notities`
  (alleen Soort en Plek zijn verplicht; kopnamen mogen ook Categorie,
  Locatie, Ruimte of Omschrijving heten, voor het sleutelnummer ook
  Sleutel of Key, en voor de sleutelkleur ook Kleur). Soort: gas,
  elektriciteit, water, warmte (ook stadsverwarming of GJ), legionella
  of temperatuur. De app toont eerst een voorbeeld met herkende en
  overgeslagen rijen; pas na bevestiging wordt er geïmporteerd.
  Bestaande punten (zelfde soort + plek) worden bijgewerkt, nooit
  dubbel toegevoegd. De printbare opnamelijst en de
  keuzelijst bij het invoeren gebruiken de meetpunten uit de database
  (de jaarlijst van Kasteel Rosendael telt 83 punten); staan er nog
  geen in, dan geldt een korte standaardlijst.
  Bestaande Supabase-projecten draaien eenmalig
  [`supabase/meetpunten.sql`](supabase/meetpunten.sql) in de SQL Editor
  om de meetpunten-tabel aan te maken (nieuwe installs krijgen hem al
  via `schema.sql`). Bestaat de meetpunten-tabel al, draai dan eenmalig
  [`supabase/sleutels.sql`](supabase/sleutels.sql) om de kolom
  `sleutelnummer` toe te voegen, en
  [`supabase/sleutelkleur.sql`](supabase/sleutelkleur.sql) om de kolom
  `sleutelkleur` toe te voegen (eerst in het testproject, daarna live).
- **Team**: teamleden beheren met rol en optioneel e-mailadres en
  telefoonnummer (klikbare mail-/bellinks). Toevoegen, wijzigen en
  verwijderen kan alleen een beheerder; anderen zien de lijst alleen.
- **Teamlid uitnodigen**: alleen beheerders zien in tabblad **Team**
  het formulier **Nodig teamlid uit** (e-mailadres, optioneel naam en
  rol; met naam komt het teamlid meteen in de teamlijst) en op de
  kaart van een teamlid zonder account de knop **Stuur uitnodiging**.
  Het aanmelden hoeft daarvoor nooit open te staan: de Edge Function
  [`supabase/functions/invite-member/`](supabase/functions/invite-member/index.ts)
  controleert server-side dat de aanvrager beheerder is
  (`profiles.is_admin`) en stuurt daarna via de Supabase Auth Admin
  API (`inviteUserByEmail`) de uitnodiging, met terugkeerlink naar de
  planner waar het teamlid zelf een wachtwoord kiest. Een
  niet-beheerder ziet de knoppen niet en kan de functie ook niet via
  een directe aanroep gebruiken. Eenmalig deployen per Supabase-
  project (test én live) staat hieronder bij "Teamleden uitnodigen
  zonder aanmelden open te zetten". Is de functie nog niet
  gedeployed, dan zegt de planner dat netjes en kun je tijdelijk
  uitnodigen via Supabase **Authentication → Users → Invite user**.
- **Week / maand**: kant-en-klare tekst om te kopiëren en door te sturen,
  een knop **Mail naar team** en een printknop (**Print weekoverzicht**
  of **Print maandoverzicht**). **Mail naar team** opent een venster met
  het overzicht opgemaakt zoals het printvoorbeeld (logo links, tabellen).
  Omdat mailto geen HTML kan meenemen, gaat het overzicht via het
  klembord: **Kopieer opgemaakt overzicht** zet de HTML-opmaak op het
  klembord (ClipboardItem, met gewone tekst als terugval als de browser
  dat niet ondersteunt), **Open mailprogramma** opent je eigen
  mailprogramma (mailto) met alle teamleden met een e-mailadres in BCC
  (adressen niet zichtbaar voor elkaar), onderwerp "Weekoverzicht
  Kasteel Rosendael <periode>" of "Maandoverzicht Kasteel Rosendael
  <maand jaar>" en een korte aanhef; je plakt het overzicht eronder
  (Ctrl+V), controleert de mail en verstuurt hem zelf. Heeft geen
  teamlid een e-mailadres, dan zegt de planner dat netjes en blijft
  **Open mailprogramma** uitgeschakeld. De printknop toont eerst een schermvoorbeeld van precies de
  A4-lijst die geprint wordt, met knoppen **Afdrukken** en **Sluiten**;
  pas bij **Afdrukken** opent het printvenster. De lijst heeft het logo
  links, de periode, te late en geplande klussen met datum, plek,
  teamleden en prioriteit, afgeronde klussen en het meterstandenblok.
  Het weekoverzicht bevat daarnaast een blok **Nog open zonder datum en
  groeilijst** met alleen de open klussen zonder datum en de open
  groeilijst-items (toekomstige geplande klussen staan er niet in), en
  afgeronde klussen van vorige week en deze week tot nu. Het maandoverzicht heeft een
  kiesbare maand (vorige/volgende), tellingen
  (gepland/afgerond/te laat), geplande en afgeronde klussen van die
  maand en het meterstandenblok met de opnamedag (1e donderdag) van
  die maand.
- **Weer**: live voorspelling voor Rozendaal via
  [Open-Meteo](https://open-meteo.com/), opgehaald in de browser (geen
  sleutel of database nodig): actueel weer, duiding voor buitenwerk op
  het landgoed, vandaag per dagdeel, komende 24 uur, weekvoorspelling
  en zonmomenten. Wind in de voorspelling staat als term met
  windkracht in Beaufort en richting; de actuele meting toont ook
  km/u. Ververst bij openen, daarna elke 15 minuten, en direct met de
  knop **Vernieuwen**. De knop **📰 Het weer voor vandaag** opent in de
  app zelf een eigen ochtendkrant voor het onderhoudsteam, live gemaakt
  uit dezelfde voorspelling voor Rozendaal (kop, dagdelen, morgen en deze
  week), met printknop om alleen de krant op papier of als PDF te zetten.
  Bij opslaan als PDF stelt de browser als bestandsnaam
  `Weer-Kasteel-Rosendael-<datum>.pdf` voor (datum als JJJJ-MM-DD).
  In hetzelfde tabblad staat ook de officiële
  [Windy.com](https://www.windy.com/)-kaart rond Kasteel Rosendael, met
  laagknoppen **Wind**, **Regen** en **Temperatuur**; die laadt alleen
  als het tabblad Weer open is.
- **Realtime**: past een teamlid iets aan, dan ziet de rest het binnen een
  seconde, zonder verversen.
- **PWA**: op iPhone en Android op het beginscherm te zetten, als app
  zonder app store.
- **Privacy & Cookieverklaring**: onderaan elk scherm (ook het
  inlogscherm) staat in de voetnoot de link **Privacy &
  Cookieverklaring**. Die opent een venster in
  het Nederlands met welke gegevens de planner bewaart, waarvoor, wie erbij
  kan, waar ze staan (Supabase in EU-regio Ierland eu-west-1, Vercel host
  alleen de website, GitHub alleen de code), hoe lang ze bewaard blijven
  en hoe een teamlid inzage, correctie of verwijdering vraagt via een
  beheerder. Zie ook "Privacy en cookies in het kort" hieronder.

## De volledige route: van nul naar online

Je hebt drie gratis accounts nodig. Maak ze zelf aan; deel wachtwoorden
nooit via chat of e-mail.

### Stap 1 — Supabase (database en inloggen)

1. Ga naar [supabase.com](https://supabase.com), maak een account en start
   een **New project**. Kies als regio bijvoorbeeld **Frankfurt
   (eu-central-1)** en bedenk een sterk databasewachtwoord (bewaar het in
   je wachtwoordmanager; de app heeft het niet nodig).
2. Open in het dashboard de **SQL Editor** → **New query**, plak de hele
   inhoud van [`supabase/schema.sql`](supabase/schema.sql) en klik op
   **Run**. Daarmee staan de tabellen (`profiles`, `team_members`,
   `tasks`, `task_assignees`, `backlog_items`, `meter_readings`,
   `meter_points`), de beveiliging
   (Row Level Security: alleen ingelogde teamleden) en realtime klaar.
   Het script is veilig om nog een keer te draaien.
   Maak daarna jezelf beheerder: maak eerst je account aan in de app,
   log één keer in en draai in de SQL Editor
   `update public.profiles set is_admin = true where email = '...';`
   met je eigen e-mailadres. Zonder beheerder kan niemand teamleden of
   meetpunten beheren. (Bestaat je project al van vóór de
   beheerdersfunctie, draai dan eerst
   [`supabase/admin.sql`](supabase/admin.sql) en daarna dezelfde regel.)
   Wil je niet met een lege planning beginnen, draai daarna ook
   [`supabase/seed-startklussen.sql`](supabase/seed-startklussen.sql):
   dat zet de meteropname op donderdag 7 januari 2027 en de tien vaste
   klussen klaar (datum en teamleden kies je zelf in de app). Ook dat
   script is veilig om nog een keer te draaien.
3. Ga naar **Project Settings → API** en noteer:
   - **Project URL** → wordt `VITE_SUPABASE_URL`
   - **anon public** key → wordt `VITE_SUPABASE_ANON_KEY`

   De anon key mag in de browser staan; de beveiliging zit in de
   Row Level Security-regels. Zet **nooit** de `service_role` key in de
   app, in `.env` of in Vercel.
4. Bepaal wie zich mag aanmelden: **Authentication → Providers → Email**.
   Wil je dat alleen uitgenodigde teamleden een account krijgen, zet dan
   **Allow new users to sign up** uit en nodig teamleden uit vanuit de
   planner (tabblad **Team**, alleen beheerders; eenmalig de Edge
   Function `invite-member` deployen, zie hieronder) of via
   **Authentication → Users → Invite user**. Laat je aanmelden open staan,
   dan kan iedereen met de link een account maken en meekijken — voor
   contactgegevens van het team is uitnodigen de veiligere keuze.

### Stap 2 — Lokaal draaien (optioneel, om te testen)

```bash
npm install
cp .env.example .env   # vul daarna de twee Supabase-waarden in .env in
npm run dev
```

Open de link die Vite toont (meestal http://localhost:5173). Zonder
ingevulde `.env` toont de app een uitlegpagina in plaats van te crashen.
Productiebuild controleren: `npm run build`.

### Stap 3 — GitHub (versiebeheer)

1. Maak een account op [github.com](https://github.com) als je die nog
   niet hebt.
2. Maak een nieuwe, **private** repository, bijvoorbeeld
   `onderhoudsplanner-rozendaal`. Vink geen README/.gitignore aan; die
   zitten al in dit project.
3. Koppel deze map aan de repository en push:

```bash
git remote add origin https://github.com/JOUW-NAAM/onderhoudsplanner-rozendaal.git
git branch -M main
git push -u origin main
```

Het `.env`-bestand staat in `.gitignore` en gaat dus niet mee naar GitHub.
Controleer dat altijd even vóór je pusht.

### Stap 4 — Vercel (hosting)

1. Maak een account op [vercel.com](https://vercel.com) en koppel het aan
   je GitHub-account.
2. Kies **Add New → Project** en importeer de repository
   `onderhoudsplanner-rozendaal`. Vercel herkent Vite automatisch
   (build command `npm run build`, output `dist`).
3. Zet vóór de eerste deploy onder **Environment Variables** dezelfde twee
   waarden als in je `.env`:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
4. Klik op **Deploy**. Daarna staat de planner online op een
   `*.vercel.app`-adres. Elke wijziging die je naar GitHub pusht, wordt
   automatisch opnieuw gebouwd; een aparte branch krijgt een eigen
   testlink (preview) en pas samenvoegen met `main` maakt het live.
5. Zet daarna in Supabase onder **Authentication → URL Configuration**
   de **Site URL** op je Vercel-adres (bijvoorbeeld
   `https://onderhoudsplanner-rozendaal.vercel.app`, zonder `/` aan het
   einde) en voeg datzelfde adres met `/**` erachter toe aan
   **Redirect URLs**. Doe dit vóór je het eerste account aanmaakt of
   teamleden uitnodigt: anders wijst de bevestigingslink in de e-mail
   naar `localhost:3000` in plaats van naar de planner.
6. Optioneel: koppel in Vercel een eigen domeinnaam, bijvoorbeeld
   `onderhoud.kasteelrozendaal.nl` (alleen als dat domein van jullie is).
   Pas daarna ook de Site URL en Redirect URLs in Supabase aan naar dat
   domein.

### Stap 5 — Team aan boord

1. Nodig de teamleden uit vanuit de planner (tabblad **Team** →
   **Nodig teamlid uit**, alleen als beheerder; deploy eerst eenmalig
   de Edge Function `invite-member`, zie hieronder), of in Supabase
   (**Authentication → Users → Invite user**).
   Een uitgenodigd teamlid klikt op de link in de e-mail, kiest in de
   planner een wachtwoord en kan daarna voortaan gewoon inloggen.
   Wachtwoord kwijt? Op het inlogscherm staat **Wachtwoord vergeten?**.
2. Stuur ze de Vercel-link. Op de telefoon: open de link in de browser en
   kies **Zet op beginscherm** (iPhone: deelknop; Android: menu), dan
   voelt het als een app.
3. Voeg als beheerder in het tabblad **Team** de teamleden toe (met
   optioneel e-mail en telefoon), plan de eerste werkzaamheden en voer
   op de eerstvolgende 1e donderdag de meterstanden in. Wil je dat
   iemand anders ook teamleden en meetpunten mag beheren, maak die
   persoon dan beheerder in de sectie **Beheerders** in dat tabblad.

## Teamleden uitnodigen zonder aanmelden open te zetten

Bij mutaties in het team hoeft **Allow new users to sign up** nooit
weer open. Laat het aanmelden dicht staan en nodig nieuwe teamleden
uit vanuit de planner. Dat kan altijd, ook als zelf aanmelden uit
staat, omdat de uitnodiging via de Supabase Auth Admin API gaat.

Eenmalig inrichten, eerst in het testproject en daarna in het live
project:

1. Open in Supabase het project (eerst
   "testomgeving onderhoud kasteel Rozendaal", later het live project).
2. Ga naar **Edge Functions → Deploy a new function → Via editor**.
3. Naam: `invite-member`. Plak de hele code uit
   [`supabase/functions/invite-member/index.ts`](supabase/functions/invite-member/index.ts)
   en klik **Deploy**.
4. Laat bij deze functie **Verify JWT aan** staan. (Bij
   `notify-new-account` moet hij juist uit, omdat een webhook belt;
   hier belt een ingelogde beheerder.) De functie controleert daarna
   zelf ook nog dat de aanvrager beheerder is (`profiles.is_admin`),
   dus een niet-beheerder kan er ook via een directe aanroep niet bij.
5. Er zijn geen secrets om in te vullen: `SUPABASE_URL` en
   `SUPABASE_SERVICE_ROLE_KEY` zet Supabase zelf klaar in de Edge
   Function-omgeving. De service_role key hoort alleen daar,
   server-side; zet hem nooit in de browser, in Vercel of in GitHub.
6. Controleer onder **Authentication → URL Configuration** dat de
   planner in de Redirect URLs staat (live:
   `https://onderhoudsplanner-rozendaal.vercel.app/**`; in het
   testproject de vaste testlink met `/**`). Staat het adres er niet
   bij, dan valt de uitnodigingslink terug op de Site URL.
7. Test in de testomgeving: log in als beheerder, ga naar tabblad
   **Team** en nodig een testadres uit met **Nodig teamlid uit**.
   Controleer dat de e-mail aankomt (ook spammap; afzender is
   Supabase) en dat de link het scherm **Kies een wachtwoord** opent.
   Doe daarna dezelfde stappen in het live project.

Daarna is uitnodigen dagelijks werk voor een beheerder:

- Nieuw teamlid: tabblad **Team** → **Nodig teamlid uit** met
  e-mailadres en eventueel naam en rol. Met naam komt het teamlid
  meteen in de teamlijst.
- Staat iemand al in de teamlijst maar nog zonder account: knop
  **Stuur uitnodiging** op zijn of haar kaart.
- Link verlopen of e-mail kwijt: stuur opnieuw een uitnodiging naar
  hetzelfde adres met het formulier, zolang het account nog niet is
  bevestigd. Bestaat het account al, dan zegt de planner dat; het
  teamlid kan dan inloggen of via **Wachtwoord vergeten?** een nieuw
  wachtwoord kiezen.
- Vertrekt een teamlid: verwijder hem of haar uit de teamlijst in
  tabblad **Team** en verwijder of deactiveer daarna het account in
  Supabase (**Authentication → Users** → gebruiker → verwijderen).
  Zo kan die persoon niet meer inloggen. Afgeronde klussen en
  meterstanden blijven in de historie staan.

## Testomgeving: eerst testen, dan live

Wijzigingen gaan eerst naar de branch `test`. Elke push naar `test` bouwt
in Vercel automatisch een Preview-deployment met een eigen link; alleen
`main` werkt de live planner bij. De testomgeving gebruikt een apart
Supabase-testproject, zodat de echte planning en meterstanden tijdens
testen nooit worden geraakt. In de kop staat dan een rode badge
**TESTOMGEVING** (automatisch op elk adres dat niet het live adres is, of
via `VITE_APP_ENV=test` in de Preview-variabelen van Vercel).

Eenmalig inrichten (tweede gratis Supabase-project, `schema.sql` draaien,
Preview-variabelen in Vercel, testaccount) staat stap voor stap in
[`supabase/testomgeving.md`](supabase/testomgeving.md). Let op: zet de
Preview-variabelen naar het testproject vóór je in de Preview gaat
klikken, anders wijst die nog naar de live database.

## Kosten

Voor een onderhoudsteam past alles in de gratis lagen van Supabase,
GitHub en Vercel. Let op de grenzen van die gratis lagen (bijvoorbeeld
databasegrootte en bandbreedte); bij normaal teamgebruik kom je daar
niet aan. Een eigen domeinnaam is het enige dat geld kan kosten.

## Projectstructuur

```
index.html                  startpagina, PWA-manifest-koppeling
public/                     logo, kasteelfoto, manifest.webmanifest
src/App.tsx                 alle schermen (overzicht, planning, groeilijst, meters, team, week/maand)
src/lib.ts                  types en datumhulpen (o.a. 1e donderdag)
src/supabase.ts             Supabase-koppeling uit .env
src/styles.css              opmaak (logo links, kasteelfoto in de kop)
supabase/schema.sql         tabellen + Row Level Security + realtime
supabase/admin.sql          beheerders voor bestaande projecten (eenmalig)
supabase/meetpunten.sql     meetpunten-tabel voor bestaande projecten
supabase/sleutels.sql       sleutelnummer-kolom voor bestaande projecten (eenmalig)
supabase/sleutelkleur.sql    sleutelkleur-kolom voor bestaande projecten (eenmalig, test + live)
supabase/sleutels-jaarlijst.sql sleutels/kleur uit maandlijst 2027 bij jaarlijstpunten (eenmalig, live)
supabase/groeilijst.sql     groeilijst-tabel voor bestaande projecten (eenmalig, test + live)
supabase/foto.sql           oude enkele foto bij klussen/groeilijst (vervangen door foto-3.sql)
supabase/foto-3.sql         max. 3 foto's bij klussen/groeilijst: photo_paths + bucket klusfotos (eenmalig, live)
supabase/bestand.sql        max. 3 bestanden (PDF e.d.) bij klussen/groeilijst: attachment_paths + bucket klusbestanden (eenmalig, live)
supabase/melding-nieuw-account.sql  melding bij nieuw account + e-mailstappen
supabase/functions/notify-new-account/  Edge Function: mail alleen aan beheerders
supabase/functions/invite-member/  Edge Function: teamlid uitnodigen (alleen beheerder)
supabase/testomgeving.md    testomgeving inrichten (test-branch + testdatabase)
.env.example                voorbeeld voor de twee Supabase-waarden
```

## Veiligheid in het kort

- De database is direct vanuit de browser bereikbaar; de Row Level
  Security-regels in `supabase/schema.sql` zijn de echte beveiliging:
  alleen ingelogde gebruikers kunnen lezen en schrijven, teamleden
  en meetpunten wijzigen kan alleen een beheerder
  (`profiles.is_admin`), en een groeilijst-klus verwijderen kan alleen
  een beheerder of de toevoeger zelf. Niemand kan zichzelf vanuit de app beheerder
  maken; dat kan alleen een bestaande beheerder of direct via SQL in
  het Supabase-dashboard.
- De `anon` key is bedoeld om in de browser te staan. De
  `service_role` key omzeilt alle beveiliging en hoort nergens in de
  browser, in Vercel of in GitHub thuis; alleen de Edge Functions
  gebruiken hem server-side, waar Supabase hem zelf klaarzet. De
  uitnodigfunctie `invite-member` controleert vóór gebruik dat de
  aanvrager beheerder is.
- Contactgegevens van teamleden staan in de database en zijn alleen
  zichtbaar voor ingelogde teamleden. Deel ze niet buiten het team.
- Wachtwoorden van teamleden beheert Supabase; niemand hoeft ze te delen.

## Privacy en cookies in het kort

Dezelfde uitleg staat in de app zelf, onder
**Privacy & Cookieverklaring** in de voetnoot van elk scherm (ook het inlogscherm). Het is een praktische
verklaring voor het team, geen juridisch document.

- **Welke gegevens**: naam en e-mailadres voor het account, eventueel
  telefoonnummer en rol in de teamlijst, en de inhoud van de planner
  (werkzaamheden, groeilijst, maximaal drie foto's per klus of
  groeilijst-item, meterstanden, meetpunten, sleutelnummers
  en sleutelkleuren).
  Alleen voor de planning van het onderhoudsteam; geen verkoop, geen
  advertenties.
- **Cookies**: de planner zelf gebruikt alleen functionele cookies
  en/of functionele browseropslag (localStorage) om in te loggen, de
  sessie te bewaren en de gekozen Windy-laag te onthouden. Geen
  tracking-, analyse- of advertentiecookies van de planner en geen
  profielvorming. Alleen de Windy-kaart kan eigen cookies zetten zodra
  het tabblad Weer wordt geopend. Wie deze functionele opslag
  blokkeert of verwijdert, kan niet inloggen of ingelogd blijven.
- **Wie kan erbij**: alleen ingelogde teamleden zien alles; alleen
  beheerders beheren teamleden en meetpunten.
- **Supabase** bewaart database, accounts en de foto's bij klussen en
  groeilijst-items (afgeschermde opslag, alleen ingelogde teamleden)
  in de EU-regio Ierland
  (eu-west-1) en is verwerker met verwerkersovereenkomst en
  EU-contractclausules. Database, accounts en back-ups blijven in die
  regio; technische logs en support kunnen daarbuiten vallen.
- **Vercel** host alleen de website en verwerkt technische gegevens
  zoals IP-adres en serverlogs, primair in de VS, onder het EU-VS Data
  Privacy Framework. Het gratis Hobby-plan heeft geen formele
  verwerkersovereenkomst van Vercel; wie dat formeler wil, neemt Vercel
  Pro.
- **GitHub** bevat alleen de programmacode: geen teamgegevens, geen
  sleutels of wachtwoorden. De repository privé zetten is netter, zodat
  ook de code niet openbaar is.
- **Open-Meteo en Windy.com** leveren alleen het weer in het tabblad
  Weer, opgehaald in de browser voor de vaste plek Rozendaal. Er gaan
  geen teamgegevens mee. De Windy-kaart laadt alleen als dat tabblad
  open is; Windy ontvangt dan het IP-adres en kan eigen cookies zetten.
- **Bewaartermijn en rechten**: gegevens blijven zolang ze nodig zijn
  voor de planning en de historie. Inzage, correctie of verwijdering
  vraagt een teamlid aan een beheerder of coördinator; die verwijdert
  zo nodig account en teamgegevens.

> Test-branch: de vaste testlink is https://onderhoudsplanner-rozendaal-git-test-onderhoud-rozendaal.vercel.app/ (alleen op deze branch).
