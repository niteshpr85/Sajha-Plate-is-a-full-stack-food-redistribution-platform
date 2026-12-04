import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { DB, User } from '@/lib/types';
import { AREAS, loadDB, saveDB, resetDB } from '@/lib/store';

const configuredApiUrl = import.meta.env.VITE_API_URL || 'http://127.0.0.1:5000';
export const API_BASE = /^https?:\/\//i.test(configuredApiUrl)
  ? configuredApiUrl
  : `https://${configuredApiUrl}`;
const TOKEN_KEY = 'sajha_auth_token';

export function saveAuthToken(token: string | null) {
  if (token) sessionStorage.setItem(TOKEN_KEY, token);
  else sessionStorage.removeItem(TOKEN_KEY);
}

export async function apiFetch(path: string, init: RequestInit = {}) {
  const token = sessionStorage.getItem(TOKEN_KEY);
  const headers = new Headers(init.headers || {});
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  return fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
    credentials: 'include',
  });
}

export function mapApiUser(raw: Partial<User> & { id: string | number }): User {
  const coord = AREAS.find((a) => a.name === raw.area) ?? AREAS[0];
  return {
    id: String(raw.id),
    role: (raw.role as User['role']) ?? 'donor',
    name: raw.name ?? '',
    organization: raw.organization ?? '',
    email: raw.email ?? '',
    phone: raw.phone ?? '',
    area: raw.area || coord.name,
    password: '',
    status: (raw.status as User['status']) ?? 'pending',
    createdAt: raw.createdAt || Date.now(),
    lat: coord.lat,
    lng: coord.lng,
    volunteerAvailable: raw.volunteerAvailable ?? true,
  };
}

interface Ctx {
  db: DB;
  user: User | null;
  authLoading: boolean;
  setDB: (next: DB) => void;
  setSessionUser: (u: User | null) => void;
  refreshMe: () => Promise<User | null>;
  login: (userId: string) => void;
  logout: () => Promise<void>;
  reset: () => void;
}

const AppCtx = createContext<Ctx | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [db, setDbState] = useState<DB>(() => loadDB());
  const [sessionUser, setSessionUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);

  useEffect(() => {
    saveDB(db);
  }, [db]);

  const refreshMe = useCallback(async (): Promise<User | null> => {
    try {
      const res = await apiFetch('/api/me');
      if (!res.ok) {
        saveAuthToken(null);
        setSessionUser(null);
        return null;
      }
      const data = await res.json();
      if (data.ok && data.user) {
        const mapped = mapApiUser(data.user);
        setSessionUser(mapped);
        return mapped;
      }
      setSessionUser(null);
      return null;
    } catch {
      return null;
    } finally {
      setAuthLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshMe();
  }, [refreshMe]);

  const setDB = (next: DB) => setDbState({ ...next });

  const login = (userId: string) => setDbState((d) => ({ ...d, currentUserId: userId }));

  const logout = async () => {
    try {
      await apiFetch('/api/logout', { method: 'POST' });
    } catch {
      // ignore network error on logout
    }
    saveAuthToken(null);
    setSessionUser(null);
    setDbState((d) => ({ ...d, currentUserId: null }));
  };

  const reset = () => {
    saveAuthToken(null);
    setSessionUser(null);
    setDbState(resetDB());
  };

  const user = sessionUser ?? db.users.find((u) => u.id === db.currentUserId) ?? null;

  return (
    <AppCtx.Provider
      value={{ db, user, authLoading, setDB, setSessionUser, refreshMe, login, logout, reset }}
    >
      {children}
    </AppCtx.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppCtx);
  if (!ctx) throw new Error('useApp must be used within AppProvider');
  return ctx;
}