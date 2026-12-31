import { useCallback, useEffect, useRef, useState } from 'react';

// Weer voor Kasteel Rosendael: live voorspelling voor Rozendaal via
// Open-Meteo, opgehaald in de browser. Geen database, geen sleutel nodig.
// Daarnaast de officiële Windy-embed (alleen in dit tabblad geladen).

const API_URL =
  'https://api.open-meteo.com/v1/forecast?latitude=52.01&longitude=5.96' +
  '&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,pressure_msl' +
  '&hourly=temperature_2m,precipitation_probability,precipitation,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m' +
  '&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,wind_direction_10m_dominant,wind_gusts_10m_max' +
  '&timezone=Europe%2FAmsterdam&forecast_days=8';

type WeatherData = {
  current: {
    time: string;
    temperature_2m: number;
    relative_humidity_2m: number;
    apparent_temperature: number;
    precipitation: number;
    weather_code: number;
    wind_speed_10m: number;
    wind_direction_10m: number;
    wind_gusts_10m: number;
    pressure_msl: number;
  };
  hourly: {
    time: string[];
    temperature_2m: number[];
    precipitation_probability: (number | null)[];
    precipitation: number[];
    weather_code: number[];
    wind_speed_10m: number[];
    wind_direction_10m: number[];
    wind_gusts_10m: number[];
  };
  daily: {
    time: string[];
    weather_code: number[];
    temperature_2m_max: number[];
    temperature_2m_min: number[];
    sunrise: string[];
    sunset: string[];
    precipitation_sum: number[];
    precipitation_probability_max: (number | null)[];
    wind_speed_10m_max: number[];
    wind_direction_10m_dominant: number[];
    wind_gusts_10m_max: number[];
  };
};

const CODES: Record<number, [string, string]> = {
  0: ['Helder', '☀️'], 1: ['Overwegend helder', '🌤️'], 2: ['Half bewolkt', '⛅'], 3: ['Bewolkt', '☁️'],
  45: ['Mist', '🌫️'], 48: ['Rijpmist', '🌫️'],
  51: ['Lichte motregen', '🌦️'], 53: ['Motregen', '🌦️'], 55: ['Dichte motregen', '🌧️'],
  56: ['IJzel (licht)', '🌧️'], 57: ['IJzel', '🌧️'],
  61: ['Lichte regen', '🌦️'], 63: ['Regen', '🌧️'], 65: ['Zware regen', '🌧️'],
  66: ['IJzel (licht)', '🌧️'], 67: ['IJzel', '🌧️'],
  71: ['Lichte sneeuw', '🌨️'], 73: ['Sneeuw', '❄️'], 75: ['Zware sneeuw', '❄️'], 77: ['Sneeuwkorrels', '🌨️'],
  80: ['Lichte buien', '🌦️'], 81: ['Buien', '🌧️'], 82: ['Zware buien', '⛈️'],
  85: ['Sneeuwbuien', '🌨️'], 86: ['Zware sneeuwbuien', '❄️'],
  95: ['Onweer', '⛈️'], 96: ['Onweer met hagel', '⛈️'], 99: ['Zwaar onweer met hagel', '⛈️'],
};

function beeld(code: number): [string, string] {
  return CODES[code] ?? ['Onbekend', '🌡️'];
}
function rond(x: number | null | undefined): string {
  return x === null || x === undefined || Number.isNaN(x) ? '--' : String(Math.round(x));
}
function eenDec(x: number | null | undefined): string {
  return x === null || x === undefined || Number.isNaN(x) ? '--' : x.toFixed(1).replace('.', ',');
}

const RICHTINGEN = ['N', 'NNO', 'NO', 'ONO', 'O', 'OZO', 'ZO', 'ZZO', 'Z', 'ZZW', 'ZW', 'WZW', 'W', 'WNW', 'NW', 'NNW'];
const RICHTINGEN_VOL = [
  'het noorden', 'het noordnoordoosten', 'het noordoosten', 'het oostnoordoosten',
  'het oosten', 'het oostzuidoosten', 'het zuidoosten', 'het zuidzuidoosten',
  'het zuiden', 'het zuidzuidwesten', 'het zuidwesten', 'het westzuidwesten',
  'het westen', 'het westnoordwesten', 'het noordwesten', 'het noordnoordwesten',
];
function richtingIdx(g: number): number {
  return Math.round((((g % 360) + 360) % 360) / 22.5) % 16;
}

