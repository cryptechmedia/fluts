// "Ask AI" page: answers market questions using only the data on screen.
// Google Gemini (has a free tier) if GEMINI_API_KEY is set, otherwise Claude.
const LIMIT = { perMinute: 6, perDay: 200 }; // protects the key if the app is public
let minute = [], day = [];

const SYSTEM = `You are the assistant inside Fluts, which compares tokenized stocks on Solana with the real share price.
Reply with JSON only, no other text: {"answer": "plain English, under 100 words", "chart": null}
Add a chart only when the question compares things: "chart": {"title": "...", "unit": "%", "bars": [{"label": "...", "value": 1.23}]} with at most 10 bars. Every value must be copied from DATA, never worked out or guessed.
Use only DATA for any figure; if it is not there, say so. premiumPct below 0 means the token is cheaper than the share.
openingMissPct is how far, in percent, an issuer's tokens typically were from the real opening price in the last hour before the US open (lower means the token anticipated the open better); observations is how many readings it rests on.
Do not tell anyone to buy, sell or hold. Issuers differ in legal rights, so cheapest is not automatically equivalent. If mode is "demo", say the figures are made up.`;

export function context({ mode, marketOpen, asOf, tokens }, efficiency) {
  return JSON.stringify({
    mode, marketOpen, asOf: new Date(asOf).toISOString(),
    openingMiss: efficiency?.status === 'done' ? efficiency.issuers.filter((i) => i.enough).map((i) => ({ issuer: i.issuer, openingMissPct: +i.median.toFixed(3), observations: i.n })) : undefined,
    tokens: tokens.filter((t) => t.premium).sort((a, b) => b.volume - a.volume).slice(0, 80).map((t) => ({
      symbol: t.symbol, stock: t.underlying, issuer: t.issuer, sector: t.sector,
      premiumPct: +t.premium.pct.toFixed(2), volume24h: Math.round(t.volume), liquidity: Math.round(t.liquidity),
      ...(t.premium.suspect && { suspect: true })
    }))
  });
}

export async function ask(env, market, question, efficiency, now = Date.now()) {
  minute = minute.filter((t) => now - t < 60e3);
  day = day.filter((t) => now - t < 86400e3);
  if (minute.length >= LIMIT.perMinute || day.length >= LIMIT.perDay) throw new Error('Too many questions just now. Try again later.');
  minute.push(now); day.push(now);
  const prompt = `DATA:\n${context(market, efficiency)}\n\nQUESTION: ${question}`;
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
