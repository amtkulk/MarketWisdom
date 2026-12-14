// Mutual Funds page (loaded on demand): search, NAV chart vs Nifty, returns, risk, SIP calculator, compare, top funds.
const MF = {
    st: { fund: null, bench: null, range: '5Y', compare: [], cache: {}, sipAmt: 10000, sipYears: 5, lump: 100000, direct: true, cat: null, top: null, topSort: 'r3y', topDir: -1 },

    e(t) { return String(t === null || t === undefined ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); },
    pct(v, d) { if (v === null || v === undefined) return '—'; return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(d === undefined ? 1 : d) + '%'; },
    col(v) { return v === null || v === undefined ? 'var(--text-secondary)' : v > 0 ? 'var(--green)' : v < 0 ? 'var(--red)' : 'var(--text-secondary)'; },
    inr(v) { if (v === null || v === undefined || isNaN(v)) return '—'; const a = Math.abs(v); const s = a >= 1e7 ? (a / 1e7).toFixed(2) + ' Cr' : a >= 1e5 ? (a / 1e5).toFixed(2) + ' L' : Math.round(a).toLocaleString('en-IN'); return (v < 0 ? '−' : '') + '₹' + s; },
    nav(v) { return v === null || v === undefined ? '—' : '₹' + Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 4 }); },
    dS(iso) { if (!iso) return ''; const M = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']; const p = iso.split('-'); return (+p[2]) + ' ' + M[+p[1] - 1] + ' ' + p[0]; },
    async get(path) {
        const r = await fetch(API_BASE_URL + path, { cache: 'no-store' });
        let d; try { d = await r.json(); } catch (e) { throw new Error('Server error (' + r.status + ')'); }
        if (d.error && !d.results && d.ready === undefined) throw new Error(d.error);
        return d;
    },
    vw() { return window.innerWidth < 640 ? 420 : 760; },
    card(inner, extra) { return '<div class="card" style="padding:16px 18px;margin-bottom:16px' + (extra || '') + '">' + inner + '</div>'; },
    h3(t, sub) { return '<div style="font-weight:800;font-size:15px">' + t + '</div>' + (sub ? '<div style="font-size:12px;color:var(--text-secondary);margin:2px 0 10px">' + sub + '</div>' : ''); },

    render(c) {
        this.c = c;
        c.innerHTML = '<div style="margin-bottom:18px"><h2 style="font-size:22px;font-weight:800;margin-bottom:4px">💰 Mutual Funds</h2>'
            + '<p style="font-size:13px;color:var(--text-secondary)">Any Indian mutual fund: returns vs Nifty, how much it can fall, a SIP calculator on real past NAVs, side-by-side comparison and the top funds in each category.</p></div>'
            + this.card('<div style="position:relative"><div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">'
                + '<input id="mf-q" type="search" autocomplete="off" placeholder="Search a fund — e.g. parag parikh flexi, hdfc mid cap, nifty 50 index" style="flex:1;min-width:240px;padding:11px 14px;border-radius:10px;border:1px solid var(--border-color);background:var(--bg-primary,#fff);color:var(--text-primary);font-size:14px">'
                + '<label style="font-size:12.5px;color:var(--text-secondary);display:flex;gap:6px;align-items:center;white-space:nowrap"><input type="checkbox" id="mf-direct"' + (this.st.direct ? ' checked' : '') + '> Direct plans only</label></div>'
                + '<div id="mf-results" style="position:absolute;left:0;right:0;top:52px;z-index:30"></div></div>', ';overflow:visible')
            + '<div id="mf-fund"></div><div id="mf-compare"></div><div id="mf-top"></div>'
            + '<div style="font-size:10.5px;color:var(--text-secondary);font-style:italic;margin:4px 0 10px">NAVs: AMFI via mfapi.in, updated once a day after market close. Nifty 50 = UTI Nifty 50 Index Fund (Direct), so dividends are included. Returns above 1 year are yearly (CAGR). Past returns don’t guarantee future returns. Information only — not investment advice; read the scheme documents before investing.</div>';
        const q = c.querySelector('#mf-q'), res = c.querySelector('#mf-results');
        let t = null, seq = 0;
        const run = async () => {
            const v = q.value.trim();
            if (v.length < 2) { res.innerHTML = ''; return; }
            const my = ++seq;
            let d; try { d = await this.get('/mf/search?q=' + encodeURIComponent(v) + '&direct=' + (this.st.direct ? 1 : 0)); } catch (e) { d = { results: [], error: e.message }; }
            if (my !== seq) return;
            const rs = d.results || [];
            res.innerHTML = '<div class="card" style="padding:4px 0;max-height:380px;overflow:auto;box-shadow:0 12px 30px rgba(0,0,0,.15);margin:0">'
                + (rs.length ? rs.map(r => '<div class="mf-hit" data-code="' + r.code + '" style="padding:9px 14px;cursor:pointer;border-bottom:1px solid var(--border-color)"><div style="font-weight:700;font-size:13.5px">' + this.e(r.name) + '</div>'
                    + '<div style="font-size:11.5px;color:var(--text-secondary)">' + this.e(r.category) + ' · ' + this.e((r.house || '').replace(/ Mutual Fund$/, '')) + ' · NAV ' + this.nav(r.nav) + '</div></div>').join('')
                    : '<div style="padding:12px 14px;font-size:13px;color:var(--text-secondary)">' + this.e(d.error || 'No funds match. Try fewer words, or untick “Direct plans only”.') + '</div>') + '</div>';
            res.querySelectorAll('.mf-hit').forEach(x => x.addEventListener('click', () => { res.innerHTML = ''; q.value = ''; this.open(+x.dataset.code); }));
        };
        q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(run, 250); });
        q.addEventListener('keydown', ev => { if (ev.key === 'Escape') res.innerHTML = ''; if (ev.key === 'Enter') { const f = res.querySelector('.mf-hit'); if (f) f.click(); } });
        c.querySelector('#mf-direct').addEventListener('change', ev => { this.st.direct = ev.target.checked; run(); });
        document.addEventListener('click', ev => { if (!ev.target.closest || !ev.target.closest('#mf-results, #mf-q')) res.innerHTML = ''; });
        if (this.st.fund) this.paintFund(); this.paintCompare();
        this.loadTop(this.st.cat);
    },

    async fundData(code) {
        if (this.st.cache[code]) return this.st.cache[code];
        const d = await this.get('/mf/fund/' + code);
        this.st.cache[code] = d;
        return d;
    },
    async benchData() {
        if (this.st.bench) return this.st.bench;
        try { const b = await this.get('/mf/benchmark'); if (b.d) this.st.bench = b; } catch (e) {}
        return this.st.bench;
    },

    async open(code) {
        const box = document.getElementById('mf-fund'); if (!box) return;
        box.innerHTML = this.card('<div style="padding:20px;text-align:center;color:var(--text-secondary)"><span class="spinner"></span> Loading the full NAV history…</div>');
        box.scrollIntoView({ behavior: 'smooth', block: 'start' });
        try {
            const [f] = await Promise.all([this.fundData(code), this.benchData()]);
            this.st.fund = f;
            if (f.series && f.series.d.length) { const yrs = (Date.parse(f.date) - Date.parse(f.start)) / 31557600000; if (this.st.range !== 'Max' && parseInt(this.st.range) > yrs) this.st.range = 'Max'; }
            this.paintFund();
        } catch (e) { box.innerHTML = this.card('<div style="color:var(--red);font-size:13px">' + this.e(e.message) + '</div>'); }
    },

    // ── one fund ──
    paintFund() {
        const f = this.st.fund, box = document.getElementById('mf-fund'); if (!f || !box) return;
        const inCmp = this.st.compare.includes(f.code);
        let h = '<div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-start">'
            + '<div style="min-width:0;flex:1"><div style="font-size:18px;font-weight:800;line-height:1.3">' + this.e(f.name) + '</div>'
            + '<div style="font-size:12.5px;color:var(--text-secondary);margin-top:3px">' + this.e((f.house || '').replace(/ Mutual Fund$/, '')) + ' · ' + this.e(f.category) + ' · ' + f.plan + ' · ' + f.option + ' · since ' + this.dS(f.start) + '</div></div>'
            + '<div style="text-align:right"><div style="font-size:22px;font-weight:900">' + this.nav(f.nav) + '</div><div style="font-size:12px;color:var(--text-secondary)">NAV ' + this.dS(f.date) + ' · <b style="color:' + this.col(f.day_chg) + '">' + this.pct(f.day_chg, 2) + '</b></div>'
            + '<button class="btn" id="mf-cmp-add" style="margin-top:8px;padding:6px 12px;font-size:12.5px"' + (inCmp || this.st.compare.length >= 3 ? ' disabled' : '') + '>' + (inCmp ? '✓ In compare' : '+ Compare') + '</button></div></div>';
        h += this.returnsTable(f);
        h += '<div id="mf-chart" style="margin-top:14px">' + this.chart([f], this.st.range) + '</div>';
        h += this.risk(f);
        h += this.yearsChart(f);
        box.innerHTML = this.card(h) + this.card(this.sipHtml(f), '') ;
        box.querySelector('#mf-cmp-add').addEventListener('click', () => { if (!this.st.compare.includes(f.code)) this.st.compare.push(f.code); this.paintFund(); this.paintCompare(); });
        this.wireChart(box.querySelector('#mf-chart'), () => [this.st.fund]);
        this.wireSip(box);
    },

    returnsTable(f) {
        const K = ['1M', '3M', '6M', '1Y', '3Y', '5Y', '10Y', 'Launch'];
        const ks = K.filter(k => f.returns[k] !== null && f.returns[k] !== undefined);
        const th = 'padding:7px 8px;font-size:11px;color:var(--text-secondary);font-weight:700;text-align:right;border-bottom:1px solid var(--border-color);white-space:nowrap';
        const td = 'padding:8px;font-size:13px;text-align:right;border-bottom:1px solid var(--border-color);white-space:nowrap';
        const lab = k => k === 'Launch' ? 'Since launch' : k;
        let h = '<div style="overflow-x:auto;margin-top:14px"><table style="width:100%;border-collapse:collapse"><thead><tr><th style="' + th + ';text-align:left">Returns</th>' + ks.map(k => '<th style="' + th + '">' + lab(k) + '</th>').join('') + '</tr></thead><tbody>';
        h += '<tr><td style="' + td + ';text-align:left;font-weight:700">This fund</td>' + ks.map(k => '<td style="' + td + ';font-weight:800;color:' + this.col(f.returns[k]) + '">' + this.pct(f.returns[k]) + '</td>').join('') + '</tr>';
        if (f.nifty && Object.keys(f.nifty).length) {
            h += '<tr><td style="' + td + ';text-align:left;color:var(--text-secondary)">Nifty 50</td>' + ks.map(k => '<td style="' + td + ';color:var(--text-secondary)">' + this.pct(f.nifty[k]) + '</td>').join('') + '</tr>';
            h += '<tr><td style="' + td + ';text-align:left;color:var(--text-secondary)">Ahead / behind</td>' + ks.map(k => { const a = f.returns[k], b = f.nifty[k]; const x = a !== null && b !== null && b !== undefined ? a - b : null; return '<td style="' + td + ';font-weight:700;color:' + this.col(x) + '">' + (x === null ? '—' : (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x).toFixed(1) + ' pts') + '</td>'; }).join('') + '</tr>';
        }
        return h + '</tbody></table></div><div style="font-size:11px;color:var(--text-secondary);margin-top:4px">1M–6M: total change. 1Y and longer: yearly average (CAGR).</div>';
    },

    // Growth of ₹10,000 for one or more funds (+ Nifty) over the chosen range.
    series(f) { return { d: f.series.d, n: f.series.n, name: f.name }; },
    chart(funds, range) {
        const R = ['1Y', '3Y', '5Y', '10Y', 'Max'];
        const end = funds.map(f => f.date).sort()[0];
        let start = funds.map(f => f.start).sort().slice(-1)[0];
        if (range !== 'Max') { const y = parseInt(range); const d = new Date(end); d.setFullYear(d.getFullYear() - y); const s = d.toISOString().slice(0, 10); if (s > start) start = s; }
        const COLORS = ['#2563eb', '#db2777', '#d97706'];
        const lines = funds.map((f, i) => ({ name: f.name, color: COLORS[i], ...this.slice(f.series, start, end) }));
        const b = this.st.bench;
        if (b) lines.push({ name: 'Nifty 50', color: '#64748b', dash: true, ...this.slice(b, start, end) });
        const ok = lines.filter(l => l.d.length > 1);
        const btns = '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">' + R.map(r => '<button class="mf-rng" data-r="' + r + '" style="padding:4px 11px;border-radius:14px;font-size:12px;font-weight:700;cursor:pointer;border:1px solid ' + (r === range ? '#2563eb;background:#2563eb;color:#fff' : 'var(--border-color);background:transparent;color:var(--text-secondary)') + '">' + r + '</button>').join('') + '</div>';
        if (!ok.length) return btns + '<div style="color:var(--text-secondary);font-size:13px">Not enough history for this range.</div>';
        // common date axis = union of the first line's dates
        const W = this.vw(), H = 260, P = { l: 52, r: 10, t: 10, b: 22 };
        const t0 = Date.parse(start), t1 = Date.parse(end), X = t => P.l + (t - t0) / Math.max(1, t1 - t0) * (W - P.l - P.r);
        const vals = ok.flatMap(l => l.v), lo = Math.min(...vals), hi = Math.max(...vals);
        const Y = v => P.t + (Math.log(hi) - Math.log(v)) / Math.max(1e-9, Math.log(hi) - Math.log(lo)) * (H - P.t - P.b);
        let g = '';
        const ticks = 5; for (let i = 0; i <= ticks; i++) { const v = Math.exp(Math.log(lo) + (Math.log(hi) - Math.log(lo)) * i / ticks); g += '<line x1="' + P.l + '" x2="' + (W - P.r) + '" y1="' + Y(v).toFixed(1) + '" y2="' + Y(v).toFixed(1) + '" stroke="rgba(148,163,184,.22)"/><text x="' + (P.l - 5) + '" y="' + (Y(v) + 3.5).toFixed(1) + '" font-size="10" text-anchor="end" fill="#94a3b8">' + this.inr(v).replace('₹', '₹') + '</text>'; }
        const y0 = new Date(start).getFullYear(), y1 = new Date(end).getFullYear(), every = Math.max(1, Math.ceil((y1 - y0) / 8));
        for (let y = y0 + 1; y <= y1; y += every) { const x = X(Date.parse(y + '-01-01')); g += '<text x="' + x.toFixed(1) + '" y="' + (H - 5) + '" font-size="10" text-anchor="middle" fill="#94a3b8">' + y + '</text>'; }
        g += '<line x1="' + P.l + '" x2="' + (W - P.r) + '" y1="' + Y(10000).toFixed(1) + '" y2="' + Y(10000).toFixed(1) + '" stroke="#94a3b8" stroke-dasharray="4 3"/>';
        ok.slice().reverse().forEach(l => {
            const step = Math.max(1, Math.floor(l.d.length / 700));
            let d = ''; for (let i = 0; i < l.d.length; i += step) d += (d ? 'L' : 'M') + X(Date.parse(l.d[i])).toFixed(1) + ' ' + Y(l.v[i]).toFixed(1);
            d += 'L' + X(Date.parse(l.d[l.d.length - 1])).toFixed(1) + ' ' + Y(l.v[l.v.length - 1]).toFixed(1);
            g += '<path d="' + d + '" fill="none" stroke="' + l.color + '" stroke-width="' + (l.dash ? 1.6 : 2.2) + '"' + (l.dash ? ' stroke-dasharray="5 3"' : '') + '/>';
        });
        this._chart = { ok, X, Y, t0, t1, W, H, P };
        const legend = '<div style="display:flex;gap:14px;flex-wrap:wrap;font-size:12px;margin-top:6px">' + ok.map(l => '<span><span style="display:inline-block;width:14px;height:3px;background:' + l.color + ';vertical-align:middle;margin-right:5px"></span>' + this.e(l.name.length > 48 ? l.name.slice(0, 46) + '…' : l.name) + ' <b>' + this.inr(l.v[l.v.length - 1]) + '</b></span>').join('') + '</div>';
        return btns + '<div style="font-size:12px;color:var(--text-secondary);margin-bottom:4px">₹10,000 invested on ' + this.dS(start) + ' would be worth…</div>'
            + '<div style="position:relative"><svg class="mf-svg" viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;height:auto;display:block;touch-action:pan-y">' + g + '<line class="mf-cur" x1="0" x2="0" y1="' + P.t + '" y2="' + (H - P.b) + '" stroke="#94a3b8" opacity="0"/></svg><div class="mf-tip" style="display:none;position:absolute;top:6px;pointer-events:none;background:var(--bg-card,#fff);border:1px solid var(--border-color);border-radius:8px;padding:6px 9px;font-size:11.5px;box-shadow:0 6px 18px rgba(0,0,0,.12);white-space:nowrap"></div></div>' + legend;
    },
    slice(s, start, end) {
        let i = 0; while (i < s.d.length && s.d[i] < start) i++;
        if (i > 0 && s.d[i] !== start) i--;
        const d = [], v = []; const base = s.n[i];
        for (let j = i; j < s.d.length && s.d[j] <= end; j++) { d.push(s.d[j]); v.push(s.n[j] / base * 10000); }
        return { d, v };
    },
    wireChart(el, getFunds) {
        if (!el) return;
        el.querySelectorAll('.mf-rng').forEach(b => b.addEventListener('click', () => { this.st.range = b.dataset.r; el.innerHTML = this.chart(getFunds(), this.st.range); this.wireChart(el, getFunds); }));
        const svg = el.querySelector('.mf-svg'), tip = el.querySelector('.mf-tip'), cur = el.querySelector('.mf-cur'); if (!svg) return;
        const C = this._chart;
        const move = ev => {
            const r = svg.getBoundingClientRect(), px = ((ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left) / r.width * C.W;
            const t = C.t0 + (px - C.P.l) / (C.W - C.P.l - C.P.r) * (C.t1 - C.t0); if (t < C.t0 || t > C.t1) return;
            const iso = new Date(t).toISOString().slice(0, 10);
            const rows = C.ok.map(l => { let k = 0; while (k < l.d.length - 1 && l.d[k + 1] <= iso) k++; return '<div><span style="color:' + l.color + '">●</span> ' + this.e(l.name.length > 28 ? l.name.slice(0, 26) + '…' : l.name) + ' <b>' + this.inr(l.v[k]) + '</b></div>'; });
            cur.setAttribute('x1', px); cur.setAttribute('x2', px); cur.setAttribute('opacity', 1);
            tip.innerHTML = '<div style="font-weight:700;margin-bottom:2px">' + this.dS(iso) + '</div>' + rows.join('');
            tip.style.display = 'block'; const left = px / C.W * r.width; tip.style.left = Math.max(0, Math.min(r.width - tip.offsetWidth, left > r.width / 2 ? left - tip.offsetWidth - 10 : left + 10)) + 'px';
        };
        svg.addEventListener('mousemove', move); svg.addEventListener('touchmove', move, { passive: true });
        svg.addEventListener('mouseleave', () => { tip.style.display = 'none'; cur.setAttribute('opacity', 0); });
    },

    risk(f) {
        const tile = (lab, val, col, sub) => '<div style="flex:1 1 150px;min-width:140px;border:1px solid var(--border-color);border-radius:10px;padding:10px 12px;background:var(--bg-secondary,rgba(0,0,0,.03))"><div style="font-size:11px;color:var(--text-secondary);font-weight:600">' + lab + '</div><div style="font-size:17px;font-weight:800;margin-top:2px;color:' + (col || 'var(--text-primary)') + '">' + val + '</div>' + (sub ? '<div style="font-size:10.5px;color:var(--text-secondary);margin-top:2px">' + sub + '</div>' : '') + '</div>';
        const r3 = f.rolling3y;
        let h = '<div style="margin-top:18px">' + this.h3('⚖️ Risk', 'How bumpy the ride has been, compared with Nifty 50.') + '<div style="display:flex;gap:8px;flex-wrap:wrap">'
            + tile('Ups & downs (3Y volatility)', f.vol3y === null ? '—' : f.vol3y.toFixed(1) + '%', null, f.nifty_vol3y ? 'Nifty ' + f.nifty_vol3y.toFixed(1) + '% · higher = bumpier' : 'yearly, higher = bumpier')
            + tile('Biggest fall, last 3 years', this.pct(f.mdd3y), 'var(--red)', f.nifty_mdd3y !== undefined && f.nifty_mdd3y !== null ? 'Nifty ' + this.pct(f.nifty_mdd3y) : '')
            + tile('Biggest fall ever', this.pct(f.mdd), 'var(--red)', f.mdd_when && f.mdd_when[0] ? this.dS(f.mdd_when[0]) + ' → ' + this.dS(f.mdd_when[1]) : '')
            + tile('Sharpe ratio (3Y)', f.sharpe3y === null ? '—' : f.sharpe3y.toFixed(2), f.sharpe3y > 1 ? 'var(--green)' : null, 'return per unit of risk, above 1 is good');
        h += '</div>';
        if (r3) h += '<div style="margin-top:10px;font-size:12.5px;line-height:1.6;padding:10px 12px;border-radius:10px;border:1px dashed var(--border-color)">'
            + '<b>Every 3-year stretch since launch</b> (' + r3.samples + ' checked, weekly): worst <b style="color:' + this.col(r3.min) + '">' + this.pct(r3.min) + '</b> a year, typical <b>' + this.pct(r3.median) + '</b>, best <b style="color:var(--green)">' + this.pct(r3.max) + '</b>. '
            + 'Made money in <b>' + r3.pos_pct + '%</b> of them, 10%+ a year in <b>' + r3.above10_pct + '%</b>' + (r3.beat_pct !== null && r3.beat_pct !== undefined ? ', and beat Nifty 50 in <b style="color:' + (r3.beat_pct >= 50 ? 'var(--green)' : 'var(--red)') + '">' + r3.beat_pct + '%</b>' : '') + '.</div>';
        return h + '</div>';
    },

    yearsChart(f) {
        const ys = (f.years || []).slice(-10);
        if (!ys.length) return '';
        const W = this.vw(), H = 200, P = { l: 34, r: 6, t: 14, b: 22 };
        const vals = ys.flatMap(y => [y.fund, y.nifty].filter(v => v !== undefined && v !== null)), lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
        const Y = v => P.t + (hi - v) / Math.max(1e-9, hi - lo) * (H - P.t - P.b), bw = (W - P.l - P.r) / ys.length;
        let g = '<line x1="' + P.l + '" x2="' + (W - P.r) + '" y1="' + Y(0).toFixed(1) + '" y2="' + Y(0).toFixed(1) + '" stroke="#94a3b8"/>';
        ys.forEach((y, i) => {
            const x = P.l + i * bw, w = bw * 0.34;
            const bar = (v, dx, col) => v === undefined || v === null ? '' : '<rect x="' + (x + dx).toFixed(1) + '" y="' + Math.min(Y(v), Y(0)).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + Math.abs(Y(v) - Y(0)).toFixed(1) + '" rx="2" fill="' + col + '"/>';
            g += bar(y.fund, bw * 0.13, y.fund >= 0 ? '#2563eb' : '#dc2626') + bar(y.nifty, bw * 0.13 + w + 2, '#cbd5e1');
            g += '<text x="' + (x + bw * 0.13 + w / 2).toFixed(1) + '" y="' + (y.fund >= 0 ? Y(y.fund) - 3 : Y(y.fund) + 11).toFixed(1) + '" font-size="9.5" text-anchor="middle" font-weight="700" fill="' + (y.fund >= 0 ? '#2563eb' : '#dc2626') + '">' + Math.round(y.fund) + '</text>';
            g += '<text x="' + (x + bw / 2).toFixed(1) + '" y="' + (H - 6) + '" font-size="10" text-anchor="middle" fill="#94a3b8">' + y.year + (y.ytd ? '*' : '') + '</text>';
        });
        return '<div style="margin-top:18px">' + this.h3('📅 Year by year', 'Blue = this fund, grey = Nifty 50 (% return each calendar year; * = this year so far).') + '<svg viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;height:auto;display:block">' + g + '</svg></div>';
    },

    // ── SIP / lump sum calculator on the fund's real NAVs ──
    sipCalc(series, amt, years, endIso) {
        const end = new Date(endIso), start = new Date(end); start.setFullYear(start.getFullYear() - years);
        const s = series; let units = 0, inv = 0; const flows = [], path = [];
        let k = 0;
        for (let m = 0; m < years * 12; m++) {
            const d = new Date(start); d.setMonth(start.getMonth() + m); const iso = d.toISOString().slice(0, 10);
            while (k < s.d.length && s.d[k] < iso) k++;
            if (k >= s.d.length) break;
            if (m === 0 && s.d[0] > iso) return null;
            units += amt / s.n[k]; inv += amt; flows.push([Date.parse(s.d[k]), -amt]); path.push([s.d[k], inv, units * s.n[k]]);
        }
        if (!flows.length) return null;
        const last = s.n[s.n.length - 1], val = units * last;
        flows.push([Date.parse(s.d[s.d.length - 1]), val]);
        return { inv, val, xirr: this.xirr(flows), path, from: path[0][0] };
    },
    lumpCalc(series, amt, years, endIso) {
        const end = new Date(endIso), st = new Date(end); st.setFullYear(st.getFullYear() - years); const iso = st.toISOString().slice(0, 10);
        if (series.d[0] > iso) return null;
        let k = 0; while (k < series.d.length && series.d[k] < iso) k++;
        const val = amt * series.n[series.n.length - 1] / series.n[k];
        return { inv: amt, val, cagr: (Math.pow(val / amt, 1 / years) - 1) * 100 };
    },
    xirr(flows) {
        const f = r => flows.reduce((s, [t, v]) => s + v / Math.pow(1 + r, (t - flows[0][0]) / 31557600000), 0);
        let lo = -0.99, hi = 5; if (f(lo) * f(hi) > 0) return null;
        for (let i = 0; i < 100; i++) { const m = (lo + hi) / 2; if (f(lo) * f(m) <= 0) hi = m; else lo = m; }
        return (lo + hi) / 2 * 100;
    },
    sipHtml(f) {
        const maxY = Math.floor((Date.parse(f.date) - Date.parse(f.start)) / 31557600000);
        const Ys = [1, 3, 5, 7, 10, 15, 20].filter(y => y <= maxY);
        if (!Ys.length) return this.h3('🧮 SIP calculator') + '<div style="font-size:13px;color:var(--text-secondary)">This fund is less than a year old.</div>';
        if (!Ys.includes(this.st.sipYears)) this.st.sipYears = Ys.includes(5) ? 5 : Ys[Ys.length - 1];
        const inp = 'padding:8px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-primary,#fff);color:var(--text-primary);font-size:14px;width:130px';
        return this.h3('🧮 SIP calculator — on this fund’s real past NAVs', 'A monthly SIP started that many years ago (bought on the first NAV of each month), valued at today’s NAV.')
            + '<div style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end">'
            + '<label style="font-size:12px;color:var(--text-secondary)">Monthly SIP (₹)<br><input id="mf-sip-amt" type="number" min="100" step="500" value="' + this.st.sipAmt + '" style="' + inp + '"></label>'
            + '<label style="font-size:12px;color:var(--text-secondary)">For the last<br><select id="mf-sip-yrs" style="' + inp + '">' + Ys.map(y => '<option value="' + y + '"' + (y === this.st.sipYears ? ' selected' : '') + '>' + y + ' year' + (y > 1 ? 's' : '') + '</option>').join('') + '</select></label>'
            + '<label style="font-size:12px;color:var(--text-secondary)">Or one-time (₹)<br><input id="mf-lump" type="number" min="1000" step="10000" value="' + this.st.lump + '" style="' + inp + '"></label></div>'
            + '<div id="mf-sip-out" style="margin-top:12px"></div>';
    },
    wireSip(box) {
        const out = box.querySelector('#mf-sip-out'); if (!out) return;
        const f = this.st.fund;
        const calc = () => {
            this.st.sipAmt = Math.max(100, +box.querySelector('#mf-sip-amt').value || 0); this.st.sipYears = +box.querySelector('#mf-sip-yrs').value; this.st.lump = Math.max(0, +box.querySelector('#mf-lump').value || 0);
            const a = this.sipCalc(f.series, this.st.sipAmt, this.st.sipYears, f.date);
            const b = this.st.bench ? this.sipCalc(this.st.bench, this.st.sipAmt, this.st.sipYears, f.date) : null;
            const la = this.lumpCalc(f.series, this.st.lump, this.st.sipYears, f.date), lb = this.st.bench ? this.lumpCalc(this.st.bench, this.st.lump, this.st.sipYears, f.date) : null;
            if (!a) { out.innerHTML = '<div style="font-size:13px;color:var(--text-secondary)">Not enough history.</div>'; return; }
            const th = 'padding:7px 8px;font-size:11px;color:var(--text-secondary);font-weight:700;text-align:right;border-bottom:1px solid var(--border-color);white-space:nowrap';
            const td = 'padding:8px;font-size:13.5px;text-align:right;border-bottom:1px solid var(--border-color);white-space:nowrap';
            const row = (lab, r, strong) => r ? '<tr><td style="' + td + ';text-align:left;' + (strong ? 'font-weight:700' : 'color:var(--text-secondary)') + '">' + lab + '</td><td style="' + td + '">' + this.inr(r.inv) + '</td><td style="' + td + ';font-weight:' + (strong ? 900 : 600) + '">' + this.inr(r.val) + '</td><td style="' + td + ';color:' + this.col(r.val - r.inv) + '">' + this.inr(r.val - r.inv) + '</td><td style="' + td + ';font-weight:700;color:' + this.col(r.xirr !== undefined ? r.xirr : r.cagr) + '">' + this.pct(r.xirr !== undefined ? r.xirr : r.cagr) + '</td></tr>' : '';
            let h = '<div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:10px">'
                + '<div style="flex:1 1 200px;border-radius:12px;padding:12px 14px;background:linear-gradient(135deg,#2563eb14,#16a34a14);border:1px solid var(--border-color)"><div style="font-size:12px;color:var(--text-secondary)">₹' + this.st.sipAmt.toLocaleString('en-IN') + ' a month for ' + this.st.sipYears + ' year' + (this.st.sipYears > 1 ? 's' : '') + ' → today</div>'
                + '<div style="font-size:26px;font-weight:900;color:' + this.col(a.val - a.inv) + '">' + this.inr(a.val) + '</div><div style="font-size:12px;color:var(--text-secondary)">invested ' + this.inr(a.inv) + ' · yearly return (XIRR) <b>' + this.pct(a.xirr) + '</b>' + (b ? ' · same SIP in Nifty 50: <b>' + this.inr(b.val) + '</b>' : '') + '</div></div></div>';
            h += '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse"><thead><tr><th style="' + th + ';text-align:left"></th><th style="' + th + '">Invested</th><th style="' + th + '">Worth today</th><th style="' + th + '">Gain</th><th style="' + th + '">Yearly return</th></tr></thead><tbody>'
                + row('SIP in this fund', a, true) + row('SIP in Nifty 50', b) + row('One-time in this fund', la, true) + row('One-time in Nifty 50', lb) + '</tbody></table></div>';
            h += this.sipChart(a);
            out.innerHTML = h;
        };
        ['#mf-sip-amt', '#mf-sip-yrs', '#mf-lump'].forEach(s => box.querySelector(s).addEventListener('input', calc));
        calc();
    },
    sipChart(a) {
        const p = a.path; if (p.length < 3) return '';
        const W = this.vw(), H = 140, P = { l: 52, r: 8, t: 8, b: 18 }, hi = Math.max(...p.map(x => Math.max(x[1], x[2])));
        const X = i => P.l + i / (p.length - 1) * (W - P.l - P.r), Y = v => P.t + (1 - v / hi) * (H - P.t - P.b);
        const line = k => p.map((x, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(x[k]).toFixed(1)).join(' ');
        const area = line(2) + 'L' + X(p.length - 1).toFixed(1) + ' ' + Y(0) + 'L' + X(0) + ' ' + Y(0) + 'Z';
        return '<div style="font-size:12px;color:var(--text-secondary);margin:12px 0 4px">Value of the SIP (blue) vs money put in (grey), month by month</div><svg viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;height:auto;display:block">'
            + '<path d="' + area + '" fill="#2563eb" opacity=".08"/><path d="' + line(2) + '" fill="none" stroke="#2563eb" stroke-width="2"/><path d="' + line(1) + '" fill="none" stroke="#94a3b8" stroke-width="1.6" stroke-dasharray="4 3"/>'
            + '<text x="' + (P.l - 5) + '" y="' + (Y(hi) + 8) + '" font-size="10" text-anchor="end" fill="#94a3b8">' + this.inr(hi) + '</text><text x="' + (P.l - 5) + '" y="' + (Y(0)) + '" font-size="10" text-anchor="end" fill="#94a3b8">₹0</text>'
            + '<text x="' + P.l + '" y="' + (H - 4) + '" font-size="10" fill="#94a3b8">' + this.dS(p[0][0]) + '</text><text x="' + (W - P.r) + '" y="' + (H - 4) + '" font-size="10" text-anchor="end" fill="#94a3b8">' + this.dS(p[p.length - 1][0]) + '</text></svg>';
    },

    // ── compare up to 3 funds ──
    async paintCompare() {
        const box = document.getElementById('mf-compare'); if (!box) return;
        const codes = this.st.compare;
        if (!codes.length) { box.innerHTML = ''; return; }
        box.innerHTML = this.card('<span class="spinner"></span> Loading…');
        let fs;
        try { fs = await Promise.all(codes.map(c => this.fundData(c))); await this.benchData(); } catch (e) { box.innerHTML = this.card(this.e(e.message)); return; }
        const th = 'padding:8px;font-size:11.5px;font-weight:700;text-align:right;border-bottom:1px solid var(--border-color);vertical-align:bottom';
        const td = 'padding:8px;font-size:13px;text-align:right;border-bottom:1px solid var(--border-color);white-space:nowrap';
        const COLORS = ['#2563eb', '#db2777', '#d97706'];
        const best = (vals, hiGood) => { const v = vals.filter(x => x !== null && x !== undefined); if (v.length < 2) return null; return hiGood ? Math.max(...v) : Math.min(...v); };
        const row = (lab, get, fmt, hiGood) => { const vals = fs.map(get), b = hiGood === undefined ? null : best(vals, hiGood); return '<tr><td style="' + td + ';text-align:left;color:var(--text-secondary)">' + lab + '</td>' + vals.map(v => '<td style="' + td + (b !== null && v === b ? ';font-weight:900;background:rgba(22,163,74,.08)' : '') + '">' + fmt(v) + '</td>').join('') + '</tr>'; };
        const P = v => '<span style="color:' + this.col(v) + '">' + this.pct(v) + '</span>';
        let h = '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">' + this.h3('🆚 Compare funds', '') + '<button class="btn" id="mf-cmp-clear" style="padding:5px 12px;font-size:12px">Clear</button></div>'
            + '<div style="overflow-x:auto;margin-top:6px"><table style="width:100%;border-collapse:collapse"><thead><tr><th style="' + th + ';text-align:left"></th>'
            + fs.map((f, i) => '<th style="' + th + ';min-width:150px"><div style="color:' + COLORS[i] + ';white-space:normal;line-height:1.3">' + this.e(f.name) + '</div><a href="#" class="mf-cmp-x" data-code="' + f.code + '" style="font-size:11px;font-weight:600;color:var(--text-secondary)">remove</a></th>').join('') + '</tr></thead><tbody>'
            + row('Category', f => f.category, v => this.e(v))
            + row('Since', f => f.start, v => this.dS(v))
            + ['1Y', '3Y', '5Y', '10Y'].map(k => row(k + ' return', f => f.returns[k], P, true)).join('')
            + row('Ups & downs (3Y vol.)', f => f.vol3y, v => v === null ? '—' : v.toFixed(1) + '%', false)
            + row('Biggest fall, 3 years', f => f.mdd3y, P, true)
            + row('Sharpe (3Y)', f => f.sharpe3y, v => v === null || v === undefined ? '—' : v.toFixed(2), true)
            + row('3-yr stretches: worst', f => f.rolling3y && f.rolling3y.min, P, true)
            + row('3-yr stretches: typical', f => f.rolling3y && f.rolling3y.median, P, true)
            + row('3-yr stretches beating Nifty', f => f.rolling3y && f.rolling3y.beat_pct, v => v === null || v === undefined ? '—' : v + '%', true)
            + '</tbody></table></div>'
            + (fs.length > 1 ? '<div id="mf-cmp-chart" style="margin-top:14px">' + this.chart(fs, this.st.range) + '</div>' : '<div style="font-size:12.5px;color:var(--text-secondary);margin-top:8px">Search another fund and press “+ Compare” to add it (up to 3).</div>');
        box.innerHTML = this.card(h);
        box.querySelector('#mf-cmp-clear').addEventListener('click', () => { this.st.compare = []; this.paintCompare(); this.paintFund(); });
        box.querySelectorAll('.mf-cmp-x').forEach(a => a.addEventListener('click', ev => { ev.preventDefault(); this.st.compare = this.st.compare.filter(c => c !== +a.dataset.code); this.paintCompare(); this.paintFund(); }));
        this.wireChart(box.querySelector('#mf-cmp-chart'), () => fs);
    },

    // ── top funds by category ──
    async loadTop(cat) {
        const box = document.getElementById('mf-top'); if (!box) return;
        if (!this.st.top || this.st.top.category !== cat) box.innerHTML = this.card('<span class="spinner"></span> Loading top funds…');
        let d; try { d = await this.get('/mf/top' + (cat ? '?cat=' + encodeURIComponent(cat) : '')); } catch (e) { d = { ready: false, error: e.message }; }
        this.st.top = d; this.st.cat = d.category || cat;
        this.paintTop();
        clearTimeout(this._topT);
        if (!d.ready && d.busy) this._topT = setTimeout(() => { if (document.getElementById('mf-top')) this.loadTop(cat); }, 20000);
    },
    paintTop() {
        const box = document.getElementById('mf-top'), d = this.st.top; if (!box || !d) return;
        const admin = typeof app !== 'undefined' && app._isAdmin && app._isAdmin();
        const rebuild = admin ? '<button class="btn" id="mf-rebuild" style="padding:5px 12px;font-size:12px">↻ Rebuild</button>' : '';
        if (!d.ready) {
            const pr = d.progress ? ' (' + d.progress[0] + ' of ' + d.progress[1] + ' funds so far)' : '';
            box.innerHTML = this.card('<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">' + this.h3('🏆 Top funds by category') + rebuild + '</div><div style="font-size:13px;color:var(--text-secondary);padding:8px 0">'
                + (d.busy ? '<span class="spinner"></span> Being prepared — reading the last 5 years of every Direct Growth fund' + pr + '. This happens once a day and takes about 15 minutes the first time.' : this.e(d.error || 'Being prepared — check back in a few minutes.')) + '</div>');
        } else {
            const groups = {};
            d.categories.forEach(c => (groups[c.group] = groups[c.group] || []).push(c));
            const GN = { 'Equity Scheme': 'Equity', 'Hybrid Scheme': 'Hybrid', 'Other Scheme': 'Index funds', 'Solution Oriented Scheme': 'Retirement & children' };
            const sel = '<select id="mf-cat" style="padding:8px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-primary,#fff);color:var(--text-primary);font-size:13.5px;max-width:100%">'
                + Object.keys(groups).map(g => '<optgroup label="' + this.e(GN[g] || g) + '">' + groups[g].map(c => '<option value="' + this.e(c.category) + '"' + (c.category === d.category ? ' selected' : '') + '>' + this.e(c.category) + ' (' + c.funds + ')</option>').join('') + '</optgroup>').join('') + '</select>';
            const quick = ['Large Cap', 'Flexi Cap', 'Mid Cap', 'Small Cap', 'ELSS', 'Index Funds', 'Aggressive Hybrid'].filter(q => d.categories.some(c => c.category === q));
            const chips = '<div style="display:flex;gap:6px;flex-wrap:wrap;margin:10px 0">' + quick.map(q => '<button class="mf-qc" data-c="' + this.e(q) + '" style="padding:4px 11px;border-radius:14px;font-size:12px;font-weight:700;cursor:pointer;border:1px solid ' + (q === d.category ? '#2563eb;background:#2563eb;color:#fff' : 'var(--border-color);background:transparent;color:var(--text-secondary)') + '">' + this.e(q) + '</button>').join('') + '</div>';
            const k = this.st.topSort, dir = this.st.topDir;
            const fs = d.funds.slice().sort((a, b) => { const va = a[k], vb = b[k]; if (va === null || va === undefined) return 1; if (vb === null || vb === undefined) return -1; return (va - vb) * dir; });
            const th = 'padding:8px;font-size:11px;color:var(--text-secondary);font-weight:700;text-align:right;border-bottom:1px solid var(--border-color);white-space:nowrap;cursor:pointer';
            const td = 'padding:8px;font-size:13px;text-align:right;border-bottom:1px solid var(--border-color);white-space:nowrap';
            const H = (key, lab) => '<th data-k="' + key + '" style="' + th + '">' + lab + (k === key ? (dir < 0 ? ' ▾' : ' ▴') : '') + '</th>';
            const n = d.nifty || {};
            let h = '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:flex-start">' + this.h3('🏆 Top funds by category', 'Direct Growth plans, ranked by 3-year return. Tap a column to re-sort, tap a fund for the full picture. Updated daily (' + this.e(d.built) + ').') + rebuild + '</div>'
                + sel + chips + '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse"><thead><tr><th style="' + th + ';text-align:left;cursor:default">#</th><th style="' + th + ';text-align:left;cursor:default">Fund</th>'
                + H('r1y', '1Y') + H('r3y', '3Y') + H('r5y', '5Y') + H('vol3y', 'Ups & downs') + H('mdd3y', 'Biggest fall 3Y') + H('sharpe3y', 'Sharpe') + '</tr></thead><tbody>'
                + '<tr style="background:var(--bg-secondary,rgba(0,0,0,.03))"><td style="' + td + '"></td><td style="' + td + ';text-align:left;color:var(--text-secondary);font-weight:700">Nifty 50 (for reference)</td>' + ['r1y', 'r3y', 'r5y'].map(x => '<td style="' + td + ';color:var(--text-secondary)">' + this.pct(n[x]) + '</td>').join('') + '<td style="' + td + ';color:var(--text-secondary)">' + (n.vol3y ? n.vol3y.toFixed(1) + '%' : '—') + '</td><td style="' + td + '"></td><td style="' + td + '"></td></tr>';
            fs.forEach((f, i) => {
                h += '<tr class="mf-row" data-code="' + f.code + '" style="cursor:pointer"><td style="' + td + ';text-align:left;color:var(--text-secondary)">' + (i + 1) + '</td><td style="' + td + ';text-align:left;white-space:normal;min-width:220px"><div style="font-weight:700;font-size:13px">' + this.e(f.name.replace(/\s*-\s*Direct Plan.*$/i, '').replace(/\s*Direct\s*(Plan)?\s*-?\s*Growth.*$/i, '')) + '</div><div style="font-size:11px;color:var(--text-secondary)">' + this.e((f.house || '').replace(/ Mutual Fund$/, '')) + ' · NAV ' + this.nav(f.nav) + '</div></td>'
                    + ['r1y', 'r3y', 'r5y'].map(x => '<td style="' + td + ';font-weight:' + (x === 'r3y' ? 800 : 600) + ';color:' + this.col(f[x]) + ';' + (n[x] !== undefined && n[x] !== null && f[x] !== null && f[x] > n[x] ? 'background:rgba(22,163,74,.07)' : '') + '">' + this.pct(f[x]) + '</td>').join('')
                    + '<td style="' + td + '">' + (f.vol3y === null ? '—' : f.vol3y.toFixed(1) + '%') + '</td><td style="' + td + ';color:var(--red)">' + this.pct(f.mdd3y) + '</td><td style="' + td + '">' + (f.sharpe3y === null ? '—' : f.sharpe3y.toFixed(2)) + '</td></tr>';
            });
            h += '</tbody></table></div><div style="font-size:11px;color:var(--text-secondary);margin-top:6px">Green shading = ahead of Nifty 50 for that period. Showing ' + fs.length + ' of ' + d.total + ' funds. Funds younger than 3 years are listed at the end.</div>';
            box.innerHTML = this.card(h);
            box.querySelector('#mf-cat').addEventListener('change', ev => this.loadTop(ev.target.value));
            box.querySelectorAll('.mf-qc').forEach(b => b.addEventListener('click', () => this.loadTop(b.dataset.c)));
            box.querySelectorAll('th[data-k]').forEach(t => t.addEventListener('click', () => { const kk = t.dataset.k; if (this.st.topSort === kk) this.st.topDir = -this.st.topDir; else { this.st.topSort = kk; this.st.topDir = (kk === 'vol3y') ? 1 : -1; } this.paintTop(); }));
            box.querySelectorAll('.mf-row').forEach(r => r.addEventListener('click', () => this.open(+r.dataset.code)));
        }
        const rb = box.querySelector('#mf-rebuild');
        if (rb) rb.addEventListener('click', async () => { rb.disabled = true; try { await fetch(API_BASE_URL + '/mf/top/rebuild', { method: 'POST', headers: api._authH() }); } catch (e) {} setTimeout(() => this.loadTop(this.st.cat), 3000); });
    },
};
