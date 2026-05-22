"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LogOut, Check, Trash2 } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useUserProfile } from "@/contexts/UserProfileContext";
import { deleteAccount } from "@/app/lib/mikeApi";
import { useI18n } from "@/app/i18n/I18nProvider";
import { useChatHistoryContext } from "@/app/contexts/ChatHistoryContext";

export default function AccountPage() {
    const router = useRouter();
    const { user, signOut } = useAuth();
    const { profile, updateDisplayName, updateOrganisation } = useUserProfile();
    const { t } = useI18n();
    const { clearChatHistory } = useChatHistoryContext();
    const [displayName, setDisplayName] = useState("");
    const [isSavingName, setIsSavingName] = useState(false);
    const [saved, setSaved] = useState(false);
    const [organisation, setOrganisation] = useState("");
    const [isSavingOrg, setIsSavingOrg] = useState(false);
    const [orgSaved, setOrgSaved] = useState(false);
    const [deleteConfirm, setDeleteConfirm] = useState(false);
    const [isDeleting, setIsDeleting] = useState(false);
    const [clearChatsConfirm, setClearChatsConfirm] = useState(false);
    const [isClearingChats, setIsClearingChats] = useState(false);
    const [chatHistoryCleared, setChatHistoryCleared] = useState(false);

    useEffect(() => {
        if (profile?.displayName) {
            setDisplayName(profile.displayName);
        }
        if (profile?.organisation) {
            setOrganisation(profile.organisation);
        }
    }, [profile]);

    const handleLogout = async () => {
        await signOut();
        router.push("/");
    };

    const handleDeleteAccount = async () => {
        setIsDeleting(true);
        try {
            await deleteAccount();
            await signOut();
            router.push("/");
        } catch {
            setIsDeleting(false);
            setDeleteConfirm(false);
            alert("Failed to delete account. Please try again.");
        }
    };

    const handleClearChatHistory = async () => {
        setIsClearingChats(true);
        try {
            await clearChatHistory();
            setClearChatsConfirm(false);
            setChatHistoryCleared(true);
            setTimeout(() => setChatHistoryCleared(false), 2500);
        } catch {
            alert(t("account.chat_history.error"));
        } finally {
            setIsClearingChats(false);
        }
    };

    const handleSaveDisplayName = async () => {
        setIsSavingName(true);
        const success = await updateDisplayName(displayName.trim());
        setIsSavingName(false);

        if (success) {
            setSaved(true);
            setTimeout(() => setSaved(false), 2000);
        } else {
            alert("Failed to update display name. Please try again.");
        }
    };

    const handleSaveOrganisation = async () => {
        setIsSavingOrg(true);
        const success = await updateOrganisation(organisation.trim());
        setIsSavingOrg(false);

        if (success) {
            setOrgSaved(true);
            setTimeout(() => setOrgSaved(false), 2000);
        } else {
            alert("Failed to update organisation. Please try again.");
        }
    };

    if (!user) return null;

    return (
        <div className="space-y-4">
            {/* Profile Settings */}
            <div className="pb-6">
                <div className="flex items-center gap-2 mb-4">
                    <h2 className="text-2xl font-medium font-serif">
                        {t("account.profile.title")}
                    </h2>
                </div>
                <div className="space-y-4">
                    <div>
                        <label className="text-sm text-gray-600 block mb-2">
                            {t("account.profile.display_name")}
                        </label>
                        <div className="flex gap-2">
                            <Input
                                type="text"
                                value={displayName}
                                onChange={(e) => setDisplayName(e.target.value)}
                                placeholder={t(
                                    "account.profile.display_name.placeholder",
                                )}
                                className="flex-1"
                            />
                            <Button
                                onClick={handleSaveDisplayName}
                                disabled={
                                    isSavingName || !displayName.trim() || saved
                                }
                                className="min-w-[80px] transition-all bg-black hover:bg-gray-900 text-white"
                            >
                                {isSavingName ? (
                                    t("account.saving")
                                ) : saved ? (
                                    <>
                                        <Check className="h-4 w-3" />
                                        {t("account.saved")}
                                    </>
                                ) : (
                                    t("account.save")
                                )}
                            </Button>
                        </div>
                    </div>
                    <div>
                        <label className="text-sm text-gray-600 block mb-2">
                            {t("account.profile.organisation")}
                        </label>
                        <div className="flex gap-2">
                            <Input
                                type="text"
                                value={organisation}
                                onChange={(e) =>
                                    setOrganisation(e.target.value)
                                }
                                placeholder={t(
                                    "account.profile.organisation.placeholder",
                                )}
                                className="flex-1"
                            />
                            <Button
                                onClick={handleSaveOrganisation}
                                disabled={
                                    isSavingOrg ||
                                    organisation.trim() ===
                                        (profile?.organisation ?? "") ||
                                    orgSaved
                                }
                                className="min-w-[80px] transition-all bg-black hover:bg-gray-900 text-white"
                            >
                                {isSavingOrg ? (
                                    t("account.saving")
                                ) : orgSaved ? (
                                    <>
                                        <Check className="h-4 w-3" />
                                        {t("account.saved")}
                                    </>
                                ) : (
                                    t("account.save")
                                )}
                            </Button>
                        </div>
                    </div>
                    <div>
                        <label className="text-sm text-gray-600 block mb-2">
                            {t("account.profile.email")}
                        </label>
                        <p className="text-base">{user?.email}</p>
                    </div>
                </div>
            </div>

            {/* Plan */}
            <div className="py-6">
                <div className="flex items-center gap-2 mb-4">
                    <h2 className="text-2xl font-medium font-serif">
                        {t("account.plan.title")}
                    </h2>
                </div>
                <div>
                    <p className="text-base font-medium text-gray-500 capitalize">
                        {profile?.tier || "Free"}
                    </p>
                </div>
            </div>

            {/* Actions */}
            <div className="py-6">
                <h2 className="text-2xl font-medium font-serif mb-4">
                    {t("account.actions.title")}
                </h2>
                <div className="space-y-4">
                    <Button
                        variant="outline"
                        onClick={handleLogout}
                        className="w-full sm:w-auto"
                    >
                        <LogOut className="h-4 w-4 mr-2" />
                        {t("account.actions.sign_out")}
                    </Button>

                    <div>
                        <p className="mb-2 text-sm text-gray-500">
                            {t("account.chat_history.help")}
                        </p>
                        {clearChatsConfirm ? (
                            <div className="max-w-sm space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-4">
                                <p className="text-sm font-medium text-gray-800">
                                    {t("account.chat_history.confirm")}
                                </p>
                                <div className="flex gap-2">
                                    <Button
                                        variant="outline"
                                        onClick={() =>
                                            setClearChatsConfirm(false)
                                        }
                                        disabled={isClearingChats}
                                        className="text-sm"
                                    >
                                        {t("common.cancel")}
                                    </Button>
                                    <Button
                                        onClick={handleClearChatHistory}
                                        disabled={isClearingChats}
                                        className="text-sm bg-gray-900 text-white hover:bg-gray-800"
                                    >
                                        {isClearingChats
                                            ? t("account.chat_history.clearing")
                                            : t("account.chat_history.clear")}
                                    </Button>
                                </div>
                            </div>
                        ) : (
                            <Button
                                variant="outline"
                                onClick={() => setClearChatsConfirm(true)}
                                className="w-full sm:w-auto"
                            >
                                {chatHistoryCleared ? (
                                    <Check className="h-4 w-4 mr-2" />
                                ) : (
                                    <Trash2 className="h-4 w-4 mr-2" />
                                )}
                                {chatHistoryCleared
                                    ? t("account.chat_history.cleared")
                                    : t("account.chat_history.clear")}
                            </Button>
                        )}
                    </div>
                </div>
            </div>

            {/* Danger Zone */}
            <div className="py-6">
                <h2 className="text-2xl font-medium font-serif mb-1 text-red-600">
                    {t("account.danger.title")}
                </h2>
                <p className="text-sm text-gray-500 mb-4">
                    {t("account.danger.help")}
                </p>
                {deleteConfirm ? (
                    <div className="rounded-lg border border-red-200 bg-red-50 p-4 space-y-3 max-w-sm">
                        <p className="text-sm font-medium text-red-700">
                            {t("account.danger.confirm")}
                        </p>
                        <div className="flex gap-2">
                            <Button
                                variant="outline"
                                onClick={() => setDeleteConfirm(false)}
                                disabled={isDeleting}
                                className="text-sm"
                            >
                                {t("common.cancel")}
                            </Button>
                            <Button
                                onClick={handleDeleteAccount}
                                disabled={isDeleting}
                                className="text-sm bg-red-600 hover:bg-red-700 text-white"
                            >
                                {isDeleting
                                    ? t("account.danger.deleting")
                                    : t("account.danger.delete")}
                            </Button>
                        </div>
                    </div>
                ) : (
                    <Button
                        variant="outline"
                        onClick={() => setDeleteConfirm(true)}
                        className="w-full sm:w-auto border-red-200 text-red-600 hover:bg-red-50 hover:text-red-700"
                    >
                        {t("account.danger.delete")}
                    </Button>
                )}
            </div>
        </div>
    );
}
