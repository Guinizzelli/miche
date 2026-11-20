"use client";

import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Check, AlertCircle } from "lucide-react";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { isModelAvailable } from "@/app/lib/modelAvailability";
import type { ApiKeyState } from "@/app/lib/mikeApi";

export interface ModelOption {
    id: string;
    label: string;
    group: "Anthropic" | "Google" | "OpenAI" | "MiniMax" | "DeepSeek";
    priceLabel: string;
    priceTier: "cheap" | "standard" | "premium" | "ultra";
    priceRange: string;
    inputPrice: string;
    outputPrice: string;
}

export const MODELS: ModelOption[] = [
    {
        id: "claude-opus-5-5",
        label: "Claude Opus 5.5",
        group: "Anthropic",
        priceLabel: "$$",
        priceTier: "ultra",
        priceRange: "Prix par 1M tokens : entree $4 / sortie $20",
        inputPrice: "$4",
        outputPrice: "$20",
    },
    {
        id: "claude-sonnet-5-5",
        label: "Claude Sonnet 5.5",
        group: "Anthropic",
        priceLabel: "$$",
        priceTier: "premium",
        priceRange: "Prix par 1M tokens : entree $2 / sortie $10",
        inputPrice: "$2",
        outputPrice: "$10",
    },
    {
        id: "claude-haiku-5-5",
        label: "Claude Haiku 5.5",
        group: "Anthropic",
        priceLabel: "$",
        priceTier: "cheap",
        priceRange: "Prix par 1M tokens : entree $0.10 / sortie $0.50",
        inputPrice: "$0.10",
        outputPrice: "$0.50",
    },
    {
        id: "gemini-3.1-pro-preview",
        label: "Gemini 3.1 Pro",
        group: "Google",
        priceLabel: "$$",
        priceTier: "premium",
        priceRange: "Prix par 1M tokens : entree $2 / sortie $12 (jusqu'a 200k tokens)",
        inputPrice: "$2",
        outputPrice: "$12",
    },
    {
        id: "gemini-3.8-flash",
        label: "Gemini 3.8 Flash",
        group: "Google",
        priceLabel: "$",
        priceTier: "standard",
        priceRange: "Prix par 1M tokens : entree $0.75 / sortie $3.75 (tarif promo jusqu'au 31/12/2026)",
        inputPrice: "$0.75",
        outputPrice: "$3.75",
    },
    {
        id: "gemini-3.5-flash-lite",
        label: "Gemini 3.5 Flash-Lite",
        group: "Google",
        priceLabel: "$",
        priceTier: "cheap",
        priceRange: "Prix par 1M tokens : entree $0.30 / sortie $2.50",
        inputPrice: "$0.30",
        outputPrice: "$2.50",
    },
    {
        id: "gpt-6-astra",
        label: "GPT-6 Astra",
        group: "OpenAI",
        priceLabel: "$$",
        priceTier: "ultra",
        priceRange: "Prix par 1M tokens : entree $5 / sortie $25",
        inputPrice: "$5",
        outputPrice: "$25",
    },
    {
        id: "gpt-6.1-sol",
        label: "GPT-6.1 Sol",
        group: "OpenAI",
        priceLabel: "$$",
        priceTier: "premium",
        priceRange: "Prix par 1M tokens : entree $1 / sortie $5",
        inputPrice: "$1",
        outputPrice: "$5",
    },
    {
        id: "gpt-6.1-terra",
        label: "GPT-6.1 Terra",
        group: "OpenAI",
        priceLabel: "$",
        priceTier: "standard",
        priceRange: "Prix par 1M tokens : entree $0.50 / sortie $2.50",
        inputPrice: "$0.50",
        outputPrice: "$2.50",
    },
    {
        id: "gpt-6-luna",
        label: "GPT-6 Luna",
        group: "OpenAI",
        priceLabel: "$",
        priceTier: "cheap",
        priceRange: "Prix par 1M tokens : entree $0.05 / sortie $0.25",
        inputPrice: "$0.05",
        outputPrice: "$0.25",
    },
    {
        id: "MiniMax-M3.1-Flash",
        label: "MiniMax M3.1 Flash",
        group: "MiniMax",
        priceLabel: "$",
        priceTier: "cheap",
        priceRange: "Prix par 1M tokens : entree $0.15 / sortie $0.60",
        inputPrice: "$0.15",
        outputPrice: "$0.60",
    },
    {
        id: "deepseek-flash",
        label: "DeepSeek V4.1 Flash",
        group: "DeepSeek",
        priceLabel: "$",
        priceTier: "cheap",
        priceRange: "Prix par 1M tokens : entree $0.30 / sortie $1.20 en heures de pointe (tarif variable) ",
        inputPrice: "$0.30",
        outputPrice: "$1.20",
    },
];

export const DEFAULT_MODEL_ID = "gemini-3.8-flash";

export const ALLOWED_MODEL_IDS = new Set(MODELS.map((m) => m.id));

const GROUP_ORDER: ModelOption["group"][] = [
    "Anthropic",
    "Google",
    "OpenAI",
    "MiniMax",
    "DeepSeek",
];

