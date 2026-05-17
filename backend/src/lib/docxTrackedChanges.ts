/**
 * DOCX tracked-changes helpers.
 *
 * `applyTrackedEdits` rewrites a .docx so that the requested substitutions
 * appear as `<w:ins>` / `<w:del>` tracked changes rather than direct text
 * replacements. `resolveTrackedChange` accepts or rejects one change by
 * its `w:id`, producing a new .docx with only that change collapsed.
 *
 * Only text inside `<w:p><w:r><w:t>` is considered. Headers, footers,
 * comments, footnotes are left alone. Pre-existing tracked changes in the
 * paragraph are presented to the matcher in *accepted view*: w:ins runs are
 * treated as normal text, w:del wrappers are invisible. When a new edit's
 * range lands on runs inside a pre-existing w:ins, the wrapper is dropped
 * (accepting that insertion) before the new change is emitted.
 */

import JSZip from "jszip";
import { XMLParser, XMLBuilder } from "fast-xml-parser";
import fastDiff from "fast-diff";

// ---------------------------------------------------------------------------
// JSZip path helpers
// ---------------------------------------------------------------------------
//
// Some older Windows/Word archives store entries with backslash path
// separators (e.g. `word\document.xml`) even though the zip spec requires
// forward slashes. JSZip looks up entries by exact string, so
// `zip.file("word/document.xml")` misses those files. These helpers accept
// the canonical forward-slash form and transparently fall back to the
// backslash variant for both reads and writes.

