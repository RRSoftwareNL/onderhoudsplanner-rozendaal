// Gedeelde types en datumhulpen voor de onderhoudsplanner.

export type Priority = 'laag' | 'normaal' | 'hoog';
export type TaskStatus = 'open' | 'afgerond';
export type Recurrence =
  | 'none'
  | 'weekly'
  | 'biweekly'
  | 'monthly'
  | 'monthly_first_thursday'
  | 'quarterly'
  | 'semiannual'
  | 'yearly';
export type MeterKind =
  | 'gas'
  | 'elektriciteit'
  | 'water'
  | 'warmte'
  | 'legionella'
  | 'temperatuur';

export interface Profile {
  id: string;
  email: string;
  display_name: string | null;
  is_admin: boolean;
  created_at?: string | null;
}

export interface TeamMember {
  id: string;
  name: string;
  role: string | null;
  email: string | null;
  phone: string | null;
  notes: string | null;
}

export interface Task {
  id: string;
  title: string;
  location: string | null;
  category: string | null;
  due_date: string | null;
  priority: Priority;
  duration_minutes: number | null;
  recurrence: Recurrence;
  notes: string | null;
  status: TaskStatus;
  completed_at: string | null;
  completed_by: string | null;
  // Paden van de klusfoto's (max. 3) in bucket 'klusfotos'
  // (supabase/foto-3.sql); ontbreekt tot dat script draait.
  // photo_path is de oude enkele foto / eerste foto als terugval.
  photo_paths?: string[] | null;
  photo_path?: string | null;
  // Paden van bestanden (max. 3) in bucket 'klusbestanden'
  // (supabase/bestand.sql); ontbreekt tot dat script draait.
  attachment_paths?: string[] | null;
}

export interface TaskAssignee {
  task_id: string;
  team_member_id: string;
}

export type BacklogStatus = 'open' | 'ingepland' | 'afgerond';

/** Klus op de groeilijst: nog geen datum, later in te plannen. */
export interface BacklogItem {
  id: string;
  title: string;
  location: string | null;
  category: string | null;
  priority: Priority;
  duration_minutes: number | null;
  notes: string | null;
  status: BacklogStatus;
  planned_task_id: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
  // Paden van de foto's (max. 3) in bucket 'klusfotos'
  // (supabase/foto-3.sql); ontbreekt tot dat script draait.
  // photo_path is de oude enkele foto / eerste foto als terugval.
  photo_paths?: string[] | null;
  photo_path?: string | null;
  // Paden van bestanden (max. 3) in bucket 'klusbestanden'
  // (supabase/bestand.sql); ontbreekt tot dat script draait.
  attachment_paths?: string[] | null;
}

export interface MeterPoint {
  id: string;
  soort: MeterKind;
  plek: string;
  eenheid: string | null;
  norm: string | null;
  sleutelnummer: string | null;
  sleutelkleur: string | null;
  notities: string | null;
  actief: boolean;
  // Jaarlijst GLK (supabase/jaarlijst.sql); ontbreekt tot dat script draait.
  jaarlijst_sectie?: string | null;
  jaarlijst_volgorde?: number | null;
  jaarlijst_naam?: string | null;
  jaarlijst_soort?: string | null;
  jaarlijst_subsoort?: string | null;
  jaarlijst_meternummer?: string | null;
}

export interface MeterReading {
  id: string;
  kind: MeterKind;
  reading_date: string;
  location: string | null;
  value: number | null;
  flushed: boolean | null;
  flush_minutes: number | null;
  water_temperature_c: number | null;
  recorded_by: string | null;
  notes: string | null;
  meter_point_id?: string | null;
  // Tekstwaarde uit de jaarlijst, bijv. x of ?? (geen getal gemeten).
  waarde_tekst?: string | null;
}

export const RECURRENCE_LABELS: Record<Recurrence, string> = {
  none: 'Eenmalig',
  weekly: 'Wekelijks',
  biweekly: 'Om de week',
  monthly: 'Maandelijks',
  monthly_first_thursday: 'Maandelijks op de 1e donderdag',
  quarterly: 'Per kwartaal',
  semiannual: 'Halfjaarlijks',
  yearly: 'Jaarlijks',
};

