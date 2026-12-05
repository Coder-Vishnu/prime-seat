// apps/web/src/context/UserContext.tsx
'use client';

import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';

export interface UserProfile {
  id: string;
  handle: string;
  activationCode: string;
  isVip: boolean;
  phone?: string;
  topic: string;
  createdAt: string;
}

const DEFAULT_NTFY_TOPIC = process.env.NEXT_PUBLIC_NTFY_TOPIC || 'prime-seat-alerts';

export const PRESET_ACCOUNTS: Record<string, UserProfile> = {
  'PATRON-PRIME': {
    id: 'usr_patron_prime',
    handle: 'Prime Patron',
    activationCode: 'PATRON-PRIME',
    isVip: true,
    topic: DEFAULT_NTFY_TOPIC,
    createdAt: '2026-11-30T00:00:00.000Z',
  },
  'VIP-TYSONS': {
    id: 'usr_vip_tysons',
    handle: 'Tysons Premier',
    activationCode: 'VIP-TYSONS',
    isVip: true,
    topic: 'prime-seat-tysons',
    createdAt: '2026-11-30T00:00:00.000Z',
  },
  'TEST-VIP-01': {
    id: 'usr_test_vip_01',
    handle: 'VIP Tester 01',
    activationCode: 'TEST-VIP-01',
    isVip: true,
    topic: 'prime-seat-tysons-test',
    createdAt: '2026-11-30T00:00:00.000Z',
  },
};

interface UserContextType {
  user: UserProfile | null;
  isAuthenticated: boolean;
  isLoaded: boolean;
  login: (codeOrHandle: string) => Promise<UserProfile>;
  logout: () => void;
  updateUserTopic: (newTopic: string) => void;
}

const UserContext = createContext<UserContextType | undefined>(undefined);

const USER_STORAGE_KEY = 'prime-seat:user_profile';

export const UserProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [isLoaded, setIsLoaded] = useState<boolean>(false);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(USER_STORAGE_KEY);
      if (stored) {
        setUser(JSON.parse(stored));
      } else {
        // Auto-provision default Prime Patron profile if none exists
        const defaultUser = PRESET_ACCOUNTS['PATRON-PRIME'];
        setUser(defaultUser);
        localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(defaultUser));
      }
    } catch (err) {
      console.warn('Failed to parse stored user profile:', err);
    } finally {
      setIsLoaded(true);
    }
  }, []);

  const login = async (codeOrHandle: string): Promise<UserProfile> => {
    const rawInput = (codeOrHandle || '').trim();
    const upper = rawInput.toUpperCase();

    let profile: UserProfile;

    if (PRESET_ACCOUNTS[upper]) {
      profile = PRESET_ACCOUNTS[upper];
    } else {
      // Custom patron handle / activation code
      const cleanHandle = rawInput.replace(/[^a-zA-Z0-9_-]/g, '') || 'Patron';
      const cleanTopic = cleanHandle.toLowerCase();
      profile = {
        id: `usr_${cleanTopic}`,
        handle: rawInput,
        activationCode: upper,
        isVip: upper.includes('VIP') || upper.includes('PRIME'),
        topic: `prime-seat-tysons-${cleanTopic}`,
        createdAt: new Date().toISOString(),
      };
    }

    // Call /api/auth in background to register in Redis
    try {
      fetch('/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(profile),
      }).catch(() => {});
    } catch {}

    setUser(profile);
    try {
      localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(profile));
    } catch {}

    return profile;
  };

  const logout = () => {
    setUser(null);
    try {
      localStorage.removeItem(USER_STORAGE_KEY);
    } catch {}
  };

  const updateUserTopic = (newTopic: string) => {
    if (!user) return;
    const updated = { ...user, topic: newTopic.trim() };
    setUser(updated);
    try {
      localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(updated));
      fetch('/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updated),
      }).catch(() => {});
    } catch {}
  };

  return (
    <UserContext.Provider
      value={{
        user,
        isAuthenticated: !!user,
        isLoaded,
        login,
        logout,
        updateUserTopic,
      }}
    >
      {children}
    </UserContext.Provider>
  );
};

export function useUser(): UserContextType {
  const context = useContext(UserContext);
  if (!context) {
    // Graceful fallback for isolated component unit testing
    return {
      user: PRESET_ACCOUNTS['PATRON-PRIME'],
      isAuthenticated: true,
      isLoaded: true,
      login: async () => PRESET_ACCOUNTS['PATRON-PRIME'],
      logout: () => {},
      updateUserTopic: () => {},
    };
  }
  return context;
}
