import { notFound } from "next/navigation";
import { StyleDraftDemo } from "./style-draft-demo";

export const dynamic = "force-dynamic";

export default function StyleDraftDemoPage() {
    if (process.env.NODE_ENV === "production") notFound();
    return <StyleDraftDemo />;
}
