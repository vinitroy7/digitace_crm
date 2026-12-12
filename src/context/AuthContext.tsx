import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase.ts';

export interface TenantSummary {
  id: number;
  tenantCode: string;
  companyName: string;
  slug: string;
  planSlug: string;
  billingCycle: string;
  subscriptionStatus: string;
  trialStartsAt: string;
  trialEndsAt: string;
  currentPeriodEnd: string | null;
  daysRemaining: number;
  isTrialExpired: boolean;
  maxUsers: number;
  maxLeadsPerMonth: number;
  isPlatformOwner: boolean;
}

export interface CrmUser {
  id: number;
  tenantId: number;
  tenant: TenantSummary;
  employeeCode: string | null;
  fullName: string;
  email: string;
  phone?: string | null;
  roleId: number | null;
  roleName: string;
  roleSlug: string;
  departmentId?: number | null;
  teamId?: number | null;
  isActive: boolean;
  permissions: string[];
}

export interface StartTrialPayload {
  companyName: string;
  fullName: string;
  email: string;
  password: string;
  phone?: string;
  industry?: string;
  companySize?: string;
  website?: string;
  gstin?: string;
  planSlug?: string;
}

export interface LoginResult {
  requiresVerification?: boolean;
  challengeToken?: string;
  emailMasked?: string;
  expiresInSeconds?: number;
}

