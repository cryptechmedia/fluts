// Pure pricing logic. No network calls here, so it is all unit-testable.

export const SUSPECT_PCT = 15;
export const NETWORK_FEE_USD = 0.02;
export const ASSUMED_POOL_FEE = 0.003; // used only when there is no live quote

/**
 * Shares of the underlying represented by one quoted token.
 * Token-2022 "scaled UI amount" means one token is not always one share, and a
 * price feed does not say whether it quotes the raw unit or the scaled unit.
 */
export function sharesPerToken({ price, ref, multiplier = 1, issuer = '' }) {
  const m = multiplier > 0 ? multiplier : 1;
  if (Math.abs(m - 1) < 1e-9) return { k: 1, uncertaintyPct: 0 };
  if (Math.abs(m - 1) > 0.05) {
    // Large multiplier: the price itself tells us which unit it is.
    const off = (k) => Math.abs(Math.log(price / (ref * k)));
    return { k: off(m) < off(1) ? m : 1, uncertaintyPct: 0 };
  }
  // Small multiplier: indistinguishable from a premium, so assume and disclose.
  return { k: /ondo/i.test(issuer) ? m : 1, uncertaintyPct: Math.abs(m - 1) * 100 };
}

export const MIN_ACTIVITY_USD = 1000;
// A pool with a few thousand dollars and no trades quotes a stale price nobody can get, so liquidity alone needs more.
export const MIN_LIQUIDITY_USD = 10000;
export const hasMarket = (price, volume, liquidity) =>
  price > 0 && (volume >= MIN_ACTIVITY_USD || liquidity >= MIN_LIQUIDITY_USD);

export function premium(token) {
  if (!(token.price > 0) || !(token.ref > 0)) return null;
  const { k, uncertaintyPct } = sharesPerToken(token);
  const pct = (token.price / (token.ref * k) - 1) * 100;
  return { pct, k, uncertaintyPct, suspect: Math.abs(pct) > SUSPECT_PCT };
}

/** All-in cost from an executable quote. `shares` already includes the multiplier. */
export function allInFromShares({ usd, shares, ref, premiumPct }) {
  const spent = usd + NETWORK_FEE_USD;
  const totalPct = (spent / shares / ref - 1) * 100;
  const networkPct = (NETWORK_FEE_USD / usd) * 100;
  return {
    shares,
    costPerShare: spent / shares,
    totalPct,
    premiumPct,
    executionPct: totalPct - premiumPct - networkPct,
    networkPct,
    overFairUsd: spent - shares * ref
  };
}

/** Fallback when no quote is available: constant-product impact on half the pool. */
export function estimateShares({ usd, price, k, liquidity }) {
  // In a pool this small relative to the order the formula returns nonsense.
  if (!(liquidity >= usd * 5)) return null;
  const impact = usd / (liquidity / 2 + usd);
  return (usd * (1 - impact) * (1 - ASSUMED_POOL_FEE)) / (price / k);
}

/** US regular session, 09:30-16:00 New York, weekdays. Ignores exchange holidays. */
export function isUsMarketOpen(date = new Date()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(date).map((x) => [x.type, x.value])
  );
  const mins = Number(p.hour) * 60 + Number(p.minute);
  return !['Sat', 'Sun'].includes(p.weekday) && mins >= 570 && mins < 960;
}

/** Reads the multiplier in force from a jsonParsed mint account. */
export function mintInfo(account, nowSec = Date.now() / 1000) {
  const info = account?.data?.parsed?.info;
  if (!info) return null;
  const cfg = info.extensions?.find((e) => e.extension === 'scaledUiAmountConfig')?.state;
  let multiplier = 1;
  if (cfg) {
    // A pending value takes effect at its timestamp without overwriting `multiplier`.
    const due = Number(cfg.newMultiplierEffectiveTimestamp) <= nowSec;
    multiplier = Number(due ? cfg.newMultiplier : cfg.multiplier);
  }
  return { decimals: info.decimals, multiplier };
}

/**
 * Market size per token: CoinGecko's circulating market cap for the token (circulating supply x price).
 * Issuers mint large supplies that sit unsold in their own wallets, so total supply x price badly overstates size.
 * CoinGecko gives one market cap per token across all chains, so where a token trades on several chains
 * it is split in proportion to each chain's pool liquidity. Tokens with no market cap get no size.
 */
export function allocateSize(tokens, marketCaps) {
  const liquidity = new Map();
  for (const t of tokens) if (!t.idle && t.liquidity > 0) liquidity.set(t.id, (liquidity.get(t.id) ?? 0) + t.liquidity);
  return tokens.map((t) => {
    const cap = marketCaps.get(t.id), total = liquidity.get(t.id);
    return { ...t, size: cap > 0 && total > 0 && !t.idle && t.liquidity > 0 ? (cap * t.liquidity) / total : null };
  });
}
