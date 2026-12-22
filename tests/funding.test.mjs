import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { readFunding, netInvested } from '../src/utils/funding.ts';
import { calculatePerformance } from '../src/utils/TradingEngine.ts';

const history = 'Funding History 24/09/2026 - 22/12/2026 All Types Search Reset Deposit: +424.00 Withdraw: -184.03';
const script = name => readFileSync(new URL('../extension/' + name + '.js', import.meta.url), 'utf8');

// Exercise the actual MV3 content script, message handler and worker in isolation.
// No network access, broker credentials, or live writes.
function bridge(text = history) {
  const profile = { initial_capital: 663.97, current_balance: 400, base_currency: 'USD', vantage_funding: null, vantage_balance_at: null };
  const state = { session: { user: { id: 'test-user' }, access_token: 'test' } };
  const writes = [];
  const errors = [];
  let listener;
  let poll;
  const storage = { local: {
    get: async () => state,
    set: async patch => Object.assign(state, patch),
  }};
  const runtime = {
    onStartup: { addListener() {} }, onInstalled: { addListener() {} },
    onMessage: { addListener(fn) { listener = fn; } },
  };
  const worker = {
    console, chrome: { storage, runtime, tabs: { query: (_, cb) => cb([]) } },
    navigator: { locks: { request: (_, fn) => fn() } },
    fetch: async (url, opts) => {
      assert.match(url, /profiles\?id=eq.test-user$/);
      if (opts.method === 'PATCH') {
        const patch = JSON.parse(opts.body);
        writes.push(patch);
        Object.assign(profile, patch);
      }
      return { ok: true, status: 200, json: async () => [structuredClone(profile)] };
    },
  };
  vm.runInNewContext(script('background'), worker);
  const sendMessage = msg => new Promise(resolve => listener(msg, {}, resolve));
  const body = { innerText: text };
  const window = {};
  const content = {
    window, document: { body, querySelectorAll: () => [] },
    chrome: { storage, runtime: { sendMessage, onMessage: { addListener() {} } } },
    console: { warn: (...args) => errors.push(args.join(' ')) },
    MutationObserver: class { observe() {} },
    clearTimeout() {}, setTimeout() {}, setInterval(fn) { poll = fn; },
  };
  vm.runInNewContext(script('vantage-content'), content);
  const preview = () => window.__tradeflowScrapeVantage().account;
  const sync = () => sendMessage({ type: 'SYNC_ACCOUNT_BALANCE', account: preview() });
  return { state, sendMessage, window, body, profile, writes, errors, preview, sync, poll: async () => {
    poll();
    await new Promise(resolve => setImmediate(resolve));
  }};
}

test('Vantage auto-sync stores one range snapshot and ignores repeated rows, polls and retries', async () => {
  const b = bridge(history + ' 24/09/2026 USD 424.00 Deposit '.repeat(3));
  await b.poll();
  await b.poll();
  assert.deepEqual(b.errors, []);
  assert.equal(b.writes.length, 1);
  assert.equal((await b.sync()).ok, true);
  assert.equal(b.writes.length, 1);
  const f = readFunding(b.profile.vantage_funding, 'USD');
  assert.equal(f.from, '2026-09-24');
  assert.equal(f.to, '2026-12-22');
  assert.equal(f.depositCents, 42400);
  assert.equal(f.withdrawalCents, 18403);
  assert.equal(netInvested(f), 239.97);
  assert.equal(b.profile.initial_capital, 663.97);
  assert.equal(b.profile.current_balance, 400);
  assert.equal(readFunding(f, 'INR'), undefined);
});

test('same net but changed gross amounts update both totals and never accumulate', async () => {
  const b = bridge();
  await b.poll();
  b.body.innerText = history.replace('424.00', '1,424.00').replace('184.03', '1,184.03');
  await b.poll();
  assert.equal(b.writes.length, 2);
  assert.equal(b.profile.vantage_funding.depositCents, 142400);
  assert.equal(netInvested(b.profile.vantage_funding), 239.97);
  b.body.innerText = 'Position History Balance: USD 251.37';
  await b.poll();
  assert.equal(b.profile.current_balance, 251.37);
  assert.equal(netInvested(b.profile.vantage_funding), 239.97);
});

test('fully withdrawn and negative net funding are valid', async () => {
  for (const [amount, expected] of [['424.00', 0], ['425.01', -1.01]]) {
    const b = bridge(history.replace('184.03', amount));
    await b.poll();
    assert.equal(netInvested(b.profile.vantage_funding), expected);
  }
});

test('unusable summaries and disabled balance sync preserve prior data', async () => {
  const b = bridge();
  b.state.autoSync = false;
  await b.poll();
  for (const text of [history.replace('All Types', 'Deposit'), history.replace('24/09', '31/09'),
    history.replace('-184.03', '...'), history + ' ' + history, 'Position History']) {
    b.body.innerText = text;
    await b.poll();
  }
  b.state.autoBalanceSync = false;
  b.state.autoSync = true;
  b.body.innerText = history.replace('424.00', '600.00');
  await b.poll();
  assert.equal(b.writes.length, 1);
  assert.equal(netInvested(b.profile.vantage_funding), 239.97);
});

test('trading P&L and returns exclude all funding and balance changes', () => {
  const settings = { initialCapital: 100, currentBalance: 239.97 };
  assert.equal(calculatePerformance([], settings).netPnl, 0);
  assert.equal(calculatePerformance([], settings).roiPercent, 0);
  const trades = [{ date: '2026-12-22', pnl: 5.5 }, { date: '2026-12-21', pnl: -2 }];
  for (const currentBalance of [243.47, 1000, 0]) {
    const result = calculatePerformance(trades, { ...settings, currentBalance });
    assert.equal(result.netPnl, 3.5);
    assert.equal(result.roiPercent.toFixed(2), '3.50');
  }
});