function getZipEntry(zip: JSZip, pathSlash: string) {
    const direct = zip.file(pathSlash);
    if (direct) return direct;
    return zip.file(pathSlash.replace(/\//g, "\\"));
}

function setZipEntry(
    zip: JSZip,
    pathSlash: string,
    content: string | Buffer,
): void {
    const backslash = pathSlash.replace(/\//g, "\\");
    // If the archive already stores the entry under backslashes, keep it
    // there so we don't emit both variants side by side.
    if (!zip.file(pathSlash) && zip.file(backslash)) {
        zip.file(backslash, content);
        return;
    }
    zip.file(pathSlash, content);
}

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface EditInput {
    operation?:
        | "replace"
        | "insert_after"
        | "insert_list_item_after"
        | "replace_signature_block"
        | "replace_clause_block"
        | "update_table_cells";
    find?: string;
    replace?: string;
    insert_text?: string;
    context_before?: string;
    context_after?: string;
    reason?: string;
    signature_language?: "fr" | "en";
    signature_parties?: string[];
    signature_fields?: string[];
}

export interface AppliedChange {
    id: string;
    delId?: string;
    insId?: string;
    deletedText: string;
    insertedText: string;
    contextBefore: string;
    contextAfter: string;
    reason?: string;
}

export interface EditError {
    index: number;
    reason: string;
}

export interface ApplyTrackedEditsResult {
    bytes: Buffer;
    changes: AppliedChange[];
    errors: EditError[];
    structuralChange?: StructuralChange;
    editStrategy?: EditStrategy;
    plannerDecision?: string;
    redlineStats?: { insertions: number; deletions: number; modifications: number };
    blockedReason?: string;
}

export interface StructuralChange {
    type: "structural_edit";
    label: string;
    reason?: string;
    details: {
        operation: "replace_signature_block" | "replace_clause_block";
        language: "fr" | "en";
        parties: string[];
        fields: string[];
        blockType: "paragraphs" | "table" | "mixed";
        removedElements: number;
    };
}

export type EditStrategy =
    | "tracked_text_edit"
    | "tracked_insert_after"
    | "structural_block_edit"
    | "unsupported_or_ambiguous";

export type DocxStructuralPreview = {
    paragraphs: Array<{
        id: string;
        bodyIndex: number;
        text: string;
        numberingLevel: number | null;
        manualMarker: string | null;
        hasChildren: boolean;
    }>;
    tables: Array<{
        id: string;
        bodyIndex: number;
        tableIndex: number;
        text: string;
    }>;
};

type SafeDocxCore = {
    compareDocuments?(
        original: Buffer,
        revised: Buffer,
        options?: { author?: string; engine?: "auto" | "atomizer" | "wmlcomparer" },
    ): Promise<{
        document: Buffer;
        stats: { insertions: number; deletions: number; modifications: number };
        engine: "atomizer" | "wmlcomparer";
    }>;
    DocxDocument: {
        load(bytes: Buffer): Promise<any>;
    };
    replaceParagraphTextRange(
        paragraph: Element,
        start: number,
        end: number,
        replacement: string,
        ctx?: unknown,
    ): void;
    createRevisionContext(options: {
        author: string;
        date?: Date | string;
        idState?: unknown;
    }): unknown;
    createRevisionIdState(startId?: number): unknown;
};

// ---------------------------------------------------------------------------
// Preserve-order tree helpers
// ---------------------------------------------------------------------------

type XNode = Record<string, unknown>;

const ATTR_KEY = ":@";
const TEXT_KEY = "#text";

function elName(n: unknown): string | null {
    if (!n || typeof n !== "object") return null;
    for (const k of Object.keys(n as XNode)) {
        if (k === ATTR_KEY || k === TEXT_KEY) continue;
        return k;
    }
    return null;
}

function isTextNode(n: unknown): n is { [TEXT_KEY]: string } {
    if (!n || typeof n !== "object") return false;
    const obj = n as XNode;
    return TEXT_KEY in obj && elName(n) === null;
}

function elChildren(n: unknown): XNode[] {
    const name = elName(n);
    if (!name) return [];
    const v = (n as XNode)[name];
    return Array.isArray(v) ? (v as XNode[]) : [];
}

function setChildren(n: XNode, children: XNode[]): void {
    const name = elName(n);
    if (!name) return;
    n[name] = children;
}

function elAttrs(n: unknown): Record<string, string> {
    if (!n || typeof n !== "object") return {};
    const a = (n as XNode)[ATTR_KEY];
    return (a as Record<string, string>) ?? {};
}

function makeEl(
    name: string,
    children: XNode[] = [],
    attrs?: Record<string, string>,
): XNode {
    const el: XNode = { [name]: children };
    if (attrs) {
        const attrObj: Record<string, string> = {};
        for (const [k, v] of Object.entries(attrs)) {
            attrObj[`@_${k}`] = v;
        }
        el[ATTR_KEY] = attrObj;
    }
    return el;
}

function makeText(s: string): XNode {
    return { [TEXT_KEY]: s };
}

function getTextContent(wtEl: XNode): string {
    // A w:t node has only a single text child (or nothing).
    const kids = elChildren(wtEl);
    let out = "";
    for (const k of kids) {
        if (isTextNode(k)) out += String(k[TEXT_KEY] ?? "");
    }
    return out;
}

// Build a w:r element that wraps a piece of text. Newlines in the text are
// emitted as <w:br/> soft line breaks (interleaved with w:t/w:delText
// segments) so models can request multi-line replacements without the
// literal "\n" showing up as visible text.
function buildRun(rPr: XNode | null, text: string, tagName: "w:t" | "w:delText"): XNode {
    const children: XNode[] = [];
    if (rPr) children.push(cloneNode(rPr));
    const segments = text.split("\n");
    for (let i = 0; i < segments.length; i++) {
        if (i > 0) children.push(makeEl("w:br", []));
        const seg = segments[i];
        if (seg.length > 0) {
            children.push(
                makeEl(tagName, [makeText(seg)], { "xml:space": "preserve" }),
            );
        }
    }
    return makeEl("w:r", children);
}

function firstChildByName(children: XNode[], name: string): XNode | null {
    return children.find((child) => elName(child) === name) ?? null;
}

function removeChildrenByName(node: XNode, names: Set<string>): XNode | null {
    const name = elName(node);
    if (!name) return node;
    if (names.has(name)) return null;
    const cloned = cloneNode(node);
    const children = elChildren(cloned);
    if (children.length > 0) {
        setChildren(
            cloned,
            children
                .map((child) => removeChildrenByName(child, names))
                .filter((child): child is XNode => Boolean(child)),
        );
    }
    return cloned;
}

function withoutBold(rPr: XNode | null): XNode | null {
    if (!rPr) return null;
    return removeChildrenByName(rPr, new Set(["w:b", "w:bCs"]));
}

function withExplicitBoldOff(rPr: XNode | null): XNode {
    const cleaned = withoutBold(rPr) ?? makeEl("w:rPr", []);
    const children = elChildren(cleaned);
    setChildren(cleaned, [
        ...children,
        makeEl("w:b", [], { "w:val": "0" }),
        makeEl("w:bCs", [], { "w:val": "0" }),
    ]);
    return cleaned;
}

function paragraphPropsForStructuralInsert(pPr: XNode | null): XNode | null {
    if (!pPr) return null;
    return removeChildrenByName(pPr, new Set(["w:b", "w:bCs", "w:numPr"]));
}

function cloneNode<T>(n: T): T {
    return JSON.parse(JSON.stringify(n)) as T;
}

// ---------------------------------------------------------------------------
// Paragraph flattening
// ---------------------------------------------------------------------------

interface RunSlot {
    childIndex: number;         // index in paragraph.children
    rPr: XNode | null;          // reference (not cloned)
    /**
     * Per-w:t info. Slots preserve the relative order of the run's textual
     * children. Non-textual run children (w:tab, w:br, ...) are ignored for
     * the char stream but left in place via their surrounding w:r.
     */
    textNodes: { wtEl: XNode; text: string; paraStart: number; paraEnd: number }[];
}

interface Flattened {
    paraText: string;
    // For each char index in paraText: which run slot + which textNode + offset within text
    charRun: Int32Array;      // runIdx
    charTextNode: Int32Array; // index into slot.textNodes
    charOffset: Int32Array;   // offset within that textNode.text
    runs: RunSlot[];          // order corresponds to their paragraph position
}

function flattenParagraph(paraChildren: XNode[]): Flattened {
    const runs: RunSlot[] = [];
    let paraText = "";
    const charRunArr: number[] = [];
    const charTextNodeArr: number[] = [];
    const charOffsetArr: number[] = [];

    const processRun = (rEl: XNode, topChildIdx: number) => {
        const rKids = elChildren(rEl);
        let rPr: XNode | null = null;
        const textNodes: RunSlot["textNodes"] = [];
        for (const rk of rKids) {
            const name = elName(rk);
            if (name === "w:rPr") {
                rPr = rk;
            } else if (name === "w:t") {
                const txt = getTextContent(rk);
                const start = paraText.length;
                textNodes.push({
                    wtEl: rk,
                    text: txt,
                    paraStart: start,
                    paraEnd: start + txt.length,
                });
                const runIdx = runs.length;
                const tnIdx = textNodes.length - 1;
                paraText += txt;
                for (let i = 0; i < txt.length; i++) {
                    charRunArr.push(runIdx);
                    charTextNodeArr.push(tnIdx);
                    charOffsetArr.push(i);
                }
            }
            // other run children (w:tab, w:br, w:sym, …) are left alone
        }
        runs.push({ childIndex: topChildIdx, rPr, textNodes });
    };

    for (let ci = 0; ci < paraChildren.length; ci++) {
        const child = paraChildren[ci];
        const name = elName(child);
        if (name === "w:r") {
            processRun(child, ci);
        } else if (name === "w:ins") {
            // Accepted view: include inner runs as if bare. childIndex points
            // at the w:ins wrapper so reconstruction can drop the wrapper
            // whole when a new edit touches any of these runs.
            for (const inner of elChildren(child)) {
                if (elName(inner) === "w:r") processRun(inner, ci);
            }
        }
        // w:del: skip entirely — accepted view excludes deleted text.
    }

    return {
        paraText,
        charRun: Int32Array.from(charRunArr),
        charTextNode: Int32Array.from(charTextNodeArr),
        charOffset: Int32Array.from(charOffsetArr),
        runs,
    };
}

// ---------------------------------------------------------------------------
// Planning edits on a paragraph
// ---------------------------------------------------------------------------

/**
 * A single logical change. Spans a contiguous [start, end) character range in
 * the paragraph text (may be empty for a pure insert) and may carry an
 * inserted string appended at `start`.
 */
interface PlannedChange {
    editIndex: number;            // source edit index
    deleteStart: number;          // paragraph text offset (inclusive)
    deleteEnd: number;            // paragraph text offset (exclusive); may equal start
    deletedText: string;          // substring of paraText in [start, end)
    insertedText: string;         // may be empty
    contextBefore: string;
    contextAfter: string;
    reason?: string;
    changeId: string;             // logical id (not the w:id)
    delWId?: string;              // w:id of w:del wrapper (if deletedText non-empty)
    insWId?: string;              // w:id of w:ins wrapper (if insertedText non-empty)
}

/**
 * Collapse a `fast-diff` result into a minimal `{deletedText, insertedText}`
 * tuple anchored at a single start position. `fast-diff` produces
 * sequences like EQ-DEL-EQ-INS. For tracked-change UI we want one
 * "replace this substring with that substring" card per edit, so we
 * merge everything into the outer span.
 */
function collapseDiff(find: string, replace: string): { deleted: string; inserted: string; leadingEq: number; trailingEq: number } {
    // Find leading/trailing common substrings so the tracked range is minimal
    let leading = 0;
    const minLen = Math.min(find.length, replace.length);
    while (leading < minLen && find[leading] === replace[leading]) leading++;
    let trailing = 0;
    while (
        trailing < minLen - leading &&
        find[find.length - 1 - trailing] === replace[replace.length - 1 - trailing]
    ) {
        trailing++;
    }
    const deleted = find.slice(leading, find.length - trailing);
    const inserted = replace.slice(leading, replace.length - trailing);
    return { deleted, inserted, leadingEq: leading, trailingEq: trailing };
}

// ---------------------------------------------------------------------------
// Paragraph reconstruction
// ---------------------------------------------------------------------------

/**
 * Given a paragraph's children and a sorted, non-overlapping list of
 * `PlannedChange`s that fall within it, return a new children array with
 * tracked changes inserted.
 */
function reconstructParagraph(
    paraChildren: XNode[],
    flat: Flattened,
    plan: PlannedChange[],
    now: string,
    author: string,
): XNode[] {
    if (plan.length === 0) return paraChildren;

    // Determine the run-index span that edits touch.
    let firstRunIdx = flat.runs.length;
    let lastRunIdx = -1;
    for (const p of plan) {
        for (let pos = p.deleteStart; pos < p.deleteEnd; pos++) {
            const r = flat.charRun[pos];
            if (r < firstRunIdx) firstRunIdx = r;
            if (r > lastRunIdx) lastRunIdx = r;
        }
        // Also include the run to the left/right of a pure insertion so we
        // can inherit its rPr.
        if (p.deleteStart === p.deleteEnd && p.deleteStart < flat.paraText.length) {
            const r = flat.charRun[p.deleteStart];
            if (r < firstRunIdx) firstRunIdx = r;
            if (r > lastRunIdx) lastRunIdx = r;
        } else if (p.deleteStart === p.deleteEnd && p.deleteStart > 0) {
            const r = flat.charRun[p.deleteStart - 1];
            if (r < firstRunIdx) firstRunIdx = r;
            if (r > lastRunIdx) lastRunIdx = r;
        }
    }
    if (firstRunIdx > lastRunIdx) {
        // No runs touched (edits against empty paragraph?) — nothing to do.
        return paraChildren;
    }

    // Child-index range in paragraph.children we are going to replace.
    const startChildIdx = flat.runs[firstRunIdx].childIndex;
    const endChildIdx = flat.runs[lastRunIdx].childIndex;

    // Paragraph-text range that this run span covers.
    const firstRun = flat.runs[firstRunIdx];
    const lastRun = flat.runs[lastRunIdx];
    const spanStart =
        firstRun.textNodes.length > 0 ? firstRun.textNodes[0].paraStart : 0;
    const spanEnd =
        lastRun.textNodes.length > 0
            ? lastRun.textNodes[lastRun.textNodes.length - 1].paraEnd
            : spanStart;

    // Walk [spanStart, spanEnd) in paraText, producing a new children array.
    const newRunGroup: XNode[] = [];

    // Helper: get the rPr for the run containing paragraph offset `pos`
    // (clamped to the touched span). Used to inherit formatting for
    // insertions that fall exactly on a boundary.
    const rPrForPos = (pos: number): XNode | null => {
        if (pos < 0) pos = 0;
        if (pos >= flat.paraText.length) pos = flat.paraText.length - 1;
        if (pos < 0) return firstRun.rPr;
        return flat.runs[flat.charRun[pos]].rPr;
    };

    // Emit a "normal" run fragment covering [a, b) of paraText, grouping
    // consecutive chars that belong to the same source text node.
    const emitNormal = (a: number, b: number) => {
        if (a >= b) return;
        let i = a;
        while (i < b) {
            const runIdx = flat.charRun[i];
            const tnIdx = flat.charTextNode[i];
            let j = i + 1;
            while (
                j < b &&
                flat.charRun[j] === runIdx &&
                flat.charTextNode[j] === tnIdx
            ) {
                j++;
            }
            const slot = flat.runs[runIdx];
            const rPr = slot.rPr;
            const slice = flat.paraText.slice(i, j);
            newRunGroup.push(buildRun(rPr, slice, "w:t"));
            i = j;
        }
    };

    // Emit a w:del wrapping run fragments covering [a, b) of paraText.
    const emitDel = (a: number, b: number, wId: string) => {
        if (a >= b) return;
        const inner: XNode[] = [];
        let i = a;
        while (i < b) {
            const runIdx = flat.charRun[i];
            const tnIdx = flat.charTextNode[i];
            let j = i + 1;
            while (
                j < b &&
                flat.charRun[j] === runIdx &&
                flat.charTextNode[j] === tnIdx
            ) {
                j++;
            }
            const slot = flat.runs[runIdx];
            const slice = flat.paraText.slice(i, j);
            inner.push(buildRun(slot.rPr, slice, "w:delText"));
            i = j;
        }
        newRunGroup.push(
            makeEl("w:del", inner, {
                "w:id": wId,
                "w:author": author,
                "w:date": now,
            }),
        );
    };

    // Emit a w:ins at position `pos` inheriting rPr from there.
    const emitIns = (pos: number, text: string, wId: string) => {
        if (!text) return;
        const rPr = rPrForPos(pos === spanEnd ? pos - 1 : pos);
        const run = buildRun(rPr, text, "w:t");
        newRunGroup.push(
            makeEl("w:ins", [run], {
                "w:id": wId,
                "w:author": author,
                "w:date": now,
            }),
        );
    };

    let cursor = spanStart;
    for (const p of plan) {
        // Untouched slice before this edit
        emitNormal(cursor, p.deleteStart);
        // Insertion fires at the edit boundary
        if (p.insertedText) emitIns(p.deleteStart, p.insertedText, p.insWId!);
        // Deletion wraps the span
        if (p.deleteEnd > p.deleteStart)
            emitDel(p.deleteStart, p.deleteEnd, p.delWId!);
        cursor = p.deleteEnd;
    }
    emitNormal(cursor, spanEnd);

    // Replace only the w:r children that the edits touch; preserve any other
    // interleaved elements (bookmarks, existing tracked-changes, w:sdt …) at
    // their original positions.
    const droppedChildIdx = new Set<number>();
    for (let r = firstRunIdx; r <= lastRunIdx; r++) {
        droppedChildIdx.add(flat.runs[r].childIndex);
    }
    // Any w:del wrappers that sit inside the span we're rewriting are also
    // dropped, which accepts their deletions (their text is already absent
    // from paraText in the accepted view).
    for (let i = startChildIdx; i <= endChildIdx; i++) {
        if (elName(paraChildren[i]) === "w:del") droppedChildIdx.add(i);
    }
    const firstDroppedIdx = startChildIdx;
    void endChildIdx;
    const out: XNode[] = [];
    for (let i = 0; i < paraChildren.length; i++) {
        if (i === firstDroppedIdx) {
            for (const n of newRunGroup) out.push(n);
        }
        if (droppedChildIdx.has(i)) continue;
        out.push(paraChildren[i]);
    }
    return out;
}

// ---------------------------------------------------------------------------
// Locating context in the document
// ---------------------------------------------------------------------------

interface ParagraphRef {
    paraNode: XNode;
    paraChildren: XNode[];
    flat: Flattened;
    parentChildren: XNode[];
    nodeIndex: number;
    globalStart: number; // where this paragraph starts in the full doc text
}

interface StructuralInsert {
    editIndex: number;
    paraIdx: number;
    insertedText: string;
    contextBefore: string;
    contextAfter: string;
    reason?: string;
    changeId: string;
    insWId: string;
}

function paragraphLooksLikeHeading(p: ParagraphRef): boolean {
    const pPr = firstChildByName(p.paraChildren, "w:pPr");
    const pStyle = pPr ? JSON.stringify(pPr).toLowerCase() : "";
    if (pStyle.includes("heading") || pStyle.includes("titre")) return true;

    const runsWithText = p.flat.runs.filter((run) => run.textNodes.length > 0);
    if (runsWithText.length === 0) return false;
    const boldRuns = runsWithText.filter((run) => {
        const rPr = run.rPr ? JSON.stringify(run.rPr) : "";
        return /"w:b(Cs)?"/.test(rPr);
    });
    return boldRuns.length === runsWithText.length;
}

function nearestBodyStyle(
    paragraphs: ParagraphRef[],
    anchorIdx: number,
): { pPr: XNode | null; rPr: XNode | null } {
    const usable = (idx: number) => {
        const p = paragraphs[idx];
        if (!p || !p.flat.paraText.trim()) return false;
        return !paragraphLooksLikeHeading(p);
    };

    for (let distance = 1; distance < paragraphs.length; distance++) {
        const before = anchorIdx - distance;
        const after = anchorIdx + distance;
        const idx = before >= 0 && usable(before) ? before : after < paragraphs.length && usable(after) ? after : -1;
        if (idx < 0) continue;
        const source = paragraphs[idx];
        const pPr = firstChildByName(source.paraChildren, "w:pPr");
        const run = source.flat.runs.find((candidate) => candidate.textNodes.length > 0);
        return {
            pPr: paragraphPropsForStructuralInsert(pPr),
            rPr: withExplicitBoldOff(run?.rPr ?? null),
        };
    }

    const anchor = paragraphs[anchorIdx];
    const pPr = firstChildByName(anchor?.paraChildren ?? [], "w:pPr");
    return {
        pPr: paragraphPropsForStructuralInsert(pPr),
        rPr: withExplicitBoldOff(null),
    };
}

function splitInsertedParagraphs(text: string): string[] {
    return text
        .replace(/\r\n/g, "\n")
        .split(/\n{2,}|\n/)
        .map((line) => line.trim())
        .filter(Boolean);
}

function buildInsertedParagraphs(
    insertion: StructuralInsert,
    paragraphs: ParagraphRef[],
    now: string,
    author: string,
): XNode[] {
    const { pPr, rPr } = nearestBodyStyle(paragraphs, insertion.paraIdx);
    const lines = splitInsertedParagraphs(insertion.insertedText);
    return lines.map((line) => {
        const children: XNode[] = [];
        if (pPr) children.push(cloneNode(pPr));
        children.push(
            makeEl(
                "w:ins",
                [buildRun(rPr, line, "w:t")],
                {
                    "w:id": insertion.insWId,
                    "w:author": author,
                    "w:date": now,
                },
            ),
        );
        return makeEl("w:p", children);
    });
}

function indexAll(hay: string, needle: string): number[] {
    if (!needle) return [];
    const out: number[] = [];
    let i = 0;
    while (i <= hay.length - needle.length) {
        const j = hay.indexOf(needle, i);
        if (j < 0) break;
        out.push(j);
        i = j + 1;
    }
    return out;
}

// --- Whitespace / punctuation normalization for anchor matching -------------
// The text LLMs see (via mammoth's extractRawText) does not line up 1:1 with
// the raw w:t concatenation: smart quotes, non-breaking spaces, tabs, and
// runs of whitespace all differ. We normalize both haystack and needle to
// a canonical form for matching, then map matched offsets back to the
// original paragraph text.

function preNormalize(s: string): string {
    // All 1-to-1 character replacements — preserves length for straightforward
    // index mapping.
    return s
        .replace(/[\u2018\u2019\u2032]/g, "'")
        .replace(/[\u201C\u201D\u2033]/g, '"')
        .replace(/[\u2013\u2014]/g, "-")
        .replace(/\u00A0/g, " ")
        .replace(/\u200B/g, " ");
}

interface Normalized {
    norm: string;
    // origIdx[i] = index in the *original* string for norm[i]
    origIdx: number[];
}

function normalizeWs(input: string): Normalized {
    const s = preNormalize(input);
    const norm: string[] = [];
    const origIdx: number[] = [];
    let prevSpace = false;
    for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (/\s/.test(ch)) {
            if (!prevSpace) {
                norm.push(" ");
                origIdx.push(i);
                prevSpace = true;
            }
        } else {
            norm.push(ch);
            origIdx.push(i);
            prevSpace = false;
        }
    }
    return { norm: norm.join(""), origIdx };
}

/**
 * Locate the unique position in `hayNorm` where `findNorm` appears AND is
 * preceded by `ctxBeforeNorm` AND followed by `ctxAfterNorm`. The context
 * check uses direct string-slice equality rather than concatenation so
 * boundary-whitespace collapsing doesn't matter. Returns the normalized
 * [start, end) range of the `find` portion, or a structured error.
 */
function findUniqueAnchor(
    hayNorm: string,
    findNorm: string,
    ctxBeforeNorm: string,
    ctxAfterNorm: string,
): { start: number; end: number } | { error: "none" | "ambiguous" } {
    const candidates: number[] = [];

    const checkCtx = (pos: number): boolean => {
        if (ctxBeforeNorm) {
            const start = pos - ctxBeforeNorm.length;
            if (start < 0) return false;
            if (hayNorm.slice(start, pos) !== ctxBeforeNorm) return false;
        }
        if (ctxAfterNorm) {
            const end = pos + findNorm.length;
            if (hayNorm.slice(end, end + ctxAfterNorm.length) !== ctxAfterNorm)
                return false;
        }
        return true;
    };

    if (findNorm.length === 0) {
        // Pure insertion — scan every position
        for (let i = 0; i <= hayNorm.length; i++) {
            if (checkCtx(i)) candidates.push(i);
        }
    } else {
        let from = 0;
        while (from <= hayNorm.length - findNorm.length) {
            const idx = hayNorm.indexOf(findNorm, from);
            if (idx < 0) break;
            if (checkCtx(idx)) candidates.push(idx);
            from = idx + 1;
        }
    }

    if (candidates.length === 0) return { error: "none" };
    if (candidates.length > 1) return { error: "ambiguous" };
    return {
        start: candidates[0],
        end: candidates[0] + findNorm.length,
    };
}

/** Map a normalized [start, end) range back to the original string range. */
function mapNormRangeToOriginal(
    paraNorm: Normalized,
    origLen: number,
    normStart: number,
    normEnd: number,
): { start: number; end: number } {
    const origStart =
        normStart < paraNorm.origIdx.length
            ? paraNorm.origIdx[normStart]
            : origLen;
    const origEnd =
        normEnd === normStart
            ? origStart
            : normEnd - 1 < paraNorm.origIdx.length
              ? paraNorm.origIdx[normEnd - 1] + 1
              : origLen;
    return { start: origStart, end: origEnd };
}

// ---------------------------------------------------------------------------
// Main: applyTrackedEdits
// ---------------------------------------------------------------------------

const W_NS_ATTRS: Record<string, string> = {
    "xmlns:w":
        "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
};

function createParser() {
    return new XMLParser({
        ignoreAttributes: false,
        attributeNamePrefix: "@_",
        preserveOrder: true,
        trimValues: false,
        parseAttributeValue: false,
        processEntities: true,
    });
}

function createBuilder() {
    return new XMLBuilder({
        ignoreAttributes: false,
        attributeNamePrefix: "@_",
        preserveOrder: true,
        suppressEmptyNode: false,
        processEntities: true,
    });
}

function findBody(doc: XNode[]): XNode[] | null {
    for (const top of doc) {
        if (elName(top) === "w:document") {
            for (const c of elChildren(top)) {
                if (elName(c) === "w:body") return elChildren(c);
            }
        }
    }
    return null;
}

function nodeTextContent(node: unknown): string {
    if (isTextNode(node)) return String(node[TEXT_KEY] ?? "");
    const name = elName(node);
    if (!name) return "";
    if (name === "w:br" || name === "w:tab") return " ";
    return elChildren(node as XNode).map(nodeTextContent).join("");
}

function normalizedNodeText(node: unknown): string {
    return normalizeWs(nodeTextContent(node)).norm.trim();
}

type MinimalParagraphView = {
    bodyIndex: number;
    text: string;
    numberingLevel: number | null;
    manualMarker: string | null;
    node: XNode;
};

type MinimalDocxView = {
    bodyChildren: XNode[];
    paragraphs: MinimalParagraphView[];
    tables: { bodyIndex: number; tableIndex: number; text: string }[];
};

function paragraphNumberingLevel(p: XNode): number | null {
    const pPr = firstChildByName(elChildren(p), "w:pPr");
    if (!pPr) return null;
    const numPr = firstChildByName(elChildren(pPr), "w:numPr");
    if (!numPr) return null;
    const ilvl = firstChildByName(elChildren(numPr), "w:ilvl");
    const val = ilvl ? elAttrs(ilvl)["@_w:val"] : undefined;
    const parsed = Number(val);
    return Number.isFinite(parsed) ? parsed : 0;
}

function manualNumberingMarker(text: string): string | null {
    const trimmed = text.trim();
    return (
        trimmed.match(/^(\d+(?:\.\d+)+)\b/)?.[1] ??
        trimmed.match(/^(\([a-zA-ZivxlcdmIVXLCDM]+\))/)?.[1] ??
        null
    );
}

function buildMinimalDocxView(bodyChildren: XNode[]): MinimalDocxView {
    const paragraphs: MinimalParagraphView[] = [];
    const tables: MinimalDocxView["tables"] = [];
    let tableIndex = 0;
    for (let bodyIndex = 0; bodyIndex < bodyChildren.length; bodyIndex++) {
        const node = bodyChildren[bodyIndex];
        const name = elName(node);
        if (name === "w:p") {
            const text = normalizedNodeText(node);
            if (text) {
                paragraphs.push({
                    bodyIndex,
                    text,
                    numberingLevel: paragraphNumberingLevel(node),
                    manualMarker: manualNumberingMarker(text),
                    node,
                });
            }
        } else if (name === "w:tbl") {
            tables.push({
                bodyIndex,
                tableIndex: tableIndex++,
                text: normalizedNodeText(node),
            });
        }
    }
    return { bodyChildren, paragraphs, tables };
}

export async function buildDocxStructuralPreview(
    bytes: Buffer,
    opts?: { edits?: EditInput[]; maxParagraphs?: number },
): Promise<DocxStructuralPreview> {
    const zip = await JSZip.loadAsync(bytes);
    const docXmlFile = getZipEntry(zip, "word/document.xml");
    if (!docXmlFile) return { paragraphs: [], tables: [] };
    const parser = createParser();
    const tree = parser.parse(await docXmlFile.async("string")) as XNode[];
    const bodyChildren = findBody(tree);
    if (!bodyChildren) return { paragraphs: [], tables: [] };
    const view = buildMinimalDocxView(bodyChildren);
    const maxParagraphs = opts?.maxParagraphs ?? 80;
    const needles = (opts?.edits ?? [])
        .flatMap((edit) => [edit.find, edit.replace, edit.insert_text])
        .map((value) => String(value ?? "").trim())
        .filter((value) => value.length >= 12)
        .slice(0, 12);
    const selected = new Set<number>();
    for (const needle of needles) {
        for (let i = 0; i < view.paragraphs.length; i++) {
            if (normalizedCount(view.paragraphs[i].text, needle) <= 0) continue;
            for (
                let j = Math.max(0, i - 4);
                j <= Math.min(view.paragraphs.length - 1, i + 8);
                j++
            ) {
                selected.add(j);
            }
        }
    }
    if (selected.size === 0) {
        for (let i = 0; i < Math.min(maxParagraphs, view.paragraphs.length); i++) {
            selected.add(i);
        }
    }
    const paragraphIndexes = [...selected].sort((a, b) => a - b).slice(0, maxParagraphs);
    return {
        paragraphs: paragraphIndexes.map((index) => {
            const paragraph = view.paragraphs[index];
            return {
                id: `p${index}`,
                bodyIndex: paragraph.bodyIndex,
                text: truncate(paragraph.text, 600),
                numberingLevel: paragraph.numberingLevel,
                manualMarker: paragraph.manualMarker,
                hasChildren: clauseChildRange(view, paragraph).childCount > 0,
            };
        }),
        tables: view.tables.slice(0, 12).map((table) => ({
            id: `t${table.tableIndex}`,
            bodyIndex: table.bodyIndex,
            tableIndex: table.tableIndex,
            text: truncate(table.text, 600),
        })),
    };
}

function normalizedCount(haystack: string, needle: string): number {
    const normalizedHaystack = normalizeWs(haystack).norm;
    const normalizedNeedle = normalizeWs(needle).norm;
    if (!normalizedNeedle) return 0;
    return indexAll(normalizedHaystack, normalizedNeedle).length;
}

function locateParagraphByFind(view: MinimalDocxView, find: string):
    | { paragraph: MinimalParagraphView }
    | { error: "none" | "ambiguous" } {
    const hits = view.paragraphs.filter((p) => normalizedCount(p.text, find) > 0);
    if (hits.length === 1) return { paragraph: hits[0] };
    return { error: hits.length === 0 ? "none" : "ambiguous" };
}

function nextParagraphAfter(view: MinimalDocxView, bodyIndex: number): MinimalParagraphView | null {
    return (
        view.paragraphs.find((candidate) => candidate.bodyIndex > bodyIndex) ??
        null
    );
}

function paragraphLooksLikeChildOf(
    candidate: MinimalParagraphView,
    parent: MinimalParagraphView,
): boolean {
    if (
        parent.numberingLevel !== null &&
        candidate.numberingLevel !== null &&
        candidate.numberingLevel > parent.numberingLevel
    ) {
        return true;
    }
    const marker = candidate.manualMarker ?? "";
    return /^\([a-zivxlcdm]+\)$/i.test(marker);
}

function clauseChildRange(view: MinimalDocxView, parent: MinimalParagraphView): {
    start: number;
    endExclusive: number;
    childCount: number;
    childPPr: XNode | null;
} {
    let endExclusive = parent.bodyIndex + 1;
    let childCount = 0;
    let childPPr: XNode | null = null;
    for (const candidate of view.paragraphs.filter(
        (p) => p.bodyIndex > parent.bodyIndex,
    )) {
        if (!paragraphLooksLikeChildOf(candidate, parent)) break;
        endExclusive = candidate.bodyIndex + 1;
        childCount++;
        if (!childPPr) {
            childPPr = firstChildByName(elChildren(candidate.node), "w:pPr");
        }
    }
    return { start: parent.bodyIndex, endExclusive, childCount, childPPr };
}

function replacementHasManualNumbering(text: string): boolean {
    return /(^|\n)\s*(?:\d+(?:\.\d+)+|\([a-zA-ZivxlcdmIVXLCDM]+\))\s+/.test(
        text,
    );
}

function findLooksLikeListMarker(text: string): boolean {
    return /^\s*(?:\d+(?:\.\d+)+|\([a-zA-ZivxlcdmIVXLCDM]+\))\s*$/.test(text);
}

function paragraphLooksLikeListItem(paragraph: MinimalParagraphView): boolean {
    if (paragraph.numberingLevel !== null) return true;
    return /^\([a-zivxlcdm]+\)$/i.test(paragraph.manualMarker ?? "");
}

function listItemSubtreeEnd(
    view: MinimalDocxView,
    target: MinimalParagraphView,
): number {
    const targetLevel = target.numberingLevel;
    if (targetLevel === null) return target.bodyIndex + 1;
    let endExclusive = target.bodyIndex + 1;
    for (const candidate of view.paragraphs.filter(
        (p) => p.bodyIndex > target.bodyIndex,
    )) {
        if (candidate.numberingLevel === null) break;
        if (candidate.numberingLevel <= targetLevel) break;
        endExclusive = candidate.bodyIndex + 1;
    }
    return endExclusive;
}

function hasTopLevelManualNumbering(line: string): boolean {
    return /^\s*\d+\.?\s+\S+/.test(line) || /^\s*\d+(?:\.\d+)+\s+\S+/.test(line);
}

function looksLikeArticleHeadingLine(line: string): boolean {
    const stripped = line
        .replace(/^\s*\d+\.?\s+/, "")
        .replace(/^\s*\d+(?:\.\d+)+\s+/, "")
        .trim();
    if (!stripped) return false;
    if (stripped.length < 12) return false;
    const letters = stripped.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ]/g, "");
    if (letters.length < 8) return false;
    return letters === letters.toUpperCase();
}

