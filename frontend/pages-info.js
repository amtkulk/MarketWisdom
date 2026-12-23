// Information pages (REITs, War News, Telegram feed, IPO, Auto Sales, Nifty 50 Results, Corporate Actions, Stock Research / Action).
// Moved out of app.js so the first page load is smaller; app.js loads this file the first time one of these pages opens.
Object.assign(app, {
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
});
