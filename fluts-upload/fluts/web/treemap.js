/** Squarified treemap. Returns each item with x, y, w, h inside the rectangle. */
export function squarify(items, width, height) {
  const total = items.reduce((s, i) => s + i.value, 0);
  if (!total || !width || !height) return [];
  const nodes = [...items].sort((a, b) => b.value - a.value).map((i) => ({ ...i, area: (i.value / total) * width * height }));
  const out = [];
  let x = 0, y = 0, w = width, h = height, row = [];
  const worst = (r, side) => {
    const sum = r.reduce((s, n) => s + n.area, 0);
    return Math.max(...r.map((n) => Math.max((side * side * n.area) / (sum * sum), (sum * sum) / (side * side * n.area))));
  };
  const flush = () => {
    const sum = row.reduce((s, n) => s + n.area, 0);
    const vertical = w >= h;
    const thick = sum / (vertical ? h : w);
    let offset = 0;
    for (const n of row) {
      const len = n.area / thick;
      out.push(vertical ? { ...n, x, y: y + offset, w: thick, h: len } : { ...n, x: x + offset, y, w: len, h: thick });
      offset += len;
    }
    if (vertical) { x += thick; w -= thick; } else { y += thick; h -= thick; }
    row = [];
  };
  for (const n of nodes) {
    const side = Math.min(w, h);
    if (row.length && worst([...row, n], side) > worst(row, side)) flush();
    row.push(n);
  }
  if (row.length) flush();
  return out;
}
