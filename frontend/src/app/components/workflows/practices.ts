export const PRACTICE_OPTIONS = [
    "General Transactions",
    "Corporate",
    "Finance",
    "Litigation",
    "Real Estate",
    "Tax",
    "Employment",
    "IP",
    "Competition",
    "Tech Transactions",
    "Project Finance",
    "EC/VC",
    "Private Equity",
    "Private Credit",
    "ECM",
    "DCM",
    "Lev Fin",
    "Arbitration",
    "Others",
] as const;

export type Practice = (typeof PRACTICE_OPTIONS)[number];

export function practiceLabel(locale: "en" | "fr", practice: Practice): string {
    if (locale !== "fr") return practice;
    switch (practice) {
        case "General Transactions":
            return "Transactions générales";
        case "Corporate":
            return "Corporate";
        case "Finance":
            return "Finance";
        case "Litigation":
            return "Contentieux";
        case "Real Estate":
            return "Immobilier";
        case "Tax":
            return "Fiscalité";
        case "Employment":
            return "Droit social";
        case "IP":
            return "PI";
        case "Competition":
            return "Concurrence";
        case "Tech Transactions":
            return "Tech transactions";
        case "Project Finance":
            return "Financement de projets";
        case "EC/VC":
            return "EC/VC";
        case "Private Equity":
            return "Private equity";
        case "Private Credit":
            return "Private credit";
        case "ECM":
            return "ECM";
        case "DCM":
            return "DCM";
        case "Lev Fin":
            return "Lev Fin";
        case "Arbitration":
            return "Arbitrage";
        case "Others":
            return "Autres";
    }
}
