import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import {
  firstThursdayOfMonth,
  formatDateNL,
  formatNumberNL,
  parseISODate,
  parseNumberInput,
  toISODate,
  type MeterPoint,
  type MeterReading,
} from './lib';

// Meterstanden-jaarlijst in het format van de facilitaire afdeling van GLK
// (Rosendael_meterstanden_jaarlijst_2026.xlsx): invoer per maand op
// telefoon/tablet, export als jaarlijst die door het jaar heen groeit.
// Meetpunten en 2026-standen komen uit supabase/jaarlijst.sql.

const MONTHS = [
  'januari', 'februari', 'maart', 'april', 'mei', 'juni',
  'juli', 'augustus', 'september', 'oktober', 'november', 'december',
];
const SECTION_ORDER = ['NOORDVLEUGEL', 'KASTEEL', 'ORANGERIE', 'KERK'];
const SECTION_FILL: Record<string, string> = {
  NOORDVLEUGEL: '#fde9d9',
  KASTEEL: '#daeef3',
  ORANGERIE: '#daeef3',
  KERK: '#e4dfec',
};
const KEY_COLOR: Record<string,string> = {rood:'#d32f2f',groen:'#2e7d32',zwart:'#212121',blauw:'#1565c0',oranje:'#ef6c00'};
const SOORT_COLOR: Record<string, string> = {
  water: '#0070c0',
  verwarming: '#ff0000',
  elektra: '#00b050',
  'opslaghok buitenom': '#00b050',
  gas: '#ff6600',
};

function readingForMonth(
  readings: MeterReading[],
  point: MeterPoint,
  year: number,
  month: number,
): MeterReading | undefined {
  return readings.find(
    (r) =>
      (r.meter_point_id === point.id ||
        (!r.meter_point_id && r.kind === point.soort && r.location === point.plek)) &&
      Number(r.reading_date.slice(0, 4)) === year &&
      Number(r.reading_date.slice(5, 7)) === month + 1,
  );
}

function cellText(r: MeterReading | undefined): string {
  if (!r) return '';
  if (r.waarde_tekst) return r.waarde_tekst;
  return r.value === null ? '' : String(r.value).replace('.', ',');
}


// Printlijst met sleutels: wordt uit de app-data opgebouwd (geen los bestand
// nodig). Alleen zichtbaar op papier als via de printknop wordt geprint;
// zie body.print-jaarlijst in styles.css.
function PrintJaarlijst({
  points, readings, year, month, date, recordedBy,
}: {
  points: MeterPoint[]; readings: MeterReading[]; year: number; month: number;
  date: string; recordedBy: string;
}) {
  const prevYear = month === 0 ? year - 1 : year;
  const prevMonth = month === 0 ? 11 : month - 1;
  return (
    <section className="print-sheet print-jaarlijst-sheet" aria-hidden="true">
      <div className="print-header">
        <img className="print-logo" src="/logo-geldersch-landschap-kasteelen.png"
          alt="Geldersch Landschap & Kasteelen" width={222} height={120} />
        <div>
          <h1>LEGIONELLA en METERSTANDEN KASTEEL ROSENDAEL, ORANGERIE en KERK {year}</h1>
          <p>
            Opnamedatum: <strong>{date ? formatDateNL(date) : '________________'}</strong>
            <span className="print-recorded-by">
              Opgenomen door: {recordedBy.trim() || '________________________'}
            </span>
          </p>
          <p className="print-subtitle">
            Printlijst voor {MONTHS[month]} {year}, met sleutel en kleur per meetpunt.
            Vorige stand is die van {MONTHS[prevMonth]} {prevYear}; x of ?? mag als er
            niets te meten valt.
          </p>
        </div>
      </div>
      <table className="print-table print-table-jaarlijst">
        <thead>
          <tr>
            <th>Meetpunt</th><th>Soort</th><th>k/w / eenheid</th><th>Sleutel</th>
            <th>Meternr.</th><th>Vorige stand</th><th>Temperatuur / meterstand</th>
          </tr>
        </thead>
        <tbody>
          {SECTION_ORDER.flatMap((section) => {
            const sectionPoints = points.filter((pt) => pt.jaarlijst_sectie === section);
            if (sectionPoints.length === 0) return [];
            return [
              <tr className="print-group print-jaarlijst-sectie" key={`${section}-group`}
                style={{ backgroundColor: SECTION_FILL[section] ?? '#fde9d9' }}>
                <td colSpan={7}>{section}</td>
              </tr>,
              ...sectionPoints.map((pt) => {
                const prev = readingForMonth(readings, pt, prevYear, prevMonth);
                const kleur = pt.sleutelkleur?.trim().toLowerCase();
                return (
                  <tr key={pt.id}>
                    <td>{pt.jaarlijst_naam}</td>
                    <td className="print-unit" style={{ color: SOORT_COLOR[pt.jaarlijst_soort ?? ''] ?? undefined }}>
                      {pt.jaarlijst_soort}
                    </td>
                    <td className="print-unit">{pt.jaarlijst_subsoort || pt.eenheid || ''}</td>
                    <td>
                      {(pt.sleutelnummer || pt.sleutelkleur) ? (
                        <>
                          {kleur ? <span className="key-dot" aria-hidden="true"
                            style={{ backgroundColor: KEY_COLOR[kleur] ?? kleur }} /> : null}{' '}
                          <span style={{ color: kleur ? (KEY_COLOR[kleur] ?? kleur) : undefined, fontWeight: 600 }}>
                            {[pt.sleutelkleur, pt.sleutelnummer].filter(Boolean).join(' ')}
                          </span>
                        </>
                      ) : '—'}
                    </td>
                    <td>{pt.jaarlijst_meternummer || ''}</td>
                    <td className="print-unit">{prev ? cellText(prev) : '—'}</td>
                    <td className="print-invul" />
                  </tr>
                );
              }),
            ];
          })}
        </tbody>
      </table>
      <p className="print-footer">
        Na afloop de standen invoeren in de planner (tabblad Meterstanden, Jaarlijst
        meterstanden). De GLK-export blijft zonder sleutels.
      </p>
    </section>
  );
}

