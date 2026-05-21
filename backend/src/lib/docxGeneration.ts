import { normalizeDocxWithSafeDocx } from "./docxTrackedChanges";

export type GeneratedSection = {
  heading?: string;
  content?: string;
  level?: number;
  pageBreak?: boolean;
  table?: { headers: string[]; rows: string[][] };
};

export type SignatureLanguage = "fr" | "en";

export type SignatureBlockOptions = {
  enabled?: boolean;
  language?: SignatureLanguage;
  parties?: string[];
};

type RenderGeneratedDocxOptions = {
  landscape?: boolean;
  signatureBlock?: SignatureBlockOptions;
  numberingStyle?: "legal" | "plain";
};

type DocxGenerationEngine = "legacy_docx_safe_normalized" | "safe_native_preview";

function resolveDocxGenerationEngine(): DocxGenerationEngine {
  const raw = (process.env.DOCX_GENERATION_ENGINE ?? "").trim().toLowerCase();
  if (raw === "safe_native_preview") return "safe_native_preview";
  return "legacy_docx_safe_normalized";
}


function logEngineSelection(engine: DocxGenerationEngine): void {
  if (engine === "safe_native_preview") {
    console.info(
      "[docx-generation] DOCX_GENERATION_ENGINE=safe_native_preview is enabled; " +
        "rendering through the native preview engine with Safe DOCX normalization.",
    );
  }
}

function sanitizeSections(sections: GeneratedSection[]): GeneratedSection[] {
  return (Array.isArray(sections) ? sections : []).map((section) => ({
    heading: typeof section?.heading === "string" ? section.heading : undefined,
    content: typeof section?.content === "string" ? section.content : undefined,
    level:
      typeof section?.level === "number" && Number.isFinite(section.level)
        ? section.level
        : undefined,
    pageBreak: Boolean(section?.pageBreak),
    table:
      section?.table &&
      Array.isArray(section.table.headers) &&
      Array.isArray(section.table.rows)
        ? {
            headers: section.table.headers.filter(
              (h): h is string => typeof h === "string",
            ),
            rows: section.table.rows.filter((r): r is string[] =>
              Array.isArray(r),
            ),
          }
        : undefined,
  }));
}

function normalizeHeadingText(value: string): string {
  return value
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .trim()
    .toLowerCase();
}

function stripManualNumbering(value: string): {
  text: string;
  levelFromPrefix: number | null;
} {
  const match = value.trim().match(/^(\d+(?:\.\d+)*)(?:[.)])?\s+(.+)$/);
  if (!match) return { text: value.trim(), levelFromPrefix: null };
  return {
    text: match[2].trim(),
    levelFromPrefix: match[1].split(".").length - 1,
  };
}

function parseManualListMarker(value: string): {
  text: string;
  levelOffset: number | null;
} {
  const trimmed = value.trim();
  const match = trimmed.match(/^(\(([a-z]+)\)|([a-z]+)[.)])\s+(.+)$/i);
  if (!match) return { text: trimmed, levelOffset: null };
  const marker = (match[2] ?? match[3] ?? "").toLowerCase();
  const isRoman =
    marker === "i" ||
    (marker.length > 1 &&
      /^(?:m{0,4}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3}))$/i.test(
        marker,
      ));
  return { text: match[4].trim(), levelOffset: isRoman ? 3 : 2 };
}

function normalizeTable(
  table: unknown,
): { headers: string[]; rows: string[][] } | null {
  if (!table || typeof table !== "object") return null;
  const raw = table as { headers?: unknown; rows?: unknown };
  const headers = Array.isArray(raw.headers)
    ? raw.headers
        .map((header) => (typeof header === "string" ? header.trim() : ""))
        .filter(Boolean)
    : [];
  if (headers.length === 0) return null;
  const rawRows = Array.isArray(raw.rows) ? raw.rows : [];
  const rows = rawRows
    .filter((row): row is unknown[] => Array.isArray(row))
    .map((row) => headers.map((_, i) => (typeof row[i] === "string" ? row[i] : "")));
  return { headers, rows };
}

