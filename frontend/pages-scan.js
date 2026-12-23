// Scanner pages (Stock Screener, Master / Small-Mid / Micro Cap, Hidden Gems, Wyckoff, Multibagger, Chartink, F&O dashboard).
// Moved out of app.js so the first page load is smaller; app.js loads this file the first time one of these pages opens.
Object.assign(app, {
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
});
