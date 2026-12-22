import type { Trade, AppSettings } from '../db/db';

export interface PerformanceMetrics {
  initialCapital: number;
  currentBalance: number;
  netPnl: number;
  roiPercent: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  breakEvenTrades: number;
  winRate: number; // percentage (0-100)
  lossRate: number;
  profitFactor: number;
  expectancy: number; // in R
  expectancyUsd: number; // in $
  averageR: number;
  averageWinR: number;
  averageLossR: number;
  bestTrade: { pnl: number; rMultiple: number; pair: string; date: string } | null;
  worstTrade: { pnl: number; rMultiple: number; pair: string; date: string } | null;
  maxDrawdownUsd: number;
  maxDrawdownPercent: number;
  currentStreak: { type: 'WIN' | 'LOSS' | 'NONE'; count: number };
  maxWinStreak: number;
  maxLossStreak: number;
}

export interface DisciplineMetrics {
  disciplineScore: number; // 0-100%
  cleanTradesCount: number;
  violationTradesCount: number;
  cleanNetR: number;
  cleanNetPnl: number;
  cleanWinRate: number;
  violationNetR: number;
  violationNetPnl: number;
  violationWinRate: number;
  costOfIndisciplineUsd: number; // Financial cost of rule breaks
  costOfIndisciplineR: number;
  violationBreakdown: Record<string, { count: number; netPnl: number; netR: number }>;
}

export interface EquityCurvePoint {
  index: number;
  tradeNumber?: number;
  pair?: string;
  order?: string;
  date: string;
  time?: string;
  equity: number;
  pnl: number;
  rMultiple: number;
  cumulativeR: number;
  returnPercent: number;
  peakEquity: number;
  drawdownUsd: number;
  drawdownPercent: number;
  isViolation: boolean;
}

export interface DayStatus {
  date: string;
  totalTrades: number;
  dailyPnl: number;
  dailyR: number;
  cleanTrades: number;
  violationTrades: number;
  emotionalTradesCount: number;
  dailyLimitHit: boolean;
  remainingR: number;
  status: 'ACTIVE' | 'WARNING' | 'LOCKED' | 'NO_TRADE' | 'CLOSED';
}

const BROKER_BALANCE_SYNCED_KEY = 'tradeflow_broker_balance_synced';

/**
 * Returns true only when settings.currentBalance holds a genuine broker-synced
 * (or user-updated) balance rather than the untouched database signup default (1000 / 10000).
 */
export function hasVerifiedBrokerBalance(
  settings: AppSettings,
  totalTrades: number,
  initialCapital: number
): boolean {
  const bal = settings?.currentBalance;
  if (bal == null || !isFinite(bal) || bal < 0) return false;

  if (settings.brokerBalanceAt) return true;
  const isUntouchedSignupDefault =
    Math.abs(bal - 1000) < 0.01 || Math.abs(bal - 10000) < 0.01;
  let explicitBrokerSync = false;
  try {
    explicitBrokerSync =
      typeof window !== 'undefined' &&
      window.localStorage.getItem(BROKER_BALANCE_SYNCED_KEY) === '1';
  } catch (error) { console.warn('[TradeFlow] Could not read broker balance flag', error); }

  if (isUntouchedSignupDefault && !explicitBrokerSync) {
    return false;
  }

  return totalTrades === 0 || Math.abs(bal - initialCapital) > 0.009 || explicitBrokerSync;
}