function isTitleLikeFirstHeading(
  heading: string,
  title: string,
  sectionIndex: number,
): boolean {
  if (sectionIndex !== 0) return false;
  const normalized = normalizeHeadingText(heading);
  const titleNormalized = normalizeHeadingText(title);
  if (!normalized || !titleNormalized) return false;
  if (normalized === titleNormalized) return true;
  return (
    titleNormalized.includes(normalized) &&
    /\b(agreement|contract|deed|terms|policy|notice|nda|disclosure)\b/.test(
      normalized,
    )
  );
}

function isUnnumberedHeading(
  heading: string,
  title: string,
  sectionIndex: number,
): boolean {
  const normalized = normalizeHeadingText(heading);
  if (!normalized) return true;
  if (normalized === "signatures" || normalized === "signature") return true;
  if (isTitleLikeFirstHeading(heading, title, sectionIndex)) return true;
  if (
    sectionIndex === 0 &&
    /^(agreement|contract|mutual non disclosure agreement|non disclosure agreement|employment agreement|service level agreement)$/.test(
      normalized,
    )
  ) {
    return true;
  }
  return false;
}

function isSignatureLine(value: string): boolean {
  return /^(?:by|name|title|date):\s*/i.test(value.trim());
}

function looksLikeSignatureBlock(value: string): boolean {
  const lines = value.split("\n").map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return false;
  return lines.filter(isSignatureLine).length >= 2;
}

function cleanGeneratedDocxText(value: string): string {
  return value
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+\*\*/g, " ")
    .replace(/\*\*\s+/g, " ")
    .replace(/\*\*/g, "")
    .trim();
}

function looksLikeSignatureTable(table: unknown): boolean {
  const normalized = normalizeTable(table);
  if (!normalized) return false;
  const haystack = [
    ...normalized.headers,
    ...normalized.rows.flat(),
  ]
    .join(" ")
    .toLowerCase();
  return (
    /\b(partie|party|signature|signataire)\b/.test(haystack) &&
    /\b(repr[ée]sentant|representative|date)\b/.test(haystack)
  );
}

function looksLikeSignatureSection(section: GeneratedSection): boolean {
  const heading = normalizeHeadingText(section.heading ?? "");
  const content = normalizeHeadingText(section.content ?? "");
  return (
    heading.includes("signature") ||
    content.includes("fait en deux exemplaires") ||
    content.includes("signature des parties") ||
    looksLikeSignatureBlock(section.content ?? "") ||
    looksLikeSignatureTable(section.table)
  );
}

function normalizeSignatureParty(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, 120);
}

function buildSignatureSection(options?: SignatureBlockOptions): GeneratedSection | null {
  if (!options?.enabled) return null;
  const language: SignatureLanguage = options.language === "en" ? "en" : "fr";
  const defaultParties =
    language === "en" ? ["[Party A]", "[Party B]"] : ["[Partie A]", "[Partie B]"];
  const rawParties = Array.isArray(options.parties) && options.parties.length > 0
    ? options.parties
    : defaultParties;
  const parties = rawParties
    .slice(0, 6)
    .map((party, index) => normalizeSignatureParty(party, defaultParties[index] ?? `[Partie ${index + 1}]`));

  const labels =
    language === "en"
      ? ["Representative name", "Representative capacity", "Date"]
      : ["Nom du représentant", "Qualité du représentant", "Date"];
  const copiesSentence =
    language === "en"
      ? `Made in ${parties.length} original copies.`
      : `Fait en ${parties.length} exemplaires originaux.`;

  return {
    pageBreak: true,
    content: copiesSentence,
    table: {
      headers: parties,
      rows: [
        parties.map((party) =>
          labels
            .map((label) => `${label} :`)
            .join("\n\n"),
        ),
      ],
    },
  };
}

function prepareSectionsForRendering(
  sections: GeneratedSection[],
  options?: RenderGeneratedDocxOptions,
): GeneratedSection[] {
  const signatureSection = buildSignatureSection(options?.signatureBlock);
  if (!signatureSection) return sections;
  const withoutGeneratedSignatures = sections.filter(
    (section) => !looksLikeSignatureSection(section),
  );
  return [...withoutGeneratedSignatures, signatureSection];
}

