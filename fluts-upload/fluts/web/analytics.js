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
    .filter((a) => a.low && `${a.low.issuer}${a.low.chain}` !== `${a.high.issuer}${a.high.chain}`)
    .map((a) => ({ underlying: a.underlying, low: a.low, high: a.high, gap: a.high.premium.pct - a.low.premium.pct }))
    .sort((a, b) => b.gap - a.gap)
    .slice(0, limit);
}

/** Circulating market cap of tokens (see allocateSize), summed by issuer, chain or stock. Biggest first. */
export function sizeBy(tokens, key) {
  const map = new Map();
  for (const t of tokens) if (t.size > 0) map.set(t[key], (map.get(t[key]) ?? 0) + t.size);
  return [...map].map(([name, usd]) => ({ name, usd })).sort((a, b) => b.usd - a.usd);
}

export function sumBy(tokens, key, field) {
  const map = new Map();
  for (const t of tokens) if (t[field] > 0) map.set(t[key], (map.get(t[key]) ?? 0) + t[field]);
  return [...map].map(([name, usd]) => ({ name, usd })).sort((a, b) => b.usd - a.usd);
}

/** The headline numbers for the Market page. */
export function totals(tokens) {
  const live = tokens.filter((t) => !t.idle);
  return {
    size: tokens.reduce((s, t) => s + (t.size > 0 ? t.size : 0), 0),
    volume: live.reduce((s, t) => s + t.volume, 0),
    liquidity: live.reduce((s, t) => s + t.liquidity, 0),
    tokens: live.length,
    stocks: new Set(live.map((t) => t.underlying)).size,
    issuers: new Set(live.map((t) => t.issuer)).size,
    chains: new Set(live.map((t) => t.chain)).size
  };
}

/** Volume-weighted average premium of every clean, trading token on every chain. A gauge, not a price index. */
export function premiumIndex(tokens) {
  const clean = tokens.filter((t) => t.premium && !t.premium.suspect && t.volume > 0);
  const volume = clean.reduce((s, t) => s + t.volume, 0);
  return { pct: volume > 0 ? clean.reduce((s, t) => s + t.premium.pct * t.volume, 0) / volume : null, tokens: clean.length };
}

export const money$ = (n) => (n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(0)}K` : `$${Math.round(n)}`);

/** Instant answers worked out from the data, so the page is useful without any AI key. Each has a chart. */
export const QUICK_QUESTIONS = [
  'Which issuer has the most tokenized stock onchain?',
  'Which chain holds the most tokenized stock?',
  'Which tokens trade furthest below the share price?',
  'Which issuer tracks the US open best?'
];

export function quickAnswer(question, tokens, efficiency) {
  const clean = tokens.filter((t) => t.premium && !t.premium.suspect);
  const bySize = (key, label) => {
    const rows = sizeBy(tokens, key).slice(0, 10);
    if (!rows.length) return { text: 'No size figures are loaded yet.' };
    const total = rows.reduce((s, r) => s + r.usd, 0);
    return { text: `${rows[0].name} holds the most: ${money$(rows[0].usd)}, or ${Math.round((rows[0].usd / total) * 100)}% of the ${money$(total)} shown. Size is circulating market cap from CoinGecko.`,
      chart: { title: `Tokenized stock onchain, by ${label}`, unit: '$', bars: rows.map((r) => ({ label: r.name, value: r.usd })) } };
  };
  if (question === QUICK_QUESTIONS[0]) return bySize('issuer', 'issuer');
  if (question === QUICK_QUESTIONS[1]) return bySize('chainName', 'chain');
  if (question === QUICK_QUESTIONS[2]) {
    const low = clean.filter((t) => t.liquidity >= GAP_MIN_LIQUIDITY).sort((a, b) => a.premium.pct - b.premium.pct).slice(0, 8);
    if (!low.length) return { text: 'No token with at least $10,000 of liquidity is priced right now.' };
    return { text: `The ${low.length} tokens furthest below the real share price, among those with at least $10,000 of liquidity. Cheaper is not automatically better: issuers differ in legal rights.`,
      chart: { title: 'Furthest below the share price', unit: '%', bars: low.map((t) => ({ label: `${t.symbol} (${t.issuer}, ${t.chainName ?? 'Solana'})`, value: t.premium.pct })) } };
  }
  const ok = efficiency?.status === 'done' ? efficiency.issuers.filter((i) => i.enough) : [];
  if (!ok.length) return { text: efficiency?.status === 'running' ? 'Still measuring opening prices. Ask again in a minute.' : efficiency?.message || 'Not enough readings to compare issuers yet. This needs share price history from Twelve Data and a few weeks of token trading.' };
  return { text: `Median gap between each issuer’s token price in the last hour before the US open and the real opening price, last ${efficiency.window} days. Smaller means the token anticipated the open better. ${ok[0].issuer} is closest at ${ok[0].median.toFixed(2)}%.`,
    chart: { title: 'Typical miss against the opening price', unit: '%', bars: ok.map((i) => ({ label: i.issuer, value: i.median })) } };
}
