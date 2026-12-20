// Market Brain — machine learning on our own data (admins only for now). Loaded on demand.
const Brain = {
    e(t) { return String(t === null || t === undefined ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); },
    pct(v, d) { if (v === null || v === undefined) return '—'; return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(d === undefined ? 1 : d) + '%'; },
    col(v) { return v === null || v === undefined ? 'var(--text-secondary)' : v > 0 ? 'var(--green)' : v < 0 ? 'var(--red)' : 'var(--text-secondary)'; },
    num(v) { return v === null || v === undefined ? '—' : Number(v).toLocaleString('en-IN', { maximumFractionDigits: 0 }); },
    dS(iso) { if (!iso) return ''; const M = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']; const p = String(iso).split('-'); return (+p[2]) + ' ' + M[+p[1] - 1] + ' ' + p[0].slice(2); },
    card(h) { return '<div class="card" style="padding:16px 18px;margin-bottom:16px">' + h + '</div>'; },
    h3(t, sub) { return '<div style="font-weight:800;font-size:15.5px">' + t + '</div>' + (sub ? '<div style="font-size:12px;color:var(--text-secondary);margin:3px 0 10px;line-height:1.5">' + sub + '</div>' : ''); },
    links(s) { return (typeof app !== 'undefined' && app.stockLinks) ? app.stockLinks(s) : ''; },

    async render(c) {
        this.c = c;
        c.innerHTML = '<div style="margin-bottom:16px"><h2 style="font-size:22px;font-weight:800;margin-bottom:4px">🧠 Market Brain <span style="font-size:11px;font-weight:800;color:#7c3aed;background:#7c3aed18;padding:3px 8px;border-radius:10px;vertical-align:middle">ML LAB · ADMINS ONLY</span></h2>'
            + '<p style="font-size:13px;color:var(--text-secondary)">Machine learning on MarketWisdom’s own data: which stocks historically had the best odds of a quick swing, what Nifty usually does tomorrow, and an honest check of how good the model really is.</p></div><div id="br-body">'
            + this.card('<span class="spinner"></span> Loading…') + '</div>';
        this.load();
    },

    async load() {
        const box = this.c.querySelector('#br-body'); if (!box) return;
        let d;
        try { const r = await fetch(API_BASE_URL + '/ml/brain', { headers: api._authH(), cache: 'no-store' }); d = await r.json(); } catch (e) { d = { error: e.message }; }
        if (d.error && !d.model) { box.innerHTML = this.card('<div style="color:var(--red)">' + this.e(d.error) + '</div>'); return; }
        this.d = d; this.paint();
        clearTimeout(this._t);
        if (d.busy) this._t = setTimeout(() => { if (document.getElementById('br-body')) this.load(); }, 20000);
    },

    paint() {
        const box = this.c.querySelector('#br-body'), d = this.d, m = d.model;
        const rebuild = '<button class="btn" id="br-retrain" style="padding:5px 12px;font-size:12px"' + (d.busy ? ' disabled' : '') + '>' + (d.busy ? 'Training…' : '↻ Retrain now') + '</button>';
        if (!m) {
            box.innerHTML = this.card('<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">' + this.h3('The model hasn’t been trained yet') + rebuild + '</div><div style="font-size:13px;color:var(--text-secondary)">'
                + (d.busy ? '<span class="spinner"></span> Training on ~2 years of Nifty 500 daily prices — about a minute.' : this.e(d.error || 'It trains every evening after the daily prices update, or press “Retrain now”.')) + '</div>') + this.historyCard(d.history);
            this.wire(); return;
        }
        const t = m.target, mt = m.metrics, V = { good: ['🟢', '#16a34a'], weak: ['🟡', '#a16207'], none: ['⚪', '#64748b'] }[(m.verdict || [])[0]] || ['⚪', '#64748b'];
        let h = '';
        // 1. today's top odds
        h += this.card('<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:flex-start">'
            + this.h3('🎯 Highest odds for a quick swing', 'Chance of rising <b>+' + t.up + '%</b> before falling <b>−' + t.down + '%</b> within <b>' + t.days + ' trading days</b>, buying at the next open. Scored on ' + this.dS(m.session) + ' prices for ' + m.universe_today + ' Nifty 500 stocks. The average stock: <b>' + m.base_all + '%</b>.')
            + '<div style="font-size:12px;color:' + V[1] + ';font-weight:700;max-width:340px">' + V[0] + ' ' + this.e((m.verdict || [])[1] || '') + '</div></div>' + this.topTable(m));
        // 2. stock of the day through the model
        if (d.sotd && d.sotd.length) {
            h += this.card(this.h3('⭐ Stock of the Day, through the model', 'Today’s scanner favourites sorted by the model’s odds. Many scanner hits + high odds = the two agree.')
                + '<div style="display:flex;flex-wrap:wrap;gap:8px">' + d.sotd.map(s => '<div style="border:1px solid var(--border-color);border-radius:10px;padding:8px 11px;min-width:150px;background:var(--bg-secondary,rgba(0,0,0,.03))"><b>' + this.e(s.sym) + '</b> <span style="font-size:11.5px;color:var(--text-secondary)">' + s.hits + ' scanners</span>'
                    + '<div style="font-size:13px;margin-top:3px">odds <b style="color:' + (s.prob >= m.base_all * 1.25 ? 'var(--green)' : s.prob <= m.base_all * 0.85 ? 'var(--red)' : 'var(--text-primary)') + '">' + (s.prob === null || s.prob === undefined ? '—' : s.prob + '%') + '</b> <span style="font-size:11px;color:var(--text-secondary)">' + (s.rank ? 'rank ' + s.rank + ' of ' + m.universe_today : 'not in Nifty 500') + '</span></div></div>').join('') + '</div>');
        }
        // 3. nifty tomorrow
        h += this.niftyCard(m.nifty);
        // 4. how good is it
        h += this.card('<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">' + this.h3('🔬 How good is the model? (honest check)', 'Trained on ' + this.dS(m.train[0]) + ' – ' + this.dS(m.train[1]) + ', then tested on <b>' + m.test[3] + ' later trading days it never saw</b> (' + this.dS(m.test[0]) + ' – ' + this.dS(m.test[1]) + '). Retrained every evening; last ' + this.e(m.built) + ' in ' + m.secs + 's on ' + this.num(m.rows) + ' stock-days.') + rebuild + '</div>'
            + '<div style="display:flex;gap:8px;flex-wrap:wrap">'
            + this.tile('Model’s top 10 each day', mt.top10_daily + '%', 'hit the target', mt.top10_daily > mt.base ? 'var(--green)' : 'var(--red)')
            + this.tile('Average stock', mt.base + '%', 'hit the target') + this.tile('Simple momentum top 10', mt.momentum10_daily + '%', '1-month winners, for comparison')
            + this.tile('Edge vs average', (mt.lift || 0).toFixed(2) + '×', '1.00× = no better than random', mt.lift >= 1.25 ? 'var(--green)' : mt.lift >= 1.08 ? '#a16207' : 'var(--red)')
            + this.tile('Ranking quality (AUC)', mt.auc === null ? '—' : mt.auc.toFixed(3), '0.5 = coin flip, 0.6+ is useful for markets') + '</div>'
            + this.calib(m.calibration) + this.importance(m.importance));
        h += this.historyCard(d.history);
        h += '<div style="font-size:10.5px;color:var(--text-secondary);font-style:italic;margin:4px 0 10px">How it works: for every Nifty 500 stock on every day of the last ~2 years we take what was known that evening (returns, RSI, averages, 52-week levels, volume, volatility, breakout, sector and Nifty strength, India VIX) and what happened in the next 3 days, and a gradient-boosting model learns the pattern. '
            + 'Prices aren’t adjusted for every corporate action and today’s Nifty 500 list is used for the past, which can flatter results a little. Past patterns can stop working. Education only — not investment advice or a recommendation to trade.</div>';
        box.innerHTML = h;
        this.wire();
    },

    wire() {
        const b = this.c.querySelector('#br-retrain');
        if (b) b.addEventListener('click', async () => { b.disabled = true; b.textContent = 'Training…'; try { await fetch(API_BASE_URL + '/ml/retrain', { method: 'POST', headers: api._authH() }); } catch (e) {} setTimeout(() => this.load(), 2500); });
    },

    tile(lab, val, sub, col) {
        return '<div style="flex:1 1 150px;min-width:140px;border:1px solid var(--border-color);border-radius:10px;padding:10px 12px;background:var(--bg-secondary,rgba(0,0,0,.03))"><div style="font-size:11px;color:var(--text-secondary);font-weight:600">' + lab + '</div><div style="font-size:19px;font-weight:900;color:' + (col || 'var(--text-primary)') + '">' + val + '</div><div style="font-size:10.5px;color:var(--text-secondary)">' + sub + '</div></div>';
    },

    topTable(m) {
        const th = 'padding:8px;font-size:11px;color:var(--text-secondary);font-weight:700;text-align:right;border-bottom:1px solid var(--border-color);white-space:nowrap';
        const td = 'padding:8px;font-size:13px;text-align:right;border-bottom:1px solid var(--border-color);white-space:nowrap';
        let h = '<div style="overflow-x:auto;margin-top:4px"><table style="width:100%;border-collapse:collapse"><thead><tr>'
            + ['#', 'Stock', 'Odds', 'vs average', 'Close', '1 week', '1 month', 'RSI', 'Volume', 'From 52w high', 'Sector 1M'].map((x, i) => '<th style="' + th + (i < 2 ? ';text-align:left' : '') + '">' + x + '</th>').join('') + '</tr></thead><tbody>';
        (m.top || []).forEach((r, i) => {
            h += '<tr><td style="' + td + ';text-align:left;color:var(--text-secondary)">' + (i + 1) + '</td><td style="' + td + ';text-align:left"><b>' + this.e(r.sym) + '</b>' + (r.brk ? ' <span style="font-size:10px;font-weight:800;color:#7c3aed">BREAKOUT</span>' : '') + this.links(r.sym) + '<div style="font-size:10.5px;color:var(--text-secondary)">' + this.e(r.sector) + '</div></td>'
                + '<td style="' + td + ';font-weight:900;color:var(--green)">' + r.prob + '%</td><td style="' + td + '">' + (r.lift ? r.lift.toFixed(2) + '×' : '—') + '</td><td style="' + td + '">₹' + Number(r.close).toLocaleString('en-IN', { maximumFractionDigits: 2 }) + '</td>'
                + '<td style="' + td + ';color:' + this.col(r.r5) + '">' + this.pct(r.r5) + '</td><td style="' + td + ';color:' + this.col(r.r20) + '">' + this.pct(r.r20) + '</td><td style="' + td + '">' + (r.rsi === null ? '—' : r.rsi) + '</td>'
                + '<td style="' + td + (r.volx >= 2 ? ';font-weight:800;color:#7c3aed' : '') + '">' + (r.volx === null ? '—' : r.volx.toFixed(1) + '×') + '</td><td style="' + td + '">' + this.pct(r.dhi) + '</td><td style="' + td + ';color:' + this.col(r.sec20) + '">' + this.pct(r.sec20) + '</td></tr>';
        });
        return h + '</tbody></table></div>';
    },

    niftyCard(n) {
        if (!n) return '';
        const tile = (lab, val, sub) => this.tile(lab, val, sub);
        return this.card(this.h3('📏 Nifty — what a normal next day looks like', 'From India VIX (' + n.vix + ' on ' + this.dS(n.date) + ', Nifty ' + this.num(n.close) + '), calibrated on ' + n.days + ' past days. VIX alone implies about ±' + this.num(n.implied_pts) + ' points.')
            + '<div style="display:flex;gap:8px;flex-wrap:wrap">'
            + tile('Close-to-close move', '±' + this.num(n.move_typical) + ' pts', 'typical day (half of days are smaller)')
            + tile('70% of days stay within', '±' + this.num(n.move_70) + ' pts', 'Nifty ' + this.num(n.band_70[0]) + ' – ' + this.num(n.band_70[1]))
            + tile('Big-day size (1 in 10)', '±' + this.num(n.move_90) + ' pts', 'moves bigger than this are rare')
            + tile('High-to-low range', this.num(n.range_typical) + ' pts', 'typical; 70% of days under ' + this.num(n.range_70)) + '</div>'
            + '<div style="font-size:11.5px;color:var(--text-secondary);margin-top:8px">Check on the last ' + n.check_days + ' days (not used for calibration): the 70% close band held on <b>' + n.checked.move + '%</b> of days and the 70% range on <b>' + n.checked.range + '%</b> — close to 70% means the estimate is honest.</div>');
    },

    calib(b) {
        if (!b || !b.length) return '';
        const W = 560, H = 170, P = { l: 30, r: 8, t: 10, b: 22 }, mx = Math.max(...b.map(x => Math.max(x.pred, x.actual))) * 1.15, bw = (W - P.l - P.r) / b.length;
        const Y = v => P.t + (1 - v / mx) * (H - P.t - P.b);
        let g = '';
        b.forEach((x, i) => {
            const X = P.l + i * bw;
            g += '<rect x="' + (X + bw * 0.12).toFixed(1) + '" y="' + Y(x.pred).toFixed(1) + '" width="' + (bw * 0.36).toFixed(1) + '" height="' + (Y(0) - Y(x.pred)).toFixed(1) + '" fill="#cbd5e1" rx="2"/>'
                + '<rect x="' + (X + bw * 0.5).toFixed(1) + '" y="' + Y(x.actual).toFixed(1) + '" width="' + (bw * 0.36).toFixed(1) + '" height="' + (Y(0) - Y(x.actual)).toFixed(1) + '" fill="#2563eb" rx="2"/>'
                + '<text x="' + (X + bw / 2).toFixed(1) + '" y="' + (H - 6) + '" font-size="10" text-anchor="middle" fill="#94a3b8">' + x.bucket + '</text>';
        });
        g += '<text x="' + (P.l - 4) + '" y="' + (Y(mx / 1.15) + 4).toFixed(1) + '" font-size="10" text-anchor="end" fill="#94a3b8">' + Math.round(mx / 1.15) + '%</text><line x1="' + P.l + '" x2="' + (W - P.r) + '" y1="' + Y(0) + '" y2="' + Y(0) + '" stroke="#94a3b8"/>';
        return '<div style="margin-top:14px;font-weight:700;font-size:13px">Does a higher score really mean better odds?</div><div style="font-size:11.5px;color:var(--text-secondary);margin:2px 0 4px">Test days split into 10 groups from lowest score (1) to highest (10). Grey = what the model expected, blue = what actually happened. Blue rising to the right = the model ranks well.</div>'
            + '<svg viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;max-width:640px;height:auto;display:block">' + g + '</svg>';
    },

    importance(rows) {
        if (!rows || !rows.length) return '';
        const top = rows.slice(0, 10), mx = Math.max(0.01, ...top.map(r => r.score));
        return '<div style="margin-top:14px;font-weight:700;font-size:13px">What the model pays most attention to</div><div style="font-size:11.5px;color:var(--text-secondary);margin:2px 0 6px">How much worse the ranking gets on test days when each input is scrambled.</div>'
            + top.map(r => '<div style="display:flex;align-items:center;gap:8px;margin:3px 0;font-size:12.5px"><div style="width:210px;flex-shrink:0">' + this.e(r.label) + '</div><div style="flex:1;background:var(--border-color);border-radius:4px;height:9px;overflow:hidden"><div style="width:' + Math.max(0, r.score / mx * 100) + '%;height:100%;background:#7c3aed"></div></div></div>').join('');
    },

    historyCard(h) {
        if (!h) return '';
        return this.card(this.h3('🗂️ Data we’re collecting for future models', 'A small snapshot is saved every trading day at 3:40 PM, so later models can learn from things we only kept for “today” before.')
            + '<div style="display:flex;gap:8px;flex-wrap:wrap">' + h.parts.map(p => this.tile(p.label, p.days + ' day' + (p.days === 1 ? '' : 's'), p.days ? 'since ' + this.dS(h.first) : 'starts at the next 3:40 PM')).join('') + '</div>');
    },
};
