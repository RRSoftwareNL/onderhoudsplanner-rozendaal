import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Session } from '@supabase/supabase-js';
import {
  initialAuthLinkFailed,
  initialAuthLinkType,
  supabase,
  supabaseConfigured,
} from './supabase';
import {
  CATEGORIES,
  METER_LABELS,
  METER_UNITS,
  RECURRENCE_LABELS,
  addDaysISO,
  formatDateNL,
  formatNumberNL,
  isFirstThursday,
  lastPlannedReadingDay,
  mondayOfWeek,
  plannedReadingDay,
  plannedReadingDayFrom,
  plannedReadingDayInMonth,
  nextRecurrenceDate,
  parseISODate,
  parseNumberInput,
  toISODate,
  todayISO,
  type BacklogItem,
  type BacklogStatus,
  type MeterKind,
  type MeterPoint,
  type MeterReading,
  type PlannedReadingDay,
  type Priority,
  type Profile,
  type Recurrence,
  type Task,
  type TaskAssignee,
  type TeamMember,
} from './lib';
import {
  parseCsv,
  parseMeterReadingsImport,
  type MeterImportPreview,
} from './meterImport';
import WeatherTab from './WeatherTab';
import JaarlijstSection from './JaarlijstSection';

// Testomgeving herkennen: expliciet via VITE_APP_ENV=test (in Vercel alleen
// voor Preview zetten) of automatisch op elke host die niet de live planner
// is, zoals een Vercel-previewlink. Zo verwart niemand test met live.
const LIVE_HOSTNAME = 'onderhoudsplanner-rozendaal.vercel.app';
export const isTestEnvironment =
  import.meta.env.VITE_APP_ENV === 'test' ||
  (typeof window !== 'undefined' && window.location.hostname !== LIVE_HOSTNAME);

type Tab = 'overzicht' | 'planning' | 'groeilijst' | 'meters' | 'team' | 'weekoverzicht' | 'weer';

const TABS: { id: Tab; label: string }[] = [
  { id: 'overzicht', label: 'Overzicht' },
  { id: 'planning', label: 'Planning' },
  { id: 'groeilijst', label: 'Groeilijst' },
  { id: 'meters', label: 'Meterstanden' },
  { id: 'team', label: 'Team' },
  { id: 'weekoverzicht', label: 'Week / maand' },
  { id: 'weer', label: 'Weer' },
];

// Foutmeldingen netjes in het Nederlands, ook RLS-weigeringen van Supabase
// (die komen als Engels object binnen, niet als Error).
function friendlyError(err: unknown, fallback: string): string {
  const obj = (err ?? {}) as { message?: string; code?: string };
  const message = err instanceof Error ? err.message : (obj.message ?? '');
  if (
    obj.code === '42501' ||
    /row-level security|permission denied|violates row-level/i.test(message)
  ) {
    return 'Je hebt hiervoor geen rechten. Alleen een beheerder kan dit aanpassen.';
  }
  if (/duplicate key|already exists/i.test(message)) {
    return 'Dit bestaat al in de planner (dubbele invoer).';
  }
  return message || fallback;
}


// Supabase-authfouten in het Nederlands vertalen.
function friendlyAuthError(err: unknown, fallback: string): string {
  const obj = (err ?? {}) as { message?: string; code?: string };
  const message = err instanceof Error ? err.message : (obj.message ?? '');
  if (/invalid login credentials/i.test(message)) {
    return 'E-mailadres of wachtwoord klopt niet.';
  }
  if (/email not confirmed/i.test(message)) {
    return 'Bevestig eerst je e-mailadres via de link in je mailbox en log daarna in.';
  }
  if (/user already registered|already been registered/i.test(message)) {
    return 'Er bestaat al een account met dit e-mailadres. Log in of gebruik "Wachtwoord vergeten?".';
  }
  if (/signups? not allowed|signup.*disabled/i.test(message)) {
    return 'Zelf aanmelden staat uit. Vraag een beheerder om je uit te nodigen.';
  }
  if (/new password should be different|same as the old password/i.test(message)) {
    return 'Kies een ander wachtwoord dan je huidige wachtwoord.';
  }
  if (/password should be at least|weak password|password is too weak/i.test(message)) {
    return 'Dit wachtwoord is te zwak. Kies een langer wachtwoord (minimaal 8 tekens).';
  }
  if (/auth session missing|session.*missing|not authenticated|jwt expired|invalid.*token|otp.*expired|expired/i.test(message)) {
    return 'Deze link is verlopen of al gebruikt. Vraag een nieuwe uitnodiging aan of gebruik "Wachtwoord vergeten?" op het inlogscherm.';
  }
  if (/rate limit|too many requests|over_email_send_rate_limit/i.test(message)) {
    return 'Te veel pogingen achter elkaar. Wacht even en probeer het daarna opnieuw.';
  }
  if (/failed to fetch|network/i.test(message)) {
    return 'Verbinding met de server mislukt. Controleer je internetverbinding en probeer het opnieuw.';
  }
  if (/invalid email|unable to validate email/i.test(message)) {
    return 'Dit e-mailadres lijkt niet te kloppen. Controleer het en probeer opnieuw.';
  }
  return fallback;
}

// Formulier om een (nieuw) wachtwoord te kiezen: gebruikt na een
// uitnodigings-/herstellink en bij "Mijn wachtwoord wijzigen" in Team.
function PasswordForm({
  submitLabel,
  onDone,
}: {
  submitLabel: string;
  onDone?: () => void;
}) {
  const [password, setPassword] = useState('');
  const [passwordAgain, setPasswordAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!supabase) return;
    setError(null);
    setDone(false);
    if (password.length < 8) {
      setError('Kies een wachtwoord van minimaal 8 tekens.');
      return;
    }
    if (password !== passwordAgain) {
      setError('De twee wachtwoorden zijn niet gelijk. Vul ze opnieuw in.');
      return;
    }
    setBusy(true);
    try {
      const { error: err } = await supabase.auth.updateUser({ password });
      if (err) throw err;
      setPassword('');
      setPasswordAgain('');
      setDone(true);
      onDone?.();
    } catch (err) {
      setError(friendlyAuthError(err, 'Wachtwoord opslaan mislukt. Probeer het opnieuw.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="form">
      <label>
        Nieuw wachtwoord
        <input
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      <label>
        Herhaal het wachtwoord
        <input
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
          value={passwordAgain}
          onChange={(e) => setPasswordAgain(e.target.value)}
        />
      </label>
      <p className="muted">Minimaal 8 tekens. Bewaar het op een veilige plek.</p>
      {error && <p className="alert alert-error">{error}</p>}
      {done && <p className="alert alert-ok">Je wachtwoord is opgeslagen.</p>}
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {busy ? 'Bezig…' : submitLabel}
      </button>
    </form>
  );
}

// Scherm na een uitnodigingslink (invite) of herstellink (recovery):
// eerst een wachtwoord kiezen, daarna pas de planner in.
function ChoosePasswordPage({
  session,
  linkType,
  onDone,
  onSkip,
}: {
  session: Session;
  linkType: string | null;
  onDone: () => void;
  onSkip: () => void;
}) {
  return (
    <div className="page">
      <Header session={null} />
      <main className="content narrow">
        <section className="card">
          <h2>Kies een wachtwoord</h2>
          <p className="muted">
            {linkType === 'recovery'
              ? 'Je hebt een nieuwe inloglink aangevraagd. Kies hieronder een nieuw wachtwoord voor je account'
              : 'Welkom bij de onderhoudsplanner van kasteel Rosendael. Kies hieronder een wachtwoord voor je account'}
            {session.user.email ? (
              <>
                {' '}
                (<strong>{session.user.email}</strong>)
              </>
            ) : null}
            . Daarmee kun je voortaan gewoon inloggen.
          </p>
          <PasswordForm submitLabel="Wachtwoord opslaan en naar de planner" onDone={onDone} />
          <button type="button" className="linklike" onClick={onSkip}>
            Later instellen
          </button>
          <p className="muted">
            Sla je dit over, dan kun je je wachtwoord alsnog instellen via het tabblad Team,
            zolang je ingelogd blijft.
          </p>
        </section>
      </main>
      <PrivacyFooter />
    </div>
  );
}

// Eigen wachtwoord wijzigen, onderaan het tabblad Team.
function ChangePasswordSection() {
  const [open, setOpen] = useState(false);
  return (
    <section className="card">
      <h2>Mijn wachtwoord</h2>
      {!open ? (
        <>
          <p className="muted">Je kunt hier je eigen inlogwachtwoord wijzigen.</p>
          <button type="button" className="btn" onClick={() => setOpen(true)}>
            Wachtwoord wijzigen
          </button>
        </>
      ) : (
        <PasswordForm submitLabel="Nieuw wachtwoord opslaan" />
      )}
    </section>
  );
}

function Header({
  session,
  isAdmin,
  onSignOut,
  readingDate,
}: {
  session: Session | null;
  isAdmin?: boolean;
  onSignOut?: () => void;
  // Geplande opnamedatum uit de planning; alleen bekend na inloggen.
  // Zonder planning tonen we geen datum, in plaats van een berekende
  // 1e donderdag die door een aangepaste planning kan kloppen noch passen.
  readingDate?: string;
}) {
  return (
    <header className="hero">
      <div className="hero-inner">
        <img
          className="logo"
          src="/logo-geldersch-landschap-kasteelen.png"
          alt="Geldersch Landschap & Kasteelen"
          width={222}
          height={120}
        />
        <div className="hero-text">
          <h1>
            Onderhoud Kasteel Rosendael
            {isTestEnvironment && (
              <span className="badge badge-test" title="Dit is de testomgeving, niet de live planner">
                TESTOMGEVING
              </span>
            )}
          </h1>
          {isTestEnvironment && (
            <p className="test-warning">
              Let op: dit is de testomgeving. Wijzigingen hier staan niet in de live planner.
            </p>
          )}
          <p>
            {new Date().toLocaleDateString('nl-NL', {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
              year: 'numeric',
            })}
            {readingDate && (
              <>
                {' · '}eerstvolgende meteropname: {formatDateNL(readingDate)}
              </>
            )}
          </p>
        </div>
        {session && onSignOut && (
          <div className="hero-user">
            <span>
              {session.user.email}
              {isAdmin && <span className="badge badge-admin">Beheerder</span>}
            </span>
            <button type="button" className="btn btn-ghost" onClick={onSignOut}>
              Uitloggen
            </button>
          </div>
        )}
      </div>
    </header>
  );
}

// ---------------------------------------------------------------------------
// Voetnoot met Privacy & Cookieverklaring (zichtbaar op elk scherm, ook inloggen)
// ---------------------------------------------------------------------------
function PrivacyFooter() {
  const [open, setOpen] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <>
      <footer className="footer">
        Onderhoudsteam kasteel Rosendael · gegevens zijn alleen zichtbaar voor ingelogde
        teamleden. ·{' '}
        <button type="button" className="footer-link" onClick={() => setOpen(true)}>
          Privacy &amp; Cookieverklaring
        </button>
      </footer>
      {open && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <div
            className="modal privacy-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="privacy-title"
          >
            <div className="modal-head">
              <h2 id="privacy-title">Privacy &amp; Cookieverklaring</h2>
              <button
                ref={closeRef}
                type="button"
                className="btn btn-small"
                onClick={() => setOpen(false)}
              >
                Sluiten
              </button>
            </div>
            <p className="muted">
              Laatst bijgewerkt: 30 december 2026. Dit is een praktische verklaring voor het
              onderhoudsteam van kasteel Rosendael, geen juridisch document.
            </p>

            <h3>Welke gegevens bewaren we?</h3>
            <p>
              Alleen wat nodig is om samen het onderhoud te plannen: je naam en e-mailadres
              voor je account, eventueel je telefoonnummer en rol als die in de teamlijst zijn
              ingevuld, en de inhoud van de planner zelf — werkzaamheden, wie een klus doet of
              heeft afgerond, klussen op de groeilijst, maximaal drie foto's en drie bestanden (bijvoorbeeld een PDF) per
              klus of groeilijst-item die daarbij zijn gezet, meterstanden en legionella-controles,
              meetpunten en sleutelnummers. Je wachtwoord wordt door Supabase beveiligd
              bewaard; niemand van het team kan het zien.
            </p>

            <h3>Waarvoor gebruiken we ze?</h3>
            <p>
              Uitsluitend voor de planning van het onderhoudsteam van kasteel Rosendael:
              werkzaamheden verdelen en afronden, meterstanden bijhouden, elkaar kunnen
              bereiken en overzichten maken voor het team en de coördinatoren. Gegevens worden
              niet verkocht en niet gebruikt voor advertenties.
            </p>

            <h3>Wie kan erbij?</h3>
            <p>
              Alleen ingelogde teamleden. Iedereen met een account ziet dezelfde planning,
              teamlijst en meterstanden. Alleen beheerders kunnen teamleden en meetpunten
              toevoegen, wijzigen of verwijderen en iemand medebeheerder maken. Deel
              contactgegevens van teamleden niet buiten het team.
            </p>

            <h3>Waar staan de gegevens?</h3>
            <ul>
              <li>
                <strong>Supabase</strong> bewaart de database, de accounts en de foto's en bestanden bij
                klussen en groeilijst-items (in een afgeschermde opslag die alleen ingelogde
                teamleden kunnen zien). Onze projecten
                staan in de EU-regio Ierland (eu-west-1). Supabase is verwerker met een
                verwerkersovereenkomst en EU-contractclausules; database, accounts en
                back-ups blijven in de gekozen regio. Technische logs en support kunnen
                daarbuiten vallen.
              </li>
              <li>
                <strong>Vercel</strong> host alleen de website. Vercel verwerkt technische
                gegevens zoals IP-adres en serverlogs, primair in de Verenigde Staten, onder
                het EU-VS Data Privacy Framework. We gebruiken het gratis Hobby-plan; daarvoor
                geldt geen formele verwerkersovereenkomst van Vercel.
              </li>
              <li>
                <strong>GitHub</strong> bevat alleen de programmacode van de planner — geen
                teamgegevens en geen sleutels of wachtwoorden.
              </li>
              <li>
                <strong>Open-Meteo</strong> levert de weersvoorspelling in het tabblad Weer.
                Je browser haalt die rechtstreeks op voor de vaste plek Rozendaal; er gaan
                geen teamgegevens mee, alleen het technische verzoek zelf (zoals je
                IP-adres).
              </li>
              <li>
                <strong>Windy.com</strong> levert de interactieve weerkaart in het tabblad
                Weer. Die kaart laadt alleen als je dat tabblad opent. Windy ontvangt dan
                je IP-adres en kan eigen cookies zetten; er gaan geen teamgegevens mee.
              </li>
            </ul>

            <h3>Hoe lang bewaren we ze?</h3>
            <p>
              Zolang ze nodig zijn voor de planning en de historie daarvan, bijvoorbeeld
              afgeronde klussen en meterstanden. Stop je in het team, dan kan een beheerder je
              account en je gegevens uit de teamlijst verwijderen.
            </p>

            <h3>Je rechten</h3>
            <p>
              Je kunt een beheerder of coördinator vragen om inzage in je gegevens, om ze te
              corrigeren of om ze te verwijderen. Klopt je naam, e-mailadres of telefoonnummer
              niet meer, geef dat dan door, dan wordt het aangepast.
            </p>

            <h3>Cookies en browseropslag</h3>
            <p>
              De planner zelf gebruikt alleen functionele cookies en/of functionele opslag
              in je browser (localStorage) die nodig zijn om in te loggen, je sessie te
              bewaren, de planner veilig te laten werken en je gekozen Windy-laag te
              onthouden. De planner zet geen tracking-, analyse- of advertentiecookies en
              maakt geen profiel van je. Alleen de Windy-kaart in het tabblad Weer kan,
              zodra je dat tabblad opent, eigen cookies van Windy zetten. Blokkeer of verwijder je deze functionele cookies of
              browseropslag, dan kun je niet inloggen of ingelogd blijven en werkt de planner
              niet goed; je wordt dan uitgelogd of komt niet verder dan het inlogscherm.
            </p>

            <h3>Vragen?</h3>
            <p>
              Neem contact op met een beheerder of coördinator van het onderhoudsteam. Verandert
              er iets in hoe we met gegevens omgaan, dan werken we deze verklaring bij en
              passen we de datum hierboven aan.
            </p>
          </div>
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Nog geen Supabase gekoppeld: nette uitleg in plaats van een crash.
// ---------------------------------------------------------------------------
function SetupPage() {
  return (
    <div className="page">
      <Header session={null} />
      <main className="content">
        <section className="card">
          <h2>Nog één stap: Supabase koppelen</h2>
          <p>
            Deze planner bewaart alle gegevens in een online database bij Supabase, zodat het
            hele onderhoudsteam dezelfde planning ziet en wijzigingen meteen bij iedereen
            zichtbaar zijn. De koppeling is nog niet ingesteld, daarom zie je deze uitleg in
            plaats van de planner.
          </p>
          <ol className="steps">
            <li>
              Maak een gratis account op <strong>supabase.com</strong> en start een nieuw
              project (regio bijvoorbeeld Frankfurt).
            </li>
            <li>
              Open in het Supabase-dashboard de <strong>SQL Editor</strong>, plak de inhoud van{' '}
              <code>supabase/schema.sql</code> uit dit project en klik op <strong>Run</strong>.
              Daarmee staan de tabellen, de beveiliging en realtime klaar.
            </li>
            <li>
              Ga naar <strong>Project Settings → API</strong> en kopieer de{' '}
              <strong>Project URL</strong> en de <strong>anon public</strong> key.
            </li>
            <li>
              Lokaal: kopieer <code>.env.example</code> naar <code>.env</code> en vul daar{' '}
              <code>VITE_SUPABASE_URL</code> en <code>VITE_SUPABASE_ANON_KEY</code> in.
              Online: zet dezelfde twee waarden in Vercel onder{' '}
              <strong>Settings → Environment Variables</strong> en deploy opnieuw.
            </li>
            <li>
              Nodig daarna de teamleden uit via <strong>Authentication → Users → Invite user</strong>{' '}
              in Supabase. Alleen ingelogde teamleden kunnen de planning zien en wijzigen.
            </li>
          </ol>
          <p className="muted">
            De volledige route, inclusief GitHub en Vercel, staat in de README van dit project.
            De anon key mag in de browser staan; zet nooit de service_role key in de app.
          </p>
        </section>
      </main>
      <PrivacyFooter />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Inloggen / aanmelden
// ---------------------------------------------------------------------------
function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState<'inloggen' | 'aanmelden' | 'vergeten'>('inloggen');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(
    initialAuthLinkFailed
      ? 'Deze link is verlopen of al gebruikt. Vraag een nieuwe uitnodiging aan, of vraag hieronder via "Wachtwoord vergeten?" een nieuwe inloglink aan.'
      : null,
  );

  async function submitForgot(e: React.FormEvent) {
    e.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: window.location.origin,
      });
    } catch {
      // Bewust dezelfde melding als bij succes: zo is niet te zien
      // of een e-mailadres wel of niet een account heeft.
    } finally {
      setBusy(false);
      setMessage(
        'Als er een account met dit e-mailadres bestaat, is er een e-mail verstuurd met een link om een nieuw wachtwoord te kiezen. Kijk ook in je spammap.',
      );
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      if (mode === 'inloggen') {
        const { error: err } = await supabase.auth.signInWithPassword({ email, password });
        if (err) throw err;
      } else {
        const { data, error: err } = await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: window.location.origin },
        });
        if (err) throw err;
        if (!data.session) {
          setMessage(
            'Account aangemaakt. Bevestig eerst je e-mailadres via de link in je mailbox en log daarna in.',
          );
          setMode('inloggen');
        }
      }
    } catch (err) {
      setError(friendlyAuthError(err, 'Er ging iets mis. Probeer het opnieuw.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <Header session={null} />
      <main className="content narrow">
        <section className="card">
          <h2>
            {mode === 'inloggen'
              ? 'Inloggen'
              : mode === 'aanmelden'
                ? 'Account aanmaken'
                : 'Wachtwoord vergeten'}
          </h2>
          <p className="muted">
            {mode === 'vergeten'
              ? 'Vul je e-mailadres in. Je krijgt dan een link om een nieuw wachtwoord te kiezen.'
              : 'Alleen voor het onderhoudsteam van kasteel Rosendael. Na het inloggen ziet iedereen dezelfde planning, teamleden en meterstanden.'}
          </p>
          {mode === 'vergeten' ? (
            <form onSubmit={submitForgot} className="form">
              <label>
                E-mailadres
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
              {error && <p className="alert alert-error">{error}</p>}
              {message && <p className="alert alert-ok">{message}</p>}
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'Bezig…' : 'Stuur mij een inloglink'}
              </button>
            </form>
          ) : (
          <form onSubmit={submit} className="form">
            <label>
              E-mailadres
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
            <label>
              Wachtwoord
              <input
                type="password"
                required
                minLength={6}
                autoComplete={mode === 'inloggen' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            {error && <p className="alert alert-error">{error}</p>}
            {message && <p className="alert alert-ok">{message}</p>}
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Bezig…' : mode === 'inloggen' ? 'Inloggen' : 'Account aanmaken'}
            </button>
          </form>
          )}
          {mode === 'inloggen' && (
            <button
              type="button"
              className="linklike"
              onClick={() => {
                setError(null);
                setMessage(null);
                setMode('vergeten');
              }}
            >
              Wachtwoord vergeten?
            </button>
          )}
          <button
            type="button"
            className="linklike"
            onClick={() => {
              setError(null);
              setMessage(null);
              setMode(mode === 'inloggen' ? 'aanmelden' : 'inloggen');
            }}
          >
            {mode === 'inloggen'
              ? 'Nog geen account? Maak er een aan'
              : 'Al een account? Log in'}
          </button>
        </section>
      </main>
      <PrivacyFooter />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Gegevens laden + realtime
// ---------------------------------------------------------------------------
interface PlannerData {
  profiles: Profile[];
  isAdmin: boolean;
  adminMissing: boolean;
  members: TeamMember[];
  tasks: Task[];
  assignees: TaskAssignee[];
  readings: MeterReading[];
  meterPoints: MeterPoint[];
  meterPointsMissing: boolean;
  backlog: BacklogItem[];
  backlogMissing: boolean;
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
}

function usePlannerData(session: Session | null): PlannerData {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [adminMissing, setAdminMissing] = useState(false);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [assignees, setAssignees] = useState<TaskAssignee[]>([]);
  const [readings, setReadings] = useState<MeterReading[]>([]);
  const [meterPoints, setMeterPoints] = useState<MeterPoint[]>([]);
  const [meterPointsMissing, setMeterPointsMissing] = useState(false);
  const [backlog, setBacklog] = useState<BacklogItem[]>([]);
  const [backlogMissing, setBacklogMissing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reloadSeq = useRef(0);
  const reload = useCallback(async () => {
    if (!supabase) return;
    // Alleen de laatst gestarte herlaadactie mag de gegevens zetten:
    // realtime en een eigen verversing na bijv. foto-upload lopen vaak
    // tegelijk, en een ouder antwoord dat later binnenkomt zou de net
    // toegevoegde foto weer laten verdwijnen.
    const seq = ++reloadSeq.current;
    const [prof, m, t, a, r, mp, bl] = await Promise.all([
      supabase
        .from('profiles')
        .select('id, email, display_name, is_admin, created_at')
        .order('email'),
      supabase.from('team_members').select('*').order('name'),
      supabase.from('tasks').select('*').order('due_date', { ascending: true, nullsFirst: false }),
      supabase.from('task_assignees').select('*'),
      supabase
        .from('meter_readings')
        .select('*')
        .order('reading_date', { ascending: false })
        .order('created_at', { ascending: false }),
      supabase.from('meter_points').select('*').order('soort').order('plek'),
      supabase
        .from('backlog_items')
        .select('*')
        .order('created_at', { ascending: false }),
    ]);
    if (seq !== reloadSeq.current) return;
    // Ontbreekt de is_admin-kolom nog (admin.sql niet gedraaid), dan
    // blijft de planner werken, maar kan niemand teamleden of meetpunten
    // beheren tot een beheerder is aangewezen.
    if (prof.error) {
      const fallback = await supabase
        .from('profiles')
        .select('id, email, display_name, created_at')
        .order('email');
      setAdminMissing(true);
      setProfiles(
        ((fallback.data ?? []) as Omit<Profile, 'is_admin'>[]).map((row) => ({
          ...row,
          is_admin: false,
        })),
      );
    } else {
      setAdminMissing(false);
      setProfiles((prof.data ?? []) as Profile[]);
    }
    const firstError = m.error ?? t.error ?? a.error ?? r.error;
    if (firstError) {
      setError(
        `Gegevens laden mislukt: ${firstError.message}. Is supabase/schema.sql al gedraaid in de SQL-editor?`,
      );
    } else {
      setError(null);
      setMembers((m.data ?? []) as TeamMember[]);
      setTasks((t.data ?? []) as Task[]);
      setAssignees((a.data ?? []) as TaskAssignee[]);
      setReadings((r.data ?? []) as MeterReading[]);
      // Ontbreekt de meetpunten-tabel nog (meetpunten.sql niet gedraaid),
      // dan blijft de rest van de planner gewoon werken met de standaardlijst.
      setMeterPointsMissing(Boolean(mp.error));
      setMeterPoints(mp.error ? [] : ((mp.data ?? []) as MeterPoint[]));
      // Ontbreekt de groeilijst-tabel nog (groeilijst.sql niet gedraaid),
      // dan blijft de rest van de planner gewoon werken.
      setBacklogMissing(Boolean(bl.error));
      setBacklog(bl.error ? [] : ((bl.data ?? []) as BacklogItem[]));
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!session || !supabase) return;
    void reload();
    // Profielen op een apart kanaal: zolang admin.sql nog niet is gedraaid
    // zit profiles nog niet in de realtime-publicatie, en dat mag de rest
    // van realtime niet raken.
    const profilesChannel = supabase
      .channel('rozendaal-profielen')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, () =>
        void reload(),
      )
      .subscribe();
    // Groeilijst apart: zolang groeilijst.sql nog niet is gedraaid zit
    // backlog_items nog niet in de realtime-publicatie.
    const backlogChannel = supabase
      .channel('rozendaal-groeilijst')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'backlog_items' }, () =>
        void reload(),
      )
      .subscribe();
    const channel = supabase
      .channel('rozendaal-planner')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks' }, () => void reload())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meter_readings' }, () =>
        void reload(),
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'team_members' }, () =>
        void reload(),
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meter_points' }, () =>
        void reload(),
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'task_assignees' }, () =>
        void reload(),
      )
      .subscribe();
    return () => {
      void supabase?.removeChannel(channel);
      void supabase?.removeChannel(profilesChannel);
      void supabase?.removeChannel(backlogChannel);
    };
  }, [session, reload]);

  const isAdmin = Boolean(
    session && profiles.some((profile) => profile.id === session.user.id && profile.is_admin),
  );
  return {
    profiles,
    isAdmin,
    adminMissing,
    members,
    tasks,
    assignees,
    readings,
    meterPoints,
    meterPointsMissing,
    backlog,
    backlogMissing,
    loading,
    error,
    reload,
  };
}

