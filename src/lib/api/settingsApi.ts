import { readFunding } from '../../utils/funding';
// ============================================================
// TradeFlow — Supabase Settings API
// ============================================================
import { supabase } from '../supabase';
import { db as activeDb, LOCAL_ID, defaultSettings, type AppSettings } from '../../db/db';

function localFunding(userId: string, currency: string) {
  try {
    const raw = localStorage.getItem('tradeflow:funding:' + userId);
    const snapshot = raw && readFunding(JSON.parse(raw), currency);
    return snapshot ? { ...snapshot, localOnly: true } : undefined;
  } catch (error) {
    console.warn('Cannot read local Vantage funding', error);
    return undefined;
  }
}

export const settingsApi = {
  /** Read immediately from local Dexie (<50ms) */
  async getLocal(): Promise<AppSettings> {
    const db = activeDb;
    try {
      const s = await db.settings.get('settings');
      return s || defaultSettings;
    } catch {
      return defaultSettings;
    }
  },

  async get(userId: string): Promise<AppSettings | null> {
    const db = activeDb;
    try {
      const [profileRes, settingsRes] = (await Promise.all([
        supabase.from('profiles').select('*').eq('id', userId).single(),
        supabase.from('user_settings').select('*').eq('user_id', userId).single(),
      ])) as [any, any]; // eslint-disable-line @typescript-eslint/no-explicit-any

      if (profileRes.error || !profileRes.data) return await this.getLocal();

      const s = settingsRes.data;
      const p = profileRes.data;

      const cached = await db.settings.get("settings");
      const balances = {
        funding: readFunding(p.vantage_funding, p.base_currency) ?? localFunding(userId, p.base_currency),
        brokerBalanceAt: p.vantage_balance_at ?? undefined,
        currentBalance: Number(p.current_balance),
        initialCapital: Number(p.initial_capital),
        currency: p.base_currency as AppSettings["currency"],
      };
      if (settingsRes.error || !s) {
        if (settingsRes.error) console.warn('Using cached preferences', settingsRes.error.message);
        const snapshot = { ...(cached ?? defaultSettings), ...balances };
        await db.settings.put(snapshot);
        return snapshot;
      }
      const mapped: AppSettings = {
        ...balances,
        id: 'settings',
        defaultPair: s.default_pair,
        defaultLot: Number(s.default_lot),
        riskPerTradePercent: Number(s.risk_per_trade),
        dailyLossLimitR: Number(s.daily_loss_limit_r),
        dailyTradesLimit: Math.min(5, Math.max(1, Number((s as any)?.daily_trades_limit || (s as any)?.dailyTradesLimit) || cached?.dailyTradesLimit || 5)),
        protectionMode: s.protection_mode as AppSettings['protectionMode'],
        defaultSession: s.default_session as AppSettings['defaultSession'],
        theme: 'Dark',
      };

      try {
        await db.settings.put(mapped);
      } catch (error) { console.warn('Settings cache refresh failed', error); }

      return mapped;
    } catch (err) {
      console.warn('[settingsApi] Cloud get failed, falling back to local DB:', err);
      return await this.getLocal();
    }
  },

  async save(userId: string, settings: AppSettings): Promise<void> {
    const db = activeDb;
    await db.settings.put(settings);
    if (userId === LOCAL_ID) return;

    const [profileErr, settingsErr] = await Promise.all([
      supabase
        .from('profiles')
        .upsert({
          id: userId,
          base_currency: settings.currency,
          initial_capital: settings.initialCapital,
        } as never, { onConflict: 'id' })
        .then(({ error }) => error),
      supabase
        .from('user_settings')
        .upsert({
          user_id: userId,
          risk_per_trade: settings.riskPerTradePercent,
          daily_loss_limit_r: settings.dailyLossLimitR,
          daily_trades_limit: settings.dailyTradesLimit ?? 5,
          protection_mode: settings.protectionMode,
          default_pair: settings.defaultPair,
          default_lot: settings.defaultLot,
          default_session: settings.defaultSession,
          updated_at: new Date().toISOString(),
        } as never, { onConflict: 'user_id' })
        .then(({ error }) => error),
    ]);

    if (profileErr) throw profileErr;
    if (settingsErr?.code === 'PGRST204' && settingsErr.message.includes('daily_trades_limit')) {
      // Support existing installations until the migration has been applied.
      console.warn('Daily cap is local until the daily_trades_limit migration is applied.');
      const { error } = await supabase.from('user_settings').upsert({
        user_id: userId, risk_per_trade: settings.riskPerTradePercent,
        daily_loss_limit_r: settings.dailyLossLimitR, protection_mode: settings.protectionMode,
        default_pair: settings.defaultPair, default_lot: settings.defaultLot,
        default_session: settings.defaultSession, updated_at: new Date().toISOString(),
      } as never, { onConflict: 'user_id' });
      if (error) throw error;
    } else if (settingsErr) throw settingsErr;
  },
};