export function calculatePerformance(trades: Trade[], settings: AppSettings): PerformanceMetrics {
  const initialCapital = settings.initialCapital > 0 ? settings.initialCapital : 1000;
  const sorted = [...trades].sort((a, b) => new Date(`${a.date}T${a.time || '00:00'}`).getTime() - new Date(`${b.date}T${b.time || '00:00'}`).getTime());

  let runningBalance = initialCapital;
  let tradingPnl = 0;
  let winningTrades = 0;
  let losingTrades = 0;
  let breakEvenTrades = 0;
  let totalGrossProfit = 0;
  let totalGrossLoss = 0;
  let totalR = 0;
  let totalWinR = 0;
  let totalLossR = 0;

  let bestTrade: PerformanceMetrics['bestTrade'] = null;
  let worstTrade: PerformanceMetrics['worstTrade'] = null;

  let peakEquity = initialCapital;
  let maxDrawdownUsd = 0;
  let maxDrawdownPercent = 0;

  let currentStreakType: 'WIN' | 'LOSS' | 'NONE' = 'NONE';
  let currentStreakCount = 0;
  let maxWinStreak = 0;
  let maxLossStreak = 0;
  let runningWinStreak = 0;
  let runningLossStreak = 0;

  for (const t of sorted) {
    const pnl = Number(t.pnl) || 0;
    let r = Number(t.rMultiple) || 0;
    if (pnl < -0.001 && r > 0) {
      r = -r;
    } else if (pnl > 0.001 && r < 0) {
      r = Math.abs(r);
    } else if (Math.abs(pnl) <= 0.001) {
      r = 0;
    }
    tradingPnl += pnl;
    runningBalance = initialCapital + tradingPnl;
    totalR += r;

    // Best & Worst
    if (!bestTrade || pnl > bestTrade.pnl) {
      bestTrade = { pnl, rMultiple: r, pair: t.pair, date: t.date };
    }
    if (!worstTrade || pnl < worstTrade.pnl) {
      worstTrade = { pnl, rMultiple: r, pair: t.pair, date: t.date };
    }

    // Win / Loss / BE
    if (pnl > 0.001) {
      winningTrades++;
      totalGrossProfit += pnl;
      totalWinR += r;

      runningWinStreak++;
      runningLossStreak = 0;
      if (runningWinStreak > maxWinStreak) maxWinStreak = runningWinStreak;
      currentStreakType = 'WIN';
      currentStreakCount = runningWinStreak;
    } else if (pnl < -0.001) {
      losingTrades++;
      totalGrossLoss += Math.abs(pnl);
      totalLossR += Math.abs(r);

      runningLossStreak++;
      runningWinStreak = 0;
      if (runningLossStreak > maxLossStreak) maxLossStreak = runningLossStreak;
      currentStreakType = 'LOSS';
      currentStreakCount = runningLossStreak;
    } else {
      breakEvenTrades++;
      currentStreakType = 'NONE';
      currentStreakCount = 0;
      runningWinStreak = 0;
      runningLossStreak = 0;
    }

    // Drawdown
    if (runningBalance > peakEquity) {
      peakEquity = runningBalance;
    }
    const currentDd = peakEquity - runningBalance;
    const currentDdPct = peakEquity > 0 ? (currentDd / peakEquity) * 100 : 0;
    if (currentDd > maxDrawdownUsd) maxDrawdownUsd = currentDd;
    if (currentDdPct > maxDrawdownPercent) maxDrawdownPercent = currentDdPct;
  }

  const totalTrades = sorted.length;
  const netPnl = Number(tradingPnl.toFixed(2));
  const hasBrokerBalance = hasVerifiedBrokerBalance(settings, totalTrades, initialCapital);
  const currentBalance = hasBrokerBalance ? settings.currentBalance : runningBalance;
  const roiPercent = initialCapital > 0 ? (netPnl / initialCapital) * 100 : 0;
  const winRate = totalTrades > 0 ? (winningTrades / totalTrades) * 100 : 0;
  const lossRate = totalTrades > 0 ? (losingTrades / totalTrades) * 100 : 0;

  const profitFactor = totalGrossLoss > 0 ? totalGrossProfit / totalGrossLoss : totalGrossProfit > 0 ? Infinity : 0;

  const averageR = totalTrades > 0 ? totalR / totalTrades : 0;
  const averageWinR = winningTrades > 0 ? totalWinR / winningTrades : 0;
  const averageLossR = losingTrades > 0 ? totalLossR / losingTrades : 0;

  const winRatio = totalTrades > 0 ? winningTrades / totalTrades : 0;
  const lossRatio = totalTrades > 0 ? losingTrades / totalTrades : 0;
  const expectancy = (winRatio * averageWinR) - (lossRatio * averageLossR);

  const avgWinUsd = winningTrades > 0 ? totalGrossProfit / winningTrades : 0;
  const avgLossUsd = losingTrades > 0 ? totalGrossLoss / losingTrades : 0;
  const expectancyUsd = (winRatio * avgWinUsd) - (lossRatio * avgLossUsd);

  return {
    initialCapital,
    currentBalance,
    netPnl,
    roiPercent,
    totalTrades,
    winningTrades,
    losingTrades,
    breakEvenTrades,
    winRate,
    lossRate,
    profitFactor,
    expectancy,
    expectancyUsd,
    averageR,
    averageWinR,
    averageLossR,
    bestTrade,
    worstTrade,
    maxDrawdownUsd,
    maxDrawdownPercent,
    currentStreak: { type: currentStreakType, count: currentStreakCount },
    maxWinStreak,
    maxLossStreak,
  };
}

