// Import van bestaande meterstanden uit Excel/CSV.
//
// Robs bestaande maandelijkse standenlijst kan er op meerdere manieren uitzien,
// daarom herkent deze parser drie vormen:
// 1. Lang: kolommen Datum, Soort, Plek, Stand/Waarde (+ extra kolommen).
// 2. Breed: eerste kolom Datum/Maand, daarna per meetpunt een kolom.
// 3. Maandkolommen: rijen per meetpunt, kolommen per maand (jan-26 enz.).
// De parser is bewust los van de UI gehouden, zodat hij apart te testen is.

import type { MeterKind, MeterPoint, MeterReading } from './lib';

export type MeterImportFormat = 'lang' | 'breed' | 'maandkolommen';

export interface ImportedMeterReading {
  kind: MeterKind;
  reading_date: string;
  location: string | null;
  value: number | null;
  flushed: boolean | null;
  flush_minutes: number | null;
  water_temperature_c: number | null;
  recorded_by: string | null;
  notes: string | null;
  unit: string | null;
}

export interface MeterImportSeries {
  /** Stabiele sleutel om in het voorbeeldscherm de soort te kunnen kiezen. */
  key: string;
  label: string;
  inferredKind: MeterKind | null;
  selectedKind: MeterKind | '';
  values: number;
}

export interface MeterImportPreview {
  format: MeterImportFormat;
  formatLabel: string;
  /** Nieuwe opnames, duplicaten er al uit gefilterd. */
  readings: ImportedMeterReading[];
  /** Alle herkende opnames, inclusief duplicaten. */
  recognized: number;
  duplicates: number;
  duplicateExamples: string[];
  /** Overgeslagen rijen/cellen met een reden (leeg telt apart). */
  skipped: number;
  emptyCells: number;
  errors: string[];
  period: { from: string; to: string } | null;
  kindCounts: Partial<Record<MeterKind, number>>;
  series: MeterImportSeries[];
  /** Meetpunten die nog niet in meter_points staan. */
  newPoints: { soort: MeterKind; plek: string; eenheid: string | null }[];
}

interface Candidate extends ImportedMeterReading {
  source: string;
}

const FORMAT_LABELS: Record<MeterImportFormat, string> = {
  lang: 'Lang formaat (één rij per opname)',
  breed: 'Breed formaat (één kolom per meetpunt)',
  maandkolommen: 'Maandkolommen (één rij per meetpunt, kolommen per maand)',
};