function memberNames(taskId: string, data: PlannerData): string[] {
  return data.assignees
    .filter((a) => a.task_id === taskId)
    .map((a) => data.members.find((m) => m.id === a.team_member_id)?.name)
    .filter((n): n is string => Boolean(n));
}

function signalFor(task: Task): { label: string; className: string } {
  if (task.status === 'afgerond') return { label: 'Afgerond', className: 'badge-done' };
  if (!task.due_date) return { label: 'Geen datum', className: 'badge-plain' };
  const today = todayISO();
  if (task.due_date < today) return { label: 'Te laat', className: 'badge-late' };
  if (task.due_date === today) return { label: 'Vandaag', className: 'badge-today' };
  if (task.due_date <= addDaysISO(today, 7))
    return { label: 'Binnen 7 dagen', className: 'badge-soon' };
  return { label: 'Gepland', className: 'badge-plain' };
}

// ---------------------------------------------------------------------------
// Werkzaamheden
// ---------------------------------------------------------------------------
interface TaskFormState {
  title: string;
  location: string;
  category: string;
  due_date: string;
  priority: Priority;
  duration: string;
  recurrence: Recurrence;
  notes: string;
  memberIds: string[];
}

const emptyTaskForm: TaskFormState = {
  title: '',
  location: '',
  category: 'Algemeen',
  due_date: todayISO(),
  priority: 'normaal',
  duration: '',
  recurrence: 'none',
  notes: '',
  memberIds: [],
};