export function calculateDiscipline(trades: Trade[]): DisciplineMetrics {
  let cleanTradesCount = 0;
  let violationTradesCount = 0;
  let cleanWins = 0;
  let violationWins = 0;
  let cleanNetR = 0;
  let cleanNetPnl = 0;
  let violationNetR = 0;
  let violationNetPnl = 0;

  const violationBreakdown: Record<string, { count: number; netPnl: number; netR: number }> = {};

  for (const t of trades) {
    const exec = (t.execution || '').toUpperCase();
    const qual = (t.tradeQuality || '').toUpperCase();
    const em = (t.emotion || '').toUpperCase();
    const viol = t.violationReason;

    const pnl = Number(t.pnl) || 0;
    const isBigLossMistake = pnl <= -50.0 || t.tradeSuccessRate === 'MISTAKE';

    const isViolation = 
      exec === 'VIOLATION' || 
      qual === 'VIOLATION' || 
      isBigLossMistake ||
      (Boolean(viol) && viol !== 'None') || 
      em === 'FOMO' || 
      em === 'REVENGE';

    const isClean = !isViolation && (exec === 'CLEAN' || qual === 'CLEAN' || (!exec && !qual));

    let r = Number(t.rMultiple) || 0;
    if (pnl < -0.001 && r > 0) {
      r = -r;
    } else if (pnl > 0.001 && r < 0) {
      r = Math.abs(r);
    } else if (Math.abs(pnl) <= 0.001) {
      r = 0;
    }

    if (isClean) {
      cleanTradesCount++;
      cleanNetR += r;
      cleanNetPnl += pnl;
      if (pnl > 0.001) cleanWins++;
    } else {
      violationTradesCount++;
      violationNetR += r;
      violationNetPnl += pnl;
      if (pnl > 0.001) violationWins++;

      const reason = isBigLossMistake && (!t.violationReason || t.violationReason === 'None')
        ? 'Loss > $50 (Mistake)'
        : t.violationReason && t.violationReason !== 'None'
        ? t.violationReason
        : (t.emotion === 'FOMO' ? 'FOMO' : 'Rule Violation');
      if (!violationBreakdown[reason]) {
        violationBreakdown[reason] = { count: 0, netPnl: 0, netR: 0 };
      }
      violationBreakdown[reason].count++;
      violationBreakdown[reason].netPnl += pnl;
      violationBreakdown[reason].netR += r;
    }
  }

  const total = trades.length;
  // Weighted Discipline Score: 100% minus direct penalty of violations
  const disciplineScore = total === 0 ? 100 : Math.max(0, Math.round((cleanTradesCount / total) * 100));

  const cleanWinRate = cleanTradesCount > 0 ? (cleanWins / cleanTradesCount) * 100 : 0;
  const violationWinRate = violationTradesCount > 0 ? (violationWins / violationTradesCount) * 100 : 0;

  // Cost of Indiscipline = What was lost due to violation trades
  const costOfIndisciplineUsd = violationNetPnl < 0 ? Math.abs(violationNetPnl) : 0;
  const costOfIndisciplineR = violationNetR < 0 ? Math.abs(violationNetR) : 0;

  return {
    disciplineScore,
    cleanTradesCount,
    violationTradesCount,
    cleanNetR,
    cleanNetPnl,
    cleanWinRate,
    violationNetR,
    violationNetPnl,
    violationWinRate,
    costOfIndisciplineUsd,
    costOfIndisciplineR,
    violationBreakdown,
  };
}

