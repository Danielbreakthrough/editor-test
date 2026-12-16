"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { apiFetch } from "@/lib/api";

const AuthContext = createContext(null);

const TOKEN_KEY = "auth_token";
const EMAIL_KEY = "auth_email";

function readStorage(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null; // private mode / blocked storage
  }
}

function writeStorage(key, value) {
  try {
    if (value == null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    /* storage unavailable: the session just won't survive a reload */
  }
}

export function AuthProvider({ children }) {
  const [email, setEmail] = useState(null);
  const [token, setToken] = useState(null);
  // False until we've looked in localStorage, so pages don't treat a returning
  // visitor as logged-out for one render and bounce them away.
  const [ready, setReady] = useState(false);

  const logout = useCallback(() => {
    writeStorage(TOKEN_KEY, null);
    writeStorage(EMAIL_KEY, null);
    setToken(null);
    setEmail(null);
  }, []);

  const login = useCallback((newToken, newEmail) => {
    writeStorage(TOKEN_KEY, newToken);
    writeStorage(EMAIL_KEY, newEmail);
    setToken(newToken);
    setEmail(newEmail);
  }, []);

  useEffect(() => {
    const storedToken = readStorage(TOKEN_KEY);
    const storedEmail = readStorage(EMAIL_KEY);
    if (storedToken && storedEmail) {
      setToken(storedToken);
      setEmail(storedEmail);

      // Quietly confirm the session is still valid; drop it if it expired.
      apiFetch("/auth/me", { headers: { Authorization: `Bearer ${storedToken}` } })
        .then((response) => {
          if (response.status === 401) logout();
        })
        .catch(() => {
          /* offline or server asleep: keep the session, try again next visit */
        });
    }
    setReady(true);
  }, [logout]);

  const value = useMemo(
    () => ({ email, token, ready, login, logout, isLoggedIn: Boolean(token) }),
    [email, token, ready, login, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return (
    useContext(AuthContext) ?? {
      email: null,
      token: null,
      ready: true,
      isLoggedIn: false,
      login() {},
      logout() {},
    }
  );
}
