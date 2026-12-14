import { allInFromShares, estimateShares, isUsMarketOpen, NETWORK_FEE_USD } from './math.mjs';
import { createLive, USDC } from './live.mjs';
import { demoMarket, demoPoints, demoEfficiency } from './demo.mjs';
import { premiumSeries, dailyPrices, standing, openingMisses, summariseMisses } from './past.mjs';

export function createService(env, { gaps, onSnapshot } = {}) {
  const demo = env.DEMO === '1' || !env.COINGECKO_API_KEY || !env.FINNHUB_API_KEY;
  const live = demo ? null : createLive(env, gaps);
  let current = null, building = null, nextBuild = 0, lastError = '', lastSnapshot = 0;
  const build = () => building ??= (async () => {
    try {
      const data = demo ? demoMarket() : await live.loadMarket();
      current = { ...data, asOf: Date.now(), marketOpen: isUsMarketOpen() };
      lastError = '';
      nextBuild = Date.now() + (data.pending ? 20e3 : 5 * 60e3);
      if (!demo && Date.now() - lastSnapshot >= 5 * 60e3) { lastSnapshot = Date.now(); onSnapshot?.(current); }
    } catch (e) {
      lastError = e.message;
      nextBuild = Date.now() + 30e3;
      throw e;
    } finally { building = null; }
  })();

  /** Answers from the last good load and refreshes behind it, so a dropped connection never blanks the page. */
  async function market() {
    if (!current) await build();
    else if (Date.now() >= nextBuild) build().catch((e) => console.error(e));
    return lastError ? { ...current, warnings: [...current.warnings, `Showing the last prices loaded. ${lastError}`] } : current;
  }

  async function buy(token, usd) {
    const info = { mint: token.mint, symbol: token.symbol, issuer: token.issuer, priceSource: token.priceSource,
      uncertaintyPct: token.premium.uncertaintyPct, suspect: token.premium.suspect };
    let shares = null, method = 'jupiter', note = '';
    if (live) {
      try {
        const q = await live.quote(USDC, token.mint, String(Math.round(usd * 1e6)));
        shares = (Number(q.outAmount) / 10 ** token.decimals) * token.multiplier;
      } catch (e) { note = e.message; }
    }
    if (shares === null) {
      method = 'estimate';
      shares = estimateShares({ usd, price: token.price, k: token.premium.k, liquidity: token.liquidity });
    }
    if (!shares) return { ...info, error: note || 'No quote and no liquidity figure' };
    return { ...info, method, note, ...allInFromShares({ usd, shares, ref: token.ref, premiumPct: token.premium.pct }) };
  }

  async function compare(underlying, usd) {
    const { tokens } = await market();
    const list = tokens.filter((t) => t.underlying === underlying && t.premium);
    const rows = [];
    for (const t of list) rows.push(await buy(t, usd));
    rows.sort((a, b) => (a.totalPct ?? Infinity) - (b.totalPct ?? Infinity));
    const clean = rows.filter((r) => !r.error && !r.suspect);
    return {
      underlying, usd, rows,
      // Dollar gap between the cheapest and dearest unflagged route for this order size.
      spreadUsd: clean.length > 1 ? ((clean.at(-1).totalPct - clean[0].totalPct) / 100) * usd : 0
    };
  }

  function positionOf(held, tokens) {
    const from = tokens.find((t) => t.mint === held.mint);
    const heldShares = (Number(held.raw) / 10 ** from.decimals) * from.multiplier;
    return { symbol: from.symbol, issuer: from.issuer, underlying: from.underlying, mint: from.mint,
      shares: heldShares, valueUsd: from.premium ? (from.price / from.premium.k) * heldShares : null, best: null };
  }

  /** Net result of selling a holding and rebuying the same stock from another issuer. */
  async function switchFrom(held, tokens) {
    const from = tokens.find((t) => t.mint === held.mint);
    const position = positionOf(held, tokens);
    const heldShares = position.shares;
    const others = tokens.filter((t) => t.underlying === from.underlying && t.mint !== from.mint && t.premium && !t.premium.suspect);
    if (!from.premium || !others.length) return position;

    let proceeds;
    if (live) {
      try { proceeds = Number((await live.quote(from.mint, USDC, held.raw)).outAmount) / 1e6; }
      catch (e) { return { ...position, note: `No sell quote: ${e.message}` }; }
    } else {
      const gross = position.valueUsd;
      proceeds = gross * (1 - 0.003) * (1 - gross / (from.liquidity / 2 + gross));
    }
    for (const t of others) {
      const r = await buy(t, proceeds);
      // Estimates are too rough to recommend a trade on in live mode.
      if (r.error || (live && r.method !== 'jupiter')) continue;
      const gainUsd = (r.shares - heldShares) * t.ref - 2 * NETWORK_FEE_USD;
      if (!position.best || gainUsd > position.best.gainUsd) position.best = { ...r, gainUsd };
    }
    return position;
  }

  async function wallet(owner) {
    const { tokens } = await market();
    let held;
    if (live) held = await live.holdings(owner);
    else if (owner === 'sample') held = [{ mint: 'SAMPLE-MSTR-on', raw: String(20e8) }, { mint: 'SAMPLE-TSLA-x', raw: String(5e8) }];
    else return { positions: [], note: 'Sample mode cannot match a real wallet. Add API keys, or use the sample wallet.' };
    const known = held.filter((h) => tokens.some((t) => t.mint === h.mint && t.decimals !== null));
    // Quotes are slow on the free Jupiter limit, so the list comes first and each switch is checked on request.
    const positions = known.map((h) => ({ ...positionOf(h, tokens), raw: h.raw }));
    return { positions, note: known.length ? '' : 'No tracked tokenized stocks in this wallet.' };
  }

  async function switchOne(mint, raw) {
    const { tokens } = await market();
    if (!tokens.some((t) => t.mint === mint)) throw new Error('Unknown token.');
    return switchFrom({ mint, raw }, tokens);
  }

  let eff = { status: 'idle' };
  /** Which issuer's token was closest to the real opening price. Measured once in the background. */
  async function efficiency() {
    const { tokens } = await market();
    if (demo) return demoEfficiency(tokens);
    if (!env.TWELVEDATA_API_KEY) return { status: 'unavailable', message: 'Needs a free Twelve Data key for share prices. Add TWELVEDATA_API_KEY to .env.' };
    const view = () => ({ status: eff.status, done: eff.done, total: eff.total, window: 90, issuers: eff.issuers, message: eff.message });
    if (eff.status === 'running' || (eff.status === 'done' && Date.now() - eff.at < 6 * 3600e3)) return view();
    const byStock = new Map();
    for (const t of tokens) {
      if (!t.premium || t.premium.suspect || t.liquidity < 10000) continue;
      byStock.set(t.underlying, [...(byStock.get(t.underlying) ?? []), t]);
    }
    // Stocks several issuers trade, most traded first: that is where issuers can be compared.
    const stocks = [...byStock].filter(([, v]) => new Set(v.map((t) => t.issuer)).size >= 2)
      .sort((a, b) => b[1].reduce((s, t) => s + t.volume, 0) - a[1].reduce((s, t) => s + t.volume, 0)).slice(0, 8);
    if (!stocks.length) return { status: 'unavailable', message: 'No stock is traded by two issuers with enough liquidity yet.' };
    eff = { status: 'running', done: 0, total: stocks.length, at: Date.now() };
    const cutoff = new Date(Date.now() - 95 * 86400e3).toISOString().slice(0, 10);
    (async () => {
      const byIssuer = new Map();
      let failure;
      for (const [underlying, list] of stocks) {
        try {
          const shares = (await live.shareHistory(underlying)).filter((s) => s.date >= cutoff);
          for (const t of list) {
            const r = openingMisses(await live.hourly(t.mint), shares, t.premium.k);
            const m = byIssuer.get(t.issuer) ?? { values: [], days: 0, stocks: new Set() };
            m.values.push(...r.misses); m.days += r.days; m.stocks.add(underlying);
            byIssuer.set(t.issuer, m);
          }
        } catch (e) { failure = e; }
        eff.done++;
      }
      const issuers = summariseMisses(byIssuer);
      eff = issuers.some((i) => i.n)
        ? { status: 'done', done: eff.total, total: eff.total, at: Date.now(), issuers }
        : { status: 'idle', message: failure?.message ?? 'No token traded close enough to the open to measure.', at: 0 };
    })();
    return view();
  }


  /** A year of each venue's premium (or just its price, without share history). */
  async function past(underlying) {
    const { tokens } = await market();
    const list = tokens.filter((t) => t.underlying === underlying && t.premium).sort((a, b) => b.volume - a.volume);
    let shares = null, note = '';
    if (live) {
      try { shares = await live.shareHistory(underlying); }
      catch (e) { note = e.message; }
    }
    const basis = !live || shares ? 'premium' : 'price';
    const series = [];
    for (const t of list) {
      const row = { mint: t.mint, symbol: t.symbol, issuer: t.issuer, today: t.premium.pct };
      try {
        if (!live) row.points = demoPoints(t);
        else {
          const found = await live.candles(t.mint);
          if (shares) Object.assign(row, premiumSeries(found, shares, t.premium.k));
          else row.points = dailyPrices(found);
        }
        if (basis === 'premium') row.standing = standing(row.points, row.today);
      } catch (e) { row.error = e.message; row.points = []; }
      series.push(row);
    }
    return { underlying, basis, note, series };
  }

  return { demo, market, compare, wallet, switchOne, efficiency, past };
}
