// Options Strategy Radar (Scanners section, admins for now).
// Reads the live option chain on the server, shows the market read and ranks strategies with real
// strikes, prices, risk, probability and margin. "Try in Paper Trading" loads the legs into the F&O basket.
const Radar = {
    sym: 'NIFTY', expiry: null, tab: 'analyse', data: null, symbols: null, timer: null, screenTimer: null, showAvoid: false,

    e(t) { return String(t === null || t === undefined ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); },
    n(v, d) { return (v === null || v === undefined || isNaN(v)) ? '—' : Number(v).toLocaleString('en-IN', { maximumFractionDigits: d === undefined ? 2 : d }); },
    rs(v) { return (v === null || v === undefined) ? '—' : (v < 0 ? '−₹' : '₹') + this.n(Math.abs(v), 0); },
    dS(iso) { if (!iso) return ''; const M = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'], p = iso.split('-'); return (+p[2]) + ' ' + M[+p[1] - 1]; },
    async get(path) {
        const h = (typeof api !== 'undefined' && api._authH) ? api._authH() : {};
        const r = await fetch(API_BASE_URL + path, { headers: h, cache: 'no-store' });
        let d; try { d = await r.json(); } catch (e) { throw new Error('Server error (' + r.status + ')'); }
        if (!r.ok) throw new Error(d.error || d.message || 'Request failed');
        return d;
    },
    alive() { return !!document.getElementById('rd-root'); },
    VIEW: { bullish: ['📈', 'var(--green)', 'rgba(22,163,74,0.10)'], bearish: ['📉', 'var(--red)', 'rgba(220,38,38,0.08)'],
            neutral: ['↔️', '#a16207', 'rgba(161,98,7,0.10)'], volatile: ['⚡', 'var(--text-accent)', 'rgba(79,70,229,0.10)'] },
    FIT: { recommended: ['RECOMMENDED', 'var(--green)', 'rgba(22,163,74,0.12)'], viable: ['VIABLE', 'var(--text-accent)', 'rgba(79,70,229,0.10)'],
           caution: ['CAUTION', '#b45309', 'rgba(217,119,6,0.12)'], avoid: ['AVOID', 'var(--red)', 'rgba(220,38,38,0.08)'] },
    REG: { rich: ['Options expensive', '#b45309'], cheap: ['Options cheap', 'var(--green)'], fair: ['Fairly priced', 'var(--text-secondary)'] },

    render(container) {
        clearInterval(this.timer); clearInterval(this.screenTimer);
        container.innerHTML = `
            <div id="rd-root">
                <div style="margin-bottom:12px">
                    <h2 style="margin:0 0 4px">🎯 Options Strategy Radar</h2>
                    <div style="color:var(--text-secondary);font-size:13.5px;line-height:1.55;max-width:900px">Reads the live option chain, works out today's market view, and ranks 12 option strategies with <b>real strikes, prices, risk, probability of profit and margin</b>. Try any of them in Paper Trading with one tap.</div>
                </div>
                <div id="rd-tabs" style="display:flex;gap:6px;margin-bottom:12px"></div>
                <div id="rd-body"></div>
                <div style="font-size:11.5px;color:var(--text-secondary);margin-top:14px;line-height:1.6">Live prices, bid/ask and open interest from Angel One; implied volatility worked out per strike (Black-76 on the implied forward); realised volatility from the last 20 daily closes. Probability of profit assumes prices at expiry follow the at-the-money implied volatility — a model, not a promise. Buy legs are priced at the ask, sell legs at the bid. Educational tool — not investment advice; options can lose money fast.</div>
            </div>`;
        this.paintTabs();
        this.tab === 'screener' ? this.showScreener() : this.showAnalyse();
    },
    paintTabs() {
        const b = (k, lab) => '<button class="rd-tab" data-k="' + k + '" style="padding:7px 16px;border-radius:18px;font-weight:700;font-size:13px;cursor:pointer;border:1px solid ' + (this.tab === k ? 'var(--text-accent);background:var(--text-accent);color:#fff' : 'var(--border-color);background:var(--bg-card);color:var(--text-secondary)') + '">' + lab + '</button>';
        const el = document.getElementById('rd-tabs');
        el.innerHTML = b('analyse', '🔍 Analyse a symbol') + b('screener', '📊 F&O Screener');
        el.querySelectorAll('.rd-tab').forEach(x => x.addEventListener('click', () => { this.tab = x.dataset.k; this.paintTabs(); clearInterval(this.timer); clearInterval(this.screenTimer); this.tab === 'screener' ? this.showScreener() : this.showAnalyse(); }));
    },

    // ── analyse ──
    async showAnalyse() {
        const body = document.getElementById('rd-body');
        body.innerHTML = '<div class="card" style="padding:12px 14px;margin-bottom:12px;display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end">'
            + '<label style="font-size:12px;color:var(--text-secondary);display:grid;gap:4px">Symbol<select id="rd-sym" style="padding:7px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);min-width:170px"><option>' + this.e(this.sym) + '</option></select></label>'
            + '<label style="font-size:12px;color:var(--text-secondary);display:grid;gap:4px">Expiry<select id="rd-exp" style="padding:7px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);min-width:130px"><option value="">Nearest</option></select></label>'
            + '<button class="btn" id="rd-go" style="padding:8px 16px;font-size:12.5px">🔄 Analyse</button>'
            + '<span id="rd-upd" style="font-size:11.5px;color:var(--text-secondary);margin-left:auto"></span></div><div id="rd-out"></div>';
        document.getElementById('rd-go').addEventListener('click', () => this.load(true));
        document.getElementById('rd-sym').addEventListener('change', e => { this.sym = e.target.value; this.expiry = null; this.load(); });
        document.getElementById('rd-exp').addEventListener('change', e => { this.expiry = e.target.value || null; this.load(); });
        this.loadSymbols();
        this.load();
        this.timer = setInterval(() => { if (!this.alive() || this.tab !== 'analyse') return clearInterval(this.timer); if (!document.hidden) this.load(false, true); }, 90 * 1000);
    },
    async loadSymbols() {
        try {
            if (!this.symbols) this.symbols = (await this.get('/radar/symbols')).symbols || [];
            const s = document.getElementById('rd-sym'); if (!s) return;
            const idx = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY'];
            s.innerHTML = '<optgroup label="Indices">' + idx.filter(x => this.symbols.includes(x)).map(x => '<option' + (x === this.sym ? ' selected' : '') + '>' + x + '</option>').join('') + '</optgroup>'
                + '<optgroup label="Stocks">' + this.symbols.filter(x => !idx.includes(x)).map(x => '<option' + (x === this.sym ? ' selected' : '') + '>' + this.e(x) + '</option>').join('') + '</optgroup>';
        } catch (e) { /* keep the single option */ }
    },
    async load(force, quiet) {
        const out = document.getElementById('rd-out'); if (!out) return;
        if (!quiet) out.innerHTML = '<div class="card" style="padding:30px;text-align:center;color:var(--text-secondary)"><span class="spinner"></span> Reading the ' + this.e(this.sym) + ' option chain…</div>';
        try {
            const d = await this.get('/radar/analyze?symbol=' + encodeURIComponent(this.sym) + (this.expiry ? '&expiry=' + this.expiry : '') + (force ? '&force=1' : ''));
            if (!this.alive() || d.symbol !== this.sym) return;
            this.data = d; this.paint();
        } catch (e) {
            if (!quiet && document.getElementById('rd-out')) out.innerHTML = '<div class="card" style="padding:18px;color:var(--red)">' + this.e(e.message) + '</div>';
        }
    },
    paint() {
        const d = this.data, out = document.getElementById('rd-out'); if (!out) return;
        const exp = document.getElementById('rd-exp');
        if (exp) exp.innerHTML = d.expiries.map(x => '<option value="' + x + '"' + (x === d.expiry ? ' selected' : '') + '>' + this.dS(x) + (x === d.monthly ? ' (monthly)' : '') + '</option>').join('');
        const upd = document.getElementById('rd-upd'); if (upd) upd.textContent = 'Updated ' + d.updated + ' · refreshes every 90 s';
        out.innerHTML = this.readHtml(d) + this.strategiesHtml(d) + this.chainHtml(d);
        out.querySelectorAll('.rd-paper').forEach(b => b.addEventListener('click', () => this.toPaper(b.dataset.k)));
        out.querySelectorAll('.rd-oir').forEach(b => b.addEventListener('click', () => { this.oiRange = +b.dataset.k; this.paint(); }));
        out.querySelectorAll('.rd-oiv').forEach(b => b.addEventListener('click', () => { this.oiView = b.dataset.k; this.paint(); }));
        this.drawOi();
        const av = document.getElementById('rd-av'); if (av) av.addEventListener('toggle', () => { this.showAvoid = av.open; });
    },
    readHtml(d) {
        const v = this.VIEW[d.view] || this.VIEW.neutral, reg = this.REG[d.regime] || this.REG.fair;
        const tile = (lab, val, sub, col) => '<div style="padding:9px 11px;border-radius:10px;background:rgba(15,23,42,0.035)"><div style="font-size:10.5px;color:var(--text-secondary);font-weight:700;letter-spacing:.03em">' + lab + '</div><div style="font-size:15.5px;font-weight:800;' + (col ? 'color:' + col : '') + '">' + val + '</div>' + (sub ? '<div style="font-size:11px;color:var(--text-secondary)">' + sub + '</div>' : '') + '</div>';
        const ivr = d.iv_rank ? (d.iv_rank.rank !== undefined ? 'IV rank ' + d.iv_rank.rank + ' (1y range ' + d.iv_rank.low + '–' + d.iv_rank.high + '%)' : 'IV rank: collecting history (' + d.iv_rank.days + '/' + d.iv_rank.need + ' days)') : '';
        const icon = { '+': ['▲', 'var(--green)'], '-': ['▼', 'var(--red)'], 'v': ['◆', 'var(--text-accent)'] };
        let h = '<div class="card" style="padding:16px 18px;margin-bottom:14px">'
            + '<div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap">'
            + '<div style="padding:10px 16px;border-radius:12px;background:' + v[2] + ';color:' + v[1] + '"><div style="font-size:11px;font-weight:800;letter-spacing:.05em">MARKET READ · ' + this.e(d.symbol) + '</div><div style="font-size:20px;font-weight:800">' + v[0] + ' ' + this.e(d.view_label) + '</div></div>'
            + '<div style="min-width:180px"><div style="font-size:11px;color:var(--text-secondary);font-weight:700">CONFIDENCE ' + d.confidence + '%</div><div style="height:8px;border-radius:4px;background:rgba(15,23,42,0.08);margin-top:5px;width:180px"><div style="height:8px;border-radius:4px;width:' + d.confidence + '%;background:' + v[1] + '"></div></div></div>'
            + (d.event ? '<span style="padding:4px 10px;border-radius:12px;background:rgba(217,119,6,0.12);color:#b45309;font-weight:800;font-size:12px">⚠️ Event / expiry risk</span>' : '')
            + '</div>'
            + '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px;margin-top:12px">'
            + tile('SPOT', this.n(d.spot), d.chg1d !== null ? (d.chg1d >= 0 ? '+' : '') + d.chg1d + '% today' : '', d.chg1d > 0 ? 'var(--green)' : d.chg1d < 0 ? 'var(--red)' : '')
            + tile('EXPECTED MOVE (1σ)', '±' + this.n(d.sd_move, 0), '±' + d.sd_pct + '% by ' + this.dS(d.expiry) + ' · range ' + this.n(d.range_1sd[0], 0) + '–' + this.n(d.range_1sd[1], 0))
            + tile('IMPLIED VOL (ATM)', d.atm_iv + '%', (d.hv20 ? 'realised ' + d.hv20 + '% · ' : '') + '<b style="color:' + reg[1] + '">' + reg[0] + '</b>')
            + tile('SUPPORT (put wall)', this.n(d.support, 0), 'next ' + this.n(d.support2, 0), 'var(--green)')
            + tile('RESISTANCE (call wall)', this.n(d.resistance, 0), 'next ' + this.n(d.resistance2, 0), 'var(--red)')
            + tile('PCR (near money)', d.pcr === null ? '—' : Number(d.pcr).toFixed(2), d.writing_today ? 'written today: CE ' + this.lk(d.writing_today.ce) + ' · PE ' + this.lk(d.writing_today.pe) : '')
            + tile('EXPIRY', this.dS(d.expiry), d.dte === 0 ? 'expires today' : d.dte + ' day' + (d.dte === 1 ? '' : 's') + ' left' + (d.term_iv ? ' · monthly IV ' + d.term_iv + '%' : ''))
            + tile('LOT SIZE', this.n(d.lot, 0), ivr)
            + '</div>'
            + '<div style="margin-top:12px;display:grid;gap:4px">' + d.reasons.map(r => '<div style="font-size:12.5px;display:flex;gap:8px"><span style="color:' + icon[r[0]][1] + ';font-size:10px;margin-top:3px">' + icon[r[0]][0] + '</span><span>' + this.e(r[1]) + '</span></div>').join('') + '</div></div>';
        return h;
    },
    lk(v) { if (v === null || v === undefined) return '—'; return (v >= 0 ? '+' : '−') + (Math.abs(v) / 1e5).toFixed(1) + 'L'; },
    strategiesHtml(d) {
        const main = d.strategies.filter(s => s.fit !== 'avoid'), avoid = d.strategies.filter(s => s.fit === 'avoid');
        let h = '<div class="section-title" style="margin:6px 0 10px">🧭 Strategies, best fit first <span style="font-weight:500;font-size:12px;color:var(--text-secondary)">· amounts per 1 lot (' + this.n(d.lot, 0) + ')</span></div>'
            + '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(340px,1fr));gap:12px">' + main.map(s => this.card(d, s)).join('') + '</div>';
        if (avoid.length) h += '<details id="rd-av" style="margin-top:12px"' + (this.showAvoid ? ' open' : '') + '><summary style="cursor:pointer;font-weight:700;font-size:13px;color:var(--text-secondary)">Not suited to today\'s read (' + avoid.length + ')</summary><div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(340px,1fr));gap:12px;margin-top:10px">' + avoid.map(s => this.card(d, s)).join('') + '</div></details>';
        return h;
    },
    card(d, s) {
        const f = this.FIT[s.fit];
        const stat = (lab, val, col) => '<div><div style="font-size:10.5px;color:var(--text-secondary)">' + lab + '</div><div style="font-weight:800;font-size:13.5px' + (col ? ';color:' + col : '') + '">' + val + '</div></div>';
        const legs = s.legs.map(l => '<div style="display:grid;grid-template-columns:38px 1fr auto;gap:2px 8px;font-size:12.5px;padding:3px 0;align-items:baseline"><b style="color:' + (l.action === 'BUY' ? 'var(--green)' : 'var(--red)') + '">' + l.action + '</b><span style="font-weight:700;white-space:nowrap">' + this.n(l.strike) + ' ' + l.type + ' <span style="font-weight:500">@ ' + this.n(l.price) + '</span></span><span style="font-size:10.5px;color:var(--text-secondary);white-space:nowrap">IV ' + l.iv + '% · Δ ' + (l.delta >= 0 ? '' : '−') + Math.abs(l.delta).toFixed(2) + '</span>' + (l.spread_pct !== null && l.spread_pct > 8 ? '<span></span><span style="grid-column:2 / 4;font-size:10.5px;color:#b45309;font-weight:700">bid-ask spread ' + l.spread_pct + '%</span>' : '') + '</div>').join('');
        const mp = s.unlimited_profit ? 'Unlimited' : this.rs(s.max_profit_lot), ml = s.unlimited_loss ? 'Unlimited' : this.rs(s.max_loss_lot);
        return '<div class="card" style="padding:14px 16px;margin:0;display:flex;flex-direction:column;' + (s.fit === 'recommended' ? 'border-color:rgba(22,163,74,0.45)' : '') + '">'
            + '<div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start"><div><div style="font-weight:800;font-size:15.5px">' + this.e(s.name) + '</div>'
            + '<div style="font-size:11px;color:var(--text-secondary);margin-top:2px">' + s.group[0].toUpperCase() + s.group.slice(1) + (s.at_wall ? ' · sold at the OI wall' : '') + (s.naked ? ' · <b style="color:var(--red)">unlimited risk</b>' : '') + '</div></div>'
            + '<span style="font-size:10.5px;font-weight:800;padding:3px 9px;border-radius:10px;color:' + f[1] + ';background:' + f[2] + '">' + f[0] + '</span></div>'
            + '<div style="font-size:12px;color:var(--text-secondary);margin-top:6px;line-height:1.45">' + this.e(s.fit_note) + '</div>'
            + '<div style="margin-top:8px;padding:6px 10px;border-radius:8px;background:rgba(15,23,42,0.03)">' + legs + '</div>'
            + this.payoffSvg(d, s)
            + '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:8px">'
            + stat(s.credit ? 'You receive' : 'You pay', this.rs(s.net_lot), s.credit ? 'var(--green)' : '')
            + stat('Max profit', mp, 'var(--green)') + stat('Max loss', ml, 'var(--red)')
            + stat('Breakeven', s.breakevens.map(x => this.n(x, 0)).join(' / ') || '—')
            + stat('Chance of profit', s.pop + '%', s.pop >= 60 ? 'var(--green)' : s.pop < 35 ? '#b45309' : '')
            + stat(s.credit || s.unlimited_loss ? 'Margin' : 'Capital', s.margin ? this.rs(s.margin) + (s.margin_src === 'estimate' ? '*' : '') : '—')
            + '</div>'
            + '<div style="font-size:11px;color:var(--text-secondary);margin-top:7px">' + (s.rom ? 'Return on margin ' + s.rom + '% · ' : '') + (s.reward_risk ? 'reward:risk ' + s.reward_risk + ' · ' : '') + 'Δ ' + s.greeks.delta + ' · Θ ' + this.rs(s.greeks.theta) + '/day · Vega ' + this.rs(s.greeks.vega) + ' per IV pt' + (s.margin_src === 'estimate' ? ' · *margin estimated' : '') + '</div>'
            + (s.thin.length ? '<div style="font-size:11.5px;color:#b45309;margin-top:5px">⚠️ Wide bid-ask on ' + this.e(s.thin.join(', ')) + ' — use limit orders.</div>' : '')
            + '<div style="font-size:11.5px;color:var(--text-secondary);margin-top:6px;line-height:1.45">' + this.e(s.desc) + '</div>'
            + '<button class="btn rd-paper" data-k="' + s.key + '" style="margin-top:auto;padding:7px 12px;font-size:12.5px;align-self:flex-start;margin-top:10px">📝 Try in Paper Trading</button></div>';
    },
    payoffSvg(d, s) {
        const W = 320, H = 110, pl = 4, pr = 4, pt = 8, pb = 16;
        const lo = d.forward * (1 - Math.max(0.035, d.sd_pct / 100 * 2.2)), hi = d.forward * (1 + Math.max(0.035, d.sd_pct / 100 * 2.2));
        const pay = S => s.legs.reduce((a, l) => { const i = l.type === 'CE' ? Math.max(S - l.strike, 0) : Math.max(l.strike - S, 0); return a + (l.action === 'BUY' ? i - l.price : l.price - i); }, 0) * d.lot;
        const N = 120, xs = [...Array(N + 1)].map((_, i) => lo + (hi - lo) * i / N), ys = xs.map(pay);
        let mn = Math.min(...ys, 0), mx = Math.max(...ys, 0); if (mx - mn < 1) { mx += 1; mn -= 1; }
        const X = v => pl + (v - lo) / (hi - lo) * (W - pl - pr), Y = v => pt + (mx - v) / (mx - mn) * (H - pt - pb);
        let g = '<rect x="' + X(d.range_1sd[0]).toFixed(1) + '" y="' + pt + '" width="' + (X(d.range_1sd[1]) - X(d.range_1sd[0])).toFixed(1) + '" height="' + (H - pt - pb) + '" fill="rgba(79,70,229,0.06)"/>';
        g += '<line x1="' + pl + '" x2="' + (W - pr) + '" y1="' + Y(0).toFixed(1) + '" y2="' + Y(0).toFixed(1) + '" stroke="rgba(15,23,42,0.3)"/>';
        // green above zero, red below
        const seg = (pos) => { let p = ''; xs.forEach((x, i) => { const v = ys[i], ok = pos ? v >= 0 : v <= 0; const yy = Y(pos ? Math.max(v, 0) : Math.min(v, 0)); p += (i ? 'L' : 'M') + X(x).toFixed(1) + ',' + yy.toFixed(1); }); return p + 'L' + X(hi).toFixed(1) + ',' + Y(0).toFixed(1) + 'L' + X(lo).toFixed(1) + ',' + Y(0).toFixed(1) + 'Z'; };
        g += '<path d="' + seg(true) + '" fill="rgba(22,163,74,0.18)"/><path d="' + seg(false) + '" fill="rgba(220,38,38,0.15)"/>';
        g += '<path d="' + xs.map((x, i) => (i ? 'L' : 'M') + X(x).toFixed(1) + ',' + Y(ys[i]).toFixed(1)).join('') + '" fill="none" stroke="var(--text-primary)" stroke-width="1.6"/>';
        g += '<line x1="' + X(d.spot).toFixed(1) + '" x2="' + X(d.spot).toFixed(1) + '" y1="' + pt + '" y2="' + (H - pb) + '" stroke="var(--text-accent)" stroke-dasharray="3 2"/>';
        s.breakevens.forEach(b => { if (b > lo && b < hi) g += '<circle cx="' + X(b).toFixed(1) + '" cy="' + Y(0).toFixed(1) + '" r="2.8" fill="var(--text-primary)"/>'; });
        g += '<text x="' + pl + '" y="' + (H - 3) + '" font-size="9.5" fill="var(--text-secondary)">' + this.n(lo, 0) + '</text><text x="' + (W - pr) + '" y="' + (H - 3) + '" font-size="9.5" text-anchor="end" fill="var(--text-secondary)">' + this.n(hi, 0) + '</text>'
           + '<text x="' + X(d.spot).toFixed(1) + '" y="' + (H - 3) + '" font-size="9.5" text-anchor="middle" fill="var(--text-accent)">now ' + this.n(d.spot, 0) + '</text>';
        return '<div style="margin-top:8px"><svg viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;height:auto;display:block" role="img" aria-label="Profit and loss at expiry">' + g + '</svg><div style="font-size:10.5px;color:var(--text-secondary);text-align:center">Profit / loss at expiry · shaded band = expected 1σ range</div></div>';
    },
    chainHtml(d) {
        if (!d.chain || !d.chain.length) return '';
        this.oiRange = this.oiRange || (window.innerWidth < 700 ? 10 : 25);
        this.oiView = this.oiView || 'chart';
        const chip = (k, lab, cur, cls) => '<button class="' + cls + '" data-k="' + k + '" style="padding:4px 10px;border-radius:14px;font-size:12px;cursor:pointer;border:1px solid ' + (String(cur) === String(k) ? 'var(--text-accent);color:var(--text-accent);font-weight:800' : 'var(--border-color);color:var(--text-secondary)') + ';background:var(--bg-card)">' + lab + '</button>';
        return '<div class="card" style="margin-top:14px;padding:14px 16px">'
            + '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">'
            + '<div class="section-title" style="margin:0">📊 Open interest by strike · ' + this.e(d.symbol) + ' ' + this.dS(d.expiry) + '</div>'
            + '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' + chip(10, '±10', this.oiRange, 'rd-oir') + chip(25, '±25', this.oiRange, 'rd-oir') + chip(999, 'All', this.oiRange, 'rd-oir')
            + '<span style="width:8px"></span>' + chip('chart', '📊 Chart', this.oiView, 'rd-oiv') + chip('table', '📋 Table', this.oiView, 'rd-oiv') + '</div></div>'
            + '<div id="rd-oic" style="position:relative;margin-top:10px"></div>'
            + '<div style="font-size:11px;color:var(--text-secondary);margin-top:6px;line-height:1.6">Open interest in <b>lots</b> (1 lot = ' + this.n(d.lot, 0) + '). Change in OI is versus yesterday\'s close' + (d.is_index ? '' : ' (available for index options only)') + '. PCR = put OI ÷ call OI at that strike. The biggest call OI above the price acts as resistance, the biggest put OI below it as support. Hover (or tap) a strike for details.</div></div>';
    },
    drawOi() {
        const d = this.data, el = document.getElementById('rd-oic'); if (!el || !d || !d.chain) return;
        const i0 = d.chain.findIndex(r => r.strike === d.atm), R = this.oiRange;
        const rows = d.chain.filter((r, i) => Math.abs(i - i0) <= R);
        if (this.oiView === 'table') { el.innerHTML = this.tableHtml(d, rows); return; }
        const CE = '#16a34a', PE = '#dc2626', PCR = '#7f1d1d';
        const W = Math.max(320, el.clientWidth), narrow = W < 640, n = rows.length;
        const pl = narrow ? 40 : 52, pr = narrow ? 30 : 40, H1 = narrow ? 230 : 300, H2 = narrow ? 100 : 130, gap = 34, pt = 22;
        const H = pt + H1 + gap + H2 + 24, bw = (W - pl - pr) / n, bar = Math.max(1, Math.min(14, bw * 0.38));
        const cx = i => pl + bw * (i + 0.5);
        const maxOi = Math.max(1, ...rows.flatMap(r => [r.ce.lots || 0, r.pe.lots || 0])) * 1.1;
        const y1 = v => pt + H1 - v / maxOi * H1;
        const pcrs = rows.map(r => r.pcr).filter(v => v !== null), pmax = Math.max(2, Math.min(8, Math.max(...pcrs, 0)));
        const yp = v => pt + H1 - Math.min(v, pmax) / pmax * H1;
        const hasChg = rows.some(r => r.ce.chg_lots !== null || r.pe.chg_lots !== null);
        const mc = Math.max(1, ...rows.flatMap(r => [Math.abs(r.ce.chg_lots || 0), Math.abs(r.pe.chg_lots || 0)])) * 1.1;
        const b0 = pt + H1 + gap, ymid = b0 + H2 / 2, y2 = v => ymid - v / mc * (H2 / 2);
        const K = v => Math.abs(v) >= 1e5 ? (v / 1e5).toFixed(1) + 'L' : Math.abs(v) >= 1000 ? (v / 1000).toFixed(v >= 1e4 ? 0 : 1) + 'K' : Math.round(v);
        let g = '';
        for (let k = 0; k <= 4; k++) {
            const v = maxOi * k / 4, yy = y1(v);
            g += '<line x1="' + pl + '" x2="' + (W - pr) + '" y1="' + yy.toFixed(1) + '" y2="' + yy.toFixed(1) + '" stroke="rgba(15,23,42,0.07)"/><text x="' + (pl - 5) + '" y="' + (yy + 4).toFixed(1) + '" text-anchor="end" font-size="10.5" fill="var(--text-secondary)">' + K(v) + '</text>'
               + '<text x="' + (W - pr + 5) + '" y="' + (yp(pmax * k / 4) + 4).toFixed(1) + '" font-size="10.5" fill="' + PCR + '">' + (pmax * k / 4).toFixed(1) + '</text>';
        }
        g += '<text x="' + (W - pr + 5) + '" y="' + (pt - 8) + '" font-size="10" fill="' + PCR + '" font-weight="700">PCR</text><text x="' + pl + '" y="' + (pt - 8) + '" font-size="10" fill="var(--text-secondary)" font-weight="700">OI (lots)</text>';
        // highlight walls
        const iRes = rows.findIndex(r => r.strike === d.resistance), iSup = rows.findIndex(r => r.strike === d.support);
        rows.forEach((r, i) => {
            const x = cx(i);
            if (r.ce.lots) g += '<rect x="' + (x - bar - 0.5).toFixed(1) + '" y="' + y1(r.ce.lots).toFixed(1) + '" width="' + bar.toFixed(1) + '" height="' + (pt + H1 - y1(r.ce.lots)).toFixed(1) + '" fill="' + CE + '"' + (i === iRes ? ' stroke="#064e3b" stroke-width="1.5"' : '') + '/>';
            if (r.pe.lots) g += '<rect x="' + (x + 0.5).toFixed(1) + '" y="' + y1(r.pe.lots).toFixed(1) + '" width="' + bar.toFixed(1) + '" height="' + (pt + H1 - y1(r.pe.lots)).toFixed(1) + '" fill="' + PE + '"' + (i === iSup ? ' stroke="#7f1d1d" stroke-width="1.5"' : '') + '/>';
        });
        const pp = rows.map((r, i) => r.pcr === null ? null : [cx(i), yp(r.pcr)]).filter(Boolean);
        if (pp.length > 1) g += '<path d="' + pp.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('') + '" fill="none" stroke="' + PCR + '" stroke-width="1.6"/>' + pp.map(p => '<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="1.8" fill="' + PCR + '"/>').join('');
        // change in OI pane
        g += '<text x="' + pl + '" y="' + (b0 - 8) + '" font-size="10" fill="var(--text-secondary)" font-weight="700">Change in OI today (lots)</text>';
        g += '<line x1="' + pl + '" x2="' + (W - pr) + '" y1="' + ymid + '" y2="' + ymid + '" stroke="rgba(15,23,42,0.3)"/>'
           + '<text x="' + (pl - 5) + '" y="' + (y2(mc / 1.1) + 4).toFixed(1) + '" text-anchor="end" font-size="10.5" fill="var(--text-secondary)">+' + K(mc / 1.1) + '</text>'
           + '<text x="' + (pl - 5) + '" y="' + (y2(-mc / 1.1) + 4).toFixed(1) + '" text-anchor="end" font-size="10.5" fill="var(--text-secondary)">−' + K(mc / 1.1) + '</text>';
        if (!hasChg) g += '<text x="' + ((pl + W - pr) / 2) + '" y="' + (ymid - 8) + '" text-anchor="middle" font-size="12" fill="var(--text-secondary)">' + (d.is_index ? 'No change yet today (updates once trading starts)' : 'Change in OI is shown for index options only') + '</text>';
        else rows.forEach((r, i) => {
            const x = cx(i);
            [[r.ce.chg_lots, CE, x - bar - 0.5], [r.pe.chg_lots, PE, x + 0.5]].forEach(([v, c, bx]) => {
                if (!v) return;
                const ya = y2(v), yb = ymid;
                g += '<rect x="' + bx.toFixed(1) + '" y="' + Math.min(ya, yb).toFixed(1) + '" width="' + bar.toFixed(1) + '" height="' + Math.max(1, Math.abs(ya - yb)).toFixed(1) + '" fill="' + c + '" opacity="0.75"/>';
            });
        });
        // ATM line and x labels
        const ia = rows.findIndex(r => r.strike === d.atm);
        if (ia >= 0) g += '<line x1="' + cx(ia).toFixed(1) + '" x2="' + cx(ia).toFixed(1) + '" y1="' + (pt - 4) + '" y2="' + (b0 + H2) + '" stroke="#334155" stroke-dasharray="4 3"/><text x="' + cx(ia).toFixed(1) + '" y="' + (pt - 8) + '" text-anchor="middle" font-size="10.5" font-weight="800" fill="var(--text-primary)">ATM ' + this.n(d.atm, 0) + '</text>';
        const every = Math.max(1, Math.ceil(52 / bw));
        rows.forEach((r, i) => { if ((i - Math.max(0, ia)) % every === 0) g += '<text x="' + cx(i).toFixed(1) + '" y="' + (b0 + H2 + 16) + '" text-anchor="middle" font-size="10.5" fill="var(--text-secondary)">' + this.n(r.strike, 0) + '</text>'; });
        g += '<rect id="rd-oihl" x="0" y="' + pt + '" width="' + bw.toFixed(1) + '" height="' + (b0 + H2 - pt) + '" fill="rgba(79,70,229,0.08)" style="display:none"/>';
        g += '<rect id="rd-oihit" x="' + pl + '" y="' + pt + '" width="' + (W - pl - pr) + '" height="' + (b0 + H2 - pt) + '" fill="transparent"/>';
        el.innerHTML = '<div style="display:flex;gap:14px;flex-wrap:wrap;font-size:12px;margin-bottom:4px"><span><span style="display:inline-block;width:10px;height:10px;background:' + CE + ';border-radius:2px"></span> Call OI</span><span><span style="display:inline-block;width:10px;height:10px;background:' + PE + ';border-radius:2px"></span> Put OI</span><span><span style="display:inline-block;width:16px;height:2px;background:' + PCR + ';vertical-align:middle"></span> PCR (right scale)</span><span style="color:var(--text-secondary)">outlined bars = the walls</span></div>'
            + '<svg id="rd-oisvg" viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" style="display:block;max-width:100%;touch-action:pan-y">' + g + '</svg>'
            + '<div id="rd-oitip" style="display:none;position:absolute;top:40px;pointer-events:none;background:var(--bg-card);border:1px solid var(--border-color);border-radius:10px;padding:8px 11px;font-size:12px;box-shadow:0 4px 14px rgba(15,23,42,0.14);white-space:nowrap;z-index:2"></div>';
        const svg = document.getElementById('rd-oisvg'), hit = document.getElementById('rd-oihit'), tip = document.getElementById('rd-oitip'), hl = document.getElementById('rd-oihl');
        const L = d.lot;
        const f2 = v => v === null || v === undefined ? '—' : this.n(v);
        const sg = v => v === null || v === undefined ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + this.n(Math.abs(v), 0);
        const show = (i) => {
            const r = rows[i]; hl.style.display = ''; hl.setAttribute('x', (pl + bw * i).toFixed(1));
            const row = (lab, a, b) => '<tr><td style="color:var(--text-secondary);padding:1px 10px 1px 0">' + lab + '</td><td style="text-align:right;color:' + CE + ';font-weight:700;padding:1px 8px">' + a + '</td><td style="text-align:right;color:' + PE + ';font-weight:700;padding:1px 0 1px 8px">' + b + '</td></tr>';
            const pc = (p) => p === null || p === undefined ? '' : ' <span style="font-weight:500;color:' + (p >= 0 ? 'var(--green)' : 'var(--red)') + '">(' + (p > 0 ? '+' : '') + p + '%)</span>';
            tip.innerHTML = '<div style="font-weight:800;font-size:13px;margin-bottom:4px">' + this.n(r.strike) + (r.strike === d.atm ? ' · ATM' : '') + ' <span style="font-weight:500;color:var(--text-secondary)">· PCR ' + (r.pcr === null ? '—' : r.pcr) + '</span></div>'
                + '<table style="border-collapse:collapse"><tr><td></td><td style="text-align:right;color:' + CE + ';font-size:11px;padding:0 8px">Call</td><td style="text-align:right;color:' + PE + ';font-size:11px;padding-left:8px">Put</td></tr>'
                + row('OI (lots)', this.n(r.ce.lots, 0), this.n(r.pe.lots, 0)) + row('OI change', sg(r.ce.chg_lots), sg(r.pe.chg_lots))
                + row('Price', f2(r.ce.ltp) + pc(r.ce.pct), f2(r.pe.ltp) + pc(r.pe.pct)) + row('IV', (r.ce.iv || '—') + '%', (r.pe.iv || '—') + '%')
                + row('Delta', r.ce.delta.toFixed(2), r.pe.delta.toFixed(2)) + row('Theta / lot / day', this.rs(r.ce.theta * L), this.rs(r.pe.theta * L))
                + row('Vega / lot', this.rs(r.ce.vega * L), this.rs(r.pe.vega * L))
                + (r.ce.label || r.pe.label ? row('Buildup', r.ce.label || '—', r.pe.label || '—') : '') + '</table>';
            tip.style.display = '';
            const sc = svg.getBoundingClientRect().width / W, px = cx(i) * sc, tw = tip.offsetWidth;
            tip.style.left = Math.max(0, Math.min(el.clientWidth - tw, px + (px > el.clientWidth / 2 ? -tw - 14 : 14))) + 'px';
        };
        const move = ev => { const rc = svg.getBoundingClientRect(), vx = ((ev.touches ? ev.touches[0].clientX : ev.clientX) - rc.left) / rc.width * W; show(Math.max(0, Math.min(n - 1, Math.floor((vx - pl) / bw)))); };
        hit.addEventListener('mousemove', move); hit.addEventListener('touchstart', move, { passive: true }); hit.addEventListener('touchmove', move, { passive: true });
        hit.addEventListener('mouseleave', () => { tip.style.display = 'none'; hl.style.display = 'none'; });
    },
    tableHtml(d, rows) {
        const td = 'padding:5px 7px;border-bottom:1px solid rgba(15,23,42,0.06);text-align:right;font-variant-numeric:tabular-nums';
        const lab = l => !l ? '' : '<span style="font-size:10px;font-weight:700;padding:1px 6px;border-radius:8px;' + ({ 'Long buildup': 'background:rgba(22,163,74,0.1);color:var(--green)', 'Short buildup': 'background:rgba(220,38,38,0.08);color:var(--red)', 'Short covering': 'background:rgba(22,163,74,0.06);color:var(--green)', 'Long unwinding': 'background:rgba(220,38,38,0.05);color:var(--red)' }[l] || '') + '">' + l + '</span>';
        const mx = Math.max(1, ...rows.flatMap(r => [r.ce.oi, r.pe.oi]));
        const bar = (v, col, side) => '<span style="display:inline-block;height:6px;border-radius:3px;background:' + col + ';opacity:.75;width:' + Math.round(v / mx * 50) + 'px;vertical-align:middle;margin-' + side + ':6px"></span>';
        let h = '<div style="overflow-x:auto;margin-top:8px"><table style="width:100%;border-collapse:collapse;font-size:12px;min-width:640px"><thead><tr style="color:var(--text-secondary);font-size:10.5px">'
            + '<th style="' + td + '">Call buildup</th><th style="' + td + '">IV</th><th style="' + td + '">LTP</th><th style="' + td + '">Call OI</th><th style="' + td + ';text-align:center">Strike</th><th style="' + td + ';text-align:left">Put OI</th><th style="' + td + ';text-align:left">LTP</th><th style="' + td + ';text-align:left">IV</th><th style="' + td + ';text-align:left">Put buildup</th></tr></thead><tbody>';
        rows.forEach(r => {
            const a = r.strike === d.atm ? ';background:rgba(79,70,229,0.06);font-weight:800' : '';
            const wall = r.strike === d.resistance ? ' 🧱' : r.strike === d.support ? ' 🧱' : '';
            h += '<tr><td style="' + td + a + '">' + lab(r.ce.label) + '</td><td style="' + td + a + '">' + (r.ce.iv || '—') + '</td><td style="' + td + a + '">' + this.n(r.ce.ltp) + '</td><td style="' + td + a + '">' + bar(r.ce.oi, 'var(--red)', 'right') + (r.ce.oi / 1e5).toFixed(1) + 'L</td>'
               + '<td style="' + td + a + ';text-align:center">' + this.n(r.strike) + wall + '</td>'
               + '<td style="' + td + a + ';text-align:left">' + (r.pe.oi / 1e5).toFixed(1) + 'L' + bar(r.pe.oi, 'var(--green)', 'left') + '</td><td style="' + td + a + ';text-align:left">' + this.n(r.pe.ltp) + '</td><td style="' + td + a + ';text-align:left">' + (r.pe.iv || '—') + '</td><td style="' + td + a + ';text-align:left">' + lab(r.pe.label) + '</td></tr>';
        });
        return h + '</tbody></table></div><div style="font-size:11px;color:var(--text-secondary);margin-top:6px">🧱 = the biggest call / put open interest (the "walls"). Buildup labels compare today\'s OI with yesterday\'s close (indices) and the option\'s price change: OI up + price up = long buildup, OI up + price down = short buildup (writing).</div>';
    },
    toPaper(key) {
        const d = this.data, s = d && d.strategies.find(x => x.key === key); if (!s) return;
        const legs = s.legs.map(l => ({ token: l.token, tsym: l.tsym, kind: l.type, strike: l.strike, lot: l.lot, side: l.action, lots: 1, ltp: l.price }));
        try { localStorage.setItem('mw_paper_prefill', JSON.stringify({ at: Date.now(), seg: 'FO', und: d.symbol, expiry: d.expiry, strategy: s.name, legs })); } catch (e) {}
        location.hash = '#paper';
    },

    // ── screener ──
    async showScreener(refresh) {
        const body = document.getElementById('rd-body'); if (!body) return;
        if (!document.getElementById('rd-scr')) body.innerHTML = '<div id="rd-scr"><div class="card" style="padding:30px;text-align:center;color:var(--text-secondary)"><span class="spinner"></span> Loading…</div></div>';
        try {
            const d = await this.get('/radar/screener' + (refresh ? '?refresh=1' : ''));
            if (!this.alive() || this.tab !== 'screener') return;
            this.paintScreener(d);
            clearInterval(this.screenTimer);
            if (d.running) this.screenTimer = setTimeout(() => this.showScreener(), 5000);
        } catch (e) { const el = document.getElementById('rd-scr'); if (el) el.innerHTML = '<div class="card" style="padding:18px;color:var(--red)">' + this.e(e.message) + '</div>'; }
    },
    paintScreener(d) {
        const el = document.getElementById('rd-scr'); if (!el) return;
        const td = 'padding:8px 8px;border-bottom:1px solid rgba(15,23,42,0.06);text-align:left;font-size:12.5px;vertical-align:top';
        let h = '<div class="card" style="padding:14px 16px"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center"><div class="section-title" style="margin:0">📊 Indices + 20 liquid F&O stocks, strongest read first</div>'
            + '<div style="display:flex;gap:10px;align-items:center;font-size:12px;color:var(--text-secondary)">' + (d.running ? '<span><span class="spinner"></span> Scanning ' + this.e(d.progress) + '</span>' : (d.generated ? 'Scanned ' + this.e(d.generated) : '')) + '<button class="btn" id="rd-rescan" style="padding:6px 12px;font-size:12px"' + (d.running ? ' disabled' : '') + '>↻ Scan now</button></div></div>';
        if (!d.rows.length) h += '<div style="padding:24px;text-align:center;color:var(--text-secondary);font-size:13px">' + (d.running ? 'The first scan takes about a minute…' : 'No results yet.') + '</div>';
        else {
            h += '<div style="overflow-x:auto;margin-top:10px"><table style="width:100%;border-collapse:collapse;min-width:820px"><thead><tr style="font-size:11px;color:var(--text-secondary)"><th style="' + td + '">Symbol</th><th style="' + td + '">Read</th><th style="' + td + '">Options</th><th style="' + td + '">Expected move</th><th style="' + td + '">Walls (S / R)</th><th style="' + td + '">Best strategy</th><th style="' + td + '"></th></tr></thead><tbody>';
            d.rows.forEach(r => {
                const v = this.VIEW[r.view] || this.VIEW.neutral, reg = this.REG[r.regime] || this.REG.fair, t = r.top;
                h += '<tr><td style="' + td + '"><b>' + this.e(r.symbol) + '</b><div style="font-size:11px;color:var(--text-secondary)">' + this.n(r.spot) + (r.chg1d !== null ? ' <span style="color:' + (r.chg1d >= 0 ? 'var(--green)' : 'var(--red)') + '">' + (r.chg1d >= 0 ? '+' : '') + r.chg1d + '%</span>' : '') + '</div></td>'
                    + '<td style="' + td + '"><span style="font-weight:800;color:' + v[1] + '">' + v[0] + ' ' + this.e(r.view_label) + '</span><div style="font-size:11px;color:var(--text-secondary)">confidence ' + r.confidence + '%' + (r.event ? ' · ⚠️ event' : '') + '</div></td>'
                    + '<td style="' + td + '"><b style="color:' + reg[1] + '">' + reg[0] + '</b><div style="font-size:11px;color:var(--text-secondary)">IV ' + r.atm_iv + '%' + (r.hv20 ? ' vs ' + r.hv20 + '% realised' : '') + '</div></td>'
                    + '<td style="' + td + '">±' + r.sd_pct + '%<div style="font-size:11px;color:var(--text-secondary)">to ' + this.dS(r.expiry) + ' (' + r.dte + 'd)</div></td>'
                    + '<td style="' + td + '"><span style="color:var(--green)">' + this.n(r.support, 0) + '</span> / <span style="color:var(--red)">' + this.n(r.resistance, 0) + '</span><div style="font-size:11px;color:var(--text-secondary)">PCR ' + (r.pcr === null ? '—' : Number(r.pcr).toFixed(2)) + '</div></td>'
                    + '<td style="' + td + '">' + (t ? '<b>' + this.e(t.name) + '</b><div style="font-size:11px;color:var(--text-secondary)">' + t.pop + '% chance · ' + (t.credit ? 'receive ' : 'pay ') + this.rs(t.net_lot) + '/lot' + (t.max_loss_lot ? ' · max loss ' + this.rs(t.max_loss_lot) : '') + '</div>' : '—') + '</td>'
                    + '<td style="' + td + '"><button class="btn rd-open" data-s="' + this.e(r.symbol) + '" style="padding:5px 10px;font-size:12px">Open →</button></td></tr>';
            });
            h += '</tbody></table></div>';
        }
        if (d.errors && d.errors.length) h += '<div style="font-size:11px;color:var(--text-secondary);margin-top:8px">Skipped: ' + this.e(d.errors.join(' · ')) + '</div>';
        el.innerHTML = h + '<div style="font-size:11px;color:var(--text-secondary);margin-top:8px">Refreshed automatically every 15 minutes while someone has this page open. Index options use the nearest expiry, stock options the monthly one.</div></div>';
        const b = document.getElementById('rd-rescan'); if (b) b.addEventListener('click', () => this.showScreener(true));
        el.querySelectorAll('.rd-open').forEach(x => x.addEventListener('click', () => { this.sym = x.dataset.s; this.expiry = null; this.tab = 'analyse'; this.paintTabs(); this.showAnalyse(); }));
    },
};
