import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { squarify } from './treemap.js';
import { BarChart, LineChart, DownloadIcon, SERIES_COLORS, exportMap } from './charts.jsx';
import { sizeBy, sumBy, totals, premiumIndex, money$, screen, sortRows, groups, assets, search, venueGaps, quickAnswer, QUICK_QUESTIONS } from './analytics.js';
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
    exportMap((w, h) => squarify(tokens.filter((t) => t[sizeBy] > 0).map((t) => ({ t, value: t[sizeBy] })), w, h), {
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
              <tr key={r.mint}><td>{r.symbol}<small>{r.issuer} · {r.chainName}</small></td><td colSpan="6" className="muted">{r.error}</td></tr>
            ) : (
              <tr key={r.mint} className={i === 0 && !r.suspect ? 'best' : ''}>
                <td>{r.symbol}<small>{r.issuer} · {r.chainName}{i === 0 && !r.suspect ? ' · lowest cost' : ''}{r.suspect ? ' · ⚠ check data' : ''}</small></td>
                <td data-label="Premium">{pct(r.premiumPct)}{r.uncertaintyPct > 0 && <small>±{r.uncertaintyPct.toFixed(2)}% units</small>}</td>
                <td data-label="Slippage + fees">{pct(r.executionPct + r.networkPct)}<small>{r.method === 'jupiter' ? 'Jupiter quote' : r.chain === 'solana' ? 'estimated from liquidity' : 'estimate: Jupiter covers Solana only'}</small></td>
                <td data-label="All-in vs share"><b>{pct(r.totalPct)}</b><small>{money(r.overFairUsd)}</small></td>
                <td data-label="Cost per share">{money(r.costPerShare)}</td>
                <td data-label="Shares">{r.shares.toFixed(4)}</td>
                <td className="buy">
                  {venueUrl(r.issuer) && <a href={venueUrl(r.issuer)} target="_blank" rel="noopener noreferrer">Buy on {r.issuer} ↗</a>}
                  {!demo && r.chain === 'solana' && <a href={jupLink(r.mint)} target="_blank" rel="noopener noreferrer">Swap on Jupiter ↗</a>}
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
        footer={`${readings} readings, one per day${premium ? ' at the 4pm New York close' : ' (4-hour candles)'}. Token prices: CoinGecko onchain.${premium ? ' Share closes: Twelve Data.' : ''} Today’s shares-per-token figure is applied to every day.`} />}
      {lines.filter((s) => s.standing).map((s) => (
        <p className="verdict" key={s.mint}><b>{s.symbol}</b> ({s.issuer}): today {pct(s.today)}, cheaper than on <b>{s.standing.cheaperThanPct}%</b> of the past {s.standing.days} trading days. Most days fell between {pct(s.standing.low)} and {pct(s.standing.high)}.</p>
      ))}
    </section>
  );
}

