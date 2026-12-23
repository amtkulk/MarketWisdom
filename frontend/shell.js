// Site shell: menu icons and sections, light/dark theme, header stock search (Ctrl+K), mobile tab bar,
// in-site stock chart popup, and table upgrades (sort, CSV, sticky header). Loaded on every page.
window.Shell = {
    // ── icons (24×24, stroked; Lucide-style) ──
    I: {
        home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/>',
        globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18z"/>',
        grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
        flag: '<path d="M5 21V4"/><path d="M5 4h12l-2.5 4L17 12H5"/>',
        wallet: '<rect x="3" y="6" width="18" height="14" rx="2"/><path d="M3 10h18"/><path d="M16 15h2"/><path d="M6 6l9-3 1 3"/>',
        building: '<rect x="5" y="3" width="14" height="18" rx="1.5"/><path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2"/>',
        trend: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
        radar: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><path d="M12 12l6-6"/>',
        compass: '<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>',
        star: '<path d="M12 3l2.8 5.8 6.2.9-4.5 4.4 1.1 6.3L12 17.5l-5.6 2.9 1.1-6.3L3 9.7l6.2-.9z"/>',
        bars: '<path d="M3 21h18"/><path d="M6 17v-6M11 17V5M16 17v-9M21 17v-3"/>',
        file: '<path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4"/><path d="M9 12h6M9 16h6"/>',
        car: '<path d="M5 15l1.6-5h10.8L19 15"/><rect x="3" y="15" width="18" height="4" rx="1.5"/><circle cx="7.5" cy="19.5" r="1.5"/><circle cx="16.5" cy="19.5" r="1.5"/>',
        wave: '<path d="M3 16c3 0 3-8 6-8s3 8 6 8 3-8 6-8"/>',
        zap: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
        target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
        filter: '<path d="M3 4h18l-7 8v6l-4 2v-8z"/>',
        trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4"/><path d="M12 13v4M9 21h6M10 17h4v4"/>',
        gem: '<path d="M6 3h12l3 6-9 12L3 9z"/><path d="M3 9h18M9 3l3 6 3-6"/>',
        search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.5-4.5"/>',
        layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
        list: '<path d="M10 6h11M10 12h11M10 18h11"/><path d="m3 6 1.5 1.5L7 5M3 12l1.5 1.5L7 11M3 18l1.5 1.5L7 17"/>',
        paper: '<path d="M4 4h12l4 4v12H4z"/><path d="m8 13 3 3 5-6"/>',
        bot: '<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 4v4M9 14h.01M15 14h.01"/>',
        spark: '<path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="m19 16 .6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6z"/>',
        send: '<path d="M21 3 3 10.5l7 2.5 2.5 7z"/><path d="M10 13 21 3"/>',
        news: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h10M7 12h10M7 16h6"/>',
        shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
        users: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-3.5 2.7-6 6-6s6 2.5 6 6"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14c2 .7 3 2.8 3 6"/>',
        pulse: '<path d="M3 12h4l2-5 4 10 2-5h6"/>',
        moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
        sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
        menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
        x: '<path d="M6 6l12 12M18 6 6 18"/>',
        chart: '<path d="M3 3v18h18"/><path d="M8 15V9M8 9V7M13 17v-5M13 12v-2M18 13V6M18 6V4"/><rect x="6.5" y="9" width="3" height="6" rx=".5"/><rect x="11.5" y="10" width="3" height="5" rx=".5"/><rect x="16.5" y="6" width="3" height="7" rx=".5"/>',
    },
    ico(name, size) {
        const p = this.I[name];
        return p ? '<svg class="ico" width="' + (size || 18) + '" height="' + (size || 18) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>' : '';
    },
    esc(t) { return String(t === null || t === undefined ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); },

    init() {
        document.querySelectorAll('[data-i]').forEach(el => { el.innerHTML = this.ico(el.dataset.i); });
        this.setupSections();
        this.setupTheme();
        this.setupSearch();
        this.setupTabbar();
        this.watchTables();
    },

    // ── menu sections: click a heading to fold it; remembered per browser ──
    setupSections() {
        let folded = {};
        try { folded = JSON.parse(localStorage.getItem('mw_nav_folded') || '{}'); } catch (e) {}
        document.querySelectorAll('.nav-sec').forEach(sec => {
            const h = sec.querySelector('.nav-sec-h'), key = sec.dataset.sec;
            const set = f => { sec.classList.toggle('folded', f); h.setAttribute('aria-expanded', f ? 'false' : 'true'); };
            set(!!folded[key]);
            h.addEventListener('click', () => {
                const f = !sec.classList.contains('folded');
                set(f); folded[key] = f;
                try { localStorage.setItem('mw_nav_folded', JSON.stringify(folded)); } catch (e) {}
            });
        });
    },
    // hide a section whose every link is hidden (e.g. Scanners for non-admins)
    paintSections() {
        document.querySelectorAll('.nav-sec').forEach(sec => {
            const any = [...sec.querySelectorAll('.nav-btn')].some(a => a.style.display !== 'none');
            sec.style.display = any ? '' : 'none';
        });
    },

    // ── light / dark ──
    theme() { return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'; },
    setupTheme() {
        const b = document.getElementById('theme-toggle'); if (!b) return;
        const paint = () => { const d = this.theme() === 'dark'; b.innerHTML = this.ico(d ? 'sun' : 'moon', 19); b.title = d ? 'Light mode' : 'Dark mode'; b.setAttribute('aria-label', b.title); };
        paint();
        b.addEventListener('click', () => {
            const next = this.theme() === 'dark' ? 'light' : 'dark';
            document.documentElement.setAttribute('data-theme', next);
            try { localStorage.setItem('mw_theme', next); } catch (e) {}
            const m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = next === 'dark' ? '#0b1220' : '#ffffff';
            paint();
            window.dispatchEvent(new CustomEvent('mw-theme-changed'));
        });
    },

    // ── header stock search (Ctrl+K or /) ──
    setupSearch() {
        const box = document.getElementById('stock-search'), inp = document.getElementById('stock-search-input'), list = document.getElementById('stock-search-list');
        if (!box || !inp || !list) return;
        let t = null, items = [], sel = -1, last = '';
        const close = () => { list.hidden = true; sel = -1; };
        const paint = () => {
            if (!items.length) { list.innerHTML = '<div class="ss-empty">' + (inp.value.trim() ? 'No NSE stock matches “' + this.esc(inp.value.trim()) + '”.' : 'Type a company name or NSE symbol') + '</div>'; list.hidden = false; return; }
            list.innerHTML = items.map((r, i) => '<div class="ss-row' + (i === sel ? ' sel' : '') + '" data-i="' + i + '"><span class="ss-sym">' + this.esc(r.symbol) + '</span><span class="ss-name">' + this.esc(r.name !== r.symbol ? r.name : '') + '</span>'
                + '<button class="ss-chart" data-c="' + i + '" title="Chart">' + this.ico('chart', 16) + '</button></div>').join('');
            list.hidden = false;
        };
        const go = (i, chart) => {
            const r = items[i]; if (!r) return;
            close(); inp.value = ''; inp.blur(); box.classList.remove('open');
            if (chart) this.chart(r.symbol); else app.openStock(r.symbol);
        };
        const query = async () => {
            const q = inp.value.trim(); if (q === last) return; last = q;
            if (!q) { items = []; close(); return; }
            try {
                const r = await fetch(API_BASE_URL + '/stock-search?q=' + encodeURIComponent(q));
                const d = await r.json();
                if (inp.value.trim() !== q) return;
                items = d.results || []; sel = items.length ? 0 : -1; paint();
            } catch (e) { items = []; paint(); }
        };
        inp.addEventListener('input', () => { clearTimeout(t); t = setTimeout(query, 140); });
        inp.addEventListener('focus', () => { box.classList.add('open'); if (inp.value.trim()) paint(); });
        inp.addEventListener('keydown', e => {
            if (e.key === 'ArrowDown') { sel = Math.min(items.length - 1, sel + 1); paint(); e.preventDefault(); }
            else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); paint(); e.preventDefault(); }
            else if (e.key === 'Enter') { if (sel >= 0) go(sel, false); else if (inp.value.trim()) { items = [{ symbol: inp.value.trim().toUpperCase(), name: '' }]; go(0, false); } e.preventDefault(); }
            else if (e.key === 'Escape') { close(); inp.blur(); box.classList.remove('open'); }
        });
        list.addEventListener('mousedown', e => {
            e.preventDefault();
            const c = e.target.closest('[data-c]'); if (c) return go(+c.dataset.c, true);
            const row = e.target.closest('.ss-row'); if (row) go(+row.dataset.i, false);
        });
        inp.addEventListener('blur', () => setTimeout(() => { close(); box.classList.remove('open'); }, 120));
        document.addEventListener('keydown', e => {
            const typing = /INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName || '');
            if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') || (e.key === '/' && !typing)) { e.preventDefault(); this.openSearch(); }
        });
        const kb = document.getElementById('ss-kbd'); if (kb) kb.textContent = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K';
    },
    openSearch() {
        const box = document.getElementById('stock-search'), inp = document.getElementById('stock-search-input');
        if (!box || !inp) return;
        box.classList.add('open'); inp.focus();
    },

    // ── mobile bottom tab bar ──
    setupTabbar() {
        const bar = document.getElementById('tabbar'); if (!bar) return;
        bar.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', e => {
            const t = b.dataset.tab;
            if (t === 'search') { e.preventDefault(); this.openSearch(); return; }
            if (t === 'menu') { e.preventDefault(); const tg = document.getElementById('menu-toggle'); if (tg) tg.click(); return; }
        }));
        const mark = () => {
            const r = window.location.hash.replace('#', '') || 'home';
            bar.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === r));
        };
        window.addEventListener('hashchange', mark); mark();
    },

    // ── stock chart popup (TradingView Lightweight Charts, loaded on first use) ──
    _lib: null,
    _loadLib() {
        if (window.LightweightCharts) return Promise.resolve();
        return this._lib = this._lib || new Promise((res, rej) => {
            const s = document.createElement('script');
            s.src = 'vendor/lightweight-charts.js?v=' + String(app.VERSION).replace(/^v/, '');
            s.onload = res; s.onerror = () => { this._lib = null; rej(new Error('Could not load the chart — check your connection.')); };
            document.head.appendChild(s);
        });
    },
    async chart(sym, rng) {
        sym = String(sym || '').toUpperCase(); rng = rng || '1y';
        let ov = document.getElementById('mw-chart');
        if (!ov) {
            ov = document.createElement('div'); ov.id = 'mw-chart'; ov.className = 'mw-modal';
            ov.addEventListener('click', e => { if (e.target === ov) this.closeChart(); });
            document.body.appendChild(ov);
            this._esc = e => { if (e.key === 'Escape') this.closeChart(); };
            document.addEventListener('keydown', this._esc);
        }
        const tv = 'https://www.tradingview.com/chart/?symbol=' + (/^\d{6}$/.test(sym) ? 'BSE:' : 'NSE:') + encodeURIComponent(sym.replace(/[^A-Z0-9]/g, '_'));
        ov.innerHTML = '<div class="mw-modal-box chart-box"><div class="chart-head"><div><b style="font-size:17px">' + this.esc(sym) + '</b> <span id="mwc-last" class="muted"></span></div>'
            + '<div class="chart-ranges">' + ['3m', '6m', '1y', '3y', '5y'].map(r => '<button data-r="' + r + '" class="' + (r === rng ? 'on' : '') + '">' + r.toUpperCase() + '</button>').join('') + '</div>'
            + '<div style="display:flex;gap:6px;align-items:center"><a class="stk-link" href="' + tv + '" target="_blank" rel="noopener">TradingView ↗</a><button class="icon-btn" id="mwc-x" aria-label="Close">' + this.ico('x', 18) + '</button></div></div>'
            + '<div id="mwc-legend" class="chart-legend"><span style="color:#f59e0b">— 50-day avg</span> <span style="color:#8b5cf6">— 200-day avg</span></div>'
            + '<div id="mwc-plot" class="chart-plot"><div class="chart-msg"><span class="spinner"></span> Loading ' + this.esc(sym) + '…</div></div>'
            + '<div class="muted" style="font-size:11px;margin-top:6px">Daily candles from Yahoo Finance (may be delayed). Charts by TradingView Lightweight Charts™.</div></div>';
        ov.style.display = 'flex';
        ov.querySelector('#mwc-x').onclick = () => this.closeChart();
        ov.querySelectorAll('[data-r]').forEach(b => b.onclick = () => this.chart(sym, b.dataset.r));
        const plot = ov.querySelector('#mwc-plot');
        try {
            const [_, r] = await Promise.all([this._loadLib(), fetch(API_BASE_URL + '/chart?symbol=' + encodeURIComponent(sym) + '&range=' + rng)]);
            const d = await r.json();
            if (!r.ok || !d.candles) throw new Error(d.error || 'No data');
            if (!document.getElementById('mwc-plot')) return;
            plot.innerHTML = '';
            const dark = this.theme() === 'dark';
            const fg = dark ? '#cbd5e1' : '#334155', grid = dark ? 'rgba(148,163,184,0.10)' : 'rgba(15,23,42,0.06)';
            const ch = LightweightCharts.createChart(plot, { autoSize: true, layout: { background: { color: 'transparent' }, textColor: fg, fontFamily: 'Inter, sans-serif' },
                grid: { vertLines: { color: grid }, horzLines: { color: grid } }, rightPriceScale: { borderVisible: false }, timeScale: { borderVisible: false },
                crosshair: { mode: 0 } });
            const cs = ch.addCandlestickSeries({ upColor: '#16a34a', downColor: '#dc2626', wickUpColor: '#16a34a', wickDownColor: '#dc2626', borderVisible: false });
            cs.setData(d.candles);
            const vol = ch.addHistogramSeries({ priceFormat: { type: 'volume' }, priceScaleId: 'v', lastValueVisible: false, priceLineVisible: false });
            ch.priceScale('v').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
            vol.setData(d.candles.map(c => ({ time: c.time, value: c.volume, color: c.close >= c.open ? 'rgba(22,163,74,0.35)' : 'rgba(220,38,38,0.35)' })));
            const sma = n => { const out = []; let s = 0; d.candles.forEach((c, i) => { s += c.close; if (i >= n) s -= d.candles[i - n].close; if (i >= n - 1) out.push({ time: c.time, value: +(s / n).toFixed(2) }); }); return out; };
            [[50, '#f59e0b'], [200, '#8b5cf6']].forEach(([n, col]) => { const x = sma(n); if (x.length) ch.addLineSeries({ color: col, lineWidth: 1.5, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false }).setData(x); });
            ch.timeScale().fitContent();
            const last = d.candles[d.candles.length - 1], prev = d.candles[d.candles.length - 2];
            const lab = ov.querySelector('#mwc-last');
            if (last && lab) { const p = prev ? (last.close / prev.close - 1) * 100 : 0; lab.innerHTML = '₹' + last.close.toLocaleString('en-IN') + ' <span style="color:' + (p >= 0 ? 'var(--green)' : 'var(--red)') + '">' + (p >= 0 ? '+' : '') + p.toFixed(2) + '%</span> · ' + last.time; }
            this._ch = ch;
        } catch (e) {
            plot.innerHTML = '<div class="chart-msg">' + this.esc(e.message) + '</div>';
        }
    },
    closeChart() {
        const ov = document.getElementById('mw-chart'); if (!ov) return;
        try { this._ch && this._ch.remove(); } catch (e) {}
        this._ch = null; ov.remove();
        if (this._esc) document.removeEventListener('keydown', this._esc);
    },

    // ── tables: click a heading to sort, ⬇ CSV, header stays on screen for long tables ──
    watchTables() {
        const root = document.getElementById('app-container'); if (!root || !window.MutationObserver) return;
        let t = null;
        new MutationObserver(() => { clearTimeout(t); t = setTimeout(() => this.enhanceTables(root), 250); }).observe(root, { childList: true, subtree: true });
    },
    _num(s) {
        s = String(s).replace(/[₹,%\s]|Cr|L\b|pts/g, '').replace(/[−–]/g, '-');
        const m = s.match(/^[+-]?\d+(\.\d+)?/);
        return m ? parseFloat(m[0]) : null;
    },
    enhanceTables(root) {
        root.querySelectorAll('table:not([data-mw])').forEach(tb => {
            tb.setAttribute('data-mw', '1');
            const head = tb.tHead, body = tb.tBodies[0];
            if (!head || !body || tb.hasAttribute('data-nosort')) return;
            const hrow = head.rows[head.rows.length - 1], rows = [...body.rows];
            if (!hrow || rows.length < 5) return;
            const n = hrow.cells.length;
            const plain = rows.every(r => r.cells.length === n && ![...r.cells].some(c => c.colSpan > 1 || c.rowSpan > 1));
            if (plain && ![...hrow.cells].some(c => c.colSpan > 1)) {
                [...hrow.cells].forEach((th, ci) => {
                    if (!th.textContent.trim()) return;
                    th.classList.add('mw-sortable'); th.title = 'Sort';
                    th.addEventListener('click', () => {
                        const dir = th.dataset.dir === 'desc' ? 'asc' : 'desc';
                        [...hrow.cells].forEach(h => { delete h.dataset.dir; });
                        th.dataset.dir = dir;
                        const key = r => { const s = (r.cells[ci] || {}).innerText || ''; const v = this._num(s); return v === null ? s.trim().toLowerCase() : v; };
                        const rs = [...body.rows];
                        rs.sort((a, b) => { const x = key(a), y = key(b); const nx = typeof x === 'number', ny = typeof y === 'number';
                            const c = nx && ny ? x - y : nx ? -1 : ny ? 1 : String(x).localeCompare(String(y)); return dir === 'asc' ? c : -c; });
                        rs.forEach(r => body.appendChild(r));
                    });
                });
            }
            // CSV
            const bar = document.createElement('div'); bar.className = 'mw-table-bar';
            const csv = document.createElement('button'); csv.className = 'mw-csv'; csv.type = 'button'; csv.textContent = '⬇ CSV'; csv.title = 'Download this table';
            csv.addEventListener('click', () => {
                const q = v => '"' + String(v).replace(/\s+/g, ' ').trim().replace(/"/g, '""') + '"';
                const lines = [[...hrow.cells].map(c => q(c.innerText))].concat([...body.rows].map(r => [...r.cells].map(c => q(c.innerText))));
                const blob = new Blob(['\ufeff' + lines.map(l => l.join(',')).join('\n')], { type: 'text/csv' });
                const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
                a.download = 'marketwisdom-' + (window.location.hash.replace('#', '') || 'table') + '-' + new Date().toISOString().slice(0, 10) + '.csv';
                document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
            });
            bar.appendChild(csv);
            const wrap = tb.parentElement && /auto|scroll/.test(getComputedStyle(tb.parentElement).overflowX) ? tb.parentElement : tb;
            wrap.parentElement && wrap.parentElement.insertBefore(bar, wrap);
            // long tables scroll inside their box so the heading stays visible
            if (rows.length > 25 && wrap !== tb) wrap.classList.add('mw-tall');
        });
    },
};