export function normalizeImportHeader(raw: unknown): string {
  return String(raw ?? '')
    .toLocaleLowerCase('nl-NL')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

export function importCellText(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  if (raw instanceof Date) return raw.toLocaleDateString('nl-NL');
  return String(raw).trim();
}

/** Eenvoudige CSV-parser: ; , of tab als scheiding, aanhalingstekens ondersteund. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const sample = src.split(/\r?\n/).slice(0, 5).join('\n');
  const counts = [';', ',', '\t'].map((d) => sample.split(d).length - 1);
  const delimiter = [';', ',', '\t'][counts.indexOf(Math.max(...counts))] ?? ';';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

// ---------------------------------------------------------------------------
// Soort herkennen
// ---------------------------------------------------------------------------

export function inferMeterKind(raw: unknown): MeterKind | null {
  const v = normalizeImportHeader(raw);
  if (!v) return null;
  if (v.includes('legionella') || v.includes('doorspoel')) return 'legionella';
  if (v.includes('temperatuur') || v === 'temp' || v.endsWith('temp')) return 'temperatuur';
  if (
    v.includes('elektr') ||
    v.includes('elektra') ||
    v.includes('stroom') ||
    v.includes('kwh')
  )
    return 'elektriciteit';
  if (v.includes('gas')) return 'gas';
  if (v.includes('warmte') || v.includes('stadsverwarming') || v === 'gj' || v.endsWith('gj'))
    return 'warmte';
  if (v.includes('water')) return 'water';
  return null;
}

function kindFromUnit(raw: unknown): MeterKind | null {
  const v = normalizeImportHeader(raw);
  if (v === 'kwh') return 'elektriciteit';
  if (v === 'gj' || v === 'gigajoule') return 'warmte';
  if (v === 'c' || v === 'graden' || v === 'gradencelsius') return 'temperatuur';
  return null;
}

// ---------------------------------------------------------------------------
// Datums en getallen flexibel parsen
// ---------------------------------------------------------------------------

const MONTHS: Record<string, number> = {
  jan: 1, januari: 1, january: 1,
  feb: 2, februari: 2, february: 2,
  mrt: 3, maart: 3, mar: 3, march: 3,
  apr: 4, april: 4,
  mei: 5, may: 5,
  jun: 6, juni: 6, june: 6,
  jul: 7, juli: 7, july: 7,
  aug: 8, augustus: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  okt: 10, oktober: 10, oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

function isoFromParts(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  )
    return null;
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${year}-${mm}-${dd}`;
}

/** Alleen maand + jaar bekend: de opname valt op de 1e donderdag van die maand. */
function firstThursdayISO(year: number, month: number): string | null {
  if (month < 1 || month > 12) return null;
  const first = new Date(Date.UTC(year, month - 1, 1));
  const offset = (4 - first.getUTCDay() + 7) % 7;
  return isoFromParts(year, month, 1 + offset);
}

function fullYear(raw: number): number {
  return raw < 100 ? 2000 + raw : raw;
}

export interface ParsedImportDate {
  iso: string;
  monthOnly: boolean;
}

export function parseImportDate(raw: unknown): ParsedImportDate | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) return null;
    // Excel-datums komen vaak als UTC-middernacht binnen.
    const utcMidnight =
      raw.getUTCHours() === 0 && raw.getUTCMinutes() === 0 && raw.getUTCSeconds() === 0;
    const iso = utcMidnight
      ? isoFromParts(raw.getUTCFullYear(), raw.getUTCMonth() + 1, raw.getUTCDate())
      : isoFromParts(raw.getFullYear(), raw.getMonth() + 1, raw.getDate());
    return iso ? { iso, monthOnly: false } : null;
  }
  if (typeof raw === 'number') {
    // Excel-datumserial (dagen sinds 30-12-1899).
    if (raw < 20000 || raw > 80000) return null;
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(raw) * 86400000);
    const iso = isoFromParts(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
    return iso ? { iso, monthOnly: false } : null;
  }

  const text = String(raw)
    .trim()
    .toLocaleLowerCase('nl-NL')
    .replace(/^(maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag)\s+/, '')
    .replace(/\s+/g, ' ');
  if (!text) return null;

  let m = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) {
    const iso = isoFromParts(Number(m[1]), Number(m[2]), Number(m[3]));
    return iso ? { iso, monthOnly: false } : null;
  }
  m = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (m) {
    const iso = isoFromParts(fullYear(Number(m[3])), Number(m[2]), Number(m[1]));
    return iso ? { iso, monthOnly: false } : null;
  }
  // 7 januari 2027 / 7 jan 2027 / 7-jan-27
  m = text.match(/^(\d{1,2})[ -]([a-z]+)\.?[ -](\d{2,4})$/);
  if (m && MONTHS[m[2]]) {
    const iso = isoFromParts(fullYear(Number(m[3])), MONTHS[m[2]], Number(m[1]));
    return iso ? { iso, monthOnly: false } : null;
  }
  // januari 2027 / jan-26 / jan 2026
  m = text.match(/^([a-z]+)\.?[ -/](\d{2,4})$/);
  if (m && MONTHS[m[1]]) {
    const iso = firstThursdayISO(fullYear(Number(m[2])), MONTHS[m[1]]);
    return iso ? { iso, monthOnly: true } : null;
  }
  // 01-2026 / 2026-01 / 01/2026
  m = text.match(/^(\d{1,2})[-/](\d{4})$/);
  if (m) {
    const iso = firstThursdayISO(Number(m[2]), Number(m[1]));
    return iso ? { iso, monthOnly: true } : null;
  }
  m = text.match(/^(\d{4})[-/](\d{1,2})$/);
  if (m) {
    const iso = firstThursdayISO(Number(m[1]), Number(m[2]));
    return iso ? { iso, monthOnly: true } : null;
  }
  return null;
}