function validateClauseBlockReplacement(lines: string[]): string | null {
    for (const line of lines) {
        if (hasTopLevelManualNumbering(line)) {
            return "The replacement text contains top-level manual numbering. For replace_clause_block, send only the clause body and child markers such as (a), (b); do not include article numbers or headings.";
        }
        if (looksLikeArticleHeadingLine(line)) {
            return "The replacement text appears to include an article heading. replace_clause_block only rewrites the clause body, not the parent article heading.";
        }
    }
    return null;
}

function wordSet(value: string): Set<string> {
    return new Set(
        preNormalize(value)
            .toLowerCase()
            .match(/[a-zà-öø-ÿ0-9]{4,}/gi) ?? [],
    );
}

function overlapRatio(a: string, b: string): number {
    const left = wordSet(a);
    const right = wordSet(b);
    if (left.size === 0 || right.size === 0) return 0;
    let overlap = 0;
    for (const word of left) {
        if (right.has(word)) overlap++;
    }
    return overlap / Math.max(left.size, right.size);
}

function validateClauseReplacementScope(
    deletedText: string,
    insertedText: string,
    childCount: number,
): string | null {
    const ratio = overlapRatio(deletedText, insertedText);
    const lengthDelta =
        Math.abs(insertedText.length - deletedText.length) /
        Math.max(1, deletedText.length);
    const growsClause = insertedText.length > deletedText.length * 1.15;
    if (childCount > 0 && growsClause && ratio > 0.25) {
        return "The replacement looks like the existing clause plus a local addition. The planner blocked a whole-clause redline; use insert_list_item_after for a new sibling subparagraph/list item, or targeted replace edits for local wording changes.";
    }
    if (childCount > 0 && ratio > 0.55 && lengthDelta < 0.85) {
        return "The replacement is too similar to the existing clause block. The planner blocked a whole-clause redline because this looks like a local edit; use targeted replace edits inside the affected paragraphs instead.";
    }
    return null;
}

function replacementHasChildMarkers(text: string): boolean {
    return /(^|\n)\s*\([a-zA-ZivxlcdmIVXLCDM]+\)\s+/.test(text);
}

function stripLeadingManualNumbering(text: string): {
    text: string;
    marker: string | null;
} {
    let remaining = text.trim();
    let firstMarker: string | null = null;
    for (let i = 0; i < 3; i++) {
        const match = remaining.match(
            /^(\d+(?:\.\d+)+|\([a-zA-ZivxlcdmIVXLCDM]+\))\s+(.+)$/s,
        );
        if (!match) break;
        firstMarker ??= match[1];
        remaining = match[2].trim();
    }
    return { marker: firstMarker, text: remaining };
}

function buildPlainParagraphWithProps(text: string, pPr: XNode | null): XNode {
    const children: XNode[] = [];
    if (pPr) children.push(cloneNode(pPr));
    children.push(buildRun(null, text, "w:t"));
    return makeEl("w:p", children);
}

function firstRunProps(node: XNode): XNode | null {
    const visit = (current: XNode): XNode | null => {
        if (elName(current) === "w:r") {
            return firstChildByName(elChildren(current), "w:rPr");
        }
        for (const child of elChildren(current)) {
            const found = visit(child);
            if (found) return found;
        }
        return null;
    };
    return visit(node);
}

function paragraphProps(node: XNode): XNode | null {
    return firstChildByName(elChildren(node), "w:pPr");
}

function buildTrackedParagraph(
    text: string,
    pPr: XNode | null,
    rPr: XNode | null,
    kind: "ins" | "del",
    wId: string,
    now: string,
    author: string,
): XNode {
    const children: XNode[] = [];
    if (pPr) children.push(cloneNode(pPr));
    children.push(
        makeEl(`w:${kind}`, [buildRun(rPr, text, kind === "del" ? "w:delText" : "w:t")], {
            "w:id": wId,
            "w:author": author,
            "w:date": now,
        }),
    );
    return makeEl("w:p", children);
}

function signatureLanguage(edit: EditInput): "fr" | "en" {
    return edit.signature_language === "en" ? "en" : "fr";
}

function cleanSignatureParties(edit: EditInput): string[] {
    const language = signatureLanguage(edit);
    const fallback =
        language === "en" ? ["[Party A]", "[Party B]"] : ["[Partie A]", "[Partie B]"];
    const parties = (edit.signature_parties ?? [])
        .map((party) => String(party ?? "").trim())
        .filter(Boolean)
        .slice(0, 6);
    return parties.length > 0 ? parties : fallback;
}

function cleanSignatureFields(edit: EditInput): string[] {
    const language = signatureLanguage(edit);
    const defaults =
        language === "en"
            ? ["Representative name:", "Representative capacity:", "Date:"]
            : ["Nom du représentant :", "Qualité du représentant :", "Date :"];
    const fields = (edit.signature_fields ?? [])
        .map((field) => String(field ?? "").trim())
        .filter(Boolean)
        .map((field) => (field.includes(":") ? field : `${field} :`))
        .slice(0, 12);
    return fields.length > 0 ? fields : defaults;
}

type SignatureRenderStyle = {
    pPr: XNode | null;
    rPr: XNode | null;
};

function withBold(rPr: XNode | null): XNode {
    const base = rPr ? cloneNode(rPr) : makeEl("w:rPr", []);
    const children = elChildren(base);
    if (!children.some((child) => elName(child) === "w:b")) {
        children.push(makeEl("w:b", []));
    }
    if (!children.some((child) => elName(child) === "w:bCs")) {
        children.push(makeEl("w:bCs", []));
    }
    setChildren(base, children);
    return base;
}

