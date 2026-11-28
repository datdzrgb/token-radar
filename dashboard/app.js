/* app.js — the router and the wiring. Hash routes make every view addressable:
     #/                          the board (filters and sort ride in the query string)
     #/p/<slug>                  a protocol's detail page — candidate, trades or screened
     #/trades  #/excluded  #/method
   api.update() navigates (a history step); api.soft() rewrites the hash silently so
   typing in the search box filters without a full re-render or a lost cursor. */
'use strict';
(() => {
  const R = window.RADAR;
  const V = window.TRVIEWS;
  const main = document.getElementById('main');
  const DEFAULTS = { q: '', wl: 'all', cat: '', chain: '', reason: '', sort: 'implied_value_usd', dir: 'desc' };

  function parse() {
    const h = location.hash.slice(1) || '/';
    const q = h.indexOf('?');
    const path = q === -1 ? h : h.slice(0, q);
    const p = new URLSearchParams(q === -1 ? '' : h.slice(q + 1));
    const state = {};
    for (const k of Object.keys(DEFAULTS)) state[k] = p.get(k) ?? DEFAULTS[k];
    const seg = path.split('/').filter(Boolean).map(decodeURIComponent);
    if (seg[0] === 'p' && seg[1]) return { view: 'detail', slug: seg[1], state, path };
    if (seg[0] === 'trades') return { view: 'trades', state, path };
    if (seg[0] === 'excluded') return { view: 'excluded', state, path };
    if (seg[0] === 'method') return { view: 'method', state, path };
    return { view: 'board', state, path: '/' };
  }

  function hashFor(view, state) {
    const qs = Object.entries(state ?? {})
      .filter(([k, v]) => v !== '' && v !== DEFAULTS[k])
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
    const base = view === 'board' ? '/' : `/${view}`;
    return qs ? `${base}?${qs}` : base;
  }

  let lastBoardHash = sessionStorage.getItem('tr-board') || '/';

  function render() {
    const r = parse();
    const api = {
      /** Navigate: a real history step for a real change of state. */
      update(patch) {
        location.hash = hashFor(r.view === 'detail' ? 'board' : r.view, { ...r.state, ...patch });
      },
      /** Silent rewrite: keep the filtered URL shareable without a re-render. */
      soft(state) {
        history.replaceState(null, '', `#${hashFor(r.view === 'detail' ? 'board' : r.view, state)}`);
      },
      reset() { location.hash = r.view === 'excluded' ? '#/excluded' : '#/'; },
    };
    if (!R) { V.missing(main); document.title = 'TOKEN/RADAR — no data'; return; }

    if (r.view === 'board') {
      lastBoardHash = hashFor('board', r.state);
      sessionStorage.setItem('tr-board', lastBoardHash);
    }
    const back = r.view === 'excluded' ? hashFor('excluded', r.state)
      : r.view === 'trades' ? hashFor('trades', r.state)
      : lastBoardHash;

    main.replaceChildren();
    if (r.view === 'board') V.board(main, R, r.state, api);
    else if (r.view === 'detail') V.detail(main, R, r.slug, back);
    else if (r.view === 'trades') V.trades(main, R);
    else if (r.view === 'excluded') V.excluded(main, R, r.state, api);
    else V.method(main, R);

    const tabFor = r.view === 'detail' ? 'board' : r.view;
    for (const a of document.querySelectorAll('.tabs a')) {
      if (a.dataset.view === tabFor) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
    const titles = {
      board: 'board', trades: 'already trades', excluded: 'screened out', method: 'method',
      detail: R.rows.find((x) => x.slug === r.slug)?.name ?? r.slug ?? 'detail',
    };
    document.title = `TOKEN/RADAR — ${titles[r.view] ?? 'board'}`;
    main.focus({ preventScroll: true });
  }

  window.addEventListener('hashchange', render);

  const mastDl = document.getElementById('mast-stats');
  const footEl = document.getElementById('foot');
  if (R) { V.mast(mastDl, R); V.foot(footEl, R); }
  else footEl.append('run node main.ts to generate z-data.js beside this page.');
  render();
})();
