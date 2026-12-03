import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import { queryClient } from '@/lib/queryClient';
import { clearResolvedPendingSettlements } from '@/features/settlements/pendingSettlementStorage';

export interface AuthContextValue {
  session: Session | null;
  user: User | null;
  isLoading: boolean;
  isPasswordRecovery: boolean;
  clearPasswordRecovery: () => void;
  signOut: () => Promise<void>;
}

// eslint-disable-next-line react-refresh/only-export-components
export const AuthContext = createContext<AuthContextValue | null>(null);

function extractUserId(session: Session | null): string | null {
  const id = session?.user?.id;
  return typeof id === 'string' && id.trim().length > 0 ? id.trim() : null;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false);
  const previousUserIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setIsLoading(false);
      return;
    }

    let mounted = true;

    const applySessionTransition = (
      nextSession: Session | null,
      event?: string,
    ) => {
      const prevUserId = previousUserIdRef.current;
      const nextUserId = extractUserId(nextSession);

      const switchedAccount =
        prevUserId !== null && prevUserId !== nextUserId;

      if (switchedAccount || event === 'SIGNED_OUT') {
        queryClient.clear();
        clearResolvedPendingSettlements(prevUserId);
        if (event !== 'PASSWORD_RECOVERY') {
          setIsPasswordRecovery(false);
        }
      }

      previousUserIdRef.current = nextUserId;
      setSession(nextSession ?? null);

      if (event === 'PASSWORD_RECOVERY') {
        setIsPasswordRecovery(true);
      }

      setIsLoading(false);
    };

    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!mounted) return;
        applySessionTransition(data.session ?? null);
      })
      .catch(() => {
        if (!mounted) return;
        applySessionTransition(null);
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!mounted) return;
      applySessionTransition(nextSession ?? null, event);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const clearPasswordRecovery = useCallback(() => {
    setIsPasswordRecovery(false);
  }, []);

  const signOut = useCallback(async () => {
    const activeUserId = previousUserIdRef.current;
    try {
      await supabase.auth.signOut();
    } finally {
      previousUserIdRef.current = null;
      setIsPasswordRecovery(false);
      clearResolvedPendingSettlements(activeUserId);
      queryClient.clear();
      setSession(null);
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user: session?.user ?? null,
      isLoading,
      isPasswordRecovery,
      clearPasswordRecovery,
      signOut,
    }),
    [session, isLoading, isPasswordRecovery, clearPasswordRecovery, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
