import { useRef } from 'react';

// Charts are plain SVG with every colour written out, so "Download" can turn
// exactly what is on screen into a PNG without needing the page's stylesheet.
const INK = { bg: '#0b0b0b', text: '#ececec', muted: '#9a9a9a', grid: '#2b2b2b', accent: '#2fbf7a' };
export const SERIES_COLORS = ['#5aa9ff', '#ffb454', '#b48bff', '#2ed3c6', '#ff8fb0', '#c9d36a', '#e56bd8', '#e8e8e8', '#f2e04a', '#c08457', '#ff6b6b', '#6c63ff']; // 12 distinct colours; further lines repeat them dashed
const dashOf = (i) => (i >= 12 ? '6 3' : undefined);
const dollars = (n) => (n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(0)}K` : `$${Math.round(n)}`);
const FONT = 'Segoe UI, Roboto, Arial, sans-serif';
const W = 600;

const wrap = (text, max) => {
  const lines = [];
  let line = '';
  for (const word of text.split(' ')) {
    if ((line + ' ' + word).trim().length > max) { lines.push(line); line = word; } else line = (line + ' ' + word).trim();
  }
  return line ? [...lines, line] : lines;
};

export const DownloadIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 4v11M7 11l5 5 5-5M5 20h14" />
  </svg>
);

function save(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${name}.png`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

const SQUARE = 1080; // downloads are 1:1, 1080 x 1080 pixels

export function downloadSvg(svg, name) {
  const [, , w, h] = svg.getAttribute('viewBox').split(' ').map(Number);
  const clone = svg.cloneNode(true);
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', w);
  clone.setAttribute('height', h);
  const img = new Image();
  img.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = SQUARE; canvas.height = SQUARE;
    const g = canvas.getContext('2d');
    g.fillStyle = INK.bg; g.fillRect(0, 0, SQUARE, SQUARE);
    const scale = Math.min(SQUARE / w, SQUARE / h);
    g.drawImage(img, (SQUARE - w * scale) / 2, (SQUARE - h * scale) / 2, w * scale, h * scale);
    canvas.toBlob((b) => save(b, name));
  };
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(clone));
}

/** Draws the heat map as a 1080 x 1080 image. `layout(w, h)` returns tiles for the square tile area. */
export function exportMap(layout, { name, title, footer, colour, label }) {
  const side = SQUARE, head = 96, foot = 84, area = side - head - foot;
  const tiles = layout(side, area);
  const canvas = document.createElement('canvas');
  canvas.width = side; canvas.height = side;
  const g = canvas.getContext('2d');
  g.fillStyle = INK.bg; g.fillRect(0, 0, side, side);
  g.fillStyle = INK.text; g.font = `700 36px ${FONT}`; g.fillText(title, 24, 50);
  g.fillStyle = INK.muted; g.font = `22px ${FONT}`; g.fillText(footer.head, 24, 82);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const { t, x, y, w, h } of tiles) {
    g.fillStyle = colour(t); g.beginPath(); g.roundRect(x + 2, head + y + 2, Math.max(w - 4, 1), Math.max(h - 4, 1), 18); g.fill();
    if (w > 70 && h > 46) {
      const size = Math.max(16, Math.min(w / 6, h / 3.5, 44));
      g.fillStyle = '#fff'; g.font = `700 ${size}px ${FONT}`; g.fillText(t.symbol, x + w / 2, head + y + h / 2 - size * 0.4);
      g.font = `${Math.max(13, size * 0.55)}px ${FONT}`; g.fillText(label(t), x + w / 2, head + y + h / 2 + size * 0.6);
    }
  }
  g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.fillStyle = INK.muted; g.font = `20px ${FONT}`;
  g.fillText(footer.tail, 24, side - 46);
  g.fillText('Data by CoinGecko API', 24, side - 18);
  g.textAlign = 'right'; g.fillStyle = INK.accent; g.font = `700 28px ${FONT}`; g.fillText('Fluts', side - 24, side - 18);
  canvas.toBlob((b) => save(b, name));
}

function Frame({ name, height, children }) {
  const ref = useRef(null);
  return (
    <figure className="chartcard">
      <button type="button" className="dl" aria-label="Download chart as an image" title="Download as image"
        onClick={() => downloadSvg(ref.current, name)}><DownloadIcon /></button>
      <svg ref={ref} viewBox={`0 0 ${W} ${height}`} width="100%" role="img" style={{ display: 'block' }}>
        <rect width={W} height={height} fill={INK.bg} />
        {children}
      </svg>
    </figure>
  );
}

function Head({ title, subtitle }) {
  const lines = subtitle ? wrap(subtitle, 92) : [];
  return <>
    <text x="14" y="26" fill={INK.text} fontFamily={FONT} fontSize="17" fontWeight="700">{title}</text>
    {lines.map((l, i) => <text key={i} x="14" y={46 + i * 15} fill={INK.muted} fontFamily={FONT} fontSize="12">{l}</text>)}
  </>;
}

function Foot({ y, text }) {
  return <>
    {[...wrap(text, 84), 'Data by CoinGecko API'].map((l, i) => <text key={i} x="14" y={y + i * 14} fill={INK.muted} fontFamily={FONT} fontSize="11">{l}</text>)}
    <text x={W - 14} y={y} textAnchor="end" fill={INK.accent} fontFamily={FONT} fontSize="14" fontWeight="700">Fluts</text>
  </>;
}

