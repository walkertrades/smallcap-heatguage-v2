// Overview — the primary dashboard page. Answers, top to bottom:
//  1) How hot is the tape?  (hero: heat score + state + drivers)
//  2) Why?                  (KPI cards + drivers + AI rec)
//  3) Which stocks?         (Top Movers)
//  4) Historical context    (calendars, distributions, trend, period compare, charts)
const { useState: useState_Ov, useMemo: useMemo_Ov } = React;

// ── Small building blocks ──────────────────────────────────────────
function Sparkline({ data, color, w = 116, h = 34 }) {
  if (!data || data.length < 2) return <div className="spark-empty" />;
  const min = Math.min(...data), max = Math.max(...data);
  const span = max - min || 1;
  const x = (i) => (i / (data.length - 1)) * w;
  const y = (v) => h - 3 - ((v - min) / span) * (h - 6);
  const pts = data.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const areaPts = `0,${h} ${pts} ${w},${h}`;
  const id = "sg" + Math.round(x(1) * 100) + color.length;
  return (
    <svg className="spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.35" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={areaPts} fill={`url(#${id})`} />
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.5" />
    </svg>
  );
}

// Confidence bar — continuous gradient fill from cold blue → hot orange.
function ConfBar({ pct }) {
  const p = clampN(pct, 0, 100);
  return (
    <div className="confbar">
      <div className="confbar-mask" style={{ width: `${100 - p}%` }} />
    </div>
  );
}
const clampN = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ── Hero: heat score / state / drivers ─────────────────────────────
function HeatScoreCard({ today }) {
  const score = today ? Math.round(today.score) : null;
  const state = today ? today.state : "EMPTY";
  const stateColor = state === "HOT" ? "var(--hot)" : state === "COLD" ? "var(--cold)" : "var(--neutral)";
  return (
    <div className="card hero-card heat-card">
      <div className="card-label">MARKET HEAT SCORE</div>
      <div className="heat-row">
        <div className="heat-num-block">
          <div className="heat-num" style={{ color: stateColor }}>{score == null ? "—" : score}</div>
          <div className="heat-state" style={{ color: stateColor }}>{state === "EMPTY" ? "NO DATA" : state}</div>
          <div className="heat-scale">0 – 100 SCALE</div>
        </div>
        <div className="heat-gauge"><window.Gauge score={score} state={state} /></div>
      </div>
    </div>
  );
}

// ── Hero: Heat + Direction + market state + playbook, one card ─────
// Heat is the level (today ranked against the trailing year). Direction is
// which way it is leaning. Cooling steps the playbook down one level; Heating
// and the green light are display only. All numbers come from heat2.js.
const HD_COLOR = { cooling: "var(--cold)", heating: "oklch(0.74 0.19 48)", green: "var(--neutral)", steady: "var(--text-dim)" };
const hdNum = (v, d = 1) => (v == null || Number.isNaN(v) ? "—" : Number(v).toFixed(d));
const hdPct = (v) => (v == null || Number.isNaN(v) ? "—" : `${Math.round(v * 100)}%`);

function HdRow({ on, color, label, value }) {
  return (
    <div className="hd-row">
      <span className={`hd-dot ${on ? "on" : ""}`} style={on ? { background: color } : null} />
      <span className="hd-row-label">{label}</span>
      <span className="hd-row-val">{value}</span>
    </div>
  );
}
function HdStat({ label, value }) {
  return (
    <div className="hd-row hd-stat">
      <span className="hd-row-label">{label}</span>
      <span className="hd-row-val">{value}</span>
    </div>
  );
}

function hdDirectionCopy(hd) {
  const t = hd.tells;
  if (hd.cooling) {
    const drop = t.prior5 ? Math.round((1 - t.last5 / t.prior5) * 100) : null;
    return { label: "COOLING", key: "cooling", arrow: "down",
      sub: drop != null ? `${drop}% fewer names than the prior 5 days` : "Fewer names running each day",
      note: "PLAYBOOK STEPPED DOWN ONE LEVEL" };
  }
  if (hd.heating) {
    return { label: "HEATING", key: "heating", arrow: "up", sub: "Be ready", note: "DISPLAY ONLY · PLAYBOOK UNCHANGED" };
  }
  return { label: "STEADY", key: "steady", arrow: "flat", sub: "No signal", note: hd.greenLight ? "GREEN LIGHT IS ON" : "NO COOLING OR HEATING SIGNAL" };
}
const HD_ARROWS = {
  down: "M10 14 L34 38 M34 20 L34 38 L16 38",
  up: "M10 34 L34 10 M16 10 L34 10 L34 28",
  flat: "M8 24 L40 24 M30 14 L40 24 L30 34",
};

