// Inline day-detail panel, rendered inside the strip card under the cells.
// Cleaner and more readable than the modal version.

function DayDetailInline({ entry, thresholds, onClose, onDeleteRunner, filterPredicate, filterActive }) {
  if (!entry) return null;
  const stateLower = entry.state.toLowerCase();
  const runners = entry.runners || [];
  const sorted = [...runners].sort((a, b) => b.hod - a.hod);

  // Reasoning bullets — three factor calls with pos/mid/neg signals
  const factors = [];
  if (entry.hod >= thresholds.hodHot) {
    factors.push({ kind: "pos", label: "AVG HOD", detail: `+${entry.hod}% ≥ ${thresholds.hodHot}%`, tag: "HOT" });
  } else if (entry.hod >= thresholds.hodNeutralLo) {
    factors.push({ kind: "mid", label: "AVG HOD", detail: `+${entry.hod}% (${thresholds.hodNeutralLo}–${thresholds.hodHot}%)`, tag: "NEUTRAL" });
  } else {
    factors.push({ kind: "neg", label: "AVG HOD", detail: `+${entry.hod}% < ${thresholds.hodNeutralLo}%`, tag: "COLD" });
  }
  if (entry.fade <= thresholds.fadeHot) {
    factors.push({ kind: "pos", label: "AVG FADE", detail: `${entry.fade}% ≤ ${thresholds.fadeHot}%`, tag: "HOT" });
  } else if (entry.fade <= thresholds.fadeCold) {
    factors.push({ kind: "mid", label: "AVG FADE", detail: `${entry.fade}% (${thresholds.fadeHot}–${thresholds.fadeCold}%)`, tag: "NEUTRAL" });
  } else {
    factors.push({ kind: "neg", label: "AVG FADE", detail: `${entry.fade}% > ${thresholds.fadeCold}%`, tag: "COLD" });
  }
  const timeLabel = entry.hodTime === "session" ? "SESSION" : entry.hodTime === "premarket" ? "PREMARKET" : "MIXED";
  const timeKind = entry.hodTime === "session" ? "pos" : entry.hodTime === "premarket" ? "neg" : "mid";
  const timeTag = entry.hodTime === "session" ? "HOT" : entry.hodTime === "premarket" ? "COLD" : "NEUTRAL";
  factors.push({ kind: timeKind, label: "TIME · MAJORITY", detail: timeLabel, tag: timeTag });

  // PM risk flag — shown when premarket-dominant regardless of state
  const pmFlag = entry.hodTime === "premarket";

  // Heavy fade risk flag — shown when avg fade > 40% regardless of HOD
  const fadeFlag = entry.fade > 40;
  const extremeFade = entry.fade > 55;

  const fmtDate = (iso) => {
    const d = new Date(iso + "T00:00:00");
    return d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  };

  return (
    <div className={`detail state-${stateLower}`}>
      <div className="detail-header">
        <div className="detail-header-left">
          <div className="label muted">{fmtDate(entry.date)}</div>
          <div className="detail-title-row">
            <span className={`detail-state state-text-${stateLower}`}>{entry.state}</span>
            <span className="detail-divider">·</span>
            <span className="detail-score">{entry.score}</span>
            {entry.theme && <span className="detail-theme">{entry.theme}</span>}
          </div>
        </div>
        <button className="detail-close" onClick={onClose} aria-label="Close">×</button>
      </div>

      {entry.note && (
        <div className="detail-summary">
          <span className="detail-summary-icon">✱</span>
          <p>{entry.note}</p>
        </div>
      )}

      {pmFlag && (
        <div className="pm-flag">
          <span className="pm-flag-icon">⚑</span>
          <div>
            <div className="pm-flag-title">PREMARKET HOD RISK</div>
            <div className="pm-flag-body">
              Dominant HOD hit before 9:30 — classic distribution pattern. State is {entry.state} from HOD/fade, but size down and treat PM prints as exit liquidity, not entries.
            </div>
          </div>
        </div>
      )}

      {fadeFlag && (
        <div className="pm-flag" style={{background: extremeFade ? "oklch(0.22 0.08 0)" : "oklch(0.22 0.06 25)", borderColor: extremeFade ? "oklch(0.55 0.18 0)" : "oklch(0.55 0.14 25)"}}>
          <span className="pm-flag-icon" style={{color: extremeFade ? "oklch(0.75 0.2 0)" : "oklch(0.80 0.18 30)"}}>⚡</span>
          <div>
            <div className="pm-flag-title" style={{color: extremeFade ? "oklch(0.80 0.18 0)" : "oklch(0.85 0.15 30)"}}>
              {extremeFade ? "EXTREME FADE RISK" : "HEAVY FADE TAPE"}
            </div>
            <div className="pm-flag-body">
              {extremeFade
                ? `Avg fade ${entry.fade}% — names gave back most of their move. Classic trap day pattern. Follow-through next session is high risk — size way down and wait for confirmation.`
                : `Avg fade ${entry.fade}% exceeds the cold threshold. Moves ran but didn't hold — take profits early and avoid chasing HOD breaks.`
              }
            </div>
          </div>
        </div>
      )}

      <div className="factor-grid">
        {factors.map((f, i) => (
          <div key={i} className={`factor factor-${f.kind}`}>
            <div className="factor-head">
              <span className="factor-label">{f.label}</span>
              <span className={`factor-tag tag-${f.tag.toLowerCase()}`}>{f.tag}</span>
            </div>
            <div className="factor-detail">{f.detail}</div>
          </div>
        ))}
      </div>

      {sorted.length > 0 && (
        <RunnersBlock runners={sorted} thresholds={thresholds} entry={entry} onDeleteRunner={onDeleteRunner} filterPredicate={filterPredicate} filterActive={filterActive} />
      )}
    </div>
  );
}

Object.assign(window, { DayDetailInline });

function RunnersBlock({ runners, thresholds, entry, onDeleteRunner, filterPredicate, filterActive }) {
  const [advanced, setAdvanced] = React.useState(false);
  const [expandedSym, setExpandedSym] = React.useState(null);

  const toggleExpand = (sym) => setExpandedSym((prev) => (prev === sym ? null : sym));

  // When filters are active, narrow the runner list to matches.
  const shown = (filterActive && filterPredicate) ? runners.filter(filterPredicate) : runners;

  if (filterActive && shown.length === 0) {
    return (
      <div className="runners">
        <div className="runners-head-row">
          <div className="runners-label label">TOP MOVERS · 0 of {runners.length} match filters</div>
        </div>
        <div className="runners-nomatch">No runners on this day match the active filters.</div>
      </div>
    );
  }

  return (
    <div className="runners">
      <div className="runners-head-row">
        <div className="runners-label label">TOP MOVERS · {shown.length}{filterActive ? ` of ${runners.length}` : ""}</div>
        <div className="adv-toggle" role="group" aria-label="Detail level">
          <button
            className={`adv-btn ${!advanced ? "active" : ""}`}
            onClick={() => setAdvanced(false)}
            type="button"
          >BASIC</button>
          <button
            className={`adv-btn ${advanced ? "active" : ""}`}
            onClick={() => setAdvanced(true)}
            type="button"
          >ADVANCED</button>
        </div>
      </div>

      {!advanced ? (
        <div className="runners-grid">
          <div className="runners-head">
            <span>TICKER</span>
            <span className="num">HOD</span>
            <span className="num">FADE</span>
            <span className="num">TIME</span>
            <span />
          </div>
          {shown.map((r) => {
            const isExpanded = expandedSym === r.sym;
            return (
              <React.Fragment key={r.sym}>
                <div
                  className={`runners-row runner-row-click ${isExpanded ? "is-expanded" : ""}`}
                  onClick={() => toggleExpand(r.sym)}
                  role="button"
                  tabIndex={0}
                >
                  <span className="runner-sym">
                    <span className="runner-chev" aria-hidden="true">{isExpanded ? "▾" : "▸"}</span> {r.sym}
                  </span>
                  <span className="num runner-hod">+{r.hod}%</span>
                  <span className={`num runner-fade ${r.fade > thresholds.fadeCold ? "fade-bad" : r.fade < thresholds.fadeHot ? "fade-good" : "fade-mid"}`}>
                    {r.fade}%
                  </span>
                  <span className={`num runner-time time-${window.sessionColorClass(r.session)}`} title={window.sessionLabel(r.session)}>
                    {window.sessionAbbr(r.session)}
                  </span>
                  {onDeleteRunner && (
                    <button
                      className="runner-delete"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (confirm(`Remove ${r.sym} from ${entry.date}?`)) {
                          onDeleteRunner(entry.date, r.sym);
                        }
                      }}
                      aria-label={`Remove ${r.sym}`}
                      title={`Remove ${r.sym}`}
                    >×</button>
                  )}
                </div>
                {isExpanded && (
                  <div className="runner-tile-wrap">
                    <RunnerTile r={r} />
                  </div>
                )}
              </React.Fragment>
            );
          })}
        </div>
      ) : (
        <AdvancedRunnersTable runners={shown} thresholds={thresholds} entry={entry} onDeleteRunner={onDeleteRunner} expandedSym={expandedSym} onToggleExpand={toggleExpand} />
      )}
    </div>
  );
}