function buildStyledPlainParagraph(text: string, style?: SignatureRenderStyle): XNode {
    const children: XNode[] = [];
    if (style?.pPr) children.push(cloneNode(style.pPr));
    children.push(buildRun(style?.rPr ?? null, text, "w:t"));
    return makeEl("w:p", children);
}

function buildSignatureCellParagraph(
    text: string,
    style?: SignatureRenderStyle,
    opts?: { bold?: boolean },
): XNode {
    const children: XNode[] = [];
    if (style?.pPr) children.push(cloneNode(style.pPr));
    const rPr = opts?.bold ? withBold(style?.rPr ?? null) : style?.rPr ?? null;
    children.push(buildRun(rPr, text, "w:t"));
    return makeEl("w:p", children);
}

function buildSignatureCell(
    lines: string[],
    width: number,
    style?: SignatureRenderStyle,
    opts?: { header?: boolean },
): XNode {
    const tcPr = makeEl("w:tcPr", [
        makeEl("w:tcW", [], { "w:w": String(width), "w:type": "dxa" }),
    ]);
    const paragraphs = lines.map((line) =>
        buildSignatureCellParagraph(line, style, { bold: opts?.header }),
    );
    return makeEl("w:tc", [tcPr, ...paragraphs]);
}

function buildSignatureTable(parties: string[], fields: string[], style?: SignatureRenderStyle): XNode {
    const width = Math.max(1600, Math.floor(9000 / Math.max(1, parties.length)));
    const borderAttrs = { "w:val": "single", "w:sz": "4", "w:space": "0", "w:color": "BFBFBF" };
    const tblPr = makeEl("w:tblPr", [
        makeEl("w:tblBorders", [
            makeEl("w:top", [], borderAttrs),
            makeEl("w:left", [], borderAttrs),
            makeEl("w:bottom", [], borderAttrs),
            makeEl("w:right", [], borderAttrs),
            makeEl("w:insideH", [], borderAttrs),
            makeEl("w:insideV", [], borderAttrs),
        ]),
    ]);
    const tblGrid = makeEl(
        "w:tblGrid",
        parties.map(() => makeEl("w:gridCol", [], { "w:w": String(width) })),
    );
    const headerRow = makeEl(
        "w:tr",
        parties.map((party) => buildSignatureCell([party], width, style, { header: true })),
    );
    const bodyRow = makeEl(
        "w:tr",
        parties.map(() => buildSignatureCell(fields, width, style)),
    );
    return makeEl("w:tbl", [tblPr, tblGrid, headerRow, bodyRow]);
}

function inferSignatureRenderStyle(nodes: XNode[]): SignatureRenderStyle {
    for (const node of nodes) {
        if (elName(node) !== "w:p" && elName(node) !== "w:tbl") continue;
        const directParagraph =
            elName(node) === "w:p" ? node : findFirstDescendant(node, "w:p");
        const pPr = directParagraph ? paragraphPropsForStructuralInsert(paragraphProps(directParagraph)) : null;
        const rPr = withoutBold(firstRunProps(node));
        if (pPr || rPr) return { pPr, rPr };
    }
    return { pPr: null, rPr: null };
}

function findFirstDescendant(node: XNode, targetName: string): XNode | null {
    if (elName(node) === targetName) return node;
    for (const child of elChildren(node)) {
        const found = findFirstDescendant(child, targetName);
        if (found) return found;
    }
    return null;
}

function buildSignatureReplacementNodes(
    parties: string[],
    fields: string[],
    language: "fr" | "en",
    style?: SignatureRenderStyle,
): XNode[] {
    const copies =
        language === "en"
            ? `Made in ${parties.length} original copies.`
            : `Fait en ${parties.length} exemplaires originaux.`;
    return [
        buildSignatureTable(parties, fields, style),
        buildStyledPlainParagraph(copies, style),
    ];
}

function isEmptyTopLevelNode(node: XNode): boolean {
    const name = elName(node);
    if (name === "w:sectPr") return true;
    return normalizedNodeText(node).length === 0;
}

function signatureTextScore(text: string): number {
    const lower = preNormalize(text).toLowerCase();
    let score = 0;
    if (/\b(pour|for)\s+\[?(partie|party)\s*[a-f]?\]?/.test(lower)) score += 3;
    if (/\b(signature|signatures?)\b/.test(lower)) score += 3;
    if (/\b(by|name|title|date)\s*:/.test(lower)) score += 1;
    if (/\b(nom du représentant|qualité du représentant|representative name|representative capacity)\s*:/.test(lower)) score += 3;
    if (/\b(partie|party)\s*:/.test(lower)) score += 1;
    if (/fait en (deux|\d+) exemplaires originaux/.test(lower)) score += 3;
    if (/made in \d+ original copies/.test(lower)) score += 3;
    if (/acknowledged and agreed/.test(lower)) score += 2;
    return score;
}

function topLevelSignatureScore(node: XNode): number {
    const name = elName(node);
    const text = normalizedNodeText(node);
    if (!text) return 0;
    const score = signatureTextScore(text);
    if (name === "w:tbl" && score >= 2) return score + 4;
    if (name === "w:p") return score;
    return score >= 4 ? score : 0;
}

function locateSignatureBlock(bodyChildren: XNode[]):
    | {
          start: number;
          endExclusive: number;
          blockType: "paragraphs" | "table" | "mixed";
          removedElements: number;
      }
    | { error: string } {
    let contentEnd = bodyChildren.length;
    while (contentEnd > 0 && elName(bodyChildren[contentEnd - 1]) === "w:sectPr") {
        contentEnd--;
    }
    while (contentEnd > 0 && isEmptyTopLevelNode(bodyChildren[contentEnd - 1])) {
        contentEnd--;
    }

    const windowStart = Math.max(0, contentEnd - 60);
    let lastCandidate = -1;
    for (let i = contentEnd - 1; i >= windowStart; i--) {
        if (topLevelSignatureScore(bodyChildren[i]) > 0) {
            lastCandidate = i;
            break;
        }
    }
    if (lastCandidate < 0) {
        return { error: "Could not locate a signature block near the end of the document." };
    }

    let start = lastCandidate;
    let groupScore = 0;
    let strongHits = 0;
    let sawTable = false;
    for (let i = lastCandidate; i >= windowStart; i--) {
        const node = bodyChildren[i];
        const score = topLevelSignatureScore(node);
        const empty = isEmptyTopLevelNode(node);
        if (score > 0) {
            start = i;
            groupScore += score;
            if (score >= 3) strongHits++;
            if (elName(node) === "w:tbl") sawTable = true;
            continue;
        }
        if (empty) {
            start = i;
            continue;
        }
        break;
    }

    while (start < contentEnd && isEmptyTopLevelNode(bodyChildren[start])) {
        start++;
    }

    if (!sawTable && strongHits < 2 && groupScore < 5) {
        return {
            error:
                "Signature hints were too weak or ambiguous. Re-read the document and ask for a targeted edit with clearer signature context.",
        };
    }

    let endExclusive = contentEnd;
    const removed = bodyChildren.slice(start, endExclusive);
    const hasTable = removed.some((node) => elName(node) === "w:tbl");
    const hasParagraph = removed.some((node) => elName(node) === "w:p");
    const blockType = hasTable && hasParagraph ? "mixed" : hasTable ? "table" : "paragraphs";
    return {
        start,
        endExclusive,
        blockType,
        removedElements: Math.max(0, endExclusive - start),
    };
}

async function applySignatureBlockReplacement(
    bytes: Buffer,
    edit: EditInput,
    editIndex: number,
): Promise<ApplyTrackedEditsResult> {
    const language = signatureLanguage(edit);
    const parties = cleanSignatureParties(edit);
    const fields = cleanSignatureFields(edit);
    const zip = await JSZip.loadAsync(bytes);
    const docXmlFile = getZipEntry(zip, "word/document.xml");
    if (!docXmlFile) throw new Error("document.xml missing from docx");
    const docXmlRaw = await docXmlFile.async("string");
    const parser = createParser();
    const tree = parser.parse(docXmlRaw) as XNode[];
    const bodyChildren = findBody(tree);
    if (!bodyChildren) throw new Error("w:body missing from document.xml");

    const located = locateSignatureBlock(bodyChildren);
    if ("error" in located) {
        console.warn("[edit_document] replace_signature_block not applied", {
            reason: located.error,
        });
        return {
            bytes,
            changes: [],
            errors: [{ index: editIndex, reason: located.error }],
        };
    }

    const existingSignatureNodes = bodyChildren.slice(located.start, located.endExclusive);
    const renderStyle = inferSignatureRenderStyle(existingSignatureNodes);
    const replacement = buildSignatureReplacementNodes(parties, fields, language, renderStyle);
    bodyChildren.splice(located.start, located.endExclusive - located.start, ...replacement);
    const builder = createBuilder();
    const rebuiltXml = builder.build(tree);
    setZipEntry(zip, "word/document.xml", ensureXmlDeclaration(rebuiltXml));
    const rawOutBuf = await zip.generateAsync({
        type: "nodebuffer",
        compression: "DEFLATE",
    });
    let outBuf = rawOutBuf;
    try {
        outBuf = await normalizeDocxWithSafeDocx(rawOutBuf);
    } catch (error) {
        console.warn("[edit_document] replace_signature_block normalization skipped", {
            error: error instanceof Error ? error.message : String(error),
        });
    }

    const redline = await compareStructuralRevision(bytes, outBuf);

    console.info("[edit_document] replace_signature_block applied", {
        blockType: located.blockType,
        removedElements: located.removedElements,
        parties: parties.length,
        fields: fields.length,
        language,
        redlineStats: redline.redlineStats,
    });

    return {
        bytes: redline.bytes,
        changes: [],
        errors: [],
        editStrategy: "structural_block_edit",
        plannerDecision: redline.decision,
        redlineStats: redline.redlineStats,
        structuralChange: {
            type: "structural_edit",
            label: language === "en" ? "Signature block replaced" : "Bloc signature remplacé",
            reason: edit.reason,
            details: {
                operation: "replace_signature_block",
                language,
                parties,
                fields,
                blockType: located.blockType,
                removedElements: located.removedElements,
            },
        },
    };
}

function replacementLines(text: string): string[] {
    return text
        .replace(/\r\n/g, "\n")
        .split(/\n+/)
        .map((line) => line.trim())
        .filter(Boolean);
}

async function applyClauseBlockReplacement(
    bytes: Buffer,
    edit: EditInput,
    editIndex: number,
): Promise<ApplyTrackedEditsResult> {
    const find = edit.find ?? "";
    const replacement = edit.replace ?? edit.insert_text ?? "";
    if (!find || !replacement.trim()) {
        return {
            bytes,
            changes: [],
            errors: [
                {
                    index: editIndex,
                    reason:
                        "replace_clause_block requires a non-empty find anchor and replacement text.",
                },
            ],
            editStrategy: "unsupported_or_ambiguous",
            plannerDecision: "replace_clause_block_missing_find_or_replacement",
            blockedReason:
                "replace_clause_block requires a non-empty find anchor and replacement text.",
        };
    }

    const zip = await JSZip.loadAsync(bytes);
    const docXmlFile = getZipEntry(zip, "word/document.xml");
    if (!docXmlFile) throw new Error("document.xml missing from docx");
    const docXmlRaw = await docXmlFile.async("string");
    const parser = createParser();
    const tree = parser.parse(docXmlRaw) as XNode[];
    const bodyChildren = findBody(tree);
    if (!bodyChildren) throw new Error("w:body missing from document.xml");
    const view = buildMinimalDocxView(bodyChildren);
    const located = locateParagraphByFind(view, find);
    if ("error" in located) {
        const reason =
            located.error === "ambiguous"
                ? `Ambiguous clause anchor "${truncate(find, 80)}". The planner will not replace a clause block unless the anchor is unique.`
                : `Could not locate clause anchor "${truncate(find, 80)}".`;
        return {
            bytes,
            changes: [],
            errors: [{ index: editIndex, reason }],
            editStrategy: "unsupported_or_ambiguous",
            plannerDecision: "replace_clause_block_anchor_not_unique",
            blockedReason: reason,
        };
    }

    const parent = located.paragraph;
    const range = clauseChildRange(view, parent);
    const lines = replacementLines(replacement);
    const validationError = validateClauseBlockReplacement(lines);
    if (validationError) {
        return {
            bytes,
            changes: [],
            errors: [{ index: editIndex, reason: validationError }],
            editStrategy: "unsupported_or_ambiguous",
            plannerDecision: "replace_clause_block_invalid_replacement_shape",
            blockedReason: validationError,
        };
    }
    const parentPPr = paragraphProps(parent.node);
    const parentRPr = firstRunProps(parent.node);
    const childPPr = range.childPPr;
    const childRPr =
        view.paragraphs
            .filter((p) => p.bodyIndex > parent.bodyIndex)
            .find((p) => paragraphLooksLikeChildOf(p, parent))
            ?.node
            ? firstRunProps(
                  view.paragraphs
                      .filter((p) => p.bodyIndex > parent.bodyIndex)
                      .find((p) => paragraphLooksLikeChildOf(p, parent))!.node,
              )
            : null;
    let nextWId = maxTrackedId(tree) + 1;
    const now = new Date().toISOString();
    const author = "Michelle";
    const delIds: string[] = [];
    const insIds: string[] = [];
    const deletedTexts = bodyChildren
        .slice(range.start, range.endExclusive)
        .map((node) => normalizedNodeText(node))
        .filter(Boolean);
    const insertedCleanText = lines
        .map((line) => stripLeadingManualNumbering(line).text)
        .join("\n");
    const scopeError = validateClauseReplacementScope(
        deletedTexts.join("\n"),
        insertedCleanText,
        range.childCount,
    );
    if (scopeError) {
        return {
            bytes,
            changes: [],
            errors: [{ index: editIndex, reason: scopeError }],
            editStrategy: "unsupported_or_ambiguous",
            plannerDecision: "replace_clause_block_too_broad_for_local_edit",
            blockedReason: scopeError,
        };
    }
    const deletedParagraphs = bodyChildren
        .slice(range.start, range.endExclusive)
        .map((node) => {
            const id = String(nextWId++);
            delIds.push(id);
            return buildTrackedParagraph(
                normalizedNodeText(node),
                paragraphProps(node) ?? parentPPr,
                firstRunProps(node) ?? parentRPr,
                "del",
                id,
                now,
                author,
            );
        });
    const insertedParagraphs = lines.map((line, index) => {
        const stripped = stripLeadingManualNumbering(line);
        const useChildProps =
            index > 0 &&
            (stripped.marker?.startsWith("(") || replacementHasChildMarkers(line));
        const id = String(nextWId++);
        insIds.push(id);
        return buildTrackedParagraph(
            stripped.text,
            useChildProps ? childPPr : parentPPr,
            useChildProps ? childRPr ?? parentRPr : parentRPr,
            "ins",
            id,
            now,
            author,
        );
    });

    if (insertedParagraphs.length === 0) {
        return {
            bytes,
            changes: [],
            errors: [{ index: editIndex, reason: "Replacement text is empty." }],
            editStrategy: "unsupported_or_ambiguous",
            plannerDecision: "replace_clause_block_empty_replacement",
            blockedReason: "Replacement text is empty.",
        };
    }

    bodyChildren.splice(
        range.start,
        range.endExclusive - range.start,
        ...deletedParagraphs,
        ...insertedParagraphs,
    );
    const builder = createBuilder();
    setZipEntry(zip, "word/document.xml", ensureXmlDeclaration(builder.build(tree)));
    const outBuf = await zip.generateAsync({
        type: "nodebuffer",
        compression: "DEFLATE",
    });
    console.info("[edit_document] replace_clause_block applied", {
        replacedElements: range.endExclusive - range.start,
        childCount: range.childCount,
        delIds: delIds.length,
        insIds: insIds.length,
    });
    return {
        bytes: outBuf,
        changes: [
            {
                id: `michelle-structural-${editIndex}-${Date.now()}`,
                delId: delIds.join(","),
                insId: insIds.join(","),
                deletedText: deletedTexts.join("\n"),
                insertedText: insertedCleanText,
                contextBefore: edit.context_before ?? "",
                contextAfter: edit.context_after ?? "",
                reason: edit.reason,
            },
        ],
        errors: [],
        editStrategy: "structural_block_edit",
        plannerDecision: "replace_clause_block_local_tracked_redline",
        structuralChange: {
            type: "structural_edit",
            label: "Clause block replaced",
            reason: edit.reason,
            details: {
                operation: "replace_clause_block",
                language: "fr",
                parties: [],
                fields: [],
                blockType: "paragraphs",
                removedElements: range.endExclusive - range.start,
            },
        },
    };
}

