// Market mood banner, Scanner Track Record and System Health pages.
const Insights = {
    MOOD_ROUTES: new Set(['screener', 'master', 'smallmid', 'microcap', 'gems', 'multibagger', 'daytrader', 'chartink', 'wyckoff', 'radar', 'overview', 'track', 'swing']),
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
        if (!this.MOOD_ROUTES.has(route) || !container) return;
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

    // ── System Health (admin) ──
    async renderHealth(container) {
        container.innerHTML = '<div style="margin-bottom:12px"><h2 style="margin:0 0 4px">🩺 System Health</h2><div style="color:var(--text-secondary);font-size:13.5px">Every background job: when it last worked, any error, and whether it is overdue. Failures are also sent to your Telegram once it is set up.</div></div><div id="hl-body"><div class="card" style="padding:30px;text-align:center"><span class="spinner"></span></div></div>';
        let d; try { d = await this.get('/health'); } catch (e) { document.getElementById('hl-body').innerHTML = '<div class="card" style="padding:18px;color:var(--red)">' + this.e(e.message) + '</div>'; return; }
        const S = { ok: ['✅', 'Working', 'var(--green)'], failing: ['❌', 'Failing', 'var(--red)'], late: ['⏰', 'Overdue', '#b45309'], unknown: ['…', 'No run yet', 'var(--text-secondary)'] };
        const ago = m => m === null || m === undefined ? '' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' days ago';
        const td = 'padding:9px 8px;border-bottom:1px solid rgba(15,23,42,0.06);font-size:12.5px;vertical-align:top;text-align:left';
        const bad = d.jobs.filter(j => j.state === 'failing' || j.state === 'late').length;
        let h = '<div class="card" style="padding:14px 16px"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center"><div style="font-weight:800;font-size:15px;color:' + (bad ? 'var(--red)' : 'var(--green)') + '">' + (bad ? '⚠️ ' + bad + ' job' + (bad > 1 ? 's need' : ' needs') + ' attention' : '✅ All jobs that should have run are working') + '</div>'
            + '<div style="display:flex;gap:8px;align-items:center;font-size:12px;color:var(--text-secondary)">Checked ' + this.e(d.now) + ' · Telegram alerts: ' + (d.telegram ? '<b style="color:var(--green)">on</b>' : '<b>off</b>') + '<button class="btn" id="hl-tg" style="padding:5px 10px;font-size:12px">Send test</button></div></div>'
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
        document.getElementById('hl-tg').addEventListener('click', async ev => {
            const b = ev.target; b.disabled = true;
            try { const r = await this.get('/health/test-telegram', { method: 'POST', body: '{}' }); b.textContent = r.message; }
            catch (e) { b.textContent = e.message; }
        });
    },
};
