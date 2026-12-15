const MAX_ATELIER_HTML_CHARS = 1_500_000;

export function isAtelierHtmlWithinLimit(html: string): boolean {
  return html.length <= MAX_ATELIER_HTML_CHARS;
}
