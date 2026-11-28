/* kit.js — the shared bits every view uses: a tiny DOM builder, money and number
   formatting, and the one honest vocabulary this board speaks.
   window.TR is defined here; views.js and app.js build on it. Nothing fetches. */
'use strict';
window.TR = (() => {

  /** el('td', {class:'n', title:'x'}, kid, kid) — children are nodes or text, never markup. */
  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else n.setAttribute(k, String(v));
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid === null || kid === undefined || kid === false) continue;
      n.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return n;
  }

  /** $1,890,123,456 in full; the dashboard's compact $1.89B elsewhere. */
  const usdFull = (n) => '$' + Math.round(n).toLocaleString('en-US');

  /** Compact money: $1.9B, $412M, $980K, $540. */
  function usd(n) {
    const a = Math.abs(n);
    if (a >= 1e12) return `$${(n / 1e12).toFixed(a >= 1e13 ? 0 : 2)}T`;
    if (a >= 1e9) return `$${(n / 1e9).toFixed(a >= 1e10 ? 1 : 2)}B`;
    if (a >= 1e6) return `$${(n / 1e6).toFixed(a >= 1e8 ? 0 : 1)}M`;
    if (a >= 1e3) return `$${(n / 1e3).toFixed(0)}K`;
    return `$${Math.round(n)}`;
  }

  /** Signed per cent: +8.3%, -10.1%; an em dash when the snapshot reports nothing. */
  const pct = (n) => (n === null || n === undefined ? '—' : `${n > 0 ? '+' : ''}${n.toFixed(1)}%`);

  /** A multiple: 0.73× */
  const mult = (n) => `${n.toFixed(2)}×`;

  /** A factor at full stored precision (values are rounded to 4dp upstream): 0.7318× */
  const mult4 = (n) => `${n.toFixed(4)}×`;

  /** A small fee: under a dollar it reads in cents, not as $0. */
  const cents = (n) => (n >= 1 ? usd(n) : `${Math.round(n * 100)}¢`);

  /** A signed share: +42%, -13%, or even. */
  const shareDelta = (d) => {
    if (Math.abs(d) < 0.005) return 'even';
    return `${d > 0 ? '+' : ''}${Math.round(d * 100)}%`;
  };

  /** Whole days as "543d", an em dash for an unreported age. */
  const ageFmt = (d) => (d === null || d === undefined ? '—' : `${d}d`);

  /** The chain list, three deep then a count. */
  const chainsFmt = (chains) => (chains.length === 0 ? '—' : chains.slice(0, 3).join(' · ') + (chains.length > 3 ? ` +${chains.length - 3}` : ''));

  /** A ▲/▼ cell for a signed per-cent figure. */
  function deltaCell(n) {
    if (n === null || n === undefined) return el('span', { class: 'dim' }, '—');
    const up = n > 0;
    return el('span', { class: `delta ${up ? 'up' : 'down'}` }, `${up ? '▲' : '▼'} ${Math.abs(n).toFixed(1)}%`);
  }

  /** Sort rows by a numeric key, nulls last in both directions, slug as the final key. */
  function sortRows(rows, key, dir) {
    const s = dir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const av = a[key], bv = b[key];
      if (av === null || av === undefined) return bv === null || bv === undefined ? a.slug.localeCompare(b.slug) : 1;
      if (bv === null || bv === undefined) return -1;
      if (typeof av === 'string') return s * av.localeCompare(bv) || a.slug.localeCompare(b.slug);
      return s * (av - bv) || a.slug.localeCompare(b.slug);
    });
  }

  return { el, usd, usdFull, pct, mult, mult4, cents, shareDelta, ageFmt, chainsFmt, deltaCell, sortRows };
})();
