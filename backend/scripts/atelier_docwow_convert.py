import base64
import json
import re
import sys

import docwow


def safe_filename(value: str) -> str:
    cleaned = re.sub(r'[\\/:*?"<>|]+', " ", value or "").strip()
    return cleaned or "atelier-docwow-test"


def main() -> int:
    payload = json.load(sys.stdin)
    html = payload.get("html")
    title = payload.get("title") or "Atelier Docwow test"
    if not isinstance(html, str) or not html.strip():
        raise ValueError("html is required")

    docwow.suppress_warnings()
    looks_docwow_native = "dw-document" in html and "application/docwow-style-meta" in html
    if looks_docwow_native:
        first_pass = docwow.to_docx(html, fetch_images=False, fetch_external_css=False)
    else:
        first_pass = docwow.to_docx(html, is_foreign_html=True, fetch_images=False, fetch_external_css=False)
    canonical_html = docwow.to_html(first_pass, page_view=True)
    data = docwow.to_docx(canonical_html)
    json.dump(
        {
            "filename": f"{safe_filename(title)} - docwow.docx",
            "mime_type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "base64": base64.b64encode(data).decode("ascii"),
            "bytes": len(data),
            "canonical_html": canonical_html,
        },
        sys.stdout,
    )
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        json.dump({"error": str(exc)}, sys.stdout)
        raise SystemExit(1)