const BFT_GRENS = [1, 6, 12, 20, 29, 39, 50, 62, 75, 89, 103, 118];
const BFT_TERM = [
  'stil', 'zwak', 'zwak', 'matig', 'matig', 'vrij krachtig', 'krachtig',
  'hard', 'stormachtig', 'storm', 'zware storm', 'zeer zware storm', 'orkaan',
];
function beaufort(kmh: number | null | undefined): number | null {
  if (kmh === null || kmh === undefined || Number.isNaN(kmh)) return null;
  let b = 0;
  while (b < 12 && kmh >= BFT_GRENS[b]) b++;
  return b;
}
function windTerm(kmh: number, graden: number): string {
  const b = beaufort(kmh);
  if (b === null) return '--';
  if (b === 0) return 'stil, 0 Bft';
  return `${BFT_TERM[b]}, ${b} Bft uit ${RICHTINGEN[richtingIdx(graden)]}`;
}
function windTermVol(kmh: number, graden: number): string {
  const b = beaufort(kmh);
  if (b === null) return 'wind onbekend';
  if (b === 0) return 'vrijwel windstil';
  return `wind ${BFT_TERM[b]}, windkracht ${b} Beaufort uit ${RICHTINGEN_VOL[richtingIdx(graden)]}`;
}

function tijd(iso: string | undefined): string {
  return iso ? iso.slice(11, 16) : '--:--';
}
function dagNaam(iso: string, index: number): string {
  if (index === 0) return 'Vandaag';
  if (index === 1) return 'Morgen';
  const d = new Date(`${iso}T12:00:00`);
  const namen = ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'];
  const maanden = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
  const s = `${namen[d.getDay()]} ${d.getDate()} ${maanden[d.getMonth()]}`;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

type WindyLaag = 'wind' | 'rain' | 'temp';
const WINDY_LAGEN: { id: WindyLaag; naam: string }[] = [
  { id: 'wind', naam: 'Wind' },
  { id: 'rain', naam: 'Regen' },
  { id: 'temp', naam: 'Temperatuur' },
];

function windyUrl(laag: WindyLaag): string {
  const q = new URLSearchParams({
    type: 'map',
    location: 'coordinates',
    metricRain: 'mm',
    metricTemp: '°C',
    metricWind: 'default',
    zoom: '7',
    overlay: laag,
    product: 'ecmwf',
    level: 'surface',
    lat: '52.01',
    lon: '5.96',
    detailLat: '52.01',
    detailLon: '5.96',
    marker: 'true',
    message: 'true',
  });
  return `https://embed.windy.com/embed.html?${q.toString()}`;
}

function WindyKaart({ kop, kaart, sub }: { kop: React.CSSProperties; kaart: React.CSSProperties; sub: React.CSSProperties }) {
  const [laag, setLaag] = useState<WindyLaag>(() => {
    try {
      const bewaard = window.localStorage.getItem('rosendael-windy-laag');
      return bewaard === 'rain' || bewaard === 'temp' ? bewaard : 'wind';
    } catch {
      return 'wind';
    }
  });
  const [geladen, setGeladen] = useState(false);

  function kiesLaag(nieuweLaag: WindyLaag) {
    setLaag(nieuweLaag);
    setGeladen(false);
    try {
      window.localStorage.setItem('rosendael-windy-laag', nieuweLaag);
    } catch {
      // Opslag is alleen gemak; de kaart werkt ook zonder.
    }
  }

  return (
    <>
      <h2 style={kop}>Windy-kaart rond Kasteel Rosendael</h2>
      <div style={kaart}>
        <p style={{ ...sub, marginTop: 0 }}>
          Interactieve kaart van{' '}
          <a href="https://www.windy.com/" target="_blank" rel="noopener">
            Windy.com
          </a>{' '}
          met de verwachting voor wind, regen en temperatuur rond Rozendaal. Kies een laag, sleep
          de kaart en gebruik de tijdschuif onderin om vooruit te kijken.
        </p>
        <div role="group" aria-label="Windy-laag" style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.8rem' }}>
          {WINDY_LAGEN.map((l) => (
            <button
              key={l.id}
              type="button"
              className={laag === l.id ? 'btn btn-primary' : 'btn'}
              aria-pressed={laag === l.id}
              onClick={() => kiesLaag(l.id)}
            >
              {l.naam}
            </button>
          ))}
        </div>
        <iframe
          key={laag}
          title="Windy-kaart met wind, regen en temperatuur rond Kasteel Rosendael"
          src={windyUrl(laag)}
          loading="lazy"
          allowFullScreen
          onLoad={() => setGeladen(true)}
          style={{
            display: 'block',
            width: '100%',
            height: 'min(70vh, 560px)',
            minHeight: 380,
            border: '1px solid var(--border, #ddd5c2)',
            borderRadius: 12,
            background: '#dcebf5',
          }}
        />
        <p style={{ ...sub, marginBottom: 0 }}>
          {geladen ? 'Windy-kaart geladen. ' : 'Windy-kaart laden… '}
          Bron:{' '}
          <a href="https://www.windy.com/" target="_blank" rel="noopener">
            Windy.com
          </a>{' '}
          (officiële embed; het Windy-logo blijft zichtbaar in de kaart). De kaart laadt alleen
          als het tabblad Weer open is. Windy ontvangt dan je IP-adres en kan eigen cookies
          zetten; er gaan geen teamgegevens mee. Laadt de kaart niet, open hem dan rechtstreeks:{' '}
          <a
            href={`https://www.windy.com/?52.01,5.96,7,i:${laag}`}
            target="_blank"
            rel="noopener"
          >
            Windy rond Kasteel Rosendael
          </a>
          .
        </p>
      </div>
    </>
  );
}

// Eigen ochtendkrant voor het onderhoudsteam: "Het weer voor vandaag".
// Staat helemaal in de app zelf (geen link naar de weersite) en wordt live
// gemaakt uit dezelfde Open-Meteo-voorspelling voor Rozendaal als het
// Weer-tabblad. Printen geeft alleen de krant op papier.
function datumVol(isoDatum: string): string {
  const d = new Date(`${isoDatum}T12:00:00`);
  const namen = ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'];
  const maanden = [
    'januari', 'februari', 'maart', 'april', 'mei', 'juni',
    'juli', 'augustus', 'september', 'oktober', 'november', 'december',
  ];
  const s = `${namen[d.getDay()]} ${d.getDate()} ${maanden[d.getMonth()]} ${d.getFullYear()}`;
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function beeldKlein(code: number): string {
  return beeld(code)[0].toLowerCase();
}
function windZin(kmh: number, graden: number): string {
  const b = beaufort(kmh);
  if (b === null) return 'De wind is onbekend.';
  if (b === 0) return 'Het is vrijwel windstil.';
  return `De wind is ${BFT_TERM[b]}, windkracht ${b} Beaufort uit ${RICHTINGEN_VOL[richtingIdx(graden)]}.`;
}

function WeerKrant({
  data,
  error,
  busy,
  onTerug,
  onVervers,
}: {
  data: WeatherData | null;
  error: string | null;
  busy: boolean;
  onTerug: () => void;
  onVervers: () => void;
}) {
  // De browser gebruikt de paginatitel als voorgestelde bestandsnaam bij
  // "Opslaan als PDF". Zolang de krant openstaat is de titel daarom
  // Weer-Kasteel-Rosendael-<datum> (bijv. Weer-Kasteel-Rosendael-2026-12-31);
  // bij teruggaan naar Weer komt de gewone app-titel terug.
  const krantDatum = data?.daily.time[0];
  useEffect(() => {
    if (!krantDatum) return;
    const oudeTitel = document.title;
    document.title = `Weer-Kasteel-Rosendael-${krantDatum}`;
    return () => {
      document.title = oudeTitel;
    };
  }, [krantDatum]);

  function printKrant() {
    if (krantDatum) document.title = `Weer-Kasteel-Rosendael-${krantDatum}`;
    document.body.classList.add('print-weerkrant');
    const klaar = () => document.body.classList.remove('print-weerkrant');
    window.addEventListener('afterprint', klaar, { once: true });
    window.print();
    // Terugval als afterprint niet vuurt (bijv. sommige mobiele browsers).
    window.setTimeout(klaar, 1000);
  }

  const balk = (
    <div className="toolbar screen-only">
      <h2>Het weer voor vandaag</h2>
      <button type="button" className="btn" onClick={onTerug}>
        ← Terug naar Weer
      </button>
      <button type="button" className="btn" disabled={busy} onClick={onVervers}>
        {busy ? 'Bezig…' : 'Vernieuwen'}
      </button>
      <button type="button" className="btn btn-primary" disabled={!data} onClick={printKrant}>
        🖨 Print / bewaar als PDF
      </button>
    </div>
  );

  if (!data) {
    return (
      <>
        {balk}
        {error ? (
          <p className="alert alert-error">{error}</p>
        ) : (
          <p className="muted">De krant wordt gemaakt uit de voorspelling voor Rozendaal…</p>
        )}
      </>
    );
  }

  const nu = data.current;
  const uur = data.hourly;
  const dag = data.daily;
  const datumTekst = datumVol(dag.time[0]);
  const regen = dag.precipitation_sum[0] || 0;
  const kans = dag.precipitation_probability_max[0];

  let kop: string;
  if (regen >= 5) kop = 'Regen beheerst de dag bij Kasteel Rosendael';
  else if (regen >= 1) kop = 'Nat weer trekt over Kasteel Rosendael';
  else if ((kans ?? 0) >= 50) kop = 'Buienkans boven Kasteel Rosendael';
  else if (dag.weather_code[0] <= 1) kop = 'Zon maakt er een mooie dag van';
  else kop = `Rustig en ${beeldKlein(dag.weather_code[0])} bij Kasteel Rosendael`;

  function dagdeelTekst(van: number, tot: number, naam: string): string {
    const idx: number[] = [];
    for (let j = 0; j < uur.time.length; j++) {
      if (uur.time[j].slice(0, 10) !== dag.time[0]) continue;
      const h = parseInt(uur.time[j].slice(11, 13), 10);
      if (h >= van && h < tot) idx.push(j);
    }
    if (!idx.length) return `${naam} valt buiten de voorspelling van vandaag.`;
    const temps = idx.map((j) => uur.temperature_2m[j]);
    const mm = idx.reduce((a, j) => a + (uur.precipitation[j] || 0), 0);
    const kansMax = Math.max(...idx.map((j) => uur.precipitation_probability[j] ?? 0));
    const natIdx = idx.find((j) => (uur.precipitation[j] || 0) > 0);
    const windMax = Math.max(...idx.map((j) => uur.wind_speed_10m[j]));
    const windIdx = idx.find((j) => uur.wind_speed_10m[j] === windMax) ?? idx[0];
    let zin =
      `${naam} wordt het ${natIdx === undefined ? 'overwegend droog' : beeldKlein(uur.weather_code[natIdx])}` +
      ` bij ${rond(Math.min(...temps))} tot ${rond(Math.max(...temps))} graden.`;
    zin += mm >= 0.2 ? ` Er valt circa ${eenDec(mm)} mm neerslag` : ' Neerslag blijft vrijwel uit';
    if (kansMax) zin += ` (kans tot ${rond(kansMax)}%)`;
    zin += `. ${windZin(windMax, uur.wind_direction_10m[windIdx])}`;
    return zin;
  }

  return (
    <>
      {balk}
      {error && <p className="alert alert-error screen-only">{error}</p>}
      <article className="weerkrant">
        <div className="weerkrant-masthead">
          <h1>Het weer voor vandaag</h1>
          <img
            className="weerkrant-logo"
            src="/kasteel-logo.png"
            alt="Contouren van Kasteel Rosendael"
          />
        </div>
        <div className="weerkrant-datum">
          <span>{datumTekst}</span>
          <span>Kasteel Rosendael</span>
        </div>
        <div className="weerkrant-box">
          Nu {eenDec(nu.temperature_2m)} °C en {beeldKlein(nu.weather_code)} · vandaag{' '}
          {rond(dag.temperature_2m_min[0])} tot {rond(dag.temperature_2m_max[0])} °C ·{' '}
          {windZin(dag.wind_speed_10m_max[0], dag.wind_direction_10m_dominant[0]).replace(/\.$/, '')} ·
          zon {tijd(dag.sunrise[0]).replace(':', '.')}–{tijd(dag.sunset[0]).replace(':', '.')} uur
        </div>
        <h2 className="weerkrant-kop">{kop}</h2>
        <p className="weerkrant-intro">
          Kasteel Rosendael begint de dag met {beeldKlein(nu.weather_code)} bij{' '}
          {eenDec(nu.temperature_2m)} graden.{' '}
          {regen >= 0.2
            ? `In totaal wordt circa ${eenDec(regen)} mm neerslag verwacht`
            : 'Het blijft naar verwachting vrijwel droog'}
          {kans !== null && kans !== undefined ? ` met een neerslagkans tot ${rond(kans)}%` : ''}. De
          temperatuur loopt op naar {rond(dag.temperature_2m_max[0])} graden.{' '}
          {windZin(dag.wind_speed_10m_max[0], dag.wind_direction_10m_dominant[0])}
        </p>
        <div className="weerkrant-kolommen">
          <div>
            <h3>Ochtend</h3>
            <p>{dagdeelTekst(6, 12, 'Vanmorgen')}</p>
          </div>
          <div>
            <h3>Middag</h3>
            <p>{dagdeelTekst(12, 18, 'Vanmiddag')}</p>
          </div>
          <div>
            <h3>Avond</h3>
            <p>{dagdeelTekst(18, 24, 'Vanavond')}</p>
          </div>
        </div>
        <div className="weerkrant-kolommen weerkrant-kolommen-twee">
          <div>
            <h3>Morgen</h3>
            <p>
              Morgen wordt het {beeldKlein(dag.weather_code[1])} bij{' '}
              {rond(dag.temperature_2m_min[1])} tot {rond(dag.temperature_2m_max[1])} graden
              {(dag.precipitation_sum[1] || 0) >= 0.2
                ? ` met circa ${eenDec(dag.precipitation_sum[1])} mm neerslag`
                : ' en vrijwel droog'}
              . {windZin(dag.wind_speed_10m_max[1], dag.wind_direction_10m_dominant[1])}
            </p>
          </div>
          <div>
            <h3>Deze week</h3>
            <table className="weerkrant-week">
              <tbody>
                {dag.time.slice(1, 8).map((iso, i) => (
                  <tr key={iso}>
                    <td>{dagNaam(iso, i + 1)}</td>
                    <td>
                      {beeldKlein(dag.weather_code[i + 1])}, {rond(dag.temperature_2m_min[i + 1])}–
                      {rond(dag.temperature_2m_max[i + 1])}°C
                      {(dag.precipitation_sum[i + 1] || 0) >= 0.2
                        ? `, ${eenDec(dag.precipitation_sum[i + 1])} mm`
                        : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="weerkrant-voet">
          Voorspelling:{' '}
          <a href="https://open-meteo.com/" target="_blank" rel="noopener">
            Open-Meteo
          </a>{' '}
          voor Rozendaal (Kasteel Rosendael) · gemaakt op {datumTekst.toLowerCase()} · stand van{' '}
          {tijd(nu.time)} uur
        </div>
      </article>
    </>
  );
}

export default function WeatherTab() {
  const [data, setData] = useState<WeatherData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [krantOpen, setKrantOpen] = useState(false);
  const busyRef = useRef(false);

  const ververs = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const r = await fetch(API_URL);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const json = (await r.json()) as WeatherData;
      setData(json);
      setError(null);
    } catch (e) {
      setError(
        `De voorspelling kon niet worden opgehaald (${e instanceof Error ? e.message : 'onbekende fout'}). ` +
          'Controleer de internetverbinding en probeer het opnieuw met de knop Vernieuwen.',
      );
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void ververs();
    const id = window.setInterval(() => void ververs(), 15 * 60 * 1000);
    return () => window.clearInterval(id);
  }, [ververs]);

  const toolbar = (
    <div className="toolbar">
      <h2>Weer Kasteel Rosendael</h2>
      <span className="muted">
        {data
          ? `Stand van ${tijd(data.current.time)} uur · ververst elke 15 minuten`
          : 'Voorspelling wordt opgehaald…'}
      </span>
      <button type="button" className="btn" disabled={busy} onClick={() => void ververs()}>
        {busy ? 'Bezig…' : 'Vernieuwen'}
      </button>
      <button
        type="button"
        className="btn"
        onClick={() => {
          setKrantOpen(true);
          window.scrollTo({ top: 0 });
        }}
      >
        📰 Het weer voor vandaag
      </button>
    </div>
  );

  if (krantOpen) {
    return (
      <WeerKrant
        data={data}
        error={error}
        busy={busy}
        onTerug={() => setKrantOpen(false)}
        onVervers={() => void ververs()}
      />
    );
  }

  if (!data) {
    return (
      <>
        {toolbar}
        {error ? <p className="alert alert-error">{error}</p> : <p className="muted">Even geduld…</p>}
        <WindyKaart
          kop={{ fontFamily: "Georgia, 'Times New Roman', serif", fontSize: '1.7rem', margin: '1.6rem 0 0.9rem' }}
          kaart={{ background: '#fff', border: '1px solid var(--border, #ddd5c2)', borderRadius: 20, padding: '1.1rem 1.25rem' }}
          sub={{ color: 'var(--muted, #5d6b58)', lineHeight: 1.45 }}
        />
      </>
    );
  }

  const nu = data.current;
  const uur = data.hourly;
  const dag = data.daily;
  const nuBeeld = beeld(nu.weather_code);

  let start = 0;
  for (let i = 0; i < uur.time.length; i++) {
    if (uur.time[i] <= nu.time) start = i;
    else break;
  }

  const vandaag = nu.time.slice(0, 10);
  const delen: [string, number, number][] = [
    ['Nacht', 0, 6],
    ['Ochtend', 6, 12],
    ['Middag', 12, 18],
    ['Avond', 18, 24],
  ];
  const dagdelen = delen
    .map(([naam, van, tot]) => {
      const idx: number[] = [];
      for (let j = 0; j < uur.time.length; j++) {
        if (uur.time[j].slice(0, 10) !== vandaag) continue;
        const h = parseInt(uur.time[j].slice(11, 13), 10);
        if (h >= van && h < tot) idx.push(j);
      }
      if (!idx.length) return null;
      const temps = idx.map((j) => uur.temperature_2m[j]);
      const kansen = idx.map((j) => uur.precipitation_probability[j] ?? 0);
      const mm = idx.reduce((a, j) => a + (uur.precipitation[j] || 0), 0);
      const windMax = Math.max(...idx.map((j) => uur.wind_speed_10m[j]));
      const windIdx = idx.find((j) => uur.wind_speed_10m[j] === windMax) ?? idx[0];
      const b = beeld(uur.weather_code[idx[Math.floor(idx.length / 2)]]);
      return { naam, van, tot, temps, kansen, mm, windMax, windIdx, b };
    })
    .filter((d) => d !== null);

  const uren: number[] = [];
  for (let k = start; k < Math.min(start + 24, uur.time.length); k++) uren.push(k);

  const komend: number[] = [];
  for (let m = start; m < Math.min(start + 12, uur.time.length); m++) komend.push(m);
  const kansMax = Math.max(...komend.map((j) => uur.precipitation_probability[j] ?? 0));
  const mm12 = komend.reduce((a, j) => a + (uur.precipitation[j] || 0), 0);
  const wind12 = Math.max(...komend.map((j) => uur.wind_speed_10m[j]));
  const stoot12 = Math.max(...komend.map((j) => uur.wind_gusts_10m[j]));
  const tempMin12 = Math.min(...komend.map((j) => uur.temperature_2m[j]));
  const tempMax12 = Math.max(...komend.map((j) => uur.temperature_2m[j]));
  const onweer = komend.some((j) => uur.weather_code[j] >= 95);

  const op = dag.sunrise[0];
  const onder = dag.sunset[0];
  const lengteMin = Math.round((new Date(onder).getTime() - new Date(op).getTime()) / 60000);

  const punten: { icoon: string; kleur: string; tekst: string }[] = [];
  if (onweer)
    punten.push({
      icoon: '⛈',
      kleur: '#9a6a12',
      tekst:
        'Er is kans op onweer in de komende 12 uur: buitenwerk pauzeren zodra het rommelt, en niet onder hoge bomen schuilen.',
    });
  if (kansMax >= 70 || mm12 >= 5)
    punten.push({
      icoon: '☂',
      kleur: '#b85c38',
      tekst: `Grote kans op regen (${rond(kansMax)}%, circa ${eenDec(mm12)} mm): nat buitenwerk, paden en gras kunnen glad zijn; schilder- en voegwerk liever uitstellen.`,
    });
  else if (kansMax >= 40)
    punten.push({
      icoon: '☂',
      kleur: '#b85c38',
      tekst: `Kans op een bui (${rond(kansMax)}%): regenjas bij de hand houden, droog werk kan tussendoor.`,
    });
  else if (kansMax >= 15)
    punten.push({
      icoon: '☂',
      kleur: '#b85c38',
      tekst: `Kleine kans op een bui (${rond(kansMax)}%): overwegend droog om buiten te werken.`,
    });
  else
    punten.push({
      icoon: '☀',
      kleur: '#c9a227',
      tekst: `Droog in de komende 12 uur (neerslagkans hooguit ${rond(kansMax)}%): goed weer voor buitenwerk.`,
    });
  const bWind = beaufort(wind12) ?? 0;
  const bStoot = beaufort(stoot12) ?? 0;
  if (bStoot >= 8)
    punten.push({
      icoon: '≋',
      kleur: '#b85c38',
      tekst: `Zware windstoten (${windTerm(stoot12, nu.wind_direction_10m)}): geen ladders of steigers, losse spullen vastzetten en oppassen voor vallende takken.`,
    });
  else if (bWind >= 6)
    punten.push({
      icoon: '≋',
      kleur: '#b85c38',
      tekst: `Stevige wind (${windTermVol(wind12, nu.wind_direction_10m)}): voorzichtig met ladders, zeilen en licht materiaal.`,
    });
  else if (bWind >= 4)
    punten.push({
      icoon: '≋',
      kleur: '#5b84a8',
      tekst: `Merkbare wind (${windTermVol(wind12, nu.wind_direction_10m)}): prima werkweer, alleen licht materiaal kan wegwaaien.`,
    });
  else
    punten.push({
      icoon: '≋',
      kleur: '#5b84a8',
      tekst: `Rustige wind (${windTermVol(wind12, nu.wind_direction_10m)}): geen belemmering voor buitenwerk.`,
    });
  if (tempMin12 <= 0)
    punten.push({
      icoon: '❄',
      kleur: '#5b84a8',
      tekst: `Vorst in de komende uren (tot ${rond(tempMin12)}°C): oppassen voor gladheid op paden en bruggetjes, en kwetsbare planten afdekken.`,
    });
  else if (tempMin12 <= 3)
    punten.push({
      icoon: '❄',
      kleur: '#5b84a8',
      tekst: `Koud (tot ${rond(tempMin12)}°C): warme kleding en handschoenen aan, kans op gladde plekken in de schaduw.`,
    });
  if (tempMax12 >= 28)
    punten.push({
      icoon: '☀',
      kleur: '#c9a227',
      tekst: `Warm (tot ${rond(tempMax12)}°C): werk in de schaduw, genoeg drinken en jonge aanplant water geven.`,
    });
  punten.push({
    icoon: '☀',
    kleur: '#c9a227',
    tekst: `Daglicht vandaag van ${tijd(op)} tot ${tijd(onder)} uur; plan buitenwerk binnen die uren.`,
  });

  const kop: React.CSSProperties = {
    fontFamily: "Georgia, 'Times New Roman', serif",
    fontSize: 'clamp(1.7rem, 4vw, 2.3rem)',
    fontWeight: 600,
    lineHeight: 1.15,
    color: 'var(--green-dark, #14351d)',
    margin: '1.6rem 0 0.9rem',
  };
  const kaart: React.CSSProperties = {
    background: '#fff',
    border: '1px solid var(--border, #ddd5c2)',
    borderRadius: 20,
    padding: '1.1rem 1.25rem',
    boxShadow: '0 1px 3px rgba(34, 48, 31, 0.06)',
  };
  const adviesKaart: React.CSSProperties = {
    ...kaart,
    background: '#f2f5ec',
    display: 'flex',
    gap: '1rem',
    alignItems: 'flex-start',
    fontSize: '1.05rem',
    lineHeight: 1.5,
  };
  const tweeKolom: React.CSSProperties = {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))',
    gap: '0.9rem',
  };
  const label: React.CSSProperties = {
    color: 'var(--muted, #5d6b58)',
    fontSize: '0.95rem',
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem',
  };
  const waarde: React.CSSProperties = {
    fontSize: '1.55rem',
    fontWeight: 700,
    lineHeight: 1.25,
    margin: '0.35rem 0 0.25rem',
    color: 'var(--ink, #22301f)',
  };
  const sub: React.CSSProperties = { color: 'var(--muted, #5d6b58)', lineHeight: 1.45 };

  const metingen: { icoon: string; kleur: string; naam: string; groot: string; klein: string }[] = [
    {
      icoon: '≋',
      kleur: '#5b84a8',
      naam: 'Wind nu',
      groot: windTerm(nu.wind_speed_10m, nu.wind_direction_10m).replace(/^./, (c) => c.toUpperCase()),
      klein: `${rond(nu.wind_speed_10m)} km/u · vlagen ${rond(nu.wind_gusts_10m)} km/u (${beaufort(nu.wind_gusts_10m) ?? '--'} Bft)`,
    },
    {
      icoon: '💧',
      kleur: '#5b84a8',
      naam: 'Luchtvochtigheid',
      groot: `${rond(nu.relative_humidity_2m)}%`,
      klein: nu.precipitation > 0 ? `Neerslag nu: ${eenDec(nu.precipitation)} mm` : 'Nu geen neerslag',
    },
    {
      icoon: '◔',
      kleur: '#5b84a8',
      naam: 'Luchtdruk',
      groot: `${rond(nu.pressure_msl)} hPa`,
      klein: nuBeeld[0],
    },
    {
      icoon: '🌡',
      kleur: '#5b84a8',
      naam: 'Voelt als',
      groot: `${eenDec(nu.apparent_temperature)}°`,
      klein: `Vandaag ${rond(dag.temperature_2m_min[0])}° tot ${rond(dag.temperature_2m_max[0])}°`,
    },
  ];

  return (
    <>
      {toolbar}
      {error && <p className="alert alert-error">{error}</p>}

      <h2 style={kop}>Voor buitenwerk vandaag</h2>
      <div style={{ display: 'grid', gap: '0.9rem' }}>
        {punten.map((p) => (
          <div style={adviesKaart} key={p.tekst}>
            <span aria-hidden="true" style={{ color: p.kleur, fontSize: '1.6rem', lineHeight: 1.2 }}>
              {p.icoon}
            </span>
            <span>{p.tekst}</span>
          </div>
        ))}
      </div>

      <h2 style={kop}>Nu in Rozendaal</h2>
      <div style={{ ...kaart, display: 'flex', gap: '1.25rem', alignItems: 'center', marginBottom: '0.9rem' }}>
        <div style={{ fontSize: '3.4rem', fontWeight: 700, lineHeight: 1 }}>{rond(nu.temperature_2m)}°</div>
        <div>
          <div style={{ fontSize: '1.25rem', fontWeight: 600 }}>
            {nuBeeld[1]} {nuBeeld[0]}
          </div>
          <div style={sub}>Kasteel Rosendael · stand van {tijd(nu.time)} uur</div>
        </div>
      </div>
      <div style={tweeKolom}>
        {metingen.map((m) => (
          <div style={kaart} key={m.naam}>
            <div style={label}>
              <span aria-hidden="true" style={{ color: m.kleur, fontSize: '1.25rem' }}>
                {m.icoon}
              </span>
              {m.naam}
            </div>
            <div style={waarde}>{m.groot}</div>
            <div style={sub}>{m.klein}</div>
          </div>
        ))}
      </div>

      <h2 style={kop}>Per dagdeel</h2>
      <div style={tweeKolom}>
        {dagdelen.map((d) => (
          <div style={kaart} key={d.naam}>
            <div style={{ ...label, justifyContent: 'space-between' }}>
              <span>
                {d.naam} · {d.van}–{d.tot} uur
              </span>
              <span aria-hidden="true" style={{ fontSize: '1.4rem' }}>
                {d.b[1]}
              </span>
            </div>
            <div style={waarde}>
              {rond(Math.min(...d.temps))}°–{rond(Math.max(...d.temps))}°
            </div>
            <div style={sub}>
              {d.b[0]}
              <br />
              Regen {rond(Math.max(...d.kansen))}% · {eenDec(d.mm)} mm · wind{' '}
              {windTerm(d.windMax, uur.wind_direction_10m[d.windIdx])}
            </div>
          </div>
        ))}
      </div>

      <h2 style={kop}>Komende 24 uur</h2>
      <div
        style={{
          display: 'grid',
          gridAutoFlow: 'column',
          gridAutoColumns: 'minmax(118px, 1fr)',
          gap: '0.7rem',
          overflowX: 'auto',
          paddingBottom: '0.4rem',
        }}
      >
        {uren.map((k) => {
          const ub = beeld(uur.weather_code[k]);
          return (
            <div style={{ ...kaart, padding: '0.9rem', textAlign: 'center' }} key={uur.time[k]}>
              <div style={sub}>{tijd(uur.time[k])}</div>
              <div aria-hidden="true" title={ub[0]} style={{ fontSize: '1.7rem', margin: '0.3rem 0' }}>
                {ub[1]}
              </div>
              <div style={{ fontSize: '1.3rem', fontWeight: 700 }}>{rond(uur.temperature_2m[k])}°</div>
              <div style={{ ...sub, fontSize: '0.85rem' }}>
                {rond(uur.precipitation_probability[k])}% · {eenDec(uur.precipitation[k])} mm
                <br />
                {windTerm(uur.wind_speed_10m[k], uur.wind_direction_10m[k])}
              </div>
            </div>
          );
        })}
      </div>

      <WindyKaart kop={kop} kaart={kaart} sub={sub} />

      <h2 style={kop}>Weekvoorspelling</h2>
      <div style={{ display: 'grid', gap: '0.7rem' }}>
        {dag.time.map((iso, d) => {
          const db = beeld(dag.weather_code[d]);
          return (
            <div
              style={{
                ...kaart,
                display: 'flex',
                flexWrap: 'wrap',
                gap: '0.5rem 1.5rem',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
              key={iso}
            >
              <div style={{ minWidth: 150 }}>
                <div style={{ fontWeight: 700, fontSize: '1.05rem' }}>{dagNaam(iso, d)}</div>
                <div style={sub}>
                  zon {tijd(dag.sunrise[d])}–{tijd(dag.sunset[d])}
                </div>
              </div>
              <div style={{ minWidth: 170 }}>
                {db[1]} {db[0]}
              </div>
              <div style={{ fontWeight: 700, fontSize: '1.15rem' }}>
                {rond(dag.temperature_2m_min[d])}°–{rond(dag.temperature_2m_max[d])}°
              </div>
              <div style={sub}>
                Regen {rond(dag.precipitation_probability_max[d])}% · {eenDec(dag.precipitation_sum[d])} mm
              </div>
              <div style={sub}>
                Wind {windTerm(dag.wind_speed_10m_max[d], dag.wind_direction_10m_dominant[d])}
                <br />
                stoten tot {windTerm(dag.wind_gusts_10m_max[d], dag.wind_direction_10m_dominant[d])}
              </div>
            </div>
          );
        })}
      </div>

      <h2 style={kop}>Zon vandaag</h2>
      <div style={tweeKolom}>
        <div style={kaart}>
          <div style={label}>🌅 Zonsopkomst</div>
          <div style={waarde}>{tijd(op)} uur</div>
        </div>
        <div style={kaart}>
          <div style={label}>🌇 Zonsondergang</div>
          <div style={waarde}>{tijd(onder)} uur</div>
          <div style={sub}>
            Daglengte {Math.floor(lengteMin / 60)} uur {lengteMin % 60} min
          </div>
        </div>
      </div>

      <p className="muted weather-bron" style={{ marginTop: '1.4rem' }}>
        Bron:{' '}
        <a href="https://open-meteo.com/" rel="noopener" target="_blank">
          Open-Meteo
        </a>{' '}
        (voorspelling voor Rozendaal, circa 52,01° NB, 5,96° OL) en Windy.com voor de kaart
        hierboven. Wind in de voorspelling staat als
        term met windkracht in Beaufort en richting; de actuele meting toont ook km/u. Dit is een
        voorspelling, geen meting op het landgoed zelf.
      </p>
    </>
  );
}
