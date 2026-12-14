import { test } from 'node:test';
import assert from 'node:assert/strict';
import { premium, mintInfo, isUsMarketOpen, estimateShares, allInFromShares, hasMarket } from '../server/math.mjs';
import { getJson } from '../server/http.mjs';
import { createService } from '../server/service.mjs';
import { USDC } from '../server/live.mjs';
import { squarify } from '../web/treemap.js';
import { screen, sortRows, groups, assets, search, venueGaps, quickAnswer, QUICK_QUESTIONS, sizeBy, totals, premiumIndex } from '../web/analytics.js';
import { premiumSeries, standing, openingMisses, nyTime, weekendProfile } from '../server/past.mjs';
import { createHistory, MIN_READINGS } from '../server/history.mjs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseAnswer, ask } from '../server/ask.mjs';
import { subscribe } from '../server/subscribe.mjs';
import { tokenKey } from '../server/chains.mjs';
import { allocateSize } from '../server/math.mjs';
import { pathToFileURL } from 'node:url';

test('premium sign and share multiplier', () => {
  assert.ok(Math.abs(premium({ price: 99, ref: 100 }).pct + 1) < 1e-9);
  // 10-for-1 split carried as a multiplier: not a 900% premium
  assert.ok(Math.abs(premium({ price: 700, ref: 70, multiplier: 10 }).pct) < 1e-9);
  assert.ok(Math.abs(premium({ price: 70, ref: 70, multiplier: 10 }).pct) < 1e-9);
  assert.ok(premium({ price: 100, ref: 100, multiplier: 1.003 }).uncertaintyPct > 0.29);
  assert.equal(premium({ price: 100, ref: null }), null);
});

test('pending multiplier applies only after its timestamp', () => {
  const acc = { data: { parsed: { info: { decimals: 8, extensions: [{ extension: 'scaledUiAmountConfig',
    state: { multiplier: '1', newMultiplier: '10', newMultiplierEffectiveTimestamp: 1000 } }] } } } };
  assert.equal(mintInfo(acc, 999).multiplier, 1);
  assert.equal(mintInfo(acc, 1000).multiplier, 10);
});

test('market hours across DST', () => {
  assert.equal(isUsMarketOpen(new Date('2026-12-10T14:30:00Z')), true);
  assert.equal(isUsMarketOpen(new Date('2026-12-10T03:55:00Z')), false);
  assert.equal(isUsMarketOpen(new Date('2026-07-10T13:30:00Z')), true);
  assert.equal(isUsMarketOpen(new Date('2026-12-12T15:00:00Z')), false);
});

test('bigger orders cost more', () => {
  const cost = (usd) => allInFromShares({ usd, ref: 100, premiumPct: 0,
    shares: estimateShares({ usd, price: 100, k: 1, liquidity: 1e5 }) }).totalPct;
  assert.ok(cost(10000) > cost(1000));
});

test('treemap fills the area', () => {
  const r = squarify([5, 3, 2, 1].map((value) => ({ value })), 400, 200);
  assert.ok(Math.abs(r.reduce((s, n) => s + n.w * n.h, 0) - 80000) < 1e-6);
});

