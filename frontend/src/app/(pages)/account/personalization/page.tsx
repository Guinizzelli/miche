"use client";

import type { ReactNode } from "react";
import { Contrast, FileCog, FileText, Moon, Sparkles } from "lucide-react";
import {
    DEFAULT_DOCX_TECHNICAL_PROMPT,
    type ContrastMode,
    type DocxEditMode,
    type DocxGenerationMode,
    type EmphasisMode,
    type ThemeMode,
    useAppearance,
} from "@/app/theme/AppearanceProvider";
import { useI18n } from "@/app/i18n/I18nProvider";

export default function PersonalizationSettingsPage() {
    const { t } = useI18n();
    const {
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
    } = useAppearance();

    return (
        <div className="space-y-8">
            <div>
                <div className="mb-3 flex items-center gap-2">
                    <h2 className="text-2xl font-medium font-serif">
                        {t("account.personalization.title")}
                    </h2>
                </div>
                <p className="max-w-xl text-sm text-gray-500">
                    {t("account.personalization.help")}
                </p>
            </div>

            <SegmentedSetting<ThemeMode>
                icon={<Moon className="h-4 w-4 text-gray-500" />}
                label={t("account.personalization.theme")}
                value={theme}
                onChange={setTheme}
                options={[
                    {
                        value: "light",
                        label: t("account.personalization.theme.light"),
                    },
                    {
                        value: "dark",
                        label: t("account.personalization.theme.dark"),
                    },
                ]}
            />

            <SegmentedSetting<ContrastMode>
                icon={<Contrast className="h-4 w-4 text-gray-500" />}
                label={t("account.personalization.contrast")}
                value={contrast}
                onChange={setContrast}
                options={[
                    {
                        value: "normal",
                        label: t("account.personalization.contrast.normal"),
                    },
                    {
                        value: "high",
                        label: t("account.personalization.contrast.high"),
                    },
                ]}
            />

            <SegmentedSetting<EmphasisMode>
                icon={<Sparkles className="h-4 w-4 text-gray-500" />}
                label={t("account.personalization.emphasis")}
                value={emphasis}
                onChange={setEmphasis}
                options={[
                    {
                        value: "subtle",
                        label: t("account.personalization.emphasis.subtle"),
                    },
                    {
                        value: "strong",
                        label: t("account.personalization.emphasis.strong"),
                    },
                ]}
            />

            <SegmentedSetting<DocxGenerationMode>
                icon={<FileText className="h-4 w-4 text-gray-500" />}
                label={t("account.personalization.docx_mode")}
                help={t("account.personalization.docx_mode.help")}
                value={docxMode}
                onChange={setDocxMode}
                options={[
                    {
                        value: "structured",
                        label: t("account.personalization.docx_mode.structured"),
                    },
                    {
                        value: "ai",
                        label: t("account.personalization.docx_mode.ai"),
                    },
                ]}
            />

            <SegmentedSetting<DocxEditMode>
                icon={<FileCog className="h-4 w-4 text-gray-500" />}
                label={t("account.personalization.docx_edit_mode")}
                help={t("account.personalization.docx_edit_mode.help")}
                value={docxEditMode}
                onChange={setDocxEditMode}
                options={[
                    {
                        value: "standard",
                        label: t("account.personalization.docx_edit_mode.standard"),
                    },
                    {
                        value: "two_pass",
                        label: t("account.personalization.docx_edit_mode.two_pass"),
                    },
                ]}
            />

            {docxEditMode === "two_pass" ? (
                <section className="space-y-3">
                    <div className="flex items-center justify-between gap-3">
                        <div>
                            <div className="text-sm font-medium text-gray-800 dark:text-gray-200">
                                {t("account.personalization.docx_technical_prompt")}
                            </div>
                            <p className="mt-1 max-w-xl text-sm text-gray-500 dark:text-gray-400">
                                {t("account.personalization.docx_technical_prompt.help")}
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={() =>
                                setDocxTechnicalPrompt(DEFAULT_DOCX_TECHNICAL_PROMPT)
                            }
                            className="rounded-md border border-gray-200 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-neutral-900"
                        >
                            {t("account.personalization.docx_technical_prompt.reset")}
                        </button>
                    </div>
                    <textarea
                        value={docxTechnicalPrompt}
                        onChange={(event) =>
                            setDocxTechnicalPrompt(event.target.value)
                        }
                        rows={5}
                        className="w-full max-w-2xl rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900 outline-none focus:border-gray-400 dark:border-gray-700 dark:bg-neutral-950 dark:text-gray-100 dark:focus:border-gray-500"
                    />
                </section>
            ) : null}
        </div>
    );
}

function SegmentedSetting<T extends string>({
    icon,
    label,
    help,
    value,
    onChange,
    options,
}: {
    icon: ReactNode;
    label: string;
    help?: string;
    value: T;
    onChange: (value: T) => void;
    options: Array<{ value: T; label: string }>;
}) {
    return (
        <section className="space-y-3">
            <div className="flex items-center gap-2 text-sm font-medium text-gray-800 dark:text-gray-200">
                {icon}
                {label}
            </div>
            {help ? <p className="max-w-xl text-sm text-gray-500 dark:text-gray-400">{help}</p> : null}
            <div className="inline-flex rounded-lg border border-gray-200 bg-white p-1 dark:border-gray-700 dark:bg-neutral-950">
                {options.map((option) => (
                    <button
                        key={option.value}
                        type="button"
                        onClick={() => onChange(option.value)}
                        className={`rounded-md px-3 py-1.5 text-sm transition-colors ${
                            value === option.value
                                ? "bg-gray-900 text-white dark:bg-gray-100 dark:text-gray-900"
                                : "text-gray-700 hover:bg-gray-50 dark:text-gray-400 dark:hover:bg-neutral-900"
                        }`}
                    >
                        {option.label}
                    </button>
                ))}
            </div>
        </section>
    );
}
