"use client";

import { use } from "react";
import { AutomationDetail } from "@/app/components/automations/AutomationDetail";

export default function AutomationDetailPage({
    params,
}: {
    params: Promise<{ id: string }>;
}) {
    const { id } = use(params);
    return <AutomationDetail automationId={id} />;
}
