import { Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } from "docx";
import { createGeneratedDocument } from "../documents/documents.service";
import { parseTemplateJsonOutput, renderAnalysisTemplateSections, templateTitle, type DocxAnalysisTemplate, type GeneratedDocxSection } from "./docxAnalysisTemplates";
import type { createServerSupabase } from "../../lib/supabase";

type Db = ReturnType<typeof createServerSupabase>;

function fallbackSections(text: string): GeneratedDocxSection[] {
  const lines = text.split(/\r?\n/);
  const sections: GeneratedDocxSection[] = [];
  let heading = "Analyse";
  let content: string[] = [];
  const flush = () => { if (content.some((line) => line.trim())) sections.push({ heading, content: content.join("\n").trim(), level: 1 }); content = []; };
  for (const line of lines) {
    const match = line.trim().match(/^#{1,3}\s+(.+)$/);
    if (match) { flush(); heading = match[1]; } else content.push(line);
  }
  flush();
  return sections.length ? sections : [{ heading: "Analyse", content: text, level: 1 }];
}

function sectionNodes(section: GeneratedDocxSection): Array<Paragraph | Table> {
  const nodes: Array<Paragraph | Table> = [];
  if (section.heading) nodes.push(new Paragraph({ text: section.heading, heading: section.level > 1 ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_1, spacing: { before: 240, after: 100 } }));
  if (section.table) {
    const allRows = [section.table.headers, ...section.table.rows];
    nodes.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: allRows.map((row, index) => new TableRow({ tableHeader: index === 0, children: row.map((cell) => new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: cell || "", bold: index === 0 })] })] })) })) }));
  } else if (section.content) {
    for (const paragraph of section.content.split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean)) {
      const lines = paragraph.split(/\r?\n/).filter(Boolean);
      if (lines.length && lines.every((line) => /^\s*(?:[-*•]|\d+[.)])\s+/.test(line))) {
        for (const line of lines) nodes.push(new Paragraph({ text: line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, ""), bullet: { level: 0 }, spacing: { after: 60 } }));
      } else nodes.push(new Paragraph({ text: paragraph, spacing: { after: 140 }, alignment: "both" }));
    }
  }
  return nodes;
}

export async function createCanvasWorkflowDocx(args: {
  db: Db; userId: string; projectId: string | null; workflowTitle: string; finalText: string; template?: DocxAnalysisTemplate | null;
}): Promise<{ filename: string; download_url: string; document_id: string }> {
  const data = args.template ? parseTemplateJsonOutput(args.finalText) : null;
  if (args.template && !data) throw new Error(`Le template DOCX « ${args.template.title} » attend une sortie JSON valide.`);
  const title = args.template && data ? templateTitle(args.template, data, args.workflowTitle) : args.workflowTitle;
  const sections = args.template && data ? renderAnalysisTemplateSections(args.template, data) : fallbackSections(args.finalText);
  const doc = new Document({ sections: [{ properties: { page: { margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 } } }, children: [new Paragraph({ text: title, heading: HeadingLevel.TITLE, spacing: { after: 360 } }), ...sections.flatMap(sectionNodes)] }] });
  const buffer = await Packer.toBuffer(doc);
  const saved = await createGeneratedDocument({ db: args.db, userId: args.userId, projectId: args.projectId, title: `${args.workflowTitle} - analyse`, extension: "docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", content: buffer });
  return { filename: saved.filename, download_url: saved.download_url, document_id: saved.document_id };
}
