import React, { useEffect, useMemo, useRef, useState } from "react";
import * as D from "./mew-data";
import { MewIcon, CameoIcon, IntlIcon } from "./icons";
import WeeklyView from "./WeeklyView";
import Loader, { VersionTag } from "./Loader";
import * as AC from "./alt-cache";
import { loadFx, paidUSD, type Fx } from "./fx";
import * as CL from "./custom-lists";

/* ------------------------------------------------------------------ *
 * /stats — PSA 10 prices for every card in the sheet.
 * Data: the sheet (same password gate as the catalog) gives each card's
 * cert numbers ("all cert" column); the ALT Worker turns a cert into the
 * card's PSA 10 sales (sales=1) and ALT's ~13-month daily valuation.
 * A toggle switches the whole page between actual sales and ALT value.
 * Styling uses the Mew Catalog design tokens (src/ds/*.css).
 * /stats/custom is the same page for lists of certs you type in (src/custom-lists.ts): its hub
 * lists them, #<id> opens one. No sheet or password; names come from ALT (or from the saved
 * sheet when a cert is one of yours).
 * ------------------------------------------------------------------ */

type Any = any;
type Pt = { date: string; value: number; house?: string };
type Mode = "sales" | "alt";

const RANGES: Array<[string, number]> = [["3D", 3], ["1W", 7], ["1M", 30], ["3M", 91], ["6M", 182], ["1Y", 365], ["3Y", 1096], ["5Y", 1826], ["All", 0]];
const STATS_CONFIG_KEY = "mew_stats_config_v1";
// The stats password, remembered on this device for 30 days so a reload (iPhone Safari reloads
// tabs after switching apps) goes straight back in. Cleared when the password stops working.
const STATS_PW_KEY = "mew_stats_pw";
const PW_DAYS = 30;
function savedPw(): string {
  try {
    const v = JSON.parse(localStorage.getItem(STATS_PW_KEY) || "null");
    return v && typeof v.pw === "string" && Date.now() - v.at < PW_DAYS * 864e5 ? v.pw : "";
  } catch (e) { return ""; }
}
const rememberPw = (pw: string) => { try { if (pw) localStorage.setItem(STATS_PW_KEY, JSON.stringify({ pw, at: Date.now() })); else localStorage.removeItem(STATS_PW_KEY); } catch (e) {} };
// cert and pop sort custom lists only; paid (P/L) is Personal only.
const SORTS = ["value", "change", "dchange", "release", "paid", "cert", "pop"] as const;
const SORT_LABEL: Record<string, string> = { value: "Value", change: "% Change", dchange: "$ Change", release: "Release", paid: "P/L", cert: "Cert #", pop: "Pop" };
type SortDir = "asc" | "desc";
// Direction a sort starts in when picked: highest value/change first, oldest release first.
const SORT_START: Record<string, SortDir> = { value: "desc", change: "desc", dchange: "desc", release: "asc", paid: "desc", cert: "asc", pop: "desc" };
type SortKey = typeof SORTS[number];
const MODE_KEY = "mew_stats_mode";

// Per-browser display preferences (like the Alerts board's tab/sort): range, sort, scope.
function readPref<T>(key: string, fallback: T, ok: (v: Any) => boolean): T {
  try { const v = JSON.parse(localStorage.getItem(key) || "null"); return v !== null && ok(v) ? v : fallback; } catch (e) { return fallback; }
}
function savePref(key: string, v: Any) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) {} }

/**
 * A card picture as a background. PSA's slab photos (card.slab) are zoomed to the card window: the
 * slab is ~3.3 × 5.35 in with the 2.5 × 3.5 in card about 28% from the top.
 */
const cardImg = (c: Any): React.CSSProperties => ({
  backgroundImage: c.image ? `url("${c.image}")` : "none",
  backgroundSize: c.slab ? "132% auto" : "100% 100%",
  backgroundPosition: c.slab ? "50% 81%" : undefined,
  backgroundRepeat: "no-repeat",
});

const Lock: React.FC = () => (
  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-label="Password protected"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>
);

/** The edit lock (top right on custom lists): closed when locked, open when unlocked. */
const EditLock: React.FC<{ open: boolean }> = ({ open }) => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="5" y="11" width="14" height="10" rx="2" />{open ? <path d="M8 11V7a4 4 0 0 1 7.5-2" /> : <path d="M8 11V7a4 4 0 0 1 8 0v4" />}
  </svg>
);
const lockBtn = (open: boolean, onClick: () => void) => (
  <button type="button" onClick={onClick} data-hover-pink="1" style={{ ...iconBtn, color: open ? "var(--pink-700)" : undefined }}
    aria-label={open ? "Lock editing" : "Unlock editing"} title={open ? "Editing unlocked · click to lock" : "Unlock editing"}><EditLock open={open} /></button>
);

/**
 * A list's theme colour in place of the site's pink: the accent, its text shade, the tint behind a
 * selected card, and readable text on it.
 */
function accentVars(color?: string): React.CSSProperties {
  if (!color || !/^#[0-9a-f]{6}$/i.test(color)) return {};
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return {
    "--pink-700": color, "--accent": color, "--line-accent": color, "--link-hover": color,
    "--text-accent": `color-mix(in srgb, ${color} 82%, var(--text-title))`,
    "--surface-tint": `color-mix(in srgb, ${color} 10%, var(--surface-card))`,
    "--on-accent": lum > 0.55 ? "#141414" : "#ffffff",
  } as React.CSSProperties;
}

const Trash: React.FC = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 7h16" /><path d="M10 11v6M14 11v6" /><path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12" /><path d="M9 7V4h6v3" />
  </svg>
);

const EyeOff: React.FC = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 3l18 18" /><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8" />
    <path d="M9.4 5.2A9.6 9.6 0 0 1 12 5c5 0 8.5 4.2 9.5 7-.4 1.1-1.2 2.4-2.3 3.6M6.2 6.6C4.3 7.9 3 9.8 2.5 12c1 2.8 4.5 7 9.5 7 1.7 0 3.2-.5 4.5-1.2" />
  </svg>
);

