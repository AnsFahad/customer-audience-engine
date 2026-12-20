"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";

export type ThemeMode = "dark" | "light";

interface ConsoleModeContextValue {
  devTelemetry: boolean;
  setDevTelemetry: React.Dispatch<React.SetStateAction<boolean>>;
  theme: ThemeMode;
  setTheme: (next: ThemeMode) => void;
  toggleTheme: () => void;
}

const STORAGE_KEY = "pulsestack-theme";

const ConsoleModeContext = createContext<ConsoleModeContextValue>({
  devTelemetry: false,
  setDevTelemetry: () => {},
  theme: "dark",
  setTheme: () => {},
  toggleTheme: () => {},
});

function applyHtmlTheme(mode: ThemeMode) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (mode === "dark") {
    root.classList.add("dark");
  } else {
    root.classList.remove("dark");
  }
}

export function ConsoleModeProvider({ children }: { children: React.ReactNode }) {
  const [devTelemetry, setDevTelemetry] = useState<boolean>(false);
  const [theme, setThemeState] = useState<ThemeMode>("dark");

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === "light" || saved === "dark") {
        applyHtmlTheme(saved);
        if (saved === "light") {
          // Schedule async state sync so react-hooks/set-state-in-effect stays happy
          window.requestAnimationFrame(() => setThemeState("light"));
        }
        return;
      }
    } catch {
      // ignore storage restrictions
    }
    applyHtmlTheme("dark");
  }, []);

  const setTheme = useCallback((next: ThemeMode) => {
    setThemeState(next);
    applyHtmlTheme(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore storage restrictions
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(theme === "dark" ? "light" : "dark");
  }, [setTheme, theme]);

  return (
    <ConsoleModeContext.Provider
      value={{ devTelemetry, setDevTelemetry, theme, setTheme, toggleTheme }}
    >
      {children}
    </ConsoleModeContext.Provider>
  );
}

export function useConsoleMode() {
  return useContext(ConsoleModeContext);
}
