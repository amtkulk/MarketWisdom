// Modified SD2 (with adjustments) — bottom of the Nifty Analysis page. Loaded on demand.
const SD2M = {
    st: { showDays: false },
    e(t) { return String(t === null || t === undefined ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); },
    n0(v) { return v === null || v === undefined ? '—' : Number(v).toLocaleString('en-IN', { maximumFractionDigits: 0 }); },
    n2(v) { return v === null || v === undefined ? '—' : Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
    rs(v) { return v === null || v === undefined ? '—' : (v < 0 ? '−' : '') + '₹' + Math.abs(Math.round(v)).toLocaleString('en-IN'); },
    pc(v) { return v > 0 ? 'var(--green)' : v < 0 ? 'var(--red)' : 'var(--text-secondary)'; },
    dS(iso) { if (!iso) return ''; const M = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']; const p = iso.split('-'); return (+p[2]) + ' ' + M[+p[1] - 1] + ' ' + p[0].slice(2); },
    t12(hm) { if (!hm) return ''; const [a, b] = hm.split(':').map(Number); return ((a % 12) || 12) + ':' + String(b).padStart(2, '0') + (a < 12 ? ' AM' : ' PM'); },
    TH: 'padding:8px 9px;text-align:left;font-size:11.5px;color:var(--text-secondary);font-weight:700;border-bottom:1px solid var(--border-color);white-space:nowrap',
    TD: 'padding:8px 9px;font-size:13px;border-bottom:1px solid var(--border-color);white-space:nowrap',
    tile(lab, val, col, sub) { return '<div style="flex:1 1 120px;min-width:110px;background:var(--bg-secondary,rgba(0,0,0,.03));border:1px solid var(--border-color);border-radius:10px;padding:10px 12px"><div style="font-size:11px;color:var(--text-secondary);font-weight:600">' + lab + '</div><div style="font-size:17px;font-weight:800;margin-top:2px;color:' + (col || 'var(--text-primary)') + '">' + val + '</div>' + (sub ? '<div style="font-size:10.5px;color:var(--text-secondary);margin-top:1px">' + sub + '</div>' : '') + '</div>'; },

    render(box) {
        this.box = box;
        box.innerHTML = '<div class="card" style="padding:22px;text-align:center;color:var(--text-secondary)"><span class="spinner"></span> Loading Modified SD2…</div>';
        this.load();
        clearInterval(this._t);
        this._t = setInterval(() => {
            if (!document.body.contains(this.box)) return clearInterval(this._t);
            const t = new Date(Date.now() + (330 + new Date().getTimezoneOffset()) * 60000), hm = t.getHours() * 60 + t.getMinutes();
            if (!document.hidden && hm >= 9 * 60 + 20 && hm <= 15 * 60 + 10) this.load();
        }, 120000);
    },

    async load() {
        let d;
        try { const r = await fetch(API_BASE_URL + '/nifty/sd2m', { cache: 'no-store', headers: api._authH() }); d = await r.json(); } catch (e) { d = { error: e.message }; }
        this.d = d; this.paint();
        clearTimeout(this._soon);
        if (d && d.model_running && !d.model) this._soon = setTimeout(() => { if (document.body.contains(this.box)) this.load(); }, 20000);
    },

    paint() {
        const d = this.d || {}, R = d.rules || { step: 100, sustain_min: 15, max_adj: null, sl_per_lot: 1500 };
        let h = '<div class="card" style="padding:16px 18px;border-top:3px solid #7c3aed">'
            + '<div class="section-title" style="margin:0">🧪 Modified SD2 — strangle that adjusts with the market</div>'
            + '<div style="font-size:12.5px;color:var(--text-secondary);margin-top:4px;line-height:1.55">Same entry as SD2 above (same strikes, sold at 9:20 AM). Then: if Nifty closes <b>' + R.step + '+ points below</b> its base (the open) for <b>' + R.sustain_min + ' one-minute candles in a row</b>, the call is moved ' + R.step + ' points closer and the base drops ' + R.step + '; '
            + 'if it holds <b>' + R.step + '+ points above</b> the base, the put is moved ' + R.step + ' points closer and the base rises ' + R.step + '. '
            + (R.max_adj ? 'At most <b>' + R.max_adj + ' adjustments</b> a day. ' : 'Every further ' + R.step + ' points (held 15 min) shifts again — <b>no limit</b> on adjustments. ')
            + '<b>Stop loss ' + this.rs(-R.sl_per_lot) + ' per lot</b> on the total (booked + open), no profit cap, exit at <b>3:00 PM</b>. Paper record — no real orders.</div>';
        if (d.error) h += '<div style="padding:14px;color:var(--text-secondary);font-size:13px">' + this.e(d.error) + '</div>';
        else h += this.today(d.today || {}, R) + this.real(d.real, d.real_summary) + this.model(d);
        h += '<div style="font-size:10.5px;color:var(--text-secondary);font-style:italic;margin-top:12px">Selling options has unlimited risk; a gap can jump past the stop loss. Adjusting means buying back at a loss on one side and selling closer to the market. Information only — not investment advice.</div></div>';
        this.box.innerHTML = h;
        const b = this.box.querySelector('#sd2m-days'); if (b) b.addEventListener('click', () => { this.st.showDays = !this.st.showDays; this.paint(); });
        const rb = this.box.querySelector('#sd2m-rebuild'); if (rb) rb.addEventListener('click', async () => { rb.disabled = true; rb.textContent = 'Building…'; try { await fetch(API_BASE_URL + '/nifty/sd2m/rebuild', { method: 'POST', headers: api._authH() }); } catch (e) {} setTimeout(() => this.load(), 4000); });
    },

    today(t, R) {
        const chip = { waiting: ['⏳ Waiting for SD2’s 9:20 entry', '#64748b'], open: ['🟢 Trade open — exit 3:00 PM', '#16a34a'], no_data: ['No data yet', '#b45309'] };
        const c = t.status === 'closed' ? (t.reason === 'stop loss' ? ['🛑 Stop loss hit', '#dc2626'] : ['✅ Closed at 3:00 PM', '#7c3aed']) : (chip[t.status] || [t.status || '—', '#64748b']);
        let h = '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin:14px 0 8px"><div style="font-weight:800;font-size:14.5px">Today · ' + this.dS(t.day) + (t.expiry ? ' <span style="font-weight:600;font-size:12px;color:var(--text-secondary)">· expiry ' + this.dS(t.expiry) + ' · lot ' + t.lot + '</span>' : '') + '</div>'
            + '<span style="background:' + c[1] + '1a;color:' + c[1] + ';font-weight:700;font-size:12px;padding:4px 10px;border-radius:14px">' + c[0] + '</span></div>';
        if (t.note) h += '<div style="font-size:12px;color:var(--text-secondary);margin:0 0 8px">ℹ️ ' + this.e(t.note) + '</div>';
        if (t.stale) h += '<div style="font-size:12.5px;color:#b45309;margin:0 0 8px">⚠️ ' + this.e(t.stale) + '</div>';
        if (!t.entry) return h + '<div style="padding:10px 2px;color:var(--text-secondary);font-size:13px">' + this.e(t.message || '') + '</div>';
        const TH = this.TH, TD = this.TD;
        h += '<div style="font-size:12.5px;color:var(--text-secondary);margin-bottom:6px">Entry (from SD2): sold <b>' + this.n0(t.entry.ce_strike) + ' CE</b> at ' + this.n2(t.entry.ce) + ' and <b>' + this.n0(t.entry.pe_strike) + ' PE</b> at ' + this.n2(t.entry.pe) + ' · base ' + this.n2(t.open) + '</div>';
        const ev = (t.events || []);
        if (ev.length) {
            h += '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse"><thead><tr>' + ['Time', 'Nifty', 'What happened', 'Bought back', 'Sold new', 'Booked'].map((x, i) => '<th style="' + TH + (i > 2 ? ';text-align:right' : '') + '">' + x + '</th>').join('') + '</tr></thead><tbody>';
            ev.forEach(x => {
                h += '<tr><td style="' + TD + '">' + this.t12(x.at) + '</td><td style="' + TD + '">' + this.n2(x.nifty) + '</td><td style="' + TD + ';white-space:normal">' + this.e(x.action) + '</td>'
                    + '<td style="' + TD + ';text-align:right">' + (x.bought_back !== undefined ? this.n2(x.bought_back) : this.n2(x.ce) + ' + ' + this.n2(x.pe)) + '</td><td style="' + TD + ';text-align:right">' + (x.sold !== undefined ? this.n2(x.sold) : '—') + '</td>'
                    + '<td style="' + TD + ';text-align:right;font-weight:700;color:' + this.pc(x.booked_pts) + '">' + (x.booked_pts !== undefined ? this.rs(x.booked_pts * (t.lot || 65)) : '') + '</td></tr>';
            });
            h += '</tbody></table></div>';
        } else h += '<div style="font-size:12.5px;color:var(--text-secondary);margin:4px 0 8px">No adjustment so far today.</div>';
        const L = t.legs || {};
        const col = t.net > 0 ? '#16a34a' : t.net < 0 ? '#dc2626' : '#64748b';
        h += '<div style="margin-top:10px;border:1px solid ' + col + '55;border-radius:12px;padding:12px 14px;background:var(--bg-secondary,rgba(0,0,0,.03));display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:10px">'
            + '<div><div style="font-size:11.5px;font-weight:700;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.04em">' + (t.status === 'closed' ? 'Final P&amp;L' : 'Running P&amp;L') + ' · 1 lot · after charges</div>'
            + '<div style="font-size:26px;font-weight:900;color:' + col + '">' + this.rs(t.net) + '</div><div style="font-size:12px;color:var(--text-secondary)">' + this.rs(t.pnl) + ' before charges · booked ' + this.n2(t.booked_pts) + ' pts' + (t.status === 'open' ? ' + open ' + this.n2(t.open_pts) + ' pts' : '') + ' · ' + (t.adjustments || 0) + ' adjustment' + (t.adjustments === 1 ? '' : 's') + '</div></div>'
            + '<div style="font-size:12.5px;text-align:right">' + ['CE', 'PE'].filter(k => L[k]).map(k => '<div>' + (t.status === 'closed' ? 'Last ' : 'Now short ') + '<b>' + this.n0(L[k].strike) + ' ' + k + '</b> · sold ' + this.n2(L[k].sold_at) + ' · ' + (t.status === 'closed' ? 'bought back ' : 'now ') + this.n2(L[k].now) + '</div>').join('')
            + '<div style="color:var(--text-secondary);font-size:11.5px;margin-top:3px">' + (t.status === 'closed' ? 'Exit ' + this.t12(t.exit_at) + (t.reason === 'stop loss' ? ' (stop loss)' : '') : 'As of ' + this.t12(t.as_of) + ' · updates every 2 min') + (t.nifty ? ' · Nifty ' + this.n2(t.nifty) : '') + '</div></div></div>';
        return h;
    },

    real(rows, sm) {
        if (!rows || !rows.length) return '<div style="font-size:12.5px;color:var(--text-secondary);margin-top:14px">📒 <b>Real record:</b> builds from real one-minute option prices every trading day (recent days are filled in too, while their contracts still trade).</div>';
        const TH = this.TH, TD = this.TD;
        let h = '<div style="font-weight:800;font-size:14.5px;margin:18px 0 6px">📒 Real record (actual option prices)</div>';
        if (sm) h += '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px">' + this.tile('Days', sm.trades) + this.tile('Winning days', sm.win_pct + '%') + this.tile('Total P&L / lot', this.rs(sm.total), this.pc(sm.total), 'after charges') + this.tile('Days with adjustments', sm.adj_days) + this.tile('Worst day', this.rs(sm.worst), this.pc(sm.worst)) + '</div>';
        h += '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse"><thead><tr>' + ['Date', 'Sold at 9:20', 'Adjustments', 'Last legs', 'Exit', 'P&L / lot'].map((x, i) => '<th style="' + TH + (i === 5 ? ';text-align:right' : '') + '">' + x + '</th>').join('') + '</tr></thead><tbody>';
        rows.slice(0, 30).forEach(r => {
            const e = r.entry || {}, L = r.legs || {};
            h += '<tr><td style="' + TD + '">' + this.dS(r.day) + '</td><td style="' + TD + '">' + this.n0(e.ce_strike) + ' / ' + this.n0(e.pe_strike) + '</td><td style="' + TD + '">' + (r.adjustments || 0) + '</td>'
                + '<td style="' + TD + '">' + this.n0((L.CE || {}).strike) + ' / ' + this.n0((L.PE || {}).strike) + '</td><td style="' + TD + '">' + this.t12(r.exit_at) + (r.reason === 'stop loss' ? ' <span style="color:var(--red);font-size:10.5px;font-weight:800">SL</span>' : '') + '</td>'
                + '<td style="' + TD + ';text-align:right;font-weight:800;color:' + this.pc(r.net) + '">' + this.rs(r.net) + '</td></tr>';
        });
        return h + '</tbody></table></div>';
    },

    curve(trades) {
        if (!trades || trades.length < 2) return '';
        let eq = 0; const pts = trades.map(t => (eq += t.net));
        const W = 640, H = 140, P = 6, lo = Math.min(0, ...pts), hi = Math.max(0, ...pts), span = (hi - lo) || 1;
        const x = i => P + i * (W - 2 * P) / (pts.length - 1), y = v => P + (hi - v) * (H - 2 * P) / span;
        const d = pts.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1)).join(' ');
        const col = pts[pts.length - 1] >= 0 ? '#16a34a' : '#dc2626';
        return '<div style="margin-top:10px"><div style="font-size:12px;color:var(--text-secondary);font-weight:600;margin-bottom:4px">Running total, 1 lot, after charges</div><svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" style="width:100%;height:140px;background:var(--bg-secondary,rgba(0,0,0,.03));border-radius:8px"><line x1="0" x2="' + W + '" y1="' + y(0).toFixed(1) + '" y2="' + y(0).toFixed(1) + '" stroke="#94a3b8" stroke-dasharray="4 4"/><path d="' + d + '" fill="none" stroke="' + col + '" stroke-width="2" vector-effect="non-scaling-stroke"/></svg></div>';
    },

    model(d) {
        const m = d.model;
        const admin = typeof app !== 'undefined' && app._isAdmin && app._isAdmin();
        let h = '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin:20px 0 4px"><div style="font-weight:800;font-size:14.5px">📊 Estimated track record — last 1 year</div>'
            + (admin ? '<button class="btn" id="sd2m-rebuild" style="padding:5px 12px;font-size:12px"' + (d.model_running ? ' disabled' : '') + '>' + (d.model_running ? 'Building…' : '↻ Rebuild') + '</button>' : '') + '</div>';
        if (!m || !m.summary) return h + '<div style="padding:14px;text-align:center;color:var(--text-secondary);font-size:13px">' + (d.model_running ? '<span class="spinner"></span> Replaying a year of Nifty minute prices… a minute or two.' : this.e(d.model_error || 'Builds automatically shortly after the update.')) + '</div>';
        const s = m.summary, p = m.plain_summary || {};
        if (m.partial) h += '<div style="font-size:12px;color:#b45309;margin-bottom:6px">⚠️ ' + this.e(m.partial) + '</div>';
        h += '<div style="font-size:12px;color:var(--text-secondary);margin-bottom:8px">Every trading day from ' + this.dS(m.first) + ' to ' + this.dS(m.last) + ', minute by minute: Nifty’s real one-minute prices with option prices <b>calculated</b> from India VIX (expired contracts have no price history). Same entry rules as SD2 today. Lot ' + m.lot + ', after charges, no slippage.</div>';
        h += '<div style="display:flex;gap:8px;flex-wrap:wrap">' + this.tile('Trading days', s.trades) + this.tile('Winning days', s.win_pct + '%', s.win_pct >= 50 ? 'var(--green)' : 'var(--red)')
            + this.tile('Total P&L / lot', this.rs(s.total), this.pc(s.total)) + this.tile('Average day', this.rs(s.avg), this.pc(s.avg)) + this.tile('Worst day', this.rs(s.worst), 'var(--red)')
            + this.tile('Biggest fall from peak', this.rs(s.max_dd), 'var(--red)') + this.tile('Stopped out', s.stopped, s.stopped ? 'var(--red)' : null, Math.round(s.stopped / s.trades * 100) + '% of days')
            + this.tile('Days with adjustments', s.adj_days, null, 'avg ' + s.avg_adj + ' per day') + '</div>';
        if (p.trades) h += '<div style="font-size:12.5px;margin-top:8px;padding:9px 12px;border-radius:10px;border:1px dashed var(--border-color)">⚖️ <b>Same trades without adjustments</b> (plain SD2 with stop loss): total <b style="color:' + this.pc(p.total) + '">' + this.rs(p.total) + '</b>, winning days ' + p.win_pct + '%, worst day <span style="color:var(--red)">' + this.rs(p.worst) + '</span>, stopped out ' + p.stopped + ' days. '
            + 'Adjusting was <b style="color:' + this.pc(s.total - p.total) + '">' + (s.total >= p.total ? 'better by ' : 'worse by ') + this.rs(Math.abs(s.total - p.total)) + '</b> per lot over the year.</div>';
        h += this.curve(m.trades);
        h += '<div style="margin-top:12px"><button class="btn" id="sd2m-days" style="padding:5px 12px;font-size:12px">' + (this.st.showDays ? 'Hide' : 'Show') + ' day-by-day (last 60)</button></div>';
        if (this.st.showDays) {
            const TH = this.TH, TD = this.TD;
            h += '<div style="overflow-x:auto;margin-top:8px"><table style="width:100%;border-collapse:collapse"><thead><tr>' + ['Date', 'Open', 'Sold CE / PE', 'Adjustments', 'Exit', 'Nifty day', 'P&L / lot'].map((x, i) => '<th style="' + TH + (i > 4 ? ';text-align:right' : '') + '">' + x + '</th>').join('') + '</tr></thead><tbody>';
            m.trades.slice(-60).reverse().forEach(r => {
                h += '<tr><td style="' + TD + '">' + this.dS(r.day) + '</td><td style="' + TD + '">' + this.n0(r.open) + '</td><td style="' + TD + '">' + this.n0(r.ce_strike) + ' / ' + this.n0(r.pe_strike) + '</td>'
                    + '<td style="' + TD + ';white-space:normal;font-size:12px">' + ((r.events || []).map(e => this.t12(e.at) + ' ' + e.leg + ' ' + this.n0(e.from) + '→' + this.n0(e.to)).join('<br>') || '—') + '</td>'
                    + '<td style="' + TD + '">' + this.t12(r.exit_at) + (r.stopped ? ' <span style="color:var(--red);font-size:10.5px;font-weight:800">SL</span>' : '') + '</td>'
                    + '<td style="' + TD + ';text-align:right;color:' + this.pc(r.move_pct) + '">' + (r.move_pct > 0 ? '+' : '') + r.move_pct + '%</td><td style="' + TD + ';text-align:right;font-weight:800;color:' + this.pc(r.net) + '">' + this.rs(r.net) + '</td></tr>';
            });
            h += '</tbody></table></div>';
        }
        return h;
    },
};