async function renderWithLegacyDocxBuilder(
  title: string,
  sections: GeneratedSection[],
  options?: RenderGeneratedDocxOptions,
): Promise<Buffer> {
  const {
    Document,
    Paragraph,
    HeadingLevel,
    Packer,
    Table,
    TableRow,
    TableCell,
    WidthType,
    BorderStyle,
    TextRun,
    AlignmentType,
    LevelFormat,
    LevelSuffix,
    PageOrientation,
    PageBreak,
  } = await import("docx");

  const FONT = "Times New Roman";
  const SIZE = 22;
  type DocChild = InstanceType<typeof Paragraph> | InstanceType<typeof Table>;
  const children: DocChild[] = [];

  children.push(
    new Paragraph({
      heading: HeadingLevel.TITLE,
      spacing: { after: 200 },
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: title.toUpperCase(), color: "000000", font: FONT, size: SIZE, bold: true })],
    }),
  );

  const cellBorder = {
    top: { style: BorderStyle.SINGLE, size: 1, color: "CCCCCC" },
    bottom: { style: BorderStyle.SINGLE, size: 1, color: "CCCCCC" },
    left: { style: BorderStyle.SINGLE, size: 1, color: "CCCCCC" },
    right: { style: BorderStyle.SINGLE, size: 1, color: "CCCCCC" },
  };

  const headingLevels = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4];
  const LEGAL_NUMBERING_REF = "legal-clause-numbering";
  const useLegalNumbering = options?.numberingStyle !== "plain";
  const legalNumbering = (level: number) => ({ reference: LEGAL_NUMBERING_REF, level: Math.max(0, Math.min(level, 4)) });
  const legalNumberingLevels = [
    { level: 0, format: LevelFormat.DECIMAL, text: "%1.", alignment: AlignmentType.START, suffix: LevelSuffix.TAB, isLegalNumberingStyle: true, style: { paragraph: { indent: { left: 720, hanging: 720 } }, run: { bold: true, color: "000000", font: FONT, size: SIZE } } },
    { level: 1, format: LevelFormat.DECIMAL, text: "%1.%2", alignment: AlignmentType.START, suffix: LevelSuffix.TAB, isLegalNumberingStyle: true, style: { paragraph: { indent: { left: 720, hanging: 720 } }, run: { color: "000000", font: FONT, size: SIZE } } },
    { level: 2, format: LevelFormat.LOWER_LETTER, text: "(%3)", alignment: AlignmentType.START, suffix: LevelSuffix.TAB, style: { paragraph: { indent: { left: 1440, hanging: 720 } }, run: { color: "000000", font: FONT, size: SIZE } } },
    { level: 3, format: LevelFormat.LOWER_ROMAN, text: "(%4)", alignment: AlignmentType.START, suffix: LevelSuffix.TAB, style: { paragraph: { indent: { left: 1440, hanging: 720 } }, run: { color: "000000", font: FONT, size: SIZE } } },
    { level: 4, format: LevelFormat.UPPER_LETTER, text: "(%5)", alignment: AlignmentType.START, suffix: LevelSuffix.TAB, style: { paragraph: { indent: { left: 2520, hanging: 720 } }, run: { color: "000000", font: FONT, size: SIZE } } },
  ];


  let currentClauseLevel: number | null = null;
  for (const [sectionIndex, section] of sections.entries()) {
    if (section.pageBreak) children.push(new Paragraph({ children: [new PageBreak()] }));
    const signatureSection = looksLikeSignatureSection(section);

    if (section.heading) {
      const stripped = stripManualNumbering(section.heading);
      const isUnnumbered = signatureSection || isUnnumberedHeading(stripped.text, title, sectionIndex);
      const skipHeading = isTitleLikeFirstHeading(stripped.text, title, sectionIndex);
      const idx = Math.max(0, Math.min(stripped.levelFromPrefix ?? (section.level ?? 1) - 1, 3));
      currentClauseLevel = useLegalNumbering && !isUnnumbered && !skipHeading ? idx : null;
      const headingText = idx === 0 && useLegalNumbering && !isUnnumbered ? stripped.text.toUpperCase() : stripped.text;
      if (!skipHeading) {
        children.push(new Paragraph({ heading: headingLevels[idx], numbering: useLegalNumbering && !isUnnumbered ? legalNumbering(idx) : undefined, spacing: { after: 160 }, children: [new TextRun({ text: cleanGeneratedDocxText(headingText), color: "000000", font: FONT, size: SIZE, bold: true })] }));
      }
    } else if (signatureSection || section.pageBreak || section.table) {
      currentClauseLevel = null;
    }

    const normalizedTable = normalizeTable(section.table);
    if (normalizedTable) {
      const { headers, rows } = normalizedTable;
      const tableRows: InstanceType<typeof TableRow>[] = [];
      tableRows.push(new TableRow({ tableHeader: true, children: headers.map((h) => new TableCell({ borders: cellBorder, shading: { fill: "F2F2F2" }, children: [new Paragraph({ children: [new TextRun({ text: h, bold: true, font: FONT, size: SIZE })], alignment: AlignmentType.LEFT })] })) }));
      for (const normalized of rows) {
        tableRows.push(new TableRow({ children: normalized.map((cell) => new TableCell({ borders: cellBorder, children: [new Paragraph({ children: [new TextRun({ text: cell, font: FONT, size: SIZE })] })] })) }));
      }
      children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: tableRows }));
      children.push(new Paragraph({ text: "" }));
    }

    if (section.content) {
      let numberedBodyParagraphs = 0;
      const contentIsSignatureBlock = signatureSection || looksLikeSignatureBlock(section.content);
      for (const line of section.content.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const bulletMatch = trimmed.match(/^[-•*]\s+(.+)/);
        const rawText = bulletMatch ? bulletMatch[1].trim() : trimmed;
        const manualList = parseManualListMarker(rawText);
        const numeric = stripManualNumbering(rawText);
        const text = bulletMatch ? rawText : manualList.levelOffset !== null ? manualList.text : numeric.text;
        const inferredLevel = currentClauseLevel === null || contentIsSignatureBlock
          ? undefined
          : bulletMatch
            ? currentClauseLevel + 2
            : manualList.levelOffset !== null
              ? currentClauseLevel + manualList.levelOffset
              : numeric.levelFromPrefix !== null
                ? numeric.levelFromPrefix
                : numberedBodyParagraphs === 0
                  ? currentClauseLevel + 1
                  : currentClauseLevel + 2;
        if (currentClauseLevel !== null) numberedBodyParagraphs++;
        children.push(new Paragraph({ numbering: useLegalNumbering && inferredLevel !== undefined ? legalNumbering(inferredLevel) : undefined, spacing: { after: 120 }, children: [new TextRun({ text: cleanGeneratedDocxText(text), font: FONT, size: SIZE })] }));
      }
    }
  }

  const pageSetup = options?.landscape ? { page: { size: { orientation: PageOrientation.LANDSCAPE } } } : {};
  const doc = new Document({ numbering: { config: [{ reference: LEGAL_NUMBERING_REF, levels: legalNumberingLevels }] }, sections: [{ properties: pageSetup, children }] });
  const packedBuf = await Packer.toBuffer(doc);
  return packedBuf;
}

