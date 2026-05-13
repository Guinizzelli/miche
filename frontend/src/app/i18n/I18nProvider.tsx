"use client";

import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useState,
} from "react";
import type { I18nKey, Locale } from "./dictionaries";
import { DICTS } from "./dictionaries";

const STORAGE_KEY = "mike_locale";
const SYSTEM_PROMPT_STORAGE_KEY = "mike_system_prompt_locale";

interface I18nContextValue {
    locale: Locale;
    setLocale: (locale: Locale) => void;
    systemPromptLocale: Locale;
    setSystemPromptLocale: (locale: Locale) => void;
    t: (key: I18nKey) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

function detectDefaultLocale(): Locale {
    if (typeof window === "undefined") return "en";
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === "fr" || stored === "en") return stored;
    const lang = (navigator.language || "").toLowerCase();
    return lang.startsWith("fr") ? "fr" : "en";
}

export function I18nProvider({ children }: { children: React.ReactNode }) {
    const [locale, setLocaleState] = useState<Locale>(() =>
        detectDefaultLocale(),
    );
    const [systemPromptLocale, setSystemPromptLocaleState] = useState<Locale>(
        () => {
            if (typeof window === "undefined") return "fr";
            const stored = window.localStorage.getItem(
                SYSTEM_PROMPT_STORAGE_KEY,
            );
            if (stored === "fr" || stored === "en") return stored;
            return detectDefaultLocale();
        },
    );

    useEffect(() => {
        try {
            window.localStorage.setItem(STORAGE_KEY, locale);
        } catch {
            // ignore
        }
    }, [locale]);

    useEffect(() => {
        try {
            window.localStorage.setItem(
                SYSTEM_PROMPT_STORAGE_KEY,
                systemPromptLocale,
            );
        } catch {
            // ignore
        }
    }, [systemPromptLocale]);

    const setLocale = useCallback((next: Locale) => {
        setLocaleState(next);
    }, []);

    const setSystemPromptLocale = useCallback((next: Locale) => {
        setSystemPromptLocaleState(next);
    }, []);

    const dict = DICTS[locale];
    const t = useCallback(
        (key: I18nKey) => {
            return dict[key] ?? key;
        },
        [dict],
    );

    const value = useMemo<I18nContextValue>(
        () => ({
            locale,
            setLocale,
            systemPromptLocale,
            setSystemPromptLocale,
            t,
        }),
        [locale, setLocale, systemPromptLocale, setSystemPromptLocale, t],
    );

    return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
    const ctx = useContext(I18nContext);
    if (!ctx) throw new Error("useI18n must be used within I18nProvider");
    return ctx;
}
