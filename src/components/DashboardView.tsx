import { EquityChart } from './EquityChart';
import { chartOpening, buildTradingCurve } from '../utils/TradingEngine';
import { getLocalDateIso } from '../utils/localDate';
import { netInvested } from '../utils/funding';
import { averageHoldingTime } from '../utils/vantageParser';
import React, { useState, useMemo } from 'react';
import { 
  Wallet, 
  TrendingUp, 
  TrendingDown, 
  Percent, 
  BarChart2, 
  Trophy, 
  Lightbulb, 
  Target, 
  ArrowRight,
  Calendar,
  Activity,
  ChevronDown,
  Landmark,
  Pencil,
  X
} from 'lucide-react';
import { defaultSettings, type Trade, type DayRecord, type AppSettings } from '../db/db';
import type { TabType } from './Navbar';
import { calculatePerformance, generateEquityCurve } from '../utils/TradingEngine';
import { settingsApi } from '../lib/api/settingsApi';

interface DashboardViewProps {
  trades?: Trade[];
  days?: DayRecord[];
  settings?: AppSettings;
  onSelectDate?: (dateStr: string) => void;
  onTabChange?: (tab: TabType) => void;
  onOpenQuickTrade?: () => void;
  userId?: string;
  onSettingsUpdated?: () => void;
  selectedDate?: string;
}