export const METER_LABELS: Record<MeterKind, string> = {
  gas: 'Gas',
  elektriciteit: 'Elektriciteit',
  water: 'Water',
  warmte: 'Warmte',
  legionella: 'Legionella doorspoelen',
  temperatuur: 'Temperatuur',
};

export const METER_UNITS: Record<MeterKind, string> = {
  gas: 'm³',
  elektriciteit: 'kWh',
  water: 'm³',
  warmte: 'GJ',
  legionella: '',
  temperatuur: '°C',
};

export const CATEGORIES = [
  'Algemeen',
  'Binnen',
  'Buiten / tuin',
  'Waterwerken',
  'Dak en goten',
  'Installaties',
  'Meteropname',
  'Legionella',
  'Veiligheid',
];

// ---------------------------------------------------------------------------
// Datums (altijd lokale tijd, formaat yyyy-mm-dd zoals in de database)
// ---------------------------------------------------------------------------

export function toISODate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseISODate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

export function todayISO(): string {
  return toISODate(new Date());
}

export function addDaysISO(iso: string, days: number): string {
  const d = parseISODate(iso);
  d.setDate(d.getDate() + days);
  return toISODate(d);
}

export function formatDateNL(iso: string | null): string {
  if (!iso) return 'geen datum';
  return parseISODate(iso).toLocaleDateString('nl-NL', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/** Eerste donderdag van de maand waarin `d` valt. */
export function firstThursdayOfMonth(year: number, monthIndex: number): Date {
  const d = new Date(year, monthIndex, 1);
  // getDay(): 0 = zondag ... 4 = donderdag
  const offset = (4 - d.getDay() + 7) % 7;
  d.setDate(1 + offset);
  return d;
}

/** Eerstvolgende opnamedag (1e donderdag), vandaag telt mee. */
export function nextReadingDay(from = new Date()): string {
  const thisMonth = firstThursdayOfMonth(from.getFullYear(), from.getMonth());
  if (toISODate(thisMonth) >= toISODate(from)) return toISODate(thisMonth);
  return toISODate(firstThursdayOfMonth(from.getFullYear(), from.getMonth() + 1));
}

/** Laatste opnamedag die al geweest is (of vandaag is). */
export function lastReadingDay(from = new Date()): string {
  const thisMonth = firstThursdayOfMonth(from.getFullYear(), from.getMonth());
  if (toISODate(thisMonth) <= toISODate(from)) return toISODate(thisMonth);
  return toISODate(firstThursdayOfMonth(from.getFullYear(), from.getMonth() - 1));
}

export function isFirstThursday(iso: string): boolean {
  const d = parseISODate(iso);
  return toISODate(firstThursdayOfMonth(d.getFullYear(), d.getMonth())) === iso;
}

/** Volgende datum voor een terugkerende klus, gerekend vanaf de huidige datum. */
export function nextRecurrenceDate(task: Task): string | null {
  if (task.recurrence === 'none') return null;
  const base = task.due_date ?? todayISO();
  const d = parseISODate(base);
  switch (task.recurrence) {
    case 'weekly':
      return addDaysISO(base, 7);
    case 'biweekly':
      return addDaysISO(base, 14);
    case 'monthly':
      d.setMonth(d.getMonth() + 1);
      return toISODate(d);
    case 'monthly_first_thursday':
      return toISODate(firstThursdayOfMonth(d.getFullYear(), d.getMonth() + 1));
    case 'quarterly':
      d.setMonth(d.getMonth() + 3);
      return toISODate(d);
    case 'semiannual':
      d.setMonth(d.getMonth() + 6);
      return toISODate(d);
    case 'yearly':
      d.setFullYear(d.getFullYear() + 1);
      return toISODate(d);
    default:
      return null;
  }
}

/** Maandag van de week waarin `iso` valt. */
export function mondayOfWeek(iso: string): string {
  const d = parseISODate(iso);
  const offset = (d.getDay() + 6) % 7; // maandag = 0
  d.setDate(d.getDate() - offset);
  return toISODate(d);
}

export function formatNumberNL(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return Number(value).toLocaleString('nl-NL', { maximumFractionDigits: 3 });
}

/** Komma-invoer accepteren: "61,5" -> 61.5, leeg -> null. */
export function parseNumberInput(raw: string): number | null {
  const cleaned = raw.trim().replace(',', '.');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}
