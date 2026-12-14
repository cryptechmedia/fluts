import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { squarify } from './treemap.js';
import { BarChart, LineChart, DownloadIcon, SERIES_COLORS, exportMap } from './charts.jsx';
import { screen, sortRows, groups, assets, search, venueGaps, quickAnswer, QUICK_QUESTIONS } from './analytics.js';
import { venueUrl } from './venues.js';

const pct = (n) => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(2)}%`;
const money = (n) => `${n < 0 ? '−' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const compact = (n) => '$' + Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
const jupLink = (mint) => `https://jup.ag/swap?sell=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v&buy=${mint}`;

async function api(path) {
  const res = await fetch(path);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body;
}

// Charcoal when level with the share price; deepens to green (discount) or red (premium).
function shade(p) {
  if (!p) return { backgroundColor: '#232323', color: '#d9d9d9' };
  const t = Math.min(Math.abs(p.pct) / 2, 1) ** 0.55; // full colour at 2%, small gaps still visible
  const [a, b] = [[35, 35, 35], p.pct < 0 ? [0, 122, 61] : [170, 55, 39]];
  return { backgroundColor: `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t))})`, color: '#fff' };
}

function Heatmap({ tokens, sizeBy, selected, onSelect, demo, empty, short, title = 'Premium or discount to the share price' }) {
  const ref = useRef(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setBox({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  const tiles = squarify(tokens.filter((t) => t[sizeBy] > 0).map((t) => ({ t, value: t[sizeBy] })), box.w, box.h);
  const download = () => {
    const priced = tokens.filter((t) => t.premium).length;
    exportMap(tiles, box, {
      name: 'fluts-map', title,
      colour: (t) => shade(t.premium?.suspect ? null : t.premium).backgroundColor,
      label: (t) => (t.premium ? pct(t.premium.pct) : 'no ref'),
      footer: { head: `${tiles.length} tiles. Green: token cheaper than the share. Red: dearer. Full colour at ±2%.`,
        tail: `${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })} · ${priced} tokens · CoinGecko, Finnhub${demo ? ' · SAMPLE DATA' : ''}` }
    });
  };
  return (
    <div className={short ? 'map short' : 'map'} ref={ref}>
      {tiles.length > 0 && <button type="button" className="dl" aria-label="Download map as an image" title="Download as image" onClick={download}><DownloadIcon /></button>}
      {tiles.map(({ t, x, y, w, h }) => {
        const p = t.premium;
        const label = p ? pct(p.pct) : 'no ref';
        return (
          <button key={t.mint} className={`tile${p?.suspect ? ' suspect' : ''}${selected === t.underlying ? ' on' : ''}`}
            style={{ left: x, top: y, width: w, height: h, ...shade(p?.suspect ? null : p) }}
            onClick={() => onSelect(t.underlying)}
            aria-label={`${t.symbol}, ${t.issuer}, ${label}`}
            title={`${t.symbol} · ${t.issuer}\nPremium ${label}${p?.uncertaintyPct ? ` (±${p.uncertaintyPct.toFixed(2)}% unit uncertainty)` : ''}${p?.suspect ? '\nFlagged: check the data before trusting this' : ''}\n24h volume ${compact(t.volume)} · liquidity ${compact(t.liquidity)}\n${t.priceSource}`}>
            {w > 44 && h > 28 && <><b style={{ fontSize: Math.max(11, Math.min(w / 6, h / 3.5, 28)) }}>{t.symbol}</b>
              <span>{p?.suspect ? '⚠ ' : ''}{label}</span></>}
            {w > 58 && h > 54 && <small>{t.issuer}</small>}
            {t.low && w > 118 && h > 104 && <small className="range">Low {pct(t.low.premium.pct)} {t.low.issuer}<br />High {pct(t.high.premium.pct)} {t.high.issuer}</small>}
          </button>
        );
      })}
      <div className="watermark" aria-hidden="true"><span><img src="/logo.png" alt="" />Fluts</span>{demo && <small>sample data</small>}</div>
      {!tiles.length && <p className="empty">{empty}</p>}
    </div>
  );
}

function Calculator({ underlying, underlyings, onPick, marketOpen, demo }) {
  const [usd, setUsd] = useState('1000');
  const [res, setRes] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setRes(null); setError('');
    if (!(Number(usd) >= 1)) return;
    let stale = false;
    const timer = setTimeout(() => api(`/api/quote?underlying=${underlying}&usd=${usd}`)
      .then((r) => !stale && setRes(r)).catch((e) => !stale && setError(e.message)), 500);
    return () => { stale = true; clearTimeout(timer); };
  }, [underlying, usd]);

  return (
    <section className="panel">
      <h2>All-in cost to buy</h2>
      <div className="controls">
        <label>Stock <select value={underlying} onChange={(e) => onPick(e.target.value)}>
          {underlyings.map((u) => <option key={u}>{u}</option>)}</select></label>
        <label>Trade size (USD) <input type="number" min="1" value={usd} onChange={(e) => setUsd(e.target.value)} /></label>
      </div>
      {error && <p className="warn">{error}</p>}
      {!res && !error && <p className="muted">{Number(usd) >= 1 ? 'Getting quotes…' : 'Enter a trade size of at least $1.'}</p>}
      {res && <>
        {res.spreadUsd > 0.01 && <p className="headline">Choosing well saves <b>{money(res.spreadUsd)}</b> on this order.</p>}
        <div className="scroll"><table className="cost">
          <thead><tr><th>Token</th><th>Premium</th><th>Slippage + fees</th><th>All-in vs share</th><th>Cost per share</th><th>Shares</th><th></th></tr></thead>
          <tbody>
            {res.rows.map((r, i) => r.error ? (
              <tr key={r.mint}><td>{r.symbol}<small>{r.issuer}</small></td><td colSpan="6" className="muted">{r.error}</td></tr>
            ) : (
              <tr key={r.mint} className={i === 0 && !r.suspect ? 'best' : ''}>
                <td>{r.symbol}<small>{r.issuer}{i === 0 && !r.suspect ? ' · lowest cost' : ''}{r.suspect ? ' · ⚠ check data' : ''}</small></td>
                <td data-label="Premium">{pct(r.premiumPct)}{r.uncertaintyPct > 0 && <small>±{r.uncertaintyPct.toFixed(2)}% units</small>}</td>
                <td data-label="Slippage + fees">{pct(r.executionPct + r.networkPct)}<small>{r.method === 'jupiter' ? 'Jupiter quote' : 'estimated from liquidity'}</small></td>
                <td data-label="All-in vs share"><b>{pct(r.totalPct)}</b><small>{money(r.overFairUsd)}</small></td>
                <td data-label="Cost per share">{money(r.costPerShare)}</td>
                <td data-label="Shares">{r.shares.toFixed(4)}</td>
                <td className="buy">
                  {venueUrl(r.issuer) && <a href={venueUrl(r.issuer)} target="_blank" rel="noopener noreferrer">Buy on {r.issuer} ↗</a>}
                  {!demo && <a href={jupLink(r.mint)} target="_blank" rel="noopener noreferrer">Swap on Jupiter ↗</a>}
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
        {!res.rows.length && <p className="muted">No priced tokens for this stock.</p>}
        <p className="muted">All-in = premium + slippage + fees, against the {marketOpen ? 'latest' : 'last'} share price.
          Issuers differ in legal rights, dividends and redemption, so the cheapest token is not automatically equivalent.
          "Buy on" opens the issuer’s own site, where country limits and ID checks may apply and the price may differ.</p>
      </>}
    </section>
  );
}

const RANGES = [['1M', 31], ['3M', 92], ['1Y', 366]];

function useEfficiency() {
  const [res, setRes] = useState(null);
  useEffect(() => {
    let timer, stopped = false;
    const poll = () => api('/api/efficiency').then((r) => { if (stopped) return; setRes(r); if (r.status === 'running') timer = setTimeout(poll, 6000); })
      .catch((e) => !stopped && setRes({ status: 'unavailable', message: e.message }));
    poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, []);
  return res;
}

const when = (ms) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

function History({ underlying }) {
  const [res, setRes] = useState(null);
  const [error, setError] = useState('');
  const [days, setDays] = useState(366);
  useEffect(() => {
    setRes(null); setError('');
    let stale = false;
    api(`/api/history?underlying=${underlying}`).then((r) => !stale && setRes(r)).catch((e) => !stale && setError(e.message));
    return () => { stale = true; };
  }, [underlying]);
  const premium = res?.basis === 'premium';
  const since = Date.now() - days * 86400e3;
  const lines = (res?.series ?? []).map((s) => ({ ...s, shown: s.points.filter((p) => p[0] >= since) })).filter((s) => s.shown.length > 1);
  const readings = lines.reduce((n, s) => n + s.shown.length, 0);
  const dates = lines.flatMap((s) => s.shown.map((p) => p[0]));
  return (
    <section className="panel">
      <h2>{premium ? `${underlying}: premium to the share price, by issuer` : `${underlying}: token price, by issuer`}</h2>
      <p className="muted">{premium ? 'Lines that sit closer to the dashed zero line track the share price better. Download the chart to share it.'
        : res ? 'Share price history is not switched on, so this compares token prices only.' : 'How each issuer’s token has traded.'}</p>
      <div className="controls">{RANGES.map(([label, n]) => <button key={label} aria-pressed={days === n} onClick={() => setDays(n)}>{label}</button>)}</div>
      {error && <p className="warn">{error}</p>}
      {res?.note && <p className="warn">{res.note}</p>}
      {!res && !error && <p className="muted">Loading a year of prices. This can take a few seconds.</p>}
      {res && !lines.length && !error && <p className="muted">Not enough history for this stock yet.</p>}
      {lines.length > 0 && <LineChart
        name={`fluts-${underlying}-${premium ? 'premium' : 'price'}`}
        title={`${underlying}: ${premium ? 'token premium to the share price' : 'token price in USD'}`}
        subtitle={`${lines.length} ${lines.length === 1 ? 'issuer' : 'issuers'}, ${when(Math.min(...dates))} to ${when(Math.max(...dates))}`}
        series={lines.map((s, i) => ({ name: `${s.symbol} (${s.issuer})`, color: SERIES_COLORS[i % SERIES_COLORS.length], points: s.shown }))}
        unit={premium ? '%' : ''} zeroLine={premium}
        footer={`${readings} readings, one per day${premium ? ' at the 4pm New York close' : ' (4-hour candles)'}. Token prices: CoinGecko onchain (Solana).${premium ? ' Share closes: Twelve Data.' : ''} Today’s shares-per-token figure is applied to every day.`} />}
      {lines.filter((s) => s.standing).map((s) => (
        <p className="verdict" key={s.mint}><b>{s.symbol}</b> ({s.issuer}): today {pct(s.today)}, cheaper than on <b>{s.standing.cheaperThanPct}%</b> of the past {s.standing.days} trading days. Most days fell between {pct(s.standing.low)} and {pct(s.standing.high)}.</p>
      ))}
    </section>
  );
}

const PAGES = [['', 'Map'], ['screener', 'Screener'], ['groups', 'Groups'], ['portfolio', 'Holdings'], ['ask', 'Ask AI']];

function useRoute() {
  const read = () => location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const change = () => { setRoute(read()); scrollTo(0, 0); };
    addEventListener('hashchange', change);
    return () => removeEventListener('hashchange', change);
  }, []);
  return route;
}

const go = (path) => { location.hash = `/${path}`; };

const Brand = () => <h1><img src="/logo.png" alt="" width="18" height="18" />Fluts</h1>;

// No password. The address stays in this browser until storage is agreed.
// Phone browsers have no wallet built in, so offer to reopen the page inside Phantom.
function WalletError({ message }) {
  const here = encodeURIComponent(location.href);
  return <p className="warn">{message} {/Android|iPhone|iPad/i.test(navigator.userAgent) &&
    <a href={`https://phantom.app/ul/browse/${here}?ref=${here}`}>Open in the Phantom app</a>}</p>;
}

function Welcome({ onEnter, count }) {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  async function submit(e) {
    e.preventDefault();
    const address = email.trim();
    setBusy(true); setProblem('');
    try {
      const res = await fetch('/api/subscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: address }) });
      const body = await res.json();
      if (!res.ok) { setProblem(body.error || 'Could not save your email.'); setBusy(false); return; }
    } catch { setProblem('Could not reach the app server.'); setBusy(false); return; }
    onEnter(address);
  }
  return (
    <main className="welcome">
      <p className="mark"><img src="/logo.png" alt="" width="22" height="22" />Fluts</p>
      <h1>The S&amp;P 500 did more while the market was closed</h1>
      <p>From 2015 to August 2026, buying SPY at the close and selling at the next open returned about <b className="up">123%</b>. Buying at the open and selling at the close returned about <b>67%</b>.</p>
      <p>Tokenized stocks keep trading after the bell. <b>Fluts</b> shows where their price is at a discount or a premium to the last share price{count ? `, covering ${count} stocks` : ''}.</p>
      <form onSubmit={submit}>
        <label>Email<input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Subscribe'}</button>
      </form>
      {problem && <p className="warn" role="alert">{problem}</p>}
      <button className="link" onClick={() => onEnter('skipped')}>Continue without email</button>
      <p className="muted small">We use your email only to send Fluts updates. You can unsubscribe in any email.</p>
      <p className="small"><a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">Powered by CoinGecko API</a></p>
    </main>
  );
}

function AskAI({ tokens, asOf }) {
  const [ai, setAi] = useState(null);
  const [question, setQuestion] = useState('');
  const [chat, setChat] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api('/api/help').then((r) => setAi(r.ai)).catch(() => setAi(false)); }, []);

  async function send(text) {
    if (!text || busy) return;
    setQuestion('');
    setBusy(true);
    if (QUICK_QUESTIONS.includes(text)) {
      // The ready questions are worked out from the data itself, instantly, with no AI key.
      const eff = text === QUICK_QUESTIONS[2] ? await api('/api/efficiency').catch(() => null) : null;
      setChat((c) => [...c, { q: text, ...quickAnswer(text, tokens, eff) }]);
      return setBusy(false);
    }
    try {
      const res = await fetch('/api/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: text }) });
      const body = await res.json();
      setChat((c) => [...c, { q: text, text: res.ok ? body.answer : body.error, chart: res.ok ? body.chart : null, ai: res.ok }]);
    } catch { setChat((c) => [...c, { q: text, text: 'Could not reach the app server.' }]); }
    setBusy(false);
  }

  return (
    <>
      <section className="panel">
        <h2>Ask about the market</h2>
        {ai === false && <p className="muted">Typed questions are not switched on yet. The three below are answered straight from the data.</p>}
        <div className="chips">{QUICK_QUESTIONS.map((s) => <button key={s} disabled={busy} onClick={() => send(s)}>{s}</button>)}</div>
        <div aria-live="polite">
          {chat.map((m, i) => <div className="turn" key={i}><p className="q">{m.q}</p><p className="a">{m.text}</p>
            {m.chart && <BarChart name="fluts-answer" title={m.chart.title} subtitle={m.ai ? 'Drawn from the AI answer. Check the figures on the other pages.' : undefined}
              bars={m.chart.bars} unit={m.chart.unit ?? '%'} footer={`${m.chart.bars.length} bars. Data as of ${new Date(asOf).toLocaleString('en-GB')}. Sources: CoinGecko, Finnhub, Twelve Data.`} />}</div>)}
          {busy && <p className="muted">Thinking…</p>}
        </div>
        <form className="ask" onSubmit={(e) => { e.preventDefault(); if (ai) send(question.trim()); }}>
          <input aria-label="Your question" maxLength="500" placeholder="Ask a question, e.g. chart the cheapest tech tokens" disabled={!ai} value={question} onChange={(e) => setQuestion(e.target.value)} />
          <button className="primary" disabled={!ai || busy}>Ask</button>
        </form>
        {ai && <p className="muted">AI answers can be wrong, and any chart it draws only uses figures it was given. Check the other pages.</p>}
      </section>
      <section className="panel">
        <h2>What the words mean</h2>
        <dl>
          <dt>Premium or discount</dt><dd>How far the token trades above or below the real share price.</dd>
          <dt>All-in cost</dt><dd>The premium or discount plus slippage and fees for your order size.</dd>
          <dt>Opening miss</dt><dd>How far a token’s price, in the last hour before the US market opened, was from the share’s real opening price. Smaller is better.</dd>
          <dt>Premium swing</dt><dd>How much the premium has moved across saved readings.</dd>
          <dt>Liquidity</dt><dd>Money sitting in the token’s Solana pools. More of it means a large order moves the price less.</dd>
        </dl>
      </section>
    </>
  );
}

// One plain line per page: what it is for.
const INTRO = {
  '': 'Which tokenized stocks cost less (green) or more (red) than the real share. Tap a tile to compare issuers.',
  screener: 'Filter every token by price gap, total cost, trading volume and liquidity.',
  groups: 'Which issuer tracks the US open best, and whether an issuer or sector is trading cheap or expensive right now.',
  portfolio: 'What a Solana wallet holds, and whether the same stock is better value from another issuer.',
  ask: 'Plain answers about today’s prices.'
};

function Coverage({ tokens, coverage }) {
  const by = coverage?.byIssuer;
  const count = new Map();
  for (const t of tokens) if (!t.idle) count.set(t.issuer, (count.get(t.issuer) ?? 0) + 1);
  const issuers = [...count].sort((a, b) => b[1] - a[1]);
  const hidden = by ? Object.entries(by).filter(([, v]) => v.trading === 0 && v.listed > 0) : [];
  return (
    <p className="coverage">Covering <b>{new Set(tokens.filter((t) => !t.idle).map((t) => t.underlying)).size} stocks and ETFs</b> that trade on Solana, from <b>{issuers.length} issuers</b>: {issuers.map(([n, c]) => `${n} (${c} tokens${by?.[n] ? ` of ${by[n].listed} listed` : ''})`).join(', ')}.
      {hidden.length > 0 && ` Listed by CoinGecko but not trading on Solana, so left out: ${hidden.map(([n, v]) => `${n} (${v.listed})`).join(', ')}.`}</p>
  );
}

const COLUMNS = [['symbol', 'Token'], ['issuer', 'Issuer'], ['sector', 'Sector'], ['premiumPct', 'Premium'], ['allIn', 'Est. all-in'],
  ['volume', '24h volume'], ['liquidity', 'Liquidity'], ['swing', 'Premium swing']];
const NUMBER_FILTERS = [['minPremium', 'Premium from %'], ['maxPremium', 'Premium to %'], ['maxAllIn', 'Max all-in %'],
  ['minVolume', 'Min volume $'], ['minLiquidity', 'Min liquidity $'], ['maxSwing', 'Max swing %']];

const SearchBox = ({ value, onChange }) => (
  <input className="search" type="search" aria-label="Search stocks" placeholder="Search a stock or company, e.g. NVDA or Tesla" value={value} onChange={(e) => onChange(e.target.value)} />
);

function Screener({ tokens, onPick, query }) {
  const [count, setCount] = useState(50);
  const [filters, setFilters] = useState({});
  const [usd, setUsd] = useState('1000');
  const [sort, setSort] = useState({ key: 'premiumPct', dir: 1 });
  const rows = sortRows(screen(search(tokens, query), filters, Number(usd)), sort.key, sort.dir);
  return (
    <section className="panel">
      <h2>Screener</h2>
      <div className="controls filters">
        <label>Order size $ <input type="number" min="1" value={usd} onChange={(e) => setUsd(e.target.value)} /></label>
        {NUMBER_FILTERS.map(([k, label]) => (
          <label key={k}>{label} <input type="number" step="any" placeholder="any" value={filters[k] ?? ''} onChange={(e) => setFilters({ ...filters, [k]: e.target.value })} /></label>
        ))}
        <button onClick={() => setFilters({})}>Clear</button>
      </div>
      <div className="scroll"><table className="screen">
        <thead><tr>{COLUMNS.map(([k, label]) => (
          <th key={k} aria-sort={sort.key === k ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}>
            <button className="plain" onClick={() => setSort({ key: k, dir: sort.key === k ? -sort.dir : 1 })}>{label}{sort.key === k ? (sort.dir > 0 ? ' ↑' : ' ↓') : ''}</button>
          </th>
        ))}</tr></thead>
        <tbody>{rows.slice(0, count).map((r) => (
          <tr key={r.mint}>
            <td><button className="plain name" onClick={() => onPick(r.underlying)}>{r.symbol}</button><small className="phone">{r.issuer}</small>{r.premium.suspect && <small>⚠ check data</small>}</td>
            <td>{r.issuer}</td><td>{r.sector}</td><td>{pct(r.premiumPct)}</td>
            <td>{r.allIn == null ? '—' : pct(r.allIn)}</td>
            <td>{compact(r.volume)}</td><td>{compact(r.liquidity)}</td>
            <td>{r.swing == null ? '—' : `${r.swing.toFixed(2)}%`}</td>
          </tr>
        ))}</tbody>
      </table></div>
      {rows.length > count && <button onClick={() => setCount(count + 100)}>Show more ({rows.length - count} left)</button>}
      <p className="muted">{rows.length} tokens. Issuer and sector filters above apply here too. All-in is estimated from liquidity; select a token for its quote.
        Premium swing is the standard deviation of saved premium readings, a rough stand-in for tracking error. It stays blank until about an hour of live readings exist.</p>
    </section>
  );
}

function Efficiency() {
  const res = useEfficiency();
  const ok = res?.issuers?.filter((i) => i.enough) ?? [];
  const thin = res?.issuers?.filter((i) => !i.enough) ?? [];
  return (
    <section className="panel">
      <h2>Which issuer tracks the open best</h2>
      <p className="muted">Stocks keep trading as tokens overnight. The test: in the last hour before the US market opened, how far was each issuer’s token from the share’s real opening price? Smaller is better.</p>
      {!res && <p className="muted">Loading…</p>}
      {res?.status === 'unavailable' && <p className="warn">{res.message}</p>}
      {res?.status === 'idle' && <p className="muted">{res.message || 'Not measured yet.'}</p>}
      {res?.status === 'running' && <p className="muted">Measuring: {res.done} of {res.total} stocks done. This runs once in the background and takes about a minute.</p>}
      {res?.status === 'done' && ok.length > 0 && <BarChart name="fluts-opening-miss" decimals={2}
        title="Typical miss against the opening price"
        subtitle={`Median gap between the token’s price just before the US open and the real opening price, last ${res.window} days. Lower is better.`}
        bars={ok.map((i) => ({ label: i.issuer, value: i.median, note: `${i.n} readings, ${i.stocks} stocks` }))}
        footer={`${ok.reduce((n, i) => n + i.n, 0)} readings of ${ok.length} issuers on the ${ok[0].stocks === ok.at(-1).stocks ? ok[0].stocks : 'most traded'} stocks that two or more issuers trade. Days with no trade in the last 2 hours before the open are skipped. Tokens: CoinGecko onchain hourly. Opens: Twelve Data.${res.demo ? ' SAMPLE DATA.' : ''}`} />}
      {res?.status === 'done' && thin.length > 0 && <p className="muted">Too few readings to rank: {thin.map((i) => `${i.issuer} (${i.n})`).join(', ')}. At least 20 are needed.</p>}
      {res?.status === 'done' && !ok.length && <p className="muted">No issuer has the 20 readings needed for a fair comparison yet.</p>}
    </section>
  );
}

function Groups({ tokens, onPick }) {
  return (
    <>
    <Efficiency />
    <section className="panel">
      <h2>Which groups are rich or cheap</h2>
      <div className="pair">
        {[['issuer', 'Issuer'], ['sector', 'Sector']].map(([key, label]) => (
          <div className="scroll" key={key}><table className="grp">
            <thead><tr><th>{label}</th><th>Premium</th><th>Below / above</th><th>24h volume</th></tr></thead>
            <tbody>{groups(tokens, key).map((g) => (
              <tr key={g.name}>
                <td><button className="plain name" onClick={() => onPick(key, g.name)}>{g.name}</button></td>
                <td><span className="chip" style={shade({ pct: g.premiumPct })}>{pct(g.premiumPct)}</span></td>
                <td>{g.cheap} / {g.rich}</td><td>{compact(g.volume)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        ))}
      </div>
      <p className="muted">Average premium weighted by 24h volume. Flagged tokens are left out. Select a name to open it in the screener.</p>
    </section>
    </>
  );
}

function VenueGaps({ tokens, onPick }) {
  const rows = venueGaps(tokens);
  if (!rows.length) return null;
  const side = (t) => <>{pct(t.premium.pct)}<small>{t.issuer}</small></>;
  return (
    <section className="panel">
      <h2>Same stock, different price</h2>
      <div className="scroll"><table className="gaps">
        <thead><tr><th>Stock</th><th>Cheapest</th><th>Dearest</th><th>Gap on $1,000</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.underlying}>
            <td><button className="plain name" onClick={() => onPick(r.underlying)}>{r.underlying}</button></td>
            <td>{side(r.low)}</td><td>{side(r.high)}</td><td><b className="gain">{money(r.gap * 10)}</b></td>
          </tr>
        ))}</tbody>
      </table></div>
      <p className="muted">Price difference between venues before slippage and fees, for tokens with at least $10,000 of liquidity. Select a stock for the all-in cost. Issuers differ in legal rights.</p>
    </section>
  );
}

function Position({ p }) {
  const [sw, setSw] = useState(null);
  const [busy, setBusy] = useState(false);
  async function check() {
    setBusy(true);
    try { setSw(await api(`/api/switch?mint=${encodeURIComponent(p.mint)}&raw=${encodeURIComponent(p.raw)}`)); }
    catch (e) { setSw({ note: e.message }); }
    setBusy(false);
  }
  return (
    <div className="position">
      <b>{p.shares.toFixed(4)} {p.underlying}</b> via {p.symbol} ({p.issuer}){p.valueUsd != null && `, ${money(p.valueUsd)}`}
      <div>
        {!sw && <button disabled={busy} onClick={check}>{busy ? 'Quoting…' : 'Compare issuers'}</button>}
        {sw && (sw.best && sw.best.gainUsd >= 1
          ? <span className="gain">Switch to {sw.best.symbol} and gain about {money(sw.best.gainUsd)} of {p.underlying} exposure, after selling and rebuying costs.</span>
          : <span className="muted">{sw.note || (sw.best ? 'Stay put: switching costs more than it saves.' : 'No other issuer trades this stock with enough liquidity.')}</span>)}
      </div>
    </div>
  );
}

function Wallet({ demo, state, load, connect }) {
  const [address, setAddress] = useState('');
  return (
    <section className="panel">
      <h2>Your exposure</h2>
      <div className="controls">
        <button className="primary" onClick={connect}>Connect wallet</button>
        {demo && <button onClick={() => load('sample')}>Use sample wallet</button>}
      </div>
      <form className="ask" onSubmit={(e) => { e.preventDefault(); if (address.trim()) load(encodeURIComponent(address.trim())); }}>
        <input aria-label="Solana wallet address" placeholder="Or paste any Solana wallet address" value={address} onChange={(e) => setAddress(e.target.value)} />
        <button>View</button>
      </form>
      <p className="muted">Read-only: only the public address is used. Nothing is signed.</p>
      {state.status === 'loading' && <p className="muted">Reading holdings…</p>}
      {state.status === 'error' && <WalletError message={state.error} />}
      {state.status === 'done' && <>
        {state.note && <p className="muted">{state.note}</p>}
        {state.positions.map((p) => <Position key={p.mint} p={p} />)}
      </>}
    </section>
  );
}

function App() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [filters, setFilters] = useState({ issuer: 'All', sector: 'All', sizeBy: 'volume' });
  const [wallet, setWallet] = useState({ status: 'idle' });
  const [page, ticker] = useRoute();
  const [query, setQuery] = useState('');
  const [email, setEmail] = useState(() => { try { return localStorage.getItem('basis-email'); } catch { return null; } });
  function enter(value) {
    try { localStorage.setItem('basis-email', value); } catch { /* storage blocked: asked again next visit */ }
    setEmail(value);
  }

  async function load(owner) {
    setWallet({ status: 'loading' });
    try { setWallet({ status: 'done', ...(await api(`/api/wallet?owner=${owner}`)) }); }
    catch (e) { setWallet({ status: 'error', error: e.message }); }
  }
  async function connect() {
    const provider = window.phantom?.solana ?? window.solflare ?? window.backpack ?? window.solana;
    if (!provider) return setWallet({ status: 'error', error: 'No Solana wallet found. Install Phantom, Solflare or Backpack.' });
    try {
      const out = await provider.connect();
      load(String(out?.publicKey ?? provider.publicKey));
      return true;
    } catch (e) { setWallet({ status: 'error', error: e.message || 'Connection cancelled' }); }
  }

  // Check again sooner while share prices are still filling in or after a failure.
  useEffect(() => {
    let timer, stopped = false;
    const load = () => api('/api/market').then((d) => { setData(d); setError(''); return d.pending ? 15e3 : 60e3; })
      .catch((e) => { setError(e.message === 'Failed to fetch' ? 'The app server is not running.' : e.message); return 15e3; })
      .then((wait) => { if (!stopped) timer = setTimeout(load, wait); });
    load();
    return () => { stopped = true; clearTimeout(timer); };
  }, []);

  // Only live data may put a coverage number on the front page.
  if (!email) return <Welcome onEnter={enter} count={data?.mode === 'live' ? new Set(data.tokens.filter((t) => t.premium).map((t) => t.underlying)).size : 0} />;
  if (!data) return <main><Brand /><p className={error ? 'warn' : 'muted'}>{error || 'Loading every tokenized stock on Solana. The first load takes 1 to 3 minutes.'}</p></main>;

  const traded = data.tokens.filter((t) => t.premium);
  const options = (key) => ['All', ...[...new Set(traded.map((t) => t[key]))].sort()];
  const shown = data.tokens.filter((t) => ['issuer', 'sector'].every((k) => filters[k] === 'All' || t[k] === filters[k]));
  const underlyings = [...new Set(data.tokens.filter((t) => t.premium).map((t) => t.underlying))].sort();
  const priced = shown.filter((t) => t.premium && !t.premium.suspect).sort((a, b) => a.premium.pct - b.premium.pct);
  const MAP_LIMIT = 40; // beyond this the tiles are too small to read
  const matches = assets(search(shown, query)).sort((a, b) => b[filters.sizeBy] - a[filters.sizeBy]);
  const set = (k) => (e) => setFilters({ ...filters, [k]: e.target.value });
  const held = new Map((wallet.positions ?? []).map((p) => [p.mint, p.valueUsd]));
  const mine = data.tokens.filter((t) => held.has(t.mint)).map((t) => ({ ...t, value: held.get(t.mint) || 0 }));
  const demo = data.mode === 'demo';
  const openStock = (u) => go(`stock/${encodeURIComponent(u)}`);
  const known = underlyings.includes(ticker);
  const legend = <span className="legend">Discount <i /> Premium <em>full colour at ±2%</em></span>;
  const dropdown = (key, label) => (
    <label>{label} <select value={filters[key]} onChange={set(key)}>{options(key).map((o) => <option key={o}>{o}</option>)}</select></label>
  );

  return (
    <main>
      <header>
        <div><Brand /><p className="muted">Tokenized stocks on Solana against the real share price</p></div>
        <span className="status">{data.marketOpen ? '● US market open' : '○ US market closed: premium is against the last share price'}</span>
      </header>
      <nav>{PAGES.map(([path, label]) => <a key={path} href={`#/${path}`} aria-current={(page || '') === path ? 'page' : undefined}>{label}</a>)}</nav>
      {INTRO[page || ''] && <p className="intro">{INTRO[page || '']}</p>}
      {page === 'stock' && <p className="intro">What it costs to buy {ticker} from each issuer, and whether today’s price gap is normal.</p>}
      {['', 'screener', 'groups'].includes(page || '') && <Coverage tokens={traded} coverage={data.coverage} />}
      {demo && <p className="banner">Sample data. Every price and premium on this screen is made up. Add API keys in <code>.env</code> for live data.</p>}
      {[...data.warnings, error].filter(Boolean).map((w) => <p className="warn" key={w}>{w}</p>)}

      {data.pending > 0 && <p className="muted">Still loading share prices for {data.pending} stocks. They appear as they arrive.</p>}

      {!page && <>
        <SearchBox value={query} onChange={setQuery} />
        <div className="controls">
          {dropdown('issuer', 'Issuer')}{dropdown('sector', 'Sector')}
          <label>Size by <select value={filters.sizeBy} onChange={set('sizeBy')}><option value="volume">24h volume</option><option value="liquidity">Liquidity</option></select></label>
          {legend}
        </div>
        {query.trim() && <p className="chips">{matches.slice(0, 12).map((a) => <button key={a.underlying} onClick={() => openStock(a.underlying)}>{a.underlying} {pct(a.premium.pct)}</button>)}
          {!matches.length && <span className="muted">No stock trading on Solana matches “{query.trim()}”.</span>}</p>}
        <Heatmap tokens={matches.slice(0, MAP_LIMIT)} sizeBy={filters.sizeBy} onSelect={openStock} demo={demo} empty="No stocks match." />
        {priced.length > 1 && <p className="extremes">
          Cheapest <button onClick={() => openStock(priced[0].underlying)}>{priced[0].symbol} {pct(priced[0].premium.pct)}</button>
          Richest <button onClick={() => openStock(priced.at(-1).underlying)}>{priced.at(-1).symbol} {pct(priced.at(-1).premium.pct)}</button>
        </p>}
        <p className="muted">{matches.length > MAP_LIMIT ? `Showing the ${MAP_LIMIT} biggest of ${matches.length} stocks; search to find any other. ` : ''}
          Each tile is one stock: its colour and figure are the volume-weighted average across venues. Select it to see each venue.
          {data.coverage ? ` CoinGecko lists ${data.coverage.tokens} tokens for ${data.coverage.stocks} stocks and ETFs on Solana; ${data.coverage.idle} are hidden because almost nobody trades them.` : ''}
        </p>
        <VenueGaps tokens={shown} onPick={openStock} />
      </>}

      {page === 'screener' && <>
        <SearchBox value={query} onChange={setQuery} />
        <div className="controls">{dropdown('issuer', 'Issuer')}{dropdown('sector', 'Sector')}</div>
        <Screener tokens={shown} onPick={openStock} query={query} />
      </>}

      {page === 'groups' && <Groups tokens={data.tokens} onPick={(key, name) => { setFilters({ ...filters, issuer: 'All', sector: 'All', [key]: name }); go('screener'); }} />}

      {page === 'portfolio' && <>
        <Wallet demo={demo} state={wallet} load={load} connect={connect} />
        {mine.length > 0 && <>
          <div className="controls"><span>Your holdings, sized by position value</span>{legend}</div>
          <Heatmap title="Your holdings" tokens={mine} sizeBy="value" onSelect={openStock} demo={demo} empty="" />
        </>}
      </>}

      {page === 'ask' && <AskAI tokens={data.tokens} asOf={data.asOf} />}

      {page === 'stock' && (known ? <>
        <div className="controls"><a href="#/">← All stocks</a><h2 className="venue-title">{ticker} by venue</h2>{legend}</div>
        <Heatmap short tokens={data.tokens.filter((t) => t.underlying === ticker && t.premium).map((t, i, all) => ({
          ...t, symbol: t.issuer, issuer: t.symbol, size: Math.max(t.volume, all.reduce((s, x) => s + x.volume, 0) * 0.15, 1)
        }))} sizeBy="size" onSelect={() => {}} demo={demo} empty="" />
        <Calculator underlying={ticker} underlyings={underlyings} onPick={openStock} marketOpen={data.marketOpen} demo={demo} />
        <History underlying={ticker} />
      </> : <p className="warn">No priced token for “{ticker}”. <a href="#/">Back to the map</a></p>)}

      <footer className="muted">{data.mode === 'demo' ? 'All figures are sample data.' : <><a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">Powered by CoinGecko API</a>. Share prices: Finnhub. Quotes: Jupiter.</>} Updated {new Date(data.asOf).toLocaleTimeString()}.</footer>
    </main>
  );
}

createRoot(document.getElementById('root')).render(<App />);
