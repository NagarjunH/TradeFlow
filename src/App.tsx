import { useState, useEffect, useCallback, useMemo, useRef, lazy, Suspense } from 'react';
import { ThemeProvider } from './contexts/ThemeContext';
import { useAuth } from './contexts/useAuth';
import { AuthProvider } from './contexts/AuthContext';
import { AuthPage } from './components/AuthPage';
import { supabase } from './lib/supabase';
import { tradesApi } from './lib/api/tradesApi';
import { dailyApi } from './lib/api/dailyApi';
import { settingsApi } from './lib/api/settingsApi';
import { defaultSettings, type Trade, type DayRecord, type AppSettings } from './db/db';
import { getDayStatus, calculatePerformance, generateEquityCurve } from './utils/TradingEngine';

import { Sidebar } from './components/Sidebar';
import { TopHeader } from './components/TopHeader';
import { getLocalDateIso } from './utils/localDate';
import type { TabType } from './components/Navbar';
import { DashboardView } from './components/DashboardView';

// ─── Code-Split Secondary Views & Modals (loaded on-demand) ─────────────────
const JournalView = lazy(() => import('./components/JournalView').then((m) => ({ default: m.JournalView })));
const NHCycleView = lazy(() => import('./components/NHCycleView').then((m) => ({ default: m.NHCycleView })));
const EquityChart = lazy(() => import('./components/EquityChart').then((m) => ({ default: m.EquityChart })));
const AnalyticsView = lazy(() => import('./components/AnalyticsView').then((m) => ({ default: m.AnalyticsView })));
const NotesView = lazy(() => import('./components/NotesView').then((m) => ({ default: m.NotesView })));
const SettingsView = lazy(() => import('./components/SettingsView').then((m) => ({ default: m.SettingsView })));
const EconomicCalendarView = lazy(() => import('./components/EconomicCalendarView').then((m) => ({ default: m.EconomicCalendarView })));
const QuickTradeModal = lazy(() => import('./components/QuickTradeModal').then((m) => ({ default: m.QuickTradeModal })));
const TradingRulesView = lazy(() => import('./components/TradingRulesView').then(m => ({ default: m.TradingRulesView })));
const DailyCloseModal = lazy(() => import('./components/DailyCloseModal').then((m) => ({ default: m.DailyCloseModal })));
const ImageViewerModal = lazy(() => import('./components/ImageViewerModal').then((m) => ({ default: m.ImageViewerModal })));
const VantageSyncModal = lazy(() => import('./components/VantageSyncModal').then((m) => ({ default: m.VantageSyncModal })));

function TabSkeleton() {
  return (
    <div className="space-y-4 animate-pulse">
      <div className="h-8 bg-[#FAF6EE] dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl w-44" />
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="h-28 bg-[#FAF6EE] dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl" />
        <div className="h-28 bg-[#FAF6EE] dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl" />
        <div className="h-28 bg-[#FAF6EE] dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl" />
      </div>
      <div className="h-64 bg-[#FAF6EE] dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl" />
    </div>
  );
}

