import { readFile, mkdir, appendFile } from 'node:fs/promises';

export const MIN_READINGS = 12; // about an hour of 5-minute refreshes
const KEEP = 2000;

export function stdDev(values) {
  if (values.length < MIN_READINGS) return null;
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  return Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / (values.length - 1));
}

/** Premium readings saved on each live refresh, kept across restarts. */
export async function createHistory(dir) {
  const file = new URL('snapshots.jsonl', dir);
  const series = new Map();
  const remember = (rows, asOf) => {
    for (const [mint, pct] of rows) {
      const list = series.get(mint) ?? [];
      list.push([asOf, pct]);
      if (list.length > KEEP) list.shift();
      series.set(mint, list);
    }
  };
  const saved = await readFile(file, 'utf8').catch(() => '');
  for (const line of saved.split('\n')) {
    try { const s = JSON.parse(line); remember(s.rows, s.asOf); } catch { /* skip blank or half-written lines */ }
  }
  return {
    swing: (mint) => stdDev((series.get(mint) ?? []).map((p) => p[1])),
    points: (mint) => series.get(mint) ?? [],
    async add({ asOf, marketOpen, tokens }) {
      const rows = tokens.filter((t) => t.premium).map((t) => [t.mint, +t.premium.pct.toFixed(4)]);
      remember(rows, asOf);
      try {
        await mkdir(dir, { recursive: true });
        await appendFile(file, JSON.stringify({ asOf, marketOpen, rows }) + '\n');
      } catch (e) { console.warn('Snapshot not saved:', e.message); }
    }
  };
}