export const DashboardView: React.FC<DashboardViewProps> = React.memo(({
  trades = [],
  days = [],
  settings = defaultSettings,
  onSelectDate,
  onTabChange,
  onOpenQuickTrade: _onOpenQuickTrade,
  userId,
  onSettingsUpdated,
  selectedDate,
}) => {
  const [isEditStartedOpen, setIsEditStartedOpen] = useState(false);
  const [startedInput, setStartedInput] = useState<string>('');
  const [isSavingStarted, setIsSavingStarted] = useState(false);

  const [timeframe, setTimeframe] = useState<'7D' | '30D' | '90D' | '6M' | '1Y' | 'ALL'>('ALL');
  const [quickStatsPeriod, setQuickStatsPeriod] = useState<'This Month' | 'All Time'>('This Month');
  const [hoveredDaily, setHoveredDaily] = useState<{ date: string; pnl: number; count: number } | null>(null);
  const [hoveredDrawdown, setHoveredDrawdown] = useState<{ date: string; ddPct: number; ddUsd: number } | null>(null);

  // Active Selected Date / Today's Logic
  const activeDate = selectedDate || new Date().toISOString().split('T')[0];

  const activeDateFormatted = useMemo(() => {
    try {
      const parts = activeDate.split('-');
      if (parts.length === 3) {
        const d = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
        return d.toLocaleDateString('en-US', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
      }
      return activeDate;
    } catch {
      return activeDate;
    }
  }, [activeDate]);

  // Today's Trades (From Vantage or synced records)
  const todayTrades = useMemo(() => {
    return trades.filter((t) => t.date === activeDate);
  }, [trades, activeDate]);

  const todayPnl = useMemo(() => {
    return todayTrades.reduce((sum, t) => sum + (Number(t.pnl) || 0), 0);
  }, [todayTrades]);

  const todayCount = todayTrades.length;
  const { todayWins, todayLosses, todayBE } = useMemo(() => {
    let w = 0;
    let l = 0;
    let be = 0;
    for (let i = 0; i < todayTrades.length; i++) {
      const p = Number(todayTrades[i].pnl) || 0;
      if (p > 0.001) w++;
      else if (p < -0.001) l++;
      else be++;
    }
    return { todayWins: w, todayLosses: l, todayBE: be };
  }, [todayTrades]);

  const currSymbol = settings.currency === 'USD' ? '$' : '₹';
  const initialCapital = settings.initialCapital > 0 ? settings.initialCapital : 1000;
  const funding = settings.funding;
  const formatMoney = useMemo(() => new Intl.NumberFormat('en-US', { style: 'currency', currency: settings.currency }).format, [settings.currency]);
  const editBaseline = () => {
    setStartedInput(String(initialCapital));
    setIsEditStartedOpen(true);
  };
  const perf = useMemo(() => calculatePerformance(trades, settings), [trades, settings]);

  // Hard cap of 5 trades per day max ("Max 5 karo not more than that")
  const dailyTradesLimit = Math.min(5, Math.max(1, Number((settings as any)?.dailyTradesLimit) || 5));
  const riskDollarPerTrade = ((settings?.riskPerTradePercent || 1) / 100) * initialCapital;
  const dailyLossLimit = Math.abs((settings as any)?.dailyLossLimit || ((settings?.dailyLossLimitR || 2) * (riskDollarPerTrade > 0 ? riskDollarPerTrade : 25)));

  const isOverLossLimit = todayPnl < -dailyLossLimit;
  const isOverTradeLimit = todayCount > dailyTradesLimit;
  const isAtTradeLimit = todayCount === dailyTradesLimit;

  let todayStatusText = 'Within Rules';
  let todayStatusBadgeClass = 'bg-[#E8F8EE] dark:bg-[#132A1C] text-[#15803D] dark:text-[#34D399] border-[#B7ECC8] dark:border-[#1E432A]';

  if (isOverLossLimit) {
    todayStatusText = 'Daily Loss Limit Hit';
    todayStatusBadgeClass = 'bg-[#FEECEB] dark:bg-[#321B1B] text-[#DC2626] dark:text-[#F87171] border-[#FBC5C2] dark:border-[#4B1E1E]';
  } else if (isOverTradeLimit) {
    todayStatusText = 'Trade Limit Exceeded';
    todayStatusBadgeClass = 'bg-[#FEECEB] dark:bg-[#321B1B] text-[#DC2626] dark:text-[#F87171] border-[#FBC5C2] dark:border-[#4B1E1E]';
  } else if (isAtTradeLimit) {
    todayStatusText = 'Daily Limit Reached';
    todayStatusBadgeClass = 'bg-[#FAF2E6] dark:bg-[#1C2331] text-[#DB9F35] border-[#E8DCC8] dark:border-[#2E384D]';
  }

  const tradeLimitPct = Math.min(100, Math.round((todayCount / dailyTradesLimit) * 100));

  // Dynamic greeting based on current local time
  const greeting = useMemo(() => {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good Morning, Trader';
    if (hour < 17) return 'Good Afternoon, Trader';
    return 'Good Evening, Trader';
  }, []);

  const navigate = (tab: TabType) => {
    if (onTabChange) onTabChange(tab);
  };

  // Calculate Net R and Max Drawdown R across all trades
  const netR = useMemo(() => {
    return trades.reduce((sum, t) => sum + (t.rMultiple || 0), 0);
  }, [trades]);

  const maxDrawdownR = useMemo(() => {
    const sorted = [...trades].sort((a, b) => new Date(`${a.date}T${a.time || '00:00'}`).getTime() - new Date(`${b.date}T${b.time || '00:00'}`).getTime());
    let peakR = 0;
    let maxDd = 0;
    let cumR = 0;
    for (const t of sorted) {
      cumR += (t.rMultiple || 0);
      if (cumR > peakR) peakR = cumR;
      const dd = peakR - cumR;
      if (dd > maxDd) maxDd = dd;
    }
    return maxDd;
  }, [trades]);

  // Current month & year metadata (memoized so it does not trigger re-render cascades)
  const { currentYear, currentMonthIdx, currentMonthStr, currentMonthName, daysInCurrentMonth, currentDayOfMonth } = useMemo(() => {
    const d = new Date();
    const year = d.getFullYear();
    const monthIdx = d.getMonth();
    const monthStr = `${year}-${String(monthIdx + 1).padStart(2, '0')}`;
    const monthName = d.toLocaleString('en-US', { month: 'long' });
    const daysInMonth = new Date(year, monthIdx + 1, 0).getDate();
    const dayOfMonth = d.getDate();
    return {
      currentYear: year,
      currentMonthIdx: monthIdx,
      currentMonthStr: monthStr,
      currentMonthName: monthName,
      daysInCurrentMonth: daysInMonth,
      currentDayOfMonth: dayOfMonth,
    };
  }, []);

  const today = getLocalDateIso();
  const allPoints = useMemo(() => generateEquityCurve(trades, settings), [trades, settings]);
  const periodPoints = useMemo(() => {
    if (timeframe === 'ALL') return allPoints;
    const start = new Date(today + 'T12:00:00');
    const days = { '7D': 7, '30D': 30, '90D': 90, '6M': 180, '1Y': 365 }[timeframe];
    start.setDate(start.getDate() - days + 1);
    const since = getLocalDateIso(start);
    return buildTradingCurve(trades.filter(t => t.date >= since && t.date <= today),
      chartOpening(trades, settings, since));
  }, [trades, settings, today, timeframe, allPoints]);
  const accountReturn = allPoints[0].equity > 0 ? allPoints.at(-1)!.returnPercent : null;
  const maxDrop = useMemo(() => allPoints.reduce((max, p) => Math.max(max, p.drawdownPercent), 0), [allPoints]);
  const hasPercent = allPoints[0].equity > 0;

  // Quick stats values
  const quickStats = useMemo(() => {
    const period = quickStatsPeriod === 'All Time' ? trades : trades.filter(t => t.date.startsWith(currentMonthStr));
    const metrics = period === trades ? perf : calculatePerformance(period, settings);
    return {
      ...metrics,
      avgTradeTime: averageHoldingTime(period),
      biggestWinPnl: Math.max(0, metrics.bestTrade?.pnl ?? 0),
      biggestLossPnl: Math.min(0, metrics.worstTrade?.pnl ?? 0),
    };
  }, [trades, perf, quickStatsPeriod, settings, currentMonthStr]);

  // Monthly Cycle Progress numbers (Current Month)
  const cycleProgress = useMemo(() => {
    const currentMonthDays = days.filter(d => d.date && d.date.startsWith(currentMonthStr));
    const mTrades = trades.filter(t => t.date && t.date.startsWith(currentMonthStr));

    const dayRMap = new Map<string, number>();
    mTrades.forEach(t => {
      dayRMap.set(t.date, (dayRMap.get(t.date) || 0) + (t.rMultiple || 0));
    });

    let profitableDays = 0;
    let losingDays = 0;
    let beDays = 0;
    let tradedDates = new Set<string>();

    dayRMap.forEach((r, date) => {
      tradedDates.add(date);
      if (r > 0.001) profitableDays++;
      else if (r < -0.001) losingDays++;
      else beDays++;
    });

    // Check explicitly marked no trade days
    let markedNoTradeDays = 0;
    currentMonthDays.forEach(d => {
      if (d.isNoTradeDay) {
        markedNoTradeDays++;
      }
    });

    const activeDays = profitableDays + losingDays + beDays;
    const noTradeDays = Math.max(markedNoTradeDays, Math.max(0, currentDayOfMonth - activeDays));
    const percent = activeDays > 0 ? Math.round((profitableDays / activeDays) * 100) : (trades.length > 0 ? Math.round(perf.winRate) : 0);

    return {
      percent,
      profitableDays,
      losingDays,
      beDays,
      noTradeDays,
      totalDaysPassed: currentDayOfMonth,
      daysInMonth: daysInCurrentMonth,
    };
  }, [trades, days, currentMonthStr, currentDayOfMonth, daysInCurrentMonth, perf.winRate]);

  // Recent 5 trades
  const recentTradesList = useMemo(() => {
    return [...trades]
      .sort((a, b) => new Date(`${b.date}T${b.time || '00:00'}`).getTime() - new Date(`${a.date}T${a.time || '00:00'}`).getTime())
      .slice(0, 5);
  }, [trades]);

  // Institutional Monthly Trading Calendar with Weekly P&L Data
  const calendarWeeksData = useMemo(() => {
    // Sunday is 0, matching standard TradeZella / TraderSync calendars
    const firstDayOfWeek = new Date(currentYear, currentMonthIdx, 1).getDay();
    const offset = firstDayOfWeek; // 0 = Sun, 1 = Mon...

    const daysList: { 
      day?: number; 
      dateStr?: string; 
      r?: number; 
      pnl?: number; 
      hasTrade?: boolean; 
      count?: number;
      isWin?: boolean;
      isLoss?: boolean;
      isBE?: boolean;
    }[] = [];

    for (let i = 0; i < offset; i++) {
      daysList.push({});
    }

    const dayRMap = new Map<number, number>();
    const dayPnlMap = new Map<number, number>();
    const dayCountMap = new Map<number, number>();

    trades.forEach(t => {
      if (t.date && t.date.startsWith(currentMonthStr)) {
        const d = parseInt(t.date.split('-')[2], 10);
        dayRMap.set(d, (dayRMap.get(d) || 0) + (t.rMultiple || 0));
        dayPnlMap.set(d, (dayPnlMap.get(d) || 0) + (t.pnl || 0));
        dayCountMap.set(d, (dayCountMap.get(d) || 0) + 1);
      }
    });

    for (let d = 1; d <= daysInCurrentMonth; d++) {
      const dateStr = `${currentMonthStr}-${String(d).padStart(2, '0')}`;
      const hasTrade = dayPnlMap.has(d);
      const r = dayRMap.get(d) || 0;
      const pnl = dayPnlMap.get(d) || 0;
      const count = dayCountMap.get(d) || 0;
      const isWin = hasTrade && pnl > 0.001;
      const isLoss = hasTrade && pnl < -0.001;
      const isBE = hasTrade && Math.abs(pnl) <= 0.001;
      daysList.push({ day: d, dateStr, r, pnl, hasTrade, count, isWin, isLoss, isBE });
    }

    // Pad end of list to complete the last week row
    while (daysList.length % 7 !== 0) {
      daysList.push({});
    }

    // Group days into calendar weeks
    const weeks: {
      weekIndex: number;
      days: typeof daysList;
      pnl: number;
      tradeCount: number;
      wins: number;
      losses: number;
      be: number;
      winRate: number;
    }[] = [];

    for (let i = 0; i < daysList.length; i += 7) {
      const weekDays = daysList.slice(i, i + 7);
      let pnl = 0;
      let tradeCount = 0;
      let wins = 0;
      let losses = 0;
      let be = 0;

      weekDays.forEach(d => {
        if (d.hasTrade) {
          pnl += d.pnl || 0;
          tradeCount += d.count || 0;
          if (d.isWin) wins += 1;
          else if (d.isLoss) losses += 1;
          else if (d.isBE) be += 1;
        }
      });

      const totalDecided = wins + losses;
      const winRate = totalDecided > 0 ? Math.round((wins / totalDecided) * 100) : 0;

      weeks.push({
        weekIndex: Math.floor(i / 7) + 1,
        days: weekDays,
        pnl,
        tradeCount,
        wins,
        losses,
        be,
        winRate,
      });
    }

    const maxWeeklyAbsPnl = Math.max(1, ...weeks.map(w => Math.abs(w.pnl)));

    // Calculate current winning streak for the month
    let streak = 0;
    const sortedTradingDays = daysList
      .filter(d => d.hasTrade)
      .sort((a, b) => (a.day || 0) - (b.day || 0));

    for (let i = sortedTradingDays.length - 1; i >= 0; i--) {
      const d = sortedTradingDays[i];
      if (d.isWin) {
        streak++;
      } else if (d.isBE) {
        continue;
      } else {
        break;
      }
    }

    // Month summary statistics
    const monthTrades = trades.filter(t => t.date && t.date.startsWith(currentMonthStr));
    const monthTradesCount = monthTrades.length;
    const monthPnl = monthTrades.reduce((sum, t) => sum + (t.pnl || 0), 0);
    const monthStart = chartOpening(trades, settings, currentMonthStr + '-01');
    const monthReturnPct = monthStart > 0 ? (monthPnl / monthStart) * 100 : null;
    const monthWins = monthTrades.filter(t => (t.pnl || 0) > 0.001).length;
    const monthLosses = monthTrades.filter(t => (t.pnl || 0) < -0.001).length;
    const monthWR = monthWins + monthLosses > 0 ? Math.round((monthWins / (monthWins + monthLosses)) * 100) : 0;

    return {
      daysList,
      weeks,
      maxWeeklyAbsPnl,
      streak,
      monthTradesCount,
      monthPnl,
      monthReturnPct,
      monthWR,
    };
  }, [currentYear, currentMonthIdx, currentMonthStr, daysInCurrentMonth, trades, settings]);

  const chronoTrades = useMemo(() => {
    return [...trades].sort((a, b) => new Date(`${a.date}T${a.time || '00:00'}`).getTime() - new Date(`${b.date}T${b.time || '00:00'}`).getTime());
  }, [trades]);

  // Win/Loss Breakdown stats
  const winningTrades = useMemo(() => trades.filter((t) => (t.pnl || 0) > 0.001), [trades]);
  const losingTrades = useMemo(() => trades.filter((t) => (t.pnl || 0) < -0.001), [trades]);
  const beTrades = useMemo(() => trades.filter((t) => Math.abs(t.pnl || 0) <= 0.001), [trades]);
  const totalGrossProfit = useMemo(() => winningTrades.reduce((acc, t) => acc + (t.pnl || 0), 0), [winningTrades]);
  const totalGrossLoss = useMemo(() => Math.abs(losingTrades.reduce((acc, t) => acc + (t.pnl || 0), 0)), [losingTrades]);
  const avgWin = winningTrades.length > 0 ? totalGrossProfit / winningTrades.length : 0;
  const avgLoss = losingTrades.length > 0 ? totalGrossLoss / losingTrades.length : 0;
  const winLossRatio = losingTrades.length > 0
    ? (winningTrades.length / losingTrades.length).toFixed(2) + ' : 1'
    : winningTrades.length > 0
    ? '∞ : 1'
    : '0.00 : 1';

  // 1. Daily P&L Data (aggregating trades by date)
  const allDailyData = useMemo(() => {
    const map = new Map<string, { pnl: number; count: number }>();
    chronoTrades.forEach((t) => {
      if (!t.date) return;
      const cur = map.get(t.date) || { pnl: 0, count: 0 };
      cur.pnl += (t.pnl || 0);
      cur.count += 1;
      map.set(t.date, cur);
    });

    return Array.from(map.entries())
      .map(([date, data]) => ({
        date,
        label: date.split('-').slice(1).join('/'),
        pnl: Number(data.pnl.toFixed(2)),
        count: data.count,
      }))
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [chronoTrades]);

  // 2. Drawdown Underwater Data
  const allDrawdownData = useMemo(() => allPoints.map(p => ({
    date: p.index ? p.date : 'Start', ddPct: p.drawdownPercent, ddUsd: p.drawdownUsd,
  })), [allPoints]);

  // 3. Daily SVG Data
  const dailySvgData = useMemo(() => {
    const W = 520;
    const H = 190;
    const L = 45;
    const R = 15;
    const T = 15;
    const B = 28;
    const iw = W - L - R;
    const ih = H - T - B;

    const items = allDailyData.slice(-30);
    const vals = items.map((a) => a.pnl);
    let min = Math.min(0, ...vals);
    let max = Math.max(0, ...vals);
    if (min === 0 && max === 0) {
      min = -50;
      max = 50;
    }
    const pad = (max - min) * 0.15 || 10;
    min -= pad;
    max += pad;

    const getY = (v: number) => T + ((max - v) / (max - min)) * ih;
    const baselineY = getY(0);
    const step = items.length > 0 ? iw / items.length : iw;
    const bw = Math.max(4, Math.min(24, step * 0.58));

    const gridLevels = [0, 1, 2].map((stepIdx) => {
      const v = min + ((max - min) * stepIdx) / 2;
      const y = getY(v);
      const label = Math.abs(v) >= 1000
        ? `${v < 0 ? '-' : ''}${currSymbol}${(Math.abs(v) / 1000).toFixed(1)}k`
        : `${v < 0 ? '-' : ''}${currSymbol}${Math.round(Math.abs(v))}`;
      return { y, label };
    });

    const bars = items.map((item, i) => {
      const x = L + step * i + step / 2 - bw / 2;
      const y = getY(item.pnl);
      const height = Math.abs(baselineY - y);
      const barY = Math.min(y, baselineY);
      return {
        item,
        x,
        y: barY,
        width: bw,
        height,
        isPositive: item.pnl >= 0,
      };
    });

    return { W, H, L, R, T, B, baselineY, gridLevels, bars };
  }, [allDailyData, currSymbol]);

  // 6. Drawdown SVG Data
  const drawdownSvgData = useMemo(() => {
    const W = 520;
    const H = 190;
    const L = 45;
    const R = 15;
    const T = 15;
    const B = 28;
    const iw = W - L - R;
    const ih = H - T - B;

    const pts = allDrawdownData;
    const maxDdPct = pts.reduce((max,p) => Math.max(max, hasPercent ? p.ddPct : p.ddUsd), 0);
    const maxScale = Math.max(1, Math.ceil(maxDdPct * 1.12));

    const getX = (i: number) => L + (i * iw) / Math.max(1, pts.length - 1);
    const getY = (pct: number) => T + (pct / maxScale) * ih;

    const gridLevels = [0, 0.5, 1].map((ratio) => {
      const pct = maxScale * ratio;
      const y = getY(pct);
      const label = !hasPercent ? formatMoney(-pct) : pct ? '-' + Number(pct.toFixed(1)) + '%' : '0%';
      return { y, label };
    });

    const pathD = pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${getX(i).toFixed(1)} ${getY(hasPercent ? p.ddPct : p.ddUsd).toFixed(1)}`)
      .join(' ');

    const areaD = pts.length > 0
      ? `${pathD} L ${getX(pts.length - 1).toFixed(1)} ${T} L ${getX(0).toFixed(1)} ${T} Z`
      : '';

    return { W, H, L, R, T, B, gridLevels, pathD, areaD, pts, getX, getY };
  }, [allDrawdownData, hasPercent, formatMoney]);

  // Donut circumference
  const donutRadius = 43;
  const donutCircumference = 2 * Math.PI * donutRadius;
  const winArcLength = (perf.winRate / 100) * donutCircumference;

  return (
    <div className="space-y-4 animate-fade-in pb-12 text-[#1F1A16] dark:text-[#F0F4F8] font-sans selection:bg-[#DB9F35]/30 transition-colors">
      
      {/* 1. Greeting Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1 pb-1">
        <div className="flex items-center gap-3">
          <Activity aria-hidden="true" className="size-10 rounded-xl bg-emerald-500/10 p-2 text-emerald-600 dark:text-emerald-400" />
          <div>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-[#1F1A16] dark:text-[#F0F4F8]">
              {greeting}
            </h1>
            <p className="text-xs text-[#786F66] dark:text-[#94A3B8] font-medium tracking-tight">
              Account overview and daily limits
            </p>
          </div>
        </div>

        <div className="text-right hidden sm:block">
          <p className="text-xs text-[#786F66] dark:text-[#94A3B8] italic font-serif leading-snug">
            “Better decisions today, stronger results tomorrow.”
          </p>
          <span className="text-[10px] font-bold text-[#786F66] dark:text-[#94A3B8] tracking-wider block uppercase mt-0.5">
            — TradeFlow
          </span>
        </div>
      </div>

      {/* 2. Today's Trading Status Card (Dynamic on Daily Vantage Trade Basis) */}
      <div className="daily-overview bg-[#FAF6EE] dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl p-4 sm:p-5 shadow-2xs space-y-4 transition-colors">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#E7E0D6]/60 dark:border-[#242D3D] pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#E8F8EE] dark:bg-[#132A1C] text-[#10B981] flex items-center justify-center border border-[#10B981]/20">
              <Activity className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-[#1F1A16] dark:text-[#F0F4F8]">
                  Today's Trading Status
                </h3>
                <span className="text-[11px] font-mono text-[#786F66] dark:text-[#94A3B8]">
                  ({activeDateFormatted})
                </span>
              </div>
              <p className="text-[11px] text-[#786F66] dark:text-[#94A3B8]">
                Daily Vantage execution limits &amp; rule adherence
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className={`px-2.5 py-1 rounded-full text-xs font-bold border ${todayStatusBadgeClass}`}>
              ● {todayStatusText}
            </span>
            <button
              type="button"
              onClick={() => onTabChange?.('journal')}
              className="text-xs font-bold text-[#DB9F35] hover:underline flex items-center gap-1 cursor-pointer"
            >
              <span>View in Journal</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* Progress Bar & Trades Taken Callout (As shown in reference image) */}
        <div className="space-y-2">
          <div className="flex items-baseline justify-between">
            <div className="text-2xl sm:text-3xl font-black font-mono text-[#1F1A16] dark:text-[#F0F4F8]">
              {todayCount} / {dailyTradesLimit} Trades
            </div>
            <span className="text-xs font-mono font-bold text-[#786F66] dark:text-[#94A3B8]">
              {tradeLimitPct}% of Daily Cap
            </span>
          </div>

          {/* Clean Progress Bar */}
          <div className="w-full h-2.5 rounded-full bg-[#E7E0D6] dark:bg-[#242D3D] overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-500 ${
                isOverTradeLimit || isOverLossLimit
                  ? 'bg-[#DC2626]'
                  : isAtTradeLimit
                  ? 'bg-[#DB9F35]'
                  : 'bg-[#10B981]'
              }`}
              style={{ width: `${tradeLimitPct}%` }}
            />
          </div>

          <p className="text-xs text-[#786F66] dark:text-[#94A3B8]">
            {todayCount === 0
              ? 'No trades executed yet for this date. Follow your A+ setup rules when entering.'
              : todayCount < dailyTradesLimit
              ? `${dailyTradesLimit - todayCount} trade${dailyTradesLimit - todayCount === 1 ? '' : 's'} remaining under your daily limit (Max ${dailyTradesLimit}/day).`
              : todayCount === dailyTradesLimit
              ? `Daily trade limit reached (${dailyTradesLimit} / ${dailyTradesLimit} trades). Protect profits and preserve mental capital.`
              : `Limit exceeded by ${todayCount - dailyTradesLimit} trade(s). Maximum cap is ${dailyTradesLimit} trades/day. Step away to prevent overtrading.`}
          </p>
        </div>

        {/* 4 Overview Mini-Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
          {/* Today's P&L */}
          <div className="bg-white dark:bg-[#1A2230] border border-[#E7E0D6] dark:border-[#283244] rounded-xl p-3">
            <span className="text-[10px] font-bold text-[#786F66] dark:text-[#94A3B8] uppercase block">
              Today's P&L
            </span>
            <span className={`text-base sm:text-lg font-black font-mono block mt-0.5 ${
              todayPnl > 0.001 ? 'text-[#10B981]' : todayPnl < -0.001 ? 'text-[#DC2626]' : 'text-[#786F66] dark:text-[#94A3B8]'
            }`}>
              {todayPnl > 0.001 ? '+' : ''}{currSymbol}{todayPnl.toFixed(2)}
            </span>
            <span className="text-[10px] text-[#786F66] dark:text-[#94A3B8]">
              {todayCount > 0 ? `${todayWins}W / ${todayLosses}L` : '0 Trades'}
            </span>
          </div>

          {/* Trades Taken */}
          <div className="bg-white dark:bg-[#1A2230] border border-[#E7E0D6] dark:border-[#283244] rounded-xl p-3">
            <span className="text-[10px] font-bold text-[#786F66] dark:text-[#94A3B8] uppercase block">
              Trades Taken
            </span>
            <span className="text-base sm:text-lg font-black font-mono text-[#1F1A16] dark:text-[#F0F4F8] block mt-0.5">
              {todayCount}
            </span>
            <span className="text-[10px] text-[#786F66] dark:text-[#94A3B8]">
              Cap: max {dailyTradesLimit}/day
            </span>
          </div>

          {/* Winning / Losing Trades */}
          <div className="bg-white dark:bg-[#1A2230] border border-[#E7E0D6] dark:border-[#283244] rounded-xl p-3">
            <span className="text-[10px] font-bold text-[#786F66] dark:text-[#94A3B8] uppercase block">
              Win / Loss Split
            </span>
            <div className="text-sm sm:text-base font-black font-mono flex items-center gap-1.5 mt-0.5">
              <span className="text-[#10B981]">{todayWins}W</span>
              <span className="text-[#786F66] dark:text-[#94A3B8] font-normal">/</span>
              <span className="text-[#DC2626]">{todayLosses}L</span>
              {todayBE > 0 && <span className="text-[#DB9F35] text-xs">({todayBE}BE)</span>}
            </div>
            <span className="text-[10px] text-[#786F66] dark:text-[#94A3B8]">
              Win Rate: {todayCount > 0 ? Math.round((todayWins / todayCount) * 100) : 0}%
            </span>
          </div>

          {/* Daily Loss Limit */}
          <div className="bg-white dark:bg-[#1A2230] border border-[#E7E0D6] dark:border-[#283244] rounded-xl p-3">
            <span className="text-[10px] font-bold text-[#786F66] dark:text-[#94A3B8] uppercase block">
              Daily Loss Limit
            </span>
            <span className={`text-base sm:text-lg font-black font-mono block mt-0.5 ${
              isOverLossLimit ? 'text-[#DC2626]' : 'text-[#1F1A16] dark:text-[#F0F4F8]'
            }`}>
              {currSymbol}{Math.abs(Math.min(0, todayPnl)).toFixed(2)}
              <span className="text-[11px] font-normal text-[#786F66] dark:text-[#94A3B8]"> / -{currSymbol}{dailyLossLimit}</span>
            </span>
            <span className={`text-[10px] font-semibold ${isOverLossLimit ? 'text-[#DC2626]' : 'text-[#10B981]'}`}>
              {isOverLossLimit ? 'Exceeded Limit' : `${currSymbol}${(dailyLossLimit - Math.abs(Math.min(0, todayPnl))).toFixed(2)} Buffer`}
            </span>
          </div>
        </div>
      </div>

      {/* 3. Top 6 KPI Metric Cards (Symmetrical Grid with Uniform Height & Width) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3 sm:gap-4">
        
        {/* Card 1: CURRENT BALANCE */}
        <div className="bg-[#FAF6EE] dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl p-4 sm:p-4.5 shadow-2xs hover:shadow-md hover:border-[#DB9F35]/40 dark:hover:border-[#DB9F35]/30 transition-all duration-200 flex flex-col justify-between min-h-[128px] sm:min-h-[136px]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-[#786F66] dark:text-[#94A3B8] uppercase tracking-wider truncate">
              CURRENT BALANCE
            </span>
            <div className="w-8 h-8 rounded-xl bg-[#FAF2E6] dark:bg-[#1C2331] text-[#DB9F35] flex items-center justify-center shadow-2xs shrink-0">
              <Wallet className="w-4 h-4" />
            </div>
          </div>
          <div className="my-2">
            <div className="text-xl sm:text-2xl font-black font-mono text-[#1F1A16] dark:text-[#F0F4F8] tracking-tight truncate leading-tight" title={`${currSymbol}${perf.currentBalance.toFixed(2)}`}>
              {currSymbol}{perf.currentBalance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
          </div>
          <div className="flex items-center justify-between text-[11px] font-mono pt-1.5 border-t border-[#E7E0D6]/60 dark:border-[#242D3D]/80">
            <span className={`font-bold flex items-center gap-0.5 ${perf.netPnl >= 0 ? 'text-[#15803D] dark:text-[#10B981]' : 'text-[#DC2626] dark:text-[#EF4444]'}`}>
              {perf.netPnl >= 0 ? '↑ +' : '↓ -'}{currSymbol}{Math.abs(perf.netPnl).toFixed(2)}
            </span>
            <span className="text-[10px] text-[#786F66] dark:text-[#94A3B8]">
              Trading P&amp;L
            </span>
          </div>
        </div>

        {/* Funding is independent of the chart baseline and closed-trade P&L. */}
        <section className="bg-[#FAF6EE] dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl p-4 shadow-2xs flex flex-col justify-between gap-2 min-w-0">
          <div className="flex items-center justify-between gap-1">
            <h3 className="text-[11px] font-bold text-[#786F66] dark:text-[#94A3B8] uppercase tracking-wide">
              {funding ? 'Net invested' : 'Starting balance'}
            </h3>
            {!funding && (
              <button type="button" onClick={editBaseline} aria-label="Edit starting balance"
                className="p-1.5 rounded-lg text-[#DB9F35] hover:bg-amber-500/10">
                <Pencil className="size-3.5" />
              </button>
            )}
          </div>
          <div className="text-xl sm:text-2xl font-black font-mono tracking-tight leading-tight break-words">
            {formatMoney(funding ? netInvested(funding) : initialCapital)}
          </div>
          {funding ? (
            <dl className="border-t border-[#E7E0D6] dark:border-[#242D3D] pt-1.5 text-[11px] space-y-1">
              <div className="flex flex-wrap justify-between gap-1">
                <dt>Deposits</dt><dd className="font-mono">{formatMoney(funding.depositCents / 100)}</dd>
              </div>
              <div className="flex flex-wrap justify-between gap-1">
                <dt>Withdrawals</dt><dd className="font-mono">{formatMoney(funding.withdrawalCents / 100)}</dd>
              </div>
              <div className="text-[10px] text-[#786F66] dark:text-[#94A3B8]">
                <dt className="sr-only">Vantage funding period</dt>
                {funding.localOnly && <dd>Saved on this browser only</dd>}
                <dd title={'Synced ' + new Date(funding.syncedAt).toLocaleString()}>{funding.from} – {funding.to}</dd>
              </div>
              {!!funding.entries?.length && (
                <div>
                  <dt className="sr-only">Funding history</dt>
                  <dd>
                    <details>
                      <summary className="cursor-pointer">Visible entries ({funding.entries.length})</summary>
                      <p>Broker time · Partial list</p>
                      <ul className="max-h-40 overflow-y-auto tabular-nums">
                        {funding.entries.map(({ time, cents }, index) => (
                          <li className="border-t py-1" key={time + index}>
                            <time>{time}</time>
                            <div className="flex justify-between">
                              <span>{cents < 0 ? 'Withdrawal' : 'Deposit'}</span>
                              <span>{formatMoney(cents / 100)}</span>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </details>
                  </dd>
                </div>
              )}
            </dl>
          ) : (
            <p className="text-[11px] text-[#786F66] dark:text-[#94A3B8]">Manual baseline · No funding synced</p>
          )}
        </section>


        {/* Card 3: NET P&L */}
        <div className="bg-[#FAF6EE] dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl p-4 sm:p-4.5 shadow-2xs hover:shadow-md hover:border-[#DB9F35]/40 dark:hover:border-[#DB9F35]/30 transition-all duration-200 flex flex-col justify-between min-h-[128px] sm:min-h-[136px]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-[#786F66] dark:text-[#94A3B8] uppercase tracking-wider truncate">
              TRADING P&amp;L
            </span>
            <div className="w-8 h-8 rounded-xl bg-[#FAF2E6] dark:bg-[#1C2331] text-[#DB9F35] flex items-center justify-center shadow-2xs shrink-0">
              <BarChart2 className="w-4 h-4" />
            </div>
          </div>
          <div className="my-2">
            <div className={`text-xl sm:text-2xl font-black font-mono tracking-tight truncate leading-tight ${
              perf.netPnl >= 0 ? 'text-[#15803D] dark:text-[#10B981]' : 'text-[#DC2626] dark:text-[#EF4444]'
            }`} title={`${perf.netPnl >= 0 ? '+' : '-'}${currSymbol}${Math.abs(perf.netPnl).toFixed(2)}`}>
              {perf.netPnl >= 0 ? '+' : '-'}{currSymbol}{Math.abs(perf.netPnl).toFixed(2)}
            </div>
          </div>
          <div className="flex items-center justify-between text-[11px] font-mono pt-1.5 border-t border-[#E7E0D6]/60 dark:border-[#242D3D]/80">
            <span className={`font-bold ${netR >= 0 ? 'text-[#15803D] dark:text-[#10B981]' : 'text-[#DC2626] dark:text-[#EF4444]'}`}>
              {netR >= 0 ? '+' : ''}{netR.toFixed(1)}R
            </span>
            <span className="text-[10px] text-[#786F66] dark:text-[#94A3B8]">
              {accountReturn == null ? '—' : (accountReturn >= 0 ? '+' : '') + accountReturn.toFixed(1) + '%'} Return
            </span>
          </div>
        </div>

        {/* Card 4: WIN RATE */}
        <div className="bg-[#FAF6EE] dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl p-4 sm:p-4.5 shadow-2xs hover:shadow-md hover:border-[#DB9F35]/40 dark:hover:border-[#DB9F35]/30 transition-all duration-200 flex flex-col justify-between min-h-[128px] sm:min-h-[136px]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-[#786F66] dark:text-[#94A3B8] uppercase tracking-wider truncate">
              WIN RATE
            </span>
            <div className="w-8 h-8 rounded-xl bg-[#FAF2E6] dark:bg-[#1C2331] text-[#DB9F35] flex items-center justify-center shadow-2xs shrink-0">
              <Percent className="w-4 h-4" />
            </div>
          </div>
          <div className="my-2 flex items-center justify-between">
            <div className="text-xl sm:text-2xl font-black font-mono text-[#1F1A16] dark:text-[#F0F4F8] leading-tight">
              {trades.length > 0 ? Math.round(perf.winRate) : 0}%
            </div>
            <div className="relative w-7 h-7 shrink-0">
              <svg className="w-7 h-7 -rotate-90" viewBox="0 0 36 36">
                <path className="text-[#E7E0D6] dark:text-[#242D3D]" stroke="currentColor" strokeWidth="4.5" fill="none" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" />
                <path className="text-[#10B981]" stroke="currentColor" strokeWidth="4.5" strokeDasharray={`${trades.length > 0 ? perf.winRate : 0}, 100`} strokeLinecap="round" fill="none" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" />
              </svg>
            </div>
          </div>
          <div className="flex items-center justify-between text-[11px] font-mono pt-1.5 border-t border-[#E7E0D6]/60 dark:border-[#242D3D]/80">
            <span className="font-bold text-[#15803D] dark:text-[#10B981]">
              {perf.winningTrades}W <span className="text-[#DC2626] dark:text-[#EF4444]">{perf.losingTrades}L</span>
            </span>
            <span className="text-[10px] text-[#786F66] dark:text-[#94A3B8]">
              {perf.breakEvenTrades} BE
            </span>
          </div>
        </div>

        {/* Card 5: PROFIT FACTOR */}
        <div className="bg-[#FAF6EE] dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl p-4 sm:p-4.5 shadow-2xs hover:shadow-md hover:border-[#DB9F35]/40 dark:hover:border-[#DB9F35]/30 transition-all duration-200 flex flex-col justify-between min-h-[128px] sm:min-h-[136px]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-[#786F66] dark:text-[#94A3B8] uppercase tracking-wider truncate">
              PROFIT FACTOR
            </span>
            <div className="w-8 h-8 rounded-xl bg-[#FAF2E6] dark:bg-[#1C2331] text-[#DB9F35] flex items-center justify-center shadow-2xs shrink-0">
              <TrendingUp className="w-4 h-4" />
            </div>
          </div>
          <div className="my-2">
            <div className="text-xl sm:text-2xl font-black font-mono text-[#1F1A16] dark:text-[#F0F4F8] tracking-tight truncate leading-tight">
              {trades.length > 0 ? (perf.profitFactor === Infinity ? '∞' : perf.profitFactor.toFixed(2)) : '0.00'}
            </div>
          </div>
          <div className="flex items-center justify-between text-[11px] font-mono pt-1.5 border-t border-[#E7E0D6]/60 dark:border-[#242D3D]/80">
            <span className={`font-bold ${perf.expectancyUsd >= 0 ? 'text-[#15803D] dark:text-[#10B981]' : 'text-[#DC2626] dark:text-[#EF4444]'}`}>
              {trades.length > 0 ? `${perf.expectancyUsd >= 0 ? '+' : '-'}${currSymbol}${Math.abs(perf.expectancyUsd).toFixed(1)}` : `${currSymbol}0.0`}
            </span>
            <span className="text-[10px] text-[#786F66] dark:text-[#94A3B8]">
              {trades.length > 0 ? `${perf.expectancy >= 0 ? '+' : ''}${perf.expectancy.toFixed(1)}R` : '0.0R'} Exp
            </span>
          </div>
        </div>

        {/* Card 6: MAX DRAWDOWN */}
        <div className="bg-[#FAF6EE] dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl p-4 sm:p-4.5 shadow-2xs hover:shadow-md hover:border-[#DC2626]/40 dark:hover:border-[#DC2626]/30 transition-all duration-200 flex flex-col justify-between min-h-[128px] sm:min-h-[136px]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-[#786F66] dark:text-[#94A3B8] uppercase tracking-wider truncate">
              MAX DRAWDOWN
            </span>
            <div className="w-8 h-8 rounded-xl bg-[#FEECEB] dark:bg-[#321B1B] text-[#DC2626] flex items-center justify-center shadow-2xs shrink-0">
              <TrendingDown className="w-4 h-4" />
            </div>
          </div>
          <div className="my-2">
            <div className="text-xl sm:text-2xl font-black font-mono text-[#DC2626] tracking-tight truncate leading-tight">
              -{currSymbol}{perf.maxDrawdownUsd.toFixed(2)}
            </div>
          </div>
          <div className="flex items-center justify-between text-[11px] font-mono pt-1.5 border-t border-[#E7E0D6]/60 dark:border-[#242D3D]/80">
            <span className="font-bold text-[#DC2626]">
              {hasPercent ? '-' + maxDrop.toFixed(1) + '%' : '—'}
            </span>
            <span className="text-[10px] text-[#786F66] dark:text-[#94A3B8]">
              {maxDrawdownR > 0 ? `-${maxDrawdownR.toFixed(1)}R` : '0.0R'}
            </span>
          </div>
        </div>
      </div>

      <EquityChart
        points={periodPoints}
        currency={settings.currency}
        title="Trading balance"
        description="Reconstructed from closed trades. Deposits and withdrawals are held constant across the curve."
        onSelectDate={onSelectDate}
        controls={
          <div className="flex gap-1 text-xs" role="group" aria-label="Chart period">
            {(['7D', '30D', '90D', '6M', '1Y', 'ALL'] as const).map(tf => (
              <button key={tf} type="button" aria-pressed={timeframe === tf}
                className="px-2 py-1.5 rounded-lg cursor-pointer hover:bg-black/5 dark:hover:bg-white/10 aria-pressed:bg-emerald-600 aria-pressed:text-white"
                onClick={() => setTimeframe(tf)}>{tf}</button>
            ))}
          </div>
        }
        footer={<div className="flex flex-wrap justify-between gap-2">
          <span>{currentMonthName} return {calendarWeeksData.monthReturnPct == null ? '—' : calendarWeeksData.monthReturnPct.toFixed(2) + '%'}</span>
          <button type="button" className="hover:underline" onClick={editBaseline}>
            Edit strategy capital ({formatMoney(initialCapital)})
          </button>
        </div>}
      />

      {/* 4. Quick Execution Stats (Full-Width Responsive 6-KPI Strip) */}
      <div className="bg-[#FAF6EE] dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl p-4 sm:p-5 shadow-2xs transition-colors space-y-3">
        <div className="flex items-center justify-between pb-2 border-b border-[#E7E0D6]/60 dark:border-[#242D3D]">
          <div className="flex items-center gap-2">
            <Trophy className="w-4 h-4 text-[#DB9F35]" />
            <h3 className="text-xs sm:text-sm font-bold text-[#1F1A16] dark:text-[#F0F4F8]">
              Execution Performance &amp; Quick Stats
            </h3>
          </div>
          <div className="relative">
            <select
              value={quickStatsPeriod}
              onChange={(e) => setQuickStatsPeriod(e.target.value as any)}
              className="appearance-none pl-2.5 pr-6 py-0.5 bg-[#F2ECE0] dark:bg-[#1C2331] border border-[#DFD5C6] dark:border-[#2E384D] rounded-lg text-[10px] font-semibold text-[#1F1A16] dark:text-[#F0F4F8] outline-none cursor-pointer"
            >
              <option value="This Month">This Month</option>
              <option value="All Time">All Time</option>
            </select>
            <ChevronDown className="w-2.5 h-2.5 text-[#786F66] absolute right-2 top-2 pointer-events-none" />
          </div>
        </div>

        {/* 6 Mini KPI Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {/* Card 1: Total Trades */}
          <div className="p-3 rounded-xl bg-white dark:bg-[#1A2230] border border-[#E7E0D6] dark:border-[#283244] hover:border-[#DB9F35]/40 transition-all flex items-center justify-between shadow-2xs">
            <div>
              <span className="text-[10px] font-bold text-[#786F66] dark:text-[#94A3B8] block leading-none">Total Trades</span>
              <span className="text-base font-black font-mono mt-1.5 text-[#1F1A16] dark:text-[#F0F4F8] block">
                {quickStats.totalTrades}
              </span>
            </div>
            <div className="flex items-end gap-0.5 h-4 text-[#10B981]">
              <span className="w-1.5 h-2 bg-[#10B981] rounded-xs" />
              <span className="w-1.5 h-3.5 bg-[#10B981] rounded-xs" />
              <span className="w-1.5 h-2.5 bg-[#10B981] rounded-xs" />
            </div>
          </div>

          {/* Card 2: Win Rate */}
          <div className="p-3 rounded-xl bg-white dark:bg-[#1A2230] border border-[#E7E0D6] dark:border-[#283244] hover:border-[#DB9F35]/40 transition-all flex items-center justify-between shadow-2xs">
            <div>
              <span className="text-[10px] font-bold text-[#786F66] dark:text-[#94A3B8] block leading-none">Win Rate</span>
              <div className="flex items-baseline gap-1 mt-1.5">
                <span className="text-base font-black font-mono text-[#1F1A16] dark:text-[#F0F4F8] leading-none">
                  {Math.round(quickStats.winRate)}%
                </span>
                <span className="text-[9px] font-mono text-[#786F66] dark:text-[#94A3B8]">
                  {quickStats.winningTrades}W/{quickStats.losingTrades}L
                </span>
              </div>
            </div>
            <div className="relative w-7 h-7 shrink-0">
              <svg className="w-7 h-7 -rotate-90" viewBox="0 0 36 36">
                <path className="text-[#E7E0D6] dark:text-[#242D3D]" stroke="currentColor" strokeWidth="3.5" fill="none" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" />
                <path className="text-[#10B981]" stroke="currentColor" strokeWidth="3.5" strokeDasharray={`${quickStats.totalTrades > 0 ? quickStats.winRate : 0}, 100`} strokeLinecap="round" fill="none" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" />
              </svg>
            </div>
          </div>

          {/* Card 3: Avg R / Trade */}
          <div className="p-3 rounded-xl bg-white dark:bg-[#1A2230] border border-[#E7E0D6] dark:border-[#283244] hover:border-[#DB9F35]/40 transition-all flex items-center justify-between shadow-2xs">
            <div>
              <span className="text-[10px] font-bold text-[#786F66] dark:text-[#94A3B8] block leading-none">Avg R / Trade</span>
              <span className={`text-base font-black font-mono mt-1.5 block ${
                quickStats.averageR >= 0 ? 'text-[#10B981]' : 'text-[#DC2626]'
              }`}>
                {quickStats.averageR >= 0 ? '+' : ''}{quickStats.averageR.toFixed(2)}R
              </span>
            </div>
            <div className="flex items-end gap-0.5 h-4">
              <span className="w-1.5 h-1.5 bg-[#10B981] rounded-xs" />
              <span className="w-1.5 h-3 bg-[#10B981] rounded-xs" />
              <span className="w-1.5 h-4 bg-[#10B981] rounded-xs" />
            </div>
          </div>

          {/* Card 4: Avg Trade Time */}
          <div className="p-3 rounded-xl bg-white dark:bg-[#1A2230] border border-[#E7E0D6] dark:border-[#283244] hover:border-[#DB9F35]/40 transition-all flex items-center justify-between shadow-2xs">
            <div>
              <span className="text-[10px] font-bold text-[#786F66] dark:text-[#94A3B8] block leading-none">Avg Trade Time</span>
              <span className="text-base font-black font-mono mt-1.5 text-[#1F1A16] dark:text-[#F0F4F8] block">
                {quickStats.avgTradeTime}
              </span>
            </div>
            <div className="w-7 h-7 rounded-full bg-[#FAF2E6] dark:bg-[#1C2331] text-[#DB9F35] flex items-center justify-center">
              <Activity className="w-4 h-4" />
            </div>
          </div>

          {/* Card 5: Biggest Win */}
          <div className="p-3 rounded-xl bg-white dark:bg-[#1A2230] border border-[#E7E0D6] dark:border-[#283244] hover:border-[#10B981]/40 transition-all flex items-center justify-between shadow-2xs">
            <div>
              <span className="text-[10px] font-bold text-[#786F66] dark:text-[#94A3B8] block leading-none">Biggest Win</span>
              <span className="text-sm font-black font-mono mt-1.5 text-[#10B981] block">
                +{currSymbol}{quickStats.biggestWinPnl.toFixed(2)}
              </span>
            </div>
            <div className="w-6 h-6 rounded-full bg-[#E8F8EE] dark:bg-[#132A1C] text-[#10B981] flex items-center justify-center text-xs font-bold shadow-2xs">
              ↗
            </div>
          </div>

          {/* Card 6: Biggest Loss */}
          <div className="p-3 rounded-xl bg-white dark:bg-[#1A2230] border border-[#E7E0D6] dark:border-[#283244] hover:border-[#DC2626]/40 transition-all flex items-center justify-between shadow-2xs">
            <div>
              <span className="text-[10px] font-bold text-[#786F66] dark:text-[#94A3B8] block leading-none">Biggest Loss</span>
              <span className="text-sm font-black font-mono mt-1.5 text-[#DC2626] block">
                -{currSymbol}{Math.abs(quickStats.biggestLossPnl).toFixed(2)}
              </span>
            </div>
            <div className="w-6 h-6 rounded-full bg-[#FEECEB] dark:bg-[#321B1B] text-[#DC2626] flex items-center justify-center text-xs font-bold shadow-2xs">
              ↘
            </div>
          </div>
        </div>
      </div>

      {/* 4. Portfolio Performance & Breakdown (Ultra HD 4K Crisp Visualizations) */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 [content-visibility:auto] [contain-intrinsic-size:1px_400px]">
        
        {/* Panel 1: Daily P&L Bar Chart */}
        <div className="bg-[#FAF6EE] dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl p-4 sm:p-5 shadow-2xs flex flex-col justify-between transition-colors">
          <div>
            <div className="flex items-center justify-between pb-2 border-b border-[#E7E0D6]/70 dark:border-[#242D3D]">
              <div className="flex items-center gap-2">
                <div className="w-6 h-6 rounded-lg bg-[#FAF2E6] dark:bg-[#1C2331] text-[#DB9F35] flex items-center justify-center">
                  <BarChart2 className="w-3.5 h-3.5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-[#1F1A16] dark:text-[#F0F4F8]">
                    Daily P&amp;L
                  </h3>
                  <p className="text-[11px] text-[#786F66] dark:text-[#94A3B8]">
                    Closed trade results · {currSymbol}
                  </p>
                </div>
              </div>
              <div className="text-xs font-mono font-bold text-[#786F66] dark:text-[#94A3B8]">
                {allDailyData.length} trading days
              </div>
            </div>

            <div className="mt-3 relative">
              <svg 
                className="w-full h-auto block" 
                viewBox={`0 0 ${dailySvgData.W} ${dailySvgData.H}`}
                shapeRendering="geometricPrecision"
                textRendering="geometricPrecision"
              >
                {/* Gridlines */}
                {dailySvgData.gridLevels.map((g, i) => (
                  <g key={i}>
                    <line
                      x1={dailySvgData.L}
                      y1={g.y}
                      x2={dailySvgData.W - dailySvgData.R}
                      y2={g.y}
                      stroke="#E7E0D6"
                      strokeDasharray="3 5"
                      className="dark:stroke-[#202C40]"
                    />
                    <text
                      x={dailySvgData.L - 6}
                      y={g.y + 3}
                      textAnchor="end"
                      className="fill-[#786F66] dark:fill-[#8290A8] text-[9px] font-mono"
                    >
                      {g.label}
                    </text>
                  </g>
                ))}

                {/* Baseline at y = 0 */}
                <line
                  x1={dailySvgData.L}
                  y1={dailySvgData.baselineY}
                  x2={dailySvgData.W - dailySvgData.R}
                  y2={dailySvgData.baselineY}
                  stroke="#786F66"
                  strokeWidth="1"
                  opacity="0.4"
                />

                {/* Bars */}
                {dailySvgData.bars.map((b, i) => (
                  <rect
                    key={i}
                    x={b.x}
                    y={b.y}
                    width={b.width}
                    height={b.height}
                    rx="2"
                    fill={b.isPositive ? '#10B981' : '#DC2626'}
                    className="cursor-pointer transition-all hover:opacity-80"
                    onMouseEnter={() => setHoveredDaily(b.item)}
                    onMouseLeave={() => setHoveredDaily(null)}
                    onClick={() => onSelectDate?.(b.item.date)}
                  />
                ))}

                {/* X-axis labels */}
                {dailySvgData.bars
                  .filter((_, i) => dailySvgData.bars.length <= 8 || i % Math.ceil(dailySvgData.bars.length / 7) === 0)
                  .map((b, i) => (
                    <text
                      key={i}
                      x={b.x + b.width / 2}
                      y={dailySvgData.H - 8}
                      textAnchor="middle"
                      className="fill-[#786F66] dark:fill-[#8290A8] text-[9px] font-mono"
                    >
                      {b.item.label}
                    </text>
                  ))}
              </svg>

              {/* Tooltip */}
              {hoveredDaily && (
                <div className="absolute top-2 left-1/2 -translate-x-1/2 bg-[#1F1A16] dark:bg-[#0B0F17] text-white px-2.5 py-1 rounded-lg text-[10px] font-mono shadow-lg border border-[#3A322A] dark:border-[#242D3D] pointer-events-none z-20 whitespace-nowrap">
                  <span>{hoveredDaily.date}: </span>
                  <span className={hoveredDaily.pnl >= 0 ? 'text-[#34D399] font-bold' : 'text-[#F87171] font-bold'}>
                    {hoveredDaily.pnl >= 0 ? '+' : '-'}{currSymbol}{Math.abs(hoveredDaily.pnl).toFixed(2)}
                  </span>
                  <span className="text-[#9E958C] ml-1.5">({hoveredDaily.count} trade{hoveredDaily.count === 1 ? '' : 's'})</span>
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-4 text-xs text-[#786F66] dark:text-[#94A3B8] font-mono mt-3 pt-2 border-t border-[#E7E0D6]/50 dark:border-[#242D3D]">
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#10B981]" />
              Profit
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#DC2626]" />
              Loss
            </span>
          </div>
        </div>

        {/* Panel 2: Drawdown analysis */}
        <div className="bg-[#FAF6EE] dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl p-4 sm:p-5 shadow-2xs flex flex-col justify-between transition-colors">
          <div>
            <div className="flex items-center justify-between pb-2 border-b border-[#E7E0D6]/70 dark:border-[#242D3D]">
              <div className="flex items-center gap-2">
                <div className="w-6 h-6 rounded-lg bg-[#FEECEB] dark:bg-[#321B1B] text-[#DC2626] flex items-center justify-center">
                  <TrendingDown className="w-3.5 h-3.5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-[#1F1A16] dark:text-[#F0F4F8]">
                    Drawdown analysis
                  </h3>
                  <p className="text-[11px] text-[#786F66] dark:text-[#94A3B8]">
                    Decline from the reconstructed trading peak
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-3 relative">
              <svg 
                className="w-full h-auto block" 
                viewBox={`0 0 ${drawdownSvgData.W} ${drawdownSvgData.H}`}
                shapeRendering="geometricPrecision"
                textRendering="geometricPrecision"
              >
                <defs>
                  <linearGradient id="drawdownGradientDash" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#DC2626" stopOpacity="0.05" />
                    <stop offset="100%" stopColor="#DC2626" stopOpacity="0.3" />
                  </linearGradient>
                </defs>

                {/* Gridlines */}
                {drawdownSvgData.gridLevels.map((g, i) => (
                  <g key={i}>
                    <line
                      x1={drawdownSvgData.L}
                      y1={g.y}
                      x2={drawdownSvgData.W - drawdownSvgData.R}
                      y2={g.y}
                      stroke="#E7E0D6"
                      strokeDasharray="3 5"
                      className="dark:stroke-[#202C40]"
                    />
                    <text
                      x={drawdownSvgData.L - 6}
                      y={g.y + 3}
                      textAnchor="end"
                      className="fill-[#786F66] dark:fill-[#8290A8] text-[9px] font-mono"
                    >
                      {g.label}
                    </text>
                  </g>
                ))}

                {/* Underwater Area */}
                {drawdownSvgData.areaD && (
                  <path d={drawdownSvgData.areaD} fill="url(#drawdownGradientDash)" />
                )}

                {/* Underwater Line */}
                <path
                  d={drawdownSvgData.pathD}
                  fill="none"
                  stroke="#DC2626"
                  strokeWidth="2"
                  strokeLinejoin="round"
                />

                {/* Interactive Points */}
                {drawdownSvgData.pts.map((pt, i) => (
                  <circle
                    key={i}
                    cx={drawdownSvgData.getX(i)}
                    cy={drawdownSvgData.getY(hasPercent ? pt.ddPct : pt.ddUsd)}
                    r={hoveredDrawdown?.date === pt.date ? 4.5 : 2.5}
                    fill="#DC2626"
                    stroke="#FFFFFF"
                    strokeWidth={hoveredDrawdown?.date === pt.date ? 2 : 1}
                    className="cursor-pointer transition-all hover:r-4"
                    onMouseEnter={() => setHoveredDrawdown(pt)}
                    onMouseLeave={() => setHoveredDrawdown(null)}
                  />
                ))}

                {/* X labels */}
                <text x={drawdownSvgData.L} y={drawdownSvgData.H - 8} className="fill-[#786F66] dark:fill-[#8290A8] text-[9px] font-mono">
                  Opening
                </text>
                <text
                  x={drawdownSvgData.W - drawdownSvgData.R}
                  y={drawdownSvgData.H - 8}
                  textAnchor="end"
                  className="fill-[#786F66] dark:fill-[#8290A8] text-[9px] font-mono"
                >
                  Current
                </text>
              </svg>

              {/* Tooltip */}
              {hoveredDrawdown && (
                <div className="absolute top-2 left-1/2 -translate-x-1/2 bg-[#1F1A16] dark:bg-[#0B0F17] text-white px-2.5 py-1 rounded-lg text-[10px] font-mono shadow-lg border border-[#3A322A] dark:border-[#242D3D] pointer-events-none z-20 whitespace-nowrap">
                  <span>{hoveredDrawdown.date}: </span>
                  <span className="text-[#F87171] font-bold">{hasPercent && '-' + hoveredDrawdown.ddPct.toFixed(2) + '%'}</span>
                  <span className="text-[#9E958C] ml-1.5">(-{currSymbol}{hoveredDrawdown.ddUsd.toFixed(2)})</span>
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between text-xs pt-3 mt-2 border-t border-[#E7E0D6]/50 dark:border-[#242D3D]">
            <span className="text-[#786F66] dark:text-[#94A3B8]">Maximum drawdown</span>
            <b className="text-[#DC2626] dark:text-[#F87171] font-mono">
              {hasPercent && '-' + maxDrop.toFixed(2) + '% · '}{formatMoney(-perf.maxDrawdownUsd)}
            </b>
          </div>
        </div>

        {/* Panel 3: Performance breakdown */}
        <div className="bg-[#FAF6EE] dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl p-4 sm:p-5 shadow-2xs flex flex-col justify-between transition-colors">
          <div>
            <div className="flex items-center justify-between pb-2 border-b border-[#E7E0D6]/70 dark:border-[#242D3D]">
              <div className="flex items-center gap-2">
                <div className="w-6 h-6 rounded-lg bg-[#FAF2E6] dark:bg-[#1C2331] text-[#DB9F35] flex items-center justify-center">
                  <Target className="w-3.5 h-3.5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-[#1F1A16] dark:text-[#F0F4F8]">
                    Performance breakdown
                  </h3>
                  <p className="text-[11px] text-[#786F66] dark:text-[#94A3B8]">
                    Closed positions &amp; win/loss metrics
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 my-3">
              {/* Donut SVG */}
              <div className="w-[110px] h-[110px] shrink-0 relative flex items-center justify-center">
                <svg viewBox="0 0 110 110" width="110" height="110" shapeRendering="geometricPrecision" textRendering="geometricPrecision">
                  {/* Base Track (Losses) */}
                  <circle
                    cx="55"
                    cy="55"
                    r={donutRadius}
                    fill="none"
                    stroke="#DC2626"
                    strokeWidth="11"
                    opacity="0.85"
                  />
                  {/* Win Arc */}
                  <circle
                    cx="55"
                    cy="55"
                    r={donutRadius}
                    fill="none"
                    stroke="#10B981"
                    strokeWidth="11"
                    strokeDasharray={`${winArcLength} ${donutCircumference - winArcLength}`}
                    transform="rotate(-90 55 55)"
                    strokeLinecap="round"
                  />
                  <text
                    x="55"
                    y="52"
                    fill="currentColor"
                    textAnchor="middle"
                    className="text-lg font-black fill-[#1F1A16] dark:fill-[#F0F4F8]"
                  >
                    {perf.winRate.toFixed(0)}%
                  </text>
                  <text
                    x="55"
                    y="67"
                    fill="#786F66"
                    textAnchor="middle"
                    className="text-[9px] font-bold fill-[#786F66] dark:fill-[#94A3B8]"
                  >
                    WIN RATE
                  </text>
                </svg>
              </div>

              {/* Stats next to Donut */}
              <div className="space-y-1.5">
                <div>
                  <div className="text-[10px] text-[#786F66] dark:text-[#94A3B8]">
                    Win / loss ratio
                  </div>
                  <div className="text-xl font-black font-mono text-[#1F1A16] dark:text-[#F0F4F8]">
                    {winLossRatio}
                  </div>
                </div>

                <div className="flex flex-col gap-1 text-[11px] font-mono">
                  <span className="flex items-center gap-1.5 text-[#10B981]">
                    <span className="w-2 h-2 rounded-full bg-[#10B981]" />
                    {winningTrades.length} winners
                  </span>
                  <span className="flex items-center gap-1.5 text-[#DC2626]">
                    <span className="w-2 h-2 rounded-full bg-[#DC2626]" />
                    {losingTrades.length} losers
                  </span>
                  {beTrades.length > 0 && (
                    <span className="flex items-center gap-1.5 text-[#9E958C]">
                      <span className="w-2 h-2 rounded-full bg-[#9E958C]" />
                      {beTrades.length} BE
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between text-xs pt-3 mt-2 border-t border-[#E7E0D6]/50 dark:border-[#242D3D]">
            <span className="text-[#786F66] dark:text-[#94A3B8]">
              Avg win: <b className="text-[#10B981] font-mono">+{currSymbol}{avgWin.toFixed(2)}</b>
            </span>
            <span className="text-[#786F66] dark:text-[#94A3B8]">
              Avg loss: <b className="text-[#DC2626] font-mono">-{currSymbol}{avgLoss.toFixed(2)}</b>
            </span>
          </div>
        </div>

      </div>

      {/* 5. Institutional Monthly Trading Calendar with Weekly P&L (TradeZella Style matching Image 2) */}
      <div className="w-full bg-[#FAF6EE] dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl sm:rounded-3xl p-4 sm:p-5 shadow-2xs transition-colors space-y-4">
        {/* Top Header matching Image 2 */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#E7E0D6]/60 dark:border-[#242D3D]">
          <div>
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-[#FAF2E6] dark:bg-[#1C2331] text-[#DB9F35] flex items-center justify-center shrink-0">
                <Calendar className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-base sm:text-lg font-bold text-[#1F1A16] dark:text-[#F0F4F8] leading-tight">
                  Calendar — {currentMonthName} {currentYear}
                </h3>
                <p className="text-[11px] text-[#786F66] dark:text-[#94A3B8]">
                  Overview of your daily trades and journal entries.
                </p>
              </div>
            </div>
          </div>

          {/* Right Action / View Toggles */}
          <div className="flex items-center gap-2">
            <span className="hidden sm:inline-flex items-center px-3 py-1 rounded-full text-xs font-bold bg-[#FAF2E6] dark:bg-[#1A2433] text-[#DB9F35] border border-[#DB9F35]/30">
              Month View
            </span>
            <button
              type="button"
              onClick={() => navigate('cycle')}
              className="px-3 py-1.5 rounded-xl bg-white dark:bg-[#1A2230] border border-[#E7E0D6] dark:border-[#283244] hover:border-[#10B981] text-xs font-bold text-[#1F1A16] dark:text-[#F0F4F8] flex items-center gap-1.5 shadow-2xs cursor-pointer transition-all"
            >
              <span>31-Day Cycle</span>
              <ArrowRight className="w-3.5 h-3.5 text-[#10B981]" />
            </button>
          </div>
        </div>

        {/* Winning Streak Pill Banner matching Image 2 */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[#FAF2E6] dark:bg-[#161F2E] border border-[#E8DCC8] dark:border-[#243044] text-xs">
          <div className="flex items-center gap-2">
            <span className="text-sm">🔥</span>
            <span className="font-bold text-[#D97706] dark:text-[#FBBF24]">
              {calendarWeeksData.streak} day winning streak
            </span>
            <span className="text-[#786F66] dark:text-[#94A3B8] hidden sm:inline">
              | Breakeven days don't break your streak.
            </span>
          </div>
          <div className="font-mono font-bold text-[11px] text-[#786F66] dark:text-[#94A3B8]">
            {calendarWeeksData.monthTradesCount} trades • {currSymbol}{calendarWeeksData.monthPnl.toFixed(2)} • {calendarWeeksData.monthReturnPct == null ? '—' : calendarWeeksData.monthReturnPct.toFixed(1) + '%'} • {calendarWeeksData.monthWR}% WR
          </div>
        </div>

        {/* 2-Column Institutional Calendar Grid: Calendar (Left) + Weekly PNL (Right) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 pt-1">
          {/* Left Column: 7 Days Columns */}
          <div className="lg:col-span-9 xl:col-span-10 flex flex-col justify-between">
            {/* 7-Col Days Header: SUN, MON, TUE, WED, THU, FRI, SAT */}
            <div className="grid grid-cols-7 gap-1 sm:gap-2 text-center pb-2 text-[10px] sm:text-xs font-bold text-[#786F66] dark:text-[#94A3B8] uppercase tracking-wider border-b border-[#E7E0D6]/40 dark:border-[#242D3D]">
              <span>Sun</span>
              <span>Mon</span>
              <span>Tue</span>
              <span>Wed</span>
              <span>Thu</span>
              <span>Fri</span>
              <span>Sat</span>
            </div>

            {/* Weeks Container */}
            <div className="space-y-1 sm:space-y-2 pt-2">
              {calendarWeeksData.weeks.map((week, wIdx) => (
                <div key={`wrow-${wIdx}`} className="grid grid-cols-7 gap-1 sm:gap-2">
                  {week.days.map((c, dIdx) => {
                    if (!c.day) {
                      return (
                        <div
                          key={`empty-${dIdx}`}
                          className="min-h-[56px] sm:min-h-[82px] rounded-lg sm:rounded-xl bg-transparent"
                        />
                      );
                    }
                    const isSelected = c.dateStr === activeDate;
                    
                    let tileStyle = 'bg-white dark:bg-[#151C28]/60 border-[#E7E0D6] dark:border-[#242D3D] text-[#786F66] dark:text-[#94A3B8] hover:border-[#DB9F35]/50';
                    let pnlColor = 'text-[#786F66] dark:text-[#94A3B8]';
                    let dayNumColor = 'text-[#786F66] dark:text-[#94A3B8]';
                    let tradesColor = 'text-[#786F66] dark:text-[#94A3B8]';

                    if (c.isWin) {
                      tileStyle = 'bg-[#E8F8EE] dark:bg-[#0D281E] border-[#B7ECC8] dark:border-[#10B981]/40 shadow-2xs hover:border-[#10B981]';
                      pnlColor = 'text-[#15803D] dark:text-[#34D399]';
                      dayNumColor = 'text-[#15803D] dark:text-white/80';
                      tradesColor = 'text-[#15803D]/80 dark:text-[#94A3B8]';
                    } else if (c.isLoss) {
                      tileStyle = 'bg-[#FEECEB] dark:bg-[#2A1316] border-[#FBC5C2] dark:border-[#EF4444]/40 shadow-2xs hover:border-[#EF4444]';
                      pnlColor = 'text-[#DC2626] dark:text-[#F87171]';
                      dayNumColor = 'text-[#DC2626] dark:text-white/80';
                      tradesColor = 'text-[#DC2626]/80 dark:text-[#94A3B8]';
                    } else if (c.isBE) {
                      tileStyle = 'bg-[#FFFBEB] dark:bg-[#252013] border-[#FDE68A] dark:border-[#F59E0B]/40 shadow-2xs hover:border-[#F59E0B]';
                      pnlColor = 'text-[#D97706] dark:text-[#FBBF24]';
                      dayNumColor = 'text-[#D97706] dark:text-white/80';
                      tradesColor = 'text-[#D97706]/80 dark:text-[#94A3B8]';
                    }

                    return (
                      <div
                        key={`day-${c.day}`}
                        onClick={() => c.dateStr && onSelectDate?.(c.dateStr)}
                        title={
                          c.hasTrade
                            ? `${c.dateStr}: ${c.pnl && c.pnl >= 0 ? '+' : '-'}${currSymbol}${Math.abs(c.pnl || 0).toFixed(2)} (${c.count} trades)`
                            : `${c.dateStr}: No trades recorded`
                        }
                        className={`p-1 sm:p-2 rounded-lg sm:rounded-xl border min-h-[56px] sm:min-h-[82px] flex flex-col justify-between cursor-pointer transition-all hover:scale-[1.02] ${
                          isSelected ? 'ring-2 ring-[#DB9F35] dark:ring-[#F59E0B] border-[#DB9F35] dark:border-[#F59E0B] shadow-md' : ''
                        } ${tileStyle}`}
                      >
                        <div className="flex items-center justify-between">
                          <span className={`text-[10px] sm:text-xs font-mono font-bold ${dayNumColor}`}>
                            {c.day}
                          </span>
                          {c.isLoss && <span className="text-[10px]" title="Loss day">🔥</span>}
                        </div>

                        {c.hasTrade ? (
                          <div className="pt-0.5">
                            <span className={`text-[10px] xs:text-[11px] sm:text-xs font-black font-mono block leading-tight truncate ${pnlColor}`}>
                              {c.isWin ? '+' : c.isLoss ? '-' : ''}{currSymbol}{Math.abs(c.pnl || 0).toFixed(2)}
                            </span>
                            <span className={`text-[8px] sm:text-[9px] font-mono block mt-0.5 truncate ${tradesColor}`}>
                              {c.count} trade{c.count === 1 ? '' : 's'}
                            </span>
                          </div>
                        ) : (
                          <div className="h-4" />
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>

          {/* Right Column: WEEKLY PNL Column */}
          <div className="lg:col-span-3 xl:col-span-2 flex flex-col justify-between border-t lg:border-t-0 lg:border-l border-[#E7E0D6]/60 dark:border-[#242D3D] pt-3 lg:pt-0 lg:pl-3.5">
            <div className="text-[10px] sm:text-xs font-bold text-[#786F66] dark:text-[#94A3B8] pb-2 uppercase tracking-wider hidden lg:block border-b border-[#E7E0D6]/40 dark:border-[#242D3D]">
              Weekly PNL
            </div>

            <div className="flex flex-col justify-between h-full space-y-1.5 sm:space-y-2 pt-2">
              {calendarWeeksData.weeks.map((week, wIdx) => {
                const isPositive = week.pnl >= 0;
                const barWidthPct = calendarWeeksData.maxWeeklyAbsPnl > 0
                  ? Math.min(100, Math.max(10, Math.round((Math.abs(week.pnl) / calendarWeeksData.maxWeeklyAbsPnl) * 100)))
                  : 0;

                return (
                  <div
                    key={`wcard-${wIdx}`}
                    className="p-2 sm:p-2.5 rounded-xl bg-white dark:bg-[#1A2230] border border-[#E7E0D6] dark:border-[#283244] flex flex-col justify-between min-h-[64px] sm:min-h-[82px] shadow-2xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold text-[#786F66] dark:text-[#94A3B8]">
                        Week {week.weekIndex}
                      </span>
                      <span className={`text-[11px] font-black font-mono ${
                        week.pnl > 0.001 ? 'text-[#15803D] dark:text-[#10B981]' : week.pnl < -0.001 ? 'text-[#DC2626] dark:text-[#EF4444]' : 'text-[#786F66] dark:text-[#94A3B8]'
                      }`}>
                        {week.pnl > 0.001 ? '+' : week.pnl < -0.001 ? '-' : ''}{currSymbol}{Math.abs(week.pnl).toFixed(2)}
                      </span>
                    </div>

                    {/* Mini Horizontal P&L Bar */}
                    <div className="w-full h-1.5 rounded-full bg-[#E7E0D6] dark:bg-[#242D3D] overflow-hidden my-1">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          isPositive ? 'bg-[#10B981]' : 'bg-[#EF4444]'
                        }`}
                        style={{ width: `${week.tradeCount === 0 ? 0 : barWidthPct}%` }}
                      />
                    </div>

                    {/* Breakdown */}
                    <div className="flex items-center justify-between text-[9px] font-mono text-[#786F66] dark:text-[#94A3B8]">
                      <span>{week.wins}W {week.be > 0 ? `${week.be}BE ` : ''}{week.losses}L</span>
                      <span className="font-bold">{week.tradeCount > 0 ? `${week.winRate}%` : '--'}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* 6. Recent Trades & Mistakes / Cycle Breakdown (2-Column Grid) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 [content-visibility:auto] [contain-intrinsic-size:1px_380px]">
        {/* Left: Recent Trades Table */}
        <div className="bg-[#FAF6EE] dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl p-4 sm:p-5 shadow-2xs flex flex-col justify-between transition-colors">
          <div>
            <div className="flex items-center justify-between pb-3 border-b border-[#E7E0D6]/60 dark:border-[#242D3D]">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-[#DB9F35]" />
                <h4 className="text-xs font-bold text-[#1F1A16] dark:text-[#F0F4F8]">
                  Recent Executed Trades
                </h4>
              </div>
              <button
                type="button"
                onClick={() => navigate('journal')}
                className="text-xs font-bold text-[#DB9F35] hover:underline flex items-center gap-1 cursor-pointer"
              >
                <span>View All Journal</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            {recentTradesList.length === 0 ? (
              <div className="py-8 text-center text-xs text-[#786F66] dark:text-[#94A3B8]">
                No trades recorded yet. Log your trades in the Journal or sync from Vantage.
              </div>
            ) : (
              <div className="overflow-x-auto py-2 text-xs">
                <table className="w-full text-left">
                  <thead>
                    <tr className="text-[10px] font-bold text-[#786F66] dark:text-[#94A3B8] uppercase border-b border-[#E7E0D6]/60 dark:border-[#242D3D]">
                      <th className="pb-2">Pair</th>
                      <th className="pb-2">Type</th>
                      <th className="pb-2 text-center">R</th>
                      <th className="pb-2 text-right">P&L</th>
                      <th className="pb-2 text-right">Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E7E0D6]/40 dark:divide-[#242D3D]">
                    {recentTradesList.map((t) => (
                      <tr 
                        key={t.id ?? t.tradeNumber}
                        onClick={() => onSelectDate?.(t.date)}
                        className="hover:bg-[#F2ECE0]/60 dark:hover:bg-[#1C2331]/60 transition-colors cursor-pointer"
                      >
                        <td className="py-2 font-bold font-mono text-[#1F1A16] dark:text-[#F0F4F8]">{t.pair}</td>
                        <td className="py-2">
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            t.order === 'BUY'
                              ? 'bg-[#E8F8EE] dark:bg-[#132A1C] text-[#15803D] dark:text-[#34D399]'
                              : 'bg-[#FEECEB] dark:bg-[#321B1B] text-[#DC2626] dark:text-[#F87171]'
                          }`}>
                            {t.order}
                          </span>
                        </td>
                        <td className={`py-2 text-center font-bold font-mono ${
                          (t.rMultiple || 0) >= 0 ? 'text-[#10B981]' : 'text-[#DC2626]'
                        }`}>
                          {(t.rMultiple || 0) >= 0 ? `+${t.rMultiple}R` : `${t.rMultiple}R`}
                        </td>
                        <td className={`py-2 text-right font-bold font-mono ${
                          (t.pnl || 0) >= 0 ? 'text-[#10B981]' : 'text-[#DC2626]'
                        }`}>
                          {(t.pnl || 0) >= 0 ? `+${currSymbol}${(t.pnl || 0).toFixed(2)}` : `-${currSymbol}${Math.abs(t.pnl || 0).toFixed(2)}`}
                        </td>
                        <td className="py-2 text-right text-[11px] font-mono text-[#786F66] dark:text-[#94A3B8]">
                          {t.time || '10:00'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Right: Monthly Cycle & Mistakes / Insights */}
        <div className="bg-[#FAF6EE] dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl p-4 sm:p-5 shadow-2xs flex flex-col justify-between transition-colors">
          <div>
            <div className="flex items-center justify-between pb-3 border-b border-[#E7E0D6]/60 dark:border-[#242D3D]">
              <div className="flex items-center gap-2">
                <Lightbulb className="w-4 h-4 text-[#DB9F35]" />
                <h4 className="text-xs font-bold text-[#1F1A16] dark:text-[#F0F4F8]">
                  Monthly Discipline &amp; Leaks
                </h4>
              </div>
              <button
                type="button"
                onClick={() => navigate('analytics')}
                className="text-xs font-bold text-[#DB9F35] hover:underline flex items-center gap-1 cursor-pointer"
              >
                <span>Analytics</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            {/* Circular Progress & Days Breakdown */}
            <div className="flex items-center gap-4 py-3">
              <div className="relative w-16 h-16 shrink-0 flex items-center justify-center">
                <svg className="w-16 h-16 -rotate-90" viewBox="0 0 36 36">
                  <path className="text-[#E7E0D6] dark:text-[#242D3D]" stroke="currentColor" strokeWidth="3.5" fill="none" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" />
                  <path className="text-[#10B981]" stroke="currentColor" strokeWidth="3.5" strokeDasharray={`${cycleProgress.percent}, 100`} strokeLinecap="round" fill="none" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" />
                </svg>
                <div className="absolute text-center">
                  <span className="text-xs font-black text-[#1F1A16] dark:text-[#F0F4F8] leading-none block">
                    {cycleProgress.percent}%
                  </span>
                  <span className="text-[8px] text-[#786F66] dark:text-[#94A3B8] font-mono leading-none block mt-0.5">
                    {cycleProgress.totalDaysPassed}/{cycleProgress.daysInMonth}d
                  </span>
                </div>
              </div>

              <div className="space-y-1 flex-1 text-xs">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-[#786F66] dark:text-[#94A3B8]">
                    <span className="w-2 h-2 rounded-full bg-[#10B981]" /> Profitable Days
                  </span>
                  <span className="font-bold text-[#10B981] font-mono">{cycleProgress.profitableDays}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-[#786F66] dark:text-[#94A3B8]">
                    <span className="w-2 h-2 rounded-full bg-[#DC2626]" /> Losing Days
                  </span>
                  <span className="font-bold text-[#DC2626] font-mono">{cycleProgress.losingDays}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-[#786F66] dark:text-[#94A3B8]">
                    <span className="w-2 h-2 rounded-full bg-[#DB9F35]" /> Break Even
                  </span>
                  <span className="font-bold text-[#786F66] dark:text-[#94A3B8] font-mono">{cycleProgress.beDays}</span>
                </div>
              </div>
            </div>

            {/* Focus This Week Highlight Callout */}
            <div className="mt-2 p-3 rounded-xl bg-[#FAF2E6] dark:bg-[#1A2230] border border-[#E8DCC8] dark:border-[#2E384D] flex items-start gap-2 text-xs">
              <Target className="w-4 h-4 text-[#DB9F35] shrink-0 mt-0.5" />
              <div>
                <span className="font-bold text-[#1F1A16] dark:text-[#F0F4F8] block text-[11px]">
                  Focus Target
                </span>
                <p className="text-[10px] text-[#786F66] dark:text-[#94A3B8] mt-0.5 leading-snug">
                  Strict 0.01 lot ceiling &amp; avoid impulsive entries around 11:00 or high-impact news spikes.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 6. Footer */}
      <footer className="pt-4 border-t border-[#E7E0D6] dark:border-[#242D3D] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#786F66] dark:text-[#94A3B8] transition-colors [content-visibility:auto]">
        <div className="flex items-center gap-2">
          <span className="font-bold text-[#1F1A16] dark:text-[#F0F4F8]">TradeFlow</span>
          <span>|</span>
          <span>Trade Better. Be Better.</span>
        </div>
        <div className="font-mono text-[10px]">
          Last updated: {new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}, {new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </div>
      </footer>

      {/* Quick Edit Starting Balance Modal */}
      {isEditStartedOpen && (
        <div 
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-fade-in"
          onClick={() => setIsEditStartedOpen(false)}
        >
          <div 
            className="bg-white dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl p-5 max-w-sm w-full shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-2 border-b border-[#E7E0D6] dark:border-[#242D3D]">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-[#FAF2E6] dark:bg-[#1C2331] text-[#DB9F35] flex items-center justify-center">
                  <Landmark className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-[#1F1A16] dark:text-[#F0F4F8]">Update Starting Balance</h3>
                  <p className="text-[10px] text-[#786F66] dark:text-[#94A3B8]">Manual starting capital</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsEditStartedOpen(false)}
                className="text-[#786F66] hover:text-[#1F1A16] dark:hover:text-[#F0F4F8] p-1 rounded-lg hover:bg-[#FAF7F2] dark:hover:bg-[#1A2230] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const num = parseFloat(startedInput);
                if (isNaN(num) || num <= 0) return;
                setIsSavingStarted(true);
                try {
                  if (userId) {
                    await settingsApi.save(userId, { ...settings, initialCapital: num });
                  }
                  onSettingsUpdated?.();
                  setIsEditStartedOpen(false);
                } catch (err) {
                  console.error('Failed to update started balance:', err);
                } finally {
                  setIsSavingStarted(false);
                }
              }}
              className="space-y-4"
            >
              <div className="space-y-1.5">
                <label className="text-[11px] font-semibold text-[#786F66] dark:text-[#94A3B8] uppercase block">
                  Starting Balance ({currSymbol})
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-2.5 font-mono text-sm text-[#786F66]">{currSymbol}</span>
                  <input
                    type="number"
                    step="0.01"
                    value={startedInput}
                    onChange={(e) => setStartedInput(e.target.value)}
                    className="w-full pl-8 pr-3 py-2 bg-[#FAF7F2] dark:bg-[#0E121B] border border-[#E7E0D6] dark:border-[#242D3D] rounded-xl text-base font-black font-mono text-[#1F1A16] dark:text-[#F0F4F8] focus:border-[#DB9F35] outline-none"
                    placeholder="e.g. 100.00"
                    autoFocus
                  />
                </div>
                <p className="text-[10px] text-[#786F66] dark:text-[#94A3B8]">
                  Used for strategy simulations, risk limits and unsynced accounts. Changing this does not change Vantage funding or trading P&amp;L.
                </p>
              </div>

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setIsEditStartedOpen(false)}
                  className="flex-1 py-2 rounded-xl border border-[#E7E0D6] dark:border-[#242D3D] text-xs font-semibold text-[#786F66] dark:text-[#94A3B8] hover:bg-[#FAF7F2] dark:hover:bg-[#1A2230] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingStarted}
                  className="flex-1 py-2 rounded-xl bg-[#DB9F35] hover:bg-[#C28B2B] text-white text-xs font-bold shadow-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isSavingStarted ? 'Saving...' : 'Save Balance'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
});
