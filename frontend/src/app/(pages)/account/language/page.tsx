"use client";

import { useI18n } from "@/app/i18n/I18nProvider";

export default function LanguageSettingsPage() {
    const {
        locale,
        setLocale,
        systemPromptLocale,
        setSystemPromptLocale,
        t,
    } = useI18n();
    const buttonClass = (active: boolean) =>
        `px-3 py-1.5 text-sm rounded-md transition-colors ${
            active
                ? "bg-gray-900 text-white dark:bg-white dark:text-gray-900"
                : "text-gray-700 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-white/10"
        }`;

    return (
        <div className="space-y-4">
            <div className="pb-6">
                <div className="flex items-center gap-2 mb-4">
                    <h2 className="text-2xl font-medium font-serif">
                        {t("account.language.title")}
                    </h2>
                </div>
                <p className="text-sm text-gray-500 mb-3">
                    {t("account.language.help")}
                </p>

                <div className="space-y-5">
                    <section>
                        <h3 className="mb-2 text-sm font-medium text-gray-900 dark:text-gray-100">
                            {t("account.language.interface_title")}
                        </h3>
                        <div className="inline-flex rounded-lg border border-gray-200 bg-white p-1 dark:border-white/10 dark:bg-white/5">
                            <button
                                type="button"
                                onClick={() => setLocale("fr")}
                                className={buttonClass(locale === "fr")}
                            >
                                {t("account.language.fr")}
                            </button>
                            <button
                                type="button"
                                onClick={() => setLocale("en")}
                                className={buttonClass(locale === "en")}
                            >
                                {t("account.language.en")}
                            </button>
                        </div>
                    </section>

                    <section>
                        <h3 className="mb-1 text-sm font-medium text-gray-900 dark:text-gray-100">
                            {t("account.language.system_prompt_title")}
                        </h3>
                        <p className="mb-2 text-xs text-gray-500 dark:text-gray-400">
                            {t("account.language.system_prompt_help")}
                        </p>
                        <div className="inline-flex rounded-lg border border-gray-200 bg-white p-1 dark:border-white/10 dark:bg-white/5">
                            <button
                                type="button"
                                onClick={() => setSystemPromptLocale("fr")}
                                className={buttonClass(
                                    systemPromptLocale === "fr",
                                )}
                            >
                                {t("account.language.fr")}
                            </button>
                            <button
                                type="button"
                                onClick={() => setSystemPromptLocale("en")}
                                className={buttonClass(
                                    systemPromptLocale === "en",
                                )}
                            >
                                {t("account.language.en")}
                            </button>
                        </div>
                    </section>
                </div>
            </div>
        </div>
    );
}
