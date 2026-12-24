/*
 * Main Application Logic & Router
 */

const app = {
    VERSION: 'v133',
    MOOD_ROUTES: new Set(['screener', 'master', 'smallmid', 'microcap', 'gems', 'multibagger', 'daytrader', 'chartink', 'wyckoff', 'radar', 'overview', 'track', 'swing']),
    _scripts: {},
    // Load a page's own script once, on first use.
    need(file) {
        if (this._scripts[file]) return this._scripts[file];
        return this._scripts[file] = new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = file + '?v=' + String(this.VERSION).replace(/^v/, '');
            s.onload = resolve;
            s.onerror = () => { delete this._scripts[file]; reject(new Error('Could not load ' + file + ' — check your connection and try again.')); };
            document.head.appendChild(s);
        });
    },
    _lazy(container, seq, file, draw) {
        container.innerHTML = '<div class="card" style="padding:40px;text-align:center"><div class="big-spinner"></div></div>';
        this._pageReady = this.need(file).then(() => { if (this._navSeq === seq) draw(); })
            .catch(e => { if (this._navSeq === seq) container.innerHTML = '<div class="card" style="padding:24px;color:var(--red)">' + e.message + '</div>'; });
    },
    // Root bug fixed: _isSignedIn was checking window.Auth (always undefined for
    // top-level `const Auth`), so it always returned false. Same bug had broken
    // the auth header on watchlist calls. Both fixed → gate can safely be ON.
    GATE_ENABLED: true,
    // Public (no sign-in) so the AdSense crawler + search engines see real
    // content, and casual visitors get value before signing up. Personal/compute
    // -heavy pages (watchlist, screeners, overview, chartink) stay gated.
    PUBLIC_ROUTES: new Set(['home', 'global', 'heatmap', 'nifty', 'autosales', 'ipo', 'mf', 'war-news', 'about', 'contact', 'disclaimer']),
    // Scanners: switched off for everyone except admins for now (shown greyed out with a lock).
    // To open one to everyone again, remove it from this list (and from SCANNER_ADMIN_ONLY on the server).
    ADMIN_ONLY_ROUTES: new Set(['screener', 'master', 'smallmid', 'microcap', 'gems', 'multibagger', 'daytrader', 'chartink', 'radar', 'track', 'health', 'swing']),

    _isAdmin() {
        try { const u = typeof Auth !== 'undefined' && Auth.user && Auth.user(); return !!(u && u.is_admin); } catch (e) { return false; }
    },

    // Grey out + lock the scanner links in the side menu for non-admins.
    HIDDEN_ROUTES: new Set(['ask', 'ml']),               // not even listed for non-admins
    paintNavLocks() {
        const admin = this._isAdmin();
        document.querySelectorAll('.nav-btn').forEach(btn => {
            const t = btn.getAttribute('data-target');
            if (this.HIDDEN_ROUTES.has(t)) { btn.style.display = admin ? '' : 'none'; return; }
            if (!this.ADMIN_ONLY_ROUTES.has(t)) return;
            btn.style.display = admin ? '' : 'none';           // not shown at all until it's open to everyone
            btn.title = admin ? 'Admins only for now — hidden from other users' : '';
        });
        if (window.Shell) Shell.paintSections();
    },

    renderLocked(container, route) {
        const titles = { screener: 'Stock Screener', master: 'Master Screener', smallmid: 'Small/Mid Master', microcap: 'Micro Cap Scanner', gems: 'Hidden Gems',
                         multibagger: 'Multibagger Early Signal', daytrader: 'Day Trader Scanner', chartink: 'Chartink Comparator' };
        container.innerHTML = `
            <div class="card" style="max-width:560px;margin:40px auto;text-align:center;padding:36px 28px">
                <div style="font-size:42px;margin-bottom:10px">🔒</div>
                <h2 style="font-size:20px;font-weight:800;color:var(--text-primary);margin-bottom:8px">${titles[route] || 'This scanner'} is coming soon</h2>
                <p style="font-size:13.5px;color:var(--text-secondary);line-height:1.7;margin-bottom:18px">We're improving our scanners and will open them again soon. Meanwhile, the <b>Wyckoff Scanner</b> is available.</p>
                <a href="#wyckoff" style="display:inline-block;padding:10px 22px;text-decoration:none;background:var(--text-accent);color:#fff;border-radius:10px;font-weight:700;font-size:14px">📐 Open Wyckoff Scanner</a>
            </div>`;
    },

    setupMobileMenu() {
        const toggle  = document.getElementById('menu-toggle');
        const sidebar = document.getElementById('sidebar');
        const links   = document.getElementById('nav-links');
        const overlay = document.getElementById('nav-overlay');
        if (!toggle || !sidebar || !overlay) return;
        // The whole sidebar slides in as the drawer on mobile.
        const close = () => { sidebar.classList.remove('open'); overlay.classList.remove('show'); };
        const open  = () => { sidebar.classList.add('open');    overlay.classList.add('show'); };
        toggle.addEventListener('click', () => sidebar.classList.contains('open') ? close() : open());
        overlay.addEventListener('click', close);
        // Selecting any page closes the drawer
        (links || sidebar).querySelectorAll('.nav-btn').forEach(a => a.addEventListener('click', close));
    },

    // Collapsible "Admin" group in the side menu (only shown to admins by auth.js).
    setupAdminGroup() {
        const btn = document.getElementById('nav-admin-toggle');
        const items = document.getElementById('nav-admin-items');
        if (!btn || !items) return;
        let open = false;
        try { open = localStorage.getItem('mw_nav_admin_open') === '1'; } catch (e) {}
        this._setAdminOpen(open);
        btn.addEventListener('click', () => {
            const now = items.hidden;                       // hidden → open it
            this._setAdminOpen(now);
            try { localStorage.setItem('mw_nav_admin_open', now ? '1' : '0'); } catch (e) {}
            if (now && items.scrollIntoView) items.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        });
    },

    _setAdminOpen(open) {
        const btn = document.getElementById('nav-admin-toggle');
        const items = document.getElementById('nav-admin-items');
        if (!btn || !items) return;
        items.hidden = !open;
        btn.setAttribute('aria-expanded', open ? 'true' : 'false');
        btn.classList.toggle('open', !!open);
    },

    // Count a page view for the admin Site Usage page (fire-and-forget).
    track(route) {
        try {
            const page = String(route || '').replace(/^__gate:/, 'gate-').toLowerCase().replace(/[^a-z0-9\-_]/g, '').slice(0, 32);
            if (!page) return;
            const now = Date.now();
            if (this._lastTrack && this._lastTrack.page === page && now - this._lastTrack.at < 3000) return;
            this._lastTrack = { page, at: now };
            let vid = null;
            try { vid = localStorage.getItem('mw_vid'); } catch (e) {}
            if (!vid || !/^[a-z0-9-]{8,48}$/.test(vid)) {
                vid = (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
                    : 'v' + Math.random().toString(36).slice(2) + Date.now().toString(36);
                try { localStorage.setItem('mw_vid', vid); } catch (e) {}
            }
            const headers = Object.assign({ 'Content-Type': 'application/json' },
                (typeof Auth !== 'undefined' && Auth.headers) ? Auth.headers() : {});
            fetch(`${API_BASE_URL}/track`, { method: 'POST', headers, keepalive: true,
                body: JSON.stringify({ vid, page }) }).catch(() => {});
        } catch (e) {}
    },

    // "Version vNN" under the disclaimer on every page (plus the server's version if it differs,
    // which means the browser still has an old copy → hard refresh).
    showVersion() {
        const el = document.getElementById('app-version');
        if (!el) return;
        el.textContent = 'Market Wisdom ' + this.VERSION;
        fetch(`${API_BASE_URL}/version`, { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(d => {
            if (!d || !d.version) return;
            el.textContent = 'Market Wisdom ' + this.VERSION + (d.version !== this.VERSION ? ' · server ' + d.version + ' (refresh the page to update)' : '');
        }).catch(() => {});
    },

    init() {
        if (window.Shell) Shell.init();
        this.setupMobileMenu();
        this.showVersion();
        this.setupAdminGroup();
        console.log('[MarketWisdom] app', this.VERSION,
                    '| gate:', this.GATE_ENABLED ? 'ON' : 'OFF',
                    '| signed in?', this._isSignedIn(),
                    '| session key present?', !!localStorage.getItem('mw_auth'));
        this.bindNav();
        // Default to landing page; only respect a #hash if it's public or the user is signed in.
        const hashRoute = window.location.hash.replace('#', '');
        this.paintNavLocks();
        const initial = this._resolveRoute(hashRoute || 'home');
        this.navigate(initial);

        // Handle browser back/forward buttons
        window.addEventListener('hashchange', () => {
            this.navigate(this._resolveRoute(window.location.hash.replace('#', '') || 'home'));
        });

        // Re-render the current page after a sign-in / sign-out so gates update live.
        window.addEventListener('mw-auth-changed', () => {
            this.paintNavLocks();
            const route = window.location.hash.replace('#', '') || 'home';
            this.navigate(this._resolveRoute(route));
            this.alerts.poll();                 // refresh alerts on auth change
        });

        this.alerts.start();                    // app-wide dividend ex-date alerts
    },

    // ───────────────────────────────────────────────────────────
    //  APP-WIDE DIVIDEND EX-DATE ALERTS (signed-in users, every page)
    //  Polls the server; shows a popup per active alert that persists across
    //  pages until the user clicks Read (hidden for the day) or Snooze (back
    //  in 15 min). The server records every action against the Gmail login.
    // ───────────────────────────────────────────────────────────
    alerts: {
        POLL_MS: 60000,
        _timer: null,
        _root() {
            let el = document.getElementById('mw-alert-root');
            if (!el) {
                el = document.createElement('div');
                el.id = 'mw-alert-root';
                el.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:400;display:flex;flex-direction:column;gap:10px;max-width:360px';
                document.body.appendChild(el);
            }
            return el;
        },
        start() {
            if (this._timer) clearInterval(this._timer);
            this.poll();
            this._timer = setInterval(() => this.poll(), this.POLL_MS);
            if (!this._visHooked) {
                this._visHooked = true;
                document.addEventListener('visibilitychange', () => { if (!document.hidden) this.poll(); });
            }
        },
        async poll() {
            if (document.hidden && this._polledOnce) return;      // background tab: skip; catches up when shown
            this._polledOnce = true;
            // Only signed-in users get alerts (per-account, server-enforced too).
            if (!(typeof Auth !== 'undefined' && Auth.user && Auth.user())) {
                this._render([]); return;
            }
            try {
                const data = await api.fetchActiveAlerts();
                this._render(data.alerts || []);
            } catch (e) { /* keep whatever is showing */ }
        },
        _render(alerts) {
            const root = this._root();
            root.innerHTML = '';
            if (!alerts.length) return;
            const esc = (s) => String(s||'').replace(/[<>&]/g, c => ({'<':'&lt;','>':'&gt;','&':'&amp;'}[c]));
            alerts.forEach(a => {
                const amt = (a.amount !== null && a.amount !== undefined) ? ('₹' + a.amount + ' / unit') : 'Dividend';
                const card = document.createElement('div');
                card.style.cssText = 'background:var(--bg-card);border:1px solid rgba(217,119,6,0.4);border-left:5px solid var(--yellow);border-radius:12px;padding:14px 16px;box-shadow:0 12px 32px rgba(15,23,42,0.22);animation:fadeIn .3s ease-out';
                card.innerHTML = `
                    <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
                        <span style="font-size:18px">💰</span>
                        <span style="font-weight:800;color:var(--text-primary);font-size:14px">${esc(a.symbol)} — Dividend Ex-Date</span>
                    </div>
                    <div style="font-size:12.5px;color:var(--text-secondary);line-height:1.6">
                        <b style="color:var(--text-primary)">${esc(a.name)}</b> (${esc(a.type)})<br>
                        Ex-Date: <b style="color:var(--yellow)">${esc(a.ex_date)}</b>${a.record_date && a.record_date !== a.ex_date ? ' · Record: ' + esc(a.record_date) : ''}<br>
                        ${esc(amt)}${a.buy_by && a.buy_by >= new Date(Date.now() + 19800000).toISOString().slice(0, 10) ? '<br>Buy by: <b style="color:var(--text-primary)">' + esc(a.buy_by) + '</b> to get it' : ''}
                    </div>
                    <div style="display:flex;gap:8px;margin-top:12px;justify-content:flex-end">
                        <button class="mw-alert-snooze" style="padding:7px 14px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-secondary);font-weight:700;font-size:12px;cursor:pointer">😴 Snooze 15m</button>
                        <button class="mw-alert-read" style="padding:7px 14px;border-radius:8px;border:none;background:var(--green);color:#fff;font-weight:700;font-size:12px;cursor:pointer">✓ Read</button>
                    </div>`;
                card.querySelector('.mw-alert-snooze').addEventListener('click', () => this.act(a.alert_id, 'snooze', card));
                card.querySelector('.mw-alert-read').addEventListener('click', () => this.act(a.alert_id, 'read', card));
                root.appendChild(card);
            });
        },
        async act(alert_id, action, card) {
            if (card) card.style.opacity = '0.5';
            try { await api.postAlertAction(alert_id, action); } catch (e) {}
            if (card) card.remove();
            // Re-poll so the server's view (snooze window / read-for-day) drives what's left.
            this.poll();
        },
    },

    // "Screener ↗  Chart ↗" links shown next to a stock name on every scanner.
    // Indian stocks → Screener.in + TradingView (NSE, or BSE for a 6-digit BSE code);
    // US stocks (opts.market === 'us') → TradingView only.
    stockLinks(ticker, opts) {
        opts = opts || {};
        const t = String(ticker || '').trim().toUpperCase().replace(/\.(NS|BO)$/, '');
        if (!t) return '';
        const a = (href, label, sym) => '<a class="stk-link" href="' + href + '" target="_blank" rel="noopener" onclick="event.stopPropagation();'
            + (sym ? 'if(!(event.ctrlKey||event.metaKey||event.shiftKey)&&window.Shell){event.preventDefault();Shell.chart(\'' + sym + '\')}' : '') + '">' + label + '</a>';
        if (opts.market === 'us')
            return '<span class="stk-links">' + a('https://www.tradingview.com/chart/?symbol=' + encodeURIComponent(t), 'Chart ↗') + '</span>';
        const bse = opts.exchange === 'BSE' || /^\d{6}$/.test(t);
        const tv = (bse ? 'BSE:' : 'NSE:') + encodeURIComponent(t.replace(/[^A-Z0-9]/g, '_'));   // TradingView: BAJAJ-AUTO → BAJAJ_AUTO, M&M → M_M
        return '<span class="stk-links">'
             + a('https://www.screener.in/company/' + encodeURIComponent(t) + '/', 'Screener ↗')
             + a('https://www.tradingview.com/chart/?symbol=' + tv, 'Chart', t.replace(/[^A-Z0-9&-]/g, ''))
             + '</span>';
    },

    _isSignedIn() {
        // NOTE: `const Auth = {...}` in a classic script does NOT set window.Auth,
        // so we check the identifier directly via typeof (safe even if undefined).
        return typeof Auth !== 'undefined' && !!(Auth.user && Auth.user());
    },

    _resolveRoute(route) {
        // Gate disabled → all routes are always themselves; no gate ever appears.
        if (this.ADMIN_ONLY_ROUTES.has(route) && !this._isAdmin()) return '__locked:' + route;
        if (!this.GATE_ENABLED) return route;
        // Public routes always resolve as themselves; everything else needs sign-in.
        if (this.PUBLIC_ROUTES.has(route)) return route;
        if (this._isSignedIn()) return route;
        return '__gate:' + route;
    },

    bindNav() {
        document.querySelectorAll('.nav-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                const target = e.currentTarget.getAttribute('data-target');
                const current = window.location.hash.replace('#', '');
                if (current === target) {
                    // Same page tapped: no hashchange event fires, so navigate directly
                    this.navigate(this._resolveRoute(target));
                } else {
                    window.location.hash = target;
                }
            });
        });
    },

    updateNavState(route) {
        const shown = route.startsWith('__gate:') ? route.slice(7) : route.startsWith('__locked:') ? route.slice(9) : route;
        document.querySelectorAll('.nav-btn').forEach(btn => {
            if (btn.getAttribute('data-target') === shown) {
                btn.classList.add('active');
            } else {
                btn.classList.remove('active');
            }
        });
    },

    renderSignInGate(container, attemptedRoute) {
        // Self-heal: if the user IS already signed in but somehow landed on the gate,
        // just navigate them into the page they wanted. This is what fixed the "chip
        // says signed-in but gate still shows" bug.
        if (this._isSignedIn()) {
            this.navigate(attemptedRoute);
            return;
        }
        const label = ({
            global: 'Global Market', 'war-news': 'War News', telegram: 'Telegram Feed',
            screener: 'Stock Screener', master: 'Master Screener', smallmid: 'Small/Mid Master', microcap: 'Micro Cap Scanner', gems: 'Hidden Gems', wyckoff: 'Wyckoff Momentum', multibagger: 'Multibagger Early Signal', orders: 'Corporate Actions', corp: 'Corporate Actions', 'admin-users': 'User Consents', 'admin-usage': 'Site Usage', results: 'Nifty50 Result Analyzer', autosales: 'Auto Sales Tracker', ipo: 'IPO & GMP', mf: 'Mutual Funds', ask: 'Ask MarketWisdom', ml: 'Market Brain', radar: 'Options Strategy Radar', track: 'Scanner Track Record', health: 'System Health', swing: 'Swing Trades', stock: 'Stock Research',
            overview: 'Stock Overview', reits: 'REITs & InvITs', action: 'Stock Action', heatmap: 'Indices Heatmap', chartink: 'Chartink Comparator', paper: 'Paper Trading', 'paper-admin': 'Paper Trading Requests',
            nifty: 'Nifty Analysis', watchlist: 'Watchlist',
        })[attemptedRoute] || 'this page';
        container.innerHTML = `
            <div class="card" style="max-width:520px;margin:60px auto;text-align:center;padding:44px 28px;border-color:rgba(129,140,248,0.35)">
                <div style="font-size:52px;margin-bottom:14px">🔒</div>
                <h2 style="font-family:'Space Grotesk',sans-serif;font-size:22px;font-weight:800;margin:0 0 8px">Please sign in first</h2>
                <p style="color:var(--text-secondary);font-size:14px;line-height:1.6;margin:0 0 22px">
                    Please sign in with Google to see <b style="color:var(--text-primary)">${label}</b> and the rest of Market Wisdom.
                    Your watchlist and preferences will be saved to your account.
                </p>
                <div id="gate-signin" style="display:flex;justify-content:center;margin-bottom:10px"></div>
                <div style="font-size:12px;color:var(--text-secondary)">
                    Or <a href="#home" style="color:var(--text-accent);text-decoration:none;font-weight:600">go back to the landing page</a>
                </div>
            </div>
        `;
        if (typeof Auth !== 'undefined' && Auth.loadGsi) Auth.loadGsi().catch(() => {});
        const boot = () => {
            if (window.google && google.accounts && google.accounts.id && typeof Auth !== "undefined") {
                try {
                    // Re-initialize so the callback is wired for THIS button too.
                    // Without this, clicking "Sign in as ..." talks to Google but never
                    // calls our /api/auth/google endpoint — so the session never lands.
                    google.accounts.id.initialize({
                        client_id: GOOGLE_CLIENT_ID,
                        callback: (r) => Auth.handleCredential(r),
                    });
                    google.accounts.id.renderButton(
                        document.getElementById('gate-signin'),
                        { theme: 'filled_blue', size: 'large', shape: 'pill', text: 'signin_with', width: 260 }
                    );
                } catch (e) { console.warn('Gate GSI init failed', e); }
            } else {
                setTimeout(boot, 250);
            }
        };
        boot();
    },

    navigate(route) {
        this.updateNavState(route);
        this.track(route);
        if (route === 'admin-users' || route === 'admin-usage' || route === 'paper-admin' || route === 'health') this._setAdminOpen(true);
        const container = document.getElementById('app-container');
        container.innerHTML = ''; // Clear current view

        // Gated: user tried to open a page but isn't signed in.
        if (route.startsWith('__gate:')) {
            this.renderSignInGate(container, route.slice(7));
            return;
        }
        if (route.startsWith('__locked:')) {
            this.renderLocked(container, route.slice(9));
            return;
        }

        const seq = this._navSeq = (this._navSeq || 0) + 1;
        this._pageReady = Promise.resolve();
        switch(route) {
            case 'home':
                this.renderHome(container);
                break;
            case 'global':
                this.renderGlobalMarket(container);
                break;
            case 'heatmap':
                this.renderHeatmap(container);
                break;
            case 'reits':
                this._lazy(container, seq, 'pages-info.js', () => this.renderReitsInvits(container));
                break;
            case 'war-news':
                this._lazy(container, seq, 'pages-info.js', () => this.renderWarNews(container));
                break;
            case 'telegram':
                this._lazy(container, seq, 'pages-info.js', () => this.renderTelegramFeed(container));
                break;
            case 'screener':
                this._lazy(container, seq, 'pages-scan.js', () => this.renderScreener(container));
                break;
            case 'master':
                this._lazy(container, seq, 'pages-scan.js', () => this.renderMasterScreener(container));
                break;
            case 'smallmid':
                this._lazy(container, seq, 'pages-scan.js', () => this.renderSmallMidMasterScreener(container));
                break;
            case 'microcap':
                this._lazy(container, seq, 'pages-scan.js', () => this.renderMicroCapScreener(container));
                break;
            case 'gems':
                this._lazy(container, seq, 'pages-scan.js', () => this.renderHiddenGems(container));
                break;
            case 'wyckoff':
                this._lazy(container, seq, 'pages-scan.js', () => this.renderWyckoff(container));
                break;
            // pages in their own files are downloaded only when opened
            case 'paper':
                this._lazy(container, seq, 'paper.js', () => Paper.render(container));
                break;
            case 'radar':
                this._lazy(container, seq, 'radar.js', () => Radar.render(container));
                break;
            case 'track':
                this._lazy(container, seq, 'insights.js', () => Insights.renderTrack(container));
                break;
            case 'swing':
                this._lazy(container, seq, 'insights.js', () => Insights.renderSwing(container));
                break;
            case 'health':
                this._lazy(container, seq, 'insights.js', () => Insights.renderHealth(container));
                break;
            case 'paper-admin':
                this._lazy(container, seq, 'paper.js', () => Paper.render(container, 'ADMIN'));
                break;
            case 'daytrader':
                this._lazy(container, seq, 'daytrader.js', () => DayTrader.render(container));
                break;
            case 'multibagger':
                this._lazy(container, seq, 'pages-scan.js', () => this.renderMultibagger(container));
                break;
            case 'orders':                       // old link → Corporate Actions, Orders tab
                this.updateNavState('corp');
                this.renderOrders(container);
                break;
            case 'corp':
                this._lazy(container, seq, 'pages-info.js', () => this.renderCorp(container));
                break;
            case 'admin-users':
                this._lazy(container, seq, 'pages-admin.js', () => this.renderAdminUsers(container));
                break;
            case 'admin-usage':
                this._lazy(container, seq, 'pages-admin.js', () => this.renderAdminUsage(container));
                break;
            case 'autosales':
                this._lazy(container, seq, 'pages-info.js', () => this.renderAutoSales(container));
                break;
            case 'ipo':
                this._lazy(container, seq, 'pages-info.js', () => this.renderIpo(container));
                break;
            case 'mf':
                this._lazy(container, seq, 'mf.js', () => MF.render(container));
                break;
            case 'ml':
                if (!this._isAdmin()) { window.location.hash = 'home'; break; }       // hidden from users for now
                this._lazy(container, seq, 'brain.js', () => Brain.render(container));
                break;
            case 'ask':
                if (!this._isAdmin()) { window.location.hash = 'home'; break; }       // hidden from users for now
                this._lazy(container, seq, 'agent.js', () => Agent.render(container));
                break;
            case 'results':
                this._lazy(container, seq, 'pages-info.js', () => this.renderResults(container));
                break;
            case 'stock':
                this._lazy(container, seq, 'pages-info.js', () => this.renderStock(container));
                break;
            case 'overview':
                this.renderStockOverview(container);
                break;
            case 'action':
                this._lazy(container, seq, 'pages-info.js', () => this.renderStockAction(container));
                break;
            case 'chartink':
                this._lazy(container, seq, 'pages-scan.js', () => this.renderChartink(container));
                break;
            case 'nifty':
                this.renderNifty(container);
                break;
            case 'fno':
                this._lazy(container, seq, 'pages-scan.js', () => this.renderFnoDashboard(container));
                break;
            case 'watchlist':
                this.renderWatchlist(container);
                break;
            case 'about':
                this.renderInfoPage(container, 'about');
                break;
            case 'contact':
                this.renderInfoPage(container, 'contact');
                break;
            case 'disclaimer':
                this.renderInfoPage(container, 'disclaimer');
                break;
            default:
                this.renderHome(container);
        }
        if (this.MOOD_ROUTES.has(route))         // market mood banner on scanner pages (after the page itself is drawn)
            Promise.all([this._pageReady, this.need('insights.js')]).then(() => { if (this._navSeq === seq) Insights.mood(container, route); }).catch(() => {});
        if (this.alerts) this.alerts.poll();     // surface ex-date alerts on every page
    },

    renderInfoPage(container, which) {
        const wrap = (title, inner) => `
            <div style="max-width:780px;margin:0 auto">
                <h2 style="font-size:24px;font-weight:800;color:var(--text-primary);margin-bottom:6px">${title}</h2>
                <div class="card" style="line-height:1.75;font-size:14px;color:#334155">${inner}</div>
                <div style="text-align:center;margin-top:20px;font-size:12px;color:var(--text-secondary)">
                    <a href="#about" style="color:var(--text-accent);text-decoration:none;margin:0 8px">About</a> ·
                    <a href="#contact" style="color:var(--text-accent);text-decoration:none;margin:0 8px">Contact</a> ·
                    <a href="#disclaimer" style="color:var(--text-accent);text-decoration:none;margin:0 8px">Disclaimer</a> ·
                    <a href="/privacy" style="color:var(--text-accent);text-decoration:none;margin:0 8px">Privacy</a>
                </div>
            </div>`;
        const pages = {
            about: wrap('About Market Wisdom', `
                <p><b>Market Wisdom</b> is an independent stock-market research hub focused on the Indian market. We bring together, in one clean place, the things an active investor checks every day — live Nifty analysis, a global-market overview, an NSE indices heatmap, multi-factor stock screeners, and market &amp; world news that can move prices.</p>
                <p style="margin-top:12px">Our screeners — the Master Screener, Small/Mid &amp; Micro Cap scanners, and the Hidden Gems wonder-stock finder — score stocks on a transparent blend of technical and fundamental signals computed from public data sources including NSE India, Yahoo Finance and Screener.in. Signed-in users also get a personal watchlist and AI-assisted stock deep-dives.</p>
                <p style="margin-top:12px">Market Wisdom was built by a solo developer who wanted a faster, cleaner way to scan the market than flipping between a dozen tabs. It is a research and education tool — not a broker, not an advisory service, and not a source of investment recommendations.</p>
                <p style="margin-top:12px">Questions or feedback? See the <a href="#contact" style="color:var(--text-accent)">Contact</a> page.</p>`),
            contact: wrap('Contact Us', `
                <p>We'd love to hear from you — feature requests, bug reports, data corrections, partnership or advertising enquiries, or anything about how you use the site.</p>
                <p style="margin-top:14px"><b>Email:</b> <a href="mailto:login4amit@gmail.com" style="color:var(--text-accent)">login4amit@gmail.com</a></p>
                <p style="margin-top:6px"><b>Based in:</b> Mumbai, Maharashtra, India</p>
                <p style="margin-top:14px">We read every message and typically reply within a few business days. For account or data-deletion requests, please write from the email address you signed in with so we can verify it's you.</p>`),
            disclaimer: wrap('Disclaimer', `
                <p style="padding:12px 14px;background:rgba(234,179,8,0.10);border:1px solid rgba(234,179,8,0.35);border-radius:10px;margin-bottom:14px"><b>Market Wisdom is an informational website created only for information and learning purposes.</b> We do not recommend any stock and have no intention of doing so. Before taking any investment decision, please consult your financial advisor.</p>
                <p><b>Not investment advice.</b> Everything on Market Wisdom — scores, screeners, charts, AI-generated notes, news summaries and any other content — is provided for general information and educational purposes only. It is <b>not</b> investment, financial, legal or tax advice, and must not be treated as a recommendation to buy, sell or hold any security.</p>
                <p style="margin-top:12px"><b>Do your own research.</b> Markets carry risk; you can lose money. Always do your own due diligence and consult a SEBI-registered investment adviser before making any investment decision. Past performance and any screening score are not indicators of future results.</p>
                <p style="margin-top:12px"><b>Data accuracy.</b> Data is sourced from third parties (NSE India, Yahoo Finance, Screener.in, Chartink, Google News and others) and may be delayed, incomplete or inaccurate. We make no warranty as to its accuracy and accept no liability for any loss arising from its use.</p>
                <p style="margin-top:12px"><b>No registration.</b> Market Wisdom and its operator are not registered with SEBI or any financial regulator as an adviser, research analyst or broker.</p>
                <p style="margin-top:12px"><b>Affiliate links.</b> Some outbound links (for example to stock brokers) may be affiliate or referral links, meaning we could earn a commission at no extra cost to you. This never influences the research or scores shown on the site.</p>
                <p style="margin-top:12px"><b>Advertising.</b> This site may display third-party ads (including Google AdSense). Advertisers are not endorsed by Market Wisdom, and ad content is not investment advice.</p>`),
        };
        container.innerHTML = pages[which] || pages.about;
    },

    renderGlobalMarket(container) {
        container.innerHTML = `
            <div style="margin-bottom:20px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px;">
                <div>
                    <h2 style="font-size:22px;font-weight:800;color:var(--text-primary);margin-bottom:4px">🌍 Global Market Overview</h2>
                    <p style="font-size:13px;color:var(--text-secondary)">Live indices, commodities & FX · accurate values · newest market news on top</p>
                </div>
                <button id="btn-refresh-global" class="btn" style="padding:8px 16px;font-size:13px;">🔄 Refresh</button>
            </div>
            <div id="global-content">
                <div class="card" style="text-align:center;padding:40px">
                    <div class="big-spinner"></div>
                    <div style="color:var(--text-accent);font-weight:600">Fetching global data...</div>
                </div>
            </div>
        `;

        const esc = (s) => String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
        const col = (v) => (v>0?'var(--green)':v<0?'var(--red)':'var(--text-secondary)');
        const sign = (v) => (v>0?'+':'');
        const fmtPrice = (p) => (p==='N/A'||p==null)?'N/A':Number(p).toLocaleString(undefined,{maximumFractionDigits:2});

        const tableHTML = (title, emoji, items, accent) => {
            if (!items || !items.length) return '';
            let h = '<div class="card" style="padding:0;overflow:hidden;border-top:3px solid '+accent+'">'
                + '<div style="padding:14px 16px;font-weight:800;color:var(--text-primary);font-size:15px">'+emoji+' '+esc(title)+'</div>'
                + '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">'
                + '<thead><tr style="background:rgba(15,23,42,0.04);text-align:left">'
                + '<th style="padding:10px 16px;color:var(--text-secondary);font-size:11px;text-transform:uppercase">Name</th>'
                + '<th style="padding:10px 16px;color:var(--text-secondary);font-size:11px;text-transform:uppercase;text-align:right">Price</th>'
                + '<th style="padding:10px 16px;color:var(--text-secondary);font-size:11px;text-transform:uppercase;text-align:right">Change</th>'
                + '<th style="padding:10px 16px;color:var(--text-secondary);font-size:11px;text-transform:uppercase;text-align:right">%</th>'
                + '</tr></thead><tbody>';
            items.forEach(d => {
                const c = col(d.change);
                const unit = d.unit ? ' <span style="font-size:10px;color:var(--text-secondary)">'+esc(d.unit)+'</span>' : '';
                const na = d.price==='N/A';
                h += '<tr style="border-bottom:1px solid rgba(15,23,42,0.06)">'
                    + '<td style="padding:12px 16px;font-weight:600;color:var(--text-primary)">'+esc(d.name)+'</td>'
                    + '<td style="padding:12px 16px;text-align:right;font-weight:700">'+fmtPrice(d.price)+unit+'</td>'
                    + '<td style="padding:12px 16px;text-align:right;color:'+c+';font-weight:600">'+(na?'—':sign(d.change)+d.change)+'</td>'
                    + '<td style="padding:12px 16px;text-align:right;color:'+c+';font-weight:700">'+(na?'—':sign(d.pct)+d.pct+'%')+'</td>'
                    + '</tr>';
            });
            h += '</tbody></table></div></div>';
            return h;
        };

        const load = async () => {
            const content = document.getElementById('global-content');
            content.innerHTML = '<div class="card" style="text-align:center;padding:40px"><div class="big-spinner"></div><div style="color:var(--text-accent);font-weight:600">Fetching global data...</div></div>';
            try {
                const data = await api.fetchGlobalMarket();
                let html = '';

                // Biggest moves strip (computed from real index data)
                if (data.movers && data.movers.length) {
                    html += '<div class="card" style="margin-bottom:16px;padding:14px 16px;background:rgba(99,102,241,0.06)">'
                        + '<div style="font-size:12px;font-weight:800;color:var(--text-accent);text-transform:uppercase;letter-spacing:1px;margin-bottom:10px">⚡ Today\'s Biggest Moves</div>'
                        + '<div style="display:flex;gap:10px;flex-wrap:wrap">';
                    data.movers.forEach(mv => {
                        const c = col(mv.pct);
                        html += '<div style="background:'+c+'1a;border:1px solid '+c+'40;border-radius:8px;padding:8px 12px">'
                            + '<span style="font-weight:700;color:var(--text-primary);font-size:13px">'+esc(mv.name)+'</span>'
                            + '<span style="font-weight:800;color:'+c+';margin-left:8px">'+sign(mv.pct)+mv.pct+'%</span></div>';
                    });
                    html += '</div></div>';
                }

                // Key events strip (grounded AI)
                if (data.events && data.events.length) {
                    html += '<div class="card" style="margin-bottom:24px;padding:14px 16px;background:rgba(245,158,11,0.06);border-color:rgba(245,158,11,0.2)">'
                        + '<div style="font-size:12px;font-weight:800;color:var(--yellow);text-transform:uppercase;letter-spacing:1px;margin-bottom:10px">📅 Key Events This Week <span style="font-weight:500;text-transform:none;color:var(--text-secondary)">· AI-curated from web, verify times</span></div>'
                        + '<div style="display:flex;flex-direction:column;gap:8px">';
                    data.events.forEach(ev => {
                        const hi = String(ev.importance||'').toLowerCase()==='high';
                        html += '<div style="display:flex;gap:12px;align-items:center;font-size:13px;flex-wrap:wrap">'
                            + '<span style="min-width:56px;font-weight:700;color:var(--text-primary)">'+esc(ev.date||'')+'</span>'
                            + '<span style="background:rgba(15,23,42,0.08);border-radius:5px;padding:2px 8px;font-size:11px;font-weight:700;color:var(--text-accent)">'+esc(ev.region||'')+'</span>'
                            + '<span style="color:var(--text-primary)">'+(hi?'🔴 ':'')+esc(ev.title||'')+'</span></div>';
                    });
                    html += '</div></div>';
                }

                // Commodities (own table)
                html += tableHTML('Commodities', '🛢️', data.commodities, '#f59e0b');
                // Asia + Europe side by side
                html += '<div class="two-col" style="margin-top:16px;align-items:start">';
                html += tableHTML('Asian Markets', '🌏', data.asia, '#ef4444');
                html += tableHTML('European Markets', '🇪🇺', data.europe, '#3b82f6');
                html += '</div>';
                // US full width
                html += '<div style="margin-top:16px">' + tableHTML('US Markets', '🇺🇸', data.us, '#10b981') + '</div>';
                // Currencies
                if (data.currencies && data.currencies.length) {
                    html += '<div style="margin-top:16px">' + tableHTML('Currencies', '💱', data.currencies, '#818cf8') + '</div>';
                }

                // Top market news (live, 15)
                if (data.news && data.news.length) {
                    html += '<div style="margin-top:32px;margin-bottom:14px"><h3 style="font-size:18px;font-weight:800;color:var(--text-primary)">📰 Top Market News <span style="font-size:12px;font-weight:500;color:var(--text-secondary)">· live, newest first</span></h3></div>';
                    html += '<div class="card" style="display:flex;flex-direction:column;gap:14px">';
                    data.news.forEach(n => {
                        const ta = n.time_ago || '';
                        const fresh = ta==='just now'||ta.endsWith('m ago')||ta==='1h ago';
                        const headline = n.link ? '<a href="'+esc(n.link)+'" target="_blank" rel="noopener" style="color:var(--text-primary);text-decoration:none">'+esc(n.headline)+'</a>' : esc(n.headline);
                        html += '<div style="padding-bottom:12px;border-bottom:1px solid rgba(15,23,42,0.06)">'
                            + '<div style="display:flex;justify-content:space-between;gap:8px;align-items:baseline;margin-bottom:4px">'
                            + '<span style="font-size:11px;font-weight:700;color:'+(fresh?'var(--green)':'var(--text-secondary)')+'">'+(fresh?'🟢 ':'')+esc(ta)+'</span>'
                            + '<span style="font-size:10px;color:var(--text-secondary)">'+esc(n.date||'')+'</span></div>'
                            + '<div style="font-size:14px;font-weight:700;line-height:1.45;margin-bottom:5px">'+headline+'</div>'
                            + '<div style="font-size:11px;font-weight:700;color:var(--text-accent)">'+esc(n.source||'')+'</div></div>';
                    });
                    html += '</div>';
                }

                html += '<div style="text-align:right;margin-top:16px;font-size:11px;color:var(--text-secondary);font-style:italic">Values: yfinance (batched) • News: Google News • Updated: '+esc(data.updated||data.timestamp||'')+'</div>';
                content.innerHTML = html;
            } catch (err) {
                content.innerHTML = '<div class="card" style="text-align:center;padding:40px;border-color:var(--red)">'
                    + '<div style="font-size:40px;margin-bottom:16px">⚠️</div>'
                    + '<div style="color:var(--red);font-weight:800;font-size:18px">Failed to load Global Market Data</div>'
                    + '<div style="color:var(--text-secondary);margin-top:8px">'+esc(err.message)+'</div></div>';
            }
        };

        const rb = document.getElementById('btn-refresh-global');
        if (rb) rb.addEventListener('click', load);
        load();
    },

    renderHeatmap(container) {
        container.innerHTML = `
            <div style="margin-bottom:18px;display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:12px">
                <div>
                    <h2 style="font-size:22px;font-weight:800;color:var(--text-primary);margin-bottom:4px">🗺️ Indices Heatmap</h2>
                    <p style="font-size:13px;color:var(--text-secondary)">Live NSE indices, coloured by today's % change · green = up, red = down · sector breadth, money flow, rotation and today’s sector race below</p>
                </div>
                <div style="display:flex;align-items:center;gap:12px">
                    <div id="heatmap-legend" style="display:flex;align-items:center;gap:6px;font-size:11px;color:var(--text-secondary)"></div>
                    <button class="btn" id="btn-refresh-heatmap" style="padding:8px 16px;font-size:13px">↻ Refresh</button>
                </div>
            </div>
            <div id="sp-top"></div>
            <div id="heatmap-body"><div style="text-align:center;padding:40px"><div class="big-spinner"></div><div style="color:var(--text-secondary);font-size:13px">Loading indices…</div></div></div>
            <div id="sp-main"></div>
        `;
        // Sector Pulse (live breadth, sector table, race, rotation) — its own file, loaded on demand
        const seqHm = this._navSeq;
        this.need('sectors.js').then(() => {
            const t = document.getElementById('sp-top'), m = document.getElementById('sp-main');
            if (this._navSeq === seqHm && t && m) Sectors.render(t, m);
        }).catch(() => {});

        // Build the legend swatches once.
        const legend = document.getElementById('heatmap-legend');
        if (legend) {
            const stops = [-3, -1.5, 0, 1.5, 3];
            legend.innerHTML = '<span>-3%</span>' +
                stops.map(v => `<span style="display:inline-block;width:20px;height:12px;border-radius:2px;background:${tileColor(v)}"></span>`).join('') +
                '<span>+3%</span>';
        }

        // Diverging colour scale: red (neg) → neutral → green (pos), intensity by magnitude.
        function tileColor(pct) {
            if (pct === null || pct === undefined || isNaN(pct)) return '#e2e8f0';
            const cap = 3;                                   // saturate at ±3%
            const t = Math.max(-1, Math.min(1, pct / cap));  // -1..1
            const mag = Math.abs(t);
            // Light→deep shade so text stays readable; mix with white at low magnitude.
            if (t >= 0) {
                const base = [22, 163, 74];                  // green
                return mix([255,255,255], base, 0.15 + 0.85 * mag);
            } else {
                const base = [220, 38, 38];                  // red
                return mix([255,255,255], base, 0.15 + 0.85 * mag);
            }
        }
        function mix(a, b, w) {
            const r = Math.round(a[0] + (b[0]-a[0])*w);
            const g = Math.round(a[1] + (b[1]-a[1])*w);
            const bl = Math.round(a[2] + (b[2]-a[2])*w);
            return `rgb(${r},${g},${bl})`;
        }
        function textOn(pct) {
            // Deep tiles need white text; pale tiles keep dark text.
            return (pct !== null && Math.abs(pct) >= 1.2) ? '#ffffff' : '#1e293b';
        }

        const render = (data) => {
            const body = document.getElementById('heatmap-body');
            if (!body) return;
            if (!data || !data.ok || !data.groups || !data.groups.length) {
                body.innerHTML = `<div class="card" style="text-align:center;padding:36px;border-color:var(--yellow)">
                    <div style="font-size:34px;margin-bottom:10px">🗺️</div>
                    <div style="color:var(--yellow);font-weight:800">Couldn't load the indices feed</div>
                    <div style="color:var(--text-secondary);margin-top:6px;font-size:13px">${(data && data.error) ? data.error : 'NSE did not respond. Try Refresh in a moment.'}</div>
                </div>`;
                return;
            }
            let html = '';
            data.groups.forEach(g => {
                html += `<div style="margin-bottom:22px">
                    <div style="font-size:12px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:var(--text-accent);margin-bottom:10px">${g.group} <span style="color:var(--text-secondary);font-weight:600">· ${g.indices.length}</span></div>
                    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px">`;
                g.indices.forEach(ix => {
                    const bg = tileColor(ix.pct);
                    const fg = textOn(ix.pct);
                    const sign = (ix.pct !== null && ix.pct > 0) ? '+' : '';
                    const pctTxt = (ix.pct === null || ix.pct === undefined) ? '—' : `${sign}${ix.pct.toFixed(2)}%`;
                    const lastTxt = (ix.last === null || ix.last === undefined) ? '' : Number(ix.last).toLocaleString('en-IN', {minimumFractionDigits:2, maximumFractionDigits:2});
                    // Yahoo fallback: no price for today's session yet → say so instead of a fake 0.00%
                    const note = ix.stale ? ' · no live price yet' : ((ix.as_of && !/^\d\d:\d\d$/.test(ix.as_of)) ? ' · ' + esc(ix.as_of) + ' close' : '');
                    const tip = ix.stale ? `${ix.name}: Yahoo has no price for today yet (last ${lastTxt}${ix.as_of ? ' on ' + ix.as_of : ''})` : ix.name;
                    html += `<div title="${esc(tip)}" style="background:${bg};color:${fg};border-radius:10px;padding:11px 12px;overflow:hidden">
                        <div style="font-size:11.5px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;opacity:.95">${ix.name}</div>
                        <div style="font-size:18px;font-weight:800;margin-top:4px;line-height:1">${pctTxt}</div>
                        <div style="font-size:10.5px;margin-top:3px;opacity:.85;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${lastTxt}${note}</div>
                    </div>`;
                });
                html += `</div></div>`;
            });
            html += `<div style="text-align:right;font-size:11px;color:var(--text-secondary);font-style:italic;margin-top:4px">${data.source === 'yfinance' ? 'Yahoo Finance (NSE feeds unavailable — major indices only, no breadth; “—” = no live price yet) · ' : data.source === 'niftyindices' ? 'NSE Indices (niftyindices.com live feed) · ' : 'NSE · '}as of ${esc(data.timestamp || '')} IST</div>`;
            body.innerHTML = html;
        };
        const esc = (s) => String(s||'').replace(/[<>&]/g, c => ({'<':'&lt;','>':'&gt;','&':'&amp;'}[c]));

        const load = async () => {
            const body = document.getElementById('heatmap-body');
            try {
                const data = await api.fetchIndicesHeatmap();
                render(data);
            } catch (e) {
                if (body) body.innerHTML = `<div class="card" style="text-align:center;padding:30px;color:var(--text-secondary)">Could not load heatmap: ${e.message}</div>`;
            }
        };
        const rb = document.getElementById('btn-refresh-heatmap');
        if (rb) rb.addEventListener('click', load);
        load();
    },













    renderOrders(container) {           // old #orders links land on the Orders tab
        return this._lazy(container, this._navSeq, 'pages-info.js', () => this.renderCorp(container, 'orders'));
    },





    renderCorpAnalysis(container, initialTab) {   // analysis view (scores, key points) — not routed for now
        const esc = (s) => String(s === null || s === undefined ? '' : s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
        const TABS = [
            { feed: 'orders', icon: '📜', label: 'New Orders', sub: 'Award / receipt of order' },
            { feed: 'meets',  icon: '🎤', label: 'Analyst / Investor Meet', sub: 'Who is meeting the company' },
            { feed: 'press',  icon: '📣', label: 'Press Release', sub: 'Capex, approvals, launches' },
        ];
        const getLS = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
        const setLS = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
        let tab = initialTab || getLS('mw_corp_tab') || 'orders';
        if (!TABS.some(t => t.feed === tab)) tab = 'orders';
        let fnoOnly = getLS('mw_corp_fno') === '1';
        const cache = {};                     // feed -> last data
        const filters = {};                   // feed -> filter key
        const openWhy = {};                   // feed -> Set(code)
        let pollTimer = null;
        let loadSeq = 0;

        container.innerHTML = `
            <div style="margin-bottom:14px">
                <h2 style="font-size:22px;font-weight:800;color:var(--text-primary);margin-bottom:4px">📑 Corporate Actions</h2>
                <p style="font-size:13px;color:var(--text-secondary)">BSE company filings (Equity segment, F&amp;O stocks badged) from the last 3 filing days, latest first. Every filing's PDF is read for key points, and every company gets a score that combines the news with its chart and profit momentum.</p>
            </div>
            <div class="corp-layout">
                <div class="corp-main" style="min-width:0">
                    <div class="card" style="margin-bottom:14px;padding:12px 16px;display:flex;gap:10px;align-items:center;flex-wrap:wrap">
                        <div id="ord-status" style="font-size:12.5px;color:var(--text-secondary);flex:1;min-width:220px"></div>
                        <button id="ord-refresh" class="btn" style="padding:8px 18px;font-size:13px;font-weight:700">↻ Refresh</button>
                    </div>
                    <div id="ord-insight"></div>
                    <div id="ord-watch"></div>
                    <div id="ord-filter" style="display:none;gap:8px;flex-wrap:wrap;margin:18px 0 12px"></div>
                    <div id="ord-days"></div>
                    <div id="ord-explain"></div>
                    <div style="text-align:center;margin-top:14px;font-size:11px;color:var(--text-secondary)">Source: BSE corporate announcements. Classification, amounts and key points are read automatically and can be wrong, so open the PDF before acting. Not investment advice.</div>
                </div>
                <aside class="corp-tabs" id="corp-tabs"></aside>
            </div>
        `;
        const alive = () => !!document.getElementById('ord-days');
        const fmtCr = (v) => v === null || v === undefined ? '—' : '₹' + (v >= 100 ? Math.round(v).toLocaleString('en-IN') : Number(v.toFixed(2)).toLocaleString('en-IN')) + ' Cr';
        const sgn = (v, s='%') => (v === null || v === undefined) ? '—' : (v > 0 ? '+' : '') + Number(v.toFixed(1)) + s;
        const scoreColor = (v) => v >= 70 ? 'var(--green)' : v >= 50 ? '#a16207' : 'var(--text-secondary)';
        const GREEN = ['rgba(22,163,74,0.12)', 'var(--green)'], RED = ['rgba(220,38,38,0.10)', 'var(--red)'],
              GREY = ['rgba(15,23,42,0.06)', 'var(--text-secondary)'], BLUE = ['rgba(79,70,229,0.08)', 'var(--text-accent)'];
        const clsChip = (feed, it) => {
            if (feed === 'orders') return ({ business: ['🟢 Business order', GREEN], regulatory: ['🔴 Tax / regulatory', RED] })[it.cls] || ['⚪ Unclear', GREY];
            if (feed === 'meets') return it.cls === 'upcoming' ? ['📅 Upcoming meeting', BLUE] : ['📝 Held · presentation / transcript', GREY];
            const lab = it.cls_label || '📰 Other';
            return [lab, it.cls === 'negative' ? RED : (it.groups || []).includes('catalyst') ? GREEN : GREY];
        };
        const STATE = { breakout: '🧱 Fresh breakout', at_resistance: '⏳ At base high', coiling: '🌀 Coiling',
                        extended_breakout: '↗️ Extended', none: '— No setup' };
        const chip = (txt, bg, fg) => '<span style="background:'+bg+';color:'+fg+';font-size:10.5px;font-weight:700;padding:2px 8px;border-radius:10px;white-space:nowrap">'+txt+'</span>';
        const stat = (label, val, color, wrap) => '<div style="min-width:0"><div style="font-size:10px;color:var(--text-secondary);text-transform:uppercase;white-space:nowrap">'+label+'</div><div style="font-weight:700;'+(wrap ? 'font-size:12.5px;line-height:1.3;' : 'white-space:nowrap;')+(color?'color:'+color:'')+'">'+val+'</div></div>';
        const linkCss = 'font-size:11.5px;font-weight:700;color:var(--text-accent);text-decoration:none;white-space:nowrap';
        const pdfLink = (it) => it.attachment ? '<a href="/api/corp/pdf?f='+encodeURIComponent(it.attachment)+'" target="_blank" rel="noopener" style="'+linkCss+'">PDF ↗</a>' : '';
        const tvLink = (sym, code) => { const t = (sym && !/^\d+$/.test(sym)) ? 'NSE:'+encodeURIComponent(sym) : 'BSE:'+encodeURIComponent(code); return '<a href="https://www.tradingview.com/chart/?symbol='+t+'" target="_blank" rel="noopener" style="'+linkCss+'">Chart ↗</a>'; };
        const checkLink = (sym) => sym ? '<a href="#multibagger" class="ord-check" data-s="'+esc(sym)+'" style="'+linkCss+'">Check signal →</a>' : '';
        const fnoBadge = (x) => x ? chip('F&amp;O', 'rgba(234,88,12,0.12)', '#c2410c') : '';
        const pointsHtml = (pts, isAi, ai) => {
            if (!pts || !pts.length) return '';
            let head = isAi ? '<span style="font-size:10px;font-weight:800;letter-spacing:1px;color:var(--text-accent)">AI KEY POINTS</span>' : '<span style="font-size:10px;font-weight:800;letter-spacing:1px;color:var(--text-secondary)">KEY POINTS</span>';
            if (isAi && ai) {
                if (ai.impact) head += ' ' + chip('Impact '+ai.impact+'/5', ai.impact >= 4 ? GREEN[0] : GREY[0], ai.impact >= 4 ? GREEN[1] : GREY[1]);
                if (ai.sentiment === 'negative') head += ' ' + chip('Negative', RED[0], RED[1]);
                else if (ai.sentiment === 'positive') head += ' ' + chip('Positive', GREEN[0], GREEN[1]);
            }
            return '<div style="margin-top:7px;padding:8px 10px;border-radius:8px;background:rgba(79,70,229,0.04);border:1px solid rgba(79,70,229,0.10)">'
                 + '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-bottom:4px">'+head+'</div>'
                 + '<ul style="margin:0;padding-left:18px;font-size:12.5px;color:var(--text-primary);line-height:1.55">'
                 + pts.slice(0, 4).map(p => '<li>'+esc(p)+'</li>').join('') + '</ul></div>';
        };
        const passFno = (x) => !fnoOnly || x.fno;

        const renderTabs = () => {
            const el = document.getElementById('corp-tabs');
            if (!el) return;
            const counts = {};
            const anyData = cache[tab] || Object.values(cache)[0];
            ((anyData && anyData.tabs) || []).forEach(t => { counts[t.feed] = t; });
            el.innerHTML = TABS.map(t => {
                const c = counts[t.feed];
                const sub = c ? (c.count + ' filing' + (c.count === 1 ? '' : 's') + ' · ' + c.companies + ' cos') : t.sub;
                return '<button class="corp-tab'+(t.feed === tab ? ' active' : '')+'" data-f="'+t.feed+'">'
                     + '<span class="ct-ico">'+t.icon+'</span><span><div class="ct-label">'+esc(t.label)+'</div><div class="ct-sub">'+esc(sub)+'</div></span></button>';
            }).join('');
            el.querySelectorAll('.corp-tab').forEach(b => b.addEventListener('click', () => switchTab(b.getAttribute('data-f'))));
        };

        const renderStatus = () => {
            const el = document.getElementById('ord-status');
            const data = cache[tab];
            if (!el) return;
            if (!data) { el.innerHTML = '<span class="spinner" style="vertical-align:middle;margin-right:6px"></span> Fetching the latest filings from BSE…'; return; }
            let h = '';
            if (data.error) h += '<div style="color:#a16207;font-weight:600;margin-bottom:3px">⚠ '+esc(data.error)+'. Showing the last saved data.</div>';
            h += data.updated_at ? ('🟢 BSE feed · updated <b style="color:var(--text-primary)">'+esc(data.updated_at)+'</b>') : 'Not fetched yet.';
            if (data.enriching) h += ' <span style="margin-left:8px;color:var(--text-accent);font-weight:600"><span class="spinner" style="vertical-align:middle;margin-right:4px;width:12px;height:12px"></span>'+esc(data.stage || 'Analysing')+'…</span>';
            else if (data.pending_ai && data.ai_enabled) h += ' <span style="margin-left:8px;color:var(--text-secondary)">· '+data.pending_ai+' filings still waiting for AI key points (Refresh later)</span>';
            if (!data.ai_enabled) h += '<div style="margin-top:3px;font-size:11.5px">AI key points are off on this server (no Gemini key), so rule-based key points are shown.</div>';
            el.innerHTML = h;
        };

        const renderInsight = () => {
            const el = document.getElementById('ord-insight');
            const data = cache[tab];
            const st = data && data.stats;
            if (!el || !st || !st.total) { if (el) el.innerHTML = ''; return; }
            const C = st.counts || {};
            let txt = '<b style="color:var(--text-primary)">'+st.total+' filings</b> from '+st.companies+' companies in the last 3 filing days';
            const pl = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
            if (tab === 'orders') txt += ': <b style="color:var(--green)">'+pl(C.business||0, 'business order')+'</b>, <b style="color:var(--red)">'+pl(C.regulatory||0, 'tax / court / ROC order')+'</b>'+(C.unclear ? ', '+C.unclear+' unclear' : '')+'. Tax and regulatory "orders" sit in the same BSE category but aren\'t business wins, so they\'re hidden by default.';
            else if (tab === 'meets') txt += ': <b style="color:var(--text-accent)">'+pl(C.upcoming||0, 'upcoming meeting')+'</b>, '+(C.held||0)+' already held (presentations, transcripts, recordings). Companies meeting many big funds, or going on overseas roadshows, rank higher. Rising institutional interest often comes before a re-rating.';
            else txt += ': <b style="color:var(--green)">'+pl(C.catalyst||0, 'catalyst')+'</b> (approvals, capex, orders, launches, deals)'+(C.negative ? ', <b style="color:var(--red)">'+pl(C.negative, 'negative event')+'</b>' : '')+'. Routine results updates and other releases are hidden by default.';
            if (st.fno) txt += ' <span style="white-space:nowrap">'+fnoBadge(true)+' '+st.fno+' from F&amp;O stocks.</span>';
            el.innerHTML = '<div class="card" style="margin-bottom:14px;padding:12px 16px;font-size:12.5px;color:var(--text-secondary);line-height:1.7">'+txt+'</div>';
        };

        const whyHtml = (c) => {
            let h = '<div style="margin-top:10px;border-top:1px dashed var(--border-color);padding-top:8px;display:grid;gap:5px">';
            (c.parts || []).forEach(p => {
                const na = p.pts === null || p.pts === undefined;
                const pct = na ? 0 : Math.max(0, Math.min(100, p.pts / p.max * 100));
                const col = na ? 'var(--text-secondary)' : pct >= 60 ? 'var(--green)' : pct > 0 ? '#a16207' : 'var(--red)';
                h += '<div class="mb-sig"><span style="text-align:center;font-weight:800;color:'+col+'">'+(na ? '–' : pct >= 60 ? '✓' : pct > 0 ? '◐' : '✗')+'</span>'
                   + '<span style="color:var(--text-primary);font-weight:600">'+esc(p.label)+'</span>'
                   + '<span class="mb-note">'+esc(p.note || '')+'</span>'
                   + '<span style="display:inline-flex;align-items:center;gap:6px;justify-content:flex-end"><span style="width:44px;height:5px;background:rgba(15,23,42,0.08);border-radius:3px;overflow:hidden;display:inline-block"><span style="display:block;width:'+pct+'%;height:100%;background:'+col+'"></span></span><b style="color:'+col+';font-size:11px">'+(na ? 'n/a' : p.pts+'/'+p.max)+'</b></span></div>';
            });
            return h + '</div>';
        };

        const watchStats = (c) => {
            const rx = c.pending ? '<span style="color:var(--text-secondary)" title="Filed after market close; reacts next session">next day</span>' : sgn(c.reaction_pct);
            const rxCol = c.reaction_pct >= 3 ? 'var(--green)' : (c.reaction_pct < 0 ? 'var(--red)' : null);
            const common = stat('Chart', STATE[c.breakout_state] || '—', null, true)
                 + stat('Price', c.price ? '₹'+Number(c.price).toLocaleString('en-IN') : '—')
                 + stat('Mkt cap', c.mcap ? '₹'+Math.round(c.mcap).toLocaleString('en-IN')+' Cr' : '—')
                 + stat('Early Signal', c.early_score !== null && c.early_score !== undefined ? c.early_score : '—', scoreColor(c.early_score || 0));
            if (tab === 'orders') return stat('Order value', fmtCr(c.order_cr) + (c.orders_3d > 1 ? ' ('+c.orders_3d+')' : ''))
                 + stat('% of sales', c.order_pct_sales !== null && c.order_pct_sales !== undefined ? c.order_pct_sales+'%' : '—', c.order_pct_sales >= 10 ? 'var(--green)' : null)
                 + stat('Since order', rx, rxCol) + stat('Volume', c.vol_x ? c.vol_x+'×' : '—', c.vol_x >= 1.5 ? 'var(--green)' : null) + common;
            if (tab === 'meets') return stat('Meets · 30d', c.meets_30d || 0, c.meets_30d >= 3 ? 'var(--green)' : null)
                 + stat('Big investors', (c.funds || []).length || '—', (c.funds || []).length >= 3 ? 'var(--green)' : null)
                 + stat('Format', esc((c.fmt || '—') + (c.foreign ? ' 🌍' : '')), null, true)
                 + stat('Since filing', rx, rxCol) + common;
            return stat('News', esc(c.event_label || '—'), c.event === 'negative' ? 'var(--red)' : null, true)
                 + stat('Amount', fmtCr(c.value_cr)) + stat('% of sales', c.value_pct_sales !== null && c.value_pct_sales !== undefined ? c.value_pct_sales+'%' : '—', c.value_pct_sales >= 10 ? 'var(--green)' : null)
                 + stat('Since news', rx, rxCol) + common;
        };

        const renderWatch = () => {
            const el = document.getElementById('ord-watch');
            const data = cache[tab];
            if (!el) return;
            const W = ((data && data.watch) || []).filter(passFno);
            if (!W.length) { el.innerHTML = ''; return; }
            const title = { orders: 'Order winners ranked', meets: 'Rising institutional interest', press: 'News catalysts ranked' }[tab];
            const scoreName = { orders: 'Catalyst score', meets: 'Interest score', press: 'News score' }[tab];
            const set = openWhy[tab] = openWhy[tab] || new Set();
            let h = '<div style="font-family:\'Inter\',sans-serif;font-size:12px;letter-spacing:2px;text-transform:uppercase;color:var(--text-accent);font-weight:700;margin:4px 0 10px">🎯 '+title+'</div><div style="display:grid;gap:10px">';
            W.forEach((c, i) => {
                const sc = scoreColor(c.score);
                const open = set.has(c.code);
                const tags = (c.signal_tags || []).map(t => chip(esc(t), BLUE[0], BLUE[1])).join(' ')
                           + ' ' + (c.tags || []).map(t => chip(esc(t), GREY[0], GREY[1])).join(' ');
                h += '<div class="card" style="padding:14px 16px">'
                   + '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px">'
                   + '<div style="display:flex;gap:12px;flex:1;min-width:0"><div style="font-size:18px;font-weight:800;color:var(--text-secondary);width:26px;flex-shrink:0">'+(i+1)+'</div><div style="min-width:0">'
                   + '<div style="font-weight:800;color:var(--text-primary);font-size:15px">'+esc(c.company)+' <span style="font-size:11.5px;font-weight:600;color:var(--text-secondary)">'+esc(c.sym && c.sym !== c.code ? c.sym+' · ' : '')+'BSE '+esc(c.code)+'</span> '+fnoBadge(c.fno)+'</div>'
                   + '<div style="margin-top:4px;display:flex;gap:10px;flex-wrap:wrap">'+tvLink(c.sym, c.code)+checkLink(c.sym)+'</div>'
                   + '<div style="margin-top:6px;display:flex;gap:5px;flex-wrap:wrap">'+tags+'</div>'
                   + '</div></div>'
                   + '<div style="text-align:right;flex-shrink:0"><div style="font-size:10px;color:var(--text-secondary);text-transform:uppercase;white-space:nowrap">'+scoreName+'</div><div style="display:flex;align-items:center;gap:6px;justify-content:flex-end"><div style="width:48px;height:6px;background:rgba(15,23,42,0.08);border-radius:3px;overflow:hidden"><div style="width:'+Math.min(c.score,100)+'%;height:100%;background:'+sc+'"></div></div><b style="color:'+sc+';font-size:19px">'+c.score+'</b></div></div>'
                   + '</div>'
                   + '<div class="mb-stats">' + watchStats(c) + '</div>'
                   + pointsHtml(c.key_points, c.key_src === 'ai', c.key_src === 'ai' ? { impact: c.ai_impact, sentiment: c.ai_sentiment } : null)
                   + '<button class="ord-why" data-c="'+esc(c.code)+'" style="margin-top:10px;background:none;border:none;padding:0;color:var(--text-accent);font-weight:700;font-size:12px;cursor:pointer">'+(open ? 'Hide score breakdown ▴' : 'Why this score ▾')+'</button>'
                   + (open ? whyHtml(c) : '')
                   + '</div>';
            });
            el.innerHTML = h + '</div>';
            el.querySelectorAll('.ord-why').forEach(b => b.addEventListener('click', () => {
                const k = b.getAttribute('data-c'); if (set.has(k)) set.delete(k); else set.add(k); renderWatch();
            }));
            bindCheckLinks(el);
        };

        const curFilter = () => filters[tab] || ((cache[tab] && cache[tab].default_filter) || 'all');
        const renderFilter = () => {
            const bar = document.getElementById('ord-filter');
            const data = cache[tab];
            const st = data && data.stats;
            if (!bar || !st || !st.total) { if (bar) bar.style.display = 'none'; return; }
            const f = curFilter();
            const b = (key, label, extra) => '<button data-f="'+key+'" class="ord-chip" '+(extra||'')+' style="padding:6px 12px;border-radius:16px;font-size:12px;font-weight:700;cursor:pointer;border:1px solid var(--border-color);background:'+(f===key?'var(--text-accent)':'var(--bg-card)')+';color:'+(f===key?'#fff':'var(--text-secondary)')+'">'+label+'</button>';
            bar.style.display = 'flex';
            bar.innerHTML = (data.classes || []).map(c => b(c.key, esc(c.label)+' ('+c.count+')')).join('') + b('all', 'All filings ('+st.total+')')
                + '<button id="ord-fno" '+(data.fno_ready ? '' : 'disabled title="NSE F&amp;O list not loaded yet"')+' style="padding:6px 12px;border-radius:16px;font-size:12px;font-weight:700;cursor:pointer;border:1px solid #fdba74;background:'+(fnoOnly?'#ea580c':'var(--bg-card)')+';color:'+(fnoOnly?'#fff':'#c2410c')+'">F&amp;O stocks only'+(st.fno !== undefined ? ' ('+st.fno+')' : '')+'</button>';
            bar.querySelectorAll('.ord-chip').forEach(x => x.addEventListener('click', () => { filters[tab] = x.getAttribute('data-f'); renderFilter(); renderDays(); }));
            const fb = document.getElementById('ord-fno');
            if (fb) fb.addEventListener('click', () => { fnoOnly = !fnoOnly; setLS('mw_corp_fno', fnoOnly ? '1' : '0'); renderFilter(); renderWatch(); renderDays(); });
        };

        const itemHtml = (it) => {
            const [clsLabel, [cbg, cfg]] = clsChip(tab, it);
            const dim = (tab === 'orders' && it.cls === 'regulatory') || (tab === 'press' && it.cls === 'other');
            let chips = chip(clsLabel, cbg, cfg) + ' ' + fnoBadge(it.fno);
            (it.tags || []).forEach(t => { chips += ' ' + chip(esc(t), GREY[0], GREY[1]); });
            let val = '';
            if (it.value_cr !== null && it.value_cr !== undefined) {
                val = '<b style="color:var(--text-primary)">'+fmtCr(it.value_cr)+'</b>'
                    + (it.value_pct_sales !== null && it.value_pct_sales !== undefined ? ' · <b style="color:'+(it.value_pct_sales >= 10 ? 'var(--green)' : 'var(--text-primary)')+'">'+it.value_pct_sales+'% of sales</b>' : '')
                    + (it.value_src === 'pdf' ? ' <span style="color:var(--text-secondary)">(read from PDF)</span>' : '');
            } else if (tab === 'orders' && it.cls === 'business') {
                val = '<span style="color:var(--text-secondary)">Value not disclosed'+(it.attachment ? ' in the headline or PDF' : '')+'</span>';
            }
            let rx = '';
            if (it.score !== null && it.score !== undefined) {
                if (it.pending) rx = '<span style="color:var(--text-secondary)">Reacts next session</span>';
                else if (it.reaction_pct !== null && it.reaction_pct !== undefined) rx = 'Since filing: <b style="color:'+(it.reaction_pct >= 0 ? 'var(--green)' : 'var(--red)')+'">'+sgn(it.reaction_pct)+'</b>' + (it.vol_x ? ' on '+it.vol_x+'× vol' : '');
            }
            const score = (it.score !== null && it.score !== undefined) ? '<span style="font-size:11px;font-weight:800;color:'+scoreColor(it.score)+';white-space:nowrap">Score '+it.score+'</span>' : '';
            const ai = it.ai && it.ai.points && it.ai.points.length;
            const pts = ai ? pointsHtml(it.ai.points, true, it.ai) : pointsHtml(it.points, false)
                      || (it.attachment && !it.pdf_read ? '<div style="margin-top:6px;font-size:11.5px;color:var(--text-secondary)"><span class="spinner" style="vertical-align:middle;margin-right:4px;width:10px;height:10px"></span>Reading the PDF…</div>' : '');
            return '<div class="card" style="padding:12px 14px;'+(dim ? 'opacity:0.72;' : '')+'">'
                + '<div style="display:flex;gap:12px;align-items:flex-start">'
                + '<div style="font-size:12px;font-weight:800;color:var(--text-secondary);width:42px;flex-shrink:0;padding-top:2px">'+esc(it.time)+'</div>'
                + '<div style="flex:1;min-width:0">'
                + '<div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:baseline">'
                +   '<div style="font-weight:800;color:var(--text-primary);font-size:14px">'+esc(it.company)+' <span style="font-size:11px;font-weight:600;color:var(--text-secondary)">'+esc(it.sym && it.sym !== it.code ? it.sym+' · ' : '')+esc(it.code)+'</span></div>'
                +   score
                + '</div>'
                + '<div style="font-size:13px;color:var(--text-primary);margin-top:4px;line-height:1.5">'+esc(it.headline || it.subject)+'</div>'
                + '<div style="margin-top:6px;display:flex;gap:5px;flex-wrap:wrap;align-items:center">'+chips+'</div>'
                + ((val || rx) ? '<div style="margin-top:6px;font-size:12px;display:flex;gap:14px;flex-wrap:wrap">'+(val ? '<span>'+val+'</span>' : '')+(rx ? '<span>'+rx+'</span>' : '')+'</div>' : '')
                + pts
                + '<div style="margin-top:7px;display:flex;gap:12px;flex-wrap:wrap">'+pdfLink(it)
                +   (it.bse_url ? '<a href="'+esc(it.bse_url)+'" target="_blank" rel="noopener" style="'+linkCss+'">BSE ↗</a>' : '')
                +   (!dim ? tvLink(it.sym, it.code) + checkLink(it.sym) : '')
                + '</div>'
                + '</div></div></div>';
        };

        const renderDays = () => {
            const el = document.getElementById('ord-days');
            const data = cache[tab];
            if (!el) return;
            if (!data) { el.innerHTML = ''; return; }
            if (data.empty || !(data.days || []).length) {
                el.innerHTML = '<div class="card" style="text-align:center;padding:36px;color:var(--text-secondary)"><div style="font-size:36px;margin-bottom:10px">📑</div>'
                    + (data.error ? 'Couldn\'t reach BSE yet and nothing is saved. Try Refresh in a minute.' : 'No filings of this type in the last few days.') + '</div>';
                return;
            }
            const f = curFilter();
            const match = (it) => (f === 'all' || it.cls === f || (it.groups || []).includes(f)) && passFno(it);
            let h = '';
            data.days.forEach(d => {
                const items = (d.items || []).filter(match);
                h += '<div style="margin:18px 0 8px;display:flex;align-items:baseline;gap:10px;flex-wrap:wrap">'
                   + '<div style="font-size:15px;font-weight:800;color:var(--text-primary)">'+(d.rel ? esc(d.rel)+' · ' : '')+esc(d.label)+'</div>'
                   + '<div style="font-size:12px;color:var(--text-secondary)">'+d.items.length+' filing'+(d.items.length === 1 ? '' : 's')+(items.length !== d.items.length ? ' · '+items.length+' shown' : '')+'</div></div>';
                if (!items.length) { h += '<div style="font-size:12.5px;color:var(--text-secondary);padding:4px 2px 8px">Nothing in this filter for this day.</div>'; return; }
                h += '<div style="display:grid;gap:8px">' + items.map(itemHtml).join('') + '</div>';
            });
            el.innerHTML = h;
            bindCheckLinks(el);
        };

        const renderExplain = () => {
            const el = document.getElementById('ord-explain');
            if (!el) return;
            const body = {
                orders: '<b>Order size vs annual sales</b> 30 · <b>Chart setup</b> 25 · <b>Profit &amp; sales acceleration</b> 20 · <b>Market reaction</b> 15 · <b>Repeat orders (30 days)</b> 10. Order values come from the headline, or from the PDF when the headline has none. If a value isn\'t disclosed, the score is capped at 75. <b>😴 Not priced in yet</b> = a big order (≥10% of sales) the price hasn\'t reacted to. <b>L1 bidder</b> = lowest bid, not a confirmed order yet.',
                meets: '<b>Meetings in the last 30 days</b> 20 · <b>Who is meeting</b> 20 (mutual funds, insurers, FIIs and PMS count most; global brokers next) · <b>Format &amp; reach</b> 10 (overseas roadshows and investor days rank above routine earnings calls) · <b>Document read (AI)</b> 15 · <b>Chart setup</b> 20 · <b>Profit &amp; sales acceleration</b> 15. Many meetings with big funds while the chart is basing is classic accumulation before a re-rating.',
                press: '<b>Type of news</b> 25 (approvals and capex rank highest, then orders, launches and deals; routine results low; negative events score 0) · <b>Size vs annual sales</b> 15 · <b>Document read (AI)</b> 15 · <b>Chart setup</b> 20 · <b>Profit &amp; sales acceleration</b> 15 · <b>Market reaction</b> 10. Negative events are capped at 25.',
            }[tab];
            el.innerHTML = '<div class="card" style="margin-top:18px;border-left:3px solid var(--text-accent)"><div style="font-weight:800;font-size:13px;margin-bottom:6px;color:var(--text-primary)">How this tab\'s score works</div><div style="font-size:12px;color:var(--text-secondary);line-height:1.8">'+body+' Penalties apply for stocks already up more than 70% from their 6-month low, or thinly traded.</div></div>';
        };

        const bindCheckLinks = (root) => {
            root.querySelectorAll('.ord-check').forEach(a => a.addEventListener('click', () => {
                try { sessionStorage.setItem('mw_mb_prefill', a.getAttribute('data-s')); } catch (e) {}
            }));
        };

        const renderAll = () => { renderTabs(); renderStatus(); renderInsight(); renderWatch(); renderFilter(); renderDays(); renderExplain(); };

        const load = async (refresh) => {
            if (!alive()) return;
            const my = ++loadSeq;
            const feed = tab;
            const btn = document.getElementById('ord-refresh');
            if (btn && refresh) { btn.disabled = true; btn.innerHTML = '<span class="spinner" style="vertical-align:middle;margin-right:6px"></span> Refreshing'; }
            if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
            try {
                const data = await api.fetchCorp(feed, refresh, 'full');
                cache[feed] = data;
                if (!alive() || my !== loadSeq || feed !== tab) return;
                renderAll();
            } catch (err) {
                if (my !== loadSeq) return;
                const el = document.getElementById('ord-status');
                if (el) el.innerHTML = '<span style="color:var(--red);font-weight:600">'+esc(err.message || 'Could not load filings')+'</span>';
            } finally {
                if (btn && my === loadSeq) { btn.disabled = false; btn.innerHTML = '↻ Refresh'; }
            }
            const d = cache[feed];
            if (d && d.enriching && alive() && my === loadSeq) pollTimer = setTimeout(() => load(false), 6000);
        };

        const switchTab = (f) => {
            if (f === tab) return;
            tab = f; setLS('mw_corp_tab', f);
            renderAll();                       // instant from cache (or a spinner)
            load(!cache[f]);                   // first open of a tab asks BSE for the latest
        };

        document.getElementById('ord-refresh').addEventListener('click', () => load(true));
        renderAll();
        load(true);              // every visit asks for the latest filings
    },

    // Multibagger Signal (115-point model) card pieces — shared by the Multibagger page
    // and the Stock Overview page so both always show the same thing.
    _mbKit() {
        if (this.__mbKit) return this.__mbKit;
        const esc = (s) => String(s === null || s === undefined ? '' : s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
        const fmt = (v, s='', d=1) => (v === null || v === undefined) ? '—' : (typeof v === 'number' ? Number(v.toFixed(d)) : v) + s;
        const sgn = (v, s='%') => (v === null || v === undefined) ? '—' : (v > 0 ? '+' : '') + Number(v.toFixed(1)) + s;
        const fmtCr = (v) => v === null || v === undefined ? '—' : '₹' + (v >= 100 ? Math.round(v).toLocaleString('en-IN') : Number(v.toFixed(1)).toLocaleString('en-IN')) + ' Cr';
        const STAGE = {
            hidden:    { label: '🟢 Stage 1 · Hidden',    bg: 'rgba(22,163,74,0.12)',  fg: 'var(--green)' },
            discovery: { label: '🟢 Stage 2 · Discovery', bg: 'rgba(22,163,74,0.12)',  fg: 'var(--green)' },
            momentum:  { label: '🟡 Stage 3 · Momentum',  bg: 'rgba(234,179,8,0.16)',  fg: '#a16207' },
            weak:      { label: '⚪ Not yet',              bg: 'rgba(15,23,42,0.06)',   fg: 'var(--text-secondary)' },
            nodata:    { label: '❔ Not enough data',      bg: 'rgba(15,23,42,0.06)',   fg: 'var(--text-secondary)' },
            redflag:   { label: '🚨 Red flag',             bg: 'rgba(220,38,38,0.12)',  fg: 'var(--red)' },
        };
        const VAL = { Cheap: 'var(--green)', Fair: 'var(--text-primary)', Rich: '#a16207', Expensive: 'var(--red)' };
        const CAT_ICON = { orders: '📜', meets: '🎤', capex: '🏗', approval: '✅', product: '🆕', order: '📜', partnership: '🤝', acquisition: '🧩', fundraise: '💰', negative: '⚠' };
        const chip = (txt, bg, fg) => '<span style="background:'+bg+';color:'+fg+';font-size:10.5px;font-weight:700;padding:2px 8px;border-radius:10px;white-space:nowrap">'+txt+'</span>';
        const stat = (label, val, color, sub) => '<div style="min-width:0"><div style="font-size:10px;color:var(--text-secondary);text-transform:uppercase;white-space:nowrap">'+label+'</div><div style="font-weight:700;white-space:nowrap;'+(color?'color:'+color:'')+'">'+val+'</div>'+(sub ? '<div style="font-size:11px;color:var(--text-secondary);line-height:1.3">'+sub+'</div>' : '')+'</div>';
        const bar = (label, v, mx, color) => {
            const pct = Math.max(0, Math.min(100, (v || 0) / mx * 100));
            return '<div style="display:grid;grid-template-columns:34px 1fr 44px;gap:6px;align-items:center;font-size:11px">'
                 + '<b style="color:var(--text-secondary)">'+label+'</b>'
                 + '<span style="height:6px;background:rgba(15,23,42,0.08);border-radius:3px;overflow:hidden;display:block"><span style="display:block;width:'+pct+'%;height:100%;background:'+color+'"></span></span>'
                 + '<b style="color:var(--text-primary);text-align:right">'+fmt(v,'',0)+'/'+mx+'</b></div>';
        };
        const isV2 = (r) => r && r.stage !== undefined && r.bc !== undefined;

        const partsHtml = (s) => {
            const groups = [['bc', 'A · Business Change', 50, s.bc], ['fg', 'B · Future Growth', 35, s.fg], ['mr', 'C · Market Recognition', 30, s.mr]];
            let h = '<div style="margin-top:12px;border-top:1px dashed var(--border-color);padding-top:10px;display:grid;gap:12px">';
            groups.forEach(([k, title, mx, got]) => {
                h += '<div><div style="font-size:11px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:var(--text-accent);margin-bottom:6px">'+title+' · '+fmt(got,'',1)+'/'+mx
                   + (k === 'fg' && s.fg_scaled ? ' <span style="text-transform:none;letter-spacing:0;font-weight:600;color:var(--text-secondary)">(order items don\'t apply to this business, so it\'s rescaled over the rest)</span>' : '') + '</div><div style="display:grid;gap:5px">';
                ((s.parts || {})[k] || []).forEach(p => {
                    const na = p.pts === null || p.pts === undefined;
                    const pct = na ? 0 : Math.max(0, Math.min(100, p.pts / p.max * 100));
                    const col = na ? 'var(--text-secondary)' : pct >= 60 ? 'var(--green)' : pct > 0 ? '#a16207' : 'var(--red)';
                    h += '<div class="mb-sig"><span style="text-align:center;font-weight:800;color:'+col+'">'+(na ? '–' : pct >= 60 ? '✓' : pct > 0 ? '◐' : '✗')+'</span>'
                       + '<span style="color:var(--text-primary);font-weight:600">'+esc(p.label)+'</span>'
                       + '<span class="mb-note">'+esc(na ? (p.note && p.note !== 'n/a' ? p.note : 'data not available') : p.note)+'</span>'
                       + '<span style="display:inline-flex;align-items:center;gap:6px;justify-content:flex-end"><span style="width:44px;height:5px;background:rgba(15,23,42,0.08);border-radius:3px;overflow:hidden;display:inline-block"><span style="display:block;width:'+pct+'%;height:100%;background:'+col+'"></span></span><b style="color:'+col+';font-size:11px">'+(na ? 'n/a' : fmt(p.pts,'',1)+'/'+p.max)+'</b></span></div>';
                });
                h += '</div></div>';
            });
            if (s.penalty) h += '<div style="font-size:11.5px;color:#a16207">⚠ −'+s.penalty+' pts for caution flags (shown above the scores).</div>';
            return h + '</div>';
        };

        const riskHtml = (s) => {
            const r = s.risk || {};
            let h = '';
            if ((r.major || []).length) h += '<div style="margin-top:8px;padding:8px 10px;border-radius:8px;background:rgba(220,38,38,0.07);border:1px solid rgba(220,38,38,0.25)"><div style="font-size:10px;font-weight:800;letter-spacing:1px;color:var(--red);margin-bottom:3px">🚨 RED FLAGS · OVERRIDE THE SCORE</div><ul style="margin:0;padding-left:18px;font-size:12px;color:var(--text-primary);line-height:1.55">' + r.major.map(x => '<li>'+esc(x)+'</li>').join('') + '</ul></div>';
            if ((r.caution || []).length) h += '<div style="margin-top:8px;padding:8px 10px;border-radius:8px;background:rgba(234,179,8,0.08);border:1px solid rgba(234,179,8,0.3)"><div style="font-size:10px;font-weight:800;letter-spacing:1px;color:#a16207;margin-bottom:3px">⚠ CAUTION</div><ul style="margin:0;padding-left:18px;font-size:12px;color:var(--text-primary);line-height:1.55">' + r.caution.map(x => '<li>'+esc(x)+'</li>').join('') + '</ul></div>';
            return h;
        };

        const catalystsHtml = (s) => {
            const C = s.catalysts || [];
            if (!C.length) return '';
            return '<div style="margin-top:8px;padding:8px 10px;border-radius:8px;background:rgba(79,70,229,0.04);border:1px solid rgba(79,70,229,0.10)"><div style="font-size:10px;font-weight:800;letter-spacing:1px;color:var(--text-accent);margin-bottom:3px">RECENT CATALYSTS (BSE FILINGS)</div>'
                 + C.map(c => '<div style="font-size:12px;line-height:1.55;display:flex;gap:8px"><span style="color:var(--text-secondary);white-space:nowrap">'+esc((c.date || '').slice(5))+'</span><span>'+(CAT_ICON[c.feed === 'press' ? c.cls : c.feed] || '•')+' '+esc(c.headline)+(c.value_cr ? ' <b>('+fmtCr(c.value_cr)+')</b>' : '')
                   + (c.attachment ? ' <a href="/api/corp/pdf?f='+encodeURIComponent(c.attachment)+'" target="_blank" rel="noopener" style="font-size:11px;font-weight:700;color:var(--text-accent);text-decoration:none">PDF ↗</a>' : '')+'</span></div>').join('') + '</div>';
        };

        // One stock card — shared by the market-scan list and the single-stock check.
        const cardHtml = (s, isOpen, scope) => {
            if (!isV2(s)) return '';
            const st = STAGE[s.stage] || STAGE.weak;
            const sym = encodeURIComponent(s.ticker);
            const tvSym = (s.exchange === 'BSE' ? 'BSE:' : 'NSE:') + sym;
            const rankCell = scope === 'check' ? '🔎' : s.rank;
            const m = s.metrics || {};
            const v = s.valuation || {};
            const totCol = s.stage === 'redflag' ? 'var(--red)' : s.total >= 80 ? 'var(--green)' : s.total >= 60 ? '#a16207' : 'var(--text-secondary)';
            let tags = chip(st.label, st.bg, st.fg);
            if (s.meets_bar) tags += ' ' + chip('✓ Meets your bar', 'rgba(22,163,74,0.12)', 'var(--green)');
            tags += ' ' + chip('Conviction ' + esc(s.conviction), 'rgba(79,70,229,0.08)', 'var(--text-accent)');
            if (v.label && v.label !== 'n/a') tags += ' ' + chip(esc(v.label) + (v.peg ? ' · PEG ' + v.peg : ''), 'rgba(15,23,42,0.05)', VAL[v.label] || 'var(--text-secondary)');
            (m.themes || []).slice(0, 2).forEach(t => { tags += ' ' + chip('🌐 ' + esc(t), 'rgba(14,165,233,0.10)', '#0369a1'); });
            if (!s.fund_ok) tags += ' ' + chip('⚠ financials unavailable', 'rgba(234,179,8,0.14)', '#a16207');
            const via = (s.found_via || []).map(x => ({chart: 'chart move', filings: 'filing catalyst', quiet: 'quiet quality'})[x] || x).join(', ');
            let h = '<div class="card" style="padding:14px 16px">';
            h += '<div class="mb2-head">';
            h += '<div style="display:flex;align-items:flex-start;gap:12px;flex:1 1 240px;min-width:0"><div style="font-size:18px;font-weight:800;color:var(--text-secondary);width:26px;flex-shrink:0">'+rankCell+'</div><div style="min-width:0">'
               + '<div style="font-weight:800;color:var(--text-primary);font-size:15px">'+esc(s.ticker)
               + app.stockLinks(s.ticker, { exchange: s.exchange }) + '</div>'
               + (s.name ? '<div style="font-size:12px;color:var(--text-secondary);margin-top:1px">'+esc(s.name)+(s.exchange ? ' · '+esc(s.exchange) : '')+(via ? ' · found via '+esc(via) : '')+'</div>' : '')
               + '<div style="margin-top:6px;display:flex;gap:5px;flex-wrap:wrap;align-items:center">'+tags+'</div>'
               + '</div></div>';
            h += '<div class="mb2-score"><div style="display:flex;justify-content:flex-end;align-items:baseline;gap:4px"><b style="font-size:22px;color:'+totCol+'">'+fmt(s.total,'',0)+'</b><span style="font-size:11px;color:var(--text-secondary)">/115</span></div>'
               + '<div style="display:grid;gap:3px;margin-top:4px">' + bar('BC', s.bc, 50, 'var(--green)') + bar('FG', s.fg, 35, 'var(--text-accent)') + bar('MR', s.mr, 30, '#0ea5e9') + '</div></div>';
            h += '</div>';
            h += '<div class="mb-stats">';
            h += stat('Price', s.price ? '₹'+Number(s.price).toLocaleString('en-IN') : '—');
            h += stat('From 6M low', s.ran_pct !== null && s.ran_pct !== undefined ? '+'+fmt(s.ran_pct,'%') : '—', s.ran_pct > 70 ? 'var(--red)' : s.ran_pct > 45 ? '#a16207' : null);
            h += stat('Volume', fmt(s.vol_ratio,'×'), s.vol_ratio >= 2 ? 'var(--green)' : null);
            h += stat('Sales YoY', sgn(m.rev_yoy), m.rev_yoy > 15 ? 'var(--green)' : (m.rev_yoy < 0 ? 'var(--red)' : null));
            h += stat('PAT YoY', sgn(m.pat_yoy), m.pat_yoy > 20 ? 'var(--green)' : (m.pat_yoy < 0 ? 'var(--red)' : null));
            h += stat('Orders 90d', s.order_inflow_cr ? fmtCr(s.order_inflow_cr) : (s.n_orders ? s.n_orders+' wins' : '—'), s.order_inflow_pct_sales >= 25 ? 'var(--green)' : null,
                      s.order_inflow_pct_sales ? s.order_inflow_pct_sales+'% of sales' : '');
            h += stat('Order book', m.order_book_cr ? fmtCr(m.order_book_cr) : '—', m.book_to_bill >= 1.5 ? 'var(--green)' : null,
                      m.book_to_bill ? m.book_to_bill+'× sales' : '');
            h += stat('Mkt cap', s.mcap ? '₹'+Math.round(s.mcap).toLocaleString('en-IN')+' Cr' : '—');
            h += '</div>';
            h += riskHtml(s) + catalystsHtml(s);
            h += '<button class="mb-toggle" data-t="'+esc(s.ticker)+'" style="margin-top:10px;background:none;border:none;padding:0;color:var(--text-accent);font-weight:700;font-size:12px;cursor:pointer">'+(isOpen ? 'Hide score breakdown ▴' : 'Show all 19 signals ▾')+'</button>';
            if (isOpen) h += partsHtml(s);
            h += '</div>';
            return h;
        };

        const verdictHtml = (d) => {
            const v = d.verdict || {};
            const st = STAGE[d.stage] || STAGE.weak;
            let h = '<div style="margin-top:12px;padding:12px 14px;border-radius:10px;background:'+st.bg+';border:1px solid rgba(79,70,229,0.12)">'
                  + '<div style="font-weight:800;font-size:15px;color:'+st.fg+'">'+esc(v.head || '')+'</div>'
                  + '<div style="font-size:12.5px;color:var(--text-primary);margin-top:3px;line-height:1.6">'+esc(v.detail || '')+'</div>'
                  + '<div style="font-size:12px;font-weight:700;margin-top:8px;color:'+(d.eligible ? 'var(--green)' : 'var(--text-secondary)')+'">'
                  + (d.eligible ? '✓ Eligible for the market scan' : '✗ The market scan would not list it') + '</div>';
            if (d.warnings && d.warnings.length) h += '<ul style="margin:8px 0 0;padding-left:18px;font-size:12px;color:#a16207;line-height:1.6">' + d.warnings.map(w => '<li>'+esc(w)+'</li>').join('') + '</ul>';
            return h + '</div>';
        };
        this.__mbKit = { fmt, sgn, fmtCr, STAGE, VAL, CAT_ICON, chip, stat, bar, isV2, partsHtml, riskHtml, catalystsHtml, cardHtml, verdictHtml };
        return this.__mbKit;
    },


    renderHome(container) {
        const admin = this._isAdmin();
        const ico = (n, z) => window.Shell ? Shell.ico(n, z) : '';
        const card = (href, icon, title, desc) => (this.ADMIN_ONLY_ROUTES.has(href.slice(1)) && !admin) ? '' : `
            <a href="${href}" class="feature-card"><div class="feature-icon">${ico(icon, 22)}</div>
            <div><div class="feature-title">${title}</div><div class="feature-desc">${desc}</div></div></a>`;
        const tile = () => '<div class="ptile skel"><div class="ptile-n">&nbsp;</div><div class="ptile-v">&nbsp;</div><div class="ptile-c">&nbsp;</div></div>';
        container.innerHTML = `
            <div class="pulse-head">
                <div><h1 class="pulse-title">Market today</h1><div id="pulse-status" class="pulse-status"></div></div>
                <div id="pulse-at" class="muted" style="font-size:12px"></div>
            </div>
            <div id="pulse-tiles" class="pulse-tiles">${tile().repeat(6)}</div>
            <div class="pulse-grid">
                <div class="pulse-main">
                    <div class="card pulse-card" id="pulse-internals"><div class="muted">Loading market internals…</div></div>
                    <div class="card pulse-card" id="pulse-events" style="display:none"></div>
                </div>
                <div class="pulse-side">
                    <div class="card pulse-card" id="pulse-mine"></div>
                    <div class="card pulse-card" id="pulse-sotd" style="display:none"></div>
                </div>
            </div>

            <div class="home-sec">Explore</div>
            <div class="feature-grid">
                ${card('#nifty', 'trend', 'Nifty Analysis', 'Trend, RSI, PCR, VIX range, option writers and open interest by strike.')}
                ${card('#paper', 'paper', 'Paper Trading', 'Practise stocks, F&amp;O (49 strategies) and MCX with virtual money at live prices.')}
                ${card('#global', 'globe', 'Global Market', 'World indices, futures, commodities and currencies with live changes.')}
                ${card('#heatmap', 'grid', 'Heatmap &amp; Sectors', 'Every NSE index, sector breadth, money flow and rotation.')}
                ${card('#overview', 'compass', 'Stock Overview', 'Price, returns, fundamentals, shareholding and results for any stock.')}
                ${card('#ipo', 'flag', 'IPO &amp; GMP', 'Open and upcoming IPOs with subscription and grey-market premium.')}
                ${card('#mf', 'wallet', 'Mutual Funds', 'Search any fund: returns, risk, SIP calculator and category leaders.')}
                ${card('#corp', 'file', 'Corporate Actions', 'New orders, investor meets and press releases from BSE, scored.')}
                ${card('#wyckoff', 'wave', 'Wyckoff Scanner', 'Stocks turning from accumulation to markup on daily and weekly charts.')}
                ${card('#master', 'trophy', 'Master Screener', 'Nifty 1000 ranked on 12 technical and fundamental checks.')}
                ${card('#radar', 'radar', 'Options Strategy Radar', 'Option strategies that fit today’s chain.')}
                ${card('#results', 'bars', 'Nifty 50 Results', 'Quarterly results of Nifty 50 companies analysed.')}
            </div>

            <div style="text-align:center;margin:30px 0 6px">
                <a href="https://t.me/marketwisdom_official" target="_blank" rel="noopener" class="tg-cta">${ico('send', 18)} Join our Telegram channel for live updates</a>
            </div>
            <footer>Market Wisdom · For informational purposes only · Not investment advice<br>
                <span style="display:inline-block;margin-top:8px">
                    <a href="#about" class="foot-link">About</a> · <a href="#contact" class="foot-link">Contact</a> ·
                    <a href="#disclaimer" class="foot-link">Disclaimer</a> · <a href="/privacy" class="foot-link">Privacy</a>
                </span>
            </footer>`;
        this._pulseLoad(true);
    },

    async _pulseLoad(first) {
        const seq = this._navSeq;
        clearTimeout(this._pulseT); clearInterval(this._pulseTick);
        let d = null;
        try { const r = await fetch(`${API_BASE_URL}/home/pulse`, { cache: 'no-store', headers: api._authH ? api._authH() : {} }); d = await r.json(); } catch (e) {}
        if (this._navSeq !== seq || !document.getElementById('pulse-tiles')) return;
        if (d) this._pulsePaint(d);
        else if (first) document.getElementById('pulse-internals').innerHTML = '<div class="muted">Market data isn’t available right now — try again in a minute.</div>';
        const open = d && d.status && d.status.state !== 'closed';
        this._pulseT = setTimeout(() => { if (this._navSeq === seq) (document.hidden ? (this._pulseT = setTimeout(() => this._pulseLoad(), 30000)) : this._pulseLoad()); }, open ? 30000 : 300000);
    },

    _pulsePaint(d) {
        const E = t => String(t === null || t === undefined ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
        const n2 = v => v === null || v === undefined ? '—' : Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const n0 = v => v === null || v === undefined ? '—' : Number(v).toLocaleString('en-IN', { maximumFractionDigits: 0 });
        const sg = v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v);
        const col = v => v > 0 ? 'var(--green)' : v < 0 ? 'var(--red)' : 'var(--text-secondary)';
        const rs = v => v === null || v === undefined ? '—' : (v < 0 ? '−' : '+') + '₹' + Math.abs(Math.round(v)).toLocaleString('en-IN');
        const xS = e => String(e || '').replace(/^(\d{1,2})-([A-Za-z]{3})-\d{4}$/, (m, d, mo) => (+d) + ' ' + mo);
        const dS = iso => { if (!iso) return ''; const t = new Date(iso.length === 10 ? iso + 'T00:00:00' : iso); return isNaN(t) ? E(iso) : t.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }); };
        // status + countdown
        const st = d.status || {};
        const stEl = document.getElementById('pulse-status');
        const tick = () => {
            if (!document.getElementById('pulse-status')) return clearInterval(this._pulseTick);
            const ist = new Date(Date.now() + (330 + new Date().getTimezoneOffset()) * 60000);
            const left = st.next_at ? Math.max(0, (new Date(st.next_at) - ist) / 1000) : null;
            let cd = '';
            if (left !== null) { const h = Math.floor(left / 3600), m = Math.floor(left % 3600 / 60), s = Math.floor(left % 60);
                cd = h >= 24 ? Math.floor(h / 24) + 'd ' + (h % 24) + 'h' : (h ? h + 'h ' : '') + m + 'm' + (h ? '' : ' ' + String(s).padStart(2, '0') + 's'); }
            stEl.innerHTML = '<span class="mstat mstat-' + E(st.state) + '"><i></i>' + E(st.label) + '</span>' + (cd ? '<span class="muted">' + E(st.next_label) + ' in <b>' + cd + '</b></span>' : '');
        };
        tick(); clearInterval(this._pulseTick); this._pulseTick = setInterval(tick, 1000);
        document.getElementById('pulse-at').textContent = 'Updated ' + (d.at || '') + ' IST';
        // tiles
        const tiles = (d.indices || []).concat(d.world || []);
        document.getElementById('pulse-tiles').innerHTML = tiles.length ? tiles.map(t => {
            const fx = /USD/.test(t.name), dp = fx ? 4 : 2;
            return '<div class="ptile"><div class="ptile-n">' + E(t.name) + '</div><div class="ptile-v">' + Number(t.ltp).toLocaleString('en-IN', { minimumFractionDigits: dp > 2 ? 2 : 2, maximumFractionDigits: dp > 2 ? 4 : 2 }) + '</div>'
                + (t.pct !== undefined && t.pct !== null ? '<div class="ptile-c" style="color:' + col(t.pct) + '">' + (t.pts !== undefined && t.pts !== null ? sg(+Number(t.pts).toFixed(fx ? 4 : 2)) + ' ' : '') + '(' + (t.pct > 0 ? '+' : '') + Number(t.pct).toFixed(2) + '%)</div>' : '<div class="ptile-c">&nbsp;</div>') + '</div>';
        }).join('') : '<div class="muted" style="padding:10px 2px">Live index prices aren’t available right now.</div>';
        // internals
        let h = '<div class="pc-title">Market internals</div><div class="internals">';
        const b = d.breadth;
        if (b && (b.adv || b.dec)) {
            const tot = (b.adv || 0) + (b.dec || 0) + (b.unch || 0), up = tot ? (b.adv / tot * 100) : 0;
            h += '<div class="int-row"><div class="int-l">Advance / decline <span class="muted">· Nifty 500' + (b.at ? ', ' + E(b.at) : '') + '</span></div>'
                + '<div class="adbar"><span style="width:' + up.toFixed(1) + '%"></span></div>'
                + '<div class="int-v"><b style="color:var(--green)">' + n0(b.adv) + ' up</b> · <b style="color:var(--red)">' + n0(b.dec) + ' down</b>' + (b.unch ? ' · ' + n0(b.unch) + ' flat' : '')
                + ' · 52-week highs <b>' + n0(b.highs) + '</b> / lows <b>' + n0(b.lows) + '</b></div></div>';
        }
        const f = d.fii_dii;
        if (f && (f.fii || f.dii)) {
            h += '<div class="int-row"><div class="int-l">FII / DII cash <span class="muted">· ' + (f.date ? dS(f.date) : '') + ', ₹ crore</span></div><div class="int-v">'
                + (f.fii ? 'FII <b style="color:' + col(f.fii.net) + '">' + rs(f.fii.net).replace('₹', '') + '</b>' : '') + (f.fii && f.dii ? ' · ' : '')
                + (f.dii ? 'DII <b style="color:' + col(f.dii.net) + '">' + rs(f.dii.net).replace('₹', '') + '</b>' : '') + '</div></div>';
        }
        const ff = d.fii_fut;
        if (ff) {
            h += '<div class="int-row"><div class="int-l">FII index futures <span class="muted">· ' + dS(ff.day) + ' close</span></div>'
                + '<div class="adbar"><span style="width:' + ff.long_pct + '%"></span></div>'
                + '<div class="int-v"><b>' + ff.long_pct + '% long</b> · ' + (100 - ff.long_pct) + '% short' + (ff.prev_pct !== undefined ? ' <span class="muted">(previous day ' + ff.prev_pct + '% long)</span>' : '') + '</div></div>';
        }
        const p = d.pcr;
        if (p && p.weekly !== undefined && p.weekly !== null) {
            const lab = v => v > 1.2 ? 'bullish' : v < 0.8 ? 'bearish' : 'neutral';
            h += '<div class="int-row"><div class="int-l">Nifty put-call ratio <span class="muted">· ' + dS(p.as_of) + ' close</span></div><div class="int-v">'
                + 'Weekly' + (p.same ? ' = monthly' : '') + ' (' + E(xS(p.weekly_exp)) + ') <b>' + Number(p.weekly).toFixed(2) + '</b> <span class="muted">' + lab(p.weekly) + '</span>'
                + (!p.same && p.monthly !== null && p.monthly !== undefined ? ' · Monthly (' + E(xS(p.monthly_exp)) + ') <b>' + Number(p.monthly).toFixed(2) + '</b> <span class="muted">' + lab(p.monthly) + '</span>' : '') + '</div></div>';
        }
        if (h.endsWith('<div class="internals">')) h += '<div class="muted">Breadth, FII and PCR readings will show here once today’s data is in.</div>';
        document.getElementById('pulse-internals').innerHTML = h + '</div><a href="#nifty" class="pc-more">Full Nifty analysis →</a>';
        // strategies (signed in) / sign-in invitation
        const mine = document.getElementById('pulse-mine');
        if (d.signed_in) {
            const S = d.strategies || {}, row = (nm, x, extra) => '<div class="int-row"><div class="int-l">' + nm + '</div><div class="int-v">'
                + (x ? '<b style="color:' + col(x.net) + ';font-size:16px">' + rs(x.net) + '</b> <span class="muted">per lot · ' + (x.status === 'open' ? 'open' + (x.at ? ', ' + E(x.at) : '') : x.status === 'closed' ? 'closed' : E(x.status)) + (extra || '') + '</span>' : '<span class="muted">No trade recorded today</span>') + '</div></div>';
            mine.innerHTML = '<div class="pc-title">Our strategies today <span class="muted" style="font-weight:500">(paper)</span></div>'
                + row('SD2 intraday strangle', S.sd2) + row('Modified SD2', S.sd2m, S.sd2m && S.sd2m.adjustments ? ' · ' + S.sd2m.adjustments + ' shift' + (S.sd2m.adjustments === 1 ? '' : 's') : '')
                + '<a href="#nifty" class="pc-more">See both on the Nifty page →</a>';
        } else {
            mine.innerHTML = '<div class="pc-title">Free with a Google sign-in</div><div class="muted" style="font-size:13px;line-height:1.6;margin-bottom:10px">'
                + 'SD2 option-selling strategies with live P&amp;L and track record · open interest by strike · stock overview for any company · paper trading · watchlist.</div>'
                + '<button class="btn" onclick="Auth.promptSignIn()">Sign in with Google</button>';
        }
        // Stock of the Day
        const so = d.sotd, sb = document.getElementById('pulse-sotd');
        sb.style.display = so && so.rows && so.rows.length ? '' : 'none';
        if (so && so.rows) {
            sb.innerHTML = '<div class="pc-title">Stock of the Day <span class="muted" style="font-weight:500">· picked by the most scanners</span></div>'
                + so.rows.map(r => '<div class="sotd-row"><a href="#" class="sotd-sym" data-s="' + E(r.symbol) + '">' + E(r.symbol) + '</a><span class="muted sotd-nm">' + E(r.name || '') + '</span>'
                    + '<span class="sotd-hits">' + r.hits + '/' + r.of + '</span><span style="color:' + col(r.chg_pct) + ';font-weight:700;min-width:62px;text-align:right">' + (r.chg_pct !== null && r.chg_pct !== undefined ? (r.chg_pct > 0 ? '+' : '') + Number(r.chg_pct).toFixed(2) + '%' : '') + '</span>'
                    + '<button class="icon-btn sm" data-c="' + E(r.symbol) + '" title="Chart">' + Shell.ico('chart', 15) + '</button></div>').join('')
                + '<a href="#overview" class="pc-more">All picks →</a>';
            sb.querySelectorAll('.sotd-sym').forEach(a => a.addEventListener('click', e => { e.preventDefault(); this.openStock(a.dataset.s); }));
            sb.querySelectorAll('[data-c]').forEach(a => a.addEventListener('click', () => Shell.chart(a.dataset.c)));
        }
        // coming up
        const ev = d.events || [], eb = document.getElementById('pulse-events');
        eb.style.display = ev.length ? '' : 'none';
        eb.innerHTML = '<div class="pc-title">Coming up</div>' + ev.map(x => '<div class="ev-row"><span class="ev-d">' + dS(x.day) + '</span><span>' + E(x.what) + '</span></div>').join('');
    },

    // ── Stock of the Day (Stock Overview page): stocks found by the most scanners, 9 AM – 11 PM ──
    async renderStockOfDay() {
        const box = document.getElementById('sotd-box'); if (!box) return;          // shown to everyone, not only admins
        const esc = t => String(t === null || t === undefined ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
        let d;
        try {
            const r = await fetch(`${API_BASE_URL}/stock-of-the-day`, { headers: api._authH ? api._authH() : {}, cache: 'no-store' });
            d = await r.json();
        } catch (e) { return; }
        if (!document.getElementById('sotd-box')) return;
        if (!d || !d.show) {
            box.innerHTML = d && d.message ? '<div class="card" style="padding:12px 16px;font-size:12.5px;color:var(--text-secondary)">⭐ <b>Stock of the Day</b> · ' + esc(d.message) + '</div>' : '';
            return;
        }
        const td = 'padding:8px 8px;border-bottom:1px solid rgba(15,23,42,0.06);text-align:left;font-size:13px;vertical-align:top';
        const rp = v => v !== null && v !== undefined ? '₹' + Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '—';
        const pc = v => v > 0 ? 'var(--green)' : v < 0 ? 'var(--red)' : 'var(--text-secondary)';
        const pp = v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2) + '%';
        const chip = f => '<span title="' + esc(f.label + ' #' + f.rank + ' of ' + f.of + (f.why ? ' · ' + f.why : '')) + '" style="display:inline-block;margin:0 4px 4px 0;padding:2px 8px;border-radius:10px;font-size:11px;font-weight:700;background:rgba(79,70,229,0.08);color:var(--text-accent);white-space:nowrap">' + esc(f.label) + ' <span style="font-weight:500;color:var(--text-secondary)">#' + f.rank + '</span></span>';
        let h = '<div class="card" style="padding:16px 18px;margin-bottom:16px;border-color:rgba(234,179,8,0.45)">'
            + '<div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:baseline">'
            + '<div class="section-title" style="margin:0">⭐ Stock of the Day</div>'
            + '<span style="font-size:11.5px;color:var(--text-secondary)">Built ' + esc(d.built) + ' · shown until 11 PM · from ' + d.sources_ok + ' of ' + d.sources_total + ' scanners' + (d.live_at ? ' · CMP ' + esc(d.live_at) : '') + '</span></div>'
            + '<div style="font-size:12.5px;color:var(--text-secondary);margin-top:4px;line-height:1.5">Stocks picked by the <b>most</b> of our scanners today (at least 2), strongest first' + (d.total_candidates > d.rows.length ? ' — top ' + d.rows.length + ' of ' + d.total_candidates : '') + '. Tap a name for its full overview.</div>';
        if (!d.rows.length) h += '<div style="padding:18px 4px;font-size:13px;color:var(--text-secondary)">No stock was picked by two or more scanners today.</div>';
        else {
            const nw = (box.clientWidth || 800) < 600;
            h += '<div style="overflow-x:auto;margin-top:10px"><table style="width:100%;border-collapse:collapse' + (nw ? '' : ';min-width:560px') + '"><thead><tr style="font-size:11px;color:var(--text-secondary)"><th style="' + td + '">#</th><th style="' + td + '">Stock</th><th style="' + td + '">Found in</th>' + (nw ? '' : '<th style="' + td + '">Picked by</th>') + '<th style="' + td + ';text-align:right">Open</th><th style="' + td + ';text-align:right">CMP</th>' + (nw ? '' : '<th style="' + td + ';text-align:right" title="Price when the scanners ran">Scan price</th>') + '</tr></thead><tbody>';
            d.rows.forEach(r => {
                const dots = '<span style="letter-spacing:1px">' + '●'.repeat(r.hits) + '<span style="color:rgba(15,23,42,0.15)">' + '●'.repeat(Math.max(0, d.sources_total - r.hits)) + '</span></span>';
                h += '<tr><td style="' + td + ';font-weight:800;color:var(--text-secondary)">' + r.rank + '</td>'
                    + '<td style="' + td + '"><a href="#" class="sotd-go" data-s="' + esc(r.symbol) + '" style="font-weight:800;color:var(--text-primary);text-decoration:none">' + esc(r.symbol) + '</a>' + this.stockLinks(r.symbol) + (r.name ? '<div style="font-size:11px;color:var(--text-secondary)">' + esc(r.name) + '</div>' : '') + (nw ? '<div style="margin-top:5px">' + r.found.map(chip).join('') + '</div>' : '') + '</td>'
                    + '<td style="' + td + ';white-space:nowrap"><b style="color:' + (r.hits >= 4 ? 'var(--green)' : r.hits === 3 ? '#a16207' : 'var(--text-primary)') + '">' + r.hits + ' of ' + d.sources_total + '</b><div style="font-size:11px;color:#eab308">' + dots + '</div></td>'
                    + (nw ? '' : '<td style="' + td + '">' + r.found.map(chip).join('') + '</td>')
                    + '<td style="' + td + ';text-align:right;font-variant-numeric:tabular-nums">' + rp(r.open) + '</td>'
                    + '<td style="' + td + ';text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap"><b>' + rp(r.cmp) + '</b>'
                    + (r.chg_pct !== null && r.chg_pct !== undefined ? '<div style="font-size:11px;font-weight:700;color:' + pc(r.chg_pct) + '" title="Change since yesterday’s close">' + pp(r.chg_pct) + ' today</div>' : '')
                    + (r.from_open_pct !== null && r.from_open_pct !== undefined ? '<div style="font-size:10.5px;color:' + pc(r.from_open_pct) + '" title="Change since today’s open">' + pp(r.from_open_pct) + ' from open</div>' : '') + '</td>'
                    + (nw ? '' : '<td style="' + td + ';text-align:right;font-variant-numeric:tabular-nums;color:var(--text-secondary)">' + rp(r.price) + '</td>') + '</tr>';
            });
            h += '</tbody></table></div>';
        }
        const bad = (d.sources || []).filter(s => s.status !== 'ok');
        h += '<div style="font-size:11px;color:var(--text-secondary);margin-top:8px;line-height:1.6">Scanners used: ' + (d.sources || []).filter(s => s.status === 'ok').map(s => esc(s.label) + (s.when ? ' (' + esc(s.when) + ')' : '')).join(' · ')
            + (bad.length ? '<br>Left out today: ' + bad.map(s => esc(s.label) + ' — ' + esc(s.note || s.status)).join(' · ') : '')
            + '<br>#n = the stock\'s rank in that scanner. Master, Small/Mid and Micro Cap cover different company sizes, so a stock rarely appears in all seven. Not a buy recommendation — check each one.</div>';
        box.innerHTML = h + '</div>';
        clearTimeout(this._sotdT);
        const hm = (() => { const t = new Date(Date.now() + (330 + new Date().getTimezoneOffset()) * 60000); return t.getHours() * 60 + t.getMinutes(); })();
        if (d.rows.length && hm >= 9 * 60 + 15 && hm <= 15 * 60 + 35) this._sotdT = setTimeout(() => { if (document.getElementById('sotd-box') && !document.hidden) this.renderStockOfDay(); else if (document.getElementById('sotd-box')) this._sotdT = setTimeout(() => this.renderStockOfDay(), 60000); }, 60000);
        box.querySelectorAll('.sotd-go').forEach(a => a.addEventListener('click', ev => {
            ev.preventDefault();
            const inp = document.getElementById('ovr-company'), btn = document.getElementById('btn-overview');
            if (inp && btn) { inp.value = a.dataset.s; btn.click(); document.getElementById('overview-result').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
        }));
    },

    renderStockOverview(container) {
        container.innerHTML = `
            <div style="margin-bottom:24px">
                <h2 style="font-size:22px;font-weight:800;color:var(--text-primary);margin-bottom:4px">🧭 Stock Overview</h2>
                <p style="font-size:13px;color:var(--text-secondary)">Live price · CAGR · RSI · Chart · Shareholding · Quarterly Results · News — sourced from NSE, Screener.in &amp; computed indicators</p>
            </div>
            <div id="sotd-box"></div>
            <div class="card">
                <div style="display:flex;gap:10px;flex-wrap:wrap">
                    <input type="text" id="ovr-company" placeholder="Company name or NSE ticker e.g. Reliance / RELIANCE" style="flex:2;min-width:200px"/>
                    <button class="btn" id="btn-overview">Get Overview</button>
                </div>
                <div style="font-size:11px;color:var(--text-secondary);margin-top:10px">⚡ Fast mode: numbers are pulled from real sources and computed, not AI-generated. Typically 5-10 seconds; repeat lookups are instant.</div>
            </div>
            <div id="overview-result"></div>
        `;

        const run = async () => {
            const raw = document.getElementById('ovr-company').value.trim();
            if (!raw) return alert('Please enter a company name or ticker');
            // If the user typed something that looks like a bare ticker (all caps, no spaces), pass it as ticker.
            const looksLikeTicker = /^[A-Z0-9&.-]{2,20}$/.test(raw) && !raw.includes(' ');
            const company = looksLikeTicker ? raw : raw;
            const ticker  = looksLikeTicker ? raw.toUpperCase() : '';

            const btn = document.getElementById('btn-overview');
            const resDiv = document.getElementById('overview-result');
            btn.disabled = true;
            btn.innerHTML = '<span class="spinner" style="vertical-align:middle;margin-right:6px"></span>';
            resDiv.innerHTML = `
                <div class="card" style="text-align:center;padding:40px">
                    <div class="big-spinner"></div>
                    <div style="color:var(--text-accent);font-weight:600">Building overview for ${raw}...</div>
                    <div style="font-size:12px;color:var(--text-secondary);margin-top:8px">Fetching NSE price, Screener.in fundamentals &amp; computing technicals.</div>
                </div>
            `;
            try {
                const data = await api.fetchStockOverview(company, ticker);
                this.renderOverviewResult(resDiv, data);
            } catch (err) {
                resDiv.innerHTML = `<div class="error">❌ ${err.message}</div>`;
            } finally {
                btn.disabled = false;
                btn.textContent = 'Get Overview';
            }
        };

        document.getElementById('btn-overview').addEventListener('click', run);
        document.getElementById('ovr-company').addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
        this.renderStockOfDay();
        let pend = null;                                   // opened from the header search
        try { pend = sessionStorage.getItem('mw_open_stock'); sessionStorage.removeItem('mw_open_stock'); } catch (e) {}
        if (pend) { document.getElementById('ovr-company').value = pend; run(); }
    },

    // Header search / Stock of the Day → that stock's overview (sign-in page first for visitors).
    openStock(sym) {
        try { sessionStorage.setItem('mw_open_stock', sym); } catch (e) {}
        if (window.location.hash.replace('#', '') === 'overview') this.navigate(this._resolveRoute('overview'));
        else window.location.hash = 'overview';
    },

    renderOverviewResult(container, d) {
        let html = '';

        // Header
        html += `
            <div class="card" style="background:linear-gradient(135deg,rgba(16,185,129,0.1),rgba(99,102,241,0.05)); border-color:var(--border-color)">
                <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:12px">
                    <div style="flex:1;min-width:240px">
                        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">
                            <span style="font-size:20px;font-weight:800">${d.company_name || ''}</span>
                            <span class="badge badge-blue">${d.ticker || ''}</span>${app.stockLinks(d.ticker)}
                            <span style="font-size:11px;color:var(--text-secondary)">${d.sector || ''}</span>
                        </div>
                        <p style="font-size:13px;color:var(--text-secondary);line-height:1.7;max-width:520px;margin-bottom:12px">${d.description || ''}</p>
                        ${Components.RatingButtons(d.ticker, d.company_name, d.sector, d.current_price)}
                    </div>
                    <div style="text-align:right">
                        <div style="font-size:28px;font-weight:800">Rs.${d.current_price || 'N/A'}</div>
                        <div style="font-size:12px;margin-top:4px">
                            <span style="color:var(--green)">52W H: Rs.${d.week_52_high || 'N/A'}</span>
                            <span style="color:var(--text-secondary)"> | </span>
                            <span style="color:var(--red)">52W L: Rs.${d.week_52_low || 'N/A'}</span>
                        </div>
                    </div>
                </div>
            </div>
        `;

        // CAGR
        if (d.cagr) {
            html += `<div class="card"><div class="section-title">CAGR Returns <span style="font-size:11px;font-weight:500;color:var(--text-secondary)">· computed from price history</span></div><div class="stat-grid">`;
            Object.entries({ 'YTD': 'ytd', '3 Year': '3yr', '5 Year': '5yr', '10 Year': '10yr' }).forEach(([lbl, key]) => {
                const val = d.cagr[key] || 'N/A';
                const num = parseFloat(val);
                const col = isNaN(num) ? 'var(--text-secondary)' : num >= 0 ? 'var(--green)' : 'var(--red)';
                html += Components.StatCard(lbl, val, col);
            });
            html += `</div></div>`;
        }

        // Technical Analysis (computed)
        if (d.candle_analysis) {
            const ca = d.candle_analysis;
            html += `<div class="card" style="border-color:rgba(16,185,129,0.2)">`;
            html += `<div class="section-title">Technical Analysis <span style="font-size:11px;font-weight:500;color:var(--text-secondary)">· computed</span></div>`;
            html += Components.RsiGauge(ca.rsi_value, ca.rsi_signal);
            if (ca.rsi_note) html += `<p style="font-size:12px;color:var(--text-secondary);margin-bottom:14px">${ca.rsi_note}</p>`;
            html += Components.CheckRow('Trading above 21 EMA', ca.above_21_ema_daily, '', ca.ema_note);
            html += Components.CheckRow('Price-volume breakout', ca.price_volume_breakout, '', ca.breakout_note);
            html += Components.CheckRow('Volume spurt detected', ca.volume_spurt, '', ca.volume_note);
            html += `</div>`;
        }

        // Wyckoff (same rules as the Wyckoff scanner) + Multibagger Signal (loads separately)
        html += this.overviewWyckoffHtml(d.wyckoff);
        const mbId = 'ov-mb-' + String(d.ticker || '').replace(/[^A-Za-z0-9]/g, '_');
        const showMb = !this.ADMIN_ONLY_ROUTES.has('multibagger') || this._isAdmin();   // Multibagger is admins-only for now
        if (showMb) {
            html += '<div id="'+mbId+'" class="card" style="border-top:3px solid #16a34a"><div class="section-title">🚀 Multibagger Signal <span style="font-size:11px;font-weight:500;color:var(--text-secondary)">· 115-point model, same as the Multibagger page</span></div>'
                  + '<div style="display:flex;align-items:center;gap:10px;font-size:13px;color:var(--text-secondary)"><span class="spinner"></span> Checking financials, shareholding and BSE filings (15–30 s)…</div></div>';
        }

        // Fundamentals (Screener.in)
        if (d.fundamental_checks) {
            const fc = d.fundamental_checks;
            html += `<div class="card" style="border-color:rgba(251,191,36,0.15)">`;
            html += `<div class="section-title">Fundamental Checks <span style="font-size:11px;font-weight:500;color:var(--text-secondary)">· Screener.in</span></div>`;
            html += Components.CheckRow('ROE > 20%', fc.roe_above_20, fc.roe_value, fc.roe_note);
            html += Components.CheckRow('ROCE > 20%', fc.roce_above_20, fc.roce_value, fc.roce_note);
            html += Components.CheckRow('Sales CAGR (15-20%)', fc.sales_cagr_15_to_20, fc.sales_cagr_value, fc.sales_cagr_note);
            html += `</div>`;
        }

        // Quarterly Results
        if (d.quarterly_results) {
            const qr = d.quarterly_results;
            html += `<div class="card"><div class="section-title">Quarterly Results <span style="font-size:11px;font-weight:500;color:var(--text-secondary)">· Screener.in</span></div><div style="overflow-x:auto"><table style="width:100%;text-align:right"><thead><tr><th style="text-align:left;padding-bottom:8px;color:var(--text-secondary)">Metric</th>`;
            qr.quarters.forEach(q => html += `<th style="padding-bottom:8px;color:var(--text-secondary)">${q}</th>`);
            html += `</tr></thead><tbody>`;
            const addQrRow = (label, dataArr, yoyArr) => {
                if (!dataArr) return;
                html += `<tr><td style="text-align:left;font-weight:600;padding:8px 0;border-bottom:1px solid rgba(15,23,42,0.06)">${label}</td>`;
                dataArr.forEach((v, i) => {
                    const yoy = yoyArr ? yoyArr[i] : null;
                    const yoyHtml = yoy && yoy !== 'N/A' ? `<br><span style="font-size:10px;color:${yoy.startsWith('+') ? 'var(--green)' : 'var(--red)'}">${yoy} YoY</span>` : '';
                    html += `<td style="padding:8px 0;border-bottom:1px solid rgba(15,23,42,0.06)">${v}${yoyHtml}</td>`;
                });
                html += `</tr>`;
            };
            addQrRow('Revenue', qr.revenue, qr.revenue_yoy);
            addQrRow('Net Profit', qr.profit, qr.profit_yoy);
            addQrRow('EPS', qr.eps, qr.eps_yoy);
            html += `</tbody></table></div></div>`;
        }

        // Shareholding
        if (d.holdings) {
            const sh = d.holdings;
            html += `<div class="card"><div class="section-title">Shareholding Pattern <span style="font-size:11px;font-weight:500;color:var(--text-secondary)">· Screener.in</span></div><div style="overflow-x:auto"><table style="width:100%;text-align:right"><thead><tr><th style="text-align:left;padding-bottom:8px;color:var(--text-secondary)">Investor</th>`;
            sh.quarters.forEach(q => html += `<th style="padding-bottom:8px;color:var(--text-secondary)">${q}</th>`);
            html += `</tr></thead><tbody>`;
            const addShRow = (label, dataArr) => {
                if (!dataArr || dataArr[0] === 'N/A') return;
                html += `<tr><td style="text-align:left;font-weight:600;padding:8px 0;border-bottom:1px solid rgba(15,23,42,0.06)">${label}</td>`;
                dataArr.forEach(v => html += `<td style="padding:8px 0;border-bottom:1px solid rgba(15,23,42,0.06)">${v}${v !== 'N/A' ? '%' : ''}</td>`);
                html += `</tr>`;
            };
            addShRow('Promoters', sh.promoter);
            addShRow('FIIs', sh.fii);
            addShRow('DIIs', sh.dii);
            html += `</tbody></table></div></div>`;
        }

        // Chart
        if (d.ohlcv && d.ohlcv.length > 0) {
            html += `
            <div class="card">
                <div class="section-title">6-Month Price Action (Daily)</div>
                <canvas id="overviewCanvas-${d.ticker}" style="width:100%;height:320px;background:#f8fafc;border-radius:6px"></canvas>
                <div style="display:flex;gap:16px;margin-top:10px;font-size:11px;color:var(--text-secondary);flex-wrap:wrap">
                    <span><span style="display:inline-block;width:10px;height:10px;background:var(--green);border-radius:2px;margin-right:4px"></span>Bullish</span>
                    <span><span style="display:inline-block;width:10px;height:10px;background:var(--red);border-radius:2px;margin-right:4px"></span>Bearish</span>
                    <span><span style="display:inline-block;width:20px;height:2px;background:#f59e0b;vertical-align:middle;margin-right:4px"></span>21 EMA</span>
                    <span><span style="display:inline-block;width:20px;height:2px;background:#6366f1;vertical-align:middle;margin-right:4px"></span>200 DMA</span>
                </div>
            </div>`;
            setTimeout(() => app.drawChart(`overviewCanvas-${d.ticker}`, d.ohlcv), 100);
        }

        // News
        if (d.news && d.news.length > 0) {
            html += `<div class="card"><div class="section-title">Recent News</div><div style="display:flex;flex-direction:column;gap:12px">`;
            d.news.slice(0, 5).forEach(n => {
                html += `
                <div style="padding-bottom:12px;border-bottom:1px solid rgba(15,23,42,0.06)">
                    <div style="font-size:14px;font-weight:600;margin-bottom:4px;color:var(--text-primary)">${n.headline}</div>
                    <div style="font-size:11px;color:var(--text-secondary)">
                        <span style="color:var(--text-accent)">${n.source}</span> • ${n.date}
                    </div>
                </div>`;
            });
            html += `</div></div>`;
        }

        // Sources footer
        html += `<div style="font-size:11px;color:var(--text-secondary);text-align:center;margin:8px 0 24px">
            Sources: Price &amp; 52W — NSE / yfinance · Fundamentals &amp; shareholding — Screener.in · RSI / EMA / CAGR / Wyckoff — computed · Multibagger Signal — Screener.in, BSE filings &amp; prices · Description — Gemini · News — Google News
        </div>`;

        container.innerHTML = html;
        if (d.ticker && showMb) this.loadOverviewMultibagger(mbId, d.ticker);
    },

    // Wyckoff card for Stock Overview: score + phase, or why no setup is firing, per timeframe.
    overviewWyckoffHtml(w) {
        const esc = (t) => String(t === null || t === undefined ? '' : t).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
        let h = '<div class="card" style="border-top:3px solid #7c3aed"><div class="section-title">📐 Wyckoff Analysis <span style="font-size:11px;font-weight:500;color:var(--text-secondary)">· same rules as the Wyckoff scanner, daily + weekly candles</span></div>';
        if (!w || !w.ok) {
            return h + '<div style="font-size:13px;color:var(--text-secondary)">' + esc((w && w.message) || 'Wyckoff read unavailable for this stock.') + '</div></div>';
        }
        const fired = !!w.phase;
        const PH = { markup: ['rgba(22,163,74,0.12)', 'var(--green)'], spring: ['rgba(14,165,233,0.12)', '#0369a1'], accumulation: ['rgba(124,58,237,0.10)', '#6d28d9'] };
        const col = fired ? PH[w.phase] : ['rgba(15,23,42,0.05)', 'var(--text-secondary)'];
        const MEANING = {
            markup: 'Price is breaking out of a tight base on strong volume and is still close to the breakout: the start of a markup.',
            spring: 'Price dipped below its base low and quickly reclaimed it: a shakeout of weak holders that often comes just before a markup.',
            accumulation: 'Price is coiling in a tight base on drying-up volume after a decline: big buyers may be quietly absorbing supply.',
        };
        h += '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;padding:12px 14px;border-radius:10px;background:' + col[0] + '">'
           + '<div style="min-width:0;flex:1 1 260px"><div style="font-size:16px;font-weight:800;color:' + col[1] + '">' + esc(w.phase_label) + '</div>'
           + '<div style="font-size:12.5px;color:var(--text-primary);margin-top:4px;line-height:1.6">'
           + (fired ? esc(MEANING[w.phase]) + (w.confluence ? ' <b>Daily and weekly agree (confluence).</b>' : ' Seen on the <b>' + esc(w.timeframes) + '</b> chart.')
                    : 'None of the three Wyckoff phases (Accumulation, Spring, Early Markup) is firing on either timeframe. The reasons are listed below.')
           + '</div>'
           + (w.liquid === false ? '<div style="font-size:12px;color:#a16207;margin-top:6px">⚠ Low liquidity (₹' + esc(w.turnover_cr) + ' Cr/day traded): the Wyckoff scanner skips stocks under ₹1 Cr/day.</div>' : '')
           + '</div><div style="text-align:right;flex-shrink:0"><div style="font-size:10.5px;color:var(--text-secondary);text-transform:uppercase;font-weight:700">Wyckoff score</div>'
           + '<div style="font-size:26px;font-weight:800;color:' + col[1] + '">' + (fired ? Math.round(w.score) : '—') + '<span style="font-size:12px;color:var(--text-secondary);font-weight:600">/100</span></div></div></div>';
        const tfCard = (d) => {
            if (!d) return '';
            const on = !!d.phase;
            const row = (k, v) => '<div style="display:flex;justify-content:space-between;gap:10px;font-size:12.5px;padding:3px 0"><span style="color:var(--text-secondary)">' + k + '</span><b style="color:var(--text-primary);text-align:right">' + v + '</b></div>';
            let t = '<div style="border:1px solid var(--border-color);border-radius:10px;padding:10px 12px;min-width:0">'
                  + '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px"><b style="text-transform:capitalize">' + esc(d.timeframe) + '</b>'
                  + '<span style="font-size:12px;font-weight:700;color:' + (on ? (PH[d.phase] || col)[1] : 'var(--text-secondary)') + '">' + esc(d.phase_label) + (on ? ' · ' + Math.round(d.score) : '') + '</span></div>';
            if (d.base_hi !== undefined) {
                const unit = d.timeframe === 'weekly' ? 'weeks' : 'days';
                t += row('Base (' + esc(d.base_len) + ' ' + unit + ')', '₹' + Number(d.base_lo).toLocaleString('en-IN') + ' – ₹' + Number(d.base_hi).toLocaleString('en-IN'));
                t += row('Base width', esc(d.range_pct) + '%' + (d.range_pct <= 22 ? ' ✓' : ' (wide)'));
                t += row('Volume dry-up in base', d.vol_dryup ? 'Yes ✓' : 'No');
                if (d.vol_vs_avg !== null && d.vol_vs_avg !== undefined) t += row('Last bar volume', esc(d.vol_vs_avg) + '× average');
                if (d.pos_in_base !== null && d.pos_in_base !== undefined)
                    t += row('Price vs base', d.pos_in_base > 1 ? 'Above the base' : d.pos_in_base < 0 ? 'Below the base' : Math.round(d.pos_in_base * 100) + '% up the range');
                if (d.breakout_ext_pct !== undefined) t += row('Past breakout', '+' + esc(d.breakout_ext_pct) + '%');
                if (d.spring_undercut_pct !== undefined) t += row('Spring undercut', esc(d.spring_undercut_pct) + '%');
            }
            if (!on && d.why && d.why.length) t += '<ul style="margin:8px 0 0;padding-left:18px;font-size:12px;color:var(--text-secondary);line-height:1.55">' + d.why.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>';
            return t + '</div>';
        };
        h += '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px;margin-top:12px">' + tfCard((w.tf || {}).daily) + tfCard((w.tf || {}).weekly) + '</div>';
        return h + '</div>';
    },

    // Multibagger Signal card for Stock Overview (same engine + card as the Multibagger page).
    async loadOverviewMultibagger(elId, ticker) {
        const esc = (t) => String(t === null || t === undefined ? '' : t).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
        const head = '<div class="section-title">🚀 Multibagger Signal <span style="font-size:11px;font-weight:500;color:var(--text-secondary)">· 115-point model, same as the Multibagger page</span></div>';
        let open = true;
        const paint = (d) => {
            const el = document.getElementById(elId);
            if (!el) return;
            const K = this._mbKit();
            el.innerHTML = head + K.verdictHtml(d) + '<div style="margin-top:10px">' + K.cardHtml(d, open, 'check') + '</div>'
                + '<div style="font-size:11px;color:var(--text-secondary);margin-top:8px">A pattern-matching aid built from past winners, not a prediction. <a href="#multibagger" style="color:var(--text-accent);font-weight:600;text-decoration:none">Open the Multibagger page ↗</a></div>';
            el.querySelectorAll('.mb-toggle').forEach(b => b.addEventListener('click', () => { open = !open; paint(d); }));
        };
        try {
            const d = await api.multibaggerCheck(ticker);
            const el = document.getElementById(elId);
            if (!el) return;                                       // user moved on
            if (d.error === 'short_history') {
                el.innerHTML = head + '<div style="font-size:13px;color:#a16207">' + esc(d.message || 'Not enough price history for this model.') + '</div>';
                return;
            }
            if (!this._mbKit().isV2(d)) { el.innerHTML = head + '<div style="font-size:13px;color:var(--text-secondary)">Multibagger Signal unavailable for this stock.</div>'; return; }
            paint(d);
        } catch (err) {
            const el = document.getElementById(elId);
            if (el) el.innerHTML = head + '<div style="font-size:13px;color:var(--red)">' + esc(err.message || 'Multibagger check failed') + '</div>';
        }
    },





    async rateStock(ticker, company, sector, price, rating) {
        if (!ticker) return alert("Ticker is required to rate a stock.");
        try {
            await api.rateStock(ticker, company, sector, price, rating);
            
            // Update UI buttons visually
            const msg = document.getElementById(`rating-msg-${ticker}`);
            const btnContainer = msg.parentElement;
            btnContainer.querySelectorAll('.rating-btn').forEach(btn => btn.classList.remove('active'));
            
            if (rating === 'good') btnContainer.querySelector('.r-good').classList.add('active');
            if (rating === 'average') btnContainer.querySelector('.r-avg').classList.add('active');
            if (rating === 'bad') btnContainer.querySelector('.r-bad').classList.add('active');
            
            msg.textContent = 'Saved!';
            setTimeout(() => msg.textContent = '', 2000);
        } catch (e) {
            alert("Failed to save rating: " + e.message);
        }
    },


    renderWatchlist(container) {
        const u = (typeof Auth !== 'undefined' && Auth.user) ? Auth.user() : null;
        const isAdmin = !!(u && u.is_admin);
        const adminBanner = isAdmin ? `
            <div id="admin-legacy-banner" class="card" style="margin-bottom:16px;padding:16px;border:1px solid rgba(251,191,36,0.3);background:rgba(251,191,36,0.06)">
                <div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap">
                    <span style="font-size:22px">👑</span>
                    <div style="flex:1;min-width:220px">
                        <div style="font-weight:800;color:var(--yellow);font-size:14px">Admin: Legacy Watchlist</div>
                        <div id="admin-legacy-status" style="font-size:12px;color:var(--text-secondary);margin-top:2px">
                            The pre-auth shared watchlist (from before sign-in was added) is preserved on the server. You can peek at it, then import it into your account if you want it as your starting list.
                        </div>
                    </div>
                    <button id="btn-peek-legacy" class="btn" style="padding:8px 14px;font-size:12px;background:var(--bg-card);border:1px solid var(--border-color);color:var(--text-primary)">👀 Peek</button>
                    <button id="btn-import-legacy" class="btn" style="padding:8px 14px;font-size:12px;background:var(--yellow);color:#1a1a1a;font-weight:700">⬇ Import to my list</button>
                </div>
                <div id="admin-legacy-preview" style="margin-top:12px;display:none"></div>
            </div>` : '';
        container.innerHTML = `
            <div style="margin-bottom:24px;display:flex;justify-content:space-between;align-items:center;">
                <div>
                    <h2 style="font-size:22px;font-weight:800;color:var(--text-primary);margin-bottom:4px">⭐ My Watchlist</h2>
                    <p style="font-size:13px;color:var(--text-secondary)">Stocks you have researched and rated${u ? ' — signed in as <b>' + (u.email || '') + '</b>' : ''}.</p>
                </div>
            </div>
            ${adminBanner}
            <div id="watchlist-content">
                <div style="text-align:center;padding:40px"><div class="spinner"></div></div>
            </div>
        `;

        if (isAdmin) {
            const setStatus = (html, color) => {
                const el = document.getElementById('admin-legacy-status');
                if (el) { el.innerHTML = html; if (color) el.style.color = color; }
            };
            document.getElementById('btn-peek-legacy').addEventListener('click', async () => {
                const box = document.getElementById('admin-legacy-preview');
                box.style.display = 'block';
                box.innerHTML = '<div style="color:var(--text-secondary);font-size:12px">Loading…</div>';
                try {
                    const data = await api.fetchLegacyWatchlist();
                    if (!data.count) {
                        box.innerHTML = '<div style="font-size:12px;color:var(--text-secondary);padding:6px 0">The legacy shared watchlist is empty (or never existed on this database).</div>';
                        return;
                    }
                    let h = '<div style="font-size:12px;color:var(--text-secondary);margin-bottom:6px">Found <b style="color:var(--text-primary)">' + data.count + '</b> stock(s):</div>';
                    h += '<div style="max-height:220px;overflow:auto;border:1px solid var(--border-color);border-radius:8px"><table style="width:100%;font-size:12px;border-collapse:collapse">';
                    h += '<thead><tr style="background:rgba(15,23,42,0.03)"><th style="text-align:left;padding:8px 12px;color:var(--text-secondary)">Ticker</th><th style="text-align:left;padding:8px 12px;color:var(--text-secondary)">Company</th><th style="text-align:right;padding:8px 12px;color:var(--text-secondary)">Rating</th></tr></thead><tbody>';
                    data.rows.forEach(r => {
                        h += '<tr style="border-top:1px solid rgba(15,23,42,0.06)"><td style="padding:6px 12px;font-weight:700">' + (r.ticker || '') + '</td><td style="padding:6px 12px;color:var(--text-secondary)">' + (r.company_name || '') + '</td><td style="padding:6px 12px;text-align:right">' + (r.rating || '') + '</td></tr>';
                    });
                    h += '</tbody></table></div>';
                    box.innerHTML = h;
                } catch (err) {
                    box.innerHTML = '<div style="color:var(--red);font-size:12px">Failed: ' + err.message + '</div>';
                }
            });
            document.getElementById('btn-import-legacy').addEventListener('click', async (ev) => {
                if (!confirm('Import the legacy shared watchlist into your account? Safe to run multiple times — duplicates are ignored.')) return;
                ev.currentTarget.disabled = true;
                setStatus('Importing…', 'var(--text-accent)');
                try {
                    const r = await api.importLegacyWatchlist();
                    setStatus('✅ ' + r.message, 'var(--green)');
                    this.loadWatchlistData();
                } catch (err) {
                    setStatus('❌ ' + err.message, 'var(--red)');
                } finally {
                    ev.currentTarget.disabled = false;
                }
            });
        }

        this.loadWatchlistData();
    },

    async loadWatchlistData() {
        try {
            const data = await api.fetchWatchlist();
            const content = document.getElementById('watchlist-content');
            if (!content) return;

            if (data.length === 0) {
                content.innerHTML = `
                    <div class="card" style="text-align:center;padding:40px;color:var(--text-secondary)">
                        No stocks rated yet. Head over to <a href="#stock" style="color:var(--text-accent)">Stock Research</a> to analyze and rate companies!
                    </div>
                `;
                return;
            }

            const getRatingBadge = (r) => {
                if (r === 'good') return '<span class="badge badge-green">✅ Good</span>';
                if (r === 'average') return '<span class="badge" style="background:rgba(251,191,36,0.12);color:var(--yellow);border:1px solid rgba(251,191,36,0.3)">⭐ Average</span>';
                if (r === 'bad') return '<span class="badge" style="background:rgba(248,113,113,0.12);color:var(--red);border:1px solid rgba(248,113,113,0.3)">❌ Bad</span>';
                return r;
            }

            const rows = data.map((s, i) => {
                let livePriceHtml = '';
                if (s.live_price !== "N/A" && s.price !== "N/A") {
                    const savedP = parseFloat(s.price.replace(/,/g, ''));
                    const liveP = parseFloat(s.live_price);
                    if (!isNaN(savedP) && !isNaN(liveP) && savedP > 0) {
                        const pct = ((liveP - savedP) / savedP) * 100;
                        const col = pct >= 0 ? 'var(--green)' : 'var(--red)';
                        const sign = pct >= 0 ? '+' : '';
                        livePriceHtml = `<div style="font-size:11px;color:${col};font-weight:600;margin-top:4px">${sign}${pct.toFixed(2)}%</div>`;
                    }
                }
                
                return `
                    <tr>
                        <td>${i+1}</td>
                        <td><b>${s.company_name}</b><br><span style="font-size:11px;color:var(--text-secondary)">${s.ticker}</span>${app.stockLinks(s.ticker)}</td>
                        <td>${s.sector}</td>
                        <td>
                            <div style="font-size:11px;color:var(--text-secondary)">Saved: Rs.${s.price}</div>
                            <div style="font-weight:600;margin-top:2px">Live: Rs.${s.live_price}</div>
                            ${livePriceHtml}
                        </td>
                        <td>${getRatingBadge(s.rating)}</td>
                        <td><button onclick="app.removeWatchlist('${s.ticker}')" style="background:rgba(248,113,113,0.2);color:var(--red);border:none;padding:5px 10px;border-radius:5px;cursor:pointer;">Remove</button></td>
                    </tr>
                `;
            });

            content.innerHTML = `
                <div class="card" style="padding:0;overflow:hidden">
                    <table>
                        <thead>
                            <tr><th>#</th><th>Stock</th><th>Sector</th><th>Price</th><th>Rating</th><th>Action</th></tr>
                        </thead>
                        <tbody>${rows.join('')}</tbody>
                    </table>
                </div>
            `;

        } catch (e) {
            document.getElementById('watchlist-content').innerHTML = `<div class="error">Failed to load watchlist: ${e.message}</div>`;
        }
    },

    async removeWatchlist(ticker) {
        if (!confirm('Remove this stock?')) return;
        try {
            await api.removeFromWatchlist(ticker);
            this.loadWatchlistData();
        } catch (e) {
            alert(e.message);
        }
    },


    // Nifty Analysis Rendering
    renderFiiData(fii) {
        const esc = (s) => String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
        const prettyKey = (k) => String(k).replace(/_/g,' ').replace(/([a-z])([A-Z])/g,'$1 $2').replace(/\b\w/g, c=>c.toUpperCase());
        const fmtVal = (v) => {
            if (typeof v === 'number') return v.toLocaleString('en-IN');
            if (typeof v === 'string' && v.trim()!=='' && !isNaN(Number(v.replace(/,/g,'')))) return Number(v.replace(/,/g,'')).toLocaleString('en-IN');
            return esc(v);
        };
        const kvTable = (obj) => {
            let h = '<table style="width:100%;font-size:13px;border-collapse:collapse">';
            Object.entries(obj).forEach(([k,v]) => {
                const valHtml = (v && typeof v === 'object')
                    ? render(v)
                    : '<span style="font-weight:700;color:var(--text-primary)">'+fmtVal(v)+'</span>';
                h += '<tr><td style="padding:8px 12px;border-bottom:1px solid rgba(15,23,42,0.06);color:var(--text-secondary);vertical-align:top;white-space:nowrap">'+esc(prettyKey(k))+'</td>'
                   + '<td style="padding:8px 12px;border-bottom:1px solid rgba(15,23,42,0.06);text-align:right;vertical-align:top">'+valHtml+'</td></tr>';
            });
            return h + '</table>';
        };
        const render = (val) => {
            if (Array.isArray(val)) {
                if (!val.length) return '<span style="color:var(--text-secondary)">—</span>';
                return val.map(item => (item && typeof item === 'object')
                    ? '<div style="margin-bottom:10px;padding:8px;background:#f8fafc;border-radius:8px">'+kvTable(item)+'</div>'
                    : '<div>'+fmtVal(item)+'</div>').join('');
            }
            if (val && typeof val === 'object') return kvTable(val);
            return '<span style="font-weight:700">'+fmtVal(val)+'</span>';
        };
        try {
            return '<div style="overflow-x:auto">'+render(fii)+'</div>';
        } catch(e) {
            return '<div style="font-size:12px;color:var(--text-secondary)">FII data unavailable in a readable format.</div>';
        }
    },

    renderNifty(container) {
        container.innerHTML = `
            <div style="margin-bottom:24px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
                <div>
                    <h2 style="font-size:22px;font-weight:800;color:var(--text-primary);margin-bottom:4px">📈 Nifty Analysis</h2>
                    <p style="font-size:13px;color:var(--text-secondary)">PCR, FII Data, and Technical Charts</p>
                </div>
                <button class="btn" id="btn-nifty" style="padding:8px 16px;font-size:12px">🔄 Refresh</button>
            </div>
            <div id="oiw-box" style="margin-bottom:16px"></div>
            <div id="oims-box" style="margin-bottom:16px"></div>
            <div id="nifty-content">
                 <div class="card" style="text-align:center;padding:40px">
                    <div class="big-spinner"></div>
                    <div style="color:var(--text-accent);font-weight:600">Fetching live NSE data...</div>
                    <div style="color:var(--text-secondary);font-size:12px;margin-top:8px">Downloading PCR, FII Data & Chart...</div>
                 </div>
            </div>
            <div id="sd2-box" style="margin-top:16px"></div>
            <div id="oichain-box" style="margin-top:16px"></div>
            <div id="sd2m-box" style="margin-top:16px"></div>
        `;

        const load = async () => {
            const res = document.getElementById('nifty-content');
            try {
                const data = await api.fetchNifty();
                let html = '';
                
                // DMA + computed metrics
                if (data.chart) {
                    const c = data.chart;
                    const dmaCol = c.above_200dma ? 'var(--green)' : 'var(--red)';
                    html += '<div class="card" style="border-color:rgba(99,102,241,0.3)"><div class="stat-grid">';
                    html += Components.StatCard('Nifty 50', c.current_price);
                    if (c.day_change !== undefined) {
                        const dc = c.day_change_pct;
                        const dcCol = dc > 0 ? 'var(--green)' : dc < 0 ? 'var(--red)' : 'var(--text-secondary)';
                        const sign = dc > 0 ? '+' : '';
                        html += Components.StatCard("Day's Change", `${sign}${c.day_change} (${sign}${dc}%)`, dcCol);
                    }
                    html += Components.StatCard('21 EMA', c.current_ema21, '#f59e0b');
                    html += Components.StatCard('200 DMA', c.current_200dma || 'N/A', '#818cf8');
                    if (c.pct_from_200dma !== undefined) {
                        const pCol = c.pct_from_200dma >= 0 ? 'var(--green)' : 'var(--red)';
                        const ps = c.pct_from_200dma > 0 ? '+' : '';
                        html += Components.StatCard('vs 200 DMA', `${ps}${c.pct_from_200dma}%`, pCol);
                    }
                    if (c.rsi !== undefined) {
                        const rCol = c.rsi >= 70 ? 'var(--red)' : c.rsi <= 30 ? 'var(--green)' : 'var(--yellow)';
                        const rLbl = c.rsi >= 70 ? 'Overbought' : c.rsi <= 30 ? 'Oversold' : 'Neutral';
                        html += Components.StatCard('RSI (14)', `${c.rsi} · ${rLbl}`, rCol);
                    }
                    html += Components.StatCard('DMA Signal', c.above_200dma ? 'Above (Bullish)' : 'Below (Bearish)', dmaCol);
                    html += '</div></div>';

                    // (Gyaan levels removed for now — kept in git history, v101)
                }

                // Chart Canvas
                if (data.chart && data.chart.ohlcv) {
                    html += `
                    <div class="card">
                        <div class="section-title">Nifty 50 - Daily (Last 1 Year)</div>
                        <canvas id="niftyCanvas" style="width:100%;height:320px;background:#f8fafc;border-radius:6px"></canvas>
                        <div style="display:flex;gap:16px;margin-top:10px;font-size:11px;color:var(--text-secondary)">
                            <span><span style="display:inline-block;width:10px;height:10px;background:var(--green);border-radius:2px;margin-right:4px"></span>Bullish</span>
                            <span><span style="display:inline-block;width:10px;height:10px;background:var(--red);border-radius:2px;margin-right:4px"></span>Bearish</span>
                            <span><span style="display:inline-block;width:24px;height:2px;background:#f59e0b;vertical-align:middle;margin-right:4px"></span>21 EMA</span>
                            <span><span style="display:inline-block;width:24px;height:2px;background:#6366f1;vertical-align:middle;margin-right:4px;border-top:2px dashed #818cf8"></span>200 DMA</span>
                        </div>
                    </div>`;
                }

                // PCR
                const mkPcr = (title, d, meta, note) => {
                    if(!d) return `<div class="card"><div class="section-title">${title}</div><div style="font-size:12px;color:var(--text-secondary)">Option open-interest data isn't available yet. NSE publishes it each trading evening (~6 pm). Try Refresh later.</div></div>`;
                    const col = d.pcr > 1.2 ? 'var(--green)' : d.pcr < 0.8 ? 'var(--red)' : 'var(--yellow)';
                    const fmtN = (v) => (v != null ? Number(v).toLocaleString('en-IN') : '—');
                    const sgn = (v) => (v > 0 ? '+' : '') + Number(v).toLocaleString('en-IN');
                    const eod = meta && meta.source === 'nse_eod';
                    let asOf = '';
                    if (eod && meta.as_of) { try { asOf = new Date(meta.as_of + 'T00:00:00').toLocaleDateString('en-IN', {day: 'numeric', month: 'short'}); } catch(e) { asOf = meta.as_of; } }
                    return `<div class="card">
                        <div class="section-title">${title}</div>
                        <div style="font-size:11px;color:var(--text-secondary);margin-bottom:4px">Expiry: ${d.expiry}${eod ? ' · <span title="From NSE\'s official end-of-day F&amp;O file">NSE close of ' + asOf + '</span>' : ' · live'}</div>
                        <div style="font-size:32px;font-weight:800;color:${col}">${d.pcr}</div>
                        <div style="margin:8px 0">${Components.CheckRow('Signal', d.pcr > 1.2, d.signal, '')}</div>
                        <div style="display:flex;justify-content:space-between;font-size:12px;margin-top:12px;padding-top:12px;border-top:1px solid rgba(15,23,42,0.06)">
                            <span style="color:var(--green)">PE OI: ${fmtN(d.pe_oi)}</span>
                            <span style="color:var(--red)">CE OI: ${fmtN(d.ce_oi)}</span>
                        </div>
                        ${d.pe_oi_chg != null ? `<div style="display:flex;justify-content:space-between;font-size:11.5px;margin-top:4px;color:var(--text-secondary)"><span>Puts added that day: ${sgn(d.pe_oi_chg)}</span><span>Calls added: ${sgn(d.ce_oi_chg)}</span></div>` : ''}
                        ${note ? `<div style="font-size:11px;color:var(--text-secondary);margin-top:8px;line-height:1.5">${note}</div>` : ''}
                    </div>`;
                };

                const np = data.nifty_pcr, bp = data.banknifty_pcr;
                html += '<div class="two-col" style="margin-bottom:16px">';
                html += mkPcr('Nifty Weekly PCR', np?.weekly, np, np?.same_contract ? 'This week\'s expiry is also the monthly expiry.' : '');
                html += mkPcr('Nifty Monthly PCR', np?.monthly, np);
                html += '</div>';

                html += '<div class="two-col" style="margin-bottom:16px">';
                html += mkPcr('BankNifty Weekly PCR', bp?.weekly, bp, bp?.same_contract ? 'NSE stopped weekly Bank Nifty options in Nov 2024, so this is the nearest (monthly) expiry.' : '');
                html += mkPcr('BankNifty Monthly PCR', bp?.monthly, bp);
                html += '</div>';
                if ((np && np.source === 'nse_eod') || (bp && bp.source === 'nse_eod'))
                    html += '<div style="font-size:11.5px;color:var(--text-secondary);margin:-6px 0 16px;line-height:1.6">PCR = total put open interest ÷ total call open interest for that expiry, from NSE\'s official end-of-day F&amp;O file (updated each trading evening, ~6 pm). Live option-chain feeds block cloud servers, so during market hours this shows the previous close. Above 1.2 is usually read as bullish (put writers confident), below 0.8 as bearish.</div>';

                // VIX Support & Resistance
                if (data.vix_levels) {
                    const vl = data.vix_levels;
                    html += '<div class="card"><div class="section-title">VIX-Based Expected Range</div>';
                    html += '<div style="overflow-x:auto"><table style="width:100%;text-align:right;font-size:13px"><thead><tr>';
                    html += '<th style="text-align:left;padding-bottom:8px;color:var(--text-secondary)">Level</th>';
                    html += `<th style="padding-bottom:8px;color:var(--text-secondary)">Current (VIX: ${vl.current.vix})</th>`;
                    html += `<th style="padding-bottom:8px;color:var(--text-secondary)">Prev Close (VIX: ${vl.close.vix})</th>`;
                    html += '</tr></thead><tbody>';
                    
                    const addVixRow = (label, curVal, clsVal, col) => {
                        html += `<tr><td style="text-align:left;font-weight:600;padding:8px 0;border-bottom:1px solid rgba(15,23,42,0.06);color:${col}">${label}</td>`;
                        html += `<td style="padding:8px 0;border-bottom:1px solid rgba(15,23,42,0.06)">${curVal}</td>`;
                        html += `<td style="padding:8px 0;border-bottom:1px solid rgba(15,23,42,0.06);color:var(--text-secondary)">${clsVal}</td></tr>`;
                    };
                    addVixRow('Resistance 2', vl.current.r2, vl.close.r2, 'var(--red)');
                    addVixRow('Resistance 1', vl.current.r1, vl.close.r1, 'var(--red)');
                    addVixRow('Support 1', vl.current.s1, vl.close.s1, 'var(--green)');
                    addVixRow('Support 2', vl.current.s2, vl.close.s2, 'var(--green)');
                    html += '</tbody></table></div></div>';
                }
                
                // FII Data Summary (readable, not raw JSON)
                if (data.fii) {
                    html += '<div class="card"><div class="section-title">FII Derivative Activity</div>';
                    html += this.renderFiiData(data.fii);
                    html += '</div>';
                }

                // ── Gann Square of 9 — angle levels (45°–360°) at the bottom ──
                // Anchored to TODAY'S OPENING PRICE: fixed at 9:15 AM and unchanged all session.
                // Before the open there is no open yet, so a preview is built from the last close
                // (marked provisional). After 3:30 PM a preview for the next session (from today's
                // close) can be viewed too. level = (√anchor ± angle/360)²; 90/180/270/360 are
                // the stronger cardinal angles.
                if (data.chart && data.chart.ohlcv && data.chart.ohlcv.length >= 2) {
                    const esc = (x) => String(x == null ? '' : x).replace(/[&<>"]/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch]));
                    const bars = data.chart.ohlcv;
                    const last = bars[bars.length - 1], prev = bars[bars.length - 2];
                    let todayIST = '', hmIST = '';
                    try {
                        todayIST = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
                        hmIST = new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false });
                    } catch (e) {}
                    const fmtD = (iso) => { const p = String(iso || '').split('-').map(Number); return p.length === 3 ? new Date(p[0], p[1]-1, p[2]).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }) : iso; };
                    const sess = data.chart.session || null;           // today's open from the server (Angel / Yahoo)
                    const liveToday = !!(sess && sess.open);
                    const closedToday = liveToday && hmIST >= '15:30';
                    const lastClose = (liveToday && last.date === todayIST) ? last.close : (liveToday ? (sess.ltp || last.close) : last.close);
                    const lastCloseDate = liveToday ? todayIST : last.date;
                    // Views: 'today' = this session (anchor = today's open); 'next' = preview for the
                    // next session from the latest close, until that session's open is known.
                    const views = {};
                    if (liveToday) {
                        views.today = { anchor: sess.open, anchorDate: todayIST, anchorLabel: 'Today’s open', label: 'Today’s session',
                                        hi: sess.high || last.high, lo: sess.low || last.low, now: sess.ltp || data.chart.current_price, live: true };
                        if (closedToday) views.next = { anchor: lastClose, anchorDate: lastCloseDate, anchorLabel: 'Close (preview)', label: 'Next session (preview)', now: lastClose, live: false, provisional: true };
                    } else {
                        views.next = { anchor: last.close, anchorDate: last.date, anchorLabel: 'Last close (preview)', label: 'Before today’s open (preview)', now: last.close, live: false, provisional: true };
                    }
                    const order = ['today', 'next'].filter(k => views[k]);
                    let gView = null;
                    try { gView = localStorage.getItem('mw_gann_view'); } catch (e) {}
                    if (!views[gView]) gView = order[0];

                    const ladderHtml = (v) => {
                        const root = Math.sqrt(v.anchor);
                        const angles = [45, 90, 135, 180, 225, 270, 315, 360];
                        const rows = [];
                        angles.forEach(a => {
                            rows.push({ side: 'R', angle: a, px: Math.round(Math.pow(root + a / 360, 2)), cardinal: a % 90 === 0 });
                            rows.push({ side: 'S', angle: a, px: Math.round(Math.pow(root - a / 360, 2)), cardinal: a % 90 === 0 });
                        });
                        rows.push({ side: 'A', px: v.anchor });
                        rows.sort((x, y) => y.px - x.px);
                        const now = Number(v.now);
                        // where price sits now: nearest resistance above / support below
                        // nearest level above / below price (a crossed resistance becomes support, and vice versa)
                        const r1 = rows.filter(r => r.side !== 'A' && r.px > now).sort((x, y) => x.px - y.px)[0];
                        const s1 = rows.filter(r => r.side !== 'A' && r.px <= now).sort((x, y) => y.px - x.px)[0];
                        const nm = (r) => r.side + ' ' + r.angle + '°';
                        let h = '';
                        if (v.live && now) {
                            const chg = now - v.anchor, col = chg >= 0 ? 'var(--green)' : 'var(--red)', sg = chg >= 0 ? '+' : '';
                            h += '<div style="display:flex;gap:18px;flex-wrap:wrap;margin-bottom:12px;font-size:12.5px">'
                               + '<span style="color:var(--text-secondary)">Today’s open: <b style="color:var(--text-primary)">'+Number(v.anchor).toLocaleString('en-IN')+'</b></span>'
                               + '<span style="color:var(--text-secondary)">Now: <b style="color:var(--text-primary)">'+now.toLocaleString('en-IN')+'</b> <span style="color:'+col+';font-weight:700">('+sg+Math.round(chg)+')</span></span>'
                               + (r1 && s1 ? '<span style="color:var(--text-secondary)">Between <b style="color:var(--green)">'+s1.px.toLocaleString('en-IN')+'</b> ('+nm(s1)+') and <b style="color:var(--red)">'+r1.px.toLocaleString('en-IN')+'</b> ('+nm(r1)+')</span>' : '')
                               + '</div>';
                        }
                        h += '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:13px"><thead><tr style="text-align:left">'
                           + '<th style="padding:8px 12px;color:var(--text-secondary)">Level</th>'
                           + '<th style="padding:8px 12px;text-align:right;color:var(--text-secondary)">Price</th>'
                           + '<th style="padding:8px 12px;text-align:right;color:var(--text-secondary)">'+(v.live ? 'From now' : 'From close')+'</th></tr></thead><tbody>';
                        let nowShown = !(v.live && now);
                        rows.forEach(r => {
                            if (!nowShown && now >= r.px) {
                                nowShown = true;
                                h += '<tr style="background:rgba(79,70,229,0.08)"><td colspan="3" style="padding:7px 12px;font-weight:800;color:var(--text-accent)">▶ Nifty now '+now.toLocaleString('en-IN')+'</td></tr>';
                            }
                            if (r.side === 'A') {
                                h += '<tr style="border-top:1px solid rgba(15,23,42,0.06);background:rgba(14,165,233,0.10)"><td style="padding:10px 12px;font-weight:800;color:#0284c7">● '+esc(v.anchorLabel)+' · '+esc(fmtD(v.anchorDate))+' (base)</td>'
                                   + '<td style="padding:10px 12px;text-align:right;font-weight:800;color:#0284c7">'+Number(r.px).toLocaleString('en-IN')+'</td>'
                                   + '<td style="padding:10px 12px;text-align:right;color:var(--text-secondary)">'+(v.live && now ? (r.px - now >= 0 ? '+' : '')+Math.round(r.px - now) : '0')+'</td></tr>';
                                return;
                            }
                            const isR = r.side === 'R';
                            const hit = v.live && (isR ? v.hi >= r.px : v.lo <= r.px);
                            const ref = v.live && now ? now : v.anchor;
                            const d = Math.round(r.px - ref);
                            const wt = r.cardinal ? '800' : '600';
                            const bg = r.cardinal ? 'background:rgba(14,165,233,0.05);' : '';
                            h += '<tr style="border-top:1px solid rgba(15,23,42,0.06);'+bg+'">'
                               + '<td style="padding:9px 12px;font-weight:'+wt+';color:'+(isR ? 'var(--red)' : 'var(--green)')+'">'+(isR ? 'R' : 'S')+' '+r.angle+'°'+(r.cardinal ? ' <span title="cardinal / stronger level" style="font-size:10px">★</span>' : '')+'</td>'
                               + '<td style="padding:9px 12px;text-align:right;font-weight:'+wt+';color:var(--text-primary);white-space:nowrap">'+r.px.toLocaleString('en-IN')+(hit ? ' <span title="touched today (day high/low)" style="font-size:10px;color:var(--text-accent)">✓</span>' : '')+'</td>'
                               + '<td style="padding:9px 12px;text-align:right;color:'+(d >= 0 ? 'var(--red)' : 'var(--green)')+'">'+(d >= 0 ? '+' : '')+d+'</td></tr>';
                        });
                        if (!nowShown) h += '<tr style="background:rgba(79,70,229,0.08)"><td colspan="3" style="padding:7px 12px;font-weight:800;color:var(--text-accent)">▶ Nifty now '+now.toLocaleString('en-IN')+' (below S 360°)</td></tr>';
                        h += '</tbody></table></div>';
                        return h;
                    };

                    html += '<div class="card" style="border-top:3px solid #0ea5e9;margin-top:4px" id="gann-card">';
                    html += '<div class="section-title" style="color:#0ea5e9">📐 Gann Square of 9 — Angle Levels</div>';
                    html += '<div style="font-size:12px;color:var(--text-secondary);margin:-6px 0 10px">Square-of-9 angle levels, <code>level = (√base ± angle/360)²</code>, built from <b>today’s opening price</b> (fixed at 9:15 AM) and they <b>stay fixed all day</b>. Before the open, a preview from the last close is shown. The <b>90°, 180°, 270°, 360°</b> (cardinal ★) angles are the stronger levels; a ✓ means the level was touched today (day high/low).</div>';
                    if (order.length > 1) {
                        html += '<div id="gann-tabs" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px">' + order.map(k =>
                            '<button class="rs-pill'+(k === gView ? ' active' : '')+'" data-g="'+k+'">'+esc(views[k].label)+' · base '+Number(views[k].anchor).toLocaleString('en-IN')+'</button>').join('') + '</div>';
                    } else if (gView === 'next') {
                        html += '<div style="font-size:12px;font-weight:700;color:#a16207;background:rgba(217,119,6,0.08);border-radius:8px;padding:8px 10px;margin-bottom:10px">⏳ The market hasn’t opened yet today. This is a preview from the last close ('+esc(fmtD(views.next.anchorDate))+'); the levels are rebuilt from today’s open after 9:15 AM.</div>';
                    }
                    html += '<div id="gann-body">'+ladderHtml(views[gView])+'</div>';
                    html += '<div style="font-size:10.5px;color:var(--text-secondary);margin-top:10px;font-style:italic">How traders use it: a sustained move (e.g. a 15-min close) above a resistance often extends to the next one; failure at a cardinal level is a common reversal spot. Best combined with price action, VWAP, OI &amp; volume. Mathematical reference levels — not investment advice.</div>';
                    html += '</div>';
                    // tab switching (bound after render)
                    setTimeout(() => {
                        const tabs = document.getElementById('gann-tabs');
                        if (!tabs) return;
                        tabs.querySelectorAll('button[data-g]').forEach(btn => btn.addEventListener('click', () => {
                            const k = btn.getAttribute('data-g');
                            try { localStorage.setItem('mw_gann_view', k); } catch (e) {}
                            tabs.querySelectorAll('button').forEach(x => x.classList.toggle('active', x === btn));
                            const body = document.getElementById('gann-body');
                            if (body) body.innerHTML = ladderHtml(views[k]);
                        }));
                    }, 0);
                }

                res.innerHTML = html;

                // Bind Chart drawing code (was calling a non-existent drawNiftyChart,
                // and without the canvas id — so the chart never rendered).
                if (data.chart && data.chart.ohlcv) {
                    setTimeout(() => app.drawChart('niftyCanvas', data.chart.ohlcv), 50);
                }

            } catch (err) {
                res.innerHTML = `<div class="error">❌ ${err.message}</div>`;
            }
        };

        const btn = document.getElementById('btn-nifty');
        btn.addEventListener('click', () => {
            document.getElementById('nifty-content').innerHTML = `<div class="card" style="text-align:center;padding:40px"><div class="big-spinner"></div></div>`;
            load();
            this.renderOiWriters();
            this.renderOiStrikes();
            this.renderSd2();
            this.renderSd2m();
        });
        load();
        this.renderOiWriters();
        this.renderOiStrikes();                     // its own section: loads independently of the rest of the page
        this.renderSd2();
        this.renderOiChain();
        this.renderSd2m();
    },

    // Sections of a public page that need an account: show what's there and a sign-in button instead.
    _memberOnly(boxId, title, what) {
        if (this._isSignedIn()) return false;
        const box = document.getElementById(boxId); if (!box) return true;
        box.innerHTML = '<div class="card member-only"><div style="font-weight:800;font-size:15px">' + title + '</div>'
            + '<div style="font-size:13px;color:var(--text-secondary);margin:6px 0 12px;line-height:1.55">' + what + '</div>'
            + '<button class="btn" onclick="Auth.promptSignIn && Auth.promptSignIn()">Sign in free with Google to see it</button></div>';
        return true;
    },

    // Modified SD2 (with adjustments) — very bottom of the Nifty page, its own file
    renderSd2m() {
        if (this._memberOnly('sd2m-box', '🧪 Modified SD2 — strangle that adjusts with the market', 'The SD2 trade with 100-point shifts when Nifty moves, its live record and a 1-year track record.')) return;
        const seq = this._navSeq;
        this.need('sd2m.js').then(() => { const b = document.getElementById('sd2m-box'); if (b && this._navSeq === seq) SD2M.render(b); }).catch(() => {});
    },

    // ── Open interest by strike (same chart as the Options Strategy Radar), bottom of the Nifty page ──
    renderOiChain() {
        if (this._memberOnly('oichain-box', '📊 Open interest by strike', 'Call and put open interest at every strike, with today’s change — where the writers are sitting.')) return;
        const box = document.getElementById('oichain-box'); if (!box) return;
        const seq = this._navSeq;
        const st = this._oic = this._oic || { expiry: null };
        box.innerHTML = '<div class="card" style="padding:22px;text-align:center;color:var(--text-secondary)"><span class="spinner"></span> Loading open interest by strike…</div>';
        const load = async () => {
            if (!document.getElementById('oichain-box') || this._navSeq !== seq) return clearInterval(this._oicTimer);
            let d;
            try {
                const r = await fetch(API_BASE_URL + '/nifty/oi-chain' + (st.expiry ? '?expiry=' + st.expiry : ''), { cache: 'no-store', headers: api._authH() });
                d = await r.json();
            } catch (e) { d = { error: e.message }; }
            if (!document.getElementById('oichain-box')) return;
            if (d.error && st.last) return;                         // a failed refresh keeps the last chart
            draw(d);
        };
        const draw = (d) => {
            const el = document.getElementById('oichain-box'); if (!el) return;
            if (d.error || !d.chain) { el.innerHTML = '<div class="card" style="padding:16px;color:var(--text-secondary);font-size:13px">📊 Open interest by strike: ' + (d.error || 'not available right now') + '</div>'; return; }
            const W = st.w = st.w || Object.create(Radar);          // its own copy of the Radar chart code, so the Radar page's state is untouched
            W.data = d;
            const exps = (d.expiries || []).slice(0, 4);
            const ex = '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:0 0 8px">' + exps.map(x => '<button class="oic-exp" data-x="' + x + '" style="padding:4px 10px;border-radius:14px;font-size:12px;cursor:pointer;border:1px solid ' + (x === d.expiry ? 'var(--text-accent);color:var(--text-accent);font-weight:800' : 'var(--border-color);color:var(--text-secondary)') + ';background:var(--bg-card)">' + W.dS(x) + '</button>').join('')
                + '<span style="font-size:11.5px;color:var(--text-secondary);margin-left:6px">Nifty ' + W.n(d.spot) + ' · PCR ' + (d.pcr === null ? '—' : d.pcr) + ' · support ' + W.n(d.support, 0) + ' · resistance ' + W.n(d.resistance, 0) + ' · updated ' + (d.updated || '').split(', ').pop() + ' · refreshes every minute</span></div>';
            el.innerHTML = W.chainHtml(d).replace('<div id="rd-oic"', ex + '<div id="rd-oic"');
            el.querySelectorAll('.rd-oir').forEach(b => b.addEventListener('click', () => { W.oiRange = +b.dataset.k; draw(st.last); }));
            el.querySelectorAll('.rd-oiv').forEach(b => b.addEventListener('click', () => { W.oiView = b.dataset.k; draw(st.last); }));
            el.querySelectorAll('.oic-exp').forEach(b => b.addEventListener('click', () => { st.expiry = b.dataset.x; st.last = null; load(); }));
            st.last = d;
            W.drawOi();
        };
        this.need('radar.js').then(() => {
            if (this._navSeq !== seq) return;
            load();
            clearInterval(this._oicTimer);
            this._oicTimer = setInterval(() => {
                const t = new Date(Date.now() + (330 + new Date().getTimezoneOffset()) * 60000), hm = t.getHours() * 60 + t.getMinutes();
                if (!document.hidden && hm >= 9 * 60 + 15 && hm <= 15 * 60 + 35) load();
            }, 60000);
        }).catch(() => { box.innerHTML = ''; });
    },

    // ── SD2: intraday short strangle at twice the opening straddle (bottom of the Nifty page) ──
    renderSd2() {
        if (this._memberOnly('sd2-box', '🎯 SD2 Intraday Strangle — Nifty', 'Our rule-based intraday option-selling trade: today’s strikes, running P&amp;L, the real record and a 1-year backtest.')) return;
        const box = document.getElementById('sd2-box'); if (!box) return;
        const st = this._sd2 = this._sd2 || { data: null, showDays: false };
        const n0 = v => v === null || v === undefined ? '—' : Number(v).toLocaleString('en-IN', { maximumFractionDigits: 0 });
        const n2 = v => v === null || v === undefined ? '—' : Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const rs = v => v === null || v === undefined ? '—' : (v < 0 ? '−' : '') + '₹' + Math.abs(Math.round(v)).toLocaleString('en-IN');
        const pc = v => v > 0 ? 'var(--green)' : v < 0 ? 'var(--red)' : 'var(--text-secondary)';
        const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
        const dS = iso => { if (!iso) return ''; const p = iso.split('-'); return (+p[2]) + ' ' + MON[+p[1] - 1] + (p[0] ? ' ' + p[0].slice(2) : ''); };
        const mS = ym => { const p = ym.split('-'); return MON[+p[1] - 1] + ' ' + p[0].slice(2); };
        const th = 'padding:8px 10px;text-align:left;font-size:11.5px;color:var(--text-secondary);font-weight:700;border-bottom:1px solid var(--border-color);white-space:nowrap';
        const td = 'padding:8px 10px;font-size:13px;border-bottom:1px solid var(--border-color);white-space:nowrap';
        const tile = (lab, val, col, sub) => '<div style="flex:1 1 120px;min-width:110px;background:var(--bg-secondary,rgba(0,0,0,.03));border:1px solid var(--border-color);border-radius:10px;padding:10px 12px"><div style="font-size:11px;color:var(--text-secondary);font-weight:600">' + lab + '</div><div style="font-size:17px;font-weight:800;margin-top:2px;color:' + (col || 'var(--text-primary)') + '">' + val + '</div>' + (sub ? '<div style="font-size:10.5px;color:var(--text-secondary);margin-top:1px">' + sub + '</div>' : '') + '</div>';
        const isAdmin = this._isAdmin();

        // Running P&L of today's open trade, refreshed every 30 s while the page is open (9:20 AM – 3:00 PM).
        const liveHtml = (L, t) => {
            const wrap = (inner, col) => '<div style="border:1px solid ' + (col || 'var(--border-color)') + ';border-radius:12px;padding:12px 14px;background:var(--bg-secondary,rgba(0,0,0,.03))">' + inner + '</div>';
            if (!L) return wrap('<div style="font-size:13px;color:var(--text-secondary)"><span class="spinner"></span> Getting live prices…</div>');
            if (L.pnl === undefined || L.pnl === null) return wrap('<div style="font-size:13px;color:var(--text-secondary)">' + (L.message || ('Live prices not available right now' + (L.err ? ': ' + L.err : '.'))) + '</div>');
            const lot = t.lot || 65, col = L.net > 0 ? '#16a34a' : L.net < 0 ? '#dc2626' : '#64748b';
            let h = (L.message ? '<div style="font-size:12.5px;font-weight:600;color:#b45309;margin-bottom:8px">⏳ ' + L.message + '</div>' : '')
                + '<div style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:10px">'
                + '<div><div style="font-size:11.5px;font-weight:700;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.04em">' + (L.status === 'closed' ? 'Today’s final P&amp;L' : L.status === 'exiting' ? 'P&amp;L at 3:00 PM exit' : 'Running P&amp;L') + ' · 1 lot · after charges</div>'
                + '<div style="font-size:28px;font-weight:900;color:' + col + ';line-height:1.15">' + rs(L.net) + '</div>'
                + '<div style="font-size:12px;color:var(--text-secondary)">' + rs(L.pnl) + ' before charges (≈' + rs(L.charges) + ') · ' + (L.pts > 0 ? '+' : '') + n2(L.pts) + ' pts</div></div>'
                + '<div style="text-align:right;font-size:12px;color:var(--text-secondary)">' + (L.status === 'closed' ? (L.exit_reason === 'stop loss' ? '🛑 Stop loss hit' : '✅ Squared off') : L.status === 'exiting' ? '🕒 Last price seen' : L.src === 'live' ? '🟢 Live' : '🕐 Last 1-min price') + ' · ' + L.at + (L.status === 'exiting' || L.status === 'closed' ? '' : '<br>refreshes every 30 s')
                + (L.nifty ? '<br><b style="color:var(--text-primary)">Nifty ' + n2(L.nifty) + '</b>' : '') + '</div></div>';
            const leg = (lab, k, sold, now, p) => '<tr><td style="' + td + ';font-weight:700">' + lab + '</td><td style="' + td + ';text-align:right">' + n2(sold) + '</td><td style="' + td + ';text-align:right">' + n2(now) + '</td><td style="' + td + ';text-align:right;font-weight:800;color:' + pc(p) + '">' + rs(p) + '</td>'
                + '<td style="' + td + ';text-align:right;color:var(--text-secondary);font-size:12px">' + (L.nifty ? (k === 'CE' ? n0(t.ce_strike - L.nifty) + ' pts away' : n0(L.nifty - t.pe_strike) + ' pts away') : '') + '</td></tr>';
            h += '<div style="overflow-x:auto;margin-top:8px"><table style="width:100%;border-collapse:collapse"><thead><tr>' + ['Sold leg', 'Sold at', (L.status === 'closed' ? 'Bought back' : 'Now'), 'P&L', (L.status === 'closed' ? '' : 'Nifty distance')].map((x, i) => '<th style="' + th + (i ? ';text-align:right' : '') + '">' + x + '</th>').join('') + '</tr></thead><tbody>'
                + leg(n0(t.ce_strike) + ' CE', 'CE', t.ce_entry, L.ce, L.ce_pnl) + leg(n0(t.pe_strike) + ' PE', 'PE', t.pe_entry, L.pe, L.pe_pnl)
                + '<tr><td style="' + td + ';font-weight:800">Total</td><td style="' + td + ';text-align:right;font-weight:700">' + n2(t.credit) + '</td><td style="' + td + ';text-align:right;font-weight:700">' + n2(L.ce + L.pe) + '</td><td style="' + td + ';text-align:right;font-weight:900;color:' + pc(L.pnl) + '">' + rs(L.pnl) + '</td><td style="' + td + '"></td></tr></tbody></table></div>';
            if (L.status === 'open' && L.sl_per_lot) h += '<div style="font-size:12px;color:var(--text-secondary);margin-top:8px">🛑 Stop loss: both legs are bought back if the loss reaches <b>' + rs(-L.sl_per_lot) + '</b> per lot (checked every 2 minutes).</div>';
            const t12 = hm => { if (!hm) return ''; const [a, b] = hm.split(':').map(Number); return ((a % 12) || 12) + ':' + String(b).padStart(2, '0') + ' ' + (a < 12 ? 'AM' : 'PM'); };
            if (L.best !== undefined) h += '<div style="font-size:12px;color:var(--text-secondary);margin-top:8px">Today so far: best <b style="color:' + pc(L.best) + '">' + rs(L.best) + '</b>' + (L.best_at ? ' at ' + t12(L.best_at) : '') + ' · worst <b style="color:' + pc(L.worst) + '">' + rs(L.worst) + '</b>' + (L.worst_at ? ' at ' + t12(L.worst_at) : '') + ' (before charges)</div>';
            return wrap(h, col + '55');
        };

        const todayHtml = (t) => {
            if (!t) return '';
            const chip = { waiting: ['⏳ Waiting for 9:16 AM', '#64748b'], pending: ['⚠️ Not recorded yet', '#b45309'], set: ['📐 Strikes set — selling at 9:20 AM', '#2563eb'], open: ['🟢 Trade open — exit 3:00 PM', '#16a34a'],
                           closed: ['✅ Closed at 3:00 PM', '#7c3aed'], holiday: ['Market holiday', '#64748b'], no_data: ['No data yet', '#b45309'], error: ['Error', '#dc2626'] }[t.status] || [t.status, '#64748b'];
            let h = '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin:14px 0 8px">'
                + '<div style="font-weight:800;font-size:14.5px">Today' + (t.day ? ' · ' + dS(t.day) : '') + (t.expiry ? ' <span style="font-weight:600;font-size:12px;color:var(--text-secondary)">· expiry ' + dS(t.expiry) + (t.lot ? ' · lot ' + t.lot : '') + '</span>' : '') + '</div>'
                + '<span style="background:' + chip[1] + '1a;color:' + chip[1] + ';font-weight:700;font-size:12px;padding:4px 10px;border-radius:14px">' + chip[0] + '</span></div>';
            if (!t.atm) return h + '<div style="padding:14px;color:var(--text-secondary);font-size:13px">' + (t.message || 'Nothing to show yet.') + '</div>';
            const row = (step, time, val, note, strong) => '<tr><td style="' + td + ';font-weight:' + (strong ? 800 : 600) + '">' + step + '</td><td style="' + td + ';color:var(--text-secondary)">' + time + '</td><td style="' + td + ';text-align:right;font-weight:' + (strong ? 800 : 600) + '">' + val + '</td><td style="' + td + ';color:var(--text-secondary);font-size:12px;white-space:normal">' + (note || '') + '</td></tr>';
            h += '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse"><thead><tr><th style="' + th + '">Step</th><th style="' + th + '">Time</th><th style="' + th + ';text-align:right">Value</th><th style="' + th + '">Note</th></tr></thead><tbody>';
            h += row('Nifty open', '9:15 AM', n2(t.open), 'ATM strike = ' + n0(t.atm));
            h += row(n0(t.atm) + ' CE', '9:16 AM', n2(t.atm_ce), '');
            h += row(n0(t.atm) + ' PE', '9:16 AM', n2(t.atm_pe), '');
            h += row('Straddle (CE + PE)', '', n2(t.straddle), '');
            h += row('× 2', '', n2(t.width), (t.day >= '2026-12-22' ? 'rounded (under 25 down, 25–50 → 50, over 50 up)' : 'rounded down to 100') + ' → <b>' + n0(t.dist) + ' points</b>');
            h += row('<span style="color:var(--red)">SELL</span> ' + n0(t.ce_strike) + ' CE', '9:20 AM', t.ce_entry ? n2(t.ce_entry) : '—', n0(t.atm) + ' + ' + n0(t.dist), true);
            h += row('<span style="color:var(--red)">SELL</span> ' + n0(t.pe_strike) + ' PE', '9:20 AM', t.pe_entry ? n2(t.pe_entry) : '—', n0(t.atm) + ' − ' + n0(t.dist), true);
            if (t.credit) h += row('Premium collected', '', n2(t.credit) + ' pts', rs(t.credit * (t.lot || 65)) + ' per lot');
            if (t.status === 'closed') {
                const xt = t.exit_at ? (() => { const [a, b] = t.exit_at.split(':').map(Number); return ((a % 12) || 12) + ':' + String(b).padStart(2, '0') + (a < 12 ? ' AM' : ' PM'); })() : '3:00 PM';
                h += row('BUY back both' + (t.exit_reason === 'stop loss' ? ' <span style="color:var(--red)">🛑 stop loss</span>' : ''), xt, n2(t.ce_exit) + ' + ' + n2(t.pe_exit), (t.exit_reason === 'stop loss' ? 'loss reached ₹1,500 per lot — both legs bought back' : '') + (t.breached ? (t.exit_reason === 'stop loss' ? ' · ' : '') + '⚠️ Nifty touched a sold strike' : ''));
                if (t.worst < 0) h += row('Worst moment', '', '<span style="color:var(--red)">' + rs(t.worst) + '</span>', 'the deepest the trade went during the day', false);
            }
            h += '</tbody></table></div>';
            if (t.status === 'open') h += '<div id="sd2-live" style="margin-top:12px">' + liveHtml(st.live, t) + '</div>';
            if (t.status === 'closed' && t.ce_exit !== undefined) {
                const lot = t.lot || 65;
                h += '<div style="margin-top:12px">' + liveHtml({ status: 'closed', at: '3:00 PM', ce: t.ce_exit, pe: t.pe_exit, pts: t.pts, pnl: t.pnl, charges: t.charges, net: t.net,
                    ce_pnl: Math.round((t.ce_entry - t.ce_exit) * lot), pe_pnl: Math.round((t.pe_entry - t.pe_exit) * lot) }, t) + '</div>';
            }
            if (t.message && t.status !== 'closed') h += '<div style="font-size:12px;color:var(--text-secondary);margin-top:6px">' + t.message + '</div>';
            return h;
        };

        const realHtml = (rows, sm) => {
            if (!rows || !rows.length) return '<div style="font-size:12.5px;color:var(--text-secondary);margin-top:14px">📒 <b>Real record:</b> starts building from today — every trading day is saved with actual option prices at 9:16, 9:20 and 3:00 PM.</div>';
            let h = '<div style="font-weight:800;font-size:14.5px;margin:18px 0 6px">📒 Real record (actual option prices)</div>';
            if (sm) h += '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px">' + tile('Days', sm.trades) + tile('Winning days', sm.win_pct + '%') + tile('Total P&L / lot', rs(sm.total), pc(sm.total), 'after charges') + tile('Worst day', rs(sm.worst), pc(sm.worst)) + '</div>';
            h += '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse"><thead><tr>' + ['Date', 'Open', 'Sold CE / PE', 'Collected', 'Bought back', 'P&L / lot'].map((x, i) => '<th style="' + th + (i > 2 ? ';text-align:right' : '') + '">' + x + '</th>').join('') + '</tr></thead><tbody>';
            rows.slice(0, 30).forEach(r => {
                h += '<tr><td style="' + td + '">' + dS(r.day) + '</td><td style="' + td + '">' + n0(r.open) + '</td><td style="' + td + '">' + n0(r.ce_strike) + ' / ' + n0(r.pe_strike) + (r.breached ? ' ⚠️' : '') + '</td><td style="' + td + ';text-align:right">' + n2(r.credit) + '</td><td style="' + td + ';text-align:right">' + n2((r.ce_exit || 0) + (r.pe_exit || 0)) + '</td><td style="' + td + ';text-align:right;font-weight:800;color:' + pc(r.net) + '">' + (r.exit_reason === 'stop loss' ? '<span title="Stop loss hit" style="font-size:10px;color:var(--red);margin-right:4px">SL</span>' : '') + rs(r.net) + '</td></tr>';
            });
            return h + '</tbody></table></div>';
        };

        const curve = (trades) => {
            if (!trades || trades.length < 2) return '';
            let eq = 0; const pts = trades.map(t => (eq += t.net));
            const W = 640, H = 150, P = 6, lo = Math.min(0, ...pts), hi = Math.max(0, ...pts), span = (hi - lo) || 1;
            const x = i => P + i * (W - 2 * P) / (pts.length - 1), y = v => P + (hi - v) * (H - 2 * P) / span;
            const d = pts.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1)).join(' ');
            const last = pts[pts.length - 1], col = last >= 0 ? '#16a34a' : '#dc2626';
            return '<div style="margin-top:10px"><div style="font-size:12px;color:var(--text-secondary);font-weight:600;margin-bottom:4px">Running total, 1 lot, after charges — ' + dS(trades[0].day) + ' to ' + dS(trades[trades.length - 1].day) + '</div>'
                + '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" style="width:100%;height:150px;background:var(--bg-secondary,rgba(0,0,0,.03));border-radius:8px">'
                + '<line x1="0" x2="' + W + '" y1="' + y(0).toFixed(1) + '" y2="' + y(0).toFixed(1) + '" stroke="#94a3b8" stroke-dasharray="4 4" stroke-width="1"/>'
                + '<path d="' + d + '" fill="none" stroke="' + col + '" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>'
                + '<div style="display:flex;justify-content:space-between;font-size:11px;color:var(--text-secondary)"><span>' + rs(hi) + ' high</span><span>' + rs(lo) + ' low</span></div></div>';
        };

        const modelHtml = (d) => {
            const m = d.model;
            let h = '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin:20px 0 4px">'
                + '<div style="font-weight:800;font-size:14.5px">📊 ' + (m && m.summary && m.partial ? 'Estimated track record (' + m.summary.trades + ' days so far)' : 'Last 1 year — estimated track record') + '</div>'
                + (isAdmin ? '<button class="btn" id="sd2-rebuild" style="padding:5px 12px;font-size:12px"' + (d.model_running ? ' disabled' : '') + '>' + (d.model_running ? 'Building…' : '↻ Rebuild') + '</button>' : '') + '</div>';
            if (!m || !m.summary) {
                return h + '<div style="padding:16px;text-align:center;color:var(--text-secondary);font-size:13px">' + (d.model_running ? '<span class="spinner"></span> Working through a year of Nifty minute prices… this takes a few minutes and is done once a day. The page will update.' : (d.model_error ? 'Could not build: ' + d.model_error : 'Not built yet.')) + '</div>';
            }
            const s = m.summary;
            if (m.partial) h += '<div style="font-size:12px;color:#b45309;margin-bottom:6px">⚠️ ' + m.partial + '</div>';
            h += '<div style="font-size:12px;color:var(--text-secondary);margin-bottom:8px">Same rule replayed on every trading day from ' + dS(m.first) + ' to ' + dS(m.last) + '. Nifty’s real minute-by-minute prices; option prices <b>calculated</b> from India VIX (expired contracts have no price history). Lot ' + m.lot + ', after charges, no slippage.</div>';
            h += '<div style="display:flex;gap:8px;flex-wrap:wrap">'
                + tile('Trading days', s.trades) + tile('Winning days', s.win_pct + '%', s.win_pct >= 50 ? 'var(--green)' : 'var(--red)')
                + tile('Total P&L / lot', rs(s.total), pc(s.total)) + tile('Average day', rs(s.avg), pc(s.avg))
                + tile('Average win', rs(s.avg_win), 'var(--green)') + tile('Average loss', rs(s.avg_loss), 'var(--red)')
                + tile('Worst day', rs(s.worst), 'var(--red)') + tile('Biggest fall from peak', rs(s.max_dd), 'var(--red)')
                + tile('Days Nifty touched a sold strike', s.breach_days, s.breach_days ? 'var(--red)' : null, Math.round(s.breach_days / s.trades * 100) + '% of days')
                + tile('Typical distance', '±' + n0(s.avg_dist), null, 'avg premium ' + n2(s.avg_credit) + ' pts')
                + (s.stopped !== undefined ? tile('Stopped out at −₹1,500', s.stopped, s.stopped ? 'var(--red)' : null, Math.round(s.stopped / s.trades * 100) + '% of days') : '') + '</div>';
            const o = m.old_rule_summary;
            if (o) h += '<div style="font-size:12.5px;margin-top:8px;padding:9px 12px;border-radius:10px;border:1px dashed var(--border-color)">⚖️ <b>Original rule for comparison</b> (always the nearest expiry, rounded down to 100, no stop loss): '
                + 'total <b style="color:' + pc(o.total) + '">' + rs(o.total) + '</b>, winning days ' + o.win_pct + '%, worst day <span style="color:var(--red)">' + rs(o.worst) + '</span>, typical distance ±' + n0(o.avg_dist) + '. '
                + 'New rule: total <b style="color:' + pc(s.total) + '">' + rs(s.total) + '</b> — <b style="color:' + pc(s.total - o.total) + '">' + (s.total >= o.total ? 'better by ' : 'worse by ') + rs(Math.abs(s.total - o.total)) + '</b> per lot over the period.</div>';
            h += curve(m.trades);
            h += '<div style="font-weight:700;font-size:13px;margin:14px 0 4px">Month by month</div><div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse"><thead><tr>' + ['Month', 'Days', 'Win %', 'P&L / lot', 'Worst day'].map((x, i) => '<th style="' + th + (i ? ';text-align:right' : '') + '">' + x + '</th>').join('') + '</tr></thead><tbody>';
            m.months.slice().reverse().forEach(r => {
                h += '<tr><td style="' + td + '">' + mS(r.month) + '</td><td style="' + td + ';text-align:right">' + r.trades + '</td><td style="' + td + ';text-align:right">' + r.win_pct + '%</td><td style="' + td + ';text-align:right;font-weight:800;color:' + pc(r.net) + '">' + rs(r.net) + '</td><td style="' + td + ';text-align:right;color:' + pc(r.worst) + '">' + rs(r.worst) + '</td></tr>';
            });
            h += '</tbody></table></div>';
            h += '<div style="margin-top:12px"><button class="btn" id="sd2-days" style="padding:5px 12px;font-size:12px">' + (st.showDays ? 'Hide' : 'Show') + ' day-by-day (last 60)</button></div>';
            if (st.showDays) {
                h += '<div style="overflow-x:auto;margin-top:8px"><table style="width:100%;border-collapse:collapse"><thead><tr>' + ['Date', 'Open', 'VIX', 'Straddle', 'Sold CE / PE', 'Collected', 'Nifty day move', 'P&L / lot'].map((x, i) => '<th style="' + th + (i > 4 ? ';text-align:right' : '') + '">' + x + '</th>').join('') + '</tr></thead><tbody>';
                m.trades.slice(-60).reverse().forEach(r => {
                    h += '<tr><td style="' + td + '">' + dS(r.day) + (r.dte === 0 ? ' <span style="font-size:10.5px;color:#b45309;font-weight:700">EXPIRY</span>' : '') + '</td><td style="' + td + '">' + n0(r.open) + '</td><td style="' + td + '">' + n2(r.vix) + '</td><td style="' + td + '">' + n2(r.straddle) + '</td><td style="' + td + '">' + n0(r.ce_strike) + ' / ' + n0(r.pe_strike) + (r.breached ? ' ⚠️' : '') + '</td><td style="' + td + ';text-align:right">' + n2(r.credit) + '</td><td style="' + td + ';text-align:right;color:' + pc(r.move_pct) + '">' + (r.move_pct > 0 ? '+' : '') + r.move_pct + '%</td><td style="' + td + ';text-align:right;font-weight:800;color:' + pc(r.net) + '">' + rs(r.net) + '</td></tr>';
                });
                h += '</tbody></table></div>';
            }
            return h;
        };

        const paint = () => {
            if (!document.getElementById('sd2-box')) return;
            const d = st.data;
            let h = '<div class="card" style="padding:16px 18px;border-top:3px solid #0ea5e9">'
                + '<div class="section-title" style="margin:0">🎯 SD2 Intraday Strangle — Nifty (weekly expiry)</div>'
                + '<div style="font-size:12.5px;color:var(--text-secondary);margin-top:4px;line-height:1.5">ATM = Nifty’s open. Add the ATM call and put at 9:16 AM, double it, round down to 100 points. '
                + 'Sell the call that far above ATM and the put that far below at 9:20 AM. Buy both back at 3:00 PM. '
                + '<b>On Mondays and on expiry day the trade uses the next week’s expiry.</b> Rounding: under 25 → down to the hundred, 25–50 → the fifty, over 50 → up to the next hundred (540 → 550, 560 → 600). '
                + '<b>Stop loss:</b> both legs are bought back if the loss reaches ₹1,500 per lot.</div>';
            if (!d) h += '<div style="padding:24px;text-align:center;color:var(--text-secondary)"><span class="spinner"></span> Loading…</div>';
            else if (d.error) h += '<div style="padding:16px;color:var(--text-secondary);font-size:13px">' + d.error + (d.retry ? ' <button class="btn" id="sd2-retry" style="padding:4px 12px;font-size:12px;margin-left:6px">Try again</button>' : '') + '</div>';
            else h += todayHtml(d.today) + realHtml(d.real, d.real_summary) + modelHtml(d);
            h += '<div style="font-size:10.5px;color:var(--text-secondary);margin-top:12px;font-style:italic">Selling options has unlimited risk on a sharp move. The 1-year figures are an estimate, not real fills. Paper information only — not investment advice; no orders are placed.</div></div>';
            box.innerHTML = h;
            const rb = document.getElementById('sd2-rebuild');
            if (rb) rb.addEventListener('click', async () => { rb.disabled = true; rb.textContent = 'Building…'; try { await api.rebuildSd2Backtest(); } catch (e) {} setTimeout(() => load(), 4000); });
            const rt = document.getElementById('sd2-retry');
            if (rt) rt.addEventListener('click', () => { st.data = null; paint(); if (st.reload) st.reload(); });
            const dy = document.getElementById('sd2-days');
            if (dy) dy.addEventListener('click', () => { st.showDays = !st.showDays; paint(); });
        };
        // Loaded once when the page opens: the results change only at about 9:25 AM, 3:05 PM and once a day,
        // so there is no need to ask the server every minute. While the 1-year record is being built,
        // look again every 2 minutes until it's ready.
        const load = async () => {
            try { st.data = await api.fetchSd2(); }
            catch (e) {
                const net = /failed to fetch|networkerror|load failed/i.test(e.message || '');
                st.data = { error: (net ? 'Could not reach the server. Check your connection and try again.' : 'Could not load: ' + e.message), retry: true };
            }
            paint();
            clearTimeout(this._sd2Fast);
            if (st.data && st.data.model_running) this._sd2Fast = setTimeout(() => { if (document.getElementById('sd2-box')) load(); }, 120000);
        };
        st.reload = load;
        // Running P&L: only while today's trade is open; updates just the P&L box, every 30 s.
        const istHM = () => { const d = new Date(Date.now() + (330 + new Date().getTimezoneOffset()) * 60000); return d.getHours() * 60 + d.getMinutes(); };
        const pollLive = async () => {
            const t = st.data && st.data.today;
            if (!document.getElementById('sd2-box')) return clearInterval(this._sd2Timer);
            if (!t || t.status !== 'open' || document.hidden) return;
            if (istHM() > 16 * 60) { clearInterval(this._sd2Timer); return load(); }
            try { st.live = await api.fetchSd2Live(); } catch (e) { st.live = { err: e.message }; }
            if (st.live && st.live.status && st.live.status !== 'open' && st.live.status !== 'exiting') { clearInterval(this._sd2Timer); st.live = null; return load(); }   // closed → show the final table
            const lb = document.getElementById('sd2-live');
            if (lb) lb.innerHTML = liveHtml(st.live, t);
        };
        st.pollLive = pollLive;
        paint();
        load().then(pollLive);
        clearInterval(this._sd2Timer);
        this._sd2Timer = setInterval(pollLive, 30000);
    },

    // ── Strike-wise open interest over several sessions (multi-strike chart, Nifty page) ──
    renderOiStrikes() {
        const box = document.getElementById('oims-box'); if (!box) return;
        const st = this._oims = this._oims || { which: 'weekly', days: 4, sel: null, nifty: false, data: null };
        const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
        const dS = iso => { if (!iso) return ''; const p = iso.split('-'); return (+p[2]) + ' ' + MON[+p[1] - 1]; };
        const t12 = t => { const [h, m] = t.split(':').map(Number); return ((h % 12) || 12) + ':' + String(m).padStart(2, '0') + ' ' + (h < 12 ? 'AM' : 'PM'); };
        const F = v => v === null || v === undefined ? '—' : v >= 1e7 ? (v / 1e7).toFixed(2) + ' Cr' : (v / 1e5).toFixed(v >= 1e6 ? 1 : 2) + ' L';
        const Fa = v => v >= 1e7 ? (v / 1e7).toFixed(v >= 1e8 ? 0 : 1) + 'Cr' : v >= 1e5 ? Math.round(v / 1e5) + 'L' : v > 0 ? (v / 1e5).toFixed(1) + 'L' : '0';
        const CEC = ['#e11d48', '#f97316', '#c026d3', '#b45309', '#7f1d1d'], PEC = ['#16a34a', '#0d9488', '#65a30d', '#0369a1', '#4d7c0f'];
        const colour = (d) => { const m = {}; ['CE', 'PE'].forEach(t => d.series.filter(s => s.type === t).forEach((s, i) => { m[s.id] = (t === 'CE' ? CEC : PEC)[i % 5]; })); return m; };

        const paint = () => {
            const d = st.data;
            if (!document.getElementById('oims-box')) return;
            const tab = (k, lab) => '<button class="oims-t" data-k="' + k + '" style="padding:6px 14px;border-radius:18px;font-weight:700;font-size:12.5px;cursor:pointer;border:1px solid ' + (st.which === k ? 'var(--text-accent);background:var(--text-accent);color:#fff' : 'var(--border-color);background:var(--bg-card);color:var(--text-secondary)') + '">' + lab + '</button>';
            const dayb = k => '<button class="oims-d" data-k="' + k + '" style="padding:4px 10px;border-radius:14px;font-size:12px;cursor:pointer;border:1px solid ' + (st.days === k ? 'var(--text-accent);color:var(--text-accent);font-weight:800' : 'var(--border-color);color:var(--text-secondary)') + ';background:var(--bg-card)">' + k + 'D</button>';
            let h = '<div class="card" style="padding:16px 18px">'
                + '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap">'
                + '<div><div class="section-title" style="margin:0">📈 Strike-wise Open Interest (ATM ± 2)</div>'
                + '<div style="font-size:12.5px;color:var(--text-secondary);margin-top:3px">Total open interest of each call and put strike near the money, over the last few sessions. Tick the strikes to compare.</div></div>'
                + '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' + tab('weekly', 'Weekly' + (d && d.weekly ? ' · ' + dS(d.weekly) : '')) + tab('monthly', 'Monthly' + (d && d.monthly ? ' · ' + dS(d.monthly) : ''))
                + '<span style="width:6px"></span>' + dayb(2) + dayb(4) + dayb(7) + '</div></div>';
            if (!d || d.empty) {
                box.innerHTML = h + '<div style="padding:24px;text-align:center;color:var(--text-secondary);font-size:13px">' + ((d && d.message) || '<span class="spinner"></span> Loading…') + '</div></div>';
                return wire();
            }
            const col = colour(d);
            const ids = new Set(d.series.map(s => s.id));
            if (!st.sel || ![...st.sel].some(x => ids.has(x))) st.sel = new Set(d.default);
            const cb = (id, lab, c, on) => '<label style="display:flex;align-items:center;gap:7px;font-size:13px;font-weight:700;cursor:pointer;padding:4px 0"><input type="checkbox" class="oims-c" data-id="' + id + '"' + (on ? ' checked' : '') + ' style="width:16px;height:16px;accent-color:' + c + '"><span style="width:10px;height:10px;border-radius:3px;background:' + c + '"></span>' + lab + '</label>';
            const all = d.series.every(s => st.sel.has(s.id));
            h += '<div style="margin-top:12px">' + cb('__all', 'Select all', '#334155', all) + '</div>'
                + '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:0 14px">'
                + d.series.map(s => cb(s.id, s.strike + ' ' + s.type + (s.strike === d.atm ? ' <span style="font-size:10px;color:var(--text-accent)">ATM</span>' : ''), col[s.id], st.sel.has(s.id))).join('')
                + cb('__nifty', 'NIFTY', '#334155', st.nifty) + '</div>';
            h += '<div id="oims-chart" style="position:relative;margin-top:8px"></div>';
            h += '<div style="font-size:11px;color:var(--text-secondary);margin-top:6px;line-height:1.6">Open interest in shares (L = lakh, Cr = crore). '
                + (d.points.some(p => p.src === 'close') ? 'Days before our live readings show one point: the closing OI from NSE\'s end-of-day file. ' : '')
                + 'Live readings from Angel One every ' + d.every_min + ' minutes in market hours. Rising call OI at a strike = call writers defending it as resistance; rising put OI = put writers defending it as support.</div>';
            box.innerHTML = h + '</div>';
            wire();
            drawChart();
        };

        const drawChart = () => {
            const d = st.data, el = document.getElementById('oims-chart'); if (!el || !d) return;
            const col = colour(d), sel = d.series.filter(s => st.sel.has(s.id)), n = d.points.length;
            const bw = el.clientWidth || 760, narrow = bw < 560;
            const W = Math.max(300, bw), H = narrow ? 280 : 320, pl = narrow ? 46 : 56, pr = st.nifty ? (narrow ? 46 : 56) : 14, pt = 12, pb = 40;
            if (!sel.length && !st.nifty) { el.innerHTML = '<div style="padding:30px;text-align:center;color:var(--text-secondary);font-size:13px">Tick at least one strike.</div>'; return; }
            const vals = sel.flatMap(s => s.values).filter(v => v !== null && v !== undefined);
            let lo = 0, hi = vals.length ? Math.max(...vals) : 1; hi = hi * 1.08 || 1;
            const dayList = [...new Set(d.points.map(p => p.d))], nd = dayList.length;
            const frac = t => { const [hh, mm] = t.split(':').map(Number); return Math.max(0, Math.min(1, (hh * 60 + mm - 555) / 375)); };   // 9:15 → 15:30
            const pos = d.points.map(p => (dayList.indexOf(p.d) + frac(p.t)) / nd);
            const x = i => pl + pos[i] * (W - pl - pr);
            const y = v => pt + (hi - v) / (hi - lo) * (H - pt - pb);
            const sp = d.spot_series.map(v => v || null), spv = sp.filter(Boolean), smin = Math.min(...spv), smax = Math.max(...spv), sr = (smax - smin) || 1;
            const ys = v => pt + (1 - (v - smin) / sr) * (H - pt - pb) * 0.9 + (H - pt - pb) * 0.05;
            let g = '';
            for (let k = 0; k <= 5; k++) {
                const v = hi * k / 5, yy = y(v);
                g += '<line x1="' + pl + '" x2="' + (W - pr) + '" y1="' + yy.toFixed(1) + '" y2="' + yy.toFixed(1) + '" stroke="rgba(15,23,42,0.07)"/><text x="' + (pl - 6) + '" y="' + (yy + 4).toFixed(1) + '" text-anchor="end" font-size="11" fill="var(--text-secondary)">' + Fa(v) + '</text>';
            }
            if (st.nifty) for (let k = 0; k <= 4; k++) { const v = smin + sr * k / 4; g += '<text x="' + (W - pr + 5) + '" y="' + (ys(v) + 4).toFixed(1) + '" font-size="11" fill="var(--text-secondary)">' + Math.round(v) + '</text>'; }
            // day separators and labels
            const minGap = narrow ? 56 : 64; let lastX = -1e9;
            dayList.forEach((day, k) => {
                const xx = pl + k / nd * (W - pl - pr);
                g += '<line x1="' + xx.toFixed(1) + '" x2="' + xx.toFixed(1) + '" y1="' + pt + '" y2="' + (H - pb) + '" stroke="rgba(15,23,42,' + (k ? '0.12' : '0.2') + ')"/>';
                if (xx - lastX >= minGap) {
                    g += '<text x="' + (xx + 3).toFixed(1) + '" y="' + (H - pb + 15) + '" font-size="11" fill="var(--text-secondary)">9:15 AM</text>'
                       + '<text x="' + (xx + 3).toFixed(1) + '" y="' + (H - pb + 29) + '" font-size="11" font-weight="700" fill="var(--text-secondary)">' + dS(day) + '</text>';
                    lastX = xx;
                }
            });
            const path = (arr, f) => { let s = '', pen = false; arr.forEach((v, i) => { if (v === null || v === undefined) { pen = false; return; } s += (pen ? 'L' : 'M') + x(i).toFixed(1) + ',' + f(v).toFixed(1); pen = true; }); return s; };
            if (st.nifty && spv.length) g += '<path d="' + path(sp, ys) + '" fill="none" stroke="#334155" stroke-width="1.4" stroke-dasharray="3 2" opacity="0.7"/>';
            sel.forEach(s => {
                g += '<path d="' + path(s.values, y) + '" fill="none" stroke="' + col[s.id] + '" stroke-width="2.2" stroke-linejoin="round"/>';
                s.values.forEach((v, i) => { if (v !== null && v !== undefined && d.points[i].src === 'close') g += '<circle cx="' + x(i).toFixed(1) + '" cy="' + y(v).toFixed(1) + '" r="3" fill="' + col[s.id] + '"/>'; });
            });
            g += '<g id="oims-hov" style="display:none"><line id="oims-hl" y1="' + pt + '" y2="' + (H - pb) + '" stroke="#334155" stroke-width="1"/>' + sel.map(s => '<circle class="oims-hc" data-id="' + s.id + '" r="4.5" fill="#fff" stroke="' + col[s.id] + '" stroke-width="2"/>').join('') + '</g>';
            el.innerHTML = '<svg id="oims-svg" viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" style="display:block;max-width:100%;touch-action:pan-y">' + g
                + '<rect id="oims-hit" x="' + pl + '" y="' + pt + '" width="' + (W - pl - pr) + '" height="' + (H - pt - pb) + '" fill="transparent"/></svg>'
                + '<div id="oims-tip" style="display:none;position:absolute;top:10px;pointer-events:none;background:var(--bg-card);border:1px solid var(--border-color);border-radius:10px;padding:8px 11px;font-size:12.5px;box-shadow:0 4px 14px rgba(15,23,42,0.12);white-space:nowrap"></div>';
            const hit = document.getElementById('oims-hit'), tip = document.getElementById('oims-tip'), svg = document.getElementById('oims-svg');
            const show = (i) => {
                const xx = x(i), p = d.points[i];
                document.getElementById('oims-hov').style.display = '';
                const hl = document.getElementById('oims-hl'); hl.setAttribute('x1', xx); hl.setAttribute('x2', xx);
                document.querySelectorAll('.oims-hc').forEach(c => { const s = sel.find(z => z.id === c.dataset.id), v = s.values[i]; if (v === null || v === undefined) { c.style.display = 'none'; return; } c.style.display = ''; c.setAttribute('cx', xx); c.setAttribute('cy', y(v)); });
                tip.innerHTML = '<div style="font-weight:800;margin-bottom:4px">' + dS(p.d) + ', ' + (p.src === 'close' ? 'close' : t12(p.t)) + '</div>'
                    + sel.map(s => '<div style="display:flex;align-items:center;gap:7px"><span style="width:9px;height:9px;border-radius:50%;background:' + col[s.id] + '"></span>' + s.strike + ' ' + s.type + ' <b style="margin-left:auto;padding-left:10px">' + F(s.values[i]) + '</b></div>').join('')
                    + (st.nifty && sp[i] ? '<div style="color:var(--text-secondary);margin-top:3px">Nifty ' + Math.round(sp[i]).toLocaleString('en-IN') + '</div>' : '');
                tip.style.display = '';
                const scale = svg.getBoundingClientRect().width / W, px = xx * scale, tw = tip.offsetWidth;
                tip.style.left = Math.max(0, Math.min(el.clientWidth - tw, px + (px > el.clientWidth / 2 ? -tw - 12 : 12))) + 'px';
            };
            const move = (ev) => {
                const r = svg.getBoundingClientRect(), vx = ((ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left) / r.width * W;
                let best = 0, bd = 1e9;
                for (let i = 0; i < n; i++) { const dd = Math.abs(x(i) - vx); if (dd < bd) { bd = dd; best = i; } }
                show(best);
            };
            hit.addEventListener('mousemove', move); hit.addEventListener('touchstart', move, { passive: true }); hit.addEventListener('touchmove', move, { passive: true });
            hit.addEventListener('mouseleave', () => { document.getElementById('oims-hov').style.display = 'none'; tip.style.display = 'none'; });
        };

        const wire = () => {
            box.querySelectorAll('.oims-t').forEach(b => b.addEventListener('click', () => { if (st.which !== b.dataset.k) { st.which = b.dataset.k; st.sel = null; load(true); } }));
            box.querySelectorAll('.oims-d').forEach(b => b.addEventListener('click', () => { st.days = +b.dataset.k; load(true); }));
            box.querySelectorAll('.oims-c').forEach(c => c.addEventListener('change', () => {
                const id = c.dataset.id;
                if (id === '__nifty') st.nifty = c.checked;
                else if (id === '__all') st.sel = new Set(c.checked ? st.data.series.map(s => s.id) : []);
                else { if (c.checked) st.sel.add(id); else st.sel.delete(id); }
                paint();
            }));
        };
        const load = async (busy) => {
            if (busy) { st.data = null; paint(); }
            try { st.data = await api.fetchOiStrikes(st.which, st.days); }
            catch (e) { st.data = { empty: true, message: 'Could not load: ' + e.message }; }
            paint();
        };
        load(!st.data);
        clearInterval(this._oimsTimer);
        this._oimsTimer = setInterval(() => { if (!document.getElementById('oims-box')) return clearInterval(this._oimsTimer); if (!document.hidden) load(false); }, 3 * 60 * 1000);
    },

    // ── Option writers: calls vs puts written today, ATM ± 2 (Nifty page) ──
    renderOiWriters() {
        const box = document.getElementById('oiw-box'); if (!box) return;
        const st = this._oiw = this._oiw || { which: 'weekly', hover: null };
        const L = v => (v === null || v === undefined) ? '—' : v === 0 ? '0' : (v / 1e5).toFixed(Math.abs(v) >= 1e7 ? 0 : Math.abs(v) >= 1e5 ? 1 : 2) + ' L';
        const S = v => (v === null || v === undefined) ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + L(Math.abs(v));
        const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
        const dS = iso => { if (!iso) return ''; const p = iso.split('-'); return (+p[2]) + ' ' + MON[+p[1] - 1]; };
        const CE = '#dc2626', PE = '#16a34a';

        const chart = (d) => {
            const bw = (box.clientWidth || 760) - 36, narrow = bw < 560;
            const W = Math.max(300, Math.min(900, bw)), H = narrow ? 220 : 270, pl = narrow ? 50 : 58, pr = narrow ? 44 : 56, pt = 14, pb = 30, n = d.times.length;
            const all = d.ce_writing.concat(d.pe_writing, [0]);
            let lo = Math.min(...all), hi = Math.max(...all);
            if (hi - lo < 1) { hi += 1; lo -= 1; }
            const pad = (hi - lo) * 0.1; hi += pad; lo -= (lo < 0 ? pad : 0);
            const x = i => pl + (n <= 1 ? (W - pl - pr) / 2 : i * (W - pl - pr) / (n - 1));
            const y = v => pt + (hi - v) / (hi - lo) * (H - pt - pb);
            const sp = d.spot_series, smin = Math.min(...sp), smax = Math.max(...sp), sr = (smax - smin) || 1;
            const ys = v => pt + (1 - (v - smin) / sr) * (H - pt - pb) * 0.9 + (H - pt - pb) * 0.05;
            const path = (arr, f) => arr.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ',' + f(v).toFixed(1)).join('');
            let g = '';
            for (let k = 0; k <= 4; k++) {                         // gridlines + left axis (lakh shares)
                const v = lo + (hi - lo) * k / 4, yy = y(v);
                g += '<line x1="' + pl + '" x2="' + (W - pr) + '" y1="' + yy.toFixed(1) + '" y2="' + yy.toFixed(1) + '" stroke="rgba(15,23,42,0.07)"/>'
                   + '<text x="' + (pl - 6) + '" y="' + (yy + 4).toFixed(1) + '" text-anchor="end" font-size="10.5" fill="var(--text-secondary)">' + S(v) + '</text>';
            }
            g += '<line x1="' + pl + '" x2="' + (W - pr) + '" y1="' + y(0).toFixed(1) + '" y2="' + y(0).toFixed(1) + '" stroke="rgba(15,23,42,0.35)" stroke-dasharray="3 3"/>';
            g += '<text x="' + (W - pr + 6) + '" y="' + (ys(smax) + 4).toFixed(1) + '" font-size="10.5" fill="var(--text-secondary)">' + Math.round(smax).toLocaleString('en-IN') + '</text>'
               + '<text x="' + (W - pr + 6) + '" y="' + (ys(smin) + 4).toFixed(1) + '" font-size="10.5" fill="var(--text-secondary)">' + Math.round(smin).toLocaleString('en-IN') + '</text>';
            const ticks = n <= 1 ? [0] : narrow ? [...new Set([0, Math.round((n - 1) / 2), n - 1])] : [...new Set([0, Math.round((n - 1) / 4), Math.round((n - 1) / 2), Math.round(3 * (n - 1) / 4), n - 1])];
            ticks.forEach(i => { g += '<text x="' + x(i).toFixed(1) + '" y="' + (H - 9) + '" text-anchor="middle" font-size="10.5" fill="var(--text-secondary)">' + d.times[i] + '</text>'; });
            g += '<path d="' + path(sp, ys) + '" fill="none" stroke="#94a3b8" stroke-width="1.2" stroke-dasharray="2 2"/>';
            g += '<path d="' + path(d.ce_writing, y) + '" fill="none" stroke="' + CE + '" stroke-width="2.4" stroke-linejoin="round"/>';
            g += '<path d="' + path(d.pe_writing, y) + '" fill="none" stroke="' + PE + '" stroke-width="2.4" stroke-linejoin="round"/>';
            if (n === 1) g += '<circle cx="' + x(0) + '" cy="' + y(d.ce_writing[0]) + '" r="3.5" fill="' + CE + '"/><circle cx="' + x(0) + '" cy="' + y(d.pe_writing[0]) + '" r="3.5" fill="' + PE + '"/>';
            const li = n - 1;                                       // end labels
            g += '<circle cx="' + x(li) + '" cy="' + y(d.ce_writing[li]) + '" r="3.5" fill="' + CE + '"/><circle cx="' + x(li) + '" cy="' + y(d.pe_writing[li]) + '" r="3.5" fill="' + PE + '"/>';
            g += '<g id="oiw-hov" style="display:none"><line id="oiw-hl" y1="' + pt + '" y2="' + (H - pb) + '" stroke="rgba(15,23,42,0.3)"/><circle id="oiw-hc" r="4" fill="' + CE + '"/><circle id="oiw-hp" r="4" fill="' + PE + '"/></g>';
            return { svg: '<svg id="oiw-svg" viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;height:auto;display:block;touch-action:pan-y" role="img" aria-label="Calls written versus puts written today">' + g + '<rect id="oiw-hit" x="' + pl + '" y="' + pt + '" width="' + (W - pl - pr) + '" height="' + (H - pt - pb) + '" fill="transparent"/></svg>', x, y, W, n, pl, pr };
        };

        const paint = (d) => {
            if (!document.getElementById('oiw-box')) return;
            const tab = (k, lab) => '<button class="oiw-t" data-k="' + k + '" style="padding:6px 14px;border-radius:18px;font-weight:700;font-size:12.5px;cursor:pointer;border:1px solid ' + (st.which === k ? 'var(--text-accent);background:var(--text-accent);color:#fff' : 'var(--border-color);background:var(--bg-card);color:var(--text-secondary)') + '">' + lab + '</button>';
            let h = '<div class="card" style="padding:16px 18px">'
                + '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap">'
                + '<div><div class="section-title" style="margin:0">✍️ Option Writers — Calls vs Puts (ATM ± 2)</div>'
                + '<div style="font-size:12.5px;color:var(--text-secondary);margin-top:3px;line-height:1.5">Nifty call and put open interest <b>added today</b> at the 5 strikes around the current price — i.e. fresh writing (selling). Updated every 3 minutes while the market is open.</div></div>'
                + '<div style="display:flex;gap:6px">' + tab('weekly', 'Weekly' + (d && d.weekly ? ' · ' + dS(d.weekly) : '')) + tab('monthly', 'Monthly' + (d && d.monthly ? ' · ' + dS(d.monthly) : '')) + '</div></div>';
            if (!d || d.empty) {
                h += '<div style="padding:24px;text-align:center;color:var(--text-secondary);font-size:13px">' + ((d && d.message) || 'Loading…') + '</div></div>';
                box.innerHTML = h; wire(); return;
            }
            const c = d.ce_writing[d.ce_writing.length - 1], p = d.pe_writing[d.pe_writing.length - 1];
            const tone = d.reading.tone, tc = tone === 'bull' ? 'var(--green)' : tone === 'bear' ? 'var(--red)' : 'var(--text-secondary)', tb = tone === 'bull' ? 'rgba(22,163,74,0.08)' : tone === 'bear' ? 'rgba(220,38,38,0.07)' : 'rgba(15,23,42,0.05)';
            const chip = (lab, val, col) => '<div style="padding:8px 12px;border-radius:10px;background:rgba(15,23,42,0.035);min-width:120px"><div style="font-size:10.5px;color:var(--text-secondary);font-weight:700">' + lab + '</div><div style="font-size:17px;font-weight:800;color:' + col + '">' + val + '</div></div>';
            h += '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">'
                + chip('CALLS WRITTEN TODAY', S(c), CE) + chip('PUTS WRITTEN TODAY', S(p), PE)
                + chip('PUT ÷ CALL WRITING', d.pcr_change !== null && d.pcr_change !== undefined ? d.pcr_change.toFixed(2) : '—', 'var(--text-primary)')
                + chip('NIFTY · ATM', Math.round(d.spot).toLocaleString('en-IN') + ' · ' + d.atm, 'var(--text-primary)') + '</div>';
            h += '<div style="margin-top:10px;padding:9px 12px;border-radius:10px;background:' + tb + ';color:' + tc + ';font-size:13px;font-weight:700;line-height:1.5">' + d.reading.text + '</div>';
            const ch = chart(d);
            h += '<div style="display:flex;gap:14px;flex-wrap:wrap;font-size:12px;margin:12px 0 4px;align-items:center">'
                + '<span><span style="display:inline-block;width:18px;height:3px;background:' + CE + ';vertical-align:middle"></span> Calls written (resistance)</span>'
                + '<span><span style="display:inline-block;width:18px;height:3px;background:' + PE + ';vertical-align:middle"></span> Puts written (support)</span>'
                + '<span style="color:var(--text-secondary)"><span style="display:inline-block;width:18px;border-top:1.5px dashed #94a3b8;vertical-align:middle"></span> Nifty (right scale)</span>'
                + '<span id="oiw-tip" style="margin-left:auto;color:var(--text-secondary);font-variant-numeric:tabular-nums">' + d.times[d.times.length - 1] + ' · CE ' + S(c) + ' · PE ' + S(p) + '</span></div>';
            h += '<div style="position:relative">' + ch.svg + '</div>';
            // strike table
            const td = 'padding:6px 8px;border-bottom:1px solid rgba(15,23,42,0.06);text-align:right;font-variant-numeric:tabular-nums';
            const cc = v => v === null || v === undefined ? 'var(--text-secondary)' : v > 0 ? 'inherit' : 'var(--text-secondary)';
            const nw = (box.clientWidth || 760) < 600, hideOi = nw ? ';display:none' : '';
            h += '<div style="overflow-x:auto;margin-top:12px"><table style="width:100%;border-collapse:collapse;font-size:12.5px"><thead><tr style="color:var(--text-secondary);font-size:11px">'
                + '<th style="' + td + hideOi + '">Call OI</th><th style="' + td + ';color:' + CE + '">Calls written' + (nw ? '' : ' today') + '</th><th style="' + td + ';text-align:center">Strike</th><th style="' + td + ';text-align:left;color:' + PE + '">Puts written' + (nw ? '' : ' today') + '</th><th style="' + td + ';text-align:left' + hideOi + '">Put OI</th></tr></thead><tbody>';
            const maxChg = Math.max(1, ...d.table.map(r => Math.max(Math.abs(r.ce_chg || 0), Math.abs(r.pe_chg || 0))));
            const bar = (v, col, side) => v ? '<span style="display:inline-block;height:6px;border-radius:3px;background:' + col + ';opacity:' + (v > 0 ? 0.8 : 0.3) + ';width:' + Math.round(Math.abs(v) / maxChg * (nw ? 28 : 60)) + 'px;vertical-align:middle;margin-' + side + ':6px"></span>' : '';
            d.table.forEach(r => {
                const a = r.atm ? ';background:rgba(79,70,229,0.06);font-weight:800' : '';
                h += '<tr><td style="' + td + a + hideOi + '">' + L(r.ce_oi) + '</td>'
                    + '<td style="' + td + a + ';color:' + cc(r.ce_chg) + '">' + bar(r.ce_chg, CE, 'right') + S(r.ce_chg) + '</td>'
                    + '<td style="' + td + a + ';text-align:center">' + r.strike + (r.atm ? ' <span style="font-size:10px;color:var(--text-accent)">ATM</span>' : '') + '</td>'
                    + '<td style="' + td + a + ';text-align:left;color:' + cc(r.pe_chg) + '">' + S(r.pe_chg) + bar(r.pe_chg, PE, 'left') + '</td>'
                    + '<td style="' + td + a + ';text-align:left' + hideOi + '">' + L(r.pe_oi) + '</td></tr>';
            });
            h += '</tbody></table></div>';
            h += '<div style="font-size:11px;color:var(--text-secondary);margin-top:8px;line-height:1.6">Figures are in shares (L = lakh). "Written today" = open interest now minus at the ' + d.baseline + '; a minus means positions were closed. '
                + 'Expiry ' + dS(d.expiry) + (d.same_contract ? ' (this week\'s expiry is also the monthly one)' : '') + '. '
                + (d.market_open ? 'Last reading ' + d.updated + '.' : 'Market closed — showing ' + (d.day ? dS(d.day) : '') + ' up to ' + d.updated + '.')
                + ' Live OI from Angel One; previous close from NSE\'s end-of-day F&amp;O file. Call writers usually defend strikes above the market (resistance), put writers strikes below it (support). Not a trading signal on its own.</div>';
            box.innerHTML = h + '</div>';
            wire();
            // hover read-out
            const svg = document.getElementById('oiw-svg'), hit = document.getElementById('oiw-hit');
            if (svg && hit && d.times.length > 1) {
                const move = (ev) => {
                    const r = svg.getBoundingClientRect(), px = (ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left;
                    const vx = px / r.width * ch.W;
                    const i = Math.max(0, Math.min(ch.n - 1, Math.round((vx - ch.pl) / ((ch.W - ch.pl - ch.pr) / (ch.n - 1)))));
                    const g = document.getElementById('oiw-hov'); g.style.display = '';
                    const xx = ch.x(i);
                    document.getElementById('oiw-hl').setAttribute('x1', xx); document.getElementById('oiw-hl').setAttribute('x2', xx);
                    const hc = document.getElementById('oiw-hc'), hp = document.getElementById('oiw-hp');
                    hc.setAttribute('cx', xx); hc.setAttribute('cy', ch.y(d.ce_writing[i])); hp.setAttribute('cx', xx); hp.setAttribute('cy', ch.y(d.pe_writing[i]));
                    document.getElementById('oiw-tip').innerHTML = d.times[i] + ' · Nifty ' + Math.round(d.spot_series[i]).toLocaleString('en-IN') + ' · <b style="color:' + CE + '">CE ' + S(d.ce_writing[i]) + '</b> · <b style="color:' + PE + '">PE ' + S(d.pe_writing[i]) + '</b>';
                };
                hit.addEventListener('mousemove', move); hit.addEventListener('touchmove', move, { passive: true });
                hit.addEventListener('mouseleave', () => { document.getElementById('oiw-hov').style.display = 'none'; });
            }
        };
        const wire = () => box.querySelectorAll('.oiw-t').forEach(b => b.addEventListener('click', () => { st.which = b.dataset.k; load(); }));
        const load = async () => {
            try { paint(await api.fetchOiWriters(st.which)); }
            catch (e) { if (document.getElementById('oiw-box')) { paint({ empty: true, message: 'Could not load: ' + e.message }); } }
        };
        paint(null);
        load();
        clearInterval(this._oiwTimer);
        this._oiwTimer = setInterval(() => { if (!document.getElementById('oiw-box')) return clearInterval(this._oiwTimer); if (!document.hidden) load(); }, 3 * 60 * 1000);
    },

    drawChart(canvasId, ohlcv) {
        const cc = document.getElementById(canvasId);
        if(!cc) return;
        
        // Scale for high DPI
        const dpr = window.devicePixelRatio || 1;
        const rect = cc.getBoundingClientRect();
        cc.width = rect.width * dpr;
        cc.height = rect.height * dpr;
        
        const ctx = cc.getContext('2d');
        ctx.scale(dpr, dpr);
        
        const W = rect.width, H = rect.height, PAD = {t:20, b:24, l:10, r:45};
        const n = ohlcv.length;
        if(n<2) return;
        
        const cW = W - PAD.l - PAD.r, cH = H - PAD.t - PAD.b;
        const slot = cW / n, bW = Math.max(1, slot * 0.55);
        
        let minP = Infinity, maxP = -Infinity;
        ohlcv.forEach(d => {
            minP = Math.min(minP, d.low, d.ema21, d.dma200||Infinity);
            maxP = Math.max(maxP, d.high, d.ema21, d.dma200||-Infinity);
        });
        const rng = maxP - minP || 1;
        
        const xOf = i => PAD.l + (i+0.5)*slot;
        const yOf = p => PAD.t + cH - ((p - minP)/rng)*cH;

        ctx.font = '10px monospace'; ctx.fillStyle = 'rgba(15,23,42,0.55)'; ctx.textAlign='left';
        
        // Horizontal grid lines
        for(let gi=0; gi<=5; gi++){
            let p = minP + (rng/5)*gi, y = yOf(p);
            ctx.strokeStyle='rgba(15,23,42,0.08)'; ctx.beginPath(); ctx.moveTo(PAD.l, y); ctx.lineTo(W-PAD.r, y); ctx.stroke();
            ctx.fillText(Math.round(p), W-PAD.r+5, y+3);
        }
        
        // Time labels
        ctx.textAlign='center';
        const step = Math.ceil(n/6);
        for(let gi=0; gi<n; gi+=step) {
            ctx.fillText(ohlcv[gi].date.substring(5), xOf(gi), H-5);
        }

        // Candles
        ohlcv.forEach((d,i)=>{
            const col = d.close >= d.open ? '#22c55e' : '#ef4444', x = xOf(i);
            ctx.strokeStyle = col; ctx.fillStyle = col;
            ctx.beginPath(); ctx.moveTo(x, yOf(d.high)); ctx.lineTo(x, yOf(d.low)); ctx.stroke();
            const t = Math.min(yOf(d.open), yOf(d.close)), h = Math.max(1, Math.abs(yOf(d.open) - yOf(d.close)));
            ctx.fillRect(x - bW/2, t, bW, h);
        });

        // EMA 21
        ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 1.5; ctx.setLineDash([]); ctx.beginPath();
        ohlcv.forEach((d,i) => i===0 ? ctx.moveTo(xOf(i), yOf(d.ema21)) : ctx.lineTo(xOf(i), yOf(d.ema21))); ctx.stroke();
        
        // DMA 200
        ctx.strokeStyle = '#6366f1'; ctx.lineWidth = 1.2; ctx.setLineDash([5,4]); ctx.beginPath();
        let s = false;
        ohlcv.forEach((d,i) => {
            if(!d.dma200) return;
            s ? ctx.lineTo(xOf(i), yOf(d.dma200)) : (ctx.moveTo(xOf(i), yOf(d.dma200)), s=true);
        }); ctx.stroke();
    }
};

// Start as soon as the page's HTML and our scripts are ready. (Waiting for window "load"
// also waited for the ad script, Google sign-in script, fonts and images to finish.)
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => app.init());
else app.init();