function TaskForm({
  data,
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  data: PlannerData;
  initial: TaskFormState;
  submitLabel: string;
  onSubmit: (form: TaskFormState) => Promise<void>;
  onCancel: () => void;
}) {
  const [form, setForm] = useState<TaskFormState>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggleMember(id: string) {
    setForm((f) => ({
      ...f,
      memberIds: f.memberIds.includes(id)
        ? f.memberIds.filter((x) => x !== id)
        : [...f.memberIds, id],
    }));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSubmit(form);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Opslaan mislukt.');
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="form">
      <label>
        Werkzaamheid *
        <input
          required
          value={form.title}
          onChange={(e) => setForm({ ...form, title: e.target.value })}
          placeholder="Bijv. Dakgoten schoonmaken"
        />
      </label>
      <div className="grid-2">
        <label>
          Plek in/om het kasteel
          <input
            value={form.location}
            onChange={(e) => setForm({ ...form, location: e.target.value })}
            placeholder="Bijv. Oranjerie"
          />
        </label>
        <label>
          Categorie
          <select
            value={form.category}
            onChange={(e) => setForm({ ...form, category: e.target.value })}
          >
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label>
          Datum
          <input
            type="date"
            value={form.due_date}
            onChange={(e) => setForm({ ...form, due_date: e.target.value })}
          />
        </label>
        <label>
          Herhaling
          <select
            value={form.recurrence}
            onChange={(e) => setForm({ ...form, recurrence: e.target.value as Recurrence })}
          >
            {(Object.keys(RECURRENCE_LABELS) as Recurrence[]).map((r) => (
              <option key={r} value={r}>
                {RECURRENCE_LABELS[r]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Prioriteit
          <select
            value={form.priority}
            onChange={(e) => setForm({ ...form, priority: e.target.value as Priority })}
          >
            <option value="laag">Laag</option>
            <option value="normaal">Normaal</option>
            <option value="hoog">Hoog</option>
          </select>
        </label>
        <label>
          Geschatte duur (minuten)
          <input
            type="number"
            min={1}
            value={form.duration}
            onChange={(e) => setForm({ ...form, duration: e.target.value })}
            placeholder="60"
          />
        </label>
      </div>
      <fieldset className="fieldset">
        <legend>Wie doet het? (meerdere personen mogelijk)</legend>
        {data.members.length === 0 ? (
          <p className="muted">Nog geen teamleden. Voeg ze eerst toe in het tabblad Team.</p>
        ) : (
          <div className="checks">
            {data.members.map((m) => (
              <label key={m.id} className="check">
                <input
                  type="checkbox"
                  checked={form.memberIds.includes(m.id)}
                  onChange={() => toggleMember(m.id)}
                />
                {m.name}
              </label>
            ))}
          </div>
        )}
      </fieldset>
      <label>
        Notities
        <textarea
          rows={3}
          value={form.notes}
          onChange={(e) => setForm({ ...form, notes: e.target.value })}
        />
      </label>
      {error && <p className="alert alert-error">{error}</p>}
      <div className="row">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? 'Bezig…' : submitLabel}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Annuleren
        </button>
      </div>
    </form>
  );
}

function taskPayload(form: TaskFormState) {
  return {
    title: form.title.trim(),
    location: form.location.trim() || null,
    category: form.category || null,
    due_date: form.due_date || null,
    priority: form.priority,
    duration_minutes: form.duration ? Number(form.duration) : null,
    recurrence: form.recurrence,
    notes: form.notes.trim() || null,
  };
}

async function saveAssignees(taskId: string, memberIds: string[]) {
  if (!supabase) return;
  const { error: delError } = await supabase
    .from('task_assignees')
    .delete()
    .eq('task_id', taskId);
  if (delError) throw delError;
  if (memberIds.length > 0) {
    const { error } = await supabase
      .from('task_assignees')
      .insert(memberIds.map((team_member_id) => ({ task_id: taskId, team_member_id })));
    if (error) throw error;
  }
}

// ---------------------------------------------------------------------------
// Foto's bij een klus of groeilijst-item (private bucket 'klusfotos').
// Maximaal 3 foto's per klus/groeilijst-item. De foto's zelf staan in
// Supabase Storage; in de tabel staan alleen de paden (photo_paths, zie
// supabase/foto-3.sql). photo_path blijft als terugval de eerste foto,
// zodat een bestaande enkele foto (supabase/foto.sql) gewoon zichtbaar
// blijft en de app ook werkt zolang foto-3.sql nog niet is gedraaid
// (dan past er één foto bij; een tweede of derde vraagt eerst dat
// script). Tonen gaat via tijdelijke ondertekende links, zodat foto's
// alleen voor ingelogde teamleden zichtbaar zijn.
// ---------------------------------------------------------------------------
const PHOTO_BUCKET = 'klusfotos';
const PHOTO_MAX_COUNT = 3;
const PHOTO_MAX_BYTES = 10 * 1024 * 1024;
const PHOTO_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

// De foto's van een rij: photo_paths als die er is, anders de oude
// enkele photo_path als enige foto.
function effectivePhotoPaths(row: {
  photo_paths?: string[] | null;
  photo_path?: string | null;
}): string[] {
  const paths = (row.photo_paths ?? []).filter(Boolean);
  if (paths.length > 0) return paths.slice(0, PHOTO_MAX_COUNT);
  return row.photo_path ? [row.photo_path] : [];
}

function isMissingPhotoPathsColumn(error: unknown): boolean {
  const obj = (error ?? {}) as { message?: string; code?: string };
  const message = error instanceof Error ? error.message : (obj.message ?? '');
  return (
    obj.code === 'PGRST204' ||
    obj.code === '42703' ||
    (/photo_paths/i.test(message) &&
      /column|schema cache|does not exist|not find/i.test(message))
  );
}

// Fotopaden opslaan: photo_paths plus photo_path als eerste foto
// (terugval). Ontbreekt de photo_paths-kolom nog (foto-3.sql niet
// gedraaid), dan lukt één foto via de oude photo_path-kolom; meer
// foto's vragen eerst dat script.
async function savePhotoPaths(
  table: 'tasks' | 'backlog_items',
  id: string,
  paths: string[],
): Promise<void> {
  if (!supabase) throw new Error('Supabase is niet gekoppeld.');
  const capped = paths.slice(0, PHOTO_MAX_COUNT);
  const { data: updated, error } = await supabase
    .from(table)
    .update({ photo_paths: capped, photo_path: capped[0] ?? null })
    .eq('id', id)
    .select('id');
  if (!error) {
    // Een update die geen rij raakt (bijv. door toegangsregels) geeft
    // geen fout; zonder deze controle lijkt de foto opgeslagen terwijl
    // hij na verversen weer weg is.
    if (!updated || updated.length === 0) {
      throw new Error('Foto opslaan mislukt: de klus is niet bijgewerkt.');
    }
    return;
  }
  if (isMissingPhotoPathsColumn(error)) {
    if (capped.length <= 1) {
      const { data: fallbackUpdated, error: fallbackError } = await supabase
        .from(table)
        .update({ photo_path: capped[0] ?? null })
        .eq('id', id)
        .select('id');
      if (!fallbackError && fallbackUpdated && fallbackUpdated.length > 0) return;
      throw fallbackError ?? new Error('Foto opslaan mislukt: de klus is niet bijgewerkt.');
    }
    throw new Error(
      'Voor een tweede of derde foto moet eerst eenmalig supabase/foto-3.sql ' +
        'worden gedraaid in de Supabase SQL Editor.',
    );
  }
  throw error;
}

// Foto's als eigen kopieën naar een nieuwe klus kopiëren (groeilijst ->
// klus en terugkerende klus -> volgende keer), zodat een foto later bij
// de ene klus kan worden weggehaald zonder de andere te breken. Geeft de
// nieuwe paden terug; bij een fout worden de al gemaakte kopieën weer
// weggehaald en gaat de fout omhoog.
async function copyPhotosToTask(sourcePaths: string[], taskId: string): Promise<string[]> {
  if (!supabase) throw new Error('Supabase is niet gekoppeld.');
  const copied: string[] = [];
  try {
    for (const sourcePath of sourcePaths.slice(0, PHOTO_MAX_COUNT)) {
      const ext = sourcePath.split('.').pop() ?? '';
      const destPath =
        `tasks/${taskId}/${crypto.randomUUID()}.` +
        (/^[a-z0-9]+$/i.test(ext) ? ext.toLowerCase() : 'jpg');
      const { error } = await supabase.storage.from(PHOTO_BUCKET).copy(sourcePath, destPath);
      if (error) throw error;
      copied.push(destPath);
    }
    if (copied.length > 0) await savePhotoPaths('tasks', taskId, copied);
    return copied;
  } catch (err) {
    if (copied.length > 0) {
      await supabase.storage.from(PHOTO_BUCKET).remove(copied).catch(() => undefined);
    }
    throw err;
  }
}

function PhotoButton({
  photoPaths,
  folder,
  onSave,
  onChanged,
}: {
  photoPaths: string[];
  folder: string;
  onSave: (paths: string[]) => Promise<void>;
  onChanged: () => Promise<void>;
}) {
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [openPhoto, setOpenPhoto] = useState<{ path: string; url: string } | null>(null);
  const [openPhotoError, setOpenPhotoError] = useState(false);
  // Net toegevoegde/verwijderde foto's meteen tonen, zonder te wachten
  // op het herladen van alle gegevens: dat herladen loopt ook via
  // realtime en een ouder antwoord kon de nieuwe foto weer verbergen,
  // zodat een gekozen foto bij een geplande klus niet verscheen.
  const [addedPaths, setAddedPaths] = useState<string[]>([]);
  const [removedPaths, setRemovedPaths] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const displayPaths = [...photoPaths, ...addedPaths.filter((path) => !photoPaths.includes(path))]
    .filter((path) => !removedPaths.includes(path))
    .slice(0, PHOTO_MAX_COUNT);
  const pathsKey = displayPaths.join('\n');

  useEffect(() => {
    let cancelled = false;
    if (!supabase || displayPaths.length === 0) return;
    void supabase.storage
      .from(PHOTO_BUCKET)
      .createSignedUrls(displayPaths, 3600)
      .then(({ data, error }) => {
        if (cancelled || error || !data) return;
        const urls: Record<string, string> = {};
        for (const item of data) {
          if (item.path && item.signedUrl && !item.error) urls[item.path] = item.signedUrl;
        }
        setSignedUrls((current) => ({ ...current, ...urls }));
      });
    return () => {
      cancelled = true;
    };
    // pathsKey dekt de inhoud van displayPaths.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathsKey]);

  function openLargePhoto(path: string) {
    // Open meteen met de link waarmee de thumbnail al zichtbaar is.
    // Eerst wachten op een nieuwe ondertekende link maakte de klik op
    // mobiel soms schijnbaar dood als dat verzoek traag was. Ververs de
    // link daarna op de achtergrond voor het geval hij bijna verloopt.
    const url = signedUrls[path];
    if (!url) {
      window.alert('De foto is nog aan het laden. Probeer het over een paar seconden opnieuw.');
      return;
    }
    setOpenPhotoError(false);
    setOpenPhoto({ path, url });
    if (supabase) {
      void supabase.storage
        .from(PHOTO_BUCKET)
        .createSignedUrl(path, 3600)
        .then(({ data }) => {
          if (data?.signedUrl) {
            setSignedUrls((current) => ({ ...current, [path]: data.signedUrl }));
          }
        })
        .catch(() => undefined);
    }
  }

  async function handleFiles(chosenFiles: File[]) {
    if (!supabase) return;
    const remaining = PHOTO_MAX_COUNT - displayPaths.length;
    if (remaining <= 0) {
      window.alert(`Er staan al ${PHOTO_MAX_COUNT} foto's bij deze klus; dat is het maximum.`);
      return;
    }
    const files = chosenFiles.slice(0, remaining);
    if (chosenFiles.length > remaining) {
      window.alert(
        `Er passen nog ${remaining} foto('s) bij deze klus (maximaal ${PHOTO_MAX_COUNT}). ` +
          'Alleen de eerste gekozen foto(\'s) worden toegevoegd.',
      );
    }
    for (const file of files) {
      if (!file.type.startsWith('image/') || !PHOTO_TYPES[file.type]) {
        window.alert(
          "Alleen JPG-, PNG-, WebP- of GIF-foto's kunnen worden toegevoegd. " +
            'Zet een HEIC-foto van een iPhone eerst om naar JPG.',
        );
        return;
      }
      if (file.size > PHOTO_MAX_BYTES) {
        window.alert(`De foto "${file.name}" is groter dan 10 MB. Kies een kleinere foto.`);
        return;
      }
    }
    setBusy(true);
    const newPaths: string[] = [];
    try {
      for (const file of files) {
        const path = `${folder}/${crypto.randomUUID()}.${PHOTO_TYPES[file.type]}`;
        const { error: uploadError } = await supabase.storage
          .from(PHOTO_BUCKET)
          .upload(path, file, { contentType: file.type });
        if (uploadError) throw uploadError;
        newPaths.push(path);
      }
      try {
        await onSave([...displayPaths, ...newPaths]);
        setAddedPaths((current) => [...current, ...newPaths]);
      } catch (err) {
        // Paden opslaan lukte niet (bijv. foto-3.sql nog niet gedraaid):
        // de net geüploade bestanden weer weghalen, niets half achterlaten.
        await supabase.storage.from(PHOTO_BUCKET).remove(newPaths);
        throw err;
      }
      await onChanged();
    } catch (err) {
      // Supabase-fouten zijn geen Error-objecten maar hebben wel een
      // message; friendlyError haalt die eruit, zodat bijv. een
      // groeilijst-fout niet als generieke melding verdwijnt.
      const message = friendlyError(err, '');
      window.alert(
        message.includes('foto-3.sql')
          ? message
          : 'Foto toevoegen mislukt.' +
              (message ? ` Melding: ${message}` : '') +
              ' Draai zo nodig eenmalig supabase/foto-3.sql in de Supabase SQL Editor.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function removePhoto(path: string, index: number) {
    if (!supabase) return;
    if (!window.confirm(`Foto ${index + 1} bij deze klus verwijderen?`)) return;
    setBusy(true);
    try {
      await onSave(displayPaths.filter((p) => p !== path));
      setRemovedPaths((current) => [...current, path]);
      setAddedPaths((current) => current.filter((p) => p !== path));
      await supabase.storage.from(PHOTO_BUCKET).remove([path]);
      await onChanged();
    } catch (err) {
      window.alert(friendlyError(err, 'Foto verwijderen mislukt.'));
    } finally {
      setBusy(false);
    }
  }

  const full = displayPaths.length >= PHOTO_MAX_COUNT;
  return (
    <div className="klusfoto-blok">
      <p className="muted klusfoto-teller">
        Foto&apos;s: {displayPaths.length}/{PHOTO_MAX_COUNT}
      </p>
      {displayPaths.length > 0 && (
        <div className="klusfoto-rij">
          {displayPaths.map((path, index) => (
            <div className="klusfoto-item" key={path}>
              {signedUrls[path] ? (
                <button
                  type="button"
                  className="klusfoto-open"
                  title={`Foto ${index + 1} groot bekijken`}
                  onClick={() => openLargePhoto(path)}
                >
                  <img
                    className="klusfoto"
                    src={signedUrls[path]}
                    alt={`Foto ${index + 1} bij deze klus`}
                  />
                </button>
              ) : (
                <div className="klusfoto klusfoto-laden">Foto {index + 1} laden…</div>
              )}
              <button
                type="button"
                className="btn btn-small klusfoto-groot-knop"
                disabled={!signedUrls[path]}
                aria-label={`Foto ${index + 1} groot bekijken`}
                onClick={() => openLargePhoto(path)}
              >
                🔍 Foto groot
              </button>
              <button
                type="button"
                className="btn btn-small btn-danger"
                disabled={busy}
                aria-label={`Foto ${index + 1} verwijderen`}
                onClick={() => void removePhoto(path, index)}
              >
                Foto weg
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="row klusfoto-knoppen">
        <button
          type="button"
          className="btn btn-small"
          disabled={busy || full}
          onClick={() => inputRef.current?.click()}
        >
          {busy
            ? 'Bezig…'
            : full
              ? `📷 Maximum van ${PHOTO_MAX_COUNT} foto's`
              : "📷 Foto's toevoegen"}
        </button>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          // Eerst kopiëren, dan pas leegmaken: e.target.files is een
          // live FileList en wordt leeg zodra value wordt gewist.
          // Anders verdwijnt de gekozen foto vóór de upload begint
          // (Openen klikken deed dan zichtbaar niets).
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length > 0) void handleFiles(files);
        }}
      />
      {openPhoto &&
        createPortal(
          <div
            className="klusfoto-overlay"
            role="dialog"
            aria-modal="true"
            aria-label="Foto groot bekijken"
            onClick={() => setOpenPhoto(null)}
          >
            <button
              type="button"
              className="btn klusfoto-sluiten"
              onClick={(e) => {
                e.stopPropagation();
                setOpenPhoto(null);
              }}
            >
              Sluiten ✕
            </button>
            {openPhotoError ? (
              <p className="klusfoto-fout">
                De grote foto kon niet laden. Sluit dit scherm en probeer het opnieuw.
              </p>
            ) : (
              <img
                key={openPhoto.url}
                className="klusfoto-groot"
                src={openPhoto.url}
                alt="Foto bij deze klus, groot"
                onError={() => setOpenPhotoError(true)}
                onClick={(e) => e.stopPropagation()}
              />
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Bestanden bij een klus of groeilijst-item (private bucket
// 'klusbestanden', supabase/bestand.sql). Maximaal 3 bestanden, elk
// maximaal 10 MB: PDF, Word, Excel, tekst of CSV. Alleen ingelogde
// teamleden kunnen ze openen, via tijdelijke ondertekende links.
// De oorspronkelijke bestandsnaam staat achter '__' in het pad, zodat
// hij op de kaart getoond kan worden zonder extra tabel.
// ---------------------------------------------------------------------------
const ATTACHMENT_BUCKET = 'klusbestanden';
const ATTACHMENT_MAX_COUNT = 3;
const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
const ATTACHMENT_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  txt: 'text/plain',
  csv: 'text/csv',
};

function effectiveAttachmentPaths(row: { attachment_paths?: string[] | null }): string[] {
  return (row.attachment_paths ?? []).filter(Boolean).slice(0, ATTACHMENT_MAX_COUNT);
}

function attachmentName(path: string): string {
  const base = path.split('/').pop() ?? path;
  const idx = base.indexOf('__');
  return idx >= 0 ? base.slice(idx + 2) : base;
}

async function saveAttachmentPaths(
  table: 'tasks' | 'backlog_items',
  id: string,
  paths: string[],
): Promise<void> {
  if (!supabase) throw new Error('Supabase is niet gekoppeld.');
  const capped = paths.slice(0, ATTACHMENT_MAX_COUNT);
  const { data: updated, error } = await supabase
    .from(table)
    .update({ attachment_paths: capped })
    .eq('id', id)
    .select('id');
  if (error) {
    const message = friendlyError(error, '');
    if (/attachment_paths/i.test(message)) {
      throw new Error(
        'Voor bestanden moet eerst eenmalig supabase/bestand.sql worden ' +
          'gedraaid in de Supabase SQL Editor.',
      );
    }
    throw error;
  }
  if (!updated || updated.length === 0) {
    throw new Error('Bestand opslaan mislukt: de klus is niet bijgewerkt.');
  }
}

// Bestanden als eigen kopieën naar een nieuwe klus (groeilijst -> klus
// en terugkerende klus -> volgende keer), net als de foto's.
async function copyAttachmentsToTask(sourcePaths: string[], taskId: string): Promise<string[]> {
  if (!supabase) throw new Error('Supabase is niet gekoppeld.');
  const copied: string[] = [];
  try {
    for (const sourcePath of sourcePaths.slice(0, ATTACHMENT_MAX_COUNT)) {
      const destPath = `tasks/${taskId}/${crypto.randomUUID()}__${attachmentName(sourcePath)}`;
      const { error } = await supabase.storage
        .from(ATTACHMENT_BUCKET)
        .copy(sourcePath, destPath);
      if (error) throw error;
      copied.push(destPath);
    }
    if (copied.length > 0) await saveAttachmentPaths('tasks', taskId, copied);
    return copied;
  } catch (err) {
    if (copied.length > 0) {
      await supabase.storage.from(ATTACHMENT_BUCKET).remove(copied).catch(() => undefined);
    }
    throw err;
  }
}

function AttachmentButton({
  attachmentPaths,
  folder,
  onSave,
  onChanged,
}: {
  attachmentPaths: string[];
  folder: string;
  onSave: (paths: string[]) => Promise<void>;
  onChanged: () => Promise<void>;
}) {
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [addedPaths, setAddedPaths] = useState<string[]>([]);
  const [removedPaths, setRemovedPaths] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const displayPaths = [
    ...attachmentPaths,
    ...addedPaths.filter((path) => !attachmentPaths.includes(path)),
  ]
    .filter((path) => !removedPaths.includes(path))
    .slice(0, ATTACHMENT_MAX_COUNT);
  const pathsKey = displayPaths.join('\n');

  useEffect(() => {
    let cancelled = false;
    if (!supabase || displayPaths.length === 0) return;
    void supabase.storage
      .from(ATTACHMENT_BUCKET)
      .createSignedUrls(displayPaths, 3600)
      .then(({ data, error }) => {
        if (cancelled || error || !data) return;
        const urls: Record<string, string> = {};
        for (const item of data) {
          if (item.path && item.signedUrl && !item.error) urls[item.path] = item.signedUrl;
        }
        setSignedUrls((current) => ({ ...current, ...urls }));
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathsKey]);

  async function handleFiles(chosenFiles: File[]) {
    if (!supabase) return;
    const remaining = ATTACHMENT_MAX_COUNT - displayPaths.length;
    if (remaining <= 0) {
      window.alert(`Er staan al ${ATTACHMENT_MAX_COUNT} bestanden bij deze klus; dat is het maximum.`);
      return;
    }
    const files = chosenFiles.slice(0, remaining);
    if (chosenFiles.length > remaining) {
      window.alert(
        `Er passen nog ${remaining} bestand(en) bij deze klus (maximaal ${ATTACHMENT_MAX_COUNT}). ` +
          'Alleen de eerste gekozen bestand(en) worden toegevoegd.',
      );
    }
    for (const file of files) {
      const ext = (file.name.split('.').pop() ?? '').toLowerCase();
      if (!ATTACHMENT_TYPES[ext]) {
        window.alert(
          'Alleen PDF-, Word-, Excel-, tekst- of CSV-bestanden kunnen worden toegevoegd.',
        );
        return;
      }
      if (file.size > ATTACHMENT_MAX_BYTES) {
        window.alert(`Het bestand "${file.name}" is groter dan 10 MB. Kies een kleiner bestand.`);
        return;
      }
    }
    setBusy(true);
    const newPaths: string[] = [];
    try {
      for (const file of files) {
        const ext = (file.name.split('.').pop() ?? '').toLowerCase();
        const safeName =
          file.name.replace(/[^\w.\- ]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) ||
          `bestand.${ext}`;
        const path = `${folder}/${crypto.randomUUID()}__${safeName}`;
        const { error: uploadError } = await supabase.storage
          .from(ATTACHMENT_BUCKET)
          .upload(path, file, { contentType: ATTACHMENT_TYPES[ext] });
        if (uploadError) throw uploadError;
        newPaths.push(path);
      }
      try {
        await onSave([...displayPaths, ...newPaths]);
        setAddedPaths((current) => [...current, ...newPaths]);
      } catch (err) {
        await supabase.storage.from(ATTACHMENT_BUCKET).remove(newPaths);
        throw err;
      }
      await onChanged();
    } catch (err) {
      const message = friendlyError(err, '');
      window.alert(
        message.includes('bestand.sql')
          ? message
          : 'Bestand toevoegen mislukt.' +
              (message ? ` Melding: ${message}` : '') +
              ' Draai zo nodig eenmalig supabase/bestand.sql in de Supabase SQL Editor.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function removeAttachment(path: string) {
    if (!supabase) return;
    if (!window.confirm(`Bestand "${attachmentName(path)}" bij deze klus verwijderen?`)) return;
    setBusy(true);
    try {
      await onSave(displayPaths.filter((p) => p !== path));
      setRemovedPaths((current) => [...current, path]);
      setAddedPaths((current) => current.filter((p) => p !== path));
      await supabase.storage.from(ATTACHMENT_BUCKET).remove([path]);
      await onChanged();
    } catch (err) {
      window.alert(friendlyError(err, 'Bestand verwijderen mislukt.'));
    } finally {
      setBusy(false);
    }
  }

  const full = displayPaths.length >= ATTACHMENT_MAX_COUNT;
  return (
    <div className="klusbestand-blok">
      <p className="muted klusfoto-teller">
        Bestanden: {displayPaths.length}/{ATTACHMENT_MAX_COUNT}
      </p>
      {displayPaths.length > 0 && (
        <ul className="klusbestand-lijst">
          {displayPaths.map((path) => (
            <li key={path} className="klusbestand-item">
              {signedUrls[path] ? (
                <a href={signedUrls[path]} target="_blank" rel="noreferrer">
                  📄 {attachmentName(path)}
                </a>
              ) : (
                <span className="muted">📄 {attachmentName(path)} (laden…)</span>
              )}
              <button
                type="button"
                className="btn btn-small btn-danger"
                disabled={busy}
                aria-label={`Bestand ${attachmentName(path)} verwijderen`}
                onClick={() => void removeAttachment(path)}
              >
                Bestand weg
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="row klusfoto-knoppen">
        <button
          type="button"
          className="btn btn-small"
          disabled={busy || full}
          onClick={() => inputRef.current?.click()}
        >
          {busy
            ? 'Bezig…'
            : full
              ? `📎 Maximum van ${ATTACHMENT_MAX_COUNT} bestanden`
              : '📎 Bestand toevoegen'}
        </button>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept=".pdf,.doc,.docx,.xls,.xlsx,.txt,.csv,application/pdf"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length > 0) void handleFiles(files);
        }}
      />
    </div>
  );
}

function TaskCard({
  task,
  data,
  session,
}: {
  task: Task;
  data: PlannerData;
  session: Session;
}) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const signal = signalFor(task);
  const names = memberNames(task.id, data);

  async function complete() {
    if (!supabase) return;
    setBusy(true);
    try {
      const { error } = await supabase
        .from('tasks')
        .update({
          status: 'afgerond',
          completed_at: new Date().toISOString(),
          completed_by: session.user.email ?? null,
        })
        .eq('id', task.id);
      if (error) throw error;
      // Terugkerende klus automatisch opnieuw inplannen, zelfde groep mee.
      // De foto's gaan als eigen kopieën mee naar de volgende keer, zodat
      // ze daar meteen zichtbaar zijn (Rob, 30 december 2026).
      const nextDate = nextRecurrenceDate(task);
      if (nextDate) {
        const { data: created, error: insertError } = await supabase
          .from('tasks')
          .insert({
            title: task.title,
            location: task.location,
            category: task.category,
            due_date: nextDate,
            priority: task.priority,
            duration_minutes: task.duration_minutes,
            recurrence: task.recurrence,
            notes: task.notes,
            status: 'open',
            created_by: session.user.id,
          })
          .select('id')
          .single();
        if (insertError) throw insertError;
        const memberIds = data.assignees
          .filter((a) => a.task_id === task.id)
          .map((a) => a.team_member_id);
        await saveAssignees(created.id as string, memberIds);
        await copyPhotosToTask(effectivePhotoPaths(task), created.id as string);
        await copyAttachmentsToTask(effectiveAttachmentPaths(task), created.id as string);
      }
      await data.reload();
    } catch (err) {
      window.alert(err instanceof Error ? err.message : 'Afronden mislukt.');
    } finally {
      setBusy(false);
    }
  }

  async function reopen() {
    if (!supabase) return;
    setBusy(true);
    const { error } = await supabase
      .from('tasks')
      .update({ status: 'open', completed_at: null, completed_by: null })
      .eq('id', task.id);
    if (error) window.alert(error.message);
    await data.reload();
    setBusy(false);
  }

  async function remove() {
    if (!supabase) return;
    if (!window.confirm(`Werkzaamheid "${task.title}" verwijderen?`)) return;
    const { error } = await supabase.from('tasks').delete().eq('id', task.id);
    if (error) window.alert(error.message);
    await data.reload();
  }

  if (editing) {
    return (
      <article className="card task">
        <TaskForm
          data={data}
          submitLabel="Wijzigingen opslaan"
          initial={{
            title: task.title,
            location: task.location ?? '',
            category: task.category ?? 'Algemeen',
            due_date: task.due_date ?? '',
            priority: task.priority,
            duration: task.duration_minutes ? String(task.duration_minutes) : '',
            recurrence: task.recurrence,
            notes: task.notes ?? '',
            memberIds: data.assignees
              .filter((a) => a.task_id === task.id)
              .map((a) => a.team_member_id),
          }}
          onCancel={() => setEditing(false)}
          onSubmit={async (form) => {
            if (!supabase) return;
            const { error } = await supabase
              .from('tasks')
              .update(taskPayload(form))
              .eq('id', task.id);
            if (error) throw error;
            await saveAssignees(task.id, form.memberIds);
            setEditing(false);
            await data.reload();
          }}
        />
      </article>
    );
  }

  return (
    <article className={`card task ${task.status === 'afgerond' ? 'task-done' : ''}`}>
      <div className="task-head">
        <h3>{task.title}</h3>
        <span className={`badge ${signal.className}`}>{signal.label}</span>
        {task.priority === 'hoog' && task.status === 'open' && (
          <span className="badge badge-late">Hoge prioriteit</span>
        )}
      </div>
      <p className="muted">
        {formatDateNL(task.due_date)}
        {task.location ? ` · ${task.location}` : ''}
        {task.category ? ` · ${task.category}` : ''}
        {task.duration_minutes ? ` · ±${task.duration_minutes} min` : ''}
        {task.recurrence !== 'none' ? ` · ${RECURRENCE_LABELS[task.recurrence]}` : ''}
      </p>
      <p>{names.length > 0 ? `Wie: ${names.join(', ')}` : 'Nog niemand toegewezen'}</p>
      {task.notes && <p className="muted">{task.notes}</p>}
      {task.status === 'afgerond' && task.completed_at && (
        <p className="muted">
          Afgerond op {new Date(task.completed_at).toLocaleDateString('nl-NL')}
          {task.completed_by ? ` door ${task.completed_by}` : ''}
        </p>
      )}
      <PhotoButton
        key={`foto-${task.id}`}
        photoPaths={effectivePhotoPaths(task)}
        folder={`tasks/${task.id}`}
        onSave={(paths) => savePhotoPaths('tasks', task.id, paths)}
        onChanged={data.reload}
      />
      <AttachmentButton
        key={`bestand-${task.id}`}
        attachmentPaths={effectiveAttachmentPaths(task)}
        folder={`tasks/${task.id}`}
        onSave={(paths) => saveAttachmentPaths('tasks', task.id, paths)}
        onChanged={data.reload}
      />
      <div className="row">
        {task.status === 'open' ? (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={complete}>
            ✓ Afronden
          </button>
        ) : (
          <button type="button" className="btn" disabled={busy} onClick={reopen}>
            Weer openen
          </button>
        )}
        <button type="button" className="btn" onClick={() => setEditing(true)}>
          Bewerken
        </button>
        <button type="button" className="btn btn-danger" onClick={remove}>
          Verwijderen
        </button>
      </div>
    </article>
  );
}

// Tekst over de opnamedag, dynamisch uit de planning: staat de
// meteropname-klus op een aangepaste datum, dan zegt de tekst dat,
// in plaats van stug "alleen op de 1e donderdag" te blijven beweren.
function readingDayIntroText(
  planned: PlannedReadingDay,
  label = 'Eerstvolgende opnamedag',
): string {
  if (planned.adjusted) {
    return `De opname staat in de planning op ${formatDateNL(planned.date)} (aangepaste datum; normaal de 1e donderdag van de maand).`;
  }
  return `Alle opnames alleen op de 1e donderdag van de maand. ${label}: ${formatDateNL(planned.date)}.`;
}

function ReadingDayIntro({
  planned,
  label = 'Eerstvolgende opnamedag',
}: {
  planned: PlannedReadingDay;
  label?: string;
}) {
  if (planned.adjusted) {
    return (
      <>
        De opname staat in de planning op <strong>{formatDateNL(planned.date)}</strong>{' '}
        (aangepaste datum; normaal de 1e donderdag van de maand).
      </>
    );
  }
  return (
    <>
      Alle opnames alleen op de 1e donderdag van de maand. {label}:{' '}
      <strong>{formatDateNL(planned.date)}</strong>.
    </>
  );
}

// ---------------------------------------------------------------------------
// Overzicht + Planning
// ---------------------------------------------------------------------------
function OverviewTab({ data, session }: { data: PlannerData; session: Session }) {
  const today = todayISO();
  const open = data.tasks.filter((t) => t.status === 'open');
  const late = open.filter((t) => t.due_date && t.due_date < today);
  const dueToday = open.filter((t) => t.due_date === today);
  const coming = open.filter(
    (t) => t.due_date && t.due_date > today && t.due_date <= addDaysISO(today, 7),
  );
  const plannedDay = plannedReadingDay(data.tasks);
  const lastDay = lastPlannedReadingDay(data.tasks);
  const missingKinds = (Object.keys(METER_LABELS) as MeterKind[]).filter(
    (kind) => !data.readings.some((r) => r.kind === kind && r.reading_date === lastDay),
  );

  return (
    <div>
      <section className="stats">
        <div className="stat">
          <strong>{late.length}</strong>
          <span>Te laat</span>
        </div>
        <div className="stat">
          <strong>{dueToday.length}</strong>
          <span>Vandaag</span>
        </div>
        <div className="stat">
          <strong>{coming.length}</strong>
          <span>Komende 7 dagen</span>
        </div>
        <div className="stat">
          <strong>{open.length}</strong>
          <span>Open totaal</span>
        </div>
      </section>

      <section className="card">
        <h2>Meteropname</h2>
        <p>
          Alle opnames (gas, elektriciteit, water, warmte, legionella en temperatuur) gebeuren
          maandelijks, normaal op de 1e donderdag van de maand.{' '}
          {plannedDay.adjusted ? (
            <>
              De opname staat in de planning op <strong>{formatDateNL(plannedDay.date)}</strong>{' '}
              (aangepaste datum).
            </>
          ) : (
            <>
              Eerstvolgende opnamedag: <strong>{formatDateNL(plannedDay.date)}</strong>.
            </>
          )}
        </p>
        {missingKinds.length > 0 ? (
          <p className="alert alert-warn">
            Van de afgelopen opnamedag ({formatDateNL(lastDay)}) ontbreekt nog:{' '}
            {missingKinds.map((k) => METER_LABELS[k]).join(', ')}.
          </p>
        ) : (
          <p className="alert alert-ok">
            De opname van {formatDateNL(lastDay)} is compleet.
          </p>
        )}
        <LatestReadings data={data} />
      </section>

      {late.length > 0 && (
        <>
          <h2 className="section-title">Te laat</h2>
          {late.map((t) => (
            <TaskCard key={t.id} task={t} data={data} session={session} />
          ))}
        </>
      )}
      <h2 className="section-title">Vandaag</h2>
      {dueToday.length === 0 ? (
        <p className="muted">Niets gepland voor vandaag.</p>
      ) : (
        dueToday.map((t) => <TaskCard key={t.id} task={t} data={data} session={session} />)
      )}
      <h2 className="section-title">Komende 7 dagen</h2>
      {coming.length === 0 ? (
        <p className="muted">Niets gepland in de komende 7 dagen.</p>
      ) : (
        coming.map((t) => <TaskCard key={t.id} task={t} data={data} session={session} />)
      )}
    </div>
  );
}

function PlanningTab({ data, session }: { data: PlannerData; session: Session }) {
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'alle' | 'open' | 'afgerond'>('open');
  const [memberFilter, setMemberFilter] = useState('');

  const filtered = data.tasks.filter((t) => {
    if (statusFilter !== 'alle' && t.status !== statusFilter) return false;
    if (
      memberFilter &&
      !data.assignees.some((a) => a.task_id === t.id && a.team_member_id === memberFilter)
    )
      return false;
    const haystack = `${t.title} ${t.location ?? ''} ${t.category ?? ''} ${t.notes ?? ''}`.toLowerCase();
    return haystack.includes(search.trim().toLowerCase());
  });

  return (
    <div>
      <div className="toolbar">
        <input
          type="search"
          placeholder="Zoeken op klus, plek of categorie…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
          aria-label="Status"
        >
          <option value="open">Open</option>
          <option value="afgerond">Afgerond</option>
          <option value="alle">Alles</option>
        </select>
        <select
          value={memberFilter}
          onChange={(e) => setMemberFilter(e.target.value)}
          aria-label="Teamlid"
        >
          <option value="">Iedereen</option>
          {data.members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        <button type="button" className="btn btn-primary" onClick={() => setAdding(!adding)}>
          {adding ? 'Sluiten' : '+ Werkzaamheid'}
        </button>
      </div>

      {adding && (
        <section className="card">
          <h2>Nieuwe werkzaamheid</h2>
          <TaskForm
            data={data}
            initial={emptyTaskForm}
            submitLabel="Toevoegen"
            onCancel={() => setAdding(false)}
            onSubmit={async (form) => {
              if (!supabase) return;
              const { data: created, error } = await supabase
                .from('tasks')
                .insert({ ...taskPayload(form), status: 'open', created_by: session.user.id })
                .select('id')
                .single();
              if (error) throw error;
              await saveAssignees(created.id as string, form.memberIds);
              setAdding(false);
              await data.reload();
            }}
          />
        </section>
      )}

      {filtered.length === 0 ? (
        <p className="muted">Geen werkzaamheden gevonden.</p>
      ) : (
        filtered.map((t) => <TaskCard key={t.id} task={t} data={data} session={session} />)
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Groeilijst: aan te pakken klussen zonder datum, later in te plannen.
// Iedereen met een account kan toevoegen en bewerken; verwijderen kan
// alleen een beheerder of degene die de klus heeft toegevoegd (dat dwingt
// de database ook af, zie supabase/groeilijst.sql).
// ---------------------------------------------------------------------------
interface BacklogFormState {
  title: string;
  location: string;
  category: string;
  priority: Priority;
  duration: string;
  notes: string;
}

const emptyBacklogForm: BacklogFormState = {
  title: '',
  location: '',
  category: 'Algemeen',
  priority: 'normaal',
  duration: '',
  notes: '',
};

const BACKLOG_STATUS_LABELS: Record<BacklogStatus, string> = {
  open: 'Open',
  ingepland: 'Ingepland',
  afgerond: 'Afgerond',
};

const PRIORITY_ORDER: Record<Priority, number> = { hoog: 0, normaal: 1, laag: 2 };
const PRIORITY_LABELS: Record<Priority, string> = {
  hoog: 'Hoog',
  normaal: 'Normaal',
  laag: 'Laag',
};

function backlogPayload(form: BacklogFormState) {
  return {
    title: form.title.trim(),
    location: form.location.trim() || null,
    category: form.category || null,
    priority: form.priority,
    duration_minutes: form.duration ? Number(form.duration) : null,
    notes: form.notes.trim() || null,
  };
}

function sortBacklog(items: BacklogItem[], sort: 'prioriteit' | 'datum'): BacklogItem[] {
  return [...items].sort((a, b) => {
    if (sort === 'prioriteit') {
      const byPriority = PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
      if (byPriority !== 0) return byPriority;
    }
    // Nieuwste bovenaan bij gelijke prioriteit; bij sorteren op datum is
    // dit de hele volgorde.
    return b.created_at.localeCompare(a.created_at);
  });
}

function BacklogForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: BacklogFormState;
  submitLabel: string;
  onSubmit: (form: BacklogFormState) => Promise<void>;
  onCancel: () => void;
}) {
  const [form, setForm] = useState<BacklogFormState>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSubmit(form);
    } catch (err) {
      setError(friendlyError(err, 'Opslaan mislukt.'));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="form">
      <label>
        Klus *
        <input
          required
          value={form.title}
          onChange={(e) => setForm({ ...form, title: e.target.value })}
          placeholder="Bijv. Losse dakpan boven de oranjerie vervangen"
        />
      </label>
      <div className="grid-2">
        <label>
          Plek in/om het kasteel
          <input
            value={form.location}
            onChange={(e) => setForm({ ...form, location: e.target.value })}
            placeholder="Bijv. Oranjerie"
          />
        </label>
        <label>
          Categorie
          <select
            value={form.category}
            onChange={(e) => setForm({ ...form, category: e.target.value })}
          >
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label>
          Prioriteit
          <select
            value={form.priority}
            onChange={(e) => setForm({ ...form, priority: e.target.value as Priority })}
          >
            <option value="laag">Laag</option>
            <option value="normaal">Normaal</option>
            <option value="hoog">Hoog</option>
          </select>
        </label>
        <label>
          Geschatte duur (minuten)
          <input
            type="number"
            min={1}
            value={form.duration}
            onChange={(e) => setForm({ ...form, duration: e.target.value })}
            placeholder="60"
          />
        </label>
      </div>
      <label>
        Notities
        <textarea
          rows={3}
          value={form.notes}
          onChange={(e) => setForm({ ...form, notes: e.target.value })}
          placeholder="Wat is er gezien, wat is er nodig aan materiaal of gereedschap?"
        />
      </label>
      {error && <p className="alert alert-error">{error}</p>}
      <div className="row">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? 'Bezig…' : submitLabel}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Annuleren
        </button>
      </div>
    </form>
  );
}

function BacklogCard({
  item,
  data,
  session,
}: {
  item: BacklogItem;
  data: PlannerData;
  session: Session;
}) {
  const [editing, setEditing] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [busy, setBusy] = useState(false);
  const canRemove = data.isAdmin || item.created_by === session.user.id;
  const plannedTask = item.planned_task_id
    ? data.tasks.find((t) => t.id === item.planned_task_id)
    : undefined;

  async function setStatus(status: BacklogStatus) {
    if (!supabase) return;
    setBusy(true);
    const { error } = await supabase
      .from('backlog_items')
      .update({ status })
      .eq('id', item.id);
    if (error) window.alert(friendlyError(error, 'Bijwerken mislukt.'));
    await data.reload();
    setBusy(false);
  }

  async function remove() {
    if (!supabase) return;
    if (!window.confirm(`Klus "${item.title}" van de groeilijst verwijderen?`)) return;
    const { error } = await supabase.from('backlog_items').delete().eq('id', item.id);
    if (error) window.alert(friendlyError(error, 'Verwijderen mislukt.'));
    await data.reload();
  }

  if (editing) {
    return (
      <article className="card task">
        <BacklogForm
          submitLabel="Wijzigingen opslaan"
          initial={{
            title: item.title,
            location: item.location ?? '',
            category: item.category ?? 'Algemeen',
            priority: item.priority,
            duration: item.duration_minutes ? String(item.duration_minutes) : '',
            notes: item.notes ?? '',
          }}
          onCancel={() => setEditing(false)}
          onSubmit={async (form) => {
            if (!supabase) return;
            const { error } = await supabase
              .from('backlog_items')
              .update(backlogPayload(form))
              .eq('id', item.id);
            if (error) throw error;
            setEditing(false);
            await data.reload();
          }}
        />
      </article>
    );
  }

  if (scheduling) {
    return (
      <article className="card task">
        <h3>Inplannen: {item.title}</h3>
        <p className="muted">
          Kies een datum en wie het doet. De gegevens van de groeilijst staan al ingevuld;
          daarna verdwijnt de klus uit de open groeilijst en staat hij in de Planning.
        </p>
        <TaskForm
          data={data}
          submitLabel="Inplannen"
          initial={{
            title: item.title,
            location: item.location ?? '',
            category: item.category ?? 'Algemeen',
            due_date: todayISO(),
            priority: item.priority,
            duration: item.duration_minutes ? String(item.duration_minutes) : '',
            recurrence: 'none',
            notes: item.notes ?? '',
            memberIds: [],
          }}
          onCancel={() => setScheduling(false)}
          onSubmit={async (form) => {
            if (!supabase) return;
            const { data: created, error } = await supabase
              .from('tasks')
              .insert({
                ...taskPayload(form),
                status: 'open',
                created_by: session.user.id,
              })
              .select('id')
              .single();
            if (error) throw error;
            // Alle foto's (max. 3) van de groeilijst mee naar de
            // ingeplande klus, als eigen kopieën in de bucket: zo kan
            // een foto later bij de klus of het groeilijst-item worden
            // weggehaald zonder de andere te breken. Zonder
            // supabase/foto-3.sql slaat savePhotoPaths één foto op via
            // de oude photo_path-kolom.
            let copiedPhotoPaths: string[] = [];
            let copiedAttachmentPaths: string[] = [];
            try {
              copiedPhotoPaths = await copyPhotosToTask(
                effectivePhotoPaths(item),
                created.id as string,
              );
              copiedAttachmentPaths = await copyAttachmentsToTask(
                effectiveAttachmentPaths(item),
                created.id as string,
              );
              await saveAssignees(created.id as string, form.memberIds);
              const { error: updateError } = await supabase
                .from('backlog_items')
                .update({ status: 'ingepland', planned_task_id: created.id as string })
                .eq('id', item.id);
              if (updateError) throw updateError;
            } catch (err) {
              // Niets half achterlaten: gekopieerde foto's en de net
              // gemaakte taak weer weghalen.
              if (copiedPhotoPaths.length > 0) {
                await supabase.storage.from(PHOTO_BUCKET).remove(copiedPhotoPaths);
              }
              if (copiedAttachmentPaths.length > 0) {
                await supabase.storage.from(ATTACHMENT_BUCKET).remove(copiedAttachmentPaths);
              }
              await supabase.from('tasks').delete().eq('id', created.id as string);
              throw err;
            }
            setScheduling(false);
            await data.reload();
          }}
        />
      </article>
    );
  }

  return (
    <article className={`card task ${item.status !== 'open' ? 'task-done' : ''}`}>
      <div className="task-head">
        <h3>{item.title}</h3>
        <span
          className={`badge ${
            item.status === 'open'
              ? 'badge-soon'
              : item.status === 'ingepland'
                ? 'badge-today'
                : 'badge-done'
          }`}
        >
          {BACKLOG_STATUS_LABELS[item.status]}
        </span>
        {item.priority === 'hoog' && item.status === 'open' && (
          <span className="badge badge-late">Hoge prioriteit</span>
        )}
      </div>
      <p className="muted">
        {item.location ? `${item.location} · ` : ''}
        {item.category ? `${item.category} · ` : ''}
        Prioriteit {PRIORITY_LABELS[item.priority].toLowerCase()}
        {item.duration_minutes ? ` · ±${item.duration_minutes} min` : ''}
        {' · toegevoegd '}
        {new Date(item.created_at).toLocaleDateString('nl-NL', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        })}
        {item.created_by_name ? ` door ${item.created_by_name}` : ''}
      </p>
      {item.notes && <p className="muted">{item.notes}</p>}
      {item.status === 'ingepland' && (
        <p className="muted">
          {plannedTask
            ? `Ingepland op ${formatDateNL(plannedTask.due_date)} — zie tabblad Planning.`
            : 'Ingepland — zie tabblad Planning.'}
        </p>
      )}
      <PhotoButton
        key={`foto-${item.id}`}
        photoPaths={effectivePhotoPaths(item)}
        folder={`backlog/${item.id}`}
        onSave={(paths) => savePhotoPaths('backlog_items', item.id, paths)}
        onChanged={data.reload}
      />
      <AttachmentButton
        key={`bestand-${item.id}`}
        attachmentPaths={effectiveAttachmentPaths(item)}
        folder={`backlog/${item.id}`}
        onSave={(paths) => saveAttachmentPaths('backlog_items', item.id, paths)}
        onChanged={data.reload}
      />
      <div className="row">
        {item.status === 'open' && (
          <>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => setScheduling(true)}
            >
              Inplannen
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void setStatus('afgerond')}
            >
              ✓ Afgerond
            </button>
          </>
        )}
        {item.status === 'afgerond' && (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => void setStatus('open')}
          >
            Weer openen
          </button>
        )}
        <button type="button" className="btn" onClick={() => setEditing(true)}>
          Bewerken
        </button>
        {canRemove ? (
          <button type="button" className="btn btn-danger" onClick={remove}>
            Verwijderen
          </button>
        ) : (
          <span className="muted">
            Verwijderen kan alleen een beheerder of {item.created_by_name ?? 'de toevoeger'}.
          </span>
        )}
      </div>
    </article>
  );
}

function PrintBacklogList({ items }: { items: BacklogItem[] }) {
  const open = sortBacklog(
    items.filter((item) => item.status === 'open'),
    'prioriteit',
  );
  const emptyRows = Math.max(8, 18 - open.length);
  return (
    <section className="print-sheet" aria-hidden="true">
      <div className="print-header">
        <img
          className="print-logo"
          src="/logo-geldersch-landschap-kasteelen.png"
          alt="Geldersch Landschap & Kasteelen"
          width={222}
          height={120}
        />
        <div>
          <h1>Groeilijst Kasteel Rosendael</h1>
          <p>
            Datum: <strong>{formatDateNL(todayISO())}</strong>
            <span className="print-recorded-by">Genoteerd door: ________________________</span>
          </p>
          <p className="print-subtitle">
            Aan te pakken klussen die nog ingepland moeten worden, gesorteerd op prioriteit.
            Nieuwe klussen onderaan bijschrijven en daarna in de planner zetten (tabblad
            Groeilijst).
          </p>
        </div>
      </div>
      <table className="print-table print-table-backlog">
        <thead>
          <tr>
            <th>Klus</th>
            <th>Plek</th>
            <th>Prioriteit</th>
            <th>Notities</th>
          </tr>
        </thead>
        <tbody>
          {open.map((item) => (
            <tr key={item.id}>
              <td>
                ☐ {item.title}
                {item.category ? (
                  <>
                    <br />
                    <small>{item.category}</small>
                  </>
                ) : null}
              </td>
              <td>{item.location ?? '—'}</td>
              <td className="print-unit">{PRIORITY_LABELS[item.priority]}</td>
              <td>{item.notes ?? ''}</td>
            </tr>
          ))}
          {Array.from({ length: emptyRows }, (_, i) => (
            <tr key={`leeg-${i}`}>
              <td>☐</td>
              <td />
              <td />
              <td />
            </tr>
          ))}
        </tbody>
      </table>
      <p className="print-footer">
        Klaar of ingepland? Streep de klus door en werk de groeilijst in de planner bij, zodat
        iedereen dezelfde lijst ziet.
      </p>
    </section>
  );
}

function BacklogTab({ data, session }: { data: PlannerData; session: Session }) {
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'open' | 'alle' | BacklogStatus>('open');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [sort, setSort] = useState<'prioriteit' | 'datum'>('prioriteit');

  const openCount = data.backlog.filter((item) => item.status === 'open').length;
  const filtered = sortBacklog(
    data.backlog.filter((item) => {
      if (statusFilter !== 'alle' && item.status !== statusFilter) return false;
      if (categoryFilter && item.category !== categoryFilter) return false;
      const haystack =
        `${item.title} ${item.location ?? ''} ${item.category ?? ''} ${item.notes ?? ''}`.toLowerCase();
      return haystack.includes(search.trim().toLowerCase());
    }),
    sort,
  );

  return (
    <>
      <div className="screen-only">
        <section className="card">
          <h2>Groeilijst</h2>
          <p className="muted">
            Aan te pakken klussen die nog geen datum hebben. Zet ze hier neer zodra je iets
            ziet; inplannen met datum en teamleden kan later met de knop <strong>Inplannen</strong>.
            Er staan nu {openCount} open {openCount === 1 ? 'klus' : 'klussen'} op de lijst.
            Print de lijst om mee te nemen of op te hangen, met lege regels om nieuwe klussen
            bij te schrijven.
          </p>
          {data.backlogMissing && (
            <p className="alert alert-warn">
              De groeilijst-tabel bestaat nog niet in Supabase. Draai eenmalig{' '}
              <code>supabase/groeilijst.sql</code> in de SQL Editor van dit project (eerst in
              de testomgeving, daarna live). Tot die tijd kan er niets op de groeilijst worden
              gezet; de rest van de planner werkt gewoon.
            </p>
          )}
        </section>

        <div className="toolbar">
          <input
            type="search"
            placeholder="Zoeken op klus, plek of categorie…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
            aria-label="Status"
          >
            <option value="open">Open</option>
            <option value="ingepland">Ingepland</option>
            <option value="afgerond">Afgerond</option>
            <option value="alle">Alles</option>
          </select>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Categorie"
          >
            <option value="">Alle categorieën</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as typeof sort)}
            aria-label="Sorteren"
          >
            <option value="prioriteit">Sorteren: prioriteit</option>
            <option value="datum">Sorteren: datum toegevoegd</option>
          </select>
          <button type="button" className="btn" onClick={() => window.print()}>
            Print groeilijst
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={data.backlogMissing}
            onClick={() => setAdding(!adding)}
          >
            {adding ? 'Sluiten' : '+ Klus op groeilijst'}
          </button>
        </div>

        {adding && (
          <section className="card">
            <h2>Klus op de groeilijst zetten</h2>
            <BacklogForm
              initial={emptyBacklogForm}
              submitLabel="Op groeilijst zetten"
              onCancel={() => setAdding(false)}
              onSubmit={async (form) => {
                if (!supabase) return;
                const profile = data.profiles.find((p) => p.id === session.user.id);
                const { error } = await supabase.from('backlog_items').insert({
                  ...backlogPayload(form),
                  status: 'open',
                  created_by: session.user.id,
                  created_by_name:
                    profile?.display_name ?? session.user.email ?? null,
                });
                if (error) throw error;
                setAdding(false);
                await data.reload();
              }}
            />
          </section>
        )}

        {filtered.length === 0 ? (
          <p className="muted">
            {data.backlog.length === 0
              ? 'De groeilijst is nog leeg. Zie je iets dat aangepakt moet worden, zet het hier neer.'
              : 'Geen klussen gevonden met deze filters.'}
          </p>
        ) : (
          filtered.map((item) => (
            <BacklogCard key={item.id} item={item} data={data} session={session} />
          ))
        )}
      </div>
      <PrintBacklogList items={data.backlog} />
    </>
  );
}

// ---------------------------------------------------------------------------
// Meterstanden
// ---------------------------------------------------------------------------
function latestByKind(readings: MeterReading[], kind: MeterKind): MeterReading | undefined {
  return readings.find((r) => r.kind === kind);
}

function previousSamePlace(
  readings: MeterReading[],
  reading: MeterReading,
): MeterReading | undefined {
  return readings.find(
    (r) =>
      r.id !== reading.id &&
      r.kind === reading.kind &&
      (r.location ?? '') === (reading.location ?? '') &&
      r.reading_date < reading.reading_date &&
      r.value !== null,
  );
}

function readingSummary(data: PlannerData, kind: MeterKind): string {
  const latest = latestByKind(data.readings, kind);
  if (!latest) return 'nog geen opname';
  if (kind === 'legionella') {
    const parts = [
      latest.flushed ? 'doorgespoeld' : 'niet doorgespoeld',
      latest.flush_minutes !== null ? `${latest.flush_minutes} min` : null,
      latest.water_temperature_c !== null
        ? `${formatNumberNL(latest.water_temperature_c)} °C`
        : null,
      latest.location,
      formatDateNL(latest.reading_date),
    ].filter(Boolean);
    return parts.join(' · ');
  }
  const prev =
    kind === 'temperatuur' ? undefined : previousSamePlace(data.readings, latest);
  const consumption =
    prev && latest.value !== null && prev.value !== null
      ? ` · verbruik ${formatNumberNL(latest.value - prev.value)} ${METER_UNITS[kind]} sinds vorige stand`
      : '';
  return `${formatNumberNL(latest.value)} ${METER_UNITS[kind]}${latest.location ? ` (${latest.location})` : ''} · ${formatDateNL(latest.reading_date)}${consumption}`;
}

function LatestReadings({ data }: { data: PlannerData }) {
  return (
    <ul className="latest">
      {(Object.keys(METER_LABELS) as MeterKind[]).map((kind) => (
        <li key={kind}>
          <strong>{METER_LABELS[kind]}:</strong> {readingSummary(data, kind)}
        </li>
      ))}
    </ul>
  );
}

const STANDARD_MEASUREMENT_POINTS: { kind: MeterKind; location: string }[] = [
  { kind: 'gas', location: 'G-01 · Technische ruimte / meterkast — hoofdmeter gas' },
  { kind: 'gas', location: 'G-02 · Oranjerie — gasmeter (indien aanwezig)' },
  { kind: 'elektriciteit', location: 'E-01 · Technische ruimte / meterkast — hoofdmeter totaal' },
  { kind: 'elektriciteit', location: 'E-02 · Technische ruimte / meterkast — normaal/dal apart' },
  { kind: 'elektriciteit', location: 'E-03 · Waterwerken / Bedriegertjes — pompen (indien aparte meter)' },
  { kind: 'water', location: 'W-01 · Technische ruimte / meterkast — hoofdmeter water' },
  { kind: 'water', location: 'W-02 · Waterwerken / Bedriegertjes — watermeter (indien aanwezig)' },
  { kind: 'water', location: 'W-03 · Tuin / buitenkranen — watermeter (indien aanwezig)' },
  { kind: 'warmte', location: 'WM-01 · Technische ruimte / meterkast — warmtemeter (GJ)' },
  { kind: 'legionella', location: 'L-01 · Hoofdgebouw — keuken' },
  { kind: 'legionella', location: 'L-02 · Hoofdgebouw — toiletten' },
  { kind: 'legionella', location: 'L-03 · Hoofdgebouw — douche/kleedruimte' },
  { kind: 'legionella', location: 'L-04 · Oranjerie — tappunt' },
  { kind: 'legionella', location: 'L-05 · Theekoepel — tappunt (indien aanwezig)' },
  { kind: 'legionella', location: 'L-06 · Buitenkranen / tuin' },
  { kind: 'legionella', location: 'L-07 · Technische ruimte — boiler/warmwaterbereider' },
  { kind: 'temperatuur', location: 'T-01 · Hoofdgebouw — representatieve ruimte' },
  { kind: 'temperatuur', location: 'T-02 · Oranjerie — ruimtetemperatuur' },
  { kind: 'temperatuur', location: 'T-03 · Theekoepel — ruimtetemperatuur' },
  { kind: 'temperatuur', location: 'T-04 · Schelpengalerij — ruimtetemperatuur' },
  { kind: 'temperatuur', location: 'T-05 · Kelder — temperatuur' },
  { kind: 'temperatuur', location: 'T-06 · Zolder — temperatuur' },
  { kind: 'temperatuur', location: 'T-07 · Waterwerken / Bedriegertjes — technische ruimte pompen' },
];

interface PrintMeasurementPoint {
  kind: MeterKind;
  location: string;
  unit?: string | null;
  norm?: string | null;
  sleutelnummer?: string | null;
  sleutelkleur?: string | null;
  previous?: MeterReading;
}

function printMeasurementPoints(
  readings: MeterReading[],
  meterPoints: MeterPoint[],
): PrintMeasurementPoint[] {
  const order = Object.keys(METER_LABELS) as MeterKind[];
  const active = meterPoints.filter((point) => point.actief);
  const base: PrintMeasurementPoint[] =
    active.length > 0
      ? active.map((point) => ({
          kind: point.soort,
          location: point.plek,
          unit: point.eenheid,
          norm: point.norm,
          sleutelnummer: point.sleutelnummer ?? null,
          sleutelkleur: point.sleutelkleur ?? null,
        }))
      : STANDARD_MEASUREMENT_POINTS;
  return base
    .map((point) => ({
      ...point,
      // readings staan nieuwste eerst; eerste match is de vorige stand.
      previous: readings.find(
        (r) =>
          r.kind === point.kind &&
          (r.location ?? '').trim().toLocaleLowerCase('nl-NL') ===
            point.location.trim().toLocaleLowerCase('nl-NL'),
      ),
    }))
    .sort(
      (a, b) =>
        order.indexOf(a.kind) - order.indexOf(b.kind) ||
        a.location.localeCompare(b.location, 'nl-NL'),
    );
}

function previousReadingText(point: PrintMeasurementPoint): string {
  const r = point.previous;
  if (!r) return '—';
  const date = formatDateNL(r.reading_date);
  if (point.kind === 'legionella') {
    const parts = [
      r.flushed ? 'doorgespoeld' : 'niet doorgespoeld',
      r.flush_minutes !== null ? `${formatNumberNL(r.flush_minutes)} min` : null,
      r.water_temperature_c !== null ? `${formatNumberNL(r.water_temperature_c)} °C` : null,
    ].filter(Boolean);
    return `${parts.join(' · ')} (${date})`;
  }
  return `${formatNumberNL(r.value)} ${METER_UNITS[point.kind]} (${date})`;
}

function PrintMeasurementList({
  readings,
  meterPoints,
  tasks,
}: {
  readings: MeterReading[];
  meterPoints: MeterPoint[];
  tasks: Task[];
}) {
  const points = printMeasurementPoints(readings, meterPoints);
  const kinds = Object.keys(METER_LABELS) as MeterKind[];
  const plannedDay = plannedReadingDay(tasks);
  const readingDay = plannedDay.date;
  return (
    <section className="print-sheet" aria-hidden="true">
      <div className="print-header">
        <img
          className="print-logo"
          src="/logo-geldersch-landschap-kasteelen.png"
          alt="Geldersch Landschap & Kasteelen"
          width={222}
          height={120}
        />
        <div>
          <h1>Opnamelijst Kasteel Rosendael</h1>
          <p>
            Datum: <strong>{formatDateNL(readingDay)}</strong>
            <span className="print-recorded-by">Opgenomen door: ________________________</span>
          </p>
          <p className="print-subtitle">
            {plannedDay.adjusted
              ? 'Aangepaste opnamedatum uit de planning (normaal de 1e donderdag van de maand).'
              : 'Alle opnames op de 1e donderdag van de maand.'}{' '}
            Punten die niet aanwezig zijn: doorstrepen.
          </p>
        </div>
      </div>
      <table className="print-table">
        <thead>
          <tr>
            <th>Meetpunt / plek</th>
            <th>Sleutel</th>
            <th>Vorige stand</th>
            <th>Stand / waarde</th>
            <th>Eenheid</th>
            <th>Doorgespoeld (min)</th>
            <th>Paraaf / notitie</th>
          </tr>
        </thead>
        <tbody>
          {kinds.flatMap((kind) => {
            const group = points.filter((point) => point.kind === kind);
            if (group.length === 0) return [];
            return [
              <tr className="print-group" key={`${kind}-group`}>
                <td colSpan={7}>{METER_LABELS[kind]}</td>
              </tr>,
              ...group.map((point) => (
                <tr key={`${kind}-${point.location}`}>
                  <td>{point.location}{point.norm ? <><br /><small>Norm: {point.norm}</small></> : null}</td>
                  <td className="print-unit">
                    {point.sleutelnummer || point.sleutelkleur ? (
                      <>
                        {point.sleutelnummer || '—'}
                        {point.sleutelkleur ? (
                          <>
                            {' '}
                            <span
                              className="key-dot"
                              style={{ backgroundColor: keyColorCss(point.sleutelkleur) }}
                              aria-hidden="true"
                            />{' '}
                            {point.sleutelkleur}
                          </>
                        ) : null}
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>{previousReadingText(point)}</td>
                  <td />
                  <td className="print-unit">
                    {point.unit || (kind === 'legionella' ? '°C' : METER_UNITS[kind])}
                  </td>
                  <td>{kind === 'legionella' ? '☐  ____' : '—'}</td>
                  <td />
                </tr>
              )),
            ];
          })}
        </tbody>
      </table>
      <p className="print-footer">
        Legionella-richtwaarden: warm ≥ 55 °C aan het tappunt, koud ≤ 20 °C, boiler ≥ 60 °C;
        het legionellabeheersplan blijft leidend. Na afloop de waarden invoeren in de planner.
      </p>
    </section>
  );
}


// ---------------------------------------------------------------------------
// Sleutelkleur: vrije tekst met suggesties; bolletje in de echte kleur.
// ---------------------------------------------------------------------------
const KEY_COLOR_SUGGESTIONS = [
  'rood', 'blauw', 'groen', 'geel', 'zwart', 'wit', 'oranje', 'paars', 'grijs', 'bruin',
];

const KEY_COLOR_CSS: Record<string, string> = {
  rood: '#d32f2f',
  blauw: '#1565c0',
  groen: '#2e7d32',
  geel: '#f9a825',
  zwart: '#212121',
  wit: '#ffffff',
  oranje: '#ef6c00',
  paars: '#6a1b9a',
  grijs: '#757575',
  bruin: '#5d4037',
  roze: '#d81b60',
  turquoise: '#00838f',
  goud: '#c9a227',
  zilver: '#bdbdbd',
};

function keyColorCss(color: string | null | undefined): string {
  if (!color) return 'transparent';
  const key = color.trim().toLocaleLowerCase('nl-NL');
  return KEY_COLOR_CSS[key] ?? key;
}

function KeyDot({ color }: { color: string | null | undefined }) {
  if (!color) return null;
  return (
    <span
      className="key-dot"
      style={{ backgroundColor: keyColorCss(color) }}
      title={`Sleutelkleur: ${color}`}
      aria-label={`Sleutelkleur ${color}`}
    />
  );
}

// ---------------------------------------------------------------------------
// Meetpunten: vaste opnameplekken, handmatig of geïmporteerd uit Excel/CSV.
// ---------------------------------------------------------------------------
interface ImportedPoint {
  soort: MeterKind;
  plek: string;
  eenheid: string | null;
  norm: string | null;
  sleutelnummer: string | null;
  sleutelkleur: string | null;
  notities: string | null;
}

interface ImportPreview {
  fileName: string;
  points: ImportedPoint[];
  skipped: number;
  errors: string[];
  duplicates: number;
}

function normalizeHeader(raw: unknown): string {
  return String(raw ?? '')
    .toLocaleLowerCase('nl-NL')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

const HEADER_ALIASES: Record<string, string[]> = {
  soort: ['soort', 'categorie', 'type', 'category', 'kind', 'metersoort', 'meetsoort'],
  plek: [
    'plek', 'locatie', 'ruimte', 'meetpunt', 'omschrijving', 'location', 'place',
    'description', 'naam', 'name', 'tappunt', 'meter', 'meetplek', 'controleplek',
    'opnamepunt', 'punt',
  ],
  eenheid: ['eenheid', 'unit', 'units'],
  norm: ['norm', 'richtwaarde', 'grenswaarde', 'streefwaarde', 'standard'],
  sleutelnummer: [
    'sleutelnummer', 'sleutel', 'sleutelnr', 'sleutelcode', 'key', 'keynumber',
    'keyno', 'toegangssleutel',
  ],
  sleutelkleur: [
    'sleutelkleur', 'kleur', 'kleurnummer', 'sleutelkleuren', 'keycolor',
    'keycolour', 'color', 'colour',
  ],
  notities: ['notities', 'notitie', 'opmerking', 'opmerkingen', 'notes', 'note', 'comment', 'bijzonderheden'],
};

function normalizeKind(raw: unknown): MeterKind | null {
  const v = normalizeHeader(raw);
  if (!v) return null;
  if (v.includes('legionella') || v.includes('doorspoel')) return 'legionella';
  if (v.includes('temperatuur') || v === 'temp' || v.includes('warmwater')) return 'temperatuur';
  if (v.includes('elektr') || v.includes('elektra') || v.includes('stroom') || v.includes('kwh'))
    return 'elektriciteit';
  if (v.includes('warmte') || v.includes('stadsverwarming') || v === 'gj' || v.endsWith('gj'))
    return 'warmte';
  if (v.includes('water')) return 'water';
  if (v.includes('gas')) return 'gas';
  return null;
}

function cellText(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  if (raw instanceof Date) return raw.toLocaleDateString('nl-NL');
  return String(raw).trim();
}

function rowsToImport(rows: unknown[][], existing: MeterPoint[]): Omit<ImportPreview, 'fileName'> {
  const errors: string[] = [];
  let skipped = 0;
  if (rows.length === 0) return { points: [], skipped: 0, errors: ['Het bestand is leeg.'], duplicates: 0 };
  const header = rows[0].map(normalizeHeader);
  const column = (field: string) =>
    header.findIndex((h) => HEADER_ALIASES[field].includes(h));
  const soortCol = column('soort');
  const plekCol = column('plek');
  const eenheidCol = column('eenheid');
  const normCol = column('norm');
  const sleutelCol = column('sleutelnummer');
  const sleutelkleurCol = column('sleutelkleur');
  const notitiesCol = column('notities');
  if (soortCol < 0 || plekCol < 0) {
    errors.push(
      'Kolommen "Soort" en "Plek" niet gevonden in de eerste rij. Gebruik koppen als Soort, Plek, Eenheid, Norm, Sleutelnummer, Sleutelkleur, Notities.',
    );
    return { points: [], skipped: rows.length - 1, errors, duplicates: 0 };
  }
  const byKey = new Map<string, ImportedPoint>();
  rows.slice(1).forEach((row, index) => {
    const rowNumber = index + 2;
    if (row.every((c) => cellText(c) === '')) return;
    const soort = normalizeKind(row[soortCol]);
    const plek = cellText(row[plekCol]);
    if (!soort) {
      skipped++;
      if (errors.length < 8)
        errors.push(`Rij ${rowNumber}: soort "${cellText(row[soortCol])}" niet herkend (gebruik gas, elektriciteit, water, warmte, legionella of temperatuur).`);
      return;
    }
    if (!plek) {
      skipped++;
      if (errors.length < 8) errors.push(`Rij ${rowNumber}: plek is leeg.`);
      return;
    }
    const point: ImportedPoint = {
      soort,
      plek,
      eenheid: eenheidCol >= 0 ? cellText(row[eenheidCol]) || null : null,
      norm: normCol >= 0 ? cellText(row[normCol]) || null : null,
      sleutelnummer: sleutelCol >= 0 ? cellText(row[sleutelCol]) || null : null,
      sleutelkleur: sleutelkleurCol >= 0 ? cellText(row[sleutelkleurCol]) || null : null,
      notities: notitiesCol >= 0 ? cellText(row[notitiesCol]) || null : null,
    };
    byKey.set(`${soort}|${plek.toLocaleLowerCase('nl-NL')}`, point);
  });
  const points = [...byKey.values()];
  const existingKeys = new Set(
    existing.map((p) => `${p.soort}|${p.plek.toLocaleLowerCase('nl-NL')}`),
  );
  const duplicates = points.filter((p) =>
    existingKeys.has(`${p.soort}|${p.plek.toLocaleLowerCase('nl-NL')}`),
  ).length;
  return { points, skipped, errors, duplicates };
}

function MeetpuntenSection({ data }: { data: PlannerData }) {
  const [soort, setSoort] = useState<MeterKind>('legionella');
  const [plek, setPlek] = useState('');
  const [eenheid, setEenheid] = useState('');
  const [norm, setNorm] = useState('');
  const [sleutelnummer, setSleutelnummer] = useState('');
  const [sleutelkleur, setSleutelkleur] = useState('');
  const [notities, setNotities] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  function resetForm() {
    setEditingId(null);
    setPlek('');
    setEenheid('');
    setNorm('');
    setSleutelnummer('');
    setSleutelkleur('');
    setNotities('');
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setError(null);
    setOk(null);
    try {
      const payload = {
        soort,
        plek: plek.trim(),
        eenheid: eenheid.trim() || null,
        norm: norm.trim() || null,
        sleutelnummer: sleutelnummer.trim() || null,
        sleutelkleur: sleutelkleur.trim() || null,
        notities: notities.trim() || null,
      };
      const { error: err } = editingId
        ? await supabase.from('meter_points').update(payload).eq('id', editingId)
        : await supabase.from('meter_points').insert(payload);
      if (err) throw err;
      setOk(editingId ? 'Meetpunt bijgewerkt.' : 'Meetpunt toegevoegd.');
      resetForm();
      await data.reload();
    } catch (err) {
      setError(friendlyError(err, 'Opslaan mislukt.'));
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(point: MeterPoint) {
    if (!supabase) return;
    const { error: err } = await supabase
      .from('meter_points')
      .update({ actief: !point.actief })
      .eq('id', point.id);
    if (err) window.alert(friendlyError(err, 'Wijzigen mislukt.'));
    await data.reload();
  }

  async function removePoint(point: MeterPoint) {
    if (!supabase) return;
    if (!window.confirm(`Meetpunt "${point.plek}" verwijderen? Eerdere opnames blijven staan.`))
      return;
    const { error: err } = await supabase.from('meter_points').delete().eq('id', point.id);
    if (err) window.alert(friendlyError(err, 'Verwijderen mislukt.'));
    await data.reload();
  }

  async function onFileChosen(file: File) {
    setError(null);
    setOk(null);
    setPreview(null);
    setBusy(true);
    try {
      let rows: unknown[][];
      if (/\.csv$/i.test(file.name)) {
        rows = parseCsv(await file.text());
      } else {
        const { readSheet } = await import('read-excel-file/browser');
        rows = (await readSheet(file)) as unknown[][];
      }
      setPreview({ fileName: file.name, ...rowsToImport(rows, data.meterPoints) });
    } catch (err) {
      setError(
        err instanceof Error
          ? `Bestand lezen mislukt: ${err.message}. Gebruik een .xlsx- of .csv-bestand.`
          : 'Bestand lezen mislukt.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function confirmImport() {
    if (!supabase || !preview || preview.points.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      for (let i = 0; i < preview.points.length; i += 200) {
        const chunk = preview.points.slice(i, i + 200).map((p) => ({ ...p, actief: true }));
        const { error: err } = await supabase
          .from('meter_points')
          .upsert(chunk, { onConflict: 'soort,plek' });
        if (err) throw err;
      }
      setOk(
        `Import klaar: ${preview.points.length} meetpunten verwerkt` +
          (preview.duplicates > 0
            ? `, waarvan ${preview.duplicates} bestaande punten bijgewerkt (geen dubbele rijen)`
            : '') +
          (preview.skipped > 0 ? `, ${preview.skipped} rijen overgeslagen` : '') +
          '.',
      );
      setPreview(null);
      await data.reload();
    } catch (err) {
      setError(friendlyError(err, 'Importeren mislukt.'));
    } finally {
      setBusy(false);
    }
  }


  const kinds = Object.keys(METER_LABELS) as MeterKind[];
  return (
    <section className="card">
      <h2>Meetpunten</h2>
      <p className="muted">
        De vaste opnameplekken van het kasteel: meters, legionella-controleplekken en
        temperatuurplekken. Deze lijst bepaalt de printbare opnamelijst en de keuzelijst bij
        het invoeren van een opname. De jaarlijst van Kasteel Rosendael telt 83 meetpunten;
        het actuele aantal in de database staat hieronder.
      </p>
      {data.meterPointsMissing && (
        <p className="alert alert-warn">
          De meetpunten-tabel bestaat nog niet in Supabase. Draai eenmalig{' '}
          <code>supabase/meetpunten.sql</code> in de SQL Editor; daarna kun je hier meetpunten
          invoeren en importeren.
        </p>
      )}
      {!data.isAdmin && (
        <p className="alert alert-warn">
          Alleen een beheerder kan meetpunten toevoegen, wijzigen, verwijderen of importeren.
          Je kunt de lijst hieronder wel bekijken; meterstanden invoeren kan iedereen.
        </p>
      )}
      <div className="toolbar">
        {data.isAdmin && (
          <label className="btn btn-primary file-btn">
            Importeer meetpunten uit Excel
            <input
              type="file"
              accept=".xlsx,.csv"
              hidden
              disabled={busy || data.meterPointsMissing}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void onFileChosen(file);
              }}
            />
          </label>
        )}
        <span className="muted">
          {data.meterPoints.length} meetpunten in de database (
          {data.meterPoints.filter((p) => p.actief).length} actief)
        </span>
      </div>
      {data.isAdmin && (
        <p className="muted">
          Excel-indeling: eerste rij koppen{' '}
          <strong>Soort, Plek, Eenheid, Norm, Sleutelnummer, Sleutelkleur, Notities</strong>{' '}
          (alleen Soort en Plek zijn verplicht; kopnamen mogen ook Categorie, Locatie, Ruimte of
          Omschrijving heten). Soort: gas, elektriciteit, water, warmte, legionella of temperatuur.
        </p>
      )}
      {data.isAdmin && preview && (
        <div className="import-preview">
          <h3>Voorbeeld uit {preview.fileName}</h3>
          <p>
            <strong>{preview.points.length}</strong> meetpunten herkend
            {preview.duplicates > 0 &&
              `, waarvan ${preview.duplicates} al bestaan (worden bijgewerkt, geen dubbele rijen)`}
            {preview.skipped > 0 && `, ${preview.skipped} rijen overgeslagen`}.
          </p>
          {preview.errors.map((msg) => (
            <p key={msg} className="alert alert-warn">
              {msg}
            </p>
          ))}
          {preview.points.length > 0 && (
            <div className="table-wrap">
              <table className="preview-table">
                <thead>
                  <tr>
                    <th>Soort</th>
                    <th>Plek</th>
                    <th>Eenheid</th>
                    <th>Norm</th>
                    <th>Sleutelnummer</th>
                    <th>Sleutelkleur</th>
                    <th>Notities</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.points.slice(0, 10).map((p) => (
                    <tr key={`${p.soort}|${p.plek}`}>
                      <td>{METER_LABELS[p.soort]}</td>
                      <td>{p.plek}</td>
                      <td>{p.eenheid ?? ''}</td>
                      <td>{p.norm ?? ''}</td>
                      <td>{p.sleutelnummer ?? ''}</td>
                      <td>
                        <KeyDot color={p.sleutelkleur} /> {p.sleutelkleur ?? ''}
                      </td>
                      <td>{p.notities ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {preview.points.length > 10 && (
                <p className="muted">… en nog {preview.points.length - 10} meetpunten.</p>
              )}
            </div>
          )}
          <div className="row">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || preview.points.length === 0}
              onClick={confirmImport}
            >
              {busy ? 'Bezig…' : `Importeer ${preview.points.length} meetpunten`}
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => setPreview(null)}>
              Annuleren
            </button>
          </div>
        </div>
      )}
      {error && <p className="alert alert-error">{error}</p>}
      {ok && <p className="alert alert-ok">{ok}</p>}

      {data.isAdmin && (
        <>
          <h3>{editingId ? 'Meetpunt bewerken' : 'Meetpunt handmatig toevoegen'}</h3>
          <form onSubmit={submit} className="form">
        <div className="grid-2">
          <label>
            Soort
            <select value={soort} onChange={(e) => setSoort(e.target.value as MeterKind)}>
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {METER_LABELS[k]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Plek
            <input
              required
              value={plek}
              onChange={(e) => setPlek(e.target.value)}
              placeholder="Bijv. Hoofdgebouw — keuken warmwaterkraan"
            />
          </label>
          <label>
            Eenheid
            <input value={eenheid} onChange={(e) => setEenheid(e.target.value)} placeholder="m³, kWh, °C" />
          </label>
          <label>
            Norm
            <input value={norm} onChange={(e) => setNorm(e.target.value)} placeholder="Bijv. warm ≥ 55 °C" />
          </label>
          <label>
            Sleutelnummer
            <input
              value={sleutelnummer}
              onChange={(e) => setSleutelnummer(e.target.value)}
              placeholder="Sleutel toegangsruimte/meterkast, bijv. 12"
            />
          </label>
          <label>
            Sleutelkleur
            <span className="key-color-field">
              <KeyDot color={sleutelkleur.trim() || null} />
              <input
                value={sleutelkleur}
                onChange={(e) => setSleutelkleur(e.target.value)}
                placeholder="Bijv. rood"
                list="sleutelkleur-suggesties"
              />
              <datalist id="sleutelkleur-suggesties">
                {KEY_COLOR_SUGGESTIONS.map((color) => (
                  <option key={color} value={color} />
                ))}
              </datalist>
            </span>
          </label>
        </div>
        <label>
          Notities
          <input value={notities} onChange={(e) => setNotities(e.target.value)} />
        </label>
        <div className="row">
          <button type="submit" className="btn btn-primary" disabled={busy || data.meterPointsMissing}>
            {busy ? 'Bezig…' : editingId ? 'Wijzigingen opslaan' : 'Meetpunt toevoegen'}
          </button>
          {editingId && (
            <button type="button" className="btn" onClick={resetForm}>
              Annuleren
            </button>
          )}
            </div>
          </form>
        </>
      )}

      {data.meterPoints.length === 0 ? (
        <p className="muted">
          Nog geen meetpunten in de database. Importeer je Excel-lijst of voeg punten handmatig
          toe; tot die tijd werkt een korte standaardlijst.
        </p>
      ) : (
        kinds.map((k) => {
          const group = data.meterPoints.filter((p) => p.soort === k);
          if (group.length === 0) return null;
          return (
            <div key={k}>
              <h3>
                {METER_LABELS[k]} ({group.length})
              </h3>
              <ul className="history">
                {group.map((point) => (
                  <li key={point.id} className={point.actief ? undefined : 'inactive'}>
                    <div>
                      <strong>{point.plek}</strong>
                      {!point.actief && ' (inactief)'}
                      <br />
                      <span className="muted">
                        {[
                          point.eenheid,
                          point.norm ? `norm ${point.norm}` : null,
                          point.sleutelnummer || point.sleutelkleur
                            ? `sleutel ${point.sleutelnummer ?? '—'}${point.sleutelkleur ? ` (${point.sleutelkleur})` : ''}`
                            : null,
                          point.notities,
                        ]
                          .filter(Boolean)
                          .join(' · ')}{' '}
                        <KeyDot color={point.sleutelkleur} />
                      </span>
                    </div>
                    {data.isAdmin && (
                    <div className="row">
                      <button
                        type="button"
                        className="btn btn-small"
                        onClick={() => {
                          setEditingId(point.id);
                          setSoort(point.soort);
                          setPlek(point.plek);
                          setEenheid(point.eenheid ?? '');
                          setNorm(point.norm ?? '');
                          setSleutelnummer(point.sleutelnummer ?? '');
                          setSleutelkleur(point.sleutelkleur ?? '');
                          setNotities(point.notities ?? '');
                        }}
                      >
                        Bewerken
                      </button>
                      <button type="button" className="btn btn-small" onClick={() => toggleActive(point)}>
                        {point.actief ? 'Deactiveren' : 'Activeren'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger btn-small"
                        onClick={() => removePoint(point)}
                      >
                        Verwijderen
                      </button>
                    </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          );
        })
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Bestaande meterstanden importeren uit Excel/CSV (lang, breed of
// maandkolommen). Altijd eerst een voorbeeld; importeren pas na bevestiging.
// ---------------------------------------------------------------------------
function MeterstandenImportSection({
  data,
  session,
}: {
  data: PlannerData;
  session: Session;
}) {
  const [rows, setRows] = useState<unknown[][] | null>(null);
  const [fileName, setFileName] = useState('');
  const [kindOverrides, setKindOverrides] = useState<Record<string, MeterKind | ''>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const preview: MeterImportPreview | null = useMemo(
    () =>
      rows
        ? parseMeterReadingsImport(rows, {
            existingReadings: data.readings,
            existingPoints: data.meterPoints,
            kindOverrides,
          })
        : null,
    [rows, data.readings, data.meterPoints, kindOverrides],
  );

  async function onFileChosen(file: File) {
    setError(null);
    setOk(null);
    setRows(null);
    setKindOverrides({});
    setBusy(true);
    try {
      let parsed: unknown[][];
      if (/\.csv$/i.test(file.name)) {
        parsed = parseCsv(await file.text());
      } else {
        const { readSheet } = await import('read-excel-file/browser');
        parsed = (await readSheet(file)) as unknown[][];
      }
      setFileName(file.name);
      setRows(parsed);
    } catch (err) {
      setError(
        err instanceof Error
          ? `Bestand lezen mislukt: ${err.message}. Gebruik een .xlsx- of .csv-bestand.`
          : 'Bestand lezen mislukt.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function confirmImport() {
    if (!supabase || !rows || !preview || preview.readings.length === 0) return;
    setBusy(true);
    setError(null);
    setOk(null);
    try {
      // Vlak voor het importeren opnieuw kijken wat er al staat, zodat een
      // tweede import van hetzelfde bestand niets dubbel toevoegt.
      const existingReadings: Pick<MeterReading, 'kind' | 'reading_date' | 'location'>[] = [];
      for (let from = 0; ; from += 1000) {
        const { data: page, error: err } = await supabase
          .from('meter_readings')
          .select('kind, reading_date, location')
          .range(from, from + 999);
        if (err) throw err;
        existingReadings.push(...((page ?? []) as typeof existingReadings));
        if (!page || page.length < 1000) break;
      }
      const pointsResult = await supabase.from('meter_points').select('*');
      const existingPoints = pointsResult.error
        ? []
        : ((pointsResult.data ?? []) as MeterPoint[]);
      const finalPreview = parseMeterReadingsImport(rows, {
        existingReadings,
        existingPoints,
        kindOverrides,
      });
      if (finalPreview.readings.length === 0) {
        setOk('Niets nieuws te importeren: alle herkende opnames staan al in de planner.');
        setRows(null);
        await data.reload();
        return;
      }

      // Meetpunten aanmaken mag alleen een beheerder; de standen zelf
      // importeren kan iedereen.
      let createdPoints = 0;
      if (data.isAdmin && !pointsResult.error && finalPreview.newPoints.length > 0) {
        for (let i = 0; i < finalPreview.newPoints.length; i += 200) {
          const chunk = finalPreview.newPoints.slice(i, i + 200).map((p) => ({
            soort: p.soort,
            plek: p.plek,
            eenheid: p.eenheid || METER_UNITS[p.soort] || null,
            actief: true,
          }));
          const { error: err } = await supabase
            .from('meter_points')
            .upsert(chunk, { onConflict: 'soort,plek', ignoreDuplicates: true });
          if (err) throw err;
          createdPoints += chunk.length;
        }
      }

      for (let i = 0; i < finalPreview.readings.length; i += 200) {
        const chunk = finalPreview.readings.slice(i, i + 200).map((r) => ({
          kind: r.kind,
          reading_date: r.reading_date,
          location: r.location,
          value: r.value,
          flushed: r.flushed,
          flush_minutes:
            r.flush_minutes === null ? null : Math.round(r.flush_minutes),
          water_temperature_c: r.water_temperature_c,
          recorded_by: r.recorded_by,
          notes: r.notes,
          created_by: session.user.id,
        }));
        const { error: err } = await supabase.from('meter_readings').insert(chunk);
        if (err) throw err;
      }

      setOk(
        `Import klaar: ${finalPreview.readings.length} meteropnames toegevoegd` +
          (finalPreview.duplicates > 0
            ? `, ${finalPreview.duplicates} duplicaten overgeslagen`
            : '') +
          (finalPreview.skipped > 0
            ? `, ${finalPreview.skipped} rijen/cellen overgeslagen`
            : '') +
          (createdPoints > 0
            ? `, ${createdPoints} nieuwe meetpunten aangemaakt`
            : !data.isAdmin && finalPreview.newPoints.length > 0
              ? `, ${finalPreview.newPoints.length} nieuwe meetpunten niet aangemaakt (alleen een beheerder kan meetpunten toevoegen)`
              : '') +
          '.',
      );
      setRows(null);
      setKindOverrides({});
      await data.reload();
    } catch (err) {
      setError(`Importeren mislukt: ${friendlyError(err, 'onbekende fout')}`);
      await data.reload();
    } finally {
      setBusy(false);
    }
  }


  const kinds = Object.keys(METER_LABELS) as MeterKind[];
  return (
    <section className="card">
      <h2>Bestaande meterstanden importeren</h2>
      <p className="muted">
        Staat er al een Excel-bestand waarin maandelijks de standen vanaf de opnamelijst
        worden ingevoerd? Importeer dat hier in één keer. De planner herkent drie
        indelingen: <strong>lang</strong> (kolommen Datum, Soort, Plek, Stand),{' '}
        <strong>breed</strong> (datums in de eerste kolom, per meetpunt een kolom) en{' '}
        <strong>maandkolommen</strong> (meetpunten als rijen, maanden zoals jan-26 als
        koppen). Alleen het eerste werkblad wordt gelezen. Je ziet altijd eerst een
        voorbeeld; er wordt pas geïmporteerd na jouw bevestiging en duplicaten (zelfde
        soort, plek en datum) worden overgeslagen.
      </p>
      <div className="toolbar">
        <label className="btn btn-primary file-btn">
          Importeer meterstanden uit Excel
          <input
            type="file"
            accept=".xlsx,.csv"
            hidden
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void onFileChosen(file);
            }}
          />
        </label>
      </div>
      {preview && (
        <div className="import-preview">
          <h3>Voorbeeld uit {fileName}</h3>
          <p>
            Herkende indeling: <strong>{preview.formatLabel}</strong>.{' '}
            <strong>{preview.recognized}</strong> opnames herkend
            {preview.period &&
              ` in de periode ${formatDateNL(preview.period.from)} t/m ${formatDateNL(preview.period.to)}`}
            ; daarvan zijn <strong>{preview.readings.length}</strong> nieuw
            {preview.duplicates > 0 &&
              ` en ${preview.duplicates} duplicaten (worden overgeslagen)`}
            {preview.skipped > 0 && `; ${preview.skipped} rijen/cellen overgeslagen`}
            {preview.emptyCells > 0 && `; ${preview.emptyCells} lege cellen`}
            .
          </p>
          {Object.keys(preview.kindCounts).length > 0 && (
            <p className="muted">
              Per soort:{' '}
              {kinds
                .filter((k) => preview.kindCounts[k])
                .map((k) => `${METER_LABELS[k]} ${preview.kindCounts[k]}`)
                .join(' · ')}
              {preview.newPoints.length > 0 &&
                (data.meterPointsMissing
                  ? `. ${preview.newPoints.length} meetpunten zijn nieuw, maar de meetpunten-tabel bestaat nog niet; draai eerst supabase/meetpunten.sql om ze automatisch aan te maken`
                  : data.isAdmin
                    ? `. ${preview.newPoints.length} nieuwe meetpunten worden automatisch aangemaakt`
                    : `. ${preview.newPoints.length} meetpunten zijn nieuw; alleen een beheerder kan ze toevoegen, de standen worden wel geïmporteerd`)}
              .
            </p>
          )}
          {preview.duplicateExamples.length > 0 && (
            <p className="muted">
              Voorbeelden van duplicaten: {preview.duplicateExamples.join('; ')}
              {preview.duplicates > preview.duplicateExamples.length && '; …'}
            </p>
          )}
          {preview.errors.map((msg) => (
            <p key={msg} className="alert alert-warn">
              {msg}
            </p>
          ))}
          {preview.series.length > 0 && (
            <div className="import-series">
              <h4>Soort per {preview.format === 'breed' ? 'kolom' : 'rij'}</h4>
              <p className="muted">
                Controleer de soort; kolommen/rijen op “Niet importeren” worden
                overgeslagen.
              </p>
              <ul>
                {preview.series.map((series) => (
                  <li key={series.key}>
                    <span>
                      {series.label}{' '}
                      <span className="muted">({series.values} waarden)</span>
                    </span>
                    <select
                      value={series.selectedKind}
                      aria-label={`Soort voor ${series.label}`}
                      onChange={(e) =>
                        setKindOverrides((current) => ({
                          ...current,
                          [series.key]: e.target.value as MeterKind | '',
                        }))
                      }
                    >
                      <option value="">Niet importeren</option>
                      {kinds.map((k) => (
                        <option key={k} value={k}>
                          {METER_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {preview.readings.length > 0 && (
            <div className="table-wrap">
              <table className="preview-table">
                <thead>
                  <tr>
                    <th>Datum</th>
                    <th>Soort</th>
                    <th>Plek</th>
                    <th>Stand / waarde</th>
                    <th>Opgenomen door</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.readings.slice(0, 10).map((r, index) => (
                    <tr key={`${r.kind}-${r.location}-${r.reading_date}-${index}`}>
                      <td>{formatDateNL(r.reading_date)}</td>
                      <td>{METER_LABELS[r.kind]}</td>
                      <td>{r.location ?? ''}</td>
                      <td>
                        {r.kind === 'legionella'
                          ? [
                              r.flushed ? 'doorgespoeld' : 'niet doorgespoeld',
                              r.water_temperature_c !== null
                                ? `${formatNumberNL(r.water_temperature_c)} °C`
                                : null,
                            ]
                              .filter(Boolean)
                              .join(' · ')
                          : `${formatNumberNL(r.value)} ${METER_UNITS[r.kind]}`}
                      </td>
                      <td>{r.recorded_by ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {preview.readings.length > 10 && (
                <p className="muted">
                  … en nog {preview.readings.length - 10} nieuwe opnames.
                </p>
              )}
            </div>
          )}
          <div className="row">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || preview.readings.length === 0}
              onClick={confirmImport}
            >
              {busy
                ? 'Bezig…'
                : `Importeer ${preview.readings.length} meteropnames`}
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => {
                setRows(null);
                setKindOverrides({});
              }}
            >
              Annuleren
            </button>
          </div>
        </div>
      )}
      {error && <p className="alert alert-error">{error}</p>}
      {ok && <p className="alert alert-ok">{ok}</p>}
    </section>
  );
}

function MetersTab({ data, session }: { data: PlannerData; session: Session }) {
  const [kind, setKind] = useState<MeterKind>('gas');
  const [date, setDate] = useState(() => lastPlannedReadingDay(data.tasks));
  const [location, setLocation] = useState('');
  const [value, setValue] = useState('');
  const [flushed, setFlushed] = useState(true);
  const [flushMinutes, setFlushMinutes] = useState('');
  const [waterTemp, setWaterTemp] = useState('');
  const [recordedBy, setRecordedBy] = useState('');
  const [notes, setNotes] = useState('');
  const [filter, setFilter] = useState<'alle' | MeterKind>('alle');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportOk, setExportOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setError(null);
    setOk(null);
    try {
      const numericValue = parseNumberInput(value);
      if (kind !== 'legionella' && numericValue === null) {
        throw new Error('Vul een stand of waarde in (komma mag, bijv. 61,5).');
      }
      if (kind !== 'temperatuur' && kind !== 'legionella' && (numericValue ?? 0) < 0) {
        throw new Error('Een meterstand kan niet negatief zijn.');
      }
      const { error: err } = await supabase.from('meter_readings').insert({
        kind,
        reading_date: date,
        location: location.trim() || null,
        value: kind === 'legionella' ? null : numericValue,
        flushed: kind === 'legionella' ? flushed : null,
        flush_minutes: kind === 'legionella' ? parseNumberInput(flushMinutes) : null,
        water_temperature_c: kind === 'legionella' ? parseNumberInput(waterTemp) : null,
        recorded_by: recordedBy.trim() || session.user.email || null,
        notes: notes.trim() || null,
        created_by: session.user.id,
      });
      if (err) throw err;
      setOk(`${METER_LABELS[kind]} opgeslagen voor ${formatDateNL(date)}.`);
      setValue('');
      setFlushMinutes('');
      setWaterTemp('');
      setNotes('');
      await data.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Opslaan mislukt.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(reading: MeterReading) {
    if (!supabase) return;
    if (!window.confirm('Deze opname verwijderen?')) return;
    const { error: err } = await supabase
      .from('meter_readings')
      .delete()
      .eq('id', reading.id);
    if (err) window.alert(err.message);
    await data.reload();
  }

  async function exportExcel() {
    setExportError(null);
    setExportOk(null);
    if (data.readings.length === 0) {
      setExportError('Er zijn nog geen meteropnames om te exporteren. Voer eerst een opname in.');
      return;
    }
    setExporting(true);
    try {
      // Pas laden bij exporteren, zodat de planner zelf licht blijft.
      const { default: writeXlsxFile } = await import('write-excel-file/browser');
      const sorted = [...data.readings].sort(
        (a, b) =>
          a.reading_date.localeCompare(b.reading_date) ||
          METER_LABELS[a.kind].localeCompare(METER_LABELS[b.kind], 'nl-NL') ||
          (a.location ?? '').localeCompare(b.location ?? '', 'nl-NL'),
      );
      const headers = [
        'Datum',
        'Soort',
        'Plek/meter/tappunt',
        'Sleutelnummer',
        'Sleutelkleur',
        'Stand/waarde',
        'Eenheid',
        'Verbruik sinds vorige stand',
        'Doorgespoeld',
        'Doorspoelduur (min)',
        'Watertemperatuur na doorspoelen (°C)',
        'Opgenomen door',
        'Notities',
      ];
      const rows = sorted.map((r) => {
        const prev =
          r.kind !== 'legionella' && r.kind !== 'temperatuur'
            ? previousSamePlace(data.readings, r)
            : undefined;
        const consumption =
          prev && r.value !== null && prev.value !== null ? r.value - prev.value : null;
        const point = data.meterPoints.find(
          (p) =>
            p.soort === r.kind &&
            p.plek.trim().toLocaleLowerCase('nl-NL') ===
              (r.location ?? '').trim().toLocaleLowerCase('nl-NL'),
        );
        return [
          { value: parseISODate(r.reading_date), type: Date, format: 'dd-mm-yyyy' },
          METER_LABELS[r.kind],
          r.location ?? null,
          point?.sleutelnummer ?? null,
          point?.sleutelkleur ?? null,
          r.value !== null ? { value: r.value, type: Number, format: '#,##0.###' } : null,
          METER_UNITS[r.kind] || null,
          consumption !== null
            ? { value: consumption, type: Number, format: '#,##0.###' }
            : null,
          r.kind === 'legionella' ? (r.flushed ? 'Ja' : 'Nee') : null,
          r.flush_minutes !== null
            ? { value: r.flush_minutes, type: Number, format: '#,##0.###' }
            : null,
          r.water_temperature_c !== null
            ? { value: r.water_temperature_c, type: Number, format: '#,##0.0' }
            : null,
          r.recorded_by ?? null,
          r.notes ?? null,
        ];
      });
      const fileName = `meterstanden-kasteel-rozendaal-${todayISO()}.xlsx`;
      await writeXlsxFile(
        [
          headers.map((h) => ({
            value: h,
            fontWeight: 'bold' as const,
            backgroundColor: '#eef3ea',
          })),
          ...rows,
        ],
        {
          sheet: 'Meterstanden',
          columns: [
            { width: 12 },
            { width: 24 },
            { width: 26 },
            { width: 16 },
            { width: 16 },
            { width: 15 },
            { width: 10 },
            { width: 24 },
            { width: 14 },
            { width: 18 },
            { width: 34 },
            { width: 20 },
            { width: 30 },
          ],
        },
      ).toFile(fileName);
      setExportOk(`Excel-bestand gedownload: ${fileName} (${sorted.length} opnames).`);
    } catch (err) {
      setExportError(
        err instanceof Error
          ? `Exporteren naar Excel mislukt: ${err.message}`
          : 'Exporteren naar Excel mislukt.',
      );
    } finally {
      setExporting(false);
    }
  }

  const history = data.readings.filter((r) => filter === 'alle' || r.kind === filter);

  return (
    <>
    <div className="screen-only">
      <section className="card">
        <h2>Laatste opname per soort</h2>
        <p className="muted">
          <ReadingDayIntro planned={plannedReadingDay(data.tasks)} /> Een stand van enkele weken
          oud is normaal.
        </p>
        <LatestReadings data={data} />
      </section>

      <JaarlijstSection
        readings={data.readings}
        meterPoints={data.meterPoints}
        session={session}
        reload={data.reload}
      />

      <MeterstandenImportSection data={data} session={session} />

      <MeetpuntenSection data={data} />

      <section className="card">
        <h2>Opname invoeren</h2>
        <form onSubmit={submit} className="form">
          <div className="grid-2">
            <label>
              Soort
              <select value={kind} onChange={(e) => setKind(e.target.value as MeterKind)}>
                {(Object.keys(METER_LABELS) as MeterKind[]).map((k) => (
                  <option key={k} value={k}>
                    {METER_LABELS[k]}
                    {METER_UNITS[k] ? ` (${METER_UNITS[k]})` : ''}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Datum
              <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
          </div>
          {date &&
            !isFirstThursday(date) &&
            !data.tasks.some(
              (t) => t.due_date === date && t.recurrence === 'monthly_first_thursday',
            ) && (
              <p className="alert alert-warn">
                Let op: {formatDateNL(date)} is geen 1e donderdag van de maand en staat ook niet
                als aangepaste opnamedatum in de planning. Opslaan kan wel, bijvoorbeeld bij een
                metervervanging of extra controle.
              </p>
            )}
          <label>
            Meter / tappunt / meetplek
            <input
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Kies een meetpunt of typ zelf een plek"
              list="meetpunten-lijst"
            />
            <datalist id="meetpunten-lijst">
              {(data.meterPoints.some((point) => point.actief)
                ? data.meterPoints
                    .filter((point) => point.actief && point.soort === kind)
                    .map((point) => point.plek)
                : STANDARD_MEASUREMENT_POINTS.filter((point) => point.kind === kind).map(
                    (point) => point.location,
                  )
              ).map((plek) => (
                <option key={plek} value={plek} />
              ))}
            </datalist>
          </label>
          {kind === 'legionella' ? (
            <div className="grid-2">
              <label className="check check-block">
                <input
                  type="checkbox"
                  checked={flushed}
                  onChange={(e) => setFlushed(e.target.checked)}
                />
                Doorgespoeld
              </label>
              <label>
                Doorspoelduur (minuten)
                <input
                  inputMode="decimal"
                  value={flushMinutes}
                  onChange={(e) => setFlushMinutes(e.target.value)}
                  placeholder="5"
                />
              </label>
              <label>
                Watertemperatuur na doorspoelen (°C)
                <input
                  inputMode="decimal"
                  value={waterTemp}
                  onChange={(e) => setWaterTemp(e.target.value)}
                  placeholder="61,0"
                />
              </label>
            </div>
          ) : (
            <label>
              {kind === 'temperatuur' ? 'Temperatuur (°C)' : `Meterstand (${METER_UNITS[kind]})`}
              <input
                required
                inputMode="decimal"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder={kind === 'temperatuur' ? '61,5' : '12345,6'}
              />
            </label>
          )}
          <div className="grid-2">
            <label>
              Opgenomen door
              <input
                value={recordedBy}
                onChange={(e) => setRecordedBy(e.target.value)}
                placeholder="Naam"
              />
            </label>
            <label>
              Notities
              <input value={notes} onChange={(e) => setNotes(e.target.value)} />
            </label>
          </div>
          {error && <p className="alert alert-error">{error}</p>}
          {ok && <p className="alert alert-ok">{ok}</p>}
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Bezig…' : 'Opname opslaan'}
          </button>
        </form>
      </section>

      <section className="card">
        <div className="toolbar">
          <h2>Geschiedenis</h2>
          <button type="button" className="btn" onClick={() => window.print()}>
            Print opnamelijst
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={exportExcel}
            disabled={exporting}
          >
            {exporting ? 'Bezig…' : 'Exporteer naar Excel'}
          </button>
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value as typeof filter)}
            aria-label="Filter op soort"
          >
            <option value="alle">Alle soorten</option>
            {(Object.keys(METER_LABELS) as MeterKind[]).map((k) => (
              <option key={k} value={k}>
                {METER_LABELS[k]}
              </option>
            ))}
          </select>
        </div>
        {exportError && <p className="alert alert-error">{exportError}</p>}
        {exportOk && <p className="alert alert-ok">{exportOk}</p>}
        {history.length === 0 ? (
          <p className="muted">Nog geen opnames.</p>
        ) : (
          <ul className="history">
            {history.map((r) => {
              const prev =
                r.kind !== 'legionella' && r.kind !== 'temperatuur'
                  ? previousSamePlace(data.readings, r)
                  : undefined;
              const consumption =
                prev && r.value !== null && prev.value !== null
                  ? ` · verbruik ${formatNumberNL(r.value - prev.value)} ${METER_UNITS[r.kind]}`
                  : '';
              return (
                <li key={r.id}>
                  <div>
                    <strong>{METER_LABELS[r.kind]}</strong>
                    {r.location ? ` · ${r.location}` : ''} · {formatDateNL(r.reading_date)}
                    <br />
                    <span className="muted">
                      {r.kind === 'legionella'
                        ? [
                            r.flushed ? 'doorgespoeld' : 'niet doorgespoeld',
                            r.flush_minutes !== null ? `${r.flush_minutes} min` : null,
                            r.water_temperature_c !== null
                              ? `${formatNumberNL(r.water_temperature_c)} °C`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')
                        : `${r.waarde_tekst ?? formatNumberNL(r.value)} ${r.waarde_tekst ? '' : METER_UNITS[r.kind]}${consumption}`}
                      {r.recorded_by ? ` · door ${r.recorded_by}` : ''}
                      {r.notes ? ` · ${r.notes}` : ''}
                    </span>
                  </div>
                  <button type="button" className="btn btn-danger btn-small" onClick={() => remove(r)}>
                    Verwijderen
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
    <PrintMeasurementList readings={data.readings} meterPoints={data.meterPoints} tasks={data.tasks} />
    </>
  );
}

// ---------------------------------------------------------------------------
// Team
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Nieuwe accounts: melding voor beheerders
// ---------------------------------------------------------------------------
// Een account vraagt aandacht als het recent is aangemaakt (14 dagen) of
// als er nog geen teamlid met hetzelfde e-mailadres in de teamlijst staat.
// Het eigen account telt niet mee, anders blijft Rob zichzelf zien zolang
// hij niet als teamlid is ingevoerd.
const NEW_ACCOUNT_DAYS = 14;

function isRecentProfile(profile: Profile): boolean {
  if (!profile.created_at) return false;
  const created = new Date(profile.created_at).getTime();
  if (Number.isNaN(created)) return false;
  return Date.now() - created <= NEW_ACCOUNT_DAYS * 24 * 60 * 60 * 1000;
}

function profilesNeedingAttention(data: PlannerData, session: Session): Profile[] {
  const memberEmails = new Set(
    data.members
      .map((member) => member.email?.trim().toLowerCase())
      .filter((email): email is string => Boolean(email)),
  );
  return data.profiles
    .filter((profile) => profile.id !== session.user.id)
    .filter(
      (profile) =>
        isRecentProfile(profile) || !memberEmails.has(profile.email.trim().toLowerCase()),
    )
    .sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''));
}

function formatProfileDate(profile: Profile): string | null {
  if (!profile.created_at) return null;
  const date = new Date(profile.created_at);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString('nl-NL', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

// Browsermelding zodra er tijdens het openstaan van de planner een nieuw
// profiel bijkomt. Alleen voor beheerders en alleen als de browser daar
// toestemming voor heeft gegeven (knop in de sectie Nieuwe accounts).
// De eerste lading profielen is de uitgangssituatie en geeft geen melding.
function NewAccountNotifier({ data, session }: { data: PlannerData; session: Session }) {
  const knownIds = useRef<Set<string> | null>(null);

  useEffect(() => {
    if (data.loading) return;
    const ids = new Set(data.profiles.map((profile) => profile.id));
    if (knownIds.current === null) {
      knownIds.current = ids;
      return;
    }
    const fresh = data.profiles.filter(
      (profile) => !knownIds.current?.has(profile.id) && profile.id !== session.user.id,
    );
    knownIds.current = ids;
    if (!data.isAdmin || fresh.length === 0) return;
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    for (const profile of fresh) {
      try {
        const notification = new Notification('Nieuw account in de onderhoudsplanner', {
          body: `${profile.display_name || profile.email} (${profile.email}) heeft een account aangemaakt. Kijk in het tabblad Team bij Nieuwe accounts.`,
          tag: `nieuw-account-${profile.id}`,
        });
        notification.onclick = () => window.focus();
      } catch {
        // Sommige mobiele browsers ondersteunen dit niet zonder service
        // worker; de sectie Nieuwe accounts blijft dan de melding.
      }
    }
  }, [data.loading, data.profiles, data.isAdmin, session.user.id]);

  return null;
}

function NewAccountsSection({ data, session }: { data: PlannerData; session: Session }) {
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported',
  );
  const attention = profilesNeedingAttention(data, session);
  const memberEmails = new Set(
    data.members
      .map((member) => member.email?.trim().toLowerCase())
      .filter((email): email is string => Boolean(email)),
  );

  async function askPermission() {
    if (!('Notification' in window)) return;
    try {
      setPermission(await Notification.requestPermission());
    } catch {
      setPermission(Notification.permission);
    }
  }

  return (
    <section className="card">
      <h2>
        Nieuwe accounts{' '}
        {attention.length > 0 && <span className="badge badge-new">{attention.length}</span>}
      </h2>
      <p className="muted">
        Hier zie je accounts die in de afgelopen {NEW_ACCOUNT_DAYS} dagen zijn aangemaakt of
        waarvan het e-mailadres nog niet bij een teamlid in de teamlijst staat. Zodra je het
        teamlid met hetzelfde e-mailadres toevoegt, verdwijnt die waarschuwing. Deze lijst
        werkt realtime bij, zonder verversen.
      </p>
      {permission === 'default' && (
        <p>
          <button type="button" className="btn" onClick={askPermission}>
            Zet browsermeldingen aan
          </button>{' '}
          <span className="muted">
            Dan krijg je een melding op dit apparaat zodra er een nieuw account bijkomt terwijl
            de planner openstaat.
          </span>
        </p>
      )}
      {permission === 'granted' && (
        <p className="muted">
          Browsermeldingen staan aan op dit apparaat: een nieuw account geeft een melding
          terwijl de planner openstaat.
        </p>
      )}
      {permission === 'denied' && (
        <p className="muted">
          Browsermeldingen zijn in deze browser geweigerd. Zet ze aan in de
          site-instellingen van je browser als je een melding wilt; deze lijst blijft in elk
          geval werken.
        </p>
      )}
      {permission === 'unsupported' && (
        <p className="muted">
          Deze browser ondersteunt geen meldingen vanuit de planner. Deze lijst blijft in elk
          geval werken.
        </p>
      )}
      {attention.length === 0 ? (
        <p className="muted">Geen nieuwe accounts die aandacht nodig hebben.</p>
      ) : (
        <ul className="history">
          {attention.map((profile) => {
            const hasMember = memberEmails.has(profile.email.trim().toLowerCase());
            const created = formatProfileDate(profile);
            return (
              <li key={profile.id}>
                <div>
                  <strong>{profile.display_name || profile.email}</strong>{' '}
                  {isRecentProfile(profile) && <span className="badge badge-new">Nieuw</span>}{' '}
                  {!hasMember && (
                    <span className="badge badge-today">Nog geen teamlid</span>
                  )}{' '}
                  {profile.is_admin && <span className="badge badge-admin">Beheerder</span>}
                  <br />
                  <span className="muted">{profile.email}</span>
                  {created && (
                    <>
                      <br />
                      <span className="muted">Account aangemaakt op {created}</span>
                    </>
                  )}
                  {!hasMember && (
                    <>
                      <br />
                      <span className="muted">
                        Voeg dit e-mailadres toe bij een teamlid hieronder, dan is het account
                        gekoppeld.
                      </span>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Teamlid uitnodigen (alleen beheerders)
// ---------------------------------------------------------------------------
// De knoppen hiervoor staan alleen in beeld als data.isAdmin waar is, en
// de Edge Function invite-member controleert server-side ook nog eens
// profiles.is_admin. Zo kan een niet-beheerder ook via een directe
// aanroep niemand uitnodigen. Zelf aanmelden ("Allow new users to sign
// up") hoeft hiervoor nooit open te staan.
interface InviteMemberInput {
  email: string;
  name?: string;
  role?: string;
}

interface InviteResponse {
  ok?: boolean;
  email?: string;
  message?: string;
  error?: string;
  code?: string;
}

async function inviteTeamMember(input: InviteMemberInput): Promise<string> {
  if (!supabase) throw new Error('Supabase is nog niet gekoppeld.');
  const email = input.email.trim().toLowerCase();
  const { data, error } = await supabase.functions.invoke<InviteResponse>('invite-member', {
    body: {
      email,
      name: input.name?.trim() || undefined,
      role: input.role?.trim() || undefined,
      redirectTo: window.location.origin,
    },
  });
  if (!error && data?.ok) {
    return (
      data.message ??
      `Uitnodiging verstuurd naar ${email}. Het teamlid klikt op de link in de e-mail en kiest in de planner een wachtwoord.`
    );
  }

  // Fout van de Edge Function: de nette Nederlandse melding en code
  // staan in de response body.
  let payload: InviteResponse | null = data ?? null;
  let status: number | undefined;
  const context = (error as { context?: Response } | null)?.context;
  if (context && typeof context.status === 'number') {
    status = context.status;
    try {
      payload = (await context.clone().json()) as InviteResponse;
    } catch {
      // Geen JSON-body; hieronder valt de melding terug op de status.
    }
  }
  const code = payload?.code;
  const serverError = payload?.error;
  const message = error instanceof Error ? error.message : '';

  if (status === 404 || /function.*not found|not found.*function/i.test(message)) {
    throw new Error(
      'De uitnodigfunctie "invite-member" is nog niet gedeployed in dit Supabase-project. Deploy hem eenmalig via Supabase → Edge Functions → Deploy a new function → Via editor (naam: invite-member, code uit supabase/functions/invite-member/index.ts, "Verify JWT" aan laten staan) en probeer het daarna opnieuw. Tot dan kun je uitnodigen via Supabase → Authentication → Users → Invite user.',
    );
  }
  if (code === 'not_admin' || status === 403) {
    throw new Error('Alleen een beheerder kan teamleden uitnodigen.');
  }
  if (code === 'not_authenticated' || status === 401) {
    throw new Error('Je sessie is verlopen. Log opnieuw in en probeer het daarna nog een keer.');
  }
  if (serverError) throw new Error(serverError);
  if (/failed to fetch|failed to send a request|network/i.test(message)) {
    throw new Error(
      'Verbinding met de uitnodigfunctie mislukt. Controleer je internetverbinding; blijft het mislukken, dan is "invite-member" waarschijnlijk nog niet gedeployed in dit Supabase-project (Supabase → Edge Functions).',
    );
  }
  throw new Error('De uitnodiging versturen is mislukt. Probeer het opnieuw.');
}

function InviteMemberSection({ data }: { data: PlannerData }) {
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!supabase) return;
    const cleanEmail = email.trim().toLowerCase();
    const cleanName = name.trim();
    const cleanRole = role.trim();
    setBusy(true);
    setError(null);
    setOk(null);
    try {
      const message = await inviteTeamMember({
        email: cleanEmail,
        name: cleanName || undefined,
        role: cleanRole || undefined,
      });
      let extra = '';
      if (cleanName) {
        // Meteen ook in de teamlijst zetten/bijwerken, zodat het nieuwe
        // teamlid direct aan klussen toegewezen kan worden en het
        // account via het e-mailadres gekoppeld is.
        const existing = data.members.find(
          (member) => member.email?.trim().toLowerCase() === cleanEmail,
        );
        const { error: memberError } = existing
          ? await supabase
              .from('team_members')
              .update({ name: cleanName, role: cleanRole || existing.role })
              .eq('id', existing.id)
          : await supabase.from('team_members').insert({
              name: cleanName,
              role: cleanRole || null,
              email: cleanEmail,
              phone: null,
            });
        extra = memberError
          ? ' Let op: de teamlijst bijwerken is niet gelukt; voeg het teamlid hieronder handmatig toe met hetzelfde e-mailadres.'
          : existing
            ? ' Het teamlid is ook bijgewerkt in de teamlijst.'
            : ' Het teamlid is ook toegevoegd aan de teamlijst.';
      }
      setOk(message + extra);
      setEmail('');
      setName('');
      setRole('');
      await data.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'De uitnodiging versturen is mislukt.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2>Nodig teamlid uit</h2>
      <p className="muted">
        Alleen beheerders zien dit formulier. Het aanmelden mag gewoon dicht blijven staan:
        een nieuw teamlid krijgt per e-mail een uitnodigingslink en kiest daarmee in de
        planner zelf een wachtwoord. Vul je ook een naam in, dan komt het teamlid meteen in
        de teamlijst te staan. De link is beperkt geldig; is hij verlopen, stuur dan hier
        opnieuw een uitnodiging naar hetzelfde adres. Laat het teamlid ook in de spammap
        kijken; de afzender is Supabase.
      </p>
      <form onSubmit={submit} className="form">
        <div className="grid-2">
          <label>
            E-mailadres *
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="naam@voorbeeld.nl"
            />
          </label>
          <label>
            Naam (optioneel)
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            Rol (optioneel)
            <input
              value={role}
              onChange={(e) => setRole(e.target.value)}
              placeholder="Bijv. coördinator, tuin, installaties"
            />
          </label>
        </div>
        {error && <p className="alert alert-error">{error}</p>}
        {ok && <p className="alert alert-ok">{ok}</p>}
        <div className="row">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Bezig…' : 'Stuur uitnodiging'}
          </button>
        </div>
      </form>
    </section>
  );
}

// Medebeheerder maken of beheerdersrechten intrekken, altijd met bevestiging.
// Geeft true terug als er echt iets is gewijzigd.
async function confirmToggleAdmin(profile: Profile, label?: string): Promise<boolean> {
  if (!supabase) return false;
  const makeAdmin = !profile.is_admin;
  const who = label ?? profile.email;
  const question = makeAdmin
    ? `${who} medebeheerder maken? Een beheerder kan teamleden en meetpunten toevoegen, wijzigen en verwijderen, en andere beheerders aanwijzen.`
    : `Beheerdersrechten van ${who} intrekken? Daarna kan dit account teamleden en meetpunten alleen nog bekijken.`;
  if (!window.confirm(question)) return false;
  const { error: err } = await supabase
    .from('profiles')
    .update({ is_admin: makeAdmin })
    .eq('id', profile.id);
  if (err) throw err;
  return true;
}

function BeheerdersSection({ data, session }: { data: PlannerData; session: Session }) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const adminCount = data.profiles.filter((profile) => profile.is_admin).length;

  async function toggleAdmin(profile: Profile) {
    setBusyId(profile.id);
    setError(null);
    setOk(null);
    try {
      const changed = await confirmToggleAdmin(profile);
      if (changed) {
        setOk(
          profile.is_admin
            ? `${profile.email} is geen beheerder meer.`
            : `${profile.email} is nu medebeheerder.`,
        );
        await data.reload();
      }
    } catch (err) {
      setError(friendlyError(err, 'Beheerdersrechten wijzigen mislukt.'));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="card">
      <h2>Beheerders</h2>
      <p className="muted">
        Alleen beheerders kunnen teamleden en meetpunten toevoegen, wijzigen of verwijderen.
        Werkzaamheden en meterstanden kan iedereen met een account bewerken. Hieronder zie je
        alle accounts; als beheerder kun je iemand beheerder maken of de beheerdersrechten
        intrekken. De laatste beheerder kan zichzelf niet degraderen.
      </p>
      {error && <p className="alert alert-error">{error}</p>}
      {ok && <p className="alert alert-ok">{ok}</p>}
      {data.profiles.length === 0 ? (
        <p className="muted">Nog geen accounts gevonden.</p>
      ) : (
        <ul className="history">
          {data.profiles.map((profile) => {
            const isSelf = profile.id === session.user.id;
            const lastAdmin = profile.is_admin && adminCount <= 1;
            return (
              <li key={profile.id}>
                <div>
                  <strong>{profile.display_name || profile.email}</strong>{' '}
                  {profile.is_admin && <span className="badge badge-admin">Beheerder</span>}
                  {isSelf && <span className="badge badge-plain">jij</span>}
                  <br />
                  <span className="muted">{profile.email}</span>
                  {lastAdmin && (
                    <>
                      <br />
                      <span className="muted">
                        Dit is de enige beheerder; maak eerst iemand anders beheerder.
                      </span>
                    </>
                  )}
                </div>
                <div className="row">
                  <button
                    type="button"
                    className={profile.is_admin ? 'btn btn-danger btn-small' : 'btn btn-small'}
                    disabled={busyId === profile.id || lastAdmin}
                    onClick={() => toggleAdmin(profile)}
                  >
                    {busyId === profile.id
                      ? 'Bezig…'
                      : profile.is_admin
                        ? 'Beheerdersrechten intrekken'
                        : 'Maak medebeheerder'}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function TeamTab({ data, session }: { data: PlannerData; session: Session }) {
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adminBusyId, setAdminBusyId] = useState<string | null>(null);
  const [adminMessage, setAdminMessage] = useState<string | null>(null);
  const [inviteBusyId, setInviteBusyId] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const editFormRef = useRef<HTMLElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const adminCount = data.profiles.filter((profile) => profile.is_admin).length;

  async function toggleMemberAdmin(member: TeamMember, profile: Profile) {
    setAdminBusyId(member.id);
    setAdminMessage(null);
    try {
      const changed = await confirmToggleAdmin(profile, member.name);
      if (changed) {
        setAdminMessage(
          profile.is_admin
            ? `${member.name} is geen beheerder meer.`
            : `${member.name} is nu medebeheerder.`,
        );
        await data.reload();
      }
    } catch (err) {
      window.alert(friendlyError(err, 'Beheerdersrechten wijzigen mislukt.'));
    } finally {
      setAdminBusyId(null);
    }
  }

  // Alleen bereikbaar via de knop op de kaart, die alleen beheerders
  // zien; de Edge Function controleert is_admin server-side opnieuw.
  async function inviteMember(member: TeamMember) {
    if (!member.email) return;
    if (
      !window.confirm(
        `Uitnodiging sturen naar ${member.name} (${member.email})? Het teamlid krijgt per e-mail een link om in de planner een wachtwoord te kiezen.`,
      )
    )
      return;
    setInviteBusyId(member.id);
    setInviteError(null);
    setAdminMessage(null);
    try {
      const message = await inviteTeamMember({
        email: member.email,
        name: member.name,
        role: member.role ?? undefined,
      });
      setAdminMessage(message);
      await data.reload();
    } catch (err) {
      setInviteError(
        err instanceof Error ? err.message : 'De uitnodiging versturen is mislukt.',
      );
    } finally {
      setInviteBusyId(null);
    }
  }

  function startEdit(member: TeamMember) {
    setEditingId(member.id);
    setName(member.name);
    setRole(member.role ?? '');
    setEmail(member.email ?? '');
    setPhone(member.phone ?? '');
    setError(null);
    setSavedMessage(null);
    // Het bewerkformulier staat boven de lange teamlijst. Zonder scrollen
    // lijkt klikken op Bewerken niets te doen, omdat het ingevulde
    // formulier buiten beeld staat.
    window.requestAnimationFrame(() => {
      editFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      nameInputRef.current?.focus({ preventScroll: true });
    });
  }

  function reset() {
    setEditingId(null);
    setName('');
    setRole('');
    setEmail('');
    setPhone('');
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setError(null);
    setSavedMessage(null);
    try {
      const payload = {
        name: name.trim(),
        role: role.trim() || null,
        email: email.trim() || null,
        phone: phone.trim() || null,
      };
      const wasEditing = Boolean(editingId);
      const { data: savedRows, error: err } = editingId
        ? await supabase
            .from('team_members')
            .update(payload)
            .eq('id', editingId)
            .select('id')
        : await supabase.from('team_members').insert(payload).select('id');
      if (err) throw err;
      // Een update die door rechten geen rij raakt geeft in Supabase geen
      // fout terug. Controleer daarom echt dat er een rij is opgeslagen,
      // in plaats van stil het formulier leeg te maken.
      if (!savedRows || savedRows.length === 0) {
        throw new Error(
          'Het teamlid is niet opgeslagen. Controleer of je als beheerder bent ingelogd en probeer het opnieuw.',
        );
      }
      reset();
      setSavedMessage(
        wasEditing ? `Wijzigingen voor ${payload.name} zijn opgeslagen.` : `${payload.name} is toegevoegd.`,
      );
      await data.reload();
    } catch (err) {
      setError(friendlyError(err, 'Opslaan mislukt.'));
    } finally {
      setBusy(false);
    }
  }

  async function remove(member: TeamMember) {
    if (!supabase) return;
    if (
      !window.confirm(
        `Teamlid "${member.name}" verwijderen? Toegewezen klussen blijven bestaan, alleen de toewijzing aan deze persoon verdwijnt.`,
      )
    )
      return;
    const { data: deletedRows, error: err } = await supabase
      .from('team_members')
      .delete()
      .eq('id', member.id)
      .select('id');
    if (err) {
      window.alert(friendlyError(err, 'Verwijderen mislukt.'));
    } else if (!deletedRows || deletedRows.length === 0) {
      window.alert(
        'Het teamlid is niet verwijderd. Controleer of je als beheerder bent ingelogd en probeer het opnieuw.',
      );
    }
    await data.reload();
  }

  return (
    <div>
      {data.isAdmin && <InviteMemberSection data={data} />}
      {data.isAdmin && <NewAccountsSection data={data} session={session} />}
      {data.isAdmin && <BeheerdersSection data={data} session={session} />}
      {!data.isAdmin && (
        <section className="card">
          <h2>Team</h2>
          <p className="alert alert-warn">
            Alleen een beheerder kan teamleden toevoegen, wijzigen of verwijderen. Je kunt de
            teamleden hieronder wel bekijken.
          </p>
        </section>
      )}
      {data.isAdmin && (
      <section className="card" ref={editFormRef}>
        <h2>{editingId ? `Teamlid bewerken: ${name}` : 'Teamlid toevoegen'}</h2>
        <p className="muted">
          E-mailadres en telefoonnummer zijn optioneel. Contactgegevens zijn alleen zichtbaar
          voor ingelogde teamleden; deel ze niet buiten het team.
        </p>
        <form onSubmit={submit} className="form">
          <div className="grid-2">
            <label>
              Naam *
              <input
                ref={nameInputRef}
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              Rol
              <input
                value={role}
                onChange={(e) => setRole(e.target.value)}
                placeholder="Bijv. coördinator, tuin, installaties"
              />
            </label>
            <label>
              E-mailadres (optioneel)
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            <label>
              Telefoonnummer (optioneel)
              <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </label>
          </div>
          {error && <p className="alert alert-error">{error}</p>}
          {savedMessage && <p className="alert alert-ok">{savedMessage}</p>}
          <div className="row">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Bezig…' : editingId ? 'Wijzigingen opslaan' : 'Toevoegen'}
            </button>
            {editingId && (
              <button type="button" className="btn" onClick={reset}>
                Annuleren
              </button>
            )}
          </div>
        </form>
      </section>
      )}

      {adminMessage && <p className="alert alert-ok">{adminMessage}</p>}
      {inviteError && <p className="alert alert-error">{inviteError}</p>}
      {data.members.length === 0 ? (
        <p className="muted">Nog geen teamleden toegevoegd.</p>
      ) : (
        data.members.map((member) => {
          const openCount = data.tasks.filter(
            (t) =>
              t.status === 'open' &&
              data.assignees.some(
                (a) => a.task_id === t.id && a.team_member_id === member.id,
              ),
          ).length;
          const memberProfile = member.email
            ? data.profiles.find(
                (profile) =>
                  profile.email.toLowerCase() === member.email?.toLowerCase(),
              )
            : undefined;
          const memberIsLastAdmin = Boolean(memberProfile?.is_admin && adminCount <= 1);
          return (
            <article key={member.id} className="card task">
              <div className="task-head">
                <h3>
                  {member.name}{' '}
                  {memberProfile?.is_admin && (
                    <span className="badge badge-admin">Beheerder</span>
                  )}
                </h3>
                <span className="badge badge-plain">{openCount} open klussen</span>
              </div>
              {member.role && <p className="muted">{member.role}</p>}
              <p>
                {member.email && (
                  <>
                    <a href={`mailto:${member.email}`}>{member.email}</a>{' '}
                  </>
                )}
                {member.phone && <a href={`tel:${member.phone}`}>{member.phone}</a>}
              </p>
              {data.isAdmin && (
                <>
                  <div className="row">
                    <button type="button" className="btn" onClick={() => startEdit(member)}>
                      Bewerken
                    </button>
                    <button type="button" className="btn btn-danger" onClick={() => remove(member)}>
                      Verwijderen
                    </button>
                    {!memberProfile && member.email && (
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={inviteBusyId === member.id}
                        onClick={() => inviteMember(member)}
                      >
                        {inviteBusyId === member.id ? 'Bezig…' : 'Stuur uitnodiging'}
                      </button>
                    )}
                    {memberProfile && (
                      <button
                        type="button"
                        className={memberProfile.is_admin ? 'btn btn-danger' : 'btn'}
                        disabled={adminBusyId === member.id || memberIsLastAdmin}
                        title={
                          memberIsLastAdmin
                            ? 'Dit is de enige beheerder; maak eerst iemand anders medebeheerder.'
                            : undefined
                        }
                        onClick={() => toggleMemberAdmin(member, memberProfile)}
                      >
                        {adminBusyId === member.id
                          ? 'Bezig…'
                          : memberProfile.is_admin
                            ? 'Beheerdersrechten intrekken'
                            : 'Maak medebeheerder'}
                      </button>
                    )}
                  </div>
                  {!memberProfile && (
                    <p className="muted">
                      {member.email
                        ? 'Nog geen account met dit e-mailadres. Klik op "Stuur uitnodiging"; het aanmelden hoeft daarvoor niet open te staan. Daarna kun je hier medebeheerder maken.'
                        : 'Vul eerst een e-mailadres in; daarna kun je dit teamlid hier uitnodigen en medebeheerder maken.'}
                    </p>
                  )}
                  {memberIsLastAdmin && (
                    <p className="muted">
                      Dit is de enige beheerder; maak eerst iemand anders medebeheerder.
                    </p>
                  )}
                </>
              )}
            </article>
          );
        })
      )}
      <ChangePasswordSection />
    </div>
  );
}

// ---------------------------------------------------------------------------

// Open klussen zonder datum plus open groeilijst-items, voor het extra blok
// in het weekoverzicht. Ontbreekt de groeilijst-tabel nog (groeilijst.sql
// niet gedraaid), dan is data.backlog leeg en toont het blok alleen de
// klussen zonder datum; de rest van het overzicht blijft werken.
interface OpenUndatedItem {
  key: string;
  title: string;
  location: string | null;
  category: string | null;
  priority: Priority;
  duration_minutes: number | null;
  source: 'Zonder datum' | 'Groeilijst';
  names: string[];
}

function openUndatedItems(data: PlannerData): OpenUndatedItem[] {
  const fromTasks: OpenUndatedItem[] = data.tasks
    .filter((t) => t.status === 'open' && !t.due_date)
    .map((t) => ({
      key: `taak-${t.id}`,
      title: t.title,
      location: t.location,
      category: t.category,
      priority: t.priority,
      duration_minutes: t.duration_minutes,
      source: 'Zonder datum',
      names: memberNames(t.id, data),
    }));
  const fromBacklog: OpenUndatedItem[] = data.backlog
    .filter((item) => item.status === 'open')
    .map((item) => ({
      key: `groei-${item.id}`,
      title: item.title,
      location: item.location,
      category: item.category,
      priority: item.priority,
      duration_minutes: item.duration_minutes,
      source: 'Groeilijst',
      names: item.created_by_name ? [item.created_by_name] : [],
    }));
  return [...fromTasks, ...fromBacklog].sort(
    (a, b) =>
      PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] ||
      a.title.localeCompare(b.title, 'nl'),
  );
}

const OPEN_UNDATED_EMPTY =
  'Geen open klussen zonder datum en niets open op de groeilijst.';

// Weekkeuze voor het weekoverzicht: weekOffset 0 is de huidige week,
// -1 de vorige, +1 de volgende. Betekenis van de blokken bij een andere
// week dan de huidige:
// - Te laat: open klussen met een datum vóór de gekozen week (bij de
//   huidige week: vóór vandaag, zoals altijd). Bij een toekomstige week
//   is dat dus wat er bij aanvang van die week te laat zou zijn als er
//   niets gebeurt; bij een afgelopen week wat er bij aanvang al te laat was.
// - Gepland: open klussen met een datum in de gekozen week.
// - Afgerond: afgerond in de week ervóór en in de gekozen week, tot en
//   met vandaag (bij een afgelopen week de hele week; bij een toekomstige
//   week alleen wat er al afgerond is).
// - Nog open zonder datum/groeilijst en meterstanden: stand van nu, met
//   de opnamedag gerekend vanaf de gekozen week.
function chosenWeekMonday(weekOffset: number): string {
  return addDaysISO(mondayOfWeek(todayISO()), weekOffset * 7);
}

function isoWeekNumber(mondayISO: string): number {
  // ISO-weeknummer: week 1 is de week met de eerste donderdag van het jaar.
  const thursday = parseISODate(addDaysISO(mondayISO, 3));
  const jan4 = new Date(thursday.getFullYear(), 0, 4);
  const firstThursday = new Date(jan4);
  firstThursday.setDate(jan4.getDate() + 3 - ((jan4.getDay() + 6) % 7));
  return 1 + Math.round((thursday.getTime() - firstThursday.getTime()) / (7 * 86400000));
}

function weekPeriodLabel(monday: string): string {
  return `Week ${isoWeekNumber(monday)} van ${formatDateNL(monday)} t/m ${formatDateNL(addDaysISO(monday, 6))}`;
}

// Weekoverzicht (kopieerbaar, inclusief afgerond + meterstanden)
// ---------------------------------------------------------------------------
function buildWeekOverview(data: PlannerData, weekOffset = 0): string {
  const today = todayISO();
  const monday = chosenWeekMonday(weekOffset);
  const sunday = addDaysISO(monday, 6);
  const lastMonday = addDaysISO(monday, -7);
  const lateBefore = weekOffset === 0 ? today : monday;
  const doneUntil = sunday < today ? sunday : today;

  const line = (t: Task) => {
    const names = memberNames(t.id, data);
    const parts = [
      `- ${formatDateNL(t.due_date)}: ${t.title}`,
      t.location ? `(${t.location})` : null,
      t.category ? `[${t.category}]` : null,
      names.length > 0 ? `— ${names.join(', ')}` : '— nog niemand toegewezen',
      t.priority === 'hoog' ? '— hoge prioriteit' : null,
      t.duration_minutes ? `— ±${t.duration_minutes} min` : null,
    ].filter(Boolean);
    return parts.join(' ');
  };

  const byDate = (a: Task, b: Task) =>
    (a.due_date ?? '').localeCompare(b.due_date ?? '') || a.title.localeCompare(b.title);
  const late = data.tasks
    .filter((t) => t.status === 'open' && t.due_date && t.due_date < lateBefore)
    .sort(byDate);
  const thisWeek = data.tasks
    .filter(
      (t) => t.status === 'open' && t.due_date && t.due_date >= monday && t.due_date <= sunday,
    )
    .sort(byDate);
  const doneSinceLastWeek = data.tasks
    .filter((t) => {
      if (t.status !== 'afgerond' || !t.completed_at) return false;
      const doneDate = t.completed_at.slice(0, 10);
      return doneDate >= lastMonday && doneDate <= doneUntil;
    })
    .sort((a, b) => (a.completed_at ?? '').localeCompare(b.completed_at ?? ''));
  const openUndated = openUndatedItems(data);

  const plannedDay =
    weekOffset === 0
      ? plannedReadingDay(data.tasks)
      : plannedReadingDayFrom(data.tasks, monday);
  const nextDay = plannedDay.date;
  const lastDay = lastPlannedReadingDay(data.tasks, doneUntil);
  const missingKinds = (Object.keys(METER_LABELS) as MeterKind[]).filter(
    (kind) => !data.readings.some((r) => r.kind === kind && r.reading_date === lastDay),
  );
  const weekNumber = isoWeekNumber(monday);

  const lines: string[] = [
    `Weekoverzicht onderhoud Kasteel Rosendael`,
    weekPeriodLabel(monday),
    '',
  ];

  lines.push(weekOffset === 0 ? 'TE LAAT' : 'TE LAAT BIJ AANVANG VAN DIE WEEK');
  lines.push(...(late.length > 0 ? late.map(line) : ['- Niets te laat.']));
  lines.push('');
  lines.push(weekOffset === 0 ? 'DEZE WEEK' : `GEPLAND IN WEEK ${weekNumber}`);
  lines.push(
    ...(thisWeek.length > 0
      ? thisWeek.map(line)
      : [`- Niets gepland ${weekOffset === 0 ? 'deze week' : `in week ${weekNumber}`}.`]),
  );
  lines.push('');
  lines.push(`NOG OPEN ZONDER DATUM EN GROEILIJST (${openUndated.length})`);
  if (openUndated.length === 0) {
    lines.push(`- ${OPEN_UNDATED_EMPTY}`);
  } else {
    for (const item of openUndated) {
      const parts = [
        `- ${item.title}`,
        item.location ? `(${item.location})` : null,
        item.category ? `[${item.category}]` : null,
        `— ${item.source.toLowerCase()}`,
        item.names.length > 0 ? `— ${item.names.join(', ')}` : null,
        item.priority === 'hoog' ? '— hoge prioriteit' : null,
        item.duration_minutes ? `— ±${item.duration_minutes} min` : null,
      ].filter(Boolean);
      lines.push(parts.join(' '));
    }
  }
  lines.push('');
  lines.push(
    weekOffset === 0
      ? 'AFGEROND VORIGE WEEK EN DEZE WEEK TOT NU'
      : weekOffset < 0
        ? 'AFGEROND IN DE WEEK ERVOOR EN IN DIE WEEK'
        : 'AFGEROND IN DE WEEK ERVOOR EN IN DIE WEEK TOT NU',
  );
  if (doneSinceLastWeek.length === 0) {
    lines.push(
      weekOffset === 0
        ? '- Niets afgerond vorige week en deze week tot nu.'
        : '- Niets afgerond in de week ervoor en in die week.',
    );
  } else {
    for (const t of doneSinceLastWeek) {
      const names = memberNames(t.id, data);
      const who = t.completed_by ?? (names.length > 0 ? names.join(', ') : 'onbekend');
      const when = t.completed_at
        ? new Date(t.completed_at).toLocaleDateString('nl-NL')
        : 'onbekend';
      lines.push(`- ${t.title}${t.location ? ` (${t.location})` : ''} — ${who}, ${when}`);
    }
  }
  lines.push('');
  lines.push('METERSTANDEN');
  lines.push(
    readingDayIntroText(
      plannedDay,
      nextDay >= monday && nextDay <= sunday
        ? 'Opnamedag in deze week'
        : weekOffset === 0
          ? 'Eerstvolgende opnamedag'
          : 'Eerstvolgende opnamedag vanaf deze week',
    ),
  );
  for (const kind of Object.keys(METER_LABELS) as MeterKind[]) {
    lines.push(`- ${METER_LABELS[kind]}: ${readingSummary(data, kind)}`);
  }
  if (missingKinds.length > 0) {
    lines.push(
      `Let op: van ${formatDateNL(lastDay)} ontbreekt nog: ${missingKinds
        .map((k) => METER_LABELS[k])
        .join(', ')}.`,
    );
  }

  return lines.join('\n');
}

// Maandoverzicht (kopieerbaar, kiesbare maand, inclusief afgerond + meterstanden)
function buildMonthOverview(data: PlannerData, year: number, monthIndex: number): string {
  const today = todayISO();
  const monthStart = toISODate(new Date(year, monthIndex, 1));
  const monthEnd = toISODate(new Date(year, monthIndex + 1, 0));
  const monthLabel = new Date(year, monthIndex, 1).toLocaleDateString('nl-NL', {
    month: 'long',
    year: 'numeric',
  });
  const plannedDay = plannedReadingDayInMonth(data.tasks, year, monthIndex);
  const readingDay = plannedDay.date;

  const byDate = (a: Task, b: Task) =>
    (a.due_date ?? '').localeCompare(b.due_date ?? '') || a.title.localeCompare(b.title);
  const line = (t: Task) => {
    const names = memberNames(t.id, data);
    const parts = [
      `- ${formatDateNL(t.due_date)}: ${t.title}`,
      t.location ? `(${t.location})` : null,
      t.category ? `[${t.category}]` : null,
      names.length > 0 ? `— ${names.join(', ')}` : '— nog niemand toegewezen',
      t.priority !== 'normaal' ? `— ${t.priority} prioriteit` : null,
      t.duration_minutes ? `— ±${t.duration_minutes} min` : null,
    ].filter(Boolean);
    return parts.join(' ');
  };

  const planned = data.tasks
    .filter(
      (t) =>
        t.status === 'open' && t.due_date && t.due_date >= monthStart && t.due_date <= monthEnd,
    )
    .sort(byDate);
  const late = data.tasks
    .filter((t) => t.status === 'open' && t.due_date && t.due_date < today)
    .sort(byDate);
  const done = data.tasks
    .filter((t) => {
      if (t.status !== 'afgerond' || !t.completed_at) return false;
      const doneDate = t.completed_at.slice(0, 10);
      return doneDate >= monthStart && doneDate <= monthEnd;
    })
    .sort((a, b) => (a.completed_at ?? '').localeCompare(b.completed_at ?? ''));

  const readingsThisMonth = data.readings.filter(
    (r) => r.reading_date >= monthStart && r.reading_date <= monthEnd,
  );
  const missingKinds = (Object.keys(METER_LABELS) as MeterKind[]).filter(
    (kind) => !data.readings.some((r) => r.kind === kind && r.reading_date === readingDay),
  );

  const lines: string[] = [
    'Maandoverzicht onderhoud Kasteel Rosendael',
    monthLabel.charAt(0).toUpperCase() + monthLabel.slice(1),
    '',
    `TELLINGEN: ${planned.length} gepland · ${done.length} afgerond · ${late.length} te laat`,
    '',
    'TE LAAT',
    ...(late.length > 0 ? late.map(line) : ['- Niets te laat.']),
    '',
    'GEPLAND DEZE MAAND',
    ...(planned.length > 0 ? planned.map(line) : ['- Niets gepland deze maand.']),
    '',
    'AFGEROND DEZE MAAND',
  ];
  if (done.length === 0) {
    lines.push('- Niets afgerond deze maand.');
  } else {
    for (const t of done) {
      const names = memberNames(t.id, data);
      const who = t.completed_by ?? (names.length > 0 ? names.join(', ') : 'onbekend');
      const when = t.completed_at
        ? new Date(t.completed_at).toLocaleDateString('nl-NL')
        : 'onbekend';
      lines.push(
        `- ${t.title}${t.location ? ` (${t.location})` : ''}${t.category ? ` [${t.category}]` : ''} — ${who}, ${when}`,
      );
    }
  }
  lines.push('');
  lines.push('METERSTANDEN');
  lines.push(readingDayIntroText(plannedDay, 'Opnamedag deze maand'));
  lines.push(
    readingsThisMonth.length > 0
      ? `Opnames deze maand: ${readingsThisMonth.length}.`
      : readingDay > today
        ? 'De opname van deze maand moet nog plaatsvinden.'
        : 'Deze maand zijn nog geen opnames ingevoerd.',
  );
  lines.push('Laatste opname per soort:');
  for (const kind of Object.keys(METER_LABELS) as MeterKind[]) {
    lines.push(`- ${METER_LABELS[kind]}: ${readingSummary(data, kind)}`);
  }
  if (readingDay <= today && missingKinds.length > 0) {
    lines.push(
      `Let op: van ${formatDateNL(readingDay)} ontbreekt nog: ${missingKinds
        .map((k) => METER_LABELS[k])
        .join(', ')}.`,
    );
  }

  return lines.join('\n');
}


// Gedeelde inhoud van het week-/maandoverzicht: schermvoorbeeld, printversie
// en het opgemaakte mailoverzicht gebruiken precies dezelfde selectie.
function overviewSections(
  data: PlannerData,
  mode: 'week' | 'maand',
  year: number,
  monthIndex: number,
  weekOffset = 0,
) {
  const today = todayISO();
  const monday = chosenWeekMonday(weekOffset);
  const sunday = addDaysISO(monday, 6);
  const weekNumber = isoWeekNumber(monday);
  const monthStart = toISODate(new Date(year, monthIndex, 1));
  const monthEnd = toISODate(new Date(year, monthIndex + 1, 0));
  const monthLabelRaw = new Date(year, monthIndex, 1).toLocaleDateString('nl-NL', {
    month: 'long',
    year: 'numeric',
  });
  const monthLabel = monthLabelRaw.charAt(0).toUpperCase() + monthLabelRaw.slice(1);
  const byDate = (a: Task, b: Task) =>
    (a.due_date ?? '').localeCompare(b.due_date ?? '') || a.title.localeCompare(b.title);
  // Te laat: bij de huidige week en in de maandweergave vóór vandaag;
  // bij een andere gekozen week vóór die week (zie uitleg bij weekkeuze).
  const lateBefore = mode === 'week' && weekOffset !== 0 ? monday : today;
  const late = data.tasks
    .filter((t) => t.status === 'open' && t.due_date && t.due_date < lateBefore)
    .sort(byDate);
  const planned = data.tasks
    .filter(
      (t) =>
        t.status === 'open' &&
        t.due_date &&
        (mode === 'week'
          ? t.due_date >= monday && t.due_date <= sunday
          : t.due_date >= monthStart && t.due_date <= monthEnd),
    )
    .sort(byDate);
  const doneStart = mode === 'week' ? addDaysISO(monday, -7) : monthStart;
  const doneEnd = mode === 'week' ? (sunday < today ? sunday : today) : monthEnd;
  const done = data.tasks
    .filter((t) => {
      if (t.status !== 'afgerond' || !t.completed_at) return false;
      const doneDate = t.completed_at.slice(0, 10);
      return doneDate >= doneStart && doneDate <= doneEnd;
    })
    .sort((a, b) => (a.completed_at ?? '').localeCompare(b.completed_at ?? ''));
  const plannedDay =
    mode === 'week'
      ? weekOffset === 0
        ? plannedReadingDay(data.tasks)
        : plannedReadingDayFrom(data.tasks, monday)
      : plannedReadingDayInMonth(data.tasks, year, monthIndex);
  const readingDay = plannedDay.date;
  const missingDay =
    mode === 'week' ? lastPlannedReadingDay(data.tasks, doneEnd) : readingDay;
  const missingKinds = (Object.keys(METER_LABELS) as MeterKind[]).filter(
    (kind) => !data.readings.some((r) => r.kind === kind && r.reading_date === missingDay),
  );
  const showMissing = mode === 'week' || readingDay <= today;
  const readingsThisMonth = data.readings.filter(
    (r) => r.reading_date >= monthStart && r.reading_date <= monthEnd,
  );
  const title =
    mode === 'week'
      ? 'Weekoverzicht onderhoud Kasteel Rosendael'
      : 'Maandoverzicht onderhoud Kasteel Rosendael';
  const period = mode === 'week' ? weekPeriodLabel(monday) : monthLabel;
  const lateHeading =
    mode === 'week' && weekOffset !== 0 ? 'Te laat bij aanvang van die week' : 'Te laat';
  const plannedHeading =
    mode === 'week'
      ? weekOffset === 0
        ? 'Gepland deze week'
        : `Gepland in week ${weekNumber}`
      : 'Gepland deze maand';
  const plannedEmpty =
    mode === 'week'
      ? weekOffset === 0
        ? 'Niets gepland deze week.'
        : `Niets gepland in week ${weekNumber}.`
      : 'Niets gepland deze maand.';
  const doneHeading =
    mode === 'week'
      ? weekOffset === 0
        ? 'Afgerond vorige week en deze week tot nu'
        : weekOffset < 0
          ? 'Afgerond in de week ervoor en in die week'
          : 'Afgerond in de week ervoor en in die week tot nu'
      : 'Afgerond deze maand';
  const doneEmpty =
    mode === 'week'
      ? weekOffset === 0
        ? 'Niets afgerond vorige week en deze week tot nu.'
        : 'Niets afgerond in de week ervoor en in die week.'
      : 'Niets afgerond deze maand.';
  const doneSummary =
    mode === 'week'
      ? weekOffset === 0
        ? 'vorige week en deze week tot nu'
        : weekOffset < 0
          ? 'in de week ervoor en in die week'
          : 'in de week ervoor en in die week tot nu'
      : 'deze maand';
  // Volledige zin, dynamisch uit de planning (aangepaste datum kan afwijken
  // van de 1e donderdag); print- en mailversie zetten hier niets meer voor.
  const meterNote =
    mode === 'week'
      ? readingDayIntroText(
          plannedDay,
          readingDay >= monday && readingDay <= sunday
            ? 'Opnamedag in deze week'
            : weekOffset === 0
              ? 'Eerstvolgende opnamedag'
              : 'Eerstvolgende opnamedag vanaf deze week',
        )
      : `${readingDayIntroText(plannedDay, 'Opnamedag deze maand')} ${
          readingsThisMonth.length > 0
            ? `Opnames deze maand: ${readingsThisMonth.length}.`
            : readingDay > today
              ? 'De opname van deze maand moet nog plaatsvinden.'
              : 'Deze maand zijn nog geen opnames ingevoerd.'
        }`;
  const missingNote =
    showMissing && missingKinds.length > 0
      ? `Let op: van ${formatDateNL(missingDay)} ontbreekt nog: ${missingKinds
          .map((kind) => METER_LABELS[kind])
          .join(', ')}.`
      : null;

  return {
    today,
    late,
    planned,
    openUndated: mode === 'week' ? openUndatedItems(data) : [],
    done,
    title,
    period,
    lateHeading,
    plannedHeading,
    plannedEmpty,
    doneHeading,
    doneEmpty,
    doneSummary,
    meterNote,
    missingNote,
  };
}

function PrintOverview({
  data,
  mode,
  year,
  monthIndex,
  weekOffset = 0,
  preview = false,
  dateLabel = 'Afgedrukt',
}: {
  data: PlannerData;
  mode: 'week' | 'maand';
  year: number;
  monthIndex: number;
  weekOffset?: number;
  preview?: boolean;
  dateLabel?: string;
}) {
  const {
    today,
    late,
    planned,
    openUndated,
    done,
    title,
    period,
    lateHeading,
    plannedHeading,
    plannedEmpty,
    doneHeading,
    doneEmpty,
    doneSummary,
    meterNote,
    missingNote,
  } = overviewSections(data, mode, year, monthIndex, weekOffset);

  const plannedTable = (tasks: Task[], emptyText: string) => (
    <table className="print-table print-table-overview">
      <thead>
        <tr>
          <th>Datum</th>
          <th>Klus</th>
          <th>Plek</th>
          <th>Teamleden</th>
          <th>Prioriteit</th>
        </tr>
      </thead>
      <tbody>
        {tasks.length === 0 ? (
          <tr>
            <td colSpan={5}>{emptyText}</td>
          </tr>
        ) : (
          tasks.map((task) => {
            const names = memberNames(task.id, data);
            return (
              <tr key={task.id}>
                <td>{formatDateNL(task.due_date)}</td>
                <td>
                  ☐ {task.title}
                  {(task.category || task.duration_minutes) && (
                    <>
                      <br />
                      <small>
                        {[task.category, task.duration_minutes ? `±${task.duration_minutes} min` : null]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                    </>
                  )}
                </td>
                <td>{task.location ?? '—'}</td>
                <td>{names.length > 0 ? names.join(', ') : 'Nog niemand toegewezen'}</td>
                <td className="print-unit">{PRIORITY_LABELS[task.priority]}</td>
              </tr>
            );
          })
        )}
      </tbody>
    </table>
  );

  return (
    <section
      className={preview ? 'print-sheet print-sheet-preview' : 'print-sheet'}
      aria-hidden={preview ? undefined : true}
    >
      <div className="print-header">
        <img
          className="print-logo"
          src="/logo-geldersch-landschap-kasteelen.png"
          alt="Geldersch Landschap & Kasteelen"
          width={222}
          height={120}
        />
        <div>
          <h1>{title}</h1>
          <p>
            <strong>{period}</strong>
            <span className="print-recorded-by">{dateLabel}: {formatDateNL(today)}</span>
          </p>
          <p className="print-subtitle">
            {planned.length} gepland · {done.length} afgerond {doneSummary} · {late.length} te laat
            {mode === 'week' &&
              ` · ${openUndated.length} nog open zonder datum/groeilijst`}
          </p>
        </div>
      </div>

      <h2 className="print-section-title">{lateHeading}</h2>
      {plannedTable(late, 'Niets te laat.')}

      <h2 className="print-section-title">{plannedHeading}</h2>
      {plannedTable(planned, plannedEmpty)}


      {mode === 'week' && (
        <>
          <h2 className="print-section-title">
            Nog open zonder datum en groeilijst ({openUndated.length})
          </h2>
          <table className="print-table print-table-overview-open">
            <thead>
              <tr>
                <th>Klus</th>
                <th>Plek</th>
                <th>Bron</th>
                <th>Prioriteit</th>
              </tr>
            </thead>
            <tbody>
              {openUndated.length === 0 ? (
                <tr>
                  <td colSpan={4}>{OPEN_UNDATED_EMPTY}</td>
                </tr>
              ) : (
                openUndated.map((item) => (
                  <tr key={item.key}>
                    <td>
                      ☐ {item.title}
                      {(item.category || item.duration_minutes || item.names.length > 0) && (
                        <>
                          <br />
                          <small>
                            {[
                              item.category,
                              item.duration_minutes ? `±${item.duration_minutes} min` : null,
                              item.names.length > 0 ? item.names.join(', ') : null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </small>
                        </>
                      )}
                    </td>
                    <td>{item.location ?? '—'}</td>
                    <td>{item.source}</td>
                    <td className="print-unit">{PRIORITY_LABELS[item.priority]}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </>
      )}

      <h2 className="print-section-title">{doneHeading}</h2>
      <table className="print-table print-table-overview-done">
        <thead>
          <tr>
            <th>Datum</th>
            <th>Klus</th>
            <th>Plek</th>
            <th>Afgerond door</th>
          </tr>
        </thead>
        <tbody>
          {done.length === 0 ? (
            <tr>
              <td colSpan={4}>{doneEmpty}</td>
            </tr>
          ) : (
            done.map((task) => {
              const names = memberNames(task.id, data);
              const who =
                task.completed_by ?? (names.length > 0 ? names.join(', ') : 'Onbekend');
              return (
                <tr key={task.id}>
                  <td>
                    {task.completed_at
                      ? new Date(task.completed_at).toLocaleDateString('nl-NL')
                      : 'Onbekend'}
                  </td>
                  <td>
                    ✓ {task.title}
                    {task.category && (
                      <>
                        <br />
                        <small>{task.category}</small>
                      </>
                    )}
                  </td>
                  <td>{task.location ?? '—'}</td>
                  <td>{who}</td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>

      <h2 className="print-section-title">Meterstanden</h2>
      <p className="print-note">
        {meterNote}
        {missingNote && (
          <>
            {' '}
            <strong>{missingNote}</strong>
          </>
        )}
      </p>
      <table className="print-table print-table-overview-meters">
        <thead>
          <tr>
            <th>Soort</th>
            <th>Laatste opname</th>
          </tr>
        </thead>
        <tbody>
          {(Object.keys(METER_LABELS) as MeterKind[]).map((kind) => (
            <tr key={kind}>
              <td>{METER_LABELS[kind]}</td>
              <td>{readingSummary(data, kind)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="print-footer">
        Afgevinkt of iets veranderd? Werk de planner bij, zodat iedereen dezelfde planning ziet.
      </p>
    </section>
  );
}

// Opgemaakte HTML-versie van het overzicht, om in een e-mail te plakken.
// Mailto kan geen HTML meenemen, dus deze versie gaat via het klembord
// (ClipboardItem met text/html). Alle opmaak staat inline, omdat
// mailprogramma's CSS-klassen en stylesheets weggooien. Het logo komt van
// de live planner, zodat ontvangers het ook vanuit de testomgeving zien.
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildOverviewHtml(
  data: PlannerData,
  mode: 'week' | 'maand',
  year: number,
  monthIndex: number,
  weekOffset = 0,
): string {
  const {
    today,
    late,
    planned,
    openUndated,
    done,
    title,
    period,
    lateHeading,
    plannedHeading,
    plannedEmpty,
    doneHeading,
    doneEmpty,
    doneSummary,
    meterNote,
    missingNote,
  } = overviewSections(data, mode, year, monthIndex, weekOffset);
  const cell =
    'border:1px solid #555555;padding:5px 6px;text-align:left;vertical-align:middle;';
  const headCell = `${cell}background-color:#e8e8e8;font-size:12.5px;`;
  const table =
    'border-collapse:collapse;width:100%;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.35;color:#000000;';
  const sectionTitle =
    'font-family:Arial,Helvetica,sans-serif;font-size:18px;line-height:1.15;margin:18px 0 6px;color:#000000;';

  const plannedTable = (tasks: Task[], emptyText: string) => `
    <table style="${table}" cellpadding="0" cellspacing="0">
      <thead><tr>
        <th style="${headCell}width:15%;">Datum</th>
        <th style="${headCell}width:34%;">Klus</th>
        <th style="${headCell}width:19%;">Plek</th>
        <th style="${headCell}width:20%;">Teamleden</th>
        <th style="${headCell}width:12%;">Prioriteit</th>
      </tr></thead>
      <tbody>
        ${
          tasks.length === 0
            ? `<tr><td style="${cell}" colspan="5">${escapeHtml(emptyText)}</td></tr>`
            : tasks
                .map((task) => {
                  const names = memberNames(task.id, data);
                  const sub = [
                    task.category,
                    task.duration_minutes ? `±${task.duration_minutes} min` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ');
                  return `<tr>
                    <td style="${cell}">${escapeHtml(formatDateNL(task.due_date))}</td>
                    <td style="${cell}">☐ ${escapeHtml(task.title)}${
                      sub ? `<br><small>${escapeHtml(sub)}</small>` : ''
                    }</td>
                    <td style="${cell}">${escapeHtml(task.location ?? '—')}</td>
                    <td style="${cell}">${
                      names.length > 0
                        ? escapeHtml(names.join(', '))
                        : 'Nog niemand toegewezen'
                    }</td>
                    <td style="${cell}text-align:center;">${escapeHtml(
                      PRIORITY_LABELS[task.priority],
                    )}</td>
                  </tr>`;
                })
                .join('')
        }
      </tbody>
    </table>`;

  const doneRows =
    done.length === 0
      ? `<tr><td style="${cell}" colspan="4">${escapeHtml(doneEmpty)}</td></tr>`
      : done
          .map((task) => {
            const names = memberNames(task.id, data);
            const who =
              task.completed_by ?? (names.length > 0 ? names.join(', ') : 'Onbekend');
            const when = task.completed_at
              ? new Date(task.completed_at).toLocaleDateString('nl-NL')
              : 'Onbekend';
            return `<tr>
              <td style="${cell}">${escapeHtml(when)}</td>
              <td style="${cell}">✓ ${escapeHtml(task.title)}${
                task.category ? `<br><small>${escapeHtml(task.category)}</small>` : ''
              }</td>
              <td style="${cell}">${escapeHtml(task.location ?? '—')}</td>
              <td style="${cell}">${escapeHtml(who)}</td>
            </tr>`;
          })
          .join('');

  const openUndatedRows =
    openUndated.length === 0
      ? `<tr><td style="${cell}" colspan="4">${escapeHtml(OPEN_UNDATED_EMPTY)}</td></tr>`
      : openUndated
          .map((item) => {
            const sub = [
              item.category,
              item.duration_minutes ? `±${item.duration_minutes} min` : null,
              item.names.length > 0 ? item.names.join(', ') : null,
            ]
              .filter(Boolean)
              .join(' · ');
            return `<tr>
              <td style="${cell}">☐ ${escapeHtml(item.title)}${
                sub ? `<br><small>${escapeHtml(sub)}</small>` : ''
              }</td>
              <td style="${cell}">${escapeHtml(item.location ?? '—')}</td>
              <td style="${cell}">${escapeHtml(item.source)}</td>
              <td style="${cell}text-align:center;">${escapeHtml(
                PRIORITY_LABELS[item.priority],
              )}</td>
            </tr>`;
          })
          .join('');

  const openUndatedBlock =
    mode === 'week'
      ? `<h2 style="${sectionTitle}">Nog open zonder datum en groeilijst (${openUndated.length})</h2>
  <table style="${table}" cellpadding="0" cellspacing="0">
    <thead><tr>
      <th style="${headCell}width:44%;">Klus</th>
      <th style="${headCell}width:22%;">Plek</th>
      <th style="${headCell}width:18%;">Bron</th>
      <th style="${headCell}width:16%;">Prioriteit</th>
    </tr></thead>
    <tbody>${openUndatedRows}</tbody>
  </table>`
      : '';

  const meterRows = (Object.keys(METER_LABELS) as MeterKind[])
    .map(
      (kind) => `<tr>
        <td style="${cell}width:28%;">${escapeHtml(METER_LABELS[kind])}</td>
        <td style="${cell}width:72%;">${escapeHtml(readingSummary(data, kind))}</td>
      </tr>`,
    )
    .join('');

  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.35;color:#000000;max-width:860px;">
  <table style="border-collapse:collapse;width:100%;border-bottom:2px solid #000000;" cellpadding="0" cellspacing="0">
    <tr>
      <td style="vertical-align:top;padding:0 14px 7px 0;width:119px;">
        <img src="https://${LIVE_HOSTNAME}/logo-geldersch-landschap-kasteelen.png" alt="Geldersch Landschap &amp; Kasteelen" width="105" style="width:105px;height:auto;display:block;">
      </td>
      <td style="vertical-align:top;padding:0 0 7px 0;">
        <h1 style="font-family:Arial,Helvetica,sans-serif;font-size:24px;line-height:1.1;margin:0 0 5px;color:#000000;">${escapeHtml(title)}</h1>
        <p style="margin:0 0 3px;"><strong>${escapeHtml(period)}</strong><span style="margin-left:28px;">Verstuurd: ${escapeHtml(formatDateNL(today))}</span></p>
        <p style="margin:0 0 3px;font-size:12.5px;">${planned.length} gepland · ${done.length} afgerond ${doneSummary} · ${late.length} te laat${mode === 'week' ? ` · ${openUndated.length} nog open zonder datum/groeilijst` : ''}</p>
      </td>
    </tr>
  </table>
  <h2 style="${sectionTitle}">${escapeHtml(lateHeading)}</h2>
  ${plannedTable(late, 'Niets te laat.')}
  <h2 style="${sectionTitle}">${escapeHtml(plannedHeading)}</h2>
  ${plannedTable(planned, plannedEmpty)}
  ${openUndatedBlock}
  <h2 style="${sectionTitle}">${escapeHtml(doneHeading)}</h2>
  <table style="${table}" cellpadding="0" cellspacing="0">
    <thead><tr>
      <th style="${headCell}width:15%;">Datum</th>
      <th style="${headCell}width:40%;">Klus</th>
      <th style="${headCell}width:20%;">Plek</th>
      <th style="${headCell}width:25%;">Afgerond door</th>
    </tr></thead>
    <tbody>${doneRows}</tbody>
  </table>
  <h2 style="${sectionTitle}">Meterstanden</h2>
  <p style="margin:0 0 7px;">${escapeHtml(meterNote)}${
    missingNote ? ` <strong>${escapeHtml(missingNote)}</strong>` : ''
  }</p>
  <table style="${table}" cellpadding="0" cellspacing="0">
    <thead><tr>
      <th style="${headCell}">Soort</th>
      <th style="${headCell}">Laatste opname</th>
    </tr></thead>
    <tbody>${meterRows}</tbody>
  </table>
  <p style="margin:9px 0 0;font-size:12px;">Afgevinkt of iets veranderd? Werk de planner bij, zodat iedereen dezelfde planning ziet.</p>
</div>`;
}

function WeekTab({ data }: { data: PlannerData }) {
  const [mode, setMode] = useState<'week' | 'maand'>('week');
  const now = new Date();
  const [weekOffset, setWeekOffset] = useState(0);
  const [monthOffset, setMonthOffset] = useState(0);
  const shownMonth = new Date(now.getFullYear(), now.getMonth() + monthOffset, 1);
  const text = useMemo(
    () =>
      mode === 'week'
        ? buildWeekOverview(data, weekOffset)
        : buildMonthOverview(data, shownMonth.getFullYear(), shownMonth.getMonth()),
    // shownMonth verandert alleen via monthOffset
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, mode, weekOffset, monthOffset],
  );
  const [copied, setCopied] = useState(false);
  const [mailNotice, setMailNotice] = useState<string | null>(null);
  const [mailCopied, setMailCopied] = useState(false);
  const [showPrintPreview, setShowPrintPreview] = useState(false);
  const [showMailPreview, setShowMailPreview] = useState(false);
  const printButtonRef = useRef<HTMLButtonElement>(null);
  const mailCopyButtonRef = useRef<HTMLButtonElement>(null);
  const monthLabel = shownMonth.toLocaleDateString('nl-NL', { month: 'long', year: 'numeric' });
  const shownMonday = chosenWeekMonday(weekOffset);
  const weekLabel = weekPeriodLabel(shownMonday);

  useEffect(() => {
    if (!showPrintPreview && !showMailPreview) return;
    if (showMailPreview) mailCopyButtonRef.current?.focus();
    else printButtonRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setShowPrintPreview(false);
      setShowMailPreview(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [showPrintPreview, showMailPreview]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      window.alert('Kopiëren lukte niet; selecteer de tekst handmatig.');
    }
  }

  // Alle teamleden met een e-mailadres, ontdubbeld.
  const mailRecipients = useMemo(() => {
    const seen = new Set<string>();
    const addresses: string[] = [];
    for (const member of data.members) {
      const email = member.email?.trim();
      if (!email || !email.includes('@')) continue;
      const key = email.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      addresses.push(email);
    }
    return addresses;
  }, [data.members]);

  function mailSubject(): string {
    const monday = shownMonday;
    const sunday = addDaysISO(monday, 6);
    const monthLabelCapitalized =
      monthLabel.charAt(0).toUpperCase() + monthLabel.slice(1);
    return mode === 'week'
      ? `Weekoverzicht Kasteel Rosendael week ${isoWeekNumber(monday)} (${formatDateNL(monday)} t/m ${formatDateNL(sunday)})`
      : `Maandoverzicht Kasteel Rosendael ${monthLabelCapitalized}`;
  }

  // Opgemaakt overzicht naar het klembord: HTML (met opmaak) plus gewone
  // tekst als terugval voor programma's die geen HTML plakken. Mailto kan
  // zelf geen HTML meenemen, daarom gaat het overzicht via plakken.
  async function copyFormattedOverview() {
    const html = buildOverviewHtml(
      data,
      mode,
      shownMonth.getFullYear(),
      shownMonth.getMonth(),
      weekOffset,
    );
    try {
      if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
        throw new Error('HTML-klembord niet beschikbaar');
      }
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([text], { type: 'text/plain' }),
        }),
      ]);
      setMailCopied(true);
      setMailNotice(
        '✓ Opgemaakt overzicht gekopieerd. Open nu je mailprogramma en plak het in de mail (Ctrl+V).',
      );
    } catch {
      // Terugval: gewone tekst kopiëren, met eerlijke melding.
      try {
        await navigator.clipboard.writeText(text);
        setMailCopied(true);
        setMailNotice(
          'Opgemaakt kopiëren lukte niet in deze browser; de gewone tekst is gekopieerd. Open je mailprogramma en plak die in de mail (Ctrl+V).',
        );
      } catch {
        setMailCopied(false);
        setMailNotice(
          'Kopiëren lukte niet. Gebruik de kopieerknop bij het overzicht en plak de tekst in je mail.',
        );
      }
    }
  }

  function openMailProgram() {
    if (mailRecipients.length === 0) {
      setMailNotice(
        'Geen enkel teamlid heeft een e-mailadres in de planner. Vul e-mailadressen in bij tabblad Team; het gekopieerde overzicht kun je dan alsnog plakken.',
      );
      return;
    }
    const body =
      mode === 'week'
        ? 'Beste teamleden,\n\nHierbij het weekoverzicht van Kasteel Rosendael.\n\n'
        : 'Beste teamleden,\n\nHierbij het maandoverzicht van Kasteel Rosendael.\n\n';
    // BCC: teamleden zien elkaars e-mailadres niet. Het opgemaakte overzicht
    // plakt Rob er zelf onder; mailto kan geen HTML meenemen.
    window.location.href = `mailto:?bcc=${mailRecipients
      .map(encodeURIComponent)
      .join(',')}&subject=${encodeURIComponent(mailSubject())}&body=${encodeURIComponent(body)}`;
    setMailNotice(
      mailCopied
        ? `Je mailprogramma opent met ${mailRecipients.length} teamlid/teamleden in BCC. Plak het overzicht onder de aanhef (Ctrl+V), controleer de mail en verstuur hem zelf.`
        : `Je mailprogramma opent met ${mailRecipients.length} teamlid/teamleden in BCC. Kopieer eerst het opgemaakte overzicht en plak het onder de aanhef (Ctrl+V).`,
    );
  }

  return (
    <>
      <section className="card screen-only">
      <div className="toolbar">
        <h2>{mode === 'week' ? 'Weekoverzicht' : 'Maandoverzicht'}</h2>
        <div className="row">
          <button
            type="button"
            className="btn"
            onClick={() => setShowPrintPreview(true)}
          >
            Print {mode}overzicht
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setMailNotice(null);
              setMailCopied(false);
              setShowMailPreview(true);
            }}
          >
            Mail naar team
          </button>
          <button type="button" className="btn btn-primary" onClick={copy}>
            {copied ? '✓ Gekopieerd' : `Kopieer ${mode}overzicht`}
          </button>
        </div>
      </div>
      <div className="toolbar" role="group" aria-label="Kies week- of maandoverzicht">
        <button
          type="button"
          className={mode === 'week' ? 'tab tab-active' : 'tab'}
          onClick={() => setMode('week')}
        >
          Week
        </button>
        <button
          type="button"
          className={mode === 'maand' ? 'tab tab-active' : 'tab'}
          onClick={() => setMode('maand')}
        >
          Maand
        </button>
      </div>
      {mode === 'week' && (
        <div className="toolbar" aria-label="Kies week">
          <button
            type="button"
            className="btn btn-small"
            onClick={() => setWeekOffset((o) => o - 1)}
          >
            ‹ Vorige week
          </button>
          <strong>
            {weekLabel}
            {weekOffset === 0 ? ' (deze week)' : ''}
          </strong>
          <button
            type="button"
            className="btn btn-small"
            onClick={() => setWeekOffset((o) => o + 1)}
          >
            Volgende week ›
          </button>
          <button
            type="button"
            className="btn btn-small"
            onClick={() => setWeekOffset(0)}
            disabled={weekOffset === 0}
          >
            Deze week
          </button>
        </div>
      )}
      {mode === 'maand' && (
        <div className="toolbar" aria-label="Kies maand">
          <button
            type="button"
            className="btn btn-small"
            onClick={() => setMonthOffset((o) => o - 1)}
          >
            ‹ Vorige maand
          </button>
          <strong style={{ textTransform: 'capitalize' }}>{monthLabel}</strong>
          <button
            type="button"
            className="btn btn-small"
            onClick={() => setMonthOffset((o) => o + 1)}
          >
            Volgende maand ›
          </button>
          {monthOffset !== 0 && (
            <button type="button" className="btn btn-small" onClick={() => setMonthOffset(0)}>
              Deze maand
            </button>
          )}
        </div>
      )}
      <p className="muted">
        {mode === 'week'
          ? 'Printen, kopiëren en mailen gebruiken de gekozen week.'
          : 'Printen, kopiëren en mailen gebruiken de gekozen maand.'}
      </p>
      <pre className="week-text">{text}</pre>
      </section>
      {showMailPreview && (
        <div
          className="modal-backdrop print-preview-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowMailPreview(false);
          }}
        >
          <div
            className="modal print-preview-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="mail-preview-title"
          >
            <div className="modal-head print-preview-head">
              <div>
                <h2 id="mail-preview-title">Mail {mode}overzicht naar team</h2>
                <p className="muted">
                  Kopieer het opgemaakte overzicht, open daarna je mailprogramma
                  en plak het in de mail (Ctrl+V).
                </p>
                <p className="muted">
                  {mailRecipients.length > 0
                    ? `${mailRecipients.length} teamlid/teamleden met een e-mailadres komen in BCC, zodat adressen niet zichtbaar zijn voor elkaar.`
                    : 'Geen enkel teamlid heeft een e-mailadres in de planner. Vul e-mailadressen in bij tabblad Team.'}
                </p>
                {mailNotice && <p className="alert alert-warn">{mailNotice}</p>}
              </div>
              <div className="row print-preview-actions">
                <button
                  ref={mailCopyButtonRef}
                  type="button"
                  className="btn btn-primary"
                  onClick={copyFormattedOverview}
                >
                  {mailCopied ? '✓ Gekopieerd' : 'Kopieer opgemaakt overzicht'}
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={openMailProgram}
                  disabled={mailRecipients.length === 0}
                >
                  Open mailprogramma
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setShowMailPreview(false)}
                >
                  Sluiten
                </button>
              </div>
            </div>
            <PrintOverview
              data={data}
              mode={mode}
              year={shownMonth.getFullYear()}
              monthIndex={shownMonth.getMonth()}
              weekOffset={weekOffset}
              preview
              dateLabel="Verstuurd"
            />
          </div>
        </div>
      )}
      {showPrintPreview && (
        <div
          className="modal-backdrop print-preview-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowPrintPreview(false);
          }}
        >
          <div
            className="modal print-preview-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="print-preview-title"
          >
            <div className="modal-head print-preview-head">
              <div>
                <h2 id="print-preview-title">Voorbeeld {mode}overzicht</h2>
                <p className="muted">
                  Zo komt het overzicht op papier. Controleer het eerst; pas met
                  Afdrukken opent het printvenster.
                </p>
              </div>
              <div className="row print-preview-actions">
                <button
                  ref={printButtonRef}
                  type="button"
                  className="btn btn-primary"
                  onClick={() => window.print()}
                >
                  Afdrukken
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setShowPrintPreview(false)}
                >
                  Sluiten
                </button>
              </div>
            </div>
            <PrintOverview
              data={data}
              mode={mode}
              year={shownMonth.getFullYear()}
              monthIndex={shownMonth.getMonth()}
              weekOffset={weekOffset}
              preview
            />
          </div>
        </div>
      )}
      <PrintOverview
        data={data}
        mode={mode}
        year={shownMonth.getFullYear()}
        monthIndex={shownMonth.getMonth()}
        weekOffset={weekOffset}
      />
    </>
  );
}

// ---------------------------------------------------------------------------
// Hoofdcomponent
// ---------------------------------------------------------------------------
export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  // Via een uitnodigings- of herstellink binnengekomen: eerst wachtwoord kiezen.
  const [needsPassword, setNeedsPassword] = useState(
    initialAuthLinkType === 'invite' || initialAuthLinkType === 'recovery',
  );
  const [passwordNotice, setPasswordNotice] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('overzicht');
  const data = usePlannerData(session);

  useEffect(() => {
    if (!supabase) {
      setAuthLoading(false);
      return;
    }
    void supabase.auth.getSession().then(({ data: sessionData }) => {
      setSession(sessionData.session);
      setAuthLoading(false);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((event, newSession) => {
      if (event === 'PASSWORD_RECOVERY') setNeedsPassword(true);
      setSession(newSession);
      setAuthLoading(false);
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  if (!supabaseConfigured) return <SetupPage />;
  if (authLoading) {
    return (
      <div className="page">
        <Header session={null} />
        <main className="content">
          <p className="muted">Laden…</p>
        </main>
        <PrivacyFooter />
      </div>
    );
  }
  if (!session) return <LoginPage />;
  if (needsPassword) {
    const finish = (notice: string | null) => {
      // Haal de tokens uit de adresbalk, zodat verversen niet opnieuw vraagt.
      window.history.replaceState(null, '', window.location.pathname);
      setNeedsPassword(false);
      setPasswordNotice(notice);
    };
    return (
      <ChoosePasswordPage
        session={session}
        linkType={initialAuthLinkType}
        onDone={() =>
          finish('Je wachtwoord is ingesteld. Voortaan log je in met je e-mailadres en dit wachtwoord.')
        }
        onSkip={() => finish(null)}
      />
    );
  }

  return (
    <div className="page">
      <Header
        session={session}
        isAdmin={data.isAdmin}
        readingDate={data.loading ? undefined : plannedReadingDay(data.tasks).date}
        onSignOut={() => {
          void supabase?.auth.signOut();
        }}
      />
      <NewAccountNotifier data={data} session={session} />
      <nav className="tabs" aria-label="Hoofdmenu">
        {TABS.map((t) => {
          const newCount =
            t.id === 'team' && data.isAdmin
              ? profilesNeedingAttention(data, session).length
              : t.id === 'groeilijst'
                ? data.backlog.filter((item) => item.status === 'open').length
                : 0;
          return (
            <button
              key={t.id}
              type="button"
              className={tab === t.id ? 'tab tab-active' : 'tab'}
              onClick={() => setTab(t.id)}
            >
              {t.label}
              {newCount > 0 && (
                <span className={`badge tab-badge ${t.id === 'team' ? 'badge-new' : 'badge-plain'}`}>
                  {newCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>
      <main className="content">
        {passwordNotice && <p className="alert alert-ok">{passwordNotice}</p>}
        {data.error && <p className="alert alert-error">{data.error}</p>}
        {data.adminMissing && (
          <p className="alert alert-warn">
            Beheerders zijn nog niet ingesteld in Supabase. Draai eenmalig{' '}
            <code>supabase/admin.sql</code> in de SQL Editor en maak jezelf daarna beheerder
            (instructie staat bovenaan dat bestand). Tot die tijd kan niemand teamleden of
            meetpunten beheren.
          </p>
        )}
        {data.loading && tab !== 'weer' ? (
          <p className="muted">Planning laden…</p>
        ) : (
          <>
            {tab === 'overzicht' && <OverviewTab data={data} session={session} />}
            {tab === 'planning' && <PlanningTab data={data} session={session} />}
            {tab === 'groeilijst' && <BacklogTab data={data} session={session} />}
            {tab === 'meters' && <MetersTab data={data} session={session} />}
            {tab === 'team' && <TeamTab data={data} session={session} />}
            {tab === 'weekoverzicht' && <WeekTab data={data} />}
            {tab === 'weer' && <WeatherTab />}
          </>
        )}
      </main>
      <PrivacyFooter />
    </div>
  );
}