test('live pipeline against documented response shapes (stubbed network)', async () => {
  const tok = (id, mint, issuer) => ({ id, symbol: id, name: id, platforms: { solana: mint }, issuer_details: { name: issuer } });
  const A = 'A'.repeat(43), B = 'B'.repeat(43);
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = new URL(url);
    if (u.hostname.endsWith('coingecko.com')) {
      assert.equal(u.hostname, 'pro-api.coingecko.com');
      assert.equal(init.headers['x-cg-pro-api-key'], 'k');
    }
    const json = (body) => new Response(JSON.stringify(body));
    if (u.hostname === 'finnhub.io') return json({ c: 100, t: 1 });
    if (u.hostname === 'api.jup.ag') {
      const sell = u.searchParams.get('outputMint') === USDC;
      // buying: $1000 gets 9.9 A or 10.1 B (8 decimals). selling 10 A returns $995.
      const out = sell ? '995000000' : u.searchParams.get('outputMint') === A ? '990000000' : '1010000000';
      return json({ outAmount: out });
    }
    if (u.hostname.includes('solana')) {
      const { method, params } = JSON.parse(init.body);
      if (method === 'getMultipleAccounts')
        return json({ result: { value: params[0].map(() => ({ data: { parsed: { info: { decimals: 8 } } } })) } });
      const first = params[1].programId.startsWith('Tokenkeg');
      return json({ result: { value: first ? [] : [{ account: { data: { parsed: { info: { mint: A, tokenAmount: { amount: '1000000000' } } } } } }] } });
    }
    if (u.pathname.endsWith('/rwas/markets')) return json(u.searchParams.get('asset_type') === 'stock' ? [{ id: 'acme' }] : []);
    if (u.pathname.endsWith('/rwas/acme')) return json({ symbol: 'acme', asset_type: 'stock', tokens: [tok('acmex', A, 'xStocks'), tok('acmeb', B, 'Other')] });
    if (u.pathname.includes('/tokens/multi/')) return json({ data: [A, B].map((a) => ({ attributes: { address: a, price_usd: a === A ? '101' : '99', volume_usd: { h24: '5000' }, total_reserve_in_usd: '90000' } })) });
    return json([]);
  };
  try {
    const s = createService({ COINGECKO_API_KEY: 'k', FINNHUB_API_KEY: 'k' }, { gaps: { cg: 0, finnhub: 0, jupiter: 0 } });
    const m = await s.market();
    assert.deepEqual(m.warnings, []);
    assert.equal(m.tokens.length, 2);
    const c = await s.compare('ACME', 1000);
    assert.equal(c.rows[0].symbol, 'ACMEB');
    assert.equal(c.rows[0].method, 'jupiter');
    const w = await s.wallet('C'.repeat(43));
    assert.equal(w.positions[0].best, null); // quotes are fetched on request, so the list is fast
    const sw = await s.switchOne(w.positions[0].mint, w.positions[0].raw);
    assert.equal(sw.best.symbol, 'ACMEB');
    assert.ok(Math.abs(sw.best.gainUsd - 9.96) < 1e-6);
  } finally { globalThis.fetch = real; }
});

const t = (mint, issuer, price, volume, liquidity = 1e6) => ({ mint, issuer, sector: 'Technology', price, ref: 100,
  volume, liquidity, premium: premium({ price, ref: 100 }) });

test('screener filters by premium, liquidity and all-in cost', () => {
  const list = [t('a', 'X', 99, 100), t('b', 'Y', 101, 300), t('c', 'Y', 99, 100, 100)];
  assert.deepEqual(screen(list, { maxPremium: '0' }, 1000).map((r) => r.mint), ['a', 'c']);
  assert.deepEqual(screen(list, { maxPremium: '0', minLiquidity: '1000' }, 1000).map((r) => r.mint), ['a']);
  assert.deepEqual(screen(list, { maxAllIn: '0' }, 1000).map((r) => r.mint), ['a']);
  assert.deepEqual(screen(list, { maxSwing: '1' }, 1000), []);
  assert.deepEqual(sortRows([{ v: null }, { v: 2 }, { v: 1 }], 'v', -1).map((r) => r.v), [2, 1, null]);
});

test('group premium is volume weighted', () => {
  const [g] = groups([t('a', 'Y', 99, 100), t('b', 'Y', 101, 300)], 'issuer');
  assert.ok(Math.abs(g.premiumPct - 0.5) < 1e-9);
  assert.deepEqual([g.cheap, g.rich], [1, 1]);
});

test('premium swing needs enough readings and survives a restart', async () => {
  const dir = pathToFileURL(await mkdtemp(join(tmpdir(), 'basis-')) + '/');
  const first = await createHistory(dir);
  for (let i = 0; i < MIN_READINGS; i++) {
    assert.equal(first.swing('a'), null);
    await first.add({ asOf: i, marketOpen: false, tokens: [{ mint: 'a', premium: { pct: i % 2 } }] });
  }
  assert.ok(first.swing('a') > 0.5);
  assert.deepEqual(first.points('a')[1], [1, 1]);
  assert.equal((await createHistory(dir)).swing('a'), first.swing('a'));
});

