import { brokerIndex } from '../src/utils/brokerIndex.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chartOpening, buildTradingCurve, calculatePerformance, calculateXauusdPositionSize, generateEquityCurve } from '../src/utils/TradingEngine.ts';
import { generateIntelligenceReport, calculateCoreMetrics, generateEquityCurve as analyticsCurve } from '../src/services/analyticsService.ts';
import { averageHoldingTime, parseVantageHistoryText, parseVantageTimestamp } from '../src/utils/vantageParser.ts';
import { OFFICIAL_VANTAGE_CSV } from '../src/utils/vantageStatementData.ts';

const settings = { initialCapital: 1000 };
const trade = (pnl, time, rMultiple = 0) => ({ pnl, time, date: '2026-01-01', rMultiple });

test('dashboard and analytics agree for small gains, losses and flat closes', () => {
  const trades = [trade(0.25, '09:00', 2), trade(-0.1, '10:00', 1), trade(0, '11:00')];
  for (const m of [calculatePerformance(trades, settings), calculateCoreMetrics(trades)]) {
    assert.equal(m.winningTrades, 1);
    assert.equal(m.losingTrades, 1);
    assert.equal(m.breakEvenTrades, 1);
    assert.ok(Math.abs(m.winRate - 100/3) < 0.01);
    assert.ok(Math.abs(m.netPnl - 0.15) < 1e-9);
    assert.equal(m.profitFactor, 2.5);
    assert.deepEqual(m.currentStreak, {type: 'NONE', count: 0});
    assert.ok(Math.abs((m.expectancyUsd ?? m.expectancy) - 0.05) < 1e-9);
  }
});
test('profit factor distinguishes no trades, no losses and large finite ratios', () => {
  for (const metric of [t => calculatePerformance(t, settings), t => calculateCoreMetrics(t)]) {
    assert.equal(metric([]).profitFactor, 0);
    assert.equal(metric([trade(4,'13:00')]).profitFactor, Infinity);
    assert.equal(metric([trade(200,'13:00'),trade(-1,'14:00')]).profitFactor, 200);
  }
});
test('equity and drawdown follow close time without changing input order', () => {
  const trades = [trade(-110, '14:00', 1), trade(100, '09:00', 2)];
  for (const points of [generateEquityCurve(trades, settings), analyticsCurve(trades)]) {
    assert.equal(points.at(-1).equity, 990);
    assert.equal(points.at(-1).drawdownPercent, 10);
    assert.equal(points.at(-1).drawdownUsd, 110);
  }
  assert.equal(generateEquityCurve(trades, settings).at(-1).cumulativeR, 1);
  assert.equal(trades[0].pnl, -110);
});
test('lot sizing rejects invalid inputs and never forces the minimum', () => {
  for (const args of [[100,1,2000,1990],[1000,1,100,100],[1000,1,100,0],[NaN,1,100,90],[100,-5,10,9]]) {
    assert.equal(calculateXauusdPositionSize(...args).lotSize, 0);
  }
  assert.equal(calculateXauusdPositionSize(10000,1,2000,1997).lotSize, 0.33);
});
test('broker timestamps reject impossible dates and handle UTC day rollover', () => {
  assert.equal(parseVantageTimestamp('31/02/2026 10:00'), null);
  assert.equal(parseVantageTimestamp('invalid'), null);
  assert.deepEqual(parseVantageTimestamp('01/01/2026 01:30', false), {date:'2026-01-01',time:'01:30',utcHour:23,utcMs:Date.UTC(2025,11,31,23,30)});
});
test('existing statement imports once per ticket and reconciles with its P/L column', () => {
  const lines = OFFICIAL_VANTAGE_CSV.trim().split(/\r?\n/).slice(1);
  const parsed = parseVantageHistoryText(OFFICIAL_VANTAGE_CSV + '\n' + lines[0], false);
  assert.equal(parsed.length, lines.length);
  const cents = n => Math.round(Number(n)*100);
  assert.equal(parsed.reduce((s,t)=>s+cents(t.netPnl),0), lines.reduce((s,l)=>s+cents(l.split(',')[13]),0));
});

test('holding time ignores incomplete records and crosses midnight', () => {
  assert.equal(averageHoldingTime([{}]), '—');
  assert.equal(averageHoldingTime([{}, {openTimeRaw:'31/12/2025 23:59',closeTimeRaw:'2026-01-01 01:01'}]), '1h 2m');
});

test('official order numbers distinguish identical fills while retaining sync fallback', () => {
  const [fill] = parseVantageHistoryText(OFFICIAL_VANTAGE_CSV, false);
  const index = brokerIndex([fill]);
  assert.equal(index.has(fill), true);
  assert.equal(index.has({...fill, brokerTicketId: 'vnt_999999999999'}), false);
  assert.equal(index.has({...fill, brokerTicketId: undefined}), true);
});

test('account charts reconcile with the broker, independently of manual strategy capital', () => {
  const account = { initialCapital: 663.97, currentBalance: 148.30, brokerBalanceAt: '2026-12-22T12:00Z' };
  const trades = [trade(-105.75, '14:00'), trade(14.08, '09:00')];
  const report = generateIntelligenceReport(trades, account);
  for (const curve of [generateEquityCurve(trades, account), report.equityCurve]) {
    assert.deepEqual(curve.map(p => p.equity), [239.97, 254.05, 148.30]);
    assert.equal(curve.at(-1).drawdownUsd, 105.75);
    assert.equal(curve.at(-1).drawdownPercent, report.core.maxDrawdownPercent);
    assert.equal(curve.at(-1).returnPercent, -38.2);
  }
  assert.equal(report.core.netPnl, -91.67);
  assert.equal(generateIntelligenceReport(trades, account, 'STRATEGY').equityCurve.at(-1).equity, 678.05);
  assert.equal(account.initialCapital, 663.97);
});

test('filtered charts carry earlier closes and exclude later ones from the endpoint', () => {
  const trades = [trade(20,'09:00'), { ...trade(-5,'09:00'), date: '2026-01-02' },
    { ...trade(3,'09:00'), date: '2026-01-03' }];
  for (const account of [{ initialCapital: 100 }, { initialCapital: 999, currentBalance: 118 }]) {
    const opening = chartOpening(trades, account, '2026-01-02');
    assert.equal(opening, 120);
    const points = buildTradingCurve([trades[1]], opening);
    assert.equal(points.at(-1).equity, 115);
    assert.equal(points.at(-1).drawdownPercent, 4.17);
    assert.equal(generateIntelligenceReport([trades[1]], account, 'ACTUAL', opening).equityCurve.at(-1).equity, 115);
  }
});

test('charts handle a zero broker balance, no trades, and untouched defaults', () => {
  const account = { initialCapital: 500, currentBalance: 0, brokerBalanceAt: '2026-12-22T12:00Z' };
  assert.deepEqual(generateEquityCurve([], account).map(p => p.equity), [0]);
  assert.deepEqual(generateEquityCurve([trade(-50, '10:00')], account).map(p => p.equity), [50, 0]);
  assert.equal(generateEquityCurve([trade(-50,'10:00')], { initialCapital: 500, currentBalance: 1000 }).at(-1).equity, 450);
});
