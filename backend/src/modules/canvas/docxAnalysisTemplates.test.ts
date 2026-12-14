import { describe, expect, it } from "vitest";
import { normalizeDocxAnalysisTemplate, parseTemplateJsonOutput, renderAnalysisTemplateSections, SYSTEM_DOCX_ANALYSIS_TEMPLATES, templateInstructionForPipelex } from "./docxAnalysisTemplates";

describe("Canvas DOCX analysis templates", () => {
  it("provides system templates with renderable sections and an explicit JSON output contract", () => {
    for (const template of SYSTEM_DOCX_ANALYSIS_TEMPLATES) {
      expect(template.render_config.sections?.length).toBeGreaterThan(0);
      expect(templateInstructionForPipelex(template)).toContain("single valid JSON object");
    }
  });

  it("normalizes custom template definitions and safely ignores malformed sections", () => {
    const value = normalizeDocxAnalysisTemplate({
      id: "draft", title: "Brief", schema_json: { title: "string" }, render_config: { sections: [
        { heading: "Executive summary", kind: "text", field: "summary", level: 1 },
        { heading: "Bad", kind: "script", field: "unsafe" },
      ] },
    });
    expect(value?.title).toBe("Brief");
    expect(value?.render_config.sections).toHaveLength(1);
  });

  it("renders dot-path values, lists, and tabular risks", () => {
    const custom = normalizeDocxAnalysisTemplate({
      title: "Template", render_config: { title_field: "matter.name", sections: [
        { heading: "Résumé", kind: "text", field: "matter.summary" },
        { heading: "Points", kind: "list", field: "items" },
        { heading: "Risques", kind: "table", field: "risks", columns: [{ key: "risk", label: "Risque" }, { key: "impact", label: "Impact" }] },
      ] },
    })!;
    const sections = renderAnalysisTemplateSections(custom, { matter: { name: "NDA", summary: "Résumé utile" }, items: ["Délai", "Prix"], risks: [{ risk: "Retard", impact: "Élevé" }] });
    expect(sections).toEqual([
      { heading: "Résumé", level: 1, content: "Résumé utile" },
      { heading: "Points", level: 1, content: "• Délai\n• Prix" },
      { heading: "Risques", level: 1, table: { headers: ["Risque", "Impact"], rows: [["Retard", "Élevé"]] } },
    ]);
  });

  it("rejects free text when a structured DOCX template is selected", () => {
    expect(parseTemplateJsonOutput("```json\n{\"title\":\"NDA\"}\n```" )).toMatchObject({ title: "NDA" });
    expect(parseTemplateJsonOutput("Analyse en texte libre")).toBeNull();
  });
});
