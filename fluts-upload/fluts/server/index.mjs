import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createService } from './service.mjs';
import { createHistory } from './history.mjs';
import { ask } from './ask.mjs';
import { subscribe } from './subscribe.mjs';

const dist = new URL('../dist/', import.meta.url);
const data = new URL('../data/', import.meta.url);

const history = await createHistory(data);
const service = createService(process.env, { onSnapshot: history.add });
if (!service.demo) service.market().catch((e) => console.error(e)); // start loading before the first visit
const FILES = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/styles.css': ['styles.css', 'text/css'], '/logo.png': ['logo.png', 'image/png'] };

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const send = (status, body, type = 'application/json') => {
    res.writeHead(status, { 'content-type': `${type}; charset=utf-8` });
    res.end(type === 'application/json' ? JSON.stringify(body) : body);
  };
  try {
    if (url.pathname === '/api/market') {
      const market = await service.market();
      return send(200, { ...market, tokens: market.tokens.map((t) => ({ ...t, swing: history.swing(t.mint) })) });
    }
    if (url.pathname === '/api/help') return send(200, { ai: Boolean(process.env.GEMINI_API_KEY || process.env.ANTHROPIC_API_KEY) });
    if (url.pathname === '/api/ask' && req.method === 'POST') {
      if (!(process.env.GEMINI_API_KEY || process.env.ANTHROPIC_API_KEY)) return send(503, { error: 'AI answers are not switched on yet.' });
      // Requiring JSON stops other websites posting to this key from a visitor's browser.
      if (!req.headers['content-type']?.startsWith('application/json')) return send(415, { error: 'Send JSON.' });
      let raw = '';
      for await (const chunk of req) { raw += chunk; if (raw.length > 4000) return send(413, { error: 'Question is too long.' }); }
      let question;
      try { question = String(JSON.parse(raw).question ?? '').trim(); } catch { return send(400, { error: 'Invalid request.' }); }
      if (!question || question.length > 500) return send(400, { error: 'Ask a question of up to 500 characters.' });
      return send(200, await ask(process.env, await service.market(), question, await service.efficiency()));
    }
    if (url.pathname === '/api/subscribe' && req.method === 'POST') {
      if (!req.headers['content-type']?.startsWith('application/json')) return send(415, { error: 'Send JSON.' });
      let raw = '';
      for await (const chunk of req) { raw += chunk; if (raw.length > 2000) return send(413, { error: 'Too long.' }); }
      let email;
      try { email = String(JSON.parse(raw).email ?? '').trim().toLowerCase(); } catch { return send(400, { error: 'Invalid request.' }); }
      try { return send(200, await subscribe(process.env, email)); }
      catch (e) { return send(e.status ?? 500, { error: e.message }); }
    }
    if (url.pathname === '/api/history') {
      const underlying = url.searchParams.get('underlying') ?? '';
      if (!/^[A-Z0-9.\-]{1,15}$/.test(underlying)) return send(400, { error: 'Unknown stock.' });
      return send(200, await service.past(underlying));
    }
    if (url.pathname === '/api/efficiency') return send(200, await service.efficiency());
    if (url.pathname === '/api/switch') {
      const mint = url.searchParams.get('mint') ?? '', raw = url.searchParams.get('raw') ?? '';
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$|^SAMPLE-[\w-]+$/.test(mint) || !/^\d{1,30}$/.test(raw)) return send(400, { error: 'Bad request.' });
      return send(200, await service.switchOne(mint, raw));
    }
    if (url.pathname === '/api/quote') {
      const underlying = url.searchParams.get('underlying') ?? '';
      const usd = Number(url.searchParams.get('usd'));
      if (!/^[A-Z0-9.\-]{1,15}$/.test(underlying) || !(usd >= 1 && usd <= 1e6))
        return send(400, { error: 'Enter a trade size between $1 and $1,000,000.' });
      return send(200, await service.compare(underlying, usd));
    }
    if (url.pathname === '/api/wallet') {
      const owner = url.searchParams.get('owner') ?? '';
      if (owner !== 'sample' && !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(owner)) return send(400, { error: 'Invalid wallet address.' });
      return send(200, await service.wallet(owner));
    }
    const file = FILES[url.pathname];
    if (file) return send(200, await readFile(new URL(file[0], dist)), file[1]);
    send(404, { error: 'Not found' });
  } catch (e) {
    console.error(e);
    send(502, { error: e.message });
  }
}).listen(Number(process.env.PORT) || 3000, process.env.RENDER ? '0.0.0.0' : '127.0.0.1', function () {
  console.log(`http://localhost:${this.address().port}  (${service.demo ? 'SAMPLE data' : 'live data; first load takes 1 to 3 minutes'})`);
});