const PAGES = [['', 'Map'], ['market', 'Market'], ['compare', 'Compare'], ['screener', 'Screener'], ['portfolio', 'Holdings'], ['ask', 'Ask BUT']];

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
  async function submit(e) {
    e.preventDefault();
    const address = email.trim();
    setBusy(true);
    try {
      const res = await fetch('/api/subscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: address }) });
      await res.json();
    } catch { /* never block a visitor: they come in either way */ }
    onEnter(address);
  }
  return (
    <main className="welcome">
      <p className="mark"><img src="/logo.png" alt="" width="22" height="22" />Fluts</p>
      <h1>The S&amp;P 500 did more while the market was closed</h1>
      <p className="stat-line">From 2015 to August 2026, buying SPY at the close and selling at the next open returned about <b className="up">123%</b>. The reverse, open to close, returned about <b>67%</b>.</p>
      <p>Tokenized stocks keep trading after the bell. Fluts compares them against the real share price across chains and issuers{count ? `, covering ${count} stocks` : ''}.</p>
      <form onSubmit={submit}>
        <label>Email<input type="email" required autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <button className="primary" disabled={busy}>{busy ? 'Opening…' : 'Continue'}</button>
      </form>
      <button className="link" onClick={() => onEnter('skipped')}>Continue without email</button>
      <p className="muted small">Your email is used only for Fluts updates. <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">Data by CoinGecko API</a></p>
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
      const eff = text === QUICK_QUESTIONS[3] ? await api('/api/efficiency').catch(() => null) : null;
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
        <h2>Ask BUT</h2>
        {ai === false && <p className="muted">Typed questions are not switched on yet. The ready questions below are answered straight from the data.</p>}
        <div className="chips">{QUICK_QUESTIONS.map((s) => <button key={s} disabled={busy} onClick={() => send(s)}>{s}</button>)}</div>
        <div aria-live="polite">
          {chat.map((m, i) => <div className="turn" key={i}><p className="q">{m.q}</p><p className="a">{m.text}</p>
            {m.chart && <BarChart name="fluts-answer" title={m.chart.title} subtitle={m.ai ? 'Drawn from the AI answer. Check the figures on the other pages.' : undefined}
              bars={m.chart.bars} unit={m.chart.unit ?? '%'} footer={`${m.chart.bars.length} bars. Data as of ${new Date(asOf).toLocaleString('en-GB')}. Sources: CoinGecko, Finnhub, Twelve Data.`} />}</div>)}
          {busy && <p className="muted">Thinking…</p>}
        </div>
        <form className="ask" onSubmit={(e) => { e.preventDefault(); if (ai) send(question.trim()); }}>
          <input aria-label="Your question" maxLength="500" placeholder="Ask anything, e.g. price of AAPL on every venue" disabled={!ai} value={question} onChange={(e) => setQuestion(e.target.value)} />
          <button className="primary" disabled={!ai || busy}>Ask</button>
        </form>
        {ai && <p className="muted">AI answers can be wrong, and any chart it draws only uses figures it was given. Check the other pages.</p>}
      </section>
      <section className="panel">
        <h2>What the words mean</h2>
        <dl>
          <dt>Premium or discount</dt><dd>How far the token trades above or below the real share price.</dd>
          <dt>All-in cost</dt><dd>The premium or discount plus slippage and fees for your order size.</dd>
          <dt>Market size</dt><dd>Circulating supply times price, from CoinGecko: the value of a stock’s tokens actually out in the market.</dd>
          <dt>Opening miss</dt><dd>How far a token’s price, in the last hour before the US market opened, was from the share’s real opening price. Smaller is better.</dd>
          <dt>Premium swing</dt><dd>How much the premium has moved across saved readings.</dd>
          <dt>Liquidity</dt><dd>Money sitting in the token’s trading pools. More of it means a large order moves the price less.</dd>
        </dl>
      </section>
    </>
  );
}

// One plain line per page: what it is for.
const INTRO = {
  '': 'Green tokens cost less than the real share, red cost more. Tap a tile to compare venues.',
  market: 'How much tokenized stock sits onchain, and where.',
  compare: 'Which issuers and chains price stocks closest to the real thing, including weekends.',
  screener: 'Filter every token by price gap, cost, volume and liquidity.',
  portfolio: 'What a Solana wallet holds, and whether another issuer is better value.',
  ask: 'Ask for a price, a size or a comparison. Charts download as images.'
};

function Coverage({ coverage, tokens }) {
  const live = tokens.filter((t) => !t.idle);
  const chains = new Set(live.map((t) => t.chain)).size, issuers = new Set(live.map((t) => t.issuer)).size;
  const quiet = coverage?.byChain ? Object.entries(coverage.byChain).filter(([, v]) => v.trading === 0).map(([n]) => n) : [];
  return (
    <p className="coverage"><b>{new Set(live.map((t) => t.underlying)).size} stocks</b> · <b>{live.length} tokens</b> · <b>{issuers} issuers</b> · <b>{chains} chains</b>
      {coverage ? ` of ${coverage.tokens} listed. The rest have no real trading and are hidden.` : ''}{quiet.length ? ` No trading found on ${quiet.join(', ')}.` : ''}</p>
  );
}

