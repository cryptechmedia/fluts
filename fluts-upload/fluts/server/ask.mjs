import { sizeBy, premiumIndex } from '../web/analytics.js';
// "Ask AI" page: answers market questions using only the data on screen.
// Google Gemini (has a free tier) if GEMINI_API_KEY is set, otherwise Claude.
const LIMIT = { perMinute: 6, perDay: 200 }; // protects the key if the app is public
let minute = [], day = [];

const SYSTEM = `You are Ask BUT, the assistant inside Fluts. Fluts compares tokenized stocks across chains (Solana, Ethereum, BNB Chain, Base, Arbitrum, Avalanche, Mantle, Monad, X Layer) and issuers with the real share price.
Reply with JSON only, no other text: {"answer": "plain English, under 100 words", "chart": null}
Add a chart only when the question compares things: "chart": {"title": "...", "unit": "%", "bars": [{"label": "...", "value": 1.23}]} with at most 10 bars. Use unit "$" for dollar values. Every value must be copied from DATA, never worked out or guessed.
Use only DATA for any figure; if it is not there, say so. premiumPct below 0 means the token is cheaper than the share. priceUsd is the token price. sizeUsd is the token's circulating market cap (market size). liquidity is money in the token's pools.
sizeByIssuer and sizeByChain are the market size of tokenized stocks. premiumIndexPct is the volume-weighted average premium across all tokens.
openingMiss is how far, in percent, an issuer's or chain's tokens typically were from the real opening price in the last hour before the US open (lower is better); observations is how many readings it rests on. weekendProfile is each issuer's average premium to Friday's close through the weekend.
Do not tell anyone to buy, sell or hold. Issuers differ in legal rights, so cheapest is not automatically equivalent. Premiums outside Solana assume one token equals one share. If mode is "demo", say the figures are made up.`;

const round = (n, d = 0) => (Number.isFinite(n) ? +n.toFixed(d) : null);
const asTokens = (list) => list.map((t) => ({
  symbol: t.symbol, stock: t.underlying, company: t.company, issuer: t.issuer, chain: t.chainName ?? 'Solana', sector: t.sector,
  priceUsd: round(t.price, 4), premiumPct: t.premium ? round(t.premium.pct, 2) : null, volume24h: round(t.volume), liquidity: round(t.liquidity),
  sizeUsd: round(t.size), ...(t.premium?.suspect && { suspect: true })
}));

/** Top tokens by volume, plus every token for any stock the question names, so "price of AAPL" is always answerable. */
export function context({ mode, marketOpen, asOf, tokens }, efficiency, question = '') {
  const q = ` ${question.toLowerCase().replace(/[^a-z0-9 ]/g, ' ')} `;
  const named = tokens.filter((t) => [t.underlying, t.symbol, t.company].some((v) => v && v.length > 1 && q.includes(` ${v.toLowerCase().replace(/[^a-z0-9 ]/g, '')} `)));
  const top = tokens.filter((t) => t.premium).sort((a, b) => b.volume - a.volume).slice(0, 60);
  const list = [...new Map([...named.slice(0, 40), ...top].map((t) => [t.mint, t])).values()];
  const miss = (rows) => rows?.filter((i) => i.enough).map((i) => ({ name: i.issuer, openingMissPct: round(i.median, 3), observations: i.n }));
  const done = efficiency?.status === 'done';
  const idx = premiumIndex(tokens);
  return JSON.stringify({
    mode, marketOpen, asOf: new Date(asOf).toISOString(),
    premiumIndexPct: round(idx.pct, 3), tokensInIndex: idx.tokens,
    sizeByIssuer: sizeBy(tokens, 'issuer').slice(0, 12).map((r) => ({ name: r.name, usd: round(r.usd) })),
    sizeByChain: sizeBy(tokens, 'chainName').map((r) => ({ name: r.name, usd: round(r.usd) })),
    openingMissByIssuer: done ? miss(efficiency.issuers) : undefined,
    openingMissByChain: done ? miss(efficiency.chains) : undefined,
    weekendProfile: done ? efficiency.weekend?.map((w) => ({ issuer: w.issuer, premiumPctAtHoursAfterFridayClose: Object.fromEntries(w.points.filter((_, i) => i % 5 === 0).map(([h, v]) => [h, round(v, 2)])) })) : undefined,
    tokens: asTokens(list)
  });
}

export async function ask(env, market, question, efficiency, now = Date.now()) {
  minute = minute.filter((t) => now - t < 60e3);
  day = day.filter((t) => now - t < 86400e3);
  if (minute.length >= LIMIT.perMinute || day.length >= LIMIT.perDay) throw new Error('Too many questions just now. Try again later.');
  minute.push(now); day.push(now);
  const prompt = `DATA:\n${context(market, efficiency, question)}\n\nQUESTION: ${question}`;
  return parseAnswer(await (env.GEMINI_API_KEY ? askGemini(env, prompt) : askClaude(env, prompt)));
}

/** The model is asked for JSON; fall back to plain text, and keep only a well-formed chart. */
export function parseAnswer(text) {
  let body;
  try { body = JSON.parse(text.replace(/^\s*```(?:json)?|```\s*$/g, '').trim()); } catch { return { answer: text.trim(), chart: null }; }
  const bars = Array.isArray(body.chart?.bars) ? body.chart.bars.filter((b) => typeof b?.label === 'string' && Number.isFinite(b.value)).slice(0, 10) : [];
  return {
    answer: String(body.answer ?? '').trim() || 'No answer came back.',
    chart: bars.length > 1 ? { title: String(body.chart.title ?? 'Comparison').slice(0, 80), unit: String(body.chart.unit ?? '').slice(0, 4), bars } : null
  };
}

const failure = (status) => new Error(
  status === 429 ? 'The AI service is busy or its free limit was reached. Wait a minute and try again.'
    : status === 400 || status === 401 || status === 403 ? 'The AI key was not accepted. Check the key in .env.'
      : `The AI service returned HTTP ${status}`);

// Google renames and retires models often, so try the next one if a name is gone.
const GEMINI_MODELS = ['gemini-3.1-flash-lite', 'gemini-3.5-flash', 'gemini-3.8-flash'];

async function askGemini(env, prompt) {
  let status;
  for (const model of env.GEMINI_MODEL ? [env.GEMINI_MODEL] : GEMINI_MODELS) {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', {
      method: 'POST', signal: AbortSignal.timeout(25000),
      headers: { 'content-type': 'application/json', authorization: `Bearer ${env.GEMINI_API_KEY}` },
      body: JSON.stringify({ model, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt }] })
    });
    if (res.ok) return (await res.json()).choices?.[0]?.message?.content || 'No answer came back.';
    status = res.status;
    if (status !== 404) break;
  }
  throw failure(status);
}

async function askClaude(env, prompt) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST', signal: AbortSignal.timeout(30000),
    headers: { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model: env.ANTHROPIC_MODEL || 'claude-haiku-5-5', max_tokens: 600, system: SYSTEM,
      messages: [{ role: 'user', content: prompt }]
    })
  });
  if (!res.ok) throw failure(res.status);
  const out = await res.json();
  return out.content?.filter((c) => c.type === 'text').map((c) => c.text).join('') || 'No answer came back.';
}