async function applyListItemInsertionAfter(
    bytes: Buffer,
    edit: EditInput,
    editIndex: number,
): Promise<ApplyTrackedEditsResult> {
    const find = edit.find ?? "";
    const insertText = edit.insert_text ?? edit.replace ?? "";
    if (!find.trim() || !insertText.trim()) {
        const reason =
            "insert_list_item_after requires a non-empty find anchor and insert_text.";
        return {
            bytes,
            changes: [],
            errors: [{ index: editIndex, reason }],
            editStrategy: "unsupported_or_ambiguous",
            plannerDecision: "insert_list_item_after_missing_anchor_or_text",
            blockedReason: reason,
        };
    }

    if (findLooksLikeListMarker(find)) {
        const reason =
            "The list marker alone is not a safe anchor because Word numbering labels are often not stored as text. Use distinctive text inside the existing list item as find.";
        return {
            bytes,
            changes: [],
            errors: [{ index: editIndex, reason }],
            editStrategy: "unsupported_or_ambiguous",
            plannerDecision: "insert_list_item_after_marker_only_anchor",
            blockedReason: reason,
        };
    }

    const lines = replacementLines(insertText).map((line) => {
        const stripped = stripLeadingManualNumbering(line);
        return stripped.text;
    });
    if (lines.length === 0) {
        const reason = "insert_list_item_after received an empty insertion.";
        return {
            bytes,
            changes: [],
            errors: [{ index: editIndex, reason }],
            editStrategy: "unsupported_or_ambiguous",
            plannerDecision: "insert_list_item_after_empty_insert",
            blockedReason: reason,
        };
    }
    if (lines.length > 1) {
        const reason =
            "insert_list_item_after V1 inserts one sibling item at a time. Send a single item body without manual numbering.";
        return {
            bytes,
            changes: [],
            errors: [{ index: editIndex, reason }],
            editStrategy: "unsupported_or_ambiguous",
            plannerDecision: "insert_list_item_after_multiple_items",
            blockedReason: reason,
        };
    }
    if (replacementHasManualNumbering(insertText)) {
        const reason =
            "The inserted list item must not include manual numbering such as '(b)' or '1.2'. Michelle copies the target item's Word numbering instead.";
        return {
            bytes,
            changes: [],
            errors: [{ index: editIndex, reason }],
            editStrategy: "unsupported_or_ambiguous",
            plannerDecision: "insert_list_item_after_manual_numbering",
            blockedReason: reason,
        };
    }

    const zip = await JSZip.loadAsync(bytes);
    const docXmlFile = getZipEntry(zip, "word/document.xml");
    if (!docXmlFile) throw new Error("document.xml missing from docx");
    const parser = createParser();
    const tree = parser.parse(await docXmlFile.async("string")) as XNode[];
    const bodyChildren = findBody(tree);
    if (!bodyChildren) throw new Error("w:body missing from document.xml");
    const view = buildMinimalDocxView(bodyChildren);
    const located = locateParagraphByFind(view, find);
    if ("error" in located) {
        const reason =
            located.error === "ambiguous"
                ? `Ambiguous list item anchor "${truncate(find, 80)}". Use more distinctive text from the exact item.`
                : `Could not locate list item anchor "${truncate(find, 80)}".`;
        return {
            bytes,
            changes: [],
            errors: [{ index: editIndex, reason }],
            editStrategy: "unsupported_or_ambiguous",
            plannerDecision: "insert_list_item_after_anchor_not_unique",
            blockedReason: reason,
        };
    }
    const target = located.paragraph;
    if (!paragraphLooksLikeListItem(target)) {
        const reason =
            "The anchor paragraph is not a detected Word list/subparagraph item. Use insert_after for plain paragraphs or replace_clause_block for full clauses.";
        return {
            bytes,
            changes: [],
            errors: [{ index: editIndex, reason }],
            editStrategy: "unsupported_or_ambiguous",
            plannerDecision: "insert_list_item_after_anchor_not_list_item",
            blockedReason: reason,
        };
    }
    const childRange = clauseChildRange(view, target);
    if (childRange.childCount > 0) {
        const reason =
            "The anchor points to a parent clause that already has child subparagraphs. To add a sibling item such as (b), use distinctive text inside the existing child item (a) as the find anchor, not the parent clause text.";
        return {
            bytes,
            changes: [],
            errors: [{ index: editIndex, reason }],
            editStrategy: "unsupported_or_ambiguous",
            plannerDecision: "insert_list_item_after_parent_clause_anchor",
            blockedReason: reason,
        };
    }

    const insertionBodyIndex = listItemSubtreeEnd(view, target);
    const now = new Date().toISOString();
    const author = "Michelle";
    const id = String(maxTrackedId(tree) + 1);
    const insertedText = lines[0];
    const insertedParagraph = buildTrackedParagraph(
        insertedText,
        paragraphProps(target.node),
        firstRunProps(target.node),
        "ins",
        id,
        now,
        author,
    );
    bodyChildren.splice(insertionBodyIndex, 0, insertedParagraph);
    const builder = createBuilder();
    setZipEntry(zip, "word/document.xml", ensureXmlDeclaration(builder.build(tree)));
    const outBuf = await zip.generateAsync({
        type: "nodebuffer",
        compression: "DEFLATE",
    });

    console.info("[edit_document] insert_list_item_after applied", {
        anchor: truncate(target.text, 80),
        numberingLevel: target.numberingLevel,
        insertedAtBodyIndex: insertionBodyIndex,
    });

    return {
        bytes: outBuf,
        changes: [
            {
                id: `michelle-list-insert-${editIndex}-${Date.now()}`,
                insId: id,
                deletedText: "",
                insertedText,
                contextBefore: target.text,
                contextAfter: edit.context_after ?? "",
                reason: edit.reason,
            },
        ],
        errors: [],
        editStrategy: "tracked_insert_after",
        plannerDecision: "insert_list_item_after_local_tracked",
    };
}

async function inspectDocxEditPlan(
    bytes: Buffer,
    edits: EditInput[],
): Promise<
    | { ok: true; strategy: EditStrategy; decision: string }
    | { ok: false; reason: string; decision: string }
> {
    const zip = await JSZip.loadAsync(bytes);
    const docXmlFile = getZipEntry(zip, "word/document.xml");
    if (!docXmlFile) {
        return {
            ok: false,
            reason: "document.xml missing from docx",
            decision: "unsupported_or_ambiguous_missing_document_xml",
        };
    }
    const parser = createParser();
    const tree = parser.parse(await docXmlFile.async("string")) as XNode[];
    const bodyChildren = findBody(tree);
    if (!bodyChildren) {
        return {
            ok: false,
            reason: "w:body missing from document.xml",
            decision: "unsupported_or_ambiguous_missing_body",
        };
    }
    const view = buildMinimalDocxView(bodyChildren);
    const fullText = view.paragraphs.map((p) => p.text).join("\n");

    for (let index = 0; index < edits.length; index++) {
        const edit = edits[index];
        const operation = edit.operation ?? "replace";
        if (
            operation === "replace_signature_block" ||
            operation === "replace_clause_block"
        ) {
            return {
                ok: true,
                strategy: "structural_block_edit",
                decision: `${operation}_explicit`,
            };
        }
        if (operation === "update_table_cells") {
            return {
                ok: false,
                reason:
                    "Table cell edits are recognized as structural edits, but update_table_cells is not implemented safely in V1. Use a clearer block operation or ask for a clean replacement.",
                decision: "unsupported_or_ambiguous_table_cells_v1",
            };
        }
        if (operation === "insert_after") {
            continue;
        }
        if (operation === "insert_list_item_after") {
            return {
                ok: true,
                strategy: "tracked_insert_after",
                decision: "insert_list_item_after_explicit",
            };
        }
        const find = edit.find ?? "";
        const replace = edit.replace ?? "";
        if (!find) continue;
        const matches = normalizedCount(fullText, find);
        if (matches > 1 && !(edit.context_before || edit.context_after)) {
            return {
                ok: false,
                reason: `Ambiguous edit target "${truncate(find, 80)}" (${matches} matches). The planner blocked this instead of guessing a location.`,
                decision: "unsupported_or_ambiguous_multiple_matches",
            };
        }
        const located = locateParagraphByFind(view, find);
        if ("paragraph" in located) {
            const childRange = clauseChildRange(view, located.paragraph);
            if (
                childRange.childCount > 0 &&
                (replacementHasChildMarkers(replace) ||
                    replacementHasManualNumbering(replace))
            ) {
                return {
                    ok: false,
                    reason:
                        "This edit targets a numbered clause that has child paragraphs. Michelle must replace the whole clause block instead of partially replacing the first paragraph.",
                    decision: "unsupported_or_ambiguous_partial_clause_with_children",
                };
            }
        }
        if (replacementHasManualNumbering(replace)) {
            return {
                ok: false,
                reason:
                    "The replacement contains manual numbering. The planner blocked it to avoid duplicated Word numbering such as '1.1 1.1' or '(a) (b)'.",
                decision: "unsupported_or_ambiguous_manual_numbering",
            };
        }
    }

    return {
        ok: true,
        strategy: edits.every((edit) => edit.operation === "insert_after")
            ? "tracked_insert_after"
            : "tracked_text_edit",
        decision: "tracked_edit_safe",
    };
}

function replaceBody(doc: XNode[], bodyChildren: XNode[]): void {
    for (const top of doc) {
        if (elName(top) !== "w:document") continue;
        const docKids = elChildren(top);
        for (const c of docKids) {
            if (elName(c) === "w:body") setChildren(c, bodyChildren);
        }
    }
}

/**
 * Walk a tree and collect all max w:id values in w:ins/w:del so new changes
 * can start their numbering safely above it.
 */
function maxTrackedId(doc: XNode[]): number {
    let max = 0;
    const visit = (n: unknown) => {
        const name = elName(n);
        if (!name) return;
        if (name === "w:ins" || name === "w:del") {
            const a = elAttrs(n);
            const raw = a["@_w:id"];
            if (raw != null) {
                const v = parseInt(String(raw), 10);
                if (Number.isFinite(v) && v > max) max = v;
            }
        }
        for (const c of elChildren(n as XNode)) visit(c);
    };
    for (const top of doc) visit(top);
    return max;
}

/**
 * Extract the body text of a .docx using the same flattening rules as the
 * tracked-changes matcher. Paragraphs are joined by a single newline. The
 * output is what the LLM should base its `find` / `context_before` /
 * `context_after` strings on, since it exactly mirrors the string the
 * anchor matcher operates against.
 */
export async function extractDocxBodyText(bytes: Buffer): Promise<string> {
    const zip = await JSZip.loadAsync(bytes);
    const docXmlFile = getZipEntry(zip, "word/document.xml");
    if (!docXmlFile) return "";
    const docXmlRaw = await docXmlFile.async("string");
    const parser = createParser();
    const tree = parser.parse(docXmlRaw) as XNode[];
    const bodyChildren = findBody(tree);
    if (!bodyChildren) return "";

    const lines: string[] = [];
    const collect = (nodes: XNode[]) => {
        for (const n of nodes) {
            const name = elName(n);
            if (!name) continue;
            if (name === "w:p") {
                const flat = flattenParagraph(elChildren(n));
                lines.push(flat.paraText);
            } else if (
                name === "w:tbl" ||
                name === "w:tr" ||
                name === "w:tc" ||
                name === "w:sdt" ||
                name === "w:sdtContent"
            ) {
                collect(elChildren(n));
            }
        }
    };
    collect(bodyChildren);
    return lines.join("\n");
}

