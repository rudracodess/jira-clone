import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { ApiError, apiRequest } from '@/lib/api';
import { invalidateAdminSummary } from '@/lib/adminSummary';
import { invalidateManagerTeam } from '@/lib/managerTeam';
import { getSupabaseClient, isFrontendSupabaseConfigured } from '@/lib/supabase';
import type { AuthSession, UserProfile } from '@/types';

interface AuthContextValue {
  user: UserProfile | null;
  accessToken: string | null;
  loading: boolean;
  authError: string | null;
  login: (username: string, password: string) => Promise<UserProfile>;
  logout: () => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [authError, setAuthError] = useState<string | null>(null);

  const clearLocalSession = useCallback(async () => {
    invalidateAdminSummary();
    invalidateManagerTeam();
    setUser(null);
    setAccessToken(null);
    if (isFrontendSupabaseConfigured) {
      try {
        await getSupabaseClient().auth.signOut({ scope: 'local' });
      } catch {
        // Ignore signOut cleanup errors
      }
    }
  }, []);

  const hydrateFromToken = useCallback(
    async (token: string) => {
      try {
        const data = await apiRequest<{ user: UserProfile }>('/api/auth/me', {
          token,
        });
        setUser(data.user);
        setAccessToken(token);
        setAuthError(null);
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          await clearLocalSession();
          setAuthError(err.message);
          return;
        }
        setAuthError(
          err instanceof Error ? err.message : 'Unable to verify active session'
        );
      }
    },
    [clearLocalSession]
  );

  useEffect(() => {
    let active = true;

    async function restoreSession() {
      if (!isFrontendSupabaseConfigured) {
        if (active) {
          setLoading(false);
        }
        return;
      }

      try {
        const supabase = getSupabaseClient();
        const {
          data: { session },
        } = await supabase.auth.getSession();

        if (!active) return;

        if (session?.access_token) {
          await hydrateFromToken(session.access_token);
        }
      } catch (err) {
        if (active) {
          setAuthError(
            err instanceof Error ? err.message : 'Failed to restore session'
          );
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void restoreSession();

    if (!isFrontendSupabaseConfigured) {
      return () => {
        active = false;
      };
    }

    const supabase = getSupabaseClient();
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === 'SIGNED_OUT') {
        setUser(null);
        setAccessToken(null);
        return;
      }
      if (event === 'TOKEN_REFRESHED' && session?.access_token) {
        setAccessToken(session.access_token);
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [hydrateFromToken]);

  const login = useCallback(async (username: string, password: string) => {
    invalidateAdminSummary();
    invalidateManagerTeam();
    const data = await apiRequest<{ session: AuthSession; user: UserProfile }>(
      '/api/auth/login',
      {
        method: 'POST',
        body: { username, password },
      }
    );

    if (isFrontendSupabaseConfigured) {
      const supabase = getSupabaseClient();
      const { error } = await supabase.auth.setSession({
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
      });
      if (error) {
        throw new Error(error.message);
      }
    }

    setUser(data.user);
    setAccessToken(data.session.access_token);
    setAuthError(null);
    return data.user;
  }, []);

  const logout = useCallback(async () => {
    if (accessToken) {
      try {
        await apiRequest('/api/auth/logout', {
          method: 'POST',
          token: accessToken,
        });
      } catch {
        // Always clear local session even if token already expired
      }
    }
    await clearLocalSession();
  }, [accessToken, clearLocalSession]);

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      if (!accessToken) {
        throw new Error('You must be signed in to change your password');
      }

      const data = await apiRequest<{ message: string; user: UserProfile }>(
        '/api/auth/change-password',
        {
          method: 'POST',
          token: accessToken,
          body: { currentPassword, newPassword },
        }
      );

      setUser(data.user);
    },
    [accessToken]
  );

  const refreshUser = useCallback(async () => {
    if (!accessToken) return;
    await hydrateFromToken(accessToken);
  }, [accessToken, hydrateFromToken]);

  return (
    <AuthContext.Provider
      value={{
        user,
        accessToken,
        loading,
        authError,
        login,
        logout,
        changePassword,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
