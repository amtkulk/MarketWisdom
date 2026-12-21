// Market mood banner, Scanner Track Record and System Health pages.
const Insights = {
    _mood: null, _moodAt: 0,

    e(t) { return String(t === null || t === undefined ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); },
    async get(path, opts) {
        const h = (typeof api !== 'undefined' && api._authH) ? api._authH() : {};
        const r = await fetch(API_BASE_URL + path, Object.assign({ headers: Object.assign({ 'Content-Type': 'application/json' }, h), cache: 'no-store' }, opts || {}));
        let d; try { d = await r.json(); } catch (e) { throw new Error('Server error (' + r.status + ')'); }
        if (!r.ok) throw new Error(d.error || d.message || 'Request failed');
        return d;
    },
    pct(v, d) { if (v === null || v === undefined) return '—'; return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(d === undefined ? 2 : d) + '%'; },
    col(v) { return v === null || v === undefined ? 'var(--text-secondary)' : v > 0 ? 'var(--green)' : v < 0 ? 'var(--red)' : 'var(--text-secondary)'; },

    // ── market mood banner (top of scanner pages) ──
    async mood(container, route) {
        if (!container || (typeof app !== 'undefined' && app.MOOD_ROUTES && !app.MOOD_ROUTES.has(route))) return;
        const box = document.createElement('div'); box.id = 'mood-banner';
        container.prepend(box);
        try {
            if (!this._mood || Date.now() - this._moodAt > 120000) { this._mood = await this.get('/market-mood'); this._moodAt = Date.now(); }
        } catch (e) { box.remove(); return; }
        const m = this._mood;
        if (!document.body.contains(box)) return;
        if (!m.ready) { box.innerHTML = '<div style="font-size:12px;color:var(--text-secondary);margin-bottom:10px">🌡️ ' + this.e(m.message) + '</div>'; return; }
        const S = { good: ['🟢', 'var(--green)', 'rgba(22,163,74,0.09)'], careful: ['🟡', '#a16207', 'rgba(234,179,8,0.12)'], avoid: ['🔴', 'var(--red)', 'rgba(220,38,38,0.08)'] }[m.state];
        const ic = g => g === true ? '✅' : g === false ? '⚠️' : '➖';
        box.innerHTML = '<details style="margin-bottom:14px;border-radius:12px;background:' + S[2] + ';border:1px solid ' + S[1] + '33;padding:10px 14px">'
            + '<summary style="cursor:pointer;display:flex;gap:10px;align-items:center;flex-wrap:wrap;list-style:none">'
            + '<span style="font-weight:800;color:' + S[1] + ';font-size:14px">' + S[0] + ' Market mood: ' + this.e(m.label) + '</span>'
            + '<span style="font-size:12.5px;color:var(--text-primary)">' + this.e(m.advice) + '</span>'
            + '<span style="margin-left:auto;font-size:11.5px;color:var(--text-secondary)">Nifty ' + Number(m.nifty).toLocaleString('en-IN') + (m.vix ? ' · VIX ' + m.vix : '') + (m.breadth !== null ? ' · ' + m.breadth + '% above 50-DMA' : '') + ' · details ▾</span></summary>'
            + '<div style="margin-top:8px;display:grid;gap:4px">' + m.checks.map(c => '<div style="font-size:12.5px">' + ic(c.good) + ' <b>' + this.e(c.name) + ':</b> ' + this.e(c.text) + '</div>').join('')
            + '<div style="font-size:11px;color:var(--text-secondary);margin-top:4px">Daily data as of ' + this.e(m.as_of) + (m.live ? '; Nifty price live' : '') + '. In a weak market, Stock of the Day and the Swing Trades page show fewer, stricter picks.</div></div></details>';
    },

    // ── Scanner Track Record ──
    async renderTrack(container) {
        container.innerHTML = '<div id="tr-root"><div style="margin-bottom:12px"><h2 style="margin:0 0 4px">📈 Scanner Track Record</h2>'
            + '<div style="color:var(--text-secondary);font-size:13.5px;line-height:1.55;max-width:900px">Every scanner\'s top ' + 10 + ' picks are logged automatically and checked against real prices after 1, 3, 5 and 10 trading days. This is how we find out which scanners actually make money — and which to drop.</div></div>'
            + '<div id="tr-body"><div class="card" style="padding:30px;text-align:center;color:var(--text-secondary)"><span class="spinner"></span> Loading…</div></div></div>';
        let d;
        try { d = await this.get('/track-record'); } catch (e) { document.getElementById('tr-body').innerHTML = '<div class="card" style="padding:18px;color:var(--red)">' + this.e(e.message) + '</div>'; return; }
        const body = document.getElementById('tr-body'); if (!body) return;
        this._trWin = this._trWin || 'all';
        const paint = () => {
            const W = this._trWin, td = 'padding:8px 8px;border-bottom:1px solid rgba(15,23,42,0.06);font-size:12.5px;text-align:right;white-space:nowrap';
            const tone = { good: ['var(--green)', 'rgba(22,163,74,0.1)'], bad: ['var(--red)', 'rgba(220,38,38,0.08)'], neutral: ['var(--text-secondary)', 'rgba(15,23,42,0.05)'] };
            const chip = (k, lab) => '<button class="tr-w" data-k="' + k + '" style="padding:5px 12px;border-radius:14px;font-size:12px;cursor:pointer;border:1px solid ' + (W === k ? 'var(--text-accent);color:var(--text-accent);font-weight:800' : 'var(--border-color);color:var(--text-secondary)') + ';background:var(--bg-card)">' + lab + '</button>';
            let h = '<div class="card" style="padding:14px 16px"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center"><div class="section-title" style="margin:0">How each scanner\'s picks did</div>'
                + '<div style="display:flex;gap:6px;align-items:center">' + chip('all', 'All time') + chip('30d', 'Last 30 days') + '<button class="btn" id="tr-eval" style="padding:5px 12px;font-size:12px">↻ Re-score now</button></div></div>';
            const rows = d.sources || [];
            if (!rows.some(r => r.picks)) h += '<div style="padding:22px;text-align:center;color:var(--text-secondary);font-size:13px">No picks logged yet. Picks are logged from tomorrow\'s 8 AM scans onwards and scored each evening; the first 3-day results appear after three trading days.</div>';
            else {
                h += '<div style="overflow-x:auto;margin-top:10px"><table style="width:100%;border-collapse:collapse;min-width:900px"><thead><tr style="font-size:11px;color:var(--text-secondary)">'
                    + '<th style="' + td + ';text-align:left">Scanner</th><th style="' + td + '">Picks</th><th style="' + td + '">1 day</th><th style="' + td + '">3 days</th><th style="' + td + '">5 days</th><th style="' + td + '">10 days</th><th style="' + td + '">Edge vs Nifty (3d)</th><th style="' + td + '">Win rate (3d)</th><th style="' + td + '">Hit +5% in 3d</th><th style="' + td + '">Avg worst dip (3d)</th><th style="' + td + ';text-align:left">Verdict</th></tr></thead><tbody>';
                rows.forEach(r => {
                    const b = (r[W] || {}), t = tone[r.tone || 'neutral'];
                    h += '<tr class="tr-row" data-s="' + r.source + '" style="cursor:' + (r.picks ? 'pointer' : 'default') + '"><td style="' + td + ';text-align:left;font-weight:800">' + this.e(r.label) + (r.picks ? ' <span style="font-weight:500;color:var(--text-accent);font-size:11px">details ›</span>' : '') + '</td>'
                        + '<td style="' + td + '">' + (r.picks ? (b.scored || 0) + '<span style="color:var(--text-secondary)">/' + r.picks + '</span>' : '—') + '</td>'
                        + [1, 3, 5, 10].map(n => '<td style="' + td + ';color:' + this.col(b['avg_r' + n]) + '">' + this.pct(b['avg_r' + n]) + '</td>').join('')
                        + '<td style="' + td + ';font-weight:800;color:' + this.col(b.edge_r3) + '">' + this.pct(b.edge_r3) + '</td>'
                        + '<td style="' + td + '">' + (b.win3 === null || b.win3 === undefined ? '—' : b.win3 + '%') + '</td>'
                        + '<td style="' + td + '">' + (b.hit5_3d === null || b.hit5_3d === undefined ? '—' : b.hit5_3d + '%') + '</td>'
                        + '<td style="' + td + ';color:var(--red)">' + this.pct(b.avg_dn3) + '</td>'
                        + '<td style="' + td + ';text-align:left">' + (r.verdict ? '<span style="font-size:11.5px;font-weight:700;padding:2px 8px;border-radius:9px;color:' + t[0] + ';background:' + t[1] + '">' + this.e(r.verdict) + '</span>' : '<span style="color:var(--text-secondary);font-size:11.5px">no picks yet</span>') + '</td></tr>';
                });
                h += '</tbody></table></div>';
            }
            h += '<div style="font-size:11px;color:var(--text-secondary);margin-top:8px;line-height:1.6">Returns are close-to-close from the session each scan was based on (the opening-range scan uses its pick price), averaged over each scanner\'s top 10 picks. <b>Edge vs Nifty</b> = the picks\' return minus Nifty\'s over the same days — the number that matters. <b>Hit +5% in 3d</b> = how often the price touched +5% at some point within 3 days. A verdict needs at least 30 scored picks. Scored ' + this.e(d.built || 'not yet') + '.</div></div><div id="tr-detail"></div>';
            body.innerHTML = h;
            body.querySelectorAll('.tr-w').forEach(x => x.addEventListener('click', () => { this._trWin = x.dataset.k; paint(); }));
            body.querySelectorAll('.tr-row').forEach(x => x.addEventListener('click', () => this.trDetail(x.dataset.s)));
            const ev = document.getElementById('tr-eval');
            if (ev) ev.addEventListener('click', async () => {
                ev.disabled = true; ev.innerHTML = '<span class="spinner"></span> Scoring…';
                try { d = await this.get('/track-record/evaluate', { method: 'POST', body: '{}' }); paint(); } catch (e) { ev.disabled = false; ev.textContent = '↻ ' + e.message; }
            });
        };
        paint();
    },
    async trDetail(src) {
        const el = document.getElementById('tr-detail'); if (!el) return;
        el.innerHTML = '<div class="card" style="padding:20px;margin-top:14px;text-align:center"><span class="spinner"></span></div>';
        let d; try { d = await this.get('/track-record?source=' + encodeURIComponent(src)); } catch (e) { el.innerHTML = ''; return; }
        const td = 'padding:5px 7px;border-bottom:1px solid rgba(15,23,42,0.05);font-size:12px;text-align:right;white-space:nowrap';
        let h = '<div class="card" style="padding:14px 16px;margin-top:14px"><div class="section-title" style="margin:0 0 8px">' + this.e(d.label) + ' — recent picks</div>';
        if (!d.days.length) h += '<div style="color:var(--text-secondary);font-size:13px">No picks logged yet.</div>';
        d.days.forEach(day => {
            h += '<div style="font-weight:800;font-size:12.5px;margin:10px 0 4px">' + this.e(day.day) + ' <span style="font-weight:500;color:var(--text-secondary)">at ' + this.e(day.at) + ' · based on the ' + this.e(day.entry_date) + ' close</span></div>'
                + '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;min-width:560px"><tr style="font-size:10.5px;color:var(--text-secondary)"><td style="' + td + ';text-align:left">#</td><td style="' + td + ';text-align:left">Stock</td><td style="' + td + '">Entry</td><td style="' + td + '">1d</td><td style="' + td + '">3d</td><td style="' + td + '">5d</td><td style="' + td + '">10d</td><td style="' + td + '">best / worst in 3d</td></tr>'
                + day.picks.map(p => { const e = p.eval || {}; return '<tr><td style="' + td + ';text-align:left;color:var(--text-secondary)">' + p.rank + '</td><td style="' + td + ';text-align:left;font-weight:700">' + this.e(p.s) + (typeof app !== 'undefined' && app.stockLinks ? app.stockLinks(p.s) : '') + '</td><td style="' + td + '">' + (e.entry ? '₹' + Number(e.entry).toLocaleString('en-IN') : '—') + '</td>'
                    + ['r1', 'r3', 'r5', 'r10'].map(k => '<td style="' + td + ';color:' + this.col(e[k]) + '">' + (e[k] === undefined ? '<span style="color:var(--text-secondary)">…</span>' : this.pct(e[k], 1)) + '</td>').join('')
                    + '<td style="' + td + '">' + (e.up3 === undefined ? '…' : '<span style="color:var(--green)">' + this.pct(e.up3, 1) + '</span> / <span style="color:var(--red)">' + this.pct(e.dn3, 1) + '</span>') + '</td></tr>'; }).join('') + '</table></div>';
        });
        el.innerHTML = h + '<div style="font-size:11px;color:var(--text-secondary);margin-top:6px">… = not enough trading days yet.</div></div>';
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },

    // ── Swing Trades (2–3 days) ──
    async renderSwing(container) {
        const box = document.createElement('div'); box.id = 'sw-root';
        container.innerHTML = ''; container.appendChild(box);
        box.innerHTML = '<div style="margin-bottom:12px"><h2 style="margin:0 0 4px">🚀 Swing Trades <span style="font-weight:500;font-size:15px;color:var(--text-secondary)">· 2–3 day ideas</span></h2>'
            + '<div style="color:var(--text-secondary);font-size:13.5px;line-height:1.55;max-width:920px">Stocks with a real chance of +5–10% in 2–3 days: tight-range breakouts, leaders of the strongest sectors and gap-ups that held — boosted by futures buildup, delivery spikes, order wins and big deals. Every idea comes with entry, stop, target and <b>how often the same setup worked in the past</b>. Updated every evening after the close.</div></div>'
            + '<div id="sw-body"><div class="card" style="padding:30px;text-align:center;color:var(--text-secondary)"><span class="spinner"></span> Loading…</div></div>';
        let d;
        try { d = await this.get('/swing'); } catch (e) { document.getElementById('sw-body').innerHTML = '<div class="card" style="padding:18px;color:var(--red)">' + this.e(e.message) + '</div>'; return; }
        if (!document.getElementById('sw-body')) return;
        if (d.empty || !d.built) {
            document.getElementById('sw-body').innerHTML = '<div class="card" style="padding:24px;text-align:center;color:var(--text-secondary);font-size:13.5px"><span class="spinner"></span> Building the first list — downloading two years of daily prices for the Nifty 500 and replaying every setup. This takes a few minutes the first time; the page will refresh itself.</div>';
            setTimeout(() => { if (document.getElementById('sw-root')) this.renderSwing(container); }, 45000);
            return;
        }
        this._sw = d; this._swTab = this._swTab || 'picks';
        let cap = 500000, riskPct = 1;
        try { cap = +localStorage.getItem('mw_sw_cap') || cap; riskPct = +localStorage.getItem('mw_sw_risk') || riskPct; } catch (e) {}
        this._swCap = cap; this._swRisk = riskPct;
        this.paintSwing();
    },
    paintSwing() {
        const d = this._sw, body = document.getElementById('sw-body'); if (!d || !body) return;
        const T = this._swTab;
        const tab = (k, lab, n) => '<button class="sw-t" data-k="' + k + '" style="padding:7px 13px;border-radius:18px;font-weight:700;font-size:12.5px;cursor:pointer;border:1px solid ' + (T === k ? 'var(--text-accent);background:var(--text-accent);color:#fff' : 'var(--border-color);background:var(--bg-card);color:var(--text-secondary)') + '">' + lab + (n !== undefined ? ' <span style="opacity:.75">' + n + '</span>' : '') + '</button>';
        let h = '<div class="card" style="padding:12px 14px;margin-bottom:12px;display:flex;gap:14px;flex-wrap:wrap;align-items:flex-end">'
            + '<label style="font-size:12px;color:var(--text-secondary);display:grid;gap:4px">Your capital (₹)<input id="sw-cap" type="number" min="10000" step="10000" value="' + this._swCap + '" style="width:140px;padding:7px 9px;border:1px solid var(--border-color);border-radius:8px;background:var(--bg-card);color:var(--text-primary)"></label>'
            + '<label style="font-size:12px;color:var(--text-secondary);display:grid;gap:4px">Risk per trade (%)<input id="sw-risk" type="number" min="0.25" max="3" step="0.25" value="' + this._swRisk + '" style="width:90px;padding:7px 9px;border:1px solid var(--border-color);border-radius:8px;background:var(--bg-card);color:var(--text-primary)"></label>'
            + '<div style="font-size:12px;color:var(--text-secondary);flex:1;min-width:240px;line-height:1.5">Each idea shows how many shares to buy so that hitting the stop loses only <b>' + this._swRisk + '% (₹' + Math.round(this._swCap * this._swRisk / 100).toLocaleString('en-IN') + ')</b> of your capital. Built ' + this.e(d.built) + ' from the ' + this.e(d.session) + ' close' + (d.mood ? ' · market mood: <b>' + this.e(d.mood) + '</b>' + (d.mood !== 'good' ? ' (showing only the strongest ' + d.limit + ')' : '') : '') + '.</div></div>';
        h += '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px">' + tab('picks', '⭐ Top picks', d.picks.length) + tab('breakouts', '🚀 Breakouts', d.breakouts.length) + tab('ready', '🎯 Ready', d.ready.length)
            + tab('sectors', '🏆 Sectors & leaders') + tab('events', '⚡ Gaps & events', d.gaps.length + d.events.orders.length + d.events.deals.length) + tab('fno', '📊 F&O & delivery') + tab('odds', '🎲 Odds') + '</div>';
        if (T === 'picks') h += d.picks.length ? '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(330px,1fr));gap:12px">' + d.picks.map(r => this.swCard(r)).join('') + '</div>' : this.swEmpty('No stock passes all the checks today' + (d.mood && d.mood !== 'good' ? ' — in a weak market only the very strongest setups are shown, and sometimes there are none. That is the system protecting your capital.' : '.'));
        if (T === 'breakouts') h += this.swList(d.breakouts, 'No tight-range breakouts today.');
        if (T === 'ready') h += this.swList(d.ready, 'No stock is coiled just under its breakout level today.', 'These have not broken out yet: the entry is a buy-stop just above the range. If the price never gets there, there is no trade.');
        if (T === 'sectors') h += this.swSectors(d);
        if (T === 'events') h += this.swEvents(d);
        if (T === 'fno') h += this.swFno(d);
        if (T === 'odds') h += this.swOdds(d);
        h += '<div style="font-size:11px;color:var(--text-secondary);margin-top:14px;line-height:1.6">Only stocks that move at least 2% a day on average (ATR) qualify — a stock that moves 1% a day rarely makes 5–10% in three. Entries are at the close (breakouts, leaders, gaps) or a buy-stop above the range (ready). Stops sit under the range / 20-day average, capped at 1.5× ATR. Odds replay each setup on every Nifty 500 stock over the last two years: "+5% before stop" counts trades where the price touched +5% within 3 days without first hitting the stop. Past odds are a guide, not a promise. Not investment advice.</div>';
        body.innerHTML = h;
        body.querySelectorAll('.sw-t').forEach(b => b.addEventListener('click', () => { this._swTab = b.dataset.k; this.paintSwing(); }));
        const cap = document.getElementById('sw-cap'), rk = document.getElementById('sw-risk');
        const upd = () => { this._swCap = Math.max(10000, +cap.value || 500000); this._swRisk = Math.min(3, Math.max(0.25, +rk.value || 1)); try { localStorage.setItem('mw_sw_cap', this._swCap); localStorage.setItem('mw_sw_risk', this._swRisk); } catch (e) {} this.paintSwing(); };
        cap.addEventListener('change', upd); rk.addEventListener('change', upd);
        body.querySelectorAll('.sw-paper').forEach(b => b.addEventListener('click', () => this.swPaper(b.dataset.s)));
    },
    swEmpty(t) { return '<div class="card" style="padding:22px;text-align:center;color:var(--text-secondary);font-size:13.5px;line-height:1.6">' + this.e(t) + '</div>'; },
    swQty(r) { const risk = this._swCap * this._swRisk / 100, per = r.entry - r.stop; if (per <= 0) return 0; return Math.max(0, Math.min(Math.floor(risk / per), Math.floor(this._swCap / r.entry))); },
    swOddsTxt(r) {
        const o = r.stock_odds || r.odds;
        if (!o) return '<span style="color:var(--text-secondary)">Not enough history for this setup yet</span>';
        return '<b style="color:' + (o.win_pct >= 35 ? 'var(--green)' : o.win_pct >= 22 ? '#a16207' : 'var(--red)') + '">' + o.win_pct + '%</b> reached +5% before the stop within 3 days <span style="color:var(--text-secondary)">(' + (r.stock_odds ? 'this stock, ' + o.signals + ' past signals' : 'all stocks, ' + Number(o.signals).toLocaleString('en-IN') + ' past signals') + ')</span>';
    },
    swCard(r) {
        const q = this.swQty(r), rs = v => '₹' + Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 });
        const pc = (a) => ((a / r.entry - 1) * 100);
        const lk = typeof app !== 'undefined' && app.stockLinks ? app.stockLinks(r.symbol) : '';
        return '<div class="card" style="padding:14px 16px;margin:0;display:flex;flex-direction:column">'
            + '<div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start"><div><div style="font-weight:800;font-size:16px">' + (r.rank ? '<span style="color:var(--text-secondary);font-size:13px">#' + r.rank + '</span> ' : '') + this.e(r.symbol) + lk + '</div>'
            + '<div style="font-size:11.5px;color:var(--text-secondary)">' + this.e(r.name || '') + ' · ' + this.e(r.industry) + (r.sector_rank ? ' (#' + r.sector_rank + ' sector)' : '') + '</div></div>'
            + '<div style="text-align:right"><div style="font-size:11px;font-weight:800;padding:3px 9px;border-radius:10px;background:rgba(79,70,229,0.08);color:var(--text-accent);white-space:nowrap">' + this.e(r.setup_label) + '</div><div style="font-size:11px;color:var(--text-secondary);margin-top:3px">score ' + r.score + '</div></div></div>'
            + '<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-top:10px;font-size:12px">'
            + '<div><div style="color:var(--text-secondary);font-size:10.5px">' + (r.buy_stop ? 'BUY ABOVE' : 'ENTRY') + '</div><b>' + rs(r.entry) + '</b><div style="font-size:10.5px;color:var(--text-secondary)">now ' + rs(r.price) + ' <span style="color:' + this.col(r.chg) + '">' + this.pct(r.chg, 1) + '</span></div></div>'
            + '<div><div style="color:var(--text-secondary);font-size:10.5px">STOP</div><b style="color:var(--red)">' + rs(r.stop) + '</b><div style="font-size:10.5px;color:var(--red)">−' + r.risk_pct.toFixed(1) + '%</div></div>'
            + '<div><div style="color:var(--text-secondary);font-size:10.5px">TARGET</div><b style="color:var(--green)">' + rs(r.target) + '</b><div style="font-size:10.5px;color:var(--green)">+' + pc(r.target).toFixed(1) + '%</div></div>'
            + '<div><div style="color:var(--text-secondary);font-size:10.5px">STRETCH</div><b style="color:var(--green)">' + rs(r.target2) + '</b><div style="font-size:10.5px;color:var(--green)">+10%</div></div></div>'
            + '<div style="font-size:12px;margin-top:8px;line-height:1.5">🎲 ' + this.swOddsTxt(r) + '</div>'
            + '<ul style="margin:8px 0 0;padding-left:18px;font-size:12px;line-height:1.55">' + r.reasons.map(x => '<li>' + this.e(x) + '</li>').join('') + '</ul>'
            + '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:auto;padding-top:10px;flex-wrap:wrap"><span style="font-size:12px">Buy <b>' + q.toLocaleString('en-IN') + '</b> shares <span style="color:var(--text-secondary)">(' + rs(Math.round(q * r.entry)) + ' · moves ' + r.atr_pct + '%/day)</span></span>'
            + '<button class="btn sw-paper" data-s="' + this.e(r.symbol) + '" style="padding:6px 12px;font-size:12px">📝 Paper trade</button></div></div>';
    },
    swList(rows, empty, note) {
        if (!rows.length) return this.swEmpty(empty);
        return (note ? '<div style="font-size:12.5px;color:var(--text-secondary);margin-bottom:10px">' + this.e(note) + '</div>' : '') + '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(330px,1fr));gap:12px">' + rows.map(r => this.swCard(r)).join('') + '</div>';
    },
    swSectors(d) {
        const td = 'padding:7px 8px;border-bottom:1px solid rgba(15,23,42,0.06);font-size:12.5px;text-align:right;white-space:nowrap';
        const mx = Math.max(1, ...d.sectors.map(s => Math.abs(s.score)));
        let h = '<div class="card" style="padding:14px 16px"><div class="section-title" style="margin:0 0 4px">Sector strength this week</div><div style="font-size:12px;color:var(--text-secondary);margin-bottom:8px">Median move of each industry\'s Nifty 500 stocks versus Nifty (5 days: ' + this.pct(d.nifty.r5, 1) + ', 20 days: ' + this.pct(d.nifty.r20, 1) + '). Money rotates sector by sector — leaders of the top sectors make the biggest short-term moves.</div>'
            + '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;min-width:680px"><thead><tr style="font-size:11px;color:var(--text-secondary)"><th style="' + td + ';text-align:left">#</th><th style="' + td + ';text-align:left">Industry</th><th style="' + td + ';text-align:left">Strength</th><th style="' + td + '">5 days vs Nifty</th><th style="' + td + '">20 days vs Nifty</th><th style="' + td + '">Stocks rising</th><th style="' + td + ';text-align:left">Leaders</th></tr></thead><tbody>';
        d.sectors.forEach(s => {
            h += '<tr' + (s.rank <= 3 ? ' style="background:rgba(22,163,74,0.05)"' : '') + '><td style="' + td + ';text-align:left;font-weight:800">' + s.rank + '</td><td style="' + td + ';text-align:left;font-weight:700">' + this.e(s.industry) + ' <span style="font-weight:500;color:var(--text-secondary);font-size:11px">' + s.stocks + '</span></td>'
                + '<td style="' + td + ';text-align:left"><span style="display:inline-block;height:8px;border-radius:4px;width:' + Math.round(Math.abs(s.score) / mx * 90) + 'px;background:' + (s.score >= 0 ? 'var(--green)' : 'var(--red)') + ';opacity:.75"></span></td>'
                + '<td style="' + td + ';color:' + this.col(s.vs_nifty5) + '">' + this.pct(s.vs_nifty5, 1) + '</td><td style="' + td + ';color:' + this.col(s.vs_nifty20) + '">' + this.pct(s.vs_nifty20, 1) + '</td><td style="' + td + '">' + s.rising + '%</td>'
                + '<td style="' + td + ';text-align:left;font-size:11.5px">' + s.leaders.map(x => this.e(x)).join(', ') + '</td></tr>';
        });
        h += '</tbody></table></div></div>';
        if (d.leaders.length) h += '<div class="section-title" style="margin:16px 0 8px">🏆 Leaders inside the top-3 sectors</div>' + this.swList(d.leaders, '');
        return h;
    },
    swEvents(d) {
        let h = '<div class="section-title" style="margin:0 0 8px">⚡ Gap-ups that held (last 3 sessions)</div><div style="font-size:12.5px;color:var(--text-secondary);margin-bottom:10px">A 4%+ gap on twice the normal volume that hasn\'t been filled — often results or big news. Stocks that gap up on results tend to keep drifting up for days ("post-results drift").</div>' + this.swList(d.gaps, 'No qualifying gap-ups in the last 3 sessions.');
        const td = 'padding:6px 8px;border-bottom:1px solid rgba(15,23,42,0.06);font-size:12.5px;text-align:left';
        h += '<div class="card" style="padding:14px 16px;margin-top:14px"><div class="section-title" style="margin:0 0 8px">📃 Fresh order wins (NSE filings, last 4 days)</div>'
            + (d.events.orders.length ? '<table style="width:100%;border-collapse:collapse">' + d.events.orders.map(o => '<tr><td style="' + td + ';font-weight:800;white-space:nowrap">' + this.e(o.symbol) + '</td><td style="' + td + ';white-space:nowrap;color:var(--text-secondary)">' + this.e(o.date) + '</td><td style="' + td + '">' + (o.link ? '<a href="' + this.e(o.link) + '" target="_blank" rel="noopener">' + this.e(o.text || 'filing') + '</a>' : this.e(o.text)) + '</td></tr>').join('') + '</table>' : '<div style="color:var(--text-secondary);font-size:13px">None in the last 4 days.</div>') + '</div>';
        h += '<div class="card" style="padding:14px 16px;margin-top:14px"><div class="section-title" style="margin:0 0 8px">🤝 Big bulk / block BUY deals (₹5 Cr+)</div>'
            + (d.events.deals.length ? '<table style="width:100%;border-collapse:collapse">' + d.events.deals.map(o => '<tr><td style="' + td + ';font-weight:800">' + this.e(o.symbol) + '</td><td style="' + td + '">' + this.e(o.client) + '</td><td style="' + td + ';white-space:nowrap">₹' + o.value_cr + ' Cr @ ' + o.price + '</td><td style="' + td + ';color:var(--text-secondary)">' + this.e(o.kind) + ' · ' + this.e(o.day) + '</td></tr>').join('') + '</table>' : '<div style="color:var(--text-secondary);font-size:13px">None found (NSE publishes these after the close).</div>') + '</div>';
        return h + '<div style="font-size:11px;color:var(--text-secondary);margin-top:8px">Promoter / insider buying needs NSE\'s live website, which blocks our server, so it isn\'t included.</div>';
    },
    swFno(d) {
        const td = 'padding:6px 8px;border-bottom:1px solid rgba(15,23,42,0.06);font-size:12.5px;text-align:right;white-space:nowrap';
        const tbl = (rows, cols) => rows.length ? '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse"><tr style="font-size:11px;color:var(--text-secondary)">' + cols.map(c => '<td style="' + td + ';' + (c[2] || '') + '">' + c[0] + '</td>').join('') + '</tr>' + rows.map(r => '<tr>' + cols.map(c => '<td style="' + td + ';' + (c[2] || '') + '">' + c[1](r) + '</td>').join('') + '</tr>').join('') + '</table></div>' : '<div style="color:var(--text-secondary);font-size:13px">No data yet (NSE publishes its files around 6–7 PM).</div>';
        const lab = l => '<b style="color:' + (l === 'Long buildup' || l === 'Short covering' ? 'var(--green)' : 'var(--red)') + '">' + this.e(l) + '</b>';
        let h = '<div class="card" style="padding:14px 16px"><div class="section-title" style="margin:0 0 4px">Futures: where the big money is adding (' + this.e(d.fno.date || '—') + ')</div><div style="font-size:12px;color:var(--text-secondary);margin-bottom:8px">Price up + open interest up = long buildup (new buyers). Price up + OI down = short covering (sellers running). Both are bullish for the next few days.</div>'
            + tbl(d.fno.long, [['Stock', r => '<b>' + this.e(r.symbol) + '</b>', 'text-align:left'], ['Signal', r => lab(r.label), 'text-align:left'], ['Futures price', r => '<span style="color:' + this.col(r.price_chg) + '">' + this.pct(r.price_chg, 1) + '</span>'], ['Futures OI', r => this.pct(r.oi_chg, 1)], ['PCR', r => r.pcr === null ? '—' : r.pcr]]) + '</div>';
        h += '<div class="card" style="padding:14px 16px;margin-top:14px"><div class="section-title" style="margin:0 0 4px">Unusual call buying (fresh call OI above the price)</div>'
            + tbl(d.fno.calls, [['Stock', r => '<b>' + this.e(r.symbol) + '</b>', 'text-align:left'], ['Strike', r => r.top_call.strike], ['New call OI', r => Number(r.top_call.chg).toLocaleString('en-IN')], ['Total at strike', r => Number(r.top_call.oi).toLocaleString('en-IN')], ['Futures', r => '<span style="color:' + this.col(r.price_chg) + '">' + this.pct(r.price_chg, 1) + '</span>']]) + '</div>';
        h += '<div class="card" style="padding:14px 16px;margin-top:14px"><div class="section-title" style="margin:0 0 4px">Delivery spikes (' + this.e(d.delivery.date || '—') + ')</div><div style="font-size:12px;color:var(--text-secondary);margin-bottom:8px">Shares actually taken into demat at 2× or more their 20-day average, on an up day — genuine buying rather than intraday trading.</div>'
            + tbl(d.delivery.rows, [['Stock', r => '<b>' + this.e(r.symbol) + '</b>', 'text-align:left'], ['Delivery vs 20-day avg', r => r.times + '×'], ['Delivered', r => r.deliv_pct + '%'], ['Price', r => '<span style="color:' + this.col(r.price_chg) + '">' + this.pct(r.price_chg, 1) + '</span>']]) + '</div>';
        if (d.fno.short.length) h += '<div class="card" style="padding:14px 16px;margin-top:14px"><div class="section-title" style="margin:0 0 4px">Avoid going long: short buildup / long unwinding</div>' + tbl(d.fno.short, [['Stock', r => '<b>' + this.e(r.symbol) + '</b>', 'text-align:left'], ['Signal', r => lab(r.label), 'text-align:left'], ['Futures price', r => this.pct(r.price_chg, 1)], ['Futures OI', r => this.pct(r.oi_chg, 1)]]) + '</div>';
        return h;
    },
    swOdds(d) {
        const td = 'padding:8px 8px;border-bottom:1px solid rgba(15,23,42,0.06);font-size:13px;text-align:right';
        const name = { breakout: '🚀 Tight-range breakout', ready: '🎯 Ready (once it breaks out)', leader: '🏆 Sector leader', gap: '⚡ Gap-up that held' };
        let h = '<div class="card" style="padding:14px 16px"><div class="section-title" style="margin:0 0 4px">How each setup did over the last two years</div><div style="font-size:12.5px;color:var(--text-secondary);margin-bottom:8px;line-height:1.5">Every time the setup appeared on a Nifty 500 stock, we checked the next 3 days: did it touch +5% before the stop? A setup with 35% wins and a 2:1 reward-to-risk is profitable over many trades even though most trades don\'t reach the target — <b>cutting losers at the stop is what makes it work</b>.</div>'
            + '<table style="width:100%;border-collapse:collapse"><tr style="font-size:11px;color:var(--text-secondary)"><td style="' + td + ';text-align:left">Setup</td><td style="' + td + '">Past signals</td><td style="' + td + '">+5% before stop</td><td style="' + td + '">Stopped out</td><td style="' + td + '">Neither (3 days)</td><td style="' + td + '">Avg 3-day return</td></tr>';
        ['breakout', 'ready', 'leader', 'gap'].forEach(k => {
            const o = d.odds[k];
            h += '<tr><td style="' + td + ';text-align:left;font-weight:700">' + name[k] + '</td>' + (o ? '<td style="' + td + '">' + Number(o.signals).toLocaleString('en-IN') + '</td><td style="' + td + ';font-weight:800;color:var(--green)">' + o.win_pct + '%</td><td style="' + td + ';color:var(--red)">' + o.stop_pct + '%</td><td style="' + td + '">' + (100 - o.win_pct - o.stop_pct) + '%</td><td style="' + td + ';color:' + this.col(o.avg_r3) + '">' + this.pct(o.avg_r3) + '</td>' : '<td colspan="5" style="' + td + ';color:var(--text-secondary)">not enough past signals yet</td>') + '</tr>';
        });
        return h + '</table></div><div style="font-size:11.5px;color:var(--text-secondary);margin-top:8px">The Scanner Track Record page will show how this page\'s own picks actually did, starting from today.</div>';
    },
    swPaper(sym) {
        const all = [].concat(this._sw.picks, this._sw.breakouts, this._sw.ready, this._sw.leaders, this._sw.gaps), r = all.find(x => x.symbol === sym); if (!r) return;
        const q = this.swQty(r);
        try { localStorage.setItem('mw_paper_prefill', JSON.stringify({ at: Date.now(), seg: 'EQ', symbol: r.symbol, qty: q || 1, sl: r.stop, target: r.target, limit: r.buy_stop ? r.entry : null, product: 'CNC' })); } catch (e) {}
        location.hash = '#paper';
    },

    // ── System Health (admin) ──
    async renderHealth(container) {
        container.innerHTML = '<div style="margin-bottom:12px"><h2 style="margin:0 0 4px">🩺 System Health</h2><div style="color:var(--text-secondary);font-size:13.5px">Every background job: when it last worked, any error, and whether it is overdue. Failures are also sent to your Telegram once it is set up.</div></div><div id="hl-body"><div class="card" style="padding:30px;text-align:center"><span class="spinner"></span></div></div>';
        let d; try { d = await this.get('/health'); } catch (e) { document.getElementById('hl-body').innerHTML = '<div class="card" style="padding:18px;color:var(--red)">' + this.e(e.message) + '</div>'; return; }
        const S = { ok: ['✅', 'Working', 'var(--green)'], failing: ['❌', 'Failing', 'var(--red)'], late: ['⏰', 'Overdue', '#b45309'], unknown: ['…', 'No run yet', 'var(--text-secondary)'] };
        const ago = m => m === null || m === undefined ? '' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' days ago';
        const td = 'padding:9px 8px;border-bottom:1px solid rgba(15,23,42,0.06);font-size:12.5px;vertical-align:top;text-align:left';
        const bad = d.jobs.filter(j => j.state === 'failing' || j.state === 'late').length;
        let h = '<div class="card" style="padding:14px 16px"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center"><div style="font-weight:800;font-size:15px;color:' + (bad ? 'var(--red)' : 'var(--green)') + '">' + (bad ? '⚠️ ' + bad + ' job' + (bad > 1 ? 's need' : ' needs') + ' attention' : '✅ All jobs that should have run are working') + '</div>'
            + '<div style="display:flex;gap:8px;align-items:center;font-size:12px;color:var(--text-secondary)">Checked ' + this.e(d.now) + ' · Telegram alerts: ' + (d.telegram ? '<b style="color:var(--green)">on</b>' : '<b>off</b>') + '<button class="btn hl-tg" id="hl-tg" data-t="admin" style="padding:5px 10px;font-size:12px">Test my chat</button><button class="btn hl-tg" data-t="channel" style="padding:5px 10px;font-size:12px">Test channel</button><button class="btn hl-tg" data-t="global" style="padding:5px 10px;font-size:12px">Post global snapshot now</button><button class="btn hl-tg" data-t="gann" style="padding:5px 10px;font-size:12px">Post Gann angle levels now</button><button class="btn hl-tg" data-t="weekend" style="padding:5px 10px;font-size:12px">Post weekend wrap now</button><button class="btn hl-tg" data-t="recap" style="padding:5px 10px;font-size:12px">Post daily recap now</button></div></div>'
            + '<div style="overflow-x:auto;margin-top:10px"><table style="width:100%;border-collapse:collapse;min-width:720px"><thead><tr style="font-size:11px;color:var(--text-secondary)"><th style="' + td + '">Job</th><th style="' + td + '">Status</th><th style="' + td + '">Last success</th><th style="' + td + '">Last result / error</th><th style="' + td + '">Runs</th></tr></thead><tbody>';
        d.jobs.forEach(j => {
            const s = S[j.state] || S.unknown;
            h += '<tr><td style="' + td + '"><b>' + this.e(j.label) + '</b><div style="font-size:11px;color:var(--text-secondary)">' + this.e(j.when) + '</div></td>'
                + '<td style="' + td + ';color:' + s[2] + ';font-weight:800;white-space:nowrap">' + s[0] + ' ' + s[1] + '</td>'
                + '<td style="' + td + ';white-space:nowrap">' + (j.last_ok ? this.e(j.last_ok.slice(5, 16)) + '<div style="font-size:11px;color:var(--text-secondary)">' + ago(j.age_min) + '</div>' : '—') + '</td>'
                + '<td style="' + td + '">' + (j.state === 'failing' || (j.last_error && (!j.last_ok || j.last_error_at > j.last_ok)) ? '<span style="color:var(--red)">' + this.e(j.last_error) + '</span>' : this.e(j.note || '')) + '</td>'
                + '<td style="' + td + ';white-space:nowrap">' + j.runs + (j.fails ? ' <span style="color:var(--red)">(' + j.fails + ' failed)</span>' : '') + '</td></tr>';
        });
        h += '</tbody></table></div><div style="font-size:11px;color:var(--text-secondary);margin-top:8px;line-height:1.6">"Overdue" is only flagged when a job should have run by now (market-hours jobs during market hours).</div></div>';
        document.getElementById('hl-body').innerHTML = h;
        document.querySelectorAll('.hl-tg').forEach(btn => btn.addEventListener('click', async ev => {
            const b = ev.currentTarget; b.disabled = true;
            try { const r = b.dataset.t === 'gann' ? await this.get('/health/post-gann', { method: 'POST', body: '{}' }) : b.dataset.t === 'weekend' ? await this.get('/health/post-weekend', { method: 'POST', body: '{}' }) : b.dataset.t === 'recap' ? await this.get('/health/post-recap', { method: 'POST', body: '{}' }) : await this.get('/health/test-telegram', { method: 'POST', body: JSON.stringify({ target: b.dataset.t }) }); b.textContent = (r.ok ? '✅ ' : '⚠️ ') + r.message; }
            catch (e) { b.textContent = '⚠️ ' + e.message; }
        }));
    },
};
