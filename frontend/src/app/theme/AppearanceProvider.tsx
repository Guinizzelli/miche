"use client";

import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useState,
} from "react";

export type ThemeMode = "light" | "dark";
export type ContrastMode = "normal" | "high";
export type EmphasisMode = "subtle" | "strong";
export type DocxGenerationMode = "structured" | "ai";

interface AppearanceContextValue {
    theme: ThemeMode;
    contrast: ContrastMode;
    emphasis: EmphasisMode;
    docxMode: DocxGenerationMode;
    setTheme: (theme: ThemeMode) => void;
    setContrast: (contrast: ContrastMode) => void;
    setEmphasis: (emphasis: EmphasisMode) => void;
    setDocxMode: (mode: DocxGenerationMode) => void;
}

const STORAGE_KEY = "mike_appearance";

const AppearanceContext = createContext<AppearanceContextValue | null>(null);

function readInitialAppearance() {
    if (typeof window === "undefined") {
        return {
            theme: "light" as ThemeMode,
            contrast: "normal" as ContrastMode,
            emphasis: "subtle" as EmphasisMode,
            docxMode: "structured" as DocxGenerationMode,
        };
    }
    try {
        const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as Partial<{
            theme: ThemeMode;
            contrast: ContrastMode;
            emphasis: EmphasisMode;
            docxMode: DocxGenerationMode;
        }>;
        return {
            theme: parsed.theme ?? "light",
            contrast: parsed.contrast ?? "normal",
            emphasis: parsed.emphasis ?? "subtle",
            docxMode: parsed.docxMode ?? "structured",
        };
    } catch {
        return {
            theme: "light" as ThemeMode,
            contrast: "normal" as ContrastMode,
            emphasis: "subtle" as EmphasisMode,
            docxMode: "structured" as DocxGenerationMode,
        };
    }
}

export function AppearanceProvider({ children }: { children: React.ReactNode }) {
    const initial = useMemo(() => readInitialAppearance(), []);
    const [theme, setTheme] = useState<ThemeMode>(initial.theme);
    const [contrast, setContrast] = useState<ContrastMode>(initial.contrast);
    const [emphasis, setEmphasis] = useState<EmphasisMode>(initial.emphasis);
    const [docxMode, setDocxMode] = useState<DocxGenerationMode>(
        initial.docxMode,
    );

    useEffect(() => {
        const root = document.documentElement;
        root.dataset.theme = theme;
        root.dataset.contrast = contrast;
        root.dataset.emphasis = emphasis;
        root.classList.toggle("dark", theme === "dark");
        try {
            window.localStorage.setItem(
                STORAGE_KEY,
                JSON.stringify({ theme, contrast, emphasis, docxMode }),
            );
        } catch {
            // ignore
        }
    }, [theme, contrast, emphasis, docxMode]);

    const value = useMemo<AppearanceContextValue>(
        () => ({
            theme,
            contrast,
            emphasis,
            docxMode,
            setTheme,
            setContrast,
            setEmphasis,
            setDocxMode,
        }),
        [theme, contrast, emphasis, docxMode],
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