export function ModelPriceBadge({ model }: { model: ModelOption }) {
    const ref = useRef<HTMLSpanElement | null>(null);
    const [tooltip, setTooltip] = useState<{
        top: number;
        left: number;
        side: "left" | "right";
    } | null>(null);

    const showTooltip = () => {
        const rect = ref.current?.getBoundingClientRect();
        if (!rect) return;
        const tooltipWidth = 240;
        const fitsRight = rect.right + tooltipWidth + 12 < window.innerWidth;
        setTooltip({
            top: rect.top + rect.height / 2,
            left: fitsRight ? rect.right + 8 : rect.left - 8,
            side: fitsRight ? "right" : "left",
        });
    };

    return (
        <>
            <span
                ref={ref}
                className="shrink-0 px-0.5 text-[10px] font-medium leading-none text-gray-400 outline-none hover:text-gray-600 focus:text-gray-600"
                aria-label={model.priceRange}
                tabIndex={0}
                onMouseEnter={showTooltip}
                onMouseLeave={() => setTooltip(null)}
                onFocus={showTooltip}
                onBlur={() => setTooltip(null)}
            >
                {model.priceLabel}
            </span>
            {tooltip &&
                createPortal(
                    <div
                        className="pointer-events-none fixed z-[1000] w-64 rounded-lg border border-gray-200/80 bg-white/95 p-2.5 text-[11px] font-normal text-gray-600 shadow-[0_10px_30px_rgba(15,23,42,0.14)] ring-1 ring-black/[0.02] backdrop-blur dark:border-white/10 dark:bg-[#242424]/95 dark:text-gray-300 dark:shadow-[0_10px_30px_rgba(0,0,0,0.35)] dark:ring-white/[0.04]"
                        style={{
                            top: tooltip.top,
                            left: tooltip.left,
                            transform:
                                tooltip.side === "right"
                                    ? "translateY(-50%)"
                                    : "translate(-100%, -50%)",
                        }}
                    >
                        <div className="mb-2 border-b border-gray-100 pb-1.5 text-[10px] font-semibold uppercase tracking-wide text-gray-600 dark:border-white/10 dark:text-gray-200">
                            Prix / 1M tokens
                        </div>
                        <div className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5">
                            <span className="text-gray-500 dark:text-gray-400">Entree</span>
                            <span className="font-medium tabular-nums text-gray-800 dark:text-gray-100">
                                {model.inputPrice}
                            </span>
                            <span className="text-gray-500 dark:text-gray-400">Sortie</span>
                            <span className="font-medium tabular-nums text-gray-800 dark:text-gray-100">
                                {model.outputPrice}
                            </span>
                        </div>
                    </div>,
                    document.body,
                )}
        </>
    );
}

interface Props {
    value: string;
    onChange: (id: string) => void;
    apiKeys?: ApiKeyState;
    disabled?: boolean;
}

export function ModelToggle({ value, onChange, apiKeys, disabled = false }: Props) {
    const [isOpen, setIsOpen] = useState(false);
    const selected = MODELS.find((m) => m.id === value);
    const selectedLabel = selected?.label ?? value;
    const selectedAvailable = apiKeys
        ? isModelAvailable(value, apiKeys)
        : true;

    return (
        <DropdownMenu onOpenChange={setIsOpen}>
            <DropdownMenuTrigger asChild>
                <button
                    type="button"
                    disabled={disabled}
                    className={`flex items-center gap-1.5 rounded-lg px-2 h-8 text-sm transition-colors cursor-pointer text-gray-600 hover:bg-gray-100 hover:text-gray-900 disabled:cursor-not-allowed disabled:opacity-50 dark:text-gray-500 dark:hover:bg-gray-50 dark:hover:text-gray-900 ${isOpen ? "bg-gray-100 text-gray-900 dark:bg-gray-50 dark:text-gray-900" : ""}`}
                    title={
                        !selectedAvailable
                            ? "API key missing for selected model"
                            : "Choisir un modèle"
                    }
                >
                    {!selectedAvailable && (
                        <AlertCircle className="h-3 w-3 shrink-0 text-red-500" />
                    )}
                    <span className="max-w-[140px] truncate">{selectedLabel}</span>
                    <ChevronDown
                        className={`h-3 w-3 shrink-0 transition-transform duration-200 ${isOpen ? "rotate-180" : ""}`}
                    />
                </button>
            </DropdownMenuTrigger>
            {/* Use a high z-index so the menu renders above full-screen modals (Flow run wizard, etc.). */}
            <DropdownMenuContent className="w-56 z-[300]" side="top" align="start">
                {GROUP_ORDER.map((group, gi) => {
                    const items = MODELS.filter((m) => m.group === group);
                    if (items.length === 0) return null;
                    return (
                        <div key={group}>
                            {gi > 0 && <DropdownMenuSeparator />}
                            <DropdownMenuLabel className="text-[10px] uppercase tracking-wider text-gray-400">
                                {group}
                            </DropdownMenuLabel>
                            {items.map((m) => {
                                const available = apiKeys
                                    ? isModelAvailable(m.id, apiKeys)
                                    : true;
                                return (
                                    <DropdownMenuItem
                                        key={m.id}
                                        className="cursor-pointer"
                                        onSelect={() => {
                                            if (!disabled) onChange(m.id);
                                        }}
                                    >
                                        <span className="min-w-0 flex-1">
                                            <span className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
                                                <span
                                                    className={`truncate ${available ? "" : "text-gray-400"}`}
                                                >
                                                    {m.label}
                                                </span>
                                                <span className="flex min-w-[38px] items-center justify-end gap-1">
                                                    <ModelPriceBadge model={m} />
                                                    {!available && (
                                                        <AlertCircle
                                                            className="h-3.5 w-3.5 shrink-0 text-red-500"
                                                            aria-label="API key missing"
                                                        />
                                                    )}
                                                </span>
                                            </span>
                                        </span>
                                        {m.id === value && available && (
                                            <Check className="h-3.5 w-3.5 text-gray-600 ml-1" />
                                        )}
                                    </DropdownMenuItem>
                                );
                            })}
                        </div>
                    );
                })}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