const COLUMNS = [['symbol', 'Token'], ['issuer', 'Issuer'], ['chainName', 'Chain'], ['sector', 'Sector'], ['premiumPct', 'Premium'], ['allIn', 'Est. all-in'],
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
            <td><button className="plain name" onClick={() => onPick(r.underlying)}>{r.symbol}</button><small className="phone">{r.issuer} · {r.chainName}</small>{r.premium.suspect && <small>⚠ check data</small>}</td>
            <td>{r.issuer}</td><td>{r.chainName}</td><td>{r.sector}</td><td>{pct(r.premiumPct)}</td>
            <td>{r.allIn == null ? '—' : pct(r.allIn)}</td>
            <td>{compact(r.volume)}</td><td>{compact(r.liquidity)}</td>
            <td>{r.swing == null ? '—' : `${r.swing.toFixed(2)}%`}</td>
          </tr>
        ))}</tbody>
      </table></div>
      {rows.length > count && <button onClick={() => setCount(count + 100)}>Show more ({rows.length - count} left)</button>}
      <p className="muted">{rows.length} tokens. Filters above apply here too. All-in is estimated from liquidity; select a token for its quote.
        Premium swing is the standard deviation of saved premium readings, a rough stand-in for tracking error. It stays blank until about an hour of live readings exist.</p>
    </section>
  );
}

const when$ = (ms) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const FOOT = (asOf, extra = '') => `Data as of ${when$(asOf)}. ${extra}`.trim();

function Stat({ label, value, note }) {
  return <div className="stat"><span>{label}</span><b>{value}</b>{note && <small>{note}</small>}</div>;
}

function Market({ tokens, asOf, coverage, demo }) {
  const t = totals(tokens);
  const index = premiumIndex(tokens);
  const issuers = sizeBy(tokens, 'issuer').slice(0, 12);
  const chains = sizeBy(tokens, 'chainName');
  const stocks = sizeBy(tokens, 'underlying').slice(0, 10);
  const volume = sumBy(tokens.filter((x) => !x.idle), 'chainName', 'volume');
  const suffix = demo ? ' SAMPLE DATA.' : '';
  const share = (rows) => rows.length && t.size ? ` ${rows[0].name} is ${Math.round((rows[0].usd / t.size) * 100)}% of the total.` : '';
  return (
    <>
      <section className="stats">
        <Stat label="Tokenized stock onchain" value={money$(t.size)} note="circulating, CoinGecko" />
        <Stat label="24h trading volume" value={money$(t.volume)} />
        <Stat label="Pool liquidity" value={money$(t.liquidity)} />
        <Stat label="Onchain premium index" value={index.pct == null ? '—' : pct(index.pct)} note={`${index.tokens} tokens, volume-weighted`} />
      </section>
      <p className="muted">{t.stocks} stocks, {t.tokens} trading tokens, {t.issuers} issuers, {t.chains} chains. The premium index is a gauge of how far tokens sit from the real share on average, not a price index.</p>
      <div className="chartgrid">
      {chains.length > 0 && <BarChart name="fluts-size-by-chain" unit="$" title="Tokenized stock onchain, by chain" bars={chains.map((r) => ({ label: r.name, value: r.usd }))}
        subtitle={`Circulating market cap, split by pool liquidity where a token trades on several chains.${share(chains)}`}
        footer={FOOT(asOf, `${chains.length} chains, ${tokens.filter((x) => x.size > 0).length} tokens. CoinGecko onchain.${suffix}`)} />}
      {issuers.length > 0 && <BarChart name="fluts-size-by-issuer" unit="$" title="Tokenized stock onchain, by issuer" bars={issuers.map((r) => ({ label: r.name, value: r.usd }))}
        subtitle={`Circulating market cap, split by who issued the token.${share(issuers)}`}
        footer={FOOT(asOf, `${issuers.length} issuers shown. CoinGecko onchain.${suffix}`)} />}
      {stocks.length > 0 && <BarChart name="fluts-size-by-stock" unit="$" title="Biggest stocks onchain" bars={stocks.map((r) => ({ label: r.name, value: r.usd }))}
        subtitle="Token value summed across every issuer and chain."
        footer={FOOT(asOf, `Top ${stocks.length} stocks. CoinGecko onchain.${suffix}`)} />}
      {volume.length > 0 && <BarChart name="fluts-volume-by-chain" unit="$" title="24h trading volume, by chain" bars={volume.map((r) => ({ label: r.name, value: r.usd }))}
        subtitle="Where tokenized stocks are actually traded today."
        footer={FOOT(asOf, `${volume.length} chains. CoinGecko onchain.${suffix}`)} />}
      </div>
    </>
  );
}

