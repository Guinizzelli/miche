"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
    Plus,
    Library,
    Table2,
    MessageSquare,
    Wand2,
    User,
    ChevronDown,
    Check,
    Upload,
} from "lucide-react";
import { HeaderSearchBtn } from "../shared/HeaderSearchBtn";
import {
    listWorkflows,
    deleteWorkflow,
    listHiddenWorkflows,
    hideWorkflow,
    unhideWorkflow,
} from "@/app/lib/mikeApi";
import type { MikeWorkflow } from "../shared/types";
import { BUILT_IN_WORKFLOWS, BUILT_IN_IDS } from "./builtinWorkflows";
import { DisplayWorkflowModal } from "./DisplayWorkflowModal";
import { NewWorkflowModal } from "./NewWorkflowModal";
import { ImportCanvasBlueprintModal } from "./ImportCanvasBlueprintModal";
import { ToolbarTabs } from "../shared/ToolbarTabs";
import { RowActions } from "../shared/RowActions";
import { MikeIcon } from "@/components/chat/mike-icon";
import { useAuth } from "@/contexts/AuthContext";
import { useI18n } from "@/app/i18n/I18nProvider";

type Tab = "all" | "builtin" | "custom" | "canvas" | "hidden";

const CHECK_W = "w-8 shrink-0";
const NAME_COL_W = "w-[300px] shrink-0";

interface WorkflowListProps {
    mode?: "workflows" | "canvas";
}

