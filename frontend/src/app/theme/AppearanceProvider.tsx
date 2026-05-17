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
export type DocxEditMode = "standard" | "two_pass";

export const DEFAULT_DOCX_TECHNICAL_PROMPT =
    "Choisis l'operation DOCX la plus petite et sure. Pour ajouter un nouveau (b), (c), sous-paragraphe ou item dans une liste Word existante, utilise insert_list_item_after avec une ancre dans le texte de l'item precedent, jamais replace_clause_block. N'inclus jamais de numerotation manuelle dans insert_text.";

interface AppearanceContextValue {
    theme: ThemeMode;
    contrast: ContrastMode;
    emphasis: EmphasisMode;
    docxMode: DocxGenerationMode;
    docxEditMode: DocxEditMode;
    docxTechnicalPrompt: string;
    setTheme: (theme: ThemeMode) => void;
    setContrast: (contrast: ContrastMode) => void;
    setEmphasis: (emphasis: EmphasisMode) => void;
    setDocxMode: (mode: DocxGenerationMode) => void;
    setDocxEditMode: (mode: DocxEditMode) => void;
    setDocxTechnicalPrompt: (prompt: string) => void;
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
            docxEditMode: "standard" as DocxEditMode,
            docxTechnicalPrompt: DEFAULT_DOCX_TECHNICAL_PROMPT,
        };
    }
    try {
        const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as Partial<{
            theme: ThemeMode;
            contrast: ContrastMode;
            emphasis: EmphasisMode;
            docxMode: DocxGenerationMode;
            docxEditMode: DocxEditMode;
            docxTechnicalPrompt: string;
        }>;
        return {
            theme: parsed.theme ?? "light",
            contrast: parsed.contrast ?? "normal",
            emphasis: parsed.emphasis ?? "subtle",
            docxMode: parsed.docxMode ?? "structured",
            docxEditMode: parsed.docxEditMode ?? "standard",
            docxTechnicalPrompt:
                parsed.docxTechnicalPrompt ?? DEFAULT_DOCX_TECHNICAL_PROMPT,
        };
    } catch {
        return {
            theme: "light" as ThemeMode,
            contrast: "normal" as ContrastMode,
            emphasis: "subtle" as EmphasisMode,
            docxMode: "structured" as DocxGenerationMode,
            docxEditMode: "standard" as DocxEditMode,
            docxTechnicalPrompt: DEFAULT_DOCX_TECHNICAL_PROMPT,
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
    const [docxEditMode, setDocxEditMode] = useState<DocxEditMode>(
        initial.docxEditMode,
    );
    const [docxTechnicalPrompt, setDocxTechnicalPrompt] = useState(
        initial.docxTechnicalPrompt,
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
                JSON.stringify({
                    theme,
                    contrast,
                    emphasis,
                    docxMode,
                    docxEditMode,
                    docxTechnicalPrompt,
                }),
            );
        } catch {
            // ignore
        }
    }, [theme, contrast, emphasis, docxMode, docxEditMode, docxTechnicalPrompt]);

    const value = useMemo<AppearanceContextValue>(
        () => ({
            theme,
            contrast,
            emphasis,
            docxMode,
            docxEditMode,
            docxTechnicalPrompt,
            setTheme,
            setContrast,
            setEmphasis,
            setDocxMode,
            setDocxEditMode,
            setDocxTechnicalPrompt,
        }),
        [theme, contrast, emphasis, docxMode, docxEditMode, docxTechnicalPrompt],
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
