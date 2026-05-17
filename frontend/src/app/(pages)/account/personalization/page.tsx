"use client";

import type { ReactNode } from "react";
import { Contrast, FileText, Moon, Sparkles } from "lucide-react";
import {
    type ContrastMode,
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
        setTheme,
        setContrast,
        setEmphasis,
        setDocxMode,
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
            <div className="flex items-center gap-2 text-sm font-medium text-gray-800">
                {icon}
                {label}
            </div>
            {help ? <p className="max-w-xl text-sm text-gray-500">{help}</p> : null}
            <div className="inline-flex rounded-lg border border-gray-200 bg-white p-1 dark:border-gray-700 dark:bg-gray-50">
                {options.map((option) => (
                    <button
                        key={option.value}
                        type="button"
                        onClick={() => onChange(option.value)}
                        className={`rounded-md px-3 py-1.5 text-sm transition-colors ${
                            value === option.value
                                ? "bg-gray-900 text-white dark:bg-gray-100 dark:text-gray-900"
                                : "text-gray-700 hover:bg-gray-50 dark:text-gray-500 dark:hover:bg-gray-100"
                        }`}
                    >
                        {option.label}
                    </button>
                ))}
            </div>
        </section>
    );
}
