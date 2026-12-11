// Token Launch Radar page logic: renders window.RADAR (written by main.ts into
// data.js) as a filterable, sortable board with a per-protocol detail view.
// No framework, no network: every figure on screen comes from the snapshot
// through the same model that wrote board.json.
'use strict';

const R = window.RADAR;
const $ = (id) => document.getElementById(id);
const state = { q: '', category: '', chain: '', minTvl: 0, watchOnly: false, preset: 'all', sort: 'rank', selected: null };

const PRESET_NOTES = {
  all: 'Every launch candidate the snapshot supports, ranked by implied value.',
  early: 'Early finds: genuine candidates below the $50M watchlist floor — the radar exists to surface these before they are obvious.',
  momentum: 'Momentum: TVL up at least 10% in seven days. Fast growth reprices the multiple, and cuts both ways.',
  watch: 'The house watchlist: TVL at or above $50M, records no token, not a wrapped or staked product.',
};

/** Whether a row belongs to the active radar preset. */
function inPreset(r) {
  if (state.preset === 'early') return r.tvl_usd < R.floor_usd;
  if (state.preset === 'momentum') return r.change_7d !== null && r.change_7d >= 10;
  if (state.preset === 'watch') return r.watchlist;
  return true;
}

/** $1.23B / $45.6M / $789K formatting for money columns. */
function fmtUsd(n) {
  if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
  return '$' + n;
}
function fmtFull(n) { return '$' + n.toLocaleString('en-US'); }
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function fmtChange(v) {
  if (v === null) return '<span class="na">n/a</span>';
  const cls = v > 0 ? 'pos' : v < 0 ? 'neg' : 'na';
  return '<span class="' + cls + '">' + (v > 0 ? '+' : '') + v.toFixed(1) + '%</span>';
}
function fmtAge(days) {
  if (days === null) return 'unrecorded';
  if (days >= 365) return (days / 365).toFixed(1) + ' yrs (' + days + 'd)';
  return days + ' days';
}

/** Rows after the current filters, in the current sort order. */
function visibleRows() {
  const q = state.q.trim().toLowerCase();
  let rows = R.rows.filter((r) =>
    inPreset(r) &&
    (!q || r.name.toLowerCase().includes(q) || r.slug.includes(q)) &&
    (!state.category || r.category === state.category) &&
    (!state.chain || r.chains.includes(state.chain)) &&
    r.tvl_usd >= state.minTvl &&
    (!state.watchOnly || r.watchlist));
  const by = {
    rank: (a, b) => a.rank - b.rank,
    value: (a, b) => b.implied_value_usd - a.implied_value_usd,
    tvl: (a, b) => b.tvl_usd - a.tvl_usd,
    change: (a, b) => (b.change_7d ?? -Infinity) - (a.change_7d ?? -Infinity),
    age: (a, b) => (b.age_days ?? -1) - (a.age_days ?? -1),
    multiple: (a, b) => b.model.effective_multiple - a.model.effective_multiple,
    band: (a, b) => (a.value_high_usd / Math.max(1, a.value_low_usd)) - (b.value_high_usd / Math.max(1, b.value_low_usd)),
  };
  return rows.sort(by[state.sort] || by.rank);
}

function renderBoard() {
  const rows = visibleRows();
  $('result-count').textContent = rows.length + ' of ' + R.rows.length + ' shown';
  $('empty').hidden = rows.length > 0;
  $('rows').innerHTML = rows.map((r) =>
    '<tr data-slug="' + esc(r.slug) + '"' +
    (r.rank <= 3 ? ' class="top3' + (state.selected === r.slug ? ' selected' : '') + '"' : (state.selected === r.slug ? ' class="selected"' : '')) + '>' +
    '<td class="r rank">' + r.rank + '</td>' +
    '<td><span class="pname">' + esc(r.name) + '</span>' + (r.watchlist ? ' <span class="star" title="House watchlist">★</span>' : '') +
    '<span class="pslug">' + esc(r.slug) + '</span></td>' +
    '<td class="cat">' + esc(r.category ?? '—') + '</td>' +
    '<td class="chains">' + esc(r.chains.slice(0, 3).join(', ') || '—') + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') + '</td>' +
    '<td class="r num">' + fmtUsd(r.tvl_usd) + '</td>' +
    '<td class="r num">' + fmtChange(r.change_7d) + '</td>' +
    '<td class="r num value">' + fmtUsd(r.implied_value_usd) +
    '<span class="band" title="Peer quartile band">' + fmtUsd(r.value_low_usd) + '–' + fmtUsd(r.value_high_usd) + '</span></td>' +
    '<td><span class="badge ' + r.confidence + '">' + r.confidence + '</span></td></tr>'
  ).join('');
  for (const tr of document.querySelectorAll('#rows tr')) {
    tr.addEventListener('click', () => selectProtocol(tr.dataset.slug));
  }
}