async function renderWithSafeNativePreview(
  title: string,
  sections: GeneratedSection[],
  options?: RenderGeneratedDocxOptions,
): Promise<Buffer> {
  const {
    Document,
    Paragraph,
    HeadingLevel,
    LevelFormat,
    LevelSuffix,
    Packer,
    Table,
    TableRow,
    TableCell,
    WidthType,
    BorderStyle,
    TextRun,
    AlignmentType,
    PageOrientation,
    PageBreak,
  } = await import("docx");

  const FONT = "Times New Roman";
  const SIZE = 22;
  const headingLevels = [
    HeadingLevel.HEADING_1,
    HeadingLevel.HEADING_2,
    HeadingLevel.HEADING_3,
    HeadingLevel.HEADING_4,
  ];
  const PREVIEW_NUMBERING_REF = "safe-preview-legal-numbering";
  const useLegalNumbering = options?.numberingStyle !== "plain";
  const previewNumbering = (level: number) => ({
    reference: PREVIEW_NUMBERING_REF,
    level: Math.max(0, Math.min(level, 4)),
  });
  type DocChild = InstanceType<typeof Paragraph> | InstanceType<typeof Table>;
  const children: DocChild[] = [];
  const cellBorder = {
    top: { style: BorderStyle.SINGLE, size: 1, color: "CCCCCC" },
    bottom: { style: BorderStyle.SINGLE, size: 1, color: "CCCCCC" },
    left: { style: BorderStyle.SINGLE, size: 1, color: "CCCCCC" },
    right: { style: BorderStyle.SINGLE, size: 1, color: "CCCCCC" },
  };

  children.push(
    new Paragraph({
      heading: HeadingLevel.TITLE,
      spacing: { after: 200 },
      alignment: AlignmentType.CENTER,
      children: [
        new TextRun({
          text: (title || "Document").toUpperCase(),
          color: "000000",
          font: FONT,
          size: SIZE,
          bold: true,
        }),
      ],
    }),
  );

  let currentClauseLevel: number | null = null;
  for (const [sectionIndex, section] of sections.entries()) {
    if (section.pageBreak) {
      children.push(new Paragraph({ children: [new PageBreak()] }));
    }
    const signatureSection = looksLikeSignatureSection(section);
    if (section.heading) {
      const strippedHeading = stripManualNumbering(section.heading);
      const isUnnumbered = signatureSection || isUnnumberedHeading(strippedHeading.text, title, sectionIndex);
      const skipHeading = isTitleLikeFirstHeading(strippedHeading.text, title, sectionIndex);
      const headingLevel = Math.max(
        0,
        Math.min(
          strippedHeading.levelFromPrefix ?? (section.level ?? 1) - 1,
          headingLevels.length - 1,
        ),
      );
      const shouldNumberHeading = !isUnnumbered;
      currentClauseLevel = useLegalNumbering && shouldNumberHeading ? headingLevel : null;
      const headingText =
        headingLevel === 0 && useLegalNumbering && shouldNumberHeading
          ? strippedHeading.text.toUpperCase()
          : strippedHeading.text;
      if (!skipHeading) {
        children.push(
          new Paragraph({
            heading: headingLevels[headingLevel],
            numbering: useLegalNumbering && shouldNumberHeading
              ? previewNumbering(headingLevel)
              : undefined,
            spacing: { after: 160 },
            children: [
              new TextRun({
                  text: cleanGeneratedDocxText(headingText),
                color: "000000",
                font: FONT,
                size: SIZE,
                bold: true,
              }),
            ],
          }),
        );
      }
    } else if (signatureSection || section.pageBreak || section.table) {
      currentClauseLevel = null;
    }
    if (section.content) {
      const contentLooksLikeSignatureBlock =
        signatureSection ||
        looksLikeSignatureBlock(section.content);
      let numberedBodyParagraphs = 0;
      for (const line of section.content.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const bulletMatch = trimmed.match(/^[-•*]\s+(.+)/);
        const rawText = bulletMatch ? bulletMatch[1].trim() : trimmed;
        const manualList = parseManualListMarker(rawText);
        const numeric = stripManualNumbering(rawText);
        const text = bulletMatch
          ? rawText
          : manualList.levelOffset !== null
            ? manualList.text
            : numeric.text;
        const inferredLevel =
          currentClauseLevel === null || contentLooksLikeSignatureBlock
            ? undefined
            : bulletMatch
              ? currentClauseLevel + 2
              : manualList.levelOffset !== null
                ? currentClauseLevel + manualList.levelOffset
                : numeric.levelFromPrefix !== null
                  ? numeric.levelFromPrefix
                  : numberedBodyParagraphs === 0
                    ? currentClauseLevel + 1
                    : currentClauseLevel + 2;
        if (currentClauseLevel !== null) numberedBodyParagraphs++;
        children.push(
          new Paragraph({
            spacing: { after: 120 },
            numbering:
              !useLegalNumbering || inferredLevel === undefined
                ? undefined
                : previewNumbering(inferredLevel),
            children: [new TextRun({ text: cleanGeneratedDocxText(text), font: FONT, size: SIZE })],
          }),
        );
      }
    }
    const normalizedTable = normalizeTable(section.table);
    if (normalizedTable) {
      const tableRows: InstanceType<typeof TableRow>[] = [];
      tableRows.push(
        new TableRow({
          tableHeader: true,
          children: normalizedTable.headers.map(
            (h) =>
              new TableCell({
                borders: cellBorder,
                shading: { fill: "F2F2F2" },
                children: [
                  new Paragraph({
                    children: [
                      new TextRun({ text: h, bold: true, font: FONT, size: SIZE }),
                    ],
                    alignment: AlignmentType.LEFT,
                  }),
                ],
              }),
          ),
        }),
      );
      for (const row of normalizedTable.rows) {
        tableRows.push(
          new TableRow({
            children: row.map(
              (cell) =>
                new TableCell({
                  borders: cellBorder,
                  children: [
                    new Paragraph({
                      children: [new TextRun({ text: cell, font: FONT, size: SIZE })],
                    }),
                  ],
                }),
            ),
          }),
        );
      }
      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: tableRows,
        }),
      );
      children.push(new Paragraph({ text: "" }));
    }
  }

  const pageSetup = options?.landscape
    ? { page: { size: { orientation: PageOrientation.LANDSCAPE } } }
    : {};
  const doc = new Document({
    numbering: {
      config: [
        {
          reference: PREVIEW_NUMBERING_REF,
          levels: [
            {
              level: 0,
              format: LevelFormat.DECIMAL,
              text: "%1.",
              alignment: AlignmentType.START,
              suffix: LevelSuffix.TAB,
            },
            {
              level: 1,
              format: LevelFormat.DECIMAL,
              text: "%1.%2",
              alignment: AlignmentType.START,
              suffix: LevelSuffix.TAB,
            },
            {
              level: 2,
              format: LevelFormat.LOWER_LETTER,
              text: "(%3)",
              alignment: AlignmentType.START,
              suffix: LevelSuffix.TAB,
            },
            {
              level: 3,
              format: LevelFormat.LOWER_ROMAN,
              text: "(%4)",
              alignment: AlignmentType.START,
              suffix: LevelSuffix.TAB,
            },
            {
              level: 4,
              format: LevelFormat.UPPER_LETTER,
              text: "(%5)",
              alignment: AlignmentType.START,
              suffix: LevelSuffix.TAB,
            },
          ],
        },
      ],
    },
    sections: [{ properties: pageSetup, children }],
  });
  return Packer.toBuffer(doc);
}