/**
 * Walk document.xml in render order and collect the w:id for every
 * w:ins / w:del wrapper. The order here matches what docx-preview emits
 * as <ins>/<del> in the DOM, so the frontend can tag each rendered
 * element by index to recover the w:id attribute that docx-preview drops.
 */
export async function extractTrackedChangeIds(
    bytes: Buffer,
): Promise<{ kind: "ins" | "del"; w_id: string }[]> {
    const zip = await JSZip.loadAsync(bytes);
    const docXmlFile = getZipEntry(zip, "word/document.xml");
    if (!docXmlFile) return [];
    const docXmlRaw = await docXmlFile.async("string");
    const parser = createParser();
    const tree = parser.parse(docXmlRaw) as XNode[];
    const out: { kind: "ins" | "del"; w_id: string }[] = [];
    const visit = (n: unknown) => {
        const name = elName(n);
        if (!name) return;
        if (name === "w:ins" || name === "w:del") {
            const a = elAttrs(n);
            const raw = a["@_w:id"];
            if (raw != null) {
                out.push({
                    kind: name === "w:ins" ? "ins" : "del",
                    w_id: String(raw),
                });
            }
        }
        for (const c of elChildren(n as XNode)) visit(c);
    };
    for (const top of tree) visit(top);
    return out;
}

function shouldTrySafeDocxTrackedEdits(edits: EditInput[]): boolean {
    if (edits.length === 0) return false;
    return edits.every((edit) => {
        const operation = edit.operation ?? "replace";
        return operation === "insert_after" || operation === "replace";
    });
}

async function loadSafeDocxCore(): Promise<SafeDocxCore> {
    const dynamicImport = new Function(
        "specifier",
        "return import(specifier)",
    ) as (specifier: string) => Promise<SafeDocxCore>;
    return dynamicImport("@usejunior/docx-core");
}

async function compareStructuralRevision(
    originalBytes: Buffer,
    revisedBytes: Buffer,
): Promise<{
    bytes: Buffer;
    redlineStats?: { insertions: number; deletions: number; modifications: number };
    decision: string;
}> {
    if (process.env.DOCX_STRUCTURAL_REDLINE !== "compare") {
        return {
            bytes: revisedBytes,
            decision: "structural_block_edit_clean_only_compare_disabled",
        };
    }
    try {
        const core = await loadSafeDocxCore();
        if (!core.compareDocuments) {
            return {
                bytes: revisedBytes,
                decision:
                    "structural_block_edit_clean_only_compareDocuments_unavailable",
            };
        }
        const compared = await core.compareDocuments(originalBytes, revisedBytes, {
            author: "Michelle",
            engine: "auto",
        });
        return {
            bytes: compared.document,
            redlineStats: compared.stats,
            decision: `structural_block_edit_redline_compareDocuments_${compared.engine}`,
        };
    } catch (error) {
        console.warn("[edit_document] structural compareDocuments failed", {
            error: error instanceof Error ? error.message : String(error),
        });
        return {
            bytes: revisedBytes,
            decision: "structural_block_edit_clean_only_compareDocuments_failed",
        };
    }
}

function insertedParagraphCount(text: string): number {
    return text
        .replace(/\r\n/g, "\n")
        .split(/\n{2,}/)
        .map((line) => line.trim())
        .filter(Boolean).length;
}

function trackedIdRange(start: number, count: number): string[] {
    return Array.from({ length: Math.max(0, count) }, (_, index) =>
        String(start + index),
    );
}

function findSafeDocxAnchor(
    nodes: Array<{ clean_text?: string; text?: string }>,
    edit: EditInput,
): { nodeIndex: number } | { error: "none" | "ambiguous" } {
    const findNorm = normalizeWs(edit.find ?? "").norm;
    const ctxBeforeNorm = normalizeWs(edit.context_before ?? "").norm;
    const ctxAfterNorm = normalizeWs(edit.context_after ?? "").norm;
    const nodeNorms = nodes.map((node) =>
        normalizeWs(String(node.clean_text ?? node.text ?? "")),
    );

    type Hit = { nodeIndex: number };
    const tryStrategy = (
        cb: string,
        ca: string,
    ): { kind: "ok"; hits: Hit[] } | { kind: "ambiguous" } => {
        const hits: Hit[] = [];
        let ambiguous = false;
        for (let i = 0; i < nodeNorms.length; i++) {
            const result = findUniqueAnchor(
                nodeNorms[i].norm,
                findNorm,
                cb,
                ca,
            );
            if ("error" in result) {
                if (result.error === "ambiguous") ambiguous = true;
                continue;
            }
            hits.push({ nodeIndex: i });
        }
        if (ambiguous || hits.length > 1) return { kind: "ambiguous" };
        return { kind: "ok", hits };
    };

    const attempts = [
        { cb: ctxBeforeNorm, ca: ctxAfterNorm },
        { cb: ctxBeforeNorm, ca: "" },
        { cb: "", ca: ctxAfterNorm },
        { cb: "", ca: "" },
    ];
    let sawAmbiguous = false;
    for (const attempt of attempts) {
        const result = tryStrategy(attempt.cb, attempt.ca);
        if (result.kind === "ambiguous") {
            sawAmbiguous = true;
            continue;
        }
        if (result.hits.length === 1) return result.hits[0];
    }
    return { error: sawAmbiguous ? "ambiguous" : "none" };
}

function safeDocxNodeLooksLikeBody(node: any): boolean {
    const cleanText = String(node.clean_text ?? node.text ?? "").trim();
    if (!cleanText) return false;
    if (node.heading) return false;
    if (node.numbering?.is_auto_numbered) return false;
    if (typeof node.numbering?.ilvl === "number") return false;
    if ((node.list_metadata?.list_level ?? -1) >= 0) return false;
    const styleName = String(node.paragraph_style_name ?? "").toLowerCase();
    const styleId = String(node.paragraph_style_id ?? "").toLowerCase();
    if (styleName.includes("heading") || styleName.includes("title")) return false;
    if (styleId.includes("heading") || styleId.includes("title")) return false;
    return true;
}

function chooseSafeDocxBodyStyleSource(
    nodes: any[],
    anchorIndex: number,
): string | undefined {
    for (let distance = 1; distance < nodes.length; distance++) {
        const before = anchorIndex - distance;
        if (before >= 0 && safeDocxNodeLooksLikeBody(nodes[before])) {
            return String(nodes[before].id);
        }
        const after = anchorIndex + distance;
        if (after < nodes.length && safeDocxNodeLooksLikeBody(nodes[after])) {
            return String(nodes[after].id);
        }
    }
    return undefined;
}

async function applySafeDocxInsertAfterOnly(
    bytes: Buffer,
    edits: EditInput[],
    opts?: { author?: string },
): Promise<ApplyTrackedEditsResult> {
    const core = await loadSafeDocxCore();
    const author = opts?.author ?? "Michelle";
    const doc = await core.DocxDocument.load(bytes);
    doc.normalize();
    doc.insertParagraphBookmarks("michelle_safe_docx");

    const view = doc.buildDocumentView({
        includeSemanticTags: false,
        showFormatting: false,
    });
    const nodes: any[] = view.nodes ?? [];
    const errors: EditError[] = [];
    const changes: AppliedChange[] = [];
    let nextRevisionId = await maxTrackedIdFromDocx(bytes) + 1;

    for (let editIdx = edits.length - 1; editIdx >= 0; editIdx--) {
        const edit = edits[editIdx];
        const insertText = edit.insert_text ?? edit.replace ?? "";
        if (!edit.find || !insertText) {
            errors.push({
                index: editIdx,
                reason: "insert_after requires a non-empty find anchor and insert_text.",
            });
            continue;
        }

        const paragraphCount = insertedParagraphCount(insertText);
        if (paragraphCount === 0) continue;

        const anchor = findSafeDocxAnchor(nodes, edit);
        if ("error" in anchor) {
            errors.push({
                index: editIdx,
                reason:
                    anchor.error === "ambiguous"
                        ? `Ambiguous match for find="${truncate(edit.find, 80)}". Add longer context_before / context_after so the anchor is unique.`
                        : `Could not locate find="${truncate(edit.find, 80)}" in the document.`,
            });
            continue;
        }

        const anchorNode = nodes[anchor.nodeIndex];
        const styleSourceId = chooseSafeDocxBodyStyleSource(
            nodes,
            anchor.nodeIndex,
        );
        const insertionIds = trackedIdRange(nextRevisionId, paragraphCount * 2);
        const revisionCtx = core.createRevisionContext({
            author,
            date: new Date(),
            idState: core.createRevisionIdState(nextRevisionId),
        });

        doc.insertParagraph(
            {
                positionalAnchorNodeId: String(anchorNode.id),
                relativePosition: "AFTER",
                newText: insertText,
                styleSourceId,
            },
            revisionCtx,
        );
        nextRevisionId += insertionIds.length;

        changes.unshift({
            id: `michelle-safe-${editIdx}-${Date.now()}`,
            insId: insertionIds.join(","),
            deletedText: "",
            insertedText: insertText,
            contextBefore: edit.context_before ?? "",
            contextAfter: edit.context_after ?? "",
            reason: edit.reason,
        });
    }

    const result = await doc.toBuffer({ cleanBookmarks: true });
    return { bytes: result.buffer, changes, errors };
}

type SafeDocxLocatedInsert = {
    kind: "insert_after";
    editIndex: number;
    anchorNodeId: string;
    anchorIndex: number;
    insertedText: string;
    paragraphCount: number;
    contextBefore: string;
    contextAfter: string;
    reason?: string;
};

type SafeDocxLocatedReplace = {
    kind: "replace";
    editIndex: number;
    targetNodeId: string;
    nodeIndex: number;
    start: number;
    end: number;
    deletedText: string;
    insertedText: string;
    contextBefore: string;
    contextAfter: string;
    reason?: string;
};

type SafeDocxLocatedEdit = SafeDocxLocatedInsert | SafeDocxLocatedReplace;

function findSafeDocxMatch(
    nodes: Array<{ clean_text?: string; text?: string }>,
    edit: EditInput,
): { nodeIndex: number; normStart: number; normEnd: number } | { error: "none" | "ambiguous" } {
    const findNorm = normalizeWs(edit.find ?? "").norm;
    const ctxBeforeNorm = normalizeWs(edit.context_before ?? "").norm;
    const ctxAfterNorm = normalizeWs(edit.context_after ?? "").norm;
    const nodeNorms = nodes.map((node) =>
        normalizeWs(String(node.clean_text ?? node.text ?? "")),
    );

    type Hit = { nodeIndex: number; normStart: number; normEnd: number };
    const tryStrategy = (
        cb: string,
        ca: string,
    ): { kind: "ok"; hits: Hit[] } | { kind: "ambiguous" } => {
        const hits: Hit[] = [];
        let ambiguous = false;
        for (let i = 0; i < nodeNorms.length; i++) {
            const result = findUniqueAnchor(
                nodeNorms[i].norm,
                findNorm,
                cb,
                ca,
            );
            if ("error" in result) {
                if (result.error === "ambiguous") ambiguous = true;
                continue;
            }
            hits.push({
                nodeIndex: i,
                normStart: result.start,
                normEnd: result.end,
            });
        }
        if (ambiguous || hits.length > 1) return { kind: "ambiguous" };
        return { kind: "ok", hits };
    };

    const attempts = [
        { cb: ctxBeforeNorm, ca: ctxAfterNorm },
        { cb: ctxBeforeNorm, ca: "" },
        { cb: "", ca: ctxAfterNorm },
        { cb: "", ca: "" },
    ];
    let sawAmbiguous = false;
    for (const attempt of attempts) {
        const result = tryStrategy(attempt.cb, attempt.ca);
        if (result.kind === "ambiguous") {
            sawAmbiguous = true;
            continue;
        }
        if (result.hits.length === 1) return result.hits[0];
    }
    return { error: sawAmbiguous ? "ambiguous" : "none" };
}

