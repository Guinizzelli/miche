export type NoteTemplate = "legal_memo" | "synthesis" | "timeline";

export const PROJECT_NOTE_TEMPLATE_LABELS: Record<NoteTemplate, string> = {
  legal_memo: "Mémo juridique",
  synthesis: "Fiche de synthèse",
  timeline: "Chronologie / procédure",
};

export function parseProjectNoteTemplate(value: unknown): NoteTemplate {
  return value === "synthesis" || value === "timeline" ? value : "legal_memo";
}
