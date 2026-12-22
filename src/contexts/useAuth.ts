import { createContext, useContext } from 'react';
import type { User, Session } from '@supabase/supabase-js';

interface AuthContextType {
  user: User | null;
  session: Session | null;
  isLoading: boolean;
  signOut: () => Promise<void>;
  loginAsLocalUser: () => void;
  isPasswordRecovery: boolean;
  setIsPasswordRecovery: (val: boolean) => void;
}

export const AuthContext = createContext<AuthContextType>({
  user: null,
  session: null,
  isLoading: true,
  signOut: async () => {},
  loginAsLocalUser: () => {},
  isPasswordRecovery: false,
  setIsPasswordRecovery: () => {},
});

export const useAuth = () => useContext(AuthContext);