export function parseImportNumber(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (raw === null || raw === undefined) return null;
  let text = String(raw).trim().replace(/\s+/g, '');
  if (!text || text === '-' || text === '—') return null;
  // Eenheid erachter weghalen, bijv. 1234,5m³ of 61,0°C.
  text = text.replace(/(m3|m³|kwh|°c|graden|min)$/i, '');
  if (!/^-?[\d.,]+$/.test(text)) return null;
  const hasComma = text.includes(',');
  const hasDot = text.includes('.');
  if (hasComma && hasDot) {
    // Laatste scheidingsteken is het decimaalteken: 1.234,56 of 1,234.56.
    if (text.lastIndexOf(',') > text.lastIndexOf('.')) {
      text = text.replace(/\./g, '').replace(',', '.');
    } else {
      text = text.replace(/,/g, '');
    }
  } else if (hasComma) {
    // 1.234 zonder komma hierboven; komma is decimaal, behalve 1,234,567.
    text =
      text.split(',').length > 2 ? text.replace(/,/g, '') : text.replace(',', '.');
  } else if (hasDot && /^-?\d{1,3}(\.\d{3})+$/.test(text)) {
    // 12.345 = twaalfduizend in Nederlandse notatie.
    text = text.replace(/\./g, '');
  }
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

function parseImportBoolean(raw: unknown): boolean | null {
  if (typeof raw === 'boolean') return raw;
  const v = normalizeImportHeader(raw);
  if (['ja', 'yes', 'true', 'waar', 'x', '1', 'gedaan', 'doorgespoeld'].includes(v))
    return true;
  if (['nee', 'no', 'false', 'onwaar', '0', 'niet'].includes(v)) return false;
  return null;
}

// ---------------------------------------------------------------------------
// Koppen herkennen
// ---------------------------------------------------------------------------

const ALIASES: Record<string, string[]> = {
  soort: ['soort', 'categorie', 'type', 'category', 'kind', 'metersoort', 'meetsoort'],
  plek: [
    'plek', 'locatie', 'ruimte', 'meetpunt', 'omschrijving', 'location', 'place',
    'description', 'naam', 'name', 'tappunt', 'meter', 'meetplek', 'controleplek',
    'opnamepunt', 'punt',
  ],
  eenheid: ['eenheid', 'unit', 'units'],
  notities: [
    'notities', 'notitie', 'opmerking', 'opmerkingen', 'notes', 'note', 'comment',
    'bijzonderheden',
  ],
  opgenomenDoor: [
    'opgenomendoor', 'opnemer', 'recordedby', 'uitgevoerddoor', 'doorwie', 'paraaf',
  ],
  doorgespoeld: ['doorgespoeld', 'doorspoelen', 'flushed', 'flush'],
  doorspoelduur: [
    'doorspoelduur', 'doorspoelduurmin', 'duurminuten', 'minuten', 'flushminutes',
    'duur',
  ],
  watertemperatuur: [
    'watertemperatuur', 'watertemperatuurnadoorspoelen', 'temperatuurnadoorspoelen',
    'watertemperature', 'watertemp',
  ],
};

function findColumn(header: string[], field: string): number {
  const aliases = ALIASES[field] ?? [];
  const exact = header.findIndex((h) => aliases.includes(h));
  if (exact >= 0) return exact;
  return header.findIndex((h) =>
    aliases.some((a) => a.length >= 5 && h.startsWith(a)),
  );
}

function findDateColumn(header: string[]): number {
  return header.findIndex((h) =>
    /^(datum|opnamedatum|meetdatum|date|maand|month|periode|opnamemaand|maandjaar)$/.test(h),
  );
}

function findValueColumn(header: string[]): number {
  const exact = header.findIndex((h) =>
    /^(meterstand|stand|waarde|meetwaarde|opnamewaarde|gemetenwaarde|reading|value|opname)(m3|kwh|c|graden)?$/.test(
      h,
    ),
  );
  if (exact >= 0) return exact;
  // "Temperatuur (°C)" als waardekolom, als er niets beters is.
  return header.findIndex((h) => h === 'temperatuur' || h === 'temperatuurc');
}

function cleanPlace(raw: unknown): string {
  return importCellText(raw)
    .replace(/\s*\((m³|m3|kwh|°c)\)\s*$/i, '')
    .replace(/\s*[-–—:]\s*$/, '')
    .trim();
}

function placeKey(kind: MeterKind, place: string | null): string {
  return `${kind}|${(place ?? '').trim().toLocaleLowerCase('nl-NL')}`;
}

function kindForPlace(
  place: string,
  existingPoints: MeterPoint[],
): MeterKind | null {
  const wanted = place.trim().toLocaleLowerCase('nl-NL');
  const point = existingPoints.find(
    (p) => p.plek.trim().toLocaleLowerCase('nl-NL') === wanted,
  );
  return point?.soort ?? inferMeterKind(place);
}

// ---------------------------------------------------------------------------
// Hoofdparser
// ---------------------------------------------------------------------------

export interface MeterImportOptions {
  existingReadings: Pick<MeterReading, 'kind' | 'reading_date' | 'location'>[];
  existingPoints: MeterPoint[];
  /** Door de gebruiker gekozen soort per serie-sleutel ('' = niet importeren). */
  kindOverrides?: Record<string, MeterKind | ''>;
}

interface ParseState {
  candidates: Candidate[];
  skipped: number;
  emptyCells: number;
  errors: string[];
  series: MeterImportSeries[];
}

function addError(state: ParseState, message: string) {
  if (state.errors.length < 12) state.errors.push(message);
}

function pushCandidate(
  state: ParseState,
  candidate: Candidate,
): void {
  if (
    candidate.kind !== 'temperatuur' &&
    candidate.kind !== 'legionella' &&
    candidate.value !== null &&
    candidate.value < 0
  ) {
    state.skipped++;
    addError(
      state,
      `${candidate.source}: negatieve meterstand (${candidate.value}) overgeslagen.`,
    );
    return;
  }
  state.candidates.push(candidate);
}

/** Waardecel omzetten naar de juiste velden voor de soort. */
function candidateFromValue(
  kind: MeterKind,
  raw: unknown,
  base: Omit<Candidate, 'kind' | 'value' | 'flushed' | 'flush_minutes' | 'water_temperature_c'>,
  state: ParseState,
): void {
  const text = importCellText(raw);
  if (text === '') {
    state.emptyCells++;
    return;
  }
  if (kind === 'legionella') {
    const flushed = parseImportBoolean(raw);
    if (flushed !== null) {
      pushCandidate(state, {
        ...base,
        kind,
        value: null,
        flushed,
        flush_minutes: null,
        water_temperature_c: null,
      });
      return;
    }
    const temp = parseImportNumber(raw);
    if (temp === null) {
      state.skipped++;
      addError(state, `${base.source}: "${text}" is geen temperatuur of ja/nee.`);
      return;
    }
    pushCandidate(state, {
      ...base,
      kind,
      value: null,
      flushed: true,
      flush_minutes: null,
      water_temperature_c: temp,
    });
    return;
  }
  const value = parseImportNumber(raw);
  if (value === null) {
    state.skipped++;
    addError(state, `${base.source}: "${text}" is geen getal.`);
    return;
  }
  pushCandidate(state, {
    ...base,
    kind,
    value,
    flushed: null,
    flush_minutes: null,
    water_temperature_c: null,
  });
}

interface HeaderChoice {
  rowIndex: number;
  format: MeterImportFormat;
  score: number;
}

function chooseHeader(rows: unknown[][]): HeaderChoice | null {
  let best: HeaderChoice | null = null;
  const consider = (choice: HeaderChoice) => {
    if (!best || choice.score > best.score) best = choice;
  };
  const scan = Math.min(rows.length, 15);
  for (let i = 0; i < scan; i++) {
    const row = rows[i] ?? [];
    const header = row.map(normalizeImportHeader);
    const dateCol = findDateColumn(header);
    const valueCol = findValueColumn(header);
    const kindCol = findColumn(header, 'soort');
    const placeCol = findColumn(header, 'plek');

    if (dateCol >= 0 && valueCol >= 0 && (kindCol >= 0 || placeCol >= 0)) {
      consider({ rowIndex: i, format: 'lang', score: 100 });
    }

    const dateCols = row
      .map((cell, col) => ({ col, parsed: parseImportDate(cell) }))
      .filter((x) => x.parsed !== null && x.col >= 1);
    const labelCols = dateCols.length > 0 ? dateCols[0].col : 0;
    const hasLabelHeader =
      kindCol >= 0 && kindCol < labelCols || placeCol >= 0 && placeCol < labelCols;
    if (dateCols.length >= 2 || (dateCols.length === 1 && hasLabelHeader)) {
      consider({
        rowIndex: i,
        format: 'maandkolommen',
        score: 90 + Math.min(dateCols.length, 9),
      });
    }

    // Breed: datum in de eerste kolom, meetpunten als koppen ernaast.
    const firstIsDate =
      dateCol === 0 || header[0] === '' || header[0] === 'opname';
    const placeHeaders = row.slice(1).filter((c) => importCellText(c) !== '').length;
    if (firstIsDate && placeHeaders >= 1 && i + 1 < rows.length) {
      const nextDates = rows
        .slice(i + 1, i + 6)
        .filter((r) => parseImportDate(r?.[0]) !== null).length;
      if (nextDates >= 1) consider({ rowIndex: i, format: 'breed', score: 80 });
    }
  }
  return best;
}

function parseLong(
  rows: unknown[][],
  headerIndex: number,
  options: MeterImportOptions,
  state: ParseState,
): void {
  const header = (rows[headerIndex] ?? []).map(normalizeImportHeader);
  const dateCol = findDateColumn(header);
  const valueCol = findValueColumn(header);
  const kindCol = findColumn(header, 'soort');
  const placeCol = findColumn(header, 'plek');
  const unitCol = findColumn(header, 'eenheid');
  const notesCol = findColumn(header, 'notities');
  const recordedCol = findColumn(header, 'opgenomenDoor');
  const flushedCol = findColumn(header, 'doorgespoeld');
  const flushMinutesCol = findColumn(header, 'doorspoelduur');
  const waterTempCol = findColumn(header, 'watertemperatuur');

  let unknownValues = 0;
  const unknownKey = 'lang-onbekende-soort';
  const override = options.kindOverrides?.[unknownKey];

  rows.slice(headerIndex + 1).forEach((row, index) => {
    const rowNumber = headerIndex + index + 2;
    if (!row || row.every((c) => importCellText(c) === '')) return;
    const parsedDate = parseImportDate(row[dateCol]);
    if (!parsedDate) {
      state.skipped++;
      addError(
        state,
        `Rij ${rowNumber}: datum "${importCellText(row[dateCol])}" niet herkend.`,
      );
      return;
    }
    const place = placeCol >= 0 ? cleanPlace(row[placeCol]) : '';
    const unit = unitCol >= 0 ? importCellText(row[unitCol]) || null : null;
    let kind =
      (kindCol >= 0 ? inferMeterKind(row[kindCol]) : null) ??
      (place ? kindForPlace(place, options.existingPoints) : null) ??
      kindFromUnit(unit);
    if (!kind) {
      unknownValues++;
      if (override) kind = override;
      else {
        state.skipped++;
        return;
      }
    }
    const base = {
      reading_date: parsedDate.iso,
      location: place || null,
      recorded_by:
        recordedCol >= 0 ? importCellText(row[recordedCol]) || null : null,
      notes: notesCol >= 0 ? importCellText(row[notesCol]) || null : null,
      unit,
      source: `Rij ${rowNumber}`,
    };
    if (kind === 'legionella' && (flushedCol >= 0 || waterTempCol >= 0)) {
      const flushed =
        flushedCol >= 0 ? parseImportBoolean(row[flushedCol]) : null;
      const waterTemp =
        waterTempCol >= 0
          ? parseImportNumber(row[waterTempCol])
          : parseImportNumber(row[valueCol]);
      const minutes =
        flushMinutesCol >= 0 ? parseImportNumber(row[flushMinutesCol]) : null;
      if (flushed === null && waterTemp === null && minutes === null) {
        state.emptyCells++;
        return;
      }
      pushCandidate(state, {
        ...base,
        kind,
        value: null,
        flushed: flushed ?? (waterTemp !== null || minutes !== null ? true : null),
        flush_minutes: minutes,
        water_temperature_c: waterTemp,
      });
      return;
    }
    candidateFromValue(kind, row[valueCol], base, state);
  });

  if (unknownValues > 0) {
    state.series.push({
      key: unknownKey,
      label: 'Rijen zonder herkende soort',
      inferredKind: null,
      selectedKind: override ?? '',
      values: unknownValues,
    });
    if (!override) {
      addError(
        state,
        `${unknownValues} rijen hebben geen herkende soort; kies hieronder de soort om ze mee te importeren.`,
      );
    }
  }
}

function parseWide(
  rows: unknown[][],
  headerIndex: number,
  options: MeterImportOptions,
  state: ParseState,
): void {
  const headerRow = rows[headerIndex] ?? [];
  const columns = headerRow
    .map((cell, col) => ({ col, label: cleanPlace(cell) }))
    .filter((x) => x.col >= 1 && x.label !== '');

  const seriesByCol = new Map<number, MeterImportSeries>();
  for (const { col, label } of columns) {
    const key = `breed-kolom-${col}`;
    const inferred = kindForPlace(label, options.existingPoints);
    const looksLikeTotal = /verbruik/i.test(label) || /^(sub)?totaal\b/i.test(label);
    const selected =
      key in (options.kindOverrides ?? {})
        ? options.kindOverrides![key]
        : looksLikeTotal
          ? ''
          : (inferred ?? '');
    const series: MeterImportSeries = {
      key,
      label,
      inferredKind: inferred,
      selectedKind: selected,
      values: 0,
    };
    seriesByCol.set(col, series);
    state.series.push(series);
    if (looksLikeTotal && selected === '') {
      addError(
        state,
        `Kolom "${label}" lijkt een verbruik/totaal en staat standaard op niet importeren.`,
      );
    }
  }

  rows.slice(headerIndex + 1).forEach((row, index) => {
    const rowNumber = headerIndex + index + 2;
    if (!row || row.every((c) => importCellText(c) === '')) return;
    const parsedDate = parseImportDate(row[0]);
    if (!parsedDate) {
      state.skipped++;
      addError(
        state,
        `Rij ${rowNumber}: datum "${importCellText(row[0])}" niet herkend.`,
      );
      return;
    }
    for (const { col, label } of columns) {
      const series = seriesByCol.get(col)!;
      if (importCellText(row[col]) !== '') series.values++;
      if (!series.selectedKind) {
        if (importCellText(row[col]) !== '') state.skipped++;
        else state.emptyCells++;
        continue;
      }
      candidateFromValue(
        series.selectedKind,
        row[col],
        {
          reading_date: parsedDate.iso,
          location: label,
          recorded_by: null,
          notes: null,
          unit: null,
          source: `Rij ${rowNumber}, kolom "${label}"`,
        },
        state,
      );
    }
  });

  for (const series of state.series) {
    if (!series.selectedKind && series.values > 0 && !/verbruik/i.test(series.label) && !/^(sub)?totaal\b/i.test(series.label)) {
      addError(
        state,
        `Kolom "${series.label}": soort niet herkend; kies hieronder de soort of laat op niet importeren staan.`,
      );
    }
  }
}

function parseMonthColumns(
  rows: unknown[][],
  headerIndex: number,
  options: MeterImportOptions,
  state: ParseState,
): void {
  const headerRow = rows[headerIndex] ?? [];
  const header = headerRow.map(normalizeImportHeader);
  const dateCols = headerRow
    .map((cell, col) => ({ col, parsed: parseImportDate(cell), label: importCellText(cell) }))
    .filter((x) => x.parsed !== null && x.col >= 1) as {
    col: number;
    parsed: ParsedImportDate;
    label: string;
  }[];
  const firstDateCol = dateCols[0].col;
  const labelHeader = header.slice(0, firstDateCol);
  let kindCol = findColumn(labelHeader, 'soort');
  let placeCol = findColumn(labelHeader, 'plek');
  const unitCol = findColumn(labelHeader, 'eenheid');
  if (placeCol < 0) {
    // Geen herkenbare plekkop: laatste labelkolom is de plek, een eerdere
    // kolom met soortwaarden is de soort.
    placeCol = firstDateCol - 1;
    if (kindCol < 0 && firstDateCol >= 2) kindCol = 0;
  }
  const notesCol = findColumn(header, 'notities');
  const recordedCol = findColumn(header, 'opgenomenDoor');

  let sectionKind: MeterKind | null = null;
  rows.slice(headerIndex + 1).forEach((row, index) => {
    const rowNumber = headerIndex + index + 2;
    if (!row || row.every((c) => importCellText(c) === '')) return;
    const place = cleanPlace(row[placeCol]);
    const kindCell = kindCol >= 0 ? inferMeterKind(row[kindCol]) : null;
    const hasValues = dateCols.some((d) => importCellText(row[d.col]) !== '');

    // Sectiekop zoals alleen "Legionella" in de eerste kolom.
    if (!hasValues && kindCell && (!place || inferMeterKind(place) === kindCell)) {
      sectionKind = kindCell;
      return;
    }
    if (!place) {
      if (hasValues) {
        state.skipped++;
        addError(state, `Rij ${rowNumber}: meetpunt/plek is leeg.`);
      }
      return;
    }
    if (/^(sub)?totaal/i.test(place)) {
      if (hasValues) {
        state.skipped++;
        addError(state, `Rij ${rowNumber}: totaalrij "${place}" overgeslagen.`);
      }
      return;
    }

    const key = `maand-rij-${headerIndex + index + 1}`;
    const inferred =
      kindCell ?? sectionKind ?? kindForPlace(place, options.existingPoints);
    const selected =
      key in (options.kindOverrides ?? {})
        ? options.kindOverrides![key]
        : (inferred ?? '');
    const values = dateCols.filter((d) => importCellText(row[d.col]) !== '').length;
    state.series.push({
      key,
      label: place,
      inferredKind: inferred,
      selectedKind: selected,
      values,
    });
    if (!selected) {
      state.skipped += values;
      state.emptyCells += dateCols.length - values;
      if (values > 0) {
        addError(
          state,
          `Rij ${rowNumber} "${place}": soort niet herkend; kies hieronder de soort of laat op niet importeren staan.`,
        );
      }
      return;
    }
    const unit = unitCol >= 0 ? importCellText(row[unitCol]) || null : null;
    for (const dateCol of dateCols) {
      candidateFromValue(
        selected,
        row[dateCol.col],
        {
          reading_date: dateCol.parsed.iso,
          location: place,
          recorded_by:
            recordedCol >= 0 ? importCellText(row[recordedCol]) || null : null,
          notes: notesCol >= 0 ? importCellText(row[notesCol]) || null : null,
          unit,
          source: `Rij ${rowNumber} "${place}", kolom "${dateCol.label}"`,
        },
        state,
      );
    }
  });
}

export function parseMeterReadingsImport(
  rows: unknown[][],
  options: MeterImportOptions,
): MeterImportPreview {
  const state: ParseState = {
    candidates: [],
    skipped: 0,
    emptyCells: 0,
    errors: [],
    series: [],
  };
  const choice = rows.length > 0 ? chooseHeader(rows) : null;
  if (!choice) {
    return {
      format: 'lang',
      formatLabel: FORMAT_LABELS.lang,
      readings: [],
      recognized: 0,
      duplicates: 0,
      duplicateExamples: [],
      skipped: Math.max(0, rows.length - 1),
      emptyCells: 0,
      errors: [
        'Indeling niet herkend. Gebruik bijvoorbeeld koppen Datum, Soort, Plek, Stand; of datums in de eerste kolom met meetpunten als koppen; of meetpunten als rijen met maanden (jan-26) als koppen. Zie Voorbeeld-Excel standen.',
      ],
      period: null,
      kindCounts: {},
      series: [],
      newPoints: [],
    };
  }

  if (choice.format === 'lang') parseLong(rows, choice.rowIndex, options, state);
  else if (choice.format === 'breed') parseWide(rows, choice.rowIndex, options, state);
  else parseMonthColumns(rows, choice.rowIndex, options, state);

  const existingKeys = new Set(
    options.existingReadings.map(
      (r) => `${placeKey(r.kind, r.location)}|${r.reading_date}`,
    ),
  );
  const seen = new Set<string>();
  const readings: ImportedMeterReading[] = [];
  const duplicateExamples: string[] = [];
  let duplicates = 0;
  const sorted = [...state.candidates].sort(
    (a, b) =>
      a.reading_date.localeCompare(b.reading_date) ||
      a.kind.localeCompare(b.kind) ||
      (a.location ?? '').localeCompare(b.location ?? '', 'nl-NL'),
  );
  for (const candidate of sorted) {
    const key = `${placeKey(candidate.kind, candidate.location)}|${candidate.reading_date}`;
    if (existingKeys.has(key) || seen.has(key)) {
      duplicates++;
      if (duplicateExamples.length < 5) {
        duplicateExamples.push(
          `${candidate.kind} · ${candidate.location ?? 'zonder plek'} · ${candidate.reading_date}`,
        );
      }
      continue;
    }
    seen.add(key);
    const { source: _source, ...reading } = candidate;
    readings.push(reading);
  }

  const dates = sorted.map((c) => c.reading_date).sort();
  const kindCounts: Partial<Record<MeterKind, number>> = {};
  for (const candidate of sorted) {
    kindCounts[candidate.kind] = (kindCounts[candidate.kind] ?? 0) + 1;
  }

  const existingPointKeys = new Set(
    options.existingPoints.map((p) => placeKey(p.soort, p.plek)),
  );
  const newPointsByKey = new Map<
    string,
    { soort: MeterKind; plek: string; eenheid: string | null }
  >();
  for (const reading of readings) {
    if (!reading.location) continue;
    const key = placeKey(reading.kind, reading.location);
    if (!existingPointKeys.has(key) && !newPointsByKey.has(key)) {
      newPointsByKey.set(key, {
        soort: reading.kind,
        plek: reading.location,
        eenheid: reading.unit,
      });
    }
  }

  return {
    format: choice.format,
    formatLabel: FORMAT_LABELS[choice.format],
    readings,
    recognized: sorted.length,
    duplicates,
    duplicateExamples,
    skipped: state.skipped,
    emptyCells: state.emptyCells,
    errors: state.errors,
    period:
      dates.length > 0 ? { from: dates[0], to: dates[dates.length - 1] } : null,
    kindCounts,
    series: state.series,
    newPoints: [...newPointsByKey.values()],
  };
}
