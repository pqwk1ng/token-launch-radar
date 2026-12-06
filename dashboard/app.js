(() => {
  const data = window.__RADAR_DATA__;
  if (!data) return;

  const fmtUsd = (n) => {
    if (n === null || n === undefined) return '—';
    if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
    if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
    if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
    return `$${Math.round(n).toLocaleString('en-US')}`;
  };
  const fmtExactUsd = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
  const fmtPct = (n) => (n === null || n === undefined ? '—' : `${n >= 0 ? '+' : ''}${n.toFixed(1)}%`);

  // Independently re-derive category offsets from comps points
  function verifyClientParity() {
    const comps = data.comps || [];
    const n = comps.length;
    if (!n) return { mismatches: 0, total: 0 };
    let sx = 0, sy = 0;
    for (const c of comps) { sx += Math.log(c.tvl_usd); sy += Math.log(c.mcap_usd); }
    const mx = sx / n, my = sy / n;
    let sxx = 0, sxy = 0;
    for (const c of comps) {
      const dx = Math.log(c.tvl_usd) - mx;
      sxx += dx * dx;
      sxy += dx * (Math.log(c.mcap_usd) - my);
    }
    const b = sxy / sxx;
    const a = my - b * mx;
    const k = data.model.shrinkage_k;
    const catMap = new Map();
    for (const c of comps) {
      const res = Math.log(c.mcap_usd) - (a + b * Math.log(c.tvl_usd));
      const cur = catMap.get(c.category) || { sum: 0, n: 0 };
      cur.sum += res;
      cur.n += 1;
      catMap.set(c.category, cur);
    }
    let mismatches = 0;
    for (const r of data.rows) {
      const st = catMap.get(r.category);
      const off = st ? st.sum / (st.n + k) : 0;
      const pred = a + b * Math.log(Math.max(1, r.tvl_usd)) + off;
      const imp = Math.max(1, Math.round(Math.exp(pred)));
      if (Math.abs(imp - r.implied_value_usd) > 2) mismatches++;
    }
    return { mismatches, total: data.rows.length };
  }

  const parity = verifyClientParity();
  window.__PARITY_CHECK__ = parity;

  document.getElementById('meta-line').textContent =
    `Snapshot ${data.as_of} · ${data.funnel.total} protocols · ${data.rows.length} pre-token ranked`;

  const kpis = [
    ['Ranked Pre-Token', data.rows.length],
    ['Watchlist Coverage', `${data.funnel.watchlist} / 40`],
    ['Clean Early (<$50M)', data.funnel.clean_early],
    ['Risk-Flagged (<$50M)', data.funnel.risk_flagged],
    ['Tokenized Set Aside', data.funnel.tokenized],
    ['Top Implied Value', fmtUsd(data.rows[0]?.implied_value_usd || 0)],
  ];
  document.getElementById('kpi-strip').innerHTML = kpis
    .map(([l, v]) => `<div class="kpi"><div class="kpi-label">${l}</div><div class="kpi-val">${v}</div></div>`)
    .join('');

  // Segmented audit-funnel bar on board view
  const fBar = data.funnel;
  const fSegs = [
    ['seg-tok', 'Tokenized set aside', fBar.tokenized],
    ['seg-exc', 'Excluded', fBar.excluded],
    ['seg-wl', 'Watchlist', fBar.watchlist],
    ['seg-clean', 'Clean early', fBar.clean_early],
    ['seg-risk', 'Risk-flagged', fBar.risk_flagged],
  ];
  document.getElementById('board-funnel').innerHTML = `
    <div class="funnel-track" title="758-protocol audit funnel">${fSegs
      .map(([cls, lbl, n]) => `<div class="funnel-seg ${cls}" style="width:${((n / fBar.total) * 100).toFixed(2)}%" title="${lbl}: ${n}"></div>`)
      .join('')}</div>
    <div class="funnel-legend">${fSegs
      .map(([cls, lbl, n]) => `<span class="legend-item"><span class="legend-swatch ${cls}"></span>${lbl}: <strong>${n}</strong></span>`)
      .join('')}<span class="legend-item" style="margin-left:auto">Total: <strong>${fBar.total}</strong></span></div>
  `;

  // Log-scale bounds for P25-P75 interval bars
  const minLogRange = Math.min(...data.rows.map((r) => Math.log(Math.max(1, r.value_low_usd))));
  const maxLogRange = Math.max(...data.rows.map((r) => Math.log(Math.max(1, r.value_high_usd))));
  const logPct = (v) => {
    const lv = Math.log(Math.max(1, v));
    return Math.max(0, Math.min(100, ((lv - minLogRange) / (maxLogRange - minLogRange)) * 100));
  };

  // Populate filters
  const cats = [...new Set(data.rows.map((r) => r.category))].sort();
  const chains = [...new Set(data.rows.map((r) => r.primary_chain))].sort();
  const catSel = document.getElementById('cat-filter');
  const chainSel = document.getElementById('chain-filter');
  cats.forEach((c) => { const o = document.createElement('option'); o.value = c; o.textContent = c; catSel.appendChild(o); });
  chains.forEach((c) => { const o = document.createElement('option'); o.value = c; o.textContent = c; chainSel.appendChild(o); });

  let state = { q: '', cat: '', chain: '', watchlistOnly: false, riskOnly: false, sortKey: 'rank', sortAsc: true };

  function renderBoard() {
    const q = state.q.toLowerCase();
    let rows = data.rows.filter((r) => {
      if (q && !r.name.toLowerCase().includes(q) && !r.slug.toLowerCase().includes(q)) return false;
      if (state.cat && r.category !== state.cat) return false;
      if (state.chain && r.primary_chain !== state.chain) return false;
      if (state.watchlistOnly && !r.watchlist) return false;
      if (state.riskOnly && !r.category_risk) return false;
      return true;
    });

    rows.sort((a, b) => {
      const av = a[state.sortKey] ?? -Infinity;
      const bv = b[state.sortKey] ?? -Infinity;
      const cmp = typeof av === 'string' ? av.localeCompare(bv) : av - bv;
      return state.sortAsc ? cmp : -cmp;
    });

    document.getElementById('risk-banner').classList.toggle('hidden', !state.riskOnly);
    document.getElementById('result-count').textContent = `${rows.length} of ${data.rows.length} protocols`;

    document.querySelectorAll('#radar-table th[data-sort]').forEach((th) => {
      const k = th.dataset.sort;
      let ind = th.querySelector('.sort-ind');
      if (!ind) {
        ind = document.createElement('span');
        ind.className = 'sort-ind';
        th.appendChild(ind);
      }
      if (state.sortKey === k) {
        ind.textContent = state.sortAsc ? '▲' : '▼';
        ind.classList.remove('idle');
      } else {
        ind.textContent = '⇅';
        ind.classList.add('idle');
      }
    });

    const tbody = document.getElementById('radar-tbody');
    tbody.innerHTML = rows.map((r) => {
      const wl = r.watchlist ? '<span class="badge badge-wl">WL</span>' : '';
      const rk = r.category_risk ? '<span class="badge badge-risk">RISK</span>' : '';
      const chCls = (r.change_7d ?? 0) >= 0 ? 'pos' : 'neg';
      const extraChains = r.chains && r.chains.length > 1
        ? `<span class="chain-more" title="${r.chains.join(', ')}">+${r.chains.length - 1}</span>`
        : '';
      const pLo = logPct(r.value_low_usd).toFixed(1);
      const pHi = logPct(r.value_high_usd).toFixed(1);
      const pMid = logPct(r.implied_value_usd).toFixed(1);
      const wBar = Math.max(2, Number(pHi) - Number(pLo)).toFixed(1);
      return `<tr data-slug="${r.slug}">
        <td>#${r.rank}</td>
        <td><strong>${r.name}</strong>${wl}${rk}</td>
        <td>${r.category}</td>
        <td title="${(r.chains || [r.primary_chain]).join(', ')}">${r.primary_chain}${extraChains}</td>
        <td class="num">${fmtUsd(r.tvl_usd)}</td>
        <td class="num ${chCls}">${fmtPct(r.change_7d)}</td>
        <td class="num">${r.age_days}d</td>
        <td class="num"><strong>${fmtUsd(r.implied_value_usd)}</strong></td>
        <td class="range-cell">
          <div class="range-track"><div class="range-bar" style="left:${pLo}%;width:${wBar}%"></div><div class="range-dot" style="left:${pMid}%"></div></div>
          <div class="range-labels"><span>${fmtUsd(r.value_low_usd)}</span><span>${fmtUsd(r.value_high_usd)}</span></div>
        </td>
        <td class="num">${(r.launch_odds * 100).toFixed(1)}%</td>
        <td class="num muted">${fmtUsd(r.expected_value_usd)}</td>
      </tr>`;
    }).join('');
  }

  function openDrawer(slug) {
    const r = data.rows.find((x) => x.slug === slug);
    if (!r) return;
    document.getElementById('drawer-title').textContent = `#${r.rank} ${r.name}`;
    const chainList = (r.chains && r.chains.length) ? r.chains.join(', ') : r.primary_chain;
    document.getElementById('drawer-sub').textContent = `${r.category} · ${chainList} · ${r.age_days}d (${r.age_bucket})`;

    const sign = r.cat_offset >= 0 ? '+' : '-';
    const absOff = Math.abs(r.cat_offset).toFixed(3);
    const formula = `ln(TVL ${fmtUsd(r.tvl_usd)}) = ${r.ln_tvl.toFixed(3)} | ${r.global_pred_ln.toFixed(3)} ${sign} ${absOff} (cat x${r.cat_mult.toFixed(3)}, n=${r.cat_n}, k=${data.model.shrinkage_k}) = ${r.pred_ln.toFixed(3)} <span class="nowrap">-&gt;</span> exp(${r.pred_ln.toFixed(3)}) = ${fmtExactUsd(r.implied_value_usd)}`;

    const tier = r.tvl_usd >= 250e6 ? '$1,000-$2,500' : r.tvl_usd >= 50e6 ? '$500-$1,000' : '$150-$500';
    const gas = r.primary_chain === 'Ethereum' ? '$12/tx' : r.primary_chain === 'Solana' ? '$0.05/tx' : ['Arbitrum','Optimism','Base','Polygon','zkSync Era','Linea','Scroll','Blast','Mantle','Mode','Starknet'].includes(r.primary_chain) ? '$1/tx' : '$0.50/tx';
    const hold = r.age_days >= 730 ? '4-6 wks' : r.age_days >= 365 ? '6-8 wks' : '8-12 wks';
    const fmtStep = (s) => {
      const idx = s.indexOf(':');
      return idx > 0 && idx < 42 ? `<strong>${s.slice(0, idx + 1)}</strong>${s.slice(idx + 1)}` : s;
    };

    document.getElementById('drawer-body').innerHTML = `
      <div class="drawer-stats">
        <div class="stat-box"><div class="lbl">Implied Value</div><div class="val">${fmtExactUsd(r.implied_value_usd)}</div></div>
        <div class="stat-box"><div class="lbl">P25–P75 Range</div><div class="val">${fmtUsd(r.value_low_usd)} – ${fmtUsd(r.value_high_usd)}</div></div>
        <div class="stat-box"><div class="lbl">Launch Odds</div><div class="val">${(r.launch_odds * 100).toFixed(1)}%</div></div>
        <div class="stat-box"><div class="lbl">Expected Value (Secondary)</div><div class="val">${fmtExactUsd(r.expected_value_usd)}</div></div>
      </div>
      <div class="formula-box">${formula}</div>
      <h3>7-Step Farm Plan</h3>
      <div class="farm-summary">
        <div class="farm-pill"><span class="lbl">Chain</span><strong>${r.primary_chain}</strong></div>
        <div class="farm-pill"><span class="lbl">Capital Tier</span><strong>${tier}</strong></div>
        <div class="farm-pill"><span class="lbl">Est. Gas</span><strong>${gas}</strong></div>
        <div class="farm-pill"><span class="lbl">Hold Window</span><strong>${hold}</strong></div>
      </div>
      <ol class="steps-list">${r.farm_steps.map((s) => `<li>${fmtStep(s)}</li>`).join('')}</ol>
    `;
    const drawer = document.getElementById('detail-drawer');
    const backdrop = document.getElementById('drawer-backdrop');
    drawer.classList.remove('hidden');
    drawer.setAttribute('aria-hidden', 'false');
    if (backdrop) backdrop.classList.remove('hidden');
  }

  window.__OPEN_DRAWER__ = openDrawer;

  const closeDrawer = () => {
    const drawer = document.getElementById('detail-drawer');
    const backdrop = document.getElementById('drawer-backdrop');
    drawer.classList.add('hidden');
    drawer.setAttribute('aria-hidden', 'true');
    if (backdrop) backdrop.classList.add('hidden');
  };

  document.getElementById('radar-tbody').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-slug]');
    if (tr) openDrawer(tr.dataset.slug);
  });
  document.getElementById('drawer-close').addEventListener('click', closeDrawer);
  const backdropEl = document.getElementById('drawer-backdrop');
  if (backdropEl) backdropEl.addEventListener('click', closeDrawer);

  document.getElementById('search-input').addEventListener('input', (e) => { state.q = e.target.value; renderBoard(); });
  catSel.addEventListener('change', (e) => { state.cat = e.target.value; renderBoard(); });
  chainSel.addEventListener('change', (e) => { state.chain = e.target.value; renderBoard(); });
  document.getElementById('toggle-watchlist').addEventListener('click', (e) => {
    state.watchlistOnly = !state.watchlistOnly;
    e.target.classList.toggle('active', state.watchlistOnly);
    renderBoard();
  });
  document.getElementById('toggle-risk').addEventListener('click', (e) => {
    state.riskOnly = !state.riskOnly;
    e.target.classList.toggle('active', state.riskOnly);
    renderBoard();
  });
  document.querySelectorAll('#radar-table th[data-sort]').forEach((th) => {
    th.addEventListener('click', () => {
      const k = th.dataset.sort;
      state.sortAsc = state.sortKey === k ? !state.sortAsc : k === 'rank' || k === 'name';
      state.sortKey = k;
      renderBoard();
    });
  });

  // Tabs
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`view-${btn.dataset.view}`).classList.add('active');
    });
  });

  // Live tokens
  function renderLive(q = '') {
    const ql = q.toLowerCase();
    const list = data.live_tokens.filter((t) => !ql || t.name.toLowerCase().includes(ql) || (t.symbol || '').toLowerCase().includes(ql));
    document.getElementById('live-count').textContent = `${list.length} of ${data.live_tokens.length} tokenized protocols`;
    document.getElementById('live-tbody').innerHTML = list.slice(0, 200).map((t) => `
      <tr>
        <td><strong>${t.name}</strong></td>
        <td>${t.symbol || '—'}</td>
        <td>${t.category}</td>
        <td>${t.chains[0] || '—'}</td>
        <td class="num">${fmtUsd(t.tvl_usd)}</td>
        <td class="num">${fmtUsd(t.mcap_usd)}</td>
        <td class="num ${(t.change_7d ?? 0) >= 0 ? 'pos' : 'neg'}">${fmtPct(t.change_7d)}</td>
      </tr>
    `).join('');
  }
  document.getElementById('live-search').addEventListener('input', (e) => renderLive(e.target.value));

  // Funnel
  const f = data.funnel;
  const fCards = [
    ['Total Snapshot', f.total, 'All DefiLlama protocols >= $5M TVL'],
    ['Tokenized (Set Aside)', f.tokenized, '128 with mcap > 0 & TVL > 0 form comps'],
    ['No-Token Candidates', f.no_token, 'Screened via two-tier rules'],
    ['Excluded', f.excluded, Object.entries(f.excluded_by_reason).map(([k, v]) => `${k}: ${v}`).join(', ')],
    ['Ranked Board', f.ranked, `${f.watchlist} watchlist + ${f.clean_early} clean + ${f.risk_flagged} risk`],
  ];
  document.getElementById('funnel-grid').innerHTML = fCards
    .map(([t, n, d]) => `<div class="funnel-card"><h3>${t}</h3><div class="big">${n}</div><p class="muted">${d}</p></div>`)
    .join('');

  // Model & Scatter
  const m = data.model;
  document.getElementById('model-summary').textContent =
    `OLS fit over ${m.comps_n} tokenized comps: ln(mcap) = ${m.intercept.toFixed(4)} + ${m.slope.toFixed(4)} * ln(TVL). Growth & maturity terms excluded by LOO.`;
  document.getElementById('model-metrics').innerHTML = [
    ['In-sample R² (k=50)', m.r2_in_sample.toFixed(4)],
    ['LOO RMSE (k=50 / Global)', `${m.loo_rmse_k50.toFixed(4)} / ${m.loo_rmse_global.toFixed(4)}`],
    ['P25 / P75 Residual', `${m.p25_residual.toFixed(4)} (x${m.p25_mult.toFixed(4)}) / +${m.p75_residual.toFixed(4)} (x${m.p75_mult.toFixed(4)})`],
    ['Launch Odds Base Rate', `${(m.odds_base_rate * 100).toFixed(2)}% (N=442)`],
  ].map(([k, v]) => `<div class="metric-item"><div class="muted">${k}</div><strong>${v}</strong></div>`).join('');

  // Dynamic LOO-CV ablation over 128 comps
  const liveBySlug = new Map((data.live_tokens || []).map((t) => [t.slug, t]));
  const asOfMs = Date.parse(`${data.as_of}T00:00:00Z`);
  const fit2 = (arr) => {
    let sx = 0, sy = 0;
    for (const p of arr) { sx += p.x; sy += p.y; }
    const mx = sx / arr.length, my = sy / arr.length;
    let sxx = 0, sxy = 0;
    for (const p of arr) { const dx = p.x - mx; sxx += dx * dx; sxy += dx * (p.y - my); }
    const b = sxy / sxx;
    return { a: my - b * mx, b };
  };
  const fit3 = (arr) => {
    const n = arr.length;
    let sx = 0, sz = 0, sy = 0;
    for (const p of arr) { sx += p.x; sz += p.z; sy += p.y; }
    const mx = sx / n, mz = sz / n, my = sy / n;
    let sxx = 0, szz = 0, sxz = 0, sxy = 0, szy = 0;
    for (const p of arr) {
      const dx = p.x - mx, dz = p.z - mz, dy = p.y - my;
      sxx += dx * dx; szz += dz * dz; sxz += dx * dz; sxy += dx * dy; szy += dz * dy;
    }
    const det = sxx * szz - sxz * sxz;
    const b1 = det !== 0 ? (sxy * szz - szy * sxz) / det : 0;
    const b2 = det !== 0 ? (szy * sxx - sxy * sxz) / det : 0;
    return { a: my - b1 * mx - b2 * mz, b1, b2 };
  };
  const compPts = data.comps.map((c) => {
    const lt = liveBySlug.get(c.slug);
    const ch = lt && lt.change_7d !== null ? Math.max(-60, Math.min(120, lt.change_7d)) / 100 : 0;
    const days = lt && lt.listed_at ? Math.max(0, Math.round((asOfMs - Date.parse(`${lt.listed_at}T00:00:00Z`)) / 86400000)) : 365;
    return { x: Math.log(c.tvl_usd), y: Math.log(c.mcap_usd), cat: c.category, g: ch, m: Math.log(days + 1) };
  });
  const evalLoo = (mode) => {
    let se = 0, ae = 0;
    const ys = compPts.map((p) => p.y);
    const my = ys.reduce((a, b) => a + b, 0) / ys.length;
    const sst = ys.reduce((a, y) => a + (y - my) ** 2, 0);
    for (let i = 0; i < compPts.length; i++) {
      const sub = compPts.filter((_, j) => j !== i);
      const t = compPts[i];
      let pred = 0;
      if (mode === 'v0' || mode === 'v1g') {
        const f = fit2(sub);
        pred = f.a + f.b * t.x;
        if (mode === 'v1g') {
          let sr = 0, nc = 0;
          for (const s of sub) if (s.cat === t.cat) { sr += s.y - (f.a + f.b * s.x); nc++; }
          pred += nc > 0 ? sr / (nc + m.shrinkage_k) : 0;
        }
      } else {
        const subZ = sub.map((s) => ({ x: s.x, y: s.y, z: mode === 'v2a' ? s.g : s.m }));
        const f = fit3(subZ);
        pred = f.a + f.b1 * t.x + f.b2 * (mode === 'v2a' ? t.g : t.m);
      }
      const err = t.y - pred;
      se += err * err;
      ae += Math.abs(err);
    }
    return { rmse: Math.sqrt(se / compPts.length), mae: ae / compPts.length, r2: 1 - se / sst };
  };
  const vRows = [
    ['V0: Global OLS (Baseline)', evalLoo('v0')],
    ['V1g: + Cat Shrinkage (k=50, Selected)', evalLoo('v1g')],
    ['V2a: + 7d Growth (Rejected)', evalLoo('v2a')],
    ['V3a: + Maturity ln(age+1) (Rejected)', evalLoo('v3a')],
  ];
  document.getElementById('val-ablation-tbody').innerHTML = vRows
    .map(([lbl, r]) => `<tr><td>${lbl}</td><td class="num">${r.rmse.toFixed(4)}</td><td class="num">${r.mae.toFixed(4)}</td><td class="num">${r.r2.toFixed(4)}</td></tr>`)
    .join('');

  const skillLoo = ((1 - m.odds_loo_brier / m.odds_base_brier) * 100).toFixed(2);
  document.getElementById('odds-val-tbody').innerHTML = [
    ['LOO-CV (N=442, mAge=5, mCell=15)', m.odds_loo_brier.toFixed(6), m.odds_base_brier.toFixed(6), `+${skillLoo}%`],
    ['Age-Stratified 70/30 Time-Split', '0.204217', '0.245324', '+16.76%'],
  ].map(([lbl, mb, bb, sk]) => `<tr><td>${lbl}</td><td class="num">${mb}</td><td class="num">${bb}</td><td class="num pos">${sk}</td></tr>`).join('');
  document.getElementById('parity-status').textContent =
    `Client-side formula parity: ${parity.mismatches} mismatches across ${parity.total} rows`;

  // SVG Scatter
  const svg = document.getElementById('scatter-svg');
  const xs = data.comps.map((c) => c.ln_tvl);
  const ys = data.comps.map((c) => c.ln_mcap);
  const minX = Math.min(...xs) - 0.3, maxX = Math.max(...xs) + 0.3;
  const minY = Math.min(...ys) - 0.5, maxY = Math.max(...ys) + 0.5;
  const px = (x) => 45 + ((x - minX) / (maxX - minX)) * 570;
  const py = (y) => 320 - ((y - minY) / (maxY - minY)) * 290;
  const lineY1 = m.intercept + m.slope * minX;
  const lineY2 = m.intercept + m.slope * maxX;
  const dots = data.comps.map((c) => `<circle cx="${px(c.ln_tvl).toFixed(1)}" cy="${py(c.ln_mcap).toFixed(1)}" r="3.2" fill="#22d3ee" fill-opacity="0.72"><title>${c.name}</title></circle>`).join('');
  svg.innerHTML = `
    <line x1="45" y1="320" x2="615" y2="320" stroke="#233046" />
    <line x1="45" y1="30" x2="45" y2="320" stroke="#233046" />
    <line x1="${px(minX).toFixed(1)}" y1="${py(lineY1).toFixed(1)}" x2="${px(maxX).toFixed(1)}" y2="${py(lineY2).toFixed(1)}" stroke="#f59e0b" stroke-width="2" />
    <line x1="${px(minX).toFixed(1)}" y1="${py(lineY1 + m.p25_residual).toFixed(1)}" x2="${px(maxX).toFixed(1)}" y2="${py(lineY2 + m.p25_residual).toFixed(1)}" stroke="#8ea0b8" stroke-width="1" stroke-dasharray="4 4" />
    <line x1="${px(minX).toFixed(1)}" y1="${py(lineY1 + m.p75_residual).toFixed(1)}" x2="${px(maxX).toFixed(1)}" y2="${py(lineY2 + m.p75_residual).toFixed(1)}" stroke="#8ea0b8" stroke-width="1" stroke-dasharray="4 4" />
    ${dots}
    <text x="330" y="348" fill="#8ea0b8" font-size="11" text-anchor="middle">ln(TVL USD)</text>
    <text x="16" y="175" fill="#8ea0b8" font-size="11" transform="rotate(-90 16 175)" text-anchor="middle">ln(Market Cap USD)</text>
    <line x1="430" y1="20" x2="452" y2="20" stroke="#f59e0b" stroke-width="2" />
    <text x="458" y="24" fill="#e6edf7" font-size="10.5">OLS Fit</text>
    <line x1="510" y1="20" x2="532" y2="20" stroke="#8ea0b8" stroke-width="1" stroke-dasharray="4 4" />
    <text x="538" y="24" fill="#8ea0b8" font-size="10.5">P25–P75 Band</text>
  `;

  renderBoard();
  renderLive();
})();
