import { useState, useCallback } from "react";

const SESSION_KEY = "fp_authed";

export function useAuth() {
  const [isAuthed, setIsAuthed] = useState(
    () => sessionStorage.getItem(SESSION_KEY) === "true"
  );

  const login = useCallback((password) => {
    const secret = import.meta.env.VITE_SECRET;
    if (secret && password === secret) {
      sessionStorage.setItem(SESSION_KEY, "true");
      setIsAuthed(true);
      return true;
    }
    return false;
  }, []);

  const logout = useCallback(() => {
    sessionStorage.removeItem(SESSION_KEY);
    setIsAuthed(false);
  }, []);

  return { isAuthed, login, logout };
}
