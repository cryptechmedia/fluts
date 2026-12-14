// One year of premium: CoinGecko onchain candles for the token against daily share closes.
import { SUSPECT_PCT } from './math.mjs';

const DAY = 86400e3;

/**
 * candles: [seconds, open, high, low, close, volume], 4 hours each. shares: [{ date, close }].
 * Each share close (4pm New York) is paired with the last token candle that had ended by then.
 */
export function premiumSeries(candles, shares, k, now = Date.now()) {
  const ends = candles.map((c) => [(c[0] + 4 * 3600) * 1000, c[4]]).sort((a, b) => a[0] - b[0]);
  const points = [];
  let i = 0, dropped = 0;
  for (const s of [...shares].sort((a, b) => a.date.localeCompare(b.date))) {
    const close = nyTime(s.date, 16, 0);
    if (!close || close > now) continue;
    while (i < ends.length && ends[i][0] <= close) i++;
    const last = ends[i - 1];
    if (!last || close - last[0] > DAY) continue;
    const pct = (last[1] / (s.close * k) - 1) * 100;
    if (Math.abs(pct) > SUSPECT_PCT) dropped++;
    else points.push([close, +pct.toFixed(3)]);
  }
  return { points, dropped };
}

/** Last price of each UTC day, for when there is no share price history. */
export function dailyPrices(candles) {
  const days = new Map();
  for (const c of [...candles].sort((a, b) => a[0] - b[0])) days.set(Math.floor(c[0] / 86400), [c[0] * 1000, c[4]]);
  return [...days.values()];
}

/** Where today's premium sits among the past ones. Needs a month of days to mean anything. */
export function standing(points, today) {
  if (points.length < 20) return null;
  const values = points.map((p) => p[1]).sort((a, b) => a - b);
  const at = (q) => values[Math.round(q * (values.length - 1))];
  return {
    days: values.length, low: at(0.1), median: at(0.5), high: at(0.9),
    cheaperThanPct: Math.round((values.filter((v) => v > today).length / values.length) * 100)
  };
}

/** UTC milliseconds of a New York clock time on a date. Handles daylight saving. */
export function nyTime(date, hour, minute = 0) {
  const [y, m, d] = date.split('-').map(Number);
  const clock = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });
  for (const offset of [4, 5]) {
    const t = Date.UTC(y, m - 1, d, hour + offset, minute);
    const parts = Object.fromEntries(clock.formatToParts(t).map((p) => [p.type, p.value]));
    if (Number(parts.hour) === hour && Number(parts.minute) === minute) return t;
  }
  return null;
}

/**
 * How far was the token from the real opening price in the last hour before the US open?
 * candles: hourly [seconds, o, h, l, c, v]. shares: [{ date, open }]. Returns percent misses
 * and how many trading days there were; a day with no token trade in the last 2 hours is skipped.
 */
export function openingMisses(candles, shares, k, now = Date.now()) {
  const ends = candles.map((c) => [(c[0] + 3600) * 1000, c[4]]).sort((a, b) => a[0] - b[0]);
  const misses = [];
  let days = 0, i = 0;
  for (const s of [...shares].sort((a, b) => a.date.localeCompare(b.date))) {
    const open = nyTime(s.date, 9, 30);
    if (!open || open > now || !(s.open > 0)) continue;
    if (!ends.length || open < ends[0][0]) continue; // before the token's history starts
    days++;
    while (i < ends.length && ends[i][0] <= open) i++;
    const last = ends[i - 1];
    if (!last || open - last[0] > 2 * 3600e3) continue;
    const miss = Math.abs(last[1] / (s.open * k) - 1) * 100;
    if (miss <= SUSPECT_PCT) misses.push(miss);
  }
  return { misses, days };
}

const median = (v) => { const s = [...v].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };

/** Per issuer: the typical miss and how many observations it rests on. */
export function summariseMisses(byIssuer, minimum = 20) {
  return [...byIssuer].map(([issuer, m]) => ({
    issuer, n: m.values.length, days: m.days, stocks: m.stocks.size,
    median: m.values.length ? median(m.values) : null,
    mean: m.values.length ? m.values.reduce((a, b) => a + b, 0) / m.values.length : null,
    enough: m.values.length >= minimum
  })).sort((a, b) => (a.median ?? Infinity) - (b.median ?? Infinity));
}

/**
 * The weekend, hour by hour: each token's premium to Friday's 4pm New York close, from Friday
 * evening to Monday morning, as an average over weekends. Returns Map(hour offset -> values).
 */
export const WEEKEND_HOURS = Array.from({ length: 34 }, (_, i) => i * 2); // 0..66 hours after the Friday close
export function weekendProfile(candles, shares, k, now = Date.now()) {
  const ends = candles.map((c) => [(c[0] + 3600) * 1000, c[4]]).sort((a, b) => a[0] - b[0]);
  const out = new Map(WEEKEND_HOURS.map((h) => [h, []]));
  let weekends = 0;
  for (const s of shares) {
    if (new Date(`${s.date}T12:00:00Z`).getUTCDay() !== 5 || !(s.close > 0)) continue;
    const t0 = nyTime(s.date, 16, 0);
    if (!t0 || t0 + 66 * 3600e3 > now || !ends.length || t0 < ends[0][0]) continue;
    weekends++;
    let i = 0;
    for (const h of WEEKEND_HOURS) {
      const at = t0 + h * 3600e3;
      while (i < ends.length && ends[i][0] <= at) i++;
      const last = ends[i - 1];
      if (!last || at - last[0] > 3 * 3600e3) continue;
      const pct = (last[1] / (s.close * k) - 1) * 100;
      if (Math.abs(pct) <= SUSPECT_PCT) out.get(h).push(pct);
    }
  }
  return { byHour: out, weekends };
}
