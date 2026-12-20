// Ask MarketWisdom — chat with the AI agent (admins only for now). Loaded on demand.
const Agent = {
    st: { thread: [], status: null, busy: false },
    TOOLN: { get_market_overview: 'World markets', get_market_mood: 'Market mood', get_sector_pulse: 'Sector Pulse', get_nifty_options: 'Nifty open interest',
             get_stock: 'Stock data', get_stock_of_the_day: 'Stock of the Day', get_swing_setups: 'Swing Trades', search_mutual_funds: 'Fund search',
             get_mutual_fund: 'Fund details', get_top_mutual_funds: 'Top funds', get_ipos: 'IPOs', get_sd2_strategy: 'SD2 strategy' },

    e(t) { return String(t === null || t === undefined ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); },

    // Small, safe markdown: escape everything, then bold/italic/code, headings, bullets, numbered lists, simple tables.
    md(src) {
        const inline = s => this.e(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\s][^*]*?)\*/g, '$1<i>$2</i>').replace(/`([^`]+)`/g, '<code>$1</code>');
        const lines = String(src || '').replace(/\r/g, '').split('\n');
        let h = '', list = null, i = 0;
        const close = () => { if (list) { h += '</' + list + '>'; list = null; } };
        while (i < lines.length) {
            const l = lines[i];
            if (/^\s*\|.*\|\s*$/.test(l) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
                close();
                const cells = r => r.trim().replace(/^\||\|$/g, '').split('|').map(x => x.trim());
                h += '<div style="overflow-x:auto;margin:6px 0"><table style="border-collapse:collapse;font-size:13px"><thead><tr>' + cells(l).map(c => '<th style="padding:5px 9px;border-bottom:1px solid var(--border-color);text-align:left">' + inline(c) + '</th>').join('') + '</tr></thead><tbody>';
                i += 2;
                while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { h += '<tr>' + cells(lines[i]).map(c => '<td style="padding:5px 9px;border-bottom:1px solid var(--border-color)">' + inline(c) + '</td>').join('') + '</tr>'; i++; }
                h += '</tbody></table></div>';
                continue;
            }
            let m;
            if ((m = l.match(/^\s*#{1,4}\s+(.*)/))) { close(); h += '<div style="font-weight:800;margin:10px 0 4px">' + inline(m[1]) + '</div>'; }
            else if ((m = l.match(/^\s*[-*•]\s+(.*)/))) { if (list !== 'ul') { close(); h += '<ul style="margin:4px 0 6px 18px;padding:0">'; list = 'ul'; } h += '<li style="margin:2px 0">' + inline(m[1]) + '</li>'; }
            else if ((m = l.match(/^\s*\d+[.)]\s+(.*)/))) { if (list !== 'ol') { close(); h += '<ol style="margin:4px 0 6px 18px;padding:0">'; list = 'ol'; } h += '<li style="margin:2px 0">' + inline(m[1]) + '</li>'; }
            else if (!l.trim()) { close(); h += '<div style="height:6px"></div>'; }
            else { close(); h += '<div>' + inline(l) + '</div>'; }
            i++;
        }
        close();
        return h;
    },

    async render(c) {
        this.c = c;
        c.innerHTML = '<div style="max-width:860px;margin:0 auto">'
            + '<div style="display:flex;justify-content:space-between;align-items:flex-end;gap:10px;flex-wrap:wrap;margin-bottom:14px">'
            + '<div><h2 style="font-size:22px;font-weight:800;margin-bottom:4px">🤖 Ask MarketWisdom <span style="font-size:11px;font-weight:800;color:#7c3aed;background:#7c3aed18;padding:3px 8px;border-radius:10px;vertical-align:middle">BETA · ADMINS ONLY</span></h2>'
            + '<p style="font-size:13px;color:var(--text-secondary)">Ask about markets, a stock, sectors, Nifty options, mutual funds or IPOs. It looks up our live data before answering.</p></div>'
            + '<div id="ag-left" style="font-size:12.5px;color:var(--text-secondary)"></div></div>'
            + '<div id="ag-thread"></div>'
            + '<div class="card" style="padding:12px;margin-top:12px;position:sticky;bottom:10px;z-index:5;box-shadow:0 8px 26px rgba(0,0,0,.12)">'
            + '<div style="display:flex;gap:8px;align-items:flex-end"><textarea id="ag-q" rows="2" maxlength="600" placeholder="e.g. Which sectors are leading today and why?" style="flex:1;resize:vertical;min-height:44px;padding:10px 12px;border-radius:10px;border:1px solid var(--border-color);background:var(--bg-primary,#fff);color:var(--text-primary);font-size:14px;font-family:inherit"></textarea>'
            + '<button class="btn" id="ag-go" style="padding:11px 18px;font-weight:800">Ask</button></div>'
            + '<div style="font-size:10.5px;color:var(--text-secondary);margin-top:6px">AI answers can be wrong — check the numbers on the pages they come from. Education only, not investment advice. Each question uses one of your daily questions.</div></div></div>';
        this.q = c.querySelector('#ag-q');
        c.querySelector('#ag-go').addEventListener('click', () => this.ask());
        this.q.addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); this.ask(); } });
        try {
            const r = await fetch(API_BASE_URL + '/agent/status', { headers: api._authH(), cache: 'no-store' });
            this.st.status = r.ok ? await r.json() : { allowed: false };
        } catch (e) { this.st.status = { allowed: false, error: e.message }; }
        this.paint();
    },

    left() {
        const s = this.st.status || {};
        const el = this.c && this.c.querySelector('#ag-left'); if (!el) return;
        el.innerHTML = s.allowed ? '<b style="color:' + (s.remaining > 0 ? 'var(--text-primary)' : 'var(--red)') + '">' + s.remaining + '</b> of ' + s.limit + ' questions left today' + (s.configured ? '' : ' · <span style="color:var(--red)">AI key not set</span>') : '';
    },

    paint() {
        const box = this.c && this.c.querySelector('#ag-thread'); if (!box) return;
        const s = this.st.status || {};
        this.left();
        if (!s.allowed) { box.innerHTML = '<div class="card" style="padding:18px;color:var(--text-secondary)">This page isn’t available.</div>'; return; }
        let h = '';
        if (!this.st.thread.length) {
            h += '<div class="card" style="padding:16px 18px"><div style="font-weight:800;margin-bottom:8px">Try one of these</div><div style="display:flex;flex-wrap:wrap;gap:8px">'
                + (s.suggestions || []).map(x => '<button class="ag-sug" style="text-align:left;padding:8px 12px;border-radius:12px;border:1px solid var(--border-color);background:var(--bg-secondary,rgba(0,0,0,.03));color:var(--text-primary);cursor:pointer;font-size:13px">' + this.e(x) + '</button>').join('') + '</div></div>';
        }
        this.st.thread.forEach(m => {
            h += '<div style="display:flex;justify-content:flex-end;margin:12px 0 6px"><div style="max-width:85%;background:var(--text-accent);color:#fff;padding:9px 13px;border-radius:14px 14px 4px 14px;font-size:14px;white-space:pre-wrap">' + this.e(m.q) + '</div></div>';
            h += '<div class="card" style="padding:13px 16px;margin:0 0 4px;font-size:14px;line-height:1.6;max-width:100%">';
            if (m.pending) h += '<span class="spinner"></span> <span style="color:var(--text-secondary)">Looking at our data and thinking… (usually 10–30 seconds)</span>';
            else if (m.error) h += '<div style="color:var(--red)">' + this.e(m.error) + '</div>';
            else {
                h += this.md(m.a);
                if (m.steps && m.steps.length) {
                    const names = Array.from(new Set(m.steps.map(x => this.TOOLN[x.tool] || x.tool)));
                    h += '<div style="margin-top:10px;padding-top:8px;border-top:1px dashed var(--border-color);font-size:11.5px;color:var(--text-secondary)">🔎 Looked at: ' + names.map(n => '<span style="display:inline-block;margin:2px 4px 2px 0;padding:2px 8px;border-radius:10px;background:var(--bg-secondary,rgba(0,0,0,.04))">' + this.e(n) + '</span>').join('') + '</div>';
                }
            }
            h += '</div>';
        });
        box.innerHTML = h;
        box.querySelectorAll('.ag-sug').forEach(b => b.addEventListener('click', () => { this.q.value = b.textContent; this.ask(); }));
    },

    async ask() {
        const q = (this.q.value || '').trim();
        if (!q || this.st.busy) return;
        const s = this.st.status || {};
        if (s.allowed && s.remaining <= 0) { this.st.thread.push({ q, error: 'You’ve used today’s questions. New questions tomorrow.' }); this.paint(); return; }
        this.st.busy = true; this.q.value = '';
        const go = this.c.querySelector('#ag-go'); if (go) go.disabled = true;
        const history = this.st.thread.filter(m => m.a).slice(-3).map(m => ({ q: m.q, a: m.a }));
        const m = { q, pending: true }; this.st.thread.push(m); this.paint();
        window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
        try {
            const r = await fetch(API_BASE_URL + '/agent/ask', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, api._authH()), body: JSON.stringify({ question: q, history }) });
            const d = await r.json();
            if (d.answer) { m.a = d.answer; m.steps = d.steps; } else m.error = d.error || 'Something went wrong.';
            if (d.remaining !== undefined && this.st.status) this.st.status.remaining = d.remaining;
        } catch (e) { m.error = 'Network error: ' + e.message; }
        m.pending = false; this.st.busy = false; if (go) go.disabled = false;
        this.paint();
    },
};