test('help sends the on-screen data to the AI and limits the rate', async () => {
  const real = globalThis.fetch;
  let sent;
  globalThis.fetch = async (url, init) => { sent = { url, ...init }; return new Response(JSON.stringify({ content: [{ type: 'text', text: 'ok' }] })); };
  const market = { mode: 'demo', marketOpen: false, asOf: 0, tokens: [t('a', 'X', 99, 100)] };
  try {
    assert.equal((await ask({ ANTHROPIC_API_KEY: 'k' }, market, 'cheap?', undefined, 1000)).answer, 'ok');
    assert.equal(sent.headers['x-api-key'], 'k');
    assert.match(JSON.parse(sent.body).messages[0].content, /"premiumPct":-1/);
    for (let i = 0; i < 5; i++) await ask({ ANTHROPIC_API_KEY: 'k' }, market, 'q', undefined, 1000);
    await assert.rejects(ask({ ANTHROPIC_API_KEY: 'k' }, market, 'q', undefined, 1000), /Too many/);
  } finally { globalThis.fetch = real; }
});

test('map has one tile per stock with a weighted average and extremes', () => {
  const [a, ...rest] = assets([{ ...t('a', 'X', 99, 300), underlying: 'N' }, { ...t('b', 'Y', 101, 100), underlying: 'N' }, { ...t('c', 'Z', 200, 100), underlying: 'N' }]);
  assert.equal(rest.length, 0);
  assert.ok(Math.abs(a.premium.pct + 0.5) < 1e-9);
  assert.deepEqual([a.low.issuer, a.high.issuer, a.issuer, a.volume], ['X', 'Y', '3 venues', 500]);
});

test('dead listings get no premium and tiny pools no estimate', () => {
  assert.equal(hasMarket(10, 0, 1.1), false);
  assert.equal(hasMarket(10, 135000, 0), true);
  assert.equal(estimateShares({ usd: 1000, price: 100, k: 1, liquidity: 1.1 }), null);
});

test('network errors retry, name only the host, and never the key', async () => {
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new TypeError('fetch failed'); };
  try {
    await assert.rejects(getJson('https://finnhub.io/api/v1/quote?token=SECRET', {}, 1),
      (e) => e.message.includes('finnhub.io') && !e.message.includes('SECRET'));
    assert.equal(calls, 3);
  } finally { globalThis.fetch = real; }
});

test('search matches company names and venue gaps rank the widest first', () => {
  const rows = [
    { ...t('a', 'X', 99, 100), underlying: 'TSLA', symbol: 'TSLAX', company: 'Tesla' },
    { ...t('b', 'Y', 101, 100), underlying: 'TSLA', symbol: 'TSLAON', company: 'Tesla' },
    { ...t('c', 'X', 99, 100), underlying: 'N', symbol: 'NX' },
    { ...t('d', 'Y', 104, 100), underlying: 'N', symbol: 'NON' }
  ];
  assert.deepEqual(search(rows, 'tesla').map((r) => r.mint), ['a', 'b']);
  assert.deepEqual(venueGaps(rows).map((g) => g.underlying), ['N', 'TSLA']);
});

test('a failed refresh keeps the last prices on screen', async () => {
  const real = globalThis.fetch, now = Date.now;
  let down = false;
  globalThis.fetch = async (url, init) => {
    if (down) throw new TypeError('fetch failed');
    const u = new URL(url), A = 'A'.repeat(43);
    const json = (b) => new Response(JSON.stringify(b));
    if (u.hostname === 'finnhub.io') return json({ c: 100, t: 1 });
    if (u.hostname.includes('solana')) return json({ result: { value: JSON.parse(init.body).params[0].map(() => ({ data: { parsed: { info: { decimals: 8 } } } })) } });
    if (u.pathname.endsWith('/rwas/markets')) return json(u.searchParams.get('asset_type') === 'stock' ? [{ id: 'acme' }] : []);
    if (u.pathname.endsWith('/rwas/acme')) return json({ symbol: 'acme', asset_type: 'stock', tokens: [{ id: 'x', symbol: 'x', platforms: { solana: A } }] });
    if (u.pathname.includes('/tokens/multi/')) return json({ data: [{ attributes: { address: A, price_usd: '101', total_reserve_in_usd: '90000' } }] });
    return json([]);
  };
  try {
    const s = createService({ COINGECKO_API_KEY: 'k', FINNHUB_API_KEY: 'k' }, { gaps: { cg: 0, finnhub: 0 } });
    assert.equal((await s.market()).warnings.length, 0);
    down = true;
    Date.now = () => now() + 6 * 60e3;
    await s.market(); // starts the refresh that fails
    await new Promise((r) => setTimeout(r, 4500));
    const after = await s.market();
    assert.equal(after.tokens.length, 1);
    assert.match(after.warnings[0], /last prices loaded.*coingecko/);
  } finally { globalThis.fetch = real; Date.now = now; }
});

