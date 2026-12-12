/*
 * Paper Trading page (#paper). Practice accounts with fake money and live prices:
 *   Stocks ₹5 lakh (Delivery / Intraday incl. short selling), F&O ₹10 lakh (options and
 *   futures, strategy builder, live option chain), Commodities ₹10 lakh (MCX futures and
 *   options: gold, silver, crude oil, natural gas, base metals). Admins approve fresh starts.
 * Server: /api/paper/* (backend/paper.py, prices from Angel One SmartAPI). No real orders.
 */
const Paper = {
    tab: 'EQ', timers: [], acct: {}, status: null, eqSym: '', eqQuote: null, product: 'CNC',
    und: 'NIFTY', expiry: null, nStrikes: 10, chain: null, basket: [], preview: null, unds: null,
    tpl: { template: 'iron_condor', lots: 1, gap: 3, width: 2 },
    // F&O and Commodity tabs share the contract screen; each keeps its own picks.
    DKEYS: ['und', 'expiry', 'nStrikes', 'chain', 'basket', 'preview', 'unds', 'strategyName', 'tpl'],
    _dstate: { FO: { und: 'NIFTY', expiry: null, nStrikes: 10, chain: null, basket: [], preview: null, unds: null, strategyName: null, tpl: { template: 'iron_condor', lots: 1, gap: 3, width: 2 } },
               MCX: { und: 'CRUDEOIL', expiry: null, nStrikes: 6, chain: null, basket: [], preview: null, unds: null, strategyName: null, tpl: { template: 'long_futures', lots: 1, gap: 2, width: 1 } } },
    switchTab(t) {
        if (this.tab === 'FO' || this.tab === 'MCX') { const st = {}; this.DKEYS.forEach(k => { st[k] = this[k]; }); this._dstate[this.tab] = st; }
        this.tab = t;
        const st = this._dstate[t]; if (st) this.DKEYS.forEach(k => { this[k] = st[k]; });
    },
    get isMcx() { return this.tab === 'MCX'; },
    MCX_GROUPS: [['Energy', ['CRUDEOIL', 'CRUDEOILM', 'NATURALGAS', 'NATGASMINI']], ['Bullion', ['GOLD', 'GOLDM', 'GOLDGUINEA', 'GOLDPETAL', 'GOLDTEN', 'SILVER', 'SILVERM', 'SILVERMIC']], ['Base metals', ['COPPER', 'ZINC', 'ZINCMINI', 'ALUMINIUM', 'ALUMINI', 'LEAD', 'LEADMINI', 'NICKEL']]],

    // ── helpers ──
    e(t) { return String(t == null ? '' : t).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); },
    rs(x, d) { if (x === null || x === undefined || isNaN(x)) return '—'; const v = Number(x); return (v < 0 ? '−' : '') + '₹' + Math.abs(v).toLocaleString('en-IN', { minimumFractionDigits: d === 0 ? 0 : 2, maximumFractionDigits: d === 0 ? 0 : 2 }); },
    n(x, d) { if (x === null || x === undefined || isNaN(x)) return '—'; return Number(x).toLocaleString('en-IN', { maximumFractionDigits: d == null ? 2 : d }); },
    pnl(x, d) { if (x === null || x === undefined) return '—'; const c = x > 0 ? 'var(--green)' : x < 0 ? 'var(--red)' : 'var(--text-secondary)'; return '<span style="color:' + c + ';font-weight:700">' + (x > 0 ? '+' : '') + this.rs(x, d) + '</span>'; },
    pct(x) { if (x === null || x === undefined) return ''; const c = x > 0 ? 'var(--green)' : x < 0 ? 'var(--red)' : 'var(--text-secondary)'; return '<span style="color:' + c + '">' + (x > 0 ? '+' : '') + Number(x).toFixed(2) + '%</span>'; },
    lakh(x) { return x >= 100000 ? '₹' + (x / 100000).toFixed(x % 100000 ? 2 : 0) + ' L' : this.rs(x, 0); },
    isAdmin() { try { return !!(typeof Auth !== 'undefined' && Auth.user && Auth.user() && Auth.user().is_admin); } catch (e) { return false; } },
    async call(path, opt) {
        opt = opt || {};
        const headers = Object.assign({ 'Content-Type': 'application/json' }, (typeof Auth !== 'undefined' && Auth.headers) ? Auth.headers() : {});
        const res = await fetch(`${API_BASE_URL}/paper/${path}`, { method: opt.body ? 'POST' : 'GET', headers, body: opt.body ? JSON.stringify(opt.body) : undefined, cache: 'no-store' });
        let d = {}; try { d = await res.json(); } catch (e) {}
        if (!res.ok) { const err = new Error(d.error || ('Server error ' + res.status)); err.status = res.status; throw err; }
        return d;
    },
    // Angel One's rate card, same numbers as the server (backend/paper.py RATES) — used for the order-pad estimate.
    RATES: { CNC: [0.001, 0.001, 0.000030699, 0.00015], MIS: [0, 0.00025, 0.000030699, 0.00003], FUT: [0, 0.0005, 0.000018299, 0.00002], OPT: [0, 0.0015, 0.000355299, 0.00003],
             MCXFUT: [0, 0.0001, 0.000021, 0.00002], MCXOPT: [0, 0.0005, 0.000418, 0.00003] },
    chargeParts(seg, product, side, qty, px, kind, dp) {
        const t = Math.abs(qty) * px, buy = side === 'BUY';
        const r = this.RATES[seg === 'EQ' ? (product === 'CNC' ? 'CNC' : 'MIS') : (seg === 'MCX' ? 'MCX' : '') + (kind === 'FUT' ? 'FUT' : 'OPT')];
        const b = { brokerage: seg === 'EQ' ? Math.max(5, Math.min(20, 0.001 * t)) : 20, stt: (buy ? r[0] : r[1]) * t, exchange: r[2] * t,
                    sebi: 0.000001 * t, ipft: seg === 'MCX' ? 0 : 0.000000001 * t, stamp: buy ? r[3] * t : 0, dp: (dp && seg === 'EQ' && product === 'CNC' && !buy) ? 20 : 0 };
        b.gst = 0.18 * (b.brokerage + b.exchange + b.sebi + b.ipft + b.dp);
        b.total = b.brokerage + b.stt + b.exchange + b.sebi + b.ipft + b.stamp + b.gst + b.dp;
        return b;
    },
    charges(seg, product, side, qty, px, kind, dp) { return this.chargeParts(seg, product, side, qty, px, kind, dp).total; },
    bdLine(b) {
        if (!b) return '';
        const L = [['brokerage', 'brokerage'], ['stt', this.isMcx ? 'CTT' : 'STT'], ['exchange', 'exchange'], ['stamp', 'stamp duty'], ['gst', 'GST'], ['dp', 'DP'], ['sebi', 'SEBI']];
        const ex = (b.exchange || 0) + (b.ipft || 0);
        return L.map(([k, n]) => { const v = k === 'exchange' ? ex : (b[k] || 0); return v >= 0.005 ? n + ' ' + this.rs(v) : ''; }).filter(Boolean).join(' · ');
    },
    rateCard(seg) {
        const th = 'padding:6px 8px;font-size:10.5px;color:var(--text-secondary);text-transform:uppercase;text-align:left;white-space:nowrap';
        const td = 'padding:6px 8px;border-top:1px solid rgba(15,23,42,0.06);vertical-align:top';
        const cols = seg === 'EQ' ? ['Delivery', 'Intraday'] : ['Futures', 'Options'];
        const rows = seg === 'EQ' ? [
            ['Brokerage', 'Lower of ₹20 or 0.1% per executed order, min ₹5', 'Lower of ₹20 or 0.1% per executed order, min ₹5'],
            ['STT', '0.1% on buy and sell', '0.025% on sell'],
            ['Exchange (NSE)', '0.0030699% buy and sell', '0.0030699% buy and sell'],
            ['Stamp duty', '0.015% on buy', '0.003% on buy'],
            ['SEBI fee', '₹10 per crore', '₹10 per crore'],
            ['DP charge', '₹20 + GST per stock per day you sell', 'None'],
            ['GST', '18% on brokerage + exchange + SEBI (+ DP)', '18% on brokerage + exchange + SEBI']]
          : seg === 'MCX' ? [['Brokerage', '₹20 per executed order (each leg)', '₹20 per executed order (each leg)'],
            ['CTT (commodity transaction tax)', '0.01% on sell', '0.05% of premium on sell'],
            ['Exchange (MCX)', '0.0021% buy and sell', '0.0418% of premium, buy and sell'],
            ['Stamp duty', '0.002% on buy', '0.003% of premium on buy'],
            ['SEBI fee', '₹10 per crore', '₹10 per crore'],
            ['GST', '18% on brokerage + exchange + SEBI', '18% on brokerage + exchange + SEBI']]
          : [['Brokerage', '₹20 per executed order (each leg)', '₹20 per executed order (each leg)'],
            ['STT', '0.05% on sell', '0.15% of premium on sell; 0.15% of value if a bought option expires in the money'],
            ['Exchange (NSE)', '0.0018299% buy and sell', '0.0355299% of premium, buy and sell'],
            ['Stamp duty', '0.002% on buy', '0.003% of premium on buy'],
            ['SEBI fee', '₹10 per crore', '₹10 per crore'],
            ['GST', '18% on brokerage + exchange + SEBI', '18% on brokerage + exchange + SEBI']];
        return '<details class="card" style="margin-bottom:12px"><summary style="cursor:pointer;font-weight:800;color:var(--text-primary);font-size:13.5px">🧮 How charges are calculated (Angel One rate card)</summary>'
            + '<div style="overflow-x:auto;margin-top:8px"><table style="width:100%;border-collapse:collapse;font-size:12.5px;min-width:480px"><thead><tr><th style="' + th + '"></th><th style="' + th + '">' + cols[0] + '</th><th style="' + th + '">' + cols[1] + '</th></tr></thead><tbody>'
            + rows.map(r => '<tr><td style="' + td + ';font-weight:700;white-space:nowrap">' + r[0] + '</td><td style="' + td + '">' + r[1] + '</td><td style="' + td + '">' + r[2] + '</td></tr>').join('')
            + '</tbody></table></div><div style="font-size:11.5px;color:var(--text-secondary);margin-top:6px;line-height:1.6">' + (seg === 'MCX' ? 'Non-agri commodities on MCX: Angel One rate card and MCX transaction charges.' : 'From angelone.in/exchange-transaction-charges (2026 STT rates).') + ' Every fill is charged this way and itemised in your order history. Angel\'s first-30-days free brokerage for new accounts isn\'t applied.</div></details>';
    },
    every(ms, fn) { const id = setInterval(() => { if (!document.getElementById('pt-root')) { this.stop(); return; } if (!document.hidden) fn(); }, ms); this.timers.push(id); },
    stop() { this.timers.forEach(clearInterval); this.timers = []; },
    toast(msg, bad) {
        const el = document.getElementById('pt-toast'); if (!el) return;
        el.innerHTML = '<div class="card" style="padding:10px 14px;margin-bottom:12px;font-size:13px;font-weight:600;border-color:' + (bad ? 'var(--red);color:var(--red)' : 'rgba(22,163,74,0.35);color:var(--green);background:rgba(22,163,74,0.06)') + '">' + this.e(msg) + '</div>';
        clearTimeout(this._tt); this._tt = setTimeout(() => { el.innerHTML = ''; }, bad ? 9000 : 5000);
    },

    // ── page ──
    render(container, startTab) {
        this.stop();
        let pf = null;
        try { pf = JSON.parse(localStorage.getItem('mw_paper_prefill') || 'null'); localStorage.removeItem('mw_paper_prefill'); } catch (e) { pf = null; }
        if (pf && (Date.now() - (pf.at || 0) > 10 * 60 * 1000 || !((pf.seg === 'FO' && Array.isArray(pf.legs)) || (pf.seg === 'EQ' && pf.symbol)))) pf = null;
        if (pf && pf.seg === 'EQ') {              // a stock idea sent from the Swing Trades page
            this._eqPrefill = pf; pf = null;
            if (!startTab) startTab = 'EQ';
        }
        if (pf && !startTab) startTab = 'FO';
        if (startTab && startTab !== this.tab) this.switchTab(startTab);
        if (pf) {                                 // a strategy sent from the Options Strategy Radar
            this.und = pf.und; this.expiry = pf.expiry; this.basket = pf.legs.slice(0, 8); this.preview = null; this.strategyName = pf.strategy || null;
            this._prefillMsg = 'Loaded "' + (pf.strategy || 'strategy') + '" from the Options Strategy Radar into your basket. Check the legs and lots, then place it.';
        }
        container.innerHTML = `
            <div id="pt-root">
            <div style="margin-bottom:14px;display:flex;justify-content:space-between;align-items:flex-end;gap:10px;flex-wrap:wrap">
                <div>
                    <h2 style="font-size:22px;font-weight:800;color:var(--text-primary);margin-bottom:4px">📝 Paper Trading</h2>
                    <p style="font-size:13px;color:var(--text-secondary);line-height:1.6;max-width:820px">Practise with fake money and real market prices. Stocks start with <b>₹5 lakh</b>, F&O with <b>₹10 lakh</b>, commodities (MCX) with <b>₹10 lakh</b>. Nothing is sent to any broker.</p>
                </div>
                <div id="pt-chips" style="display:flex;gap:6px;flex-wrap:wrap"></div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px" id="pt-tabs"></div>
            <div id="pt-toast"></div>
            <div id="pt-body"><div style="text-align:center;padding:40px"><span class="spinner"></span></div></div>
            <div style="margin-top:18px;font-size:11.5px;line-height:1.7;color:var(--text-secondary);text-align:center">Practice only: fake money, no real orders. Fills use the live best bid/ask; charges follow Angel One's rate card (brokerage, 2026 STT, exchange, SEBI, stamp duty, GST and DP charges). F&O and commodity margin comes from Angel One's margin calculator for your whole position. Not investment advice.</div>
            </div>`;
        this.loadStatus();
        this.checkAccess();
    },

    // Paper Trading approval: switched off for now (server says everyone is 'approved'); set PAPER_APPROVAL=1 on the server to require it again.
    async checkAccess() {
        const b = document.getElementById('pt-body'); if (!b) return;
        let a;
        try { a = await this.call('access'); } catch (e) { b.innerHTML = '<div class="card" style="color:var(--red)">' + this.e(e.message) + '</div>'; return; }
        this.access = a.status;
        if (a.status === 'admin' || a.status === 'approved') { this.paintTabs(); this.show(); return; }
        this.tab = 'EQ';
        document.getElementById('pt-tabs').innerHTML = '';
        const msg = {
            none: 'Paper Trading is available by approval. Ask for access and the admin will review it.',
            pending: 'Your request (sent ' + this.e(a.requested_at || '') + ') is waiting for the admin to approve it. You\'ll get access as soon as it\'s approved.',
            rejected: 'Your earlier request was not approved' + (a.decided_at ? ' (' + this.e(a.decided_at) + ')' : '') + '. You can ask again.',
            revoked: 'Your access was turned off by the admin' + (a.decided_at ? ' (' + this.e(a.decided_at) + ')' : '') + '. You can ask for it again.',
        }[a.status] || '';
        const canAsk = a.status !== 'pending';
        b.innerHTML = '<div class="card" style="max-width:640px;margin:10px auto;padding:26px 24px;text-align:center">'
            + '<div style="font-size:42px;margin-bottom:8px">' + (a.status === 'pending' ? '⏳' : '🔐') + '</div>'
            + '<div style="font-size:18px;font-weight:800;color:var(--text-primary);margin-bottom:6px">' + (a.status === 'pending' ? 'Request sent' : 'Request access to Paper Trading') + '</div>'
            + '<p style="font-size:13.5px;color:var(--text-secondary);line-height:1.7;margin:0 0 14px">' + msg + '</p>'
            + '<div style="font-size:12.5px;color:var(--text-secondary);line-height:1.7;text-align:left;background:rgba(15,23,42,0.03);border-radius:10px;padding:10px 14px;margin-bottom:14px">'
            + '<b style="color:var(--text-primary)">What you get:</b> a ₹5 lakh practice account for stocks (delivery and intraday, including short selling) a ₹10 lakh account for F&O (live option chain, 49 strategies, broker-style margin) and a ₹10 lakh account for commodities on MCX (gold, silver, crude oil, natural gas, metals). Fake money, real live prices, Angel One charges. Nothing is sent to any broker.</div>'
            + (canAsk ? '<textarea id="pt-note" rows="2" maxlength="300" placeholder="Optional: a line about why you want to practise (e.g. learning options)" style="width:100%;box-sizing:border-box;padding:9px 11px;border:1px solid var(--border-color);border-radius:8px;font:inherit;font-size:13px;background:var(--bg-card);color:var(--text-primary);margin-bottom:10px"></textarea>'
                     + '<button id="pt-ask" class="btn" style="padding:10px 22px;font-size:14px;font-weight:800">Request access</button>' : '')
            + '</div>';
        const ask = document.getElementById('pt-ask');
        if (ask) ask.addEventListener('click', async () => {
            ask.disabled = true;
            try { await this.call('access/request', { body: { note: (document.getElementById('pt-note') || {}).value || '' } }); this.checkAccess(); }
            catch (e) { ask.disabled = false; this.toast(e.message, true); }
        });
    },

    async loadStatus() {
        try { this.status = await this.call('status'); } catch (e) { this.status = null; }
        const c = document.getElementById('pt-chips'); if (!c) return;
        this.paintChips();
    },
    paintChips() {
        const c = document.getElementById('pt-chips'); if (!c) return;
        const s = this.status || {};
        const chip = (txt, on) => '<span style="font-size:11.5px;font-weight:700;padding:4px 10px;border-radius:12px;background:' + (on ? 'rgba(22,163,74,0.10);color:var(--green)' : 'rgba(220,38,38,0.08);color:var(--red)') + '">' + txt + '</span>';
        c.innerHTML = chip(s.live ? '● Live prices (Angel One)' : '● Live prices not connected', !!s.live)
            + (this.isMcx ? chip(s.mcx_open ? 'MCX open till ' + this.e(s.mcx_close || '') : 'MCX closed', !!s.mcx_open)
                          : chip(s.market_open ? 'Market open' : 'Market closed', !!s.market_open));
    },

    paintTabs() {
        const el = document.getElementById('pt-tabs'); if (!el) return;
        const tabs = [['EQ', '📈 Stocks · ₹5 L'], ['FO', '🧮 F&O · ₹10 L'], ['MCX', '🛢️ Commodity · ₹10 L']];
        if (this.isAdmin() || this.access === 'admin') tabs.push(['ADMIN', '🛡️ Requests' + (this._pending ? ' (' + this._pending + ')' : '')]);
        el.innerHTML = tabs.map(([k, t]) => '<button data-t="' + k + '" style="padding:9px 16px;border-radius:18px;font-size:13px;font-weight:700;cursor:pointer;border:1px solid var(--border-color);background:' + (this.tab === k ? 'var(--text-accent);color:#fff' : 'var(--bg-card);color:var(--text-secondary)') + '">' + t + '</button>').join('');
        el.querySelectorAll('button').forEach(b => b.addEventListener('click', () => { if (b.dataset.t === this.tab) return; this.switchTab(b.dataset.t); this.paintTabs(); this.show(); this.paintChips(); }));
        if (this.isAdmin() && this._pending === undefined) this.call('admin/requests').then(d => { this._pending = d.pending; if (d.pending) this.paintTabs(); }).catch(() => {});
    },

    show() {
        this.stop();
        const b = document.getElementById('pt-body'); if (!b) return;
        if (this.tab === 'ADMIN') return this.showAdmin(b);
        b.innerHTML = '<div id="pt-summary"></div>' + (this.tab === 'EQ' ? this.eqPadHtml() : this.foPadHtml()) + '<div id="pt-pos"></div><div id="pt-pend"></div><div id="pt-orders"></div>' + this.rateCard(this.tab);
        if (this.tab === 'EQ') this.wireEq(); else this.wireFo();
        if (this._eqPrefill && this.tab === 'EQ') {
            const p = this._eqPrefill; this._eqPrefill = null;
            setTimeout(() => {
                const sym = document.getElementById('pt-sym'), qty = document.getElementById('pt-qty');
                if (!sym) return;
                sym.value = p.symbol; if (qty && p.qty) qty.value = p.qty;
                this.product = p.product || 'CNC';
                document.querySelectorAll('.pt-prod').forEach(b => { const on = b.dataset.p === this.product; b.style.background = on ? 'var(--text-accent)' : 'var(--bg-card)'; b.style.color = on ? '#fff' : 'var(--text-secondary)'; });
                const t = this._tx('eq'); t.type = 'MARKET'; t.price = ''; t.sl = String(p.sl || ''); t.tgt = String(p.target || '');
                const box = document.querySelector('.pt-tx[data-w="eq"]');
                if (box) { box.querySelector('.pt-sl').value = t.sl; box.querySelector('.pt-tg').value = t.tgt; }
                this.pickSymbol(p.symbol);
                this.toast('Loaded ' + p.symbol + ' from Swing Trades: ' + (p.qty || 1) + ' shares, stop-loss ' + p.sl + ', target ' + p.target + '.' + (p.limit ? ' This idea only triggers above ' + p.limit + ' — wait for the price to get there before buying.' : ' Check it, then press BUY.'));
            }, 300);
        }
        if (this._prefillMsg && this.tab === 'FO') {
            const m = this._prefillMsg; this._prefillMsg = null;
            setTimeout(() => { this.toast(m); this.paintBasket(); this.runPreview(); }, 300);
        }
        this.loadAccount();
        this.every(this.tab === 'EQ' ? 6000 : 8000, () => this.loadAccount(true));
    },

    async loadAccount(quiet) {
        const seg = this.tab;
        try {
            const d = await this.call('account?seg=' + seg);
            if (this.tab !== seg) return;
            this.acct[seg] = d; this.paintSummary(); this.paintPositions(); this.paintOrders();
        } catch (e) {
            if (!quiet) { const s = document.getElementById('pt-summary'); if (s) s.innerHTML = '<div class="card" style="color:var(--red)">' + this.e(e.message) + '</div>'; }
        }
    },

    paintSummary() {
        const d = this.acct[this.tab], el = document.getElementById('pt-summary'); if (!d || !el) return;
        const eq = this.tab === 'EQ';
        const tile = (label, val, sub) => '<div class="card" style="padding:12px 14px;margin:0"><div style="font-size:10.5px;color:var(--text-secondary);text-transform:uppercase;font-weight:700;letter-spacing:.03em">' + label + '</div><div style="font-size:19px;font-weight:800;color:var(--text-primary);margin-top:3px;font-variant-numeric:tabular-nums">' + val + '</div>' + (sub ? '<div style="font-size:11.5px;color:var(--text-secondary);margin-top:2px">' + sub + '</div>' : '') + '</div>';
        let h = '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin-bottom:12px">'
            + tile('Account value', this.rs(d.account_value), 'started with ' + this.lakh(d.capital) + (d.refills ? ' · fresh starts: ' + d.refills : ''))
            + tile('Available to trade', '<span style="color:' + (d.available < 0 ? 'var(--red)' : 'var(--text-primary)') + '">' + this.rs(d.available) + '</span>', eq ? 'cash ' + this.rs(d.cash) : 'cash ' + this.rs(d.cash))
            + tile('Total P&L', this.pnl(d.total_pnl), (d.total_pnl / d.capital * 100).toFixed(2) + '% · realised ' + this.rs(d.realized))
            + (eq ? tile('Holdings', this.rs(d.holdings_value), 'invested ' + this.rs(d.invested) + (d.blocked ? ' · intraday margin ' + this.rs(d.blocked) : ''))
                  : tile('Margin blocked', this.rs(d.blocked), this.e(d.margin_src && d.blocked ? d.margin_src : 'for sold options and futures')))
            + tile('Charges paid', this.rs(d.charges), d.charges_by && d.charges ? this.bdLine(d.charges_by) : 'brokerage + taxes')
            + '</div>';
        if (d.pending_request) {
            h += '<div class="card" style="padding:10px 14px;margin-bottom:12px;font-size:13px;border-left:4px solid var(--yellow);background:rgba(234,179,8,0.06)">⏳ Your request for a fresh ' + this.lakh(d.capital) + ' (sent ' + this.e(d.pending_request.at) + ') is waiting for admin approval.</div>';
        } else if (d.can_request) {
            h += '<div class="card" style="padding:10px 14px;margin-bottom:12px;font-size:13px;border-left:4px solid var(--red);background:rgba(220,38,38,0.05);display:flex;gap:12px;align-items:center;flex-wrap:wrap"><span style="flex:1;min-width:220px">Your available funds are below ' + this.rs(d.refill_below, 0) + '. You can ask the admin for a fresh start with ' + this.lakh(d.capital) + ' (open positions will be closed).</span><button id="pt-refill" class="btn" style="padding:8px 16px;font-size:13px">Request fresh ' + this.lakh(d.capital) + '</button></div>';
        }
        el.innerHTML = h;
        const r = document.getElementById('pt-refill');
        if (r) r.addEventListener('click', async () => {
            if (window.confirm && !window.confirm('Ask the admin for a fresh ' + this.lakh(d.capital) + '? When approved, your open positions are closed and the account starts again.')) return;
            try { await this.call('refill', { body: { seg: this.tab } }); this.toast('Request sent. You\'ll see the fresh balance once the admin approves it.'); this.loadAccount(); }
            catch (e) { this.toast(e.message, true); }
        });
    },

    // ── stocks ──
    eqPadHtml() {
        const inp = 'padding:9px 11px;border:1px solid var(--border-color);border-radius:8px;font-size:14px;background:var(--bg-card);color:var(--text-primary)';
        return `<div class="card" style="margin-bottom:12px">
            <div class="section-title" style="margin-bottom:10px">Place an order</div>
            <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end">
                <label style="font-size:12px;color:var(--text-secondary);display:grid;gap:4px;position:relative">NSE symbol
                    <input id="pt-sym" autocomplete="off" placeholder="e.g. HINDZINC" value="${this.e(this.eqSym)}" style="${inp};width:170px;text-transform:uppercase">
                    <div id="pt-sugg" style="position:absolute;top:100%;left:0;right:0;z-index:20"></div></label>
                <label style="font-size:12px;color:var(--text-secondary);display:grid;gap:4px">Quantity
                    <input id="pt-qty" type="number" min="1" step="1" inputmode="numeric" value="${this._qty || 1}" style="${inp};width:110px"></label>
                <div style="display:grid;gap:4px;font-size:12px;color:var(--text-secondary)">Product
                    <div style="display:flex;border:1px solid var(--border-color);border-radius:8px;overflow:hidden">
                        <button class="pt-prod" data-p="CNC" style="padding:9px 12px;border:none;cursor:pointer;font-weight:700;font-size:12.5px">Delivery</button>
                        <button class="pt-prod" data-p="MIS" style="padding:9px 12px;border:none;cursor:pointer;font-weight:700;font-size:12.5px">Intraday</button></div></div>
                <button id="pt-buy" style="padding:10px 22px;border-radius:8px;border:none;background:var(--green);color:#fff;font-weight:800;font-size:14px;cursor:pointer">BUY</button>
                <button id="pt-sell" style="padding:10px 22px;border-radius:8px;border:none;background:var(--red);color:#fff;font-weight:800;font-size:14px;cursor:pointer">SELL</button>
            </div>
            ${this.ticketExtrasHtml('eq')}
            <div id="pt-quote" style="margin-top:10px;font-size:12.5px;color:var(--text-secondary)"></div>
            <div style="font-size:11.5px;color:var(--text-secondary);margin-top:6px;line-height:1.6"><b>Limit</b>: fills only at your price or better (BUY when the price falls to it, SELL when it rises to it); cancelled at 3:30 PM if not filled. <b>Stop-loss / Target</b> (optional): once you hold the position, it is closed automatically when the price falls to your stop-loss or reaches your target — whichever comes first cancels the other.<br><b>Delivery</b>: buy with your cash, sell only shares you hold. <b>Intraday</b>: buy or short-sell on 20% margin (5×), squared off automatically at 3:20 PM.</div>
        </div>`;
    },

    wireEq() {
        const sym = document.getElementById('pt-sym'), qty = document.getElementById('pt-qty');
        const paintProd = () => document.querySelectorAll('.pt-prod').forEach(b => { const on = b.dataset.p === this.product; b.style.background = on ? 'var(--text-accent)' : 'var(--bg-card)'; b.style.color = on ? '#fff' : 'var(--text-secondary)'; });
        document.querySelectorAll('.pt-prod').forEach(b => b.addEventListener('click', () => { this.product = b.dataset.p; paintProd(); this.paintQuote(); }));
        paintProd();
        let st;
        sym.addEventListener('input', () => {
            clearTimeout(st);
            const v = sym.value.trim().toUpperCase();
            st = setTimeout(async () => {
                const box = document.getElementById('pt-sugg'); if (!box) return;
                if (v.length < 2) { box.innerHTML = ''; return; }
                try {
                    const d = await this.call('search?seg=EQ&q=' + encodeURIComponent(v));
                    box.innerHTML = (d.items || []).length ? '<div class="card" style="padding:4px;margin:2px 0 0;max-height:240px;overflow:auto">' + d.items.map(s => '<div class="pt-sg" data-s="' + this.e(s) + '" style="padding:6px 8px;cursor:pointer;font-size:13px;border-radius:6px">' + this.e(s) + '</div>').join('') + '</div>' : '';
                    box.querySelectorAll('.pt-sg').forEach(x => x.addEventListener('mousedown', () => { sym.value = x.dataset.s; box.innerHTML = ''; this.pickSymbol(x.dataset.s); }));
                } catch (e) { box.innerHTML = ''; }
            }, 250);
        });
        sym.addEventListener('change', () => this.pickSymbol(sym.value));
        sym.addEventListener('keydown', ev => {
            if (ev.key !== 'Enter') return;
            const b = document.getElementById('pt-sugg'), first = b && b.querySelector('.pt-sg');
            if (first && first.dataset.s.indexOf(sym.value.trim().toUpperCase()) === 0) sym.value = first.dataset.s;   // HIND → HINDZINC
            if (b) b.innerHTML = '';
            this.pickSymbol(sym.value);
        });
        sym.addEventListener('blur', () => setTimeout(() => { const b = document.getElementById('pt-sugg'); if (b) b.innerHTML = ''; }, 200));
        qty.addEventListener('input', () => { this._qty = parseInt(qty.value) || 1; this.paintQuote(); });
        this.wireTicketExtras('eq');
        document.getElementById('pt-buy').addEventListener('click', () => this.placeEq('BUY'));
        document.getElementById('pt-sell').addEventListener('click', () => this.placeEq('SELL'));
        if (this.eqSym) this.pickSymbol(this.eqSym);
        this.every(3000, () => { if (this.eqSym) this.refreshQuote(); });
    },

    async pickSymbol(s) {
        s = (s || '').trim().toUpperCase(); if (!s) return;
        this.eqSym = s; this.eqQuote = null; this.paintQuote(true);
        await this.refreshQuote();
    },
    async refreshQuote() {
        const s = this.eqSym;
        try { const q = await this.call('quote?symbol=' + encodeURIComponent(s)); if (s === this.eqSym) { this.eqQuote = q; this.paintQuote(); } }
        catch (e) { if (s === this.eqSym) { this.eqQuote = { error: e.message }; this.paintQuote(); } }
    },
    paintQuote(loading) {
        const el = document.getElementById('pt-quote'); if (!el) return;
        const q = this.eqQuote;
        if (loading || !q) { el.innerHTML = this.eqSym ? '<span class="spinner"></span> Getting the live price…' : ''; return; }
        if (q.error) { el.innerHTML = '<span style="color:var(--red)">' + this.e(q.error) + '</span>'; return; }
        const qty = parseInt((document.getElementById('pt-qty') || {}).value) || 1;
        const buyPx = q.ask || q.ltp, sellPx = q.bid || q.ltp;
        const bB = this.chargeParts('EQ', this.product, 'BUY', qty, buyPx), chB = bB.total, val = qty * buyPx;
        const bS = this.chargeParts('EQ', this.product, 'SELL', qty, sellPx, null, this.product === 'CNC');
        const need = this.product === 'CNC' ? val + chB : val * 0.2 + chB;
        const av = (this.acct.EQ || {}).available;
        el.innerHTML = '<div style="display:flex;gap:16px;flex-wrap:wrap;align-items:baseline">'
            + '<span style="font-size:17px;font-weight:800;color:var(--text-primary)">' + this.e(q.symbol) + ' ' + this.rs(q.ltp) + '</span>' + this.pct(q.chg_pct)
            + (q.bid || q.ask ? '<span>bid ' + this.rs(q.bid) + ' · ask ' + this.rs(q.ask) + '</span>' : '')
            + '<span>Buy ' + this.n(qty, 0) + ' ≈ ' + this.rs(val) + ' + ' + this.rs(chB) + ' charges → needs <b style="color:var(--text-primary)">' + this.rs(need) + '</b>' + (this.product === 'MIS' ? ' (20% margin)' : '') + '</span>'
            + (av !== undefined ? '<span>available ' + this.rs(av) + (need > av ? ' <b style="color:var(--red)">· not enough</b>' : '') + '</span>' : '')
            + '<span style="font-size:11px">' + this.e(q.source || '') + '</span></div>'
            + '<div style="font-size:11.5px;margin-top:4px">Buy charges ' + this.rs(chB) + ': ' + this.bdLine(bB) + '</div>'
            + '<div style="font-size:11.5px">Selling ' + this.n(qty, 0) + ' later ≈ ' + this.rs(bS.total) + ': ' + this.bdLine(bS) + ' · round trip ≈ <b>' + this.rs(chB + bS.total) + '</b></div>';
    },

    async placeEq(side) {
        const qty = parseInt(document.getElementById('pt-qty').value);
        const sym = (document.getElementById('pt-sym').value || '').trim().toUpperCase();
        if (!sym) return this.toast('Type an NSE symbol first, e.g. HINDZINC.', true);
        const x = this.ticketValues('eq');
        if (x.error) return this.toast(x.error, true);
        try {
            const d = await this.call('order', { body: Object.assign({ seg: 'EQ', symbol: sym, side, qty, product: this.product }, x.body) });
            if (d.pending) {
                this.acct.EQ = d.account; this.paintSummary(); this.paintPositions(); this.paintOrders(); this.paintQuote();
                this.clearTicketExtras('eq');
                return this.toast(d.pending.status === 'filled' ? 'Limit order filled straight away: ' + side + ' ' + qty + ' ' + sym + ' (the price was already at or better than ' + this.n(d.pending.price) + ').'
                    : 'Limit order placed: ' + side + ' ' + qty + ' ' + sym + ' at ' + this.n(d.pending.price) + ' or better. It waits in "Open orders" until the price gets there (today only).');
            }
            const o = d.order;
            this.clearTicketExtras('eq');
            if (d.warning) this.toast(d.warning, true);
            else if (x.body.sl || x.body.target) setTimeout(() => this.toast('Stop-loss / target set on your ' + sym + ' position.'), 2500);
            this.toast((side === 'BUY' ? 'Bought ' : 'Sold ') + o.qty + ' ' + o.symbol + ' at ' + this.rs(o.price) + ' (' + (o.product === 'CNC' ? 'Delivery' : 'Intraday') + ') · charges ' + this.rs(o.charges) + (o.realized ? ' · P&L ' + this.rs(o.realized) : ''));
            this.acct.EQ = d.account; this.paintSummary(); this.paintPositions(); this.paintOrders(); this.paintQuote();
        } catch (e) { this.toast(e.message, true); }
    },

    // ── order type (market / limit) + optional stop-loss & target, for the stock ticket and a 1-leg basket ──
    _tx(w) { this.tx = this.tx || {}; return this.tx[w] = this.tx[w] || { type: 'MARKET', price: '', sl: '', tgt: '' }; },
    ticketExtrasHtml(w) {
        const t = this._tx(w), lim = t.type === 'LIMIT';
        const inp = 'padding:7px 9px;border:1px solid var(--border-color);border-radius:8px;font-size:13px;background:var(--bg-card);color:var(--text-primary);width:110px';
        const lab = 'font-size:12px;color:var(--text-secondary);display:grid;gap:4px';
        const tb = (v, txt) => '<button class="pt-ot" data-w="' + w + '" data-v="' + v + '" style="padding:7px 12px;border:none;cursor:pointer;font-weight:700;font-size:12.5px;background:' + (t.type === v ? 'var(--text-accent);color:#fff' : 'var(--bg-card);color:var(--text-secondary)') + '">' + txt + '</button>';
        return '<div class="pt-tx" data-w="' + w + '" style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin-top:10px;padding-top:10px;border-top:1px dashed var(--border-color)">'
            + '<div style="' + lab + '">Order type<div style="display:flex;border:1px solid var(--border-color);border-radius:8px;overflow:hidden">' + tb('MARKET', 'Market') + tb('LIMIT', 'Limit') + '</div></div>'
            + '<label style="' + lab + (lim ? '' : ';display:none') + '" class="pt-limw">Limit price<input class="pt-lim" data-w="' + w + '" type="number" step="0.05" min="0" inputmode="decimal" placeholder="your price" value="' + this.e(t.price) + '" style="' + inp + '"></label>'
            + '<label style="' + lab + '">🛑 Stop-loss<input class="pt-sl" data-w="' + w + '" type="number" step="0.05" min="0" inputmode="decimal" placeholder="optional" value="' + this.e(t.sl) + '" style="' + inp + '"></label>'
            + '<label style="' + lab + '">🎯 Target<input class="pt-tg" data-w="' + w + '" type="number" step="0.05" min="0" inputmode="decimal" placeholder="optional" value="' + this.e(t.tgt) + '" style="' + inp + '"></label>'
            + '<div style="font-size:11px;color:var(--text-secondary);flex:1;min-width:200px;line-height:1.5">' + (w === 'fo' ? 'Prices are the ' + (this.basket[0] && this.basket[0].kind === 'FUT' ? 'future\'s' : 'option premium') + '. ' : '') + 'When you buy: stop-loss below, target above the price. When you sell/short: the other way round.</div></div>';
    },
    wireTicketExtras(w) {
        const box = document.querySelector('.pt-tx[data-w="' + w + '"]'); if (!box) return;
        const t = this._tx(w);
        box.querySelectorAll('.pt-ot').forEach(b => b.addEventListener('click', () => {
            t.type = b.dataset.v;
            box.querySelectorAll('.pt-ot').forEach(x => { const on = x.dataset.v === t.type; x.style.background = on ? 'var(--text-accent)' : 'var(--bg-card)'; x.style.color = on ? '#fff' : 'var(--text-secondary)'; });
            box.querySelector('.pt-limw').style.display = t.type === 'LIMIT' ? 'grid' : 'none';
            if (t.type === 'LIMIT' && !t.price) {
                const q = w === 'eq' ? this.eqQuote : this.basket[0];
                if (q && q.ltp) { t.price = String(q.ltp); box.querySelector('.pt-lim').value = t.price; }
            }
            if (w === 'eq') [document.getElementById('pt-buy'), document.getElementById('pt-sell')].forEach(b => { if (b) b.textContent = (b.id === 'pt-buy' ? 'BUY' : 'SELL') + (t.type === 'LIMIT' ? ' @ limit' : ''); });
            else { const b = document.getElementById('pt-place'); if (b) b.textContent = t.type === 'LIMIT' ? 'Place limit order' : 'Place basket (1 leg)'; }
        }));
        box.querySelector('.pt-lim').addEventListener('input', e => { t.price = e.target.value; });
        box.querySelector('.pt-sl').addEventListener('input', e => { t.sl = e.target.value; });
        box.querySelector('.pt-tg').addEventListener('input', e => { t.tgt = e.target.value; });
        if (w === 'fo' && t.type === 'LIMIT') { const b = document.getElementById('pt-place'); if (b) b.textContent = 'Place limit order'; }
        if (w === 'eq' && t.type === 'LIMIT') { const b = document.getElementById('pt-buy'), s = document.getElementById('pt-sell'); if (b) b.textContent = 'BUY @ limit'; if (s) s.textContent = 'SELL @ limit'; }
    },
    ticketValues(w) {
        const t = this._tx(w), body = {};
        const num = v => { const x = parseFloat(String(v || '').replace(/,/g, '')); return x > 0 ? x : null; };
        if (t.type === 'LIMIT') {
            if (!num(t.price)) return { error: 'Enter your limit price (or switch the order type to Market).' };
            body.type = 'LIMIT'; body.price = num(t.price);
        }
        if (String(t.sl || '').trim() && !num(t.sl)) return { error: 'The stop-loss must be a price above 0.' };
        if (String(t.tgt || '').trim() && !num(t.tgt)) return { error: 'The target must be a price above 0.' };
        if (num(t.sl)) body.sl = num(t.sl);
        if (num(t.tgt)) body.target = num(t.tgt);
        return { body };
    },
    clearTicketExtras(w) {
        const t = this._tx(w); t.price = ''; t.sl = ''; t.tgt = '';
        const box = document.querySelector('.pt-tx[data-w="' + w + '"]'); if (!box) return;
        box.querySelectorAll('input').forEach(i => { i.value = ''; });
    },

    // ── F&O ──
    foPadHtml() {
        const sel = 'padding:8px 10px;border:1px solid var(--border-color);border-radius:8px;font-size:13px;background:var(--bg-card);color:var(--text-primary)';
        return `<div class="card" style="margin-bottom:12px;padding:12px 14px">
                <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end">
                    <label style="font-size:12px;color:var(--text-secondary);display:grid;gap:4px">${this.isMcx ? 'Commodity' : 'Underlying'} <select id="pt-und" style="${sel};min-width:140px"><option>${this.e(this.und)}</option></select></label>
                    <label style="font-size:12px;color:var(--text-secondary);display:grid;gap:4px">${this.isMcx ? 'Option expiry' : 'Expiry'} <select id="pt-exp" style="${sel};min-width:130px"></select></label>
                    <label style="font-size:12px;color:var(--text-secondary);display:grid;gap:4px">Strikes <select id="pt-n" style="${sel}">${[6, 10, 15, 20].map(k => '<option value="' + k + '"' + (k === this.nStrikes ? ' selected' : '') + '>±' + k + '</option>').join('')}</select></label>
                    <div id="pt-spot" style="flex:1;min-width:220px;font-size:13px;color:var(--text-secondary)"></div>
                </div>
                <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin-top:10px;padding-top:10px;border-top:1px solid rgba(15,23,42,0.06)">
                    <b style="font-size:12.5px;color:var(--text-primary);align-self:center">Strategy builder</b>
                    <label style="font-size:12px;color:var(--text-secondary);display:grid;gap:4px">Strategy <select id="pt-tpl" style="${sel};max-width:260px"><option value="${this.e(this.tpl.template)}">Loading strategies…</option></select></label>
                    <label style="font-size:12px;color:var(--text-secondary);display:grid;gap:4px">Lots <input id="pt-lots" type="number" min="1" value="${this.tpl.lots}" style="${sel};width:70px"></label>
                    <label id="pt-gap-l" style="font-size:12px;color:var(--text-secondary);display:grid;gap:4px" title="How many strikes away from ATM the out-of-the-money legs are">Strikes from ATM <input id="pt-gap" type="number" min="0" value="${this.tpl.gap}" style="${sel};width:70px"></label>
                    <label id="pt-width-l" style="font-size:12px;color:var(--text-secondary);display:grid;gap:4px" title="Distance in strikes between neighbouring legs (e.g. a sold leg and its protective wing)">Wing width <input id="pt-width" type="number" min="1" value="${this.tpl.width}" style="${sel};width:70px"></label>
                    <button id="pt-build" class="btn" style="padding:9px 16px;font-size:13px">Build →</button>
                    <div id="pt-tpl-about" style="flex-basis:100%;font-size:12px;color:var(--text-secondary);line-height:1.5"></div>
                </div>
            </div>
            <div id="pt-basket"></div>
            ${this.isMcx ? '<div id="pt-futs" class="card" style="padding:0;margin-bottom:12px;overflow:hidden"></div>' : ''}
            <div id="pt-chain" class="card" style="padding:0;margin-bottom:12px;overflow:hidden"><div style="text-align:center;padding:30px"><span class="spinner"></span></div></div>`;
    },

    async wireFo() {
        const und = document.getElementById('pt-und'), exp = document.getElementById('pt-exp'), n = document.getElementById('pt-n');
        und.addEventListener('change', () => { this.und = und.value; this.expiry = null; this.loadChain(); });
        exp.addEventListener('change', () => { this.expiry = exp.value; this.loadChain(); });
        n.addEventListener('change', () => { this.nStrikes = parseInt(n.value); this.loadChain(); });
        ['tpl', 'lots', 'gap', 'width'].forEach(k => document.getElementById('pt-' + k).addEventListener('change', ev => { const key = k === 'tpl' ? 'template' : k; this.tpl[key] = k === 'tpl' ? ev.target.value : (parseInt(ev.target.value) || (k === 'gap' ? 0 : 1)); }));
        document.getElementById('pt-build').addEventListener('click', () => this.buildStrategy());
        document.getElementById('pt-tpl').addEventListener('change', () => this.paintStrategyHelp());
        this.loadStrategies();
        this.paintBasket();
        try {
            const seg = this.tab;
            if (!this.unds) this.unds = (await this.call('underlyings?seg=' + seg)).items;
            if (this.tab !== seg) return;
            const opt = u => '<option' + (u === this.und ? ' selected' : '') + '>' + this.e(u) + '</option>';
            if (this.isMcx) {
                if (this.unds.length && !this.unds.includes(this.und)) this.und = this.unds.includes('CRUDEOIL') ? 'CRUDEOIL' : this.unds[0];
                const known = [].concat(...this.MCX_GROUPS.map(g => g[1]));
                und.innerHTML = this.MCX_GROUPS.map(([g, names]) => { const have = this.unds.filter(u => names.includes(u)); return have.length ? '<optgroup label="' + g + '">' + have.map(opt).join('') + '</optgroup>' : ''; }).join('')
                    + (this.unds.some(u => !known.includes(u)) ? '<optgroup label="Other">' + this.unds.filter(u => !known.includes(u)).map(opt).join('') + '</optgroup>' : '');
                if (!this.unds.length) throw new Error('No MCX contracts in Angel One\'s instrument list right now.');
            } else {
                const idx = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY'];
                und.innerHTML = '<optgroup label="Indices">' + this.unds.filter(u => idx.includes(u)).map(opt).join('') + '</optgroup>'
                    + '<optgroup label="Stocks">' + this.unds.filter(u => !idx.includes(u)).map(opt).join('') + '</optgroup>';
            }
        } catch (e) {
            document.getElementById('pt-chain').innerHTML = '<div style="padding:24px;text-align:center;color:var(--text-secondary)">' + this.e(e.message) + (e.status === 503 ? '<div style="margin-top:6px;font-size:12px">' + (this.isMcx ? 'Commodities' : 'F&O') + ' need live prices from Angel One. Ask the admin to connect it.</div>' : '') + '</div>';
            return;
        }
        this.loadChain();
        this.every(4000, () => this.loadChain(true));
    },

    async loadChain(quiet) {
        const box = document.getElementById('pt-chain'); if (!box) return;
        if (!quiet) box.innerHTML = '<div style="text-align:center;padding:30px"><span class="spinner"></span></div>';
        if (this._chainBusy) return; this._chainBusy = true;
        try {
            const seg = this.tab;
            const d = await this.call('chain?seg=' + seg + '&und=' + encodeURIComponent(this.und) + (this.expiry ? '&expiry=' + this.expiry : '') + '&n=' + this.nStrikes);
            if (this.tab !== seg || d.und !== this.und) return;
            this.chain = d; this.expiry = d.expiry;
            const exp = document.getElementById('pt-exp');
            if (exp && (exp.options.length !== d.expiries.length || (d.expiries.length && exp.value !== d.expiry)))
                exp.innerHTML = d.expiries.length ? d.expiries.map(x => '<option value="' + x + '"' + (x === d.expiry ? ' selected' : '') + '>' + this.dlab(x) + '</option>').join('') : '<option value="">no options</option>';
            this.paintChain();
        } catch (e) {
            if (!quiet) box.innerHTML = '<div style="padding:24px;text-align:center;color:var(--text-secondary)">' + this.e(e.message) + '</div>';
        } finally { this._chainBusy = false; }
    },
    dlab(iso) { try { return new Date(iso + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit' }); } catch (e) { return iso; } },

    paintChain() {
        const d = this.chain, box = document.getElementById('pt-chain'); if (!d || !box) return;
        const sp = document.getElementById('pt-spot');
        if (this.isMcx) return this.paintMcx(d, box, sp);
        this._paintOptChain(d, box, sp);
    },

    _paintOptChain(d, box, sp) {
        if (sp) sp.innerHTML = '<b style="font-size:16px;color:var(--text-primary)">' + this.e(d.und) + ' ' + this.n(d.spot) + '</b> ' + this.pct(d.spot_chg_pct)
            + (d.spot_from_future ? ' <span style="font-size:11px">(from the future)</span>' : '') + ' · lot ' + this.n(d.lot, 0)
            + (d.future ? ' · Fut ' + this.dlab(d.future.expiry) + ' ' + this.n(d.future.ltp) + ' <button class="pt-fut" data-s="BUY" style="font-size:11px;padding:2px 8px;border-radius:6px;border:1px solid var(--green);color:var(--green);background:none;cursor:pointer;font-weight:700">B</button> <button class="pt-fut" data-s="SELL" style="font-size:11px;padding:2px 8px;border-radius:6px;border:1px solid var(--red);color:var(--red);background:none;cursor:pointer;font-weight:700">S</button>' : '')
            + ' · <span style="font-size:11px">' + (d.market_open ? 'live, ' : 'market closed, ') + 'updated ' + this.e(d.at) + '</span>';
        if (sp) sp.querySelectorAll('.pt-fut').forEach(b => b.addEventListener('click', () => this.addLeg({ token: d.future.token, tsym: d.future.tsym, kind: 'FUT', strike: null, lot: d.future.lot, ltp: d.future.ltp }, b.dataset.s)));
        const th = 'padding:7px 6px;font-size:10.5px;color:var(--text-secondary);text-transform:uppercase;white-space:nowrap';
        const bs = (side, c) => c ? '<button class="pt-add" data-t="' + c.token + '" data-s="' + side + '" style="font-size:10.5px;padding:2px 7px;border-radius:5px;border:1px solid ' + (side === 'BUY' ? 'var(--green);color:var(--green)' : 'var(--red);color:var(--red)') + ';background:none;cursor:pointer;font-weight:800">' + side[0] + '</button>' : '';
        let h = '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:12.5px;min-width:620px;font-variant-numeric:tabular-nums"><thead><tr style="background:rgba(15,23,42,0.03)">'
            + '<th style="' + th + ';text-align:right">OI</th><th style="' + th + ';text-align:right">Chg%</th><th style="' + th + ';text-align:right">Call LTP</th><th style="' + th + '"></th>'
            + '<th style="' + th + ';text-align:center;color:var(--text-primary)">Strike</th><th style="' + th + '"></th>'
            + '<th style="' + th + ';text-align:left">Put LTP</th><th style="' + th + ';text-align:left">Chg%</th><th style="' + th + ';text-align:left">OI</th></tr></thead><tbody>';
        d.rows.forEach(r => {
            const itmC = d.spot && r.strike < d.spot, itmP = d.spot && r.strike > d.spot;
            const td = 'padding:6px;border-top:1px solid rgba(15,23,42,0.05)';
            const C = r.CE || {}, P = r.PE || {};
            h += '<tr style="' + (r.atm ? 'outline:2px solid rgba(79,70,229,0.35);outline-offset:-2px' : '') + '">'
               + '<td style="' + td + ';text-align:right;color:var(--text-secondary);' + (itmC ? 'background:rgba(234,179,8,0.07)' : '') + '">' + this.n(C.oi, 0) + '</td>'
               + '<td style="' + td + ';text-align:right;' + (itmC ? 'background:rgba(234,179,8,0.07)' : '') + '">' + this.pct(C.chg_pct) + '</td>'
               + '<td style="' + td + ';text-align:right;font-weight:700;' + (itmC ? 'background:rgba(234,179,8,0.07)' : '') + '">' + this.n(C.ltp) + '</td>'
               + '<td style="' + td + ';white-space:nowrap;text-align:right">' + bs('BUY', r.CE) + ' ' + bs('SELL', r.CE) + '</td>'
               + '<td style="' + td + ';text-align:center;font-weight:800;color:var(--text-primary);background:rgba(79,70,229,0.05)">' + this.n(r.strike) + (r.atm ? ' <span style="font-size:9.5px;color:var(--text-accent)">ATM</span>' : '') + '</td>'
               + '<td style="' + td + ';white-space:nowrap">' + bs('BUY', r.PE) + ' ' + bs('SELL', r.PE) + '</td>'
               + '<td style="' + td + ';font-weight:700;' + (itmP ? 'background:rgba(234,179,8,0.07)' : '') + '">' + this.n(P.ltp) + '</td>'
               + '<td style="' + td + ';' + (itmP ? 'background:rgba(234,179,8,0.07)' : '') + '">' + this.pct(P.chg_pct) + '</td>'
               + '<td style="' + td + ';color:var(--text-secondary);' + (itmP ? 'background:rgba(234,179,8,0.07)' : '') + '">' + this.n(P.oi, 0) + '</td></tr>';
        });
        h += '</tbody></table></div><div style="font-size:11px;color:var(--text-secondary);padding:8px 12px">B = buy, S = sell: adds the option to your basket below. Shaded = in the money. Prices refresh every few seconds.</div>';
        box.innerHTML = h;
        const look = {};
        d.rows.forEach(r => ['CE', 'PE'].forEach(t => { if (r[t]) look[r[t].token] = Object.assign({ kind: t, strike: r.strike }, r[t]); }));
        box.querySelectorAll('.pt-add').forEach(b => b.addEventListener('click', () => this.addLeg(look[b.dataset.t], b.dataset.s)));
        if (this.basket.length) this.paintBasket();
    },

    // Commodities: a futures table (every listed month) + the option chain on the underlying future.
    paintMcx(d, box, sp) {
        const near = (d.futures || [])[0];
        if (sp) sp.innerHTML = '<b style="font-size:16px;color:var(--text-primary)">' + this.e(d.und) + ' ' + this.n(near ? near.ltp : d.spot) + '</b> ' + this.pct(near ? near.chg_pct : d.spot_chg_pct)
            + ' <span style="font-size:11px">(' + this.e(near ? near.tsym : 'future') + ')</span> · 1 lot = ' + this.n(d.lot, 0) + ' units'
            + ' · <span style="font-size:11px">' + (d.market_open ? 'live, ' : 'MCX closed, ') + 'updated ' + this.e(d.at) + '</span>';
        const fb = document.getElementById('pt-futs');
        const th = 'padding:7px 8px;font-size:10.5px;color:var(--text-secondary);text-transform:uppercase;white-space:nowrap;text-align:right';
        const td = 'padding:7px 8px;border-top:1px solid rgba(15,23,42,0.05);text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums';
        const look = {};
        if (fb) {
            let h = '<div style="padding:12px 14px 4px;display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><div class="section-title" style="margin:0">Futures · ' + this.e(d.und) + '</div><span style="font-size:11.5px;color:var(--text-secondary)">B = buy, S = sell: adds the contract to your basket</span></div>'
                + '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:12.5px;min-width:560px"><thead><tr><th style="' + th + ';text-align:left">Contract</th><th style="' + th + '">LTP</th><th style="' + th + '">Chg%</th><th style="' + th + '">Bid / Ask</th><th style="' + th + '">Lot</th><th style="' + th + '">Value of 1 lot</th><th style="' + th + '"></th></tr></thead><tbody>';
            (d.futures || []).forEach(f => {
                look[f.token] = { token: f.token, tsym: f.tsym, kind: 'FUT', strike: null, lot: f.lot, ltp: f.ltp };
                h += '<tr><td style="' + td + ';text-align:left;font-weight:700">' + this.e(f.tsym) + '<div style="font-size:10.5px;color:var(--text-secondary);font-weight:500">expires ' + this.dlab(f.expiry) + '</div></td>'
                   + '<td style="' + td + ';font-weight:800">' + this.n(f.ltp) + '</td><td style="' + td + '">' + this.pct(f.chg_pct) + '</td>'
                   + '<td style="' + td + ';color:var(--text-secondary)">' + this.n(f.bid) + ' / ' + this.n(f.ask) + '</td><td style="' + td + '">' + this.n(f.lot, 0) + '</td>'
                   + '<td style="' + td + '">' + (f.ltp ? this.rs(f.ltp * f.lot, 0) : '—') + '</td>'
                   + '<td style="' + td + '"><button class="pt-addf" data-t="' + f.token + '" data-s="BUY" style="font-size:11px;padding:3px 10px;border-radius:6px;border:1px solid var(--green);color:var(--green);background:none;cursor:pointer;font-weight:800">B</button> '
                   + '<button class="pt-addf" data-t="' + f.token + '" data-s="SELL" style="font-size:11px;padding:3px 10px;border-radius:6px;border:1px solid var(--red);color:var(--red);background:none;cursor:pointer;font-weight:800">S</button></td></tr>';
            });
            if (!(d.futures || []).length) h += '<tr><td colspan="7" style="' + td + ';text-align:center;color:var(--text-secondary)">No futures listed.</td></tr>';
            fb.innerHTML = h + '</tbody></table></div>';
            fb.querySelectorAll('.pt-addf').forEach(b => b.addEventListener('click', () => this.addLeg(look[b.dataset.t], b.dataset.s)));
        }
        if (!d.rows.length) {
            box.innerHTML = '<div style="padding:18px;text-align:center;color:var(--text-secondary);font-size:13px">' + this.e(d.und) + ' has no options listed on MCX — trade its futures above.</div>';
            if (this.basket.length) this.paintBasket();
            return;
        }
        this._paintOptChain(d, box);          // same option-chain table; the underlying future plays "spot"
        const note = document.createElement('div');
        note.style.cssText = 'font-size:11px;color:var(--text-secondary);padding:0 12px 8px';
        note.textContent = 'Options on ' + (d.spot_future || 'the future') + ' (' + this.n(d.spot) + '). MCX options are on the commodity future, not a spot price.';
        box.appendChild(note);
    },

    addLeg(c, side) {
        if (!c) return;
        const ex = this.basket.find(l => l.token === c.token && l.side === side);
        if (ex) ex.lots += 1;
        else { if (this.basket.length >= 8) return this.toast('A basket can have at most 8 legs.', true); this.basket.push({ token: c.token, tsym: c.tsym, kind: c.kind, strike: c.strike, lot: c.lot, side, lots: 1, ltp: c.ltp }); }
        this.preview = null; this.strategyName = null; this.paintBasket(); this.runPreview();
    },

    async loadStrategies() {
        const sel = document.getElementById('pt-tpl'); if (!sel) return;
        try {
            if (!this.strats) this.strats = (await this.call('strategies')).items;
            const order = ['Bullish', 'Bearish', 'Neutral', 'Big move'];
            const label = { Bullish: '📈 Bullish', Bearish: '📉 Bearish', Neutral: '↔️ Neutral (range-bound)', 'Big move': '💥 Big move expected (volatility)' };
            sel.innerHTML = order.map(g => '<optgroup label="' + label[g] + '">' + this.strats.filter(x => x.group === g)
                .map(x => '<option value="' + x.key + '"' + (x.key === this.tpl.template ? ' selected' : '') + '>' + this.e(x.name) + '</option>').join('') + '</optgroup>').join('');
            this.paintStrategyHelp();
        } catch (e) { sel.innerHTML = '<option value="iron_condor">Iron condor</option>'; }
    },
    paintStrategyHelp() {
        const sel = document.getElementById('pt-tpl'); if (!sel || !this.strats) return;
        this.tpl.template = sel.value;
        const x = this.strats.find(s => s.key === sel.value); if (!x) return;
        const g = document.getElementById('pt-gap-l'), w = document.getElementById('pt-width-l');
        if (g) g.style.display = x.uses.indexOf('g') >= 0 ? '' : 'none';
        if (w) w.style.display = x.uses.indexOf('w') >= 0 ? '' : 'none';
        const about = document.getElementById('pt-tpl-about');
        if (about) about.innerHTML = '<b style="color:var(--text-primary)">' + this.e(x.name) + '</b> · ' + x.legs + ' leg' + (x.legs > 1 ? 's' : '') + ': ' + this.e(x.about)
            + (x.calendar ? ' <span style="color:#a16207">Uses the chosen expiry and the next one.</span>' : '')
            + (x.futures ? ' <span style="color:#a16207">Includes the nearest future.</span>' : '');
    },

    async buildStrategy() {
        try {
            const d = await this.call('strategy', { body: Object.assign({ seg: this.tab, und: this.und, expiry: this.expiry }, this.tpl) });
            this.basket = d.legs.map(l => ({ token: l.token, tsym: l.tsym, kind: l.kind, strike: l.strike, lot: l.lot, side: l.side, lots: l.lots, ltp: l.ltp }));
            this.preview = d; this.strategyName = d.name; this.paintBasket();
            const b = document.getElementById('pt-basket'); if (b) b.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        } catch (e) { this.toast(e.message, true); }
    },

    async runPreview() {
        if (!this.basket.length) { this.preview = null; this.paintBasket(); return; }
        const legs = this.basket.map(l => ({ token: l.token, side: l.side, lots: l.lots }));
        try { const d = await this.call('strategy', { body: { seg: this.tab, legs, und: this.und } }); this.preview = d; this.paintBasket(); }
        catch (e) { this.preview = { error: e.message }; this.paintBasket(); }
    },

    paintBasket() {
        const el = document.getElementById('pt-basket'); if (!el) return;
        if (!this.basket.length) { el.innerHTML = ''; return; }
        const pv = this.preview, look = {};
        ((pv && pv.legs) || []).forEach(l => { look[l.token + l.side] = l; });
        let h = '<div class="card" style="margin-bottom:12px;border-top:3px solid var(--text-accent)"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px"><b style="font-size:14px;color:var(--text-primary)">🧺 Basket' + (this.strategyName ? ' · ' + this.e(this.strategyName) : '') + '</b><button id="pt-clear" style="background:none;border:none;color:var(--text-secondary);cursor:pointer;font-size:12px">Clear</button></div>';
        h += '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:12.5px;min-width:340px"><tbody>';
        this.basket.forEach((l, i) => {
            const p = look[l.token + l.side];
            h += '<tr style="border-top:1px solid rgba(15,23,42,0.05)"><td style="padding:6px"><span style="font-weight:800;color:' + (l.side === 'BUY' ? 'var(--green)' : 'var(--red)') + '">' + l.side + '</span></td>'
               + '<td style="padding:6px;font-weight:700;overflow-wrap:anywhere">' + this.e(l.tsym) + '</td>'
               + '<td style="padding:6px;white-space:nowrap">lots <input class="pt-lot" data-i="' + i + '" type="number" min="1" value="' + l.lots + '" style="width:58px;padding:4px 6px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-card);color:var(--text-primary)"> × ' + this.n(l.lot, 0) + '</td>'
               + '<td style="padding:6px;text-align:right">' + (p ? '@ ' + this.n(p.price) : '') + '</td>'
               + '<td style="padding:6px;text-align:right"><button class="pt-rm" data-i="' + i + '" style="background:none;border:none;color:var(--red);cursor:pointer;font-size:14px">✕</button></td></tr>';
        });
        h += '</tbody></table></div>';
        if (pv && pv.error) h += '<div style="color:var(--red);font-size:12.5px;margin-top:8px">' + this.e(pv.error) + '</div>';
        else if (pv && pv.payoff) {
            const po = pv.payoff, av = (this.acct[this.tab] || {}).available;
            const box = (l, v, s) => '<div style="min-width:120px"><div style="font-size:10px;color:var(--text-secondary);text-transform:uppercase">' + l + '</div><div style="font-weight:800;font-size:14px">' + v + '</div>' + (s ? '<div style="font-size:10.5px;color:var(--text-secondary)">' + s + '</div>' : '') + '</div>';
            h += '<div style="display:flex;gap:16px;flex-wrap:wrap;margin-top:10px;padding:10px 12px;border-radius:10px;background:rgba(15,23,42,0.03)">'
               + box(pv.net_premium >= 0 ? 'Premium received' : 'Premium paid', this.rs(Math.abs(pv.net_premium)))
               + box('Margin needed', this.rs(pv.margin), this.e(pv.margin_src === 'none' ? 'no margin (buying only)' : pv.margin_src))
               + box('Max profit', po.max_profit === null ? '<span style="color:var(--green)">Unlimited</span>' : this.pnl(po.max_profit), po.profit_at_zero ? 'only if ' + this.e(this.und) + ' fell to 0' : '')
               + box('Max loss', po.max_loss === null ? '<span style="color:var(--red)">Unlimited</span>' : this.pnl(po.max_loss), po.loss_at_zero ? 'only if ' + this.e(this.und) + ' fell to 0' : '')
               + box('Breakeven' + (po.breakevens.length > 1 ? 's' : ''), po.breakevens.length ? po.breakevens.map(x => this.n(x, 0)).join(' / ') : '—')
               + box('Charges', this.rs(pv.charges), 'to enter · exit ≈ ' + this.rs(pv.charges_exit))
               + (av !== undefined ? box('Available', this.rs(av), (pv.margin + Math.max(0, -pv.net_premium) > av) ? '<b style="color:var(--red)">not enough</b>' : '') : '')
               + '</div>' + (pv.charges_detail ? '<div style="font-size:11.5px;color:var(--text-secondary);margin-top:6px">Entry charges: ' + this.bdLine(pv.charges_detail) + '</div>' : '')
               + '<div id="pt-payoff" style="margin-top:8px"></div>';
        } else h += '<div style="font-size:12px;color:var(--text-secondary);margin-top:8px"><span class="spinner"></span> Working out margin and payoff…</div>';
        h += this.basket.length === 1 ? this.ticketExtrasHtml('fo')
            : '<div style="font-size:11.5px;color:var(--text-secondary);margin-top:8px">🎯 To exit this strategy automatically at a loss or profit (₹), place it, then use <b>P&L exit</b> on its row in your positions.</div>';
        h += '<div style="display:flex;gap:10px;margin-top:10px;flex-wrap:wrap"><button id="pt-place" class="btn" style="padding:10px 22px;font-size:14px;font-weight:800">Place basket (' + this.basket.length + ' leg' + (this.basket.length > 1 ? 's' : '') + ')</button><span style="font-size:11.5px;color:var(--text-secondary);align-self:center">All legs fill together at the live bid/ask, or none do.</span></div></div>';
        el.innerHTML = h;
        if (pv && pv.payoff) this.drawPayoff(document.getElementById('pt-payoff'), pv.payoff, pv.spot);
        document.getElementById('pt-clear').addEventListener('click', () => { this.basket = []; this.preview = null; this.strategyName = null; this.paintBasket(); });
        el.querySelectorAll('.pt-rm').forEach(b => b.addEventListener('click', () => { this.basket.splice(+b.dataset.i, 1); this.preview = null; this.paintBasket(); this.runPreview(); }));
        el.querySelectorAll('.pt-lot').forEach(b => b.addEventListener('change', () => { this.basket[+b.dataset.i].lots = Math.max(1, parseInt(b.value) || 1); this.preview = null; this.paintBasket(); this.runPreview(); }));
        if (this.basket.length === 1) this.wireTicketExtras('fo');
        document.getElementById('pt-place').addEventListener('click', () => this.placeBasket());
    },

    drawPayoff(host, po, spot) {
        if (!host || !po.curve || po.curve.length < 3) return;
        const W = Math.max(280, host.clientWidth || 600), H = 150, m = { l: 56, r: 10, t: 8, b: 20 };
        const xs = po.curve.map(p => p[0]), ys = po.curve.map(p => p[1]);
        const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(0, ...ys), y1 = Math.max(0, ...ys) || 1;
        const X = v => m.l + (v - x0) / (x1 - x0) * (W - m.l - m.r), Y = v => m.t + (y1 - v) / ((y1 - y0) || 1) * (H - m.t - m.b);
        let path = ''; po.curve.forEach((p, i) => { path += (i ? 'L' : 'M') + X(p[0]).toFixed(1) + ',' + Y(p[1]).toFixed(1); });
        const zero = Y(0);
        const area = path + 'L' + X(x1) + ',' + zero + 'L' + X(x0) + ',' + zero + 'Z';
        const lab = v => (Math.abs(v) >= 100000 ? (v / 100000).toFixed(1) + 'L' : Math.abs(v) >= 1000 ? Math.round(v / 1000) + 'k' : Math.round(v));
        host.innerHTML = '<svg width="' + W + '" height="' + H + '" style="display:block;max-width:100%" role="img" aria-label="Payoff at expiry">'
            + '<defs><clipPath id="pt-up"><rect x="0" y="0" width="' + W + '" height="' + zero + '"/></clipPath><clipPath id="pt-dn"><rect x="0" y="' + zero + '" width="' + W + '" height="' + (H - zero) + '"/></clipPath></defs>'
            + '<path d="' + area + '" fill="rgba(22,163,74,0.18)" clip-path="url(#pt-up)"/><path d="' + area + '" fill="rgba(220,38,38,0.16)" clip-path="url(#pt-dn)"/>'
            + '<line x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + zero + '" y2="' + zero + '" stroke="#94a3b8"/>'
            + '<path d="' + path + '" fill="none" stroke="var(--text-accent)" stroke-width="2"/>'
            + (spot ? '<line x1="' + X(spot) + '" x2="' + X(spot) + '" y1="' + m.t + '" y2="' + (H - m.b) + '" stroke="#64748b" stroke-dasharray="3 3"/><text x="' + X(spot) + '" y="' + (H - 5) + '" font-size="10" fill="#64748b" text-anchor="middle">' + (this.isMcx ? 'now ' : 'spot ') + Math.round(spot) + '</text>' : '')
            + '<text x="' + (m.l - 4) + '" y="' + (Y(y1) + 10) + '" font-size="10" fill="#16a34a" text-anchor="end">' + lab(y1) + '</text><text x="' + (m.l - 4) + '" y="' + Y(y0) + '" font-size="10" fill="#dc2626" text-anchor="end">' + lab(y0) + '</text>'
            + '<text x="' + m.l + '" y="' + (H - 5) + '" font-size="10" fill="#64748b">' + Math.round(x0) + '</text><text x="' + (W - m.r) + '" y="' + (H - 5) + '" font-size="10" fill="#64748b" text-anchor="end">' + Math.round(x1) + '</text></svg>'
            + '<div style="font-size:11px;color:var(--text-secondary)">Profit or loss at ' + (po.calendar ? 'the nearer expiry (' + this.e(po.at_date) + '), with the later leg valued at its current implied volatility,' : 'expiry') + ' for each closing price of ' + this.e(this.und) + ' (before charges).</div>';
    },

    async placeBasket() {
        if (!this.basket.length) return;
        const legs = this.basket.map(l => ({ token: l.token, side: l.side, lots: l.lots }));
        const x = legs.length === 1 ? this.ticketValues('fo') : { body: {} };
        if (x.error) return this.toast(x.error, true);
        const btn = document.getElementById('pt-place'); if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Placing…'; }
        try {
            const seg = this.tab;
            const d = await this.call('order', { body: Object.assign({ seg, legs, strategy: this.strategyName || (legs.length > 1 ? 'Custom basket' : null) }, x.body) });
            if (d.pending) {
                const l = this.basket[0];
                this.toast(d.pending.status === 'filled' ? 'Limit order filled straight away (the price was already at or better than ' + this.n(d.pending.price) + ').'
                    : 'Limit order placed: ' + l.side + ' ' + l.lots + '× ' + l.tsym + ' at ' + this.n(d.pending.price) + ' or better. It waits in "Open orders" until the price gets there (today only).');
                this.basket = []; this.preview = null; this.strategyName = null; this.clearTicketExtras('fo'); this.paintBasket();
                this.acct[seg] = d.account; this.paintSummary(); this.paintPositions(); this.paintOrders();
                return;
            }
            if (d.warning) setTimeout(() => this.toast(d.warning, true), 2500);
            this.clearTicketExtras('fo');
            const o = d.order;
            this.toast('Filled ' + o.legs.length + ' leg' + (o.legs.length > 1 ? 's' : '') + ': ' + o.legs.map(l => l.side + ' ' + l.lots + '× ' + l.tsym + ' @ ' + this.n(l.price)).join(', ') + ' · charges ' + this.rs(o.charges) + ' · margin now ' + this.rs(o.margin_after));
            this.basket = []; this.preview = null; this.strategyName = null; this.paintBasket();
            this.acct[seg] = d.account; this.paintSummary(); this.paintPositions(); this.paintOrders();
        } catch (e) { this.toast(e.message, true); if (btn) { btn.disabled = false; btn.innerHTML = 'Place basket'; } }
    },

    // ── positions + orders ──
    paintPositions() {
        const d = this.acct[this.tab], el = document.getElementById('pt-pos'); if (!d || !el) return;
        const eq = this.tab === 'EQ';
        if (eq && this._cvOpen && el.querySelector('.pt-cvrow[data-s="' + this._cvOpen + '"]')) return;   // keep the convert form while it's open
        const xr = this._exOpen && el.querySelector('.pt-exrow[data-k="' + CSS.escape(this._exOpen) + '"]');
        if (xr && xr.style.display !== 'none') return;                                                    // …and the stop-loss / target form
        this._cvOpen = null; this._exOpen = null;
        const pend = (d.pending && d.pending.open) || [];
        const exOf = k => pend.filter(o => o.key === k && (o.kind === 'SL' || o.kind === 'TARGET'));
        const gOf = g => pend.find(o => o.kind === 'GROUP' && o.group === g);
        const badges = k => exOf(k).map(o => '<span style="display:inline-block;margin:3px 4px 0 0;font-size:10.5px;font-weight:700;padding:1px 7px;border-radius:9px;' + (o.kind === 'SL' ? 'background:rgba(220,38,38,0.08);color:var(--red)">SL ' + this.n(o.trigger) : 'background:rgba(22,163,74,0.10);color:var(--green)">TGT ' + this.n(o.price)) + '</span>').join('');
        const exBtn = (k, has) => '<button class="pt-ex" data-k="' + this.e(k) + '" title="Set a stop-loss and/or target" style="font-size:11.5px;padding:4px 10px;border-radius:6px;border:1px solid var(--text-accent);color:var(--text-accent);background:var(--bg-card);cursor:pointer;font-weight:700;margin-right:6px">' + (has ? '✎ SL/Target' : '+ SL/Target') + '</button>';
        const exRow = (k, cols) => '<tr class="pt-exrow" data-k="' + this.e(k) + '" style="display:none"><td colspan="' + cols + '" style="padding:8px 10px;background:rgba(79,70,229,0.05);border-top:1px dashed rgba(79,70,229,0.35)"></td></tr>';
        if (!d.positions.length) { el.innerHTML = '<div class="card" style="margin-bottom:12px;text-align:center;color:var(--text-secondary);font-size:13px;padding:22px">No open positions yet.' + (eq ? ' Type a symbol above, e.g. HINDZINC, and press BUY.' : this.isMcx ? ' Pick B or S on a future (or an option) above.' : ' Pick B or S in the option chain, or build a strategy.') + '</div>'; return; }
        const th = 'padding:7px 8px;font-size:10.5px;color:var(--text-secondary);text-transform:uppercase;text-align:right;white-space:nowrap';
        const td = 'padding:7px 8px;text-align:right;border-top:1px solid rgba(15,23,42,0.05);white-space:nowrap;font-variant-numeric:tabular-nums';
        let h = '<div class="card" style="padding:0;margin-bottom:12px;overflow:hidden"><div style="padding:12px 14px 4px;display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px"><div class="section-title" style="margin:0">' + (eq ? 'Holdings & intraday positions' : this.isMcx ? 'Open commodity positions' : 'Open F&O positions') + '</div>'
            + '<div style="font-size:12.5px">' + (eq ? 'Today ' + this.pnl(d.day_pnl) + ' · intraday ' + this.pnl(d.mis_unrealized) : 'Open P&L ' + this.pnl(d.unrealized)) + '</div></div><div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:12.5px;min-width:640px"><thead><tr>';
        const held = sym => ((d.positions.find(x => x.symbol === sym && x.product === 'CNC') || {}).qty || 0);
        if (eq) {
            h += '<th style="' + th + ';text-align:left">Stock</th><th style="' + th + '">Type</th><th style="' + th + '">Qty</th><th style="' + th + '">Avg</th><th style="' + th + '">LTP</th><th style="' + th + '">Value</th><th style="' + th + '">P&L</th><th style="' + th + '"></th></tr></thead><tbody>';
            d.positions.forEach(p => {
                h += '<tr><td style="' + td + ';text-align:left;font-weight:800">' + this.e(p.symbol) + (typeof app !== 'undefined' && app.stockLinks ? app.stockLinks(p.symbol) : '') + (exOf(p.key).length ? '<div>' + badges(p.key) + '</div>' : '') + '</td><td style="' + td + '">' + (p.product === 'CNC' ? 'Delivery' : '<span style="color:#a16207;font-weight:700">Intraday</span>') + '</td>'
                   + '<td style="' + td + ';color:' + (p.qty < 0 ? 'var(--red)' : 'inherit') + '">' + this.n(p.qty, 0) + '</td><td style="' + td + '">' + this.n(p.avg) + '</td><td style="' + td + '">' + this.n(p.ltp) + ' ' + this.pct(p.chg_pct) + (p.live ? '' : ' <span title="last known price" style="color:#a16207">*</span>') + '</td>'
                   + '<td style="' + td + '">' + this.rs(p.value, 0) + '</td><td style="' + td + '">' + this.pnl(p.pnl) + ' <span style="font-size:11px">' + (p.pnl_pct !== null ? '(' + p.pnl_pct.toFixed(2) + '%)' : '') + '</span></td>'
                   + '<td style="' + td + '">' + exBtn(p.key, exOf(p.key).length) + (p.product === 'MIS' && (p.qty > 0 || held(p.symbol) > 0) ? '<button class="pt-cv" data-s="' + this.e(p.symbol) + '" data-q="' + Math.abs(p.qty) + '" data-long="' + (p.qty > 0 ? 1 : 0) + '" title="Convert this intraday position to delivery" style="font-size:11.5px;padding:4px 10px;border-radius:6px;border:1px solid #a16207;color:#a16207;background:var(--bg-card);cursor:pointer;font-weight:700;margin-right:6px">→ Delivery</button>' : '')
                   + '<button class="pt-x" data-k="' + this.e(p.key) + '" style="font-size:11.5px;padding:4px 10px;border-radius:6px;border:1px solid var(--border-color);background:var(--bg-card);cursor:pointer;font-weight:700">' + (p.qty > 0 ? 'Sell all' : 'Buy back') + '</button></td></tr>'
                   + '<tr class="pt-cvrow" data-s="' + this.e(p.symbol) + '" style="display:none"><td colspan="8" style="padding:8px 10px;background:rgba(161,98,7,0.06);border-top:1px dashed rgba(161,98,7,0.4)"></td></tr>'
                   + exRow(p.key, 8);
            });
        } else {
            h += '<th style="' + th + ';text-align:left">Contract</th><th style="' + th + '">Lots</th><th style="' + th + '">Qty</th><th style="' + th + '">Avg</th><th style="' + th + '">LTP</th><th style="' + th + '">P&L</th><th style="' + th + '"></th></tr></thead><tbody>';
            let lastG = null;
            d.positions.forEach(p => {
                if (p.strategy && p.strategy !== lastG) {
                    const legs = d.positions.filter(x => x.strategy === p.strategy), tot = legs.reduce((a, x) => a + x.pnl, 0);
                    const gx = gOf(p.strategy);
                    h += '<tr style="background:rgba(79,70,229,0.05)"><td colspan="5" style="padding:7px 8px;font-weight:800;color:var(--text-accent)">🧩 ' + this.e(p.strategy_name || 'Strategy') + ' · ' + legs.length + ' legs'
                       + (gx ? ' <span style="font-size:10.5px;font-weight:700;padding:1px 7px;border-radius:9px;background:rgba(15,23,42,0.06);color:var(--text-primary)">auto-exit at ' + [gx.sl_loss ? '<span style="color:var(--red)">−' + this.rs(gx.sl_loss, 0) + '</span>' : '', gx.target_profit ? '<span style="color:var(--green)">+' + this.rs(gx.target_profit, 0) + '</span>' : ''].filter(Boolean).join(' / ') + '</span>' : '')
                       + '</td><td style="' + td + ';border:none">' + this.pnl(tot) + '</td><td style="' + td + ';border:none"><button class="pt-gx" data-g="' + p.strategy + '" title="Exit every leg automatically when the strategy\'s P&L reaches a loss or profit you choose" style="font-size:11.5px;padding:4px 10px;border-radius:6px;border:1px solid var(--text-accent);color:var(--text-accent);background:var(--bg-card);cursor:pointer;font-weight:700;margin-right:6px">' + (gx ? '✎ P&L exit' : '+ P&L exit') + '</button><button class="pt-xs" data-g="' + p.strategy + '" style="font-size:11.5px;padding:4px 10px;border-radius:6px;border:1px solid var(--red);color:var(--red);background:var(--bg-card);cursor:pointer;font-weight:700">Exit strategy</button></td></tr>' + exRow('g:' + p.strategy, 7);
                }
                lastG = p.strategy;
                h += '<tr><td style="' + td + ';text-align:left;font-weight:700' + (p.strategy ? ';padding-left:22px' : '') + '">' + this.e(p.tsym) + '<div style="font-size:10.5px;color:var(--text-secondary);font-weight:500">' + (p.kind === 'FUT' ? 'Future' : (p.kind === 'CE' ? 'Call ' : 'Put ') + this.n(p.strike)) + ' · exp ' + this.dlab(p.expiry) + (p.spot && !(this.isMcx && p.kind === 'FUT') ? (this.isMcx ? ' · future ' : ' · spot ') + this.n(p.spot, 0) : '') + '</div>' + (exOf(p.key).length ? '<div>' + badges(p.key) + '</div>' : '') + '</td>'
                   + '<td style="' + td + ';color:' + (p.qty < 0 ? 'var(--red)' : 'var(--green)') + ';font-weight:700">' + (p.qty < 0 ? '−' : '+') + this.n(Math.abs(p.lots), 0) + '</td><td style="' + td + '">' + this.n(p.qty, 0) + '</td><td style="' + td + '">' + this.n(p.avg) + '</td>'
                   + '<td style="' + td + '">' + this.n(p.ltp) + ' ' + this.pct(p.chg_pct) + (p.live ? '' : ' <span title="last known price" style="color:#a16207">*</span>') + '</td><td style="' + td + '">' + this.pnl(p.pnl) + '</td>'
                   + '<td style="' + td + '">' + exBtn(p.key, exOf(p.key).length) + '<button class="pt-x" data-k="' + this.e(p.key) + '" style="font-size:11.5px;padding:4px 10px;border-radius:6px;border:1px solid var(--border-color);background:var(--bg-card);cursor:pointer;font-weight:700">Exit</button></td></tr>'
                   + exRow(p.key, 7);
            });
        }
        h += '</tbody></table></div>' + (eq ? '' : '<div style="font-size:11px;color:var(--text-secondary);padding:6px 12px 10px">Premium received from selling is held until you close the position; losses on open positions reduce what\'s available. ' + (this.isMcx ? 'Expired contracts settle automatically after MCX closes on expiry day: futures at their last price, options at their value against the underlying future (in cash; on the real exchange an in-the-money option turns into a future).' : 'Expired contracts settle automatically at their value at 3:30 PM on expiry day.') + '</div>') + '</div>';
        el.innerHTML = h;
        el.querySelectorAll('.pt-x').forEach(b => b.addEventListener('click', async () => {
            b.disabled = true;
            try { const r = await this.call('close', { body: eq ? { seg: 'EQ', key: b.dataset.k } : { seg: this.tab, keys: [b.dataset.k] } }); this.acct[this.tab] = r.account; this.toast('Position closed.'); this.paintSummary(); this.paintPositions(); this.paintOrders(); }
            catch (e) { b.disabled = false; this.toast(e.message, true); }
        }));
        el.querySelectorAll('.pt-cv').forEach(b => b.addEventListener('click', () => {
            const sym = b.dataset.s, max = +b.dataset.q, long = b.dataset.long === '1';
            const row = el.querySelector('.pt-cvrow[data-s="' + sym + '"]'); if (!row) return;
            if (row.style.display !== 'none') { row.style.display = 'none'; this._cvOpen = null; return; }
            el.querySelectorAll('.pt-cvrow').forEach(r => { r.style.display = 'none'; });
            this._cvOpen = sym;
            const pos = d.positions.find(x => x.symbol === sym && x.product === 'MIS') || {};
            const maxQ = long ? max : Math.min(max, held(sym));
            row.style.display = '';
            row.firstElementChild.innerHTML = '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;font-size:12.5px">'
                + '<b>Convert ' + this.e(sym) + ' Intraday → Delivery</b>'
                + '<label>Qty <input class="pt-cvq" type="number" min="1" max="' + maxQ + '" value="' + maxQ + '" style="width:90px;padding:5px 8px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-card);color:var(--text-primary)"> of ' + maxQ + '</label>'
                + '<span class="pt-cvinfo" style="color:var(--text-secondary)"></span>'
                + '<button class="pt-cvgo" style="padding:6px 14px;border-radius:6px;border:none;background:#a16207;color:#fff;font-weight:800;cursor:pointer">Convert</button>'
                + '<button class="pt-cvno" style="padding:6px 10px;border-radius:6px;border:1px solid var(--border-color);background:var(--bg-card);cursor:pointer">Cancel</button></div>'
                + '<div style="font-size:11px;color:var(--text-secondary);margin-top:5px">' + (long
                    ? 'The shares move to your holdings at your buy price (' + this.n(pos.avg) + '). The full value is paid from cash instead of 20% margin, and the extra delivery charges (STT 0.1%, stamp duty) apply.'
                    : 'Your short sale at ' + this.n(pos.avg) + ' becomes a sale of shares you hold in Delivery (profit or loss booked against their cost); delivery STT and the DP charge apply.') + '</div>';
            const qi = row.querySelector('.pt-cvq'), info = row.querySelector('.pt-cvinfo');
            const upd = () => { const q = Math.max(0, Math.min(maxQ, +qi.value || 0)); info.textContent = long ? 'Needs about ' + this.rs(q * (pos.avg || 0), 0) + ' of available cash' : 'You receive about ' + this.rs(q * (pos.avg || 0), 0); };
            qi.addEventListener('input', upd); upd();
            row.querySelector('.pt-cvno').addEventListener('click', () => { row.style.display = 'none'; this._cvOpen = null; });
            row.querySelector('.pt-cvgo').addEventListener('click', async (ev) => {
                const btn = ev.currentTarget; btn.disabled = true;
                try {
                    const r = await this.call('convert', { body: { symbol: sym, qty: +qi.value, to: 'CNC' } });
                    this._cvOpen = null;
                    this.acct.EQ = r.account; this.toast('Converted ' + r.order.qty + ' ' + sym + ' to Delivery.');
                    this.paintSummary(); this.paintPositions(); this.paintOrders();
                } catch (e) { btn.disabled = false; this.toast(e.message, true); }
            });
        }));
        el.querySelectorAll('.pt-ex').forEach(b => b.addEventListener('click', () => this.openExitForm(el, d, b.dataset.k, exOf(b.dataset.k))));
        el.querySelectorAll('.pt-gx').forEach(b => b.addEventListener('click', () => this.openGroupExitForm(el, d, b.dataset.g, gOf(b.dataset.g))));
        el.querySelectorAll('.pt-xs').forEach(b => b.addEventListener('click', async () => {
            b.disabled = true;
            try { const r = await this.call('close', { body: { seg: this.tab, strategy: b.dataset.g } }); this.acct[this.tab] = r.account; this.toast('Strategy closed: all legs squared off.'); this.paintSummary(); this.paintPositions(); this.paintOrders(); }
            catch (e) { b.disabled = false; this.toast(e.message, true); }
        }));
    },

    _toggleExRow(el, k) {
        const row = el.querySelector('.pt-exrow[data-k="' + CSS.escape(k) + '"]'); if (!row) return null;
        if (row.style.display !== 'none') { row.style.display = 'none'; this._exOpen = null; return null; }
        el.querySelectorAll('.pt-exrow, .pt-cvrow').forEach(r => { r.style.display = 'none'; });
        this._cvOpen = null; this._exOpen = k; row.style.display = '';
        return row;
    },
    _exInp(cls, v, ph) { return '<input class="' + cls + '" type="number" step="0.05" min="0" inputmode="decimal" placeholder="' + ph + '" value="' + (v || '') + '" style="width:110px;padding:5px 8px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-card);color:var(--text-primary)">'; },

    openExitForm(el, d, key, cur) {
        const row = this._toggleExRow(el, key); if (!row) return;
        const p = d.positions.find(x => x.key === key) || {}, long = p.qty > 0, eq = this.tab === 'EQ';
        const sl = (cur.find(o => o.kind === 'SL') || {}).trigger, tg = (cur.find(o => o.kind === 'TARGET') || {}).price;
        const name = eq ? p.symbol : p.tsym, qtyTxt = eq ? this.n(Math.abs(p.qty), 0) + ' shares' : this.n(Math.abs(p.lots), 0) + ' lot' + (Math.abs(p.lots) > 1 ? 's' : '');
        const unit = eq ? Math.abs(p.qty) : Math.abs(p.qty);
        const btn = 'padding:6px 14px;border-radius:6px;font-weight:800;cursor:pointer';
        row.firstElementChild.innerHTML = '<div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;font-size:12.5px">'
            + '<b>' + this.e(name) + ' · ' + (long ? 'bought' : 'sold') + ' ' + qtyTxt + ' @ ' + this.n(p.avg) + ' · now ' + this.n(p.ltp) + '</b>'
            + '<label>🛑 Stop-loss ' + this._exInp('pt-exsl', sl, long ? 'below ' + this.n(p.ltp) : 'above ' + this.n(p.ltp)) + '</label>'
            + '<label>🎯 Target ' + this._exInp('pt-extg', tg, long ? 'above ' + this.n(p.ltp) : 'below ' + this.n(p.ltp)) + '</label>'
            + '<button class="pt-exgo" style="' + btn + ';border:none;background:var(--text-accent);color:#fff">Save</button>'
            + (cur.length ? '<button class="pt-exrm" style="' + btn + ';border:1px solid var(--red);color:var(--red);background:var(--bg-card)">Remove</button>' : '')
            + '<button class="pt-exno" style="padding:6px 10px;border-radius:6px;border:1px solid var(--border-color);background:var(--bg-card);cursor:pointer">Cancel</button></div>'
            + '<div class="pt-exinfo" style="font-size:11.5px;color:var(--text-secondary);margin-top:6px;line-height:1.5"></div>'
            + '<div style="font-size:11px;color:var(--text-secondary);margin-top:4px;line-height:1.5">For the whole position. The stop-loss closes it <b>at the market</b> as soon as the price ' + (long ? 'falls to' : 'rises to') + ' it (in a fast move or a gap it can fill worse than your price); the target closes it at your price or better. When one fills, the other is cancelled. Checked every few seconds while the market is open; stays until it fills, you remove it, or the position is closed.</div>';
        const si = row.querySelector('.pt-exsl'), ti = row.querySelector('.pt-extg'), info = row.querySelector('.pt-exinfo');
        const upd = () => {
            const a = parseFloat(si.value), b = parseFloat(ti.value), parts = [];
            if (a > 0) parts.push('If it hits ' + this.n(a) + ': ' + this.pnl((long ? a - p.avg : p.avg - a) * unit) + ' on this position');
            if (b > 0) parts.push('if it reaches ' + this.n(b) + ': ' + this.pnl((long ? b - p.avg : p.avg - b) * unit));
            info.innerHTML = parts.length ? parts.join(' · ') + ' (before charges)' : 'Fill one or both.';
        };
        si.addEventListener('input', upd); ti.addEventListener('input', upd); upd();
        row.querySelector('.pt-exno').addEventListener('click', () => { row.style.display = 'none'; this._exOpen = null; });
        const send = async (body, msg) => {
            try {
                const r = await this.call('exits', { body: Object.assign({ seg: this.tab, key }, body) });
                this._exOpen = null; this.acct[this.tab] = r.account; this.toast(msg);
                this.paintSummary(); this.paintPositions(); this.paintOrders();
            } catch (e) { this.toast(e.message, true); }
        };
        row.querySelector('.pt-exgo').addEventListener('click', () => {
            if (!(parseFloat(si.value) > 0) && !(parseFloat(ti.value) > 0)) return this.toast('Enter a stop-loss, a target, or both.', true);
            send({ sl: si.value || null, target: ti.value || null }, 'Saved. ' + this.e(name) + ' will be closed automatically at your ' + [si.value ? 'stop-loss' : '', ti.value ? 'target' : ''].filter(Boolean).join(' or ') + '.');
        });
        const rm = row.querySelector('.pt-exrm'); if (rm) rm.addEventListener('click', () => send({}, 'Stop-loss / target removed.'));
    },

    openGroupExitForm(el, d, g, cur) {
        const row = this._toggleExRow(el, 'g:' + g); if (!row) return;
        const legs = d.positions.filter(x => x.strategy === g), tot = legs.reduce((a, x) => a + x.pnl, 0);
        const btn = 'padding:6px 14px;border-radius:6px;font-weight:800;cursor:pointer';
        cur = cur || {};
        row.firstElementChild.innerHTML = '<div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;font-size:12.5px">'
            + '<b>Exit all ' + legs.length + ' legs automatically when the open P&L (now ' + this.pnl(tot) + ')</b>'
            + '<label>🛑 falls to −₹ ' + this._exInp('pt-gxl', cur.sl_loss, 'loss, e.g. 3000') + '</label>'
            + '<label>🎯 or rises to +₹ ' + this._exInp('pt-gxp', cur.target_profit, 'profit, e.g. 5000') + '</label>'
            + '<button class="pt-gxgo" style="' + btn + ';border:none;background:var(--text-accent);color:#fff">Save</button>'
            + (cur.id ? '<button class="pt-gxrm" style="' + btn + ';border:1px solid var(--red);color:var(--red);background:var(--bg-card)">Remove</button>' : '')
            + '<button class="pt-gxno" style="padding:6px 10px;border-radius:6px;border:1px solid var(--border-color);background:var(--bg-card);cursor:pointer">Cancel</button></div>'
            + '<div style="font-size:11px;color:var(--text-secondary);margin-top:6px;line-height:1.5">Amounts are the strategy\'s total open profit or loss in rupees (before exit charges). When either is reached, every leg is closed at the market together. Checked every few seconds while the market is open.</div>';
        row.querySelector('.pt-gxno').addEventListener('click', () => { row.style.display = 'none'; this._exOpen = null; });
        const send = async (body, msg) => {
            try {
                const r = await this.call('group-exit', { body: Object.assign({ seg: this.tab, group: g }, body) });
                this._exOpen = null; this.acct[this.tab] = r.account; this.toast(msg);
                this.paintSummary(); this.paintPositions(); this.paintOrders();
            } catch (e) { this.toast(e.message, true); }
        };
        const li = row.querySelector('.pt-gxl'), pi = row.querySelector('.pt-gxp');
        row.querySelector('.pt-gxgo').addEventListener('click', () => {
            if (!(parseFloat(li.value) > 0) && !(parseFloat(pi.value) > 0)) return this.toast('Enter a loss amount, a profit amount, or both.', true);
            send({ sl_loss: li.value || null, target_profit: pi.value || null }, 'Saved. The strategy will be exited automatically.');
        });
        const rm = row.querySelector('.pt-gxrm'); if (rm) rm.addEventListener('click', () => send({}, 'P&L exit removed.'));
    },

    // open (waiting) orders: limit entries, stop-losses, targets, strategy P&L exits
    paintPending() {
        const d = this.acct[this.tab], el = document.getElementById('pt-pend'); if (!d || !el) return;
        const pd = d.pending || { open: [], recent: [] };
        // tell the user when something filled since the last refresh
        this._seenDone = this._seenDone || {};
        const seen = this._seenDone[this.tab];
        const doneIds = pd.recent.filter(o => o.status === 'filled' || o.status === 'rejected').map(o => o.id);
        if (seen) pd.recent.filter(o => (o.status === 'filled' || o.status === 'rejected') && !seen.has(o.id) && !this._justPlaced).slice(0, 2)
            .forEach(o => this.toast((o.status === 'filled' ? '✅ ' : '⚠️ ') + this.e(o.label || '') + ': ' + this.e(o.note || o.status), o.status !== 'filled'));
        this._seenDone[this.tab] = new Set(doneIds);
        if (!pd.open.length && !pd.recent.length) { el.innerHTML = ''; return; }
        const kindTxt = o => o.kind === 'LIMIT' ? '<b style="color:' + (o.side === 'BUY' ? 'var(--green)' : 'var(--red)') + '">LIMIT ' + o.side + '</b>'
            : o.kind === 'SL' ? '<b style="color:var(--red)">STOP-LOSS</b>' : o.kind === 'TARGET' ? '<b style="color:var(--green)">TARGET</b>' : '<b style="color:var(--text-accent)">P&L EXIT</b>';
        const qty = o => o.lots ? o.lots + ' lot' + (o.lots > 1 ? 's' : '') : (o.qty ? this.n(o.qty, 0) : '');
        const what = o => {
            if (o.kind === 'GROUP') return 'exit all legs of <b>' + this.e(o.label) + '</b> when the open P&L reaches ' + [o.sl_loss ? '−' + this.rs(o.sl_loss, 0) : '', o.target_profit ? '+' + this.rs(o.target_profit, 0) : ''].filter(Boolean).join(' or ');
            const nm = '<b>' + this.e(o.label) + '</b>' + (o.product ? ' <span style="color:var(--text-secondary)">' + (o.product === 'CNC' ? 'Delivery' : 'Intraday') + '</span>' : '');
            if (o.kind === 'SL') return o.side.toLowerCase() + ' ' + qty(o) + ' ' + nm + ' at the market when the price ' + (o.side === 'SELL' ? 'falls to ' : 'rises to ') + '<b>' + this.n(o.trigger) + '</b>';
            if (o.kind === 'TARGET') return o.side.toLowerCase() + ' ' + qty(o) + ' ' + nm + ' at <b>' + this.n(o.price) + '</b> or better';
            const a = o.attach || {};
            return o.side.toLowerCase() + ' ' + qty(o) + ' ' + nm + ' at <b>' + this.n(o.price) + '</b> or better' + (a.sl || a.target ? ' · then ' + [a.sl ? 'SL ' + this.n(a.sl) : '', a.target ? 'target ' + this.n(a.target) : ''].filter(Boolean).join(', ') : '');
        };
        const ltpOf = o => {
            if (o.kind === 'GROUP') return '';
            const p = d.positions.find(x => x.key === o.key || (this.tab === 'EQ' ? x.symbol === o.symbol : x.key === o.token));
            const v = p ? p.ltp : (this.tab === 'EQ' && this.eqQuote && this.eqQuote.symbol === o.symbol ? this.eqQuote.ltp : null);
            return v ? 'now ' + this.n(v) : '';
        };
        let h = '<div class="card" style="margin-bottom:12px;padding:12px 14px"><div style="display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:6px"><div class="section-title" style="margin:0">⏳ Open orders (' + pd.open.length + ')</div><span style="font-size:11px;color:var(--text-secondary)">checked every few seconds while the market is open</span></div>';
        if (!pd.open.length) h += '<div style="font-size:12.5px;color:var(--text-secondary);padding:8px 0">No orders waiting. Use <b>Limit</b> or <b>Stop-loss / Target</b> on the order form, or <b>+ SL/Target</b> on a position.</div>';
        pd.open.forEach(o => {
            h += '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:7px 0;border-top:1px solid rgba(15,23,42,0.05);font-size:12.5px">'
               + '<span style="min-width:96px">' + kindTxt(o) + '</span><span style="flex:1;min-width:220px">' + what(o) + '</span>'
               + '<span style="color:var(--text-secondary);font-size:11.5px">' + ltpOf(o) + (o.kind === 'LIMIT' ? ' · today only' : '') + '</span>'
               + '<button class="pt-pc" data-id="' + o.id + '" style="font-size:11.5px;padding:3px 10px;border-radius:6px;border:1px solid var(--border-color);background:var(--bg-card);cursor:pointer;font-weight:700">Cancel</button></div>';
        });
        if (pd.recent.length) {
            const st = o => o.status === 'filled' ? '<span style="color:var(--green);font-weight:700">filled' + (o.fill_price ? ' @ ' + this.n(o.fill_price) : '') + '</span>' : o.status === 'rejected' ? '<span style="color:var(--red);font-weight:700">rejected</span>' : '<span style="color:var(--text-secondary);font-weight:700">cancelled</span>';
            h += '<details style="margin-top:6px"' + (this._pendRecentOpen ? ' open' : '') + ' id="pt-pr"><summary style="cursor:pointer;font-size:12px;color:var(--text-secondary)">Recently filled / cancelled (' + pd.recent.length + ')</summary>';
            pd.recent.forEach(o => {
                h += '<div style="display:flex;gap:10px;flex-wrap:wrap;padding:5px 0;border-top:1px solid rgba(15,23,42,0.05);font-size:12px"><span style="color:var(--text-secondary);min-width:130px">' + this.e(o.closed || '') + '</span><span style="min-width:90px">' + kindTxt(o) + '</span><span style="flex:1;min-width:200px">' + what(o) + '</span><span>' + st(o) + (o.note && o.status !== 'filled' ? ' <i style="color:var(--text-secondary)">' + this.e(o.note) + '</i>' : '') + '</span></div>';
            });
            h += '</details>';
        }
        el.innerHTML = h + '</div>';
        const det = document.getElementById('pt-pr'); if (det) det.addEventListener('toggle', () => { this._pendRecentOpen = det.open; });
        el.querySelectorAll('.pt-pc').forEach(b => b.addEventListener('click', async () => {
            b.disabled = true;
            try { const r = await this.call('pending/cancel', { body: { seg: this.tab, id: b.dataset.id } }); this.acct[this.tab] = r.account; this.toast('Order cancelled.'); this.paintSummary(); this.paintPositions(); this.paintOrders(); }
            catch (e) { b.disabled = false; this.toast(e.message, true); }
        }));
    },

    paintOrders() {
        this.paintPending();
        const d = this.acct[this.tab], el = document.getElementById('pt-orders'); if (!d || !el) return;
        if (!d.orders.length) { el.innerHTML = ''; return; }
        const open = this.ls_open = this.ls_open === undefined ? false : this.ls_open;
        let h = '<details class="card" style="margin-bottom:12px"' + (open ? ' open' : '') + ' id="pt-od"><summary style="cursor:pointer;font-weight:800;color:var(--text-primary);font-size:13.5px">🧾 Order history (' + d.orders.length + ')</summary><div style="display:grid;gap:4px;margin-top:8px;font-size:12px">';
        d.orders.slice(0, 40).forEach(o => {
            let t;
            if (o.legs) t = o.legs.map(l => '<b style="color:' + (l.side === 'BUY' ? 'var(--green)' : l.side === 'SELL' ? 'var(--red)' : 'inherit') + '">' + l.side + '</b> ' + (l.lots ? l.lots + '× ' : '') + this.e(l.tsym) + ' @ ' + this.n(l.price)).join(' · ') + (o.strategy ? ' <span style="color:var(--text-accent)">(' + this.e(o.strategy) + ')</span>' : '');
            else if (o.symbol && o.side === 'CONVERT') t = '<b style="color:#a16207">CONVERT</b> ' + o.qty + ' ' + this.e(o.symbol) + ' Intraday → Delivery @ ' + this.n(o.price);
            else if (o.symbol) t = '<b style="color:' + (o.side === 'BUY' ? 'var(--green)' : 'var(--red)') + '">' + o.side + '</b> ' + o.qty + ' ' + this.e(o.symbol) + ' @ ' + this.n(o.price) + ' · ' + (o.product === 'CNC' ? 'Delivery' : 'Intraday');
            else t = '';
            h += '<div style="padding:5px 0;border-top:1px solid rgba(15,23,42,0.05);display:flex;gap:10px;flex-wrap:wrap"><span style="color:var(--text-secondary);min-width:140px">' + this.e(o.time) + '</span><span style="flex:1;min-width:200px">' + t + (o.note ? ' <i style="color:var(--text-secondary)">' + this.e(o.note) + '</i>' : '') + '</span>'
               + '<span style="color:var(--text-secondary)">' + (o.charges ? 'charges ' + this.rs(o.charges) : '') + (o.realized ? ' · P&L ' + this.pnl(o.realized) : '') + '</span>'
               + (o.charges_detail && o.charges ? '<div style="flex-basis:100%;font-size:11px;color:var(--text-secondary)">' + this.bdLine(o.charges_detail) + '</div>' : '') + '</div>';
        });
        el.innerHTML = h + '</div></details>';
        const det = document.getElementById('pt-od'); if (det) det.addEventListener('toggle', () => { this.ls_open = det.open; });
    },

    // ── admin ──
    async showAdmin(b) {
        b.innerHTML = '<div class="card"><span class="spinner"></span></div>';
        try {
            const d = await this.call('admin/requests');
            this._pending = d.pending; this.paintTabs();
            const s = d.data || {}, m = s.master || {};
            let h = '<div id="pt-users" class="card" style="margin-bottom:12px"><div class="section-title">👥 Who is using Paper Trading</div><span class="spinner"></span></div>'
                + '<div class="card" style="margin-bottom:12px;font-size:12.5px;line-height:1.8"><div class="section-title">📡 Live data (Angel One)</div>'
                + (s.configured ? '✅ Connected settings found' : '❌ Not connected: add ANGEL_API_KEY, ANGEL_CLIENT_CODE, ANGEL_PIN and ANGEL_TOTP_SECRET in Azure settings')
                + ' · login: ' + (s.logged_in ? '✅ OK' : (s.error ? '❌ ' + this.e(s.error) : 'not tried yet'))
                + ' · last good call: ' + this.e(s.last_ok || '—')
                + '<br>Instrument list: ' + (m.loaded_at ? this.n(m.equities, 0) + ' stocks, ' + this.n(m.fo_underlyings, 0) + ' F&O underlyings, loaded ' + this.e(m.loaded_at) : 'not loaded yet') + (m.error ? ' · <span style="color:var(--red)">' + this.e(m.error) + '</span>' : '') + '</div>';
            const A = d.access || [];
            h += '<div class="card" style="margin-bottom:12px"><div class="section-title">🔐 Access requests</div>';
            if (d.access_required === false) h += '<div style="color:var(--text-secondary);font-size:13px">Paper Trading is currently <b>open to every signed-in user</b>, so no approval is needed. (The approval step can be switched back on later.)</div>';
            else if (!A.length) h += '<div style="color:var(--text-secondary);font-size:13px">Nobody has asked for access yet. Signed-in users see a "Request access" button on Paper Trading; admins always have access.</div>';
            else {
                const lab = { pending: '<b style="color:#a16207">Waiting</b>', approved: '<span style="color:var(--green);font-weight:700">Has access</span>', rejected: '<span style="color:var(--red)">Rejected</span>', revoked: '<span style="color:var(--red)">Revoked</span>' };
                const btn = (email, act, txt, solid) => '<button class="pt-acc" data-e="' + this.e(email) + '" data-a="' + act + '" style="padding:5px 12px;border-radius:6px;font-weight:700;cursor:pointer;' + (solid ? 'border:none;background:var(--green);color:#fff' : 'border:1px solid var(--red);background:none;color:var(--red)') + '">' + txt + '</button>';
                h += '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:12.5px;min-width:640px"><thead><tr style="text-align:left;color:var(--text-secondary);font-size:10.5px;text-transform:uppercase"><th style="padding:6px">Asked</th><th style="padding:6px">User</th><th style="padding:6px">Note</th><th style="padding:6px">Status</th><th></th></tr></thead><tbody>';
                A.forEach(r => {
                    const acts = r.status === 'pending' ? btn(r.email, 'approve', 'Approve', true) + ' ' + btn(r.email, 'reject', 'Reject')
                        : r.status === 'approved' ? btn(r.email, 'revoke', 'Revoke') : btn(r.email, 'approve', 'Give access', true);
                    h += '<tr style="border-top:1px solid rgba(15,23,42,0.06)"><td style="padding:6px;white-space:nowrap">' + this.e(r.requested_at || '') + '</td>'
                       + '<td style="padding:6px"><b>' + this.e(r.name || '') + '</b><div style="font-size:11px;color:var(--text-secondary)">' + this.e(r.email) + (r.has_accounts ? ' · has practice accounts' : '') + '</div></td>'
                       + '<td style="padding:6px;color:var(--text-secondary);max-width:260px">' + this.e(r.note || '') + '</td>'
                       + '<td style="padding:6px">' + (lab[r.status] || this.e(r.status)) + (r.decided_at ? '<div style="font-size:11px;color:var(--text-secondary)">' + this.e(r.decided_at) + '</div>' : '') + '</td>'
                       + '<td style="padding:6px;white-space:nowrap">' + acts + '</td></tr>';
                });
                h += '</tbody></table></div>';
            }
            h += '</div>';
            h += '<div class="card"><div class="section-title">🛡️ Fresh-start requests</div>';
            if (!d.items.length) h += '<div style="color:var(--text-secondary);font-size:13px">No requests yet.</div>';
            else {
                h += '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:12.5px;min-width:640px"><thead><tr style="text-align:left;color:var(--text-secondary);font-size:10.5px;text-transform:uppercase"><th style="padding:6px">When</th><th style="padding:6px">User</th><th style="padding:6px">Account</th><th style="padding:6px;text-align:right">Value at request</th><th style="padding:6px">Status</th><th></th></tr></thead><tbody>';
                d.items.forEach(r => {
                    h += '<tr style="border-top:1px solid rgba(15,23,42,0.06)"><td style="padding:6px">' + this.e(r.at) + '</td><td style="padding:6px"><b>' + this.e(r.name || '') + '</b><div style="font-size:11px;color:var(--text-secondary)">' + this.e(r.email) + '</div></td>'
                       + '<td style="padding:6px">' + ({ FO: 'F&O ₹10 L', MCX: 'Commodity ₹10 L' }[r.seg] || 'Stocks ₹5 L') + (r.refills_so_far ? ' · ' + r.refills_so_far + ' before' : '') + '</td><td style="padding:6px;text-align:right">' + this.rs(r.account_value, 0) + '</td>'
                       + '<td style="padding:6px">' + (r.status === 'pending' ? '<b style="color:#a16207">Waiting</b>' : (r.status === 'approved' ? '<span style="color:var(--green)">Approved</span>' : '<span style="color:var(--red)">Rejected</span>') + '<div style="font-size:11px;color:var(--text-secondary)">' + this.e(r.decided_at || '') + '</div>') + '</td>'
                       + '<td style="padding:6px;white-space:nowrap">' + (r.status === 'pending' ? '<button class="pt-dec" data-id="' + r.id + '" data-a="1" style="padding:5px 12px;border-radius:6px;border:none;background:var(--green);color:#fff;font-weight:700;cursor:pointer">Approve</button> <button class="pt-dec" data-id="' + r.id + '" data-a="0" style="padding:5px 12px;border-radius:6px;border:1px solid var(--red);background:none;color:var(--red);font-weight:700;cursor:pointer">Reject</button>' : '') + '</td></tr>';
                });
                h += '</tbody></table></div>';
            }
            b.innerHTML = h + '</div>';
            this.loadUsers();
            b.querySelectorAll('.pt-acc').forEach(x => x.addEventListener('click', async () => {
                x.disabled = true;
                try { await this.call('admin/access', { body: { email: x.dataset.e, action: x.dataset.a } }); this.toast({ approve: 'Access given.', reject: 'Request rejected.', revoke: 'Access revoked.' }[x.dataset.a]); this.showAdmin(b); }
                catch (e) { x.disabled = false; this.toast(e.message, true); }
            }));
            b.querySelectorAll('.pt-dec').forEach(x => x.addEventListener('click', async () => {
                x.disabled = true;
                try { await this.call('admin/decide', { body: { id: x.dataset.id, approve: x.dataset.a === '1' } }); this.toast(x.dataset.a === '1' ? 'Approved: the account has a fresh balance.' : 'Rejected.'); this.showAdmin(b); }
                catch (e) { x.disabled = false; this.toast(e.message, true); }
            }));
        } catch (e) { b.innerHTML = '<div class="card" style="color:var(--red)">' + this.e(e.message) + '</div>'; }
    },

    // Admin: every user with a practice account, what they trade and their P&L (live prices).
    async loadUsers() {
        const el = document.getElementById('pt-users'); if (!el) return;
        let d;
        try { d = await this.call('admin/users'); }
        catch (e) { el.innerHTML = '<div class="section-title">👥 Who is using Paper Trading</div><div style="color:var(--red);font-size:13px">' + this.e(e.message) + '</div>'; return; }
        if (!document.getElementById('pt-users')) return;
        const pc = (v) => (v === null || v === undefined) ? '' : '<span style="font-size:11px;color:' + (v > 0 ? 'var(--green)' : v < 0 ? 'var(--red)' : 'var(--text-secondary)') + '">' + (v > 0 ? '+' : '') + Number(v).toFixed(2) + '%</span>';
        const money = (v) => '<b style="color:' + (v > 0 ? 'var(--green)' : v < 0 ? 'var(--red)' : 'var(--text-primary)') + '">' + (v > 0 ? '+' : '') + this.rs(v) + '</b>';
        const segCell = (x) => {
            if (!x) return '<span style="color:var(--text-secondary)">—</span>';
            if (!x.active) return '<span style="color:var(--text-secondary);font-size:12px">opened, no trades</span>';
            return money(x.pnl) + ' ' + pc(x.pnl_pct)
                + '<div style="font-size:11px;color:var(--text-secondary);line-height:1.5">booked ' + this.rs(x.realized, 0) + ' · open ' + this.rs(x.unrealized, 0) + ' · charges ' + this.rs(x.charges, 0)
                + '<br>' + x.trades + ' trade' + (x.trades === 1 ? '' : 's') + ' · ' + x.open_positions + ' open' + (x.refills ? ' · ' + x.refills + ' fresh start' + (x.refills > 1 ? 's' : '') : '') + '</div>';
        };
        const U = d.users || [], bu = d.by_use || {}, bs = d.by_seg || {};
        const badgeColor = u => u.using === 'Not traded yet' ? '#94a3b8' : (u.using_segs || []).length > 1 ? '#0891b2' : ({ EQ: '#2563eb', FO: '#7c3aed', MCX: '#b45309' }[(u.using_segs || [])[0]] || '#64748b');
        let h = '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap"><div class="section-title" style="margin:0">👥 Who is using Paper Trading</div>'
            + '<button id="pt-users-r" style="padding:5px 12px;border-radius:6px;border:1px solid var(--border-color);background:var(--bg-card);cursor:pointer;font-size:12px">↻ Refresh</button></div>'
            + '<div style="font-size:12.5px;color:var(--text-secondary);margin:6px 0 10px;line-height:1.6">' + d.count + ' user' + (d.count === 1 ? '' : 's') + ' · '
            + (bs.EQ || 0) + ' trade Equity · ' + (bs.FO || 0) + ' F&O · ' + (bs.MCX || 0) + ' Commodity' + (bu['More than one'] ? ' (' + bu['More than one'] + ' in more than one)' : '') + ' · ' + (bu['Not traded yet'] || 0) + ' not traded yet'
            + '<br>All users together: Equity ' + money(d.total_pnl.EQ) + ' · F&O ' + money(d.total_pnl.FO) + ' · Commodity ' + money(d.total_pnl.MCX || 0)
            + ' <span style="font-size:11px">(P&L = account value now − starting capital; open positions at ' + (d.live ? 'live Angel One prices' : 'last known prices') + ', ' + this.e(d.as_of) + ')</span></div>';
        if (!U.length) h += '<div style="color:var(--text-secondary);font-size:13px">Nobody has opened Paper Trading yet.</div>';
        else {
            const th = 'padding:7px 8px;text-align:left;font-size:11px;text-transform:uppercase;color:var(--text-secondary);font-weight:700;white-space:nowrap';
            const td = 'padding:8px;border-top:1px solid rgba(15,23,42,0.06);vertical-align:top';
            h += '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:12.5px;min-width:1000px"><thead><tr>'
               + '<th style="' + th + '">User</th><th style="' + th + '">Using</th><th style="' + th + '">Equity P&L (₹5 L)</th><th style="' + th + '">F&O P&L (₹10 L)</th><th style="' + th + '">Commodity P&L (₹10 L)</th><th style="' + th + '">Total P&L</th><th style="' + th + '">Last trade</th></tr></thead><tbody>';
            U.forEach(u => {
                h += '<tr><td style="' + td + '"><b>' + this.e(u.name || u.email.split('@')[0]) + '</b><div style="font-size:11.5px;color:var(--text-secondary)">' + this.e(u.email) + '</div></td>'
                   + '<td style="' + td + '"><span style="display:inline-block;white-space:nowrap;padding:2px 9px;border-radius:20px;font-size:11.5px;font-weight:700;color:#fff;background:' + badgeColor(u) + '">' + this.e(u.using) + '</span></td>'
                   + '<td style="' + td + '">' + segCell(u.seg.EQ) + '</td>'
                   + '<td style="' + td + '">' + segCell(u.seg.FO) + '</td>'
                   + '<td style="' + td + '">' + segCell(u.seg.MCX) + '</td>'
                   + '<td style="' + td + ';white-space:nowrap">' + money(u.total_pnl) + '</td>'
                   + '<td style="' + td + ';white-space:nowrap;color:var(--text-secondary)">' + this.e(u.last_trade || '—') + '</td></tr>';
            });
            h += '</tbody></table></div>';
        }
        el.innerHTML = h;
        const r = document.getElementById('pt-users-r');
        if (r) r.addEventListener('click', () => { el.innerHTML = '<div class="section-title">👥 Who is using Paper Trading</div><span class="spinner"></span>'; this.loadUsers(); });
    },
};
window.Paper = Paper;