export function WorkflowList({ mode = "workflows" }: WorkflowListProps) {
    const router = useRouter();
    const searchParams = useSearchParams();
    const { user } = useAuth();
    const { t } = useI18n();
    const isCanvasPage = mode === "canvas";
    const TABS: { id: Tab; label: string }[] = [
        { id: "all", label: t("workflows.tabs.all") },
        { id: "builtin", label: t("workflows.tabs.builtin") },
        { id: "custom", label: t("workflows.tabs.custom") },
        { id: "hidden", label: t("workflows.tabs.hidden") },
    ];
    const [custom, setCustom] = useState<MikeWorkflow[]>([]);
    const [loading, setLoading] = useState(true);
    const [selected, setSelected] = useState<MikeWorkflow | null>(null);
    const tabFromUrl = searchParams.get("tab");
    const initialTab: Tab =
        isCanvasPage
            ? "canvas"
            : tabFromUrl === "builtin"
              ? "builtin"
              : tabFromUrl === "custom"
                ? "custom"
                : tabFromUrl === "hidden"
                  ? "hidden"
                  : "all";
    const [activeTab, setActiveTab] = useState<Tab>(initialTab);
    const [newModalOpen, setNewModalOpen] = useState(false);
    const [importModalOpen, setImportModalOpen] = useState(false);
    const [hiddenBuiltinIds, setHiddenBuiltinIds] = useState<string[]>([]);
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const [actionsOpen, setActionsOpen] = useState(false);
    const [practiceFilter, setPracticeFilter] = useState<string | null>(null);
    const [practiceFilterOpen, setPracticeFilterOpen] = useState(false);
    const [hoveredId, setHoveredId] = useState<string | null>(null);
    const [typeFilter, setTypeFilter] = useState<MikeWorkflow["type"] | null>(
        null,
    );
    const [typeFilterOpen, setTypeFilterOpen] = useState(false);
    const [search, setSearch] = useState("");
    const actionsRef = useRef<HTMLDivElement>(null);
    const practiceFilterRef = useRef<HTMLDivElement>(null);
    const typeFilterRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const workflowRequests = isCanvasPage
            ? [listWorkflows("flow")]
            : [listWorkflows("assistant"), listWorkflows("tabular")];

        Promise.all([...workflowRequests, listHiddenWorkflows()])
            .then((results) => {
                const hidden = results.at(-1) as string[];
                const workflows = results.slice(0, -1) as MikeWorkflow[][];
                setCustom(workflows.flat());
                setHiddenBuiltinIds(hidden);
            })
            .catch(() => setCustom([]))
            .finally(() => setLoading(false));
    }, [isCanvasPage]);

    useEffect(() => {
        setActiveTab(initialTab);
    }, [initialTab]);

    useEffect(() => {
        setSelectedIds([]);
        setActionsOpen(false);
    }, [activeTab, practiceFilter, typeFilter]);

    useEffect(() => {
        function handleClick(e: MouseEvent) {
            if (
                actionsRef.current &&
                !actionsRef.current.contains(e.target as Node)
            ) {
                setActionsOpen(false);
            }
        }
        if (actionsOpen) document.addEventListener("mousedown", handleClick);
        return () => document.removeEventListener("mousedown", handleClick);
    }, [actionsOpen]);

    useEffect(() => {
        function handleClick(e: MouseEvent) {
            if (
                practiceFilterRef.current &&
                !practiceFilterRef.current.contains(e.target as Node)
            ) {
                setPracticeFilterOpen(false);
            }
            if (
                typeFilterRef.current &&
                !typeFilterRef.current.contains(e.target as Node)
            ) {
                setTypeFilterOpen(false);
            }
        }
        document.addEventListener("mousedown", handleClick);
        return () => document.removeEventListener("mousedown", handleClick);
    }, []);

    const hiddenBuiltins = BUILT_IN_WORKFLOWS.filter((wf) =>
        hiddenBuiltinIds.includes(wf.id),
    );
    const visibleBuiltins = BUILT_IN_WORKFLOWS.filter(
        (wf) => !hiddenBuiltinIds.includes(wf.id),
    );
    const all = [...visibleBuiltins, ...custom];
    const byTab =
        activeTab === "builtin"
            ? visibleBuiltins
            : activeTab === "custom"
              ? custom
              : activeTab === "canvas"
                ? all.filter((wf) => wf.type === "flow")
              : activeTab === "hidden"
                ? hiddenBuiltins
                : all;
    const practices = Array.from(
        new Set(byTab.map((wf) => wf.practice).filter((p): p is string => !!p)),
    ).sort();
    const q = search.toLowerCase();
    const filtered = byTab
        .filter((wf) => !practiceFilter || wf.practice === practiceFilter)
        .filter((wf) => !typeFilter || wf.type === typeFilter)
        .filter((wf) => !q || wf.title.toLowerCase().includes(q));

    const allSelected =
        filtered.length > 0 &&
        filtered.every((wf) => selectedIds.includes(wf.id));
    const someSelected =
        !allSelected && filtered.some((wf) => selectedIds.includes(wf.id));

    function toggleAll() {
        if (allSelected) setSelectedIds([]);
        else setSelectedIds(filtered.map((wf) => wf.id));
    }

    function toggleOne(id: string) {
        setSelectedIds((prev) =>
            prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
        );
    }

    async function handleHideWorkflow(id: string) {
        setHiddenBuiltinIds((prev) => [...prev, id]);
        await hideWorkflow(id).catch(() => {
            setHiddenBuiltinIds((prev) => prev.filter((x) => x !== id));
        });
    }

    async function handleUnhideWorkflow(id: string) {
        setHiddenBuiltinIds((prev) => prev.filter((x) => x !== id));
        await unhideWorkflow(id).catch(() => {
            setHiddenBuiltinIds((prev) => [...prev, id]);
        });
    }

    async function handleBulkRemove() {
        const ids = [...selectedIds];
        setActionsOpen(false);
        setSelectedIds([]);
        const builtinIds = ids.filter((id) => BUILT_IN_IDS.has(id));
        const customIds = ids.filter((id) => !BUILT_IN_IDS.has(id));
        if (builtinIds.length > 0) {
            setHiddenBuiltinIds((prev) => [
                ...prev,
                ...builtinIds.filter((id) => !prev.includes(id)),
            ]);
            await Promise.all(
                builtinIds.map((id) => hideWorkflow(id).catch(() => {})),
            );
        }
        if (customIds.length > 0) {
            await Promise.all(
                customIds.map((id) => deleteWorkflow(id).catch(() => {})),
            );
            setCustom((prev) => prev.filter((w) => !customIds.includes(w.id)));
        }
    }

    async function handleBulkUnhide() {
        const ids = [...selectedIds];
        setActionsOpen(false);
        setSelectedIds([]);
        setHiddenBuiltinIds((prev) => prev.filter((id) => !ids.includes(id)));
        await Promise.all(ids.map((id) => unhideWorkflow(id).catch(() => {})));
    }

    const getTypeMeta = (type: MikeWorkflow["type"]) =>
        type === "tabular"
            ? {
                  label: t("workflow.type.tableau"),
                  Icon: Table2,
                  className: "text-violet-700 dark:text-violet-300",
              }
            : type === "flow"
              ? { label: "Canvas", Icon: Wand2, className: "text-emerald-700 dark:text-emerald-300" }
              : {
                    label: "Assistant",
                    Icon: MessageSquare,
                    className: "text-blue-700 dark:text-blue-300",
                };

    const typeFilterButton = (
        <div className="relative" ref={typeFilterRef}>
            <button
                onClick={() => setTypeFilterOpen((o) => !o)}
                className={`flex items-center gap-1 text-xs font-medium transition-colors ${
                    typeFilter
                        ? "text-gray-700 hover:text-gray-900"
                        : "text-gray-500 hover:text-gray-700"
                }`}
            >
                {typeFilter
                    ? typeFilter === "tabular"
                        ? t("workflow.type.tableau")
                        : typeFilter === "flow"
                          ? "Canvas"
                        : "Assistant"
                    : "Filtrer par type"}
                <ChevronDown className="h-3 w-3" />
            </button>
            {typeFilterOpen && (
                <div className="absolute right-0 top-full mt-1.5 z-20 w-40 rounded-xl border border-gray-100 bg-white shadow-lg overflow-hidden">
                    <button
                        onClick={() => {
                            setTypeFilter(null);
                            setTypeFilterOpen(false);
                        }}
                        className="flex items-center justify-between w-full px-3 py-2 text-xs text-gray-600 hover:bg-gray-50 transition-colors"
                    >
                        Tous les types
                        {!typeFilter && (
                            <Check className="h-3.5 w-3.5 text-gray-400" />
                        )}
                    </button>
                    <div className="border-t border-gray-100" />
                    {(isCanvasPage
                        ? (["flow"] as const)
                        : (["assistant", "tabular"] as const)
                    ).map((t) => {
                        const { label, Icon, className } = getTypeMeta(t);
                        return (
                            <button
                                key={t}
                                onClick={() => {
                                    setTypeFilter(t);
                                    setTypeFilterOpen(false);
                                }}
                                className="flex items-center justify-between w-full px-3 py-2 text-xs hover:bg-gray-50 transition-colors"
                            >
                                <span
                                    className={`inline-flex items-center gap-1.5 font-medium ${className}`}
                                >
                                    <Icon className="h-3.5 w-3.5" />
                                    {label}
                                </span>
                                {typeFilter === t && (
                                    <Check className="h-3.5 w-3.5 shrink-0 text-gray-400" />
                                )}
                            </button>
                        );
                    })}
                </div>
            )}
        </div>
    );

    const practiceFilterButton = (
        <div className="relative" ref={practiceFilterRef}>
            <button
                onClick={() => setPracticeFilterOpen((o) => !o)}
                className={`flex items-center gap-1 text-xs font-medium transition-colors ${
                    practiceFilter
                        ? "text-gray-700 hover:text-gray-900"
                        : "text-gray-500 hover:text-gray-700"
                }`}
            >
                {practiceFilter ?? "Filtrer par pratique"}
                <ChevronDown className="h-3 w-3" />
            </button>
            {practiceFilterOpen && (
                <div className="absolute right-0 top-full mt-1.5 z-20 w-52 rounded-xl border border-gray-100 bg-white shadow-lg overflow-hidden">
                    <button
                        onClick={() => {
                            setPracticeFilter(null);
                            setPracticeFilterOpen(false);
                        }}
                        className="flex items-center justify-between w-full px-3 py-2 text-xs text-gray-600 hover:bg-gray-50 transition-colors"
                    >
                        Toutes les pratiques
                        {!practiceFilter && (
                            <Check className="h-3.5 w-3.5 text-gray-400" />
                        )}
                    </button>
                    {practices.length > 0 && (
                        <div className="border-t border-gray-100" />
                    )}
                    {practices.map((p) => (
                        <button
                            key={p}
                            onClick={() => {
                                setPracticeFilter(p);
                                setPracticeFilterOpen(false);
                            }}
                            className="flex items-center justify-between w-full px-3 py-2 text-xs text-gray-600 hover:bg-gray-50 transition-colors"
                        >
                            <span className="truncate pr-2">{p}</span>
                            {practiceFilter === p && (
                                <Check className="h-3.5 w-3.5 shrink-0 text-gray-400" />
                            )}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );

    const toolbarActions = (
        <div className="flex items-center gap-2">
            {selectedIds.length > 0 && (
                <div ref={actionsRef} className="relative">
                    <button
                        onClick={() => setActionsOpen((v) => !v)}
                        className="flex items-center gap-1 text-xs font-medium text-gray-700 hover:text-gray-900 transition-colors"
                    >
                        Actions
                        <ChevronDown className="h-3.5 w-3.5" />
                    </button>
                    {actionsOpen && (
                        <div className="absolute top-full right-0 mt-1 w-36 rounded-lg border border-gray-100 bg-white shadow-lg z-50 overflow-hidden">
                            {activeTab === "hidden" ? (
                                <button
                                    onClick={handleBulkUnhide}
                                    className="w-full px-3 py-1.5 text-left text-xs text-gray-700 hover:bg-gray-50 transition-colors"
                                >
                                    Afficher
                                </button>
                            ) : (
                                <button
                                    onClick={handleBulkRemove}
                                    className="w-full px-3 py-1.5 text-left text-xs text-red-600 hover:bg-red-50 transition-colors"
                                >
                                    Supprimer
                                </button>
                            )}
                        </div>
                    )}
                </div>
            )}
            {typeFilterButton}
            {practiceFilterButton}
        </div>
    );

    const pageBg = "bg-white dark:bg-[#1b1b1a]";
    const headerBorder = "border-gray-200 dark:border-white/10";
    const rowBorder = "border-gray-50 dark:border-white/10";
    const stickyBg = "bg-white dark:bg-[#1b1b1a]";
    const selectedBg = "bg-gray-50 dark:bg-white/[0.06]";
    const hoveredBg = "bg-gray-50 dark:bg-[#242423]";
    const rowText = "text-gray-800 dark:text-neutral-100";
    const mutedText = "text-gray-600 dark:text-neutral-300";

    return (
        <div className={`flex flex-col flex-1 overflow-hidden ${pageBg}`}>
            {/* Page header */}
            <div className="flex items-center justify-between px-8 py-4 shrink-0">
                <h1 className="text-2xl font-medium font-serif text-gray-900">
                    {isCanvasPage ? t("nav.canvas") : t("workflows.title")}
                </h1>
                <div className="flex items-center gap-2">
                    <HeaderSearchBtn
                        value={search}
                        onChange={setSearch}
                        placeholder={t("workflows.search")}
                    />
                    {isCanvasPage && (
                        <button
                            onClick={() => setImportModalOpen(true)}
                            title="Importer un canvas JSON"
                            className="flex items-center justify-center p-1.5 text-gray-500 hover:text-gray-900 transition-colors"
                        >
                            <Upload className="h-4 w-4" />
                        </button>
                    )}
                    <button
                        onClick={() => setNewModalOpen(true)}
                        className="flex items-center justify-center p-1.5 text-gray-500 hover:text-gray-900 transition-colors"
                    >
                        <Plus className="h-4 w-4" />
                    </button>
                </div>
            </div>

            {isCanvasPage ? (
                <div className="flex h-10 items-center justify-end border-b border-gray-200 px-8">
                    {toolbarActions}
                </div>
            ) : (
                <ToolbarTabs
                    tabs={TABS}
                    active={activeTab}
                    onChange={(nextTab) => {
                        setActiveTab(nextTab);
                        const params = new URLSearchParams(searchParams.toString());
                        if (nextTab === "all") params.delete("tab");
                        else params.set("tab", nextTab);
                        const qs = params.toString();
                        router.replace(qs ? `/workflows?${qs}` : "/workflows");
                    }}
                    actions={toolbarActions}
                />
            )}

            {/* Table */}
            <div className="flex-1 overflow-auto">
                <div className="min-w-max">
                    {/* Column headers */}
                    <div className={`flex items-center h-8 pr-8 border-b ${headerBorder} text-xs text-gray-500 dark:text-neutral-400 font-medium select-none`}>
                        <div className={`sticky left-0 z-[60] ${CHECK_W} relative ${stickyBg} flex items-center justify-center self-stretch before:absolute before:inset-x-0 before:bottom-0 before:h-px before:bg-white dark:before:bg-[#1b1b1a]`}>
                            {!loading && (
                                <input
                                    type="checkbox"
                                    checked={allSelected}
                                    ref={(el) => {
                                        if (el) el.indeterminate = someSelected;
                                    }}
                                    onChange={toggleAll}
                                    className="h-2.5 w-2.5 rounded border-gray-300 bg-transparent cursor-pointer accent-black dark:border-white/30 dark:accent-neutral-200"
                                />
                            )}
                        </div>
                        <div className={`sticky left-8 z-[60] ${NAME_COL_W} ${stickyBg} pl-2 text-left`}>
                            Nom
                        </div>
                        <div className="ml-auto w-28 shrink-0">Type</div>
                        <div className="w-40 shrink-0">Pratique</div>
                        <div className="w-28 shrink-0">Source</div>
                        <div className="w-8 shrink-0" />
                    </div>

                    {loading && activeTab !== "builtin" ? (
                        <div>
                            {[1, 2, 3].map((i) => (
                                <div
                                    key={i}
                                    className="flex items-center h-10 pr-8 border-b border-gray-50"
                                >
                                    <div className="w-8 shrink-0" />
                                    <div className="flex-1 min-w-0 pl-3 pr-4">
                                        <div className="h-3.5 w-48 rounded bg-gray-100 animate-pulse" />
                                    </div>
                                    <div className="w-28 shrink-0">
                                        <div className="h-3 w-16 rounded bg-gray-100 animate-pulse" />
                                    </div>
                                    <div className="w-40 shrink-0">
                                        <div className="h-3 w-24 rounded bg-gray-100 animate-pulse" />
                                    </div>
                                    <div className="w-28 shrink-0">
                                        <div className="h-3 w-14 rounded bg-gray-100 animate-pulse" />
                                    </div>
                                    <div className="w-8 shrink-0" />
                                </div>
                            ))}
                        </div>
                    ) : filtered.length === 0 ? (
                        <div className="flex flex-col items-start py-24 w-full max-w-xs mx-auto">
                            {isCanvasPage ? (
                                <>
                                    <Wand2 className="h-8 w-8 text-gray-300 mb-4" />
                                    <p className="text-2xl font-medium font-serif text-gray-900">
                                        Aucun canvas
                                    </p>
                                    <p className="mt-1 text-xs text-gray-400 text-left">
                                        Cree une carte de workflow visuelle, ou importe un blueprint JSON.
                                    </p>
                                    <button
                                        onClick={() => setNewModalOpen(true)}
                                        className="mt-4 inline-flex items-center gap-1 rounded-full bg-gray-900 px-3 py-1 text-xs font-medium text-white hover:bg-gray-700 transition-colors shadow-md"
                                    >
                                        + Creer un canvas
                                    </button>
                                </>
                            ) : activeTab === "custom" ? (
                                <>
                                    <Library className="h-8 w-8 text-gray-300 mb-4" />
                                    <p className="text-2xl font-medium font-serif text-gray-900">
                                        Workflows personnalisés
                                    </p>
                                    <p className="mt-1 text-xs text-gray-400 text-left">
                                        Build reusable prompts and tabular
                                        review templates tailored to your
                                        practice.
                                    </p>
                                    <button
                                        onClick={() => setNewModalOpen(true)}
                                        className="mt-4 inline-flex items-center gap-1 rounded-full bg-gray-900 px-3 py-1 text-xs font-medium text-white hover:bg-gray-700 transition-colors shadow-md"
                                    >
                                        + Créer
                                    </button>
                                </>
                            ) : activeTab === "hidden" ? (
                                <>
                                    <Library className="h-8 w-8 text-gray-300 mb-4" />
                                    <p className="text-2xl font-medium font-serif text-gray-900">
                                        Workflows masqués
                                    </p>
                                    <p className="mt-1 text-xs text-gray-400 text-left">
                                        Les workflows inclus que tu as masqués
                                        apparaissent ici. Tu peux les réafficher
                                        à tout moment.
                                    </p>
                                </>
                            ) : (
                                <>
                                    <Library className="h-8 w-8 text-gray-300 mb-4" />
                                    <p className="text-2xl font-medium font-serif text-gray-900">
                                        Workflows
                                    </p>
                                    <p className="mt-1 text-xs text-gray-400 text-left">
                                        Automate document analysis with reusable
                                        prompts and tabular review templates.
                                    </p>
                                </>
                            )}
                        </div>
                    ) : (
                        filtered.map((wf) => {
                            const isHovered = hoveredId === wf.id;
                            const rowBg = selectedIds.includes(wf.id)
                                ? selectedBg
                                : isHovered
                                  ? hoveredBg
                                  : stickyBg;
                            return (
                            <div
                                key={wf.id}
                                onMouseEnter={() => setHoveredId(wf.id)}
                                onMouseLeave={() => setHoveredId(null)}
                                onClick={() => {
                                    if (isCanvasPage) {
                                        router.push(`/canvas/${wf.id}?focus=first`);
                                        return;
                                    }
                                    setSelected(wf);
                                }}
                                className={`group flex items-center h-10 pr-8 border-b ${rowBorder} ${rowBg} hover:bg-gray-50 dark:hover:bg-[#242423] cursor-pointer`}
                            >
                                <div
                                    className={`sticky left-0 z-[60] ${CHECK_W} p-2 flex items-center justify-center bg-inherit`}
                                    onClick={(e) => e.stopPropagation()}
                                >
                                    <input
                                        type="checkbox"
                                        checked={selectedIds.includes(wf.id)}
                                        onChange={() => toggleOne(wf.id)}
                                        className="h-2.5 w-2.5 rounded border-gray-300 bg-transparent cursor-pointer accent-black dark:border-white/30 dark:accent-neutral-200"
                                    />
                                </div>
                                <div className={`sticky left-8 z-[60] ${NAME_COL_W} p-2 bg-inherit`}>
                                    <span className={`text-sm truncate block ${rowText}`}>
                                        {wf.title}
                                    </span>
                                </div>
                                <div className="ml-auto w-28 shrink-0">
                                    {(() => {
                                        const { label, Icon, className } =
                                            getTypeMeta(wf.type);
                                        return (
                                            <span
                                                className={`inline-flex items-center gap-1.5 text-xs font-medium ${className}`}
                                            >
                                                <Icon className="h-3.5 w-3.5" />
                                                {label}
                                            </span>
                                        );
                                    })()}
                                </div>
                                <div className="w-40 shrink-0">
                                    {wf.practice ? (
                                        <span className={`text-xs font-medium ${mutedText}`}>
                                            {wf.practice}
                                        </span>
                                    ) : (
                                        <span className="text-xs text-gray-300">
                                            —
                                        </span>
                                    )}
                                </div>
                                <div className="w-28 shrink-0">
                                    {wf.is_system ? (
                                        <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${mutedText}`}>
                                            <MikeIcon size={14} />
                                            Michelle
                                        </span>
                                    ) : wf.user_id === user?.id ? (
                                        <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${mutedText}`}>
                                            <User className="h-3.5 w-3.5 text-gray-500" />
                                            Moi
                                        </span>
                                    ) : (
                                        <span className={`inline-flex items-center gap-1.5 text-xs font-medium truncate max-w-full ${mutedText}`}>
                                            <User className="h-3.5 w-3.5 text-gray-400 shrink-0" />
                                            <span className="truncate">
                                                {wf.shared_by_name ?? "Partagé"}
                                            </span>
                                        </span>
                                    )}
                                </div>
                                <div
                                    className="w-8 shrink-0 flex justify-end"
                                    onClick={(e) => e.stopPropagation()}
                                >
                                    {wf.is_system ? (
                                        activeTab === "hidden" ? (
                                            <RowActions
                                                onUnhide={() =>
                                                    handleUnhideWorkflow(wf.id)
                                                }
                                            />
                                        ) : (
                                            <RowActions
                                                onHide={() =>
                                                    handleHideWorkflow(wf.id)
                                                }
                                            />
                                        )
                                    ) : wf.is_owner === false ? null : (
                                        <RowActions
                                            onRename={
                                                isCanvasPage && wf.type === "flow"
                                                    ? () => router.push(`/canvas/${wf.id}?focus=first`)
                                                    : undefined
                                            }
                                            renameLabel={isCanvasPage ? "Ouvrir" : "Modifier"}
                                            onDelete={async () => {
                                                await deleteWorkflow(wf.id);
                                                setCustom((prev) =>
                                                    prev.filter(
                                                        (w) => w.id !== wf.id,
                                                    ),
                                                );
                                            }}
                                        />
                                    )}
                                </div>
                            </div>
                            );
                        })
                    )}
                </div>
            </div>

            {!isCanvasPage && (
                <DisplayWorkflowModal
                    workflows={all}
                    workflow={selected}
                    onClose={() => setSelected(null)}
                />
            )}

            <NewWorkflowModal
                open={newModalOpen}
                onClose={() => setNewModalOpen(false)}
                defaultType={isCanvasPage ? "flow" : "assistant"}
                fixedType={isCanvasPage}
                contextLabel={isCanvasPage ? t("nav.canvas") : t("nav.workflows")}
                onCreated={(wf) => {
                    setCustom((prev) => [wf, ...prev]);
                    setNewModalOpen(false);
                    router.push(isCanvasPage ? `/canvas/${wf.id}?focus=first` : `/workflows/${wf.id}`);
                }}
            />
            <ImportCanvasBlueprintModal
                open={isCanvasPage && importModalOpen}
                onClose={() => setImportModalOpen(false)}
                onCreated={(wf) => {
                    setCustom((prev) => [wf, ...prev]);
                    setImportModalOpen(false);
                    router.push(`/canvas/${wf.id}?focus=first`);
                }}
            />
        </div>
    );
}
