/*
 * API Client Configuration
 * Handles all requests to the Flask Backend
 */

const API_BASE_URL = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1' ? 'http://localhost:5000/api' : '/api';

const Cache = {
    set(key, data, ttlMins) {
        try {
            const item = { data, expiry: Date.now() + ttlMins * 60000 };
            sessionStorage.setItem('mw_cache_' + key, JSON.stringify(item));
        } catch(e) { console.warn('Cache write failed', e); }
    },
    get(key) {
        try {
            const itemStr = sessionStorage.getItem('mw_cache_' + key);
            if (!itemStr) return null;
            const item = JSON.parse(itemStr);
            if (Date.now() > item.expiry) {
                sessionStorage.removeItem('mw_cache_' + key);
                return null;
            }
            return item.data;
        } catch(e) { return null; }
    }
};

const api = {
    async fetchStock(company, ticker) {
        const cacheKey = `stock_${company}_${ticker}`;
        const cached = Cache.get(cacheKey);
        if (cached) return cached;
        
        const res = await fetch(`${API_BASE_URL}/stock`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ company, ticker })
        });
        if (!res.ok) {
            let err;
            try { err = await res.json(); } catch(e) { throw new Error(`Server returned HTML or invalid JSON (Status: ${res.status}). The task likely timed out on the cloud.`); }
            throw new Error(err.error || 'Failed to fetch stock data');
        }
        const data = await res.json();
        Cache.set(cacheKey, data, 60);
        return data;
    },

    async fetchStockOverview(company, ticker) {
        const cacheKey = `overview_${company}_${ticker}`;
        const cached = Cache.get(cacheKey);
        if (cached) return cached;

        const res = await fetch(`${API_BASE_URL}/stock_overview`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ company, ticker })
        });
        if (!res.ok) {
            let err;
            try { err = await res.json(); } catch(e) { throw new Error(`Server returned HTML or invalid JSON (Status: ${res.status}). The task likely timed out.`); }
            throw new Error(err.error || 'Failed to fetch stock overview');
        }
        const data = await res.json();
        Cache.set(cacheKey, data, 60);
        return data;
    },

    async fetchStockAction(company, ticker) {
        const cacheKey = `action_${company}_${ticker}`;
        const cached = Cache.get(cacheKey);
        if (cached) return cached;

        const res = await fetch(`${API_BASE_URL}/stock_action`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ company, ticker })
        });
        if (!res.ok) {
            let err;
            try { err = await res.json(); } catch(e) { throw new Error(`Server returned HTML or invalid JSON (Status: ${res.status}). The task likely timed out.`); }
            throw new Error(err.error || 'Failed to fetch stock action');
        }
        const data = await res.json();
        Cache.set(cacheKey, data, 60);
        return data;
    },

    async fetchNifty() {
        // Fetch fresh — PCR/FII/VIX are intraday and the Refresh button should actually refresh.
        const res = await fetch(`${API_BASE_URL}/nifty`, { cache: 'no-store' });
        if (!res.ok) {
            let err;
            try { err = await res.json(); } catch(e) { throw new Error(`Server returned HTML or invalid JSON (Status: ${res.status}).`); }
            throw new Error(err.error || 'Failed to fetch Nifty data');
        }
        return res.json();
    },

    async fetchOptionChain(symbol = 'NIFTY') {
        const cacheKey = `nse_oc_${symbol}`;
        const cached = Cache.get(cacheKey);
        if (cached) return cached;

        const res = await fetch(`${API_BASE_URL}/nse/option_chain?symbol=${symbol}`);
        if (!res.ok) {
            let err;
            try { err = await res.json(); } catch(e) { throw new Error(`Server returned HTML or invalid JSON (Status: ${res.status}).`); }
            throw new Error(err.error || 'Failed to fetch Option Chain data');
        }
        const data = await res.json();
        // Option chain changes rapidly. Cache for 2 mins to prevent spam but stay relatively live.
        Cache.set(cacheKey, data, 2);
        return data;
    },

    _authH() { return (typeof Auth !== "undefined" ? Auth.headers() : {}); },

    async chartinkRun(payload) {
        const res = await fetch(`${API_BASE_URL}/chartink/run`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...this._authH() },
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to start scan');
        return data;
    },

    async chartinkStatus(mode) {
        const res = await fetch(`${API_BASE_URL}/chartink/status?mode=${mode}`, { headers: this._authH(), cache: 'no-store' });
        if (!res.ok) throw new Error('status failed');
        return res.json();
    },

    async chartinkResults(mode) {
        const res = await fetch(`${API_BASE_URL}/chartink/results?mode=${mode}`, { headers: this._authH(), cache: 'no-store' });
        if (!res.ok) throw new Error('results failed');
        return res.json();
    },

    async chartinkSaved() {
        const res = await fetch(`${API_BASE_URL}/chartink/saved`, { headers: this._authH(), cache: 'no-store' });
        if (!res.ok) throw new Error('saved failed');
        return res.json();
    },

    async chartinkDeleteSaved(url) {
        const res = await fetch(`${API_BASE_URL}/chartink/saved/delete`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...this._authH() },
            body: JSON.stringify({ url })
        });
        return res.json();
    },

    async compareChartink(url1, label1, url2, label2) {
        const cacheKey = `chartink_${btoa(url1 + url2)}`;
        const cached = Cache.get(cacheKey);
        if (cached) return cached;

        const res = await fetch(`${API_BASE_URL}/chartink`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...this._authH() },
            body: JSON.stringify({ url1, label1, url2, label2 })
        });
        if (!res.ok) {
            let err;
            try { err = await res.json(); } catch(e) { throw new Error(`Server returned HTML or invalid JSON (Status: ${res.status}). The scrape likely timed out.`); }
            throw new Error(err.error || 'Failed to compare screeners');
        }
        const data = await res.json();
        Cache.set(cacheKey, data, 15);
        return data;
    },

    async fetchLegacyWatchlist() {
        const res = await fetch(`${API_BASE_URL}/admin/legacy_watchlist`, {
            headers: (typeof Auth !== "undefined" ? Auth.headers() : {})
        });
        if (!res.ok) {
            let err;
            try { err = await res.json(); } catch(e) { throw new Error(`Status ${res.status}`); }
            throw new Error(err.error || 'Failed to load legacy watchlist');
        }
        return res.json();
    },

    async importLegacyWatchlist() {
        const res = await fetch(`${API_BASE_URL}/admin/import_legacy_watchlist`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(typeof Auth !== "undefined" ? Auth.headers() : {}) },
        });
        if (!res.ok) {
            let err;
            try { err = await res.json(); } catch(e) { throw new Error(`Status ${res.status}`); }
            throw new Error(err.error || 'Import failed');
        }
        return res.json();
    },

    async fetchWatchlist() {
        const res = await fetch(`${API_BASE_URL}/watchlist/data`, { headers: (typeof Auth !== "undefined" ? Auth.headers() : {}) });
        if (!res.ok) throw new Error('Failed to load watchlist');
        return res.json();
    },

    async rateStock(ticker, company_name, sector, price, rating) {
        const res = await fetch(`${API_BASE_URL}/rate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(typeof Auth !== "undefined" ? Auth.headers() : {}) },
            body: JSON.stringify({ ticker, company_name, sector, price, rating })
        });
        return res.json();
    },

    async removeFromWatchlist(ticker) {
        const res = await fetch(`${API_BASE_URL}/watchlist/delete`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(typeof Auth !== "undefined" ? Auth.headers() : {}) },
            body: JSON.stringify({ ticker })
        });
        return res.json();
    },

    async fetchGlobalMarket() {
        // Fetch fresh each open — user wants current values and newest news.
        const res = await fetch(`${API_BASE_URL}/global_market`, { cache: 'no-store' });
        if (!res.ok) {
            let err;
            try { err = await res.json(); } catch(e) { throw new Error(`Server returned invalid response (Status: ${res.status}).`); }
            throw new Error(err.error || 'Failed to fetch global market data');
        }
        return res.json();
    },

    async fetchIndicesHeatmap() {
        const res = await fetch(`${API_BASE_URL}/indices_heatmap`, { cache: 'no-store' });
        if (!res.ok) throw new Error(`Server returned ${res.status}`);
        return res.json();
    },

    async fetchReitsInvits() {
        const res = await fetch(`${API_BASE_URL}/reits_invits`, { cache: 'no-store' });
        if (!res.ok) throw new Error(`Server returned ${res.status}`);
        return res.json();
    },

    async fetchActiveAlerts() {
        const res = await fetch(`${API_BASE_URL}/alerts/active`, {
            cache: 'no-store',
            headers: (typeof Auth !== "undefined" ? Auth.headers() : {})
        });
        if (!res.ok) return { alerts: [] };
        return res.json();
    },

    async postAlertAction(alert_id, action) {
        const res = await fetch(`${API_BASE_URL}/alerts/action`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(typeof Auth !== "undefined" ? Auth.headers() : {}) },
            body: JSON.stringify({ alert_id, action })
        });
        return res.json();
    },

    async startScreenerScan(market) {
        const res = await fetch(`${API_BASE_URL}/screener/start?market=${market}`, { method: 'POST', headers: this._authH() });
        if (!res.ok) {
            let err;
            try { err = await res.json(); } catch(e) { throw new Error(`Server error (Status: ${res.status}).`); }
            throw new Error(err.error || 'Failed to start scan');
        }
        return res.json();
    },

    async getScreenerStatus(market) {
        const res = await fetch(`${API_BASE_URL}/screener/status?market=${market}`, { headers: this._authH() });
        if (!res.ok) return { status: 'error' };
        return res.json();
    },

    async getScreenerResults(market) {
        const res = await fetch(`${API_BASE_URL}/screener/results?market=${market}`, { headers: this._authH() });
        if (!res.ok) {
            let err;
            try { err = await res.json(); } catch(e) { throw new Error(`Server error (Status: ${res.status}).`); }
            throw new Error(err.error || 'Failed to fetch results');
        }
        return res.json();
    },

    async fetchCorp(feed, refresh, mode) {
        const res = await fetch(`${API_BASE_URL}/corp?feed=${encodeURIComponent(feed)}&mode=${mode || 'raw'}${refresh ? '&refresh=1' : ''}`);
        let data;
        try { data = await res.json(); } catch(e) { throw new Error(`Server error (Status: ${res.status}).`); }
        if (!res.ok) throw new Error(data.error || 'Failed to load filings');
        return data;
    },

    async fetchResults(refresh) {
        const res = await fetch(`${API_BASE_URL}/results/nifty50${refresh ? '?refresh=1' : ''}`, { cache: 'no-store' });
        let data;
        try { data = await res.json(); } catch(e) { throw new Error(`Server error (Status: ${res.status}).`); }
        if (!res.ok) throw new Error(data.error || 'Failed to load results');
        return data;
    },

    async fetchAutoSales(seg) {
        const res = await fetch(`${API_BASE_URL}/auto-sales?seg=${encodeURIComponent(seg || 'pv')}`, { cache: 'no-store' });
        let data;
        try { data = await res.json(); } catch(e) { throw new Error(`Server error (Status: ${res.status}).`); }
        if (!res.ok) throw new Error(data.error || 'Failed to load sales');
        return data;
    },

    async fetchSd2() {
        const res = await fetch(`${API_BASE_URL}/nifty/sd2`, { cache: 'no-store', headers: this._authH() });
        let data;
        try { data = await res.json(); } catch(e) { throw new Error(`Server error (Status: ${res.status}).`); }
        if (!res.ok) throw new Error(data.message || data.error || 'Failed to load SD2');
        return data;
    },

    async fetchSd2Live() {
        const res = await fetch(`${API_BASE_URL}/nifty/sd2/live`, { cache: 'no-store', headers: this._authH() });
        let data;
        try { data = await res.json(); } catch(e) { throw new Error(`Server error (Status: ${res.status}).`); }
        if (!res.ok) throw new Error(data.message || data.error || 'Failed to load live P&L');
        return data;
    },

    async rebuildSd2Backtest() {
        const res = await fetch(`${API_BASE_URL}/nifty/sd2/backtest`, { method: 'POST', headers: this._authH() });
        return res.json();
    },

    async fetchOiStrikes(expiry, days) {
        const res = await fetch(`${API_BASE_URL}/nifty/oi-strikes?expiry=${encodeURIComponent(expiry || 'weekly')}&days=${days || 4}`, { cache: 'no-store' });
        let data;
        try { data = await res.json(); } catch(e) { throw new Error(`Server error (Status: ${res.status}).`); }
        if (!res.ok) throw new Error(data.message || data.error || 'Failed to load open interest');
        return data;
    },

    async fetchOiWriters(expiry) {
        const res = await fetch(`${API_BASE_URL}/nifty/oi-writers?expiry=${encodeURIComponent(expiry || 'weekly')}`, { cache: 'no-store' });
        let data;
        try { data = await res.json(); } catch(e) { throw new Error(`Server error (Status: ${res.status}).`); }
        if (!res.ok) throw new Error(data.message || data.error || 'Failed to load option writers');
        return data;
    },

    async fetchIpo() {
        const res = await fetch(`${API_BASE_URL}/ipo`, { cache: 'no-store' });
        let data;
        try { data = await res.json(); } catch(e) { throw new Error(`Server error (Status: ${res.status}).`); }
        if (!res.ok) throw new Error(data.error || 'Failed to load IPOs');
        return data;
    },

    async refreshIpo(ai) {
        const res = await fetch(`${API_BASE_URL}/ipo/refresh`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', ...this._authH() }, body: JSON.stringify({ ai: !!ai })
        });
        let data;
        try { data = await res.json(); } catch(e) { throw new Error(`Server error (Status: ${res.status}).`); }
        if (!res.ok) throw new Error(data.error || 'Refresh failed');
        return data;
    },

    async collectAutoSales(seg) {
        const res = await fetch(`${API_BASE_URL}/auto-sales/collect?seg=${encodeURIComponent(seg || 'pv')}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', ...this._authH() }, body: JSON.stringify({ seg })
        });
        let data;
        try { data = await res.json(); } catch(e) { throw new Error(`Server error (Status: ${res.status}).`); }
        if (!res.ok) throw new Error(data.error || 'Could not start');
        return data;
    },

    async saveAutoSales(payload) {
        const res = await fetch(`${API_BASE_URL}/auto-sales?seg=${encodeURIComponent(payload.seg || 'pv')}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...this._authH() },
            body: JSON.stringify(payload)
        });
        let data;
        try { data = await res.json(); } catch(e) { throw new Error(`Server error (Status: ${res.status}).`); }
        if (!res.ok) throw new Error(data.error || 'Could not save');
        return data;
    },

    async fetchResultLookup(q, refresh) {
        const res = await fetch(`${API_BASE_URL}/results/lookup?q=${encodeURIComponent(q)}${refresh ? '&refresh=1' : ''}`, { cache: 'no-store' });
        let data;
        try { data = await res.json(); } catch(e) { throw new Error(`Server error (Status: ${res.status}).`); }
        if (!res.ok) throw new Error(data.error || 'Lookup failed');
        return data;
    },

    async fetchResultCompany(sym) {
        const res = await fetch(`${API_BASE_URL}/results/company?sym=${encodeURIComponent(sym)}`, { cache: 'no-store' });
        let data;
        try { data = await res.json(); } catch(e) { throw new Error(`Server error (Status: ${res.status}).`); }
        if (!res.ok) throw new Error(data.error || 'Failed to update company');
        return data;
    },

    async corpIngest(feed, rows) {
        const res = await fetch(`${API_BASE_URL}/corp/ingest`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...this._authH() },
            body: JSON.stringify({ feed, rows })
        });
        let data;
        try { data = await res.json(); } catch(e) { throw new Error(`Server error (Status: ${res.status}).`); }
        if (!res.ok) throw new Error(data.error || 'Could not save');
        return data;
    },

    async fetchOrders(refresh) {
        const res = await fetch(`${API_BASE_URL}/orders${refresh ? '?refresh=1' : ''}`);
        let data;
        try { data = await res.json(); } catch(e) { throw new Error(`Server error (Status: ${res.status}).`); }
        if (!res.ok) throw new Error(data.error || 'Failed to load orders');
        return data;
    },

    async multibaggerCheck(q) {
        const res = await fetch(`${API_BASE_URL}/multibagger/check?q=${encodeURIComponent(q)}`, { headers: this._authH() });
        let data;
        try { data = await res.json(); } catch(e) { throw new Error(`Server error (Status: ${res.status}). The check may have timed out — try again.`); }
        if (!res.ok) throw new Error(data.error || 'Check failed');
        return data;
    },

    async hiddenGemsDeepDive(stock) {
        const res = await fetch(`${API_BASE_URL}/hidden_gems/deepdive`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(typeof Auth !== "undefined" ? Auth.headers() : {}) },
            body: JSON.stringify(stock)
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Deep dive failed');
        return data;
    },

    async fetchWarNews() {
        // Always fetch fresh — the user wants the latest headlines on every open.
        const res = await fetch(`${API_BASE_URL}/war_news`, { cache: 'no-store' });
        if (!res.ok) {
            let err;
            try { err = await res.json(); } catch(e) { throw new Error(`Server returned HTML or invalid JSON (Status: ${res.status}).`); }
            throw new Error(err.error || 'Failed to fetch War News data');
        }
        return res.json();
    },

    async fetchTelegramFeed() {
        const res = await fetch(`${API_BASE_URL}/telegram_feed`);
        if (!res.ok) {
            let err;
            try { err = await res.json(); } catch(e) { throw new Error(`Server returned HTML or invalid JSON (Status: ${res.status}).`); }
            throw new Error(err.error || 'Failed to fetch Telegram Feed');
        }
        return res.json();
    }
};