/** The detail panel: model breakdown first, then the farm plan. */
function selectProtocol(slug) {
  state.selected = slug;
  const r = R.rows.find((x) => x.slug === slug);
  if (!r) return;
  const m = r.model;
  const basis = m.multiple_basis === 'category'
    ? 'median of ' + m.multiple_samples + ' tokenized ' + esc(r.category ?? '') + ' peers, shrunk toward the global median by sample count'
    : 'global median (too few tokenized peers in this category)';
  const bandPct = r.value_high_usd > r.value_low_usd
    ? Math.round(100 * (r.implied_value_usd - r.value_low_usd) / (r.value_high_usd - r.value_low_usd))
    : 50;
  const bandHtml =
    '<div class="bandbar" aria-hidden="true"><span class="bandfill"></span><span class="bandmark" style="left:' + bandPct + '%"></span></div>' +
    '<div class="bandlabels"><span>' + fmtUsd(r.value_low_usd) + '</span><span>peer quartile band</span><span>' + fmtUsd(r.value_high_usd) + '</span></div>';
  $('detail').innerHTML =
    '<h2>' + esc(r.name) + (r.watchlist ? ' <span class="star">★</span>' : '') + '</h2>' +
    '<div class="sub">#' + r.rank + ' · ' + esc(r.slug) + ' · records no token in the snapshot</div>' +
    '<div class="facts">' +
    '<div class="fact"><span class="k">Implied value</span><span class="v">' + fmtFull(r.implied_value_usd) + '</span></div>' +
    '<div class="fact"><span class="k">TVL</span><span class="v">' + fmtFull(r.tvl_usd) + '</span></div>' +
    '<div class="fact"><span class="k">7d TVL change</span><span class="v">' + (r.change_7d === null ? 'n/a' : r.change_7d.toFixed(1) + '%') + '</span></div>' +
    '<div class="fact"><span class="k">Tokenless age</span><span class="v">' + fmtAge(r.age_days) + '</span></div>' +
    '<div class="fact"><span class="k">Category</span><span class="v">' + esc(r.category ?? '—') + '</span></div>' +
    '<div class="fact"><span class="k">Chains</span><span class="v">' + esc(r.chains.slice(0, 6).join(', ') || '—') + (r.chains.length > 6 ? ' +' + (r.chains.length - 6) + ' more' : '') + '</span></div>' +
    '</div>' +
    '<h3>Model breakdown</h3>' +
    '<div class="breakdown"><div class="eq">' +
    fmtUsd(r.tvl_usd) + ' TVL × <b>' + m.multiple_used.toFixed(2) + '×</b> multiple × <b>' + m.momentum_factor.toFixed(2) + '×</b> momentum × <b>' + m.longevity_factor.toFixed(2) + '×</b> longevity<br>= <b>' + fmtFull(r.implied_value_usd) + '</b> implied value' +
    '</div>' + bandHtml +
    '<div class="note">Multiple: ' + basis + ' (' + m.multiple_low.toFixed(2) + '×–' + m.multiple_high.toFixed(2) + '× peer quartiles). Confidence: ' + r.confidence + '. Momentum from the 7d change; longevity from ' + fmtAge(r.age_days) + ' tokenless. Effective pricing: ' + m.effective_multiple.toFixed(2) + '× TVL — compare it with the category medians below.</div></div>' +
    '<h3>Farm plan</h3>' +
    '<ol class="steps">' + r.farm_steps.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ol>' +
    '<p class="note" style="color:var(--faint);font-size:12.5px">Positioning only: no token or airdrop is promised by anyone. Costs are estimates at snapshot gas conditions.</p>';
  renderBoard();
}

/** Methodology numbers, straight from the comparables the model computed. */
function renderMethodology() {
  $('m-asof').textContent = R.as_of;
  $('m-global').textContent = R.global_median_multiple.toFixed(2);
  $('m-version').textContent = R.model_version;
  $('m-source').textContent = R.source;
  $('comp-rows').innerHTML = R.comparables.map((c) =>
    '<tr><td>' + esc(c.category) + '</td>' +
    '<td class="r num">' + c.median_multiple.toFixed(2) + '×</td>' +
    '<td class="r num">' + c.multiple_low.toFixed(2) + '×–' + c.multiple_high.toFixed(2) + '×</td>' +
    '<td class="r num">' + c.samples + '</td>' +
    '<td class="ex">' + c.examples.map((e) => esc(e.name) + ' (' + fmtUsd(e.mcap_usd) + ' / ' + fmtUsd(e.tvl_usd) + ' = ' + e.multiple.toFixed(2) + '×)').join(' · ') + '</td></tr>'
  ).join('');
}

function fillFilters() {
  const cats = [...new Set(R.rows.map((r) => r.category).filter(Boolean))].sort();
  $('f-category').innerHTML = '<option value="">All categories</option>' + cats.map((c) => '<option>' + esc(c) + '</option>').join('');
  const chains = [...new Set(R.rows.flatMap((r) => r.chains))].sort();
  $('f-chain').innerHTML = '<option value="">All chains</option>' + chains.map((c) => '<option>' + esc(c) + '</option>').join('');
}

function bindControls() {
  $('q').addEventListener('input', (e) => { state.q = e.target.value; renderBoard(); });
  $('f-category').addEventListener('change', (e) => { state.category = e.target.value; renderBoard(); });
  $('f-chain').addEventListener('change', (e) => { state.chain = e.target.value; renderBoard(); });
  $('f-tvl').addEventListener('change', (e) => { state.minTvl = Number(e.target.value); renderBoard(); });
  $('f-sort').addEventListener('change', (e) => { state.sort = e.target.value; renderBoard(); });
  $('f-watch').addEventListener('change', (e) => { state.watchOnly = e.target.checked; renderBoard(); });
  for (const chip of document.querySelectorAll('.chip[data-preset]')) {
    chip.addEventListener('click', () => {
      state.preset = chip.dataset.preset;
      for (const c of document.querySelectorAll('.chip[data-preset]')) c.classList.toggle('active', c === chip);
      $('preset-note').textContent = PRESET_NOTES[state.preset];
      renderBoard();
    });
  }
}

function init() {
  $('st-scanned').textContent = R.counts.scanned;
  $('st-pretoken').textContent = R.counts.pre_token;
  $('st-watch').textContent = R.counts.watchlist + ' / ' + R.counts.watchlist;
  $('st-asof').textContent = R.as_of;
  fillFilters();
  bindControls();
  renderMethodology();
  renderBoard();
  if (R.rows.length > 0) selectProtocol(R.rows[0].slug);
}

init();
