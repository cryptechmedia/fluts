// Synthetic data so the app runs without API keys. NOT real prices or premiums.
import { premium } from './math.mjs';
import { sectorOf } from './sectors.mjs';

const STOCKS = { NVDA: 180, TSLA: 400, AAPL: 260, MSFT: 480, GOOGL: 300, AMZN: 230, META: 620, SPY: 680,
  QQQ: 610, COIN: 270, MSTR: 190, HOOD: 120, AMD: 215, NFLX: 100, PLTR: 175, LLY: 1000, JPM: 310, CRCL: 85 };
const ISSUERS = [['xStocks', 'x'], ['Ondo', 'on'], ['Backpack', 'b']];

function random(seed) { return () => ((seed = (seed * 48271) % 2147483647) / 2147483647); }

export function demoMarket() {
  const r = random(7);
  const tokens = [];
  Object.entries(STOCKS).forEach(([ticker, ref], i) => {
    ISSUERS.forEach(([issuer, suffix], j) => {
      if (j === 2 && i % 3) return;
      const price = ref * (1 + (r() - 0.5) * (r() < 0.1 ? 0.09 : 0.025));
      const volume = Math.round(2e6 * r() ** 2 / (1 + i / 4)) + 5000;
      const row = {
        id: `sample-${ticker}-${suffix}`, mint: `SAMPLE-${ticker}-${suffix}`, symbol: `${ticker}${suffix}`,
        name: `${ticker} sample (${issuer})`, underlying: ticker, issuer, price, priceSource: 'Sample data',
        volume, liquidity: Math.round(250000 + volume * (1 + r() * 4)), multiplier: 1, decimals: 8, ref,
        refAsOf: Date.now(), sector: sectorOf(ticker, ['SPY', 'QQQ'].includes(ticker) ? 'etf' : 'stock')
      };
      tokens.push({ ...row, premium: premium(row) });
    });
  });
  return { mode: 'demo', tokens, warnings: [] };
}

/** A made-up year of premiums so the chart can be seen without keys. */
export function demoPoints(token, now = Date.now()) {
  const r = random([...token.mint].reduce((s, c) => s + c.charCodeAt(0), 1));
  let v = 0;
  return Array.from({ length: 250 }, (_, i) => {
    v = v * 0.8 + (r() - 0.5);
    return [now - (250 - i) * 1.45 * 86400e3, +v.toFixed(3)];
  });
}

/** Made-up opening-price accuracy per issuer, so the chart can be seen without keys. */
export function demoEfficiency(tokens) {
  const issuers = [...new Set(tokens.map((t) => t.issuer))];
  return {
    status: 'done', demo: true, done: 8, total: 8, window: 90,
    issuers: issuers.map((issuer, i) => ({ issuer, n: 300 - i * 40, days: 360, stocks: 8, median: 0.18 + i * 0.14, mean: 0.3 + i * 0.2, enough: true }))
  };
}
