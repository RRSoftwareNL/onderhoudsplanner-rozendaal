-- ============================================================================
-- Melding bij een nieuw account — onderhoudsplanner Kasteel Rozendaal
-- ============================================================================
-- Wat dit bestand WEL doet (veilig om te draaien, ook nog een keer):
--   1. Zorgt dat public.profiles een created_at-kolom heeft, zodat de
--      planner kan tonen wanneer een account is aangemaakt.
--   2. Zet public.profiles in de realtime-publicatie, zodat beheerders
--      een nieuw account meteen zien in het tabblad Team, sectie
--      "Nieuwe accounts" (met teller op het tabblad), en een
--      browsermelding krijgen als de planner openstaat en meldingen
--      in de browser zijn toegestaan.
--
-- E-mailmelding, alleen naar beheerders (Robs keuze):
--   Dit SQL-bestand verstuurt zelf geen e-mail. De e-mailroute staat
--   klaar als Edge Function in supabase/functions/notify-new-account/.
--   Bij elk nieuw profiel haalt die functie de e-mailadressen van
--   alle beheerders vers uit profiles (is_admin = true) en stuurt
--   alleen aan hen een mail via Resend. Er staan geen sleutels of
--   adressen in de code; sleutels gaan als secrets in Supabase.
--
--   Eenmalig instellen door Rob:
--   1. Resend (gratis tier): maak een account op resend.com, maak een
--      API-sleutel aan en verifieer je eigen domein (Domains -> Add
--      domain, DNS-records overnemen). Zonder geverifieerd domein kan
--      Resend alleen mailen naar het e-mailadres van je eigen
--      Resend-account (afzender onboarding@resend.dev); voor mail aan
--      alle beheerders is een geverifieerd domein nodig.
--   2. Supabase -> Edge Functions -> Deploy a new function -> Via
--      editor. Naam: notify-new-account. Plak de inhoud van
--      supabase/functions/notify-new-account/index.ts en deploy.
--      Zet bij de functie "Verify JWT" uit: de beveiliging is het
--      webhook-geheim in stap 4, geen inlogtoken.
--   3. Supabase -> Edge Functions -> Secrets: voeg toe
--        RESEND_API_KEY = de API-sleutel uit stap 1
--        EMAIL_FROM     = Onderhoudsplanner <planner@jouwdomein.nl>
--        WEBHOOK_SECRET = een lang zelfbedacht geheim
--      (PLANNER_URL mag erbij als de planner ooit een ander adres
--      krijgt; standaard is het Vercel-adres.)
--   4. Supabase -> Database -> Webhooks -> Create a new hook:
--        tabel public.profiles, gebeurtenis alleen INSERT,
--        type HTTP Request, methode POST,
--        URL = de functie-URL uit stap 2
--              (https://<project>.supabase.co/functions/v1/notify-new-account),
--        header x-webhook-secret = dezelfde waarde als WEBHOOK_SECRET.
--   5. Test eerst in de testomgeving met een testaccount; controleer
--      dat alleen de beheerders mail krijgen. Herhaal daarna stap 2-4
--      in het live project met dezelfde of een eigen Resend-sleutel.
--
--   Muse kan geen e-mail sturen zonder deze koppeling; tot hij is
--   ingesteld is de melding in de planner zelf (sectie Nieuwe
--   accounts + browsermelding) de route die werkt.
-- ============================================================================

alter table public.profiles
  add column if not exists created_at timestamptz not null default now();

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename = 'profiles'
  ) then
    alter publication supabase_realtime add table public.profiles;
  end if;
end;
$$;

-- Controle: aantal accounts en het nieuwste account.
select
  count(*) as aantal_accounts,
  max(created_at) as nieuwste_account_op
from public.profiles;
