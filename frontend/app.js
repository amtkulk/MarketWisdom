/*
 * Main Application Logic & Router
 */

const app = {
    VERSION: 'v128',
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
    PUBLIC_ROUTES: new Set(['home', 'global', 'heatmap', 'autosales', 'ipo', 'mf', 'war-news', 'about', 'contact', 'disclaimer']),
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
            btn.classList.toggle('nav-locked', !admin);
            btn.title = admin ? 'Admins only for now — hidden from other users' : 'Coming soon';
        });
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
        const a = (href, label) => '<a class="stk-link" href="' + href + '" target="_blank" rel="noopener" onclick="event.stopPropagation()">' + label + '</a>';
        if (opts.market === 'us')
            return '<span class="stk-links">' + a('https://www.tradingview.com/chart/?symbol=' + encodeURIComponent(t), 'Chart ↗') + '</span>';
        const bse = opts.exchange === 'BSE' || /^\d{6}$/.test(t);
        const tv = (bse ? 'BSE:' : 'NSE:') + encodeURIComponent(t.replace(/[^A-Z0-9]/g, '_'));   // TradingView: BAJAJ-AUTO → BAJAJ_AUTO, M&M → M_M
        return '<span class="stk-links">'
             + a('https://www.screener.in/company/' + encodeURIComponent(t) + '/', 'Screener ↗')
             + a('https://www.tradingview.com/chart/?symbol=' + tv, 'Chart ↗')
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
                this.renderReitsInvits(container);
                break;
            case 'war-news':
                this.renderWarNews(container);
                break;
            case 'telegram':
                this.renderTelegramFeed(container);
                break;
            case 'screener':
                this.renderScreener(container);
                break;
            case 'master':
                this.renderMasterScreener(container);
                break;
            case 'smallmid':
                this.renderSmallMidMasterScreener(container);
                break;
            case 'microcap':
                this.renderMicroCapScreener(container);
                break;
            case 'gems':
                this.renderHiddenGems(container);
                break;
            case 'wyckoff':
                this.renderWyckoff(container);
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
                this.renderMultibagger(container);
                break;
            case 'orders':                       // old link → Corporate Actions, Orders tab
                this.updateNavState('corp');
                this.renderOrders(container);
                break;
            case 'corp':
                this.renderCorp(container);
                break;
            case 'admin-users':
                this.renderAdminUsers(container);
                break;
            case 'admin-usage':
                this.renderAdminUsage(container);
                break;
            case 'autosales':
                this.renderAutoSales(container);
                break;
            case 'ipo':
                this.renderIpo(container);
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
                this.renderResults(container);
                break;
            case 'stock':
                this.renderStock(container);
                break;
            case 'overview':
                this.renderStockOverview(container);
                break;
            case 'action':
                this.renderStockAction(container);
                break;
            case 'chartink':
                this.renderChartink(container);
                break;
            case 'nifty':
                this.renderNifty(container);
                break;
            case 'fno':
                this.renderFnoDashboard(container);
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

    renderReitsInvits(container) {
        container.innerHTML = `
            <div style="margin-bottom:16px;display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:12px">
                <div>
                    <h2 style="font-size:22px;font-weight:800;color:var(--text-primary);margin-bottom:4px">🏢 REITs & InvITs</h2>
                    <p style="font-size:13px;color:var(--text-secondary);line-height:1.6">All exchange-listed REITs and InvITs: live price, upcoming and previous payouts, and the trusts' latest NSE filings. Payouts are picked up from the trust's own NSE filing as soon as it's announced (usually 4–6 days before the ex-date), and an alert shows on every page until you mark it Read. <b>Buy on or before the "buy by" date</b> to get the payout.</p>
                </div>
                <button class="btn" id="btn-refresh-reits" style="padding:8px 16px;font-size:13px">↻ Refresh</button>
            </div>
            <div id="reits-body"><div style="text-align:center;padding:40px"><div class="big-spinner"></div><div style="color:var(--text-secondary);font-size:13px">Loading REITs & InvITs…</div></div></div>
            <div style="text-align:center;margin-top:16px;font-size:11px;color:var(--text-secondary)">Dividend &amp; ex-date data is auto-fetched from NSE / Yahoo Finance and may occasionally be delayed or unavailable. Always confirm on the exchange before acting. Not investment advice.</div>
        `;

        const esc = (s) => String(s||'').replace(/[<>&]/g, c => ({'<':'&lt;','>':'&gt;','&':'&amp;'}[c]));
        const fmtDate = (iso) => {
            if (!iso) return '—';
            try { const d = new Date(iso + 'T00:00:00'); return d.toLocaleDateString('en-IN', {day:'2-digit', month:'short', year:'numeric'}); }
            catch(e) { return iso; }
        };
        const amt = (v) => { const x = Number(v); return Math.abs(x * 100 - Math.round(x * 100)) < 1e-9 ? x.toFixed(2) : String(x); };
        const daysTo = (iso) => {
            if (!iso) return null;
            const d = new Date(iso + 'T00:00:00'), now = new Date(); now.setHours(0,0,0,0);
            return Math.round((d - now) / 86400000);
        };

        const render = (data) => {
            const body = document.getElementById('reits-body');
            if (!body) return;
            const funds = (data && data.funds) || [];
            if (!funds.length) { body.innerHTML = '<div class="card" style="text-align:center;padding:36px;color:var(--text-secondary)">Could not load the REITs/InvITs list right now. Try Refresh in a moment.</div>'; return; }

            // Upcoming ex-dates banner (what will trigger alerts)
            const upcoming = funds.filter(f => f.next_ex_date).sort((a,b)=> a.next_ex_date < b.next_ex_date ? -1 : 1);
            let h = '';
            if (upcoming.length) {
                h += '<div class="card" style="border-left:4px solid var(--yellow);margin-bottom:16px;background:rgba(217,119,6,0.05)">';
                h += '<div style="font-weight:800;font-size:13px;color:var(--text-primary);margin-bottom:8px">💰 Upcoming Dividend Ex-Dates</div>';
                h += '<div style="display:grid;gap:6px">';
                upcoming.forEach(f => {
                    const dt = daysTo(f.next_ex_date);
                    const when = dt === 0 ? 'TODAY' : (dt > 0 ? 'in ' + dt + ' day' + (dt>1?'s':'') : '');
                    const bb = f.next_buy_by ? daysTo(f.next_buy_by) : null;
                    const buy = f.next_buy_by ? (bb < 0 ? '<span style="color:var(--text-secondary);font-weight:600">buy-by date passed</span>' : 'buy by <b>' + fmtDate(f.next_buy_by) + '</b>' + (bb === 0 ? ' (today)' : '')) : '';
                    h += '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:12.5px"><span><b style="color:var(--text-primary)">'+esc(f.symbol)+'</b>'+app.stockLinks(f.symbol)+' <span style="color:var(--text-secondary)">'+esc(f.name)+'</span></span><span style="color:var(--yellow);font-weight:700">ex-date '+fmtDate(f.next_ex_date)+(when?' · '+when:'')+(f.next_amount?' · ₹'+amt(f.next_amount)+'/unit':'')+(buy?' · '+buy:'')+'</span></div>';
                });
                h += '</div></div>';
            }

            // Group REIT vs InvIT
            ['REIT','InvIT'].forEach(kind => {
                const grp = funds.filter(f => f.type === kind);
                if (!grp.length) return;
                h += '<div style="font-size:12px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:var(--text-accent);margin:18px 0 10px">'+(kind==='REIT'?'🏢 REITs':'🛣️ InvITs')+' · '+grp.length+'</div>';
                h += '<div class="card" style="padding:0;overflow:hidden"><div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;min-width:820px">';
                h += '<thead><tr style="text-align:left">'
                   + '<th style="padding:10px 12px">Fund</th>'
                   + '<th style="padding:10px 12px;text-align:right">Price</th>'
                   + '<th style="padding:10px 12px;text-align:right">Next Ex-Date</th>'
                   + '<th style="padding:10px 12px;text-align:right">Amount</th>'
                   + '<th style="padding:10px 12px;text-align:right">Previous Ex-Date</th>'
                   + '<th style="padding:10px 12px">Latest Announcement</th></tr></thead><tbody>';
                grp.forEach(f => {
                    const latest = (f.dividends && f.dividends[0]) ? f.dividends[0] : null;
                    const exCol = f.next_ex_date ? 'var(--yellow)' : 'var(--text-secondary)';
                    h += '<tr style="border-top:1px solid rgba(15,23,42,0.06)">';
                    h += '<td style="padding:10px 12px"><div style="font-weight:800;color:var(--text-primary)">'+esc(f.symbol)+app.stockLinks(f.symbol)+'</div><div style="font-size:11px;color:var(--text-secondary)">'+esc(f.name)+'</div></td>';
                    h += '<td style="padding:10px 12px;text-align:right;font-weight:700">'+(f.price!=null?'₹'+Number(f.price).toLocaleString('en-IN'):'—')+'</td>';
                    let nx = '<div style="font-weight:700;color:'+exCol+'">'+fmtDate(f.next_ex_date)+'</div>';
                    if (f.next_ex_date) {
                        if (f.next_buy_by) nx += '<div style="font-size:11px;color:var(--text-primary);margin-top:2px">Buy by <b>'+fmtDate(f.next_buy_by)+'</b></div>';
                        if (f.next_announced) nx += '<div style="font-size:11px;color:var(--text-secondary)">Announced '+fmtDate(f.next_announced)+'</div>';
                    } else if (f.next_meeting) {
                        nx += '<div style="font-size:11px;color:var(--text-secondary);margin-top:2px;white-space:normal;max-width:170px;margin-left:auto">Board meets <b style="color:var(--text-primary)">'+fmtDate(f.next_meeting.date)+'</b>: payout usually announced then</div>';
                    }
                    h += '<td style="padding:10px 12px;text-align:right;white-space:nowrap">'+nx+'</td>';
                    h += '<td style="padding:10px 12px;text-align:right;font-weight:700">'+(f.next_amount!=null?'₹'+amt(f.next_amount):'—')+'</td>';
                    h += '<td style="padding:10px 12px;text-align:right;white-space:nowrap">'+(f.prev_ex_date?'<div>'+fmtDate(f.prev_ex_date)+'</div><div style="font-size:11.5px;color:var(--text-secondary)">'+(f.prev_amount!=null?'₹'+amt(f.prev_amount)+' / unit':'amount n/a')+'</div>':'—')+'</td>';
                    const fl = (f.filings && f.filings[0]) || null;
                    h += '<td style="padding:10px 12px;font-size:12px;color:var(--text-secondary);max-width:260px">'
                       + (fl ? esc(fl.subject || 'Announcement')+' <span style="opacity:.7">('+fmtDate(fl.date)+')</span>'+(fl.link?' <a href="'+esc(fl.link)+'" target="_blank" rel="noopener" style="color:var(--text-accent);font-weight:600;text-decoration:none">PDF ↗</a>':'')
                             : (latest?esc(latest.purpose)+' <span style="opacity:.7">('+fmtDate(latest.ex_date)+')</span>':'—'))+'</td>';
                    h += '</tr>';
                });
                h += '</tbody></table></div></div>';
            });
            h += '<div style="text-align:right;margin-top:10px;font-size:11px;color:var(--text-secondary);font-style:italic">As of '+esc((data&&data.timestamp)||'')+(data&&data.nse_updated_at?' · NSE filings read '+esc(data.nse_updated_at):'')+'</div>';
            h += '<div class="card" style="margin-top:14px;font-size:12.5px;color:var(--text-secondary);line-height:1.7"><b style="color:var(--text-primary)">How the dates work:</b> India settles trades in one day (T+1), so the <b>ex-date is the same as the record date</b>. To receive the payout you must hold the units at the end of the day <b>before</b> the ex-date: buy on or before the "buy by" date (if that day is an exchange holiday, buy one trading day earlier). Units bought on the ex-date don\'t get it. Trusts usually announce the payout with their quarterly results, 4–6 days ahead of the record date, so no site can know the exact date earlier than that. The board-meeting date shown in advance tells you when to expect it.</div>';
            body.innerHTML = h;
        };

        const load = async () => {
            const body = document.getElementById('reits-body');
            try { render(await api.fetchReitsInvits()); }
            catch (e) { if (body) body.innerHTML = '<div class="card" style="text-align:center;padding:30px;color:var(--text-secondary)">Could not load: '+e.message+'</div>'; }
        };
        const rb = document.getElementById('btn-refresh-reits');
        if (rb) rb.addEventListener('click', load);
        load();
    },

    renderWarNews(container) {
        container.innerHTML = `
            <div style="margin-bottom:20px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px;">
                <div>
                    <h2 style="font-size:22px;font-weight:800;color:var(--text-primary);margin-bottom:4px">📰 War News — Live</h2>
                    <p style="font-size:13px;color:var(--text-secondary)">Latest headlines · US-Iran-Middle East and Russia-Ukraine</p>
                </div>
                <button id="btn-refresh-warnews" class="btn" style="padding:8px 16px;font-size:13px;">🔄 Refresh</button>
            </div>
            <div id="warnews-content">
                <div class="card" style="text-align:center;padding:40px">
                    <div class="big-spinner"></div>
                    <div style="color:var(--text-accent);font-weight:600">Fetching latest headlines...</div>
                </div>
            </div>
        `;

        const esc = (s) => String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');

        const load = async () => {
            const content = document.getElementById('warnews-content');
            content.innerHTML = `<div class="card" style="text-align:center;padding:40px"><div class="big-spinner"></div><div style="color:var(--text-accent);font-weight:600">Fetching latest headlines...</div></div>`;
            try {
                const data = await api.fetchWarNews();
                const conflicts = (data && data.conflicts) || [];
                const hasAny = conflicts.some(c => (c.items || []).length > 0);
                if (!hasAny) {
                    content.innerHTML = `<div class="card" style="text-align:center;padding:40px;color:var(--text-secondary)">No live headlines right now — try Refresh in a moment.</div>`;
                    return;
                }

                let html = '<div class="two-col">';
                conflicts.forEach(c => {
                    const items = c.items || [];
                    html += `<div class="card" style="border-top:4px solid ${c.color}; display:block; width:100%; align-self:start;">
                        <div class="section-title" style="color:${c.color}; display:flex; align-items:center; gap:8px;">
                            ${c.flag || '📰'} ${esc(c.title)}
                            <span style="margin-left:auto; font-size:11px; font-weight:600; color:var(--text-secondary)">${items.length} stories</span>
                        </div>
                        <div style="display:flex;flex-direction:column;gap:14px;margin-top:12px;">`;
                    if (items.length === 0) {
                        html += `<div style="color:var(--text-secondary);font-size:13px">No recent headlines.</div>`;
                    }
                    items.forEach(n => {
                        const ta = n.time_ago || '';
                        const fresh = ta === 'just now' || ta.endsWith('m ago') || ta === '1h ago';
                        const ago = ta ? `<span style="font-size:11px;font-weight:700;color:${fresh ? 'var(--green)' : 'var(--text-secondary)'}">${fresh ? '🟢 ' : ''}${esc(ta)}</span>` : '<span></span>';
                        const headline = n.link
                            ? `<a href="${esc(n.link)}" target="_blank" rel="noopener" style="color:var(--text-primary);text-decoration:none">${esc(n.headline)}</a>`
                            : esc(n.headline);
                        html += `
                            <div style="padding-bottom:12px;border-bottom:1px solid rgba(15,23,42,0.06)">
                                <div style="display:flex;justify-content:space-between;gap:8px;align-items:baseline;margin-bottom:5px">
                                    ${ago}
                                    <span style="font-size:10px;color:var(--text-secondary)">${esc(n.date)}</span>
                                </div>
                                <div style="font-size:14px;font-weight:700;line-height:1.45;margin-bottom:6px">${headline}</div>
                                <div style="font-size:11px;font-weight:700;color:var(--text-accent)">${esc(n.source)}</div>
                            </div>`;
                    });
                    html += `</div></div>`;
                });
                html += '</div>';
                html += `<div style="text-align:right; margin-top:12px; font-size:11px; color:var(--text-secondary); font-style:italic;">Live from Google News • Updated: ${esc(data.updated || '')}</div>`;
                content.innerHTML = html;
            } catch (err) {
                content.innerHTML = `<div class="card" style="text-align:center; padding:40px; border-color:var(--red);">
                    <div style="font-size:40px; margin-bottom:16px;">⚠️</div>
                    <div style="color:var(--red); font-weight:800; font-size:18px;">Failed to load War News</div>
                    <div style="color:var(--text-secondary); margin-top:8px;">${esc(err.message)}</div>
                </div>`;
            }
        };

        const refreshBtn = document.getElementById('btn-refresh-warnews');
        if (refreshBtn) refreshBtn.addEventListener('click', load);

        load();
    },

    renderTelegramFeed(container) {
        container.innerHTML = `
            <div style="margin-bottom:24px; display:flex; justify-content:space-between; align-items:center;">
                <div>
                    <h2 style="font-size:22px;font-weight:800;color:var(--text-primary);margin-bottom:4px">💬 Telegram Feed</h2>
                    <p style="font-size:13px;color:var(--text-secondary)">Live updates from our official Telegram channel.</p>
                </div>
                <button id="btn-refresh-telegram" class="btn" style="background:#2AABEE;color:white;padding:8px 16px;font-size:13px;border-radius:24px;">🔄 Refresh Feed</button>
            </div>
            <div id="telegram-content">
                <div class="card" style="text-align:center;padding:40px">
                    <div class="big-spinner"></div>
                    <div style="color:#2AABEE;font-weight:600;margin-top:16px;">Loading Telegram Messages...</div>
                </div>
            </div>
        `;

        const load = async () => {
            const content = document.getElementById('telegram-content');
            try {
                const data = await api.fetchTelegramFeed();
                if (data.error) throw new Error(data.error);
                
                if (!data.messages || data.messages.length === 0) {
                    content.innerHTML = `<div class="card" style="text-align:center;padding:40px;color:var(--text-secondary)">No recent messages found.</div>`;
                    return;
                }

                let html = '<div style="display:flex; flex-direction:column; gap:16px; max-width:700px; margin:0 auto;">';
                data.messages.forEach(msg => {
                    html += `
                        <div class="card" style="border-left: 4px solid #2AABEE; padding:16px;">
                            <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:8px;">
                                <div style="font-weight:700; color:#2AABEE;">Market Wisdom</div>
                                <div style="font-size:11px; color:var(--text-secondary);">${msg.timestamp.replace('+00:00', '')}</div>
                            </div>
                            <div style="font-size:14px; line-height:1.6; color:var(--text-primary); white-space:pre-wrap;">${msg.text}</div>
                            ${msg.link ? `<div style="margin-top:12px;text-align:right;"><a href="${msg.link}" target="_blank" style="font-size:12px; color:#2AABEE; text-decoration:none;">View on Telegram →</a></div>` : ''}
                        </div>
                    `;
                });
                html += '</div>';
                html += `<div style="text-align:center; margin-top:20px; font-size:11px; color:var(--text-secondary); font-style:italic;">Last Refreshed: ${data.fetch_time}</div>`;
                content.innerHTML = html;
            } catch (err) {
                content.innerHTML = `<div class="card" style="text-align:center; padding:40px; border-color:var(--red);">
                    <div style="font-size:40px; margin-bottom:16px;">⚠️</div>
                    <div style="color:var(--red); font-weight:800; font-size:18px;">Failed to load Telegram Feed</div>
                    <div style="color:var(--text-secondary); margin-top:8px;">${err.message}</div>
                </div>`;
            }
        };

        const refreshBtn = document.getElementById('btn-refresh-telegram');
        if (refreshBtn) refreshBtn.addEventListener('click', () => {
            document.getElementById('telegram-content').innerHTML = '<div class="card" style="text-align:center;padding:40px"><div class="big-spinner"></div></div>';
            load();
        });

        load();
    },

    renderScreener(container) {
        container.innerHTML = `
            <div style="margin-bottom:24px">
                <h2 style="font-size:22px;font-weight:800;color:var(--text-primary);margin-bottom:4px">📊 Stock Screener</h2>
                <p style="font-size:13px;color:var(--text-secondary)">Scan Nifty 500 or S&P 500 · P/E < 20 · Volume > 2x · RSI > 50</p>
            </div>
            <div class="card" style="margin-bottom:20px;display:flex;gap:12px;flex-wrap:wrap;align-items:center;">
                <label style="font-size:14px;font-weight:600;">Market:</label>
                <button id="btn-mkt-india" class="btn screener-mkt-btn active-mkt" style="padding:8px 20px;font-size:13px;" data-market="india">🇮🇳 Nifty 500</button>
                <button id="btn-mkt-us" class="btn screener-mkt-btn" style="padding:8px 20px;font-size:13px;background:var(--bg-card);color:var(--text-secondary);border:1px solid var(--border-color);" data-market="us">🇺🇸 S&P 500</button>
                <div style="flex:1"></div>
                <button id="btn-scan" class="btn" style="background:var(--accent-color);color:white;padding:10px 24px;font-size:14px;font-weight:700;">🔍 Scan Now</button>
            </div>
            <div class="card" style="margin-bottom:16px;padding:12px 16px;background:rgba(129,140,248,0.06);border-color:rgba(129,140,248,0.15);display:flex;gap:24px;flex-wrap:wrap;font-size:12px;color:var(--text-secondary);">
                <span><b style="color:var(--text-primary)">Filters:</b></span>
                <span>P/E < 20</span><span>Volume > 2x 20d Avg</span><span>RSI(14) > 50</span><span>🏆 Ranked by Score</span>
            </div>
            <div id="screener-status-bar" style="display:none"></div>
            <div id="screener-result"><div style="text-align:center;padding:30px;color:var(--text-secondary)"><div class="spinner"></div></div></div>

            <div id="screener-next-wrap" style="margin-top:36px">
                <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;margin-bottom:14px">
                    <div>
                        <h3 style="font-size:18px;font-weight:800;color:var(--text-primary);margin-bottom:2px">🔭 Nifty 501-1000</h3>
                        <p style="font-size:12px;color:var(--text-secondary)">Same filters, on stocks beyond the top 500 (Total Market + Microcap, minus Nifty 500).</p>
                    </div>
                    <button id="btn-scan-next" class="btn" style="background:var(--accent-color);color:white;padding:10px 24px;font-size:14px;font-weight:700;">🔍 Scan Now</button>
                </div>
                <div id="screener-next-status-bar" style="display:none"></div>
                <div id="screener-next-result"><div style="text-align:center;padding:30px;color:var(--text-secondary)"><div class="spinner"></div></div></div>
            </div>
        `;
        const self = this;
        let selectedMarket = 'india';
        let pollTimer = null;
        let pollTimerNext = null;

        // ───────── Main table (Nifty 500 / S&P 500 toggle) ─────────
        const loadLastResults = async (market) => {
            const resDiv = document.getElementById('screener-result');
            if(!resDiv) return;
            try {
                const data = await api.getScreenerResults(market);
                if(data.empty){
                    resDiv.innerHTML='<div class="card" style="text-align:center;padding:40px;border-color:rgba(129,140,248,0.2)"><div style="font-size:40px;margin-bottom:16px">📊</div><div style="color:var(--text-accent);font-weight:800;font-size:16px">No previous scan results</div><div style="color:var(--text-secondary);margin-top:8px">Click <b>Scan Now</b> to run your first scan. You can navigate away and results will be saved.</div></div>';
                } else { resDiv.innerHTML = self.screenerTableHTML(data, market); }
            } catch(e) { resDiv.innerHTML='<div class="card" style="text-align:center;padding:20px;color:var(--text-secondary)">Could not load previous results.</div>'; }
            try {
                const st = await api.getScreenerStatus(market);
                if(st.status==='running') startPolling(market);
            } catch(e){}
        };

        const startPolling = (market) => {
            if(pollTimer) clearInterval(pollTimer);
            const btn=document.getElementById('btn-scan');
            const bar=document.getElementById('screener-status-bar');
            if(btn){btn.disabled=true;btn.innerHTML='<span class="spinner" style="vertical-align:middle;margin-right:6px"></span> Scanning...';}
            if(bar){bar.style.display='block';bar.innerHTML='<div class="card" style="padding:12px 16px;background:rgba(16,185,129,0.08);border-color:rgba(16,185,129,0.2);display:flex;align-items:center;gap:12px;margin-bottom:16px"><span class="spinner"></span><span style="color:var(--green);font-weight:600">Background scan running... You can navigate away. Results will be saved.</span></div>';}
            pollTimer = setInterval(async()=>{
                try {
                    const st = await api.getScreenerStatus(market);
                    if(st.status==='done'){
                        clearInterval(pollTimer);pollTimer=null;
                        if(btn){btn.disabled=false;btn.innerHTML='🔍 Scan Now';}
                        if(bar) bar.style.display='none';
                        loadLastResults(market);
                    } else if(st.status==='error'){
                        clearInterval(pollTimer);pollTimer=null;
                        if(btn){btn.disabled=false;btn.innerHTML='🔍 Scan Now';}
                        if(bar){bar.style.display='block';bar.innerHTML='<div class="card" style="padding:12px 16px;border-color:var(--red);margin-bottom:16px"><span style="color:var(--red);font-weight:600">Scan failed: '+(st.error||'Unknown error')+'</span></div>';}
                    }
                } catch(e){}
            }, 5000);
        };

        // ───────── Second table (Nifty 501-1000) ─────────
        const NEXT = 'india_next500';
        const loadNext = async () => {
            const el = document.getElementById('screener-next-result');
            if(!el) return;
            try {
                const data = await api.getScreenerResults(NEXT);
                if(data.empty){
                    el.innerHTML='<div class="card" style="text-align:center;padding:40px;border-color:rgba(129,140,248,0.2)"><div style="font-size:40px;margin-bottom:16px">🔭</div><div style="color:var(--text-accent);font-weight:800;font-size:16px">No previous scan results</div><div style="color:var(--text-secondary);margin-top:8px">Click <b>Scan Now</b> above to scan the 501-1000 universe. This set is larger, so the first scan can take a little longer. Results are saved.</div></div>';
                } else { el.innerHTML = self.screenerTableHTML(data, NEXT); }
            } catch(e) { el.innerHTML='<div class="card" style="text-align:center;padding:20px;color:var(--text-secondary)">Could not load previous results.</div>'; }
            try {
                const st = await api.getScreenerStatus(NEXT);
                if(st.status==='running') startPollingNext();
            } catch(e){}
        };

        const startPollingNext = () => {
            if(pollTimerNext) clearInterval(pollTimerNext);
            const btn=document.getElementById('btn-scan-next');
            const bar=document.getElementById('screener-next-status-bar');
            if(btn){btn.disabled=true;btn.innerHTML='<span class="spinner" style="vertical-align:middle;margin-right:6px"></span> Scanning...';}
            if(bar){bar.style.display='block';bar.innerHTML='<div class="card" style="padding:12px 16px;background:rgba(16,185,129,0.08);border-color:rgba(16,185,129,0.2);display:flex;align-items:center;gap:12px;margin-bottom:16px"><span class="spinner"></span><span style="color:var(--green);font-weight:600">Scanning Nifty 501-1000... You can navigate away. Results will be saved.</span></div>';}
            pollTimerNext = setInterval(async()=>{
                try {
                    const st = await api.getScreenerStatus(NEXT);
                    if(st.status==='done'){
                        clearInterval(pollTimerNext);pollTimerNext=null;
                        if(btn){btn.disabled=false;btn.innerHTML='🔍 Scan Now';}
                        if(bar) bar.style.display='none';
                        loadNext();
                    } else if(st.status==='error'){
                        clearInterval(pollTimerNext);pollTimerNext=null;
                        if(btn){btn.disabled=false;btn.innerHTML='🔍 Scan Now';}
                        if(bar){bar.style.display='block';bar.innerHTML='<div class="card" style="padding:12px 16px;border-color:var(--red);margin-bottom:16px"><span style="color:var(--red);font-weight:600">Scan failed: '+(st.error||'Unknown error')+'</span></div>';}
                    }
                } catch(e){}
            }, 5000);
        };

        // ───────── Toggle: 501-1000 table only applies to India ─────────
        document.querySelectorAll('.screener-mkt-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                selectedMarket = btn.dataset.market;
                document.querySelectorAll('.screener-mkt-btn').forEach(b => {
                    b.style.background='var(--bg-card)';b.style.color='var(--text-secondary)';
                    b.style.border='1px solid var(--border-color)';b.classList.remove('active-mkt');
                });
                btn.style.background='';btn.style.color='';btn.style.border='';btn.classList.add('active-mkt');
                loadLastResults(selectedMarket);
                const wrap = document.getElementById('screener-next-wrap');
                if(selectedMarket==='us'){
                    if(wrap) wrap.style.display='none';
                } else {
                    if(wrap) wrap.style.display='block';
                    loadNext();
                }
            });
        });

        document.getElementById('btn-scan').addEventListener('click', async()=>{
            try { await api.startScreenerScan(selectedMarket); startPolling(selectedMarket); }
            catch(err) { alert('Failed to start scan: '+err.message); }
        });
        document.getElementById('btn-scan-next').addEventListener('click', async()=>{
            try { await api.startScreenerScan(NEXT); startPollingNext(); }
            catch(err) { alert('Failed to start scan: '+err.message); }
        });

        loadLastResults(selectedMarket);
        loadNext();   // India is the default market, so show the 501-1000 table too
    },

    screenerTableHTML(data, market) {
        const cur = market === 'us' ? '$' : '₹';
        let h = '<div style="display:flex;gap:16px;flex-wrap:wrap;margin-bottom:20px">';
        h += '<div class="card" style="flex:1;min-width:130px;text-align:center;padding:16px;border-left:4px solid var(--accent-color)"><div style="font-size:11px;color:var(--text-secondary);text-transform:uppercase">Market</div><div style="font-size:20px;font-weight:800;margin-top:6px">'+data.market+'</div></div>';
        h += '<div class="card" style="flex:1;min-width:130px;text-align:center;padding:16px;border-left:4px solid #818cf8"><div style="font-size:11px;color:var(--text-secondary);text-transform:uppercase">Scanned</div><div style="font-size:20px;font-weight:800;color:var(--text-accent);margin-top:6px">'+data.total_scanned+'</div></div>';
        h += '<div class="card" style="flex:1;min-width:130px;text-align:center;padding:16px;border-left:4px solid var(--green)"><div style="font-size:11px;color:var(--text-secondary);text-transform:uppercase">Passed</div><div style="font-size:20px;font-weight:800;color:var(--green);margin-top:6px">'+data.total_passed+'</div></div>';
        h += '<div class="card" style="flex:1;min-width:130px;text-align:center;padding:16px;border-left:4px solid var(--yellow)"><div style="font-size:11px;color:var(--text-secondary);text-transform:uppercase">Time</div><div style="font-size:20px;font-weight:800;color:var(--yellow);margin-top:6px">'+data.scan_time_seconds+'s</div></div>';
        h += '</div>';
        if(data.results && data.results.length>0){
            h+='<div class="card" style="padding:0;overflow:hidden"><div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">';
            h+='<thead><tr style="background:rgba(15,23,42,0.06);text-align:left">';
            h+='<th style="padding:14px 12px;color:var(--text-secondary);font-size:11px;text-transform:uppercase;width:40px">#</th>';
            h+='<th style="padding:14px 12px;color:var(--text-secondary);font-size:11px;text-transform:uppercase">Ticker</th>';
            h+='<th style="padding:14px 12px;color:var(--text-secondary);font-size:11px;text-transform:uppercase;text-align:right">Price</th>';
            h+='<th style="padding:14px 12px;color:var(--text-secondary);font-size:11px;text-transform:uppercase;text-align:right">P/E</th>';
            h+='<th style="padding:14px 12px;color:var(--text-secondary);font-size:11px;text-transform:uppercase;text-align:right">Vol Ratio</th>';
            h+='<th style="padding:14px 12px;color:var(--text-secondary);font-size:11px;text-transform:uppercase;text-align:right">RSI</th>';
            h+='<th style="padding:14px 12px;color:var(--text-secondary);font-size:11px;text-transform:uppercase;text-align:right">Score</th>';
            h+='</tr></thead><tbody>';
            data.results.forEach((s,i)=>{
                const r=i+1;
                const bg=r<=3?'background:rgba(16,185,129,0.08);':'';
                const re=r===1?'🥇':r===2?'🥈':r===3?'🥉':r;
                const vc=s.vol_ratio>=5?'var(--red)':s.vol_ratio>=3?'var(--yellow)':'var(--green)';
                const rc=s.rsi>=70?'var(--red)':s.rsi>=60?'var(--yellow)':'var(--green)';
                const sc=s.score>=60?'var(--green)':s.score>=40?'var(--yellow)':'var(--text-secondary)';
                h+='<tr style="border-bottom:1px solid rgba(15,23,42,0.06);'+bg+'">';
                h+='<td style="padding:14px 12px;font-weight:800;font-size:14px">'+re+'</td>';
                h+='<td style="padding:14px 12px;font-weight:800;color:var(--text-primary);font-size:14px">'+s.ticker+app.stockLinks(s.ticker, {market})+'</td>';
                h+='<td style="padding:14px 12px;text-align:right;font-weight:700;font-size:14px">'+cur+s.price.toLocaleString()+'</td>';
                h+='<td style="padding:14px 12px;text-align:right;color:var(--green);font-weight:600">'+s.pe+'</td>';
                h+='<td style="padding:14px 12px;text-align:right"><span style="background:'+vc+'20;color:'+vc+';padding:3px 8px;border-radius:10px;font-size:11px;font-weight:700">'+s.vol_ratio+'x</span></td>';
                h+='<td style="padding:14px 12px;text-align:right;color:'+rc+';font-weight:700">'+s.rsi+'</td>';
                h+='<td style="padding:14px 12px;text-align:right"><div style="display:flex;align-items:center;justify-content:flex-end;gap:8px"><div style="width:60px;height:6px;background:rgba(15,23,42,0.08);border-radius:3px;overflow:hidden"><div style="width:'+Math.min(s.score,100)+'%;height:100%;background:'+sc+';border-radius:3px"></div></div><span style="font-weight:800;color:'+sc+';font-size:13px">'+s.score+'</span></div></td>';
                h+='</tr>';
            });
            h+='</tbody></table></div></div>';
        } else {
            h+='<div class="card" style="text-align:center;padding:40px;border-color:var(--yellow)"><div style="font-size:40px;margin-bottom:16px">🔍</div><div style="color:var(--yellow);font-weight:800">No stocks passed all filters</div><div style="color:var(--text-secondary);margin-top:8px">Try during market hours.</div></div>';
        }
        h+='<div style="text-align:right;margin-top:16px;font-size:11px;color:var(--text-secondary);font-style:italic">Last scanned: '+data.timestamp+'</div>';
        return h;
    },

    renderMasterScreener(container, opts) {
        opts = opts || {};
        const MKT      = opts.market      || 'india_master';
        const TITLE    = opts.title       || 'Master Screener — Nifty 1000';
        const SUBTITLE = opts.subtitle    || 'One composite score from 12 technical + fundamental checks · daily &amp; weekly candles · Top 10 ranked';
        const HELP     = opts.help        || 'Scans ~1000 stocks with 1 year of data — the first run takes <b style="color:var(--text-primary)">2–5 minutes</b>. You can navigate away; results are saved.';
        const BTN      = opts.btnLabel    || '🏆 Run Master Scan';
        const SCAN_MSG = opts.scanMsg     || 'Scanning ~1000 stocks';
        const EMPTY    = opts.emptyBody   || 'Click <b>Run Master Scan</b> to rank the Nifty 1000. Run it once or twice a day, or weekly — results update with the market.';
        const GATE     = opts.gateNote    || 'Hard gate before scoring: price &gt; 200-DMA <i>and</i> weekly close &gt; 30-week MA <i>and</i> tradeable liquidity.';
        const SHOWMCAP = !!opts.showMcap;
        const idResult = 'master-result-' + MKT;
        const idStatus = 'master-status-' + MKT;
        const idBtn    = 'btn-scan-' + MKT;
        container.innerHTML = `
            <div style="margin-bottom:20px">
                <h2 style="font-size:22px;font-weight:800;color:var(--text-primary);margin-bottom:4px">${TITLE}</h2>
                <p style="font-size:13px;color:var(--text-secondary)">${SUBTITLE}</p>
            </div>
            <div class="two-col" style="align-items:start;margin-bottom:16px">
                <div class="card" style="border-top:3px solid #818cf8">
                    <div style="font-weight:800;font-size:14px;margin-bottom:10px;color:var(--text-accent)">📐 Technical — 60 pts</div>
                    <div style="font-size:12.5px;color:var(--text-secondary);line-height:2">
                        Trend stack: Price &gt; 50-DMA &gt; 200-DMA <b style="color:var(--text-primary)">(16)</b><br>
                        Weekly close &gt; 30-week MA <b style="color:var(--text-primary)">(8)</b><br>
                        Daily RSI in the 50–70 power zone <b style="color:var(--text-primary)">(8)</b><br>
                        Weekly RSI &gt; 50 <b style="color:var(--text-primary)">(6)</b><br>
                        MACD above its signal line <b style="color:var(--text-primary)">(6)</b><br>
                        Outperforming Nifty over 6 months <b style="color:var(--text-primary)">(8)</b><br>
                        Within 15% of the 52-week high <b style="color:var(--text-primary)">(8)</b>
                    </div>
                </div>
                <div class="card" style="border-top:3px solid #fbbf24">
                    <div style="font-weight:800;font-size:14px;margin-bottom:10px;color:var(--yellow)">🧮 Fundamental — 40 pts <span style="font-weight:500;font-size:11px;color:var(--text-secondary)">(Screener.in, top 40 only)</span></div>
                    <div style="font-size:12.5px;color:var(--text-secondary);line-height:2">
                        ROE ≥ 20% <b style="color:var(--text-primary)">(10)</b> · ROCE ≥ 20% <b style="color:var(--text-primary)">(10)</b><br>
                        5-yr Sales CAGR ≥ 15% <b style="color:var(--text-primary)">(8)</b><br>
                        5-yr Profit CAGR ≥ 15% <b style="color:var(--text-primary)">(8)</b><br>
                        P/E ≤ 25 (valuation sanity) <b style="color:var(--text-primary)">(4)</b><br>
                        <span style="font-size:11.5px">${GATE}</span>
                    </div>
                </div>
            </div>
            <div class="card" style="margin-bottom:16px;display:flex;gap:12px;flex-wrap:wrap;align-items:center;">
                <div style="font-size:12px;color:var(--text-secondary)">${HELP}</div>
                <div style="flex:1"></div>
                <button id="${idBtn}" class="btn" style="background:var(--accent-color);color:white;padding:10px 24px;font-size:14px;font-weight:700;">${BTN}</button>
            </div>
            <div id="${idStatus}" style="display:none"></div>
            <div id="${idResult}"><div style="text-align:center;padding:30px;color:var(--text-secondary)"><div class="spinner"></div></div></div>
            <div style="text-align:center;margin-top:18px;font-size:11px;color:var(--text-secondary)">A high score means the stock currently passes more of the checks above — it is a screening aid, not investment advice. Do your own research before investing.</div>
        `;
        let pollTimer = null;

        const fmt = (v, suf='') => (v === null || v === undefined) ? '—' : v + suf;

        const renderResults = (data) => {
            const el = document.getElementById(idResult);
            if (!el) return;
            let h = '<div style="display:flex;gap:16px;flex-wrap:wrap;margin-bottom:20px">';
            h += '<div class="card" style="flex:1;min-width:130px;text-align:center;padding:16px;border-left:4px solid var(--accent-color)"><div style="font-size:11px;color:var(--text-secondary);text-transform:uppercase">Universe</div><div style="font-size:20px;font-weight:800;margin-top:6px">'+data.market+'</div></div>';
            h += '<div class="card" style="flex:1;min-width:130px;text-align:center;padding:16px;border-left:4px solid #818cf8"><div style="font-size:11px;color:var(--text-secondary);text-transform:uppercase">Scanned</div><div style="font-size:20px;font-weight:800;color:var(--text-accent);margin-top:6px">'+data.total_scanned+'</div></div>';
            h += '<div class="card" style="flex:1;min-width:130px;text-align:center;padding:16px;border-left:4px solid var(--green)"><div style="font-size:11px;color:var(--text-secondary);text-transform:uppercase">Passed Gate</div><div style="font-size:20px;font-weight:800;color:var(--green);margin-top:6px">'+data.total_passed+'</div></div>';
            h += '<div class="card" style="flex:1;min-width:130px;text-align:center;padding:16px;border-left:4px solid var(--yellow)"><div style="font-size:11px;color:var(--text-secondary);text-transform:uppercase">Time</div><div style="font-size:20px;font-weight:800;color:var(--yellow);margin-top:6px">'+data.scan_time_seconds+'s</div></div>';
            h += '</div>';
            if (data.results && data.results.length) {
                h += '<div class="card" style="padding:0;overflow:hidden"><div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;min-width:900px">';
                h += '<thead><tr style="background:rgba(15,23,42,0.06);text-align:left">';
                const cols = ['#','Ticker','Price'].concat(SHOWMCAP ? ['MCap ₹Cr'] : []).concat(['Score','Tech','Fund','RSI D/W','RS 6m','52WH Δ','ROE','ROCE','Sales 5y','Profit 5y','P/E']);
                cols.forEach((c,i)=>{
                    h += '<th style="padding:12px 10px;color:var(--text-secondary);font-size:11px;text-transform:uppercase;'+(i>1?'text-align:right':'')+'">'+c+'</th>';
                });
                h += '</tr></thead><tbody>';
                data.results.forEach(s => {
                    const bg = s.rank <= 3 ? 'background:rgba(16,185,129,0.08);' : '';
                    const medal = s.rank===1?'🥇':s.rank===2?'🥈':s.rank===3?'🥉':s.rank;
                    const sc = s.score>=75?'var(--green)':s.score>=55?'var(--yellow)':'var(--text-secondary)';
                    const rsCol = (s.rs_6m||0) >= 0 ? 'var(--green)' : 'var(--red)';
                    h += '<tr style="border-bottom:1px solid rgba(15,23,42,0.06);'+bg+'">';
                    h += '<td style="padding:12px 10px;font-weight:800">'+medal+'</td>';
                    h += '<td style="padding:12px 10px;font-weight:800;color:var(--text-primary)">'+s.ticker+(s.macd_bull?' <span title="MACD bullish" style="font-size:10px">📈</span>':'')+app.stockLinks(s.ticker)+'</td>';
                    h += '<td style="padding:12px 10px;text-align:right;font-weight:700">₹'+Number(s.price).toLocaleString("en-IN")+'</td>';
                    if (SHOWMCAP) h += '<td style="padding:12px 10px;text-align:right;color:var(--text-secondary);font-weight:600">'+fmt(s.mcap)+'</td>';
                    h += '<td style="padding:12px 10px;text-align:right"><div style="display:flex;align-items:center;justify-content:flex-end;gap:8px"><div style="width:56px;height:6px;background:rgba(15,23,42,0.08);border-radius:3px;overflow:hidden"><div style="width:'+Math.min(s.score,100)+'%;height:100%;background:'+sc+'"></div></div><b style="color:'+sc+'">'+s.score+'</b></div></td>';
                    h += '<td style="padding:12px 10px;text-align:right;color:var(--text-accent);font-weight:600">'+s.tech_score+'</td>';
                    h += '<td style="padding:12px 10px;text-align:right;color:var(--yellow);font-weight:600">'+s.fund_score+'</td>';
                    h += '<td style="padding:12px 10px;text-align:right">'+fmt(s.rsi_d)+' / '+fmt(s.rsi_w)+'</td>';
                    h += '<td style="padding:12px 10px;text-align:right;color:'+rsCol+';font-weight:600">'+fmt(s.rs_6m,'%')+'</td>';
                    h += '<td style="padding:12px 10px;text-align:right">-'+fmt(s.dist_52wh,'%')+'</td>';
                    h += '<td style="padding:12px 10px;text-align:right">'+fmt(s.roe,'%')+'</td>';
                    h += '<td style="padding:12px 10px;text-align:right">'+fmt(s.roce,'%')+'</td>';
                    h += '<td style="padding:12px 10px;text-align:right">'+fmt(s.sales_g,'%')+'</td>';
                    h += '<td style="padding:12px 10px;text-align:right">'+fmt(s.profit_g,'%')+'</td>';
                    h += '<td style="padding:12px 10px;text-align:right">'+fmt(s.pe)+'</td>';
                    h += '</tr>';
                });
                h += '</tbody></table></div></div>';
            } else {
                h += '<div class="card" style="text-align:center;padding:40px;border-color:var(--yellow)"><div style="font-size:40px;margin-bottom:16px">🏆</div><div style="color:var(--yellow);font-weight:800">No stocks passed the gate</div><div style="color:var(--text-secondary);margin-top:8px">In weak markets few names trade above their 200-DMA and 30-week MA. Try again another day.</div></div>';
            }
            h += '<div style="text-align:right;margin-top:14px;font-size:11px;color:var(--text-secondary);font-style:italic">Last scanned: '+(data.timestamp||'')+'</div>';
            el.innerHTML = h;
        };

        const startPolling = () => {
            if (pollTimer) clearInterval(pollTimer);
            const btn = document.getElementById(idBtn);
            const bar = document.getElementById(idStatus);
            if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner" style="vertical-align:middle;margin-right:6px"></span> ' + SCAN_MSG + '...'; }
            if (bar) { bar.style.display='block'; bar.innerHTML = '<div class="card" style="padding:12px 16px;background:rgba(16,185,129,0.08);border-color:rgba(16,185,129,0.2);display:flex;align-items:center;gap:12px;margin-bottom:16px"><span class="spinner"></span><span style="color:var(--green);font-weight:600">' + SCAN_MSG + ' (2–5 min)... You can navigate away. Results will be saved.</span></div>'; }
            pollTimer = setInterval(async () => {
                try {
                    const st = await api.getScreenerStatus(MKT);
                    if (st.status === 'done') {
                        clearInterval(pollTimer); pollTimer = null;
                        if (btn) { btn.disabled = false; btn.innerHTML = BTN; }
                        if (bar) bar.style.display = 'none';
                        loadLast();
                    } else if (st.status === 'error') {
                        clearInterval(pollTimer); pollTimer = null;
                        if (btn) { btn.disabled = false; btn.innerHTML = BTN; }
                        if (bar) { bar.style.display='block'; bar.innerHTML = '<div class="card" style="padding:12px 16px;border-color:var(--red);margin-bottom:16px"><span style="color:var(--red);font-weight:600">Scan failed: '+(st.error||'Unknown error')+'</span></div>'; }
                    }
                } catch (e) {}
            }, 6000);
        };

        const loadLast = async () => {
            const el = document.getElementById(idResult);
            if (!el) return;
            try {
                const data = await api.getScreenerResults(MKT);
                if (data.empty) {
                    el.innerHTML = '<div class="card" style="text-align:center;padding:40px;border-color:rgba(129,140,248,0.2)"><div style="font-size:40px;margin-bottom:16px">🏆</div><div style="color:var(--text-accent);font-weight:800;font-size:16px">No scan yet</div><div style="color:var(--text-secondary);margin-top:8px">' + EMPTY + '</div></div>';
                } else { renderResults(data); }
            } catch (e) { el.innerHTML = '<div class="card" style="text-align:center;padding:20px;color:var(--text-secondary)">Could not load previous results.</div>'; }
            try {
                const st = await api.getScreenerStatus(MKT);
                if (st.status === 'running') startPolling();
            } catch (e) {}
        };

        document.getElementById(idBtn).addEventListener('click', async () => {
            try { await api.startScreenerScan(MKT); startPolling(); }
            catch (err) { alert('Failed to start scan: ' + err.message); }
        });

        loadLast();
    },

    renderSmallMidMasterScreener(container) {
        return this.renderMasterScreener(container, {
            market:    'india_smallmid_master',
            title:     '💎 Small &amp; Mid Cap Master — Beyond Nifty 1000',
            subtitle:  'Same 12-factor score on the small/mid-cap universe (NSE Total Market ∪ Microcap 250, minus Nifty 1000)',
            help:      'Scans the small/mid-cap universe with 1 year of data — the first run takes <b style="color:var(--text-primary)">2–4 minutes</b>. You can navigate away; results are saved.',
            btnLabel:  '💎 Run Small/Mid Scan',
            scanMsg:   'Scanning small &amp; mid caps',
            emptyBody: 'Click <b>Run Small/Mid Scan</b> to rank the small/mid-cap universe. Higher-risk category than the Master Screener; do extra due diligence before acting.',
        });
    },

    renderMicroCapScreener(container) {
        return this.renderMasterScreener(container, {
            market:    'india_microcap',
            title:     '🔬 Micro Cap Scanner — &lt; ₹2,000 Cr, coiled at highs',
            subtitle:  'The 12-factor engine on beyond-Nifty-1000 stocks, with two extra hard gates: market cap under ₹2,000 Cr (verified) and price within 7% of the 52-week high',
            help:      'Scans the beyond-Nifty-1000 universe with 1 year of data, then verifies market cap for every finalist — the first run takes <b style="color:var(--text-primary)">2–4 minutes</b>. You can navigate away; results are saved.',
            btnLabel:  '🔬 Run Micro Cap Scan',
            scanMsg:   'Scanning micro caps',
            emptyBody: 'Click <b>Run Micro Cap Scan</b> to rank micro caps trading within 7% of their 52-week high. Micro caps are the highest-risk category — thin liquidity, sharp swings. Position sizing matters more here than anywhere else.',
            gateNote:  'Hard gates before scoring: price &gt; 200-DMA <i>and</i> weekly close &gt; 30-week MA <i>and</i> tradeable liquidity <i>and</i> <b style="color:var(--text-primary)">within 7% of the 52-week high</b> <i>and</i> <b style="color:var(--text-primary)">market cap &lt; ₹2,000 Cr (verified via Screener.in)</b>.',
            showMcap:  true,
        });
    },

    renderHiddenGems(container) {
        const MKT = 'india_hidden_gems';
        container.innerHTML = `
            <div style="margin-bottom:18px">
                <h2 style="font-size:22px;font-weight:800;color:var(--text-primary);margin-bottom:4px">💎 Hidden Gems — Wonder Stock Finder</h2>
                <p style="font-size:13px;color:var(--text-secondary)">A pro-trader fusion scan across the <b>full market</b> that tags each stock with the institutional setup it matches, then ranks by a composite <b>Wonder Score</b>.</p>
            </div>
            <div class="two-col" style="align-items:start;margin-bottom:16px">
                <div class="card" style="border-top:3px solid #16a34a">
                    <div style="font-weight:800;font-size:14px;margin-bottom:8px;color:var(--text-primary)">The three setups it hunts</div>
                    <div style="font-size:12.5px;color:var(--text-secondary);line-height:1.9">
                        <b>🤫 Stealth</b> — quality name grinding up on <i>rising volume</i>, still 8–25% below its high. The coil before the move.<br>
                        <b>🔄 Turnaround</b> — just reclaimed the 200-DMA with momentum turning up. A bottom with proof.<br>
                        <b>🚀 Breakout</b> — strong name pushing to new highs (&lt;5% away) on above-average volume.
                    </div>
                </div>
                <div class="card" style="border-top:3px solid #4f46e5">
                    <div style="font-weight:800;font-size:14px;margin-bottom:8px;color:var(--text-primary)">How the Wonder Score works</div>
                    <div style="font-size:12.5px;color:var(--text-secondary);line-height:1.9">
                        Technical strength <b>+</b> fundamental quality <b>+</b> a bonus for each setup matched. Stocks hitting <b>two or more setups at once</b> (confluence) get an extra boost — that overlap is the strongest tell.<br>
                        <span style="font-size:11.5px">Quality floor: every pick is liquid and above its 200-DMA — no falling knives.</span>
                    </div>
                </div>
            </div>
            <div class="card" style="margin-bottom:16px;display:flex;gap:12px;flex-wrap:wrap;align-items:center;">
                <div style="font-size:12px;color:var(--text-secondary)">Scans the full market (~1700 stocks) with 1 year of data — first run takes <b style="color:var(--text-primary)">3–6 minutes</b>. You can navigate away; results are saved. Click any gem for an AI deep-dive.</div>
                <div style="flex:1"></div>
                <button id="btn-scan-gems" class="btn" style="padding:10px 24px;font-size:14px;font-weight:700">💎 Find Hidden Gems</button>
            </div>
            <div id="gems-status" style="display:none"></div>
            <div id="gems-result"><div style="text-align:center;padding:30px;color:var(--text-secondary)"><div class="spinner"></div></div></div>
            <div style="text-align:center;margin-top:16px;font-size:11px;color:var(--text-secondary)">A high Wonder Score means the stock currently matches more of these setups with strong underlying data — a screening aid, not investment advice. Do your own research.</div>
            <div id="gems-modal" style="display:none;position:fixed;inset:0;background:rgba(15,23,42,0.55);z-index:300;align-items:center;justify-content:center;padding:20px">
                <div style="background:var(--bg-card);border-radius:16px;max-width:620px;width:100%;max-height:85vh;overflow:auto;padding:24px;box-shadow:0 20px 60px rgba(15,23,42,0.3)">
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
                        <div id="gems-modal-title" style="font-size:18px;font-weight:800;color:var(--text-primary)"></div>
                        <button id="gems-modal-close" style="background:none;border:none;font-size:22px;cursor:pointer;color:var(--text-secondary)">×</button>
                    </div>
                    <div id="gems-modal-body"></div>
                </div>
            </div>
        `;
        let pollTimer = null;
        const fmt = (v, s='') => (v === null || v === undefined) ? '—' : v + s;

        const scoreColor = (v) => v >= 85 ? 'var(--green)' : v >= 65 ? 'var(--yellow)' : 'var(--text-secondary)';

        const renderResults = (data) => {
            const el = document.getElementById('gems-result');
            if (!el) return;
            let h = '<div style="display:flex;gap:14px;flex-wrap:wrap;margin-bottom:18px">';
            h += '<div class="card" style="flex:1;min-width:120px;text-align:center;padding:14px;border-left:4px solid #4f46e5"><div style="font-size:11px;color:var(--text-secondary);text-transform:uppercase">Scanned</div><div style="font-size:20px;font-weight:800;color:var(--text-accent);margin-top:4px">'+data.total_scanned+'</div></div>';
            h += '<div class="card" style="flex:1;min-width:120px;text-align:center;padding:14px;border-left:4px solid var(--green)"><div style="font-size:11px;color:var(--text-secondary);text-transform:uppercase">Matched a setup</div><div style="font-size:20px;font-weight:800;color:var(--green);margin-top:4px">'+data.total_passed+'</div></div>';
            h += '<div class="card" style="flex:1;min-width:120px;text-align:center;padding:14px;border-left:4px solid var(--yellow)"><div style="font-size:11px;color:var(--text-secondary);text-transform:uppercase">Scan time</div><div style="font-size:20px;font-weight:800;color:var(--yellow);margin-top:4px">'+data.scan_time_seconds+'s</div></div>';
            h += '</div>';
            if (data.results && data.results.length) {
                h += '<div style="display:grid;gap:10px">';
                data.results.forEach(s => {
                    const sc = scoreColor(s.wonder_score);
                    const tags = (s.setups || []).map(t => '<span style="background:rgba(79,70,229,0.08);border:1px solid rgba(79,70,229,0.2);color:var(--text-accent);font-size:11px;font-weight:700;padding:3px 9px;border-radius:14px">'+t+'</span>').join(' ');
                    const conf = (s.setups && s.setups.length >= 2) ? '<span style="background:rgba(22,163,74,0.12);color:var(--green);font-size:10px;font-weight:800;padding:3px 8px;border-radius:12px;margin-left:4px">CONFLUENCE</span>' : '';
                    const rsCol = (s.rs_6m||0) >= 0 ? 'var(--green)' : 'var(--red)';
                    h += '<div class="card gem-row" data-ticker="'+s.ticker+'" style="padding:14px 16px;cursor:pointer;transition:transform .15s" title="Click for AI deep-dive">';
                    h += '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">';
                    h += '<div style="display:flex;align-items:center;gap:12px;min-width:200px">';
                    h += '<div style="font-size:18px;font-weight:800;color:var(--text-secondary);width:28px">'+s.rank+'</div>';
                    h += '<div><div style="font-weight:800;color:var(--text-primary);font-size:15px">'+s.ticker+(s.macd_bull?' <span title="MACD bullish" style="font-size:11px">📈</span>':'')+app.stockLinks(s.ticker)+'</div><div style="margin-top:5px;display:flex;gap:5px;flex-wrap:wrap;align-items:center">'+tags+conf+'</div></div>';
                    h += '</div>';
                    h += '<div style="display:flex;align-items:center;gap:20px;flex-wrap:wrap">';
                    h += '<div style="text-align:right"><div style="font-size:10px;color:var(--text-secondary);text-transform:uppercase">Price</div><div style="font-weight:700">₹'+Number(s.price).toLocaleString("en-IN")+'</div></div>';
                    h += '<div style="text-align:right"><div style="font-size:10px;color:var(--text-secondary);text-transform:uppercase">RS 6m</div><div style="font-weight:700;color:'+rsCol+'">'+fmt(s.rs_6m,'%')+'</div></div>';
                    h += '<div style="text-align:right"><div style="font-size:10px;color:var(--text-secondary);text-transform:uppercase">52wH Δ</div><div style="font-weight:700">-'+fmt(s.dist_52wh,'%')+'</div></div>';
                    h += '<div style="text-align:right"><div style="font-size:10px;color:var(--text-secondary);text-transform:uppercase">Vol surge</div><div style="font-weight:700">'+fmt(s.vol_surge,'×')+'</div></div>';
                    h += '<div style="text-align:right;min-width:90px"><div style="font-size:10px;color:var(--text-secondary);text-transform:uppercase">Wonder</div><div style="display:flex;align-items:center;gap:6px;justify-content:flex-end"><div style="width:44px;height:6px;background:rgba(15,23,42,0.08);border-radius:3px;overflow:hidden"><div style="width:'+Math.min(s.wonder_score,100)+'%;height:100%;background:'+sc+'"></div></div><b style="color:'+sc+'">'+s.wonder_score+'</b></div></div>';
                    h += '</div></div></div>';
                });
                h += '</div>';
            } else {
                h += '<div class="card" style="text-align:center;padding:40px;border-color:var(--yellow)"><div style="font-size:40px;margin-bottom:14px">💎</div><div style="color:var(--yellow);font-weight:800">No gems matched today</div><div style="color:var(--text-secondary);margin-top:8px">In weak or choppy markets, few stocks show a clean accumulation, turnaround, or breakout setup. Try again another day.</div></div>';
            }
            h += '<div style="text-align:right;margin-top:12px;font-size:11px;color:var(--text-secondary);font-style:italic">Last scanned: '+(data.timestamp||'')+'</div>';
            el.innerHTML = h;

            // Wire row clicks -> deep dive
            el.querySelectorAll('.gem-row').forEach(row => {
                row.addEventListener('mouseenter', () => row.style.transform = 'translateY(-2px)');
                row.addEventListener('mouseleave', () => row.style.transform = 'translateY(0)');
                row.addEventListener('click', () => {
                    const t = row.getAttribute('data-ticker');
                    const stock = data.results.find(x => x.ticker === t);
                    if (stock) openDeepDive(stock);
                });
            });
        };

        const openDeepDive = async (stock) => {
            const modal = document.getElementById('gems-modal');
            const title = document.getElementById('gems-modal-title');
            const bodyEl = document.getElementById('gems-modal-body');
            title.innerHTML = '💎 ' + stock.ticker + app.stockLinks(stock.ticker) + ' <span style="font-size:12px;color:var(--text-secondary);font-weight:600">· Wonder ' + stock.wonder_score + '</span>';
            bodyEl.innerHTML = '<div style="text-align:center;padding:30px"><div class="spinner"></div><div style="color:var(--text-secondary);font-size:13px;margin-top:10px">Generating institutional deep-dive from live data…</div></div>';
            modal.style.display = 'flex';
            try {
                const r = await api.hiddenGemsDeepDive(stock);
                const txt = (r.analysis || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\n/g,'<br>');
                bodyEl.innerHTML = '<div style="font-size:13.5px;line-height:1.7;color:#334155">'+txt+'</div>';
            } catch (e) {
                bodyEl.innerHTML = '<div style="color:var(--red);font-size:13px">Could not generate the deep-dive: '+e.message+'</div>';
            }
        };

        document.getElementById('gems-modal-close').addEventListener('click', () => document.getElementById('gems-modal').style.display='none');
        document.getElementById('gems-modal').addEventListener('click', (e) => { if (e.target.id === 'gems-modal') e.currentTarget.style.display='none'; });

        const startPolling = () => {
            if (pollTimer) clearInterval(pollTimer);
            const btn = document.getElementById('btn-scan-gems');
            const bar = document.getElementById('gems-status');
            if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner" style="vertical-align:middle;margin-right:6px"></span> Scanning full market...'; }
            if (bar) { bar.style.display='block'; bar.innerHTML = '<div class="card" style="padding:12px 16px;background:rgba(22,163,74,0.06);border-color:rgba(22,163,74,0.25);display:flex;align-items:center;gap:12px;margin-bottom:16px"><span class="spinner"></span><span style="color:var(--green);font-weight:600">Hunting for hidden gems (3–6 min)... You can navigate away. Results will be saved.</span></div>'; }
            pollTimer = setInterval(async () => {
                try {
                    const st = await api.getScreenerStatus(MKT);
                    if (st.status === 'done') { clearInterval(pollTimer); pollTimer=null; if (btn){btn.disabled=false;btn.innerHTML='💎 Find Hidden Gems';} if (bar) bar.style.display='none'; loadLast(); }
                    else if (st.status === 'error') { clearInterval(pollTimer); pollTimer=null; if (btn){btn.disabled=false;btn.innerHTML='💎 Find Hidden Gems';} if (bar){bar.style.display='block';bar.innerHTML='<div class="card" style="padding:12px 16px;border-color:var(--red);margin-bottom:16px"><span style="color:var(--red);font-weight:600">Scan failed: '+(st.error||'Unknown error')+'</span></div>';} }
                } catch(e) {}
            }, 6000);
        };

        const loadLast = async () => {
            const el = document.getElementById('gems-result');
            if (!el) return;
            try {
                const data = await api.getScreenerResults(MKT);
                if (data.empty) {
                    el.innerHTML = '<div class="card" style="text-align:center;padding:40px;border-color:rgba(79,70,229,0.2)"><div style="font-size:40px;margin-bottom:14px">💎</div><div style="color:var(--text-accent);font-weight:800;font-size:16px">No scan yet</div><div style="color:var(--text-secondary);margin-top:8px">Click <b>Find Hidden Gems</b> to scan the full market for stealth accumulation, turnarounds, and breakouts. Best run after 4 PM IST.</div></div>';
                } else { renderResults(data); }
            } catch(e) { el.innerHTML = '<div class="card" style="text-align:center;padding:20px;color:var(--text-secondary)">Could not load previous results.</div>'; }
            try { const st = await api.getScreenerStatus(MKT); if (st.status === 'running') startPolling(); } catch(e) {}
        };

        document.getElementById('btn-scan-gems').addEventListener('click', async () => {
            try { await api.startScreenerScan(MKT); startPolling(); }
            catch (err) { alert('Failed to start scan: ' + err.message); }
        });

        loadLast();
    },

    renderWyckoff(container) {
        const MKT = 'india_wyckoff';
        container.innerHTML = `
            <div style="margin-bottom:16px">
                <h2 style="font-size:22px;font-weight:800;color:var(--text-primary);margin-bottom:4px">📐 Wyckoff Momentum Scanner</h2>
                <p style="font-size:13px;color:var(--text-secondary)">Finds Nifty 1000 stocks at the Wyckoff accumulation→markup turn — where institutional buying ignites momentum. Each pick is tagged with its phase, on daily (swing) and weekly (position) candles.</p>
            </div>
            <div class="two-col" style="align-items:start;margin-bottom:16px">
                <div class="card" style="border-top:3px solid #16a34a">
                    <div style="font-weight:800;font-size:14px;margin-bottom:8px;color:var(--text-primary)">The phases it detects</div>
                    <div style="font-size:12.5px;color:var(--text-secondary);line-height:1.9">
                        <b>🏗️ Accumulation</b> — a tight range on <i>drying-up</i> volume after a decline. Big money quietly absorbing supply (the "cause").<br>
                        <b>🪤 Spring</b> — a false breakdown below the base that snapped back. The shakeout of weak hands before the move.<br>
                        <b>🚀 Early Markup</b> — breakout above the base on volume ≥1.5× average, closing strong, not yet extended. Momentum igniting.
                    </div>
                </div>
                <div class="card" style="border-top:3px solid #4f46e5">
                    <div style="font-weight:800;font-size:14px;margin-bottom:8px;color:var(--text-primary)">Wyckoff's three laws, in code</div>
                    <div style="font-size:12.5px;color:var(--text-secondary);line-height:1.9">
                        <b>Supply &amp; Demand</b> — breakout days must close in the top of their range on rising volume.<br>
                        <b>Cause &amp; Effect</b> — a longer, tighter base scores higher (bigger coil → bigger move).<br>
                        <b>Effort vs Result</b> — volume (effort) must confirm the price move (result); dry-up then surge is textbook.
                    </div>
                </div>
            </div>
            <div class="card" style="margin-bottom:16px;display:flex;gap:12px;flex-wrap:wrap;align-items:center;">
                <div style="font-size:12px;color:var(--text-secondary)">Scans Nifty 1000 on 2 years of data across both timeframes — first run takes <b style="color:var(--text-primary)">2–4 minutes</b>. You can navigate away; results are saved.</div>
                <div style="flex:1"></div>
                <button id="btn-scan-wyckoff" class="btn" style="padding:10px 24px;font-size:14px;font-weight:700">📐 Run Wyckoff Scan</button>
            </div>
            <div id="wyckoff-filter" style="display:none;gap:8px;flex-wrap:wrap;margin-bottom:14px"></div>
            <div id="wyckoff-status" style="display:none"></div>
            <div id="wyckoff-result"><div style="text-align:center;padding:30px;color:var(--text-secondary)"><div class="spinner"></div></div></div>
            <div style="text-align:center;margin-top:16px;font-size:11px;color:var(--text-secondary)">Wyckoff phase detection is a pattern-recognition aid, not investment advice. Confirm the setup on a chart and do your own research.</div>
        `;
        let pollTimer = null;
        let lastData = null;
        let activeFilter = 'all';
        const scoreColor = (v) => v >= 75 ? 'var(--green)' : v >= 55 ? 'var(--yellow)' : 'var(--text-secondary)';
        const fmt = (v, s='') => (v === null || v === undefined) ? '—' : v + s;

        const renderFilter = () => {
            const bar = document.getElementById('wyckoff-filter');
            if (!bar || !lastData || !lastData.results) { if (bar) bar.style.display='none'; return; }
            const counts = { all: lastData.results.length, markup:0, spring:0, accumulation:0, daily:0, weekly:0 };
            lastData.results.forEach(r => { counts[r.phase_key] = (counts[r.phase_key]||0)+1; if ((r.timeframes||'').includes('daily')) counts.daily++; if ((r.timeframes||'').includes('weekly')) counts.weekly++; });
            const chip = (key, label) => '<button data-f="'+key+'" class="wyk-chip" style="padding:6px 12px;border-radius:16px;font-size:12px;font-weight:700;cursor:pointer;border:1px solid var(--border-color);background:'+(activeFilter===key?'var(--text-accent)':'var(--bg-card)')+';color:'+(activeFilter===key?'#fff':'var(--text-secondary)')+'">'+label+'</button>';
            bar.style.display = 'flex';
            bar.innerHTML = chip('all','All ('+counts.all+')') + chip('markup','🚀 Markup ('+counts.markup+')') + chip('spring','🪤 Spring ('+counts.spring+')') + chip('accumulation','🏗️ Accumulation ('+counts.accumulation+')') + chip('daily','Daily ('+counts.daily+')') + chip('weekly','Weekly ('+counts.weekly+')');
            bar.querySelectorAll('.wyk-chip').forEach(b => b.addEventListener('click', () => { activeFilter = b.getAttribute('data-f'); renderFilter(); renderRows(); }));
        };

        const renderRows = () => {
            const el = document.getElementById('wyckoff-result');
            if (!el || !lastData) return;
            let rows = lastData.results || [];
            if (activeFilter === 'markup' || activeFilter === 'spring' || activeFilter === 'accumulation') rows = rows.filter(r => r.phase_key === activeFilter);
            else if (activeFilter === 'daily' || activeFilter === 'weekly') rows = rows.filter(r => (r.timeframes||'').includes(activeFilter));
            if (!rows.length) { el.innerHTML = '<div class="card" style="text-align:center;padding:30px;color:var(--text-secondary)">No stocks in this filter.</div>'; return; }
            let h = '<div style="display:grid;gap:10px">';
            rows.forEach(s => {
                const sc = scoreColor(s.wyckoff_score);
                const tfTag = (s.timeframes||'').split('+').map(t => '<span style="background:rgba(15,23,42,0.05);color:var(--text-secondary);font-size:10px;font-weight:700;padding:2px 7px;border-radius:10px;text-transform:uppercase">'+t+'</span>').join(' ');
                const conf = (s.daily_phase && s.weekly_phase) ? '<span style="background:rgba(22,163,74,0.12);color:var(--green);font-size:10px;font-weight:800;padding:2px 7px;border-radius:10px">D+W CONFLUENCE</span>' : '';
                let extra = '';
                if (s.breakout_ext_pct !== null && s.breakout_ext_pct !== undefined) extra = '<div style="text-align:right"><div style="font-size:10px;color:var(--text-secondary);text-transform:uppercase">Past breakout</div><div style="font-weight:700">+'+s.breakout_ext_pct+'%</div></div>';
                else if (s.spring_undercut_pct !== null && s.spring_undercut_pct !== undefined) extra = '<div style="text-align:right"><div style="font-size:10px;color:var(--text-secondary);text-transform:uppercase">Spring dip</div><div style="font-weight:700">-'+s.spring_undercut_pct+'%</div></div>';
                h += '<div class="card" style="padding:14px 16px"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">';
                h += '<div style="display:flex;align-items:center;gap:12px;min-width:220px"><div style="font-size:18px;font-weight:800;color:var(--text-secondary);width:26px">'+s.rank+'</div><div><div style="font-weight:800;color:var(--text-primary);font-size:15px">'+s.ticker+app.stockLinks(s.ticker)+'</div><div style="margin-top:5px;display:flex;gap:5px;flex-wrap:wrap;align-items:center"><span style="font-size:12px;font-weight:700;color:var(--text-primary)">'+s.phase+'</span> '+tfTag+' '+conf+'</div></div></div>';
                h += '<div style="display:flex;align-items:center;gap:18px;flex-wrap:wrap">';
                h += '<div style="text-align:right"><div style="font-size:10px;color:var(--text-secondary);text-transform:uppercase">Price</div><div style="font-weight:700">₹'+Number(s.price).toLocaleString("en-IN")+'</div></div>';
                h += '<div style="text-align:right"><div style="font-size:10px;color:var(--text-secondary);text-transform:uppercase">Base range</div><div style="font-weight:700">'+fmt(s.range_pct,'%')+'</div></div>';
                h += '<div style="text-align:right"><div style="font-size:10px;color:var(--text-secondary);text-transform:uppercase">Vol vs avg</div><div style="font-weight:700">'+fmt(s.vol_vs_avg,'×')+'</div></div>';
                h += extra;
                h += '<div style="text-align:right;min-width:90px"><div style="font-size:10px;color:var(--text-secondary);text-transform:uppercase">Wyckoff</div><div style="display:flex;align-items:center;gap:6px;justify-content:flex-end"><div style="width:44px;height:6px;background:rgba(15,23,42,0.08);border-radius:3px;overflow:hidden"><div style="width:'+Math.min(s.wyckoff_score,100)+'%;height:100%;background:'+sc+'"></div></div><b style="color:'+sc+'">'+s.wyckoff_score+'</b></div></div>';
                h += '</div></div></div>';
            });
            h += '</div>';
            h += '<div style="text-align:right;margin-top:12px;font-size:11px;color:var(--text-secondary);font-style:italic">Last scanned: '+(lastData.timestamp||'')+'</div>';
            el.innerHTML = h;
        };

        const renderResults = (data) => {
            lastData = data;
            if (!data.results || !data.results.length) {
                document.getElementById('wyckoff-result').innerHTML = '<div class="card" style="text-align:center;padding:40px;border-color:var(--yellow)"><div style="font-size:40px;margin-bottom:14px">📐</div><div style="color:var(--yellow);font-weight:800">No Wyckoff setups right now</div><div style="color:var(--text-secondary);margin-top:8px">Clean accumulation and breakout structures are relatively rare — in trending or choppy markets few stocks show them. Try again after the next close.</div></div>';
                document.getElementById('wyckoff-filter').style.display='none';
                return;
            }
            renderFilter(); renderRows();
        };

        const startPolling = () => {
            if (pollTimer) clearInterval(pollTimer);
            const btn = document.getElementById('btn-scan-wyckoff');
            const bar = document.getElementById('wyckoff-status');
            if (btn) { btn.disabled=true; btn.innerHTML='<span class="spinner" style="vertical-align:middle;margin-right:6px"></span> Scanning...'; }
            if (bar) { bar.style.display='block'; bar.innerHTML='<div class="card" style="padding:12px 16px;background:rgba(22,163,74,0.06);border-color:rgba(22,163,74,0.25);display:flex;align-items:center;gap:12px;margin-bottom:16px"><span class="spinner"></span><span style="color:var(--green);font-weight:600">Reading Wyckoff structures across Nifty 1000 (2–4 min)... You can navigate away.</span></div>'; }
            pollTimer = setInterval(async () => {
                try {
                    const st = await api.getScreenerStatus(MKT);
                    if (st.status === 'done') { clearInterval(pollTimer); pollTimer=null; if (btn){btn.disabled=false;btn.innerHTML='📐 Run Wyckoff Scan';} if (bar) bar.style.display='none'; loadLast(); }
                    else if (st.status === 'error') { clearInterval(pollTimer); pollTimer=null; if (btn){btn.disabled=false;btn.innerHTML='📐 Run Wyckoff Scan';} if (bar){bar.style.display='block';bar.innerHTML='<div class="card" style="padding:12px 16px;border-color:var(--red);margin-bottom:16px"><span style="color:var(--red);font-weight:600">Scan failed: '+(st.error||'Unknown error')+'</span></div>';} }
                } catch(e) {}
            }, 6000);
        };

        const loadLast = async () => {
            const el = document.getElementById('wyckoff-result');
            if (!el) return;
            try {
                const data = await api.getScreenerResults(MKT);
                if (data.empty) { el.innerHTML = '<div class="card" style="text-align:center;padding:40px;border-color:rgba(79,70,229,0.2)"><div style="font-size:40px;margin-bottom:14px">📐</div><div style="color:var(--text-accent);font-weight:800;font-size:16px">No scan yet</div><div style="color:var(--text-secondary);margin-top:8px">Click <b>Run Wyckoff Scan</b> to find stocks at the accumulation→markup turn. Best run after the market close.</div></div>'; }
                else { renderResults(data); }
            } catch(e) { el.innerHTML = '<div class="card" style="text-align:center;padding:20px;color:var(--text-secondary)">Could not load previous results.</div>'; }
            try { const st = await api.getScreenerStatus(MKT); if (st.status === 'running') startPolling(); } catch(e) {}
        };

        document.getElementById('btn-scan-wyckoff').addEventListener('click', async () => {
            try { await api.startScreenerScan(MKT); startPolling(); }
            catch (err) { alert('Failed to start scan: ' + err.message); }
        });

        loadLast();
    },

    renderAdminUsers(container) {
        // Admin-only. The menu link is hidden for everyone else, and the server
        // refuses the data to non-admins even if this page is opened directly.
        const u = (typeof Auth !== 'undefined' && Auth.user) ? Auth.user() : null;
        if (!u || !u.is_admin) {
            container.innerHTML = '<div class="card" style="max-width:520px;margin:60px auto;text-align:center;padding:36px;color:var(--text-secondary)">This page is not available.</div>';
            return;
        }
        const esc = (t) => String(t === null || t === undefined ? '' : t).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
        container.innerHTML = `
            <div style="max-width:760px">
                <h2 style="font-size:22px;font-weight:800;color:var(--text-primary);margin-bottom:4px">🔐 User Consents</h2>
                <p style="font-size:13px;color:var(--text-secondary);margin-bottom:14px">Everyone who has signed in, and whether they accepted the disclaimer. Visible to admins only.</p>
                <div id="adm-body" class="card" style="padding:0;overflow:hidden"><div style="padding:24px;text-align:center"><span class="spinner"></span></div></div>
            </div>`;
        (async () => {
            const el = document.getElementById('adm-body');
            try {
                const res = await fetch(`${API_BASE_URL}/admin/consents`, { headers: Auth.headers() });
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || 'Could not load users');
                if (!el) return;
                const rows = data.users || [];
                const label = (r) => r.status === 'accepted' ? '<b style="color:var(--green)">✓ Accepted</b>'
                                   : r.status === 'declined' ? '<b style="color:var(--red)">✗ Declined</b>'
                                   : '<span style="color:var(--text-secondary)">Not yet</span>';
                el.innerHTML = '<table style="width:100%;border-collapse:collapse;font-size:14px">'
                    + '<thead><tr style="background:rgba(15,23,42,0.05);text-align:left"><th style="padding:10px 14px">Email</th><th style="padding:10px 14px">Consent accepted</th></tr></thead><tbody>'
                    + (rows.length ? rows.map(r => '<tr style="border-top:1px solid var(--border-color)"><td style="padding:10px 14px;word-break:break-all">'+esc(r.email)+'</td>'
                        + '<td style="padding:10px 14px">'+label(r)+(r.decided_at ? '<div style="font-size:11.5px;color:var(--text-secondary)">'+esc(r.decided_at)+'</div>' : '')+'</td></tr>').join('')
                      : '<tr><td colspan="2" style="padding:20px;text-align:center;color:var(--text-secondary)">No users yet.</td></tr>')
                    + '</tbody></table>'
                    + '<div style="padding:10px 14px;font-size:12px;color:var(--text-secondary);border-top:1px solid var(--border-color)">'
                    + rows.length+' users · '+rows.filter(r => r.status === 'accepted').length+' accepted · '+rows.filter(r => r.status === 'declined').length+' declined</div>';
            } catch (e) {
                if (el) el.innerHTML = '<div style="padding:20px;color:var(--red)">'+esc(e.message)+'</div>';
            }
        })();
    },

    renderAdminUsage(container) {
        // Admin-only. Menu link hidden for everyone else; the server refuses the data
        // to non-admins even if the page is opened directly.
        const u = (typeof Auth !== 'undefined' && Auth.user) ? Auth.user() : null;
        if (!u || !u.is_admin) {
            container.innerHTML = '<div class="card" style="max-width:520px;margin:60px auto;text-align:center;padding:36px;color:var(--text-secondary)">This page is not available.</div>';
            return;
        }
        const esc = (t) => String(t === null || t === undefined ? '' : t).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
        const getLS = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
        const setLS = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
        const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
        const DOW = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
        const pd = (iso) => { const p = String(iso).split('-').map(Number); return new Date(p[0], p[1]-1, p[2]); };
        const dS = (iso) => { const d = pd(iso); return d.getDate()+' '+MON[d.getMonth()]; };
        const dL = (iso) => { const d = pd(iso); return DOW[d.getDay()]+', '+d.getDate()+' '+MON[d.getMonth()]+' '+d.getFullYear(); };
        const n = (v) => Number(v || 0).toLocaleString('en-IN');
        const PAGE_NAMES = { home: 'Home', global: 'Global Market', nifty: 'Nifty Analysis', heatmap: 'Heatmap', reits: 'REITs/InvITs',
            'war-news': 'War News', telegram: 'Telegram Feed', screener: 'Stock Screener', master: 'Master Screener', smallmid: 'Small/Mid Master',
            microcap: 'Micro Cap', gems: 'Hidden Gems', multibagger: 'Multibagger Signal', corp: 'Corporate Actions', orders: 'Corporate Actions',
            results: 'Nifty50 Result Analyzer', autosales: 'Auto Sales', ipo: 'IPO & GMP', mf: 'Mutual Funds', ask: 'Ask MarketWisdom', ml: 'Market Brain', radar: 'Options Strategy Radar', track: 'Scanner Track Record', health: 'System Health', swing: 'Swing Trades', paper: 'Paper Trading', 'paper-admin': 'Paper Requests', daytrader: 'Day Trader Scanner', wyckoff: 'Wyckoff', overview: 'Stock Overview', chartink: 'Chartink Comparator', watchlist: 'Watchlist',
            'admin-users': 'User Consents', 'admin-usage': 'Site Usage', about: 'About', contact: 'Contact', disclaimer: 'Disclaimer' };
        const pageName = (p) => PAGE_NAMES[p] || (p.startsWith('gate-') ? 'Sign-in prompt · ' + (PAGE_NAMES[p.slice(5)] || p.slice(5)) : p);

        let days = parseInt(getLS('mw_usage_days') || '30', 10); if (![14, 30, 60, 90].includes(days)) days = 30;
        let exclude = getLS('mw_usage_excl') !== '0';
        let data = null, resizeT = null;

        container.innerHTML = `
            <div style="margin-bottom:14px">
                <h2 style="font-size:22px;font-weight:800;color:var(--text-primary);margin-bottom:4px">📊 Site Usage</h2>
                <p style="font-size:13px;color:var(--text-secondary)">Unique visitors to marketwisdom.co.in, day by day and week by week. Visible to admins only.</p>
            </div>
            <div class="card" style="margin-bottom:14px;padding:12px 16px;display:flex;gap:12px;align-items:center;flex-wrap:wrap">
                <label style="font-size:13px;color:var(--text-secondary);display:flex;align-items:center;gap:6px">Range
                    <select id="us-days" class="rs-pick" style="max-width:none">
                        ${[14, 30, 60, 90].map(d => '<option value="'+d+'"'+(d === days ? ' selected' : '')+'>Last '+d+' days</option>').join('')}
                    </select></label>
                <label style="font-size:13px;color:var(--text-secondary);display:flex;align-items:center;gap:6px;cursor:pointer">
                    <input type="checkbox" id="us-excl" ${exclude ? 'checked' : ''}> Exclude admin visits</label>
                <div id="us-status" style="flex:1;min-width:160px;font-size:12.5px;color:var(--text-secondary)"></div>
                <button id="us-refresh" class="btn" style="padding:8px 18px;font-size:13px;font-weight:700">↻ Refresh</button>
            </div>
            <div id="us-body"><div class="card" style="text-align:center;padding:36px"><span class="spinner"></span></div></div>
        `;
        const alive = () => !!document.getElementById('us-body');

        // ── bar chart (SVG, single series, hover tooltip) ──
        const barChart = (host, items, opts) => {
            if (!host) return;
            const W = Math.max(280, host.clientWidth || 600), H = opts.height || 220;
            const m = { t: 12, r: 8, b: 26, l: 34 };
            const iw = W - m.l - m.r, ih = H - m.t - m.b;
            const maxV = Math.max(1, ...items.map(d => d.value));
            const step = (() => { const raw = maxV / 4, p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
                return Math.max(1, (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p); })();
            const top = Math.ceil(maxV / step) * step;
            const y = (v) => m.t + ih - (v / top) * ih;
            const bw = iw / items.length, gap = Math.min(6, Math.max(2, bw * 0.25)), w = Math.max(2, bw - gap);
            const everyN = Math.max(1, Math.ceil(items.length / Math.floor(iw / (opts.labelW || 46))));
            let svg = '<svg width="'+W+'" height="'+H+'" viewBox="0 0 '+W+' '+H+'" role="img" aria-label="'+esc(opts.title)+'" style="display:block;max-width:100%">';
            for (let v = 0; v <= top; v += step) {
                svg += '<line x1="'+m.l+'" x2="'+(W - m.r)+'" y1="'+y(v)+'" y2="'+y(v)+'" stroke="rgba(100,116,139,'+(v === 0 ? '0.45' : '0.15')+')" stroke-width="1"/>'
                     + '<text x="'+(m.l - 6)+'" y="'+(y(v) + 4)+'" text-anchor="end" font-size="10.5" fill="#64748b">'+n(v)+'</text>';
            }
            items.forEach((d, i) => {
                const x = m.l + i * bw + gap / 2, h = (d.value / top) * ih, yy = m.t + ih - h, r = Math.min(4, w / 2, h);
                if (d.value > 0) {
                    const path = 'M'+x+','+(m.t + ih)+' V'+(yy + r)+' Q'+x+','+yy+' '+(x + r)+','+yy+' H'+(x + w - r)+' Q'+(x + w)+','+yy+' '+(x + w)+','+(yy + r)+' V'+(m.t + ih)+' Z';
                    svg += '<path d="'+path+'" fill="#4f46e5" fill-opacity="'+(d.partial ? '0.4' : '1')+'"'+(d.partial ? ' stroke="#4f46e5" stroke-width="1" stroke-dasharray="3 2"' : '')+'/>';
                }
                if ((items.length - 1 - i) % everyN === 0)          // spaced back from the latest bar
                {
                    const cx = x + w / 2, half = 22;                  // keep edge labels inside the chart
                    const anchor = cx + half > W ? 'end' : (cx - half < 0 ? 'start' : 'middle');
                    const lx = anchor === 'end' ? W - 2 : anchor === 'start' ? 2 : cx;
                    svg += '<text x="'+lx+'" y="'+(H - 8)+'" text-anchor="'+anchor+'" font-size="10.5" fill="#64748b">'+esc(d.label)+'</text>';
                }
                svg += '<rect class="us-hit" data-i="'+i+'" x="'+(m.l + i * bw)+'" y="'+m.t+'" width="'+bw+'" height="'+ih+'" fill="transparent"/>';
            });
            svg += '</svg>';
            host.style.position = 'relative';
            host.innerHTML = svg + '<div class="us-tip" hidden></div>';
            const tip = host.querySelector('.us-tip');
            host.querySelectorAll('.us-hit').forEach(r => {
                const show = () => {
                    const d = items[+r.getAttribute('data-i')];
                    tip.innerHTML = d.tip; tip.hidden = false;
                    const bx = +r.getAttribute('x') + +r.getAttribute('width') / 2;
                    const tw = tip.offsetWidth;
                    tip.style.left = Math.max(0, Math.min(W - tw, bx - tw / 2)) + 'px';
                    tip.style.top = '0px';
                    host.querySelectorAll('.us-hit').forEach(z => z.setAttribute('fill', 'transparent'));
                    r.setAttribute('fill', 'rgba(79,70,229,0.06)');
                };
                r.addEventListener('mouseenter', show);
                r.addEventListener('click', show);
            });
            host.addEventListener('mouseleave', () => { tip.hidden = true; host.querySelectorAll('.us-hit').forEach(z => z.setAttribute('fill', 'transparent')); });
        };

        const tipHtml = (title, d) => '<div style="font-weight:800;margin-bottom:3px">'+esc(title)+'</div>'
            + '<div><b>'+n(d.users)+'</b> unique visitor'+(d.users === 1 ? '' : 's')+'</div>'
            + '<div style="color:#64748b">'+n(d.signed_in)+' signed-in · '+n(d.anonymous)+' not signed in</div>'
            + '<div style="color:#64748b">'+n(d.views)+' page views</div>';

        const drawCharts = () => {
            if (!data || !alive()) return;
            barChart(document.getElementById('us-daily'), data.daily.map(d => ({
                label: dS(d.date), value: d.users, tip: tipHtml(dL(d.date), d) })), { title: 'Daily unique visitors', labelW: 48 });
            barChart(document.getElementById('us-weekly'), data.weekly.map(w => ({
                label: dS(w.week_start), value: w.users, partial: w.partial,
                tip: tipHtml('Week of '+dS(w.week_start)+' – '+dS(w.week_end)+(w.partial ? ' (so far)' : ''), w) })), { title: 'Weekly unique visitors', labelW: 52 });
        };

        const render = () => {
            const el = document.getElementById('us-body');
            if (!el || !data) return;
            const k = data.kpis || {};
            const tile = (label, val, sub) => '<div class="us-kpi"><div class="us-kpi-l">'+esc(label)+'</div><div class="us-kpi-v">'+n(val)+'</div>'+(sub ? '<div class="us-kpi-s">'+sub+'</div>' : '')+'</div>';
            const empty = !data.tracking_since;
            let h = '';
            if (empty) h += '<div class="card" style="padding:14px 16px;margin-bottom:14px;border-color:rgba(217,119,6,.4);color:#92400e;font-size:13px">No visits recorded yet. Counting starts from this update; numbers appear as people use the site.</div>';
            h += '<div class="us-kpis">'
               + tile('Today', k.today, 'unique visitors')
               + tile('Yesterday', k.yesterday, 'unique visitors')
               + tile('Last 7 days', k.last7, 'avg '+(k.avg_daily_7 || 0)+' a day')
               + tile('Last 30 days', k.last30, 'unique visitors')
               + tile('Signed-in users', k.signed_in_30, 'last 30 days')
               + tile('Page views', k.views_30, 'last 30 days')
               + '</div>';
            h += '<div class="card" style="padding:16px;margin-bottom:14px"><div class="us-h">Daily unique visitors <span>· last '+data.daily.length+' days</span></div><div id="us-daily" class="us-chart"></div>'
               + '<details class="us-table"><summary>Show as table</summary><div style="overflow-x:auto"><table><thead><tr><th>Date</th><th>Unique</th><th>Signed-in</th><th>Not signed in</th><th>Page views</th></tr></thead><tbody>'
               + data.daily.slice().reverse().map(d => '<tr><td>'+esc(dL(d.date))+'</td><td><b>'+n(d.users)+'</b></td><td>'+n(d.signed_in)+'</td><td>'+n(d.anonymous)+'</td><td>'+n(d.views)+'</td></tr>').join('')
               + '</tbody></table></div></details></div>';
            h += '<div class="card" style="padding:16px;margin-bottom:14px"><div class="us-h">Weekly unique visitors <span>· Monday–Sunday, last 12 weeks · a person visiting on several days counts once per week</span></div><div id="us-weekly" class="us-chart"></div>'
               + '<details class="us-table"><summary>Show as table</summary><div style="overflow-x:auto"><table><thead><tr><th>Week</th><th>Unique</th><th>Signed-in</th><th>Not signed in</th><th>Page views</th></tr></thead><tbody>'
               + data.weekly.slice().reverse().map(w => '<tr><td>'+esc(dS(w.week_start))+' – '+esc(dS(w.week_end))+(w.partial ? ' <i style="color:var(--text-secondary)">(so far)</i>' : '')+'</td><td><b>'+n(w.users)+'</b></td><td>'+n(w.signed_in)+'</td><td>'+n(w.anonymous)+'</td><td>'+n(w.views)+'</td></tr>').join('')
               + '</tbody></table></div></details></div>';
            // top pages + most active users
            const maxP = Math.max(1, ...(data.top_pages || []).map(p => p.views));
            h += '<div class="us-two">'
               + '<div class="card" style="padding:16px"><div class="us-h">Most viewed pages <span>· last 7 days</span></div>'
               + ((data.top_pages || []).length ? (data.top_pages.map(p => '<div class="us-prow"><div class="us-pname">'+esc(pageName(p.page))+'</div><div class="us-pbar"><i style="width:'+Math.max(2, p.views / maxP * 100)+'%"></i></div><div class="us-pval">'+n(p.views)+'</div></div>').join('')) : '<div style="color:var(--text-secondary);font-size:13px">No page views yet.</div>')
               + '</div>'
               + '<div class="card" style="padding:16px"><div class="us-h">Most active signed-in users <span>· last 30 days</span></div>'
               + ((data.top_users || []).length ? '<div style="overflow-x:auto"><table class="us-utable"><thead><tr><th>Email</th><th>Days</th><th>Views</th><th>Last seen</th></tr></thead><tbody>'
                    + data.top_users.map((t, ti) => '<tr'+(ti >= 10 ? ' class="us-more" hidden' : '')+'><td style="word-break:break-all">'+esc(t.email)+'</td><td><b>'+n(t.days)+'</b></td><td>'+n(t.views)+'</td><td style="white-space:nowrap">'+esc(String(t.last_seen || '').replace(/^(\d{4})-(\d\d)-(\d\d)/, (m0, a, b, c) => dS(a+'-'+b+'-'+c)))+'</td></tr>').join('')
                    + '</tbody></table></div>'
                    + (data.top_users.length > 10 ? '<button id="us-more-btn" class="rs-pill" style="margin-top:10px">Show all '+data.top_users.length+'</button>' : '')
                    : '<div style="color:var(--text-secondary);font-size:13px">No signed-in visits yet.</div>')
               + '</div></div>';
            h += '<div style="font-size:11.5px;color:var(--text-secondary);line-height:1.6;margin-top:12px">'
               + '• A <b>unique visitor</b> is one signed-in Google account, or one browser for people who aren\'t signed in (a random ID kept in that browser). Someone who browses first and then signs in the same day counts once. The same person on two devices without signing in counts twice.<br>'
               + '• Search-engine bots and crawlers are not counted. Days are in Indian time (IST).'
               + (data.excluding_admins ? '<br>• Admin visits (login4amit@gmail.com, amtkulk@gmail.com) are excluded. Untick the box above to include them.' : '')
               + (data.tracking_since ? '<br>• Counting since <b>'+esc(dL(data.tracking_since))+'</b>.' : '')
               + '</div>';
            el.innerHTML = h;
            const mb = document.getElementById('us-more-btn');
            if (mb) mb.addEventListener('click', () => { el.querySelectorAll('tr.us-more').forEach(r => { r.hidden = false; }); mb.remove(); });
            drawCharts();
        };

        const load = async () => {
            const st = document.getElementById('us-status');
            const btn = document.getElementById('us-refresh');
            if (st) st.innerHTML = '<span class="spinner" style="vertical-align:middle;width:12px;height:12px;margin-right:6px"></span>Loading…';
            if (btn) btn.disabled = true;
            try {
                const res = await fetch(`${API_BASE_URL}/admin/usage?days=${days}&exclude_admins=${exclude ? 1 : 0}`, { headers: Auth.headers(), cache: 'no-store' });
                let d; try { d = await res.json(); } catch (e) { throw new Error('Server error (Status: '+res.status+')'); }
                if (!res.ok) throw new Error(d.error || 'Could not load usage');
                if (!alive()) return;
                data = d;
                render();
                if (st) st.innerHTML = 'Updated '+new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
            } catch (e) {
                if (st) st.innerHTML = '<span style="color:var(--red);font-weight:600">'+esc(e.message)+'</span>';
                const el = document.getElementById('us-body');
                if (el && !data) el.innerHTML = '<div class="card" style="padding:20px;color:var(--red)">'+esc(e.message)+'</div>';
            } finally { if (btn) btn.disabled = false; }
        };

        document.getElementById('us-days').addEventListener('change', (e) => { days = +e.target.value; setLS('mw_usage_days', days); load(); });
        document.getElementById('us-excl').addEventListener('change', (e) => { exclude = e.target.checked; setLS('mw_usage_excl', exclude ? '1' : '0'); load(); });
        document.getElementById('us-refresh').addEventListener('click', load);
        const onResize = () => { if (!alive()) { window.removeEventListener('resize', onResize); return; } clearTimeout(resizeT); resizeT = setTimeout(drawCharts, 150); };
        window.addEventListener('resize', onResize);
        load();
    },

    renderOrders(container) {           // old #orders links land on the Orders tab
        return this.renderCorp(container, 'orders');
    },

    // ── Auto Sales Tracker: monthly domestic dispatches by maker (last 4 months) · cars and two-wheelers ──
    renderIpo(container) {
        const esc = (t) => String(t === null || t === undefined ? '' : t).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
        const n = (v, d) => (v === null || v === undefined) ? '—' : Number(v).toLocaleString('en-IN', { maximumFractionDigits: d === undefined ? 2 : d });
        const rs = (v, d) => (v === null || v === undefined) ? '—' : '₹' + n(v, d);
        const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'], DOW = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
        const pd = (iso) => { const p = String(iso).split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); };
        const dS = (iso) => { if (!iso) return '—'; const d = pd(iso); return d.getDate() + ' ' + MON[d.getMonth()]; };
        const dW = (iso) => { const d = pd(iso); return DOW[d.getDay()] + ', ' + d.getDate() + ' ' + MON[d.getMonth()]; };
        const days = (a, b) => Math.round((pd(b) - pd(a)) / 86400000);
        const u = (typeof Auth !== 'undefined' && Auth.user) ? Auth.user() : null;
        const isAdmin = !!(u && u.is_admin);
        let data = null, kind = 'all';
        try { const k = localStorage.getItem('mw_ipo_kind'); if (['all', 'Mainboard', 'SME'].includes(k)) kind = k; } catch (e) {}
        const alive = () => !!document.getElementById('ipo-body');

        container.innerHTML = `
            <div style="margin-bottom:14px">
                <h2 style="margin:0 0 4px">🚀 IPO &amp; GMP</h2>
                <div style="color:var(--text-secondary);font-size:13.5px;line-height:1.55">Every IPO that is open now, opening soon or about to list, with its <b>grey market premium (GMP)</b> — the unofficial premium traders are paying before listing. Updated every 30 minutes.</div>
            </div>
            <div id="ipo-bar" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:14px"></div>
            <div id="ipo-body"><div class="card" style="padding:28px;text-align:center;color:var(--text-secondary)"><span class="spinner"></span> Loading IPOs…</div></div>
            <div class="card" style="margin-top:16px;padding:14px 16px;font-size:12.5px;color:var(--text-secondary);line-height:1.65">
                <b style="color:var(--text-primary)">How to read this</b><br>
                <b>GMP +₹25</b> means people in the grey market are paying ₹25 above the issue price, so the expected listing price is the issue price + ₹25. It is only a sentiment indicator: it is unofficial and unregulated, changes daily, and is often wrong — it can fall sharply just before listing.<br>
                <b>Min investment</b> = 1 lot at the top of the price band (retail investors usually apply at the top price). <b>Subscribed 3×</b> = bids for 3 times the shares on offer; heavy oversubscription lowers your chance of allotment.<br>
                <b>QIB</b> = big institutions (mutual funds, insurers, foreign funds) — the "smart money", usually bidding on the last day. <b>HNI / NII</b> = wealthy individuals and companies bidding above ₹2 lakh. <b>Retail</b> = individuals up to ₹2 lakh. Strong QIB demand is generally read as the best sign.<br>
                <b>Where the money goes:</b> in a <b>fresh issue</b> the company creates new shares and keeps the money (to repay loans, expand, etc.). In an <b>offer for sale (OFS)</b> existing owners — promoters or early investors — sell their shares and take the money; the company gets nothing from that part.<br>
                <b>SME</b> IPOs are small companies with large minimum lots (often ₹1–2.5 lakh) and thinner trading after listing; they carry more risk.<br>
                <span style="font-size:11.5px">Data: NiftyTrader (GMP, dates, lots), NSE (price band, subscription) and Google Search. Not investment advice — read the company's red herring prospectus before applying.</span>
                <span id="ipo-src" style="display:block;font-size:11.5px;margin-top:4px"></span>
            </div>`;

        const statusLine = (x, today) => {
            if (x.status === 'open') {
                const d = x.close ? days(today, x.close) : null;
                return { txt: d === 0 ? 'Closes today' : d === 1 ? 'Closes tomorrow' : 'Closes ' + dW(x.close), col: 'var(--green)', bg: 'rgba(22,163,74,0.10)' };
            }
            if (x.status === 'upcoming') {
                const d = days(today, x.open);
                return { txt: d === 1 ? 'Opens tomorrow' : 'Opens ' + dW(x.open), col: 'var(--text-accent)', bg: 'rgba(79,70,229,0.08)' };
            }
            if (x.status === 'closed') {
                if (x.listing) { const d = days(today, x.listing); return { txt: d === 0 ? 'Lists today' : d === 1 ? 'Lists tomorrow' : 'Lists ' + dW(x.listing), col: '#a16207', bg: 'rgba(161,98,7,0.10)' }; }
                return { txt: 'Closed · listing soon', col: '#a16207', bg: 'rgba(161,98,7,0.10)' };
            }
            return { txt: x.listing === today ? 'Listed today' : 'Listed ' + dS(x.listing), col: 'var(--text-secondary)', bg: 'rgba(15,23,42,0.06)' };
        };
        const timeline = (x, today) => {
            const steps = [['Open', x.open], ['Close', x.close], ['Allotment', x.allotment], ['Listing', x.listing]];
            const reached = steps.filter(([, d]) => d && d <= today).length;
            const fill = reached <= 1 ? 0 : (reached - 1) / 3 * 75;
            return '<div style="position:relative;display:flex;margin-top:12px;font-size:11px">'
                + '<div style="position:absolute;top:5px;left:12.5%;right:12.5%;height:2px;background:var(--border-color)"></div>'
                + '<div style="position:absolute;top:5px;left:12.5%;width:' + fill + '%;height:2px;background:var(--text-accent)"></div>'
                + steps.map(([lab, d]) => {
                    const on = d && d <= today, now = d === today;
                    const col = now ? 'var(--text-accent)' : on ? 'var(--text-primary)' : 'var(--text-secondary)';
                    return '<div style="flex:1;text-align:center;position:relative">'
                        + '<div style="width:8px;height:8px;margin:1px auto 0;border-radius:50%;background:' + (on ? 'var(--text-accent)' : 'var(--bg-card)') + ';border:2px solid ' + (on ? 'var(--text-accent)' : 'var(--border-color)') + '"></div>'
                        + '<div style="color:' + col + ';font-weight:' + (now ? '800' : '600') + ';margin-top:3px">' + lab + '</div><div style="color:' + col + (now ? ';font-weight:800' : '') + '">' + (now ? 'Today' : dS(d)) + '</div></div>';
                }).join('') + '</div>';
        };
        const spark = (arr) => {
            if (!arr || arr.length < 2 || Math.min(...arr) === Math.max(...arr)) return '';
            const w = 54, h = 18, mn = Math.min(...arr), mx = Math.max(...arr), r = mx - mn || 1;
            const pts = arr.map((v, i) => (i * w / (arr.length - 1)).toFixed(1) + ',' + (h - 2 - (v - mn) / r * (h - 4)).toFixed(1)).join(' ');
            const up = arr[arr.length - 1] >= arr[0];
            return '<svg width="' + w + '" height="' + h + '" style="vertical-align:middle" aria-label="GMP trend"><polyline points="' + pts + '" fill="none" stroke="' + (up ? 'var(--green)' : 'var(--red)') + '" stroke-width="1.6" stroke-linejoin="round"/></svg>';
        };
        const DEM = { 'Very strong': ['var(--green)', 'rgba(22,163,74,0.12)'], 'Strong': ['var(--green)', 'rgba(22,163,74,0.08)'], 'Moderate': ['#a16207', 'rgba(161,98,7,0.10)'], 'Flat': ['var(--text-secondary)', 'rgba(15,23,42,0.06)'], 'Weak (below issue price)': ['var(--red)', 'rgba(220,38,38,0.08)'] };

        const lbl = 'font-size:10.5px;color:var(--text-secondary);font-weight:700;letter-spacing:.04em';
        // bar for "times subscribed": 1× (fully subscribed) sits at 35%, 100× fills the bar
        const subW = v => v <= 0 ? 0 : v < 1 ? v * 35 : 35 + 65 * Math.min(1, Math.log10(v) / 2);
        const subsBlock = (x) => {
            const sb = x.subs;
            if (!sb) return x.status === 'open' ? '<div style="margin-top:12px;padding-top:10px;border-top:1px dashed var(--border-color);font-size:11.5px;color:var(--text-secondary)"><span style="' + lbl + '">SUBSCRIPTION</span> · fetching the latest QIB / HNI / Retail figures from NSE & BSE — they appear here within the hour.</div>' : '';
            const row = (lab, v, extra) => (v === null || v === undefined) ? '' :
                '<div style="display:grid;grid-template-columns:96px 1fr 52px;gap:8px;align-items:center;margin-top:5px">'
                + '<div style="font-size:12px">' + lab + '</div>'
                + '<div style="position:relative;height:8px;border-radius:4px;background:rgba(15,23,42,0.07)"><div style="position:absolute;left:0;top:0;bottom:0;width:' + subW(v).toFixed(1) + '%;border-radius:4px;background:' + (v >= 1 ? 'var(--green)' : '#d97706') + '"></div>'
                + '<div title="1× = fully subscribed" style="position:absolute;left:35%;top:-2px;bottom:-2px;width:1px;background:var(--text-secondary);opacity:.5"></div></div>'
                + '<div style="font-size:12.5px;font-weight:800;text-align:right">' + n(v, v >= 100 ? 0 : v >= 10 ? 1 : 2) + '×</div>'
                + (extra ? '<div></div><div style="grid-column:2 / 4;font-size:10.5px;color:var(--text-secondary);margin-top:-3px">' + extra + '</div>' : '') + '</div>';
            const big = sb.bnii !== null && sb.bnii !== undefined, small = sb.snii !== null && sb.snii !== undefined;
            let h = '<div style="margin-top:12px;padding-top:10px;border-top:1px dashed var(--border-color)">'
                + '<div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px"><span style="' + lbl + '">SUBSCRIPTION</span>'
                + (sb.total !== null && sb.total !== undefined ? '<span style="font-size:13px"><b style="font-size:15px;color:' + (sb.total >= 1 ? 'var(--green)' : '#b45309') + '">' + n(sb.total, 2) + '×</b> overall</span>' : '') + '</div>'
                + row('QIB <span style="color:var(--text-secondary);font-size:10.5px">institutions</span>', sb.qib)
                + row('HNI / NII', sb.nii !== null && sb.nii !== undefined ? sb.nii : (big ? sb.bnii : null), big || small ? [big ? 'above ₹10 L: ' + n(sb.bnii, 2) + '×' : '', small ? '₹2–10 L: ' + n(sb.snii, 2) + '×' : ''].filter(Boolean).join(' · ') : '')
                + row('Retail <span style="color:var(--text-secondary);font-size:10.5px">up to ₹2 L</span>', sb.retail)
                + row('Employees', sb.emp);
            h += '<div style="font-size:10.5px;color:var(--text-secondary);margin-top:6px">'
                + (x.retail_chance ? '🎟️ Retail allotment is a lottery: roughly <b>1 in ' + x.retail_chance + '</b> applicants get a lot. ' : (sb.retail !== null && sb.retail !== undefined && sb.retail < 1 ? '🎟️ Retail not fully subscribed yet: every retail applicant should get a lot so far. ' : ''))
                + (sb.as_of ? 'As of ' + esc(sb.as_of) + '.' : '') + '</div></div>';
            return h;
        };
        const KIND = { debt: '💳', expansion: '🏭', working_capital: '🔄', lending: '🏦', acquisition: '🤝', general: '🏢', other: '📌' };
        const moneyBlock = (x) => {
            const m = x.money; if (!m) return '';
            const has = m.fresh_cr !== null && m.fresh_cr !== undefined && m.ofs_cr !== null && m.ofs_cr !== undefined && (m.fresh_cr + m.ofs_cr) > 0;
            if (!has && !(m.objects || []).length) return '';
            let h = '<div style="margin-top:12px;padding-top:10px;border-top:1px dashed var(--border-color)"><div style="' + lbl + '">WHERE THE MONEY GOES</div>';
            if (has) {
                const p = m.fresh_pct;
                h += '<div style="font-size:12.5px;font-weight:700;margin-top:4px">' + esc(m.verdict || '') + '</div>'
                    + '<div style="display:flex;height:10px;border-radius:5px;overflow:hidden;margin-top:6px;background:rgba(15,23,42,0.08)">'
                    + (p > 0 ? '<div style="width:' + p + '%;background:var(--text-accent)"></div>' : '') + (p < 100 ? '<div style="width:' + (100 - p) + '%;background:#94a3b8"></div>' : '') + '</div>'
                    + '<div style="display:flex;justify-content:space-between;gap:8px;font-size:11px;margin-top:4px;flex-wrap:wrap">'
                    + '<span><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:var(--text-accent)"></span> New shares (to company): <b>' + (m.fresh_cr ? '₹' + n(m.fresh_cr, 0) + ' Cr' : 'none') + '</b></span>'
                    + '<span><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:#94a3b8"></span> Shareholders selling (OFS): <b>' + (m.ofs_cr ? '₹' + n(m.ofs_cr, 0) + ' Cr' : 'none') + '</b></span></div>';
                if (m.ofs_cr > 0 && m.sellers) h += '<div style="font-size:11px;color:var(--text-secondary);margin-top:3px">Selling: ' + esc(m.sellers) + ' — this money goes to them, not the company.</div>';
            }
            const objs = (m.objects || []).slice(0, 3);
            if (objs.length && !(has && !m.fresh_cr)) {
                h += '<div style="font-size:11.5px;color:var(--text-secondary);margin-top:7px">The company will use its share for:</div>'
                    + objs.map(o => '<div style="font-size:12.5px;margin-top:3px;display:flex;gap:6px"><span>' + (KIND[o.kind] || '📌') + '</span><span style="flex:1">' + esc(o.what) + '</span>' + (o.cr ? '<b style="white-space:nowrap">₹' + n(o.cr, 0) + ' Cr</b>' : '') + '</div>').join('');
            }
            return h + '</div>';
        };

        const card = (x, today) => {
            const st = statusLine(x, today);
            const g = x.gmp, gp = x.gmp_pct, gcol = g > 0 ? 'var(--green)' : g < 0 ? 'var(--red)' : 'var(--text-secondary)';
            const price = x.price_low && x.price_high && x.price_low !== x.price_high ? '₹' + n(x.price_low, 0) + '–' + n(x.price_high, 0) : rs(x.price_high || x.price_low);
            const dm = x.demand && DEM[x.demand];
            let h = '<div class="card" style="padding:14px 16px;margin:0;display:flex;flex-direction:column">'
                + '<div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">'
                + '<div style="min-width:0"><div style="font-weight:800;font-size:15.5px;line-height:1.3">' + esc(x.name) + '</div>'
                + '<div style="margin-top:3px;display:flex;gap:5px;flex-wrap:wrap">'
                + (x.type ? '<span style="font-size:10.5px;font-weight:700;padding:1px 7px;border-radius:9px;' + (x.type === 'SME' ? 'background:rgba(161,98,7,0.10);color:#a16207' : 'background:rgba(79,70,229,0.08);color:var(--text-accent)') + '">' + esc(x.type) + '</span>' : '')
                + (x.exchange ? '<span style="font-size:10.5px;color:var(--text-secondary)">' + esc(x.exchange) + '</span>' : '') + '</div></div>'
                + '<span style="flex-shrink:0;font-size:11.5px;font-weight:800;padding:3px 9px;border-radius:12px;color:' + st.col + ';background:' + st.bg + '">' + st.txt + '</span></div>'
                + (x.about ? '<div style="font-size:12.5px;color:var(--text-secondary);margin-top:6px;line-height:1.45">' + esc(x.about) + '</div>' : '');
            // GMP block
            h += '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:10px;padding:9px 11px;border-radius:10px;background:var(--bg-secondary, rgba(15,23,42,0.03))">';
            if (g === null || g === undefined) h += '<div style="font-size:12.5px;color:var(--text-secondary)">GMP not quoted yet</div>';
            else h += '<div><div style="font-size:10.5px;color:var(--text-secondary);font-weight:700;letter-spacing:.04em">GMP</div>'
                + '<div style="font-size:20px;font-weight:800;color:' + gcol + ';line-height:1.2">' + (g > 0 ? '+' : g < 0 ? '−' : '') + '₹' + n(Math.abs(g)) + (gp !== undefined && gp !== null ? ' <span style="font-size:13px">(' + (gp > 0 ? '+' : '') + gp + '%)</span>' : '') + '</div>'
                + (x.gmp_change ? '<div style="font-size:11px;font-weight:700;color:' + (x.gmp_change > 0 ? 'var(--green)' : 'var(--red)') + '">' + (x.gmp_change > 0 ? '▲ ' : '▼ ') + '₹' + n(Math.abs(x.gmp_change)) + ' since yesterday</div>' : (x.gmp_trend && x.gmp_trend.length > 1 ? '<div style="font-size:11px;color:var(--text-secondary)">unchanged since yesterday</div>' : '')) + '</div>'
                + '<div style="text-align:right">' + spark(x.gmp_trend)
                + (x.est_listing ? '<div style="font-size:11px;color:var(--text-secondary)">Expected listing</div><div style="font-weight:800;font-size:14px">' + rs(x.est_listing) + '</div>' : '') + '</div>';
            h += '</div>';
            if (dm) h += '<div style="margin-top:7px;font-size:11.5px"><span style="font-weight:700;padding:2px 8px;border-radius:9px;color:' + dm[0] + ';background:' + dm[1] + '">Grey-market demand: ' + esc(x.demand) + '</span></div>';
            // facts
            const fact = (lab, val) => '<div><div style="font-size:10.5px;color:var(--text-secondary)">' + lab + '</div><div style="font-weight:700;font-size:13px">' + val + '</div></div>';
            h += '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(88px,1fr));gap:8px;margin-top:10px">'
                + fact('Price', price)
                + fact('Min. investment', x.min_invest ? rs(x.min_invest, 0) + '<div style="font-size:10.5px;font-weight:500;color:var(--text-secondary)">' + n(x.lot, 0) + ' shares</div>' : (x.lot ? n(x.lot, 0) + ' shares' : '—'))
                + fact('Issue size', x.issue_size_cr ? '₹' + n(x.issue_size_cr, 0) + ' Cr' : '—')
                + (x.subs_total && !x.subs ? fact('Subscribed', n(x.subs_total, 1) + '×' + (x.subs_retail ? '<div style="font-size:10.5px;font-weight:500;color:var(--text-secondary)">retail ' + n(x.subs_retail, 1) + '×</div>' : '')) : '')
                + '</div>';
            h += subsBlock(x) + moneyBlock(x);
            h += timeline(x, today) + '</div>';
            return h;
        };

        const paint = () => {
            if (!alive() || !data) return;
            const today = data.today;
            const items = data.items.filter(x => kind === 'all' || x.type === kind);
            const groups = [['open', '🟢 Open now — apply till the closing date'], ['upcoming', '📅 Opening soon'], ['closed', '⏳ Closed — waiting for allotment & listing'], ['listed', '🔔 Listed in the last few days']];
            const cnt = s => data.items.filter(x => x.status === s && (kind === 'all' || x.type === kind)).length;
            const kb = (k, lab) => '<button class="ipo-k" data-k="' + k + '" style="padding:6px 14px;border-radius:18px;font-weight:700;font-size:12.5px;cursor:pointer;border:1px solid ' + (kind === k ? 'var(--text-accent);background:var(--text-accent);color:#fff' : 'var(--border-color);background:var(--bg-card);color:var(--text-secondary)') + '">' + lab + '</button>';
            document.getElementById('ipo-bar').innerHTML = kb('all', 'All') + kb('Mainboard', 'Mainboard') + kb('SME', 'SME')
                + '<span style="font-size:12.5px;color:var(--text-secondary);margin-left:6px">' + cnt('open') + ' open · ' + cnt('upcoming') + ' upcoming · ' + cnt('closed') + ' listing soon</span>'
                + (isAdmin ? '<button id="ipo-rf" style="margin-left:auto;padding:5px 12px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);cursor:pointer;font-size:12px">↻ Refresh now (admin)</button>' : '');
            document.querySelectorAll('.ipo-k').forEach(b => b.addEventListener('click', () => { kind = b.dataset.k; try { localStorage.setItem('mw_ipo_kind', kind); } catch (e) {} paint(); }));
            const rf = document.getElementById('ipo-rf');
            if (rf) rf.addEventListener('click', async () => {
                rf.disabled = true; rf.innerHTML = '<span class="spinner"></span> Fetching…';
                try {
                    const d = await api.refreshIpo(true); data = d; paint();
                    const s = d.sources_detail || {};
                    const msg = Object.keys(s).map(k => k + ': ' + (s[k].ok ? s[k].rows + ' rows' : 'failed ' + (s[k].err || []).join('; '))).join(' · ');
                    const el = document.getElementById('ipo-src'); if (el) el.innerHTML = '<b>Last refresh:</b> ' + esc(msg);
                } catch (e) { rf.disabled = false; rf.textContent = '↻ ' + e.message; }
            });
            let h = '';
            groups.forEach(([s, title]) => {
                const g = items.filter(x => x.status === s);
                if (!g.length) return;
                h += '<div class="section-title" style="margin:16px 0 8px">' + title + ' (' + g.length + ')</div>'
                    + '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px">' + g.map(x => card(x, today)).join('') + '</div>';
            });
            if (!h) h = '<div class="card" style="padding:24px;text-align:center;color:var(--text-secondary)">' + (data.items.length ? 'No ' + (kind === 'SME' ? 'SME' : 'mainboard') + ' IPOs right now. Try "All".' : 'No IPO data yet — the server is fetching it. Check back in a few minutes.') + '</div>';
            document.getElementById('ipo-body').innerHTML = h;
            const src = document.getElementById('ipo-src');
            if (src && !src.innerHTML) src.textContent = data.updated ? 'Last updated ' + data.updated + ' IST.' : '';
        };
        const load = async () => {
            try { data = await api.fetchIpo(); paint(); }
            catch (e) { if (alive()) document.getElementById('ipo-body').innerHTML = '<div class="card" style="padding:20px;color:var(--red)">Could not load IPOs: ' + esc(e.message) + '</div>'; }
        };
        load();
        const t = setInterval(() => { if (!alive()) return clearInterval(t); if (!document.hidden) load(); }, 10 * 60 * 1000);
    },

    renderAutoSales(container) {
        const esc = (t) => String(t === null || t === undefined ? '' : t).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
        const n = (v) => (v === null || v === undefined) ? '—' : Number(v).toLocaleString('en-IN');
        const pct = (v, plain) => {
            if (v === null || v === undefined) return '<span style="color:var(--text-secondary)">—</span>';
            const col = v > 0 ? 'var(--green)' : v < 0 ? 'var(--red)' : 'var(--text-secondary)';
            return '<span style="color:' + col + ';font-weight:700">' + (v > 0 ? '+' : '') + v.toFixed(1) + '%</span>';
        };
        const lakh = (v) => v >= 100000 ? (v / 100000).toFixed(2) + ' lakh' : n(v);
        const dLong = (iso) => { try { return new Date(iso + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }); } catch (e) { return iso; } };
        const u = (typeof Auth !== 'undefined' && Auth.user) ? Auth.user() : null;
        const isAdmin = !!(u && u.is_admin);
        let data = null, mode = 'units', resizeT = null, reqId = 0;
        const SEGS = {
            pv: { tab: '🚗 Cars', title: '🚗 Car Sales Tracker', maker: 'Carmaker', makers: 'carmakers', what: 'passenger-vehicle',
                  intro: 'Domestic passenger-vehicle sales by carmaker for the last 4 months. Carmakers publish the previous month\'s numbers on the <b>1st of every month</b>.',
                  noFilings: 'Maruti Suzuki, Tata Motors PV, Mahindra and Hyundai file their monthly numbers on the 1st.',
                  scope: 'Domestic passenger vehicles only (cars, SUVs, MPVs). Exports and supplies to other carmakers are excluded. Skoda and Volkswagen are combined.' },
            '2w': { tab: '🏍️ Two-wheelers', title: '🏍️ Two-Wheeler Sales Tracker', maker: 'Maker', makers: 'two-wheeler makers', what: 'two-wheeler',
                  intro: 'Domestic two-wheeler sales (motorcycles, scooters and mopeds, petrol and electric) by maker for the last 4 months. Makers publish the previous month\'s numbers on the <b>1st of every month</b>.',
                  noFilings: 'Hero MotoCorp, TVS Motor, Bajaj Auto, Eicher (Royal Enfield) and Ather file their monthly numbers on the 1st.',
                  scope: 'Domestic two-wheelers only: motorcycles, scooters and mopeds, including electric ones. Exports are excluded. Royal Enfield is part of Eicher Motors. Honda, Suzuki and Yamaha are not listed in India. Ola Electric does not publish monthly dispatches, so its row shows <b>VAHAN registrations</b> (vehicles registered to buyers); it is not counted in the total or the market share.' },
        };
        let seg = 'pv';
        try { const sv = localStorage.getItem('mw_autosales_seg'); if (SEGS[sv]) seg = sv; } catch (e) {}
        const S = () => SEGS[seg];

        container.innerHTML = `
            <div style="margin-bottom:14px">
                <div id="as-tabs" role="tablist" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px"></div>
                <h2 id="as-title" style="font-size:22px;font-weight:800;color:var(--text-primary);margin-bottom:4px"></h2>
                <p id="as-intro" style="font-size:13px;color:var(--text-secondary);line-height:1.6"></p>
            </div>
            <div id="as-body"><div class="card" style="text-align:center;padding:36px"><span class="spinner"></span></div></div>
            <div style="font-size:11.5px;color:var(--text-secondary);text-align:center;margin-top:14px;line-height:1.6">Figures are company-reported dispatches compiled from company releases and trade publications. They can be revised later. Not investment advice.</div>
        `;
        const alive = () => !!document.getElementById('as-body');

        // ── line chart: one line per carmaker across the months (SVG, hover/tap tooltips) ──
        const lineChart = (host) => {
            if (!host || !data) return;
            const months = data.months, cos = data.companies.slice(0, 6);
            const val = (c, i) => mode === 'share' ? c.cells[i].share : c.cells[i].units;
            const W = Math.max(280, host.clientWidth || 600), H = 250;
            const m = { t: 14, r: 14, b: 28, l: mode === 'share' ? 36 : 54 };
            const iw = W - m.l - m.r, ih = H - m.t - m.b;
            const all = []; cos.forEach(c => months.forEach((_, i) => { const v = val(c, i); if (v !== null && v !== undefined) all.push(v); }));
            const maxV = Math.max(1, ...all);
            const step = (() => { const raw = maxV / 4, p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
                return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; })();
            const top = Math.ceil(maxV / step) * step;
            const x = (i) => m.l + (months.length === 1 ? iw / 2 : i * iw / (months.length - 1));
            const y = (v) => m.t + ih - (v / top) * ih;
            const yl = (v) => mode === 'share' ? v + '%' : (v >= 100000 ? (v / 100000).toFixed(v % 100000 ? 1 : 0) + 'L' : v >= 1000 ? Math.round(v / 1000) + 'k' : v);
            let svg = '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Sales by maker" style="display:block;max-width:100%">';
            for (let v = 0; v <= top + 1e-9; v += step)
                svg += '<line x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + y(v) + '" y2="' + y(v) + '" stroke="rgba(100,116,139,' + (v === 0 ? '0.45' : '0.15') + ')"/>'
                     + '<text x="' + (m.l - 6) + '" y="' + (y(v) + 4) + '" text-anchor="end" font-size="10.5" fill="#64748b">' + yl(+v.toFixed(4)) + '</text>';
            months.forEach((mo, i) => {
                const anchor = i === 0 ? 'start' : i === months.length - 1 ? 'end' : 'middle';
                svg += '<text x="' + x(i) + '" y="' + (H - 8) + '" text-anchor="' + anchor + '" font-size="10.5" fill="#64748b">' + esc(mo.short) + '</text>';
            });
            cos.forEach(c => {
                let d = '', pts = '';
                months.forEach((_, i) => {
                    const v = val(c, i); if (v === null || v === undefined) return;
                    d += (d ? ' L' : 'M') + x(i) + ',' + y(v);
                    pts += '<circle cx="' + x(i) + '" cy="' + y(v) + '" r="3.5" fill="' + c.color + '" stroke="#fff" stroke-width="1.5"/>';
                });
                svg += '<path d="' + d + '" fill="none" stroke="' + c.color + '" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>' + pts;
            });
            const colW = months.length > 1 ? iw / (months.length - 1) : iw;
            months.forEach((_, i) => {
                const x0 = Math.max(m.l - 10, x(i) - colW / 2), x1 = Math.min(W, x(i) + colW / 2);
                svg += '<rect class="as-hit" data-i="' + i + '" x="' + x0 + '" y="' + m.t + '" width="' + (x1 - x0) + '" height="' + ih + '" fill="transparent"/>';
            });
            svg += '</svg>';
            host.style.position = 'relative';
            host.innerHTML = svg + '<div class="us-tip" hidden></div>';
            const tip = host.querySelector('.us-tip');
            host.querySelectorAll('.as-hit').forEach(r => {
                const show = () => {
                    const i = +r.getAttribute('data-i');
                    tip.innerHTML = '<div style="font-weight:800;margin-bottom:4px">' + esc(months[i].label) + '</div>'
                        + cos.map(c => '<div style="display:flex;justify-content:space-between;gap:14px"><span><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:' + c.color + ';margin-right:5px"></span>' + esc(c.name) + '</span><b>'
                            + (mode === 'share' ? (c.cells[i].share !== null ? c.cells[i].share + '%' : '—') : n(c.cells[i].units)) + '</b></div>').join('');
                    tip.hidden = false;
                    const tw = tip.offsetWidth;
                    tip.style.left = Math.max(0, Math.min(W - tw, x(i) - tw / 2)) + 'px';
                    tip.style.top = '0px';
                };
                r.addEventListener('mouseenter', show);
                r.addEventListener('click', show);
            });
            host.addEventListener('mouseleave', () => { tip.hidden = true; });
        };

        const adminHtml = () => {
            const months = Object.keys(data.raw || {}).sort();
            const next = data.next_release ? data.next_release.month : '';
            const opts = [next].concat(months.slice().reverse()).filter((v, i, a) => v && a.indexOf(v) === i);
            const au = data.auto || {};
            return '<div class="card" style="margin-top:16px;border-top:3px solid #7c3aed"><div class="section-title">🛠 Admin · add or correct a month</div>'
                + '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:0 0 10px;font-size:12.5px;color:var(--text-secondary)">'
                + (au.enabled ? '<span>🤖 New months are collected automatically from the 1st (official NSE filings + web search, every 30 min). You only need this form to correct a number.' + (au.last_run ? ' Last check: ' + esc(au.last_run) + '.' : '') + '</span>'
                    + '<button id="as-now" class="btn" style="padding:6px 12px;font-size:12px">🔎 Look for new numbers now</button>'
                    : '<span>Automatic collection is off (needs GEMINI_API_KEY on the server).</span>')
                + '</div>'
                + '<p style="font-size:12.5px;color:var(--text-secondary);margin:0 0 10px;line-height:1.6">On the 1st, open the filings above (or a trade report), then enter each maker\'s <b>domestic</b> ' + S().what + ' sales and the same month last year. Leave a row blank if it isn\'t out yet. Only admins see this.</p>'
                + '<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:10px">'
                + '<label style="font-size:13px;color:var(--text-secondary)">Month <select id="as-m" class="rs-pick" style="max-width:none">'
                + opts.map(mo => '<option value="' + mo + '">' + esc(new Date(mo + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })) + (data.raw[mo] ? ' (saved)' : ' (new)') + '</option>').join('')
                + '</select></label></div>'
                + '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:13px;min-width:380px"><thead><tr style="text-align:left;color:var(--text-secondary);font-size:11.5px;text-transform:uppercase">'
                + '<th style="padding:6px">' + S().maker + '</th><th style="padding:6px">This month</th><th style="padding:6px">Same month last year</th></tr></thead><tbody>'
                + data.company_list.map(c => '<tr><td style="padding:4px 6px;font-weight:600">' + esc(c.name) + (c.retail ? '<div style="font-size:11px;font-weight:500;color:#a16207">VAHAN registrations</div>' : '') + '</td>'
                    + '<td style="padding:4px 6px"><input class="as-in" data-k="' + c.key + '" data-f="units" inputmode="numeric" placeholder="e.g. 1,80,000" style="width:100%;max-width:150px;padding:6px 8px;border:1px solid var(--border-color);border-radius:8px;font:inherit"></td>'
                    + '<td style="padding:4px 6px"><input class="as-in" data-k="' + c.key + '" data-f="ly" inputmode="numeric" style="width:100%;max-width:150px;padding:6px 8px;border:1px solid var(--border-color);border-radius:8px;font:inherit"></td></tr>').join('')
                + '</tbody></table></div>'
                + '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px;margin-top:10px">'
                + '<input id="as-ind" inputmode="numeric" placeholder="Industry total (optional)" style="padding:7px 9px;border:1px solid var(--border-color);border-radius:8px;font:inherit;font-size:13px">'
                + '<input id="as-indly" inputmode="numeric" placeholder="Industry total last year (optional)" style="padding:7px 9px;border:1px solid var(--border-color);border-radius:8px;font:inherit;font-size:13px">'
                + '<input id="as-srcn" placeholder="Source name (e.g. Autocar India)" style="padding:7px 9px;border:1px solid var(--border-color);border-radius:8px;font:inherit;font-size:13px">'
                + '<input id="as-srcu" placeholder="Source link (https://…)" style="padding:7px 9px;border:1px solid var(--border-color);border-radius:8px;font:inherit"></div>'
                + '<div style="display:flex;gap:10px;align-items:center;margin-top:12px;flex-wrap:wrap"><button id="as-save" class="btn" style="padding:8px 18px;font-size:13px;font-weight:700">💾 Save month</button>'
                + '<button id="as-del" class="btn" style="padding:8px 14px;font-size:13px;background:transparent;color:var(--red);border:1px solid var(--red)">Delete month</button>'
                + '<span id="as-msg" style="font-size:12.5px;color:var(--text-secondary)"></span></div></div>';
        };

        const wireAdmin = () => {
            const nowBtn = document.getElementById('as-now');
            if (nowBtn) nowBtn.addEventListener('click', async () => {
                nowBtn.disabled = true; nowBtn.textContent = 'Looking… (about a minute)';
                try {
                    await api.collectAutoSales(seg);
                    setTimeout(async () => { try { data = await api.fetchAutoSales(seg); if (alive()) render(); } catch (e) {} }, 75000);
                } catch (e) { nowBtn.textContent = e.message || 'Could not start'; }
            });
            const sel = document.getElementById('as-m'); if (!sel) return;
            const fill = () => {
                const r = data.raw[sel.value] || { rows: {}, sources: [] };
                document.querySelectorAll('.as-in').forEach(inp => {
                    const v = (r.rows[inp.dataset.k] || {})[inp.dataset.f];
                    inp.value = (v === null || v === undefined) ? '' : Number(v).toLocaleString('en-IN');
                });
                document.getElementById('as-ind').value = r.industry ? Number(r.industry).toLocaleString('en-IN') : '';
                document.getElementById('as-indly').value = r.industry_ly ? Number(r.industry_ly).toLocaleString('en-IN') : '';
                const s0 = (r.sources || [])[0] || ['', ''];
                document.getElementById('as-srcn').value = s0[0]; document.getElementById('as-srcu').value = s0[1];
                document.getElementById('as-del').style.display = data.raw[sel.value] ? '' : 'none';
            };
            sel.addEventListener('change', fill); fill();
            const msg = (t, bad) => { const el = document.getElementById('as-msg'); el.textContent = t; el.style.color = bad ? 'var(--red)' : 'var(--green)'; };
            const send = async (payload, okText) => {
                try {
                    const fresh = await api.saveAutoSales(payload);
                    data = fresh; const keep = payload.month; render();
                    const s2 = document.getElementById('as-m'); if (s2 && [...s2.options].some(o => o.value === keep)) { s2.value = keep; s2.dispatchEvent(new Event('change')); }
                    const el = document.getElementById('as-msg'); if (el) { el.textContent = okText; el.style.color = 'var(--green)'; }
                } catch (e) { msg(e.message || 'Could not save', true); }
            };
            document.getElementById('as-save').addEventListener('click', () => {
                const rows = {};
                document.querySelectorAll('.as-in').forEach(inp => { const v = inp.value.replace(/[,\s]/g, ''); if (!v) return; (rows[inp.dataset.k] = rows[inp.dataset.k] || {})[inp.dataset.f] = v; });
                const sn = document.getElementById('as-srcn').value.trim(), su = document.getElementById('as-srcu').value.trim();
                send({ seg, month: sel.value, rows, industry: document.getElementById('as-ind').value.replace(/[,\s]/g, '') || null,
                       industry_ly: document.getElementById('as-indly').value.replace(/[,\s]/g, '') || null,
                       sources: su ? [[sn || 'Source', su]] : [] }, '✓ Saved');
            });
            document.getElementById('as-del').addEventListener('click', () => {
                if (!window.confirm || window.confirm('Delete ' + sel.options[sel.selectedIndex].text + '?')) send({ seg, month: sel.value, delete: true }, '✓ Deleted');
            });
        };

        const render = () => {
            const el = document.getElementById('as-body'); if (!el || !data) return;
            const M = data.months, C = data.companies;
            if (!M.length) { el.innerHTML = '<div class="card" style="text-align:center;padding:36px;color:var(--text-secondary)">No sales data yet.</div>'; return; }
            const li = M.length - 1;                                   // newest column (may still be filling in)
            const ri = (data.ref_index >= 0 ? data.ref_index : li);     // last complete month: tiles + share
            const L = M[ri], P = M[li].partial ? M[li] : null;
            let h = '';
            // status
            const nr = data.next_release;
            if (P) {
                h += '<div class="card" style="border-left:4px solid var(--yellow);background:rgba(217,119,6,0.06);margin-bottom:14px;font-size:13px;line-height:1.6">'
                   + '🔄 <b>' + esc(P.label) + ' numbers are coming in: ' + P.reported + ' of ' + P.expected + ' ' + S().makers + ' so far.</b> '
                   + 'The table fills in by itself as makers publish (checked every 30 minutes). Market share and the tiles below stay on ' + esc(L.label) + ' until everyone is in.'
                   + (data.auto && data.auto.last_run ? '<div style="font-size:11.5px;color:var(--text-secondary);margin-top:2px">Last checked ' + esc(data.auto.last_run) + '</div>' : '')
                   + '</div>';
            } else if (data.due_now && nr) {
                h += '<div class="card" style="border-left:4px solid var(--yellow);background:rgba(217,119,6,0.06);margin-bottom:14px;font-size:13px;line-height:1.6">'
                   + '📅 <b>' + esc(nr.label) + ' numbers are due.</b> Makers publish them from the 1st of the month, through the day; the official company filings are listed below as they arrive. The table moves to ' + esc(nr.label) + ' once most numbers are in.</div>';
            }
            // KPI tiles
            const big = C.filter(c => !c.retail && (c.cells[ri].units || 0) >= 20000 && c.cells[ri].yoy !== null);
            const best = big.slice().sort((a, b) => b.cells[ri].yoy - a.cells[ri].yoy)[0];
            const worst = big.slice().sort((a, b) => a.cells[ri].yoy - b.cells[ri].yoy)[0];
            const leader = C[0];
            const tile = (label, value, sub) => '<div class="card" style="padding:14px 16px;margin:0"><div style="font-size:10.5px;color:var(--text-secondary);text-transform:uppercase;font-weight:700;letter-spacing:.03em">' + label + '</div>'
                + '<div style="font-size:clamp(17px,4.6vw,21px);font-weight:800;color:var(--text-primary);margin-top:4px;font-variant-numeric:tabular-nums;line-height:1.25">' + value + '</div><div style="font-size:12px;color:var(--text-secondary);margin-top:2px">' + sub + '</div></div>';
            h += '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:14px">'
               + tile(esc(L.label) + ' · total', lakh(L.total), pct(L.total_yoy) + ' vs last year · ' + pct(L.total_mom) + ' vs last month')
               + tile('Market leader', esc(leader.name), leader.cells[ri].share + '% share · ' + n(leader.cells[ri].units) + ' units')
               + (best ? tile('Fastest growing', esc(best.name), pct(best.cells[ri].yoy) + ' vs last year') : '')
               + (worst && worst.cells[ri].yoy < 0 ? tile('Biggest decline', esc(worst.name), pct(worst.cells[ri].yoy) + ' vs last year') : '')
               + '</div>';
            // table
            const th = 'padding:9px 10px;font-size:11px;text-transform:uppercase;color:var(--text-secondary);font-weight:700;white-space:nowrap';
            const td = 'padding:9px 10px;border-top:1px solid var(--border-color);white-space:nowrap;font-variant-numeric:tabular-nums';
            h += '<div class="card" style="padding:0;overflow:hidden"><div style="padding:14px 16px 6px"><div class="section-title" style="margin:0">Sales by ' + S().maker.toLowerCase() + ' <span style="font-size:11px;font-weight:500;color:var(--text-secondary)">· units sold in India · % vs same month last year</span></div></div>'
               + '<div id="as-tbl" style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:13px"><thead><tr>'
               + '<th style="' + th + ';text-align:left;position:sticky;left:0;background:var(--bg-card)">' + S().maker + '</th>'
               + M.map((mo, i) => '<th style="' + th + ';text-align:right' + (i === li ? ';color:var(--text-primary)' : '') + '">' + esc(mo.short)
                    + (mo.partial ? '<div style="font-size:10px;font-weight:700;color:#a16207;text-transform:none;letter-spacing:0">' + mo.reported + ' of ' + mo.expected + ' in</div>' : '') + '</th>').join('')
               + '<th style="' + th + ';text-align:right">vs ' + esc(M.length > 1 ? M[li - 1].short.split(' ')[0] : 'prev') + '</th><th style="' + th + ';text-align:right">Share' + (P ? ' (' + esc(L.short.split(' ')[0]) + ')' : '') + '</th></tr></thead><tbody>';
            C.forEach(c => {
                const lc = c.cells[li];
                h += '<tr><td style="' + td + ';position:sticky;left:0;background:var(--bg-card)"><div style="display:flex;align-items:center;gap:7px"><span style="width:9px;height:9px;border-radius:3px;flex-shrink:0;background:' + c.color + '"></span><b style="color:var(--text-primary)">' + esc(c.name) + '</b></div>'
                   + (c.symbol ? '<div style="font-size:11px;color:var(--text-secondary);margin:2px 0 0 16px">NSE: ' + esc(c.symbol) + app.stockLinks(c.symbol) + '</div>' : '')
                   + (c.retail ? '<div style="font-size:11px;color:#a16207;margin:2px 0 0 16px;font-weight:600">VAHAN registrations · not in total</div>' : '') + '</td>'
                   + c.cells.map((x, i) => '<td style="' + td + ';text-align:right">' + (x.units === null && M[i].partial ? '<span style="font-size:11.5px;color:var(--text-secondary);font-style:italic">awaited</span>' : '<div style="font-weight:' + (i === li ? 800 : 600) + ';color:var(--text-primary)">' + n(x.units) + '</div><div style="font-size:11.5px">' + (x.units ? pct(x.yoy) : '') + '</div>') + '</td>').join('')
                   + '<td style="' + td + ';text-align:right">' + pct(lc.mom) + '</td>'
                   + '<td style="' + td + ';text-align:right;font-weight:700">' + (c.cells[ri].share !== null ? c.cells[ri].share + '%' : '—') + '</td></tr>';
            });
            h += '<tr><td style="' + td + ';border-top:2px solid var(--border-color);position:sticky;left:0;background:var(--bg-card)"><b>Total (' + (seg === 'pv' ? 'carmakers' : 'makers') + ' above)</b></td>'
               + M.map((mo, i) => '<td style="' + td + ';border-top:2px solid var(--border-color);text-align:right"><div style="font-weight:800">' + (mo.total ? n(mo.total) : '—') + '</div><div style="font-size:11.5px">' + (mo.total ? pct(mo.total_yoy) : '') + '</div>'
                    + (mo.partial ? '<div style="font-size:10.5px;color:#a16207">so far (' + mo.reported + ' of ' + mo.expected + ')</div>' : '') + '</td>').join('')
               + '<td style="' + td + ';border-top:2px solid var(--border-color);text-align:right">' + pct(M[li].total_mom) + '</td><td style="' + td + ';border-top:2px solid var(--border-color);text-align:right;font-weight:700">100%</td></tr>';
            const ind = M.filter(mo => mo.industry);
            if (ind.length) h += '<tr><td style="' + td + ';position:sticky;left:0;background:var(--bg-card);color:var(--text-secondary)">Whole industry</td>'
               + M.map(mo => '<td style="' + td + ';text-align:right;color:var(--text-secondary)">' + (mo.industry ? (mo.industry_approx ? '≈' : '') + n(mo.industry) + (mo.industry_yoy !== null ? '<div style="font-size:11.5px">' + pct(mo.industry_yoy) + '</div>' : '') : '—') + '</td>').join('')
               + '<td style="' + td + '"></td><td style="' + td + '"></td></tr>';
            h += '</tbody></table></div></div>';
            // chart
            h += '<div class="card" style="margin-top:16px"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px">'
               + '<div class="section-title" style="margin:0">Trend · top 6 ' + S().makers + '</div>'
               + '<div style="display:flex;gap:6px">' + [['units', 'Units'], ['share', 'Market share']].map(([k, t]) => '<button class="as-mode btn" data-m="' + k + '" style="padding:5px 12px;font-size:12px;' + (mode === k ? '' : 'background:transparent;color:var(--text-primary);border:1px solid var(--border-color)') + '">' + t + '</button>').join('') + '</div></div>'
               + '<div id="as-chart"></div><div style="display:flex;flex-wrap:wrap;gap:6px 14px;margin-top:8px;font-size:12px;color:var(--text-secondary)">'
               + C.slice(0, 6).map(c => '<span><span style="display:inline-block;width:10px;height:3px;border-radius:2px;background:' + c.color + ';vertical-align:middle;margin-right:5px"></span>' + esc(c.name) + '</span>').join('') + '</div></div>';
            // filings
            const F = data.filings || [];
            h += '<div class="card" style="margin-top:16px"><div class="section-title">📄 Official sales filings on NSE <span style="font-size:11px;font-weight:500;color:var(--text-secondary)">· listed ' + S().makers + ', last 7 days, checked every 5 minutes</span></div>'
               + (F.length ? '<div style="display:grid;gap:8px">' + F.map(f => '<div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;font-size:13px;padding:8px 0;border-top:1px solid var(--border-color)">'
                    + '<div style="min-width:0;flex:1 1 260px"><b style="color:var(--text-primary)">' + esc(f.company) + '</b>' + (f.symbol ? app.stockLinks(f.symbol) : '') + '<div style="font-size:12px;color:var(--text-secondary);margin-top:2px">' + esc(f.headline || '') + '</div></div>'
                    + '<div style="text-align:right;font-size:12px;color:var(--text-secondary)">' + esc(f.when) + (f.pdf_url ? '<div><a href="' + esc(f.pdf_url) + '" target="_blank" rel="noopener" style="color:var(--text-accent);font-weight:700;text-decoration:none">Open filing ↗</a></div>' : '') + '</div></div>').join('') + '</div>'
                    : '<div style="font-size:13px;color:var(--text-secondary);line-height:1.6">No sales filings in the last 7 days. ' + S().noFilings + ' They will show here within a few minutes.</div>')
               + '</div>';
            // notes + sources
            h += '<div class="card" style="margin-top:16px;font-size:12.5px;color:var(--text-secondary);line-height:1.7"><div class="section-title">ℹ️ About these numbers</div>'
               + '<div>• These are <b>dispatches from factories to dealers</b> (wholesales), which is what the makers report on the 1st. Showroom sales to buyers (VAHAN registrations) come out separately and differ month to month.</div>'
               + '<div>• ' + S().scope + '</div>'
               + M.filter(mo => mo.note).map(mo => '<div>• ' + esc(mo.note) + '</div>').join('')
               + '<div>• Festive timing moves sales between months (Navratri/Diwali fell in Sep–Oct 2026), so compare with the same month last year as well as last month.</div>'
               + (nr ? '<div>• <b>Next update:</b> ' + esc(nr.label) + ' numbers, due ' + dLong(nr.date) + '.</div>' : '')
               + '<div style="margin-top:6px"><b>Sources:</b> ' + M.map(mo => esc(mo.short) + ': ' + (mo.sources.length ? mo.sources.map(s => '<a href="' + esc(s[1]) + '" target="_blank" rel="noopener" style="color:var(--text-accent);text-decoration:none">' + esc(s[0]) + '</a>').join(', ') : 'entered by admin')).join(' · ') + '</div></div>';
            if (isAdmin) h += adminHtml();
            el.innerHTML = h;
            const tbl = document.getElementById('as-tbl');               // phones: start on the newest month
            if (tbl && tbl.scrollWidth > tbl.clientWidth) {
                const ths = tbl.querySelectorAll('thead th');
                if (ths[li + 1]) tbl.scrollLeft = ths[li + 1].offsetLeft - ths[0].offsetWidth;   // newest month just right of the frozen name column
            }
            lineChart(document.getElementById('as-chart'));
            el.querySelectorAll('.as-mode').forEach(b => b.addEventListener('click', () => {          // redraw only the chart (keeps admin inputs)
                mode = b.dataset.m;
                el.querySelectorAll('.as-mode').forEach(z => z.setAttribute('style', 'padding:5px 12px;font-size:12px;' + (z.dataset.m === mode ? '' : 'background:transparent;color:var(--text-primary);border:1px solid var(--border-color)')));
                lineChart(document.getElementById('as-chart'));
            }));
            if (isAdmin) wireAdmin();
        };

        window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => { if (alive()) lineChart(document.getElementById('as-chart')); }, 150); });
        const paintHead = () => {
            const tabs = document.getElementById('as-tabs'); if (!tabs) return;
            tabs.innerHTML = Object.keys(SEGS).map(k => '<button class="as-seg btn" role="tab" aria-selected="' + (k === seg) + '" data-s="' + k + '" style="padding:7px 16px;font-size:13px;font-weight:700;' + (k === seg ? '' : 'background:transparent;color:var(--text-primary);border:1px solid var(--border-color)') + '">' + SEGS[k].tab + '</button>').join('');
            document.getElementById('as-title').textContent = S().title;
            document.getElementById('as-intro').innerHTML = S().intro;
            tabs.querySelectorAll('.as-seg').forEach(b => b.addEventListener('click', () => {
                if (b.dataset.s === seg) return;
                seg = b.dataset.s;
                try { localStorage.setItem('mw_autosales_seg', seg); } catch (e) {}
                load();
            }));
        };
        const load = async () => {
            const my = ++reqId; data = null; paintHead();
            const el = document.getElementById('as-body');
            if (el) el.innerHTML = '<div class="card" style="text-align:center;padding:36px"><span class="spinner"></span></div>';
            try { const d = await api.fetchAutoSales(seg); if (my !== reqId || !alive()) return; data = d; render(); }
            catch (e) { if (my !== reqId) return; const el2 = document.getElementById('as-body'); if (el2) el2.innerHTML = '<div class="card" style="text-align:center;padding:36px;color:var(--red)">Could not load sales: ' + esc(e.message) + '</div>'; }
        };
        load();
        // While a month is coming in, pick up new numbers by itself (every 5 minutes, tab visible,
        // not while an admin is typing in the form).
        const refreshT = setInterval(async () => {
            if (!alive()) { clearInterval(refreshT); return; }
            if (document.hidden || !data || !(data.partial || data.due_now)) return;
            const ae = document.activeElement; if (ae && ae.closest && ae.closest('#as-body') && /INPUT|SELECT|TEXTAREA/.test(ae.tagName)) return;
            try { const d = await api.fetchAutoSales(seg); if (alive() && d.segment === seg) { data = d; render(); } } catch (e) {}
        }, 300000);
    },

    renderResults(container) {
        // Nifty50 Result Analyzer: last 4 quarters per company, side by side.
        const esc = (s) => String(s === null || s === undefined ? '' : s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
        const getLS = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
        const setLS = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
        const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
        const DOW = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
        const pd = (iso) => { if (!iso) return null; const p = iso.split('-').map(Number); return new Date(p[0], p[1]-1, p[2]); };
        const dShort = (iso) => { const d = pd(iso); return d ? d.getDate()+' '+MON[d.getMonth()] : ''; };
        const dLong = (iso) => { const d = pd(iso); return d ? DOW[d.getDay()]+', '+d.getDate()+' '+MON[d.getMonth()]+' '+d.getFullYear() : ''; };
        const fmtNum = (v, unit) => {
            if (v === null || v === undefined) return '—';
            if (unit === 'pct') return v.toFixed(2).replace(/\.?0+$/, '') + '%';
            if (unit === 'rs') return '₹' + v.toFixed(2);
            const a = Math.abs(v);
            return (v < 0 ? '−' : '') + a.toLocaleString('en-IN', { maximumFractionDigits: a < 100 ? 1 : 0 });
        };
        // change vs a base: % for money, percentage points for ratios
        const change = (v, b, unit, lowerBetter) => {
            if (v === null || v === undefined || b === null || b === undefined) return null;
            let txt, good;
            if (unit === 'pct') {
                const d = v - b;
                txt = (d >= 0 ? '+' : '−') + Math.abs(d).toFixed(Math.abs(d) < 1 ? 2 : 1) + ' pp';
                good = lowerBetter ? d < 0 : d > 0;
                if (Math.abs(d) < 0.005) { txt = 'flat'; good = null; }
            } else {
                if (b === 0) return null;
                if (b < 0 && v >= 0) return { txt: 'turned +', good: true };
                if (b < 0) return null;
                const p = (v / b - 1) * 100;
                txt = (p >= 0 ? '+' : '−') + Math.abs(p).toFixed(Math.abs(p) < 10 ? 1 : 0) + '%';
                good = p > 0;
                if (Math.abs(p) < 0.05) { txt = 'flat'; good = null; }
            }
            return { txt, good };
        };
        const chg = (c, lbl) => c ? '<span class="rs-chg '+(c.good === null ? '' : (c.good ? 'up' : 'dn'))+'">'+lbl+' '+esc(c.txt)+'</span>' : '';

        let data = null, sel = getLS('mw_res_sym'), filter = getLS('mw_res_filter') || 'all', q = '';
        let pollTimer = null, loadSeq = 0, updating = false, searching = false;
        const lookups = {};                                   // any-company searches (sym → record)
        let recent = []; try { recent = JSON.parse(getLS('mw_res_recent') || '[]').slice(0, 6); } catch (e) { recent = []; }

        container.innerHTML = `
            <div style="margin-bottom:14px">
                <h2 style="font-size:22px;font-weight:800;color:var(--text-primary);margin-bottom:4px">📊 Nifty50 Result Analyzer</h2>
                <p id="rs-sub" style="font-size:13px;color:var(--text-secondary)">Quarterly results of every Nifty 50 company, last 4 quarters side by side.</p>
            </div>
            <div class="card" style="margin-bottom:14px;padding:12px 16px;display:flex;gap:10px;align-items:center;flex-wrap:wrap">
                <div id="rs-status" style="font-size:12.5px;color:var(--text-secondary);flex:1;min-width:220px"></div>
                <button id="rs-refresh" class="btn" style="padding:8px 18px;font-size:13px;font-weight:700">↻ Refresh</button>
            </div>
            <div class="card" style="margin-bottom:14px;padding:12px 16px">
                <div style="font-weight:800;color:var(--text-primary);font-size:14px;margin-bottom:8px">🔎 Check any company <span style="font-weight:600;color:var(--text-secondary);font-size:12px">(not only Nifty 50)</span></div>
                <form id="rs-find" style="display:flex;gap:8px;flex-wrap:wrap">
                    <input id="rs-find-q" type="search" placeholder="Company name or NSE symbol, e.g. Dixon, WHEELS" autocomplete="off" maxlength="60"
                        style="flex:1;min-width:0;padding:10px 12px;border:1px solid var(--border-color);border-radius:8px;font-size:14px;background:var(--bg-card);color:var(--text-primary)">
                    <button id="rs-find-btn" class="btn" type="submit" style="padding:9px 18px;font-size:13px;font-weight:700">Show results</button>
                </form>
                <div id="rs-find-msg" style="font-size:12.5px;margin-top:6px"></div>
                <div id="rs-recent" style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px"></div>
            </div>
            <div id="rs-detail"></div>
            <div class="card" style="padding:14px 16px">
                <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:12px">
                    <div style="font-weight:800;color:var(--text-primary);font-size:15px;flex:1;min-width:160px">Results season tracker</div>
                    <input id="rs-q" type="search" placeholder="Search company…" autocomplete="off"
                        style="padding:8px 12px;border:1px solid var(--border-color);border-radius:8px;font-size:13px;min-width:0;width:180px;max-width:100%;background:var(--bg-card);color:var(--text-primary)">
                </div>
                <div id="rs-filters" class="rs-filters"></div>
                <div id="rs-grid" class="rs-grid"></div>
            </div>
        `;
        const alive = () => !!document.getElementById('rs-grid');

        const byStatus = () => {
            const comps = (data && data.companies) || [];
            const ann = comps.filter(c => c.status && c.status.announced);
            const wait = comps.filter(c => !(c.status && c.status.announced));
            return { comps, ann, wait };
        };

        const renderStatus = () => {
            const el = document.getElementById('rs-status');
            const sub = document.getElementById('rs-sub');
            if (!el) return;
            if (!data) { el.innerHTML = '<span class="spinner" style="vertical-align:middle;margin-right:6px"></span> Loading results…'; return; }
            const { comps, ann } = byStatus();
            if (sub) sub.innerHTML = 'Quarterly results of every Nifty 50 company, last 4 quarters side by side · ₹ crore · Season: <b>'
                + esc(data.season)+' ('+esc(data.season_fy)+')</b>. SEBI deadline for this quarter: <b>'+esc(dLong(data.deadline))+'</b>.';
            let h = '';
            if (data.error) h += '<div style="color:#a16207;font-weight:600;margin-bottom:3px">⚠ '+esc(data.error)+'</div>';
            h += '<b style="color:var(--text-primary)">'+ann.length+'</b> of '+(comps.length + ((data.pending || []).length))
               + ' companies have announced '+esc(data.season_fy)
               + (data.updated_at ? ' · updated <b style="color:var(--text-primary)">'+esc(data.updated_at)+'</b>' : '');
            if (data.fetching) {
                const p = data.progress || {};
                h += ' <span style="margin-left:8px;color:var(--text-accent);font-weight:600"><span class="spinner" style="vertical-align:middle;margin-right:4px;width:12px;height:12px"></span>Updating'
                   + (p.total ? ' '+(p.done || 0)+'/'+p.total : '')+'…</span>';
            }
            if (data.calendar_ok === false) h += '<div style="margin-top:3px">BSE result calendar unreachable right now; showing SEBI deadlines instead of meeting dates.</div>';
            el.innerHTML = h;
        };

        const chipSub = (c) => {
            const s = c.status || {};
            if (s.announced) return '<span class="rs-ok">✓ '+(s.announced_on ? esc(dShort(s.announced_on)) : 'Out')+'</span>';
            if (s.out_pending) return '<span class="rs-ok">✓ '+esc(dShort(s.expected_on))+' · updating</span>';
            if (s.expected_on) return '<span class="rs-wait">⏳ '+esc(dShort(s.expected_on))+'</span>';
            return '<span class="rs-tba">Date TBA</span>';
        };

        const renderGrid = () => {
            const grid = document.getElementById('rs-grid');
            const fl = document.getElementById('rs-filters');
            if (!grid || !fl) return;
            const { comps, ann, wait } = byStatus();
            const F = [['all', 'All', comps.length], ['ann', 'Announced', ann.length], ['wait', 'Awaiting', wait.length]];
            fl.innerHTML = F.map(f => '<button class="rs-pill'+(filter === f[0] ? ' active' : '')+'" data-f="'+f[0]+'">'+f[1]+' <b>'+f[2]+'</b></button>').join('');
            fl.querySelectorAll('.rs-pill').forEach(b => b.addEventListener('click', () => { filter = b.getAttribute('data-f'); setLS('mw_res_filter', filter); renderGrid(); }));
            let list = filter === 'ann' ? ann.slice().sort((a, b) => (b.status.announced_on || '').localeCompare(a.status.announced_on || '') || a.sym.localeCompare(b.sym))
                     : filter === 'wait' ? wait.slice().sort((a, b) => (a.status.expected_on || '9999').localeCompare(b.status.expected_on || '9999') || a.sym.localeCompare(b.sym))
                     : comps.slice().sort((a, b) => a.sym.localeCompare(b.sym));
            const qq = q.trim().toLowerCase();
            if (qq) list = list.filter(c => c.sym.toLowerCase().includes(qq) || (c.name || '').toLowerCase().includes(qq));
            let h = list.map(c => '<button class="rs-chip'+(c.sym === sel ? ' active' : '')+'" data-s="'+esc(c.sym)+'" title="'+esc(c.name)+'">'
                + '<div class="rs-chip-sym">'+esc(c.sym)+'</div><div class="rs-chip-sub">'+chipSub(c)+'</div></button>').join('');
            if (filter === 'all' && !qq) h += ((data && data.pending) || []).map(m => '<div class="rs-chip rs-chip-pending"><div class="rs-chip-sym">'+esc(m.sym)+'</div><div class="rs-chip-sub">loading…</div></div>').join('');
            grid.innerHTML = h || '<div style="color:var(--text-secondary);font-size:13px;padding:10px 2px">'+(data && data.fetching && !comps.length ? 'Collecting results for the first time; companies appear here as they load…' : 'No companies match.')+'</div>';
            grid.querySelectorAll('button.rs-chip').forEach(b => b.addEventListener('click', () => {
                sel = b.getAttribute('data-s'); setLS('mw_res_sym', sel);
                renderGrid(); renderDetail();
                const d = document.getElementById('rs-detail');
                if (d && d.scrollIntoView) d.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }));
        };

        const renderDetail = () => {
            const el = document.getElementById('rs-detail');
            if (!el) return;
            const comps = (data && data.companies) || [];
            let c = comps.find(x => x.sym === sel) || lookups[sel];
            if (!c && comps.length) {
                const ann = comps.filter(x => x.status && x.status.announced && x.status.announced_on)
                                 .sort((a, b) => b.status.announced_on.localeCompare(a.status.announced_on));
                c = ann[0] || comps.find(x => x.sym === 'TCS') || comps[0];
                sel = c.sym;
            }
            if (!c) { el.innerHTML = ''; return; }
            const cols = (data && data.cols && data.cols.length ? data.cols : c.cols) || [];
            const isLookup = !comps.some(x => x.sym === c.sym);
            const n = cols.length, last = n - 1;
            const s = c.status || {};
            const blankLatest = !s.announced;
            const yoyCol = blankLatest ? last - 1 : last;        // YoY shown on the latest reported quarter
            const metrics = c.metrics || [];
            let pill;
            if (s.announced) pill = '<span class="rs-badge ok">✓ '+esc(cols[last].fy)+' announced'+(s.announced_on ? ' on '+esc(dLong(s.announced_on)) : '')+'</span>';
            else if (s.out_pending) pill = '<span class="rs-badge ok">✓ Results out on '+esc(dLong(s.expected_on))+' · figures updating</span>';
            else if (s.expected_on) pill = '<span class="rs-badge wait">⏳ '+esc(cols[last].fy)+' results expected '+esc(dLong(s.expected_on))+'</span>';
            else pill = '<span class="rs-badge tba">'+esc(cols[last].fy)+' date not announced yet · due by '+esc(dLong(s.deadline || data.deadline))+'</span>';

            let th = '<tr><th class="rs-mcol">₹ crore</th>' + cols.map((k, i) => '<th'+(i === last ? ' class="rs-latest"' : '')+'><div>'+esc(k.label)+'</div><div class="rs-fy">'+esc(k.fy)+(i === last ? ' · latest' : '')+'</div></th>').join('') + '</tr>';
            let body = '';
            metrics.forEach((m, mi) => {
                const lowerBetter = m.key === 'gnpa' || m.key === 'nnpa';
                let tr = '<tr><td class="rs-mcol">'+esc(m.label)+'</td>';
                for (let i = 0; i < n; i++) {
                    if (i === last && blankLatest) {
                        if (mi === 0) {
                            let msg;
                            if (s.out_pending) msg = '<div class="rs-blank-t">Results out</div><div>'+esc(dLong(s.expected_on))+'</div><div class="rs-blank-n">Numbers will appear after the next update.</div>';
                            else if (s.expected_on) msg = '<div class="rs-blank-t">Results expected</div><div class="rs-blank-d">'+esc(dLong(s.expected_on))+'</div><div class="rs-blank-n">Board meeting date filed with the exchange</div>';
                            else msg = '<div class="rs-blank-t">Date not announced</div><div class="rs-blank-n">SEBI deadline</div><div class="rs-blank-d">'+esc(dLong(s.deadline || data.deadline))+'</div>';
                            tr += '<td class="rs-blank" rowspan="'+(metrics.length + 1)+'">'+msg+'</td>';
                        }
                        continue;
                    }
                    const v = m.vals[i];
                    if (m.unit === 'move') {
                        const it = (m.items && m.items[i]) || null;
                        let cell;
                        if (!it) cell = '<span class="rs-none">—</span>';
                        else if (it.pending) cell = '<div class="rs-sub2">results '+esc(dShort(it.result_date))+'<br>reaction pending</div>';
                        else {
                            const up = it.move >= 0;
                            const tip = (it.result_date ? 'Results on '+dLong(it.result_date)+'. ' : 'Result date estimated from the biggest volume spike ('+esc(it.volume_x)+'× average). ')
                                      + 'Move = close on '+dLong(it.reaction_date)+' vs the previous close.'
                                      + (it.day_move !== undefined && it.day_move !== null ? ' Result-day move: '+(it.day_move > 0 ? '+' : '')+it.day_move+'%.' : '')
                                      + (it.basis === 'yahoo' ? ' Result date from Yahoo Finance\'s earnings calendar.' : it.basis === 'filing' ? ' Result date from the exchange filing.' : '');
                            cell = '<div title="'+esc(tip)+'"><div class="rs-val" style="color:'+(it.move === null ? 'var(--text-secondary)' : up ? 'var(--green)' : 'var(--red)')+'">'
                                 + (it.move === null ? '—' : (up ? '▲ +' : '▼ ')+it.move.toFixed(2)+'%') + '</div>'
                                 + '<div class="rs-sub2">on '+esc(dShort(it.reaction_date))+(it.basis === 'estimated' ? ' <span class="rs-est">est.</span>' : '')
                                 + (it.nifty !== null && it.nifty !== undefined ? ' · Nifty '+(it.nifty > 0 ? '+' : '')+it.nifty.toFixed(2)+'%' : '')+'</div></div>';
                        }
                        tr += '<td'+(i === last ? ' class="rs-latest"' : '')+'>'+cell+'</td>';
                        continue;
                    }
                    if (m.unit === 'div') {
                        const items = (m.items && m.items[i]) || [];
                        tr += '<td'+(i === last ? ' class="rs-latest"' : '')+'>' + (items.length
                            ? items.map(d => '<div class="rs-val">'+(d.amount !== null && d.amount !== undefined ? '₹'+(+d.amount).toFixed(2).replace(/\.00$/, '') : '—')+(d.kind ? ' <span class="rs-kind">'+esc(d.kind)+'</span>' : '')+'</div><div class="rs-sub2">ex '+esc(dShort(d.ex_date))+'</div>').join('')
                            : '<span class="rs-none">—</span>') + '</td>';
                        continue;
                    }
                    const has = v !== null && v !== undefined;
                    const qoq = has ? change(v, m.qoq_base ? m.qoq_base[i] : null, m.unit, lowerBetter) : null;
                    const yoy = has && i === yoyCol ? change(v, m.yoy_base ? m.yoy_base[i] : null, m.unit, lowerBetter) : null;
                    tr += '<td'+(i === last ? ' class="rs-latest"' : '')+'><div class="rs-val">'+esc(fmtNum(v, m.unit))+'</div>'
                        + (qoq || yoy ? '<div class="rs-sub2">'+chg(qoq, 'QoQ')+(yoy ? ' '+chg(yoy, 'YoY') : '')+'</div>' : '')
                        + '</td>';
                }
                body += tr + '</tr>';
            });
            // result PDF row
            let pdfRow = '<tr><td class="rs-mcol">Result document</td>';
            for (let i = 0; i < n; i++) {
                if (i === last && blankLatest) continue;
                const href = (c.pdf || [])[i];
                pdfRow += '<td'+(i === last ? ' class="rs-latest"' : '')+'>'+(href ? '<a href="'+esc(href)+'" target="_blank" rel="noopener" class="rs-pdf">📄 PDF</a>' : '<span class="rs-none">—</span>')+'</td>';
            }
            body += pdfRow + '</tr>';

            const notes = [];
            notes.push((c.basis || 'Consolidated')+' figures from Screener.in, ₹ crore (EPS and dividend in ₹ per share). QoQ = vs previous quarter'+(blankLatest ? '; YoY = vs same quarter last year (latest reported quarter).' : '; YoY = vs same quarter last year.'));
            if (c.lender) notes.push('This is a lender, so EBITDA and EBIT don\'t apply (interest is its raw material). Net Interest Income, operating (financing) profit and NPA are shown instead. Gross/Net NPA: lower is better.');
            else notes.push('EBITDA = operating profit before other income, depreciation, interest and tax. EBIT = profit before tax + interest.');
            notes.push('Dividends are matched to the quarter whose results they came with, using the ex-date (BSE / Yahoo Finance).');
            if (metrics.some(m => m.key === 'move')) notes.push('Stock move after results = close on the first trading day after the results vs the close before it (hover a cell for dates). Result dates come from the exchange filing, else Yahoo Finance\'s earnings calendar; “est.” means the date was estimated from the biggest volume spike in the results window. The Nifty 50\'s move that day is shown for comparison.');

            el.innerHTML = '<div class="card" style="margin-bottom:14px;padding:16px">'
                + '<div style="display:flex;gap:10px;align-items:flex-start;flex-wrap:wrap;margin-bottom:10px">'
                +   '<div style="flex:1;min-width:200px"><div style="font-size:18px;font-weight:800;color:var(--text-primary)">'+esc(c.name)+'</div>'
                +   '<div style="font-size:12.5px;color:var(--text-secondary);margin-top:2px">NSE: <b>'+esc(c.sym)+'</b>'+app.stockLinks(c.sym)+(c.bse_code ? ' · BSE: '+esc(c.bse_code) : '')+(c.industry ? ' · '+esc(c.industry) : '')+(c.basis ? ' · '+esc(c.basis) : '')+'</div>'
                +   (isLookup ? '<div style="margin-top:6px"><span class="rs-badge '+(c.in_nifty50 ? 'ok' : 'tba')+'">'+(c.in_nifty50 ? 'Nifty 50 company' : '🔎 Your search · not in Nifty 50')+'</span></div>' : '')
                +   '<div style="margin-top:8px">'+pill+'</div></div>'
                +   '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><select id="rs-pick" class="rs-pick" aria-label="Choose company">'
                +     (isLookup ? '<option value="'+esc(c.sym)+'" selected>'+esc(c.sym)+' (search)</option>' : '')
                +     comps.slice().sort((a, b) => a.sym.localeCompare(b.sym)).map(x => '<option value="'+esc(x.sym)+'"'+(x.sym === c.sym ? ' selected' : '')+'>'+esc(x.sym)+'</option>').join('')
                +   '</select>'
                +   '<button id="rs-upd" class="btn" style="padding:7px 14px;font-size:12.5px;font-weight:700;background:var(--bg-card);color:var(--text-accent);border:1px solid var(--text-accent)" title="Fetch this company\'s latest numbers now">↻ Update '+esc(c.sym)+'</button></div>'
                + '</div>'
                + (c.ok === false ? '<div style="color:#a16207;font-size:13px;font-weight:600;margin-bottom:8px">⚠ Couldn\'t read this company\'s results last time. Try Update.</div>' : '')
                + '<div class="rs-swipe">← swipe for older quarters</div><div class="rs-wrap"><table class="rs-table"><thead>'+th+'</thead><tbody>'+body+'</tbody></table></div>'
                + '<div class="rs-notes">'+notes.map(t => '<div>• '+esc(t)+'</div>').join('')+(c.fetched_at ? '<div>• Fetched '+esc(c.fetched_at)+'.</div>' : '')+'</div>'
                + '</div>';
            const ub = document.getElementById('rs-upd');
            if (ub) ub.addEventListener('click', () => isLookup ? findCompany(c.sym, true) : updateOne(c.sym));
            const pk = document.getElementById('rs-pick');
            if (pk) pk.addEventListener('change', () => { sel = pk.value; if (!lookups[sel]) setLS('mw_res_sym', sel); renderDetail(); renderGrid(); });
            const wrap = el.querySelector('.rs-wrap');                 // phones: open on the latest quarters
            if (wrap && wrap.scrollWidth > wrap.clientWidth) wrap.scrollLeft = wrap.scrollWidth;
        };

        const renderRecent = () => {
            const el = document.getElementById('rs-recent');
            if (!el) return;
            el.innerHTML = recent.length ? '<span style="font-size:12px;color:var(--text-secondary);align-self:center">Recent:</span>'
                + recent.map(r => '<button class="rs-pill" data-q="'+esc(r.sym)+'" title="'+esc(r.name)+'">'+esc(r.sym)+'</button>').join('') : '';
            el.querySelectorAll('button[data-q]').forEach(b => b.addEventListener('click', () => findCompany(b.getAttribute('data-q'))));
        };

        const findCompany = async (query, refresh) => {
            query = (query || '').trim();
            const msg = document.getElementById('rs-find-msg');
            if (!query) { if (msg) msg.innerHTML = '<span style="color:var(--red)">Type a company name or NSE symbol.</span>'; return; }
            const nifty = ((data && data.companies) || []).find(x => x.sym === query.toUpperCase());
            if (nifty && !refresh) {                          // already on the page: just show it
                sel = nifty.sym; setLS('mw_res_sym', sel); if (msg) msg.innerHTML = '';
                renderDetail(); renderGrid(); return;
            }
            if (searching) return;
            searching = true;
            const btn = document.getElementById('rs-find-btn');
            const ub = document.getElementById('rs-upd');
            if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner" style="vertical-align:middle;margin-right:6px;width:12px;height:12px"></span> Fetching'; }
            if (ub && refresh) { ub.disabled = true; ub.innerHTML = '<span class="spinner" style="vertical-align:middle;margin-right:6px;width:12px;height:12px"></span> Updating'; }
            if (msg) msg.innerHTML = '<span style="color:var(--text-secondary)">Reading quarterly results for “'+esc(query)+'”… (takes a few seconds)</span>';
            try {
                const rec = await api.fetchResultLookup(query, refresh);
                if (!alive()) return;
                lookups[rec.sym] = rec;
                sel = rec.sym;
                recent = [{ sym: rec.sym, name: rec.name }].concat(recent.filter(r => r.sym !== rec.sym)).slice(0, 6);
                setLS('mw_res_recent', JSON.stringify(recent));
                if (msg) msg.innerHTML = '';
                renderRecent(); renderDetail(); renderGrid();
                const d = document.getElementById('rs-detail');
                if (d && d.scrollIntoView) d.scrollIntoView({ behavior: 'smooth', block: 'start' });
            } catch (err) {
                if (msg) msg.innerHTML = '<span style="color:var(--red);font-weight:600">'+esc(err.message || 'Lookup failed')+'</span>';
                if (ub && refresh) { ub.disabled = false; ub.innerHTML = '↻ Update '+esc(query); }
            } finally {
                searching = false;
                const b2 = document.getElementById('rs-find-btn');
                if (b2) { b2.disabled = false; b2.innerHTML = 'Show results'; }
            }
        };

        const renderAll = () => { renderStatus(); renderDetail(); renderGrid(); renderRecent(); };

        const updateOne = async (sym) => {
            if (updating) return;
            updating = true;
            const b = document.getElementById('rs-upd');
            if (b) { b.disabled = true; b.innerHTML = '<span class="spinner" style="vertical-align:middle;margin-right:6px;width:12px;height:12px"></span> Updating'; }
            try {
                const rec = await api.fetchResultCompany(sym);
                if (!alive() || !data) return;
                const i = data.companies.findIndex(x => x.sym === sym);
                if (i >= 0) data.companies[i] = rec; else data.companies.push(rec);
                renderAll();
            } catch (err) {
                if (b) { b.disabled = false; b.innerHTML = '↻ Update '+esc(sym); }
                const el = document.getElementById('rs-status');
                if (el) el.innerHTML = '<span style="color:var(--red);font-weight:600">'+esc(err.message || 'Update failed')+'</span>';
            } finally { updating = false; }
        };

        const load = async (refresh) => {
            if (!alive()) return;
            const my = ++loadSeq;
            const btn = document.getElementById('rs-refresh');
            if (btn && refresh) { btn.disabled = true; btn.innerHTML = '<span class="spinner" style="vertical-align:middle;margin-right:6px"></span> Refreshing'; }
            if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
            try {
                const d = await api.fetchResults(refresh);
                if (!alive() || my !== loadSeq) return;
                data = d;
                renderAll();
            } catch (err) {
                if (my !== loadSeq) return;
                const el = document.getElementById('rs-status');
                if (el) el.innerHTML = '<span style="color:var(--red);font-weight:600">'+esc(err.message || 'Could not load results')+'</span>';
            } finally {
                if (btn && my === loadSeq) { btn.disabled = false; btn.innerHTML = '↻ Refresh'; }
            }
            if (data && data.fetching && alive() && my === loadSeq) pollTimer = setTimeout(() => load(false), 8000);
        };

        document.getElementById('rs-refresh').addEventListener('click', () => load(true));
        document.getElementById('rs-find').addEventListener('submit', (e) => { e.preventDefault(); findCompany(document.getElementById('rs-find-q').value); });
        document.getElementById('rs-q').addEventListener('input', (e) => { q = e.target.value || ''; renderGrid(); });
        renderAll();
        load(false);
    },

    renderCorp(container, initialTab) {
        // Plain listing: BSE records exactly as bseindia.com shows them — same text,
        // same order (newest first), last 3 filing days. Nothing added.
        // (The earlier analysis view is kept below as renderCorpAnalysis.)
        const esc = (s) => String(s === null || s === undefined ? '' : s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
        const TABS = [
            { feed: 'orders', icon: '📜', label: 'New Orders' },
            { feed: 'meets',  icon: '🎤', label: 'Analyst / Investor Meet' },
            { feed: 'press',  icon: '📣', label: 'Press Release' },
        ];
        const getLS = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
        const setLS = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
        let tab = initialTab || getLS('mw_corp_tab') || 'orders';
        if (!TABS.some(t => t.feed === tab)) tab = 'orders';
        const cache = {};
        let pollTimer = null, loadSeq = 0;

        container.innerHTML = `
            <div style="margin-bottom:14px">
                <h2 style="font-size:22px;font-weight:800;color:var(--text-primary);margin-bottom:4px">📑 Corporate Actions</h2>
                <p id="cr-sub" style="font-size:13px;color:var(--text-secondary)">NSE corporate filings: newest first, last 3 filing days.</p>
            </div>
            <div class="corp-layout">
                <div class="corp-main" style="min-width:0">
                    <div class="card" style="margin-bottom:14px;padding:12px 16px;display:flex;gap:10px;align-items:center;flex-wrap:wrap">
                        <div id="cr-status" style="font-size:12.5px;color:var(--text-secondary);flex:1;min-width:220px"></div>
                        <button id="cr-refresh" class="btn" style="padding:8px 18px;font-size:13px;font-weight:700">↻ Refresh</button>
                    </div>
                    <div id="cr-list"></div>
                </div>
                <aside class="corp-tabs" id="corp-tabs"></aside>
            </div>
        `;
        const alive = () => !!document.getElementById('cr-list');

        const renderTabs = () => {
            const el = document.getElementById('corp-tabs');
            if (!el) return;
            // a tab shows its count only once it has actually been fetched in this visit
            const count = (f) => (cache[f] && !cache[f].fetching) ? cache[f].total : undefined;
            el.innerHTML = TABS.map(t => '<button class="corp-tab'+(t.feed === tab ? ' active' : '')+'" data-f="'+t.feed+'">'
                + '<span class="ct-ico">'+t.icon+'</span><span><div class="ct-label">'+esc(t.label)+'</div>'
                + '<div class="ct-sub">'+(count(t.feed) !== undefined ? count(t.feed)+' announcement'+(count(t.feed) === 1 ? '' : 's') : 'NSE')+'</div></span></button>').join('');
            el.querySelectorAll('.corp-tab').forEach(b => b.addEventListener('click', () => switchTab(b.getAttribute('data-f'))));
        };

        const renderStatus = () => {
            const el = document.getElementById('cr-status');
            const sub = document.getElementById('cr-sub');
            const d = cache[tab];
            if (!el) return;
            if (!d) { el.innerHTML = '<span class="spinner" style="vertical-align:middle;margin-right:6px"></span> Fetching from BSE…'; return; }
            if (sub) sub.innerHTML = d.source === 'nse'
                ? 'Corporate filings from <b>NSE</b>\'s official live feed · <b>'+esc(d.nse_subjects || '')+'</b>. Newest first, last 3 filing days.'
                : 'Corporate announcements from <b>BSE</b> (Equity · Company Update · <b>'+esc(d.subcategory)+'</b>) and <b>NSE</b> (official filings feed). Newest first, last 3 filing days. A filing made on both exchanges is shown once.';
            let h = '';
            const nse = d.nse || {};
            if (d.source === 'nse') {
                h += (nse.updated_at
                        ? '<div style="margin-bottom:3px"><b style="color:var(--text-primary)">NSE</b> <span style="color:var(--green)">✓ live</span> · updated <b style="color:var(--text-primary)">' + esc(nse.updated_at) + '</b> <span style="color:var(--text-secondary)">(checked every 5 min in market hours)</span></div>'
                        : '<div style="color:#a16207;font-weight:600;margin-bottom:3px">⚠ NSE\'s filings feed didn\'t respond yet. Try Refresh in a minute.</div>')
                   + 'Total No of Announcements <b style="color:var(--text-primary)">' + (d.total || 0) + '</b>';
                el.innerHTML = h;
                return;
            }
            h += '<div style="margin-bottom:3px">'
                + '<b style="color:var(--text-primary)">NSE</b> ' + (nse.error && !nse.updated_at ? '<span style="color:#a16207">⚠ feed unreachable</span>'
                    : '<span style="color:var(--green)">✓</span> updated ' + esc(nse.updated_at || '—'))
                + ' &nbsp;·&nbsp; <b style="color:var(--text-primary)">BSE</b> ' + (d.relay ? '<span style="color:var(--green)">✓</span> via your browser'
                    : d.relaying ? '<span style="color:var(--text-accent)">fetching via your browser…</span>'
                    : d.error ? (d.browser_failed ? '<span style="color:#a16207">⚠ blocked (last saved list)</span>' : '<span style="color:#a16207">⚠ blocked from our server</span>')
                    : '<span style="color:var(--green)">✓</span> updated ' + esc(d.updated_at || '—'))
                + '</div>';
            if (d.relay) {
                h += '<div style="color:var(--green);font-weight:600;margin-bottom:3px">✓ Live from BSE, fetched by your browser'
                   + (d.relay === 'saved' ? ' and saved for all visitors' : '') + '. (BSE blocks our cloud server, not your browser.)</div>';
            } else if (d.relaying) {
                h += '<div style="color:var(--text-accent);font-weight:600;margin-bottom:3px"><span class="spinner" style="vertical-align:middle;margin-right:6px;width:12px;height:12px"></span>BSE blocks our server, so your browser is fetching the latest list from BSE…</div>';
            } else if (d.error && d.browser_failed) {
                h += '<div style="color:#a16207;font-weight:600;margin-bottom:3px">⚠ BSE is blocking both our server and your browser\'s request: NSE filings are live, BSE-only filings are from the last saved list. BSE\'s own page is linked below.</div>';
            }
            h += 'Total No of Announcements <b style="color:var(--text-primary)">'+(d.total || 0)+'</b>';
            if (d.fetching) h += ' <span style="margin-left:8px;color:var(--text-accent);font-weight:600"><span class="spinner" style="vertical-align:middle;margin-right:4px;width:12px;height:12px"></span>Fetching…</span>';
            el.innerHTML = h;
        };

        const SRC_CHIP = { 'BSE': ['#1e3a8a', 'rgba(30,58,138,.10)'], 'NSE': ['#b45309', 'rgba(217,119,6,.12)'], 'BSE · NSE': ['#047857', 'rgba(16,185,129,.12)'] };
        const itemHtml = (it) => {
            const pdfA = (href, label) => '<a href="'+href+'" target="_blank" rel="noopener" style="display:inline-flex;align-items:center;gap:4px;font-weight:700;color:#dc2626;text-decoration:none;white-space:nowrap">📄 '+label+'</a>';
            const pdf = it.attachment
                ? pdfA('/api/corp/pdf?f='+encodeURIComponent(it.attachment), 'PDF'+(it.size_mb ? ' <span style="color:var(--text-primary);font-weight:600">'+it.size_mb.toFixed(2)+' MB</span>' : ''))
                : (it.pdf_url ? pdfA(esc(it.pdf_url), 'PDF') : '');
            const sc = SRC_CHIP[it.src] || SRC_CHIP.BSE;
            const chip = '<span title="Filed on '+esc(it.src || 'BSE')+'" style="font-size:10px;font-weight:800;letter-spacing:.04em;padding:2px 7px;border-radius:8px;color:'+sc[0]+';background:'+sc[1]+';white-space:nowrap">'+esc(it.src || 'BSE')+'</span>';
            return '<div class="cr-item">'
                 + '<div class="cr-head"><div class="cr-subject">'+esc(it.subject)+'</div>'
                 + '<div class="cr-cat">'+chip+' '+esc(it.category)+'</div><div class="cr-pdf">'+pdf+'</div></div>'
                 + (it.headline ? '<div class="cr-line">'+esc(it.headline)+'</div>' : '')
                 + '<div class="cr-line cr-times">'
                 + (it.recv ? 'Exchange Received Time <b>'+esc(it.recv)+'</b> ' : '')
                 + 'Exchange Disseminated Time <b>'+esc(it.dissem)+'</b>'
                 + (it.time_taken ? ' Time Taken <b>'+esc(it.time_taken)+'</b>' : '')
                 + '</div></div>';
        };

        const renderList = () => {
            const el = document.getElementById('cr-list');
            const d = cache[tab];
            if (!el) return;
            if (!d) { el.innerHTML = ''; return; }
            if (d.empty) {
                el.innerHTML = '<div class="card" style="text-align:center;padding:36px;color:var(--text-secondary)">'
                    + (d.error ? 'Couldn\'t reach the exchange feed yet and nothing is saved. Try Refresh in a minute.' : 'No announcements of this kind in the last few days.') + '</div>';
                return;
            }
            el.innerHTML = (d.browser_failed ? bseFallbackHtml() : '')
                + (d.days || []).map(day => '<div class="cr-day">'+esc(day.label)+'</div>' + day.items.map(itemHtml).join('')).join('');
            const sb = document.getElementById('cr-show-bse');
            if (sb) sb.addEventListener('click', () => {
                const box = document.getElementById('cr-bse-frame');
                if (box) box.innerHTML = '<iframe src="https://www.bseindia.com/corporates/ann.html" title="BSE corporate announcements" style="width:100%;height:75vh;border:1px solid var(--border-color);border-radius:10px;background:#fff" referrerpolicy="no-referrer"></iframe>'
                    + '<div style="font-size:11.5px;color:var(--text-secondary);margin-top:6px">If the box stays blank, BSE doesn\'t allow its page inside other sites; use the button above. On BSE choose Category <b>Company Update</b> and Sub Category <b>'+esc(d.subcategory)+'</b>.</div>';
                sb.remove();
            });
        };

        const bseFallbackHtml = () => '<div class="card" style="margin-bottom:14px;padding:14px 16px;border-color:rgba(234,179,8,.45)">'
            + '<div style="font-weight:800;color:var(--text-primary);margin-bottom:4px">See today\'s announcements on BSE</div>'
            + '<div style="font-size:12.5px;color:var(--text-secondary);margin-bottom:10px">On BSE pick Segment <b>Equity</b>, Category <b>Company Update</b>, Sub Category <b>'+esc((cache[tab] || {}).subcategory || '')+'</b>, then Submit.</div>'
            + '<div style="display:flex;gap:8px;flex-wrap:wrap"><a href="https://www.bseindia.com/corporates/ann.html" target="_blank" rel="noopener" style="display:inline-block;padding:8px 16px;font-size:13px;font-weight:700;text-decoration:none;color:#fff;background:var(--text-accent);border-radius:10px">Open BSE announcements ↗</a>'
            + '<button id="cr-show-bse" class="btn" style="padding:8px 16px;font-size:13px;font-weight:700;background:var(--bg-card);color:var(--text-accent);border:1px solid var(--text-accent)">Show BSE\'s page here</button></div>'
            + '<div id="cr-bse-frame" style="margin-top:10px"></div></div>';

        // ── When BSE blocks our cloud server, fetch the same data from THIS browser ──
        // (people's browsers aren't blocked). Same API + filters bseindia.com uses.
        const BSE_API = 'https://api.bseindia.com/BseIndiaAPI/api/AnnSubCategoryGetData/w';
        const ymd = (d) => d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
        const bseFromBrowser = async (subcat) => {
            const to = new Date(), from = new Date(Date.now() - 7 * 864e5);
            let rows = [], page = 1, pages = 1;
            while (page <= Math.min(pages, 6)) {
                const qs = new URLSearchParams({ pageno: page, strCat: 'Company Update', subcategory: subcat, strPrevDate: ymd(from),
                                                 strToDate: ymd(to), strSearch: 'P', strscrip: '', strType: 'C' });
                let data = null, lastErr = null;
                for (const rp of ['no-referrer', 'strict-origin-when-cross-origin']) {
                    try {
                        const r = await fetch(BSE_API + '?' + qs, { mode: 'cors', credentials: 'omit', referrerPolicy: rp, cache: 'no-store' });
                        if (!r.ok) throw new Error('HTTP ' + r.status);
                        data = await r.json();
                        if (!data || !Array.isArray(data.Table)) throw new Error('unexpected reply');
                        break;
                    } catch (e) { lastErr = e; data = null; }
                }
                if (!data) throw lastErr || new Error('blocked');
                if (!data.Table.length) break;
                rows = rows.concat(data.Table);
                pages = parseInt(data.Table[0].TotalPageCnt || 1, 10) || 1;
                page++;
            }
            return rows;
        };
        // BSE rows → the same view the server builds (BSE's order, last 3 filing days)
        const MONS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
        const bseTime = (v) => { const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)/.exec(String(v || '')); return m ? { date: m[1]+'-'+m[2]+'-'+m[3], show: m[3]+'-'+m[2]+'-'+m[1]+' '+m[4]+':'+m[5]+':'+m[6], label: m[3]+' '+MONS[+m[2]-1]+' '+m[1] } : null; };
        const localView = (rows, base) => {
            const seen = new Set(), items = [];
            rows.forEach(r => {
                const id = String(r.NEWSID || '').trim();
                const t = bseTime(r.DissemDT) || bseTime(r.NEWS_DT) || bseTime(r.DT_TM);
                if (!id || seen.has(id) || !t) return;
                seen.add(id);
                const rc = bseTime(r.News_submission_dt);
                const size = typeof r.Fld_Attachsize === 'number' ? r.Fld_Attachsize : null;
                items.push({ date: t.date, label: t.label, subject: String(r.NEWSSUB || '').replace(/\s+/g, ' ').trim(),
                    headline: String(r.HEADLINE || '').replace(/\s+/g, ' ').trim(), category: String(r.CATEGORYNAME || '').trim() || 'Company Update',
                    attachment: String(r.ATTACHMENTNAME || '').trim(), size_mb: size ? Math.round(size / 1048576 * 100) / 100 : null,
                    recv: rc ? rc.show : null, dissem: t.show, time_taken: String(r.TimeDiff || '').trim() || null });
            });
            const normCo = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\b(limited|ltd|the|india|co|company|corporation|corp)\b/g, ' ').replace(/\s+/g, ' ').trim();
            const ts = (x) => { const m = /^(\d\d)-(\d\d)-(\d{4}) (\d\d):(\d\d):(\d\d)/.exec(x.dissem || ''); return m ? new Date(+m[3], +m[2]-1, +m[1], +m[4], +m[5], +m[6]).getTime() : 0; };
            items.forEach(x => { x.src = 'BSE'; x.norm = normCo(String(x.subject).split(' - ')[0]); x.t = ts(x); });
            (base.nse_items || []).forEach(n => {
                const nt = ts(n);
                const dup = items.find(b => b.src.startsWith('BSE') && b.norm && b.norm === n.norm && Math.abs(b.t - nt) <= 3 * 3600e3);
                if (dup) { dup.src = 'BSE · NSE'; return; }
                const p = String(n.date).split('-');
                items.push(Object.assign({}, n, { label: p[2] + ' ' + MONS[+p[1]-1] + ' ' + p[0], t: nt }));
            });
            items.sort((a, b) => b.t - a.t);
            const dates = [];
            items.forEach(x => { if (!dates.includes(x.date)) dates.push(x.date); });
            const keep = items.filter(x => dates.slice(0, 3).includes(x.date));
            const days = [];
            keep.forEach(x => { let d = days.find(y => y.date === x.date); if (!d) { d = { date: x.date, label: x.label, items: [] }; days.push(d); } d.items.push(x); });
            const now = new Date();
            return Object.assign({}, base, { days, total: keep.length, empty: !keep.length, error: null, fetching: false,
                updated_at: now.getDate() + ' ' + MONS[now.getMonth()] + ' ' + now.getFullYear() + ' ' + String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0') + ' (your browser)' });
        };
        const isAdmin = () => !!(typeof Auth !== 'undefined' && Auth.user && Auth.user() && Auth.user().is_admin);
        const relayTried = {};
        const relay = async (feed) => {
            const base = cache[feed];
            if (!base || !base.error || relayTried[feed] && Date.now() - relayTried[feed] < 60000) return;
            relayTried[feed] = Date.now();
            base.relaying = true; if (feed === tab) renderStatus();
            try {
                const rows = await bseFromBrowser(base.subcategory);
                let view = null;
                if (isAdmin()) {                        // admins' browsers also refresh the saved list for everyone
                    try { view = await api.corpIngest(feed, rows); view.relay = 'saved'; } catch (e) { view = null; }
                }
                if (!view) { view = localView(rows, base); view.relay = 'local'; }
                cache[feed] = view;
            } catch (e) {
                base.relaying = false; base.browser_failed = (e && e.message) || 'blocked';
            }
            if (alive() && feed === tab) renderAll();
        };

        const renderAll = () => { renderTabs(); renderStatus(); renderList(); };

        const load = async (refresh) => {
            if (!alive()) return;
            const my = ++loadSeq, feed = tab;
            const btn = document.getElementById('cr-refresh');
            if (btn && refresh) { btn.disabled = true; btn.innerHTML = '<span class="spinner" style="vertical-align:middle;margin-right:6px"></span> Refreshing'; }
            if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
            try {
                cache[feed] = await api.fetchCorp(feed, refresh);
                if (!alive() || my !== loadSeq || feed !== tab) return;
                renderAll();
            } catch (err) {
                if (my !== loadSeq) return;
                const el = document.getElementById('cr-status');
                if (el) el.innerHTML = '<span style="color:var(--red);font-weight:600">'+esc(err.message || 'Could not load announcements')+'</span>';
            } finally {
                if (btn && my === loadSeq) { btn.disabled = false; btn.innerHTML = '↻ Refresh'; }
            }
            const d = cache[feed];
            if (d && d.error && d.source !== 'nse' && alive() && my === loadSeq) relay(feed);
            else if (d && d.fetching && alive() && my === loadSeq) pollTimer = setTimeout(() => load(false), 6000);
        };

        const switchTab = (f) => {
            if (f === tab) return;
            tab = f; setLS('mw_corp_tab', f);
            renderAll();
            load(true);                        // each tab shows BSE's latest when opened
        };

        document.getElementById('cr-refresh').addEventListener('click', () => load(true));
        renderAll();
        load(true);                            // every visit asks BSE for the latest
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

    renderMultibagger(container) {
        const MKT = 'india_multibagger';
        const esc = (s) => String(s === null || s === undefined ? '' : s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
        container.innerHTML = `
            <div style="margin-bottom:16px">
                <h2 style="font-size:22px;font-weight:800;color:var(--text-primary);margin-bottom:4px">🚀 Multibagger Early Signal</h2>
                <p style="font-size:13px;color:var(--text-secondary)">Amit's 115-point model, built from Wheels India, Spectrum Electrical, Fermenta, Indo Amines, Sterlite Technologies and Mukand. It looks for companies where <b>something is changing that will make the market revise its estimate of future earnings</b>, and shows how far the market has already discovered it.</p>
            </div>
            <div class="card" style="margin-bottom:16px;border-top:3px solid #dc2626">
                <div style="font-weight:800;font-size:15px;color:var(--text-primary);margin-bottom:4px">🔎 Check any stock</div>
                <div style="font-size:12.5px;color:var(--text-secondary);margin-bottom:10px">Type an NSE symbol or company name. You get its three scores, its stage, any red flags, its recent order / capex / approval filings, and whether the market scan would pick it up.</div>
                <form id="mb-check-form" style="display:flex;gap:8px;flex-wrap:wrap" autocomplete="off">
                    <input id="mb-check-input" type="text" maxlength="60" placeholder="e.g. STLTECH or Sterlite Technologies" style="flex:1 1 220px;min-width:0;padding:10px 14px;border:1px solid var(--border-color);border-radius:10px;font-size:14px;background:var(--bg-card);color:var(--text-primary)">
                    <button id="mb-check-btn" type="submit" class="btn" style="padding:10px 22px;font-size:14px;font-weight:700">Check stock</button>
                </form>
                <div id="mb-check-recent" style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:10px"></div>
                <div id="mb-check-result" style="margin-top:4px"></div>
            </div>
            <div style="font-family:'Inter',sans-serif;font-size:12px;letter-spacing:2px;text-transform:uppercase;color:var(--text-accent);font-weight:700;margin:22px 0 10px">📡 Market-wide scan</div>
            <div class="two-col" style="align-items:start;margin-bottom:16px">
                <div class="card" style="border-top:3px solid #16a34a">
                    <div style="font-weight:800;font-size:14px;margin-bottom:8px;color:var(--text-primary)">Three scores, 115 points</div>
                    <div style="font-size:12.5px;color:var(--text-secondary);line-height:1.85">
                        <b>A · Business Change /50</b>: revenue, EBITDA and PAT acceleration, margin expansion, ROCE, cash flow, debt.<br>
                        <b>B · Future Growth /35</b>: order inflow vs sales, book-to-bill / orders vs market cap, large orders, structural theme (AI, defence, power, EV, railways…), new product / approval, capacity expansion.<br>
                        <b>C · Market Recognition /30</b>: volume, breakout, relative strength, FII/DII/MF buying, promoter, QIP / preferential.<br>
                        <b>Valuation</b> is shown separately (PEG). <b>Red flags override any score.</b>
                    </div>
                </div>
                <div class="card" style="border-top:3px solid #4f46e5">
                    <div style="font-weight:800;font-size:14px;margin-bottom:8px;color:var(--text-primary)">Stages: how discovered is it?</div>
                    <div style="font-size:12.5px;color:var(--text-secondary);line-height:1.85">
                        <b>🟢 Stage 1 · Hidden</b>: Recognition &lt; 15. The best hunting zone (your bar: Business ≥ 35, Future ≥ 20).<br>
                        <b>🟢 Stage 2 · Discovery</b>: Recognition 15–22. STL at ₹180 (bar: Business ≥ 35, Future ≥ 25).<br>
                        <b>🟡 Stage 3 · Momentum</b>: Recognition ≥ 23. Strong, but don't chase (bar: Business ≥ 40, Future ≥ 30).<br>
                        <b>⚪ Not yet</b>: Business Change &lt; 25. <b>🚨 Red flag</b>: fire / EHS, regulatory action, fraud, big tax demand, promoter exit, or 4+ balance-sheet warnings.
                    </div>
                </div>
            </div>
            <div class="card" style="margin-bottom:16px;display:flex;gap:12px;flex-wrap:wrap;align-items:center;">
                <div style="font-size:12px;color:var(--text-secondary);flex:1 1 300px">Scans the <b style="color:var(--text-primary)">full market</b> plus <b style="color:var(--text-primary)">90 days of BSE filings</b>. It deep-checks ~230 candidates found three ways: chart moves, filing catalysts (orders, capex, approvals, meets) and quiet-quality charts, the last of which is how Stage-1 names get found. Takes <b style="color:var(--text-primary)">5–10 minutes</b> (faster within 6 hours of the last scan). You can navigate away; results are saved.</div>
                <button id="btn-scan-mb" class="btn" style="padding:10px 24px;font-size:14px;font-weight:700">🚀 Run Early Signal Scan</button>
            </div>
            <div id="mb-filter" style="display:none;gap:8px;flex-wrap:wrap;margin-bottom:14px"></div>
            <div id="mb-status" style="display:none"></div>
            <div id="mb-result"><div style="text-align:center;padding:30px;color:var(--text-secondary)"><div class="spinner"></div></div></div>
            <div class="card" style="margin-top:16px;border-left:3px solid var(--yellow)">
                <div style="font-weight:800;font-size:13px;margin-bottom:6px;color:var(--text-primary)">✋ Check these by hand before acting (no free data source has them)</div>
                <div style="font-size:12px;color:var(--text-secondary);line-height:1.8">Auditor qualification · Promoter pledge % · Related-party transactions · Full order book where the company doesn't publish it (the scanner uses disclosed order wins plus order-book figures from results press releases) · Management guidance in investor presentations.</div>
                <div style="font-size:11.5px;color:var(--text-secondary);margin-top:6px">Tip: each stock's <b>Screener ↗</b> link opens its annual report, credit ratings and announcements.</div>
            </div>
            <div style="text-align:center;margin-top:16px;font-size:11px;color:var(--text-secondary)">A pattern-matching aid built from past winners. It is not a prediction or investment advice. Most stocks with early signals do <b>not</b> become multibaggers. Size positions accordingly and do your own research.</div>
        `;
        let pollTimer = null;
        let lastData = null;
        let activeFilter = 'all';
        const open = new Set();
        const { fmt, sgn, fmtCr, STAGE, VAL, CAT_ICON, chip, stat, bar, isV2, partsHtml, riskHtml, catalystsHtml, cardHtml, verdictHtml } = this._mbKit();

        const renderFilter = () => {
            const bar_ = document.getElementById('mb-filter');
            if (!bar_ || !lastData || !lastData.results) { if (bar_) bar_.style.display='none'; return; }
            const R = lastData.results.filter(isV2);
            if (!R.length) { bar_.style.display = 'none'; return; }
            const c = { all: R.length, bar: R.filter(r => r.meets_bar).length };
            R.forEach(r => { c[r.stage] = (c[r.stage]||0) + 1; });
            const chipB = (key, label) => (key !== 'all' && !c[key]) ? '' : '<button data-f="'+key+'" class="mb-chip" style="padding:6px 12px;border-radius:16px;font-size:12px;font-weight:700;cursor:pointer;border:1px solid var(--border-color);background:'+(activeFilter===key?'var(--text-accent)':'var(--bg-card)')+';color:'+(activeFilter===key?'#fff':'var(--text-secondary)')+'">'+label+' ('+(c[key]||0)+')</button>';
            bar_.style.display = 'flex';
            bar_.innerHTML = chipB('all','All') + chipB('bar','✓ Meets your bar') + chipB('hidden','🟢 Hidden') + chipB('discovery','🟢 Discovery') + chipB('momentum','🟡 Momentum') + chipB('weak','⚪ Not yet') + chipB('nodata','❔ No data') + chipB('redflag','🚨 Red flag');
            bar_.querySelectorAll('.mb-chip').forEach(b => b.addEventListener('click', () => { activeFilter = b.getAttribute('data-f'); renderFilter(); renderRows(); }));
        };

        const renderRows = () => {
            const el = document.getElementById('mb-result');
            if (!el || !lastData) return;
            const D = lastData;
            let rows = (D.results || []).filter(isV2);
            if (activeFilter === 'bar') rows = rows.filter(r => r.meets_bar);
            else if (activeFilter !== 'all') rows = rows.filter(r => r.stage === activeFilter);
            let h = '';
            if (!(D.results || []).some(isV2) && (D.results || []).length) {
                el.innerHTML = '<div class="card" style="text-align:center;padding:30px;color:var(--text-secondary)">These saved results are from the previous scoring model. Click <b>Run Early Signal Scan</b> to rescan with the 115-point model.</div>';
                return;
            }
            if (D.deep_fetched && !D.fund_fetched) h += '<div class="card" style="padding:12px 16px;border-color:var(--yellow);margin-bottom:12px;font-size:12.5px;color:#a16207">⚠ Screener.in did not respond during this scan, so Business Change couldn\'t be measured. Try the scan again later.</div>';
            if (D.filings && !D.filings.total) h += '<div class="card" style="padding:12px 16px;border-color:var(--yellow);margin-bottom:12px;font-size:12.5px;color:#a16207">⚠ BSE filings couldn\'t be loaded, so order, capex and approval signals are empty in this scan.</div>';
            if (!rows.length) { el.innerHTML = h + '<div class="card" style="text-align:center;padding:30px;color:var(--text-secondary)">No stocks in this filter.</div>'; return; }
            h += '<div style="display:grid;gap:10px">';
            rows.forEach(s => { h += cardHtml(s, open.has(s.ticker), 'scan'); });
            h += '</div>';
            const ex = D.excluded || {}, fc = (D.filings && D.filings.counts) || {};
            h += '<div style="margin-top:12px;font-size:11px;color:var(--text-secondary);display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px">'
               + '<span>Scanned '+(D.total_priced||D.total_scanned||0)+' stocks (skipped '+((ex.penny||0)+(ex.illiquid||0))+' penny / illiquid) · read '+(fc.orders||0)+' order, '+(fc.press||0)+' press-release and '+(fc.meets||0)+' meet filings · deep-checked '+(D.deep_fetched||0)+' (financials for '+(D.fund_fetched||0)+') · '+(D.order_books_found||0)+' order books found · '+(D.total_passed||0)+' scored ≥ ₹500 Cr</span>'
               + '<span style="font-style:italic">Last scanned: '+esc(D.timestamp||'')+'</span></div>';
            el.innerHTML = h;
            el.querySelectorAll('.mb-toggle').forEach(b => b.addEventListener('click', () => {
                const k = b.getAttribute('data-t');
                if (open.has(k)) open.delete(k); else open.add(k);
                renderRows();
            }));
        };

        const renderResults = (data) => {
            lastData = data;
            if (!data.results || !data.results.length) {
                document.getElementById('mb-result').innerHTML = '<div class="card" style="text-align:center;padding:40px;border-color:var(--yellow)"><div style="font-size:40px;margin-bottom:14px">🚀</div><div style="color:var(--yellow);font-weight:800">No candidates right now</div><div style="color:var(--text-secondary);margin-top:8px">No company above ₹500 Cr cleared the checks in this scan. Try again after the next close.</div></div>';
                document.getElementById('mb-filter').style.display='none';
                return;
            }
            renderFilter(); renderRows();
        };

        const resetBtn = (btn) => { if (btn) { btn.disabled = false; btn.innerHTML = '🚀 Run Early Signal Scan'; } };
        const startPolling = () => {
            if (pollTimer) clearInterval(pollTimer);
            const btn = document.getElementById('btn-scan-mb');
            const st = document.getElementById('mb-status');
            if (btn) { btn.disabled=true; btn.innerHTML='<span class="spinner" style="vertical-align:middle;margin-right:6px"></span> Scanning...'; }
            if (st) { st.style.display='block'; st.innerHTML='<div class="card" style="padding:12px 16px;background:rgba(22,163,74,0.06);border-color:rgba(22,163,74,0.25);display:flex;align-items:center;gap:12px;margin-bottom:16px"><span class="spinner"></span><span style="color:var(--green);font-weight:600">Scanning prices, 90 days of BSE filings and company financials (5–10 min). You can navigate away.</span></div>'; }
            pollTimer = setInterval(async () => {
                if (!document.getElementById('btn-scan-mb')) { clearInterval(pollTimer); pollTimer = null; return; }   // user left the page
                try {
                    const s = await api.getScreenerStatus(MKT);
                    if (s.status === 'done') { clearInterval(pollTimer); pollTimer=null; resetBtn(btn); if (st) st.style.display='none'; loadLast(); }
                    else if (s.status === 'error') { clearInterval(pollTimer); pollTimer=null; resetBtn(btn); if (st){st.style.display='block';st.innerHTML='<div class="card" style="padding:12px 16px;border-color:var(--red);margin-bottom:16px"><span style="color:var(--red);font-weight:600">Scan failed: '+esc(s.error||'Unknown error')+'</span></div>';} }
                } catch(e) {}
            }, 6000);
        };

        const loadLast = async () => {
            const el = document.getElementById('mb-result');
            if (!el) return;
            try {
                const data = await api.getScreenerResults(MKT);
                if (data.empty) { el.innerHTML = '<div class="card" style="text-align:center;padding:40px;border-color:rgba(79,70,229,0.2)"><div style="font-size:40px;margin-bottom:14px">🚀</div><div style="color:var(--text-accent);font-weight:800;font-size:16px">No scan yet</div><div style="color:var(--text-secondary);margin-top:8px">Click <b>Run Early Signal Scan</b> to look for the next STL / Wheels / Spectrum setup. Best run after the market closes.</div></div>'; }
                else { renderResults(data); }
            } catch(e) { el.innerHTML = '<div class="card" style="text-align:center;padding:20px;color:var(--text-secondary)">Could not load previous results.</div>'; }
            try { const s = await api.getScreenerStatus(MKT); if (s.status === 'running') startPolling(); } catch(e) {}
        };

        // ---------------- Single-stock check ----------------
        const RECENT_KEY = 'mw_mb_recent';
        const getRecent = () => { try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]').slice(0, 6); } catch (e) { return []; } };
        const addRecent = (sym) => {
            try {
                const r = [sym].concat(getRecent().filter(x => x !== sym)).slice(0, 6);
                localStorage.setItem(RECENT_KEY, JSON.stringify(r));
            } catch (e) {}
        };
        let checkData = null;
        let checkOpen = true;
        const renderRecent = () => {
            const el = document.getElementById('mb-check-recent');
            if (!el) return;
            const recent = getRecent();
            const list = recent.length ? recent : ['STLTECH', 'WHEELS', 'SPECTRUM', 'FERMENTA'];
            const lbl = recent.length ? 'Recent:' : 'Try the case studies:';
            el.innerHTML = '<span style="font-size:11.5px;color:var(--text-secondary)">'+lbl+'</span>' + list.map(x =>
                '<button type="button" class="mb-recent" data-q="'+esc(x)+'" style="padding:4px 10px;border-radius:14px;font-size:11.5px;font-weight:700;cursor:pointer;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-secondary)">'+esc(x)+'</button>').join('');
            el.querySelectorAll('.mb-recent').forEach(b => b.addEventListener('click', () => {
                const inp = document.getElementById('mb-check-input');
                if (inp) inp.value = b.getAttribute('data-q');
                runCheck(b.getAttribute('data-q'));
            }));
        };
        const renderCheck = () => {
            const el = document.getElementById('mb-check-result');
            if (!el || !checkData) return;
            const d = checkData;
            if (!isV2(d)) { el.innerHTML = '<div class="card" style="margin-top:12px;padding:12px 14px;color:var(--text-secondary)">This result came from the previous model; check the stock again.</div>'; return; }
            let h = verdictHtml(d);
            h += '<div style="margin-top:10px">' + cardHtml(d, checkOpen, 'check') + '</div>';
            el.innerHTML = h;
            el.querySelectorAll('.mb-toggle').forEach(b => b.addEventListener('click', () => { checkOpen = !checkOpen; renderCheck(); }));
        };
        let checkSeq = 0;
        const runCheck = async (q) => {
            q = (q || '').trim();
            const el = document.getElementById('mb-check-result');
            const btn = document.getElementById('mb-check-btn');
            if (!el) return;
            if (!q) { el.innerHTML = '<div style="margin-top:10px;font-size:12.5px;color:var(--red)">Type a stock name or NSE symbol first.</div>'; return; }
            const my = ++checkSeq;
            if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner" style="vertical-align:middle;margin-right:6px"></span> Checking...'; }
            el.innerHTML = '<div style="margin-top:12px;display:flex;align-items:center;gap:10px;font-size:13px;color:var(--text-secondary)"><span class="spinner"></span> Checking <b style="color:var(--text-primary)">'+esc(q)+'</b>: price history, financials, shareholding and BSE filings (15–30 s)...</div>';
            try {
                const data = await api.multibaggerCheck(q);
                if (my !== checkSeq) return;                         // a newer check started
                if (data.error === 'short_history') {
                    el.innerHTML = '<div class="card" style="margin-top:12px;padding:12px 14px;border-color:var(--yellow);font-size:12.5px;color:#a16207">'+esc((data.name ? data.name+' ('+data.ticker+')' : data.ticker)+': '+data.message)+'</div>';
                } else {
                    checkData = data; checkOpen = true;
                    addRecent(data.ticker); renderRecent();
                    renderCheck();
                }
            } catch (err) {
                if (my !== checkSeq) return;
                el.innerHTML = '<div class="card" style="margin-top:12px;padding:12px 14px;border-color:var(--red);font-size:12.5px;color:var(--red)">'+esc(err.message || 'Check failed')+'</div>';
            } finally {
                if (my === checkSeq && btn) { btn.disabled = false; btn.innerHTML = 'Check stock'; }
            }
        };
        document.getElementById('mb-check-form').addEventListener('submit', (e) => {
            e.preventDefault();
            runCheck(document.getElementById('mb-check-input').value);
        });
        renderRecent();
        // Arrived from another page's "Check signal" link → run that stock straight away.
        try {
            const pre = sessionStorage.getItem('mw_mb_prefill');
            if (pre) {
                sessionStorage.removeItem('mw_mb_prefill');
                document.getElementById('mb-check-input').value = pre;
                runCheck(pre);
            }
        } catch (e) {}

        document.getElementById('btn-scan-mb').addEventListener('click', async () => {
            try { await api.startScreenerScan(MKT); startPolling(); }
            catch (err) { alert('Failed to start scan: ' + err.message); }
        });

        loadLast();
    },

    renderHome(container) {
        const owl = `<svg viewBox="0 0 64 64" fill="none" style="width:84px;height:84px;filter:drop-shadow(0 8px 24px rgba(129,140,248,0.3))">
            <path d="M32 6C16 6 10 18 10 32c0 16 10 26 22 26s22-10 22-26C54 18 48 6 32 6Z" fill="#0f172a" stroke="#818cf8" stroke-width="2.5"/>
            <path d="M14 24 L24 17 L40 17 L50 24" fill="none" stroke="#818cf8" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
            <g stroke-linecap="round">
                <line x1="24" y1="25" x2="24" y2="45" stroke="#4ade80" stroke-width="2"/><rect x="20.5" y="29" width="7" height="11" rx="1.6" fill="#4ade80"/>
                <line x1="40" y1="25" x2="40" y2="45" stroke="#f87171" stroke-width="2"/><rect x="36.5" y="29" width="7" height="11" rx="1.6" fill="#f87171"/>
            </g>
            <path d="M32 41 L28 47 L36 47 Z" fill="#fbbf24"/>
        </svg>`;

        const locked = (href) => this.ADMIN_ONLY_ROUTES.has(href.slice(1)) && !this._isAdmin();
        const card = (href, color, icon, title, desc, cta, isNew) => locked(href) ? `
            <a href="${href}" class="feature-card feature-locked" style="--card-color: #94a3b8" title="Coming soon">
                <div class="feature-icon" style="color:#94a3b8;filter:grayscale(1)">${icon}</div>
                <div class="feature-title">${title} <span style="font-size:10px;font-weight:800;color:#475569;background:rgba(148,163,184,0.25);padding:2px 7px;border-radius:20px;vertical-align:middle;margin-left:4px">🔒 COMING SOON</span></div>
                <div class="feature-desc">${desc}</div>
                <div class="feature-link" style="color:#94a3b8">Coming soon</div>
            </a>` : `
            <a href="${href}" class="feature-card" style="--card-color: ${color}">
                <div class="feature-icon" style="color:${color}">${icon}</div>
                <div class="feature-title">${title}${isNew ? ' <span style="font-size:10px;font-weight:800;color:#0f172a;background:var(--green);padding:2px 7px;border-radius:20px;vertical-align:middle;margin-left:4px">NEW</span>' : ''}</div>
                <div class="feature-desc">${desc}</div>
                <div class="feature-link">${cta} →</div>
            </a>`;

        const sectionLabel = (t) => `<div style="font-family:'Inter',sans-serif;font-size:12px;letter-spacing:2px;text-transform:uppercase;color:var(--text-accent);font-weight:700;margin:36px 0 14px">${t}</div>`;

        container.innerHTML = `
            <div style="text-align:center;padding:52px 0 8px">
                ${owl}
                <h1 style="font-size:34px;font-weight:900;margin:18px 0 6px;letter-spacing:-1px">
                    <span style="color:var(--text-primary)">Market</span> <span style="color:var(--text-accent)">Wisdom</span>
                </h1>
                <p style="color:var(--text-secondary);font-size:15px;max-width:560px;margin:0 auto">
                    Your personal market intelligence desk — live indices, fast stock research, screeners and Nifty analytics, in one place.
                </p>
            </div>

            ${sectionLabel('Research & Analysis')}
            <div class="feature-grid">
                ${card('#paper', '#4f46e5', '📝', 'Paper Trading', 'Practise with fake money at live prices: ₹5 lakh for stocks (delivery &amp; intraday), ₹10 lakh for F&amp;O with 49 strategies, and ₹10 lakh for commodities on MCX. Real broker charges and margin.', 'Start Paper Trading', true)}
                ${card('#nifty', '#10b981', '📈', 'Nifty Analysis', "Nifty's 21-EMA & 200-DMA, RSI, day move, weekly/monthly PCR and a VIX-based expected range.", 'Analyze Trend')}
                ${card('#global', '#f59e0b', '🌍', 'Global Market', "World indices, commodities and FX in separate tables, plus today's biggest moves and live market news.", 'View Markets')}
                ${card('#overview', '#34d399', '🧭', 'Stock Overview', 'A fast, accurate snapshot of any stock — live price, CAGR, RSI, fundamentals, shareholding, quarterly results and a 6-month chart.', 'Open Overview', true)}
                ${card('#master', '#fbbf24', '🏆', 'Master Screener', 'Ranks the Nifty 1000 on 12 technical + fundamental checks and returns the Top 10 with a full score breakdown.', 'Rank the Market', true)}
                ${card('#smallmid', '#a78bfa', '💎', 'Small/Mid Master', 'Same 12-factor score, applied to the small &amp; mid-cap universe beyond the Nifty 1000. Higher risk, higher potential.', 'Rank Small/Mid', true)}
                ${card('#microcap', '#f472b6', '🔬', 'Micro Cap Scanner', 'Micro caps under ₹2,000 Cr trading within 7% of their 52-week high — the tightest momentum coil, ranked by the same 12-factor score.', 'Scan Micro Caps', true)}
                ${card('#gems', '#16a34a', '💎', 'Hidden Gems', 'The wonder-stock finder: a full-market fusion scan tagging stealth accumulation, turnarounds &amp; breakouts, ranked by Wonder Score with AI deep-dives.', 'Find Gems', true)}
                ${card('#corp', '#ea580c', '📑', 'Corporate Actions', 'New orders, analyst / investor meets and press releases filed on BSE over the last 3 days. Every PDF is read for key points, and each company is scored on the news plus its chart and profit momentum.', 'Open Corporate Actions', true)}
                ${card('#multibagger', '#dc2626', '🚀', 'Multibagger Early Signal', "Amit's 115-point model: Business Change, Future Growth (orders, capacity, structural themes) and Market Recognition, with stages from Hidden to Momentum and red flags that override any score. Or check any stock.", 'Find Early Signals', true)}
                ${card('#wyckoff', '#0ea5e9', '📐', 'Wyckoff Scanner', 'Finds Nifty 1000 stocks at the accumulation→markup turn using Wyckoff phase analysis on daily &amp; weekly candles — momentum as it ignites.', 'Run Wyckoff', true)}
                ${card('#screener', '#60a5fa', '📊', 'Stock Screener', 'Scan the Nifty 500 — and the next 501–1000 — for breakouts by P/E, volume spike and RSI.', 'Run a Scan')}
                ${card('#chartink', '#c084fc', '📋', 'Chartink Comparator', 'Find the stocks that appear in both of your favourite Chartink screeners.', 'Compare')}
            </div>

            ${sectionLabel('Markets & News')}
            <div class="feature-grid">
                ${card('#heatmap', '#10b981', '🗺️', 'Indices Heatmap', "Every live NSE index in one colour-coded grid — spot sector rotation and market breadth at a glance.", 'Open Heatmap', true)}
                ${card('#reits', '#0d9488', '🏢', 'REITs & InvITs', 'All listed REITs &amp; InvITs with live price and dividend ex-dates — plus app-wide alerts when an ex-date is declared.', 'View Funds', true)}
                ${card('#war-news', '#ef4444', '📰', 'War News', 'Live US–Iran and Russia–Ukraine headlines, newest first, in two columns.', 'Read News')}
            </div>

            ${sectionLabel('Your Space')}
            <div class="feature-grid">
                ${card('#watchlist', '#ec4899', '⭐', 'Watchlist', 'Your saved stocks, showing the price when you added them versus the current price.', 'View Saved')}
                ${card('#telegram', '#2AABEE', '💬', 'Telegram Feed', 'Live messages and updates straight from the Market Wisdom Telegram channel.', 'View Feed')}
            </div>

            ${sectionLabel('Start Investing')}
            <div class="card" style="display:flex;gap:16px;align-items:center;flex-wrap:wrap;border-top:3px solid #16a34a">
                <div style="flex:1;min-width:240px">
                    <div style="font-weight:800;font-size:15px;color:var(--text-primary);margin-bottom:4px">Need a demat account to act on these ideas?</div>
                    <div style="font-size:12.5px;color:var(--text-secondary)">Open a free account with a leading Indian broker and start investing. <span style="opacity:.8">These are referral links — Market Wisdom may earn a commission at no extra cost to you.</span></div>
                </div>
                <div style="display:flex;gap:10px;flex-wrap:wrap">
                    <a href="BROKER_AFFILIATE_LINK_1" target="_blank" rel="noopener sponsored" class="btn" style="padding:10px 18px;font-size:13px;text-decoration:none">Open with Zerodha →</a>
                    <a href="BROKER_AFFILIATE_LINK_2" target="_blank" rel="noopener sponsored" class="btn" style="padding:10px 18px;font-size:13px;text-decoration:none;background:var(--bg-card);border:1px solid var(--border-color);color:var(--text-primary)">Open with Upstox →</a>
                </div>
            </div>

            <div style="text-align:center;margin:30px 0 6px">
                <a href="https://t.me/marketwisdom_official" target="_blank" rel="noopener" style="display:inline-flex;align-items:center;gap:8px;background:#2AABEE;color:white;padding:10px 20px;border-radius:24px;text-decoration:none;font-weight:600;font-size:14px;box-shadow:0 4px 15px rgba(42,171,238,0.3)">
                    <span style="font-size:18px">✈️</span> Join our official Telegram channel for live updates
                </a>
            </div>

            <footer>Market Wisdom · For informational purposes only · Not investment advice<br>
                <span style="display:inline-block;margin-top:8px">
                    <a href="#about" style="color:var(--text-secondary);text-decoration:none;margin:0 6px">About</a> ·
                    <a href="#contact" style="color:var(--text-secondary);text-decoration:none;margin:0 6px">Contact</a> ·
                    <a href="#disclaimer" style="color:var(--text-secondary);text-decoration:none;margin:0 6px">Disclaimer</a> ·
                    <a href="/privacy" style="color:var(--text-secondary);text-decoration:none;margin:0 6px">Privacy</a>
                </span>
            </footer>
        `;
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

    renderStock(container) {
        container.innerHTML = `
            <div style="margin-bottom:24px">
                <h2 style="font-size:22px;font-weight:800;color:var(--text-primary);margin-bottom:4px">Stock Research</h2>
                <p style="font-size:13px;color:var(--text-secondary)">Live price · CAGR · RSI · Chart · Shareholding · Quarterly Results · News</p>
            </div>
            <div class="card">
                <div style="display:flex;gap:10px;flex-wrap:wrap">
                    <input type="text" id="srch-company" placeholder="Company name e.g. Reliance Industries" style="flex:2;min-width:200px"/>
                    <button class="btn" id="btn-analyse">Analyse</button>
                </div>
            </div>
            <div id="stock-result"></div>
        `;

        document.getElementById('btn-analyse').addEventListener('click', async (e) => {
            const company = document.getElementById('srch-company').value;
            const ticker = ""; // Automatically resolved by backend
            if (!company) return alert('Please enter a company name');
            
            const btn = e.target;
            const resDiv = document.getElementById('stock-result');
            
            btn.disabled = true;
            btn.innerHTML = '<span class="spinner" style="vertical-align:middle;margin-right:6px"></span>';
            resDiv.innerHTML = `
                <div class="card" style="text-align:center;padding:40px">
                    <div class="big-spinner"></div>
                    <div style="color:var(--text-accent);font-weight:600">Researching ${company}...</div>
                    <div style="font-size:12px;color:var(--text-secondary);margin-top:8px">This takes 30-90 seconds. Gemini AI is thinking.</div>
                </div>
            `;

            try {
                const data = await api.fetchStock(company, ticker);
                this.renderStockResult(resDiv, data);
            } catch (err) {
                resDiv.innerHTML = `<div class="error">❌ ${err.message}</div>`;
            } finally {
                btn.disabled = false;
                btn.textContent = 'Analyse';
            }
        });
    },

    renderStockAction(container) {
        container.innerHTML = `
            <div style="margin-bottom:24px">
                <h2 style="font-size:22px;font-weight:800;color:var(--text-primary);margin-bottom:4px">Stock Action</h2>
                <p style="font-size:13px;color:var(--text-secondary)">PE Ratio · Latest News · Block Deals</p>
            </div>
            <div class="card">
                <div style="display:flex;gap:10px;flex-wrap:wrap">
                    <input type="text" id="action-company" placeholder="Company name e.g. Reliance Industries" style="flex:2;min-width:200px"/>
                    <button class="btn" id="btn-action-analyse">Fetch Action</button>
                </div>
            </div>
            <div id="action-result"></div>
        `;

        document.getElementById('btn-action-analyse').addEventListener('click', async (e) => {
            const company = document.getElementById('action-company').value.trim();
            const ticker = ""; // Automatically resolved by backend
            if (!company) return alert('Please enter a company name');
            
            const btn = e.target;
            const resDiv = document.getElementById('action-result');
            
            btn.disabled = true;
            btn.innerHTML = '<span class="spinner" style="vertical-align:middle;margin-right:6px"></span>';
            resDiv.innerHTML = `
                <div class="card" style="text-align:center;padding:40px">
                    <div class="big-spinner"></div>
                    <div style="color:var(--text-accent);font-weight:600">Fetching Stock Action for ${company}...</div>
                    <div style="font-size:12px;color:var(--text-secondary);margin-top:8px">Using Gemini to summarize block deals and news.</div>
                </div>
            `;

            try {
                const data = await api.fetchStockAction(company, ticker);
                this.renderStockActionResult(resDiv, data, company, ticker);
            } catch (err) {
                resDiv.innerHTML = `<div class="error">❌ ${err.message}</div>`;
            } finally {
                btn.disabled = false;
                btn.textContent = 'Fetch Action';
            }
        });
    },

    renderStockActionResult(container, d, company, ticker) {
        let html = '';
        
        // Header & PE
        html += `
            <div class="card" style="background:linear-gradient(135deg,rgba(245,158,11,0.1),rgba(16,185,129,0.05)); border-color:var(--border-color)">
                <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
                    <div>
                        <div style="font-size:20px;font-weight:800">${company}</div>
                        <div style="font-size:13px;color:var(--text-secondary);margin-top:4px">${ticker}</div>
                    </div>
                    <div style="text-align:right">
                        <div style="font-size:12px;color:var(--text-secondary);margin-bottom:4px">P/E Ratio</div>
                        <div style="font-size:28px;font-weight:800;color:var(--yellow)">${d.pe}</div>
                    </div>
                </div>
            </div>
        `;

        // Action Summary
        if (d.action_summary) {
            html += `
            <div class="card" style="border-color:rgba(16,185,129,0.2)">
                <div class="section-title">⚡ Change of Hands & Deals</div>
                <p style="font-size:14px;color:var(--text-primary);line-height:1.6">${d.action_summary}</p>
            </div>`;
        }

        // News
        if (d.news && d.news.length > 0) {
            html += `<div class="card"><div class="section-title">Latest News</div><div style="display:flex;flex-direction:column;gap:12px">`;
            d.news.slice(0, 10).forEach(n => {
                html += `
                <div style="padding-bottom:12px;border-bottom:1px solid rgba(15,23,42,0.06)">
                    <div style="font-size:14px;font-weight:600;margin-bottom:4px;color:var(--text-primary)">${n.headline}</div>
                    <div style="font-size:11px;color:var(--text-secondary)">
                        <span style="color:var(--text-accent)">${n.source}</span> • ${n.date}
                    </div>
                </div>`;
            });
            html += `</div></div>`;
        } else if (d.news && d.news.length === 0) {
            html += `<div class="card"><div class="section-title">Latest News</div><p style="color:var(--text-secondary)">No recent news found.</p></div>`;
        }

        container.innerHTML = html;
    },

    renderStockResult(container, d) {
        // Build out the result HTML using components
        let html = '';
        
        // Header
        html += `
            <div class="card" style="background:linear-gradient(135deg,rgba(99,102,241,0.1),rgba(16,185,129,0.05)); border-color:var(--border-color)">
                <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:12px">
                    <div style="flex:1">
                        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">
                            <span style="font-size:20px;font-weight:800">${d.company_name || ''}</span>
                            <span class="badge badge-blue">${d.ticker || ''}</span>
                            <span style="font-size:11px;color:var(--text-secondary)">${d.sector || ''}</span>
                        </div>
                        <p style="font-size:13px;color:var(--text-secondary);line-height:1.7;max-width:500px;margin-bottom:12px">${d.description || ''}</p>
                        ${Components.RatingButtons(d.ticker, d.company_name, d.sector, d.current_price)}
                    </div>
                    <div style="text-align:right">
                        <div style="font-size:28px;font-weight:800">Rs.${d.current_price || ''}</div>
                        <div style="font-size:12px;margin-top:4px">
                            <span style="color:var(--green)">52W H: Rs.${d.week_52_high || ''}</span>
                            <span style="color:var(--text-secondary)"> | </span>
                            <span style="color:var(--red)">52W L: Rs.${d.week_52_low || ''}</span>
                        </div>
                    </div>
                </div>
            </div>
        `;

        // CAGR
        if (d.cagr) {
            html += `<div class="card"><div class="section-title">CAGR Returns</div><div class="stat-grid">`;
            Object.entries({ 'YTD': 'ytd', '3 Year': '3yr', '5 Year': '5yr', '10 Year': '10yr' }).forEach(([lbl, key]) => {
                const val = d.cagr[key] || 'N/A';
                const num = parseFloat(val);
                const col = isNaN(num) ? 'var(--text-secondary)' : num >= 0 ? 'var(--green)' : 'var(--red)';
                html += Components.StatCard(lbl, val, col);
            });
            html += `</div></div>`;
        }

        // Analysis
        if (d.candle_analysis) {
            const ca = d.candle_analysis;
            html += `<div class="card" style="border-color:rgba(16,185,129,0.2)">`;
            html += `<div class="section-title">Technical Analysis (Gemini)</div>`;
            html += Components.RsiGauge(ca.rsi_value, ca.rsi_signal);
            if (ca.rsi_note) html += `<p style="font-size:12px;color:var(--text-secondary);margin-bottom:14px">${ca.rsi_note}</p>`;
            
            html += Components.CheckRow('Trading above 21 EMA', ca.above_21_ema_daily, '', ca.ema_note);
            html += Components.CheckRow('Price-volume breakout', ca.price_volume_breakout, '', ca.breakout_note);
            html += Components.CheckRow('Volume spurt detected', ca.volume_spurt, '', ca.volume_note);
            html += `</div>`;
        }

        // Fundamentals
        if (d.fundamental_checks) {
            const fc = d.fundamental_checks;
            html += `<div class="card" style="border-color:rgba(251,191,36,0.15)">`;
            html += `<div class="section-title">Fundamental Checks (Gemini)</div>`;
            html += Components.CheckRow('ROE > 20%', fc.roe_above_20, fc.roe_value, fc.roe_note);
            html += Components.CheckRow('ROCE > 20%', fc.roce_above_20, fc.roce_value, fc.roce_note);
            html += Components.CheckRow('Sales CAGR (15-20%)', fc.sales_cagr_15_to_20, fc.sales_cagr_value, fc.sales_cagr_note);
            html += `</div>`;
        }

        // Quarterly Results
        if (d.quarterly_results) {
            const qr = d.quarterly_results;
            html += `<div class="card"><div class="section-title">Quarterly Results</div><div style="overflow-x:auto"><table style="width:100%;text-align:right"><thead><tr><th style="text-align:left;padding-bottom:8px;color:var(--text-secondary)">Metric</th>`;
            qr.quarters.forEach(q => html += `<th style="padding-bottom:8px;color:var(--text-secondary)">${q}</th>`);
            html += `</tr></thead><tbody>`;

            const addQrRow = (label, dataArr, yoyArr) => {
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
            html += `<div class="card"><div class="section-title">Shareholding Pattern</div><div style="overflow-x:auto"><table style="width:100%;text-align:right"><thead><tr><th style="text-align:left;padding-bottom:8px;color:var(--text-secondary)">Investor</th>`;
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
                <canvas id="stockCanvas-${d.ticker}" style="width:100%;height:320px;background:#f8fafc;border-radius:6px"></canvas>
                <div style="display:flex;gap:16px;margin-top:10px;font-size:11px;color:var(--text-secondary)">
                    <span><span style="display:inline-block;width:10px;height:10px;background:var(--green);border-radius:2px;margin-right:4px"></span>Bullish</span>
                    <span><span style="display:inline-block;width:10px;height:10px;background:var(--red);border-radius:2px;margin-right:4px"></span>Bearish</span>
                    <span><span style="display:inline-block;width:20px;height:2px;background:#f59e0b;vertical-align:middle;margin-right:4px"></span>21 EMA</span>
                </div>
            </div>`;
            setTimeout(() => app.drawChart(`stockCanvas-${d.ticker}`, d.ohlcv), 100);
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

        container.innerHTML = html;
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

    renderFnoDashboard(container) {
        container.innerHTML = `
            <div style="margin-bottom:24px">
                <h2 style="font-size:22px;font-weight:800;color:var(--text-primary);margin-bottom:4px">F&O Dashboard</h2>
                <p style="font-size:13px;color:var(--text-secondary)">Live Option Chain from NSE India · PCR · Max Pain</p>
            </div>
            
            <div class="card" style="margin-bottom:20px; display:flex; gap:10px; flex-wrap:wrap; align-items:center;">
                <label style="font-size:14px;font-weight:600;">Select Index:</label>
                <select id="fno-index" class="btn" style="background:var(--bg-card); color:var(--text-primary); border:1px solid var(--border-color);">
                    <option value="NIFTY">NIFTY</option>
                    <option value="BANKNIFTY">BANKNIFTY</option>
                    <option value="FINNIFTY">FINNIFTY</option>
                    <option value="MIDCPNIFTY">MIDCPNIFTY</option>
                </select>
                <button id="btn-fetch-oc" class="btn" style="background:var(--accent-color);color:white">Load Live Data</button>
            </div>
            
            <div id="fno-result"></div>
        `;
        
        document.getElementById('btn-fetch-oc').addEventListener('click', async () => {
            const sym = document.getElementById('fno-index').value;
            const resDiv = document.getElementById('fno-result');
            resDiv.innerHTML = '<div style="padding:40px;text-align:center"><div class="spinner"></div><div style="margin-top:10px;color:var(--text-secondary)">Fetching Live Data from NSE...</div></div>';
            
            try {
                const data = await api.fetchOptionChain(sym);
                if(data.error) throw new Error(data.error);
                
                // Render top stats
                let html = `
                <div class="stat-grid" style="margin-bottom:24px;">
                    <div class="stat-card" style="border-left:4px solid var(--accent-color);">
                        <div class="stat-label">Live PCR</div>
                        <div class="stat-val" style="color: ${data.pcr > 1.2 ? 'var(--green)' : data.pcr < 0.8 ? 'var(--red)' : 'var(--yellow)'}">${data.pcr}</div>
                    </div>
                    <div class="stat-card" style="border-left:4px solid var(--red);">
                        <div class="stat-label">Max Pain Strike</div>
                        <div class="stat-val">${data.max_pain}</div>
                    </div>
                    <div class="stat-card" style="border-left:4px solid var(--green);">
                        <div class="stat-label">Major Support (Put OI)</div>
                        <div class="stat-val">${data.support_strike}</div>
                    </div>
                    <div class="stat-card" style="border-left:4px solid var(--red);">
                        <div class="stat-label">Major Resistance (Call OI)</div>
                        <div class="stat-val">${data.resistance_strike}</div>
                    </div>
                </div>
                
                <h3 style="margin-bottom:12px;font-size:16px;">Option Chain near ATM (${data.underlying})</h3>
                <div style="overflow-x:auto;">
                    <table style="width:100%; border-collapse:collapse; background:var(--bg-card); border-radius:8px; overflow:hidden;">
                        <thead>
                            <tr style="background:rgba(15,23,42,0.06);">
                                <th style="padding:10px;text-align:right;color:var(--text-secondary);">Call OI</th>
                                <th style="padding:10px;text-align:right;color:var(--text-secondary);">LTP</th>
                                <th style="padding:10px;text-align:center;color:white;background:rgba(15,23,42,0.10);">STRIKE</th>
                                <th style="padding:10px;text-align:left;color:var(--text-secondary);">LTP</th>
                                <th style="padding:10px;text-align:left;color:var(--text-secondary);">Put OI</th>
                            </tr>
                        </thead>
                        <tbody>
                `;
                
                data.chain.forEach(row => {
                    const isAtm = Math.abs(row.strike - data.underlying) < 50;
                    const bgRow = isAtm ? 'background:rgba(16, 185, 129, 0.15); font-weight:bold;' : 'border-bottom:1px solid rgba(15,23,42,0.06);';
                    html += `
                        <tr style="${bgRow}">
                            <td style="padding:10px;text-align:right;color:var(--red);">${row.ce_oi.toLocaleString()}</td>
                            <td style="padding:10px;text-align:right;">₹${row.ce_price.toFixed(1)}</td>
                            <td style="padding:10px;text-align:center;background:rgba(15,23,42,0.06);">${row.strike}</td>
                            <td style="padding:10px;text-align:left;">₹${row.pe_price.toFixed(1)}</td>
                            <td style="padding:10px;text-align:left;color:var(--green);">${row.pe_oi.toLocaleString()}</td>
                        </tr>
                    `;
                });
                
                html += `</tbody></table></div>`;
                html += `<div style="text-align:right;margin-top:10px;font-size:11px;color:var(--text-secondary)">Data as of: ${data.timestamp}</div>`;
                
                resDiv.innerHTML = html;
            } catch(e) {
                resDiv.innerHTML = `<div class="error">Failed to load NSE Data: ${e.message}</div>`;
            }
        });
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

    // Chartink Comparator Rendering
    renderChartink(container) {
        container.innerHTML = `
            <div style="margin-bottom:24px">
                <h2 style="font-size:22px;font-weight:800;color:var(--text-primary);margin-bottom:4px">📋 Chartink Comparator</h2>
                <p style="font-size:13px;color:var(--text-secondary)">Compare two screeners, or run a single one. Scans keep running in the background — navigate anywhere and come back for the result.</p>
            </div>

            <div class="card">
                <div class="two-col" style="margin-bottom:12px">
                    <div>
                        <label style="font-size:12px;color:var(--text-secondary);display:block;margin-bottom:4px">Screener 1 URL</label>
                        <input type="text" id="url1" value="https://chartink.com/screener/new-stage-2-new" />
                    </div>
                    <div>
                        <label style="font-size:12px;color:var(--text-secondary);display:block;margin-bottom:4px">Screener 1 Label</label>
                        <input type="text" id="label1" value="New Stage 2" />
                    </div>
                    <div>
                        <label style="font-size:12px;color:var(--text-secondary);display:block;margin-bottom:4px">Screener 2 URL</label>
                        <input type="text" id="url2" value="https://chartink.com/screener/stage-2-new" />
                    </div>
                    <div>
                        <label style="font-size:12px;color:var(--text-secondary);display:block;margin-bottom:4px">Screener 2 Label</label>
                        <input type="text" id="label2" value="Stage 2" />
                    </div>
                </div>
                <button class="btn" id="btn-chartink">🔍 Compare Screeners</button>
            </div>
            <div id="chartink-status" style="display:none"></div>
            <div id="chartink-result"></div>

            <div style="margin-top:36px;margin-bottom:14px">
                <h3 style="font-size:18px;font-weight:800;color:var(--text-primary);margin-bottom:2px">🔎 Run a Single Scanner</h3>
                <p style="font-size:12px;color:var(--text-secondary)">Paste any Chartink screener link, or pick one from the list: <b>⭐ Market Wisdom scanners</b> are shared with every signed-in user, and every scanner you run is also saved to <b>My saved scanners</b>.</p>
            </div>
            <div class="card">
                <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:12px">
                    <select id="saved-scanners" style="flex:1;min-width:200px;padding:12px 14px;border-radius:10px;border:1px solid rgba(79,70,229,0.3);background:#fff;color:var(--text-primary);font-size:14px;font-family:inherit">
                        <option value="">— Pick a scanner —</option>
                    </select>
                    <button id="btn-del-saved" title="Remove selected from saved" style="background:none;border:1px solid rgba(220,38,38,0.35);color:var(--red);border-radius:10px;padding:11px 14px;cursor:pointer;font-size:13px">🗑</button>
                </div>
                <div style="display:flex;gap:10px;flex-wrap:wrap">
                    <input type="text" id="single-url" placeholder="https://chartink.com/screener/your-scanner" style="flex:2;min-width:220px"/>
                    <button class="btn" id="btn-single-scan">🔎 Search</button>
                </div>
            </div>
            <div id="single-status" style="display:none"></div>
            <div id="single-result"></div>
        `;

        const esc = (s) => String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
        const timers = { compare: null, single: null };

        const renderCompare = (data) => {
            const el = document.getElementById('chartink-result');
            if (!el) return;
            const l1 = data.label1 || 'S1', l2 = data.label2 || 'S2';
            let html = '<div class="stat-grid" style="margin-top:16px">';
            html += Components.StatCard(`${l1} Total`, data.count1, '#2563eb');
            html += Components.StatCard('Common', data.common_count, 'var(--green)');
            html += Components.StatCard(`${l2} Total`, data.count2, '#9333ea');
            html += '</div>';
            const info = data.info || {};
            const pct = (s) => { const v = (info[s] || {}).per_chg; return (v === null || v === undefined) ? '' :
                '<span style="font-weight:700;color:'+(v >= 0 ? 'var(--green)' : 'var(--red)')+'">'+(v > 0 ? '+' : '')+v.toFixed(2)+'%</span>'; };
            const mkTable = (title, stocks, color) => {
                let r = `<div class="card" style="padding:0;overflow:hidden"><div style="padding:12px 16px;font-weight:800;font-size:13px;color:${color}">${title} (${stocks.length})</div>`;
                r += stocks.length
                    ? '<div style="max-height:360px;overflow:auto"><table><tbody>' + stocks.map((s,i)=>`<tr><td style="width:34px;color:var(--text-secondary)">${i+1}</td><td style="color:${color};font-weight:600">${esc(s)}${app.stockLinks(s)}</td><td style="text-align:right;white-space:nowrap">${pct(s)}</td></tr>`).join('') + '</tbody></table></div>'
                    : '<p style="padding:0 16px 14px;color:var(--text-secondary);font-size:13px">No stocks</p>';
                return r + '</div>';
            };
            html += '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px">';
            html += mkTable('✅ Common' + (Object.keys(info).length ? ' · strongest first' : ''), data.common || [], 'var(--green)');
            html += mkTable(`Only in ${l1}`, data.only_in_1 || [], '#2563eb');
            html += mkTable(`Only in ${l2}`, data.only_in_2 || [], '#9333ea');
            html += '</div>';
            html += `<div style="text-align:right;margin-top:10px;font-size:11px;color:var(--text-secondary);font-style:italic">Last scanned: ${esc(data.timestamp||'')}${data.took !== undefined ? ' · took ' + esc(data.took) + ' s' : ''}</div>`;
            el.innerHTML = html;
        };

        const renderSingle = (data) => {
            const el = document.getElementById('single-result');
            if (!el) return;
            const rows = data.rows || (data.stocks || []).map(s => ({ symbol: s, per_chg: null, close: null }));
            let html = `<div class="card" style="margin-top:16px">
                <div style="display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:8px;margin-bottom:12px">
                    <div style="font-weight:800;font-size:15px">${esc(data.name || 'Scanner')} <span style="color:var(--text-secondary);font-weight:600">— ${data.count} stock(s)</span></div>
                    <a href="${esc(data.url)}" target="_blank" rel="noopener" style="font-size:11px;color:var(--text-accent);text-decoration:none">open on Chartink ↗</a>
                </div>`;
            if (rows.length) {
                const fmtPct = (v) => (v === null || v === undefined) ? '—' : (v > 0 ? '+' : '') + v.toFixed(2) + '%';
                const fmtPr  = (v) => (v === null || v === undefined) ? '—' : '₹' + Number(v).toLocaleString('en-IN');
                html += '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">';
                html += '<thead><tr>'
                     +  '<th style="text-align:left">#</th>'
                     +  '<th style="text-align:left">Symbol</th>'
                     +  '<th style="text-align:right">% Chg</th>'
                     +  '<th style="text-align:right">Price</th>'
                     +  '</tr></thead><tbody>';
                rows.forEach((r, i) => {
                    const c = (r.per_chg === null || r.per_chg === undefined) ? 'var(--text-secondary)'
                              : (r.per_chg >= 0 ? 'var(--green)' : 'var(--red)');
                    html += `<tr>
                        <td style="color:var(--text-secondary);width:34px">${i+1}</td>
                        <td style="font-weight:700;color:var(--text-primary)">${esc(r.symbol)}${app.stockLinks(r.symbol)}</td>
                        <td style="text-align:right;font-weight:700;color:${c}">${fmtPct(r.per_chg)}</td>
                        <td style="text-align:right;color:#334155">${fmtPr(r.close)}</td>
                    </tr>`;
                });
                html += '</tbody></table></div>';
                html += '<div style="font-size:11px;color:var(--text-secondary);margin-top:8px">Shown in the scanner\u2019s own order, with the % change at scan time.</div>';
            } else {
                html += '<div style="color:var(--text-secondary);font-size:13px">The scanner returned no stocks right now.</div>';
            }
            html += `<div style="text-align:right;margin-top:12px;font-size:11px;color:var(--text-secondary);font-style:italic">Last scanned: ${esc(data.timestamp||'')}${data.took !== undefined ? ' · took ' + esc(data.took) + ' s' : ''}</div>`;
            html += '</div>';
            el.innerHTML = html;
        };

        const ui = {
            compare: { btn:'btn-chartink',    bar:'chartink-status', label:'🔍 Compare Screeners', render: renderCompare, msg:'Comparing screeners' },
            single:  { btn:'btn-single-scan', bar:'single-status',   label:'🔎 Search',            render: renderSingle,  msg:'Running scanner' },
        };

        const setRunning = (mode, on, errText) => {
            const u = ui[mode];
            const btn = document.getElementById(u.btn);
            const bar = document.getElementById(u.bar);
            if (btn) { btn.disabled = on; btn.innerHTML = on ? '<span class="spinner" style="vertical-align:middle;margin-right:6px"></span> Scanning...' : u.label; }
            if (!bar) return;
            if (on) {
                bar.style.display = 'block';
                bar.innerHTML = `<div class="card" style="padding:12px 16px;background:rgba(22,163,74,0.06);border-color:rgba(22,163,74,0.25);display:flex;align-items:center;gap:12px;margin-top:14px"><span class="spinner"></span><span style="color:var(--green);font-weight:600">${u.msg}… usually a second or two. If Chartink is slow it continues in the background, so you can navigate away and come back.</span></div>`;
            } else if (errText) {
                bar.style.display = 'block';
                bar.innerHTML = `<div class="card" style="padding:12px 16px;border-color:var(--red);margin-top:14px"><span style="color:var(--red);font-weight:600">${esc(errText)}</span></div>`;
            } else {
                bar.style.display = 'none';
            }
        };

        // Only needed when the server falls back to its slower browser path:
        // check quickly at first (1 s), then ease off to every 3 s.
        const poll = (mode) => {
            if (timers[mode]) clearTimeout(timers[mode]);
            setRunning(mode, true);
            let wait = 1000;
            const tick = async () => {
                timers[mode] = null;
                if (!document.getElementById(ui[mode].bar)) return;          // left the page
                try {
                    const st = await api.chartinkStatus(mode);
                    if (st.status === 'done') {
                        setRunning(mode, false);
                        const data = await api.chartinkResults(mode);
                        if (!data.empty) ui[mode].render(data);
                        return;
                    }
                    if (st.status === 'error' || st.status === 'idle') {
                        setRunning(mode, false, st.status === 'error' ? (st.error || 'Unknown error') : 'The scan was interrupted (server restarted). Please run it again.');
                        return;
                    }
                } catch (e) {}
                wait = Math.min(3000, wait + 500);
                timers[mode] = setTimeout(tick, wait);
            };
            timers[mode] = setTimeout(tick, wait);
        };

        // Start a scan: the server usually answers with the finished result straight away.
        const CK_RE = /^https?:\/\/(www\.)?chartink\.com\/screener\/[A-Za-z0-9][A-Za-z0-9\-_]*\/?(\?.*)?$/;
        const start = async (mode, payload) => {
            setRunning(mode, true);
            try {
                const r = await api.chartinkRun(payload);
                if (r.status === 'done' && r.results) {
                    setRunning(mode, false);
                    ui[mode].render(r.results);
                } else {
                    poll(mode);                                              // slow fallback in progress
                }
            } catch (err) {
                setRunning(mode, false, err.message || 'Could not start the scan');
            }
            loadSaved();
        };

        const resume = async (mode) => {
            try {
                const data = await api.chartinkResults(mode);
                if (!data.empty) {
                    ui[mode].render(data);
                    if (mode === 'compare') {
                        if (data.url1) document.getElementById('url1').value = data.url1;
                        if (data.url2) document.getElementById('url2').value = data.url2;
                        if (data.label1) document.getElementById('label1').value = data.label1;
                        if (data.label2) document.getElementById('label2').value = data.label2;
                    } else if (data.url) {
                        document.getElementById('single-url').value = data.url;
                    }
                }
            } catch (e) {}
            try {
                const st = await api.chartinkStatus(mode);
                if (st.status === 'running') poll(mode);
            } catch (e) {}
        };

        let savedInfo = { shared: new Set(), isAdmin: false };
        const loadSaved = async () => {
            try {
                const data = await api.chartinkSaved();
                const sel = document.getElementById('saved-scanners');
                if (!sel) return;
                const cur = sel.value;
                savedInfo = { shared: new Set((data.shared || []).map(s => s.url)), isAdmin: !!data.is_admin };
                sel.innerHTML = '<option value="">— Pick a scanner —</option>';
                const addGroup = (label, list) => {
                    if (!list.length) return;
                    const g = document.createElement('optgroup');
                    g.label = label;
                    list.forEach(s => {
                        const o = document.createElement('option');
                        o.value = s.url;
                        o.textContent = `${s.name || 'Scanner'}  ·  ${s.url.replace('https://chartink.com/screener/','')}`;
                        g.appendChild(o);
                    });
                    sel.appendChild(g);
                };
                const byName = (a, b) => (a.name || '').localeCompare(b.name || '');
                addGroup('⭐ Market Wisdom scanners (shared with all users)', (data.shared || []).slice().sort(byName));
                addGroup('My saved scanners', data.scanners || []);
                if (cur) sel.value = cur;
            } catch (e) {}
        };

        document.getElementById('btn-chartink').addEventListener('click', async () => {
            const u1 = document.getElementById('url1').value.trim();
            const u2 = document.getElementById('url2').value.trim();
            if (!u1 || !u2) return setRunning('compare', false, 'Please enter both Chartink screener links.');
            const bad = [[u1, 'Screener 1'], [u2, 'Screener 2']].filter(x => !CK_RE.test(x[0])).map(x => x[1]);
            if (bad.length) return setRunning('compare', false, bad.join(' and ') + ' must look like https://chartink.com/screener/your-scan');
            start('compare', { mode:'compare', url1:u1, url2:u2,
                label1: document.getElementById('label1').value.trim(),
                label2: document.getElementById('label2').value.trim() });
        });

        document.getElementById('btn-single-scan').addEventListener('click', async () => {
            const url = document.getElementById('single-url').value.trim();
            if (!url) return setRunning('single', false, 'Please paste a Chartink screener link or pick a saved one.');
            if (!CK_RE.test(url)) return setRunning('single', false, 'The link must look like https://chartink.com/screener/your-scan');
            start('single', { mode:'single', url });
        });

        document.getElementById('saved-scanners').addEventListener('change', (e) => {
            if (e.target.value) document.getElementById('single-url').value = e.target.value;
        });

        document.getElementById('btn-del-saved').addEventListener('click', async () => {
            const sel = document.getElementById('saved-scanners');
            if (!sel.value) return alert('Pick a saved scanner from the dropdown first');
            const isShared = savedInfo.shared.has(sel.value);
            if (isShared && !savedInfo.isAdmin) return alert('This is a shared Market Wisdom scanner, so it can\'t be removed from your list.');
            if (!confirm(isShared ? 'Remove this shared scanner for ALL users?' : 'Remove this scanner from your saved list?')) return;
            try {
                const r = await api.chartinkDeleteSaved(sel.value);
                if (r && r.error) return alert(r.error);
                sel.value = ''; loadSaved();
            } catch (e) {}
        });

        document.getElementById('single-url').addEventListener('keydown', (e) => {
            if (e.key === 'Enter') document.getElementById('btn-single-scan').click();
        });

        loadSaved();
        resume('compare');
        resume('single');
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

    // Modified SD2 (with adjustments) — very bottom of the Nifty page, its own file
    renderSd2m() {
        const seq = this._navSeq;
        this.need('sd2m.js').then(() => { const b = document.getElementById('sd2m-box'); if (b && this._navSeq === seq) SD2M.render(b); }).catch(() => {});
    },

    // ── Open interest by strike (same chart as the Options Strategy Radar), bottom of the Nifty page ──
    renderOiChain() {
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
