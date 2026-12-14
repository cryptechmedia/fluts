import { allInFromShares, estimateShares, isUsMarketOpen, NETWORK_FEE_USD } from './math.mjs';
import { createLive, USDC } from './live.mjs';
import { demoMarket, demoPoints, demoEfficiency } from './demo.mjs';
import { premiumSeries, dailyPrices, standing, openingMisses, summariseMisses, weekendProfile, WEEKEND_HOURS } from './past.mjs';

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
    const info = { mint: token.mint, chain: token.chain, chainName: token.chainName, symbol: token.symbol, issuer: token.issuer, priceSource: token.priceSource,
      uncertaintyPct: token.premium.uncertaintyPct, suspect: token.premium.suspect };
    let shares = null, method = 'jupiter', note = '';
    if (live && token.chain === 'solana') {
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
    // Jupiter quotes exist for Solana only; other chains get a labelled estimate from pool depth.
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
    const others = tokens.filter((t) => t.chain === 'solana' && t.underlying === from.underlying && t.mint !== from.mint && t.premium && !t.premium.suspect);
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
    if (/^0x[0-9a-fA-F]{40}$/.test(owner)) return { positions: [], note: 'That is an EVM address. Holdings currently read Solana wallets only. Paste a Solana address, or use the Map and Screener to compare tokens on every chain.' };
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
  /** Measured once in the background: opening-price accuracy and the weekend profile, by issuer and by chain. */
  async function efficiency() {
    const { tokens } = await market();
    if (demo) return demoEfficiency(tokens);
    if (!env.TWELVEDATA_API_KEY) return { status: 'unavailable', message: 'Needs a free Twelve Data key for share prices. Add TWELVEDATA_API_KEY to .env.' };
    const view = () => ({ status: eff.status, done: eff.done, total: eff.total, window: 90, issuers: eff.issuers, chains: eff.chains, weekend: eff.weekend, stocks: eff.names, message: eff.message });
    if (eff.status === 'running' || (eff.status === 'done' && Date.now() - eff.at < 6 * 3600e3)) return view();
    const byStock = new Map();
    for (const t of tokens) {
      if (!t.premium || t.premium.suspect || t.liquidity < 10000) continue;
      byStock.set(t.underlying, [...(byStock.get(t.underlying) ?? []), t]);
    }
    // Stocks several venues trade, most traded first: that is where venues can be compared.
    const stocks = [...byStock].filter(([, v]) => new Set(v.map((t) => t.issuer + t.chain)).size >= 2)
      .sort((a, b) => b[1].reduce((s, t) => s + t.volume, 0) - a[1].reduce((s, t) => s + t.volume, 0)).slice(0, 8);
    if (!stocks.length) return { status: 'unavailable', message: 'No stock is traded by two venues with enough liquidity yet.' };
    eff = { status: 'running', done: 0, total: stocks.length, at: Date.now(), names: stocks.map(([u]) => u) };
    const cutoff = new Date(Date.now() - 100 * 86400e3).toISOString().slice(0, 10);
    (async () => {
      const miss = { issuer: new Map(), chain: new Map() };
      const wk = new Map(); // issuer -> { byHour: Map, weekends }
      let failure;
      for (const [underlying, list] of stocks) {
        try {
          const shares = (await live.shareHistory(underlying)).filter((s) => s.date >= cutoff);
          for (const t of list) {
            const found = await live.hourly(t);
            const r = openingMisses(found, shares, t.premium.k);
            for (const [kind, name] of [['issuer', t.issuer], ['chain', t.chainName]]) {
              const m = miss[kind].get(name) ?? { values: [], days: 0, stocks: new Set() };
              m.values.push(...r.misses); m.days += r.days; m.stocks.add(underlying);
              miss[kind].set(name, m);
            }
            const w = weekendProfile(found, shares, t.premium.k);
            const acc = wk.get(t.issuer) ?? { byHour: new Map(WEEKEND_HOURS.map((h) => [h, []])), weekends: 0 };
            for (const [h, v] of w.byHour) acc.byHour.get(h).push(...v);
            acc.weekends += w.weekends;
            wk.set(t.issuer, acc);
          }
        } catch (e) { failure = e; }
        eff.done++;
      }
      const issuers = summariseMisses(miss.issuer), chains = summariseMisses(miss.chain);
      const weekend = [...wk].map(([issuer, a]) => ({
        issuer, weekends: a.weekends,
        points: WEEKEND_HOURS.filter((h) => a.byHour.get(h).length >= 5).map((h) => [h, a.byHour.get(h).reduce((x, y) => x + y, 0) / a.byHour.get(h).length]),
        n: WEEKEND_HOURS.reduce((n, h) => n + a.byHour.get(h).length, 0)
      })).filter((x) => x.points.length > 3);
      eff = issuers.some((i) => i.n)
        ? { status: 'done', done: eff.total, total: eff.total, at: Date.now(), names: eff.names, issuers, chains, weekend }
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
          const found = await live.candles(t);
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