function Compare({ tokens, asOf, demo, onPick }) {
  const res = useEfficiency();
  const suffix = demo ? ' SAMPLE DATA.' : '';
  const prem = (key) => groups(tokens, key).map((g) => ({ label: g.name, value: g.premiumPct, note: `${g.count} tokens` }));
  const byIssuer = prem('issuer'), byChain = prem('chainName');
  const gaps = venueGaps(tokens, 8);
  const done = res?.status === 'done';
  const ok = (rows) => (rows ?? []).filter((i) => i.enough);
  const missBars = (rows) => ok(rows).map((i) => ({ label: i.issuer, value: i.median, note: `${i.n} readings, ${i.stocks} stocks` }));
  const thin = (rows) => (rows ?? []).filter((i) => !i.enough);
  const readings = (rows) => ok(rows).reduce((n, i) => n + i.n, 0);
  const window = `last ${res?.window ?? 90} days, ${res?.stocks?.length ?? 0} most traded stocks`;
  return (
    <>
      <div className="chartgrid">
      {byIssuer.length > 0 && <BarChart name="fluts-premium-by-issuer" title="Average premium, by issuer"
        subtitle="Below zero: cheaper than the real share. Volume-weighted across each issuer’s tokens, flagged tokens left out."
        bars={byIssuer} footer={FOOT(asOf, `${tokens.filter((t) => t.premium && !t.premium.suspect).length} tokens. CoinGecko onchain, Finnhub.${suffix}`)} />}
      {byChain.length > 0 && <BarChart name="fluts-premium-by-chain" title="Average premium, by chain"
        subtitle="The same measure split by chain. Outside Solana one token is assumed to equal one share."
        bars={byChain} footer={FOOT(asOf, `CoinGecko onchain, Finnhub.${suffix}`)} />}
      {gaps.length > 0 && <>
        <BarChart name="fluts-venue-gaps" unit=" pts" title="Same stock, widest price gap between venues"
          subtitle="Gap between the cheapest and dearest venue of one stock, in percentage points, before slippage and fees."
          bars={gaps.map((g) => ({ label: g.underlying, value: g.gap, note: `${g.low.issuer} ${g.low.chainName} vs ${g.high.issuer} ${g.high.chainName}` }))}
          footer={FOOT(asOf, `Tokens with at least $10,000 of liquidity.${suffix}`)} />
      </>}
      </div>
      {gaps.length > 0 && <p className="chips"><span className="muted">Open a stock:</span>{gaps.slice(0, 6).map((g) => <button key={g.underlying} onClick={() => onPick(g.underlying)}>{g.underlying}</button>)}</p>}
      <h2 className="section">Overnight and weekends</h2>
      {!res && <p className="muted">Loading…</p>}
      {res?.status === 'unavailable' && <p className="warn">{res.message}</p>}
      {res?.status === 'idle' && <p className="muted">{res.message || 'Not measured yet.'}</p>}
      {res?.status === 'running' && <p className="muted">Measuring {res.done} of {res.total} stocks. This runs once in the background and takes a few minutes. Charts appear here when it finishes.</p>}
      <div className="chartgrid">
      {done && ok(res.issuers).length > 0 && <BarChart name="fluts-opening-miss-issuer" title="Who tracks the US open best, by issuer"
        subtitle={`Median gap between the token price in the hour before the US open and the real opening price, ${window}. Lower is better.`}
        bars={missBars(res.issuers)} footer={FOOT(asOf, `${readings(res.issuers)} readings. Days with no trade in the last 2 hours before the open are skipped. Opens: Twelve Data.${suffix}`)} />}
      {done && ok(res.chains).length > 0 && <BarChart name="fluts-opening-miss-chain" title="Who tracks the US open best, by chain"
        subtitle={`Same test, split by chain, ${window}. Lower is better.`}
        bars={missBars(res.chains)} footer={FOOT(asOf, `${readings(res.chains)} readings. Opens: Twelve Data.${suffix}`)} />}
      </div>
      {done && thin(res.issuers).length > 0 && <p className="muted small">Too few readings to rank: {thin(res.issuers).map((i) => `${i.issuer} (${i.n})`).join(', ')}. At least 20 are needed.</p>}
      <div className="chartgrid">
      {done && res.weekend?.length > 0 && <LineChart name="fluts-weekend" title="The weekend, hour by hour" zeroLine
        xFormat={(h) => (h === 0 ? 'Fri 4pm NY' : 'Mon open')}
        subtitle="Average token premium to Friday’s closing share price, from Friday 4pm to Monday’s open, by issuer."
        series={res.weekend.map((w, i) => ({ name: w.issuer, color: SERIES_COLORS[i % SERIES_COLORS.length], points: w.points }))}
        footer={FOOT(asOf, `$${res.weekend.reduce((n, w) => n + w.n, 0)} readings over about 13 weekends, ${window}. Closes: Twelve Data.${suffix}`)} />}
      </div>
      {done && !ok(res.issuers).length && <p className="muted">No issuer has the 20 readings needed for a fair comparison yet.</p>}
    </>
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
      <p className="muted">Solana wallets only. Read-only: only the public address is used. Nothing is signed.</p>
      {state.status === 'loading' && <p className="muted">Reading holdings…</p>}
      {state.status === 'error' && <WalletError message={state.error} />}
      {state.status === 'done' && <>
        {state.note && <p className="muted">{state.note}</p>}
        {state.positions.map((p) => <Position key={p.mint} p={p} />)}
      </>}
    </section>
  );
}

