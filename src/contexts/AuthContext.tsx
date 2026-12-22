import { AuthContext } from './useAuth';
import { selectAccountCache } from '../db/db';
import { useEffect, useState, type ReactNode } from 'react';
import type { User, Session } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';

export const LOCAL_MODE_STORAGE_KEY = 'tradeflow_local_mode';

const MOCK_LOCAL_USER: User = {
  id: '00000000-0000-0000-0000-000000000000',
  app_metadata: { provider: 'local' },
  user_metadata: { name: 'Local Trader' },
  aud: 'authenticated',
  created_at: new Date().toISOString(),
  email: 'local@tradeflow.app',
};

function getCachedSession(): { user: User | null; session: Session | null } {
  try {
    if (typeof window === 'undefined') return { user: null, session: null };
    if (localStorage.getItem(LOCAL_MODE_STORAGE_KEY) === 'true') {
      return { user: MOCK_LOCAL_USER, session: null };
    }
  } catch (err) {
    console.warn('[AuthContext] Cache parse error:', err);
  }
  return { user: null, session: null };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const cached = getCachedSession();
  const [user, setUser] = useState<User | null>(cached.user);
  const [session, setSession] = useState<Session | null>(cached.session);
  const [isLoading, setIsLoading] = useState(!cached.user);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(() => {
    if (typeof window !== 'undefined') {
      return window.location.hash.includes('type=recovery');
    }
    return false;
  });

  useEffect(() => {
    // Supabase emits INITIAL_SESSION after restoring its own project session.
    // Listen for auth state changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        selectAccountCache(session?.user.id);
        if (event === 'PASSWORD_RECOVERY') {
          setIsPasswordRecovery(true);
        }
        if (session) {
          try { localStorage.removeItem(LOCAL_MODE_STORAGE_KEY); } catch (error) { console.warn('Local mode preference unavailable', error); }
          setSession(session);
          setUser(session.user);
          setIsLoading(false);
        } else {
          const isLocal = typeof window !== 'undefined' && localStorage.getItem(LOCAL_MODE_STORAGE_KEY) === 'true';
          if (!isLocal) {
            setSession(null);
            setUser(null);
          }
          setIsLoading(false);
        }
      }
    );

    return () => subscription.unsubscribe();
  }, []);

  const loginAsLocalUser = () => {
    selectAccountCache();
    try {
      localStorage.setItem(LOCAL_MODE_STORAGE_KEY, 'true');
    } catch (error) { console.warn('Local mode preference unavailable', error); }
    setUser(MOCK_LOCAL_USER);
    setSession(null);
    setIsLoading(false);
  };

  const signOut = async () => {
    try {
      localStorage.removeItem(LOCAL_MODE_STORAGE_KEY);
    } catch (error) { console.warn('Local mode preference unavailable', error); }
    if (session) {
      const { error } = await supabase.auth.signOut();
      if (error) { console.error('Sign out failed', error); window.alert(error.message); return; }
    }
    setUser(null);
    setSession(null);
  };

  return (
    <AuthContext.Provider value={{ user, session, isLoading, signOut, loginAsLocalUser, isPasswordRecovery, setIsPasswordRecovery }}>
      {children}
    </AuthContext.Provider>
  );
}