// Reverse closed P&L from the broker balance. This is a constant-funding
// reconstruction, not a ledger of when cash entered or left the account.
export function chartOpening(trades: Trade[], settings: AppSettings, since?: string): number {
  const capital = settings.initialCapital > 0 ? settings.initialCapital : 1000;
  const synced = hasVerifiedBrokerBalance(settings, trades.length, capital);
  let opening = synced ? settings.currentBalance : capital;
  for (const trade of trades) {
    const earlier = !!since && trade.date < since;
    const pnl = Number(trade.pnl) || 0;
    if (synced && !earlier) opening -= pnl;
    if (!synced && earlier) opening += pnl;
  }
  return Number(opening.toFixed(2));
}

export function generateEquityCurve(trades: Trade[], settings: AppSettings): EquityCurvePoint[] {
  return buildTradingCurve(trades, chartOpening(trades, settings));
}

export function buildTradingCurve(trades: Trade[], initialCapital: number, flagged = (trade: Trade) => trade.execution === 'VIOLATION'): EquityCurvePoint[] {
  const sorted = [...trades].sort((a, b) => new Date(`${a.date}T${a.time || '00:00'}`).getTime() - new Date(`${b.date}T${b.time || '00:00'}`).getTime());

  const points: EquityCurvePoint[] = [
    {
      index: 0,
      date: sorted.length > 0 ? sorted[0].date : new Date().toISOString().split('T')[0],
      equity: initialCapital,
      pnl: 0,
      rMultiple: 0,
      cumulativeR: 0,
      returnPercent: 0,
      peakEquity: initialCapital,
      drawdownUsd: 0,
      drawdownPercent: 0,
      isViolation: false,
    },
  ];

  let currentEquity = initialCapital;
  let peakEquity = initialCapital;
  let cumulativeR = 0;

  sorted.forEach((t, i) => {
    const pnl = Number(t.pnl) || 0;
    const r = Math.abs(pnl) <= 0.001 ? 0 : Math.sign(pnl) * Math.abs(Number(t.rMultiple) || 0);
    currentEquity += pnl;
    cumulativeR += r;
    if (currentEquity > peakEquity) peakEquity = currentEquity;

    const ddUsd = peakEquity - currentEquity;
    const ddPct = peakEquity > 0 ? (ddUsd / peakEquity) * 100 : 0;
    const returnPct = initialCapital > 0 ? ((currentEquity - initialCapital) / initialCapital) * 100 : 0;

    points.push({
      index: i + 1,
      tradeNumber: t.tradeNumber,
      pair: t.pair,
      order: t.order,
      date: t.date,
      time: t.time,
      equity: Number(currentEquity.toFixed(2)),
      pnl,
      rMultiple: r,
      cumulativeR: Number(cumulativeR.toFixed(2)),
      returnPercent: Number(returnPct.toFixed(2)),
      peakEquity: Number(peakEquity.toFixed(2)),
      drawdownUsd: Number(ddUsd.toFixed(2)),
      drawdownPercent: Number(ddPct.toFixed(2)),
      isViolation: flagged(t),
    });
  });

  return points;
}