test('a year of premium pairs each share close with the last candle before it', () => {
  const at = (iso) => Date.parse(iso) / 1000;
  const candles = [[at('2026-06-01T16:00:00Z'), 0, 0, 0, 101], [at('2026-06-01T20:00:00Z'), 0, 0, 0, 150], [at('2026-06-02T16:00:00Z'), 0, 0, 0, 99]];
  const shares = [{ date: '2026-06-02', close: 100 }, { date: '2026-06-01', close: 100 }];
  assert.deepEqual(premiumSeries(candles, shares, 1).points.map((p) => p[1]), [1, -1]);
  const year = Array.from({ length: 100 }, (_, i) => [i, i < 50 ? -1 : 1]);
  assert.equal(standing(year, 0).cheaperThanPct, 50);
  assert.equal(standing(year.slice(0, 5), 0), null);
});

test('ready questions give a chart worked out from the data', () => {
  const list = [{ ...t('a', 'X', 99, 100), symbol: 'AX' }, { ...t('b', 'Y', 101, 100), symbol: 'BY' }];
  const low = quickAnswer(QUICK_QUESTIONS[2], list);
  assert.match(low.chart.bars[0].label, /^AX \(X/);
  assert.ok(Math.abs(low.chart.bars[0].value + 1) < 1e-9);
  assert.match(quickAnswer(QUICK_QUESTIONS[3], list).text, /Not enough readings/);
  const eff = { status: 'done', window: 90, issuers: [{ issuer: 'Y', median: 0.2, n: 50, enough: true }, { issuer: 'X', median: 0.5, n: 5, enough: false }] };
  assert.deepEqual(quickAnswer(QUICK_QUESTIONS[3], list, eff).chart.bars, [{ label: 'Y', value: 0.2 }]);
});

test('Gemini is used when its key is set, moving on if a model name is gone', async () => {
  const real = globalThis.fetch;
  const models = [];
  globalThis.fetch = async (url, init) => {
    models.push(JSON.parse(init.body).model);
    return models.length === 1 ? new Response('', { status: 404 }) : new Response(JSON.stringify({ choices: [{ message: { content: 'hi' } }] }));
  };
  try {
    const market = { mode: 'demo', marketOpen: false, asOf: 0, tokens: [] };
    assert.equal((await ask({ GEMINI_API_KEY: 'k' }, market, 'q', undefined, Date.now() + 9e8)).answer, 'hi');
    assert.equal(models.length, 2);
  } finally { globalThis.fetch = real; }
});

test('AI answers keep only well-formed charts', () => {
  const ok = parseAnswer('```json\n{"answer":"A","chart":{"title":"T","unit":"%","bars":[{"label":"x","value":1},{"label":"y","value":-2},{"label":"z","value":"bad"}]}}\n```');
  assert.equal(ok.answer, 'A');
  assert.equal(ok.chart.bars.length, 2);
  assert.equal(parseAnswer('just words').chart, null);
  assert.equal(parseAnswer('{"answer":"B","chart":{"bars":[{"label":"x","value":1}]}}').chart, null);
});

test('opening miss compares the last hour before the US open with the real open', () => {
  // 2026-03-02 is winter (open 14:30 UTC); candle 13:00-14:00 UTC closes at 101, share opened at 100.
  const hourly = [[Date.parse('2026-03-02T13:00:00Z') / 1000, 100, 102, 99, 101, 5]];
  const r = openingMisses(hourly, [{ date: '2026-03-02', open: 100 }], 1, Date.parse('2026-03-05T00:00:00Z'));
  assert.equal(r.misses.length, 1);
  assert.ok(Math.abs(r.misses[0] - 1) < 1e-9);
  // too stale (last candle ended 5h before open) is skipped, not guessed
  const stale = [[Date.parse('2026-03-02T09:00:00Z') / 1000, 100, 100, 100, 100, 5]];
  assert.equal(openingMisses(stale, [{ date: '2026-03-02', open: 100 }], 1, Date.parse('2026-03-05T00:00:00Z')).misses.length, 0);
  assert.equal(nyTime('2026-07-01', 9, 30), Date.parse('2026-07-01T13:30:00Z'));
});

test('sign-ups go to Buttondown with the key kept on the server', async () => {
  let call;
  const ok = async (url, init) => { call = { url, init }; return new Response('{}', { status: 201 }); };
  assert.deepEqual(await subscribe({}, 'a@b.co', ok), { stored: false });
  assert.deepEqual(await subscribe({ BUTTONDOWN_API_KEY: 'k' }, 'a@b.co', ok), { stored: true });
  assert.equal(call.init.headers.authorization, 'Token k');
  assert.equal(JSON.parse(call.init.body).email_address, 'a@b.co');
  await assert.rejects(subscribe({ BUTTONDOWN_API_KEY: 'k' }, 'nope', ok), /valid email/);
  const dup = async () => new Response('{"detail":"already subscribed"}', { status: 400 });
  assert.deepEqual(await subscribe({ BUTTONDOWN_API_KEY: 'k' }, 'a@b.co', dup), { stored: true });
  const bad = async () => new Response('', { status: 401 });
  await assert.rejects(subscribe({ BUTTONDOWN_API_KEY: 'k' }, 'a@b.co', bad), /not set up/);
});

test('market size adds up by issuer and chain, and the index weights by volume', () => {
  const a = { ...t('a', 'X', 101, 100), size: 300, chainName: 'Solana', chain: 'solana', volume: 100, idle: false };
  const b = { ...t('b', 'Y', 99, 100), size: 100, chainName: 'Base', chain: 'base', volume: 300, idle: false };
  assert.deepEqual(sizeBy([a, b], 'chainName'), [{ name: 'Solana', usd: 300 }, { name: 'Base', usd: 100 }]);
  assert.equal(totals([a, b]).size, 400);
  assert.equal(totals([a, b]).chains, 2);
  assert.ok(Math.abs(premiumIndex([a, b]).pct - (1 * 100 + -1 * 300) / 400) < 1e-9);
  assert.equal(quickAnswer(QUICK_QUESTIONS[1], [a, b]).chart.bars[0].label, 'Solana');
});

test('weekend profile follows a token from Friday close to Monday', () => {
  // Friday 2026-03-06 close is 21:00 UTC (winter). A token candle every hour at 101 vs a 100 close.
  const start = Date.parse('2026-03-06T20:00:00Z') / 1000;
  const candles = Array.from({ length: 80 }, (_, i) => [start + i * 3600, 101, 101, 101, 101, 5]);
  const r = weekendProfile(candles, [{ date: '2026-03-06', close: 100 }], 1, Date.parse('2026-03-12T00:00:00Z'));
  assert.equal(r.weekends, 1);
  assert.ok(Math.abs(r.byHour.get(10)[0] - 1) < 1e-9);
});

test('tokens on other chains keep a chain-prefixed key', () => {
  assert.equal(tokenKey('solana', 'AbC'), 'AbC');
  assert.equal(tokenKey('base', '0xABC'), 'base:0xabc');
});

test('market size uses circulating market cap, split by liquidity across chains', () => {
  const tokens = [
    { id: 'a', liquidity: 300, idle: false }, { id: 'a', liquidity: 100, idle: false },
    { id: 'b', liquidity: 50, idle: true }, { id: 'c', liquidity: 10, idle: false }
  ];
  const out = allocateSize(tokens, new Map([['a', 1000], ['b', 500]]));
  assert.deepEqual(out.map((t) => t.size), [750, 250, null, null]);
});
