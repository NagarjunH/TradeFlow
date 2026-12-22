// ============================================================================
// TradeFlow Vantage Bridge — Content Script for secure.vantagemarkets.com/web-trade
// Reads "Position History" rows cleanly & auto-syncs to TradeFlow Supabase
// ============================================================================

(function () {
  if (typeof window.__tradeflowVantageCleanup === 'function') {
    try {
      window.__tradeflowVantageCleanup();
    } catch (error) { console.warn('[TradeFlow] Previous observer cleanup failed', error); }
  }
  window.__tradeflowVantageLoaded = true;

  let lastSentFingerprint = '';
  let lastUser;
  let lastBalanceKey = '';
  let syncTimer = null;
  let isSyncInFlight = false;

  /** Detect broker UTC offset from top-right terminal clock (e.g. "12:11:18 UTC+2") */
  function detectBrokerUtcOffset() {
    const bodyText = document.body?.innerText || '';
    const m = bodyText.match(/\bUTC\s*([+-]\d{1,2})(?::(\d{2}))?/i);
    if (m) {
      const hrs = parseInt(m[1], 10);
      const mins = parseInt(m[2] || '0', 10);
      if (!isNaN(hrs)) {
        return hrs + (hrs >= 0 ? mins / 60 : -mins / 60);
      }
    }
    return 2; // Default Vantage Web-Trade server offset (UTC+2)
  }

  /** Normalize pair like XAUUSD -> XAU/USD */
  function normalizePair(raw) {
    const clean = String(raw || '')
      .toUpperCase()
      .replace(/[^A-Z0-9/]/g, '')
      .trim();
    if (clean.includes('/')) return clean;
    if (clean.length === 6) return `${clean.slice(0, 3)}/${clean.slice(3)}`;
    return clean || 'XAU/USD';
  }

  /** Determine forex session from UTC hour */
  function detectSessionFromUtcHour(utcHour) {
    if (utcHour >= 12 && utcHour < 16) return 'London/NY Overlap';
    if (utcHour >= 7 && utcHour < 12) return 'London';
    if (utcHour >= 16 && utcHour < 21) return 'New York';
    return 'Tokyo';
  }

  /** Parse DD/MM/YYYY HH:mm:ss and convert from broker UTC offset to browser local time */
  function parseTimestamp(rawTs, brokerOffsetHours) {
    const trimmed = String(rawTs || '').trim();
    const dmy = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})(?::(\d{2}))?/);
    const ymd = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})(?::(\d{2}))?/);

    let day, month, year, hour, minute, second;
    if (dmy) {
      day = parseInt(dmy[1], 10);
      month = parseInt(dmy[2], 10);
      year = parseInt(dmy[3], 10);
      hour = parseInt(dmy[4], 10);
      minute = parseInt(dmy[5], 10);
      second = parseInt(dmy[6] || '0', 10);
    } else if (ymd) {
      year = parseInt(ymd[1], 10);
      month = parseInt(ymd[2], 10);
      day = parseInt(ymd[3], 10);
      hour = parseInt(ymd[4], 10);
      minute = parseInt(ymd[5], 10);
      second = parseInt(ymd[6] || '0', 10);
    } else {
      const now = new Date();
      return {
        date: now.toISOString().split('T')[0],
        time: now.toTimeString().slice(0, 5),
        utcHour: now.getUTCHours(),
      };
    }

    const utcMs = Date.UTC(year, month - 1, day, hour, minute, second) - brokerOffsetHours * 3600 * 1000;
    const dt = new Date(utcMs);
    const utcHour = dt.getUTCHours();

    const localYear = dt.getFullYear();
    const localMonth = String(dt.getMonth() + 1).padStart(2, '0');
    const localDay = String(dt.getDate()).padStart(2, '0');
    const localHour = String(dt.getHours()).padStart(2, '0');
    const localMin = String(dt.getMinutes()).padStart(2, '0');

    return {
      date: `${localYear}-${localMonth}-${localDay}`,
      time: `${localHour}:${localMin}`,
      utcHour,
    };
  }

  function parseNumber(raw) {
    const n = parseFloat(String(raw || '').replace(/,/g, '').replace(/[^0-9.+-]/g, ''));
    return isNaN(n) ? 0 : n;
  }

  function calculatePips(pair, order, entryPrice, exitPrice) {
    if (!entryPrice || !exitPrice || !isFinite(entryPrice) || !isFinite(exitPrice)) return null;
    const diff = order === 'BUY' ? exitPrice - entryPrice : entryPrice - exitPrice;
    const sym = String(pair || '').replace('/', '').toUpperCase();
    if (sym.includes('XAU') || sym.includes('XAG')) return Number((diff / 0.1).toFixed(1));
    if (sym.includes('JPY')) return Number((diff / 0.01).toFixed(1));
    if (/BTC|ETH|SOL|US30|NAS100|NDX|SPX|USTEC|GER|UK100/.test(sym)) return Number(diff.toFixed(1));
    return Number((diff / 0.0001).toFixed(1));
  }

  function buildTicketId(symbolRaw, order, lotSize, entryPrice, openTimeRaw, closeTimeRaw, netPnl) {
    const cleanOpen = openTimeRaw.trim().replace(/\s+/g, '_');
    const cleanClose = closeTimeRaw.trim().replace(/\s+/g, '_');
    const sym = symbolRaw.toUpperCase().replace(/[^A-Z0-9]/g, '');
    return `vnt_${sym}_${order}_${lotSize.toFixed(2)}_${entryPrice.toFixed(2)}_${cleanOpen}_${cleanClose}_${netPnl.toFixed(2)}`;
  }

  /** Extract closed trades from Vantage Position History DOM */
  function scrapeVantagePositionHistory() {
    const brokerOffset = detectBrokerUtcOffset();
    const trades = [];
    const seenTickets = new Set();

    // Regex tailored to Vantage Web-Trade Position History row text:
    // Sell XAUUSD 0.01/0.01 4,045.21 4,049.73 -4.52 -4.52 0.00/0.00 11/11/2026 05:55:07 11/11/2026 06:04:22
    const rowPattern =
      /\b(Buy|Sell|BUY|SELL)\s+([A-Za-z0-9./_-]{3,14})\s+(\d+(?:\.\d+)?)(?:\s*\/\s*\d+(?:\.\d+)?)?\s+([+-]?[\d,]+\.\d+)\s+([+-]?[\d,]+\.\d+)\s+([+-]?[\d,]+\.\d+)\s+([+-]?[\d,]+\.\d+)(?:\s+([+-]?[\d,.]+\/[+-]?[\d,.]+))?\s+(\d{2}\/\d{2}\/\d{4}\s+\d{2}:\d{2}:\d{2}|\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2})\s+(\d{2}\/\d{2}\/\d{4}\s+\d{2}:\d{2}:\d{2}|\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2})/g;

    // Strategy 1: Collect row containers (<tr>, [role="row"], or table row divs) to avoid cross-row regex bleed
    const candidateEls = Array.from(
      document.querySelectorAll('tbody tr, [role="row"], [class*="table-row"], [class*="TableRow"], [class*="row"]')
    );

    const chunks = [];
    if (candidateEls.length > 0) {
      for (const el of candidateEls) {
        const txt = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
        if (txt && /\d{2}\/\d{2}\/\d{4}\s+\d{2}:\d{2}:\d{2}/.test(txt) && /\b(Buy|Sell)\b/i.test(txt)) {
          chunks.push(txt);
        }
      }
    }

    // Strategy 2 fallback: whole body text scan if custom virtualized layout
    if (chunks.length === 0 && document.body) {
      chunks.push((document.body.innerText || '').replace(/\s+/g, ' '));
    }

    for (const text of chunks) {
      const cleaned = text.replace(/\bDetails\b/gi, ' ');
      let match;
      rowPattern.lastIndex = 0;
      while ((match = rowPattern.exec(cleaned)) !== null) {
        const order = match[1].toUpperCase() === 'SELL' ? 'SELL' : 'BUY';
        const symbolRaw = match[2].toUpperCase();
        const pair = normalizePair(symbolRaw);
        const lotSize = parseFloat(match[3]) || 0.01;
        const entryPrice = parseNumber(match[4]);
        const exitPrice = parseNumber(match[5]);
        const pnl = parseNumber(match[6]);
        const netPnl = parseNumber(match[7]);
        const chargesSwap = match[8] || '0.00/0.00';
        const openTimeRaw = match[9].trim();
        const closeTimeRaw = match[10].trim();

        const ticketId = buildTicketId(symbolRaw, order, lotSize, entryPrice, openTimeRaw, closeTimeRaw, netPnl);
        if (seenTickets.has(ticketId)) continue;
        seenTickets.add(ticketId);

        const parsedClose = parseTimestamp(closeTimeRaw, brokerOffset);
        const session = detectSessionFromUtcHour(parsedClose.utcHour);

        const isWin = netPnl > 0.001;
        const isLoss = netPnl < -0.001;
        const pips = calculatePips(pair, order, entryPrice, exitPrice);

        trades.push({
          brokerTicketId: ticketId,
          brokerSource: 'Vantage Web-Trade',
          symbolRaw,
          pair,
          order,
          lotSize,
          entryPrice,
          exitPrice,
          pnl,
          netPnl,
          pips,
          chargesSwap,
          openTimeRaw,
          closeTimeRaw,
          date: parsedClose.date,
          time: parsedClose.time,
          session,
          tradeSuccessRate: isWin ? 'TARGET' : isLoss ? 'Stop Loss' : 'Breakeven',
          exitType: isWin ? 'TARGET' : isLoss ? 'STOP_LOSS' : 'BREAKEVEN',
          notes: '',
        });
      }
    }

    return trades;
  }

  /** Parse monetary amount like "$1,234.56 USD", "USD 0.00", or "0.00" */
  function extractMoneyValue(text) {
    if (!text) return null;
    const normalized = String(text)
      .replace(/\u00a0/g, ' ')
      .replace(/\(\s*(USD|INR|EUR|GBP|AUD|CAD|SGD)\s*\)/gi, ' $1 ')
      .trim();
    const m = normalized.match(
      /(USD|INR|EUR|GBP|AUD|CAD|SGD)?\s*([$₹€£])?\s*([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)\s*(USD|INR|EUR|GBP|AUD|CAD|SGD)?/i
    );
    if (!m || !m[3]) return null;
    const val = parseFloat(m[3].replace(/,/g, ''));
    if (isNaN(val) || !isFinite(val)) return null;
    const rawCurr = (m[1] || m[4] || '').toUpperCase();
    let currency = null;
    if (m[2] === '$' || rawCurr === 'USD') currency = 'USD';
    else if (m[2] === '₹' || rawCurr === 'INR') currency = 'INR';
    return { val, currency };
  }

  // One Vantage summary already includes every page in the selected range.
  // Visible rows can be virtualized, nested or repeated. Never sum them.
  function scrapeFundingHistory() {
    const text = (document.body?.innerText || '').replace(/\s+/g, ' ').replace(/−/g, '-');
    if (!/Funding\s*History/i.test(text)) return null;
    const summaries = [...text.matchAll(/Deposits?\s*[:：]\s*([+$₹\s]*)(\d{1,3}(?:,\d{3})+|\d+)\.(\d{2})\s*Withdraw(?:als?)?\s*[:：]\s*([-$₹\s]*)(\d{1,3}(?:,\d{3})+|\d+)\.(\d{2})(?![\d.,])/gi)];
    if (summaries.length !== 1) return null;
    const [summary] = summaries;
    const controls = text.slice(0, summary.index).split(/Funding\s*History/i).pop();
    const inputs = Array.from(document.querySelectorAll('input')).filter(input => input.getClientRects().length);
    if (!/All\s*Types/i.test(controls) && !inputs.some(input => /^All Types$/i.test(input.value))) return null;

    // Some terminals render the range as input values instead of visible text.
    const values = inputs
      .filter(input => /^\d{2}\/\d{2}\/\d{4}/.test(input.value))
      .map(input => input.value);
    const datePattern = /\d{2}\/\d{2}\/\d{4}/g;
    const dates = controls.match(datePattern) ?? values.join(' ').match(datePattern);
    if (dates?.length !== 2) return null;
    const [from, to] = dates.map(value => value.split('/').reverse().join('-'));
    if (from > to || [from, to].some(d => !Number.isFinite(Date.parse(d)) || new Date(d).toISOString().slice(0, 10) !== d)) return null;

    const cents = (whole, fraction) => Number(whole.replaceAll(',', '') + fraction);
    const depositCents = cents(summary[2], summary[3]);
    const withdrawalCents = cents(summary[5], summary[6]);
    if (![depositCents, withdrawalCents].every(Number.isSafeInteger)) return null;
    const symbols = summary[1] + summary[4];
    if (symbols.includes('₹') && symbols.includes('$')) return null;
    const table = text.slice(summary.index + summary[0].length).split(/\bAssets\b/i)[0];
    const codes = new Set(table.match(/\b(?:USD|INR|EUR|GBP|AUD|CAD|SGD)\b/g) ?? []);
    if (symbols.includes('₹')) codes.add('INR');
    if (symbols.includes('$')) codes.add('USD');
    if (codes.size > 1) return null;
    // Only visible entries are available in a virtualized table. Store these
    // as a dated preview, never as a second source of account totals.
    const entries = [];
    const row = /(\d{2}\/\d{2}\/\d{4})\s+(\d{2}:\d{2}:\d{2})\s*([A-Z]{3})\s*([+-]?)\s*(\d[\d,]*\.\d{2})\s*(Deposit|Withdraw(?:al)?)/gi;
    for (const match of table.matchAll(row)) {
      const [, date, time, code, sign, amount, label] = match;
      const day = date.split('/').reverse().join('-');
      const deposit = /^deposit$/i.test(label);
      const cents = Number(amount.replace(/[,.]/g, ''));
      if (day < from || day > to || !Number.isSafeInteger(cents) ||
          (deposit ? sign === '-' : sign === '+')) return null;
      codes.add(code.toUpperCase());
      if (codes.size > 1) return null;
      entries.push({ time: day + ' ' + time, cents: deposit ? cents : -cents });
      if (entries.length === 200) break;
    }
    return { from, to, depositCents, withdrawalCents, currency: [...codes][0] ?? null, entries };
  }

  function balanceKey(account) {
    return JSON.stringify([account.currentBalance, account.currency, account.funding]);
  }

  /** Query elements including open Shadow DOM roots */
  function queryAllDeep(selector, root = document, acc = []) {
    if (!root) return acc;
    try {
      const nodes = root.querySelectorAll(selector);
      for (let i = 0; i < nodes.length; i++) acc.push(nodes[i]);
      const all = root.querySelectorAll('*');
      for (let i = 0; i < all.length; i++) {
        if (all[i].shadowRoot) {
          queryAllDeep(selector, all[i].shadowRoot, acc);
        }
      }
    } catch (error) { console.warn('[TradeFlow] Could not inspect a shadow root', error); }
    return acc;
  }

  /** Scrape live Current Balance, Equity, Currency, Position History Net PnL & Funding Net */
  function scrapeVantageAccountBalance() {
    let currentBalance = null;
    let equity = null;
    let currency = null;

    // Strategy 1: Scan all compact label nodes across DOM + Shadow DOM (header, top bar, or bottom account bar)
    const candidates = queryAllDeep('span, div, p, td, th, dt, dd, label, strong, b, button, a, h1, h2, h3, h4, h5');

    const inspectLabel = (el, labelRegex) => {
      const txt = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
      if (!txt || txt.length > 80) return null;
      if (/\b(?:Balance\s+Sheet|Trial\s+Balance)\b/i.test(txt)) return null;
      if (!labelRegex.test(txt)) return null;

      // Inline "Balance: $0.00" or "Balance (USD) 0.00"
      const afterLabel = txt.replace(labelRegex, '').trim();
      if (afterLabel && /\d/.test(afterLabel)) {
        const inlineMoney = extractMoneyValue(afterLabel);
        if (inlineMoney && inlineMoney.val >= 0) return inlineMoney;
      }

      // Check siblings, up to 2 ancestor levels' siblings, and compact container
      const neighbors = [
        el.nextElementSibling,
        el.previousElementSibling,
        el.parentElement?.nextElementSibling,
        el.parentElement?.previousElementSibling,
        el.parentElement?.parentElement?.nextElementSibling,
        el.parentElement?.parentElement?.previousElementSibling,
        el.parentElement,
        el.parentElement?.parentElement,
      ];
      for (const n of neighbors) {
        if (!n) continue;
        const nTxt = (n.innerText || n.textContent || '').replace(/\s+/g, ' ').trim();
        if (!nTxt || nTxt.length > 85 || !/\d/.test(nTxt) || /\b(?:deposit|withdraw)/i.test(nTxt)) continue;
        if (
          (n === el.parentElement || n === el.parentElement?.parentElement) &&
          /\b(equity|margin|leverage|credit|account\s*#)\b/i.test(nTxt)
        ) {
          continue;
        }
        const cleaned = nTxt.replace(labelRegex, '').trim();
        if (!cleaned || !/\d/.test(cleaned)) continue;
        const m = extractMoneyValue(cleaned);
        if (m && m.val >= 0) return m;
      }
      return null;
    };

    const balanceLabelRx =
      /^(?:(?:Account|Available|Wallet|Cash|Total|Net|Free)\s+)?(?:Balance|Funds|Value|Liquidation)(?:\s*\((?:[A-Z]{3}|[$₹€£])\))?\s*:?/i;
    const equityLabelRx =
      /^(?:(?:Account|Net|Total)\s+)?Equity(?:\s*\((?:[A-Z]{3}|[$₹€£])\))?\s*:?/i;

    for (const el of candidates) {
      if (currentBalance == null) {
        const res = inspectLabel(el, balanceLabelRx);
        if (res) {
          currentBalance = res.val;
          if (!currency && res.currency) currency = res.currency;
        }
      }
      if (equity == null) {
        const res = inspectLabel(el, equityLabelRx);
        if (res) {
          equity = res.val;
          if (!currency && res.currency) currency = res.currency;
        }
      }
      if (currentBalance != null && equity != null) break;
    }

    // Strategy 2: Full body + Shadow DOM text regex fallback
    let fullText = document.body?.innerText || '';
    for (const el of queryAllDeep('*')) {
      if (el.shadowRoot && el.shadowRoot.textContent) {
        fullText += '\n' + el.shadowRoot.textContent;
      }
    }

    if (currentBalance == null) {
      const balMatch = fullText.match(
        /(?:^|\s)(?:(?:Account|Available|Wallet|Cash|Total|Net|Free)\s+)?(?:Balance|Funds|Assets|Value)(?:\s*\((?:[A-Z]{3}|[$₹€£])\))?\s*[:\s]+((?:USD|INR|EUR|GBP|AUD|CAD|SGD)?\s*[$₹€£]?\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?(?:\s*(?:USD|INR|EUR|GBP|AUD|CAD|SGD))?)/i
      );
      if (balMatch) {
        const m = extractMoneyValue(balMatch[1]);
        if (m && m.val >= 0) {
          currentBalance = m.val;
          if (!currency && m.currency) currency = m.currency;
        }
      }
    }

    if (equity == null) {
      const eqMatch = fullText.match(
        /(?:^|\s)(?:(?:Account|Net|Total)\s+)?Equity(?:\s*\((?:[A-Z]{3}|[$₹€£])\))?\s*[:\s]+((?:USD|INR|EUR|GBP|AUD|CAD|SGD)?\s*[$₹€£]?\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?(?:\s*(?:USD|INR|EUR|GBP|AUD|CAD|SGD))?)/i
      );
      if (eqMatch) {
        const m = extractMoneyValue(eqMatch[1]);
        if (m && m.val >= 0) {
          equity = m.val;
          if (!currency && m.currency) currency = m.currency;
        }
      }
    }

    const funding = scrapeFundingHistory();
    // Strategy 3: Top-bar account pill fallback (e.g. "Live | USD 0.00" or "$0.00" inside top 110px bar)
    const fundingVisible = funding || /\bWithdraw(?:als?)?\s*:/i.test(fullText);
    for (const el of fundingVisible ? [] : candidates) {
      try {
        if (el.children && el.children.length > 3) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0 || rect.top > 110) continue;
        const txt = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
        if (!txt || txt.length > 55) continue;
        if (/\b(?:XAUUSD|XAGUSD|EURUSD|GBPUSD|AUDUSD|NZDUSD|USDCAD|USDJPY|USDCHF|BTCUSD|ETHUSD|SOLUSD|US30|NAS100|SPX500)\b/i.test(txt)) {
          continue;
        }
        if (
          /[$₹€£]\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?|\b(?:USD|INR)\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?|(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?\s*(?:USD|INR)\b/i.test(
            txt
          )
        ) {
          if (currentBalance == null) {
            const m = extractMoneyValue(txt);
            if (m && m.val >= 0) {
              currentBalance = m.val;
              if (!currency && m.currency) currency = m.currency;
              break;
            }
          }
        }
      } catch (error) { console.warn('[TradeFlow] Balance extraction skipped a node', error); }
    }

    // Position History summary bar: "Closed PnL: -87.74  Net PnL: -87.74"
    let visibleNetPnl = null;
    const netPnlMatch = fullText.match(/Net\s*PnL\s*:\s*([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2})/i);
    if (netPnlMatch) {
      const parsed = parseFloat(netPnlMatch[1].replace(/,/g, ''));
      if (!isNaN(parsed) && isFinite(parsed)) visibleNetPnl = parsed;
    }



    // Helpful header/footer diagnostic only when balance still wasn't found
    let debugTopText = null;
    if (currentBalance == null) {
      const seen = new Set();
      const snippets = [];
      const vh = window.innerHeight || 900;
      for (const el of candidates) {
        try {
          if (el.children && el.children.length > 0) continue;
          const rect = el.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) continue;
          const t = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
          if (!t || t.length > 45 || seen.has(t)) continue;
          const isHeaderOrFooter = rect.top <= 140 || rect.bottom >= vh - 90;
          const isMoneyOrLabel = /(\$|₹|USD|INR|balance|equity|available|funds|assets)/i.test(t);
          if (!isHeaderOrFooter && !isMoneyOrLabel) continue;
          seen.add(t);
          snippets.push(t);
          if (snippets.length >= 20) break;
        } catch (error) { console.warn('[TradeFlow] Could not read account text', error); }
      }
      if (snippets.length > 0) debugTopText = snippets.join(' | ');
    }

    return {
      currentBalance,
      equity,
      currency,
      visibleNetPnl,
      funding,
      fundingNet: funding ? (funding.depositCents - funding.withdrawalCents) / 100 : null,
      debugTopText,
      scrapedAt: new Date().toISOString(),
    };
  }

  /** Subtle toast shown only when NEW trades are synced */
  function showSyncToast(insertedCount, screenshotAttached = false) {
    if (!insertedCount || insertedCount <= 0) return;
    const id = 'tradeflow-sync-toast';
    const prev = document.getElementById(id);
    if (prev) prev.remove();

    const toast = document.createElement('div');
    toast.id = id;
    const snapText = screenshotAttached ? ' + 📸 Chart' : '';
    toast.textContent = `⚡ TradeFlow: Synced ${insertedCount} new Vantage trade${insertedCount > 1 ? 's' : ''}${snapText}!`;
    Object.assign(toast.style, {
      position: 'fixed',
      bottom: '20px',
      right: '20px',
      zIndex: '999999',
      background: '#0F172A',
      color: '#34D399',
      border: '1px solid #10B981',
      borderRadius: '12px',
      padding: '10px 16px',
      fontSize: '12px',
      fontWeight: '700',
      fontFamily: 'system-ui, -apple-system, sans-serif',
      boxShadow: '0 10px 25px rgba(0,0,0,0.35)',
      transition: 'opacity 0.3s ease',
    });
    document.body.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      setTimeout(() => toast.remove(), 350);
    }, 3800);
  }

  async function syncBalanceOnly(force = false, account = scrapeVantageAccountBalance()) {
    if (account.currentBalance == null && account.fundingNet == null) {
      return { ok: false, note: 'Live Vantage Balance not visible on page yet.', account };
    }
    const balKey = balanceKey(account);
    if (!force && balKey === lastBalanceKey) {
      return { ok: true, skipped: true, account };
    }
    const res = await chrome.runtime.sendMessage({
      type: 'SYNC_ACCOUNT_BALANCE',
      account,
    });
    if (!res?.ok) throw new Error(res?.error || 'Account sync failed');
    lastBalanceKey = balKey;
    return { ...res, account };
  }

  async function runSync(force = false, captureScreenshot = false, syncBalances = true) {
    if (isSyncInFlight) return { ok: false, error: 'Sync already in progress' };

    const trades = scrapeVantagePositionHistory();
    const account = scrapeVantageAccountBalance();
    if (trades.length === 0) {
      if (account.currentBalance != null || account.fundingNet != null) {
        if (syncBalances) await syncBalanceOnly(force, account);
      }
      return { ok: true, insertedCount: 0, skippedCount: 0, totalSeen: 0, account, note: 'No Position History rows visible yet.' };
    }

    const fingerprint = trades.map((t) => t.brokerTicketId).join('|');
    if (!force && fingerprint === lastSentFingerprint) {
      if (syncBalances) await syncBalanceOnly(false, account);
      return { ok: true, insertedCount: 0, skippedCount: trades.length, totalSeen: trades.length, account };
    }

    isSyncInFlight = true;
    try {
      const response = await chrome.runtime.sendMessage({
        type: 'SYNC_TRADES',
        trades,
        account,
        captureScreenshot,
      });
      if (response?.ok) {
        lastSentFingerprint = fingerprint;
        if (response.accountSync) lastBalanceKey = balanceKey(account);
        if (response.insertedCount > 0) {
          showSyncToast(response.insertedCount, Boolean(response.screenshotAttached));
        }
      }
      return { ...response, account };
    } finally {
      isSyncInFlight = false;
    }
  }

  async function autoSync() {
    const { autoSync: syncTrades, autoBalanceSync, session } = await chrome.storage.local.get([
      'autoSync', 'autoBalanceSync', 'session',
    ]);
    if (!session?.access_token) return;
    if (session.user.id !== lastUser) {
      lastUser = session.user.id;
      lastBalanceKey = '';
      lastSentFingerprint = '';
    }
    if (syncTrades !== false) await runSync(false, false, autoBalanceSync !== false);
    else if (autoBalanceSync !== false) await syncBalanceOnly();
  }

  function scheduleAutoSync() {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      autoSync().catch(error => console.warn('[TradeFlow] Funding or trade sync failed', error));
    }, 2200);
  }

  const observer = new MutationObserver(scheduleAutoSync);
  if (document.body) {
    observer.observe(document.body, { childList: true, characterData: true, subtree: true });
    scheduleAutoSync();
  }
  const pollTimer = setInterval(() => {
    autoSync().catch(error => console.warn('[TradeFlow] Scheduled sync failed', error));
  }, 15000);


  // Listen to manual triggers from Popup (multi-frame safe for iframe-hosted terminals)
  const isChildFrame = window.top !== window.self;

  const onRuntimeMessage = (msg, _sender, sendResponse) => {
    if (msg.type === 'SCRAPE_AND_SYNC_NOW') {
      const hasContent =
        scrapeVantagePositionHistory().length > 0 ||
        (() => {
          const a = scrapeVantageAccountBalance();
          return a.currentBalance != null || a.fundingNet != null;
        })();

      if (isChildFrame && !hasContent) return false;

      const exec = () =>
        runSync(true, Boolean(msg.captureScreenshot))
          .then((res) => sendResponse(res))
          .catch((err) => sendResponse({ ok: false, error: err.message }));

      if (!isChildFrame && !hasContent && document.querySelector('iframe')) {
        setTimeout(exec, 90);
      } else {
        exec();
      }
      return true;
    }

    if (msg.type === 'SYNC_BALANCE_NOW') {
      const a = scrapeVantageAccountBalance();
      const hasBal = a.currentBalance != null || a.fundingNet != null;
      if (isChildFrame && !hasBal) return false;

      const exec = () =>
        syncBalanceOnly(true)
          .then((res) => sendResponse(res))
          .catch((err) => sendResponse({ ok: false, error: err.message }));

      if (!isChildFrame && !hasBal && document.querySelector('iframe')) {
        setTimeout(exec, 90);
      } else {
        exec();
      }
      return true;
    }

    if (msg.type === 'PREVIEW_VANTAGE_TRADES') {
      const trades = scrapeVantagePositionHistory();
      const account = scrapeVantageAccountBalance();
      const hasContent = trades.length > 0 || account.currentBalance != null || account.fundingNet != null;

      if (isChildFrame && !hasContent) return false;

      if (!isChildFrame && !hasContent && document.querySelector('iframe')) {
        setTimeout(() => {
          sendResponse({ ok: true, count: trades.length, trades: trades.slice(0, 5), account });
        }, 90);
      } else {
        sendResponse({ ok: true, count: trades.length, trades: trades.slice(0, 5), account });
      }
      return true;
    }
  };

  chrome.runtime.onMessage.addListener(onRuntimeMessage);

  window.__tradeflowFunding = scrapeFundingHistory;
  window.__tradeflowScrapeVantage = () => ({
    trades: scrapeVantagePositionHistory(),
    account: scrapeVantageAccountBalance(),
    frameHref: window.location?.href || '',
  });

  window.__tradeflowVantageCleanup = () => {
    clearTimeout(syncTimer);
    clearInterval(pollTimer);
    observer.disconnect();
    try {
      chrome.runtime.onMessage.removeListener(onRuntimeMessage);
    } catch (error) { console.warn('[TradeFlow] Cannot remove sync listener', error); }
    try {
      delete window.__tradeflowScrapeVantage;
    } catch (error) { console.warn('[TradeFlow] Cannot remove scrape handler', error); }
  };
})();