test('missing migration leaves the manual baseline alone and retries after migration', async () => {
  const b = bridge(history + ' Balance: USD 500.00');
  delete b.profile.vantage_funding;
  await b.poll();
  assert.match(b.errors[0], /migration/);
  assert.equal(b.profile.current_balance, 500);
  assert.equal(b.profile.initial_capital, 663.97);
  b.profile.vantage_funding = null;
  await b.poll();
  assert.equal(netInvested(b.profile.vantage_funding), 239.97);
});

test('a new date range replaces the old one and incompatible currencies are rejected', async () => {
  const b = bridge();
  await b.poll();
  b.body.innerText = history.replace('24/09', '01/09').replace('424.00', '500.00');
  await b.poll();
  assert.equal(b.profile.vantage_funding.from, '2026-09-01');
  assert.equal(netInvested(b.profile.vantage_funding), 315.97);
  b.body.innerText = history + ' Time Currency Amount Type Comment INR';
  const result = await b.sync();
  assert.equal(result.ok, false);
  assert.match(result.error, /currencies differ/);
  assert.equal(netInvested(b.profile.vantage_funding), 315.97);
});

test('an explicitly synced broker balance is respected even at the signup default', async () => {
  const b = bridge('Position History Balance: USD 1,000.00');
  await b.poll();
  const settings = { initialCapital: 500, currentBalance: b.profile.current_balance, brokerBalanceAt: b.profile.vantage_balance_at };
  const result = calculatePerformance([{ date: '2026-12-22', pnl: 12 }], settings);
  assert.equal(result.currentBalance, 1000);
  assert.equal(result.netPnl, 12);
});

const terminal = 'Position HistoryFunding History01/09/2026 - 22/12/2026All TypesSearchResetDeposit: +424.00Withdraw: −184.03 ' +
  'Time Currency Amount Type Comment 21/12/2026 17:19:41 USD -30.00 Withdraw Withdraw-IN-CPS ' +
  '14/12/2026 14:04:42 USD +132.00 Deposit Deposit-IN-UPI-India-CPS-APP ' +
  '27/11/2026 11:07:41 USD -121.30 Withdraw Withdraw-IN-CPS Assets Equity 148.30 USD Balance 148.30 USD EUR';

test('popup funding button saves the selected range and partial rows independently of balance', async () => {
  const b = bridge(terminal);
  const elements = {};
  const document = { getElementById(id) {
    return elements[id] ??= {
      classList: { add() {}, remove() {} },
      addEventListener(event, handler) { this[event] = handler; },
    };
  }};
  const chrome = {
    runtime: { sendMessage: b.sendMessage },
    tabs: { query: async () => [{ id: 1, url: 'https://secure.vantagemarkets.com/web-trade/trade/XAUUSD' }] },
    scripting: { executeScript: async ({ func }) => func ? [{ result: func() }] : [] },
  };
  vm.runInNewContext(script('popup'), { document, chrome, window: b.window });
  await new Promise(resolve => setImmediate(resolve));
  await elements.syncFundingBtn.click();
  assert.match(elements.fundingMsg.textContent, /saved to TradeFlow/);
  assert.match(elements.fundingTotals.textContent, /239\.97/);
  assert.deepEqual(Object.keys(b.writes[0]), ['vantage_funding']);
  const f = b.profile.vantage_funding;
  assert.equal(f.from, '2026-09-01');
  assert.deepEqual(f.entries.map(e => e.cents), [-3000, 13200, -12130]);
  assert.equal(f.entries[0].time, '2026-12-21 17:19:41');
  assert.equal(b.profile.current_balance, 400);
  f.entries = f.entries.map(({ cents, time }) => ({ cents, time }));
  await elements.syncFundingBtn.click();
  assert.equal(b.writes.length, 1);
  b.body.innerText = terminal.replace('All Types', 'Withdraw');
  await elements.syncFundingBtn.click();
  assert.match(elements.fundingMsg.textContent, /All Types/);
  assert.equal(b.writes.length, 1);
});

test('local funding reaches only the matching TradeFlow user and clears after migration', async () => {
  const b = bridge(terminal);
  delete b.profile.vantage_funding;
  await b.poll();
  assert.equal(netInvested(b.state['funding:test-user']), 239.97);
  let user = 'other';
  let onChange;
  const data = new Map();
  const localStorage = {
    length: 1, key: () => 'sb-stmmeddkycvhelvxgone-auth-token',
    getItem: key => key.startsWith('sb-') ? JSON.stringify({ access_token: 'test', user: { id: user } }) : data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key),
  };
  const chrome = {
    storage: { local: { get: async () => b.state }, onChanged: { addListener(fn) { onChange = fn; } } },
    runtime: { sendMessage: async () => {}, onMessage: { addListener() {} } },
  };
  vm.runInNewContext(script('tradeflow-bridge'), {
    localStorage, chrome, console, CustomEvent: class {}, window: { dispatchEvent() {} },
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(data.size, 0);
  user = 'test-user';
  const refresh = async () => {
    onChange({ 'funding:test-user': {} }, 'local');
    await new Promise(resolve => setImmediate(resolve));
  };
  await refresh();
  assert.equal(netInvested(JSON.parse(data.get('tradeflow:funding:test-user'))), 239.97);
  b.profile.vantage_funding = null;
  await b.poll();
  await refresh();
  assert.equal(data.size, 0);
  assert.equal(netInvested(b.profile.vantage_funding), 239.97);
});
