// Sector Pulse — live sector data on the Indices Heatmap page (loaded on demand).
const Sectors = {
    st: { data: null, sort: 'avg', dir: -1, open: null, hl: null },

    e(t) { return String(t === null || t === undefined ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); },
    pct(v, d) { if (v === null || v === undefined) return '—'; return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(d === undefined ? 2 : d) + '%'; },
    links(sym) { return (typeof app !== 'undefined' && app.stockLinks) ? app.stockLinks(sym) : ''; },
    col(v) { return v === null || v === undefined ? 'var(--text-secondary)' : v > 0 ? 'var(--green)' : v < 0 ? 'var(--red)' : 'var(--text-secondary)'; },
    num(v) { return v === null || v === undefined ? '—' : Number(v).toLocaleString('en-IN', { maximumFractionDigits: 0 }); },
    px(v) { return v === null || v === undefined ? '—' : Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
    QC: { Leading: '#16a34a', Weakening: '#d97706', Lagging: '#dc2626', Improving: '#2563eb' },
    QT: { Leading: 'Strong & getting stronger', Weakening: 'Strong but cooling off', Lagging: 'Weak & getting weaker', Improving: 'Weak but picking up' },

    async load() {
        const r = await fetch(API_BASE_URL + '/sector-pulse', { cache: 'no-store' });
        let d; try { d = await r.json(); } catch (e) { throw new Error('Server error (' + r.status + ')'); }
        if (d.error) throw new Error(d.error);
        return d;
    },

    render(top, main) {
        this.top = top; this.main = main;
        main.innerHTML = '<div class="card" style="padding:22px;text-align:center;color:var(--text-secondary)"><span class="spinner"></span> Loading sector data…</div>';
        const tick = async () => {
            if (!document.body.contains(main)) return clearInterval(this._timer);
            if (document.hidden && this.st.data) return;
            try { this.st.data = await this.load(); this.st.err = null; } catch (e) { this.st.err = e.message; }
            this.paint();
            const d = this.st.data;
            clearTimeout(this._soon);
            if (d && ((d.live_busy && !d.live) || (d.race_busy && !d.race))) this._soon = setTimeout(tick, 8000);   // first build: check back soon
        };
        clearInterval(this._timer);
        this._timer = setInterval(() => { const d = this.st.data; if (!d || d.market_open) tick(); }, 60000);
        tick();
    },

    paint() {
        const d = this.st.data;
        if (!d) { this.main.innerHTML = '<div class="card" style="padding:18px;color:var(--text-secondary)">Sector data not available: ' + this.e(this.st.err || '') + '</div>'; this.top.innerHTML = ''; return; }
        this.top.innerHTML = this.breadth(d);
        let h = '<div style="margin:26px 0 10px;display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:8px">'
            + '<div><h3 style="font-size:19px;font-weight:800;margin:0">🧭 Sector Pulse</h3>'
            + '<div style="font-size:12.5px;color:var(--text-secondary);margin-top:3px">Every Nifty 500 stock grouped into its NSE sector. Tap a sector to see its stocks.</div></div>'
            + '<div style="font-size:11.5px;color:var(--text-secondary)">' + (d.live ? (d.market_open ? '🟢 Live · ' : '🕒 ') + 'prices as of ' + this.e(d.live.at) + (d.market_open ? ' · updates every 2 min' : ' (' + this.e(d.live.day) + ')') : '') + '</div></div>';
        h += this.table(d);
        h += '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:14px;margin-top:14px">' + this.race(d) + this.rotation(d) + '</div>';
        h += this.spikes(d);
        h += '<div style="font-size:10.5px;color:var(--text-secondary);font-style:italic;margin-top:10px">Live prices: Angel One. Sector = NSE’s industry classification for the Nifty 500. Sector moves are the average stock (equal weight), so they can differ from the sector index. '
            + 'Money flow = value traded today vs the 20-day daily average (below 1× early in the day is normal). 1W/1M/3M = median stock return to the last close. Information only — not investment advice.</div>';
        this.main.innerHTML = h;
        this.main.querySelectorAll('[data-sort]').forEach(th => th.addEventListener('click', () => {
            const k = th.dataset.sort; if (this.st.sort === k) this.st.dir = -this.st.dir; else { this.st.sort = k; this.st.dir = k === 'label' ? 1 : -1; } this.paint();
        }));
        this.main.querySelectorAll('[data-sec]').forEach(tr => tr.addEventListener('click', () => {
            this.st.open = this.st.open === tr.dataset.sec ? null : tr.dataset.sec; this.paint();
        }));
        this.main.querySelectorAll('[data-hl]').forEach(x => x.addEventListener('click', () => {
            this.st.hl = this.st.hl === x.dataset.hl ? null : x.dataset.hl; this.paint();
        }));
    },

    // ── top: market breadth strip ──
    breadth(d) {
        const L = d.live;
        if (!L) {
            const msg = d.live_err ? 'Live breadth not available: ' + this.e(d.live_err) : (d.live_busy ? '<span class="spinner"></span> Getting live prices for all Nifty 500 stocks (first load takes about 15 seconds)…' : '');
            return msg ? '<div class="card" style="padding:12px 16px;margin-bottom:16px;font-size:13px;color:var(--text-secondary)">' + msg + '</div>' : '';
        }
        const b = L.breadth, tot = Math.max(1, b.adv + b.dec + b.unch);
        const upShare = b.adv / tot;
        const mood = upShare >= 0.65 ? ['🟢 Broad buying', 'var(--green)'] : upShare <= 0.35 ? ['🔴 Broad selling', 'var(--red)'] : upShare >= 0.5 ? ['🟡 Mildly positive, mixed', '#a16207'] : ['🟡 Mildly negative, mixed', '#a16207'];
        const chip = (lab, val, c, tip) => '<div title="' + this.e(tip || '') + '" style="padding:6px 10px;border-radius:9px;background:var(--bg-secondary,rgba(0,0,0,.03));border:1px solid var(--border-color);font-size:11.5px;color:var(--text-secondary);white-space:nowrap">' + lab + ' <b style="font-size:13.5px;color:' + (c || 'var(--text-primary)') + '">' + val + '</b></div>';
        return '<div class="card" style="padding:14px 16px;margin-bottom:16px">'
            + '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px">'
            + '<div style="font-weight:800;font-size:14px">Market breadth · Nifty 500 <span style="font-weight:700;color:' + mood[1] + ';margin-left:6px">' + mood[0] + '</span></div>'
            + '<div style="font-size:11.5px;color:var(--text-secondary)">' + (L.open ? '🟢 Live · ' : '🕒 Last session · ') + this.e(L.at) + '</div></div>'
            + '<div style="display:flex;height:12px;border-radius:6px;overflow:hidden;background:var(--border-color)">'
            + '<div style="width:' + (b.adv / tot * 100) + '%;background:#16a34a"></div><div style="width:' + (b.unch / tot * 100) + '%;background:#94a3b8"></div><div style="width:' + (b.dec / tot * 100) + '%;background:#dc2626"></div></div>'
            + '<div style="display:flex;justify-content:space-between;font-size:12px;margin-top:4px"><span style="color:var(--green);font-weight:700">▲ ' + b.adv + ' up</span><span style="color:var(--text-secondary)">' + b.unch + ' flat</span><span style="color:var(--red);font-weight:700">' + b.dec + ' down ▼</span></div>'
            + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">'
            + chip('Average stock', this.pct(b.avg), this.col(b.avg))
            + chip('Up 3%+', b.up3, 'var(--green)') + chip('Down 3%+', b.down3, 'var(--red)')
            + chip('New 52-wk highs', b.highs, b.highs ? 'var(--green)' : null) + chip('New 52-wk lows', b.lows, b.lows ? 'var(--red)' : null)
            + chip('Value traded', '₹' + this.num(b.turnover_cr) + ' Cr') + (b.flow_x ? chip('vs normal day', b.flow_x.toFixed(2) + '×', null, 'Value traded so far vs the 20-day daily average') : '')
            + '</div></div>';
    },

    // ── sector table ──
    rows(d) {
        const live = {}, daily = {};
        ((d.live || {}).sectors || []).forEach(s => live[s.industry] = s);
        ((d.daily || {}).sectors || []).forEach(s => daily[s.industry] = s);
        const keys = Array.from(new Set(Object.keys(live).concat(Object.keys(daily))));
        return keys.map(k => Object.assign({ industry: k, label: (live[k] || daily[k]).label }, daily[k] ? { r1w: daily[k].r1w, r1m: daily[k].r1m, r3m: daily[k].r3m, above50: daily[k].above50, above200: daily[k].above200, quadrant: daily[k].quadrant } : {},
            live[k] ? { avg: live[k].avg, adv: live[k].adv, dec: live[k].dec, unch: live[k].unch, flow_x: live[k].flow_x, highs: live[k].highs, lows: live[k].lows, turnover_cr: live[k].turnover_cr, top: live[k].top, bottom: live[k].bottom, list: live[k].list, stocks: live[k].stocks } : { stocks: daily[k].stocks }));
    },

    table(d) {
        const rows = this.rows(d);
        if (!rows.length) return '<div class="card" style="padding:16px;color:var(--text-secondary);font-size:13px">' + (d.live_err || d.daily_err || 'Sector data is being prepared — check back in a minute.') + '</div>';
        const k = this.st.sort, dir = this.st.dir;
        rows.sort((a, b) => {
            const va = k === 'ad' ? (a.adv || 0) / Math.max(1, (a.adv || 0) + (a.dec || 0)) : a[k], vb = k === 'ad' ? (b.adv || 0) / Math.max(1, (b.adv || 0) + (b.dec || 0)) : b[k];
            if (va === undefined || va === null) return 1; if (vb === undefined || vb === null) return -1;
            return (typeof va === 'string' ? va.localeCompare(vb) : va - vb) * dir;
        });
        const th = 'padding:9px 8px;font-size:11px;color:var(--text-secondary);font-weight:700;text-align:right;white-space:nowrap;border-bottom:1px solid var(--border-color);cursor:pointer;user-select:none';
        const td = 'padding:9px 8px;font-size:13px;text-align:right;white-space:nowrap;border-bottom:1px solid var(--border-color)';
        const arrow = key => this.st.sort === key ? (this.st.dir < 0 ? ' ▾' : ' ▴') : '';
        const H = (key, lab, tip, left) => '<th data-sort="' + key + '" title="' + this.e(tip || '') + '" style="' + th + (left ? ';text-align:left;position:sticky;left:0;background:var(--bg-card,#fff);z-index:1' : '') + '">' + lab + arrow(key) + '</th>';
        const heat = v => { if (v === null || v === undefined) return 'transparent'; const a = Math.min(1, Math.abs(v) / 2.5) * 0.28; return v >= 0 ? 'rgba(22,163,74,' + a + ')' : 'rgba(220,38,38,' + a + ')'; };
        let h = '<div class="card" style="padding:0;overflow:hidden"><div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse"><thead><tr>'
            + H('label', 'Sector', '', true) + H('avg', 'Today', 'Average stock move today') + H('ad', 'Up / Down', 'Stocks up vs down today')
            + H('flow_x', 'Money flow', 'Value traded today vs the 20-day daily average') + H('highs', '52w H / L', 'Stocks making new 52-week highs / lows today')
            + H('r1w', '1W') + H('r1m', '1M') + H('r3m', '3M') + H('above50', '> 50 DMA', 'Share of stocks above their 50-day average') + H('quadrant', 'Trend vs Nifty', 'From the rotation map below') + '</tr></thead><tbody>';
        rows.forEach(r => {
            const open = this.st.open === r.industry;
            const t = (r.adv || 0) + (r.dec || 0) + (r.unch || 0);
            const ad = t ? '<div style="display:inline-flex;align-items:center;gap:6px"><span style="color:var(--green);font-weight:700;font-size:12px">' + r.adv + '</span><span style="display:inline-flex;width:64px;height:7px;border-radius:4px;overflow:hidden;background:var(--border-color)"><span style="width:' + (r.adv / t * 100) + '%;background:#16a34a"></span><span style="width:' + (r.unch / t * 100) + '%;background:#94a3b8"></span><span style="width:' + (r.dec / t * 100) + '%;background:#dc2626"></span></span><span style="color:var(--red);font-weight:700;font-size:12px">' + r.dec + '</span></div>' : '—';
            const fx = r.flow_x === undefined || r.flow_x === null ? '—' : '<span style="font-weight:' + (r.flow_x >= 1.5 ? 800 : 600) + ';color:' + (r.flow_x >= 1.5 ? '#7c3aed' : 'var(--text-primary)') + '">' + r.flow_x.toFixed(2) + '×</span>' + (r.flow_x >= 1.5 ? ' 🔥' : '');
            const q = r.quadrant ? '<span style="font-size:11.5px;font-weight:700;color:' + this.QC[r.quadrant] + ';background:' + this.QC[r.quadrant] + '14;padding:3px 8px;border-radius:10px" title="' + this.QT[r.quadrant] + '">' + r.quadrant + '</span>' : '—';
            h += '<tr data-sec="' + this.e(r.industry) + '" style="cursor:pointer' + (open ? ';background:var(--bg-secondary,rgba(0,0,0,.03))' : '') + '">'
                + '<td style="' + td + ';text-align:left;font-weight:700;position:sticky;left:0;background:var(--bg-card,#fff);z-index:1">' + (open ? '▾ ' : '▸ ') + this.e(r.label) + ' <span style="font-weight:500;font-size:11px;color:var(--text-secondary)">' + (r.stocks || '') + '</span></td>'
                + '<td style="' + td + ';font-weight:800;color:' + this.col(r.avg) + ';background:' + heat(r.avg) + '">' + this.pct(r.avg) + '</td>'
                + '<td style="' + td + '">' + ad + '</td><td style="' + td + '">' + fx + '</td>'
                + '<td style="' + td + '"><span style="color:var(--green)">' + (r.highs === undefined ? '—' : r.highs) + '</span> / <span style="color:var(--red)">' + (r.lows === undefined ? '—' : r.lows) + '</span></td>'
                + ['r1w', 'r1m', 'r3m'].map(x => '<td style="' + td + ';color:' + this.col(r[x]) + '">' + this.pct(r[x], 1) + '</td>').join('')
                + '<td style="' + td + '">' + (r.above50 === undefined || r.above50 === null ? '—' : r.above50 + '%') + '</td><td style="' + td + '">' + q + '</td></tr>';
            if (open) h += '<tr><td colspan="10" style="padding:0;border-bottom:1px solid var(--border-color)">' + this.drill(r) + '</td></tr>';
        });
        return h + '</tbody></table></div></div>';
    },

    drill(r) {
        if (!r.list) return '<div style="padding:12px 16px;font-size:12.5px;color:var(--text-secondary)">Live stock prices aren’t available right now.</div>';
        const th = 'padding:7px 8px;font-size:10.5px;color:var(--text-secondary);font-weight:700;text-align:right;white-space:nowrap;border-bottom:1px solid var(--border-color)';
        const td = 'padding:7px 8px;font-size:12.5px;text-align:right;white-space:nowrap;border-bottom:1px solid var(--border-color)';
        let h = '<div style="padding:10px 14px 14px;background:var(--bg-secondary,rgba(0,0,0,.03))">'
            + '<div style="font-size:12px;color:var(--text-secondary);margin-bottom:6px">' + this.e(r.label) + ': ' + r.list.length + ' stocks · value traded ₹' + this.num(r.turnover_cr) + ' Cr' + (r.above200 !== undefined && r.above200 !== null ? ' · ' + r.above200 + '% above their 200-day average' : '') + '</div>'
            + '<div style="max-height:420px;overflow:auto"><table style="width:100%;border-collapse:collapse"><thead><tr>'
            + ['Stock', 'Price', 'Today', 'Volume vs avg', 'From 52w high', '1M', 'Traded (₹ Cr)'].map((x, i) => '<th style="' + th + (i ? '' : ';text-align:left') + '">' + x + '</th>').join('') + '</tr></thead><tbody>';
        r.list.forEach(s => {
            h += '<tr><td style="' + td + ';text-align:left"><b>' + this.e(s.sym) + '</b>' + this.links(s.sym)
                + (s.new_high ? ' <span title="New 52-week high today" style="font-size:10px;color:#16a34a;font-weight:800">52W HIGH</span>' : '') + (s.new_low ? ' <span title="New 52-week low today" style="font-size:10px;color:#dc2626;font-weight:800">52W LOW</span>' : '')
                + '<div style="font-size:10.5px;color:var(--text-secondary);max-width:180px;overflow:hidden;text-overflow:ellipsis">' + this.e(s.name) + '</div></td>'
                + '<td style="' + td + '">' + this.px(s.ltp) + '</td><td style="' + td + ';font-weight:800;color:' + this.col(s.pct) + '">' + this.pct(s.pct) + '</td>'
                + '<td style="' + td + (s.vol_x >= 2 ? ';font-weight:800;color:#7c3aed' : '') + '">' + (s.vol_x === null || s.vol_x === undefined ? '—' : s.vol_x.toFixed(1) + '×') + '</td>'
                + '<td style="' + td + ';color:var(--text-secondary)">' + (s.off_high === null || s.off_high === undefined ? '—' : this.pct(s.off_high, 1)) + '</td>'
                + '<td style="' + td + ';color:' + this.col(s.r1m) + '">' + this.pct(s.r1m, 1) + '</td><td style="' + td + '">' + (s.turnover_cr === null || s.turnover_cr === undefined ? '—' : Number(s.turnover_cr).toLocaleString('en-IN', { maximumFractionDigits: 1 })) + '</td></tr>';
        });
        return h + '</tbody></table></div></div>';
    },

    // ── intraday race of sectoral indices ──
    race(d) {
        const R = d.race;
        const card = inner => '<div class="card" style="padding:14px 16px;margin:0">' + '<div style="font-weight:800;font-size:14px">🏁 Sector race ' + (R && d.live && R.day !== d.live.day ? '(' + this.e(R.day) + ')' : 'today') + '</div>'
            + '<div style="font-size:11.5px;color:var(--text-secondary);margin:2px 0 8px">NSE sector indices, % from yesterday’s close, every 5 min. Tap a name to highlight it.</div>' + inner + '</div>';
        if (!R || !R.series || !R.series.length) return card('<div style="padding:20px;text-align:center;color:var(--text-secondary);font-size:13px">' + (d.race_busy ? '<span class="spinner"></span> Loading…' : this.e(d.race_err || 'Not available yet.')) + '</div>');
        const S = R.series, W = 560, H = 250, P = { l: 34, r: 8, t: 8, b: 20 };
        const all = S.flatMap(s => s.pct), lo = Math.min(0, ...all), hi = Math.max(0, ...all), pad = Math.max(0.1, (hi - lo) * 0.08);
        const y0 = lo - pad, y1 = hi + pad;
        const T = Array.from(new Set(S.flatMap(s => s.t))).sort();
        const xi = {}; T.forEach((t, i) => xi[t] = i);
        const fullDay = 75;                                     // 9:15 → 15:30 in 5-min bars
        const X = i => P.l + i * (W - P.l - P.r) / Math.max(fullDay - 1, T.length - 1), Y = v => P.t + (y1 - v) * (H - P.t - P.b) / (y1 - y0);
        const ranked = S.filter(s => s.label !== 'Nifty 50');
        const topSet = new Set(ranked.slice(0, 3).map(s => s.label)), botSet = new Set(ranked.slice(-3).map(s => s.label));
        const colorOf = s => s.label === 'Nifty 50' ? 'var(--text-primary)' : topSet.has(s.label) ? ['#15803d', '#22c55e', '#86efac'][ranked.indexOf(s)] : botSet.has(s.label) ? ['#b91c1c', '#ef4444', '#fca5a5'][ranked.length - 1 - ranked.indexOf(s)] : '#cbd5e1';
        let g = '';
        const step = (y1 - y0) > 3 ? 1 : (y1 - y0) > 1.2 ? 0.5 : 0.25;
        for (let v = Math.ceil(y0 / step) * step; v <= y1; v += step) g += '<line x1="' + P.l + '" x2="' + (W - P.r) + '" y1="' + Y(v).toFixed(1) + '" y2="' + Y(v).toFixed(1) + '" stroke="' + (Math.abs(v) < 1e-9 ? '#94a3b8' : 'rgba(148,163,184,.25)') + '"' + (Math.abs(v) < 1e-9 ? ' stroke-dasharray="4 3"' : '') + '/><text x="' + (P.l - 4) + '" y="' + (Y(v) + 3.5).toFixed(1) + '" font-size="10" text-anchor="end" fill="#94a3b8">' + (v > 0 ? '+' : '') + v.toFixed(step < 0.5 ? 2 : 1) + '%</text>';
        [['09:15', '9:15'], ['11:00', '11'], ['13:00', '1 PM'], ['15:00', '3 PM']].forEach(([t, lab]) => { const [a, b] = t.split(':').map(Number); const i = ((a * 60 + b) - 555) / 5; g += '<text x="' + X(i).toFixed(1) + '" y="' + (H - 5) + '" font-size="10" text-anchor="middle" fill="#94a3b8">' + lab + '</text>'; });
        const order = S.slice().sort((a, b) => (a.label === this.st.hl) - (b.label === this.st.hl) || (colorOf(a) === '#cbd5e1' ? -1 : 0) - (colorOf(b) === '#cbd5e1' ? -1 : 0));
        order.forEach(s => {
            const hl = this.st.hl === s.label, dim = this.st.hl && !hl;
            const dpath = s.t.map((t, j) => (j ? 'L' : 'M') + X(((+t.slice(0, 2)) * 60 + (+t.slice(3)) - 555) / 5).toFixed(1) + ' ' + Y(s.pct[j]).toFixed(1)).join(' ');
            g += '<path d="' + dpath + '" fill="none" stroke="' + (hl ? '#7c3aed' : colorOf(s)) + '" stroke-width="' + (hl ? 3 : s.label === 'Nifty 50' ? 2 : 1.6) + '"' + (s.label === 'Nifty 50' && !hl ? ' stroke-dasharray="5 3"' : '') + ' opacity="' + (dim ? 0.25 : 1) + '"/>';
        });
        const svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;height:auto;display:block">' + g + '</svg>';
        const legend = '<div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:8px">' + S.map(s => '<span data-hl="' + this.e(s.label) + '" style="cursor:pointer;font-size:11.5px;padding:3px 8px;border-radius:10px;border:1px solid ' + (this.st.hl === s.label ? '#7c3aed' : 'var(--border-color)') + ';white-space:nowrap"><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:' + colorOf(s) + ';margin-right:4px"></span>' + this.e(s.label) + ' <b style="color:' + this.col(s.now) + '">' + this.pct(s.now) + '</b></span>').join('') + '</div>';
        return card(svg + legend);
    },

    // ── rotation map ──
    rotation(d) {
        const rows = ((d.daily || {}).sectors || []).filter(s => s.rs_x !== null && s.rs_x !== undefined);
        const card = inner => '<div class="card" style="padding:14px 16px;margin:0"><div style="font-weight:800;font-size:14px">🔄 Sector rotation vs Nifty</div>'
            + '<div style="font-size:11.5px;color:var(--text-secondary);margin:2px 0 8px">Right = stronger than Nifty (vs its 50-day norm). Up = that strength is rising. Tails show the last 4 weeks. Money usually moves Improving → Leading → Weakening → Lagging.</div>' + inner + '</div>';
        if (!rows.length) return card('<div style="padding:20px;text-align:center;color:var(--text-secondary);font-size:13px">' + this.e(d.daily_err || 'Needs the daily price history, which is still loading.') + '</div>');
        const W = 560, H = 300, P = 18;
        const xs = rows.flatMap(r => r.trail.map(p => p[0])), ys = rows.flatMap(r => r.trail.map(p => p[1]));
        const mx = Math.max(1, ...xs.map(Math.abs)) * 1.12, my = Math.max(0.5, ...ys.map(Math.abs)) * 1.12;
        const X = v => W / 2 + v / mx * (W / 2 - P), Y = v => H / 2 - v / my * (H / 2 - P);
        let g = '<rect x="' + W / 2 + '" y="0" width="' + W / 2 + '" height="' + H / 2 + '" fill="#16a34a" opacity=".06"/><rect x="' + W / 2 + '" y="' + H / 2 + '" width="' + W / 2 + '" height="' + H / 2 + '" fill="#d97706" opacity=".06"/>'
            + '<rect x="0" y="' + H / 2 + '" width="' + W / 2 + '" height="' + H / 2 + '" fill="#dc2626" opacity=".06"/><rect x="0" y="0" width="' + W / 2 + '" height="' + H / 2 + '" fill="#2563eb" opacity=".06"/>'
            + '<line x1="' + W / 2 + '" x2="' + W / 2 + '" y1="0" y2="' + H + '" stroke="#94a3b8" stroke-dasharray="4 3"/><line x1="0" x2="' + W + '" y1="' + H / 2 + '" y2="' + H / 2 + '" stroke="#94a3b8" stroke-dasharray="4 3"/>'
            + [['Leading', W - 8, 16, 'end'], ['Weakening', W - 8, H - 8, 'end'], ['Lagging', 8, H - 8, 'start'], ['Improving', 8, 16, 'start']].map(([q, x, y, a]) => '<text x="' + x + '" y="' + y + '" font-size="12" font-weight="800" text-anchor="' + a + '" fill="' + this.QC[q] + '" opacity=".75">' + q + '</text>').join('');
        rows.forEach(r => {
            const c = this.QC[r.quadrant] || '#64748b', dim = this.st.hl && this.st.hl !== r.label;
            const pts = r.trail.map(p => X(p[0]).toFixed(1) + ',' + Y(p[1]).toFixed(1));
            g += '<g opacity="' + (dim ? 0.2 : 1) + '"><polyline points="' + pts.join(' ') + '" fill="none" stroke="' + c + '" stroke-width="1.4" opacity=".55"/>'
                + r.trail.slice(0, -1).map(p => '<circle cx="' + X(p[0]).toFixed(1) + '" cy="' + Y(p[1]).toFixed(1) + '" r="1.8" fill="' + c + '" opacity=".5"/>').join('')
                + '<circle cx="' + X(r.rs_x).toFixed(1) + '" cy="' + Y(r.rs_y).toFixed(1) + '" r="5" fill="' + c + '" stroke="#fff" stroke-width="1.5"/>'
                + '<text x="' + (X(r.rs_x) + (r.rs_x > mx * 0.6 ? -8 : 8)).toFixed(1) + '" y="' + (Y(r.rs_y) + 4).toFixed(1) + '" font-size="10.5" font-weight="700" text-anchor="' + (r.rs_x > mx * 0.6 ? 'end' : 'start') + '" fill="var(--text-primary)">' + this.e(r.label) + '</text></g>';
        });
        const svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;height:auto;display:block;border-radius:8px">' + g + '</svg>';
        const by = q => rows.filter(r => r.quadrant === q).map(r => r.label);
        const list = '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:6px;margin-top:8px">' + ['Leading', 'Improving', 'Weakening', 'Lagging'].map(q => '<div style="font-size:11.5px"><b style="color:' + this.QC[q] + '">' + q + '</b> <span style="color:var(--text-secondary)">— ' + this.QT[q].toLowerCase() + '</span><div>' + (by(q).map(l => '<span data-hl="' + this.e(l) + '" style="cursor:pointer;text-decoration:' + (this.st.hl === l ? 'underline' : 'none') + '">' + this.e(l) + '</span>').join(', ') || '—') + '</div></div>').join('') + '</div>';
        return card(svg + list);
    },

    // ── unusual volume ──
    spikes(d) {
        const xs = (d.live || {}).volume_spikes || [];
        if (!xs.length) return '';
        return '<div class="card" style="padding:14px 16px;margin-top:14px"><div style="font-weight:800;font-size:14px">⚡ Unusual volume right now</div>'
            + '<div style="font-size:11.5px;color:var(--text-secondary);margin:2px 0 10px">Nifty 500 stocks trading the most vs their normal day (volume so far ÷ 20-day average), at least ₹5 Cr traded.</div>'
            + '<div style="display:flex;flex-wrap:wrap;gap:8px">' + xs.map(s => '<div style="border:1px solid var(--border-color);border-radius:10px;padding:7px 10px;font-size:12px;background:var(--bg-secondary,rgba(0,0,0,.03))">'
                + '<b>' + this.e(s.sym) + '</b> <b style="color:' + this.col(s.pct) + '">' + this.pct(s.pct) + '</b>' + this.links(s.sym) + '<div style="font-size:11px;color:var(--text-secondary)"><b style="color:#7c3aed">' + (s.vol_x || 0).toFixed(1) + '× volume</b> · ' + this.e(s.label) + '</div></div>').join('') + '</div></div>';
    },
};