function SiteFooter({ asOf, demo }) {
  return (
    <footer className="site">
      <p className="tag"><img src="/logo.png" alt="" width="20" height="20" /><b>Fluts</b></p>
      <p className="blurb">Where tokenized stocks trade against the real share price, across chains and issuers.</p>
      <nav aria-label="Footer">
        <a href="#/market">Market size</a><a href="#/compare">Compare issuers</a>
        <a href="#/ask">Ask BUT</a><a href="#/screener">Screener</a>
        <a href="https://github.com/cryptechmedia/fluts" target="_blank" rel="noreferrer">Source code</a>
        <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">Data by CoinGecko API</a>
      </nav>
      <p className="small">{demo ? 'All figures are sample data. ' : ''}Token prices and market size: CoinGecko. Share prices: Finnhub, Twelve Data. Solana quotes: Jupiter. Updated {new Date(asOf).toLocaleTimeString()}.</p>
      <p className="small">Figures describe market data, not recommendations. Issuers differ in legal rights.</p>
    </footer>
  );
}

function App() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [filters, setFilters] = useState({ issuer: 'All', sector: 'All', chainName: 'All', sizeBy: 'volume' });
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
  if (!data) return <main><Brand /><p className={error ? 'warn' : 'muted'}>{error || 'Loading tokenized stocks from every chain. The first load takes 1 to 3 minutes.'}</p></main>;

  const traded = data.tokens.filter((t) => t.premium);
  const options = (key) => ['All', ...[...new Set(traded.map((t) => t[key]))].sort()];
  const shown = data.tokens.filter((t) => ['issuer', 'sector', 'chainName'].every((k) => filters[k] === 'All' || t[k] === filters[k]));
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
        <div><Brand /><p className="muted">Tokenized stocks on every major chain, against the real share price</p></div>
        <span className="status">{data.marketOpen ? '● US market open' : '○ US market closed: premium is against the last share price'}</span>
      </header>
      <nav>{PAGES.map(([path, label]) => <a key={path} href={`#/${path}`} aria-current={(page || '') === path ? 'page' : undefined}>{label}</a>)}</nav>
      {INTRO[page || ''] && <p className="intro">{INTRO[page || '']}</p>}
      {page === 'stock' && <p className="intro">What it costs to buy {ticker} from each issuer, and whether today’s price gap is normal.</p>}
            {demo && <p className="banner">Sample data. Every price and premium on this screen is made up. Add API keys in <code>.env</code> for live data.</p>}
      {[...data.warnings, error].filter(Boolean).map((w) => <p className="warn" key={w}>{w}</p>)}

      {data.pending > 0 && <p className="muted">Still loading share prices for {data.pending} stocks. They appear as they arrive.</p>}

      {!page && <>
        <SearchBox value={query} onChange={setQuery} />
        <div className="controls">
          {dropdown('issuer', 'Issuer')}{dropdown('chainName', 'Chain')}{dropdown('sector', 'Sector')}
          <label>Size by <select value={filters.sizeBy} onChange={set('sizeBy')}><option value="volume">24h volume</option><option value="liquidity">Liquidity</option></select></label>
          {legend}
        </div>
        {query.trim() && <p className="chips">{matches.slice(0, 12).map((a) => <button key={a.underlying} onClick={() => openStock(a.underlying)}>{a.underlying} {pct(a.premium.pct)}</button>)}
          {!matches.length && <span className="muted">No traded stock matches “{query.trim()}”.</span>}</p>}
        <Heatmap tokens={matches.slice(0, MAP_LIMIT)} sizeBy={filters.sizeBy} onSelect={openStock} demo={demo} empty="No stocks match." />
        {priced.length > 1 && <p className="extremes">
          Cheapest <button onClick={() => openStock(priced[0].underlying)}>{priced[0].symbol} {pct(priced[0].premium.pct)}</button>
          Richest <button onClick={() => openStock(priced.at(-1).underlying)}>{priced.at(-1).symbol} {pct(priced.at(-1).premium.pct)}</button>
        </p>}
        <p className="muted small">{matches.length > MAP_LIMIT ? `Top ${MAP_LIMIT} of ${matches.length} stocks shown; search for any other. ` : ''}Each tile is one stock, coloured by its volume-weighted premium across venues.</p>
      </>}

      {page === 'screener' && <>
        <SearchBox value={query} onChange={setQuery} />
        <div className="controls">{dropdown('issuer', 'Issuer')}{dropdown('chainName', 'Chain')}{dropdown('sector', 'Sector')}</div>
        <Screener tokens={shown} onPick={openStock} query={query} />
      </>}

      {page === 'market' && <Market tokens={data.tokens} asOf={data.asOf} coverage={data.coverage} demo={demo} />}
      {page === 'compare' && <Compare tokens={data.tokens} asOf={data.asOf} demo={demo} onPick={openStock} />}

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
          ...t, symbol: t.issuer, issuer: `${t.symbol} · ${t.chainName}`, size: Math.max(t.volume, all.reduce((s, x) => s + x.volume, 0) * 0.15, 1)
        }))} sizeBy="size" onSelect={() => {}} demo={demo} empty="" />
        <section className="panel">
          <h2>{ticker} on each venue</h2>
          <div className="scroll"><table className="gaps">
            <thead><tr><th>Venue</th><th>Price</th><th>Premium</th><th>Market size</th><th>Liquidity</th><th>24h volume</th></tr></thead>
            <tbody>{data.tokens.filter((t) => t.underlying === ticker && t.premium).sort((a, b) => b.liquidity - a.liquidity).map((t) => (
              <tr key={t.mint}><td>{t.issuer}<small>{t.chainName}</small></td><td>{money(t.price)}</td><td>{pct(t.premium.pct)}</td>
                <td>{t.size ? money$(t.size) : '—'}</td><td>{money$(t.liquidity)}</td><td>{money$(t.volume)}</td></tr>
            ))}</tbody>
          </table></div>
          <p className="muted small">Market size is CoinGecko’s circulating market cap, split by pool liquidity where a token trades on several chains. Price is the token’s, not the share’s.</p>
          {data.tokens.some((t) => t.underlying === ticker && t.premium?.suspect) && <p className="muted small">⚠ Striped means the token price is over 15% from the share price. This is usually a share-ratio or data mismatch, not a real discount, so it is left uncoloured and out of the averages.</p>}
        </section>
        <Calculator underlying={ticker} underlyings={underlyings} onPick={openStock} marketOpen={data.marketOpen} demo={demo} />
        <History underlying={ticker} />
      </> : <p className="warn">No priced token for “{ticker}”. <a href="#/">Back to the map</a></p>)}

      <SiteFooter asOf={data.asOf} demo={demo} />
    </main>
  );
}

createRoot(document.getElementById('root')).render(<App />);
