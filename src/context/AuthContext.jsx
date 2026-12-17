"use client";

import { createContext, useCallback, useContext, useMemo } from "react";
import useSWR from "swr";
import { apiFetch } from "@/lib/api";

const AuthContext = createContext(null);

async function fetchCurrentUser() {
  const response = await apiFetch("/auth/me", { credentials: "include" });
  if (!response.ok) return null;
  return response.json();
}

export function AuthProvider({ children }) {
  const { data, isLoading, mutate } = useSWR("auth-me", fetchCurrentUser, {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
  });
  const user = data ?? null;
  const refresh = useCallback(() => mutate(), [mutate]);
  const login = useCallback((currentUser) => mutate(currentUser, false), [mutate]);
  const logout = useCallback(async () => {
    try {
      await apiFetch("/auth/logout", { method: "POST", credentials: "include" });
    } finally {
      await mutate(null, false);
    }
  }, [mutate]);

  const value = useMemo(() => ({
    user,
    email: user?.email ?? null,
    role: user?.role ?? "user",
    ready: !isLoading,
    refresh,
    login,
    logout,
    isLoggedIn: Boolean(user),
  }), [user, isLoading, refresh, login, logout]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext) ?? {
    user: null,
    email: null,
    role: "user",
    ready: true,
    refresh: async () => null,
    login() {},
    logout: async () => {},
    isLoggedIn: false,
  };
}
