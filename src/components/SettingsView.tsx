import React, { useState, useEffect, useRef } from 'react';
import { 
  Settings as SettingsIcon, 
  Download, 
  Check, 
  Database,
  History,
  Trash2,
  AlertTriangle,
  X,
  Smartphone,
  CheckCircle2,
  Zap,
  Camera,
  Shield,
  Lock
} from 'lucide-react';
import { notesApi } from '../lib/api/notesApi';
import { LOCAL_ID, type Trade, type DayRecord, type AppSettings } from '../db/db';
import { auditApi } from '../lib/api/auditApi';
import { settingsApi } from '../lib/api/settingsApi';
import { supabase } from '../lib/supabase';
import { onInstallAvailabilityChange, promptPWAInstall } from '../registerServiceWorker';
import { 
  getStoredAvatar, 
  setStoredAvatar, 
  removeStoredAvatar, 
  subscribeAvatarChange, 
  compressImageToAvatar 
} from '../lib/avatarStorage';

interface SettingsViewProps {
  trades: Trade[];
  days: DayRecord[];
  settings: AppSettings;
  onSettingsUpdated: () => void;
  userId?: string;
  userEmail?: string;
  onOpenVantageSync?: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  trades, days, settings,
  onSettingsUpdated,
  userId,
  userEmail,
  onOpenVantageSync,
}) => {
  const [auditLogs, setAuditLogs] = useState<{ id: string; action: string; details: string; created_at: string }[]>([]);
  const [canInstall, setCanInstall] = useState(false);
  const [installSuccess, setInstallSuccess] = useState(false);

  // Profile Avatar state
  const [avatarUrl, setAvatarUrl] = useState<string | null>(getStoredAvatar());
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Daily Trade Cap state (Enforcing max 5 cap)
  const [pendingLimit, setPendingLimit] = useState<number | null>(null);
  const dailyLimit = pendingLimit ?? Math.min(5, Math.max(1, Number(settings.dailyTradesLimit) || 5));
  const [isSavingLimit, setIsSavingLimit] = useState(false);
  const [limitSavedMsg, setLimitSavedMsg] = useState(false);


  const handleUpdateDailyLimit = async (val: number) => {
    const capped = Math.min(5, Math.max(1, val));
    setPendingLimit(capped);
    setIsSavingLimit(true);
    try {
      const updated: AppSettings = { ...settings, dailyTradesLimit: capped };
      if (userId) {
        await settingsApi.save(userId, updated);
      } else {
        await settingsApi.getLocal();
      }
      setLimitSavedMsg(true);
      setTimeout(() => setLimitSavedMsg(false), 2000);
      await onSettingsUpdated();
    } catch (err) {
      console.error('Failed to update daily trades limit:', err);
    } finally {
      setPendingLimit(null);
      setIsSavingLimit(false);
    }
  };

  const userInitial = userEmail ? userEmail[0].toUpperCase() : 'T';

  useEffect(() => {
    return subscribeAvatarChange((url) => {
      setAvatarUrl(url);
    });
  }, []);

  const handlePhotoSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setIsUploadingPhoto(true);
      const dataUrl = await compressImageToAvatar(file, 200);
      setStoredAvatar(dataUrl);
    } catch (err) {
      console.error('Failed to upload profile photo:', err);
      alert('Could not process selected image. Please choose a valid image file.');
    } finally {
      setIsUploadingPhoto(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // Reset Modal state
  const [isResetModalOpen, setIsResetModalOpen] = useState(false);
  const [confirmEmail, setConfirmEmail] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [resetError, setResetError] = useState<string | null>(null);
  const [isResetting, setIsResetting] = useState(false);
  const [resetSuccess, setResetSuccess] = useState(false);

  useEffect(() => {
    return onInstallAvailabilityChange((avail) => {
      setCanInstall(avail);
    });
  }, []);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    auditApi.getRecent(userId, 15).then(logs => {
      if (!cancelled) setAuditLogs(logs);
    }).catch(error => console.error('Failed to load audit logs:', error));
    return () => { cancelled = true; };
  }, [settings, userId]);

  const handleExportBackup = () => {
    const backupData = {
      version: 3,
      exportedAt: new Date().toISOString(),
      appName: 'TradeFlow',
      settings, trades, days,
      notes: notesApi.getLocal(userId),
      note: 'Local snapshot. Remote screenshots are linked, not embedded.',
    };
    const blob = new Blob([JSON.stringify(backupData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const dateStr = new Date().toISOString().split('T')[0];
    link.href = url;
    link.download = `tradeflow-backup-${dateStr}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleExecuteReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userId) return;
    setResetError(null);
    setIsResetting(true);

    try {
      // 1. Re-authenticate user with entered Email and Password
      const { data: authData, error: authErr } = await supabase.auth.signInWithPassword({
        email: confirmEmail.trim(),
        password: confirmPassword,
      });

      if (authErr || !authData.user) {
        throw new Error('Invalid email or password. Authentication failed.');
      }

      if (authData.user.id !== userId) {
        throw new Error('Email does not match current logged-in account.');
      }

      // 2. Wipe all user data from Supabase (trades, daily checklist records, violations, audit logs)
      const resetResults = await Promise.all([
        supabase.from('trades').delete().eq('user_id', userId),
        supabase.from('daily_records').delete().eq('user_id', userId).neq('record_date', '1970-01-01'),
        supabase.from('rule_violations').delete().eq('user_id', userId),
        supabase.from('audit_logs').delete().eq('user_id', userId),
      ]);

      for (const result of resetResults) if (result.error) throw result.error;

      const { error: balanceError } = await supabase
        .from('profiles')
        .update({ current_balance: settings.initialCapital } as never)
        .eq('id', userId);

      if (balanceError) throw balanceError;

      // 4. Log the reset event & clear local challenge storage
      try {
        await auditApi.add(userId, 'RESET', 'User wiped all trading journal records and reset balance.');
      } catch (logErr) {
        console.warn('Could not write reset audit log:', logErr);
      }

      // Clear legacy storage keys so reset state is 100% clean
      [
        'nh_traders_21day_challenge_config_v2',
        'nh_traders_21day_challenge_overrides_v2',
        'nh_traders_21day_challenge_checklists_v2',
        'nh_traders_21day_challenge_config_v3',
        'nh_traders_21day_challenge_overrides_v3',
        'nh_traders_21day_challenge_checklists_v3',
        'nh_traders_21day_challenge_config_v4',
        'nh_traders_21day_challenge_overrides_v4',
        'nh_traders_21day_challenge_checklists_v4',
        'nh_traders_21day_challenge_state_v1',
        'nh_21day_challenge_state'
      ].forEach((key) => localStorage.removeItem(key));

      setResetSuccess(true);
      setTimeout(() => {
        setIsResetModalOpen(false);
        setConfirmEmail('');
        setConfirmPassword('');
        setResetSuccess(false);
        onSettingsUpdated();
      }, 1500);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to reset data.';
      setResetError(msg);
    } finally {
      setIsResetting(false);
    }
  };

  return (
    <div className="space-y-6 animate-fade-in pb-16 max-w-4xl mx-auto text-[#1F1A16] dark:text-[#F0F4F8]">
      {/* 1. Header */}
      <div className="bg-white dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-xl p-5 sm:p-6 shadow-2xs transition-colors">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-xl bg-[#FAF7F2] dark:bg-[#1C2331] border border-[#E7E0D6] dark:border-[#283244] text-[#10B981]">
            <SettingsIcon className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-base font-bold uppercase tracking-wide">
              Account &amp; Sync Settings
            </h2>
            <p className="text-xs text-[#786F66] dark:text-[#94A3B8] mt-0.5">
              Manage broker sync, cloud data controls, app installation, and audit logs
            </p>
          </div>
        </div>
      </div>

      {/* 2. Trader Profile Photo & Avatar Card */}
      <div className="bg-white dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-xl p-6 shadow-2xs transition-colors">
        <input
          type="file"
          ref={fileInputRef}
          accept="image/*"
          className="hidden"
          onChange={handlePhotoSelected}
        />
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-5">
          <div className="flex items-center gap-4">
            <div className="relative group shrink-0">
              <div className="w-16 h-16 rounded-full overflow-hidden border-2 border-[#10B981] shadow-md flex items-center justify-center bg-gradient-to-br from-[#10B981] to-[#059669] text-white font-black text-xl">
                {avatarUrl ? (
                  <img src={avatarUrl} alt="Trader Profile" className="w-full h-full object-cover" />
                ) : (
                  userInitial
                )}
              </div>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="absolute -bottom-1 -right-1 p-1.5 rounded-full bg-[#10B981] text-white hover:bg-[#059669] shadow-sm cursor-pointer transition-transform hover:scale-110"
                title="Change Photo"
              >
                <Camera className="w-3.5 h-3.5" />
              </button>
            </div>

            <div>
              <h3 className="text-sm font-bold uppercase tracking-wider text-[#1F1A16] dark:text-[#F0F4F8]">
                Trader Profile Photo
              </h3>
              <p className="text-xs text-[#786F66] dark:text-[#94A3B8] mt-0.5">
                {userEmail || 'Active TradeFlow Trader'}
              </p>
              <p className="text-[11px] text-[#9E958C] dark:text-[#64748B] mt-1">
                Formats: JPG, PNG, WebP (auto-optimized for instant offline &amp; cloud load)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 w-full sm:w-auto">
            <button
              type="button"
              disabled={isUploadingPhoto}
              onClick={() => fileInputRef.current?.click()}
              className="flex-1 sm:flex-initial px-4 py-2 rounded-xl bg-[#10B981] hover:bg-[#059669] text-[#052E16] text-xs font-extrabold flex items-center justify-center gap-2 transition-all cursor-pointer shadow-xs"
            >
              <Camera className="w-4 h-4" />
              <span>{isUploadingPhoto ? 'Uploading...' : avatarUrl ? 'Change Photo' : 'Upload Photo'}</span>
            </button>

            {avatarUrl && (
              <button
                type="button"
                onClick={() => removeStoredAvatar()}
                className="px-3.5 py-2 rounded-xl bg-[#FEECEB] dark:bg-[#321B1B] hover:bg-[#FCD8D6] dark:hover:bg-[#422020] border border-[#FCA5A5] dark:border-[#7F1D1D] text-[#DC2626] dark:text-[#F87171] text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Remove</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 2. Daily Trading Discipline & Execution Limits (Enforcing Max 5) */}
      <div className="bg-white dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-xl p-6 space-y-4 shadow-2xs transition-colors">
        <div className="flex items-center justify-between border-b border-[#E7E0D6] dark:border-[#242D3D] pb-3">
          <div className="flex items-center gap-2">
            <Shield className="w-5 h-5 text-[#10B981]" />
            <div>
              <h3 className="text-sm font-bold uppercase tracking-wider text-[#1F1A16] dark:text-[#F0F4F8]">
                Daily Execution Cap &amp; Discipline Limits
              </h3>
              <p className="text-[11px] text-[#786F66] dark:text-[#94A3B8]">
                Hard discipline guardrails to prevent overtrading and protect psychological capital
              </p>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-[#E8F8EE] dark:bg-[#132A1C] text-[#15803D] dark:text-[#34D399] text-[10px] font-bold uppercase tracking-wider flex items-center gap-1 border border-[#B7ECC8] dark:border-[#1E432A]">
            <Lock className="w-3 h-3" /> Max 5 / Day Cap
          </span>
        </div>

        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div>
            <h4 className="text-xs font-bold text-[#1F1A16] dark:text-[#F0F4F8]">
              Maximum Trades Allowed Per Session
            </h4>
            <p className="text-[11px] text-[#786F66] dark:text-[#94A3B8] mt-0.5 max-w-md">
              Strictly capped at <b>maximum 5 trades per day</b>. Taking more than 5 trades triggers the red Circuit Breaker on the Dashboard.
            </p>
          </div>

          <div className="flex items-center gap-2">
            {[1, 2, 3, 4, 5].map((num) => (
              <button
                key={num}
                type="button"
                disabled={isSavingLimit}
                onClick={() => handleUpdateDailyLimit(num)}
                className={`w-9 h-9 rounded-xl font-mono text-xs font-bold transition-all cursor-pointer ${
                  dailyLimit === num
                    ? 'bg-[#10B981] text-white shadow-xs scale-105 ring-2 ring-[#10B981]/30'
                    : 'bg-[#FAF7F2] dark:bg-[#1C2331] text-[#786F66] dark:text-[#94A3B8] hover:bg-[#E7E0D6] dark:hover:bg-[#283244]'
                }`}
                title={`Set daily cap to ${num} trades`}
              >
                {num}
              </button>
            ))}
          </div>
        </div>

        {limitSavedMsg && (
          <p className="text-xs text-[#10B981] font-bold flex items-center gap-1 animate-fade-in">
            <Check className="w-3.5 h-3.5" /> Daily trade cap saved to {dailyLimit} trades/day!
          </p>
        )}
      </div>

      {/* 3. Vantage Web-Trade Auto-Sync & Broker Bridge */}
      {onOpenVantageSync && (
        <div className="bg-white dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-xl p-6 space-y-4 shadow-2xs transition-colors">
          <div className="flex items-center justify-between border-b border-[#E7E0D6] dark:border-[#242D3D] pb-3">
            <div className="flex items-center gap-2">
              <Zap className="w-5 h-5 text-[#10B981]" />
              <div>
                <h3 className="text-sm font-bold uppercase tracking-wider">
                  Vantage Web-Trade Auto-Sync
                </h3>
                <p className="text-[11px] text-[#786F66] dark:text-[#94A3B8]">
                  Automatically capture closed positions from secure.vantagemarkets.com/web-trade
                </p>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-full bg-[#E8F8EE] dark:bg-[#132A1C] text-[#15803D] dark:text-[#34D399] text-[10px] font-bold uppercase tracking-wider">
              Chrome Bridge + CSV
            </span>
          </div>
          <p className="text-xs text-[#786F66] dark:text-[#94A3B8] leading-relaxed">
            Connect TradeFlow directly with your Vantage browser terminal using our zero-cost Chrome Extension or paste Position History rows for instant deduplicated import.
          </p>
          <button
            type="button"
            onClick={onOpenVantageSync}
            className="px-5 py-2.5 rounded-xl bg-[#10B981] hover:bg-[#059669] text-[#052E16] text-xs font-extrabold flex items-center gap-2 transition-all shadow-xs cursor-pointer"
          >
            <Zap className="w-4 h-4" />
            Configure Vantage Sync / Import Trades
          </button>
        </div>
      )}

      {/* 3. Cloud Data Backup & Danger Zone */}
      <div className="bg-white dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-xl p-6 space-y-4 shadow-2xs transition-colors">
        <div className="flex items-center gap-2 border-b border-[#E7E0D6] dark:border-[#242D3D] pb-3">
          <Database className="w-5 h-5 text-[#10B981]" />
          <h3 className="text-sm font-bold uppercase tracking-wider">
            Cloud Data Controls
          </h3>
        </div>
        <p className="text-xs text-[#786F66] dark:text-[#94A3B8] leading-relaxed">
          {userId === LOCAL_ID ? 'Local mode stores records in this browser. Export a snapshot before clearing site data.' : 'Export the records loaded on this device. Resetting cloud history requires your account password.'}
        </p>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <button
            onClick={handleExportBackup}
            className="px-4 py-2 rounded-xl bg-[#FAF7F2] dark:bg-[#1C2331] hover:bg-[#F3EDE2] dark:hover:bg-[#222C3E] border border-[#E7E0D6] dark:border-[#283244] text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer"
          >
            <Download className="w-4 h-4 text-[#10B981]" />
            Export Data Snapshot (.json)
          </button>

          {userId && userId !== LOCAL_ID && <button
            onClick={() => {
              setConfirmEmail('');
              setConfirmPassword('');
              setResetError(null);
              setIsResetModalOpen(true);
            }}
            className="px-4 py-2 rounded-xl bg-[#FEECEB] dark:bg-[#321B1B] hover:bg-[#FCD8D6] dark:hover:bg-[#422020] border border-[#FCA5A5] dark:border-[#7F1D1D] text-[#DC2626] dark:text-[#F87171] text-xs font-bold flex items-center gap-2 transition-all cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
            Reset Trading History
          </button>}
        </div>
      </div>

      {/* 4. Progressive Web App (PWA) & Offline Access */}
      <div className="bg-white dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-xl p-6 space-y-4 shadow-2xs transition-colors">
        <div className="flex items-center justify-between border-b border-[#E7E0D6] dark:border-[#242D3D] pb-3">
          <div className="flex items-center gap-2">
            <Smartphone className="w-5 h-5 text-[#DB9F35]" />
            <div>
              <h3 className="text-sm font-bold uppercase tracking-wider text-[#1F1A16] dark:text-[#F0F4F8]">
                TradeFlow App &amp; Offline Access
              </h3>
              <p className="text-[11px] text-[#786F66] dark:text-[#94A3B8]">
                Progressive Web App (PWA) with native desktop &amp; mobile installation
              </p>
            </div>
          </div>

          <span className="px-2.5 py-1 rounded-full bg-[#E8F8EE] dark:bg-[#132A1C] text-[#15803D] dark:text-[#34D399] text-[10px] font-bold uppercase tracking-wider flex items-center gap-1">
            <CheckCircle2 className="w-3 h-3" /> PWA Enabled
          </span>
        </div>

        <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 bg-[#FAF7F2] dark:bg-[#1C2331] p-4 rounded-xl border border-[#E7E0D6] dark:border-[#283244]">
          <img 
            src="/pwa-192x192.png" 
            alt="TradeFlow App Logo" 
            className="w-14 h-14 rounded-2xl shadow-md border border-[#E7E0D6] dark:border-[#2E384D] object-cover shrink-0" 
          />
          <div className="flex-1">
            <h4 className="text-xs font-bold text-[#1F1A16] dark:text-[#F0F4F8]">
              Standalone Trading Terminal Experience
            </h4>
            <p className="text-[11px] text-[#786F66] dark:text-[#94A3B8] mt-0.5 leading-relaxed">
              Install TradeFlow directly onto your PC, Mac, iPhone, iPad, or Android device. Enjoy full-screen distraction-free journaling with offline caching and instant cloud sync.
            </p>
          </div>

          <button
            type="button"
            onClick={async () => {
              const accepted = await promptPWAInstall();
              if (accepted) {
                setInstallSuccess(true);
                setTimeout(() => setInstallSuccess(false), 3500);
              }
            }}
            className={`px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 transition-all cursor-pointer shrink-0 ${
              installSuccess
                ? 'bg-[#10B981] text-white shadow-sm'
                : 'bg-[#DB9F35] hover:bg-[#C98E2A] text-[#1F1A16] shadow-sm'
            }`}
          >
            {installSuccess ? (
              <>
                <Check className="w-4 h-4" />
                App Installed!
              </>
            ) : (
              <>
                <Download className="w-4 h-4" />
                {canInstall ? 'Install TradeFlow App' : 'Add to Home Screen'}
              </>
            )}
          </button>
        </div>

        <div className="text-[11px] text-[#786F66] dark:text-[#94A3B8] space-y-1 pl-1">
          <p className="font-semibold text-[#1F1A16] dark:text-[#F0F4F8]">Quick Installation Tips:</p>
          <p>• <strong>Chrome / Edge (Desktop)</strong>: Click the install icon in your browser URL address bar or click "Install TradeFlow App" above.</p>
          <p>• <strong>iPhone / iPad (Safari)</strong>: Tap the Share button <span className="font-mono">[↑]</span> at the bottom of Safari, then tap <strong>"Add to Home Screen"</strong>.</p>
          <p>• <strong>Android (Chrome)</strong>: Tap the menu (⋮) in Chrome, then tap <strong>"Install app"</strong> or <strong>"Add to Home Screen"</strong>.</p>
        </div>
      </div>

      {/* 5. Discipline Audit Trail Log */}
      <div className="bg-white dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-xl p-6 space-y-3 shadow-2xs transition-colors">
        <div className="flex items-center gap-2 border-b border-[#E7E0D6] dark:border-[#242D3D] pb-3">
          <History className="w-5 h-5 text-[#10B981]" />
          <h3 className="text-sm font-bold uppercase tracking-wider">
            Discipline Audit Trail
          </h3>
        </div>
        <p className="text-xs text-[#786F66] dark:text-[#94A3B8]">
          Logs every trade creation, modification, lock override, and daily close for accountability.
        </p>

        <div className="bg-[#FAF7F2] dark:bg-[#0E121B] rounded-xl border border-[#E7E0D6] dark:border-[#242D3D] divide-y divide-[#E7E0D6] dark:divide-[#242D3D] max-h-48 overflow-y-auto font-mono text-xs">
          {auditLogs.length === 0 ? (
            <div className="p-4 text-center text-[#9E958C] dark:text-[#64748B]">No audit logs recorded yet.</div>
          ) : (
            auditLogs.map((log) => (
              <div key={log.id} className="p-3 flex items-start justify-between gap-3">
                <div>
                  <span className={`font-bold px-1.5 py-0.5 rounded text-[10px] mr-2 ${
                    log.action === 'OVERRIDE_LOCK' || log.action === 'RESET'
                      ? 'bg-[#FEECEB] dark:bg-[#321B1B] text-[#DC2626] dark:text-[#F87171]' 
                      : 'bg-[#E8F8EE] dark:bg-[#132A1C] text-[#15803D] dark:text-[#34D399]'
                  }`}>
                    {log.action}
                  </span>
                  <span className="text-[#1F1A16] dark:text-[#F0F4F8]">{log.details}</span>
                </div>
                <span className="text-[10px] text-[#786F66] dark:text-[#94A3B8] whitespace-nowrap">
                  {new Date(log.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              </div>
            ))
          )}
        </div>
      </div>

      {/* 5. Secure Reset Confirmation Modal (Requirement 3) */}
      {isResetModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4 animate-fade-in">
          <div 
            className="max-w-md w-full bg-white dark:bg-[#131822] border border-[#E7E0D6] dark:border-[#242D3D] rounded-2xl overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#E7E0D6] dark:border-[#242D3D] bg-[#FEECEB]/60 dark:bg-[#2B1414]">
              <div className="flex items-center gap-2.5 text-[#DC2626] dark:text-[#F87171]">
                <AlertTriangle className="w-5 h-5" />
                <h3 className="text-sm font-bold uppercase tracking-wider">Reset All Account Data</h3>
              </div>
              <button
                onClick={() => setIsResetModalOpen(false)}
                className="p-1 rounded-lg text-[#786F66] hover:text-[#1F1A16] dark:text-[#94A3B8] dark:hover:text-white transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Form */}
            <form onSubmit={handleExecuteReset} className="p-6 space-y-4">
              <div className="p-3 bg-[#FEECEB] dark:bg-[#321B1B] border border-[#FCA5A5] dark:border-[#7F1D1D] rounded-xl text-xs text-[#B91C1C] dark:text-[#FCA5A5] space-y-1">
                <p className="font-bold">⚠️ Irreversible Warning:</p>
                <p>
                  This action will permanently delete all trades, daily closing checklists, rule violations, and audit history. Your balance will be reset to initial capital.
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold">Confirm Account Email</label>
                <input
                  type="email"
                  value={confirmEmail}
                  onChange={(e) => setConfirmEmail(e.target.value)}
                  placeholder="your@email.com"
                  required
                  className="w-full px-3.5 py-2.5 bg-[#FAF7F2] dark:bg-[#0E121B] border border-[#E7E0D6] dark:border-[#242D3D] rounded-xl text-xs focus:border-[#DC2626] outline-none transition-colors"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold">Confirm Account Password</label>
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="••••••••"
                  required
                  className="w-full px-3.5 py-2.5 bg-[#FAF7F2] dark:bg-[#0E121B] border border-[#E7E0D6] dark:border-[#242D3D] rounded-xl text-xs focus:border-[#DC2626] outline-none transition-colors"
                />
              </div>

              {resetError && (
                <div className="p-3 bg-[#FEECEB] dark:bg-[#321B1B] border border-[#FCA5A5] dark:border-[#7F1D1D] rounded-xl text-xs text-[#DC2626] dark:text-[#F87171]">
                  {resetError}
                </div>
              )}

              {resetSuccess && (
                <div className="p-3 bg-[#E8F8EE] dark:bg-[#132A1C] border border-[#B7ECC8] dark:border-[#1E4D30] rounded-xl text-xs text-[#15803D] dark:text-[#34D399] flex items-center gap-2">
                  <Check className="w-4 h-4" /> Cloud trading history reset. Personal notes were retained.
                </div>
              )}

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIsResetModalOpen(false)}
                  className="flex-1 py-2.5 rounded-xl border border-[#E7E0D6] dark:border-[#242D3D] text-xs font-semibold hover:bg-[#FAF7F2] dark:hover:bg-[#1A2230] transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isResetting || resetSuccess}
                  className="flex-1 py-2.5 rounded-xl bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-50 text-white text-xs font-black shadow-sm transition-all flex items-center justify-center gap-2 cursor-pointer"
                >
                  {isResetting ? (
                    <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  ) : (
                    <>
                      <Trash2 className="w-4 h-4" /> Confirm & Wipe Data
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
