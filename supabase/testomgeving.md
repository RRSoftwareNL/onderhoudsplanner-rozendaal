# Testomgeving voor de onderhoudsplanner

Zo test je wijzigingen eerst in een aparte omgeving, voordat ze live gaan
voor het team. De testomgeving heeft een eigen webadres én een eigen
database. Wat je in de testomgeving doet, raakt de echte planning en
meterstanden nooit.

## Hoe het werkt

| | Test | Live |
|---|---|---|
| Git-branch | `test` | `main` |
| Webadres | Vercel Preview-link (eigen URL per push) | https://onderhoudsplanner-rozendaal.vercel.app |
| Database | apart Supabase-testproject | het bestaande Supabase-project |
| Herkenning | rode badge **TESTOMGEVING** in de kop | geen badge |

- Elke push naar de branch `test` bouwt automatisch een Preview-deployment
  in Vercel met een eigen link. Die link kun je openen en rondsturen om te
  laten meekijken.
- Alleen een push naar (of samenvoegen met) `main` werkt de live planner bij.
- De badge **TESTOMGEVING** verschijnt automatisch op elk adres dat niet
  het live adres is, en ook als `VITE_APP_ENV=test` is ingesteld.

## Eenmalig inrichten: Supabase-testproject

Dit doe je één keer zelf in de browser; het duurt ongeveer tien minuten.

1. Ga naar [supabase.com](https://supabase.com) en log in met hetzelfde
   account als het live project.
2. Klik op **New project**. Naam bijvoorbeeld
   `onderhoudsplanner-rozendaal-test`, kies een databasewachtwoord
   (bewaar het in je wachtwoordmanager, niet in de chat) en regio
   **West EU (Ireland)** of **Central EU (Frankfurt)**. Het gratis plan is
   genoeg. Let op: in het gratis plan kun je twee actieve projecten hebben;
   live + test past dus precies.
3. Wacht tot het project klaar is. Open **SQL Editor → New query**, plak de
   volledige inhoud van `supabase/schema.sql` uit deze repository en klik
   op **Run**. Dat maakt alle tabellen, de beveiliging (RLS, inclusief
   beheerders) en realtime aan. De losse bestanden `admin.sql`,
   `meetpunten.sql` en `sleutels.sql` zijn voor het testproject niet nodig;
   `schema.sql` bevat alles al.
4. Zet testdata klaar (optioneel maar handig): draai in dezelfde SQL Editor
   ook `supabase/seed-startklussen.sql`. Dan staan de meteropname en de tien
   vaste klussen er al in, net als live.
5. Ga naar **Project Settings → API** en noteer van het **testproject**:
   - **Project URL** (eindigt op `.supabase.co`, zonder `/rest/v1/`)
   - **anon public** key (de lange sleutel die met `eyJ` begint)
   Zet nooit de `service_role` key in Vercel of in code.

## Eenmalig inrichten: Vercel Preview-variabelen

Zonder deze stap wijst de Preview nog naar de **live** database. Doe dit
dus vóór je in de testomgeving gaat klikken.

1. Ga naar [vercel.com](https://vercel.com), open het project
   `onderhoudsplanner-rozendaal` en ga naar
   **Settings → Environment Variables**.
2. Er staan al twee variabelen voor productie (`VITE_SUPABASE_URL` en
   `VITE_SUPABASE_ANON_KEY`). Laat die staan.
3. Voeg dezelfde twee namen opnieuw toe, maar kies bij **Environments**
   alleen **Preview** (niet Production) en vul de waarden van het
   **testproject** in:
   - `VITE_SUPABASE_URL` = Project URL van het testproject
   - `VITE_SUPABASE_ANON_KEY` = anon public key van het testproject
   Kies als type **Config** (niet Secret), net als bij productie.
4. Voeg ook toe, alleen voor **Preview**:
   - `VITE_APP_ENV` = `test`
   Daarmee toont de testomgeving altijd de badge TESTOMGEVING.
5. Ga naar **Deployments**, open de nieuwste Preview van branch `test` en
   klik op **Redeploy** (of push iets kleins naar `test`), zodat de nieuwe
   variabelen worden meegenomen.

## Testaccount maken

1. Open de Preview-link van branch `test`. Controleer: staat er
   **TESTOMGEVING** in de kop? Dan zit je goed.
2. Maak een account aan met je eigen e-mailadres (of een testadres) en kies
   een wachtwoord. Dit account bestaat alleen in het testproject; je live
   wachtwoord werkt hier niet en andersom ook niet.
3. Maak jezelf beheerder in het testproject: Supabase-dashboard van het
   **testproject** → **SQL Editor** → draai
   `update public.profiles set is_admin = true where email = 'jouw@email.nl';`
   met het e-mailadres van je testaccount.
4. Ververs de Preview-pagina; je ziet de badge **Beheerder** naast
   TESTOMGEVING en kunt nu teamleden, meetpunten en sleutelnummers testen,
   Excel importeren, enzovoort.
5. Uitnodigings- en herstellinks in de testomgeving: zet in het testproject
   onder **Authentication → URL Configuration** de **Site URL** op de
   Preview-link en voeg die link met `/**` erachter toe aan
   **Redirect URLs**. Preview-links veranderen per push; gebruik voor
   uitnodigingstests eventueel de vaste branch-link die Vercel toont
   (iets als `onderhoudsplanner-rozendaal-git-test-....vercel.app`) en zet
   die in de Redirect URLs met `/**`.

## Dagelijks gebruik

1. Wijziging testen: push naar branch `test`, open de Preview-link uit
   Vercel (of uit de GitHub-controles bij de commit) en test met het
   testaccount. Alles wat je invoert blijft in de testdatabase.
2. Goedgekeurd: voeg `test` samen met `main` (of push dezelfde wijziging
   naar `main`). Vercel bouwt dan automatisch de live planner bij.
3. Databasewijziging nodig (nieuwe kolom of tabel)? Draai het SQL-bestand
   eerst in het testproject, test, en draai het daarna pas in het live
   project. Zo blijft live altijd werken als er iets misgaat.

## Veiligheid

- Productiegegevens worden tijdens testen nooit geraakt, zolang de
  Preview-variabelen naar het testproject wijzen. Controleer bij twijfel de
  badge TESTOMGEVING én of je testdata ziet in plaats van de echte planning.
- Zet echte teamleden niet in de testdatabase met hun echte telefoonnummer
  als dat niet nodig is; test met verzonnen namen.
- De anon key van het testproject mag in Vercel staan (Config, Preview).
  De `service_role` key en het databasewachtwoord horen nergens in code,
  Vercel of chat thuis.