async function applySafeDocxTrackedEdits(
    bytes: Buffer,
    edits: EditInput[],
    opts?: { author?: string },
): Promise<ApplyTrackedEditsResult> {
    const core = await loadSafeDocxCore();
    const author = opts?.author ?? "Michelle";
    const doc = await core.DocxDocument.load(bytes);
    doc.normalize();
    doc.insertParagraphBookmarks("michelle_safe_docx");

    const view = doc.buildDocumentView({
        includeSemanticTags: false,
        showFormatting: false,
    });
    const nodes: any[] = view.nodes ?? [];
    const located: SafeDocxLocatedEdit[] = [];
    const errors: EditError[] = [];

    for (let editIdx = 0; editIdx < edits.length; editIdx++) {
        const edit = edits[editIdx];
        const operation = edit.operation ?? "replace";
        const find = edit.find ?? "";
        const replace = edit.replace ?? "";
        const insertText = edit.insert_text ?? replace;

        if (operation === "insert_after") {
            if (!find || !insertText) {
                errors.push({
                    index: editIdx,
                    reason: "insert_after requires a non-empty find anchor and insert_text.",
                });
                continue;
            }

            const anchor = findSafeDocxMatch(nodes, edit);
            if ("error" in anchor) {
                errors.push({
                    index: editIdx,
                    reason:
                        anchor.error === "ambiguous"
                            ? `Ambiguous match for find="${truncate(find, 80)}". Add longer context_before / context_after so the anchor is unique.`
                            : `Could not locate find="${truncate(find, 80)}" in the document.`,
                });
                continue;
            }

            const paragraphCount = insertedParagraphCount(insertText);
            if (paragraphCount === 0) continue;
            located.push({
                kind: "insert_after",
                editIndex: editIdx,
                anchorNodeId: String(nodes[anchor.nodeIndex].id),
                anchorIndex: anchor.nodeIndex,
                insertedText: insertText,
                paragraphCount,
                contextBefore: edit.context_before ?? "",
                contextAfter: edit.context_after ?? "",
                reason: edit.reason,
            });
            continue;
        }

        if (!find && !replace) {
            errors.push({ index: editIdx, reason: "Empty edit." });
            continue;
        }
        if (!find) {
            errors.push({
                index: editIdx,
                reason: "Safe DOCX replace requires a non-empty find string.",
            });
            continue;
        }

        const match = findSafeDocxMatch(nodes, edit);
        if ("error" in match) {
            errors.push({
                index: editIdx,
                reason:
                    match.error === "ambiguous"
                        ? `Ambiguous match for find="${truncate(find, 80)}". Add longer context_before / context_after so the anchor is unique.`
                        : `Could not locate find="${truncate(find, 80)}" in the document. Re-read the document and copy context verbatim (including punctuation & whitespace).`,
            });
            continue;
        }

        const nodeText = String(nodes[match.nodeIndex].clean_text ?? nodes[match.nodeIndex].text ?? "");
        const nodeNorm = normalizeWs(nodeText);
        const { start: findStart, end: findEnd } = mapNormRangeToOriginal(
            nodeNorm,
            nodeText.length,
            match.normStart,
            match.normEnd,
        );
        const originalFind = nodeText.slice(findStart, findEnd);
        const { deleted, inserted, leadingEq } = collapseDiff(originalFind, replace);
        const minStart = findStart + leadingEq;
        const minEnd = minStart + deleted.length;

        if (!deleted && !inserted) continue;
        located.push({
            kind: "replace",
            editIndex: editIdx,
            targetNodeId: String(nodes[match.nodeIndex].id),
            nodeIndex: match.nodeIndex,
            start: minStart,
            end: minEnd,
            deletedText: deleted,
            insertedText: inserted,
            contextBefore: edit.context_before ?? "",
            contextAfter: edit.context_after ?? "",
            reason: edit.reason,
        });
    }

    if (located.length === 0) {
        return { bytes, changes: [], errors };
    }

    const changes: AppliedChange[] = [];
    let nextRevisionId = await maxTrackedIdFromDocx(bytes) + 1;
    const revisionCtx = core.createRevisionContext({
        author,
        date: new Date(),
        idState: core.createRevisionIdState(nextRevisionId),
    });

    located
        .slice()
        .sort((a, b) => {
            const paragraphDelta =
                (b.kind === "replace" ? b.nodeIndex : b.anchorIndex) -
                (a.kind === "replace" ? a.nodeIndex : a.anchorIndex);
            if (paragraphDelta !== 0) return paragraphDelta;
            const aStart = a.kind === "replace" ? a.start : Number.MAX_SAFE_INTEGER;
            const bStart = b.kind === "replace" ? b.start : Number.MAX_SAFE_INTEGER;
            return bStart - aStart;
        })
        .forEach((edit) => {
            if (edit.kind === "insert_after") {
                const ids = trackedIdRange(nextRevisionId, edit.paragraphCount * 2);
                const styleSourceId = chooseSafeDocxBodyStyleSource(
                    nodes,
                    edit.anchorIndex,
                );
                doc.insertParagraph(
                    {
                        positionalAnchorNodeId: edit.anchorNodeId,
                        relativePosition: "AFTER",
                        newText: edit.insertedText,
                        styleSourceId,
                    },
                    revisionCtx,
                );
                nextRevisionId += ids.length;
                changes.push({
                    id: `michelle-safe-${edit.editIndex}-${Date.now()}`,
                    insId: ids.join(","),
                    deletedText: "",
                    insertedText: edit.insertedText,
                    contextBefore: edit.contextBefore,
                    contextAfter: edit.contextAfter,
                    reason: edit.reason,
                });
                return;
            }

            const ids: { delId?: string; insId?: string } = {};
            if (edit.deletedText) ids.delId = String(nextRevisionId++);
            if (edit.insertedText) ids.insId = String(nextRevisionId++);
            const paragraph = doc.getParagraphElementById(edit.targetNodeId);
            if (!paragraph) {
                errors.push({
                    index: edit.editIndex,
                    reason: `Paragraph not found after Safe DOCX planning: ${edit.targetNodeId}.`,
                });
                return;
            }
            core.replaceParagraphTextRange(
                paragraph,
                edit.start,
                edit.end,
                edit.insertedText,
                revisionCtx,
            );
            changes.push({
                id: `michelle-safe-${edit.editIndex}-${Date.now()}`,
                delId: ids.delId,
                insId: ids.insId,
                deletedText: edit.deletedText,
                insertedText: edit.insertedText,
                contextBefore: edit.contextBefore,
                contextAfter: edit.contextAfter,
                reason: edit.reason,
            });
        });

    const result = await doc.toBuffer({ cleanBookmarks: true });
    changes.sort((a, b) => {
        const aIndex = Number(a.id.split("-")[2] ?? 0);
        const bIndex = Number(b.id.split("-")[2] ?? 0);
        return aIndex - bIndex;
    });
    return { bytes: result.buffer, changes, errors };
}

async function maxTrackedIdFromDocx(bytes: Buffer): Promise<number> {
    const zip = await JSZip.loadAsync(bytes);
    const docXmlFile = getZipEntry(zip, "word/document.xml");
    if (!docXmlFile) return 0;
    const docXmlRaw = await docXmlFile.async("string");
    const parser = createParser();
    const tree = parser.parse(docXmlRaw) as XNode[];
    return maxTrackedId(tree);
}

export async function normalizeDocxWithSafeDocx(bytes: Buffer): Promise<Buffer> {
    const core = await loadSafeDocxCore();
    const doc = await core.DocxDocument.load(bytes);
    doc.normalize();
    const result = await doc.toBuffer({ cleanBookmarks: true });
    return result.buffer;
}

export async function applyTrackedEdits(
    bytes: Buffer,
    edits: EditInput[],
    opts?: { author?: string },
): Promise<ApplyTrackedEditsResult> {
    const planned = await inspectDocxEditPlan(bytes, edits);
    if (!planned.ok) {
        console.warn("[edit_document] planner blocked edit", {
            decision: planned.decision,
            reason: planned.reason,
        });
        return {
            bytes,
            changes: [],
            errors: [{ index: 0, reason: planned.reason }],
            editStrategy: "unsupported_or_ambiguous",
            plannerDecision: planned.decision,
            blockedReason: planned.reason,
        };
    }

    const structuralEdits = edits
        .map((edit, index) => ({ edit, index }))
        .filter(
            ({ edit }) =>
                edit.operation === "replace_signature_block" ||
                edit.operation === "replace_clause_block",
        );
    const listItemEdits = edits
        .map((edit, index) => ({ edit, index }))
        .filter(({ edit }) => edit.operation === "insert_list_item_after");
    console.info("[edit_document] apply edits", {
        requested: edits.length,
        operations: edits.map((edit) => edit.operation ?? "replace"),
        engine:
            structuralEdits.length > 0
                ? "structural_docx"
                : listItemEdits.length > 0
                  ? "docx_list_router"
                : shouldTrySafeDocxTrackedEdits(edits)
                  ? "safe_docx"
                  : "legacy",
    });
    if (listItemEdits.length > 0) {
        if (edits.length !== 1 || listItemEdits.length !== 1) {
            return {
                bytes,
                changes: [],
                errors: [
                    {
                        index: listItemEdits[0]?.index ?? 0,
                        reason:
                            "insert_list_item_after must be sent as the only edit in the edit_document call.",
                    },
                ],
                editStrategy: "unsupported_or_ambiguous",
                plannerDecision: "insert_list_item_after_must_be_single_edit",
                blockedReason:
                    "insert_list_item_after must be sent as the only edit in the edit_document call.",
            };
        }
        return applyListItemInsertionAfter(
            bytes,
            listItemEdits[0].edit,
            listItemEdits[0].index,
        );
    }
    if (structuralEdits.length > 0) {
        if (edits.length !== 1 || structuralEdits.length !== 1) {
            return {
                bytes,
                changes: [],
                errors: [
                    {
                        index: structuralEdits[0]?.index ?? 0,
                        reason:
                            "replace_signature_block must be sent as the only edit in the edit_document call.",
                    },
                ],
            };
        }
        return structuralEdits[0].edit.operation === "replace_clause_block"
            ? applyClauseBlockReplacement(
                  bytes,
                  structuralEdits[0].edit,
                  structuralEdits[0].index,
              )
            : applySignatureBlockReplacement(
                  bytes,
                  structuralEdits[0].edit,
                  structuralEdits[0].index,
              );
    }

    if (shouldTrySafeDocxTrackedEdits(edits)) {
        try {
            const safeResult = await applySafeDocxTrackedEdits(
                bytes,
                edits,
                opts,
            );
            console.info("[edit_document] safe_docx result", {
                requested: edits.length,
                applied: safeResult.changes.length,
                errors: safeResult.errors.length,
            });
            if (safeResult.changes.length > 0) {
                return {
                    ...safeResult,
                    editStrategy: planned.strategy,
                    plannerDecision: planned.decision,
                };
            }
        } catch (error) {
            console.warn("[safe-docx] tracked edit fallback to legacy engine", {
                error:
                    error instanceof Error
                        ? error.message
                        : String(error),
            });
        }
    }

    const author = opts?.author ?? "Mike";
    const now = new Date().toISOString();

    const zip = await JSZip.loadAsync(bytes);
    const docXmlFile = getZipEntry(zip, "word/document.xml");
    if (!docXmlFile) throw new Error("document.xml missing from docx");
    const docXmlRaw = await docXmlFile.async("string");

    const parser = createParser();
    const tree = parser.parse(docXmlRaw) as XNode[];

    const bodyChildren = findBody(tree);
    if (!bodyChildren) throw new Error("w:body missing from document.xml");

    // Build paragraph table (only w:p at the top level of the body — does not
    // recurse into tables; for tables, w:p also appears inside w:tbl > w:tr >
    // w:tc so we need to traverse deeper).
    const paragraphs: ParagraphRef[] = [];
    const collectParagraphs = (nodes: XNode[]) => {
        for (let nodeIndex = 0; nodeIndex < nodes.length; nodeIndex++) {
            const n = nodes[nodeIndex];
            const name = elName(n);
            if (!name) continue;
            if (name === "w:p") {
                const kids = elChildren(n);
                const flat = flattenParagraph(kids);
                paragraphs.push({
                    paraNode: n,
                    paraChildren: kids,
                    flat,
                    parentChildren: nodes,
                    nodeIndex,
                    globalStart: 0, // set below
                });
            } else if (name === "w:tbl" || name === "w:tr" || name === "w:tc" || name === "w:sdt" || name === "w:sdtContent") {
                collectParagraphs(elChildren(n));
            }
        }
    };
    collectParagraphs(bodyChildren);

    // Assign global offsets (paragraphs joined by "\n" so context can
    // straddle a paragraph boundary, though edits themselves must stay
    // inside a single paragraph).
    {
        let off = 0;
        for (const p of paragraphs) {
            p.globalStart = off;
            off += p.flat.paraText.length + 1; // +1 for synthetic separator
        }
    }

    // Precompute normalized forms per paragraph for reuse across edits.
    const paraNorms: Normalized[] = paragraphs.map((p) =>
        normalizeWs(p.flat.paraText),
    );

    let nextWId = maxTrackedId(tree) + 1;
    const plansPerParagraph = new Map<number, PlannedChange[]>();
    const structuralInserts: StructuralInsert[] = [];
    const appliedChanges: AppliedChange[] = [];
    const errors: EditError[] = [];

    for (let editIdx = 0; editIdx < edits.length; editIdx++) {
        const edit = edits[editIdx];
        const operation = edit.operation ?? "replace";
        const find = edit.find ?? "";
        const replace = edit.replace ?? "";
        const insertText = edit.insert_text ?? replace;
        const ctxBefore = edit.context_before ?? "";
        const ctxAfter = edit.context_after ?? "";

        if (operation === "insert_after" && (!find || !insertText)) {
            errors.push({
                index: editIdx,
                reason: "insert_after requires a non-empty find anchor and insert_text.",
            });
            continue;
        }
        if (operation !== "insert_after" && !find && !replace) {
            errors.push({ index: editIdx, reason: "Empty edit." });
            continue;
        }
        if (operation !== "insert_after" && !find && !ctxBefore && !ctxAfter) {
            errors.push({
                index: editIdx,
                reason: "Pure insertion requires context_before or context_after.",
            });
            continue;
        }

        const findNorm = normalizeWs(find).norm;
        const ctxBeforeNorm = normalizeWs(ctxBefore).norm;
        const ctxAfterNorm = normalizeWs(ctxAfter).norm;

        // Strategy:
        //   1) find + full context  (strictest — preferred)
        //   2) find + half context  (drop whichever context side is shorter)
        //   3) find alone           (only if globally unique across doc)
        // At each stage we scan every paragraph. "Unique across the doc"
        // means exactly one paragraph yields exactly one match.
        type Hit = { paraIdx: number; normStart: number; normEnd: number };

        /**
         * Search every paragraph with the given context sides. If any
         * paragraph returns a match AND no paragraph is internally ambiguous,
         * return the collected hits; otherwise signal ambiguous.
         */
        const tryStrategy = (
            cb: string,
            ca: string,
        ): { kind: "ok"; hits: Hit[] } | { kind: "ambiguous" } => {
            const hits: Hit[] = [];
            let ambiguous = false;
            for (let pi = 0; pi < paragraphs.length; pi++) {
                const r = findUniqueAnchor(
                    paraNorms[pi].norm,
                    findNorm,
                    cb,
                    ca,
                );
                if ("error" in r) {
                    if (r.error === "ambiguous") ambiguous = true;
                    continue;
                }
                hits.push({ paraIdx: pi, normStart: r.start, normEnd: r.end });
            }
            if (ambiguous || hits.length > 1) return { kind: "ambiguous" };
            return { kind: "ok", hits };
        };

        let selected: Hit | null = null;
        const attempts = [
            { cb: ctxBeforeNorm, ca: ctxAfterNorm },
            { cb: ctxBeforeNorm, ca: "" },
            { cb: "", ca: ctxAfterNorm },
            { cb: "", ca: "" }, // find-only
        ];
        let sawAmbiguous = false;
        for (const { cb, ca } of attempts) {
            const r = tryStrategy(cb, ca);
            if (r.kind === "ambiguous") {
                sawAmbiguous = true;
                continue;
            }
            if (r.hits.length === 1) {
                selected = r.hits[0];
                break;
            }
        }

        if (!selected) {
            errors.push({
                index: editIdx,
                reason: sawAmbiguous
                    ? `Ambiguous match for find="${truncate(find, 80)}". Add longer context_before / context_after so the anchor is unique.`
                    : `Could not locate find="${truncate(find, 80)}" in the document. Re-read the document and copy context verbatim (including punctuation & whitespace).`,
            });
            continue;
        }

        const hit = selected;
        const paraIdx = hit.paraIdx;
        const paraNorm = paraNorms[paraIdx];
        const origLen = paragraphs[paraIdx].flat.paraText.length;
        const { start: findStart, end: findEnd } = mapNormRangeToOriginal(
            paraNorm,
            origLen,
            hit.normStart,
            hit.normEnd,
        );

        // Use the actual original text in that range as `deletedText` —
        // this preserves the document's whitespace/quote style rather than
        // the normalized needle the LLM provided.
        if (operation === "insert_after") {
            const changeId = `michelle-${editIdx}-${Date.now()}`;
            const insertion: StructuralInsert = {
                editIndex: editIdx,
                paraIdx,
                insertedText: insertText,
                contextBefore: edit.context_before ?? "",
                contextAfter: edit.context_after ?? "",
                reason: edit.reason,
                changeId,
                insWId: String(nextWId++),
            };
            structuralInserts.push(insertion);
            appliedChanges.push({
                id: changeId,
                insId: insertion.insWId,
                deletedText: "",
                insertedText: insertion.insertedText,
                contextBefore: insertion.contextBefore,
                contextAfter: insertion.contextAfter,
                reason: insertion.reason,
            });
            continue;
        }

        const originalFind = paragraphs[paraIdx].flat.paraText.slice(
            findStart,
            findEnd,
        );

        const { deleted, inserted, leadingEq } = collapseDiff(
            originalFind,
            replace,
        );
        const minStart = findStart + leadingEq;
        const minEnd = minStart + deleted.length;
        void findEnd;

        const changeId = `mike-${editIdx}-${Date.now()}`;
        const plan: PlannedChange = {
            editIndex: editIdx,
            deleteStart: minStart,
            deleteEnd: minEnd,
            deletedText: deleted,
            insertedText: inserted,
            contextBefore: edit.context_before ?? "",
            contextAfter: edit.context_after ?? "",
            reason: edit.reason,
            changeId,
            delWId: deleted ? String(nextWId++) : undefined,
            insWId: inserted ? String(nextWId++) : undefined,
        };

        // Check for overlap with earlier plans in the same paragraph.
        const existing = plansPerParagraph.get(paraIdx) ?? [];
        const overlap = existing.some(
            (p) => !(plan.deleteEnd <= p.deleteStart || plan.deleteStart >= p.deleteEnd),
        );
        if (overlap) {
            errors.push({
                index: editIdx,
                reason: "Overlaps a previous edit in the same paragraph.",
            });
            continue;
        }

        existing.push(plan);
        existing.sort((a, b) => a.deleteStart - b.deleteStart);
        plansPerParagraph.set(paraIdx, existing);

        appliedChanges.push({
            id: changeId,
            delId: plan.delWId,
            insId: plan.insWId,
            deletedText: plan.deletedText,
            insertedText: plan.insertedText,
            contextBefore: plan.contextBefore,
            contextAfter: plan.contextAfter,
            reason: plan.reason,
        });
    }

    // Apply plans per paragraph.
    for (const [paraIdx, plan] of plansPerParagraph) {
        const p = paragraphs[paraIdx];
        const newKids = reconstructParagraph(
            p.paraChildren,
            p.flat,
            plan,
            now,
            author,
        );
        setChildren(p.paraNode, newKids);
    }

    // Apply structural insertions after paragraph reconstruction. Insert in
    // descending document order so earlier splices do not shift later anchors.
    structuralInserts
        .slice()
        .sort((a, b) => {
            const pa = paragraphs[a.paraIdx];
            const pb = paragraphs[b.paraIdx];
            if (pa.parentChildren === pb.parentChildren) {
                return pb.nodeIndex - pa.nodeIndex;
            }
            return b.paraIdx - a.paraIdx;
        })
        .forEach((insertion) => {
            const anchor = paragraphs[insertion.paraIdx];
            const insertedParagraphs = buildInsertedParagraphs(
                insertion,
                paragraphs,
                now,
                author,
            );
            anchor.parentChildren.splice(
                anchor.nodeIndex + 1,
                0,
                ...insertedParagraphs,
            );
        });

    const builder = createBuilder();
    const rebuiltXml = builder.build(tree);
    const withDecl = ensureXmlDeclaration(rebuiltXml);
    setZipEntry(zip, "word/document.xml", withDecl);

    const outBuf = await zip.generateAsync({
        type: "nodebuffer",
        compression: "DEFLATE",
    });
    console.info("[edit_document] legacy result", {
        requested: edits.length,
        applied: appliedChanges.length,
        errors: errors.length,
    });
    return {
        bytes: outBuf,
        changes: appliedChanges,
        errors,
        editStrategy: planned.strategy,
        plannerDecision: planned.decision,
    };
}

