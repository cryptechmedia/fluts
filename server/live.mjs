import { getJson, throttle, cache } from './http.mjs';
import { mintInfo, premium, hasMarket, isUsMarketOpen, allocateSize } from './math.mjs';
import { sectorOf } from './sectors.mjs';
import { CHAINS, chainOfPlatform, chainById, tokenKey } from './chains.mjs';

export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const TOKEN_PROGRAMS = ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'];
const FIRST_BATCH = 40;
const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

export function createLive(env, gaps = {}) {
  // Paid keys (Analyst and up) and free Demo keys use different hosts and headers.
  const pro = env.COINGECKO_PLAN !== 'demo';
  const cg = `https://${pro ? 'pro-api' : 'api'}.coingecko.com/api/v3`;
  const cgHeader = pro ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key';
  const cgQ = throttle(gaps.cg ?? (pro ? 150 : 2100));
  const fhQ = throttle(gaps.finnhub ?? 1100);
  const jupQ = throttle(gaps.jupiter ?? (env.JUPITER_API_KEY ? 1050 : 2100));
  const memo = cache();
  const HOUR = 3600e3;

  const gecko = (path) => cgQ(() => getJson(cg + path, { headers: { [cgHeader]: env.COINGECKO_API_KEY } }));

  const rpc = async (method, params) => {
    const out = await getJson(env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
    }).catch((e) => {
      // The free public node refuses or throttles wallet lookups; a free key fixes it.
      throw new Error(env.SOLANA_RPC_URL ? e.message : `${e.message}. The free public Solana node is limited: add a free RPC address (for example from helius.dev) as SOLANA_RPC_URL in .env.`);
    });
    if (out.error) throw new Error(`Solana RPC: ${out.error.message}`);
    return out.result;
  };

  /** Which tokens exist on Solana, and which stock each one tracks. Changes rarely. */
  const details = new Map();
  let known = null;
  async function universe() {
    if (known && Date.now() - known.at < (known.missing ? 5 * 60e3 : 24 * HOUR)) return known.tokens;
    const rows = [];
    for (const type of ['stock', 'etf']) {
      for (let page = 1; page <= 8; page++) {
        const list = await gecko(`/rwas/markets?asset_type=${type}&per_page=250&page=${page}`);
        const fresh = list.filter((r) => !rows.some((x) => x.id === r.id));
        rows.push(...fresh);
        if (list.length < 250 || !fresh.length) break;
      }
    }
    rows.sort((a, b) => (b.tokenized_market_data?.total_volume ?? 0) - (a.tokenized_market_data?.total_volume ?? 0));
    const wanted = rows.slice(0, Number(env.MAX_STOCKS) || 600);
    let done = 0, missing = 0, failure;
    await Promise.all(wanted.map(async (row) => {
      if (details.has(row.id)) return;
      try { details.set(row.id, await gecko(`/rwas/${encodeURIComponent(row.id)}?tokens=true`)); }
      catch (e) { missing++; failure = e; }
      if (++done % 100 === 0) console.log(`Loading stock list: ${done} of ${wanted.length}`);
    }));
    if (missing && missing > wanted.length / 2) throw failure;
    const tokens = [];
    const otherPlatforms = new Map();
    for (const row of wanted) {
      const d = details.get(row.id);
      for (const t of d?.tokens ?? []) {
        for (const [platform, address] of Object.entries(t.platforms ?? {})) {
          const chain = chainOfPlatform.get(platform);
          if (!address) continue;
          if (!chain) { otherPlatforms.set(platform, (otherPlatforms.get(platform) ?? 0) + 1); continue; }
          tokens.push({
            id: t.id, mint: tokenKey(chain.id, address), address, chain: chain.id, chainName: chain.name,
            symbol: t.symbol.toUpperCase(), name: t.name,
            underlying: d.symbol.toUpperCase(), company: d.name, assetType: d.asset_type,
            issuer: t.issuer_details?.name ?? 'Unknown'
          });
        }
      }
    }
    known = { at: Date.now(), tokens, missing, otherPlatforms: [...otherPlatforms].sort((a, b) => b[1] - a[1]).map(([p, n]) => `${p} (${n})`) };
    return tokens;
  }

  const mints = (addresses) => memo('mints', HOUR / 4, async () => {
    const out = new Map();
    for (const group of chunks(addresses, 100)) {
      const res = await rpc('getMultipleAccounts', [group, { encoding: 'jsonParsed' }]);
      res.value.forEach((acc, i) => { const m = mintInfo(acc); if (m) out.set(group[i], m); });
    }
    return out;
  });

  // Share prices. Finnhub's free plan allows about one a second, so the most
  // traded stocks load first and the rest fill in behind them.
  const refs = new Map();
  let filling = false;
  async function reference(ticker) {
    try {
      const q = await fhQ(() => getJson(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(ticker)}&token=${env.FINNHUB_API_KEY}`));
      // Finnhub answers unknown tickers (e.g. pre-IPO names) with zeros.
      refs.set(ticker, { at: Date.now(), price: q.c > 0 ? q.c : null, asOf: q.t * 1000 });
    } catch (e) {
      refs.set(ticker, { ...refs.get(ticker), at: Date.now(), failed: true });
      return e;
    }
  }
  async function references(tickers) {
    const first = tickers.slice(0, FIRST_BATCH).filter((t) => !refs.has(t));
    const errors = await Promise.all(first.map(reference));
    if (first.length && errors.every(Boolean)) {
      first.forEach((t) => refs.delete(t));
      throw errors[0];
    }
    const maxAge = isUsMarketOpen() ? 5 * 60e3 : 30 * 60e3;
    const stale = tickers.filter((t) => !(refs.get(t)?.at > Date.now() - maxAge));
    if (stale.length && !filling) {
      filling = true;
      (async () => { for (const t of stale) await reference(t); })().finally(() => { filling = false; });
    }
  }

  async function loadMarket() {
    const base = await universe();
    if (!base.some((t) => t.chain === 'solana')) throw new Error('CoinGecko returned no Solana tokenized stocks');
    const warnings = [];

    // Solana must load. Every other chain is optional: if one fails, the rest still show.
    const onchain = new Map();
    for (const chain of CHAINS) {
      const here = base.filter((t) => t.chain === chain.id);
      if (!here.length) continue;
      try {
        for (const group of chunks([...new Set(here.map((t) => t.address))], 30)) {
          const res = await gecko(`/onchain/networks/${chain.network}/tokens/multi/${group.join(',')}`);
          for (const d of res.data ?? []) onchain.set(tokenKey(chain.id, d.attributes.address), d.attributes);
        }
      } catch (e) {
        if (chain.id === 'solana') throw e;
        warnings.push(`${chain.name} prices could not be loaded (${e.message}), so it is missing for now.`);
      }
    }
    if (known.otherPlatforms?.length) console.log(`Chains not tracked: ${known.otherPlatforms.join(', ')}`);
    const coins = new Map();
    for (const group of chunks(base.map((t) => t.id), 250)) {
      const res = await gecko(`/coins/markets?vs_currency=usd&per_page=250&ids=${group.map(encodeURIComponent).join(',')}`);
      for (const c of res) coins.set(c.id, c);
    }

    let mintMap = new Map();
    try { mintMap = await mints(base.filter((t) => t.chain === 'solana').map((t) => t.mint)); }
    catch (e) { warnings.push(`Share multipliers unavailable, premiums hidden (${e.message})`); }

    // Only tokens that really trade on Solana need a share price.
    const live = (t) => { const o = onchain.get(t.mint); return o && hasMarket(Number(o.price_usd), Number(o.volume_usd?.h24), Number(o.total_reserve_in_usd)); };
    const tickers = [...new Set(base.filter(live).map((t) => t.underlying))];
    await references(tickers);
    const failed = tickers.filter((t) => refs.get(t)?.failed && !refs.get(t).price).length;
    // A stock with a large share multiplier on Solana (say 8 shares per token) usually has the same on other chains.
    // sharesPerToken then picks the multiplier only when the token price really matches it, so a wrong price stays flagged.
    const bigMultiplier = new Map();
    for (const t of base) { const m = mintMap.get(t.mint)?.multiplier; if (t.chain === 'solana' && m > 1.05) bigMultiplier.set(t.underlying, m); }
    const priced = base.map((t) => {
      const o = onchain.get(t.mint);
      const solanaPrice = Number(o?.price_usd) || null;
      const m = mintMap.get(t.mint);
      const ref = refs.get(t.underlying);
      const idle = !live(t);
      const row = {
        ...t,
        price: solanaPrice ?? coins.get(t.id)?.current_price ?? null,
        priceSource: solanaPrice ? `${t.chainName} pools (CoinGecko onchain)` : 'CoinGecko aggregate, all venues',
        volume: Number(o?.volume_usd?.h24) || 0,
        liquidity: Number(o?.total_reserve_in_usd) || 0,
        // Outside Solana there is no scaled-amount setting to read, so one token counts as one share unless its price matches Solana's multiplier.
        multiplier: t.chain === 'solana' ? m?.multiplier ?? null : bigMultiplier.get(t.underlying) ?? 1,
        decimals: t.chain === 'solana' ? m?.decimals ?? null : Number(o?.decimals) || 18,
        idle,
        ref: ref?.price ?? null,
        refAsOf: ref?.asOf ?? null,
        sector: sectorOf(t.underlying, t.assetType)
      };
      // No multiplier means no trustworthy premium.
      // A price with no real trading behind it is not one anybody can get.
      return { ...row, premium: (m || t.chain !== 'solana') && !idle ? premium(row) : null };
    });
    const tokens = allocateSize(priced, new Map([...coins].map(([id, c]) => [id, Number(c.market_cap) || 0])));
    return {
      mode: 'live', tokens, warnings,
      pending: tickers.filter((t) => !refs.has(t)).length,
      coverage: {
        stocks: new Set(base.map((t) => t.underlying)).size, tokens: base.length, idle: tokens.filter((t) => t.idle).length,
        otherChains: known.otherPlatforms ?? [],
        byChain: Object.fromEntries(CHAINS.map((c) => [c.name, {
          listed: tokens.filter((t) => t.chain === c.id).length, trading: tokens.filter((t) => t.chain === c.id && !t.idle).length
        }]).filter(([, v]) => v.listed)),
        byIssuer: Object.fromEntries([...new Set(tokens.map((t) => t.issuer))].map((n) => [n, {
          listed: tokens.filter((t) => t.issuer === n).length, trading: tokens.filter((t) => t.issuer === n && !t.idle).length
        }]))
      }
    };
  }

  /** Executable Jupiter quote. Amounts are raw integer strings. */
  const quote = (inputMint, outputMint, amount) => memo(`q:${inputMint}:${outputMint}:${amount}`, 20e3, () => jupQ(async () => {
    const q = await getJson(
      `https://api.jup.ag/swap/v2/order?inputMint=${inputMint}&outputMint=${outputMint}&amount=${amount}`,
      { headers: env.JUPITER_API_KEY ? { 'x-api-key': env.JUPITER_API_KEY } : {} }
    );
    if (!(Number(q.outAmount) > 0)) throw new Error('No Jupiter route');
    return q;
  }));

  async function holdings(owner) {
    const out = [];
    const lists = await Promise.all(TOKEN_PROGRAMS.map((programId) => rpc('getTokenAccountsByOwner', [owner, { programId }, { encoding: 'jsonParsed' }])));
    for (const res of lists) {
      for (const a of res.value) {
        const info = a.account.data.parsed.info;
        if (info.tokenAmount.amount !== '0') out.push({ mint: info.mint, raw: info.tokenAmount.amount });
      }
    }
    return out;
  }

  const tdQ = throttle(gaps.shares ?? 7600);

  /** Solana candles for one token from CoinGecko onchain (Analyst plan and up), newest pages first. */
  const ohlcv = (token, aggregate, days, pages) => memo(`ohlcv:${aggregate}:${token.mint}`, 6 * HOUR, async () => {
    const network = chainById.get(token.chain ?? 'solana').network;
    const since = Date.now() / 1000 - (days + 5) * 86400;
    const out = [];
    let before = Math.floor(Date.now() / 1000);
    for (let page = 0; page < pages && before > since; page++) {
      const res = await gecko(`/onchain/networks/${network}/tokens/${token.address ?? token.mint}/ohlcv/hour?aggregate=${aggregate}&limit=1000&currency=usd&before_timestamp=${before}`);
      const list = res.data?.attributes?.ohlcv_list ?? [];
      if (!list.length) break;
      out.push(...list);
      const oldest = Math.min(...list.map((c) => c[0]));
      if (!(oldest < before)) break;
      before = oldest;
    }
    return out.filter((c) => c[0] >= since);
  });
  const candles = (token) => ohlcv(token, 4, 365, 3); // 4-hour candles, one year
  const hourly = (token) => ohlcv(token, 1, 95, 3);   // 1-hour candles, about three months

  /** Daily share closes. CoinGecko has none, so this needs a free Twelve Data key. */
  const shareHistory = (ticker) => env.TWELVEDATA_API_KEY ? memo(`td:${ticker}`, 6 * HOUR, () => tdQ(async () => {
    const res = await getJson(`https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(ticker)}&interval=1day&outputsize=370&apikey=${env.TWELVEDATA_API_KEY}`);
    if (res.status === 'error') throw new Error(`Twelve Data: ${res.message}`);
    return res.values.map((v) => ({ date: v.datetime.slice(0, 10), open: Number(v.open), close: Number(v.close) }));
  })) : null;

  return { loadMarket, quote, holdings, candles, hourly, shareHistory };
}
