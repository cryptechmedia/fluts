// Screener and group maths. Pure functions, shared with the tests.
import { estimateShares, allInFromShares } from '../server/math.mjs';

/** All-in % for an order, estimated from pool liquidity. The calculator gives the real quote. */
export function estimatedAllIn(token, usd) {
  if (!token.premium || !(usd >= 1)) return null;
  const shares = estimateShares({ usd, price: token.price, k: token.premium.k, liquidity: token.liquidity });
  return shares ? allInFromShares({ usd, shares, ref: token.ref, premiumPct: token.premium.pct }).totalPct : null;
}

const set = (v) => v !== '' && v != null && Number.isFinite(Number(v));

export function screen(tokens, filters, usd) {
  return tokens.filter((t) => t.premium).map((t) => ({
    ...t, premiumPct: t.premium.pct, allIn: estimatedAllIn(t, usd), swing: t.swing ?? null
  })).filter((r) => {
    const atLeast = (value, min) => !set(min) || (value != null && value >= Number(min));
    const atMost = (value, max) => !set(max) || (value != null && value <= Number(max));
    return atLeast(r.premiumPct, filters.minPremium) && atMost(r.premiumPct, filters.maxPremium) &&
      atLeast(r.volume, filters.minVolume) && atLeast(r.liquidity, filters.minLiquidity) &&
      atMost(r.allIn, filters.maxAllIn) && atMost(r.swing, filters.maxSwing);
  });
}

/** Missing values always sort last, whichever the direction. */
export function sortRows(rows, key, dir) {
  return [...rows].sort((a, b) => {
    const x = a[key], y = b[key];
    if (x == null || y == null) return (x == null) - (y == null);
    return (typeof x === 'string' ? x.localeCompare(y) : x - y) * dir;
  });
}

/** Volume-weighted premium per issuer or sector. Flagged tokens are left out. */
export function groups(tokens, key) {
  const map = new Map();
  for (const t of tokens) {
    if (!t.premium || t.premium.suspect) continue;
    const g = map.get(t[key]) ?? { name: t[key], count: 0, cheap: 0, rich: 0, volume: 0, weighted: 0, sum: 0 };
    g.count++;
    if (t.premium.pct < 0) g.cheap++; else g.rich++;
    g.volume += t.volume;
    g.weighted += t.premium.pct * t.volume;
    g.sum += t.premium.pct;
    map.set(t[key], g);
  }
  return [...map.values()]
    .map((g) => ({ ...g, premiumPct: g.volume > 0 ? g.weighted / g.volume : g.sum / g.count }))
    .sort((a, b) => a.premiumPct - b.premiumPct);
}

/** One entry per stock across its venues (issuers). Flagged tokens stay out of the average and extremes. */
export function assets(tokens) {
  const map = new Map();
  for (const t of tokens) {
    if (!t.premium) continue;
    const list = map.get(t.underlying) ?? [];
    list.push(t);
    map.set(t.underlying, list);
  }
  return [...map].map(([name, list]) => {
    const clean = list.filter((t) => !t.premium.suspect);
    const used = clean.length ? clean : list;
    const volume = list.reduce((s, t) => s + t.volume, 0);
    const weight = used.reduce((s, t) => s + t.volume, 0);
    const average = used.reduce((s, t) => s + t.premium.pct * (weight > 0 ? t.volume / weight : 1 / used.length), 0);
    const sorted = [...used].sort((a, b) => a.premium.pct - b.premium.pct);
    return {
      mint: name, underlying: name, symbol: name, issuer: `${list.length} venue${list.length > 1 ? 's' : ''}`,
      volume, liquidity: list.reduce((s, t) => s + t.liquidity, 0),
      premium: { pct: average, suspect: !clean.length },
      low: sorted.length > 1 ? sorted[0] : null, high: sorted.length > 1 ? sorted.at(-1) : null
    };
  });
}

/** Case-insensitive match on ticker, token symbol or company name. */
export function search(tokens, text) {
  const q = text.trim().toLowerCase();
  if (!q) return tokens;
  return tokens.filter((t) => [t.underlying, t.symbol, t.company, t.name].some((v) => v?.toLowerCase().includes(q)));
}

const GAP_MIN_LIQUIDITY = 10000;

/** Where the same stock is priced furthest apart between venues, on tokens with usable depth. */
export function venueGaps(tokens, limit = 10) {
  return assets(tokens.filter((t) => t.liquidity >= GAP_MIN_LIQUIDITY && !t.premium?.suspect))
    .filter((a) => a.low && a.low.issuer !== a.high.issuer)
    .map((a) => ({ underlying: a.underlying, low: a.low, high: a.high, gap: a.high.premium.pct - a.low.premium.pct }))
    .sort((a, b) => b.gap - a.gap)
    .slice(0, limit);
}

/** Instant answers worked out from the data, so the page is useful without any AI key. Each has a chart. */
export const QUICK_QUESTIONS = [
  'Which tokens trade furthest below the share price?',
  'Where do issuers price the same stock furthest apart?',
  'Which issuer tracks the US open best?'
];

export function quickAnswer(question, tokens, efficiency) {
  const signed = (n) => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(2)}%`;
  const clean = tokens.filter((t) => t.premium && !t.premium.suspect);
  if (question === QUICK_QUESTIONS[0]) {
    const low = clean.filter((t) => t.liquidity >= GAP_MIN_LIQUIDITY).sort((a, b) => a.premium.pct - b.premium.pct).slice(0, 8);
    if (!low.length) return { text: 'No token with at least $10,000 of liquidity is priced right now.' };
    return { text: `The ${low.length} tokens furthest below the real share price, among those with at least $10,000 of liquidity. Cheaper is not automatically better: issuers differ in legal rights.`,
      chart: { title: 'Furthest below the share price', unit: '%', bars: low.map((t) => ({ label: `${t.symbol} (${t.issuer})`, value: t.premium.pct })) } };
  }
  if (question === QUICK_QUESTIONS[1]) {
    const gaps = venueGaps(tokens, 8);
    if (!gaps.length) return { text: 'No stock is traded by two issuers with enough liquidity right now.' };
    return { text: `Gap between the cheapest and dearest issuer of the same stock, in percentage points, before slippage and fees. ${gaps[0].underlying} is widest at ${gaps[0].gap.toFixed(2)}.`,
      chart: { title: 'Gap between issuers, same stock', unit: ' pts', bars: gaps.map((g) => ({ label: g.underlying, value: g.gap })) } };
  }
  const ok = efficiency?.status === 'done' ? efficiency.issuers.filter((i) => i.enough) : [];
  if (!ok.length) return { text: efficiency?.status === 'running' ? 'Still measuring opening prices. Ask again in a minute.' : efficiency?.message || 'Not enough readings to compare issuers yet. This needs share price history from Twelve Data and a few weeks of token trading.' };
  return { text: `Median gap between each issuer’s token price in the last hour before the US open and the real opening price, last ${efficiency.window} days. Smaller means the token anticipated the open better. ${ok[0].issuer} is closest at ${ok[0].median.toFixed(2)}%.`,
    chart: { title: 'Typical miss against the opening price', unit: '%', bars: ok.map((i) => ({ label: i.issuer, value: i.median })) } };
}
