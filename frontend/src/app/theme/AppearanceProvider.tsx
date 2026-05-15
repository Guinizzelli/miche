"use client";

import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useState,
} from "react";

export type ThemeAccent = "blue" | "emerald" | "violet" | "rose" | "amber" | "tricolor";
export type ThemeMode = "light" | "dark";
export type ContrastMode = "normal" | "high";
export type EmphasisMode = "subtle" | "strong";

interface AppearanceContextValue {
    theme: ThemeMode;
    accent: ThemeAccent;
    contrast: ContrastMode;
    emphasis: EmphasisMode;
    setTheme: (theme: ThemeMode) => void;
    setAccent: (accent: ThemeAccent) => void;
    setContrast: (contrast: ContrastMode) => void;
    setEmphasis: (emphasis: EmphasisMode) => void;
}

const STORAGE_KEY = "mike_appearance";

const AppearanceContext = createContext<AppearanceContextValue | null>(null);

function readInitialAppearance() {
    if (typeof window === "undefined") {
        return {
            theme: "light" as ThemeMode,
            accent: "blue" as ThemeAccent,
            contrast: "normal" as ContrastMode,
            emphasis: "subtle" as EmphasisMode,
        };
    }
    try {
        const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as Partial<{
            theme: ThemeMode;
            accent: ThemeAccent;
            contrast: ContrastMode;
            emphasis: EmphasisMode;
        }>;
        return {
            theme: parsed.theme ?? "light",
            accent: parsed.accent ?? "blue",
            contrast: parsed.contrast ?? "normal",
            emphasis: parsed.emphasis ?? "subtle",
        };
    } catch {
        return {
            theme: "light" as ThemeMode,
            accent: "blue" as ThemeAccent,
            contrast: "normal" as ContrastMode,
            emphasis: "subtle" as EmphasisMode,
        };
    }
}

export function AppearanceProvider({ children }: { children: React.ReactNode }) {
    const initial = useMemo(() => readInitialAppearance(), []);
    const [theme, setTheme] = useState<ThemeMode>(initial.theme);
    const [accent, setAccent] = useState<ThemeAccent>(initial.accent);
    const [contrast, setContrast] = useState<ContrastMode>(initial.contrast);
    const [emphasis, setEmphasis] = useState<EmphasisMode>(initial.emphasis);

    useEffect(() => {
        const root = document.documentElement;
        root.dataset.theme = theme;
        root.dataset.accent = accent;
        root.dataset.contrast = contrast;
        root.dataset.emphasis = emphasis;
        root.classList.toggle("dark", theme === "dark");
        try {
            window.localStorage.setItem(
                STORAGE_KEY,
                JSON.stringify({ theme, accent, contrast, emphasis }),
            );
        } catch {
            // ignore
        }
    }, [theme, accent, contrast, emphasis]);

    const value = useMemo<AppearanceContextValue>(
        () => ({
            theme,
            accent,
            contrast,
            emphasis,
            setTheme,
            setAccent,
            setContrast,
            setEmphasis,
        }),
        [theme, accent, contrast, emphasis],
    );

    return (
        <AppearanceContext.Provider value={value}>
            {children}
        </AppearanceContext.Provider>
    );
}

export function useAppearance() {
    const context = useContext(AppearanceContext);
    if (!context) {
        throw new Error("useAppearance must be used within AppearanceProvider");
    }
    return context;
}