export default function JaarlijstSection({
  readings,
  meterPoints,
  session,
  reload,
}: {
  readings: MeterReading[];
  meterPoints: MeterPoint[];
  session: Session;
  reload: () => Promise<void>;
}) {
  const points = useMemo(
    () =>
      meterPoints
        .filter((p) => p.jaarlijst_sectie)
        .sort((a, b) => (a.jaarlijst_volgorde ?? 0) - (b.jaarlijst_volgorde ?? 0)),
    [meterPoints],
  );
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth());
  const [date, setDate] = useState(toISODate(firstThursdayOfMonth(now.getFullYear(), now.getMonth())));
  const [values, setValues] = useState<Record<string, string>>({});
  const [recordedBy, setRecordedBy] = useState('');
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  // Bij maand/jaar wisselen: bestaande standen van die maand klaarzetten.
  useEffect(() => {
    const next: Record<string, string> = {};
    for (const p of points) next[p.id] = cellText(readingForMonth(readings, p, year, month));
    setValues(next);
    const existing = points
      .map((p) => readingForMonth(readings, p, year, month)?.reading_date)
      .find(Boolean);
    setDate(existing ?? toISODate(firstThursdayOfMonth(year, month)));
    setOk(null);
    setError(null);
    // Alleen opnieuw vullen als maand/jaar of de meetpuntenlijst verandert,
    // niet bij elke realtime-verversing tijdens het invoeren.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [year, month, points.length]);

  const filled = points.filter((p) => (values[p.id] ?? '').trim() !== '').length;
  const years = useMemo(() => {
    const set = new Set<number>([now.getFullYear(), now.getFullYear() + 1, 2026]);
    for (const r of readings) set.add(Number(r.reading_date.slice(0, 4)));
    return [...set].sort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readings]);

  function printList() {
    // Liggend afdwingen: Chrome negeert benoemde @page-regels, dus een
    // tijdelijke @page-regel die de staande standaard overschrijft.
    const style = document.createElement('style');
    style.textContent = '@page { size: A4 landscape; margin: 9mm; }';
    document.head.appendChild(style);
    document.body.classList.add('print-jaarlijst');
    const mq = window.matchMedia('print');
    const cleanup = () => {
      document.body.classList.remove('print-jaarlijst');
      style.remove();
      window.removeEventListener('afterprint', cleanup);
      mq.removeEventListener?.('change', onChange);
    };
    const onChange = (e: MediaQueryListEvent) => { if (!e.matches) cleanup(); };
    window.addEventListener('afterprint', cleanup);
    mq.addEventListener?.('change', onChange);
    // Niet met een timer opruimen: het printvoorbeeld blijft open staan
    // en zou dan leeg/staand worden (bug 29 december).
    window.print();
  }

  async function save() {
    if (!supabase) return;
    setBusy(true);
    setError(null);
    setOk(null);
    try {
      let saved = 0;
      for (const p of points) {
        const raw = (values[p.id] ?? '').trim();
        if (!raw) continue; // leeg = geen wijziging
        const numeric = parseNumberInput(raw);
        const payload = {
          kind: p.soort,
          reading_date: date,
          location: p.plek,
          value: numeric,
          waarde_tekst: numeric === null ? raw : null,
          meter_point_id: p.id,
          recorded_by: recordedBy.trim() || session.user.email || null,
          notes: 'Jaarlijst GLK',
        };
        const existing = readingForMonth(readings, p, year, month);
        const { error: err } = existing
          ? await supabase.from('meter_readings').update(payload).eq('id', existing.id)
          : await supabase.from('meter_readings').insert({ ...payload, created_by: session.user.id });
        if (err) throw err;
        saved += 1;
      }
      setOk(`${saved} standen opgeslagen voor ${MONTHS[month]} ${year} (${formatDateNL(date)}).`);
      await reload();
    } catch (err) {
      const message = err instanceof Error ? err.message : (err as { message?: string })?.message;
      setError(
        /waarde_tekst|meter_point_id|jaarlijst/.test(message ?? '')
          ? 'De jaarlijst-kolommen ontbreken nog in Supabase. Draai eenmalig supabase/jaarlijst.sql in de SQL Editor.'
          : `Opslaan mislukt: ${message ?? 'onbekende fout'}`,
      );
    } finally {
      setBusy(false);
    }
  }

  async function exportYear() {
    setExporting(true);
    setError(null);
    setOk(null);
    try {
      const { default: writeXlsxFile } = await import('write-excel-file/browser');
      // Opnamedatum per maand: echte datum als er standen zijn, anders 1e donderdag.
      const monthDates = MONTHS.map((_, m) => {
        const existing = points
          .map((p) => readingForMonth(readings, p, year, m)?.reading_date)
          .find(Boolean);
        return existing ? parseISODate(existing) : firstThursdayOfMonth(year, m);
      });
      const hair = { borderStyle: 'hair' as const, borderColor: '#000000' };
      type Cell = Record<string, unknown> | null;
      const rows: Cell[][] = [];
      rows.push([
        {
          value: `LEGIONELLA en METERSTANDEN  KASTEEL  ROSENDAEL  en  ORANGERIE   ${year}`,
          fontFamily: 'Calibri', fontSize: 14, fontWeight: 'bold', textColor: '#7030a0',
          align: 'center', alignVertical: 'center', columnSpan: 16, ...hair,
        },
        ...Array.from({ length: 15 }, () => null),
      ]);
      for (const section of SECTION_ORDER) {
        const sectionPoints = points.filter((p) => p.jaarlijst_sectie === section);
        if (sectionPoints.length === 0) continue;
        const fill = SECTION_FILL[section] ?? '#fde9d9';
        const header = (value: unknown, color: string): Cell => ({
          value, fontFamily: 'Calibri', fontSize: 12, fontWeight: 'bold',
          textColor: color, backgroundColor: fill, align: 'center',
          alignVertical: 'center', wrap: true, ...hair,
        });
        rows.push([
          header(section, '#ff0000'),
          header('soort', '#ff0000'),
          header(null, '#ff0000'),
          header(section === 'KERK' ? null : 'meternr.', '#ff0000'),
          ...monthDates.map((d) => ({
            value: d, type: Date, format: 'd/mmm', fontFamily: 'Calibri', fontSize: 12,
            fontWeight: 'bold', textColor: '#7030a0', backgroundColor: '#fde9d9',
            align: 'center', alignVertical: 'center', ...hair,
          })),
        ]);
        // Samengevoegde cellen zoals in het origineel: gelijke naam/soort/
        // meternummer onder elkaar wordt één cel (rowSpan).
        const span = (key: (p: MeterPoint) => string) =>
          sectionPoints.map((p, i) => {
            if (i > 0 && key(sectionPoints[i - 1]) === key(p) && key(p) !== '') return 0;
            let n = 1;
            while (i + n < sectionPoints.length && key(sectionPoints[i + n]) === key(p) && key(p) !== '') n += 1;
            return n;
          });
        const nameSpans = span((p) => p.jaarlijst_naam ?? '');
        const soortSpans = span((p) => p.jaarlijst_soort ?? '');
        const meterSpans = span((p) => p.jaarlijst_meternummer ?? '');
        sectionPoints.forEach((p, i) => {
          const base = { fontFamily: 'Calibri', fontSize: 11, alignVertical: 'center', ...hair };
          const row: Cell[] = [
            nameSpans[i] === 0 ? null : {
              ...base, value: p.jaarlijst_naam, align: 'left',
              ...(nameSpans[i] > 1 ? { rowSpan: nameSpans[i] } : {}),
            },
            soortSpans[i] === 0 ? null : {
              ...base, value: p.jaarlijst_soort, fontSize: 12, align: 'center',
              textColor: SOORT_COLOR[p.jaarlijst_soort ?? ''] ?? '#000000',
              ...(soortSpans[i] > 1 ? { rowSpan: soortSpans[i] } : {}),
            },
            { ...base, value: p.jaarlijst_subsoort || null, align: 'center' },
            meterSpans[i] === 0 ? null : {
              ...base,
              ...(p.jaarlijst_meternummer && /^\d+$/.test(p.jaarlijst_meternummer)
                ? { value: Number(p.jaarlijst_meternummer), type: Number }
                : { value: p.jaarlijst_meternummer || null }),
              align: 'left',
              ...(meterSpans[i] > 1 ? { rowSpan: meterSpans[i] } : {}),
            },
          ];
          for (let m = 0; m < 12; m += 1) {
            const r = readingForMonth(readings, p, year, m);
            row.push(
              r?.waarde_tekst
                ? { ...base, value: r.waarde_tekst, align: 'center' }
                : r && r.value !== null
                  ? { ...base, value: r.value, type: Number, align: 'center' }
                  : { ...base, value: null, align: 'center' },
            );
          }
          rows.push(row);
        });
      }
      const fileName = `Rosendael_meterstanden_jaarlijst_${year}.xlsx`;
      await writeXlsxFile(rows as never, {
        sheet: `Meterstanden jaarlijst ${year}`,
        columns: [
          { width: 29.36 }, { width: 11.54 }, { width: 7.63 }, { width: 9.18 },
          ...Array.from({ length: 12 }, () => ({ width: 9.36 })),
        ],
      }).toFile(fileName);
      setOk(`Jaarlijst gedownload: ${fileName} — zelfde format als het GLK-bestand, met de standen van ${year}.`);
    } catch (err) {
      setError(`Exporteren mislukt: ${err instanceof Error ? err.message : 'onbekende fout'}`);
    } finally {
      setExporting(false);
    }
  }

  if (points.length === 0) {
    return (
      <section className="card">
        <h2>Jaarlijst meterstanden (GLK)</h2>
        <p className="alert alert-warn">
          De jaarlijst-meetpunten staan nog niet in de database. Draai eenmalig{' '}
          <code>supabase/jaarlijst.sql</code> in de Supabase SQL Editor; daarna staan hier de
          83 regels uit het GLK-bestand (Noordvleugel, Kasteel, Orangerie, Kerk) inclusief de
          standen van 2026, klaar voor invoer op telefoon of tablet en export in hetzelfde format.
        </p>
      </section>
    );
  }

  return (
    <>
    <section className="card">
      <h2>Jaarlijst meterstanden (GLK)</h2>
      <p className="muted">
        Invoer per maand op telefoon of tablet, in de volgorde van het GLK-bestand. Vul per regel
        de stand in; <strong>x</strong> of <strong>??</strong> mag ook als er niets te meten valt.
        Leeg laten betekent: geen wijziging. De export is de jaarlijst in exact hetzelfde format
        voor de facilitaire afdeling en groeit elke maand verder.
      </p>
      <div className="grid-2">
        <label>
          Jaar
          <select value={year} onChange={(e) => setYear(Number(e.target.value))}>
            {years.map((y) => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
        </label>
        <label>
          Maand
          <select value={month} onChange={(e) => setMonth(Number(e.target.value))}>
            {MONTHS.map((name, m) => (
              <option key={name} value={m}>{name}</option>
            ))}
          </select>
        </label>
        <label>
          Opnamedatum
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label>
          Opgenomen door
          <input value={recordedBy} onChange={(e) => setRecordedBy(e.target.value)} placeholder="Naam" />
        </label>
      </div>
      <p className="muted">
        {filled} van {points.length} regels ingevuld voor {MONTHS[month]} {year}.
      </p>
      {SECTION_ORDER.map((section) => {
        const sectionPoints = points.filter((p) => p.jaarlijst_sectie === section);
        if (sectionPoints.length === 0) return null;
        return (
          <div key={section}>
            <h3 className="jaarlijst-sectie">{section}</h3>
            {sectionPoints.map((p) => {
              const prev = readingForMonth(readings, p, month === 0 ? year - 1 : year, month === 0 ? 11 : month - 1);
              return (
                <div className="jaarlijst-rij" key={p.id}>
                  <label htmlFor={`jl-${p.id}`}>
                    <strong>{p.jaarlijst_naam}</strong>{' '}
                    <span className="muted">
                      {p.jaarlijst_soort}
                      {p.jaarlijst_subsoort ? ` ${p.jaarlijst_subsoort}` : ''}
                      {p.jaarlijst_meternummer ? ` · meternr. ${p.jaarlijst_meternummer}` : ''}
                      {(p.sleutelnummer || p.sleutelkleur) ? <> · sleutel: {p.sleutelkleur ? <span aria-hidden="true" style={{display:'inline-block',width:10,height:10,borderRadius:'50%',background:KEY_COLOR[p.sleutelkleur.toLowerCase()] ?? '#888',marginRight:4,verticalAlign:'-1px'}} /> : null}{[p.sleutelkleur,p.sleutelnummer].filter(Boolean).join(' ')}</> : null}
                      {prev
                        ? ` · vorige: ${prev.waarde_tekst ?? formatNumberNL(prev.value)}`
                        : ''}
                    </span>
                  </label>
                  <input
                    id={`jl-${p.id}`}
                    inputMode="decimal"
                    value={values[p.id] ?? ''}
                    onChange={(e) => setValues((v) => ({ ...v, [p.id]: e.target.value }))}
                    placeholder={p.eenheid ?? ''}
                  />
                  <button
                    type="button"
                    className="btn btn-small"
                    onClick={() => setValues((v) => ({ ...v, [p.id]: 'x' }))}
                  >
                    x
                  </button>
                </div>
              );
            })}
          </div>
        );
      })}
      {error && <p className="alert alert-error">{error}</p>}
      {ok && <p className="alert alert-ok">{ok}</p>}
      <div className="jaarlijst-acties">
        <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>
          {busy ? 'Bezig…' : `Standen ${MONTHS[month]} ${year} opslaan`}
        </button>
        <button type="button" className="btn" onClick={exportYear} disabled={exporting}>
          {exporting ? 'Bezig…' : `Exporteer jaarlijst ${year} (GLK-format)`}
        </button>
        <button type="button" className="btn" onClick={printList}>
          {`Print printlijst ${year} (met sleutels)`}
        </button>
      </div>
      <p className="muted">
        De printlijst volgt het jaar en de maand die je bovenaan kiest, met sleutel en
        kleur en de vorige stand erbij; hij wordt uit de app gemaakt, dus er hoeft geen
        los bestand voor te worden geüpload. Het printvenster opent liggend;
        kies daar bij Kleur voor Kleur (niet Zwart-wit) voor de sleutelkleuren.
      </p>
    </section>
    {createPortal(
      <PrintJaarlijst points={points} readings={readings} year={year} month={month}
        date={date} recordedBy={recordedBy} />,
      document.body,
    )}
    </>
  );
}
