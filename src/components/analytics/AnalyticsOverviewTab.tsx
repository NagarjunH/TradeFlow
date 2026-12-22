import React from 'react';
import { EquityChart } from '../EquityChart';
import {
  TrendingUp,
  TrendingDown,
  Percent,
  ShieldCheck,
  Award,
  Zap,
  Target,
  ArrowRight,
  Flame,
  AlertTriangle,
} from 'lucide-react';
import type { FullIntelligenceReport } from '../../services/analyticsService';
import type { AppSettings } from '../../db/db';

interface AnalyticsOverviewTabProps {
  report: FullIntelligenceReport;
  settings: AppSettings;
}

export const AnalyticsOverviewTab: React.FC<AnalyticsOverviewTabProps> = ({
  report,
  settings,
}) => {
  const { core, equityCurve, mode, excludedViolationsCount } = report;
  const currSymbol = settings?.currency === 'USD' ? '$' : '₹';
  return (
    <div className="space-y-5 animate-fade-in">
      {/* Strategy Mode Notification Banner */}
      {mode === 'STRATEGY' && (
        <div className="p-3.5 rounded-2xl bg-[#E8F8EE] dark:bg-[#132A1C] border border-[#10B981]/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
          <div className="flex items-start gap-2.5">
            <Zap className="w-5 h-5 text-[#10B981] shrink-0 mt-0.5" />
            <div className="text-xs">
              <span className="font-bold text-[#15803D] dark:text-[#34D399]">
                Strategy Only Diagnostics Active:
              </span>{' '}
              <span className="text-[#1F1A16] dark:text-[#CBD5E1]">
                Excludes {excludedViolationsCount} flagged trades from this simulation.
              </span>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-full text-xs font-black bg-[#10B981] text-[#052E16] shrink-0 self-start sm:self-auto font-mono">
            Strategy P&amp;L {core.netPnl >= 0 ? "+" : "-"}{currSymbol}{Math.abs(core.netPnl).toFixed(2)}
          </span>
        </div>
      )}

      {/* 1. Core 6 KPI Hero Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {/* KPI 1: Net P&L */}
        <div className="bg-[#FAF6EE] dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl p-4 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold text-[#786F66] dark:text-[#94A3B8] uppercase tracking-wider">
              {mode === 'STRATEGY' ? 'Strategy P&L' : 'Actual P&L'}
            </span>
            <div
              className={`w-6 h-6 rounded-lg ${
                core.netPnl >= 0
                  ? 'bg-[#E8F8EE] dark:bg-[#132A1C] text-[#15803D] dark:text-[#34D399]'
                  : 'bg-[#FEECEB] dark:bg-[#321B1B] text-[#DC2626] dark:text-[#F87171]'
              } flex items-center justify-center`}
            >
              {core.netPnl >= 0 ? <TrendingUp className="w-3.5 h-3.5" /> : <TrendingDown className="w-3.5 h-3.5" />}
            </div>
          </div>
          <div className="mt-2.5">
            <div
              className={`text-xl sm:text-2xl font-black font-mono tracking-tight ${
                core.netPnl >= 0
                  ? 'text-[#15803D] dark:text-[#34D399]'
                  : 'text-[#DC2626] dark:text-[#F87171]'
              }`}
            >
              {core.netPnl >= 0 ? '+' : '-'}
              {currSymbol}
              {Math.abs(core.netPnl).toFixed(2)}
            </div>
            <div className="text-[11px] font-semibold text-[#786F66] dark:text-[#94A3B8] mt-1 font-mono">
              {core.totalTrades} closed trades
            </div>
          </div>
        </div>

        {/* KPI 2: Win Rate */}
        <div className="bg-[#FAF6EE] dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl p-4 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold text-[#786F66] dark:text-[#94A3B8] uppercase tracking-wider">
              Win Rate
            </span>
            <div className="w-6 h-6 rounded-lg bg-[#FAF2E6] dark:bg-[#1C2331] text-[#DB9F35] flex items-center justify-center">
              <Percent className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="mt-2.5">
            <div className="text-xl sm:text-2xl font-black font-mono text-[#1F1A16] dark:text-[#F0F4F8] tracking-tight">
              {core.winRate.toFixed(1)}%
            </div>
            <div className="text-[11px] font-semibold text-[#786F66] dark:text-[#94A3B8] mt-1 font-mono">
              {core.winningTrades}W · {core.losingTrades}L · {core.breakEvenTrades}BE
            </div>
          </div>
        </div>

        {/* KPI 3: Profit Factor */}
        <div className="bg-[#FAF6EE] dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl p-4 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold text-[#786F66] dark:text-[#94A3B8] uppercase tracking-wider">
              Profit Factor
            </span>
            <div className="w-6 h-6 rounded-lg bg-[#FAF2E6] dark:bg-[#1C2331] text-[#DB9F35] flex items-center justify-center">
              <Award className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="mt-2.5">
            <div
              className={`text-xl sm:text-2xl font-black font-mono tracking-tight ${
                core.profitFactor >= 1.2
                  ? 'text-[#15803D] dark:text-[#34D399]'
                  : core.profitFactor >= 1.0
                  ? 'text-[#DB9F35]'
                  : 'text-[#DC2626] dark:text-[#F87171]'
              }`}
            >
              {core.profitFactor === Infinity ? '∞' : core.profitFactor.toFixed(2)}
            </div>
            <div className="text-[11px] font-semibold text-[#786F66] dark:text-[#94A3B8] mt-1 font-mono">
              +${core.grossProfit.toFixed(2)} / -${core.grossLoss.toFixed(2)}
            </div>
          </div>
        </div>

        {/* KPI 4: Expectancy */}
        <div className="bg-[#FAF6EE] dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl p-4 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold text-[#786F66] dark:text-[#94A3B8] uppercase tracking-wider">
              Expectancy
            </span>
            <div className="w-6 h-6 rounded-lg bg-[#FAF2E6] dark:bg-[#1C2331] text-[#DB9F35] flex items-center justify-center">
              <Target className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="mt-2.5">
            <div
              className={`text-xl sm:text-2xl font-black font-mono tracking-tight ${
                core.expectancy >= 0
                  ? 'text-[#15803D] dark:text-[#34D399]'
                  : 'text-[#DC2626] dark:text-[#F87171]'
              }`}
            >
              {core.expectancy >= 0 ? '+' : '-'}
              {currSymbol}
              {Math.abs(core.expectancy).toFixed(2)}
            </div>
            <div className="text-[11px] font-semibold text-[#786F66] dark:text-[#94A3B8] mt-1 font-mono">
              Avg per trade ({core.expectancyR >= 0 ? '+' : ''}{core.expectancyR.toFixed(2)}R)
            </div>
          </div>
        </div>

        {/* KPI 5: Payoff Ratio */}
        <div className="bg-[#FAF6EE] dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl p-4 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold text-[#786F66] dark:text-[#94A3B8] uppercase tracking-wider">
              Payoff Ratio
            </span>
            <div className="w-6 h-6 rounded-lg bg-[#FAF2E6] dark:bg-[#1C2331] text-[#DB9F35] flex items-center justify-center">
              <ArrowRight className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="mt-2.5">
            <div className="text-xl sm:text-2xl font-black font-mono text-[#1F1A16] dark:text-[#F0F4F8] tracking-tight">
              {core.payoffRatio.toFixed(2)}x
            </div>
            <div className="text-[11px] font-semibold text-[#786F66] dark:text-[#94A3B8] mt-1 font-mono">
              +${core.avgWin.toFixed(2)} / -${core.avgLoss.toFixed(2)}
            </div>
          </div>
        </div>

        {/* KPI 6: Max Drawdown */}
        <div className="bg-[#FAF6EE] dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl p-4 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold text-[#786F66] dark:text-[#94A3B8] uppercase tracking-wider">
              Max Drawdown
            </span>
            <div className="w-6 h-6 rounded-lg bg-[#FEECEB] dark:bg-[#321B1B] text-[#DC2626] dark:text-[#F87171] flex items-center justify-center">
              <AlertTriangle className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="mt-2.5">
            <div className="text-xl sm:text-2xl font-black font-mono text-[#DC2626] dark:text-[#F87171] tracking-tight">
              -{currSymbol}{core.maxDrawdownUsd.toFixed(2)}
            </div>
            <div className="text-[11px] font-semibold text-[#786F66] dark:text-[#94A3B8] mt-1 font-mono">
              Peak decline ({core.maxDrawdownPercent.toFixed(1)}%)
            </div>
          </div>
        </div>
      </div>

      <EquityChart points={equityCurve} currency={settings.currency}
        title={mode === 'STRATEGY' ? 'Strategy simulation' : 'Selected trades'}
        description={mode === 'STRATEGY' ? 'Manual starting capital with flagged trades excluded.' : 'Reconstructed opening balance plus P&L from the selected trades.'} />

      {/* 3. Streaks & Discipline Matrix */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div className="bg-[#FAF6EE] dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl p-4 shadow-2xs flex items-center justify-between">
          <div>
            <span className="text-[10px] font-bold text-[#786F66] dark:text-[#94A3B8] uppercase tracking-wider">
              Max Winning Streak
            </span>
            <div className="text-2xl font-black font-mono text-[#10B981] mt-1">
              {core.maxWinStreak} <span className="text-xs font-semibold text-[#786F66] dark:text-[#94A3B8]">trades in a row</span>
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-[#E8F8EE] dark:bg-[#132A1C] text-[#10B981] flex items-center justify-center">
            <Flame className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-[#FAF6EE] dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl p-4 shadow-2xs flex items-center justify-between">
          <div>
            <span className="text-[10px] font-bold text-[#786F66] dark:text-[#94A3B8] uppercase tracking-wider">
              Max Losing Streak
            </span>
            <div className="text-2xl font-black font-mono text-[#DC2626] mt-1">
              {core.maxLossStreak} <span className="text-xs font-semibold text-[#786F66] dark:text-[#94A3B8]">trades in a row</span>
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-[#FEECEB] dark:bg-[#321B1B] text-[#DC2626] flex items-center justify-center">
            <AlertTriangle className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-[#FAF6EE] dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl p-4 shadow-2xs flex items-center justify-between">
          <div>
            <span className="text-[10px] font-bold text-[#786F66] dark:text-[#94A3B8] uppercase tracking-wider">
              Current Run
            </span>
            <div className="text-2xl font-black font-mono text-[#1F1A16] dark:text-[#F0F4F8] mt-1">
              {core.currentStreak.count}{' '}
              <span className={`text-xs font-bold ${core.currentStreak.type === 'WIN' ? 'text-[#10B981]' : 'text-[#DC2626]'}`}>
                {core.currentStreak.type === 'WIN' ? 'WINS' : core.currentStreak.type === 'LOSS' ? 'LOSSES' : 'FLAT'}
              </span>
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-[#FAF2E6] dark:bg-[#1C2331] text-[#DB9F35] flex items-center justify-center">
            <ShieldCheck className="w-5 h-5" />
          </div>
        </div>
      </div>
    </div>
  );
};