interface AuthContextValue {
  user: CrmUser | null;
  loading: boolean;
  authError: string | null;
  clearAuthError: () => void;
  authMode: 'firebase' | 'credentials' | null;
  loginWithCredentials: (email: string, password: string) => Promise<LoginResult>;
  verifyLoginCode: (challengeToken: string, code: string) => Promise<void>;
  resendLoginCode: (challengeToken: string) => Promise<LoginResult>;
  loginWithGoogle: () => Promise<void>;
  startTrial: (payload: StartTrialPayload) => Promise<void>;
  refreshProfile: () => Promise<void>;
  logout: () => Promise<void>;
  apiFetch: (input: string, init?: RequestInit) => Promise<Response>;
  hasPermission: (code: string) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<CrmUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authMode, setAuthMode] = useState<'firebase' | 'credentials' | null>(null);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  // Tokens strictly held in React memory (never persisted to localStorage)
  const accessTokenRef = useRef<string | null>(null);
  const refreshTokenRef = useRef<string | null>(null);
  const authModeRef = useRef<'firebase' | 'credentials' | null>(null);

  const getActiveToken = useCallback(async (): Promise<string | null> => {
    if (authModeRef.current === 'firebase' && auth.currentUser) {
      const idToken = await auth.currentUser.getIdToken();
      accessTokenRef.current = idToken;
      return idToken;
    }
    return accessTokenRef.current;
  }, []);

  const apiFetch = useCallback(
    async (input: string, init?: RequestInit): Promise<Response> => {
      let token = await getActiveToken();
      const headers = new Headers(init?.headers || {});
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }
      if (!headers.has('Content-Type') && init?.body && typeof init.body === 'string') {
        headers.set('Content-Type', 'application/json');
      }

      let response = await fetch(input, { ...init, headers });

      // Attempt refresh on 401
      if (response.status === 401) {
        if (authModeRef.current === 'firebase' && auth.currentUser) {
          token = await auth.currentUser.getIdToken(true);
          accessTokenRef.current = token;
          headers.set('Authorization', `Bearer ${token}`);
          response = await fetch(input, { ...init, headers });
        } else if (authModeRef.current === 'credentials' && refreshTokenRef.current) {
          const refResp = await fetch('/api/auth/refresh', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ refreshToken: refreshTokenRef.current }),
          });
          if (refResp.ok) {
            const refData = await refResp.json();
            accessTokenRef.current = refData.accessToken;
            refreshTokenRef.current = refData.refreshToken;
            setUser(refData.user);
            headers.set('Authorization', `Bearer ${refData.accessToken}`);
            response = await fetch(input, { ...init, headers });
          } else {
            accessTokenRef.current = null;
            refreshTokenRef.current = null;
            authModeRef.current = null;
            setAuthMode(null);
            setUser(null);
          }
        }
      }

      return response;
    },
    [getActiveToken]
  );

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (fbUser) {
        try {
          const idToken = await fbUser.getIdToken();
          accessTokenRef.current = idToken;
          authModeRef.current = 'firebase';
          setAuthMode('firebase');
          const res = await fetch('/api/auth/firebase', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ idToken }),
          });
          if (res.ok) {
            const data = await res.json();
            setAuthError(null);
            setUser(data.user);
          } else {
            const errData = await res.json().catch(() => ({}));
            setAuthError(
              errData.error ||
                'Access denied. Only user accounts created by a Super Admin can log in.'
            );
            accessTokenRef.current = null;
            authModeRef.current = null;
            setAuthMode(null);
            setUser(null);
            await signOut(auth).catch(() => {});
          }
        } catch {
          setUser(null);
        }
      } else if (authModeRef.current !== 'credentials') {
        setUser(null);
        setAuthMode(null);
      }
      setLoading(false);
    });
    return () => unsub();
  }, []);

  const loginWithCredentials = async (email: string, password: string): Promise<LoginResult> => {
    setAuthError(null);
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Authentication failed.');
    }
    if (data.requiresVerification) {
      return {
        requiresVerification: true,
        challengeToken: data.challengeToken,
        emailMasked: data.emailMasked,
        expiresInSeconds: data.expiresInSeconds,
      };
    }
    accessTokenRef.current = data.accessToken;
    refreshTokenRef.current = data.refreshToken;
    authModeRef.current = 'credentials';
    setAuthMode('credentials');
    setUser(data.user);
    return { requiresVerification: false };
  };

  const verifyLoginCode = async (challengeToken: string, code: string) => {
    setAuthError(null);
    const res = await fetch('/api/auth/verify-login-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ challengeToken, code }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Verification failed.');
    }
    accessTokenRef.current = data.accessToken;
    refreshTokenRef.current = data.refreshToken;
    authModeRef.current = 'credentials';
    setAuthMode('credentials');
    setUser(data.user);
  };

  const resendLoginCode = async (challengeToken: string): Promise<LoginResult> => {
    setAuthError(null);
    const res = await fetch('/api/auth/resend-login-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ challengeToken }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Failed to resend verification code.');
    }
    return {
      requiresVerification: true,
      challengeToken: data.challengeToken,
      emailMasked: data.emailMasked,
      expiresInSeconds: data.expiresInSeconds,
    };
  };

  const loginWithGoogle = async () => {
    setAuthError(null);
    const cred = await signInWithPopup(auth, googleAuthProvider);
    const idToken = await cred.user.getIdToken();
    accessTokenRef.current = idToken;
    authModeRef.current = 'firebase';
    setAuthMode('firebase');
    const res = await fetch('/api/auth/firebase', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg =
        data.error ||
        'Access denied. Only user accounts created by a Super Admin can sign in.';
      setAuthError(msg);
      accessTokenRef.current = null;
      authModeRef.current = null;
      setAuthMode(null);
      setUser(null);
      await signOut(auth).catch(() => {});
      throw new Error(msg);
    }
    setAuthError(null);
    setUser(data.user);
  };

  const startTrial = async (payload: StartTrialPayload) => {
    setAuthError(null);
    const res = await fetch('/api/saas/start-trial', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Failed to provision 30-day free trial workspace.');
    }
    accessTokenRef.current = data.accessToken;
    refreshTokenRef.current = data.refreshToken;
    authModeRef.current = 'credentials';
    setAuthMode('credentials');
    setUser(data.user);
  };

  const refreshProfile = useCallback(async () => {
    const res = await apiFetch('/api/auth/me');
    if (res.ok) {
      const data = await res.json();
      if (data.user) {
        setUser(data.user);
      }
    }
  }, [apiFetch]);

  const logout = async () => {
    try {
      if (accessTokenRef.current) {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${accessTokenRef.current}`,
          },
          body: JSON.stringify({ refreshToken: refreshTokenRef.current }),
        });
      }
    } catch {
      // ignore network error on logout
    }
    if (auth.currentUser) {
      await signOut(auth);
    }
    accessTokenRef.current = null;
    refreshTokenRef.current = null;
    authModeRef.current = null;
    setAuthMode(null);
    setAuthError(null);
    setUser(null);
  };

  const hasPermission = (code: string) => {
    if (!user) return false;
    if (user.roleSlug === 'super_admin') return true;
    return user.permissions.includes(code);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        authError,
        clearAuthError,
        authMode,
        loginWithCredentials,
        verifyLoginCode,
        resendLoginCode,
        loginWithGoogle,
        startTrial,
        refreshProfile,
        logout,
        apiFetch,
        hasPermission,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