export function getDayStatus(dateStr: string, trades: Trade[], settings: AppSettings): DayStatus {
  const dayTrades = trades.filter((t) => t.date === dateStr);
  const dailyLimitR = settings.dailyLossLimitR || 2.0;

  let dailyPnl = 0;
  let dailyR = 0;
  let cleanTrades = 0;
  let violationTrades = 0;
  let emotionalTradesCount = 0;

  for (const t of dayTrades) {
    dailyPnl += t.pnl;
    dailyR += t.rMultiple;
    if (t.execution === 'CLEAN') cleanTrades++;
    else violationTrades++;

    if (t.emotion === 'FOMO' || t.emotion === 'REVENGE' || t.violationReason === 'FOMO' || t.violationReason === 'Revenge') {
      emotionalTradesCount++;
    }
  }

  // Daily limit check: if loss is >= dailyLimitR (e.g., dailyR <= -2.0)
  const isLossLimitHit = dailyR <= -dailyLimitR;
  const remainingR = Math.max(0, dailyLimitR + dailyR); // e.g. 2 + (-1) = 1 remaining

  let status: DayStatus['status'] = 'ACTIVE';
  if (dayTrades.length === 0) {
    status = 'ACTIVE';
  } else if (isLossLimitHit || emotionalTradesCount >= 2) {
    status = 'LOCKED';
  } else if (remainingR <= 0.5 || emotionalTradesCount === 1) {
    status = 'WARNING';
  }

  return {
    date: dateStr,
    totalTrades: dayTrades.length,
    dailyPnl: Number(dailyPnl.toFixed(2)),
    dailyR: Number(dailyR.toFixed(2)),
    cleanTrades,
    violationTrades,
    emotionalTradesCount,
    dailyLimitHit: isLossLimitHit,
    remainingR: Number(remainingR.toFixed(2)),
    status,
  };
}

// XAUUSD Position Size Calculator
export interface RiskCalculationResult {
  riskAmountUsd: number;
  stopLossDistancePips: number;
  lotSize: number;
  estimatedCommission: number;
}

export function calculateXauusdPositionSize(
  balance: number,
  riskPercent: number,
  entryPrice: number,
  slPrice: number,
  contractSize = 100 // standard 100 oz per lot for XAUUSD
): RiskCalculationResult {
  const riskAmountUsd = (balance * riskPercent) / 100;
  const priceDiff = Math.abs(entryPrice - slPrice);
  // In Gold: $1 movement = 10 pips/points (e.g. 2650 to 2649 = $1 = 10 pips = $100 per 1 standard lot)
  const stopLossDistancePips = priceDiff * 10;


  if (![balance, riskPercent, entryPrice, slPrice, contractSize, riskAmountUsd, priceDiff]
    .every(value => Number.isFinite(value) && value > 0) || riskPercent > 100) {
    return { riskAmountUsd: 0, stopLossDistancePips: 0, lotSize: 0, estimatedCommission: 0 };
  }

  // Round down to a tradable increment. Never force the minimum above budget.
  const steps = riskAmountUsd * 100 / (contractSize * priceDiff);
  const lotSize = Number.isFinite(steps) ? Math.floor(steps + 1e-9) / 100 : 0;

  return {
    riskAmountUsd: Number(riskAmountUsd.toFixed(2)),
    stopLossDistancePips: Number(stopLossDistancePips.toFixed(1)),
    lotSize,
    estimatedCommission: Number((lotSize * 7).toFixed(2)), // standard broker ~$7/lot round turn
  };
}

export type TradeOutcomeClassification = 'TARGET' | 'SMALL WIN' | 'BREAKEVEN' | 'SMALL LOSS' | 'STOP LOSS' | 'MISTAKE';

/**
 * Proposed Trade Outcome Classification based on net profit thresholds:
 * - TARGET: Profit >= $5 (Trade closed with net profit of $5 or more)
 * - SMALL WIN: $0.01 – $4.99 (specifically > $0.50 and < $5.00)
 * - BREAKEVEN: -$0.50 to +$0.50 (Trade closed with negligible financial gain or loss)
 * - SMALL LOSS: -$0.51 to -$4.99 (Loss smaller than defined loss threshold)
 * - STOP LOSS: -$5.00 to -$49.99 (Normal defined Stop Loss)
 * - MISTAKE: Loss > $50 (Profit <= -$50.00) (Capital protection breach: considered a Mistake, not an SL!)
 */
export function classifyTradeOutcome(pnl: number): TradeOutcomeClassification {
  if (pnl >= 5.0) return 'TARGET';
  if (pnl > 0.50) return 'SMALL WIN';
  if (pnl >= -0.50) return 'BREAKEVEN';
  if (pnl > -5.0) return 'SMALL LOSS';
  if (pnl > -50.0) return 'STOP LOSS';
  return 'MISTAKE';
}

