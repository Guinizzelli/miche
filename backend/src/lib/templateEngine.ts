import JSZip from "jszip";

export type AutomationFieldType = "text" | "choice" | "date" | "number" | "currency" | "boolean";

export interface AutomationVariable {
  name: string;
  type: AutomationFieldType;
  choices?: string[];
  required?: boolean;
}

export interface AutomationTemplateAnalysis {
  variables: AutomationVariable[];
  conditions: string[];
}

type Values = Record<string, unknown>;

const XML_TEXT_PARTS = [
  "word/document.xml",
  "word/header1.xml",
  "word/header2.xml",
  "word/header3.xml",
  "word/footer1.xml",
  "word/footer2.xml",
  "word/footer3.xml",
];

function decodeXml(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function escapeXml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function unique<T>(items: T[]): T[] {
  return [...new Set(items)];
}

function visibleTextFromXml(xml: string): string {
  const parts = [...xml.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)].map((match) =>
    decodeXml(match[1] ?? ""),
  );
  return parts.join("");
}

function stripStringLiterals(expression: string): string {
  return expression.replace(/(["'])(?:\\.|(?!\1).)*\1/g, "");
}

function identifiers(expression: string): string[] {
  const searchExpression = stripStringLiterals(decodeXml(expression).split("|")[0] ?? "");
  return unique(
    searchExpression
      .match(/[A-Za-z_][A-Za-z0-9_.]*/g)
      ?.filter(
        (token) =>
          ![
            "true",
            "false",
            "null",
            "undefined",
            "currency",
            "currencyAsWords",
            "number",
            "numberAsWords",
            "date",
            "dateAdd",
            "uppercase",
            "lowercase",
            "capitalize",
            "titlecase",
            "in",
            "sum",
            "avg",
            "count",
            "min",
            "max",
            "where",
            "sort",
            "asc",
            "desc",
          ].includes(token),
      ) ?? [],
  ).map((token) => token.split(".")[0]);
}

function inferFieldType(raw: string): AutomationFieldType {
  const value = raw.toLowerCase();
  if (value.includes("| date") || value.includes("dateadd")) return "date";
  if (value.includes("| currency")) return "currency";
  if (value.includes("| number") || /[+\-*/<>]=?/.test(value)) return "number";
  return "text";
}

export async function analyzeTemplateDocx(bytes: Buffer): Promise<AutomationTemplateAnalysis> {
  const zip = await JSZip.loadAsync(bytes);
  const text = (
    await Promise.all(
      XML_TEXT_PARTS.map(async (path) => {
        const file = zip.file(path);
        return file ? visibleTextFromXml(await file.async("string")) : "";
      }),
    )
  ).join("\n");

  const conditions = unique(
    [...text.matchAll(/\{#([^{}]+)\}/g)].map((match) => decodeXml(match[1]).trim()),
  );
  const fields = new Map<string, AutomationVariable>();

  for (const match of text.matchAll(/\{([^{}]+)\}/g)) {
    const raw = decodeXml(match[1]).trim();
    if (!raw || raw === "/" || raw.startsWith("#") || raw.startsWith(":")) continue;
    for (const name of identifiers(raw)) {
      if (!fields.has(name)) {
        fields.set(name, {
          name,
          type: inferFieldType(raw),
          required: true,
        });
      }
    }
  }

  for (const condition of conditions) {
    const choiceMatch = condition.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*==\s*["']([^"']+)["']$/);
    for (const name of identifiers(condition)) {
      const existing = fields.get(name);
      if (!existing) {
        fields.set(name, {
          name,
          type: choiceMatch?.[1] === name ? "choice" : "text",
          choices: choiceMatch?.[1] === name ? [choiceMatch[2]] : undefined,
          required: true,
        });
      } else if (choiceMatch?.[1] === name) {
        fields.set(name, {
          ...existing,
          type: "choice",
          choices: unique([...(existing.choices ?? []), choiceMatch[2]]),
        });
      }
    }
  }

  return {
    variables: [...fields.values()].sort((a, b) => a.name.localeCompare(b.name)),
    conditions,
  };
}

function getValue(values: Values, path: string): unknown {
  return path.split(".").reduce<unknown>((acc, key) => {
    if (acc && typeof acc === "object" && key in acc) return (acc as Record<string, unknown>)[key];
    return undefined;
  }, values);
}

function compare(left: unknown, operator: string, rightRaw: string): boolean {
  const right = rightRaw.trim().replace(/^["']|["']$/g, "");
  const leftNumber = Number(left);
  const rightNumber = Number(right);
  const numeric = Number.isFinite(leftNumber) && Number.isFinite(rightNumber);
  switch (operator) {
    case "==":
      return String(left ?? "") === right;
    case "!=":
      return String(left ?? "") !== right;
    case ">":
      return numeric && leftNumber > rightNumber;
    case "<":
      return numeric && leftNumber < rightNumber;
    case ">=":
      return numeric && leftNumber >= rightNumber;
    case "<=":
      return numeric && leftNumber <= rightNumber;
    default:
      return false;
  }
}

function evaluateCondition(expression: string, values: Values): boolean {
  const normalized = decodeXml(expression).trim();
  const orParts = normalized.split(/\s*\|\|\s*/);
  return orParts.some((orPart) =>
    orPart.split(/\s*&&\s*/).every((part) => {
      const match = part.match(/^([A-Za-z_][A-Za-z0-9_.]*)\s*(==|!=|>=|<=|>|<)\s*(.+)$/);
      if (!match) return Boolean(getValue(values, part.trim()));
      return compare(getValue(values, match[1]), match[2], match[3]);
    }),
  );
}

function evaluateArithmetic(expression: string, values: Values): number | null {
  const replaced = expression.replace(/[A-Za-z_][A-Za-z0-9_.]*/g, (name) => {
    const value = Number(getValue(values, name));
    return Number.isFinite(value) ? String(value) : "0";
  });
  if (!/^[\d\s+\-*/().]+$/.test(replaced)) return null;
  try {
    // The whitelist above allows only arithmetic characters.
    // eslint-disable-next-line no-new-func
    const result = Function(`"use strict"; return (${replaced});`)();
    return Number.isFinite(Number(result)) ? Number(result) : null;
  } catch {
    return null;
  }
}

function applyFilter(value: unknown, filter: string): string {
  const [name, ...args] = filter.split(":").map((part) => part.trim().replace(/^["']|["']$/g, ""));
  if (name === "uppercase") return String(value ?? "").toUpperCase();
  if (name === "lowercase") return String(value ?? "").toLowerCase();
  if (name === "capitalize") {
    const text = String(value ?? "");
    return text.charAt(0).toUpperCase() + text.slice(1);
  }
  if (name === "titlecase") {
    return String(value ?? "").replace(/\w\S*/g, (word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase());
  }
  if (name === "number") {
    const number = Number(value);
    const locale = args.find((arg) => /^[a-z]{2}(-[A-Z]{2})?$/.test(arg)) ?? "fr-FR";
    return Number.isFinite(number) ? new Intl.NumberFormat(locale).format(number) : "";
  }
  if (name === "currency") {
    const number = Number(value);
    const currency = args.find((arg) => /^[A-Z]{3}$/.test(arg)) ?? "EUR";
    const locale = args.find((arg) => /^[a-z]{2}(-[A-Z]{2})?$/.test(arg)) ?? "fr-FR";
    return Number.isFinite(number)
      ? new Intl.NumberFormat(locale, { style: "currency", currency }).format(number)
      : "";
  }
  if (name === "date") {
    const date = new Date(String(value ?? ""));
    if (Number.isNaN(date.getTime())) return "";
    const locale = args.find((arg) => /^[a-z]{2}(-[A-Z]{2})?$/.test(arg)) ?? "fr-FR";
    return new Intl.DateTimeFormat(locale).format(date);
  }
  return String(value ?? "");
}

function renderPlaceholderValue(raw: string, values: Values): unknown {
  const [expression, ...filters] = decodeXml(raw)
    .split("|")
    .map((part) => part.trim());
  let value: unknown;
  if (/[+\-*/]/.test(expression)) value = evaluateArithmetic(expression, values);
  else value = getValue(values, expression);
  for (const filter of filters) value = applyFilter(value, filter);
  return value;
}

function renderPlaceholder(raw: string, values: Values): string {
  return escapeXml(renderPlaceholderValue(raw, values));
}

function renderXml(xml: string, values: Values): string {
  let output = xml;
  let previous: string;
  do {
    previous = output;
    output = output.replace(/\{#([^{}]+)\}([\s\S]*?)\{\/\}/g, (_match, condition, body) =>
      evaluateCondition(condition, values) ? body : "",
    );
  } while (output !== previous);

  return output.replace(/\{([^{}]+)\}/g, (match, raw) => {
    const token = decodeXml(raw).trim();
    if (!token || token === "/" || token.startsWith("#") || token.startsWith(":")) return "";
    return renderPlaceholder(token, values);
  });
}

function renderVisibleText(text: string, values: Values): string {
  let output = text;
  let previous: string;
  do {
    previous = output;
    output = output.replace(/\{#([^{}]+)\}([\s\S]*?)\{\/\}/g, (_match, condition, body) =>
      evaluateCondition(condition, values) ? body : "",
    );
  } while (output !== previous);

  return output.replace(/\{([^{}]+)\}/g, (match, raw) => {
    const token = raw.trim();
    if (!token || token === "/" || token.startsWith("#") || token.startsWith(":")) return "";
    return String(renderPlaceholderValue(token, values) ?? "");
  });
}

function renderParagraphTextRuns(xml: string, values: Values): string {
  return xml.replace(/<w:p\b[\s\S]*?<\/w:p>/g, (paragraph) => {
    const textRuns = [...paragraph.matchAll(/(<w:t\b[^>]*>)([\s\S]*?)(<\/w:t>)/g)];
    if (textRuns.length === 0) return paragraph;
    const visibleText = textRuns.map((match) => decodeXml(match[2] ?? "")).join("");
    if (!visibleText.includes("{")) return paragraph;

    const rendered = escapeXml(renderVisibleText(visibleText, values));
    let index = 0;
    return paragraph.replace(/(<w:t\b[^>]*>)([\s\S]*?)(<\/w:t>)/g, (match, open, _body, close) => {
      index += 1;
      return `${open}${index === 1 ? rendered : ""}${close}`;
    });
  });
}

export async function renderTemplateDocx(bytes: Buffer, values: Values): Promise<Buffer> {
  const zip = await JSZip.loadAsync(bytes);
  const xmlPaths = Object.keys(zip.files).filter((path) => path.startsWith("word/") && path.endsWith(".xml"));
  await Promise.all(
    xmlPaths.map(async (path) => {
      const file = zip.file(path);
      if (!file) return;
      const xml = await file.async("string");
      zip.file(path, renderXml(renderParagraphTextRuns(xml, values), values));
    }),
  );
  return await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
