"use client";

import type { ReactNode } from "react";
import { Check, Contrast, Moon, Palette, Sparkles } from "lucide-react";
import {
    type ContrastMode,
    type EmphasisMode,
    type ThemeAccent,
    type ThemeMode,
    useAppearance,
} from "@/app/theme/AppearanceProvider";
import { useI18n } from "@/app/i18n/I18nProvider";

const ACCENTS: Array<{ value: ThemeAccent; label: string; className: string }> = [
    { value: "blue", label: "Blue", className: "bg-blue-500" },
    {
        value: "tricolor",
        label: "Bleu blanc rouge",
        className:
            "border border-gray-300 bg-[linear-gradient(90deg,#0055a4_0_33%,#ffffff_33%_66%,#ef4135_66%_100%)]",
    },
    { value: "emerald", label: "Emerald", className: "bg-emerald-500" },
    { value: "violet", label: "Violet", className: "bg-violet-500" },
    { value: "rose", label: "Rose", className: "bg-rose-500" },
    { value: "amber", label: "Amber", className: "bg-amber-500" },
];

export default function PersonalizationSettingsPage() {
    const { t } = useI18n();
    const {
        theme,
        accent,
        contrast,
        emphasis,
        setTheme,
        setAccent,
        setContrast,
        setEmphasis,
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

            <section className="space-y-3">
                <div className="flex items-center gap-2 text-sm font-medium text-gray-800">
                    <Palette className="h-4 w-4 text-gray-500" />
                    {t("account.personalization.accent")}
                </div>
                <div className="flex flex-wrap gap-2">
                    {ACCENTS.map((option) => {
                        const active = accent === option.value;
                        return (
                            <button
                                key={option.value}
                                type="button"
                                onClick={() => setAccent(option.value)}
                                className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors ${
                                    active
                                        ? "border-gray-900 bg-gray-50 text-gray-900 dark:border-gray-500 dark:bg-gray-100 dark:text-gray-900"
                                        : "border-gray-200 text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-500 dark:hover:border-gray-600 dark:hover:bg-gray-50"
                                }`}
                            >
                                <span
                                    className={`h-4 w-4 rounded-full ${option.className}`}
                                />
                                {option.label}
                                {active ? <Check className="h-3.5 w-3.5" /> : null}
                            </button>
                        );
                    })}
                </div>
            </section>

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
        </div>
    );
}

function SegmentedSetting<T extends string>({
    icon,
    label,
    value,
    onChange,
    options,
}: {
    icon: ReactNode;
    label: string;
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