// ─── Inner app (only renders when user is logged in) ───────────────────────
function AppInner() {
  const { user, signOut } = useAuth();

  const [currentTab, setCurrentTab] = useState<TabType>('dashboard');
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [isQuickTradeOpen, setIsQuickTradeOpen] = useState(false);
  const [quickTradeInitialDate, setQuickTradeInitialDate] = useState<string | undefined>(undefined);
  const [editTrade, setEditTrade] = useState<Trade | null>(null);
  const [isDailyCloseOpen, setIsDailyCloseOpen] = useState(false);
  const [isVantageSyncOpen, setIsVantageSyncOpen] = useState(false);
  const [imageModal, setImageModal] = useState<{ isOpen: boolean; url: string; title?: string }>({
    isOpen: false,
    url: '',
    title: '',
  });
  const [journalDateFilter, setJournalDateFilter] = useState<string | undefined>(undefined);
  const [isManualDateSelected, setIsManualDateSelected] = useState<boolean>(false);
  const [systemDate, setSystemDate] = useState<string>(() => getLocalDateIso());

  // Automatically keep systemDate updated with current local time when in Live Mode
  useEffect(() => {
    const syncWithLocalClock = () => {
      if (!isManualDateSelected) {
        const todayStr = getLocalDateIso();
        setSystemDate((prev) => (prev !== todayStr ? todayStr : prev));
      }
    };
    syncWithLocalClock();
    const interval = setInterval(syncWithLocalClock, 3000);
    return () => clearInterval(interval);
  }, [isManualDateSelected]);

  // ── Cloud & Local data state (SWR reactive data) ──────────────────────
  const [trades, setTrades] = useState<Trade[]>([]);
  const [days, setDays] = useState<DayRecord[]>([]);
  const [settings, setSettings] = useState<AppSettings>(defaultSettings);
  const [isSyncing, setIsSyncing] = useState(false);
  const loadVersion = useRef(0);
  const lastCloudSyncRef = useRef<number>(0);

  // Load all data with Stale-While-Revalidate:
  // 1. Instant local read (<50ms)
  // 2. Silent cloud fetch in background (smartly throttled to 45s unless forced)
  const loadAllData = useCallback((force = false, signal?: AbortSignal) => {
    const version = ++loadVersion.current;
    // Step 1: Fast local read
    return Promise.all([
      tradesApi.getLocal(),
      dailyApi.getLocal(),
      settingsApi.getLocal(),
    ]).catch(error => {
      console.warn('[TradeFlow] Local cache load warning:', error);
      return null;
    }).then(async local => {
      if (signal?.aborted || version !== loadVersion.current || !user) return;
      if (local) {
        setTrades(local[0]);
        setDays(local[1]);
        setSettings(local[2]);
      }
      if (user.id === '00000000-0000-0000-0000-000000000000') return;

      const now = Date.now();
      // If recently synced from cloud within 45s, skip redundant roundtrip unless forced
      if (!force && now - lastCloudSyncRef.current < 45000) {
        setIsSyncing(false);
        return;
      }

      // Step 2: Background cloud sync
      setIsSyncing(true);
      lastCloudSyncRef.current = now;
      try {
        const [tradesRes, daysRes, settingsRes] = await Promise.allSettled([
          tradesApi.getAll(),
          dailyApi.getAll(),
          settingsApi.get(user.id),
        ]);

        if (signal?.aborted || loadVersion.current !== version) return;
        if (tradesRes.status === 'fulfilled' && tradesRes.value) {
          setTrades(tradesRes.value);
        }
        if (daysRes.status === 'fulfilled' && daysRes.value) {
          setDays(daysRes.value);
        }
        if (settingsRes.status === 'fulfilled' && settingsRes.value) {
          setSettings(settingsRes.value);
        }
      } catch (err) {
        console.error('[TradeFlow] Cloud sync warning:', err);
      } finally {
        if (!signal?.aborted && version === loadVersion.current) setIsSyncing(false);
      }
    });
  }, [user]);

  useEffect(() => {
    const controller = new AbortController();
    void loadAllData(true, controller.signal);
    return () => controller.abort();
  }, [loadAllData]);

  useEffect(() => {
    const handleBrokerSync = () => {
      loadAllData(true);
    };
    window.addEventListener('tradeflow:broker-synced', handleBrokerSync);

    if (!user?.id || user.id === '00000000-0000-0000-0000-000000000000') {
      return () => {
        window.removeEventListener('tradeflow:broker-synced', handleBrokerSync);
      };
    }

    const tradesChannel = supabase
      .channel(`tradeflow-trades-sync-${user.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'trades', filter: `user_id=eq.${user.id}` },
        () => {
          loadAllData(true);
        }
      )
      .subscribe();

    const profilesChannel = supabase
      .channel(`tradeflow-profiles-sync-${user.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'profiles', filter: `id=eq.${user.id}` },
        () => {
          loadAllData(true);
        }
      )
      .subscribe();

    return () => {
      window.removeEventListener('tradeflow:broker-synced', handleBrokerSync);
      supabase.removeChannel(tradesChannel);
      supabase.removeChannel(profilesChannel);
    };
  }, [loadAllData, user?.id]);

  // Keyboard shortcut: N = quick trade
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        (e.key === 'n' || e.key === 'N') &&
        !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat &&
        !(e.target instanceof HTMLElement && e.target.isContentEditable) &&
        !isQuickTradeOpen &&
        !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement)
      ) {
        e.preventDefault();
        setEditTrade(null);
        setIsQuickTradeOpen(true);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isQuickTradeOpen]);

  const handleSelectDateForJournal = (dateStr: string) => {
    setSystemDate(dateStr);
    setJournalDateFilter(dateStr);
    setCurrentTab('journal');
  };

  const handleEditTrade = (trade: Trade) => {
    setEditTrade(trade);
    setIsQuickTradeOpen(true);
  };

  const handleDeleteTrade = async (trade: Trade) => {
    const tradeId = trade.id;
    const tradeUuid = (trade as any)._uuid;

    // Optimistically remove from state
    setTrades((prev) => prev.filter((t) => t.id !== tradeId && (!tradeUuid || (t as any)._uuid !== tradeUuid)));

    try {
      if (tradeUuid) {
        await tradesApi.delete(tradeUuid);
      } else if (tradeId) {
        await tradesApi.delete(String(tradeId));
      }
    } catch (err) {
      console.error('[TradeFlow] Failed to delete trade:', err);
      await loadAllData(true);
      window.alert('Trade delete failed. Check your connection and retry.');
    }
  };

  const handleUpdateTrade = async (uuid: string, updates: Partial<Trade>) => {
    // Optimistically update state
    setTrades((prev) =>
      prev.map((t) =>
        (t as any)._uuid === uuid || String(t.id) === uuid ? { ...t, ...updates } : t
      )
    );

    try {
      await tradesApi.update(uuid, updates);
    } catch (err) {
      console.error('[TradeFlow] Failed to update trade:', err);
      await loadAllData(true);
      window.alert('Trade update failed. Check your connection and retry.');
    }
  };

  const handleViewImage = (url: string, title?: string) => {
    setImageModal({ isOpen: true, url, title });
  };

  const handleOpenQuickTradeForDate = useCallback((dateStr: string) => {
    setEditTrade(null);
    setQuickTradeInitialDate(dateStr);
    setIsQuickTradeOpen(true);
  }, []);

  // Idle prefetch secondary views so tab switches happen with 0ms network latency
  useEffect(() => {
    const timer = setTimeout(() => {
      import('./components/NHCycleView');
      import('./components/JournalView');
      import('./components/EconomicCalendarView');
    }, 1200);
    return () => clearTimeout(timer);
  }, []);

  // Performance computations (Memoized to prevent CPU lag on every render)
  const perf = useMemo(() => calculatePerformance(trades, settings), [trades, settings]);
  const dayStatus = useMemo(() => getDayStatus(systemDate, trades, settings), [systemDate, trades, settings]);
  const equityPoints = useMemo(() => generateEquityCurve(trades, settings), [trades, settings]);
  const isDayClosedToday = useMemo(() => days.some((d) => d.date === systemDate && d.isDayClosed), [days, systemDate]);

  return (
    <div className="flex h-screen bg-[#F6F1EA] dark:bg-[#0B0E14] text-[#1F1A16] dark:text-[#F0F4F8] transition-colors overflow-hidden">
      
      {/* 1. Permanent Desktop & Slide-out Mobile Sidebar */}
      <Sidebar
        currentTab={currentTab}
        onTabChange={(tab) => {
          setCurrentTab(tab);
        }}
        isOpen={isMobileSidebarOpen}
        onClose={() => setIsMobileSidebarOpen(false)}
      />

      {/* 2. Main Work Area */}
      <div className="flex-1 flex flex-col min-w-0 overflow-x-hidden">
        <TopHeader
          currentDate={systemDate}
          onDateChange={(newDate, isLive) => {
            const todayStr = getLocalDateIso();
            const shouldBeLive = isLive || newDate === todayStr;
            setIsManualDateSelected(!shouldBeLive);
            setSystemDate(newDate);
            setJournalDateFilter(newDate);
          }}
          isLiveDate={!isManualDateSelected}
          dayStatus={dayStatus}
          isDayClosedToday={isDayClosedToday}
          onOpenQuickTrade={() => {
            setEditTrade(null);
            setIsQuickTradeOpen(true);
          }}
          onOpenDailyClose={() => setIsDailyCloseOpen(true)}
          userEmail={user?.email}
          onSignOut={signOut}
          onOpenMobileSidebar={() => setIsMobileSidebarOpen(true)}
          isSyncing={isSyncing}
          onNavigateToCalendar={() => setCurrentTab('calendar')}
        />

        <main className="flex-1 p-3 sm:p-6 lg:p-7 max-w-[1400px] w-full mx-auto">
          {currentTab === 'dashboard' && (
            <DashboardView
              trades={trades}
              days={days}
              settings={settings}
              selectedDate={systemDate}
              onSelectDate={(newDate) => {
                const todayStr = getLocalDateIso();
                setIsManualDateSelected(newDate !== todayStr);
                setSystemDate(newDate);
                setJournalDateFilter(newDate);
              }}
              onTabChange={setCurrentTab}
              onOpenQuickTrade={() => {
                setEditTrade(null);
                setIsQuickTradeOpen(true);
              }}
              userId={user?.id}
              onSettingsUpdated={loadAllData}
            />
          )}

          <Suspense fallback={<TabSkeleton />}>
            {currentTab === 'journal' && (
              <JournalView
                trades={trades}
                settings={settings}
                onEditTrade={handleEditTrade}
                onDeleteTrade={handleDeleteTrade}
                onUpdateTrade={handleUpdateTrade}
                onOpenQuickTrade={() => {
                  setEditTrade(null);
                  setIsQuickTradeOpen(true);
                }}
                onViewImage={handleViewImage}
                selectedDateFilter={journalDateFilter}
                onClearDateFilter={() => setJournalDateFilter(undefined)}
                onTabChange={setCurrentTab}
                onOpenVantageSync={() => setIsVantageSyncOpen(true)}
              />
            )}

            {currentTab === 'cycle' && (
              <NHCycleView
                trades={trades}
                days={days}
                settings={settings}
                onSelectDayForJournal={handleSelectDateForJournal}
                userId={user?.id}
                onDaysChange={setDays}
                onOpenQuickTradeForDate={handleOpenQuickTradeForDate}
              />
            )}

            {currentTab === 'notes' && (
              <NotesView
                trades={trades}
                settings={settings}
                selectedDate={systemDate}
                onSelectDateForJournal={handleSelectDateForJournal}
                onTabChange={setCurrentTab}
                userId={user?.id}
              />
            )}

            {currentTab === 'analytics' && (
              <div className="space-y-6">
                <AnalyticsView
                  trades={trades}
                  settings={settings}
                  selectedDate={systemDate}
                />
                <div className="bg-[#FAF6EE] dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl p-5 shadow-2xs transition-colors">
                  <EquityChart
                    points={equityPoints}
                    perf={perf}
                    currency={settings.currency}
                  />
                </div>
              </div>
            )}

            {currentTab === 'rules' && (
              <TradingRulesView key={systemDate} currentDate={systemDate} trades={trades} days={days}
                settings={settings} userId={user?.id} onRefresh={loadAllData}
                onDateChange={date => { setSystemDate(date); setIsManualDateSelected(true); }}
                onOpenDailyClose={() => setIsDailyCloseOpen(true)} />
            )}

            {currentTab === 'calendar' && (
              <EconomicCalendarView
                selectedDate={systemDate}
                onSelectDate={(newDate) => {
                  const todayStr = getLocalDateIso();
                  setIsManualDateSelected(newDate !== todayStr);
                  setSystemDate(newDate);
                  setJournalDateFilter(newDate);
                }}
              />
            )}

            {currentTab === 'settings' && (
              <SettingsView
                trades={trades} days={days}
                settings={settings}
                onSettingsUpdated={() => loadAllData(true)}
                userId={user?.id}
                userEmail={user?.email}
                onOpenVantageSync={() => setIsVantageSyncOpen(true)}
              />
            )}
          </Suspense>
        </main>
      </div>

      {/* 3. Global Lazy Modals */}
      <Suspense fallback={null}>
        {isQuickTradeOpen && (
          <QuickTradeModal
            key={editTrade?.id ?? "new"}
            isOpen={isQuickTradeOpen}
            onClose={() => {
              setIsQuickTradeOpen(false);
              setEditTrade(null);
              setQuickTradeInitialDate(undefined);
            }}
            trades={trades}
            settings={settings}
            onTradeSaved={() => {
              setIsQuickTradeOpen(false);
              setEditTrade(null);
              setQuickTradeInitialDate(undefined);
              loadAllData();
            }}
            editTrade={editTrade}
            userId={user?.id}
            onTradesChange={setTrades}
            initialDate={quickTradeInitialDate}
          />
        )}

        {isDailyCloseOpen && (
          <DailyCloseModal
            isOpen={isDailyCloseOpen}
            onClose={() => setIsDailyCloseOpen(false)}
            trades={trades}
            settings={settings}
            onDayClosed={() => {
              setIsDailyCloseOpen(false);
              loadAllData();
            }}
            userId={user?.id}
          />
        )}

        {imageModal.isOpen && (
          <ImageViewerModal
            isOpen={imageModal.isOpen}
            onClose={() => setImageModal({ isOpen: false, url: '', title: '' })}
            imageUrl={imageModal.url}
            title={imageModal.title}
          />
        )}

        {isVantageSyncOpen && (
          <VantageSyncModal
            isOpen={isVantageSyncOpen}
            onClose={() => setIsVantageSyncOpen(false)}
            trades={trades}
            userId={user?.id || '00000000-0000-0000-0000-000000000000'}
            settings={settings}
            onSyncComplete={() => loadAllData(true)}
          />
        )}
      </Suspense>
    </div>
  );
}