function AdvancedRunnersTable({ runners, thresholds, entry, onDeleteRunner, expandedSym, onToggleExpand }) {
  return (
    <div className="adv-table-wrap">
      <table className="adv-table">
        <thead>
          <tr>
            <th className="sticky-col">TICKER</th>
            <th>NAME</th>
            <th>SECTOR</th>
            <th className="num">CTRY</th>
            <th className="num">FLOAT</th>
            <th className="num">MKT CAP</th>
            <th className="num">HOD %</th>
            <th className="num">HOD TIME</th>
            <th className="num">FADE %</th>
            <th className="num">GAP %</th>
            <th className="num">OPEN</th>
            <th className="num">HIGH</th>
            <th className="num">CLOSE</th>
            <th className="num">VWAP</th>
            <th className="num">PM HIGH</th>
            <th className="num">RELVOL</th>
            <th>NEWS</th>
            <th className="num">SESSION</th>
            {onDeleteRunner && <th />}
          </tr>
        </thead>
        <tbody>
          {runners.map((r) => {
            const fadeClass = r.fade > thresholds.fadeCold ? "fade-bad" : r.fade < thresholds.fadeHot ? "fade-good" : "fade-mid";
            const isExpanded = expandedSym === r.sym;
            const colCount = 18 + (onDeleteRunner ? 1 : 0);
            return (
              <React.Fragment key={r.sym}>
                <tr
                  className={`adv-row-click ${isExpanded ? "is-expanded" : ""}`}
                  onClick={() => onToggleExpand && onToggleExpand(r.sym)}
                >
                  <td className="sticky-col adv-t-sym">
                    <span className="runner-chev" aria-hidden="true">{isExpanded ? "▾" : "▸"}</span> {r.sym}
                  </td>
                  <td className="adv-t-name" title={r.name || ""}>{r.name || "—"}</td>
                  <td>{r.sector || "—"}</td>
                  <td className="num">{r.country ? <window.CountryFlag code={r.country} showCode /> : "—"}</td>
                  <td className="num">{r.floatM != null ? `${r.floatM}M` : "—"}</td>
                  <td className="num">{r.marketCap || "—"}</td>
                  <td className="num runner-hod">+{r.hodExact != null ? r.hodExact.toFixed(1) : r.hod}%</td>
                  <td className="num adv-t-timeex">{r.hodTimeExact || "—"}</td>
                  <td className={`num ${fadeClass}`}>{r.fade != null ? `${r.fade}%` : "—"}</td>
                  <td className="num">{r.gapPct != null ? `${r.gapPct > 0 ? "+" : ""}${r.gapPct}%` : "—"}</td>
                  <td className="num">{r.open != null ? `$${fmt(r.open)}` : "—"}</td>
                  <td className="num">{r.high != null ? `$${fmt(r.high)}` : "—"}</td>
                  <td className="num">
                    {r.close != null ? `$${fmt(r.close)}` : "—"}
                    {r.vsVwap && <span className="adv-t-sub"> {r.vsVwap === "above" ? "▲" : "▼"}</span>}
                  </td>
                  <td className="num">{r.vwap != null ? `$${fmt(r.vwap)}` : "—"}</td>
                  <td className="num">{r.pmHigh != null ? `$${fmt(r.pmHigh)}` : "—"}</td>
                  <td className="num">{r.relVol != null ? `${r.relVol}×` : "—"}</td>
                  <td className="adv-t-news">
                    {r.news && r.news.length > 0 ? (
                      <span className="adv-t-news-chip" title={r.news.join(" • ")}>
                        <span className="adv-t-news-dot" /> {r.news.length} {r.news[0]}
                      </span>
                    ) : (
                      <span className="adv-t-none">—</span>
                    )}
                  </td>
                  <td className={`num runner-time time-${window.sessionColorClass(r.session)}`} title={window.sessionLabel(r.session)}>
                    {window.sessionAbbr(r.session)}
                  </td>
                  {onDeleteRunner && (
                    <td>
                      <button
                        className="runner-delete"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (confirm(`Remove ${r.sym} from ${entry.date}?`)) onDeleteRunner(entry.date, r.sym);
                        }}
                        aria-label={`Remove ${r.sym}`}
                      >×</button>
                    </td>
                  )}
                </tr>
                {isExpanded && (
                  <tr className="adv-tile-row">
                    <td colSpan={colCount}>
                      <RunnerTile r={r} />
                    </td>
                  </tr>
                )}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function AdvancedRunnerCard({ r, thresholds, entry, onDelete }) {
  const fadeClass = r.fade > thresholds.fadeCold ? "fade-bad" : r.fade < thresholds.fadeHot ? "fade-good" : "fade-mid";
  const stats = [
    r.prevClose != null && { k: "PREV CLOSE", v: `$${fmt(r.prevClose)}` },
    r.open != null && { k: "OPEN", v: `$${fmt(r.open)}`, sub: r.gapPct != null ? `${r.gapPct > 0 ? "+" : ""}${r.gapPct}% gap` : null },
    r.high != null && { k: "HOD", v: `$${fmt(r.high)}`, sub: r.hodTimeExact || null },
    r.low != null && { k: "LOW", v: `$${fmt(r.low)}` },
    r.close != null && { k: "CLOSE", v: `$${fmt(r.close)}`, sub: r.vsVwap ? `${r.vsVwap} VWAP` : null },
    r.vwap != null && { k: "VWAP", v: `$${fmt(r.vwap)}` },
    r.pmHigh != null && { k: "PM HIGH", v: `$${fmt(r.pmHigh)}` },
    r.relVol != null && { k: "RELVOL", v: `${r.relVol}×`, sub: r.avgVolM != null ? `avg ${r.avgVolM}M` : null },
  ].filter(Boolean);

  return (
    <div className="adv-card">
      <div className="adv-card-head">
        <div className="adv-card-id">
          <div className="adv-card-symrow">
            <span className="adv-sym">{r.sym}</span>
            <span className="adv-hod">+{r.hodExact != null ? r.hodExact.toFixed(2) : r.hod}%</span>
            <span className={`num runner-fade ${fadeClass} adv-fade`}>{r.fade}% fade</span>
            <span className={`num runner-time time-${r.time} adv-time`}>
              {r.time === "premarket" ? "PM" : r.time === "session" ? "SESS" : "MIX"}
            </span>
          </div>
          {r.name && <div className="adv-name">{r.name}</div>}
          <div className="adv-meta">
            {r.sector && <span className="adv-chip">{r.sector}</span>}
            {r.country && <span className="adv-chip muted">{r.country}</span>}
            {r.floatM != null && <span className="adv-chip muted">Float {r.floatM}M</span>}
            {r.marketCap && <span className="adv-chip muted">MC {r.marketCap}</span>}
          </div>
        </div>
        {onDelete && (
          <button
            className="runner-delete adv-delete"
            onClick={() => {
              if (confirm(`Remove ${r.sym} from ${entry.date}?`)) onDelete(entry.date, r.sym);
            }}
            aria-label={`Remove ${r.sym}`}
          >×</button>
        )}
      </div>

      {stats.length > 0 && (
        <div className="adv-stats">
          {stats.map((s) => (
            <div className="adv-stat" key={s.k}>
              <div className="adv-stat-k">{s.k}</div>
              <div className="adv-stat-v">{s.v}</div>
              {s.sub && <div className="adv-stat-sub">{s.sub}</div>}
            </div>
          ))}
        </div>
      )}

      {r.news && r.news.length > 0 && (
        <div className="adv-news">
          <div className="adv-news-label">NEWS · {r.news.length}</div>
          <ul className="adv-news-list">
            {r.news.map((n, i) => <li key={i}>{n}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}

function fmt(n) {
  if (n == null || Number.isNaN(n)) return "—";
  if (Math.abs(n) < 1) return n.toFixed(3);
  if (Math.abs(n) < 10) return n.toFixed(2);
  return n.toFixed(2);
}

// Classification tag → accent color token for the left-border stripe + pill.
const TAG_ACCENT = {
  "RIG":               "oklch(0.7 0.18 150)",
  "FUNDAMENTAL":       "oklch(0.7 0.16 160)",
  "NEWS-DRIVEN":       "oklch(0.75 0.15 85)",
  "UNDERWRITER MANIP": "oklch(0.65 0.22 25)",
  "DILUTION BAIT":     "oklch(0.7 0.17 50)",
  "RETAIL PUMP":       "oklch(0.7 0.2 320)",
  "COMPLIANCE":        "oklch(0.72 0.15 90)",
  "SYMPATHY":          "oklch(0.7 0.14 240)",
  "MIXED":             "oklch(0.6 0.02 250)",
};
function tagAccent(tag) {
  return TAG_ACCENT[tag && tag.toUpperCase()] || TAG_ACCENT.MIXED;
}

// Strip leading ":red_circle:" / emoji circles and return { dot, text }.
// dot ∈ {"red","yellow","green","orange","blue","none"}
function extractTldrDot(s) {
  if (!s) return { dot: "none", text: "" };
  const map = [
    [/^\s*(?::red_circle:|🔴)\s*/i,    "red"],
    [/^\s*(?::yellow_circle:|🟡)\s*/i, "yellow"],
    [/^\s*(?::green_circle:|🟢)\s*/i,  "green"],
    [/^\s*(?::orange_circle:|🟠)\s*/i, "orange"],
    [/^\s*(?::blue_circle:|🔵)\s*/i,   "blue"],
  ];
  for (const [rx, dot] of map) {
    if (rx.test(s)) return { dot, text: s.replace(rx, "").trim() };
  }
  return { dot: "none", text: s.trim() };
}

// Linkify headline: first word looking like a URL becomes the link target,
// otherwise we build a Google News search for ticker + headline.
function headlineHref(sym, title) {
  const urlMatch = title && title.match(/https?:\/\/\S+/);
  if (urlMatch) return urlMatch[0];
  const q = encodeURIComponent(`${sym} ${title}`);
  return `https://news.google.com/search?q=${q}`;
}

function DottedList({ label, items }) {
  if (!items || items.length === 0) return null;
  return (
    <>
      <div className="rt-lbl">{label}</div>
      <ul className="rt-tldr">
        {items.map((t, i) => {
          const { dot, text } = extractTldrDot(t);
          return (
            <li key={i}>
              {dot !== "none" && <span className={`rt-dot-ic rt-dot-${dot}`} />}
              <span>{linkifyText(text || t)}</span>
            </li>
          );
        })}
      </ul>
    </>
  );
}

// Maps literal stoplight emoji to dot className, e.g. "🔴" → "red"
function emojiToDot(em) {
  if (!em) return null;
  if (em.includes("🔴")) return "red";
  if (em.includes("🟡")) return "yellow";
  if (em.includes("🟢")) return "green";
  if (em.includes("🟠")) return "orange";
  if (em.includes("🔵")) return "blue";
  return null;
}

function DynamicSection({ section }) {
  if (!section) return null;
  const headerDot = emojiToDot(section.emoji);
  const hasBullets = section.bullets && section.bullets.length > 0;
  const hasProse = !hasBullets && section.prose;
  if (!hasBullets && !hasProse) return null;

  return (
    <>
      <div className="rt-lbl rt-lbl-dyn">
        {headerDot && <span className={`rt-dot-ic rt-dot-${headerDot} rt-dot-inline`} />}
        <span>{section.title}</span>
      </div>
      {hasBullets && (
        <ul className="rt-tldr">
          {section.bullets.map((t, i) => {
            const { dot, text } = extractTldrDot(t);
            return (
              <li key={i}>
                {dot !== "none" && <span className={`rt-dot-ic rt-dot-${dot}`} />}
                <span>{linkifyText(text || t)}</span>
              </li>
            );
          })}
        </ul>
      )}
      {hasProse && (
        <div className="rt-prose">{linkifyText(section.prose)}</div>
      )}
    </>
  );
}

// Turn inline URLs into <a> tags. Returns an array of strings + elements.
// ── news section ───────────────────────────────────────────────────
// Headlines live under two different keys depending on when the entry was
// written: the v2 pipeline emits `newsHeadlines`, everything older emits
// `news`. Measured across data2.json: `news` is populated on 3079 runners,
// `newsHeadlines` on only 7 (it exists but sits empty on 123 more). So the
// preference has to be "newsHeadlines when it actually has items" — preferring
// it merely when PRESENT would blank out every v2 runner whose headlines
// landed in `news`.
function pickHeadlines(r) {
  const nh = Array.isArray(r.newsHeadlines) ? r.newsHeadlines.filter(Boolean) : [];
  if (nh.length) return { list: nh, field: "newsHeadlines" };
  const n = Array.isArray(r.news) ? r.news.filter(Boolean) : [];
  if (n.length) return { list: n, field: "news" };
  return { list: [], field: null };
}

// "a day ago", "3h ago", "just now" — relative age, like the Discord format.
function newsAge(iso) {
  if (!iso) return "";
  const t = new Date(iso);
  if (isNaN(t)) return "";
  const mins = Math.round((Date.now() - t.getTime()) / 60000);
  if (mins < 2) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d === 1) return "a day ago";
  if (d < 30) return `${d} days ago`;
  const mo = Math.round(d / 30);
  return mo === 1 ? "a month ago" : `${mo} months ago`;
}
function newsStamp(iso) {
  const t = new Date(iso);
  return isNaN(t) ? "" : t.toLocaleString("en-US",
    { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

// One discrete news item: source tag, relative age, the real headline, a link.
// No paraphrasing, no "possible reasons" bullets.
function NewsItem({ item, onHide }) {
  const src = String(item.source_type || "PR").toUpperCase();
  const after = item.rel === "after";
  return (
    <li className={`rt-newsitem ${after ? "is-after" : ""}`}>
      <span className={`rt-news-src rt-news-src-${src.toLowerCase()}`}>{src}</span>
      <span className="rt-news-age" title={newsStamp(item.published_utc)}>{newsAge(item.published_utc)}</span>
      {/* A release that landed AFTER the high is a reaction, not a catalyst —
          labelled so it can never be read as the reason for the move. */}
      {after && <span className="rt-news-after" title="Published after the high printed — reactive, not a catalyst">after the move</span>}
      {item.url
        ? <a className="rt-news-title" href={item.url} target="_blank" rel="noopener noreferrer">{item.title}</a>
        : <span className="rt-news-title">{item.title}</span>}
      {item._manual && <span className="rt-chip-man" title={`Added manually by @${item.byName || "a trader"}`}>✎</span>}
      {onHide && (
        <button className="rt-news-del" title={item._manual ? "Delete this item" : "Hide this item"}
          onClick={(e) => { e.stopPropagation(); onHide(item); }}>×</button>
      )}
    </li>
  );
}

// The four honest states the pipeline can report. "No news" is a claim we only
// make when the sources were actually checked and were empty.
const NEWS_EMPTY = {
  none:     { cls: "ok",   text: "No news found — sources checked and empty" },
  error:    { cls: "warn", text: "News fetch FAILED for this runner — news is unknown, not absent" },
  outrange: { cls: "warn", text: "Outside the news feed's range — this date was never checked" },
};

function NewsSection({ r }) {
  const [editing, setEditing] = React.useState(false);
  const items = Array.isArray(r.newsItems) ? r.newsItems : [];
  // Legacy days carry a flat headline list and a Claude summary instead.
  const legacy = pickHeadlines(r);
  // The Claude news summary is no longer shown (2026-11-24); legacy days keep
  // their headline list. FirstPrint facts sit below the news instead.
  const summary = null;
  const status = r.newsStatus || (items.length ? "ok" : null);

  const hide = async (item) => {
    const ov = window.ovrGet(r._date, r.sym);
    const cur = (ov && ov.news && ov.news.value) || { add: [], hide: [] };
    const next = item._manual
      ? { add: (cur.add || []).filter((x) => x.url !== item.url || x.title !== item.title),
          hide: cur.hide || [] }
      : { add: cur.add || [], hide: (cur.hide || []).concat([item.url]) };
    try { await window.ovrSetField(r._date, r.sym, "news", next); } catch (e) { console.warn(e); }
  };

  return (
    <div className="rt-news">
      <div className="rt-news-head">
        <span className="rt-lbl">NEWS</span>
        {items.length > 0 && <span className="rt-news-count">{items.length}</span>}
        <button className="rt-news-edit" onClick={(e) => { e.stopPropagation(); setEditing((v) => !v); }}>
          {editing ? "Close" : "+ add / edit"}
        </button>
      </div>

      {items.length > 0 && (
        <ul className="rt-newslist">
          {items.map((it, i) => <NewsItem key={it.url || i} item={it} onHide={hide} />)}
        </ul>
      )}

      {items.length === 0 && status && NEWS_EMPTY[status] && (
        <p className={`rt-news-empty rt-news-${NEWS_EMPTY[status].cls}`}>{NEWS_EMPTY[status].text}</p>
      )}

      {/* Historical days predate the rebuilt news path. Shown plainly as legacy
          rather than dressed up as the new format. */}
      {items.length === 0 && !status && (legacy.list.length > 0 || summary) && (
        <div className="rt-news-legacy">
          <div className="rt-news-sub">Legacy news (pre-rebuild)</div>
          {summary && <p className="rt-newssum-body">{linkifyText(summary)}</p>}
          {legacy.list.map((h, i) => (
            <div key={i} className="rt-news-legacy-item">
              <a href={headlineHref(r.sym, h)} target="_blank" rel="noopener noreferrer">{h}</a>
            </div>
          ))}
        </div>
      )}

      {items.length === 0 && !status && legacy.list.length === 0 && !summary && (
        <p className="rt-news-empty">No news data available for this date</p>
      )}

      {editing && <NewsEditor r={r} onClose={() => setEditing(false)} />}
    </div>
  );
}

// Add a news item by hand. Lands in the same override doc as catalyst/country/
// themes and always wins over pipeline items.
function NewsEditor({ r, onClose }) {
  const [title, setTitle] = React.useState("");
  const [url, setUrl] = React.useState("");
  const [src, setSrc] = React.useState("PR");
  const [when, setWhen] = React.useState(`${r._date}T09:30`);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");

  const save = async () => {
    if (!title.trim()) { setErr("A headline is required."); return; }
    setBusy(true); setErr("");
    try {
      const ov = window.ovrGet(r._date, r.sym);
      const cur = (ov && ov.news && ov.news.value) || { add: [], hide: [] };
      const iso = when ? new Date(when).toISOString() : new Date(`${r._date}T13:30:00Z`).toISOString();
      const item = {
        title: title.trim(),
        url: url.trim(),
        publisher: src === "SEC" ? "SEC EDGAR" : "Manual",
        source_type: src,
        published_utc: iso,
        // Same before/after rule the pipeline applies, so a hand-added item
        // can't quietly read as a catalyst when it followed the move.
        rel: (window.minutesFromExact && r.hodTimeExact
          && new Date(iso) > new Date(`${r._date}T${r.hodTimeExact}:00`)) ? "after" : "before",
      };
      await window.ovrSetField(r._date, r.sym, "news",
        { add: (cur.add || []).concat([item]), hide: cur.hide || [] });
      onClose();
    } catch (e) {
      setErr(e.code === "permission-denied"
        ? "Firestore rules rejected the write — publish the `overrides` rules block."
        : (e.message || "Could not save."));
      setBusy(false);
    }
  };

  return (
    <div className="tagedit" onClick={(e) => e.stopPropagation()}>
      <div className="tagedit-lbl">ADD NEWS ITEM</div>
      <div className="rt-newsform">
        <input className="tagedit-free" placeholder="Headline" value={title} disabled={busy}
          onChange={(e) => setTitle(e.target.value)} />
        <input className="tagedit-free" placeholder="https://… (optional)" value={url} disabled={busy}
          onChange={(e) => setUrl(e.target.value)} />
        <div className="rt-newsform-row">
          <select className="tagedit-sel" value={src} disabled={busy} onChange={(e) => setSrc(e.target.value)}>
            <option value="PR">PR</option>
            <option value="SEC">SEC</option>
            <option value="NEWS">News outlet</option>
          </select>
          <input className="tagedit-free" type="datetime-local" value={when} disabled={busy}
            onChange={(e) => setWhen(e.target.value)} />
        </div>
      </div>
      {err && <div className="tagedit-err">{err}</div>}
      <div className="tagedit-actions">
        <button className="tagedit-save" onClick={save} disabled={busy || !title.trim()}>
          {busy ? "Saving…" : "Add"}
        </button>
        <button className="tagedit-cancel" onClick={onClose} disabled={busy}>Cancel</button>
      </div>
    </div>
  );
}

function linkifyText(s) {
  if (!s) return s;
  const parts = [];
  const rx = /(https?:\/\/[^\s)]+)/g;
  let last = 0, m;
  let i = 0;
  while ((m = rx.exec(s)) !== null) {
    if (m.index > last) parts.push(s.slice(last, m.index));
    parts.push(
      <a key={`ln-${i++}`} href={m[1]} target="_blank" rel="noreferrer" className="rt-link">
        {m[1].replace(/^https?:\/\//, "").replace(/\/$/, "").slice(0, 50)}…
      </a>
    );
    last = m.index + m[1].length;
  }
  if (last < s.length) parts.push(s.slice(last));
  return parts;
}

// ── v2 chip row: colored tag chips by type ─────────────────────────
// catalyst = one color family, country = another, sector = another,
// float tier = another. Colors come from window (v2schema.jsx).
// `onEdit` makes the overridable chips their own edit affordance — click the
// tag to change it, or click a ghost chip to add one when the pipeline didn't
// produce a value at all.
function TagChips({ r, onEdit }) {
  const chips = [];
  const man = r._manual || {};
  if (r.tag) {
    chips.push({
      cls: "catalyst", label: String(r.tag).toUpperCase(), color: window.catalystColor(r.tag),
      manual: man.catalyst || null, onClick: onEdit,
      title: man.catalyst ? null : "AI-assigned catalyst — click to change",
    });
  }
  if (r.floatTier) {
    chips.push({ cls: "floattier", label: r.floatTier + (r.floatM != null ? ` · ${r.floatM}M` : ""), color: window.floatTierColor(r.floatTier) });
  }
  if (r.sector) {
    const sec = r.sectorNorm || window.normalizeSector(r.sector);
    chips.push({ cls: "sector", label: sec, color: window.sectorColor(sec), title: r.sector });
  }
  if (r.country) {
    chips.push({
      cls: "country", label: r.country, color: window.countryColor(r.country),
      manual: man.country || null, onClick: onEdit,
      title: man.country ? null
        : `${window.countryLabel(r.country)} — from the pipeline, click to correct`,
    });
  }
  if (r.marketCap) {
    chips.push({ cls: "mktcap", label: `MC ${r.marketCap}`, color: "oklch(0.52 0.02 250)" });
  }
  // Nothing from the pipeline for an overridable field — still offer a way in.
  if (!r.country && onEdit) {
    chips.unshift({ cls: "addcat", label: "+ COUNTRY", color: "oklch(0.55 0.02 260)",
      onClick: onEdit, title: "No country set — click to add one" });
  }
  if (!r.tag && onEdit) {
    chips.unshift({ cls: "addcat", label: "+ CATALYST", color: "oklch(0.55 0.02 260)",
      onClick: onEdit, title: "No catalyst set — click to add one" });
  }
  if (chips.length === 0) return null;
  return (
    <div className="rt-chips">
      {chips.map((c, i) => c.onClick ? (
        <button key={i} type="button" className={`rt-chip rt-chip-${c.cls} rt-chip-edit`}
          style={{ "--chip-color": c.color }}
          title={c.manual ? `Set manually by @${c.manual.byName || "a trader"} — click to change` : (c.title || c.cls)}
          onClick={(e) => { e.stopPropagation(); c.onClick(); }}>
          {c.label}
          {c.manual && <ManualMark by={c.manual.by} fallback={c.manual.byName} />}
        </button>
      ) : (
        <span key={i} className={`rt-chip rt-chip-${c.cls}`} style={{ "--chip-color": c.color }} title={c.title || c.cls}>
          {c.label}
        </span>
      ))}
    </div>
  );
}

// Theme chips. Rendered as their own row, in a violet/magenta hue family, so a
// theme is never mistaken for a catalyst — they answer different questions and
// a runner routinely carries both.
//
// The four states are kept distinct on purpose. "predates" means this day is
// older than theme tagging, which is NOT the same as "we looked and found
// nothing" — treating them alike would make a Drone/UAV filter look like the
// theme never runs.
const THEME_EMPTY = {
  none:     { cls: "ok",   text: "no theme" },
  nonews:   { cls: "ok",   text: "no theme — no news to judge from" },
  unknown:  { cls: "warn", text: "theme unknown — news fetch failed" },
  predates: { cls: "dim",  text: "predates theme tagging" },
};
function ThemeChips({ r, onEdit }) {
  const state = window.themeState(r);
  const list = Array.isArray(r.themes) ? r.themes : [];
  const manual = r._manual && r._manual.themes;
  return (
    <div className="rt-themes">
      <span className="rt-themes-lbl">THEME</span>
      {state === "ok" && list.map((t, i) => {
        const name = typeof t === "string" ? t : t.theme;
        const conf = typeof t === "object" ? t.confidence : null;
        const uncertain = typeof t === "object" && t.uncertain;
        return (
          <span key={i}
            className={`rt-theme-chip ${uncertain ? "uncertain" : ""}`}
            style={{ "--chip-color": window.themeColor(name) }}
            title={uncertain
              ? `${name} — low confidence (${conf}), treat as uncertain`
              : `${name}${conf != null ? ` — confidence ${conf}` : ""}`}>
            {name}
            {uncertain && <span className="rt-theme-q">?</span>}
          </span>
        );
      })}
      {state !== "ok" && (
        <span className={`rt-theme-empty rt-theme-${THEME_EMPTY[state].cls}`}>
          {THEME_EMPTY[state].text}
        </span>
      )}
      {manual && <ManualMark by={manual.by} fallback={manual.byName} />}
      {onEdit && (
        <button className="rt-theme-edit" onClick={(e) => { e.stopPropagation(); onEdit(); }}>
          {state === "ok" ? "edit" : "+ add"}
        </button>
      )}
    </div>
  );
}

// Shown inside the theme picker when v2schema's V2_THEMES has drifted from the
// pipeline's THEME_VOCAB. Deliberately not auto-fixed — a silent correction
// would hide that the two files disagree.
function ThemeDriftWarning() {
  const d = window.themeVocabDrift ? window.themeVocabDrift() : null;
  if (!d || !d.checked || d.ok) return null;
  return (
    <div className="rt-theme-drift">
      <b>Theme vocabulary drift.</b> The UI list disagrees with the pipeline's.
      {d.extraInUi.length > 0 && (
        <> Themes the pipeline will <b>not</b> recognise: {d.extraInUi.join(", ")}.</>
      )}
      {d.missingInUi.length > 0 && (
        <> Missing from this list: {d.missingInUi.join(", ")}.</>
      )}
      {" "}See the console for the fix.
    </div>
  );
}

// The subtle "a human set this" marker. Live handle via pfUseProfile, the same
// pattern ShotUploader uses, so a rename propagates to old edits.
function ManualMark({ by, fallback }) {
  const live = window.pfUseProfile ? window.pfUseProfile(by) : null;
  const name = (live && live.username) || fallback || "a trader";
  return <span className="rt-chip-man" title={`Set manually by @${String(name).replace(/^@+/, "")}`}>✎</span>;
}

// ── Warning badges: SSR + reverse split ────────────────────────────
function WarnBadges({ r }) {
  const badges = [];
  if (r.ssr) badges.push({ key: "ssr", label: "SSR", title: "Short Sale Restriction active this day" });
  if (r.reverseSplit) badges.push({ key: "rs", label: `RS ${r.reverseSplit}`, title: `Reverse split within 30 days (${r.reverseSplit})` });
  if (badges.length === 0) return null;
  return (
    <div className="rt-warn-badges">
      {badges.map((b) => (
        <span key={b.key} className={`rt-warn-badge rt-warn-${b.key}`} title={b.title}>
          <span className="rt-warn-ic" aria-hidden="true">⚠</span> {b.label}
        </span>
      ))}
    </div>
  );
}

// ── Expanded HOD time slot ─────────────────────────────────────────
function HodTimeSlot({ r }) {
  const sess = r.session || window.deriveSession(r.hodTimeExact, r.time);
  const label = window.sessionLabel(sess);
  return (
    <div className={`rt-hodslot rt-sess-${sess}`}>
      <span className="rt-hodslot-k">HOD HIT</span>
      <span className="rt-hodslot-time">{r.hodTimeExact || "—"}</span>
      <span className="rt-hodslot-sess">{label}</span>
      {r.volDollar != null && (
        <span className="rt-hodslot-vol">$Vol {window.fmtDollar(r.volDollar)}</span>
      )}
    </div>
  );
}

// ── FirstPrint facts ───────────────────────────────────────────────
// What FirstPrint read from the company's SEC filings as of the evening run:
// can it sell stock today, dilution risk, cash, splits, listing notice. Shown
// as stored, nothing rewritten. Replaces the Claude summary and bull / bear
// lists. Runners without an `fp` block (older days, or a failed lookup) show
// nothing here.
const FP_HOW = { atm: "ATM", shelf: "shelf", equity_line: "equity line", resale: "resale only" };
function fpLevelClass(l) {
  const v = String(l || "").toLowerCase();
  return v === "low" ? "low" : v === "medium" ? "med" : v ? "high" : "na";
}
function fpMoney(n) {
  if (n == null || !isFinite(n)) return null;
  const a = Math.abs(n), sign = n < 0 ? "-" : "";
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `${sign}$${Math.round(a / 1e3)}K`;
  return `${sign}$${Math.round(a)}`;
}
function fpDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ""));
  if (!m) return null;
  const mon = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][+m[2] - 1];
  return `${mon} ${+m[3]}, ${m[1]}`;
}
function FirstPrintFacts({ r }) {
  const fp = r.fp;
  if (!fp || typeof fp !== "object") return null;
  const how = (fp.canSellHow || []).map((h) => FP_HOW[h] || h).join(", ");
  const ratings = fp.ratings || {};
  const rated = [["Offering", ratings.offering], ["Overhang", ratings.overhead],
                 ["History", ratings.historical], ["Cash", ratings.cash]].filter((x) => x[1]);
  const splits = Array.isArray(fp.splits) ? fp.splits : [];
  const cash = fpMoney(fp.cashUsd);
  const net = fp.netCashUsd != null && fp.netCashUsd !== fp.cashUsd ? fpMoney(fp.netCashUsd) : null;
  const inc = fp.incCountry && fp.incCountry !== fp.hqCountry ? fp.incCountry : null;
  return (
    <div className="rt-fp">
      <div className="rt-fp-head">
        <span className="rt-lbl">FIRSTPRINT</span>
        {fp.dilutionRisk && (
          <span className={`rt-fp-chip rt-fp-${fpLevelClass(fp.dilutionRisk)}`}>
            Dilution risk {fp.dilutionRisk}
          </span>
        )}
        {fp.page && (
          <a className="rt-fp-link" href={fp.page} target="_blank" rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}>open ↗</a>
        )}
      </div>
      {fp.canSellNow != null && (
        <div className="rt-fp-row">
          <span className="rt-fp-k">Can sell stock today</span>
          <span className="rt-fp-v">
            <b className={fp.canSellNow ? "rt-fp-yes" : "rt-fp-no"}>{fp.canSellNow ? "Yes" : "No"}</b>
            {fp.canSellNow && how ? ` (${how})` : ""}
            {fp.canSellLine ? ` — ${fp.canSellLine}` : ""}
          </span>
        </div>
      )}
      {fp.otherDilution && (
        <div className="rt-fp-row">
          <span className="rt-fp-k">Other supply</span>
          <span className="rt-fp-v">{fp.otherDilution}</span>
        </div>
      )}
      {(cash || fp.runwayMonths > 0) && (
        <div className="rt-fp-row">
          <span className="rt-fp-k">Cash</span>
          <span className="rt-fp-v">
            {cash || "not stated"}{net ? ` (net ${net})` : ""}
            {fp.cashAsOf ? ` as of ${fpDate(fp.cashAsOf)}` : ""}
            {fp.runwayMonths > 0 ? ` · about ${fp.runwayMonths < 10 ? Math.round(fp.runwayMonths * 10) / 10 : Math.round(fp.runwayMonths)} months of runway` : ""}
          </span>
        </div>
      )}
      {splits.length > 0 && (
        <div className="rt-fp-row">
          <span className="rt-fp-k">Splits</span>
          <span className="rt-fp-v">
            {splits.map((s) => `1-for-${s.ratio} ${s.direction} ${fpDate(s.effective) || ""}`.trim()).join(" · ")}
          </span>
        </div>
      )}
      {fp.deficiencyNotice && (
        <div className="rt-fp-row">
          <span className="rt-fp-k">Listing notice</span>
          <span className="rt-fp-v">Deficiency notice {fpDate(fp.deficiencyNotice)}</span>
        </div>
      )}
      {inc && (
        <div className="rt-fp-row">
          <span className="rt-fp-k">Incorporated</span>
          <span className="rt-fp-v">{inc}{fp.hqCountry ? ` · headquartered in ${fp.hqCountry}` : ""}</span>
        </div>
      )}
      {rated.length > 0 && (
        <div className="rt-fp-ratings">
          {rated.map(([k, v]) => (
            <span key={k} className={`rt-fp-chip rt-fp-${fpLevelClass(v)}`}>{k} {v}</span>
          ))}
        </div>
      )}
      {fp.built && <div className="rt-fp-foot">FirstPrint data as of {fp.built}</div>}
    </div>
  );
}

// ── Bull / bear factor lists (legacy, no longer rendered) ──────────
function FactorColumns({ r }) {
  const bull = Array.isArray(r.bullFactors) ? r.bullFactors : [];
  const bear = Array.isArray(r.bearFactors) ? r.bearFactors : [];
  if (bull.length === 0 && bear.length === 0) return null;
  return (
    <div className="rt-factors">
      {bull.length > 0 && (
        <div className="rt-factor-col rt-factor-bull">
          <div className="rt-factor-h">▲ BULL</div>
          <ul>{bull.map((b, i) => <li key={i}>{linkifyText(b)}</li>)}</ul>
        </div>
      )}
      {bear.length > 0 && (
        <div className="rt-factor-col rt-factor-bear">
          <div className="rt-factor-h">▼ BEAR</div>
          <ul>{bear.map((b, i) => <li key={i}>{linkifyText(b)}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

// ── Behavior tag — manual, editable inline, shared via the override layer ──
// Moved off localStorage with catalyst: it had the same per-browser flaw, so
// the tags didn't travel between machines and nobody else could see them.
const BEHAVIOR_PRESETS = [
  "Clean fade", "Backside short", "Frontside runner", "Halt-go", "Grinder",
  "Trap / squeeze", "Multiday", "Choppy", "One-and-done", "Dead",
];
function BehaviorEditor({ r }) {
  const date = r._date;
  const value = r.behaviorTag || "";
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(value);
  const [err, setErr] = React.useState("");

  const commit = async (v) => {
    setErr("");
    try {
      await window.ovrSetField(date, r.sym, "behavior", String(v || "").trim() || null);
      setEditing(false);
    } catch (e) {
      setErr(e.code === "permission-denied"
        ? "Firestore rules rejected the write — publish the `overrides` rules block."
        : (e.message || "Could not save."));
    }
  };

  return (
    <div className="rt-behavior">
      <div className="rt-behavior-head">
        <span className="rt-lbl rt-behavior-lbl">BEHAVIOR</span>
        {!editing && (
          value
            ? <span className="rt-behavior-chip" onClick={() => { setDraft(value); setEditing(true); }} title="Click to edit">{value}</span>
            : <button className="rt-behavior-add" onClick={() => { setDraft(""); setEditing(true); }}>+ tag behavior</button>
        )}
      </div>
      {editing && (
        <div className="rt-behavior-edit" onClick={(e) => e.stopPropagation()}>
          <input
            className="rt-behavior-input"
            autoFocus
            value={draft}
            placeholder="e.g. backside short"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit(draft);
              else if (e.key === "Escape") setEditing(false);
            }}
          />
          <div className="rt-behavior-presets">
            {BEHAVIOR_PRESETS.map((p) => (
              <button key={p} className="rt-behavior-preset" onClick={() => commit(p)}>{p}</button>
            ))}
          </div>
          {err && <div className="tagedit-err">{err}</div>}
          <div className="rt-behavior-actions">
            <button className="rt-behavior-save" onClick={() => commit(draft)}>Save</button>
            {value && <button className="rt-behavior-clear" onClick={() => commit("")}>Clear</button>}
            <button className="rt-behavior-cancel" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

// TradingView Advanced Chart widget (free, no API key). Uses tv.js rather than
// the raw iframe because only this one honors studies_overrides — that's what
// makes the indicator colors in Settings actually apply.
let _tvSeq = 0;
function TradingViewChart({ sym, date }) {
  const idRef = React.useRef("tvc-" + (++_tvSeq));
  const hostRef = React.useRef(null);
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    if (!sym) return;
    let cancelled = false;
    const mount = () => {
      if (cancelled || !hostRef.current) return;
      if (!window.TradingView || !window.TradingView.widget) { setFailed(true); return; }
      hostRef.current.innerHTML = "";
      try {
        new window.TradingView.widget(window.cpWidgetConfig(sym, idRef.current, date, window.cpLoad()));
      } catch (e) { setFailed(true); }
    };
    if (window.TradingView && window.TradingView.widget) mount();
    else {
      // tv.js is loaded from index.html; wait for it if it hasn't landed yet
      let tries = 0;
      const iv = window.setInterval(() => {
        if (window.TradingView && window.TradingView.widget) { window.clearInterval(iv); mount(); }
        else if (++tries > 40) { window.clearInterval(iv); setFailed(true); }
      }, 100);
      return () => { cancelled = true; window.clearInterval(iv); };
    }
    return () => { cancelled = true; };
  }, [sym, date]);

  if (!sym) return null;
  const range = window.cpRangeForDate(date);
  return (
    <div className="rt-chart">
      <div className="rt-chart-head">
        <span className="rt-lbl">CHART · {String(sym).toUpperCase()}</span>
        {date && <span className="rt-chart-date">showing {range} window incl. {date}</span>}
      </div>
      <div className="rt-chart-frame">
        <div id={idRef.current} ref={hostRef} className="rt-chart-host" />
        {failed && <div className="rt-chart-fail">Chart unavailable (TradingView script blocked).</div>}
      </div>
    </div>
  );
}

// Inline catalyst tag editor — pick from the v2 vocabulary and/or add custom
// tags (ETB, HARD-TO-BORROW, HALT-L1…). Persists to localStorage by date+ticker.
// Catalyst + country + custom tags, backed by the shared Firestore override
// layer. `r` is already merged: r.tag / r.country are the EFFECTIVE values,
// r._manual says which were hand-set, r._base holds the pipeline's originals.
//
// One panel for every override field rather than a popover per chip — it is
// the same doc, the same write path, and item 9 adds a THEMES section here.
const TE_FREE = "__free__";

// A dropdown whose empty option means "no override — use whatever the pipeline
// produced", labelled with that value so the choice is never a guess.
function OverrideSelect({ label, options, optionLabel, colorOf, baseValue, manual,
                         value, onChange, free, onFree, busy, placeholder }) {
  const chosen = value === TE_FREE ? String(free || "").trim().toUpperCase() : value;
  return (
    <>
      <div className="tagedit-lbl">{label}</div>
      <div className="tagedit-catrow">
        <select className="tagedit-sel" value={value} disabled={busy}
          style={{ "--cat": colorOf ? colorOf(chosen) : "var(--text)" }}
          onChange={(e) => onChange(e.target.value)}>
          <option value="">{baseValue ? `— use AI value: ${baseValue} —` : "— none —"}</option>
          {options.map((t) => <option key={t} value={t}>{optionLabel ? optionLabel(t) : t}</option>)}
          <option value={TE_FREE}>Custom…</option>
        </select>
        {value === TE_FREE && (
          <input className="tagedit-free" value={free} autoFocus disabled={busy}
            placeholder={placeholder} onChange={(e) => onFree(e.target.value)} />
        )}
      </div>
      <div className="tagedit-prov">
        {manual
          ? <>Set manually by <b>@<ShotOrName by={manual.by} fallback={manual.byName} /></b> · overrides the pipeline</>
          : (baseValue ? <>From the pipeline: <b>{baseValue}</b></> : <>Nothing from the pipeline</>)}
      </div>
    </>
  );
}

function TagEditor({ r, onClose }) {
  const man = r._manual || {};
  const base = r._base || { tag: r.tag || "", country: r.country || "" };
  const catVocab = window.V2_CATALYST_TAGS || [];
  const ctryVocab = window.V2_COUNTRIES || [];

  const initial = (cur, manual, vocab) => {
    if (!manual) return ["", ""];                       // no override → use AI value
    const v = String(cur || "").toUpperCase();
    return vocab.indexOf(v) >= 0 ? [v, ""] : [TE_FREE, v];
  };
  const [tag0, tagFree0] = initial(r.tag, man.catalyst, catVocab);
  const [ctry0, ctryFree0] = initial(r.country, man.country, ctryVocab);

  const [tag, setTag] = React.useState(tag0);
  const [free, setFree] = React.useState(tagFree0);
  const [ctry, setCtry] = React.useState(ctry0);
  const [ctryFree, setCtryFree] = React.useState(ctryFree0);
  const [customs, setCustoms] = React.useState(() => (r.customTags || []).slice());
  const [draft, setDraft] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");
  // Themes are multi-select (max 3), so they get chips rather than a dropdown.
  const [themeSel, setThemeSel] = React.useState(() =>
    (Array.isArray(r.themes) ? r.themes : []).map((t) => (typeof t === "string" ? t : t.theme)));
  const toggleTheme = (t) => setThemeSel((prev) =>
    prev.indexOf(t) >= 0 ? prev.filter((x) => x !== t)
      : (prev.length >= (window.V2_THEME_MAX || 3) ? prev : prev.concat([t])));

  const addCustom = () => {
    const v = draft.trim().toUpperCase();
    if (!v || customs.indexOf(v) >= 0) return;
    setCustoms(customs.concat(v));
    setDraft("");
  };

  const pick = (sel, freeText) => sel === TE_FREE ? String(freeText || "").trim().toUpperCase() : sel;
  const chosenTag = pick(tag, free);
  const chosenCtry = pick(ctry, ctryFree);

  // Each field is written independently, so clearing one never disturbs another
  // and an empty selection deletes just that override.
  const save = async () => {
    setBusy(true); setErr("");
    try {
      await window.ovrSetField(r._date, r.sym, "catalyst", chosenTag || null,
        chosenTag ? { custom: tag === TE_FREE } : null);
      await window.ovrSetField(r._date, r.sym, "country", chosenCtry || null,
        chosenCtry ? { custom: ctry === TE_FREE } : null);
      await window.ovrSetField(r._date, r.sym, "customTags", customs.length ? customs : null);
      // Hand-set themes carry confidence 1 and are never flagged uncertain —
      // a human said so.
      await window.ovrSetField(r._date, r.sym, "themes",
        themeSel.length ? themeSel.map((t) => ({ theme: t, confidence: 1, uncertain: false })) : null);
      onClose();
    } catch (e) {
      setErr(e.code === "permission-denied"
        ? "Firestore rules rejected the write — publish the `overrides` rules block in src/firebase.js."
        : (e.message || "Could not save."));
      setBusy(false);
    }
  };

  return (
    <div className="tagedit" onClick={(e) => e.stopPropagation()}>
      <OverrideSelect label="CATALYST" options={catVocab} colorOf={window.catalystColor}
        baseValue={base.tag ? String(base.tag).toUpperCase() : ""} manual={man.catalyst}
        value={tag} onChange={setTag} free={free} onFree={setFree}
        busy={busy} placeholder="Type a catalyst" />

      <OverrideSelect label="COUNTRY OF ORIGIN" options={ctryVocab}
        optionLabel={window.countryLabel} colorOf={window.countryColor}
        baseValue={base.country ? String(base.country).toUpperCase() : ""} manual={man.country}
        value={ctry} onChange={setCtry} free={ctryFree} onFree={setCtryFree}
        busy={busy} placeholder="ISO-2 code, e.g. CN" />

      <div className="tagedit-lbl">
        THEME <span className="pbe-row-hint">separate from catalyst · max {window.V2_THEME_MAX || 3} · {themeSel.length} selected</span>
      </div>
      {/* Surfaced here specifically: this is the moment a vocabulary drift
          actually costs you, by writing a theme the pipeline can't read back. */}
      <ThemeDriftWarning />
      <div className="tagedit-themes">
        {(window.V2_THEMES || []).map((t) => {
          const on = themeSel.indexOf(t) >= 0;
          const full = !on && themeSel.length >= (window.V2_THEME_MAX || 3);
          return (
            <button key={t} type="button" disabled={busy || full}
              className={`rt-theme-chip pick ${on ? "on" : ""} ${full ? "full" : ""}`}
              style={{ "--chip-color": window.themeColor(t) }}
              title={(window.V2_ENTITY_THEMES || []).indexOf(t) >= 0
                ? "Named entity — needs a real relationship, not a mention" : t}
              onClick={() => toggleTheme(t)}>{t}</button>
          );
        })}
      </div>

      <div className="tagedit-lbl">CUSTOM TAGS</div>
      {customs.length > 0 && (
        <div className="tagedit-customs">
          {customs.map((c) => (
            <button key={c} className="rt-chip rt-chip-custom" disabled={busy}
              onClick={() => setCustoms(customs.filter((x) => x !== c))}>
              {c} <span className="tagedit-x">×</span>
            </button>
          ))}
        </div>
      )}
      <div className="tagedit-add">
        <input value={draft} placeholder="e.g. ETB, HARD-TO-BORROW, HALT-L1" disabled={busy}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addCustom(); } }} />
        <button className="tagedit-addbtn" onClick={addCustom} disabled={busy}>Add</button>
      </div>
      {err && <div className="tagedit-err">{err}</div>}
      {/* No separate "reset" button: picking "— use AI value —" in a dropdown
          IS the revert, which keeps one mental model per field. */}
      <div className="tagedit-actions">
        <button className="tagedit-save" onClick={save}
          disabled={busy || (tag === TE_FREE && !free.trim()) || (ctry === TE_FREE && !ctryFree.trim())}>
          {busy ? "Saving…" : "Save"}
        </button>
        <button className="tagedit-cancel" onClick={onClose} disabled={busy}>Cancel</button>
      </div>
    </div>
  );
}

// Live handle for an override author.
function ShotOrName({ by, fallback }) {
  const live = window.pfUseProfile ? window.pfUseProfile(by) : null;
  const name = (live && live.username) || fallback || "a trader";
  return <>{String(name).replace(/^@+/, "")}</>;
}

// v2 cleanup: these research sections are being replaced by Claude summarization
// in the pipeline, so they're hidden from the expanded runner view.
// "Why it ran" (the classifier's bullet list) was dropped 2026-11-24: with the
// news list and the FirstPrint facts on the tile it only repeated them.
const HIDDEN_SECTIONS = /dilution|compliance|debt|liabilit|^\s*why it ran\s*$/i;
function visibleSections(sections) {
  if (!Array.isArray(sections)) return [];
  // `derived` marks the rebuilt "Why it ran" (why.py, 2026-12-12): made from the
  // stored news, themes and FirstPrint facts. Shown. The old one stays hidden.
  return sections.filter((s) => (s && s.derived) || !HIDDEN_SECTIONS.test(String(s && s.title) || ""));
}

// Claude's setupGrade uses B+/C+, which the manual GRADES list doesn't have —
// fall back to the base letter so those still get a sensible color.
function aiGradeColor(g) {
  if (!g) return window.gradeColor(null);
  const known = window.GRADES.indexOf(g) >= 0 ? g : String(g).replace(/\+$/, "");
  return window.gradeColor(known);
}

// Inline grade picker. The big badge is the DESK AVERAGE of everyone's grades;
// the highlighted button is YOUR OWN vote. You can only ever change your own —
// other people's are shown read-only in the roster underneath.
// Claude's setupGrade sits alongside as a muted, clearly-labeled "AI" badge.
function GradePicker({ r, onGradeChange }) {
  window.grUseVersion();
  const mine = window.grMyGrade(r._date, r.sym);
  const agg = window.grAggregate(r._date, r.sym);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");

  const pick = async (g) => {
    setBusy(true); setErr("");
    try {
      // clicking your current grade again clears your vote
      const next = await window.grSetMyGrade(r._date, r.sym, g === mine ? null : g);
      if (onGradeChange) onGradeChange(next);
    } catch (e) {
      setErr(e.code === "permission-denied"
        ? "Firestore rules rejected the write — publish the `grades` rules block in src/firebase.js."
        : (e.message || "Could not save your grade."));
    }
    setBusy(false);
  };
  // The AI setup grade is no longer shown or generated (2026-11-24).
  const ai = null;

  return (
    <div className="rt-grade">
      <span className="rt-lbl rt-grade-lbl">GRADE</span>
      <window.GrGradeBadge date={r._date} sym={r.sym} showEmpty />
      {agg.count >= 2 && (
        <span className="rt-grade-avg" title={`Mean of ${agg.count} grades`}>desk avg</span>
      )}
      {ai && (
        <span className="rt-aigrade" title="Claude's setup grade from the evening pipeline">
          <span className="rt-aigrade-lbl">AI</span>
          <span className="grade-badge grade-badge-ai" style={{ "--gc": aiGradeColor(ai) }}>{ai}</span>
        </span>
      )}
      <div className="rt-grade-opts">
        {window.GRADES.map((g) => (
          <button key={g} className={`rt-grade-opt ${mine === g ? "on" : ""}`}
            style={{ "--gc": window.gradeColor(g) }} disabled={busy}
            title={mine === g ? "Your grade — click again to clear" : "Set your grade"}
            onClick={(e) => { e.stopPropagation(); pick(g); }}>{g}</button>
        ))}
      </div>
      <window.GrGraderList date={r._date} sym={r.sym} />
      {err && <div className="tagedit-err">{err}</div>}
    </div>
  );
}

// `r` arrives already merged with any manual overrides (App.jsx does it once
// for every runner), so r.tag / r.country / r.behaviorTag are the effective
// values and r._manual carries who set what.
function RunnerTile({ r, onGradeChange }) {
  const [editing, setEditing] = React.useState(false);
  const tag = (r.tag || "MIXED").toUpperCase();
  const accent = tagAccent(tag);
  const sections = visibleSections(r.sections);
  const hasTile = r.riskBadges || r.reasons || r.tldr
    || pickHeadlines(r).list.length > 0 || !!r.fp;

  // If this runner was imported from a weekly/daily recap WITHOUT the evening-recap
  // extras, we still show a clean tile with price action + whatever we have.
  return (
    <div className="runner-tile" style={{ "--tag-accent": accent }}>
      <div className="runner-tile-head">
        <div className="rt-left">
          <span className="rt-sym">{r.sym}</span>
          {r.tag && <span className="rt-tag" style={{ background: accent }}>{tag}</span>}
          {window.AddToPlaybook && <window.AddToPlaybook r={r} />}
        </div>
        <div className="rt-hod">+{r.hodExact != null ? r.hodExact.toFixed(2) : r.hod}% <span className="rt-hod-sub">HOD</span></div>
      </div>

      {/* Two columns: identity/tags/grade on the left, chart anchored top-right.
          The chart used to sit below everything at full tile width, which forced
          a 16:9 image into a short wide box and left ~330px of dead space either
          side of it. */}
      <div className="rt-split">
        <div className="rt-split-main">
          <div className="rt-chiprow">
            <TagChips r={r} onEdit={() => setEditing(true)} />
            {r.customTags && r.customTags.length > 0 && (
              <div className="rt-chips rt-chips-custom">
                {r.customTags.map((c) => (
                  <span key={c} className="rt-chip rt-chip-custom">{c}</span>
                ))}
              </div>
            )}
            <button className="rt-editbtn" onClick={(e) => { e.stopPropagation(); setEditing((v) => !v); }}>
              {editing ? "Close" : "Edit"}
            </button>
          </div>
          <ThemeChips r={r} onEdit={() => setEditing(true)} />
          {editing && (
            <TagEditor r={r} onClose={() => setEditing(false)} />
          )}
          <WarnBadges r={r} />
          <GradePicker r={r} onGradeChange={onGradeChange} />
          <HodTimeSlot r={r} />
        </div>

        {/* Chart screenshots replaced the TradingView embed. Backed by Firebase
            Storage + Firestore, so the whole desk sees the same image here and on
            the matching Playbook tile. */}
        <div className="rt-chart rt-split-chart">
          <div className="rt-chart-head">
            <span className="rt-lbl">CHART · {String(r.sym).toUpperCase()}</span>
            <span className="rt-chart-date">{r._date}</span>
          </div>
          <window.ShotZone date={r._date} sym={r.sym} />
        </div>
      </div>

      {/* Shared desk notes for this ticker+date, live via onSnapshot */}
      {window.NotesPanel && <window.NotesPanel sym={r.sym} date={r._date} />}

      <NewsSection r={r} />

      <FirstPrintFacts r={r} />

      {r.riskBadges && r.riskBadges.length > 0 && (
        <div className="rt-badges">
          {r.riskBadges.map((b, i) => <span key={i} className="rt-badge">{b}</span>)}
        </div>
      )}

      {/* Dynamic research-report sections (News / Why it's running, Dilution Risk,
          Compliance, Analyst Notes, Theme, Other Catalysts, etc.) */}
      {sections.length > 0 && sections.map((s, i) => (
        <DynamicSection key={i} section={s} />
      ))}

      {r.tldr && r.tldr.length > 0 && (
        <>
          <div className="rt-lbl">AskEdgar TLDR</div>
          <ul className="rt-tldr">
            {r.tldr.map((t, i) => {
              const { dot, text } = extractTldrDot(t);
              return (
                <li key={i}>
                  {dot !== "none" && <span className={`rt-dot-ic rt-dot-${dot}`} />}
                  <span>{text}</span>
                </li>
              );
            })}
          </ul>
        </>
      )}

      <div className="rt-pa">
        {r.prevClose != null && (
          <div><span className="rt-k">Prev</span><b>${fmt(r.prevClose)}</b></div>
        )}
        {r.open != null && (
          <div>
            <span className="rt-k">Open</span>
            <b>${fmt(r.open)}</b>
            {r.gapPct != null && <i>({r.gapPct > 0 ? "+" : ""}{r.gapPct}%)</i>}
          </div>
        )}
        {r.high != null && (
          <div>
            <span className="rt-k">HOD</span>
            <b>${fmt(r.high)}</b>
            {r.hodTimeExact && <i>{r.hodTimeExact}</i>}
          </div>
        )}
        {r.close != null && (
          <div>
            <span className="rt-k">Close</span>
            <b>${fmt(r.close)}</b>
            {r.fade != null && <i>(fade {r.fade}%)</i>}
          </div>
        )}
        {r.vwap != null && (
          <div>
            <span className="rt-k">VWAP</span>
            <b>${fmt(r.vwap)}</b>
            {r.vsVwap && <i>({r.vsVwap})</i>}
          </div>
        )}
        {(r.volRaw || r.relVol != null) && (
          <div>
            <span className="rt-k">Vol</span>
            {r.volRaw && <b>{r.volRaw}</b>}
            {r.relVol != null && <i>RelVol {r.relVol}x</i>}
          </div>
        )}
        {r.pmHigh != null && (
          <div>
            <span className="rt-k">PM High</span>
            <b>${fmt(r.pmHigh)}</b>
          </div>
        )}
        {r.low != null && (
          <div>
            <span className="rt-k">Low</span>
            <b>${fmt(r.low)}</b>
          </div>
        )}
      </div>

      {/* Headlines now render inside <NewsSection> above, alongside the
          Claude newsSummary, rather than in a second detached list here. */}

      <BehaviorEditor r={r} />

      {!hasTile && !r.close && (
        <div className="rt-empty">
          No evening-recap detail on file for this runner. Re-import this day from <code>recap_YYYY-MM-DD.md</code> produced by <code>evening_recap.py</code> to see the full tile.
        </div>
      )}
    </div>
  );
}

Object.assign(window, {
  RunnersBlock, AdvancedRunnerCard, AdvancedRunnersTable, RunnerTile,
  NewsSection, pickHeadlines,
});