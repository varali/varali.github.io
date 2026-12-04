import { useState, useCallback } from "react";

// Remembers the login on this device so the sanctum (schedule, journal)
// doesn't ask for the password every time the tab is closed. "logout" forgets
// it. The login also lapses after STAY_DAYS without a visit.
const AUTH_KEY = "fp_authed_until";
const OLD_SESSION_KEY = "fp_authed";
const STAY_DAYS = 90;

function rememberLogin() {
  try {
    const until = Date.now() + STAY_DAYS * 24 * 60 * 60 * 1000;
    localStorage.setItem(AUTH_KEY, String(until));
  } catch {
    // Storage blocked (private mode): fall back to this tab only.
    try {
      sessionStorage.setItem(OLD_SESSION_KEY, "true");
    } catch {
      // Nothing we can do; the login lasts until the page reloads.
    }
  }
}

function forgetLogin() {
  try {
    localStorage.removeItem(AUTH_KEY);
  } catch {
    // ignore
  }
  try {
    sessionStorage.removeItem(OLD_SESSION_KEY);
  } catch {
    // ignore
  }
}

function isRemembered() {
  try {
    const until = Number(localStorage.getItem(AUTH_KEY));
    if (until && until > Date.now()) {
      rememberLogin(); // each visit pushes the expiry out again
      return true;
    }
    if (until) localStorage.removeItem(AUTH_KEY);
  } catch {
    // fall through
  }
  try {
    return sessionStorage.getItem(OLD_SESSION_KEY) === "true";
  } catch {
    return false;
  }
}

export function useAuth() {
  const [isAuthed, setIsAuthed] = useState(isRemembered);

  const login = useCallback((password) => {
    const secret = import.meta.env.VITE_SECRET;
    if (secret && password === secret) {
      rememberLogin();
      setIsAuthed(true);
      return true;
    }
    return false;
  }, []);

  const logout = useCallback(() => {
    forgetLogin();
    setIsAuthed(false);
  }, []);

  return { isAuthed, login, logout };
}