// ─── Root App with ThemeProvider & Auth Gate ────────────────────────────────
export function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <AuthGate />
      </AuthProvider>
    </ThemeProvider>
  );
}

function AuthGate() {
  const { user, isLoading, isPasswordRecovery, setIsPasswordRecovery } = useAuth();

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#F6F1EA] dark:bg-[#0B0E14] flex items-center justify-center font-mono text-sm transition-colors">
        <div className="flex items-center gap-3 text-[#1F1A16] dark:text-[#F0F4F8]">
          <span className="w-3 h-3 rounded-full bg-[#10B981] animate-ping" />
          <span className="font-bold">TRADEFLOW INITIALIZING...</span>
        </div>
      </div>
    );
  }

  return (
    <>
      {!user ? <AuthPage /> : <AppInner key={user.id} />}
      {isPasswordRecovery && (
        <SetNewPasswordModal onClose={() => setIsPasswordRecovery(false)} />
      )}
    </>
  );
}

function SetNewPasswordModal({ onClose }: { onClose: () => void }) {
  const [newPassword, setNewPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [isDone, setIsDone] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 6) {
      setErrorMsg('Password must be at least 6 characters.');
      return;
    }
    setIsSubmitting(true);
    setErrorMsg('');
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) {
        setErrorMsg(error.message);
      } else {
        setIsDone(true);
        setTimeout(() => {
          onClose();
          if (typeof window !== 'undefined') {
            window.history.replaceState(null, '', window.location.pathname);
          }
        }, 1500);
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to update password');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4 animate-fade-in">
      <div className="bg-[#FAF6EE] dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl max-w-sm w-full p-6 shadow-2xl text-[#1F1A16] dark:text-[#F0F4F8]">
        <h3 className="text-lg font-black tracking-tight">Set New Password</h3>
        <p className="text-xs text-[#786F66] dark:text-[#94A3B8] mt-1">
          Enter your new password to update your account.
        </p>
        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="New password (min. 6 chars)"
            required
            className="w-full px-3.5 py-2.5 bg-white dark:bg-[#0E121B] border border-[#E7E0D6] dark:border-[#242D3D] rounded-xl text-sm focus:border-[#10B981] outline-none"
          />
          {errorMsg && (
            <p className="text-xs text-[#DC2626] font-medium">{errorMsg}</p>
          )}
          {isDone && (
            <p className="text-xs text-[#10B981] font-bold">Password updated successfully! Redirecting...</p>
          )}
          <button
            type="submit"
            disabled={isSubmitting || isDone}
            className="w-full py-2.5 rounded-xl bg-[#10B981] hover:bg-[#059669] text-white text-xs font-bold transition-all disabled:opacity-50 cursor-pointer shadow-xs"
          >
            {isSubmitting ? 'Updating...' : 'Save New Password'}
          </button>
        </form>
      </div>
    </div>
  );
}

export default App;