async function renderWithPlainNoteDocx(
  title: string,
  sections: GeneratedSection[],
  options?: RenderGeneratedDocxOptions,
): Promise<Buffer> {
  const {
    Document,
    Paragraph,
    Packer,
    Table,
    TableRow,
    TableCell,
    WidthType,
    BorderStyle,
    TextRun,
    AlignmentType,
    PageOrientation,
    PageBreak,
  } = await import("docx");

  const FONT = "Times New Roman";
  const BODY_SIZE = 22;
  const children: Array<InstanceType<typeof Paragraph> | InstanceType<typeof Table>> = [];
  const cleanTitle = cleanGeneratedDocxText(title || "Document");

  children.push(
    new Paragraph({
      spacing: { after: 260 },
      alignment: AlignmentType.CENTER,
      children: [
        new TextRun({
          text: cleanTitle.toUpperCase(),
          color: "000000",
          font: FONT,
          size: 24,
          bold: true,
        }),
      ],
    }),
  );

  const cellBorder = {
    top: { style: BorderStyle.SINGLE, size: 1, color: "CCCCCC" },
    bottom: { style: BorderStyle.SINGLE, size: 1, color: "CCCCCC" },
    left: { style: BorderStyle.SINGLE, size: 1, color: "CCCCCC" },
    right: { style: BorderStyle.SINGLE, size: 1, color: "CCCCCC" },
  };

  for (const section of sections) {
    if (section.pageBreak) {
      children.push(new Paragraph({ children: [new PageBreak()] }));
    }

    if (section.heading) {
      const level = Math.max(1, Math.min(section.level ?? 1, 4));
      children.push(
        new Paragraph({
          spacing: { before: level === 1 ? 220 : 140, after: 120 },
          children: [
            new TextRun({
              text: cleanGeneratedDocxText(stripManualNumbering(section.heading).text),
              color: "000000",
              font: FONT,
              size: level === 1 ? 24 : 22,
              bold: true,
              allCaps: level === 1,
            }),
          ],
        }),
      );
    }

    if (section.content) {
      for (const line of section.content.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const bulletMatch = trimmed.match(/^[-•*]\s+(.+)/);
        const numberedMatch = trimmed.match(/^\d+[.)]\s+(.+)/);
        const manualLetterMatch = trimmed.match(/^\([a-z]\)\s+(.+)/i);
        const body = bulletMatch?.[1] ?? numberedMatch?.[1] ?? manualLetterMatch?.[1] ?? trimmed;
        const prefix = bulletMatch ? "• " : numberedMatch ? "" : manualLetterMatch ? "" : "";
        children.push(
          new Paragraph({
            spacing: { after: 110 },
            indent: bulletMatch || manualLetterMatch ? { left: 360 } : undefined,
            children: [
              new TextRun({
                text: `${prefix}${cleanGeneratedDocxText(body)}`,
                color: "000000",
                font: FONT,
                size: BODY_SIZE,
              }),
            ],
          }),
        );
      }
    }

    const normalizedTable = normalizeTable(section.table);
    if (normalizedTable) {
      const rows: InstanceType<typeof TableRow>[] = [];
      rows.push(
        new TableRow({
          tableHeader: true,
          children: normalizedTable.headers.map(
            (header) =>
              new TableCell({
                borders: cellBorder,
                shading: { fill: "F2F2F2" },
                children: [
                  new Paragraph({
                    children: [
                      new TextRun({
                        text: cleanGeneratedDocxText(header),
                        bold: true,
                        font: FONT,
                        size: BODY_SIZE,
                      }),
                    ],
                  }),
                ],
              }),
          ),
        }),
      );
      for (const row of normalizedTable.rows) {
        rows.push(
          new TableRow({
            children: row.map(
              (cell) =>
                new TableCell({
                  borders: cellBorder,
                  children: [
                    new Paragraph({
                      children: [
                        new TextRun({
                          text: cleanGeneratedDocxText(cell),
                          font: FONT,
                          size: BODY_SIZE,
                        }),
                      ],
                    }),
                  ],
                }),
            ),
          }),
        );
      }
      children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows }));
      children.push(new Paragraph({ text: "" }));
    }
  }

  const pageSetup = options?.landscape
    ? { page: { size: { orientation: PageOrientation.LANDSCAPE } } }
    : {};
  const doc = new Document({ sections: [{ properties: pageSetup, children }] });
  return Packer.toBuffer(doc);
}

export async function renderGeneratedDocxWithSafeDocx(
  title: string,
  sections: GeneratedSection[],
  options?: RenderGeneratedDocxOptions,
): Promise<Buffer> {
  const safeSections = prepareSectionsForRendering(
    sanitizeSections(sections),
    options,
  );
  const engine = resolveDocxGenerationEngine();
  logEngineSelection(engine);
  const packedBuf =
    options?.numberingStyle === "plain"
      ? await renderWithPlainNoteDocx(title, safeSections, options)
      : engine === "safe_native_preview"
      ? await renderWithSafeNativePreview(title, safeSections, options)
      : await renderWithLegacyDocxBuilder(title, safeSections, options);
  return normalizeDocxWithSafeDocx(packedBuf);
}