const usd0 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const usd2 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtUSD = (v: number) => (v < 100 ? usd2 : usd0).format(v);
const fmtPct = (p: number | null) => (p === null || !isFinite(p) ? "—" : `${p > 0 ? "+" : p < 0 ? "−" : ""}${Math.abs(p).toFixed(1)}%`);
const pctOf = (pts: Pt[]) => (pts.length > 1 && pts[0].value > 0 ? ((pts[pts.length - 1].value - pts[0].value) / pts[0].value) * 100 : null);
const fmtDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const tsOf = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
/** "just now", "5 min ago", "3h ago", "2 days ago". */
const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)} days ago`;
};
const todayISO = () => new Date().toISOString().slice(0, 10);

function shiftDate(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}
/** Last value on or before `date` (series ascending), or null. */
function valueAt(series: Pt[], date: string) {
  let v: number | null = null;
  for (const p of series) { if (p.date <= date) v = p.value; else break; }
  return v;
}
/** Ascending points for one API result in the chosen mode. */
function seriesOf(r: Any, mode: Mode): Pt[] {
  const raw = mode === "sales"
    ? ((r && r.sales) || []).map((s: Any) => ({ date: String(s.date || "").slice(0, 10), value: Number(s.price), house: s.auctionHouse || undefined }))
    : ((r && r.history) || []).map((p: Any) => ({ date: String(p.date || "").slice(0, 10), value: Number(p.value) }));
  return raw.filter((p: Pt) => /^\d{4}-\d{2}-\d{2}$/.test(p.date) && isFinite(p.value) && p.value > 0)
    .sort((a: Pt, b: Pt) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/**
 * PSA population (10 and 9) for a card: ALT's, when the Worker sends it with the cert's result
 * (population / pop, keyed psa10 or "10"), else the sheet's pop columns. null = unknown.
 */
type Pop = { p10: number | null; p9: number | null };
function popOf(card: Any, r: Any): Pop | null {
  const num = (v: Any) => (v === null || v === undefined || v === "" || !isFinite(Number(v)) ? null : Number(v));
  const pick = (o: Any, ...keys: string[]) => { for (const k of keys) { const v = num(o && o[k]); if (v !== null) return v; } return null; };
  const alt = r && (r.population || r.pop);
  if (alt && typeof alt === "object") {
    const p10 = pick(alt, "psa10", "10", "10.0", "PSA 10"), p9 = pick(alt, "psa9", "9", "9.0", "PSA 9");
    if (p10 !== null || p9 !== null) return { p10, p9 };
  }
  const sh = card && card.population;
  if (sh && (sh.psa10 > 0 || sh.psa9 > 0)) return { p10: num(sh.psa10), p9: num(sh.psa9) };
  return null;
}
const popText = (n: number | null) => (n === null ? "—" : n.toLocaleString("en-US"));

/* ---------- charts (x is spaced by date, so irregular sales read correctly) ---------- */

function bounds(pts: Pt[]) {
  let lo = Infinity, hi = -Infinity;
  for (const p of pts) { if (p.value < lo) lo = p.value; if (p.value > hi) hi = p.value; }
  const pad = (hi - lo) * 0.08 || hi * 0.05 || 1;
  return { lo: Math.max(0, lo - pad), hi: hi + pad };
}
/**
 * lead / tail: optional points at the range's edges, drawn as part of the line but with no dot
 * and no hover. lead continues the line in from the last sale/value before the range; with no
 * sale in the range, lead + tail draw it flat across at that last value.
 */
function geometry(pts: Pt[], domain: [string, string], W: number, H: number, step: boolean, lead?: Pt | null, tail?: Pt | null) {
  const t0 = tsOf(domain[0]), t1 = tsOf(domain[1]), span = t1 - t0;
  const drawn = [...(lead ? [lead] : []), ...pts, ...(tail ? [tail] : [])];
  const { lo, hi } = bounds(drawn);
  const xOf = (d: string) => (span > 0 ? Math.min(1, Math.max(0, (tsOf(d) - t0) / span)) : 0.5) * W;
  const yOf = (v: number) => H - ((v - lo) / (hi - lo || 1)) * H;
  const xy = drawn.map((p) => [xOf(p.date), yOf(p.value)]);
  let line = "";
  xy.forEach(([x, y], i) => {
    if (!i) line += `M${x.toFixed(2)},${y.toFixed(2)}`;
    else if (step) line += `H${x.toFixed(2)}V${y.toFixed(2)}`;
    else line += `L${x.toFixed(2)},${y.toFixed(2)}`;
  });
  if (step && xy.length) line += `H${W}`;
  const x0 = xy.length ? xy[0][0] : 0, xN = step ? W : xy.length ? xy[xy.length - 1][0] : 0;
  const area = xy.length > 1 ? `${line}L${xN.toFixed(2)},${H}L${x0.toFixed(2)},${H}Z` : "";
  const dots = pts.map((p) => `M${xOf(p.date).toFixed(2)},${yOf(p.value).toFixed(2)}h0`).join("");
  return { lo, hi, xOf, yOf, line, area, dots, t0, span, drawn: drawn.length };
}

const drawnCount = (pts: Pt[], lead?: Pt | null, tail?: Pt | null) => pts.length + (lead ? 1 : 0) + (tail ? 1 : 0);

const Sparkline: React.FC<{ pts: Pt[]; domain: [string, string]; dots?: boolean; height?: number; lead?: Pt | null; tail?: Pt | null }> = ({ pts, domain, dots, height = 40, lead, tail }) => {
  const n = drawnCount(pts, lead, tail);
  if (!n || (!dots && n < 2)) return <div style={{ height }} />;
  const W = 100, H = 40, g = geometry(pts, domain, W, H, false, lead, tail);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" overflow="visible" style={{ display: "block", width: "100%", height }} aria-hidden="true">
      {g.area && <path d={g.area} fill="var(--pink-700)" fillOpacity="0.08" />}
      {g.drawn > 1 && <path d={g.line} fill="none" stroke="var(--pink-700)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />}
      {dots && <path d={g.dots} fill="none" stroke="var(--pink-700)" strokeWidth="4" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
    </svg>
  );
};

const LineChart: React.FC<{ pts: Pt[]; domain: [string, string]; height: number; step?: boolean; dots?: boolean; empty: string; lead?: Pt | null; tail?: Pt | null }> = ({ pts, domain, height, step = false, dots = false, empty, lead, tail }) => {
  const [hover, setHover] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const n = drawnCount(pts, lead, tail);
  if (!n || (!dots && n < 2)) {
    return <div style={{ height, display: "flex", alignItems: "center", justifyContent: "center", border: "1px dashed var(--line-strong)", fontFamily: "var(--font-data)", fontSize: "var(--web-label)", letterSpacing: "0.12em", color: "var(--text-faint)" }}>{empty}</div>;
  }
  const W = 1000, H = 300, g = geometry(pts, domain, W, H, step, lead, tail);
  const onMove = (e: React.PointerEvent) => {
    if (!pts.length) return;
    const r = ref.current!.getBoundingClientRect();
    const t = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const target = g.t0 + t * g.span;
    let best = 0, bestD = Infinity;
    pts.forEach((p, i) => { const d = Math.abs(tsOf(p.date) - target); if (d < bestD) { bestD = d; best = i; } });
    setHover(best);
  };
  const hp = hover === null ? null : pts[hover] ?? null;
  const hx = hp ? (g.xOf(hp.date) / W) * 100 : 0;
  const hy = hp ? (g.yOf(hp.value) / H) * 100 : 0;
  const label: React.CSSProperties = { fontFamily: "var(--font-data)", fontSize: "var(--web-label)", color: "var(--text-faint)" };
  return (
    <div>
      <div ref={ref} onPointerMove={onMove} onPointerLeave={() => setHover(null)} onPointerDown={onMove}
        style={{ position: "relative", height, touchAction: "pan-y", cursor: "crosshair" }}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" overflow="visible" style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} aria-hidden="true">
          {g.area && <path d={g.area} fill="var(--pink-700)" fillOpacity="0.07" />}
          {g.drawn > 1 && <path d={g.line} fill="none" stroke="var(--pink-700)" strokeWidth={dots ? 1.5 : 2} strokeOpacity={dots ? 0.6 : 1} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />}
          {dots && <path d={g.dots} fill="none" stroke="var(--pink-700)" strokeWidth="7" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
        </svg>
        <span style={{ ...label, position: "absolute", left: 0, top: 0 }}>{fmtUSD(g.hi)}</span>
        <span style={{ ...label, position: "absolute", left: 0, bottom: 0 }}>{fmtUSD(g.lo)}</span>
        {hp && (
          <>
            <span style={{ position: "absolute", top: 0, bottom: 0, left: `${hx}%`, width: 1, background: "var(--line-strong)", pointerEvents: "none" }} />
            <span style={{ position: "absolute", left: `${hx}%`, top: `${hy}%`, width: 9, height: 9, margin: "-5px 0 0 -5px", borderRadius: "50%", background: "var(--pink-700)", border: "2px solid var(--surface-card)", pointerEvents: "none" }} />
            <span style={{ position: "absolute", top: -6, left: `${hx}%`, transform: `translate(${hx > 70 ? "-100%" : hx < 30 ? "0" : "-50%"}, -100%)`, padding: "4px 8px", whiteSpace: "nowrap", background: "var(--surface-card)", border: "1px solid var(--line-strong)", borderRadius: "var(--web-radius-sm)", boxShadow: "var(--shadow-raised)", fontFamily: "var(--font-data)", fontSize: "var(--web-label)", color: "var(--text-title)", pointerEvents: "none" }}>
              {fmtUSD(hp.value)} <span style={{ color: "var(--text-faint)" }}>· {fmtDate(hp.date)}{hp.house ? ` · ${hp.house}` : ""}</span>
            </span>
          </>
        )}
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", marginTop: 6 }}>
        <span style={label}>{fmtDate(domain[0])}</span>
        <span style={label}>{fmtDate(domain[1])}</span>
      </div>
    </div>
  );
};

/* ---------- small UI pieces ---------- */

const pill = (on: boolean): React.CSSProperties => ({
  cursor: "pointer", padding: "3px 9px", borderRadius: "var(--web-radius-sm)",
  fontFamily: "var(--font-data)", fontSize: "var(--web-label)", letterSpacing: "0.08em", whiteSpace: "nowrap",
  background: on ? "var(--pink-700)" : "transparent", color: on ? "var(--on-accent, var(--text-title))" : "var(--text-body)",
  border: `1px solid ${on ? "var(--pink-700)" : "var(--line-hairline)"}`, fontWeight: on ? 700 : 500,
  transition: "background var(--dur-fast) var(--ease), color var(--dur-fast) var(--ease)",
});
const iconBtn: React.CSSProperties = { display: "inline-flex", alignItems: "center", justifyContent: "center", height: 28, minWidth: 28, padding: 0, cursor: "pointer", background: "transparent", border: "none", fontFamily: "var(--font-data)", fontSize: "var(--web-label)", letterSpacing: "0.12em" };
const eyebrow: React.CSSProperties = { fontFamily: "var(--font-data)", fontSize: "var(--web-label)", letterSpacing: "0.12em", color: "var(--text-faint)", textTransform: "uppercase" };
const viewBtn = (on: boolean): React.CSSProperties => ({ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 28, height: 28, padding: 0, cursor: "pointer", background: "transparent", border: "none", color: on ? "var(--pink-700)" : "var(--text-faint)", transition: "color var(--dur-fast) var(--ease)" });
const faint: React.CSSProperties = { fontFamily: "var(--font-data)", fontSize: "var(--web-label)", color: "var(--text-faint)" };

/** Sort direction: one arrow for the active sort, a faint up/down pair for the others. */
const SortArrow: React.FC<{ dir: SortDir | null }> = ({ dir }) => (
  <svg width="8" height="11" viewBox="0 0 8 11" fill="currentColor" aria-hidden="true" style={{ opacity: dir ? 1 : 0.45 }}>
    {dir !== "asc" && <path d={dir ? "M4 11L0 6.5h3V0h2v6.5h3z" : "M4 11L1 7.5h6z"} />}
    {dir !== "desc" && <path d={dir ? "M4 0L8 4.5H5V11H3V4.5H0z" : "M4 0L7 3.5H1z"} />}
  </svg>
);

/** A small, quiet pill for the card's edition (e.g. 1st / UED) from the sheet's edition column. */
const Edition: React.FC<{ e?: string }> = ({ e }) => (D.editionLabel(e) ? (
  <span style={{ display: "inline-block", boxSizing: "border-box", height: 14, marginLeft: 6, padding: "1px 4px 0", borderRadius: 3, border: "1px solid currentColor", fontSize: 9, lineHeight: "11px", letterSpacing: "0.04em", color: "var(--text-faint)", verticalAlign: "middle", textAlign: "center" }}>{D.editionLabel(e)}</span>
) : null);

/** Personal: the difference between today's price and what you paid, green when up, red when down. */
const PaidLine: React.FC<{ paid: number; value: number }> = ({ paid, value }) => {
  const d = value - paid, pct = paid > 0 ? (d / paid) * 100 : null;
  return (
    <span title={`paid ${fmtUSD(paid)}`} style={{ marginTop: -4, fontFamily: "var(--font-data)", fontSize: "var(--web-label)", fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", color: d >= 0 ? "#22a06b" : "#e5484d" }}>
      {d >= 0 ? "▲ +" : "▼ −"}{fmtUSD(Math.abs(d))} ({fmtPct(pct)}) <span style={{ color: "var(--text-faint)", fontWeight: 400 }}>P/L</span>
    </span>
  );
};

const Change: React.FC<{ pct: number | null; size?: string }> = ({ pct, size = "var(--web-small)" }) => (
  <span style={{ fontFamily: "var(--font-data)", fontSize: size, fontWeight: 600, color: pct !== null && pct > 0 ? "var(--text-accent)" : "var(--text-muted)" }}>
    {pct !== null && pct > 0 ? "▲ " : pct !== null && pct < 0 ? "▼ " : ""}{fmtPct(pct)}
  </span>
);

/* ---------- /stats/custom hub ---------- */

const field: React.CSSProperties = { boxSizing: "border-box", width: "100%", padding: "8px 10px", background: "var(--surface-card)", border: "1px solid var(--line-strong)", borderRadius: "var(--web-radius-sm)", fontFamily: "var(--font-data)", fontSize: "var(--web-small)", color: "var(--text-title)", outline: "none" };
const CERTS_HINT = "One cert per line. Add a grade after a cert for anything that isn't a PSA 10 (12345678 9), or several grades to list it once per grade (12345678 9 10).";
const errText = (e: Any) => (e && e.message === "cancelled" ? "" : (e && e.message) || "Couldn't save.");

/** Name, link id and certs, for a new list and for editing one. onSave throws to show an error. */
type ViewPw = { viewPassword?: string; removeViewPassword?: boolean; color: string };
// Theme colours for a list ("" = the site's pink); the wheel picks any other.
const SWATCHES: Array<[string, string]> = [["", "Pink"], ["#E5484D", "Red"], ["#F76B15", "Orange"], ["#D4A017", "Gold"], ["#30A46C", "Green"], ["#12A594", "Teal"], ["#0090FF", "Blue"], ["#8E4EC6", "Violet"], ["#6B7280", "Slate"]];
const swatch = (bg: string, on: boolean): React.CSSProperties => ({ width: 24, height: 24, borderRadius: "50%", padding: 0, cursor: "pointer", background: bg, border: "none", boxShadow: on ? "0 0 0 2px var(--surface-card), 0 0 0 4px var(--text-title)" : "inset 0 0 0 1px rgba(0,0,0,0.12)", flex: "0 0 auto" });

const ListForm: React.FC<{ name: string; id: string; text: string; submit: string; isNew?: boolean; locked?: boolean; color?: string; onSave: (name: string, id: string, items: CL.Item[], view: ViewPw) => Promise<void>; onCancel?: () => void }> = ({ name, id, text, submit, isNew, locked, color: color0 = "", onSave, onCancel }) => {
  const [color, setColor] = useState(color0);
  const [viewPw, setViewPw] = useState("");
  const [removePw, setRemovePw] = useState(false);
  const [n, setN] = useState(name);
  const [linkId, setLinkId] = useState(id);
  const [touched, setTouched] = useState(!isNew); // a new list's link follows its name until edited
  const [t, setT] = useState(text);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const items = useMemo(() => CL.parseCerts(t), [t]);
  const shownId = touched ? linkId : n.trim() ? CL.slugify(n) : "";
  const idOk = CL.ID_RE.test(shownId);
  const ready = items.length > 0 && idOk && !busy;
  const submitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true); setErr("");
    try { await onSave(n.trim() || "Untitled list", shownId, items, { color, ...(viewPw ? { viewPassword: viewPw } : removePw ? { removeViewPassword: true } : {}) }); } catch (x) { setErr(errText(x)); }
    setBusy(false);
  };
  return (
    <form onSubmit={submitForm} style={{ display: "grid", gap: 10 }}>
      <input value={n} onChange={(e) => setN(e.target.value)} placeholder="List name" aria-label="List name" maxLength={80} style={{ ...field, fontFamily: "var(--font-body)" }} />
      {/* link and view password: one row when there's room */}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <label style={{ ...field, flex: "1 1 280px", width: "auto", display: "flex", alignItems: "center", gap: 0, padding: 0, overflow: "hidden" }}>
          <span style={{ padding: "8px 0 8px 10px", color: "var(--text-faint)", whiteSpace: "nowrap" }}>/stats/custom/#</span>
          <input value={shownId} onChange={(e) => { setTouched(true); setLinkId(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 40)); }} placeholder="list-link" aria-label="Link"
            style={{ flex: 1, minWidth: 0, padding: "8px 10px 8px 0", border: "none", outline: "none", background: "transparent", font: "inherit", color: "var(--text-title)" }} />
        </label>
        <div style={{ flex: "1 1 280px", display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          <input type="password" value={viewPw} onChange={(e) => { setViewPw(e.target.value); setRemovePw(false); }} aria-label="View password" autoComplete="new-password"
            placeholder={locked && !removePw ? "View password set · type to change" : "View password (optional)"}
            style={{ ...field, flex: 1, minWidth: 0 }} />
          {locked && !viewPw && <button type="button" onClick={() => setRemovePw(!removePw)} style={pill(removePw)}>{removePw ? "Will remove" : "Remove"}</button>}
        </div>
      </div>
      <div role="radiogroup" aria-label="Theme colour" style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span style={{ ...faint, marginRight: 2 }}>Colour</span>
        {SWATCHES.map(([c, label]) => (
          <button key={label} type="button" role="radio" aria-checked={color.toLowerCase() === c.toLowerCase()} aria-label={label} title={label} onClick={() => setColor(c)} style={swatch(c || "#FF4D9D", color.toLowerCase() === c.toLowerCase())} />
        ))}
        {/* the colour wheel: any colour */}
        <label title="Pick any colour" style={{ ...swatch("conic-gradient(red, yellow, lime, cyan, blue, magenta, red)", !!color && !SWATCHES.some(([c]) => c.toLowerCase() === color.toLowerCase())), position: "relative", overflow: "hidden" }}>
          <input type="color" value={color || "#FF4D9D"} onChange={(e) => setColor(e.target.value)} aria-label="Pick any colour"
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0, cursor: "pointer", border: "none", padding: 0 }} />
        </label>
        {color && !SWATCHES.some(([c]) => c.toLowerCase() === color.toLowerCase()) && <span style={{ ...faint, display: "inline-flex", alignItems: "center", gap: 6 }}><span style={{ width: 12, height: 12, borderRadius: "50%", background: color }} />{color.toUpperCase()}</span>}
      </div>
      <textarea value={t} onChange={(e) => setT(e.target.value)} placeholder={"12345678\n87654321 9"} aria-label="Certs" rows={8} style={{ ...field, resize: "vertical", lineHeight: 1.5 }} />
      <div style={{ ...faint, lineHeight: 1.5 }}>{CERTS_HINT}</div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <button type="submit" disabled={!ready} style={{ ...pill(true), opacity: ready ? 1 : 0.5, cursor: ready ? "pointer" : "default" }}>{busy ? "Saving…" : submit}</button>
        {onCancel && <button type="button" onClick={onCancel} style={pill(false)}>Cancel</button>}
        <span style={faint}>{items.length} cert{items.length === 1 ? "" : "s"}{items.some((it) => it.grade !== 10) ? ` · ${items.filter((it) => it.grade !== 10).length} below PSA 10` : ""}{shownId && !idOk ? " · the link needs a–z, 0–9 or dashes" : ""}</span>
      </div>
      {err && <div role="alert" style={{ ...faint, color: "var(--text-accent)" }}>{err}</div>}
    </form>
  );
};

const CustomHub: React.FC<{ theme: string; setTheme: (t: string) => void; narrow: boolean; lists: CL.List[]; status: "cached" | "live" | "error"; missing: string; setLists: (l: CL.List[]) => void; open: (id: string) => void; unlocked: boolean; toggleLock: () => void }> = ({ theme, setTheme, narrow, lists, status, missing, setLists, open, unlocked, toggleLock }) => {
  const [adding, setAdding] = useState(false);
  const [legacy, setLegacy] = useState<CL.List[]>(() => CL.readLegacy());
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  // Refresh all (unlocked only): every list fresh from ALT, one after another; the lists password
  // skips each list's cooldown.
  const [allRun, setAllRun] = useState<{ done: number; total: number; failed: string[]; finished: boolean } | null>(null);
  const refreshAll = async () => {
    const todo = lists.filter((l) => !l.hidden);
    if (!todo.length || (allRun && !allRun.finished)) return;
    const failed: string[] = [];
    setErr("");
    setAllRun({ done: 0, total: todo.length, failed, finished: false });
    for (let i = 0; i < todo.length; i++) {
      try {
        const { snap } = await CL.refreshSnapshot(todo[i].id, "all");
        if (snap.errors && snap.errors.length) failed.push(todo[i].name);
      } catch (e) { failed.push(todo[i].name); }
      setAllRun({ done: i + 1, total: todo.length, failed: [...failed], finished: false });
    }
    setAllRun({ done: todo.length, total: todo.length, failed, finished: true });
    D.trackEvent("custom_refresh_all", { lists: todo.length, failed: failed.length });
    CL.fetchLists().then(setLists).catch(() => {}); // names found by the refreshes
  };
  useEffect(() => { document.title = "mew cards · custom lists"; D.trackEvent("custom_hub_view"); }, []);
  const names = CL.knownNames();
  const pad = narrow ? 16 : 32;
  const upload = async () => {
    setBusy(true); setErr("");
    try {
      let all = lists;
      for (const l of legacy) {
        const taken = new Set(all.map((x) => x.id));
        let id = CL.slugify(l.name);
        for (let k = 2; taken.has(id); k++) id = `${CL.slugify(l.name).slice(0, 36)}-${k}`;
        all = await CL.saveList({ ...l, id }, { isNew: true });
      }
      setLists(all); CL.clearLegacy(); setLegacy([]);
    } catch (e) { setErr(errText(e)); }
    setBusy(false);
  };
  return (
    <div data-theme={theme} style={{ minHeight: "100vh", background: "var(--surface-page)", color: "var(--text-body)", fontFamily: "var(--font-body)" }}>
      <VersionTag />
      <div style={{ maxWidth: 1200, margin: "0 auto", padding: `${narrow ? 20 : 28}px ${pad}px 64px`, boxSizing: "border-box" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 4 }}>
            {lockBtn(unlocked, toggleLock)}
            <button type="button" onClick={() => setTheme(theme === "dark" ? "light" : "dark")} data-hover-pink="1" style={iconBtn} aria-label="Toggle theme">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.5.4.8 1 .9 1.6h5.2c.1-.6.4-1.2.9-1.6A6 6 0 0 0 12 3Z" /></svg>
            </button>
          </div>
        </div>
        <h1 style={{ margin: "14px 0 0", fontFamily: "var(--font-body)", fontWeight: 700, fontSize: narrow ? "var(--web-h2)" : "var(--web-h1)", lineHeight: "var(--web-leading-tight)", color: "var(--text-title)" }}>Custom lists</h1>
        {missing && status !== "cached" && <div role="alert" style={{ ...faint, marginTop: 10, color: "var(--text-accent)" }}>There's no list at #{missing}.</div>}
        {status === "error" && <div role="alert" style={{ ...faint, marginTop: 10, color: "var(--text-accent)" }}>Couldn't load the lists{lists.length ? ", showing the last copy seen here" : ""}. Refresh to try again.</div>}

        <div style={{ marginTop: narrow ? 24 : 36, display: "flex", alignItems: "center", gap: 8, paddingBottom: 12, borderBottom: "1px solid var(--line-hairline)" }}>
          <span style={eyebrow}>{status === "cached" && !lists.length ? "Loading…" : `${lists.length} list${lists.length === 1 ? "" : "s"}`}</span>
          {unlocked && allRun && <span style={faint}>{allRun.finished ? `refreshed ${allRun.total - allRun.failed.length} of ${allRun.total}` : `refreshing ${allRun.done + 1} of ${allRun.total}…`}</span>}
          {unlocked && lists.some((l) => !l.hidden) && <button type="button" disabled={!!allRun && !allRun.finished} onClick={refreshAll} style={{ ...pill(false), marginLeft: "auto", opacity: allRun && !allRun.finished ? 0.6 : 1 }}>{allRun && !allRun.finished ? "Refreshing…" : "Refresh all"}</button>}
          {unlocked && !adding && <button type="button" onClick={async () => { setErr(""); try { await CL.checkPassword(); setAdding(true); } catch (e) { setErr(errText(e)); } }} style={{ ...pill(true), marginLeft: lists.some((l) => !l.hidden) ? 0 : "auto" }}>+ New list</button>}
        </div>
        {unlocked && allRun && allRun.finished && allRun.failed.length > 0 && <div role="alert" style={{ ...faint, marginTop: 10, color: "var(--text-accent)" }}>Some certs couldn't be fetched in: {allRun.failed.join(", ")}. Open the list and press Refresh to try again.</div>}
        {unlocked && legacy.length > 0 && (
          <div style={{ ...faint, marginTop: 12, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            {legacy.length} list{legacy.length === 1 ? "" : "s"} saved only in this browser ({legacy.map((l) => l.name).join(", ")})
            <button type="button" disabled={busy} onClick={upload} style={pill(false)}>{busy ? "Adding…" : "Add to the lists"}</button>
            <button type="button" onClick={() => { if (window.confirm("Forget the lists saved only in this browser?")) { CL.clearLegacy(); setLegacy([]); } }} style={pill(false)}>Discard</button>
          </div>
        )}
        {err && <div role="alert" style={{ ...faint, marginTop: 10, color: "var(--text-accent)" }}>{err}</div>}
        {unlocked && adding && (
          <section style={{ marginTop: 16, padding: narrow ? 16 : 24, background: "var(--surface-card)", border: "1px solid var(--line-hairline)", borderRadius: "var(--web-radius)" }}>
            <div style={{ ...eyebrow, marginBottom: 10 }}>New list</div>
            <ListForm name="" id="" text="" submit="Create list" isNew onCancel={() => setAdding(false)}
              onSave={async (name, id, items, view) => {
                const all = await CL.saveList({ id, name, items, at: Date.now(), ...view }, { isNew: true });
                setLists(all);
                D.trackEvent("custom_list_create", { certs: items.length });
                open(id);
              }} />
          </section>
        )}
        <div style={{ marginTop: 16, display: "grid", gap: narrow ? 10 : 14, gridTemplateColumns: `repeat(auto-fill, minmax(${narrow ? 260 : 300}px, 1fr))` }}>
          {lists.map((l) => {
            const seen = [...new Set(l.items.map((it) => names[it.cert] || it.name).filter(Boolean))] as string[];
            return (
              <div key={l.id} style={{ position: "relative", minWidth: 0 }}>
                <a href={`#${l.id}`} onClick={(e) => { e.preventDefault(); open(l.id); }}
                  style={{ display: "flex", flexDirection: "column", gap: 6, height: "100%", boxSizing: "border-box", padding: 14, textDecoration: "none", background: "var(--surface-card)", border: "1px solid var(--line-hairline)", borderRadius: "var(--web-radius)" }}>
                  <span style={{ fontWeight: 600, fontSize: "var(--web-body)", color: "var(--text-title)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", paddingRight: 28 }}>{l.name}</span>
                  {l.summary && (l.summary.salesN > 0 || l.summary.altN > 0) && (
                    <span title={`ALT value ${fmtUSD(l.summary.alt)} · updated ${ago(l.summary.at)}`} style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                      <span style={{ fontFamily: "var(--font-display)", fontWeight: 600, fontSize: "var(--web-h3)", color: "var(--text-title)" }}>{fmtUSD(l.summary.salesN ? l.summary.sales : l.summary.alt)}</span>
                      <span style={faint}>{l.summary.salesN ? `${l.summary.salesN} priced by last sale` : "ALT value"}</span>
                    </span>
                  )}
                  <span style={{ fontFamily: "var(--font-data)", fontSize: "var(--web-label)", color: l.color || "var(--pink-700)", display: "flex", alignItems: "center", gap: 6 }}>
                    {l.locked && <Lock />}#{l.id} · {l.hidden ? l.count || 0 : l.items.length} cert{(l.hidden ? l.count : l.items.length) === 1 ? "" : "s"}
                  </span>
                  {seen.length > 0 && <span style={{ ...faint, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{seen.slice(0, 6).join(" · ")}</span>}
                </a>
                {unlocked && <button type="button" data-hover-pink="1" onClick={async () => {
                  if (!window.confirm(`Delete "${l.name}"? This removes it for everyone.`)) return;
                  setErr("");
                  try { setLists(await CL.deleteList(l.id)); } catch (e) { setErr(errText(e)); }
                }} aria-label={`Delete ${l.name}`} title="Delete list"
                  style={{ position: "absolute", top: 10, right: 10, width: 28, height: 28, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", background: "none", border: "none", padding: 0, color: "var(--text-faint)" }}><Trash /></button>}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

/* ---------- page ---------- */

export default function StatsPage() {
  // /stats/custom: the hub (no hash) or a list (#<id>). The lists come from /api/lists (shown
  // from the copy last seen here until they arrive).
  const custom = /^\/stats\/custom(\/|$)/.test(location.pathname);
  const idFromHash = () => { try { return decodeURIComponent(location.hash.replace(/^#/, "")); } catch (e) { return ""; } };
  const [lists, setLists] = useState<CL.List[]>(() => (custom ? CL.readCached() : []));
  const [listsStatus, setListsStatus] = useState<"cached" | "live" | "error">("cached");
  const [hashId, setHashId] = useState(() => (custom ? idFromHash() : ""));
  const clist = useMemo(() => (custom && hashId ? lists.find((l) => l.id === hashId) || null : null), [lists, hashId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);
  // Editing custom lists (new list, edit, delete, copy link) is unlocked with the lists password.
  const [unlocked, setUnlocked] = useState(() => custom && CL.isUnlocked());
  const toggleLock = async () => {
    if (unlocked) { CL.lockEditing(); setUnlocked(false); setEditing(false); return; }
    try {
      await CL.checkPassword();
      setUnlocked(true); setSnapMsg("");
      if (clist && !clist.hidden) CL.fetchSnapshot(clist.id).then((s2) => fillPsa(clist, s2)).catch(() => {});
      CL.fetchLists().then(setLists).catch(() => {}); // locked lists come back in full now
      D.trackEvent("custom_unlock");
    } catch (e) { const m = errText(e); if (m) setSnapMsg(m); }
  };
  // PSA's details for custom certs that aren't in the sheet (year, set, number…).
  const [psa, setPsa] = useState<{ info: Record<string, CL.CertInfo>; token: boolean; limited: boolean; problem?: { status: number; text: string } | null; photosRefused?: { status: number; text: string } | null } | null>(null);
  // A custom list's data is the copy saved on the server (/api/snapshot): viewing never calls ALT,
  // only Refresh does. snapAt = when it was fetched.
  const [snapAt, setSnapAt] = useState<number | null>(null);
  const [snapBusy, setSnapBusy] = useState(false);
  const [snapMsg, setSnapMsg] = useState("");
  const fillMissing = useRef<string | null>(null); // list just made or edited: fetch its new certs
  // A list with a view password, not yet opened here: the password box.
  const [unlockPw, setUnlockPw] = useState("");
  const [unlockErr, setUnlockErr] = useState("");
  const showUnlocked = (l: CL.List) => setLists((cur) => cur.map((x) => (x.id === l.id ? l : x)));
  const [theme, setTheme] = useState<string>(() => (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
  // Custom lists are English only (their names come from ALT / PSA); /stats keeps the EN / JA toggle.
  const [lang, setLang] = useState<"EN" | "JP">(() => (!/^\/stats\/custom(\/|$)/.test(location.pathname) && /^ja\b/i.test(navigator.language || "") ? "JP" : "EN"));
  const [mode, setModeState] = useState<Mode>(() => { try { return localStorage.getItem(MODE_KEY) === "alt" ? "alt" : "sales"; } catch (e) { return "sales"; } });
  const [narrow, setNarrow] = useState(() => window.innerWidth < 700);
  const [phase, setPhase] = useState<"checking" | "password" | "loading" | "ready" | "error">("checking");
  const [pw, setPw] = useState("");
  const [cards, setCards] = useState<Any[]>([]);
  const [hist, setHist] = useState<Map<string, Any>>(new Map());
  const [histDone, setHistDone] = useState(false);
  const [diag, setDiag] = useState<Any>(null);
  const [sheets, setSheets] = useState<Any>({});
  const [range, setRange] = useState<number>(() => readPref("mew_stats_range", 365, (v) => RANGES.some((r) => r[1] === v)));
  const [sort, setSort] = useState<SortKey>(() => readPref("mew_stats_sort", "value" as SortKey, (v) => (SORTS as readonly string[]).includes(v)));
  const [selected, setSelected] = useState<string | null>(null);
  const [allSales, setAllSales] = useState(false);
  // Same scopes and defaults as the catalog: Japanese Mew on, Cameo and Intl (Unique tab) off.
  const [scope, setScope] = useState(() => readPref("mew_stats_scope", { mew: true, cameo: false, intl: false }, (v) => !!v && ["mew", "cameo", "intl"].every((k) => typeof v[k] === "boolean")));
  // "all" = every card at PSA 10; "personal" = cards with a PSA grade in the sheet's pc column,
  // each valued at the grade you own.
  const [list, setList] = useState<"all" | "personal">(() => (custom ? "all" : readPref("mew_stats_list", "all" as "all" | "personal", (v) => v === "all" || v === "personal")));
  useEffect(() => { if (!custom) savePref("mew_stats_list", list); setSelected(null); }, [list]); // eslint-disable-line react-hooks/exhaustive-deps
  const [histP, setHistP] = useState<Map<string, Any>>(new Map());
  const [histPDone, setHistPDone] = useState(false);
  const [pTotal, setPTotal] = useState(0); // personal (non-10) certs to fetch
  // Exchange rates for what you paid (column B), loaded for the currencies your owned cards use.
  const [fx, setFx] = useState<Fx>(null);
  const [fxFailed, setFxFailed] = useState(false);
  // Saved ALT data: when the last full refresh finished, and whether one is running now.
  const [altAt, setAltAt] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // Background updates still running after the page opened (old data, the sheet, a full refresh):
  // the weekly poster waits for them, so it's drawn from settled data.
  const [bgJobs, setBgJobs] = useState(0);
  const track = (p: Promise<unknown>) => { setBgJobs((n) => n + 1); p.finally(() => setBgJobs((n) => n - 1)); };
  const altJob = useRef<{ certs: string[]; pairs: Array<{ cert: string; grade: number }> } | null>(null);
  const [imgs, setImgs] = useState<{ done: number; total: number; finished: boolean }>({ done: 0, total: 0, finished: false });
  const [diagP, setDiagP] = useState<Any>(null);
  const [view, setView] = useState<"grid" | "list">(() => readPref("mew_stats_view", "grid" as "grid" | "list", (v) => v === "grid" || v === "list"));
  useEffect(() => { savePref("mew_stats_view", view); }, [view]);
  useEffect(() => { savePref("mew_stats_range", range); }, [range]);
  const [dir, setDir] = useState<SortDir>(() => readPref("mew_stats_dir", SORT_START[sort], (v) => v === "asc" || v === "desc"));
  const [q, setQ] = useState("");
  useEffect(() => { savePref("mew_stats_sort", sort); }, [sort]);
  useEffect(() => { if (list !== "personal" && sort === "paid") { setSort("value"); setDir(SORT_START.value); } }, [list, sort]);
  useEffect(() => { savePref("mew_stats_dir", dir); }, [dir]);
  // Click the active sort to flip its direction; a new sort starts in its natural direction.
  const pickSort = (k: SortKey) => {
    if (k === sort) setDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSort(k); setDir(SORT_START[k]); }
  };
  useEffect(() => { savePref("mew_stats_scope", scope); }, [scope]);
  // The weekly poster is a view of this page (#weekly), so it reuses the password and loaded data.
  const [weekly, setWeekly] = useState(() => location.hash === "#weekly");
  useEffect(() => {
    const on = () => setWeekly(location.hash === "#weekly");
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  // Only step back when this page load opened the weekly view itself: history.state survives a
  // reload, and going "back" across a reload would load the whole page again.
  const openedHere = useRef(false);
  const closeWeekly = () => {
    if (openedHere.current && history.state && history.state.fromStats) { openedHere.current = false; history.back(); }
    else { history.replaceState(null, "", location.pathname + location.search); setWeekly(false); }
  };
  const openWeekly = (e: React.MouseEvent) => {
    e.preventDefault();
    history.pushState({ fromStats: true }, "", "#weekly");
    openedHere.current = true;
    setWeekly(true);
  };

  // Hidden cards: saved in the sheet's "Hidden" tab (shared across devices), left out of the
  // grid and totals. null = the deployed Apps Script doesn't support hiding yet.
  const [hiddenLists, setHiddenLists] = useState<{ all: Set<string>; personal: Set<string> } | null>(null);
  const hiddenSet = hiddenLists ? hiddenLists[list] : null;
  const [saveErr, setSaveErr] = useState("");
  const pwRef = useRef("");
  const toggleHidden = async (cert: string, label: string, hide: boolean) => {
    if (!hiddenSet) return;
    let password = pwRef.current;
    if (!password) {
      const p = window.prompt("Site password, to save hidden cards:");
      if (!p) return;
      password = p;
    }
    // Optimistic: flip just this cert now, and only undo this cert if the save fails, so quick
    // successive changes can't overwrite each other.
    const which = list;
    const flip = (on: boolean) => setHiddenLists((cur) => {
      if (!cur) return cur;
      const n = new Set(cur[which]); if (on) n.add(cert); else n.delete(cert);
      return { ...cur, [which]: n };
    });
    flip(hide);
    setSaveErr("");
    if (hide && selected === cert) setSelected(null);
    try {
      await D.setCardHidden(password, cert, hide, label, which);
      pwRef.current = password;
      D.trackEvent("stats_hide", { hide, list: which });
    } catch (e: Any) {
      flip(!hide);
      if (e && e.message === "auth") { pwRef.current = ""; setSaveErr("Wrong password, so that change wasn't saved."); }
      else setSaveErr(`Couldn't save that change: ${(e && e.message) || "error"}`);
    }
  };
  const toggleScope = (k: "mew" | "cameo" | "intl") => {
    D.trackEvent("filter_toggle", { filter: k, active: !scope[k], page: "stats" });
    setScope({ ...scope, [k]: !scope[k] });
  };

  const setMode = (m: Mode) => {
    setModeState(m);
    try { localStorage.setItem(MODE_KEY, m); } catch (e) {}
    D.trackEvent("stats_mode", { mode: m });
  };

  useEffect(() => { if (custom) return; document.title = "mew cards · stats"; D.trackEvent("stats_page_view"); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (clist) document.title = `${clist.name} · mew cards`; }, [clist]);
  useEffect(() => { document.documentElement.setAttribute("data-theme", theme); }, [theme]);
  useEffect(() => { setAllSales(false); }, [selected, mode]);
  useEffect(() => {
    const on = () => setNarrow(window.innerWidth < 700);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);

  /**
   * Too old to trust: the Worker flagged it stale, or the data it holds was fetched from ALT more
   * than 6h ago (the Worker doesn't always flag old copies, so the age is checked here too).
   */
  const OLD_MS = 6 * 60 * 60 * 1000;
  // What the last background refresh of old data did (shown in the Data check).
  const [oldRun, setOldRun] = useState<{ asked: number; got: number; newer: number; unusable: number } | null>(null);
  const isOld = (r: Any) => !!r && (r.cache === "stale" || (r.cachedAt && Date.now() - Date.parse(r.cachedAt) > OLD_MS));
  /** On every load (in the background): fetch fresh from ALT any card whose data is too old. */
  const refreshOld = async (have10: Map<string, Any>, haveP: Map<string, Any>, pairs: Array<{ cert: string; grade: number }>) => {
    const old10 = [...have10].filter(([, r]) => isOld(r)).map(([c]) => c);
    const oldP = pairs.filter((p) => isOld(haveP.get(p.cert)));
    if (!old10.length && !oldP.length) { setOldRun({ asked: 0, got: 0, newer: 0, unusable: 0 }); return; }
    const tally = { asked: old10.length + oldP.length, got: 0, newer: 0, unusable: 0 };
    const count = (got: Map<string, Any>, before: (c: string) => Any) => got.forEach((r, c) => {
      tally.got++;
      if (!AC.keepable(r)) tally.unusable++;
      else if (r.cachedAt && (!before(c) || !before(c).cachedAt || Date.parse(r.cachedAt) > Date.parse(before(c).cachedAt))) tally.newer++;
    });
    try {
      if (old10.length) {
        const got = await D.fetchAltHistories(old10, null, { fresh: true });
        count(got, (c) => have10.get(c));
        setHist((cur) => { const n = new Map(cur); got.forEach((r, c) => { if (AC.keepable(r)) n.set(c, r); }); return n; });
        await AC.save(got, 10);
      }
      if (oldP.length) {
        const gradeOf = new Map(oldP.map((p) => [p.cert, p.grade]));
        const got = await D.fetchAltByGrade(oldP, null, { fresh: true });
        count(got, (c) => haveP.get(c));
        setHistP((cur) => { const n = new Map(cur); got.forEach((r, c) => { if (AC.keepable(r)) n.set(c, r); }); return n; });
        await AC.save(got, (c) => gradeOf.get(c) || 10);
      }
    } catch (e) { console.error(e); }
    setOldRun(tally);
  };

  /**
   * Fetch every cert's ALT data again (in the background) and save it. The Worker keeps its own
   * 12h copy: "Refresh now" (force) asks it to go to ALT for everything; the automatic 12h
   * refresh takes the Worker's copy and only forces the ones it reports as stale.
   */
  const refreshAlt = async (force = false) => {
    const job = altJob.current;
    if (!job || refreshing) return;
    setRefreshing(true);
    const withStale = async (first: Map<string, Any>, again: (stale: string[]) => Promise<Map<string, Any>>) => {
      const stale = [...first].filter(([, r]) => isOld(r)).map(([c]) => c);
      if (force || !stale.length) return first;
      const fresh = await again(stale);
      const out = new Map(first);
      fresh.forEach((r, c) => { if (AC.keepable(r)) out.set(c, r); });
      return out;
    };
    try {
      const d10 = await withStale(
        await D.fetchAltHistories(job.certs, (_m, d) => setDiag({ ...d, errors: [...d.errors] }), { fresh: force }),
        (stale) => D.fetchAltHistories(stale, null, { fresh: true }));
      // Keep the saved result for any cert this refresh couldn't get.
      setHist((cur) => { const n = new Map(cur); d10.forEach((r, c) => { if (AC.keepable(r) || !n.has(c)) n.set(c, r); }); return n; });
      const gradeOf = new Map(job.pairs.map((p) => [p.cert, p.grade]));
      const dP = job.pairs.length ? await withStale(
        await D.fetchAltByGrade(job.pairs, (_m, d) => setDiagP({ ...d, errors: [...d.errors] }), { fresh: force }),
        (stale) => D.fetchAltByGrade(job.pairs.filter((p) => stale.includes(p.cert)), null, { fresh: true })) : new Map<string, Any>();
      setHistP((cur) => { const n = new Map(cur); dP.forEach((r, c) => { if (AC.keepable(r) || !n.has(c)) n.set(c, r); }); return n; });
      const at = Date.now();
      await AC.save(dP, (c) => gradeOf.get(c) || 10);
      await AC.save(d10, 10, custom ? undefined : at); // a custom list isn't the stats page's full refresh
      if (!custom) setAltAt(at);
    } catch (e) { console.error(e); }
    setRefreshing(false);
  };

  /**
   * The sheet through Apps Script: slow (seconds) and rate-limited, so retried a couple of times
   * (an empty result counts as a failure). Throws Error("auth") on a wrong password.
   */
  const fetchSheet = async (password: string) => {
    for (let attempt = 0; ; attempt++) {
      try {
        const cards = await D.fetchAllSheets(password, { forStats: true });
        if (cards.length) {
          // A response without the hidden lists (the script's older fallback path) keeps the saved ones.
          let hidden = D.sheetExtras.hidden;
          if (!hidden) { const prev = await AC.readSheet(); if (prev && prev.hidden) hidden = prev.hidden; }
          const v = { cards, hidden, diag: { ...D.sheetDiag } };
          AC.saveSheet(v);
          return v;
        }
        if (attempt >= 2) return { cards, hidden: D.sheetExtras.hidden, diag: { ...D.sheetDiag } };
      } catch (e: Any) {
        if ((e && e.message === "auth") || attempt >= 2) throw e;
      }
      await new Promise((r) => setTimeout(r, attempt ? 4000 : 1500));
    }
  };
  const applySheet = (v: { cards: Any[]; hidden: Any; diag: Any }) => {
    setCards(v.cards);
    setSheets(v.diag || {});
    const hl = v.hidden;
    setHiddenLists(hl ? { all: new Set(hl.all), personal: new Set(hl.personal) } : null);
  };
  // Custom-list cards carry their own grade (customGrade); only the PSA 10s go in the main pass.
  const gradeOfCard = (c: Any) => (c.customGrade !== undefined ? c.customGrade : D.pcGrade(c));
  const certsOf = (all: Any[]) => {
    const certs = [...new Set(all.filter((c: Any) => c.customGrade === undefined || c.customGrade === 10).map((c: Any) => D.certOf(c)).filter(Boolean))] as string[];
    const pairs: Array<{ cert: string; grade: number }> = [];
    const seen = new Set<string>();
    for (const c of all) {
      const cert = D.certOf(c), g = gradeOfCard(c);
      if (!cert || !g || g === 10 || seen.has(cert)) continue;
      seen.add(cert); pairs.push({ cert, grade: g });
    }
    return { certs, pairs };
  };
  /**
   * After opening from the saved sheet: ask Apps Script for the current one in the background.
   * If it changed, show it and fetch ALT data for any certs that are new.
   */
  const refreshSheet = async (password: string, prev: string) => {
    let v: { cards: Any[]; hidden: Any; diag: Any };
    try { v = await fetchSheet(password); }
    catch (e: Any) {
      if (e && e.message === "auth") { rememberPw(""); AC.saveSheet(null); setPw(""); setPhase("password"); }
      return; // otherwise keep showing the saved sheet
    }
    if (!v.cards.length) return;
    setHiddenLists(v.hidden ? { all: new Set(v.hidden.all), personal: new Set(v.hidden.personal) } : null);
    if (JSON.stringify(v.cards) === prev) return;
    applySheet(v);
    const { certs, pairs } = certsOf(v.cards);
    altJob.current = { certs, pairs };
    const saved = await AC.readAll();
    const miss10 = certs.filter((c) => !saved.map.has(AC.keyOf(c, 10)));
    const missP = pairs.filter((p) => !saved.map.has(AC.keyOf(p.cert, p.grade)));
    setHist((cur) => { const n = new Map(cur); certs.forEach((c) => { const r = saved.map.get(AC.keyOf(c, 10)); if (r && !n.has(c)) n.set(c, r); }); return n; });
    setHistP((cur) => { const n = new Map(cur); pairs.forEach((p) => { const r = saved.map.get(AC.keyOf(p.cert, p.grade)); if (r) n.set(p.cert, r); }); return n; });
    try {
      if (miss10.length) {
        const got = await D.fetchAltHistories(miss10);
        await AC.save(got, 10);
        setHist((cur) => new Map([...cur, ...got]));
      }
      if (missP.length) {
        const gradeOf = new Map(missP.map((p) => [p.cert, p.grade]));
        const got = await D.fetchAltByGrade(missP);
        await AC.save(got, (c) => gradeOf.get(c) || 10);
        setHistP((cur) => new Map([...cur, ...got]));
      }
    } catch (e) { console.error(e); }
  };

  /**
   * A custom list as sheet rows: certs that are in your saved sheet bring that card's name,
   * number and image; the rest get ALT's name once their data is in.
   */
  const customSheet = async (cl: CL.List) => {
    const saved = await AC.readSheet();
    const mine = new Map<string, Any>();
    (saved ? saved.cards : []).forEach((c: Any) => String(c.certs || "").split(/[^A-Za-z0-9-]+/).forEach((t) => { if (t && !mine.has(t)) mine.set(t, c); }));
    const cards = cl.items.map((it) => {
      const c = mine.get(it.cert);
      const repeats = cl.items.filter((x) => x.cert === it.cert).length > 1;
      return { ...(c || {}), id: `custom-${it.cert}-${it.grade}`, certs: it.cert, customKey: `${it.cert}|${it.grade}`, customGrade: it.grade, showGrade: repeats, fromSheet: !!c, nameEN: (c && c.nameEN) || (c && c.nameJP ? "" : it.name || ""), paid: null, pc: "", isMew: true };
    });
    return { cards, hidden: null, diag: {} };
  };
  /** Show a list's saved copy: ALT results per cert at its grade, and PSA's year/set/number. */
  const showSnap = (cl: CL.List, snap: CL.Snap | null) => {
    // Keyed cert|grade (the cards' customKey), so one cert can be listed at several grades.
    const h = new Map<string, Any>();
    cl.items.forEach((it) => { const k = `${it.cert}|${it.grade}`, r = snap && snap.results[k]; if (r) h.set(k, D.checkResult(r, it.grade)); });
    setHist(h); setHistP(new Map());
    const pp = snap && snap.psaProblem;
    setPsa(snap ? { info: snap.psa || {}, token: !(pp && pp.text === "no-token"), limited: !!(pp && pp.status === 429), problem: pp && pp.text !== "no-token" ? pp : null, photosRefused: snap.psaPhotosRefused || null } : null);
    setSnapAt(snap ? snap.at : null);
    setCards((cur) => cur.map((c: Any) => {
      const i = snap && snap.psa && snap.psa[D.certOf(c) as string];
      if (!i || i.notFound) return c;
      // PSA's slab photo for any card without a picture; the details only for certs not in the sheet.
      const photo = !c.image && i.image ? { image: i.image, slab: true } : {};
      if (c.fromSheet) return { ...c, ...photo };
      return { ...c, number: c.number || i.number, year: c.year || i.year || undefined, set: c.set || [i.set, i.variety].filter(Boolean).join(" · "), psaSubject: i.subject, ...photo };
    }));
  };
  /** Fetch new data on the server: "all" for Refresh, "missing" for certs the copy doesn't have. */
  const refreshCustom = async (cl: CL.List, mode: "all" | "missing") => {
    setSnapBusy(true); setSnapMsg("");
    try {
      const { snap, cooldown } = await CL.refreshSnapshot(cl.id, mode);
      showSnap(cl, snap);
      fillPsa(cl, snap, mode === "all"); // Refresh also retries PSA now
      if (cooldown) setSnapMsg(`Refreshed less than 15 minutes ago, so this is the saved copy. Try again in ${cooldown} min.`);
      else if (snap.errors && snap.errors.length) setSnapMsg(`Some certs couldn't be fetched: ${[...new Set(snap.errors)].join("; ")}`);
      D.trackEvent("custom_list_refresh", { mode, cooldown: !!cooldown });
      CL.fetchLists().then(setLists).catch(() => {}); // names found by the refresh
    } catch (e: Any) { setSnapMsg(`Couldn't refresh: ${(e && e.message) || e}`); }
    setSnapBusy(false);
  };
  /**
   * PSA details still missing: looked up in this browser while editing is unlocked (PSA refuses
   * Cloudflare), then saved for everyone. Waits after PSA's daily limit or a refusal.
   */
  const fillPsa = (cl: CL.List, snap: CL.Snap | null, force = false) => {
    if (!CL.isUnlocked() || !snap || (!force && snap.psaRetryAt && Date.now() < snap.psaRetryAt)) return;
    CL.fillPsa(cl.id, [...new Set(cl.items.map((it) => it.cert))], snap.psa || {}).then((s2) => { if (s2) showSnap(cl, s2); }).catch(() => {});
  };
  const loadCustom = async (cl: CL.List) => {
    setPhase("loading");
    try {
      const [sheet, snap] = await Promise.all([customSheet(cl), CL.fetchSnapshot(cl.id).catch(() => null)]);
      applySheet(sheet);
      showSnap(cl, snap);
      setHistDone(true); setHistPDone(true); setImgs({ done: 0, total: 0, finished: true });
      setPhase("ready");
      // A list that's never been fetched, or was just made or edited: fetch the certs it lacks.
      const missing = cl.items.some((it) => !(snap && snap.results[`${it.cert}|${it.grade}`]));
      if (missing && (!snap || fillMissing.current === cl.id)) refreshCustom(cl, "missing");
      else if (snap) fillPsa(cl, snap);
      fillMissing.current = null;
    } catch (e) { console.error(e); setPhase("error"); }
  };
  const resetData = () => {
    setHist(new Map()); setHistP(new Map()); setHistDone(false); setHistPDone(false);
    setImgs({ done: 0, total: 0, finished: false }); setDiag(null); setDiagP(null); setOldRun(null); setSelected(null);
  };

  const load = async (password: string, cl?: CL.List) => {
    setPhase("loading");
    try {
      // The saved sheet opens the page at once (the current one is checked in the background,
      // below); with nothing saved, wait for Apps Script.
      // (Only for a password that has already worked here, or a public page.)
      const savedSheet = cl ? null : !password || password === savedPw() ? await AC.readSheet() : null;
      const sheet = cl ? await customSheet(cl) : savedSheet || (await fetchSheet(password));
      const all = sheet.cards;
      pwRef.current = password;
      if (password) rememberPw(password);
      applySheet(sheet);
      setPhase("ready");
      // Personal: owned PSA 10s reuse the grade-10 data; other owned grades are fetched at that grade.
      const { certs, pairs } = certsOf(all);
      altJob.current = { certs, pairs };
      // Saved ALT data (alt-cache): open from it, fetch only what it lacks (cards new to the sheet,
      // changed owned grades, earlier failures), and refresh everything in the background once
      // it's over 12h old. The loading screen waits only for what has to be fetched now.
      const saved = await AC.readAll();
      setAltAt(saved.at);
      const have10 = new Map<string, Any>(), haveP = new Map<string, Any>();
      certs.forEach((c) => { const r = saved.map.get(AC.keyOf(c, 10)); if (r) have10.set(c, r); });
      pairs.forEach((p) => { const r = saved.map.get(AC.keyOf(p.cert, p.grade)); if (r) haveP.set(p.cert, r); });
      const miss10 = certs.filter((c) => !have10.has(c));
      const missP = pairs.filter((p) => !haveP.has(p.cert));
      const first = !cl && have10.size === 0;
      setHist(have10);
      setDiag({ requests: 0, ok: 0, errors: [] });
      if (miss10.length) {
        try {
          const got = await D.fetchAltHistories(miss10, (m, d) => { setHist(new Map([...have10, ...m])); setDiag({ ...d, errors: [...d.errors] }); });
          got.forEach((r, c) => have10.set(c, r));
          setHist(new Map(have10));
          await AC.save(got, 10, first ? Date.now() : undefined);
        } catch (e) { console.error(e); }
      }
      setHistDone(true);
      setPTotal(missP.length);
      setHistP(haveP);
      setDiagP({ requests: 0, ok: 0, errors: [] });
      if (missP.length) {
        const gradeOf = new Map(missP.map((p) => [p.cert, p.grade]));
        try {
          const got = await D.fetchAltByGrade(missP, (m, d) => { setHistP(new Map([...haveP, ...m])); setDiagP({ ...d, errors: [...d.errors] }); });
          got.forEach((r, c) => haveP.set(c, r));
          setHistP(new Map(haveP));
          await AC.save(got, (c) => gradeOf.get(c) || 10);
        } catch (e) { console.error(e); }
      }
      setHistPDone(true);
      if (first) setAltAt(Date.now());
      else if (!cl && (saved.at === null || Date.now() - saved.at > AC.ALT_MAX_AGE)) track(refreshAlt()); // in the background
      else track(refreshOld(have10, haveP, pairs)); // anything over 6h old, fresh from ALT (in the background)
      // Card images too, so the grid (and the weekly poster) open fully drawn. A slow or broken
      // image gives up after 8s rather than holding the page.
      const urls = [...new Set(all.filter((c: Any) => D.certOf(c)).map((c: Any) => c.image).filter((u: Any) => typeof u === "string" && /^https?:/i.test(u)))] as string[];
      let done = 0;
      setImgs({ done: 0, total: urls.length, finished: false });
      await Promise.all(urls.map((u) => new Promise<void>((ok) => {
        const im = new Image();
        let over = false;
        const fin = () => { if (over) return; over = true; done++; setImgs({ done, total: urls.length, finished: false }); ok(); };
        const t = window.setTimeout(fin, 8000);
        im.onload = im.onerror = () => { window.clearTimeout(t); fin(); };
        im.src = u;
      })));
      // (counted before the page opens, so the weekly poster never catches a gap between jobs)
      if (savedSheet) track(refreshSheet(password, JSON.stringify(savedSheet.cards)));
      setImgs({ done: urls.length, total: urls.length, finished: true });
    } catch (e: Any) {
      if (e && e.message === "auth") { setPw(""); rememberPw(""); AC.saveSheet(null); setPhase("password"); }
      else { console.error(e); setPhase("error"); }
    }
  };

  // Custom lists: follow the hash (hub ⇄ a list), and load a list whenever its certs change.
  useEffect(() => {
    if (!custom) return;
    CL.fetchLists().then((l) => { setLists(l); setListsStatus("live"); }).catch(() => setListsStatus("error"));
    const on = () => { setHashId(idFromHash()); setEditing(false); };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const clistKey = clist ? JSON.stringify(clist.items.map((it) => [it.cert, it.grade])) : "";
  useEffect(() => {
    if (!custom || !clist) return;
    if (clist.hidden) {
      // Locked: open it with a view password remembered here, else ask (below).
      const pw = CL.savedViewPw(clist.id);
      if (pw) CL.openList(clist.id, pw).then(showUnlocked).catch(() => {});
      return;
    }
    resetData();
    setSnapMsg("");
    loadCustom(clist);
    D.trackEvent("custom_list_view", { certs: clist.items.length });
  }, [clistKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // Remember the names found, for the hub.
  useEffect(() => {
    if (!clist) return;
    const names = new Map<string, string>();
    cards.forEach((c: Any) => {
      const cert = D.certOf(c), r = c.customKey ? hist.get(c.customKey) : null;
      const n = c.nameEN || c.nameJP || (r && r.subject);
      if (cert && n) names.set(cert, n);
    });
    if (names.size) CL.rememberNames(names);
  }, [cards, hist, histP]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (custom) return;
    // Remembered password: go straight in (a wrong/changed one falls back to the password box).
    const remembered = savedPw();
    if (remembered) { load(remembered); return; }
    let cached: Any = null;
    try { cached = localStorage.getItem(STATS_CONFIG_KEY); } catch (e) {}
    if (cached === "private") setPhase("password");
    D.fetchConfig().then((cfg) => {
      // /stats needs a password when its own (StatsPasswordEnabled) or the catalog's is on;
      // the Apps Script checks the right one because stats requests carry for=stats.
      const need = !!(cfg && (cfg.statsPasswordEnabled || cfg.passwordEnabled));
      try { localStorage.setItem(STATS_CONFIG_KEY, need ? "private" : "public"); } catch (e) {}
      if (need) setPhase((p) => (p === "checking" ? "password" : p));
      else load("");
    }).catch(() => { if (cached !== "private") load(""); else setPhase("password"); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const name = (c: Any) => (lang === "JP" ? (c.nameJP || c.nameEN) : (c.nameEN || c.nameJP));
  const today = todayISO();
  useEffect(() => {
    const owned = cards.filter((c: Any) => c.paid && D.pcGrade(c) !== null);
    const curs = [...new Set(owned.map((c: Any) => c.paid.currency))].filter((c) => c !== "USD") as string[];
    if (!curs.length) { setFx({ rates: {}, dates: [] }); return; }
    const from = owned.map((c: Any) => c.paid.date).filter(Boolean).sort()[0] || shiftDate(todayISO(), 7);
    let live = true;
    loadFx(curs, from).then((f) => { if (!live) return; setFx(f); setFxFailed(!f); });
    return () => { live = false; };
  }, [cards]);

  // One row per cert (the sheet can list the same card in more than one tab).
  const rows = useMemo(() => {
    // A cert listed in more than one tab keeps every tab's scope flag.
    const byCert = new Map<string, Any>();
    const noCert: Any[] = [];
    const personal = list === "personal";
    const inScope = (c: Any) => (custom || (scope.mew && c.isMew) || (scope.cameo && c.isCameo) || (scope.intl && c.isIntl)) && (!personal || D.pcGrade(c) !== null);
    for (const c of cards) {
      const cert = D.certOf(c);
      if (!cert) { if (inScope(c)) noCert.push(c); continue; }
      // A custom list can hold one cert at several grades: each is its own card (customKey = cert|grade).
      const k = c.customKey || cert;
      const prev = byCert.get(k);
      if (!prev) byCert.set(k, { ...c });
      else if (!D.pcGrade(prev) && D.pcGrade(c)) prev.pc = c.pc;
      else { if (c.isMew) prev.isMew = true; if (c.isCameo) prev.isCameo = true; if (c.isIntl) prev.isIntl = true; }
    }
    const charted: Any[] = [], failed: Any[] = [], pending: Any[] = [], hiddenRows: Any[] = [];
    byCert.forEach((card0, k) => {
      if (!inScope(card0)) return;
      const cert = card0.customKey ? (D.certOf(card0) as string) : k;
      const grade = card0.customGrade !== undefined ? card0.customGrade : personal ? (D.pcGrade(card0) as number) : 10;
      const r = card0.customKey ? hist.get(card0.customKey) : grade === 10 ? hist.get(cert) : histP.get(cert);
      // A custom cert that isn't in the sheet goes by ALT's name for it (the PSA label's subject).
      let card = card0.nameEN || card0.nameJP ? card0 : { ...card0, nameEN: (r && r.subject) || card0.psaSubject || `Cert ${cert}` };
      // Set number, set / variety and year from ALT when the Worker sends them (they fill gaps only).
      if (r && (r.cardNumber || r.set || r.setName || r.year || r.variety) && (!card.number || !card.set || !card.year)) {
        card = { ...card, number: card.number || r.cardNumber || "", set: card.set || [r.set || r.setName, r.variety].filter(Boolean).join(" · "), year: card.year || Number(r.year) || undefined };
      }
      if (hiddenSet && hiddenSet.has(cert)) {
        const s = r ? seriesOf(r, mode) : [];
        hiddenRows.push({ card, cert, grade, value: s.length ? s[s.length - 1].value : null });
        return;
      }
      if (!r) { pending.push({ card, cert, grade }); return; }
      const series = seriesOf(r, mode);
      if (!series.length) {
        failed.push({ card, cert, grade, r, error: mode === "sales" ? (r.salesError || r.error || `no PSA ${grade} sales on ALT`) : (r.error || "no value history") });
        return;
      }
      const last = series[series.length - 1];
      const value = last.value;
      const start = range ? shiftDate(today, range) : series[0].date;
      const pts = series.filter((p) => p.date >= start);
      // The last sale/value before the range: the change is measured from it, and the chart
      // line comes in from the left edge toward the first point in the range. With nothing in
      // the range, the line runs flat across at that last value.
      let before: Pt | null = null;
      for (const p of series) { if (p.date < start) before = p; else break; }
      let lead: Pt | null = null, tail: Pt | null = null;
      if (before && !pts.length) {
        lead = { date: start, value: before.value };
        tail = { date: today, value: before.value };
      } else if (before) {
        const f = pts[0], ta = tsOf(before.date), tf = tsOf(f.date), ts = tsOf(start);
        lead = { date: start, value: tf > ta ? before.value + ((f.value - before.value) * (ts - ta)) / (tf - ta) : f.value };
      }
      // The price holds flat from the latest sale/value until today.
      if (pts.length && pts[pts.length - 1].date < today) tail = { date: today, value: pts[pts.length - 1].value };
      // Change needs something in the range; it's measured from the last point before the range
      // (however old), or from the range's first point when nothing comes before it.
      const base = before ? before.value : pts.length > 1 ? pts[0].value : null;
      const change = pts.length && base && base > 0 ? ((pts[pts.length - 1].value - base) / base) * 100 : null;
      const dchange = change === null || base === null ? null : pts[pts.length - 1].value - base; // in dollars
      const paid = personal ? paidUSD(fx, card.paid) : null; // what you paid, in USD
      charted.push({ card, cert, grade, r, pop: popOf(card, r), series, pts, lead, tail, last, value, change, dchange, paid, domain: [start, today] as [string, string] });
    });
    // Ascending comparators; cards with no change ("—") always go last.
    const cmp: Record<SortKey, (a: Any, b: Any) => number> = {
      value: (a, b) => a.value - b.value,
      change: (a, b) => (a.change ?? 0) - (b.change ?? 0),
      dchange: (a, b) => (a.dchange ?? 0) - (b.dchange ?? 0),
      paid: (a, b) => (a.vsPaid ?? 0) - (b.vsPaid ?? 0),
      release: (a, b) => D.releaseTs(a.card) - D.releaseTs(b.card),
      cert: (a, b) => Number(a.cert) - Number(b.cert) || String(a.cert).localeCompare(String(b.cert)),
      pop: (a, b) => (a.popN ?? 0) - (b.popN ?? 0),
    };
    const sign = dir === "asc" ? 1 : -1;
    // P/L (today's price minus what you paid) only exists on Personal; elsewhere sort by value.
    charted.forEach((x: Any) => { x.vsPaid = x.paid !== null && x.paid !== undefined ? x.value - x.paid : null; });
    const by: SortKey = (sort === "paid" && list !== "personal") || ((sort === "cert" || sort === "pop") && !custom) ? "value" : sort;
    const popN = (x: Any) => (x.pop && x.pop.p10 !== null && x.pop.p10 !== undefined ? x.pop.p10 : null);
    charted.forEach((x: Any) => { x.popN = popN(x); });
    const order = (a: Any, b: Any) => {
      const key = by === "dchange" ? "dchange" : by === "paid" ? "vsPaid" : by === "pop" ? "popN" : "change";
      if ((by === "change" || by === "dchange" || by === "paid" || by === "pop") && (a[key] === null) !== (b[key] === null)) return a[key] === null ? 1 : -1;
      return sign * cmp[by](a, b);
    };
    charted.sort(order);
    hiddenRows.sort((a, b) => name(a.card).localeCompare(name(b.card), "ja"));
    // Cards with nothing to chart (no sales / value history, or no cert) still show, after the
    // charted ones, with "—" for their numbers.
    const domain = [range ? shiftDate(today, range) : today, today] as [string, string];
    const nodata = [
      ...failed.map((x: Any) => ({ ...x, key: x.card.customKey || x.cert })),
      ...noCert.map((c: Any) => ({ card: c, cert: null, key: `nc-${c.id}`, grade: personal ? D.pcGrade(c) : 10, error: "no cert in the sheet" })),
    ].map((x: Any) => ({ ...x, pop: popOf(x.card, x.r), nodata: true, value: null, change: null, dchange: null, last: null, series: [], pts: [], lead: null, tail: null, domain, paid: personal ? paidUSD(fx, x.card.paid) : null }))
      .sort((a: Any, b: Any) => name(a.card).localeCompare(name(b.card), "ja"));
    // Sorted by cert or pop, the cards without prices follow the same order.
    // Sorted by cert or pop, every card goes in that one order, priced or not.
    const together = by === "cert" || by === "pop";
    if (together) nodata.forEach((x: Any) => { x.popN = popN(x); });
    charted.forEach((x: Any) => { x.key = x.card.customKey || x.cert; });
    return { charted, nodata, all: together ? [...charted, ...nodata].sort(order) : [...charted, ...nodata], pending, hidden: hiddenRows };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards, hist, histP, list, range, sort, dir, lang, mode, today, scope, hiddenSet, fx]);

  // Search box: filters the cards listed below (not the total).
  const matches = (x: Any) => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    const c = x.card;
    const hay = [c.nameEN, c.nameJP, c.number, c.set, c.year, c.rarity, x.cert, x.grade ? `PSA ${x.grade}` : ""].filter(Boolean).join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  };
  const shown = useMemo(() => rows.all.filter(matches), [rows, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const listed = rows.charted.length + rows.nodata.length;
  const shownPending = rows.pending.filter(matches);

  // Collection total: each card's value as of each day (its last sale, or ALT value), summed
  // over every charted card. Before a card's first data point it counts at that first value,
  // so cards don't appear as jumps and the line always ends at the headline total.
  const total = useMemo(() => {
    const series = rows.charted.map((x: Any) => x.series as Pt[]);
    const value = rows.charted.reduce((s: number, x: Any) => s + (x.value || 0), 0);
    if (!series.length) return { pts: [] as Pt[], backfilled: 0, value, start: today };
    const start = range ? shiftDate(today, range) : series.reduce((m: string, h: Pt[]) => (h[0].date < m ? h[0].date : m), today);
    const dates = new Set<string>([start, today]);
    series.forEach((h: Pt[]) => h.forEach((p) => { if (p.date > start && p.date <= today) dates.add(p.date); }));
    const sorted = [...dates].sort();
    const idx = series.map(() => 0), lastV = series.map((h: Pt[]) => h[0].value);
    const pts = sorted.map((date) => {
      let sum = 0;
      series.forEach((h: Pt[], k: number) => {
        while (idx[k] < h.length && h[idx[k]].date <= date) { lastV[k] = h[idx[k]].value; idx[k]++; }
        sum += lastV[k];
      });
      return { date, value: sum };
    });
    return { pts, backfilled: series.filter((h: Pt[]) => h[0].date > start).length, value, start };
  }, [rows, range, today]);

  const sel = selected ? [...rows.charted, ...rows.nodata].find((x: Any) => x.key === selected) : null;
  // Loading progress and the Data check count every cert, whatever the scope toggles show.
  const allCerts = useMemo(() => new Set(cards.filter((c: Any) => c.customGrade === undefined || c.customGrade === 10).map((c: Any) => D.certOf(c)).filter(Boolean)), [cards]);
  const totalCerts = allCerts.size;
  const loadedCerts = [...allCerts].filter((c) => hist.has(c as string)).length;
  const noScope = !scope.mew && !scope.cameo && !scope.intl;
  const sales = mode === "sales";

  // Age of the Worker's cached ALT data behind what's shown (its oldest and newest results).
  const workerAge = useMemo(() => {
    let lo = Infinity, hi = -Infinity;
    [hist, histP].forEach((m) => m.forEach((r: Any) => { const t = r && r.cachedAt ? Date.parse(r.cachedAt) : NaN; if (isFinite(t)) { lo = Math.min(lo, t); hi = Math.max(hi, t); } }));
    if (!isFinite(lo)) return "";
    return ago(hi) === ago(lo) ? `from ${ago(lo)}` : `from ${ago(hi)} to ${ago(lo)}`;
  }, [hist, histP]);
  // How fresh the prices on screen are (for the header): the newest fetch, and how many cards'
  // data is over 12h old.
  const freshness = useMemo(() => {
    let hi = -Infinity, old = 0;
    [hist, histP].forEach((m) => m.forEach((r: Any) => {
      const t = r && r.cachedAt ? Date.parse(r.cachedAt) : NaN;
      if (!isFinite(t)) return;
      hi = Math.max(hi, t);
      if (Date.now() - t > 12 * 3600e3) old++;
    }));
    return isFinite(hi) ? { newest: hi, old } : null;
  }, [hist, histP]);
  // Re-render each minute so "x min ago" stays true while the page is open.
  const [, setTick] = useState(0);
  useEffect(() => { const t = window.setInterval(() => setTick((n) => n + 1), 60000); return () => window.clearInterval(t); }, []);

  // The cards with the oldest data (for the Data check).
  const oldest = useMemo(() => {
    const byCert = new Map<string, Any>();
    cards.forEach((c: Any) => { const k = D.certOf(c); if (k && !byCert.has(k)) byCert.set(k, c); });
    const rows: Array<{ cert: string; card: Any; t: number }> = [];
    hist.forEach((r: Any, cert: string) => { const t = r && r.cachedAt ? Date.parse(r.cachedAt) : NaN; if (isFinite(t)) rows.push({ cert, card: byCert.get(cert), t }); });
    rows.sort((a, b) => a.t - b.t);
    return { over12: rows.filter((x) => Date.now() - x.t > 12 * 3600e3).length, list: rows.slice(0, 5) };
  }, [hist, cards]);

  // Personal: what the charted cards cost (in USD) against what they're worth now.
  const costs = useMemo(() => {
    const withPaid = rows.charted.filter((x: Any) => x.paid !== null && x.paid !== undefined);
    const paid = withPaid.reduce((a: number, x: Any) => a + x.paid, 0);
    const worth = withPaid.reduce((a: number, x: Any) => a + x.value, 0);
    return { n: withPaid.length, paid, worth };
  }, [rows]);
  if (custom && !clist && !(hashId && listsStatus === "cached")) {
    return <CustomHub theme={theme} setTheme={setTheme} narrow={narrow} lists={lists} status={listsStatus} missing={hashId} setLists={setLists} open={(id) => { location.hash = id; }} unlocked={unlocked} toggleLock={toggleLock} />;
  }

  if (custom && clist && clist.hidden) {
    const unlock = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!unlockPw) return;
      setUnlockErr("");
      try { showUnlocked(await CL.openList(clist.id, unlockPw)); setUnlockPw(""); }
      catch (x: Any) { setUnlockErr((x && x.message) || "Couldn't open it."); }
    };
    return (
      <Loader theme={theme} progress={0}>
        <form onSubmit={unlock} style={{ position: "absolute", top: "50%", left: 0, right: 0, marginTop: 72, display: "flex", flexDirection: "column", alignItems: "center", gap: 8, animation: "mewFadeUp 400ms var(--ease) both" }}>
          <span style={{ ...faint, color: "rgba(203, 151, 165, 0.9)" }}>{clist.name}</span>
          <input type="password" className="mew-gate-input" value={unlockPw} onChange={(e) => setUnlockPw(e.target.value)} aria-label="Password" autoFocus
            style={{ height: 30, width: 96, padding: "0 10px", boxSizing: "border-box", borderRadius: 6, textAlign: "center", fontFamily: "var(--font-body)", fontSize: 13, letterSpacing: "0.25em", textIndent: "0.25em", outline: "none" }} />
          {unlockErr && <span role="alert" style={{ ...faint, color: "rgba(203, 151, 165, 0.9)" }}>{unlockErr}</span>}
        </form>
      </Loader>
    );
  }

  /* ---------- gate: password, then loading until all ALT data is in ---------- */
  const allLoaded = histDone && histPDone && imgs.finished;
  if ((phase !== "ready" && phase !== "error") || (phase === "ready" && !allLoaded)) {
    // Sheets ≈ the first 8%; the rest follows the certs answered (main pass, then owned grades).
    const want = totalCerts + (histDone ? pTotal : 0);
    const got = Math.min(loadedCerts, totalCerts) + (histDone ? Math.min(histP.size, pTotal) : 0);
    // Images take the last 15%.
    const altPart = want ? got / want : histDone ? 1 : 0;
    const imgPart = imgs.total ? imgs.done / imgs.total : imgs.finished ? 1 : 0;
    const progress = phase === "ready" ? 8 + 77 * altPart + (histPDone ? 15 * imgPart : 0) : phase === "loading" ? 4 : 0;
    return (
      <Loader theme={theme} progress={progress}>
        {phase === "password" && (
          <form onSubmit={(e) => { e.preventDefault(); if (pw) load(pw); }} style={{ position: "absolute", top: "50%", left: 0, right: 0, marginTop: 72, display: "flex", justifyContent: "center", animation: "mewFadeUp 400ms var(--ease) both" }}>
            <input type="password" className="mew-gate-input" value={pw} onChange={(e) => setPw(e.target.value)} aria-label="Password" autoFocus
              style={{ height: 30, width: 96, padding: "0 10px", boxSizing: "border-box", borderRadius: 6, textAlign: "center", fontFamily: "var(--font-body)", fontSize: 13, letterSpacing: "0.25em", textIndent: "0.25em", outline: "none" }} />
          </form>
        )}
      </Loader>
    );
  }

  if (weekly) {
    return <><VersionTag /><WeeklyView cards={cards} hist={hist} hidden={hiddenLists ? hiddenLists.all : new Set<string>()} done={histDone} settled={bgJobs === 0 && !refreshing} mode={mode} setMode={setMode} lang={lang} onBack={closeWeekly} /></>;
  }

  const pad = narrow ? 16 : 32;
  // Personal adds a "P/L" column (today's price minus what you paid).
  const showPaid = list === "personal" && rows.charted.some((x: Any) => x.paid !== null && x.paid !== undefined);
  // PSA 10 / 9 pop columns when any card has pop (on phones the list scrolls sideways).
  const showPop = [...rows.charted, ...rows.nodata].some((x: Any) => x.pop);
  // No picture column when none of the cards shown has a picture.
  const anyImg = shown.some((x: Any) => x.card.image);
  const showCert = custom;
  const wideList = narrow && (showPop || showCert);
  const listCols = narrow ? `${anyImg ? "24px " : ""}${wideList ? "minmax(120px,1fr)" : "minmax(0,1fr)"} auto 64px${showPop ? " 64px 56px" : ""}${showCert ? " 84px" : ""}${showPaid ? " 76px" : ""}` : `${anyImg ? "28px " : ""}minmax(0,1fr) 96px 104px 80px${mode === "sales" ? " 104px" : ""}${showPop ? " 64px 64px" : ""}${showCert ? " 92px" : ""}${showPaid ? " 150px" : ""}`;
  const noMatch = q.trim() && listed > 0 && shown.length === 0 ? (
    <div style={{ gridColumn: "1 / -1", padding: "32px 16px", textAlign: "center", border: "1px dashed var(--line-strong)", ...eyebrow }}>No cards match "{q.trim()}"</div>
  ) : null;
  const emptyState = histDone && listed === 0 ? (
    <div style={{ gridColumn: "1 / -1", padding: "40px 24px", textAlign: "center", border: "1px dashed var(--line-strong)" }}>
      <div style={eyebrow}>{noScope && !custom ? "No scope selected" : "No cards to chart"}</div>
      <div style={{ marginTop: 8, fontSize: "var(--web-small)", color: "var(--text-muted)" }}>
        {custom ? "This list has no certs yet."
          : noScope ? "Turn on Mew, Cameo or Intl above."
          : list === "personal" && !cards.some((c: Any) => D.pcGrade(c) !== null) ? "No card in the sheet has a PSA grade in its pc column yet."
          : mode === "sales" ? `None of these cards has a recorded ${list === "personal" ? "" : "PSA 10 "}sale. Try ALT value, or another scope.` : "None of these cards has ALT value history."}
      </div>
    </div>
  ) : null;
  const headTitle = sel ? name(sel.card) : custom && clist ? clist.name : list === "personal" ? "My collection" : "Collection at PSA 10";
  const headValue = sel ? sel.value : total.value;
  const headChange = sel ? sel.change : pctOf(total.pts);
  const chartEmpty = sales ? "NO SALES IN THIS RANGE" : "NOT ENOUGH DATA";
  const salesList: Pt[] = sel && sales ? [...sel.series].reverse() : [];

  return (
    <div data-theme={theme} style={{ ...accentVars(custom && clist ? clist.color : undefined), minHeight: "100vh", background: "var(--surface-page)", color: "var(--text-body)", fontFamily: "var(--font-body)" }}>
      <VersionTag />
      {!histDone && totalCerts > 0 && (
        <span style={{ position: "fixed", top: 0, left: 0, height: 2, zIndex: 50, background: "var(--pink-700)", width: `${Math.round((loadedCerts / totalCerts) * 100)}%`, transition: "width 200ms linear" }} />
      )}
      <div style={{ maxWidth: 1200, margin: "0 auto", padding: `${narrow ? 20 : 28}px ${pad}px 64px`, boxSizing: "border-box" }}>
        {/* header */}
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          {custom ? (
            <>
              <a href="/stats/custom/" onClick={(e) => { e.preventDefault(); history.pushState(null, "", location.pathname); setHashId(""); setEditing(false); }} data-hover-pink="1" style={{ ...eyebrow, color: "var(--text-muted)", textDecoration: "none" }}>← All lists</a>
            </>
          ) : (
            <>
              <a href="/" style={{ ...eyebrow, color: "var(--text-muted)", textDecoration: "none" }}>← Catalog</a>
              <span aria-hidden="true" style={{ ...eyebrow, marginLeft: -4, marginRight: -4 }}>・</span>
              <a href="#weekly" onClick={openWeekly} data-hover-pink="1" style={{ ...eyebrow, textDecoration: "none" }}>Weekly Report ✦</a>
              <span aria-hidden="true" style={{ ...eyebrow, marginLeft: -4, marginRight: -4 }}>・</span>
              <a href="/stats/custom/" data-hover-pink="1" style={{ ...eyebrow, textDecoration: "none" }}>Custom lists</a>
            </>
          )}
          <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 4 }}>
            {custom ? lockBtn(unlocked, toggleLock) : <button type="button" onClick={() => setLang(lang === "JP" ? "EN" : "JP")} data-hover-pink="1" style={iconBtn} aria-label="Toggle language">{lang === "JP" ? "JA" : "EN"}</button>}
            <button type="button" onClick={() => setTheme(theme === "dark" ? "light" : "dark")} data-hover-pink="1" style={iconBtn} aria-label="Toggle theme">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.5.4.8 1 .9 1.6h5.2c.1-.6.4-1.2.9-1.6A6 6 0 0 0 12 3Z" /></svg>
            </button>
          </div>
        </div>
        <h1 style={{ margin: "14px 0 0", fontFamily: "var(--font-body)", fontWeight: 700, fontSize: narrow ? "var(--web-h2)" : "var(--web-h1)", lineHeight: "var(--web-leading-tight)", color: "var(--text-title)" }}>{custom && clist ? clist.name : list === "personal" ? "My collection" : "PSA 10 value"}</h1>
        <div style={{ marginTop: 10, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          {!custom && <div role="group" aria-label="Cards" style={{ display: "flex", gap: 4, paddingRight: 10, borderRight: "1px solid var(--line-hairline)" }}>
            <button type="button" aria-pressed={list === "all"} onClick={() => { setList("all"); D.trackEvent("stats_list", { list: "all" }); }} style={pill(list === "all")}>All</button>
            <button type="button" aria-pressed={list === "personal"} onClick={() => { setList("personal"); D.trackEvent("stats_list", { list: "personal" }); }} style={pill(list === "personal")}>Personal</button>
          </div>}
          <div role="group" aria-label="Price source" style={{ display: "flex", gap: 4 }}>
            <button type="button" aria-pressed={sales} onClick={() => setMode("sales")} style={pill(sales)}>Sales</button>
            <button type="button" aria-pressed={!sales} onClick={() => setMode("alt")} style={pill(!sales)}>ALT value</button>
          </div>
          {custom && clist && (
            <div role="group" aria-label="List" style={{ display: "flex", gap: 4, ...(narrow ? {} : { paddingLeft: 10, borderLeft: "1px solid var(--line-hairline)" }) }}>
              <button type="button" disabled={snapBusy} onClick={() => refreshCustom(clist, "all")} style={pill(false)}>{snapBusy ? "Refreshing…" : "Refresh"}</button>
              {unlocked && <button type="button" aria-pressed={editing} onClick={() => setEditing(!editing)} style={pill(editing)}>Edit</button>}
              {unlocked && <button type="button" onClick={async () => {
                const url = CL.listUrl(clist.id);
                try { await navigator.clipboard.writeText(url); setCopied(true); window.setTimeout(() => setCopied(false), 2000); }
                catch (e) { window.prompt("Copy this link:", url); }
                D.trackEvent("custom_list_share", { certs: clist.items.length });
              }} style={pill(copied)}>{copied ? "Link copied" : "Copy link"}</button>}
            </div>
          )}
          {!custom && <div role="group" aria-label="Scope" style={{ display: "flex", alignItems: "center", gap: 2, paddingLeft: 8, borderLeft: "1px solid var(--line-hairline)" }}>
            {([["mew", "Mew", <MewIcon key="m" w={22} h={20} />], ["cameo", "Cameo", <CameoIcon key="c" w={18} h={18} />], ["intl", "Intl", <IntlIcon key="i" w={17} h={17} />]] as Array<["mew" | "cameo" | "intl", string, React.ReactNode]>).map(([k, label, icon]) => (
              <button key={k} type="button" onClick={() => toggleScope(k)} aria-pressed={scope[k]} aria-label={label} title={label}
                style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 32, height: 32, padding: 0, cursor: "pointer", background: "transparent", border: "none", color: scope[k] ? "var(--pink-700)" : "var(--text-muted)", transition: "color var(--dur-fast) var(--ease)" }}>
                {icon}
              </button>
            ))}
          </div>}
          <span style={{ fontFamily: "var(--font-data)", fontSize: "var(--web-small)", color: "var(--text-muted)" }}>
            {custom ? (snapBusy ? "fetching from ALT…" : snapAt ? `updated ${ago(snapAt)}` : "") : !histDone ? `loading ${loadedCerts}/${totalCerts}` : list === "personal" && !histPDone ? "loading your grades"
              : refreshing || bgJobs > 0 ? <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><span className="mew-pulse" aria-hidden="true" style={{ width: 7, height: 7, borderRadius: "50%", background: "var(--pink-700)" }} />updating prices…</span>
              : freshness ? <span title={`Last fetched ${ago(freshness.newest)}`}>prices up to date</span> : ""}
          </span>
          <style>{`@keyframes mewPulse { 0%, 100% { opacity: 1; } 50% { opacity: .25; } } .mew-pulse { animation: mewPulse 1.2s ease-in-out infinite; }`}</style>
        </div>
        {custom && snapMsg && <div role="status" style={{ ...faint, marginTop: 8, color: "var(--text-accent)" }}>{snapMsg}</div>}

        {custom && clist && editing && unlocked && (
          <section style={{ marginTop: 16, padding: narrow ? 16 : 24, background: "var(--surface-card)", border: "1px solid var(--line-hairline)", borderRadius: "var(--web-radius)" }}>
            <ListForm name={clist.name} id={clist.id} text={CL.certsText(clist.items)} submit="Save" locked={!!clist.locked} color={clist.color || ""} onCancel={() => setEditing(false)}
              onSave={async (name, id, items, view) => {
                const known = CL.knownNames();
                const l = { ...view, id, name, items: items.map((it) => ({ ...it, name: known[it.cert] })), at: Date.now() };
                const all = await CL.saveList(l, { prevId: id !== clist.id ? clist.id : undefined });
                fillMissing.current = id;
                if (id !== clist.id) { history.replaceState(null, "", `#${id}`); setHashId(id); }
                setLists(all); setEditing(false);
                D.trackEvent("custom_list_edit", { certs: items.length });
              }} />
          </section>
        )}

        {phase === "error" && (
          <div style={{ marginTop: 24, padding: "40px 24px", textAlign: "center", border: "1px dashed var(--line-strong)", ...eyebrow }}>Couldn't load the catalog. Refresh to try again.</div>
        )}

        {/* main chart */}
        {phase === "ready" && (
          <section style={{ marginTop: narrow ? 20 : 28, padding: narrow ? 16 : 24, background: "var(--surface-card)", border: "1px solid var(--line-hairline)", borderRadius: "var(--web-radius)" }}>
            <div style={{ display: "flex", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
              <div style={{ minWidth: 0, flex: "1 1 260px", display: "flex", alignItems: "flex-start", gap: 12 }}>
                {sel && narrow && sel.card.image && <span style={{ flex: "0 0 auto", width: 64, aspectRatio: "63 / 88", borderRadius: "4.72% / 3.37%", background: "var(--surface-image)", ...cardImg(sel.card), boxShadow: "var(--shadow-raised)" }} />}
                <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span style={eyebrow}>{sel ? `${sel.card.number || ""} ${sel.card.set || ""}`.trim() || "Card" : "Total"}</span>
                  {sel && <button type="button" onClick={() => setSelected(null)} style={{ ...eyebrow, cursor: "pointer", background: "none", border: "none", padding: 0, color: "var(--pink-700)" }}>× Back to total</button>}
                </div>
                <div style={{ marginTop: 4, fontFamily: "var(--font-body)", fontWeight: 600, fontSize: "var(--web-h3)", color: "var(--text-title)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{headTitle}</div>
                <div style={{ marginTop: 6, display: "flex", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
                  <span style={{ fontFamily: "var(--font-display)", fontWeight: 600, fontSize: "var(--web-h1)", lineHeight: 1, color: "var(--text-title)" }}>{headValue === null ? "—" : fmtUSD(headValue || 0)}</span>
                  <Change pct={headChange} />
                </div>
                <div style={{ ...faint, marginTop: 6 }}>
                  {sel ? (
                    <>
                      {sel.nodata ? `${sel.error} · ` : sales ? `last sale ${fmtDate(sel.last.date)}${sel.last.house ? ` · ${sel.last.house}` : ""} · ${sel.series.length} sale${sel.series.length === 1 ? "" : "s"} · ` : ""}
                      {list === "personal" && sel.paid !== null && sel.paid !== undefined && sel.value !== null ? `paid ${fmtUSD(sel.paid)}${sel.card.paid && sel.card.paid.currency !== "USD" ? ` (${sel.card.paid.raw})` : ""}${sel.card.paid && sel.card.paid.date ? ` on ${fmtDate(sel.card.paid.date)}` : ""} · ${sel.value >= sel.paid ? "+" : "−"}${fmtUSD(Math.abs(sel.value - sel.paid))} (${fmtPct(sel.paid > 0 ? ((sel.value - sel.paid) / sel.paid) * 100 : null)}) · ` : ""}
                      {sel.pop ? `pop PSA 10 ${popText(sel.pop.p10)} · PSA 9 ${popText(sel.pop.p9)} · ` : ""}{sel.cert ? `cert ${sel.cert}` : "no cert"}{sel.r && sel.r.grade && parseFloat(sel.r.grade) !== 10 ? ` · grade ${sel.r.grade}` : ""}
                      {sel.r && sel.r.assetId && <> · <a href={`https://alt.xyz/itm/${sel.r.assetId}/research`} target="_blank" rel="noopener noreferrer" style={{ color: "var(--text-accent)" }}>ALT ↗</a></>}
                    </>
                  ) : (
                    `${rows.charted.length} card${rows.charted.length === 1 ? "" : "s"}${list === "personal" && costs.n ? ` · paid ${fmtUSD(costs.paid)} for ${costs.n === rows.charted.length ? "them" : `${costs.n} of them`} · ${costs.worth >= costs.paid ? "+" : "−"}${fmtUSD(Math.abs(costs.worth - costs.paid))} (${fmtPct(costs.paid > 0 ? ((costs.worth - costs.paid) / costs.paid) * 100 : null)})` : ""}${total.backfilled ? ` · ${total.backfilled} with no ${sales ? "sale" : "data"} before ${fmtDate(total.start)} ${total.backfilled === 1 ? "counts at its" : "count at their"} first ${sales ? "sale" : "value"} until then` : ""}`
                  )}
                </div>
                </div>
              </div>
              <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                {RANGES.map(([label, d]) => (
                  <button key={label} type="button" onClick={() => setRange(d)} style={pill(range === d)}>{label}</button>
                ))}
              </div>
            </div>
            <div style={{ marginTop: 20 }}>
              {sel
                ? (
                  <div style={{ display: "flex", alignItems: "flex-start", gap: 24 }}>
                    {!narrow && sel.card.image && <span style={{ flex: "0 0 auto", height: 260, aspectRatio: "63 / 88", borderRadius: "4.72% / 3.37%", background: "var(--surface-image)", ...cardImg(sel.card), boxShadow: "var(--shadow-raised)" }} />}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <LineChart pts={sel.pts} lead={sel.lead} tail={sel.tail} domain={sel.domain} height={narrow ? 180 : 260} dots={sales} empty={sel.nodata ? "NO DATA" : chartEmpty} />
                    </div>
                  </div>
                )
                : <LineChart pts={total.pts} domain={[total.start, today]} height={narrow ? 180 : 260} step={sales} empty={chartEmpty} />}
            </div>
            {salesList.length > 0 && (
              <div style={{ marginTop: 18, borderTop: "1px solid var(--line-hairline)", paddingTop: 10 }}>
                {(allSales ? salesList : salesList.slice(0, 10)).map((s, i) => (
                  <div key={i} style={{ display: "grid", gridTemplateColumns: narrow ? "92px 1fr auto" : "120px 110px 1fr", gap: 12, padding: "5px 0", borderBottom: "1px solid var(--line-hairline)", fontFamily: "var(--font-data)", fontSize: "var(--web-small)" }}>
                    <span style={{ color: "var(--text-muted)" }}>{fmtDate(s.date)}</span>
                    <span style={{ color: "var(--text-title)", fontWeight: 600, textAlign: narrow ? "right" : "left", order: narrow ? 3 : 0 }}>{fmtUSD(s.value)}</span>
                    <span style={{ color: "var(--text-faint)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{s.house || ""}</span>
                  </div>
                ))}
                {salesList.length > 10 && (
                  <button type="button" onClick={() => setAllSales(!allSales)} style={{ ...eyebrow, marginTop: 10, cursor: "pointer", background: "none", border: "none", padding: 0, color: "var(--pink-700)" }}>
                    {allSales ? "Show fewer" : `Show all ${salesList.length} sales`}
                  </button>
                )}
              </div>
            )}
          </section>
        )}

        {/* card grid */}
        {phase === "ready" && (
          <>
            <div style={{ marginTop: narrow ? 24 : 36, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", paddingBottom: 12, borderBottom: "1px solid var(--line-hairline)" }}>
              <span style={{ ...eyebrow, marginRight: 4 }}>Sort</span>
              {SORTS.filter((k) => (k !== "paid" || showPaid) && ((k !== "cert" && k !== "pop") || custom)).map((k) => (
                <button key={k} type="button" onClick={() => pickSort(k)} aria-pressed={sort === k}
                  aria-label={`Sort by ${SORT_LABEL[k]}${sort === k ? (dir === "asc" ? ", ascending" : ", descending") : ""}`} style={pill(sort === k)}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>{SORT_LABEL[k]}<SortArrow dir={sort === k ? dir : null} /></span>
                </button>
              ))}
              <label data-search-field="1" style={{ display: "flex", alignItems: "center", gap: 6, boxSizing: "border-box", height: 28, padding: "0 8px", flex: narrow ? "1 1 100%" : "0 1 220px", minWidth: 0, order: narrow ? 10 : 0, background: "var(--surface-card)", border: "1px solid var(--line-strong)", borderRadius: "var(--web-radius-sm)", transition: "background var(--dur) var(--ease), border-color var(--dur) var(--ease)" }}>
                <span style={{ fontFamily: "var(--font-data)", fontSize: "var(--web-label)", letterSpacing: "0.12em", color: "var(--text-faint)" }}>Q</span>
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search cards" aria-label="Search cards"
                  style={{ flex: 1, minWidth: 0, border: "none", outline: "none", background: "transparent", fontFamily: "var(--font-body)", fontSize: "var(--web-small)", color: "var(--text-title)" }} />
                {q && <button type="button" onClick={() => setQ("")} aria-label="Clear search" data-hover-pink="1" style={{ background: "none", border: "none", cursor: "pointer", padding: 0, fontFamily: "var(--font-data)", fontSize: "var(--web-small)" }}>×</button>}
              </label>
              <span style={{ marginLeft: "auto", fontFamily: "var(--font-data)", fontSize: "var(--web-small)", color: "var(--text-muted)" }}>{q.trim() ? `${shown.length} of ${listed}` : listed} card{listed === 1 ? "" : "s"}</span>
              <span style={{ display: "flex", gap: 2 }}>
                <button type="button" onClick={() => setView("grid")} aria-label="Grid view" aria-pressed={view === "grid"} title="Grid" style={viewBtn(view === "grid")}>
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="0" y="0" width="7" height="7" /><rect x="9" y="0" width="7" height="7" /><rect x="0" y="9" width="7" height="7" /><rect x="9" y="9" width="7" height="7" /></svg>
                </button>
                <button type="button" onClick={() => setView("list")} aria-label="List view" aria-pressed={view === "list"} title="List" style={viewBtn(view === "list")}>
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="0" y="1" width="16" height="2" /><rect x="0" y="7" width="16" height="2" /><rect x="0" y="13" width="16" height="2" /></svg>
                </button>
              </span>
            </div>
            {saveErr && <div role="alert" style={{ ...faint, marginTop: 10, color: "var(--text-accent)" }}>{saveErr}</div>}
            {view === "grid" ? (
            <div style={{ marginTop: 16, display: "grid", gap: narrow ? 10 : 14, gridTemplateColumns: `repeat(auto-fill, minmax(${narrow ? 150 : 220}px, 1fr))` }}>
              {shown.map((x: Any) => {
                const on = x.key === selected;
                return (
                  <div key={x.key} style={{ position: "relative", minWidth: 0 }}>
                  <button type="button" title={x.nodata ? x.error : undefined} onClick={() => { setSelected(on ? null : x.key); if (!on) window.scrollTo({ top: 0, behavior: "smooth" }); }}
                    style={{ width: "100%", height: "100%", boxSizing: "border-box", display: "flex", flexDirection: "column", gap: 8, padding: 10, textAlign: "left", cursor: "pointer", minWidth: 0, background: on ? "var(--surface-tint)" : "var(--surface-card)", border: `1px solid ${on ? "var(--pink-700)" : "var(--line-hairline)"}`, borderRadius: "var(--web-radius)", transition: "border-color var(--dur-fast) var(--ease), background var(--dur-fast) var(--ease)" }}>
                    <span style={{ display: "flex", gap: 10, alignItems: "center", minWidth: 0, paddingRight: hiddenSet ? 20 : 0 }}>
                      {x.card.image && <span style={{ flex: "0 0 auto", width: 34, aspectRatio: "63 / 88", borderRadius: "4.72% / 3.37%", background: "var(--surface-image)", ...cardImg(x.card) }} />}
                      <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                        <span style={{ fontWeight: 600, fontSize: "var(--web-small)", color: "var(--text-title)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{name(x.card)}</span>
                        <span style={{ fontFamily: "var(--font-data)", fontSize: "var(--web-label)", color: "var(--pink-700)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{[x.card.number || (custom ? `cert ${x.cert}` : ""), x.card.year || "", list === "personal" || (custom && (x.grade !== 10 || x.card.showGrade)) ? `PSA ${x.grade}` : ""].filter(Boolean).join(" · ")}<Edition e={x.card.edition} /></span>
                      </span>
                    </span>
                    <Sparkline pts={x.pts} lead={x.lead} tail={x.tail} domain={x.domain} dots={sales} />
                    <span style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8 }}>
                      <span style={{ fontFamily: "var(--font-data)", fontSize: "var(--web-small)", fontWeight: 600, color: "var(--text-title)" }}>{x.value === null ? "—" : fmtUSD(x.value)}</span>
                      <Change pct={x.change} size="var(--web-label)" />
                    </span>
                    {sales && <span style={{ ...faint, marginTop: -4, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>last sale {x.last ? fmtDate(x.last.date) : "—"}</span>}
                    {custom && x.cert && x.card.number && <span style={{ ...faint, marginTop: -4, whiteSpace: "nowrap" }}>cert {x.cert}</span>}
                    {x.pop && <span style={{ ...faint, marginTop: -4, whiteSpace: "nowrap" }}>PSA10 {popText(x.pop.p10)} / PSA9 {popText(x.pop.p9)}</span>}
                    {list === "personal" && x.paid !== null && x.paid !== undefined && x.value !== null && <PaidLine paid={x.paid} value={x.value} />}
                  </button>
                  {hiddenSet && x.cert && (
                    <button type="button" onClick={() => toggleHidden(x.cert, name(x.card), true)} aria-label={`Hide ${name(x.card)} from totals`} title="Hide from totals" data-hover-pink="1"
                      style={{ position: "absolute", top: 6, right: 6, width: 26, height: 26, display: "flex", alignItems: "center", justifyContent: "center", padding: 0, border: "none", background: "transparent", cursor: "pointer" }}>
                      <EyeOff />
                    </button>
                  )}
                  </div>
                );
              })}
              {emptyState}
              {noMatch}
              {shownPending.map((x: Any) => (
                <div key={x.card.customKey || x.cert} style={{ padding: 10, minHeight: 116, border: "1px dashed var(--line-hairline)", borderRadius: "var(--web-radius)", display: "flex", flexDirection: "column", gap: 6 }}>
                  <span style={{ fontWeight: 600, fontSize: "var(--web-small)", color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{name(x.card)}</span>
                  <span style={eyebrow}>{custom && !snapBusy ? "Not fetched yet" : "Loading…"}</span>
                </div>
              ))}
            </div>
            ) : (
            <div style={{ marginTop: 12, ...(wideList ? { overflowX: "auto", WebkitOverflowScrolling: "touch" } : {}) }}>
              <div style={wideList ? { minWidth: 470 + (showPaid ? 76 : 0) } : undefined}>
              {shown.length > 0 && (
                <div style={{ display: "grid", gridTemplateColumns: listCols, gap: narrow ? 10 : 14, alignItems: "center", padding: `0 ${hiddenSet ? 36 : 8}px 8px 8px`, borderBottom: "1px solid var(--line-strong)", ...eyebrow }}>
                  {anyImg && <span />}<span>Card</span>{!narrow && <span />}
                  <span style={{ textAlign: "right" }}>{sales ? "Last sale" : "Value"}</span>
                  <span style={{ textAlign: "right" }}>Change</span>
                  {sales && !narrow && <span style={{ textAlign: "right" }}>Sold</span>}
                  {showPop && <><span style={{ textAlign: "right" }}>Pop 10</span><span style={{ textAlign: "right" }}>Pop 9</span></>}
                  {showCert && <span style={{ textAlign: "right" }}>Cert</span>}
                  {showPaid && <span style={{ textAlign: "right" }}>P/L</span>}
                </div>
              )}
              {shown.map((x: Any) => {
                const on = x.key === selected;
                return (
                  <div key={x.key} style={{ position: "relative" }}>
                    <button type="button" title={x.nodata ? x.error : undefined} onClick={() => { setSelected(on ? null : x.key); if (!on) window.scrollTo({ top: 0, behavior: "smooth" }); }}
                      style={{ width: "100%", boxSizing: "border-box", display: "grid", gridTemplateColumns: listCols, gap: narrow ? 10 : 14, alignItems: "center", padding: `7px ${hiddenSet ? 36 : 8}px 7px 8px`, textAlign: "left", cursor: "pointer", background: on ? "var(--surface-tint)" : "transparent", border: "none", borderBottom: "1px solid var(--line-hairline)", transition: "background var(--dur-fast) var(--ease)" }}>
                      {anyImg && <span style={{ width: narrow ? 24 : 28, aspectRatio: "63 / 88", borderRadius: "4.72% / 3.37%", background: "var(--surface-image)", ...cardImg(x.card) }} />}
                      <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                        <span style={{ fontWeight: 600, fontSize: "var(--web-small)", color: "var(--text-title)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{name(x.card)}</span>
                        <span style={{ fontFamily: "var(--font-data)", fontSize: "var(--web-label)", color: "var(--pink-700)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{[x.card.number || (custom ? `cert ${x.cert}` : ""), x.card.year || "", list === "personal" || (custom && (x.grade !== 10 || x.card.showGrade)) ? `PSA ${x.grade}` : ""].filter(Boolean).join(" · ")}<Edition e={x.card.edition} /></span>
                      </span>
                      {!narrow && <Sparkline pts={x.pts} lead={x.lead} tail={x.tail} domain={x.domain} dots={sales} height={28} />}
                      <span style={{ fontFamily: "var(--font-data)", fontSize: "var(--web-small)", fontWeight: 600, color: "var(--text-title)", textAlign: "right", whiteSpace: "nowrap" }}>{x.value === null ? "—" : fmtUSD(x.value)}</span>
                      <span style={{ textAlign: "right", whiteSpace: "nowrap" }}><Change pct={x.change} size="var(--web-label)" /></span>
                      {sales && !narrow && <span style={{ ...faint, textAlign: "right", whiteSpace: "nowrap" }}>{x.last ? fmtDate(x.last.date) : "—"}</span>}
                      {showPop && <><span style={{ ...faint, textAlign: "right", whiteSpace: "nowrap", color: "var(--text-body)" }}>{popText(x.pop ? x.pop.p10 : null)}</span><span style={{ ...faint, textAlign: "right", whiteSpace: "nowrap" }}>{popText(x.pop ? x.pop.p9 : null)}</span></>}
                      {showCert && <span style={{ ...faint, textAlign: "right", whiteSpace: "nowrap" }}>{x.cert || "—"}</span>}
                      {showPaid && (x.paid !== null && x.paid !== undefined && x.value !== null
                        ? <span title={`paid ${fmtUSD(x.paid)}`} style={{ textAlign: "right", whiteSpace: "nowrap", fontFamily: "var(--font-data)", fontSize: "var(--web-label)", fontWeight: 600, color: x.value >= x.paid ? "#22a06b" : "#e5484d" }}>
                            {x.value >= x.paid ? "+" : "−"}{fmtUSD(Math.abs(x.value - x.paid))}{narrow ? "" : ` (${fmtPct(x.paid > 0 ? ((x.value - x.paid) / x.paid) * 100 : null)})`}
                          </span>
                        : <span style={{ ...faint, textAlign: "right" }}>—</span>)}
                    </button>
                    {hiddenSet && x.cert && (
                      <button type="button" onClick={() => toggleHidden(x.cert, name(x.card), true)} aria-label={`Hide ${name(x.card)} from totals`} title="Hide from totals" data-hover-pink="1"
                        style={{ position: "absolute", top: "50%", right: 6, transform: "translateY(-50%)", width: 26, height: 26, display: "flex", alignItems: "center", justifyContent: "center", padding: 0, border: "none", background: "transparent", cursor: "pointer" }}>
                        <EyeOff />
                      </button>
                    )}
                  </div>
                );
              })}
              {emptyState && <div style={{ marginTop: 4 }}>{emptyState}</div>}
              {noMatch}
              {shownPending.map((x: Any) => (
                <div key={x.card.customKey || x.cert} style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "9px 8px", borderBottom: "1px dashed var(--line-hairline)" }}>
                  <span style={{ fontWeight: 600, fontSize: "var(--web-small)", color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{name(x.card)}</span>
                  <span style={eyebrow}>{custom && !snapBusy ? "Not fetched yet" : "Loading…"}</span>
                </div>
              ))}
              </div>
            </div>
            )}

            {hiddenSet && rows.hidden.length > 0 && (
              <details style={{ marginTop: 32, borderTop: "1px solid var(--line-hairline)", paddingTop: 14 }}>
                <summary style={{ ...eyebrow, cursor: "pointer" }}>Hidden · {rows.hidden.length} · left out of the total</summary>
                <div style={{ marginTop: 10, display: "grid", gap: 6 }}>
                  {rows.hidden.map((x: Any) => (
                    <div key={x.cert} style={{ display: "flex", alignItems: "center", gap: 12, fontSize: "var(--web-small)" }}>
                      {x.card.image && <span style={{ flex: "0 0 auto", width: 22, aspectRatio: "63 / 88", borderRadius: "4.72% / 3.37%", background: "var(--surface-image)", ...cardImg(x.card), opacity: 0.6 }} />}
                      <span style={{ color: "var(--text-body)", minWidth: 0, flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{name(x.card)}</span>
                      <span style={faint}>{[x.card.number, x.value !== null ? fmtUSD(x.value) : null].filter(Boolean).join(" · ")}</span>
                      <button type="button" onClick={() => toggleHidden(x.cert, name(x.card), false)} style={{ ...eyebrow, cursor: "pointer", background: "none", border: "none", padding: "4px 0", color: "var(--pink-700)" }}>Unhide</button>
                    </div>
                  ))}
                </div>
              </details>
            )}

            {histDone && (() => {
              // Opens by itself only when no cert has data in this mode at all (not because of the scope toggles).
              const empty = ![...hist.values()].some((r: Any) => seriesOf(r, mode).length > 0);
              const tabs = Object.keys(sheets);
              const anyCertCol = tabs.some((t) => sheets[t].certColumn);
              const errs = diag ? Object.entries((diag.errors as string[]).reduce((m: Any, e) => { m[e] = (m[e] || 0) + 1; return m; }, {})) : [];
              const netErr = diag && (diag.errors as string[]).some((e) => e.startsWith("network error"));
              const withSales = [...hist.values()].filter((r: Any) => r && Array.isArray(r.sales) && r.sales.length).length;
              const withHist = [...hist.values()].filter((r: Any) => r && Array.isArray(r.history) && r.history.length).length;
              const mismatchCerts = [...hist.entries()].filter(([, r]: [string, Any]) => r && /filtered as/.test(String(r.salesError || ""))).map(([c]) => c);
              const mismatch = mismatchCerts.length;
              const cardOf = (cert: string) => cards.find((c: Any) => D.certOf(c) === cert);
              const line: React.CSSProperties = { fontFamily: "var(--font-data)", fontSize: "var(--web-label)", lineHeight: 1.6, color: "var(--text-body)", overflowWrap: "anywhere" };
              const hint: React.CSSProperties = { ...line, color: "var(--text-accent)" };
              return (
                <details id="data-check" key={String(empty)} open={empty} style={{ marginTop: 32, borderTop: "1px solid var(--line-hairline)", paddingTop: 14 }}>
                  <summary style={{ ...eyebrow, cursor: "pointer" }}>Data check</summary>
                  <div style={{ marginTop: 10, display: "grid", gap: 2 }}>
                    {custom ? <div style={line}>Saved data · {snapAt ? `fetched ${ago(snapAt)}` : "not fetched yet"} · {hist.size + histP.size} of {cards.length} certs · only Refresh fetches from ALT</div> : <div style={line}>
                      ALT data · {refreshing ? "refreshing…" : altAt ? `saved ${ago(altAt)}, refreshes after 12h` : "not saved yet"}
                      {workerAge && <> · Worker copy {workerAge}</>}
                      {!refreshing && altAt && <> · <button type="button" onClick={() => refreshAlt(true)} style={{ font: "inherit", color: "var(--text-accent)", background: "none", border: "none", padding: 0, cursor: "pointer" }}>Refresh now</button></>}
                    </div>}
                    {!custom && <div style={line}>Sheet · {cards.length} rows</div>}
                    {!custom && tabs.map((t) => {
                      const s = sheets[t];
                      return (
                        <div key={t} style={line}>
                          {t}: {s.missing ? "tab not returned by the sheet script"
                            : !s.headers.length ? "tab is empty"
                            : s.certColumn ? `"All Cert" column found · ${s.withCert} of ${s.rows} rows have a cert`
                            : `no "All Cert" column · columns are ${s.headers.join(", ")}`}
                        </div>
                      );
                    })}
                    <div style={line}>Certs to look up · {totalCerts}</div>
                    {custom && psa && (() => {
                      const mine = cards.filter((c: Any) => !c.fromSheet);
                      const got = mine.filter((c: Any) => { const i = psa.info[D.certOf(c) as string]; return i && !i.notFound; });
                      const notFound = mine.filter((c: Any) => { const i = psa.info[D.certOf(c) as string]; return i && i.notFound; }).map((c: Any) => D.certOf(c));
                      const off = got.filter((c: Any) => { const i = psa.info[D.certOf(c) as string]; return i.grade && i.grade !== c.customGrade; });
                      return (
                        <>
                          <div style={line}>PSA details · {got.length} of {mine.length} certs not in the sheet{notFound.length ? ` · not found on PSA: ${notFound.join(", ")}` : ""}{psa.limited && (!psa.problem || psa.problem.status === 429) ? " · PSA's daily limit reached (100 a day), the rest fill in on a later unlocked visit" : ""}</div>
                          {psa.problem && psa.problem.status !== 429 && <div style={hint}>{psa.problem.status === 401
                            ? "PSA rejected the token (401). In Cloudflare, set PSA_TOKEN to just the token from psacard.com's Public API page (no \"Bearer\"), retry the deployment, then press Refresh."
                            : /approved customers/i.test(psa.problem.text || "") ? `PSA refused the request (${psa.problem.status}): its API is only open to approved accounts, and this token's account isn't approved.` : `PSA refused the request (${psa.problem.status}): PSA may be blocking requests from Cloudflare.`}{psa.problem.text ? ` PSA said: "${psa.problem.text}"` : ""}</div>}
                          {(() => {
                            const all = cards.map((c: Any) => psa.info[D.certOf(c) as string]).filter((i: Any) => i && !i.notFound);
                            const withPhoto = all.filter((i: Any) => i.image).length, asked = all.filter((i: Any) => i.imgTried).length;
                            return <div style={line}>PSA photos · {withPhoto} of {cards.length} certs have one · {asked} asked{asked < all.length ? ` · ${all.length - asked} queued` : ""}{asked > withPhoto ? ` · ${asked - withPhoto} with no photo on PSA` : ""}{psa.limited && (!psa.problem || psa.problem.status === 429) ? " · PSA's daily limit reached" : ""}{psa.photosRefused ? ` · PSA refused the photos (${psa.photosRefused.status}${psa.photosRefused.text ? `: ${psa.photosRefused.text}` : ""}), the details still load` : ""}</div>;
                          })()}
                          {psa.token && !unlocked && got.length < mine.length && <div style={line}>PSA details are looked up in your browser when you open this list with editing unlocked (PSA doesn't answer Cloudflare).</div>}
                          {!psa.token && got.length < mine.length && <div style={hint}>Year, set and card number come from PSA: add a PSA_TOKEN secret to the mewcards project in Cloudflare (a free API token from psacard.com); they fill in on your next unlocked visit.</div>}
                          {off.length > 0 && <div style={hint}>Grade differs from PSA · {off.map((c: Any) => `cert ${D.certOf(c)} is a PSA ${psa.info[D.certOf(c) as string].grade}, listed at ${c.customGrade}`).join(" · ")}</div>}
                        </>
                      );
                    })()}
                    {custom ? null : hiddenSet ? <div style={line}>Hidden · {hiddenSet.size} (saved in the sheet's Hidden tab)</div>
                      : <div style={hint}>Hiding cards needs the updated Apps Script: the sheet response has no hidden list yet.</div>}
                    {diag && <div style={line}>ALT API · {diag.requests} request{diag.requests === 1 ? "" : "s"}, {diag.ok} answered{errs.length ? "" : ", no errors"}</div>}
                    {diagP && <div style={line}>{custom ? "Certs below PSA 10" : "Personal (owned grades below PSA 10)"} · {diagP.requests} request{diagP.requests === 1 ? "" : "s"}, {diagP.ok} answered{diagP.errors.length ? ` · ${diagP.errors.length} error${diagP.errors.length === 1 ? "" : "s"}: ${[...new Set(diagP.errors as string[])].join("; ")}` : ""}</div>}
                    {!custom && <div style={line}>Personal · {cards.filter((c: Any) => D.pcGrade(c) !== null).length} sheet rows with a PSA grade in pc</div>}
                    {!custom && (() => {
                      const owned = cards.filter((c: Any) => D.pcGrade(c) !== null);
                      const priced = owned.filter((c: Any) => c.paid);
                      if (!priced.length) return <div style={line}>Paid prices · none found (column B, or a "Price paid" column)</div>;
                      const byCur: Record<string, number> = {};
                      priced.forEach((c: Any) => { byCur[c.paid.currency] = (byCur[c.paid.currency] || 0) + 1; });
                      const noRate = priced.filter((c: Any) => paidUSD(fx, c.paid) === null);
                      const noDate = priced.filter((c: Any) => c.paid.currency !== "USD" && !c.paid.date).length;
                      return <div style={line}>Paid prices · {priced.length} of {owned.length} owned rows · {Object.entries(byCur).map(([k, v]) => `${k} ${v}`).join(", ")}{fxFailed ? " · exchange rates couldn't load" : noRate.length ? ` · ${noRate.length} can't be converted (${[...new Set(noRate.map((c: Any) => c.paid.currency))].join(", ")})` : ""}{noDate ? ` · ${noDate} without a purchase date use today's rate` : ""}</div>;
                    })()}
                    {errs.map(([e, n]) => <div key={e} style={line}>  {e}{(n as number) > 1 ? ` ×${n}` : ""}</div>)}
                    {diag && <div style={line}>With sales · {withSales} of {totalCerts} · with ALT value · {withHist} of {totalCerts}</div>}
                    {(() => {
                      // How many certs came back with the Worker's card details (number, pop).
                      const rs = [...rows.charted, ...rows.nodata].map((x: Any) => x.r).filter(Boolean);
                      if (!rs.length) return null;
                      const withNum = rs.filter((r: Any) => r.cardNumber).length, withPop = rs.filter((r: Any) => r.population || r.pop).length;
                      return <div style={line}>ALT details · card number for {withNum} of {rs.length} certs · pop for {withPop} of {rs.length}{withNum < rs.length ? " · the rest have none from ALT yet (an older saved copy, or ALT has no number for that card)" : ""}</div>;
                    })()}
                    {(() => {
                      // ALT's card number for a cert against the sheet's: a different one means the cert
                      // was matched to the wrong ALT card (or the sheet has the wrong cert on that row).
                      const num = (v: Any) => { const m = /\d+/.exec(String(v || "")); return m ? parseInt(m[0], 10) : null; };
                      const wrong = [...rows.charted, ...rows.nodata].filter((x: Any) => {
                        const a = x.r ? num(x.r.cardNumber) : null, b = num(x.card.number); // sheet rows without a cert have no ALT data
                        return a !== null && b !== null && a !== b;
                      });
                      if (!wrong.length) return null;
                      return <div style={hint}>ALT card doesn't match the sheet · {wrong.length} · {wrong.slice(0, 8).map((x: Any) => `${name(x.card)} ${x.card.number} (cert ${x.cert}) got ALT's ${x.r.subject || "card"} ${x.r.cardNumber}`).join(" · ")}{wrong.length > 8 ? " · …" : ""}</div>;
                    })()}
                    {mismatch > 0 && <div style={line}>Wrong-grade sales filter from the API · {mismatch} (their sales are left out) · {mismatchCerts.slice(0, 6).map((c) => { const k = cardOf(c); const why = String((hist.get(c) as Any)?.salesError || "").replace(/^sales came back /, ""); return `${k ? `${name(k)}${k.number ? ` ${k.number}` : ""}` : "?"} (cert ${c}, ${why})`; }).join(" · ")}</div>}
                    {oldRun && <div style={line}>Old-data refresh this visit · {oldRun.asked ? `${oldRun.asked} asked for fresh, ${oldRun.got} answered, ${oldRun.newer} came back newer, ${oldRun.unusable} unusable (kept the old copy)` : "nothing over 6h old"}</div>}
                    {oldest.over12 > 0 && <div style={line}>Over 12h old · {oldest.over12} · oldest: {oldest.list.filter((x) => Date.now() - x.t > 12 * 3600e3).map((x) => `${x.card ? name(x.card) : "?"}${x.card && x.card.number ? ` ${x.card.number}` : ""} (cert ${x.cert}, ${ago(x.t)})`).join(" · ")}</div>}
                    {!custom && !anyCertCol && tabs.length > 0 && <div style={hint}>The page looks for a column named "All Cert" (or "Cert", "Certs", "Cert Number") in the {tabs.join(", ")} tabs.</div>}
                    {netErr && <div style={hint}>The browser couldn't reach the API. If it works from elsewhere, the Worker may be refusing requests from this site (CORS or an origin allowlist).</div>}
                  </div>
                </details>
              );
            })()}

          </>
        )}
      </div>
    </div>
  );
}