// ---------------------------------------------------------------------------
// Resolve a single tracked change (Accept or Reject)
// ---------------------------------------------------------------------------

/**
 * Walk the XML tree and transform matching w:ins/w:del wrappers for the
 * given change id. Returns { found, updatedTree }.
 */
function resolveInTree(
    doc: XNode[],
    changeIds: string[],
    mode: "accept" | "reject",
): { found: boolean } {
    const ids = new Set(changeIds.map((s) => String(s)));
    let touched = false;

    const hasMatchingParagraphInsertionMarker = (paragraph: XNode): boolean => {
        if (elName(paragraph) !== "w:p") return false;
        const pPr = firstChildByName(elChildren(paragraph), "w:pPr");
        if (!pPr) return false;
        const rPr = firstChildByName(elChildren(pPr), "w:rPr");
        if (!rPr) return false;
        return elChildren(rPr).some((child) => {
            if (elName(child) !== "w:ins") return false;
            const wId = String(elAttrs(child)["@_w:id"] ?? "");
            return ids.has(wId);
        });
    };

    const paragraphHasNumbering = (paragraph: XNode): boolean => {
        if (elName(paragraph) !== "w:p") return false;
        const pPr = firstChildByName(elChildren(paragraph), "w:pPr");
        if (!pPr) return false;
        const pPrChildren = elChildren(pPr);
        if (pPrChildren.some((child) => elName(child) === "w:numPr")) {
            return true;
        }
        const pStyle = firstChildByName(pPrChildren, "w:pStyle");
        const styleVal = String(elAttrs(pStyle)["@_w:val"] ?? "").toLowerCase();
        return /list|number|num|clause|article/.test(styleVal);
    };

    const containsMatchingTrackedChange = (node: XNode): boolean => {
        const name = elName(node);
        if (!name) return false;
        if (name === "w:ins" || name === "w:del") {
            const wId = String(elAttrs(node)["@_w:id"] ?? "");
            if (ids.has(wId)) return true;
        }
        return elChildren(node).some(containsMatchingTrackedChange);
    };

    const visibleText = (node: XNode): string => {
        if (isTextNode(node)) return String(node[TEXT_KEY] ?? "");
        const name = elName(node);
        if (!name) return "";
        if (name === "w:t" || name === "w:delText") return getTextContent(node);
        return elChildren(node).map(visibleText).join("");
    };

    const normalizeVisibleMarkerText = (text: string): string =>
        text
            .replace(/\u00a0/g, " ")
            .replace(/[\u200b-\u200f\u202a-\u202e]/g, "")
            .replace(/\s+/g, " ")
            .trim();

    const clauseMarkerPattern =
        "(?:\\d+(?:\\.\\d+)*\\.?|\\(?[a-zA-Z]\\)|\\(?[ivxlcdmIVXLCDM]+\\))";

    const isOnlyClauseMarker = (text: string): boolean => {
        const normalized = normalizeVisibleMarkerText(text);
        if (!normalized) return true;
        return new RegExp(`^${clauseMarkerPattern}$`).test(normalized);
    };

    const leadingClauseMarker = (text: string): string | null => {
        const normalized = normalizeVisibleMarkerText(text);
        const match = normalized.match(new RegExp(`^(${clauseMarkerPattern})(?:\\s|$)`));
        return match?.[1] ?? null;
    };

    const nonDeletedVisibleText = (node: XNode): string => {
        if (isTextNode(node)) return String(node[TEXT_KEY] ?? "");
        const name = elName(node);
        if (!name) return "";
        if (name === "w:del" || name === "w:delText") return "";
        if (name === "w:t") return getTextContent(node);
        return elChildren(node).map(nonDeletedVisibleText).join("");
    };

    const rewrite = (parentKids: XNode[]): XNode[] => {
        const out: XNode[] = [];
        const dropPreviousClauseMarkerOnly = (reason: string): void => {
            const previous = out[out.length - 1];
            if (!previous || elName(previous) !== "w:p") return;
            const previousText = visibleText(previous);
            if (!isOnlyClauseMarker(previousText)) return;
            out.pop();
            touched = true;
        };

        for (const n of parentKids) {
            const name = elName(n);
            if (!name) {
                out.push(n);
                continue;
            }

            const originalVisibleText = name === "w:p" ? visibleText(n) : "";
            const originalNonDeletedText =
                name === "w:p" ? nonDeletedVisibleText(n) : "";
            const originalLeadingMarker =
                mode === "accept" && name === "w:p"
                    ? leadingClauseMarker(originalVisibleText)
                    : null;
            const wasAlreadyClauseMarkerOnly =
                mode === "accept" &&
                name === "w:p" &&
                originalLeadingMarker !== null &&
                normalizeVisibleMarkerText(originalNonDeletedText) ===
                    originalLeadingMarker;
            const hadMatchingTrackedChange =
                name === "w:p" ? containsMatchingTrackedChange(n) : false;

            if (
                mode === "reject" &&
                name === "w:p" &&
                hasMatchingParagraphInsertionMarker(n)
            ) {
                touched = true;
                dropPreviousClauseMarkerOnly("removed empty paragraph after reject");
                continue;
            }

            // Recurse first so nested tables/sdts get processed
            const kids = elChildren(n);
            if (kids.length) {
                const newKids = rewrite(kids);
                if (newKids !== kids) setChildren(n, newKids);
            }

            if (name === "w:ins" || name === "w:del") {
                const a = elAttrs(n);
                const wId = String(a["@_w:id"] ?? "");
                if (ids.has(wId)) {
                    touched = true;
                    if (
                        (name === "w:ins" && mode === "accept") ||
                        (name === "w:del" && mode === "reject")
                    ) {
                        // Keep children, drop wrapper. For w:del rejected, we
                        // also need to convert inner w:delText → w:t so the
                        // text reverts to normal body content.
                        const inner =
                            name === "w:del"
                                ? (elChildren(n) as XNode[]).map(unwrapDelText)
                                : (elChildren(n) as XNode[]);
                        for (const c of inner) out.push(c);
                        continue;
                    } else {
                        // accept-del / reject-ins → drop the wrapper and its
                        // inner runs entirely.
                        if (mode === "accept" && name === "w:del") {
                            dropPreviousClauseMarkerOnly("accepted deletion wrapper");
                        }
                        continue;
                    }
                }
            }

            if (
                mode === "accept" &&
                name === "w:p" &&
                paragraphHasNumbering(n) &&
                normalizeVisibleMarkerText(visibleText(n)).length === 0
            ) {
                touched = true;
                continue;
            }

            if (
                mode === "accept" &&
                name === "w:p" &&
                (hadMatchingTrackedChange || wasAlreadyClauseMarkerOnly) &&
                (isOnlyClauseMarker(visibleText(n)) ||
                    (originalLeadingMarker !== null &&
                        normalizeVisibleMarkerText(visibleText(n)) ===
                            originalLeadingMarker))
            ) {
                touched = true;
                dropPreviousClauseMarkerOnly("removed current marker-only paragraph");
                continue;
            }

            if (
                mode === "reject" &&
                name === "w:p" &&
                hadMatchingTrackedChange &&
                visibleText(n).trim().length === 0
            ) {
                touched = true;
                continue;
            }

            out.push(n);
        }
        return out;
    };

    for (const top of doc) {
        if (elName(top) !== "w:document") continue;
        const docKids = elChildren(top);
        setChildren(top, rewrite(docKids));
    }

    return { found: touched };
}

function unwrapDelText(n: XNode): XNode {
    const name = elName(n);
    if (!name) return n;
    if (name === "w:r") {
        const kids = elChildren(n).map(unwrapDelText);
        setChildren(n, kids);
        return n;
    }
    if (name === "w:delText") {
        const attrs = elAttrs(n);
        return {
            "w:t": elChildren(n),
            ...(Object.keys(attrs).length ? { [ATTR_KEY]: attrs } : {}),
        };
    }
    return n;
}

export async function resolveTrackedChange(
    bytes: Buffer,
    changeIds: string[],
    mode: "accept" | "reject",
): Promise<{ bytes: Buffer; found: boolean }> {
    const zip = await JSZip.loadAsync(bytes);
    const docXmlFile = getZipEntry(zip, "word/document.xml");
    if (!docXmlFile) throw new Error("document.xml missing from docx");
    const docXmlRaw = await docXmlFile.async("string");

    const parser = createParser();
    const tree = parser.parse(docXmlRaw) as XNode[];

    const { found } = resolveInTree(tree, changeIds, mode);

    const builder = createBuilder();
    const rebuilt = ensureXmlDeclaration(builder.build(tree));
    setZipEntry(zip, "word/document.xml", rebuilt);
    const out = await zip.generateAsync({
        type: "nodebuffer",
        compression: "DEFLATE",
    });
    return { bytes: out, found };
}

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

function ensureXmlDeclaration(xml: string): string {
    if (xml.startsWith("<?xml")) return xml;
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${xml}`;
}

function truncate(s: string, n: number): string {
    if (!s) return "";
    return s.length > n ? s.slice(0, n) + "…" : s;
}

// Lightweight guards used elsewhere; exported for tests.
export const _internal = {
    flattenParagraph,
    collapseDiff,
    indexAll,
};

// Silence unused import if fastDiff is ever reintroduced for ranged matching.
// kept available in the file because the plan references it for future work.
export const _fastDiff = fastDiff;

// Suppress unused warning for W_NS_ATTRS (kept for potential future use when
// emitting standalone w:ins/w:del into parts without a namespace inheritance).
export const _nsAttrs = W_NS_ATTRS;