/** Horizontal bars. bars: [{ label, value, note? }]. */
export function BarChart({ name, title, subtitle, bars, unit = '%', footer, decimals = 2 }) {
  const row = bars.some((b) => b.note) ? 36 : 28;
  const subLines = subtitle ? wrap(subtitle, 92).length : 0;
  const top = 50 + subLines * 15;
  const footLines = wrap(footer, 84).length + 1;
  const height = top + bars.length * row + 22 + footLines * 14;
  const lo = Math.min(0, ...bars.map((b) => b.value)), hi = Math.max(0, ...bars.map((b) => b.value));
  const left = 170, right = W - 90, x = (v) => left + ((v - lo) / (hi - lo || 1)) * (right - left);
  const fmt = (v) => (unit === '$' ? dollars(v) : `${v < 0 ? '−' : unit === '%' && v > 0 && lo < 0 ? '+' : ''}${Math.abs(v).toFixed(decimals)}${unit}`);
  return (
    <Frame name={name} height={height}>
      <Head title={title} subtitle={subtitle} />
      <line x1={x(0)} x2={x(0)} y1={top - 6} y2={top + bars.length * row} stroke={INK.grid} />
      {bars.map((b, i) => {
        const y = top + i * row, x0 = x(0), x1 = x(b.value);
        return <g key={b.label}>
          <text x="14" y={y + 17} fill={INK.text} fontFamily={FONT} fontSize="13" fontWeight="600">{b.label.length > 24 ? b.label.slice(0, 23) + '…' : b.label}</text>
          {b.note && <text x="14" y={y + 31} fill={INK.muted} fontFamily={FONT} fontSize="11">{b.note.length > 34 ? b.note.slice(0, 33) + '…' : b.note}</text>}
          <rect x={Math.min(x0, x1)} y={y + 4} width={Math.max(Math.abs(x1 - x0), 2)} height="16" rx="5" fill={b.value < 0 ? '#1f9d57' : SERIES_COLORS[0]} />
          <text x={W - 14} y={y + 17} textAnchor="end" fill={INK.text} fontFamily={FONT} fontSize="13">{fmt(b.value)}</text>
        </g>;
      })}
      <Foot y={top + bars.length * row + 20} text={footer} />
    </Frame>
  );
}

/** Lines over time. series: [{ name, color, points: [[ms, value], ...] }]. */
export function LineChart({ name, title, subtitle, series, unit = '%', zeroLine = false, footer, decimals = 2, xFormat }) {
  const all = series.flatMap((s) => s.points);
  const t0 = Math.min(...all.map((p) => p[0])), t1 = Math.max(...all.map((p) => p[0]));
  let lo = Math.min(...all.map((p) => p[1])), hi = Math.max(...all.map((p) => p[1]));
  if (zeroLine) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  const pad = (hi - lo || 1) * 0.06; lo -= pad; hi += pad;
  const subLines = subtitle ? wrap(subtitle, 92).length : 0;
  const legendY = 50 + subLines * 15 + 6;
  const slots = []; // legend entries wrap onto new rows instead of running off the image
  let lx = 14, row = 0;
  for (const s of series) {
    const w = 30 + s.name.length * 6.6;
    if (lx + w > W - 14 && lx > 14) { lx = 14; row++; }
    slots.push([lx, row]); lx += w;
  }
  const rows = row + 1;
  const top = legendY + 14 + rows * 18, bottom = top + 220, left = 58, right = W - 16;
  const height = bottom + 30 + 18 + (wrap(footer, 84).length + 1) * 14;
  const x = (t) => left + ((t - t0) / (t1 - t0 || 1)) * (right - left);
  const y = (v) => top + ((hi - v) / (hi - lo)) * (bottom - top);
  const fmt = (v) => `${v < 0 ? '−' : ''}${Math.abs(v).toFixed(decimals)}${unit}`;
  const ticks = [0, 1, 2, 3, 4].map((i) => lo + ((hi - lo) * i) / 4);
  const date = xFormat ?? ((ms) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit' }));
  return (
    <Frame name={name} height={height}>
      <Head title={title} subtitle={subtitle} />
      {series.map((s, i) => (
        <g key={s.name}><rect x={slots[i][0]} y={legendY + slots[i][1] * 18 - 8} width="14" height="4" rx="2" fill={s.color} opacity={i >= 12 ? 0.6 : 1} />
          <text x={slots[i][0] + 20} y={legendY + slots[i][1] * 18} fill={INK.text} fontFamily={FONT} fontSize="12">{s.name}</text></g>
      ))}
      {ticks.map((v) => <g key={v}>
        <line x1={left} x2={right} y1={y(v)} y2={y(v)} stroke={INK.grid} />
        <text x={left - 6} y={y(v) + 4} textAnchor="end" fill={INK.muted} fontFamily={FONT} fontSize="11">{fmt(v)}</text>
      </g>)}
      {zeroLine && <line x1={left} x2={right} y1={y(0)} y2={y(0)} stroke="#cfcfcf" strokeDasharray="4 4" />}
      {series.map((s) => <polyline key={s.name} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeDasharray={dashOf(series.indexOf(s))}
        points={s.points.map(([t, v]) => `${x(t).toFixed(1)},${y(v).toFixed(1)}`).join(' ')} />)}
      <text x={left} y={bottom + 18} fill={INK.muted} fontFamily={FONT} fontSize="11">{date(t0)}</text>
      <text x={right} y={bottom + 18} textAnchor="end" fill={INK.muted} fontFamily={FONT} fontSize="11">{date(t1)}</text>
      <Foot y={bottom + 42} text={footer} />
    </Frame>
  );
}