function HeatDirectionCard({ today }) {
  const score = today ? Math.round(today.score) : null;
  const state = today ? today.state : "EMPTY";
  const hd = today ? today.hd : null;
  const stateColor = state === "HOT" ? "var(--hot)" : state === "COLD" ? "var(--cold)" : "var(--neutral)";
  // Cooling steps the playbook down one level. Nothing steps it up.
  const pbState = hd ? window.playbookStateFor(hd.zone, hd.cooling) : state;
  const rules = window.RULES[pbState] || window.RULES.NEUTRAL;
  const pbColor = pbState === "HOT" ? "var(--hot)" : pbState === "COLD" ? "var(--cold)" : "var(--neutral)";
  const dir = hd ? hdDirectionCopy(hd) : null;
  const dirColor = dir ? HD_COLOR[dir.key] : "var(--text-dim)";
  const t = hd ? hd.tells : null;
  const inp = hd ? hd.inputs : null;
  const gappersHolding = t ? !Number.isNaN(t.gapRed5) && t.gapRed5 < window.HEAT2.GAP_RED_MAX : false;
  let rec = window.marketRec(pbState);
  if (hd && hd.cooling) rec = `Cooling: fewer names are running each day, so the playbook is one level down. ${rec}`;
  else if (hd && hd.heating) rec = `${rec} Be ready: gappers are holding and the count has turned up.`;
  else if (hd && hd.greenLight) rec = `${rec} Green light: gappers are holding.`;

  return (
    <div className="card hero-card hd-card">
      <div className="hd-top">
        <div className="hd-col">
          <div className="card-label">MARKET HEAT</div>
          <div className="heat-row">
            <div className="heat-num-block">
              <div className="heat-num" style={{ color: stateColor }}>{score == null ? "—" : score}</div>
              <div className="heat-state" style={{ color: stateColor }}>{state === "EMPTY" ? "NO DATA" : state}</div>
              <div className="heat-scale">{hd ? "VS TRAILING YEAR" : "0 – 100 SCALE · LEGACY SCORE"}</div>
            </div>
            <div className="heat-gauge"><window.Gauge score={score} state={state} /></div>
          </div>
          {inp && (
            <div className="hd-inputs">
              <div><span>Names over 100%</span><b>{inp.names100}</b></div>
              <div><span>Gappers over 50%</span><b>{inp.gappers50}</b></div>
              <div><span>Average HOD, counted names</span><b>{Math.round(inp.avgHod)}%</b></div>
              <div><span>Closed up 50%+</span><b>{inp.closedUp50}</b></div>
            </div>
          )}
          {inp && inp.cut > 0 && (
            <div className="hd-foot">{inp.cut} of the top {inp.counted + inp.cut} not counted (under $20M traded)</div>
          )}
        </div>

        <div className="hd-col">
          <div className="card-label">DIRECTION</div>
          {hd ? (
            <>
              <div className="hd-dir-head">
                <svg className="hd-arrow" viewBox="0 0 48 48" aria-hidden="true">
                  <path d={HD_ARROWS[dir.arrow]} fill="none" stroke={dirColor} strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <div>
                  <div className="hd-dir-label" style={{ color: dirColor }}>{dir.label}</div>
                  <div className="hd-dir-sub">{dir.sub}</div>
                  <div className="hd-dir-note">{dir.note}</div>
                </div>
              </div>
              <div className="hd-rows">
                <div className="hd-group">COOLING SIGNAL</div>
                <HdRow on={hd.cooling} color={HD_COLOR.cooling}
                  label="Names over 100% per day, last 5 vs prior 5 (trips 20% lower)"
                  value={`${hdNum(t.last5)} vs ${hdNum(t.prior5)}`} />
                <div className="hd-group">HEATING SIGNAL · BOTH NEEDED</div>
                <HdRow on={gappersHolding} color={HD_COLOR.heating}
                  label="Gappers closing red, 5-day (needs under 60%)" value={hdPct(t.gapRed5)} />
                <HdRow on={t.last2 > t.last5} color={HD_COLOR.heating}
                  label="Names over 100%, last 2 days vs 5-day average"
                  value={`${hdNum(t.last2)} vs ${hdNum(t.last5)}`} />
                <div className="hd-group">GREEN LIGHT · ONLY WHEN HOT</div>
                <HdRow on={hd.greenLight} color={HD_COLOR.green}
                  label="Heat is hot and gappers are holding" value={hd.greenLight ? "On" : "Off"} />
                <div className="hd-group">STATS · NOT SCORED</div>
                <HdStat label="Move kept by 100%+ names, 5-day" value={hdPct(t.kept5)} />
                <HdStat label="Top-3 runner size vs prior 2 weeks" value={hdPct(t.leadRatio)} />
              </div>
            </>
          ) : (
            <div className="hd-dir-none">
              Direction is not available for this day. It needs the day's runner list and 60 trading days of history after {window.HEAT2.HISTORY_START}.
            </div>
          )}
        </div>
      </div>

      <div className="hd-bottom">
        <div className="hd-col">
          <div className="card-label">MARKET STATE</div>
          <div className="hd-state-big">
            <span style={{ color: stateColor }}>{state === "EMPTY" ? "NO DATA" : state}</span>
            {dir && <><span className="hd-sep"> · </span><span style={{ color: dirColor }}>{dir.label}</span></>}
          </div>
          <p className="state-panel-rec">{rec}</p>
        </div>
        <div className="hd-col">
          <div className="card-label">TODAY'S PLAYBOOK · {rules.label}</div>
          <ul className="playbook hd-playbook">
            {rules.bullets.slice(0, 4).map((b, i) => (
              <li key={i}><span className="playbook-dot" style={{ background: pbColor }} />{b}</li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

function MarketStateCard({ state, rules }) {
  const stateColor = state === "HOT" ? "var(--hot)" : state === "COLD" ? "var(--cold)" : "var(--neutral)";
  const icon = state === "HOT" ? "🔥" : state === "COLD" ? "❄" : "⚡";
  const rec = window.marketRec(state);
  return (
    <div className="card hero-card state-panel">
      <div className="state-panel-top">
        <div>
          <div className="card-label">MARKET STATE</div>
          <div className="state-panel-big" style={{ color: stateColor }}>{state === "EMPTY" ? "NO DATA" : state}</div>
        </div>
        <div className="state-panel-icon" style={{ color: stateColor }}>{icon}</div>
      </div>
      <p className="state-panel-rec">{rec}</p>
      {rules && (
        <>
          <div className="card-sublabel">TODAY'S PLAYBOOK</div>
          <ul className="playbook">
            {rules.bullets.slice(0, 4).map((b, i) => (
              <li key={i}><span className="playbook-dot" style={{ background: stateColor }} />{b}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

// Heat-score bar whose filled portion is coloured by where it lands on a
// cold-blue → green → hot-orange gradient (mask reveals the gradient).
function ScoreBar({ label, score }) {
  const p = clampN(score, 0, 100);
  return (
    <div className="scorebar-row">
      <span className="scorebar-lbl">{label}</span>
      <div className="scorebar"><div className="scorebar-mask" style={{ width: `${100 - p}%` }} /></div>
      <span className="scorebar-val">{Math.round(score)}</span>
    </div>
  );
}

const THEME_BAR_MAX = 50; // bars fill proportionally out of 50 runners
const THEME_ROWS = [
  { key: "country",    label: "COUNTRY",     color: "oklch(0.68 0.13 250)" },
  { key: "floatTier",  label: "FLOAT TIER",  color: "oklch(0.70 0.15 40)" },
  { key: "priceRange", label: "PRICE RANGE", color: "oklch(0.72 0.14 150)" },
  { key: "sector",     label: "SECTOR",      color: "oklch(0.68 0.13 300)" },
  { key: "catalyst",   label: "CATALYST",    color: "oklch(0.78 0.15 92)" },
];

function WhatsDrivingCard({ series, entries, anchorDate, predicate }) {
  const avg5 = useMemo_Ov(() => window.avgScoreWindow(series, anchorDate, 5), [series, anchorDate]);
  const avg15 = useMemo_Ov(() => window.avgScoreWindow(series, anchorDate, 15), [series, anchorDate]);
  const themes = useMemo_Ov(() => window.dominantThemes(entries, anchorDate, 5, predicate), [entries, anchorDate, predicate]);

  return (
    <div className="card hero-card driving-card">
      <div className="card-label">WHAT'S DRIVING TODAY</div>

      <div className="scorebars">
        <ScoreBar label="5D AVG" score={avg5} />
        <ScoreBar label="15D AVG" score={avg15} />
      </div>

      <div className="card-sublabel">LAST 5 DAYS · DOMINANT</div>
      <div className="themes">
        {THEME_ROWS.map((t) => {
          const v = themes[t.key];
          const pct = v ? clampN((v.count / THEME_BAR_MAX) * 100, 0, 100) : 0;
          return (
            <div className="theme-row" key={t.key} title={t.label}>
              <span className="theme-lbl">{t.label}</span>
              <span className="theme-name">{v ? v.value : "—"}</span>
              <div className="theme-track">
                <div className="theme-fill" style={{ width: `${pct}%`, background: t.color }} />
              </div>
              <span className="theme-count" style={{ color: t.color }}>{v ? v.count : "—"}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── AI trend card: Tape / Supply / Watch ───────────────────────────
// TAPE is built here from the day's own numbers (no AI call, cannot drift).
// SUPPLY and WATCH come from ai-trend.json, written nightly from FirstPrint.
function hdMoney(v) {
  if (v == null || Number.isNaN(v)) return "—";
  return v >= 1e9 ? `$${(v / 1e9).toFixed(1)}B` : `$${Math.round(v / 1e6)}M`;
}
function hdTapeLine(entry, hd) {
  const inp = hd.inputs;
  const parts = [];
  let first = `${inp.names100} of ${inp.counted} counted names ran over 100%`;
  if (inp.names100Prev != null) {
    first += inp.names100 > inp.names100Prev ? `, up from ${inp.names100Prev} the day before`
      : inp.names100 < inp.names100Prev ? `, down from ${inp.names100Prev} the day before`
      : ", same as the day before";
  }
  parts.push(first + ".");
  parts.push(`${inp.aboveVwap} closed above VWAP.`);
  const floor = window.HEAT2.DV_FLOOR;
  const tags = {};
  for (const r of (entry.runners || [])) {
    if (window.heat2DollarVol(r) < floor || !r.tag) continue;
    tags[r.tag] = (tags[r.tag] || 0) + 1;
  }
  const top = Object.entries(tags).sort((x, y) => y[1] - x[1])[0];
  if (top && top[1] >= 3) {
    parts.push(top[0] === "NO-NEWS" ? `${top[1]} ran on no news.` : `${top[1]} carry the ${String(top[0]).toLowerCase()} tag.`);
  }
  let dv = `Dollar volume ${hdMoney(inp.dollarVol)}`;
  if (inp.dollarVolPrior5 && !Number.isNaN(inp.dollarVolPrior5)) {
    const d = Math.round((inp.dollarVol / inp.dollarVolPrior5 - 1) * 100);
    dv += d === 0 ? ", in line with the 5-day average" : `, ${Math.abs(d)}% ${d > 0 ? "above" : "below"} the 5-day average`;
  }
  parts.push(dv + ".");
  return parts.join(" ");
}

function AiTrendCard({ today, entry, trend }) {
  const hd = today ? today.hd : null;
  return (
    <div className="card ait-card">
      <div className="card-label">AI TREND</div>
      {hd && entry ? (
        <div className="ait-rows">
          <div className="ait-row"><span className="ait-k">TAPE</span><span>{hdTapeLine(entry, hd)}</span></div>
          {trend && trend.supply && <div className="ait-row"><span className="ait-k">SUPPLY</span><span>{trend.supply}</span></div>}
          {trend && trend.watch && <div className="ait-row"><span className="ait-k">WATCH</span><span>{trend.watch}</span></div>}
          {!(trend && (trend.supply || trend.watch)) && (
            <div className="ait-none">Supply and Watch are written nightly from FirstPrint filings data. None on file for this day.</div>
          )}
          {trend && trend.source && (
            <div className="ait-src">{trend.source}{trend.asOf ? ` · as of ${trend.asOf}` : ""} · a reading of SEC filings that can be wrong</div>
          )}
        </div>
      ) : (
        <div className="ait-none">Not available for this day.</div>
      )}
    </div>
  );
}

// ── 5-day rolling strip (replaces the KPI cards) ───────────────────
function RollingStrip({ series, activeDate, onSelectDay }) {
  const last5 = series.slice(-5);
  const avg5 = last5.length ? last5.reduce((s, d) => s + (d.score || 0), 0) / last5.length : 0;
  const fmtDay = (iso) => {
    const d = new Date(iso + "T00:00:00");
    return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }).toUpperCase();
  };
  const active = activeDate && last5.some((d) => d.date === activeDate)
    ? activeDate
    : (last5.length ? last5[last5.length - 1].date : null);

  return (
    <div className="rollstrip">
      {last5.map((d) => {
        const st = String(d.state || "").toLowerCase();
        const delta = (d.score || 0) - avg5;
        const isOn = d.date === active;
        return (
          <button key={d.date} className={`card roll-card roll-${st} ${isOn ? "active" : ""}`}
            onClick={() => onSelectDay && onSelectDay(d.date)} title={`Load ${d.date}`}>
            <div className="roll-date">{fmtDay(d.date)}</div>
            <div className="roll-score">{Math.round(d.score)}</div>
            <div className={`roll-delta ${delta >= 0 ? "up" : "down"}`}>
              {delta >= 0 ? "+" : ""}{Math.round(delta)} vs 5D avg
            </div>
            <div className={`roll-state roll-text-${st}`}>{d.state}</div>
            {d.hd && (
              <div className="roll-dir">
                {d.hd.cooling && <span className="hd-text-cooling">↘ Cooling</span>}
                {d.hd.heating && <span className="hd-text-heating">↗ Heating</span>}
                {d.hd.greenLight && <span className="hd-text-green">● Green light</span>}
                {!d.hd.cooling && !d.hd.heating && !d.hd.greenLight && <span className="hd-text-steady">→ Steady</span>}
              </div>
            )}
            <div className="roll-stats">
              <span>HOD <b>+{Math.round(d.avgHod)}%</b></span>
              <span>FADE <b>{Math.round(d.avgFade)}%</b></span>
            </div>
          </button>
        );
      })}
    </div>
  );
}

// ── Top Movers ─────────────────────────────────────────────────────
function CatalystBadge({ tag }) {
  if (!tag) return null;
  const color = window.catalystColor(tag);
  return <span className="cat-badge" style={{ "--cat": color }}>{String(tag).toUpperCase()}</span>;
}
// The desk's averaged grade, with a superscript count and a per-grader hover.
// window.GrGradeBadge (grades.jsx) does its own lookup and subscribes itself.

const MOVER_RANGES = [
  { key: "today", label: "TODAY" },
  { key: "d5", label: "LAST 5D" },
  { key: "d30", label: "30D" },
  // 90D exists so clicking a bar on the HOD chart's 90D view can pull Top Movers
  // onto the exact same window of days.
  { key: "d90", label: "90D" },
  { key: "ytd", label: "YTD" },
  { key: "lastyear", label: "LAST YEAR" },
  { key: "twoyears", label: "TWO YEARS AGO" },
  { key: "custom", label: "CUSTOM" },
];
// Every column is sortable. `get` returns the raw value used for comparison.
function fmtShortDate(iso) {
  if (!iso) return "—";
  const [y, m, d] = String(iso).split("-");
  return `${m}/${d}/${String(y).slice(2)}`;
}
const MOVER_COLS = [
  { key: "date",    label: "DATE",      text: true,  get: (r) => r._date || "" },
  { key: "sym",     label: "TICKER",    text: true,  get: (r) => r.sym || "" },
  { key: "floatM",  label: "FLOAT",     num: true,   get: (r) => (r.floatM != null ? r.floatM : -1) },
  { key: "tag",     label: "CATALYSTS", text: true,  get: (r) => r.tag || "" },
  { key: "gapPct",  label: "PM GAP %",  num: true,   get: (r) => (r.gapPct != null ? r.gapPct : -1e9) },
  { key: "hod",     label: "HOD %",     num: true,   get: (r) => hodDisp(r) },
  { key: "fade",    label: "FADE %",    num: true,   get: (r) => (r.fade != null ? r.fade : 1e9) },
  { key: "vol",     label: "VOLUME",    num: true,   get: (r) => window.parseShareVol(r.volRaw) || 0 },
  { key: "country", label: "COUNTRY",   text: true,  get: (r) => r.country || "" },
  { key: "sector",  label: "SECTOR",    text: true,  get: (r) => r.sectorNorm || "" },
  { key: "grade",   label: "GRADE",     num: true,   get: (r) => window.gradeRank(window.getGrade(r._date, r.sym)) },
];
// rank column + every data column + the Playbook cell + the chevron
const MV_COLSPAN = MOVER_COLS.length + 3;

function TopMovers({ entries, selectedDate, filterPredicate, filterActive, hodWindow, onClearHodWindow,
                    range: rangeProp, onRangeChange }) {
  // Controlled when the Overview passes a range (so the HOD chart can drive it),
  // self-managed on the standalone Top Movers page.
  const [ownRange, setOwnRange] = useState_Ov("today");
  const range = rangeProp != null ? rangeProp : ownRange;
  const setRange = (v) => { if (onRangeChange) onRangeChange(v); else setOwnRange(v); };
  const [from, setFrom] = useState_Ov("");
  const [to, setTo] = useState_Ov("");
  const [sort, setSort] = useState_Ov({ key: "hod", dir: -1 }); // default HOD % desc
  // Sorting by grade happens BEFORE pagination, so the whole in-range set needs
  // its grades resolved. This version changes on any grade write — anyone's —
  // and re-runs the sort below.
  const gradeTick = window.grUseVersion ? window.grUseVersion() : 0;
  const [page, setPage] = useState_Ov(1);
  const [expanded, setExpanded] = useState_Ov(null);

  const rows = useMemo_Ov(() => {
    let list = window.moversForRange(
      entries, range, { day: selectedDate, from, to },
      filterActive && filterPredicate ? filterPredicate : null
    );
    // A bar clicked in the HOD Time Distribution narrows the list to runners
    // whose high printed inside that 15-minute window — applied on top of
    // whichever date range is selected above.
    if (hodWindow) {
      list = list.filter((r) => {
        const m = window.minutesFromExact(r.hodTimeExact);
        return m != null && m >= hodWindow.start && m < hodWindow.end;
      });
    }
    const col = MOVER_COLS.find((c) => c.key === sort.key) || MOVER_COLS[4];
    const sorted = [...list].sort((a, b) => {
      const av = col.get(a), bv = col.get(b);
      if (col.text) return String(av).localeCompare(String(bv)) * sort.dir;
      return (av - bv) * sort.dir;
    });
    return sorted;
  }, [entries, range, selectedDate, from, to, filterPredicate, filterActive, hodWindow, sort, gradeTick]);

  const clickSort = (col) => {
    setSort((s) => s.key === col.key
      ? { key: col.key, dir: -s.dir }
      : { key: col.key, dir: col.text ? 1 : -1 });
  };
  const arrow = (col) => (sort.key === col.key ? (sort.dir === -1 ? " ▾" : " ▴") : "");

  // The expanded detail lives inside a table that can scroll horizontally, so it
  // would otherwise lay out at the table's full width and spill past the card.
  // Measure the visible scroll-container width and pin the panel to it.
  const wrapRef = React.useRef(null);
  const [wrapW, setWrapW] = useState_Ov(0);
  React.useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => setWrapW(el.clientWidth);
    measure();
    let ro = null;
    if (typeof ResizeObserver !== "undefined") { ro = new ResizeObserver(measure); ro.observe(el); }
    window.addEventListener("resize", measure);
    return () => { if (ro) ro.disconnect(); window.removeEventListener("resize", measure); };
  }, []);

  // ── pagination: 12 rows per page ──
  const PER_PAGE = 12;
  const pageCount = Math.max(1, Math.ceil(rows.length / PER_PAGE));
  const safePage = Math.min(page, pageCount);
  const shown = rows.slice((safePage - 1) * PER_PAGE, safePage * PER_PAGE);
  // snap back to page 1 whenever the underlying set changes
  React.useEffect(() => { setPage(1); }, [range, from, to, selectedDate, filterActive, hodWindow, sort.key, sort.dir]);

  // NOTE: "warn" is already a styled component class in styles.css (red box) —
  // use a unique name so the fade cell only tints the text.
  const fadeCls = (f) => (f == null ? "" : f < 20 ? "pos" : f <= 40 ? "fadewarn" : "neg");
  const rangeLabel = (MOVER_RANGES.find((r) => r.key === range) || {}).label;

  return (
    <div className="card movers-card">
      <div className="movers-head">
        <span className="card-title">TOP MOVERS</span>
        <div className="mover-tabs">
          {MOVER_RANGES.map((r) => (
            <button key={r.key} className={`mover-tab ${range === r.key ? "active" : ""}`}
              onClick={() => { setRange(r.key); setPage(1); }}>{r.label}</button>
          ))}
        </div>
      </div>

      {range === "custom" && (
        <div className="mover-custom">
          <label>From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label>To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
          {(!from || !to) && <span className="muted">pick both dates</span>}
        </div>
      )}

      {hodWindow && (
        <div className="mv-filterbar">
          <span className="mv-filterlbl">HOD TIME</span>
          <button className="mv-filterchip" onClick={onClearHodWindow} title="Clear the HOD time filter">
            {window.fmtClockMin(hodWindow.start)}–{window.fmtClockMin(hodWindow.end)}
            <span className="mv-filterchip-x">×</span>
          </button>
          <span className="mv-filternote">high of day printed in this 15-minute window</span>
        </div>
      )}

      <div className="movers-table-wrap" ref={wrapRef}>
        <table className="movers-table">
          <thead>
            <tr>
              <th>#</th>
              {MOVER_COLS.map((c) => (
                <th key={c.key} className={`sortable ${c.num ? "num" : ""} ${sort.key === c.key ? "sorted" : ""}`}
                  onClick={() => clickSort(c)}>{c.label}{arrow(c)}</th>
              ))}
              <th className="mv-pbhead">PLAYBOOK</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <tr><td colSpan={MV_COLSPAN} className="movers-empty">
                No runners in this range
                {filterActive ? " matching the active filters" : ""}
                {hodWindow ? " with their HOD in that time window" : ""}.
              </td></tr>
            )}
            {shown.map((r, i) => {
              // a ticker can now appear on several dates, so key on both
              const rowKey = `${r._date}::${r.sym}`;
              const isOpen = expanded === rowKey;
              const gapCls = r.gapPct > 0 ? "pos" : r.gapPct < 0 ? "neg" : "";
              return (
                <React.Fragment key={rowKey}>
                  <tr className={`mover-row ${isOpen ? "open" : ""}`} onClick={() => setExpanded(isOpen ? null : rowKey)}>
                    <td className="mv-rank">{(safePage - 1) * PER_PAGE + i + 1}</td>
                    <td className="mv-date">{fmtShortDate(r._date)}</td>
                    <td className="mv-tick">
                      <span className="mv-sym"><window.CountryFlag code={r.country} />{r.sym}</span>
                      <span className="mv-name">{r.name || ""}</span>
                    </td>
                    <td className="num">{r.floatM != null ? `${r.floatM}M` : "—"}</td>
                    <td><div className="mv-cats">
                      <CatalystBadge tag={r.tag} />
                      {r.ssr && <span className="cat-badge cat-ssr">SSR</span>}
                    </div></td>
                    <td className={`num ${gapCls}`}>{r.gapPct != null ? `${r.gapPct > 0 ? "+" : ""}${r.gapPct}%` : "—"}</td>
                    <td className="num pos">+{hodDisp(r)}%</td>
                    <td className={`num ${fadeCls(r.fade)}`}>{r.fade != null ? `${r.fade}%` : "—"}</td>
                    <td className="num">{r.volRaw || "—"}</td>
                    <td>
                      {r.country ? <window.CountryFlag code={r.country} showCode /> : "—"}
                      {r._manual && r._manual.country && (
                        <span className="rt-chip-man" title="Country set manually">✎</span>
                      )}
                    </td>
                    <td className="mv-sector">{r.sectorNorm || "—"}</td>
                    <td className="num"><window.GrGradeBadge date={r._date} sym={r.sym} showEmpty /></td>
                    <td className="mv-pb" onClick={(e) => e.stopPropagation()}>
                      <window.AddToPlaybook r={r} compact />
                    </td>
                    <td className="mv-chev"><span className={`mv-chev-ic ${isOpen ? "open" : ""}`}>›</span></td>
                  </tr>
                  {isOpen && (
                    <tr className="mover-detail-row">
                      <td colSpan={MV_COLSPAN}>
                        {/* small inset: the panel sits inside the table, so matching
                            the container exactly nudges the table past it */}
                        <div className="mover-detail-inner" style={wrapW ? { width: Math.max(0, wrapW - 8) + "px" } : null}>
                          {/* No onGradeChange needed: the grade store bumps
                              grUseVersion, which re-runs the sort memo above. */}
                          <window.RunnerTile r={r} />
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="movers-foot">
        <span>{rows.length} movers · {rangeLabel} · every occurrence listed</span>
        <div className="pager">
          <button className="pager-btn" disabled={safePage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>‹ Previous</button>
          <span className="pager-pos">Page {safePage} of {pageCount}</span>
          <button className="pager-btn" disabled={safePage >= pageCount} onClick={() => setPage((p) => Math.min(pageCount, p + 1))}>Next ›</button>
        </div>
        <span className="muted">Sorted by {(MOVER_COLS.find((c) => c.key === sort.key) || {}).label} {sort.dir === -1 ? "▾" : "▴"}</span>
      </div>
    </div>
  );
}
function hodDisp(r) { return r.hodExact != null ? Math.round(r.hodExact) : (r.hod || 0); }

// ── Historical context ─────────────────────────────────────────────
function stateColorVar(s) { return s === "HOT" ? "var(--hot)" : s === "COLD" ? "var(--cold)" : s === "NEUTRAL" ? "var(--neutral)" : "var(--card-border)"; }

// True month calendar — Sun–Sat grid, month navigation, click a day to open it
// on the Calendar tab.
const WEEKDAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
function HeatCalendar({ series }) {
  const [picked, setPicked] = useState_Ov(null); // day detail shown inline — no navigation
  const latest = series.length ? series[series.length - 1].date : null;
  const initial = useMemo_Ov(() => {
    if (!latest) { const d = new Date(); return { year: d.getFullYear(), month: d.getMonth() }; }
    const [y, m] = latest.split("-").map(Number);
    return { year: y, month: m - 1 };
  }, [latest]);
  const [cursor, setCursor] = useState_Ov(initial);
  // Follow the data if it loads after first paint.
  const [seeded, setSeeded] = useState_Ov(false);
  if (!seeded && latest) { setSeeded(true); setCursor(initial); }

  const weeks = useMemo_Ov(() => window.buildMonthGrid(cursor.year, cursor.month, series), [cursor, series]);
  const step = (delta) => {
    let m = cursor.month + delta, y = cursor.year;
    if (m < 0) { m = 11; y -= 1; }
    if (m > 11) { m = 0; y += 1; }
    setCursor({ year: y, month: m });
  };

  return (
    <div className="hist-box">
      <div className="calx-nav">
        <button className="calx-navbtn" onClick={() => step(-1)} aria-label="Previous month">‹</button>
        <span className="calx-title">{window.MONTH_LABELS[cursor.month]} {cursor.year}</span>
        <button className="calx-navbtn" onClick={() => step(1)} aria-label="Next month">›</button>
      </div>
      <div className="calx">
        <div className="calx-head">
          {WEEKDAYS.map((d) => <span key={d}>{d}</span>)}
        </div>
        {weeks.map((week, wi) => (
          <div className="calx-week" key={wi}>
            {week.map((c, ci) => {
              if (!c) return <div key={`e${ci}`} className="calx-cell calx-blank" />;
              const st = c.data ? String(c.data.state || "").toLowerCase() : "none";
              const clickable = !!c.data;
              const isPicked = picked && picked.iso === c.iso;
              return (
                <div key={c.iso}
                  className={`calx-cell calx-${c.weekend ? "weekend" : st} ${clickable ? "clickable" : ""} ${isPicked ? "picked" : ""}`}
                  onClick={() => clickable && setPicked(isPicked ? null : { iso: c.iso, d: c.data })}
                  role={clickable ? "button" : undefined}
                  title={c.data ? `${c.iso} · ${c.data.state} · score ${Math.round(c.data.score)}` : c.iso}>
                  <span className="calx-day">{c.day}</span>
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {picked && <CalDayDetail iso={picked.iso} d={picked.d} onClose={() => setPicked(null)} />}
      <div className="cal-legend">
        <span><i className="calx-swatch calx-hot" /> HOT</span>
        <span><i className="calx-swatch calx-neutral" /> NEUTRAL</span>
        <span><i className="calx-swatch calx-cold" /> COLD</span>
        <span><i className="calx-swatch calx-none" /> No data</span>
      </div>
    </div>
  );
}

// Inline detail for a clicked calendar day — stays on the Overview page.
function CalDayDetail({ iso, d, onClose }) {
  const st = String(d.state || "").toLowerCase();
  const long = new Date(iso + "T00:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  return (
    <div className={`calday calday-${st}`}>
      <div className="calday-head">
        <span className="calday-date">{long}</span>
        <button className="calday-close" onClick={onClose} aria-label="Close">×</button>
      </div>
      <div className="calday-top">
        <span className={`calday-state calday-text-${st}`}>{d.state}</span>
        <span className="calday-score">{Math.round(d.score)}<small>/100</small></span>
      </div>
      <div className="calday-stats">
        <div><span>RUNNERS</span><b>{d.n}</b></div>
        <div><span>AVG HOD</span><b>+{Math.round(d.avgHod)}%</b></div>
        <div><span>AVG FADE</span><b>{Math.round(d.avgFade)}%</b></div>
        <div><span>PM LED</span><b>{Math.round(d.pmLead)}%</b></div>
      </div>
    </div>
  );
}

// HOD Time Distribution — 15-min buckets 4:00 AM → 8:00 PM, grouped by session zone.
const HOD_RANGES = [{ key: "5D", days: 5 }, { key: "30D", days: 30 }, { key: "90D", days: 90 }];
// Clicking a bar switches Top Movers to the equivalent window of days.
const HOD_TO_MOVER_RANGE = { "5D": "d5", "30D": "d30", "90D": "d90" };
const TOTAL_BUCKETS = 64; // 4:00 AM → 8:00 PM in 15-minute steps
function HodTimeDistribution({ entries, predicate, selected, onSelect, range: rangeProp, onRangeChange }) {
  const [ownRange, setOwnRange] = useState_Ov("30D");
  const range = rangeProp != null ? rangeProp : ownRange;
  const setRange = (v) => { if (onRangeChange) onRangeChange(v); else setOwnRange(v); };
  const [hover, setHover] = useState_Ov(null);
  const days = (HOD_RANGES.find((r) => r.key === range) || HOD_RANGES[1]).days;
  const dist = useMemo_Ov(() => window.hodTimeDistribution(entries, days, predicate), [entries, days, predicate]);
  const selStart = selected ? selected.start : null;
  // Click a bar to filter Top Movers to that 15-min window; click it again to
  // clear. The chart's own range travels with the selection so Top Movers can
  // switch to the same span of days.
  const pick = (b) => {
    if (!onSelect) return;
    onSelect(selStart === b.start ? null : { start: b.start, end: b.start + 15 }, range);
  };

  return (
    <div className="card hodtime-card">
      <div className="hodtime-head">
        <div>
          <span className="card-title">HOD TIME DISTRIBUTION</span>
          {selStart != null && (
            <button className="hodtime-clear" onClick={() => onSelect(null)}
              title="Clear the HOD time filter">
              {window.fmtClockMin(selStart)}–{window.fmtClockMin(selStart + 15)}
              <span className="hodtime-clear-x">×</span>
            </button>
          )}
          <span className="hodtime-sub">
            {selStart != null
              ? `filtering Top Movers to this window across ${range} · click the bar again to clear`
              : `${dist.total} runners · when the high of day printed — click a bar to filter Top Movers to ${range}`}
          </span>
        </div>
        <div className="volchart-ranges">
          {HOD_RANGES.map((r) => (
            <button key={r.key} className={`vc-range ${range === r.key ? "active" : ""}`} onClick={() => setRange(r.key)}>{r.key}</button>
          ))}
        </div>
      </div>

      <div className="hodtime-zonelabels">
        {dist.zones.map((z) => (
          <span key={z.key} className="hodtime-zonelabel" style={{ flex: z.buckets.length, "--zc": z.color }}>{z.label}</span>
        ))}
      </div>

      <div className="hodtime-plot" onMouseLeave={() => setHover(null)}>
        {/* vertical tracking line — anchors the eye to the hovered bucket */}
        {hover && <div className="hodtime-vline" style={{ left: `${((hover.i + 0.5) / TOTAL_BUCKETS) * 100}%` }} />}
        {hover && (
          <div className={`hodtime-tip ${hover.i > TOTAL_BUCKETS * 0.66 ? "flip" : ""}`}
            style={{ left: `${((hover.i + 0.5) / TOTAL_BUCKETS) * 100}%`, "--zc": hover.color }}>
            <div className="hodtime-tip-time">{window.fmtClockMin(hover.start)}–{window.fmtClockMin(hover.start + 15)}</div>
            <div className="hodtime-tip-row"><b>{hover.count}</b> {hover.count === 1 ? "runner" : "runners"}</div>
            <div className="hodtime-tip-pct">{dist.total ? ((hover.count / dist.total) * 100).toFixed(1) : "0.0"}% of total</div>
            <div className="hodtime-tip-zone">{hover.label}</div>
          </div>
        )}
        {dist.zones.map((z) => (
          <div key={z.key} className="hodtime-zone" style={{ flex: z.buckets.length, "--zc": z.color }}>
            {z.buckets.map((b) => (
              <div key={b.i} role="button" tabIndex={0} aria-pressed={selStart === b.start}
                title={`${window.fmtClockMin(b.start)}–${window.fmtClockMin(b.start + 15)} · ${b.count} ${b.count === 1 ? "runner" : "runners"}`}
                className={`hodtime-col ${hover && hover.i === b.i ? "hovered" : ""} ${selStart === b.start ? "selected" : ""}`}
                onMouseEnter={() => setHover({ i: b.i, start: b.start, count: b.count, color: z.color, label: z.label })}
                onClick={() => pick(b)}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(b); } }}>
                <div className="hodtime-bar" style={{ height: `${Math.max((b.count / dist.max) * 100, b.count ? 1.5 : 0)}%` }} />
              </div>
            ))}
          </div>
        ))}
      </div>

      <div className="hodtime-axis">
        {dist.zones.map((z) => (
          <span key={z.key} style={{ flex: z.buckets.length }}>{window.fmtClockMin(z.start)}</span>
        ))}
        <span className="hodtime-axis-end">8PM</span>
      </div>
    </div>
  );
}

// The y-axis is 30–95, not 0–100. Measured over all 1,028 days: 0.00% of days
// score below 30 and 0.68% above 90, so a full-range axis spent a third of its
// height on space nothing ever occupies and flattened the day-to-day movement
// that the chart exists to show. See HEAT_AXIS in scoring.jsx for the numbers.
//
// Every point is coloured by heatColor(score) on the ABSOLUTE 0–100 scale — the
// same scale the radial gauge uses — while its POSITION uses the zoomed 30–95
// axis. Those are deliberately independent: a 61 must read as the same
// temperature here as on the dial, whatever the axis happens to be cropped to.
function HeatTrend({ series }) {
  const data = window.heatCalendar(series, 30);
  const AX = window.HEAT_AXIS || { min: 30, max: 95 };
  const ZONE = window.HEAT_ZONE_EDGE || { coldTop: 45, hotBottom: 69 };
  const W = 320, H = 70, pad = 6;
  const n = data.length;
  const x = (i) => pad + (n <= 1 ? 0 : (i / (n - 1)) * (W - 2 * pad));
  // CLAMP, don't clip: a day outside the axis pins to the edge rather than
  // vanishing off the chart with no indication it was ever there.
  const span = AX.max - AX.min || 1;
  const y = (v) => {
    const t = (Math.max(AX.min, Math.min(AX.max, Number(v) || 0)) - AX.min) / span;
    return H - pad - t * (H - 2 * pad);
  };
  const pts = data.map((d, i) => ({
    x: x(i), y: y(d.score), score: Number(d.score) || 0, date: d.date,
    pinned: d.score < AX.min || d.score > AX.max,
  }));
  const last = n ? Math.round(data[n - 1].score) : 0;
  // Gridlines on the gauge's own zone boundaries, so the chart's bands line up
  // with the dial's COLD / NEUTRAL / HOT arcs instead of arbitrary quarters.
  const grids = [ZONE.coldTop, ZONE.hotBottom].filter((g) => g > AX.min && g < AX.max);
  return (
    <div className="hist-box hist-trend">
      <div className="hist-label">HEAT SCORE TREND (30D)</div>
      <svg viewBox={`0 0 ${W} ${H}`} className="trend-svg" preserveAspectRatio="none">
        {grids.map((g) => (
          <line key={g} x1={pad} y1={y(g)} x2={W - pad} y2={y(g)} className="trend-grid" />
        ))}
        {/* One segment per day-pair, each taking the colour of its midpoint, so
            the line itself carries the temperature rather than a flat stroke. */}
        {pts.slice(1).map((p, i) => (
          <line key={`s${i}`} x1={pts[i].x} y1={pts[i].y} x2={p.x} y2={p.y}
            stroke={window.heatColor((pts[i].score + p.score) / 2)}
            strokeWidth="1.9" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        ))}
        {pts.map((p, i) => (
          <circle key={`p${i}`} cx={p.x} cy={p.y} r={i === n - 1 ? 3.2 : 1.8}
            fill={window.heatColor(p.score)}
            stroke={p.pinned ? "oklch(0.98 0 0)" : "none"} strokeWidth={p.pinned ? 0.9 : 0}
            vectorEffect="non-scaling-stroke">
            <title>{p.date} · {Math.round(p.score)}{p.pinned ? " (off scale)" : ""}</title>
          </circle>
        ))}
      </svg>
      <div className="trend-axis"><span>{AX.max}</span><span>{AX.min}</span></div>
      <div className="trend-last" style={{ color: window.heatColor(last) }}>{last}</div>
    </div>
  );
}

function HistoricalContext({ series }) {
  return (
    <div className="card hist-card">
      <div className="card-title">HISTORICAL CONTEXT</div>
      <HeatCalendar series={series} />
      <HeatTrend series={series} />
    </div>
  );
}

// ── Page ───────────────────────────────────────────────────────────
function Overview({ entries, aiTrend, thresholds, filterState, setFilterState, filterPredicate, filterActive, selectedDate, onSelectDate }) {
  const series = useMemo_Ov(() => window.buildDailySeries(entries), [entries]);
  const today = useMemo_Ov(() => {
    if (selectedDate) { const hit = entries.find((e) => e.date === selectedDate); if (hit) return series.find((s) => s.date === selectedDate); }
    return series.length ? series[series.length - 1] : null;
  }, [series, entries, selectedDate]);
  const todayEntry = useMemo_Ov(() => {
    const d = today ? today.date : null;
    return d ? entries.find((e) => e.date === d) : (entries.length ? [...entries].sort((a, b) => (a.date < b.date ? 1 : -1))[0] : null);
  }, [entries, today]);

  const predicate = filterActive ? filterPredicate : null;
  // Shared between the HOD Time Distribution chart and Top Movers: {start, end}
  // in minutes-from-midnight ET, or null when no bar is selected.
  const [hodWindow, setHodWindow] = useState_Ov(null);
  const [hodRange, setHodRange] = useState_Ov("30D");   // the chart's 5D/30D/90D
  const [moverRange, setMoverRange] = useState_Ov("today"); // Top Movers' date tab

  // Selecting a bar pulls Top Movers onto the same span of days the chart is
  // showing, so the table and the histogram describe the same set of runners.
  // Changing the Top Movers tab afterwards keeps the time window and just
  // re-runs it over the new range.
  const pickHodWindow = (win, chartRange) => {
    setHodWindow(win);
    if (win) setMoverRange(HOD_TO_MOVER_RANGE[chartRange || hodRange] || "d30");
  };

  const runnerCounts = useMemo_Ov(() => {
    let total = 0, match = 0;
    for (const e of entries) for (const r of (e.runners || [])) { total++; if (filterPredicate(r)) match++; }
    return { total, match };
  }, [entries, filterPredicate]);

  return (
    <div className="overview">
      <section className="hero-grid hero-grid-hd">
        <HeatDirectionCard today={today} />
        <div className="hero-side">
          <AiTrendCard today={today} entry={todayEntry} trend={today && aiTrend ? aiTrend[today.date] : null} />
          <WhatsDrivingCard series={series} entries={entries} anchorDate={today ? today.date : null} predicate={predicate} />
        </div>
      </section>

      <RollingStrip series={series} activeDate={today ? today.date : null} onSelectDay={onSelectDate} />

      <section className="mid-grid">
        <TopMovers entries={entries} selectedDate={today ? today.date : null}
          filterPredicate={filterPredicate} filterActive={filterActive}
          hodWindow={hodWindow} onClearHodWindow={() => setHodWindow(null)}
          range={moverRange} onRangeChange={setMoverRange} />
        <HistoricalContext series={series} />
      </section>

      <HodTimeDistribution entries={entries} predicate={predicate}
        selected={hodWindow} onSelect={pickHodWindow}
        range={hodRange} onRangeChange={setHodRange} />

      {/* Period Comparison + $ Volume are the last content on the page —
          Market Intel, High Impact Catalysts and the Filters bar were removed. */}
      <section className="analysis-grid">
        <window.PeriodComparison entries={entries} predicate={predicate} />
        <window.VolChart entries={entries} predicate={predicate} />
      </section>
    </div>
  );
}

Object.assign(window, { Overview, TopMovers, HeatScoreCard, HeatDirectionCard, AiTrendCard, MarketStateCard, WhatsDrivingCard, RollingStrip });
