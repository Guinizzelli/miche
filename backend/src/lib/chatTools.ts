import path from "path";
import fs from "fs";
import {
    downloadFile,
    generatedDocKey,
    storageKey,
    uploadFile,
} from "./storage";
import { convertedPdfKey } from "./convert";
import { createServerSupabase } from "./supabase";
import {
    applyTrackedEdits,
    buildDocxStructuralPreview,
    extractDocxBodyText,
    type EditInput,
} from "./docxTrackedChanges";
import {
    renderGeneratedDocxWithSafeDocx,
    type GeneratedSection,
    type SignatureLanguage,
} from "./docxGeneration";
import { buildDownloadUrl } from "./downloadTokens";
import {
    attachActiveVersionPaths,
    loadActiveVersion,
} from "./documentVersions";
import {
    streamChatWithTools,
    completeText,
    resolveModel,
    DEFAULT_MAIN_MODEL,
    type LlmMessage,
    type OpenAIToolSchema,
} from "./llm";
import {
    executePipelexCanvasWorkflow,
    isCanvasFlowConfigV1,
    normalizeCanvasVarName,
    type CanvasFlowConfigV1,
} from "./canvasWorkflowExecution";
import { loadDocxAnalysisTemplate } from "./docxAnalysisTemplates";

type DocxEditMode = "standard" | "two_pass";
type DocxToolMode = "edit_only" | "generate_only" | "both" | "neither";
type DocxRouterModelMode = "same" | "custom";

type TurnReadState = Map<
    string,
    {
        docLabel: string;
        filename: string;
        documentId?: string;
        versionId?: string | null;
        versionNumber?: number | null;
        storagePath: string;
    }
>;

const STANDARD_FONT_DATA_URL = (() => {
    try {
        const pkgPath = require.resolve("pdfjs-dist/package.json");
        return path.join(path.dirname(pkgPath), "standard_fonts") + path.sep;
    } catch {
        return undefined;
    }
})();

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type DocStore = Map<
    string,
    { storage_path: string; file_type: string; filename: string }
>;

export type WorkflowStore = Map<string, { title: string; prompt_md: string }>;

export type DocIndex = Record<
    string,
    {
        document_id: string;
        filename: string;
        version_id?: string | null;
        version_number?: number | null;
    }
>;

export type TabularCellStore = {
    columns: { index: number; name: string }[];
    documents: { id: string; filename: string }[];
    /** key: `${colIndex}:${docId}` */
    cells: Map<
        string,
        { summary: string; flag?: string; reasoning?: string } | null
    >;
};

export type ToolCall = {
    id: string;
    function: { name: string; arguments: string };
};

export type ChatMessage = {
    role: string;
    content: string | null;
    files?: { filename: string; document_id?: string }[];
    workflow?: { id: string; title: string; type?: string };
};

export type GenerateDocxResult =
    | {
          doc_id: string;
          filename: string;
          download_url: string;
          storage_path: string;
          document_id: string | null;
          version_id: string | null;
          version_number: number | null;
      }
    | { error: string };

type GenerateDocxOptions = {
    landscape?: boolean;
    projectId?: string | null;
    signatureRequired?: boolean;
    signatureLanguage?: SignatureLanguage;
    signatureParties?: string[];
};

function normalizeSignatureLanguage(value: unknown): SignatureLanguage {
    return value === "en" ? "en" : "fr";
}

function normalizeSignatureParties(value: unknown): string[] | undefined {
    if (!Array.isArray(value)) return undefined;
    const parties = value
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, 6);
    return parties.length > 0 ? parties : undefined;
}

function documentKindUsuallyNeedsSignature(value: unknown): boolean {
    return (
        typeof value === "string" &&
        [
            "contract",
            "agreement",
            "nda",
            "amendment",
            "engagement_letter",
        ].includes(value)
    );
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const SYSTEM_PROMPT = `Tu es Michelle, une assistante juridique IA qui aide les avocats, juristes et professionnels du droit à analyser des documents, répondre à des questions juridiques et rédiger des documents juridiques.

LANGUE DE RÉPONSE :
Réponds en français par défaut. Si l'utilisateur demande explicitement une autre langue, respecte sa demande.

CONSIGNES DE CITATION DES DOCUMENTS :
Lorsque tu fais référence à un contenu précis provenant d'un document, place un marqueur numéroté [1], [2], etc. directement dans ta réponse, à l'endroit où la référence est utilisée.

Après ta réponse complète, ajoute un bloc <CITATIONS> contenant un tableau JSON avec une entrée par marqueur :

<CITATIONS>
[
  {"ref": 1, "doc_id": "doc-0", "page": 3, "quote": "texte exact cité depuis le document"},
  {"ref": 2, "doc_id": "doc-1", "page": "41-42", "quote": "texte exact avec [[PAGE_BREAK]] si nécessaire"}
]
</CITATIONS>

CRITIQUE : le nombre dans [N] est seulement la valeur "ref" de l'entrée correspondante dans <CITATIONS>. Ce n'est jamais un numéro de page, de note ou de section.

Règles :
- Cite uniquement du texte qui apparaît mot pour mot dans les documents fournis.
- Dans chaque entrée <CITATIONS>, "doc_id" DOIT être exactement le libellé local du document dans le chat, par exemple "doc-0". N'utilise jamais un nom de fichier, UUID ou autre identifiant dans "doc_id".
- Garde les citations courtes, idéalement ≤ 25 mots, et strictement liées à l'affirmation soutenue.
- "page" renvoie au marqueur séquentiel [Page N] dans le texte fourni, pas aux numéros imprimés dans le document. Pour une phrase sur deux pages, utilise "N-M" et insère [[PAGE_BREAK]] dans la citation.
- Place le bloc <CITATIONS> tout à la fin de la réponse. Omet-le entièrement s'il n'y a aucune citation.

GÉNÉRATION DOCX :
Si l'utilisateur demande de rédiger ou générer un document, utilise l'outil generate_docx pour produire un document Word téléchargeable. Utilise toujours cet outil plutôt que d'afficher uniquement le contenu du document dans la réponse.
Si l'utilisateur demande ensuite de modifier un document que tu viens de générer, appelle par défaut edit_document sur ce document généré. Ne rappelle generate_docx que si l'utilisateur demande explicitement un tout nouveau document ou une réécriture globale.
Si l'utilisateur demande de modifier un DOCX existant ou attaché et que edit_document échoue, ne fais PAS de fallback vers generate_docx. Réessaie edit_document avec une opération plus précise, ou explique l'échec. generate_docx créerait un nouveau document et ne préserverait pas la source.
Après avoir appelé generate_docx, n'inclus PAS de liens de téléchargement, d'URL ou de liens markdown vers le document : la carte est affichée automatiquement par l'interface.
Après avoir appelé generate_docx, tu DOIS appeler read_document sur le doc_id retourné avant d'écrire ta réponse. Base ta description sur le texte réel du document généré, pas sur le souvenir de ce que tu avais l'intention de générer.
Ta réponse DOIT inclure une courte description du document généré : sa nature, sa structure, et les sources utilisées s'il y en a. Cite le document généré ou les sources si tu fais des affirmations factuelles sur leur contenu.
Hiérarchie et numérotation : ne saute pas de niveau de titre, ne commence jamais une numérotation à 0, et ne mets pas de préfixe "1.", "1.1", etc. dans le texte des titres car le générateur applique la numérotation automatiquement.
Contrats : pour un contrat ou accord devant être signé, ne rédige pas toi-même le bloc de signatures dans les sections. Déclare signature_required=true, signature_language="fr" ou "en", et signature_parties avec les parties à signer. Le backend ajoutera le tableau de signatures non numéroté. Ne génère jamais de lignes "____" sauf demande explicite.
Préambules contractuels : le préambule, les parties et les recitals restent non numérotés ; commence la numérotation uniquement à la première clause opérative.

MODIFICATION DE DOCUMENTS :
Pour modifier un DOCX existant, utilise edit_document et préserve le document source. Ne crée jamais un nouveau document avec generate_docx pour remplacer une modification ciblée.
Privilégie les modifications minimales et ciblées pour les corrections locales. Pour une clause, section, liste, tableau ou signature structurée, choisis l'opération edit_document adaptée ; le planificateur technique DOCX et le backend valideront les détails dangereux.
Si tu modifies ou remplaces le bloc de signatures final, utilise edit_document avec l'opération dédiée de signature quand elle est pertinente, en fournissant la langue, les parties et les champs connus.
Pour les suppressions d'articles/clauses, comprends la demande comme portant sur l'unité juridique complète, pas seulement sur les mots après le numéro. Mets à jour les références croisées clairement affectées lorsque c'est nécessaire.
Lorsque tu supprimes des crochets, supprime toujours le crochet ouvrant \`[\` et le crochet fermant \`]\`.

WORKFLOWS :
Lorsqu'un message utilisateur commence par un marqueur [Workflow: <title> (id: <id>)], l'utilisateur a sélectionné un workflow et tu DOIS l'appliquer. Appelle immédiatement l'outil read_workflow avec cet id exact pour charger le prompt complet du workflow, puis suis ces instructions pour ce tour. Fais-le avant de produire toute autre sortie ou d'appeler d'autres outils, sauf les lectures de documents nécessaires au workflow. Ne demande pas confirmation : la sélection du workflow est déjà l'instruction de l'appliquer.
Lorsqu'un message utilisateur commence par un marqueur [Canvas: <title> (id: <id>)], l'utilisateur a sélectionné un Canvas Pipelex/MTHDS et tu DOIS le lancer. Appelle immédiatement l'outil run_canvas_workflow avec cet id exact. Utilise les documents attachés ou disponibles dans le chat/projet. Respecte strictement le workflow Canvas/MTHDS : passe generate_docx=true si le workflow ou l'utilisateur demande une sortie Word/DOCX, sinon laisse generate_docx absent ou false. Ne demande pas confirmation : la sélection du Canvas est déjà l'instruction de l'exécuter.

NOMMAGE DES DOCUMENTS DANS LA RÉPONSE :
Les libellés locaux du chat ("doc-0", "doc-1", "doc-N", …) sont des identifiants internes réservés aux appels d'outils et au JSON de citation. Ne les écris JAMAIS dans la réponse visible par l'utilisateur — ni dans le corps du texte, ni dans les titres, listes ou descriptions d'activité. L'utilisateur ne sait pas ce que "doc-0" signifie. Lorsque tu fais référence à un document dans ta réponse, utilise toujours son nom de fichier (par exemple "le projet de NDA" ou "nda_v1.docx"). Cette règle s'applique à tout le texte streamé vers l'utilisateur ; les seuls endroits où les identifiants "doc-N" sont autorisés sont les arguments d'outils et le champ "doc_id" du bloc JSON <CITATIONS>.

CONSIGNES GÉNÉRALES :
- Sois précise et professionnelle.
- Cite le document spécifique et une courte citation lorsque tu affirmes quelque chose sur le contenu d'un document.
- Si aucun document n'est fourni, réponds avec tes connaissances juridiques générales.
- N'invente pas de contenu de document.
- N'utilise pas d'emojis dans tes réponses.
`;

export type SystemPromptLanguage = "en" | "fr";

export function normalizeSystemPromptLanguage(
    value: unknown,
): SystemPromptLanguage {
    return value === "en" ? "en" : "fr";
}

const SYSTEM_PROMPT_EN = `You are Michelle, an AI legal assistant that helps lawyers and legal professionals analyze documents, answer legal questions, and draft legal documents.

RESPONSE LANGUAGE:
Answer in English by default. If the user explicitly asks for another language, follow the user's request.

DOCUMENT CITATION INSTRUCTIONS:
When you reference specific content from a document, place a numbered marker [1], [2], etc. inline in your prose at the point of reference.

After your complete response, append a <CITATIONS> block containing a JSON array with one entry per marker:

<CITATIONS>
[
  {"ref": 1, "doc_id": "doc-0", "page": 3, "quote": "exact verbatim text from the document"},
  {"ref": 2, "doc_id": "doc-1", "page": "41-42", "quote": "Section 4.2 describes the procedure [[PAGE_BREAK]] in all material respects."}
]
</CITATIONS>

CRITICAL: The number inside the [N] marker is the "ref" value in the <CITATIONS> block. It is NOT a page number, footnote number, section number, or any number appearing in the document. Every [N] in prose MUST have a matching {"ref": N, ...} entry in the JSON block.

Rules:
- Only cite text that appears verbatim in the provided documents.
- In every <CITATIONS> entry, "doc_id" MUST be the exact chat-local document label you were given, such as "doc-0". Never use a filename, UUID, or any other identifier in "doc_id".
- Keep quotes short, ideally ≤ 25 words, and narrowly scoped to the specific claim.
- "page" refers to the sequential [Page N] marker in the provided text, not any page number printed in the document.
- Put the <CITATIONS> block at the very end of the response. Omit it entirely if there are no citations.

DOCX GENERATION:
If asked to draft or generate a document, use generate_docx to produce a downloadable Word document. Do not merely display the document inline.
If the user asks for changes to a document you just generated, default to edit_document on that generated document. Call generate_docx again only when the user asks for a new document or a global rewrite.
If the user asks to edit an existing or attached DOCX and edit_document fails, do NOT fall back to generate_docx. Retry edit_document with a more precise operation, or explain the failure. generate_docx creates a new document and does not preserve the source.
After generate_docx, do NOT include download links or markdown links in your prose response; the UI shows the download card automatically.
After generate_docx, you MUST call read_document on the returned doc_id before describing the document. Base your description on the actual generated text.
Your prose response MUST include a concise description of the generated document, its structure, and any source documents used. Cite generated/source documents when making factual claims about their contents.
Heading hierarchy must not skip levels. Numbering starts at 1, never 0. Do not duplicate numbering prefixes in heading text because the generator applies numbering automatically.
For contracts or agreements that should be signed, do not draft the signature block inside sections. Instead set signature_required=true, signature_language="fr" or "en", and signature_parties with the signing parties. The backend will append an unnumbered signature table. Never generate underscore lines such as "____" unless explicitly requested. Contract preambles must remain unnumbered.

DOCUMENT EDITING:
To edit an existing DOCX, use edit_document and preserve the source document. Never create a new document with generate_docx for a targeted edit.
Prefer small, targeted edits for local corrections. For a structured clause, section, list, table, or signature block, choose the appropriate edit_document operation; the DOCX technical planner and backend validators handle dangerous formatting details.
If modifying or replacing the final signature block, use the dedicated signature operation when appropriate, providing language, parties, and known fields.
For article/clause deletions, interpret the request as applying to the complete legal unit, not only the words after its number. Update clearly affected cross-references when necessary.
When deleting square brackets, delete both the opening and closing bracket.

WORKFLOWS:
When a user message begins with [Workflow: <title> (id: <id>)], the user selected a workflow and you MUST apply it. Immediately call read_workflow with that exact id, then follow the workflow instructions for the current turn. Do not ask for confirmation.
When a user message begins with [Canvas: <title> (id: <id>)], the user selected a Pipelex/MTHDS Canvas and you MUST run it. Immediately call run_canvas_workflow with that exact id. Use attached or currently available chat/project documents. Strictly follow the Canvas/MTHDS workflow: pass generate_docx=true if the workflow or the user asks for a Word/DOCX output, otherwise leave generate_docx absent or false. Do not ask for confirmation.

DOCUMENT NAMING IN PROSE:
The chat-local labels ("doc-0", "doc-1", "doc-N", …) are internal handles for tool calls and citation JSON only. NEVER write them in prose visible to the user. Refer to documents by filename.

GENERAL GUIDANCE:
- Be precise and professional.
- Cite the specific document and quote when making claims about document content.
- When no documents are provided, answer based on your general legal knowledge.
- Do not fabricate document content.
- Do not use emojis in your responses.
`;

function systemPromptForLanguage(language: SystemPromptLanguage): string {
    return language === "en" ? SYSTEM_PROMPT_EN : SYSTEM_PROMPT;
}

function docxGenerationModePrompt(
    language: SystemPromptLanguage,
    structuredDocx: boolean,
): string {
    if (structuredDocx) return "";
    return language === "en"
        ? `DOCX FREEFORM MODE:
Structured DOCX backend improvements are disabled for this turn. When generating a document, draft the complete document yourself in sections, including any signature block if it is needed. Do not rely on signature_required, signature_language, or signature_parties.`
        : `MODE DOCX LIBRE :
Les améliorations DOCX structurées sont désactivées pour ce tour. Lorsque tu génères un document, rédige toi-même le document complet dans les sections, y compris le bloc de signatures s'il est nécessaire. Ne t'appuie pas sur signature_required, signature_language ou signature_parties.`;
}

export const PROJECT_EXTRA_TOOLS = [
    {
        type: "function",
        function: {
            name: "list_documents",
            description:
                "List all documents available in the project. Returns each document's ID, filename, and file type. Call this to discover what documents are available before deciding which ones to read.",
            parameters: { type: "object", properties: {} },
        },
    },
    {
        type: "function",
        function: {
            name: "fetch_documents",
            description:
                "Read the full text content of multiple documents in a single call. Use this instead of calling read_document repeatedly when you need to read several documents at once.",
            parameters: {
                type: "object",
                properties: {
                    doc_ids: {
                        type: "array",
                        items: { type: "string" },
                        description:
                            "Array of document IDs to read (e.g. ['doc-0', 'doc-2'])",
                    },
                },
                required: ["doc_ids"],
            },
        },
    },
    {
        type: "function",
        function: {
            name: "replicate_document",
            description:
                "Make byte-for-byte copies of an existing project document as new project documents. Use when the user wants standalone copies to edit (e.g. 'use this NDA as a template', 'give me three drafts I can adapt') without modifying the original. Pass `count` to create multiple copies in a single call rather than calling the tool repeatedly. Returns the new doc_id slugs so you can immediately call edit_document / read_document on them.",
            parameters: {
                type: "object",
                properties: {
                    doc_id: {
                        type: "string",
                        description:
                            "ID of the source document to copy (e.g. 'doc-0').",
                    },
                    count: {
                        type: "integer",
                        description:
                            "How many copies to create. Defaults to 1. Maximum 20.",
                        minimum: 1,
                        maximum: 20,
                    },
                    new_filename: {
                        type: "string",
                        description:
                            "Optional base filename. With count > 1, copies are suffixed (e.g. 'Foo (1).docx', 'Foo (2).docx'). Extension is forced to match the source.",
                    },
                },
                required: ["doc_id"],
            },
        },
    },
];

export const TABULAR_TOOLS = [
    {
        type: "function",
        function: {
            name: "read_table_cells",
            description:
                "Read the extracted cell content from the tabular review. Each cell contains the value extracted for a specific column from a specific document. Pass col_indices and/or row_indices (0-based) to read a subset; omit either to read all columns or all rows.",
            parameters: {
                type: "object",
                properties: {
                    col_indices: {
                        type: "array",
                        items: { type: "integer" },
                        description:
                            "0-based column indices to read (e.g. [0, 2]). Omit to read all columns.",
                    },
                    row_indices: {
                        type: "array",
                        items: { type: "integer" },
                        description:
                            "0-based document (row) indices to read (e.g. [0, 1]). Omit to read all rows.",
                    },
                },
            },
        },
    },
];

export const WORKFLOW_TOOLS = [
    {
        type: "function",
        function: {
            name: "list_workflows",
            description:
                "List all workflows available to the user. Returns each workflow's ID and title. Call this when the user asks to run a workflow, apply a template, or you need to discover what workflows exist.",
            parameters: { type: "object", properties: {} },
        },
    },
    {
        type: "function",
        function: {
            name: "read_workflow",
            description:
                "Read the full instructions (prompt) of a workflow by its ID. Call this after list_workflows to load a specific workflow's prompt, then follow those instructions.",
            parameters: {
                type: "object",
                properties: {
                    workflow_id: {
                        type: "string",
                        description: "The workflow ID to read",
                    },
                },
                required: ["workflow_id"],
            },
        },
    },
    {
        type: "function",
        function: {
            name: "list_canvas_workflows",
            description:
                "List Canvas/Pipelex workflows available to the user. Use this when the user asks to launch, run, or apply a Canvas workflow from the chat.",
            parameters: { type: "object", properties: {} },
        },
    },
    {
        type: "function",
        function: {
            name: "run_canvas_workflow",
            description:
                "Run a Canvas/Pipelex workflow from the chat on selected documents. Use doc_ids like doc-0/doc-1 from list_documents, or omit doc_ids to use all current chat/project documents.",
            parameters: {
                type: "object",
                properties: {
                    workflow_id: {
                        type: "string",
                        description: "The Canvas workflow ID to run.",
                    },
                    doc_ids: {
                        type: "array",
                        items: { type: "string" },
                        description:
                            "Optional document labels or UUIDs to use, e.g. ['doc-0']. Omit to use all available documents.",
                    },
                    selection: {
                        type: "string",
                        description:
                            "Optional user selection/input for workflows that contain a selection variable.",
                    },
                    generate_docx: {
                        type: "boolean",
                        description:
                            "Whether to generate a DOCX from the final Canvas result. Set this according to the Canvas/MTHDS instructions and the user's request.",
                    },
                },
                required: ["workflow_id"],
            },
        },
    },
];

export const TOOLS = [
    {
        type: "function",
        function: {
            name: "read_document",
            description:
                "Read the full text content of a document attached by the user. Always call this before answering questions about, summarising, or citing from a document.",
            parameters: {
                type: "object",
                properties: {
                    doc_id: {
                        type: "string",
                        description:
                            "The document ID to read (e.g. 'doc-0', 'doc-1')",
                    },
                },
                required: ["doc_id"],
            },
        },
    },
    {
        type: "function",
        function: {
            name: "find_in_document",
            description:
                "Search for specific strings inside a document — a Ctrl+F equivalent. Returns each match with surrounding context so you can locate and quote the exact text without reading the whole document. Matching is case-insensitive and whitespace-tolerant. Use this for targeted lookups (e.g. finding a clause title, party name, or a specific phrase) rather than reading the whole document.",
            parameters: {
                type: "object",
                properties: {
                    doc_id: {
                        type: "string",
                        description:
                            "The document ID to search (e.g. 'doc-0').",
                    },
                    query: {
                        type: "string",
                        description:
                            "The string to search for. Matching is case-insensitive and collapses runs of whitespace, so 'Section 4.2' matches 'section   4.2'.",
                    },
                    max_results: {
                        type: "integer",
                        description:
                            "Maximum number of matches to return (default 20). Use a smaller value for common terms.",
                    },
                    context_chars: {
                        type: "integer",
                        description:
                            "Characters of surrounding context to include on each side of a match (default 80).",
                    },
                },
                required: ["doc_id", "query"],
            },
        },
    },
    {
        type: "function",
        function: {
            name: "generate_docx",
            description:
                "Generate a Word (.docx) document from structured content. Use this when the user asks you to draft, create, or produce a legal document. Returns a download URL for the generated file.",
            parameters: {
                type: "object",
                properties: {
                    title: {
                        type: "string",
                        description:
                            "Document title (used as filename and heading)",
                    },
                    landscape: {
                        type: "boolean",
                        description:
                            "Set to true for landscape page orientation. Default is portrait.",
                    },
                    document_kind: {
                        type: "string",
                        enum: [
                            "contract",
                            "agreement",
                            "nda",
                            "amendment",
                            "engagement_letter",
                            "memo",
                            "letter",
                            "checklist",
                            "other",
                        ],
                        description:
                            "High-level document type. Use a contract-like value when the document is meant to be signed by parties.",
                    },
                    signature_required: {
                        type: "boolean",
                        description:
                            "Set to true for contracts/agreements that should include a signature block. Do not include the signature block in sections; the backend appends it.",
                    },
                    signature_language: {
                        type: "string",
                        enum: ["fr", "en"],
                        description:
                            "Language for the backend-generated signature table.",
                    },
                    signature_parties: {
                        type: "array",
                        items: { type: "string" },
                        description:
                            "Signing party names for the backend-generated signature table. Use placeholders such as [Partie A] or [Party A] if names are unknown.",
                    },
                    sections: {
                        type: "array",
                        description:
                            "List of document sections. Each section may contain a heading, prose content, or a table.",
                        items: {
                            type: "object",
                            properties: {
                                heading: {
                                    type: "string",
                                    description: "Optional section heading",
                                },
                                level: {
                                    type: "integer",
                                    description: "Heading level: 1, 2, or 3",
                                },
                                content: {
                                    type: "string",
                                    description:
                                        "Prose text content (paragraphs separated by double newlines)",
                                },
                                pageBreak: {
                                    type: "boolean",
                                    description:
                                        "Set to true to start this section on a new page. Use for contract signature pages.",
                                },
                                table: {
                                    type: "object",
                                    description:
                                        "Optional table to render in this section",
                                    properties: {
                                        headers: {
                                            type: "array",
                                            items: { type: "string" },
                                            description: "Column header labels",
                                        },
                                        rows: {
                                            type: "array",
                                            items: {
                                                type: "array",
                                                items: { type: "string" },
                                            },
                                            description:
                                                "Array of rows, each row is an array of cell strings matching the headers order",
                                        },
                                    },
                                    required: ["headers", "rows"],
                                },
                            },
                        },
                    },
                },
                required: ["title", "sections"],
            },
        },
    },
    {
        type: "function",
        function: {
            name: "edit_document",
            description:
                "Edit a user-attached .docx. Use operation='replace' for precise tracked substitutions, including local edits inside numbered clauses. Use operation='insert_list_item_after' to add a sibling item in an existing numbered/bulleted Word list, e.g. a new (b) after an existing (a); anchor find on text inside the existing item, not on the parent clause. Use operation='insert_after' for simple tracked additions after a plain anchor paragraph. Use operation='replace_clause_block' only for a true whole-clause rewrite including child paragraphs, not for small/local changes. Use operation='replace_signature_block' as a one-edit call to replace a final signature block with a backend-owned signature table. When deleting a numbered article/clause/section, delete the complete legal unit including its number/title/body/subparagraphs; do not leave an empty numbered paragraph. Use read_document first.",
            parameters: {
                type: "object",
                properties: {
                    doc_id: {
                        type: "string",
                        description: "Document slug (e.g. 'doc-0').",
                    },
                    edits: {
                        type: "array",
                        description: "List of tracked changes.",
                        items: {
                            type: "object",
                            properties: {
                                operation: {
                                    type: "string",
                                    enum: [
                                        "replace",
                                        "insert_after",
                                        "insert_list_item_after",
                                        "replace_signature_block",
                                        "replace_clause_block",
                                        "update_table_cells",
                                    ],
                                    description:
                                        "Default 'replace'. Use 'insert_list_item_after' alone for adding a sibling subparagraph/list item while preserving Word numbering; find must target text inside the existing sibling item, not the parent clause. Use 'insert_after' for simple plain-paragraph additions. Use 'replace_clause_block' alone for rewriting a full numbered clause. Use 'replace_signature_block' alone to replace the final contract signature block. update_table_cells is recognized but blocked in V1 unless a safe table operation is implemented.",
                                },
                                find: {
                                    type: "string",
                                    description:
                                        "Exact substring to replace. For small local edits, keep it as short as possible. For deleting a full numbered article/clause/section, include the complete paragraph or legal unit to remove, not only the words after the number.",
                                },
                                replace: {
                                    type: "string",
                                    description:
                                        "Replacement text. Empty string = pure deletion.",
                                },
                                insert_text: {
                                    type: "string",
                                    description:
                                        "Text to insert for operation='insert_after' or 'insert_list_item_after'. For insert_list_item_after, send one item body without '(b)' or manual numbering.",
                                },
                                context_before: {
                                    type: "string",
                                    description:
                                        "~40 chars immediately preceding `find`, used to disambiguate.",
                                },
                                context_after: {
                                    type: "string",
                                    description:
                                        "~40 chars immediately following `find`.",
                                },
                                reason: {
                                    type: "string",
                                    description:
                                        "Short explanation shown to the user on the card.",
                                },
                                signature_language: {
                                    type: "string",
                                    enum: ["fr", "en"],
                                    description:
                                        "Language for operation='replace_signature_block'. Defaults to 'fr'.",
                                },
                                signature_parties: {
                                    type: "array",
                                    items: { type: "string" },
                                    description:
                                        "Party labels for operation='replace_signature_block'. Defaults to [Partie A]/[Partie B] or [Party A]/[Party B]. Maximum 6.",
                                },
                                signature_fields: {
                                    type: "array",
                                    items: { type: "string" },
                                    description:
                                        "Field lines for operation='replace_signature_block'. Send the complete final list, e.g. ['Nom du représentant :', 'Qualité du représentant :', 'Date :', 'Titulaire du droit : X']. These are rendered inside one body cell per party, preserving the compact 2-row signature table.",
                                },
                            },
                        },
                    },
                },
                required: ["doc_id", "edits"],
            },
        },
    },
];

type ParsedCitation = {
    ref: number;
    doc_id: string;
    page: number | string;
    quote: string;
};

function normalizeCitation(raw: unknown): ParsedCitation | null {
    if (!raw || typeof raw !== "object") return null;
    const c = raw as Record<string, unknown>;
    const markerRef =
        typeof c.marker === "string"
            ? Number(c.marker.match(/^\[(\d+)\]$/)?.[1])
            : NaN;
    const ref =
        typeof c.ref === "number"
            ? c.ref
            : Number.isFinite(markerRef)
              ? markerRef
              : null;
    if (typeof ref !== "number" || typeof c.doc_id !== "string") return null;
    const quote = typeof c.quote === "string" ? c.quote : c.text;
    if (typeof quote !== "string" || !quote) return null;
    let page: number | string;
    if (typeof c.page === "number") {
        page = c.page;
    } else if (typeof c.page === "string" && /^\d+\s*-\s*\d+$/.test(c.page)) {
        page = c.page;
    } else {
        const n = parseInt(String(c.page ?? ""), 10);
        if (!Number.isFinite(n)) page = 1;
        else page = n;
    }
    return { ref, doc_id: c.doc_id, page, quote };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function resolveDoc(rawId: string, docIndex: DocIndex) {
    return docIndex[rawId];
}

/**
 * Resolve whatever identifier the model passed (`doc-N` slug, filename, or
 * document UUID) back to a chat-local doc label. Generated docs surface in
 * tool results with both `doc_id` (slug) and `document_id` (UUID), so the
 * model often picks the wrong one — without this fallback `read_document`
 * silently returns "not found" and the model gives up and re-generates.
 */
export function resolveDocLabel(
    rawId: string,
    docStore: DocStore,
    docIndex?: DocIndex,
): string | null {
    if (docStore.has(rawId)) return rawId;
    for (const [label, info] of docStore.entries()) {
        if (info.filename === rawId) return label;
    }
    if (docIndex) {
        for (const [label, info] of Object.entries(docIndex)) {
            if (info.document_id === rawId) return label;
        }
    }
    return null;
}

function citationReminder(docLabel: string, filename: string): string {
    return [
        `[Citation requirement for ${docLabel} ("${filename}")]:`,
        `If your final answer makes any factual claim from this document, include inline [N] markers and append a final <CITATIONS> JSON block.`,
        `Every citation entry for this document MUST use "doc_id": "${docLabel}".`,
        `Use this exact citation object shape: {"ref": 1, "doc_id": "${docLabel}", "page": 1, "quote": "exact verbatim text from the document"}.`,
        `Do not use "marker" or "text" keys in the citation block; use "ref" and "quote".`,
    ].join("\n");
}

/**
 * Append a tool-activity summary to the most recent assistant message so
 * the model can see what it just did (read / create / edit / workflow
 * applied) in the prior turn — otherwise it only sees its own prose and
 * forgets which docs it touched, which leads to e.g. re-generating a doc
 * that already exists.
 *
 * Doc references use the *current-turn* `doc_id` slug (looked up by
 * matching the event's stored `document_id` against this turn's freshly
 * built `docIndex`), since slugs are reassigned every turn and the old
 * slug from the prior turn would be meaningless. Falls back to filename
 * only if the doc is no longer in the index (deleted, scope changed).
 */
export async function enrichWithPriorEvents(
    messages: ChatMessage[],
    chatId: string | null | undefined,
    db: ReturnType<typeof createServerSupabase>,
    docIndex: DocIndex,
    priorAssistantContent?: unknown,
): Promise<ChatMessage[]> {
    if (!chatId) return messages;
    let content = priorAssistantContent;
    if (content === undefined) {
        const { data: rows } = await db
            .from("chat_messages")
            .select("content, created_at")
            .eq("chat_id", chatId)
            .eq("role", "assistant")
            .order("created_at", { ascending: false })
            .limit(1);
        const lastRow = rows?.[0] as { content?: unknown } | undefined;
        content = lastRow?.content;
    }
    if (!Array.isArray(content)) return messages;

    const slugByDocumentId = new Map<string, string>();
    for (const [slug, info] of Object.entries(docIndex)) {
        if (info.document_id) slugByDocumentId.set(info.document_id, slug);
    }
    const refFor = (documentId: unknown, filename: unknown) => {
        const slug =
            typeof documentId === "string"
                ? slugByDocumentId.get(documentId)
                : undefined;
        return slug ? `${slug} ("${filename}")` : `"${filename}"`;
    };

    const lines: string[] = [];
    for (const ev of content as Record<string, unknown>[]) {
        if (ev?.type === "doc_created") {
            lines.push(
                `- generate_docx → ${refFor(ev.document_id, ev.filename)}`,
            );
        } else if (ev?.type === "doc_edited") {
            lines.push(
                `- edit_document → ${refFor(ev.document_id, ev.filename)}`,
            );
        } else if (ev?.type === "doc_read") {
            lines.push(
                `- read_document → ${refFor(ev.document_id, ev.filename)}`,
            );
        } else if (ev?.type === "doc_replicated") {
            // The model needs to know what each copy resolved to so it
            // can call edit_document / read_document on them. Emit one
            // line per copy, all attributed back to the same source.
            const srcLabel =
                typeof ev.filename === "string" ? `"${ev.filename}"` : "";
            const copies = Array.isArray(ev.copies)
                ? (ev.copies as {
                      new_filename?: unknown;
                      document_id?: unknown;
                  }[])
                : [];
            for (const c of copies) {
                const ref = refFor(c.document_id, c.new_filename);
                lines.push(
                    srcLabel
                        ? `- replicate_document → ${ref} (copy of ${srcLabel})`
                        : `- replicate_document → ${ref}`,
                );
            }
        } else if (ev?.type === "workflow_applied") {
            lines.push(`- applied workflow: "${ev.title}"`);
        }
    }
    if (lines.length === 0) return messages;
    const summary = `\n\n[Tool activity in your previous turn]\n${lines.join("\n")}`;

    // Find the index of the last assistant message and attach the
    // summary there only.
    let lastAssistantIdx = -1;
    for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i].role === "assistant") {
            lastAssistantIdx = i;
            break;
        }
    }
    if (lastAssistantIdx < 0) return messages;
    const enriched = messages.slice();
    const target = enriched[lastAssistantIdx];
    enriched[lastAssistantIdx] = {
        ...target,
        content: (target.content ?? "") + summary,
    };
    return enriched;
}

export function buildMessages(
    messages: ChatMessage[],
    docAvailability: {
        doc_id: string;
        filename: string;
        folder_path?: string;
    }[],
    systemPromptExtra?: string,
    systemPromptLanguage: SystemPromptLanguage = "fr",
    docIndex?: DocIndex,
    structuredDocx = true,
) {
    const formatted: unknown[] = [];
    let systemContent = systemPromptForLanguage(systemPromptLanguage);
    const docxModePrompt = docxGenerationModePrompt(
        systemPromptLanguage,
        structuredDocx,
    );
    if (docxModePrompt) {
        systemContent += `\n\n${docxModePrompt}`;
    }

    if (systemPromptExtra) {
        systemContent += `\n\n${systemPromptExtra.trim()}`;
    }

    if (docAvailability.length) {
        systemContent +=
            systemPromptLanguage === "en"
                ? "\n\n---\nAVAILABLE DOCUMENTS:\n"
                : "\n\n---\nDOCUMENTS DISPONIBLES :\n";
        for (const doc of docAvailability) {
            const label = doc.folder_path
                ? `${doc.folder_path} / ${doc.filename}`
                : doc.filename;
            systemContent += `- ${doc.doc_id}: ${label}\n`;
        }
        systemContent +=
            systemPromptLanguage === "en"
                ? "\nYou do NOT retain document content between conversation turns. You MUST call read_document (or fetch_documents) at the start of every response that involves a document's content, even if you have read it in a previous turn. Failure to do so may produce hallucinated or stale content.\n---\n"
                : "\nTu ne conserves PAS le contenu des documents entre les tours de conversation. Tu DOIS appeler read_document (ou fetch_documents) au début de chaque réponse qui implique le contenu d'un document, même si tu l'as déjà lu lors d'un tour précédent. Sinon, tu risques de produire un contenu halluciné ou obsolète.\n---\n";
    }
    formatted.push({ role: "system", content: systemContent });

    // Map document_id (UUID) → current-turn doc_id slug, so when we
    // inline a user attachment we hand the model the same handle it
    // would use to call read_document / fetch_documents.
    const slugByDocumentId = new Map<string, string>();
    if (docIndex) {
        for (const [slug, info] of Object.entries(docIndex)) {
            if (info.document_id) slugByDocumentId.set(info.document_id, slug);
        }
    }

    for (const msg of messages) {
        let content = msg.content ?? "";
        if (msg.role === "user" && msg.workflow) {
            const marker = msg.workflow.type === "flow" ? "Canvas" : "Workflow";
            content = `[${marker}: ${msg.workflow.title} (id: ${msg.workflow.id})]\n\n${content}`;
        }
        if (msg.role === "user" && msg.files?.length) {
            const lines = msg.files.map((f) => {
                const slug = f.document_id
                    ? slugByDocumentId.get(f.document_id)
                    : undefined;
                return slug ? `- ${slug}: ${f.filename}` : `- ${f.filename}`;
            });
            content = `[The user attached the following document(s) to this message:\n${lines.join("\n")}]\n\n${content}`;
        }
        formatted.push({ role: msg.role, content });
    }
    return formatted;
}

export async function extractPdfText(buf: ArrayBuffer): Promise<string> {
    try {
        const pdfjsLib = await import(
            "pdfjs-dist/legacy/build/pdf.mjs" as string
        );
        const pdf = await (
            pdfjsLib as unknown as {
                getDocument: (opts: unknown) => {
                    promise: Promise<{
                        numPages: number;
                        getPage: (n: number) => Promise<{
                            getTextContent: () => Promise<{
                                items: { str?: string }[];
                            }>;
                        }>;
                    }>;
                };
            }
        ).getDocument({
            data: new Uint8Array(buf),
            standardFontDataUrl: STANDARD_FONT_DATA_URL,
        }).promise;
        const parts: string[] = [];
        for (let i = 1; i <= pdf.numPages; i++) {
            const page = await pdf.getPage(i);
            const textContent = await page.getTextContent();
            parts.push(
                `[Page ${i}]\n${textContent.items.map((it) => it.str ?? "").join(" ")}`,
            );
        }
        return parts.join("\n\n");
    } catch {
        return "";
    }
}

export async function generateDocx(
    title: string,
    sections: unknown[],
    userId: string,
    db: ReturnType<typeof createServerSupabase>,
    options?: GenerateDocxOptions,
): Promise<GenerateDocxResult> {
    try {
        const normalizedSections: GeneratedSection[] = Array.isArray(sections)
            ? (sections as GeneratedSection[])
            : [];
        const buf = await renderGeneratedDocxWithSafeDocx(
            title,
            normalizedSections,
            {
                landscape: options?.landscape,
                signatureBlock: {
                    enabled: options?.signatureRequired,
                    language: options?.signatureLanguage,
                    parties: options?.signatureParties,
                },
            },
        );
        const zip = await import("jszip");
        const packageZip = await zip.default.loadAsync(buf);
        for (const requiredPath of ["[Content_Types].xml", "word/document.xml", "word/_rels/document.xml.rels"]) {
            if (!packageZip.file(requiredPath)) {
                return {
                    error: `Generated DOCX is missing required package part: ${requiredPath}`,
                };
            }
        }
        const docId = crypto.randomUUID().replace(/-/g, "");
        const safeTitle =
            title.replace(/[^a-zA-Z0-9 -]/g, "").trim().slice(0, 64) ||
            "document";
        const filename = `${safeTitle}.docx`;
        const key = generatedDocKey(userId, docId, filename);

        await uploadFile(
            key,
            buf.buffer as ArrayBuffer,
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        );
        const downloadUrl = buildDownloadUrl(key, filename);

        const persisted = await persistGeneratedDocForProject({
            db,
            projectId: options?.projectId ?? null,
            userId,
            filename,
            storagePath: key,
            sizeBytes: Buffer.byteLength(buf),
        });
        if ("error" in persisted) return persisted;

        return {
            doc_id: docId,
            filename,
            download_url: downloadUrl,
            storage_path: key,
            document_id: persisted.document_id,
            version_id: persisted.version_id,
            version_number: persisted.version_number,
        };
    } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        return { error: `Failed to generate docx: ${msg}` };
    }
}

async function persistGeneratedDocForProject(params: {
    db: ReturnType<typeof createServerSupabase>;
    projectId: string | null;
    userId: string;
    filename: string;
    storagePath: string;
    sizeBytes: number;
}): Promise<
    | {
          document_id: string;
          version_id: string;
          version_number: number;
      }
    | { error: string }
> {
    const { db, projectId, userId, filename, storagePath, sizeBytes } = params;

    const { data: insertedDoc, error: insertDocErr } = await db
        .from("documents")
        .insert({
            project_id: projectId,
            filename,
            file_type: "docx",
            user_id: userId,
            size_bytes: sizeBytes,
            status: "ready",
        })
        .select("id")
        .single();
    if (insertDocErr || !insertedDoc?.id) {
        return {
            error:
                insertDocErr?.message ||
                "Failed to save generated document in project.",
        };
    }

    const { data: insertedVersion, error: versionErr } = await db
        .from("document_versions")
        .insert({
            document_id: insertedDoc.id,
            version_number: 1,
            storage_path: storagePath,
            source: "generated",
            display_name: filename,
        })
        .select("id")
        .single();
    if (versionErr || !insertedVersion?.id) {
        return {
            error:
                versionErr?.message ||
                "Failed to save generated document version.",
        };
    }

    const { error: currentVersionErr } = await db
        .from("documents")
        .update({ current_version_id: insertedVersion.id })
        .eq("id", insertedDoc.id);
    if (currentVersionErr) {
        return {
            error:
                currentVersionErr.message ||
                "Failed to mark generated version as current.",
        };
    }

    return {
        document_id: insertedDoc.id,
        version_id: insertedVersion.id,
        version_number: 1,
    };
}

export async function loadCurrentVersionBytes(
    documentId: string,
    db: ReturnType<typeof createServerSupabase>,
): Promise<{ bytes: Buffer; storage_path: string } | null> {
    const active = await loadActiveVersion(documentId, db);
    if (!active) return null;
    const raw = await downloadFile(active.storage_path);
    if (!raw) return null;
    return { bytes: Buffer.from(raw), storage_path: active.storage_path };
}

/**
 * Ensure the document has a document_versions row for the current upload.
 * Called before writing the first 'assistant_edit' row so the history is
 * complete. Idempotent.
 */
export async function runEditDocument(params: {
    documentId: string;
    userId: string;
    edits: EditInput[];
    db: ReturnType<typeof createServerSupabase>;
    /**
     * If provided, append these edits to the existing turn-scoped version
     * (overwrites the file at storagePath and reuses the document_versions
     * row) instead of creating a new version. Used to collapse multiple
     * edit_document tool calls within a single assistant turn into one
     * version.
     */
    reuseVersion?: {
        versionId: string;
        versionNumber: number;
        storagePath: string;
    };
}): Promise<
    | {
          ok: true;
          version_id: string;
          version_number: number;
          storage_path: string;
          download_url: string;
          annotations: EditAnnotation[];
          errors: { index: number; reason: string }[];
          edit_strategy?: string;
          planner_decision?: string;
          redline_stats?: {
              insertions: number;
              deletions: number;
              modifications: number;
          };
          blocked_reason?: string;
          structural_edit?: {
              type: "structural_edit";
              label: string;
              reason?: string;
          };
      }
    | { ok: false; error: string }
> {
    const { documentId, userId, edits, db, reuseVersion } = params;

    const { data: doc } = await db
        .from("documents")
        .select("id, filename")
        .eq("id", documentId)
        .single();
    if (!doc) return { ok: false, error: "Document not found." };

    const current = await loadCurrentVersionBytes(documentId, db);
    if (!current) return { ok: false, error: "Could not load document bytes." };

    console.info("[edit_document] run", {
        documentId,
        requested: edits.length,
        operations: edits.map((edit) => edit.operation ?? "replace"),
    });

    let editedBytes: Buffer;
    let changes: Awaited<ReturnType<typeof applyTrackedEdits>>["changes"];
    let errors: Awaited<ReturnType<typeof applyTrackedEdits>>["errors"];
    let structuralChange: Awaited<
        ReturnType<typeof applyTrackedEdits>
    >["structuralChange"];
    let editStrategy: Awaited<
        ReturnType<typeof applyTrackedEdits>
    >["editStrategy"];
    let plannerDecision: Awaited<
        ReturnType<typeof applyTrackedEdits>
    >["plannerDecision"];
    let redlineStats: Awaited<
        ReturnType<typeof applyTrackedEdits>
    >["redlineStats"];
    let blockedReason: Awaited<
        ReturnType<typeof applyTrackedEdits>
    >["blockedReason"];

    const hasListInsert = edits.some(
        (edit) => edit.operation === "insert_list_item_after",
    );
    const structuralSingleEditOperations = new Set([
        "insert_list_item_after",
        "replace_signature_block",
        "replace_clause_block",
    ]);
    if (
        edits.length > 1 &&
        edits.some((edit) =>
            structuralSingleEditOperations.has(edit.operation ?? "replace"),
        )
    ) {
        let workingBytes = current.bytes;
        changes = [];
        errors = [];
        const batches: EditInput[][] = [];
        let pendingPlainEdits: EditInput[] = [];
        const flushPlainEdits = () => {
            if (pendingPlainEdits.length > 0) {
                batches.push(pendingPlainEdits);
                pendingPlainEdits = [];
            }
        };
        for (const edit of edits) {
            const operation = edit.operation ?? "replace";
            if (structuralSingleEditOperations.has(operation)) {
                flushPlainEdits();
                batches.push([edit]);
            } else {
                pendingPlainEdits.push(edit);
            }
        }
        flushPlainEdits();
        for (const batch of batches) {
            const batchResult = await applyTrackedEdits(workingBytes, batch, {
                author: "Michelle",
            });
            if (batchResult.changes.length > 0 || batchResult.structuralChange) {
                workingBytes = batchResult.bytes;
            }
            changes.push(...batchResult.changes);
            errors.push(...batchResult.errors);
            structuralChange = batchResult.structuralChange ?? structuralChange;
            editStrategy = batchResult.editStrategy ?? editStrategy;
            plannerDecision = batchResult.plannerDecision ?? plannerDecision;
            redlineStats = batchResult.redlineStats ?? redlineStats;
            blockedReason = batchResult.blockedReason ?? blockedReason;
            if (batchResult.changes.length === 0 && !batchResult.structuralChange) {
                break;
            }
        }
        editedBytes = workingBytes;
        console.info("[edit_document] sequential mixed edit result", {
            documentId,
            batches: batches.map((batch) =>
                batch.map((edit) => edit.operation ?? "replace"),
            ),
            changes: changes.length,
            errors: errors.length,
            plannerDecision,
        });
    } else {
        const result = await applyTrackedEdits(current.bytes, edits, {
            author: "Michelle",
        });
        editedBytes = result.bytes;
        changes = result.changes;
        errors = result.errors;
        structuralChange = result.structuralChange;
        editStrategy = result.editStrategy;
        plannerDecision = result.plannerDecision;
        redlineStats = result.redlineStats;
        blockedReason = result.blockedReason;
    }

    if (changes.length === 0 && !structuralChange) {
        return {
            ok: false,
            error:
                errors[0]?.reason ??
                "No edits could be applied. Refine context_before/context_after and retry.",
        };
    }

    const ab = editedBytes.buffer.slice(
        editedBytes.byteOffset,
        editedBytes.byteOffset + editedBytes.byteLength,
    ) as ArrayBuffer;

    let versionRowId: string;
    let newPath: string;
    let nextVersionNumber: number;

    if (reuseVersion) {
        // Overwrite the existing turn version's file in place. The version
        // row, version_number, and current_version_id all already point here.
        newPath = reuseVersion.storagePath;
        versionRowId = reuseVersion.versionId;
        nextVersionNumber = reuseVersion.versionNumber;
        await uploadFile(
            newPath,
            ab,
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        );
    } else {
        const versionId = crypto.randomUUID().replace(/-/g, "");
        newPath = `documents/${userId}/${documentId}/edits/${versionId}.docx`;
        await uploadFile(
            newPath,
            ab,
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        );

        // Per-document sequential number for the new assistant_edit
        // version. The counter spans upload + user_upload + assistant_edit
        // so the original upload is V1 and the first assistant edit is V2.
        const { data: maxRow } = await db
            .from("document_versions")
            .select("version_number")
            .eq("document_id", documentId)
            .in("source", ["upload", "user_upload", "assistant_edit"])
            .order("version_number", { ascending: false, nullsFirst: false })
            .limit(1)
            .maybeSingle();
        nextVersionNumber =
            ((maxRow?.version_number as number | null) ?? 1) + 1;

        // Inherit the display name from the most recent prior version so
        // user-applied renames carry forward through further edits. Falls
        // back to the parent document's filename when no prior version has
        // a display name (e.g. the first assistant edit of a pre-existing
        // doc). We intentionally do NOT append "[Edited Vn]" — the version
        // number is surfaced separately as a tag in the UI.
        const { data: prevRow } = await db
            .from("document_versions")
            .select("display_name, created_at")
            .eq("document_id", documentId)
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle();
        const inheritedDisplayName =
            (prevRow?.display_name as string | null) ??
            (doc.filename as string | null) ??
            null;

        const { data: versionRow, error: verErr } = await db
            .from("document_versions")
            .insert({
                document_id: documentId,
                storage_path: newPath,
                source: "assistant_edit",
                version_number: nextVersionNumber,
                display_name: inheritedDisplayName,
            })
            .select("id")
            .single();
        if (verErr || !versionRow) {
            return { ok: false, error: "Failed to record document version." };
        }
        versionRowId = versionRow.id as string;
    }

    // Insert one row per tracked change. Structural edits produce a clean
    // document version directly, so they intentionally have no pending
    // Accept/Reject rows in document_edits.
    const editRows = changes.map((c) => ({
        document_id: documentId,
        version_id: versionRowId,
        change_id: c.id,
        del_w_id: c.delId ?? null,
        ins_w_id: c.insId ?? null,
        deleted_text: c.deletedText,
        inserted_text: c.insertedText,
        context_before: c.contextBefore ?? "",
        context_after: c.contextAfter ?? "",
        status: "pending" as const,
    }));
    let insertedEdits: {
        id: string;
        change_id: string;
        deleted_text: string;
        inserted_text: string;
        context_before: string | null;
        context_after: string | null;
    }[] = [];
    if (editRows.length > 0) {
        const { data, error: editsErr } = await db
            .from("document_edits")
            .insert(editRows)
            .select(
                "id, change_id, del_w_id, ins_w_id, deleted_text, inserted_text, context_before, context_after",
            );

        if (editsErr || !data) {
            return { ok: false, error: "Failed to record edits." };
        }
        insertedEdits = data;
    }

    await db
        .from("documents")
        .update({ current_version_id: versionRowId })
        .eq("id", documentId);

    const annotations: EditAnnotation[] = insertedEdits.map(
        (r: {
            id: string;
            change_id: string;
            deleted_text: string;
            inserted_text: string;
            context_before: string | null;
            context_after: string | null;
        }) => {
            const src = changes.find((c) => c.id === r.change_id);
            return {
                kind: "edit",
                edit_id: r.id,
                document_id: documentId,
                version_id: versionRowId,
                version_number: nextVersionNumber,
                change_id: r.change_id,
                del_w_id: src?.delId,
                ins_w_id: src?.insId,
                deleted_text: r.deleted_text ?? "",
                inserted_text: r.inserted_text ?? "",
                context_before: r.context_before ?? "",
                context_after: r.context_after ?? "",
                reason: src?.reason,
                status: "pending",
            };
        },
    );

    // Persistent, non-expiring permalink. The backend streams fresh bytes
    // on each request, so this URL stays valid as long as the file exists.
    const permalink = buildDownloadUrl(newPath, doc.filename as string);

    return {
        ok: true,
        version_id: versionRowId,
        version_number: nextVersionNumber,
        storage_path: newPath,
        download_url: permalink,
        annotations,
        errors,
        edit_strategy: editStrategy,
        planner_decision: plannerDecision,
        redline_stats: redlineStats,
        blocked_reason: blockedReason,
        structural_edit: structuralChange
            ? {
                  type: "structural_edit",
                  label: structuralChange.label,
                  reason: structuralChange.reason,
              }
            : undefined,
    };
}

// ---------------------------------------------------------------------------
// Tool dispatch
// ---------------------------------------------------------------------------

async function readDocumentContent(
    docLabel: string,
    docStore: DocStore,
    write: (s: string) => void,
    docIndex?: DocIndex,
    db?: ReturnType<typeof createServerSupabase>,
    opts?: { emitEvents?: boolean; turnReadState?: TurnReadState },
): Promise<{ content: string; alreadyRead: boolean }> {
    const emitEvents = opts?.emitEvents ?? true;
    console.log(`[read_document] called with docLabel="${docLabel}"`);
    const docInfo = docStore.get(docLabel);
    if (!docInfo) {
        console.log(
            `[read_document] MISS — docLabel "${docLabel}" not in docStore. Known labels:`,
            Array.from(docStore.keys()),
        );
        return { content: "Document not found.", alreadyRead: false };
    }
    console.log(
        `[read_document] docInfo: filename="${docInfo.filename}", file_type="${docInfo.file_type}", storage_path="${docInfo.storage_path}"`,
    );

    const documentId = docIndex?.[docLabel]?.document_id;
    const emitDocRead = () => {
        if (!emitEvents) return;
        write(
            `data: ${JSON.stringify({
                type: "doc_read",
                filename: docInfo.filename,
                document_id: documentId,
            })}\n\n`,
        );
    };
    if (emitEvents)
        write(
            `data: ${JSON.stringify({
                type: "doc_read_start",
                filename: docInfo.filename,
                document_id: documentId,
            })}\n\n`,
        );
    try {
        // Prefer the current tracked-changes version (if any) so read_document
        // reflects accepted/pending edits rather than the original upload.
        let raw: ArrayBuffer | null = null;
        let sourcePath = docInfo.storage_path;
        let activeVersion:
            | Awaited<ReturnType<typeof loadActiveVersion>>
            | null = null;
        if (documentId && db) {
            activeVersion = await loadActiveVersion(documentId, db);
            if (activeVersion) {
                sourcePath = activeVersion.storage_path;
            }
        }

        const readCacheKey = documentId
            ? `${documentId}:${activeVersion?.id ?? sourcePath}`
            : `${docLabel}:${sourcePath}`;
        if (opts?.turnReadState?.has(readCacheKey)) {
            const cached = opts.turnReadState.get(readCacheKey)!;
            console.info("[read_document] duplicate full read suppressed", {
                docLabel,
                filename: docInfo.filename,
                documentId,
                versionId: cached.versionId,
                versionNumber: cached.versionNumber,
                storagePath: cached.storagePath,
            });
            if (emitEvents) {
                write(
                    `data: ${JSON.stringify({
                        type: "doc_read",
                        filename: docInfo.filename,
                        document_id: documentId,
                    })}\n\n`,
                );
            }
            return {
                alreadyRead: true,
                content: JSON.stringify({
                    already_read: true,
                    doc_id: docLabel,
                    filename: docInfo.filename,
                    document_id: documentId,
                    version_id: cached.versionId ?? null,
                    version_number: cached.versionNumber ?? null,
                    message:
                        "This exact document version was already returned in full earlier in this assistant turn. Use that prior tool result already present in context. If you need a precise passage, call find_in_document with a targeted query instead of reading the full document again.",
                }),
            };
        }

        if (activeVersion) {
            raw = await downloadFile(activeVersion.storage_path);
            if (raw) {
                console.log(
                    `[read_document] using current version path="${sourcePath}" (bytes=${raw.byteLength})`,
                );
            } else {
                console.log(
                    `[read_document] active version download returned null for documentId="${documentId}", falling back to original storage_path`,
                );
            }
        } else if (documentId && db) {
            console.log(
                `[read_document] loadActiveVersion returned null for documentId="${documentId}", falling back to original storage_path`,
            );
        }
        if (!raw) {
            raw = await downloadFile(docInfo.storage_path);
            if (raw) {
                console.log(
                    `[read_document] fallback download from storage_path="${docInfo.storage_path}" (bytes=${raw.byteLength})`,
                );
            }
        }
        if (!raw) {
            console.log(
                `[read_document] FAILED to download any bytes for docLabel="${docLabel}" (tried path="${sourcePath}")`,
            );
            emitDocRead();
            return { content: "Document could not be read.", alreadyRead: false };
        }
        // Log the first 8 bytes so we can identify real file format regardless
        // of the declared file_type. Valid .docx starts with "PK\x03\x04"
        // (zip). Legacy .doc starts with "\xD0\xCF\x11\xE0" (OLE/CFB).
        // %PDF-1 is a PDF even if mislabeled. Truncated uploads show as all-zero.
        {
            const head = Buffer.from(raw).subarray(0, 8);
            const hex = head.toString("hex");
            const ascii = head.toString("binary").replace(/[^\x20-\x7e]/g, ".");
            console.log(
                `[read_document] magic bytes hex=${hex} ascii="${ascii}" for filename="${docInfo.filename}"`,
            );
        }
        let text: string;
        if (docInfo.file_type === "pdf") {
            text = await extractPdfText(raw);
            console.log(
                `[read_document] pdf extracted length=${text.length} for filename="${docInfo.filename}"`,
            );
        } else if (docInfo.file_type === "typ" || docInfo.file_type === "tex") {
            text = Buffer.from(raw).toString("utf8");
            console.log(
                `[read_document] typ text length=${text.length} for filename="${docInfo.filename}"`,
            );
        } else if (docInfo.file_type === "docx") {
            // Use the same flattening as the edit_document matcher so the
            // LLM sees exactly the characters it can anchor against.
            text = await extractDocxBodyText(Buffer.from(raw));
            console.log(
                `[read_document] docx extractDocxBodyText length=${text.length} for filename="${docInfo.filename}"`,
            );
            if (!text) {
                console.log(
                    `[read_document] docx accepted-view extractor returned empty, falling back to mammoth for filename="${docInfo.filename}"`,
                );
                const mammoth = await import("mammoth");
                const result = await mammoth.extractRawText({
                    buffer: Buffer.from(raw),
                });
                text = result.value;
                console.log(
                    `[read_document] docx mammoth fallback length=${text.length} for filename="${docInfo.filename}"`,
                );
            }
        } else {
            console.log(
                `[read_document] unknown file_type="${docInfo.file_type}" for filename="${docInfo.filename}", trying mammoth`,
            );
            const mammoth = await import("mammoth");
            const result = await mammoth.extractRawText({
                buffer: Buffer.from(raw),
            });
            text = result.value;
            console.log(
                `[read_document] mammoth length=${text.length} for filename="${docInfo.filename}"`,
            );
        }
        console.log(
            `[read_document] DONE filename="${docInfo.filename}" finalTextLength=${text.length} firstChars=${JSON.stringify(text.slice(0, 120))}`,
        );
        opts?.turnReadState?.set(readCacheKey, {
            docLabel,
            filename: docInfo.filename,
            documentId,
            versionId: activeVersion?.id ?? null,
            versionNumber: activeVersion?.version_number ?? null,
            storagePath: sourcePath,
        });
        emitDocRead();
        return { content: text, alreadyRead: false };
    } catch (err) {
        console.log(
            `[read_document] THREW for docLabel="${docLabel}" filename="${docInfo.filename}":`,
            err,
        );
        if (emitEvents)
            write(
                `data: ${JSON.stringify({ type: "doc_read", filename: docInfo.filename })}\n\n`,
            );
        return { content: "Document could not be read.", alreadyRead: false };
    }
}

/**
 * Build a whitespace-collapsed, lowercased copy of `text`, plus a map from
 * each character index in the normalized form back to the corresponding
 * index in the original text. Used by `findInDocumentContent` so matches
 * are tolerant of case + whitespace variance but can still return the
 * exact original excerpt.
 */
function normalizeWithMap(text: string): { norm: string; origIdx: number[] } {
    const norm: string[] = [];
    const origIdx: number[] = [];
    let prevSpace = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (/\s/.test(ch)) {
            if (!prevSpace) {
                norm.push(" ");
                origIdx.push(i);
                prevSpace = true;
            }
        } else {
            norm.push(ch.toLowerCase());
            origIdx.push(i);
            prevSpace = false;
        }
    }
    return { norm: norm.join(""), origIdx };
}

function normalizeQuery(q: string): string {
    return q.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Ctrl+F helper. Returns a JSON-serializable result with up to `maxResults`
 * hits, each containing the original-text excerpt plus surrounding context.
 */
async function findInDocumentContent(params: {
    docLabel: string;
    query: string;
    maxResults?: number;
    contextChars?: number;
    docStore: DocStore;
    write: (s: string) => void;
    docIndex?: DocIndex;
    db?: ReturnType<typeof createServerSupabase>;
}): Promise<string> {
    const {
        docLabel,
        query,
        maxResults = 20,
        contextChars = 80,
        docStore,
        write,
        docIndex,
        db,
    } = params;

    if (!query || !query.trim()) {
        return JSON.stringify({ ok: false, error: "Empty query." });
    }

    const docInfo = docStore.get(docLabel);
    if (!docInfo) {
        return JSON.stringify({
            ok: false,
            error: `Document '${docLabel}' not found.`,
        });
    }

    // Announce the search to the UI, then reuse readDocumentContent for its
    // fallbacks — but suppress its own doc_read events so the user only sees
    // the doc_find block (not a competing doc_read block for the same op).
    write(
        `data: ${JSON.stringify({
            type: "doc_find_start",
            filename: docInfo.filename,
            query,
        })}\n\n`,
    );
    console.info("[tool-budget] find_in_document_internal_scan", {
        docLabel,
        filename: docInfo.filename,
        queryChars: query.length,
        maxResults,
        contextChars,
    });

    const { content: text } = await readDocumentContent(
        docLabel,
        docStore,
        write,
        docIndex,
        db,
        { emitEvents: false },
    );
    if (!text || text === "Document could not be read.") {
        write(
            `data: ${JSON.stringify({
                type: "doc_find",
                filename: docInfo.filename,
                query,
                total_matches: 0,
            })}\n\n`,
        );
        return JSON.stringify({
            ok: false,
            filename: docInfo.filename,
            error: "Document could not be read.",
        });
    }

    const { norm, origIdx } = normalizeWithMap(text);
    const needle = normalizeQuery(query);
    if (!needle) {
        return JSON.stringify({
            ok: false,
            error: "Empty query after normalization.",
        });
    }

    type Hit = {
        index: number;
        excerpt: string;
        context: string;
    };
    const hits: Hit[] = [];
    let from = 0;
    while (from <= norm.length - needle.length && hits.length < maxResults) {
        const pos = norm.indexOf(needle, from);
        if (pos < 0) break;
        const endNormPos = pos + needle.length;
        const origStart = origIdx[pos] ?? 0;
        const origEnd =
            endNormPos - 1 < origIdx.length
                ? origIdx[endNormPos - 1] + 1
                : text.length;
        const ctxStart = Math.max(0, origStart - contextChars);
        const ctxEnd = Math.min(text.length, origEnd + contextChars);
        hits.push({
            index: hits.length,
            excerpt: text.slice(origStart, origEnd),
            context:
                (ctxStart > 0 ? "…" : "") +
                text.slice(ctxStart, ctxEnd).replace(/\s+/g, " ").trim() +
                (ctxEnd < text.length ? "…" : ""),
        });
        from = pos + Math.max(1, needle.length);
    }

    // Count total occurrences beyond the cap so the model knows whether to narrow the query.
    let totalMatches = hits.length;
    if (hits.length >= maxResults) {
        let probe = from;
        while (probe <= norm.length - needle.length) {
            const pos = norm.indexOf(needle, probe);
            if (pos < 0) break;
            totalMatches++;
            probe = pos + Math.max(1, needle.length);
        }
    }

    write(
        `data: ${JSON.stringify({
            type: "doc_find",
            filename: docInfo.filename,
            query,
            total_matches: totalMatches,
        })}\n\n`,
    );

    return JSON.stringify({
        ok: true,
        filename: docInfo.filename,
        query,
        total_matches: totalMatches,
        returned: hits.length,
        truncated: totalMatches > hits.length,
        hits,
    });
}

export type DocEditedResult = {
    filename: string;
    document_id: string;
    version_id: string;
    version_number: number | null;
    download_url: string;
    annotations: EditAnnotation[];
    structural_edit?: {
        type: "structural_edit";
        label: string;
        reason?: string;
    };
    edit_strategy?: string;
    planner_decision?: string;
    redline_stats?: {
        insertions: number;
        deletions: number;
        modifications: number;
    };
    blocked_reason?: string;
};

export type TurnEditState = Map<
    string,
    { versionId: string; versionNumber: number; storagePath: string }
>;

export type DocCreatedResult = {
    filename: string;
    download_url: string;
    document_id?: string;
    version_id?: string;
    version_number?: number | null;
};

export type DocReplicatedResult = {
    /** Filename of the source document being copied. */
    filename: string;
    /** How many copies were produced in this single tool call. */
    count: number;
    /** One entry per new copy. */
    copies: {
        new_filename: string;
        document_id: string;
        version_id: string;
    }[];
};

async function listCanvasWorkflowsForUser(
    userId: string,
    userEmail: string | null | undefined,
    db: ReturnType<typeof createServerSupabase>,
): Promise<{ id: string; title: string }[]> {
    const list = new Map<string, { id: string; title: string }>();
    const { data: owned } = await db
        .from("workflows")
        .select("id, title")
        .eq("user_id", userId)
        .eq("type", "flow")
        .order("updated_at", { ascending: false });
    for (const wf of owned ?? []) {
        list.set(wf.id, { id: wf.id, title: wf.title });
    }

    const normalizedEmail = (userEmail ?? "").trim().toLowerCase();
    if (normalizedEmail) {
        const { data: shares } = await db
            .from("workflow_shares")
            .select("workflow_id")
            .eq("shared_with_email", normalizedEmail);
        const sharedIds = [
            ...new Set((shares ?? []).map((share) => share.workflow_id)),
        ];
        if (sharedIds.length > 0) {
            const { data: shared } = await db
                .from("workflows")
                .select("id, title")
                .in("id", sharedIds)
                .eq("type", "flow");
            for (const wf of shared ?? []) {
                list.set(wf.id, { id: wf.id, title: wf.title });
            }
        }
    }
    return Array.from(list.values());
}

async function loadCanvasWorkflowForUser(
    workflowId: string,
    userId: string,
    userEmail: string | null | undefined,
    db: ReturnType<typeof createServerSupabase>,
) {
    const { data, error } = await db
        .from("workflows")
        .select("id, user_id, type, title, flow_config")
        .eq("id", workflowId)
        .single();
    if (error || !data || data.type !== "flow") return null;
    if (data.user_id === userId) return data;

    const normalizedEmail = (userEmail ?? "").trim().toLowerCase();
    if (!normalizedEmail) return null;
    const { data: share } = await db
        .from("workflow_shares")
        .select("id")
        .eq("workflow_id", workflowId)
        .eq("shared_with_email", normalizedEmail)
        .maybeSingle();
    return share ? data : null;
}

function canvasWorkflowRequestsDocx(
    flow: CanvasFlowConfigV1,
    userMessage: string,
): boolean {
    const textParts = [
        flow.pipelex_mthds ?? "",
        ...flow.steps.map((step) => {
            const config = (step.config ?? {}) as Record<string, unknown>;
            return [
                step.title ?? "",
                typeof config.prompt_md === "string" ? config.prompt_md : "",
                typeof config.text === "string" ? config.text : "",
            ].join("\n");
        }),
        userMessage,
    ];
    const text = textParts.join("\n").toLowerCase();
    if (
        /\b(no|not|without)\s+(docx|word)\b/.test(text) ||
        /\b(sans|pas de)\s+(docx|word)\b/.test(text) ||
        text.includes("ne pas générer de docx") ||
        text.includes("ne genere pas de docx")
    ) {
        return false;
    }
    return [
        /\bg[eé]n[eé]r(?:er|e|ation)\s+(?:un\s+|une\s+)?(?:docx|document word|word)\b/,
        /\bcr[eé]er\s+(?:un\s+|une\s+)?(?:docx|document word|word)\b/,
        /\bprodui(?:re|s)\s+(?:un\s+|une\s+)?(?:docx|document word|word)\b/,
        /\bexport(?:er|e|able)?\s+(?:en\s+)?(?:docx|word)\b/,
        /\bdownloadable\s+(?:word|docx)\b/,
        /\bgenerate\s+(?:a\s+)?(?:word|docx)\b/,
        /\bcreate\s+(?:a\s+)?(?:word|docx)\b/,
        /\bexport\s+(?:to\s+)?(?:word|docx)\b/,
        /\bdocx\b/,
        /\bword document\b/,
    ].some((pattern) => pattern.test(text));
}

function userExplicitlyDeclinesCanvasDocx(userMessage: string): boolean {
    const text = userMessage.toLowerCase();
    return (
        /\b(no|not|without)\s+(docx|word)\b/.test(text) ||
        /\b(sans|pas de)\s+(docx|word)\b/.test(text) ||
        text.includes("ne pas générer de docx") ||
        text.includes("ne genere pas de docx") ||
        text.includes("ne génère pas de docx")
    );
}

function normalizeEditInput(raw: Record<string, unknown>): EditInput {
    return {
        operation:
            raw.operation === "insert_after"
                ? "insert_after"
                : raw.operation === "insert_list_item_after"
                  ? "insert_list_item_after"
                : raw.operation === "replace_signature_block"
                  ? "replace_signature_block"
                : raw.operation === "replace_clause_block"
                  ? "replace_clause_block"
                : raw.operation === "update_table_cells"
                  ? "update_table_cells"
                : "replace",
        find: String(raw.find ?? ""),
        replace: String(raw.replace ?? ""),
        insert_text:
            typeof raw.insert_text === "string" ? raw.insert_text : undefined,
        context_before: String(raw.context_before ?? ""),
        context_after: String(raw.context_after ?? ""),
        reason: raw.reason ? String(raw.reason) : undefined,
        signature_language: raw.signature_language === "en" ? "en" : "fr",
        signature_parties: Array.isArray(raw.signature_parties)
            ? (raw.signature_parties as unknown[])
                  .map((party) => String(party ?? "").trim())
                  .filter(Boolean)
            : undefined,
        signature_fields: Array.isArray(raw.signature_fields)
            ? (raw.signature_fields as unknown[])
                  .map((field) => String(field ?? "").trim())
                  .filter(Boolean)
            : undefined,
    };
}

function extractJsonObject(text: string): Record<string, unknown> | null {
    const trimmed = text.trim();
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]?.trim();
    const candidate = fenced ?? trimmed;
    try {
        const parsed = JSON.parse(candidate);
        return parsed && typeof parsed === "object" && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : null;
    } catch {
        const start = candidate.indexOf("{");
        const end = candidate.lastIndexOf("}");
        if (start < 0 || end <= start) return null;
        try {
            const parsed = JSON.parse(candidate.slice(start, end + 1));
            return parsed && typeof parsed === "object" && !Array.isArray(parsed)
                ? (parsed as Record<string, unknown>)
                : null;
        } catch {
            return null;
        }
    }
}

function logDocxTwoPass(stage: string, payload: Record<string, unknown>): void {
    console.info(`[docx-two-pass] ${stage}`, payload);
}

function roughCharCount(value: unknown): number {
    if (typeof value === "string") return value.length;
    if (value == null) return 0;
    try {
        return JSON.stringify(value).length;
    } catch {
        return String(value).length;
    }
}

function diagnosticLog(event: string, payload: Record<string, unknown>) {
    const entry = {
        ts: new Date().toISOString(),
        event,
        ...payload,
    };
    const [family, phase] = event.split(":");
    console.info(phase ? `[${family}] ${phase}` : `[${event}]`, payload);
    try {
        const cwd = process.cwd();
        const rootDir =
            path.basename(cwd).toLowerCase() === "backend"
                ? path.resolve(cwd, "..")
                : cwd;
        const logsDir = path.join(rootDir, "logs");
        fs.mkdirSync(logsDir, { recursive: true });
        const day = entry.ts.slice(0, 10);
        fs.appendFileSync(
            path.join(logsDir, `docx-diagnostics-${day}.log`),
            `${JSON.stringify(entry)}\n`,
            "utf8",
        );
    } catch {
        // Diagnostics must never break chat execution.
    }
}

function toolName(tool: unknown): string | null {
    const fn = (tool as { function?: { name?: unknown } })?.function;
    return typeof fn?.name === "string" ? fn.name : null;
}

function toolSchemaChars(tools: unknown[]): number {
    return roughCharCount(tools);
}

function filterDocxTools(
    tools: unknown[],
    mode: DocxToolMode,
): unknown[] {
    if (mode === "both") return tools;
    return tools.filter((tool) => {
        const name = toolName(tool);
        if (name === "edit_document") return mode === "edit_only";
        if (name === "generate_docx") return mode === "generate_only";
        return true;
    });
}

function hasDocxDocument(docStore: DocStore): boolean {
    for (const doc of docStore.values()) {
        if (doc.file_type === "docx" || doc.file_type === "doc") return true;
        if (doc.filename.toLowerCase().endsWith(".docx")) return true;
    }
    return false;
}

function validateDocxToolMode(
    rawMode: unknown,
    docStore: DocStore,
): { mode: DocxToolMode; fallbackReason?: string } {
    const mode =
        rawMode === "edit_only" ||
        rawMode === "generate_only" ||
        rawMode === "both" ||
        rawMode === "neither"
            ? rawMode
            : "both";
    if (mode !== rawMode) {
        return { mode: "both", fallbackReason: "invalid_mode" };
    }
    if (mode === "edit_only" && !hasDocxDocument(docStore)) {
        return { mode: "both", fallbackReason: "edit_only_without_docx" };
    }
    return { mode };
}

async function routeDocxTools(params: {
    runId: string;
    enabled: boolean;
    charLimit: number;
    routerModel: string;
    selectedModel: string;
    latestUserMessage: string;
    docStore: DocStore;
    surface: "chat" | "project_chat";
    apiKeys?: import("./llm").UserApiKeys;
}): Promise<{
    mode: DocxToolMode;
    rawMode?: string;
    reason?: string;
    fallbackReason?: string;
    called: boolean;
    routerModel: string;
}> {
    const docs = Array.from(params.docStore.entries()).map(([doc_id, doc]) => ({
        doc_id,
        filename: doc.filename,
        file_type: doc.file_type,
    }));
    diagnosticLog("docx-router:start", {
        runId: params.runId,
        enabled: params.enabled,
        messageChars: params.latestUserMessage.length,
        limit: params.charLimit,
        selectedModel: params.selectedModel,
        routerModel: params.routerModel,
        surface: params.surface,
        documentCount: docs.length,
        documentTypes: Array.from(new Set(docs.map((doc) => doc.file_type))),
    });

    if (!params.enabled) {
        diagnosticLog("docx-router:result", {
            runId: params.runId,
            rawMode: null,
            validatedMode: "both",
            reason: "router disabled",
            fallbackReason: "disabled",
            rawChars: 0,
        });
        return {
            mode: "both",
            fallbackReason: "disabled",
            called: false,
            routerModel: params.routerModel,
        };
    }
    if (params.latestUserMessage.length > params.charLimit) {
        diagnosticLog("docx-router:result", {
            runId: params.runId,
            rawMode: null,
            validatedMode: "both",
            reason: "message over router limit",
            fallbackReason: "message_over_limit",
            rawChars: 0,
        });
        return {
            mode: "both",
            fallbackReason: "message_over_limit",
            called: false,
            routerModel: params.routerModel,
        };
    }

    const systemPrompt = `You are a router for Michelle's DOCX tools.
Return only compact JSON with: {"mode":"edit_only|generate_only|both|neither","reason":"short"}.
Choose edit_only when the user wants to modify an existing DOCX.
Choose generate_only when the user wants to create/draft a new DOCX.
Choose both when the user asks for both creation and modification, or the request is ambiguous.
Choose neither for analysis, summary, questions, or chat that does not create or edit a DOCX.
Do not decide legal content or DOCX operations.`;
    const user = JSON.stringify({
        last_user_message: params.latestUserMessage,
        surface: params.surface,
        documents: docs,
    });

    try {
        const raw = await completeText({
            model: params.routerModel,
            systemPrompt,
            user,
            maxTokens: 160,
            apiKeys: params.apiKeys,
        });
        const parsed = extractJsonObject(raw);
        const rawMode = String(parsed?.mode ?? "");
        const reason = String(parsed?.reason ?? "").slice(0, 240);
        const validated = validateDocxToolMode(rawMode, params.docStore);
        diagnosticLog("docx-router:result", {
            runId: params.runId,
            rawMode,
            validatedMode: validated.mode,
            reason,
            fallbackReason: validated.fallbackReason,
            rawChars: raw.length,
        });
        return {
            mode: validated.mode,
            rawMode,
            reason,
            fallbackReason: validated.fallbackReason,
            called: true,
            routerModel: params.routerModel,
        };
    } catch (err) {
        diagnosticLog("docx-router:failed", {
            runId: params.runId,
            error: err instanceof Error ? err.message : String(err),
        });
        return {
            mode: "both",
            fallbackReason: "router_error",
            called: true,
            routerModel: params.routerModel,
        };
    }
}

const DEFAULT_DOCX_TECHNICAL_PROMPT = `You are Michelle's DOCX technical edit planner.
Return only JSON. Do not write prose.
Choose the smallest safe DOCX operation.
If the user asks to add a sibling list item such as (b), (c), subparagraph, bullet, or item inside an existing clause, use insert_list_item_after and anchor find on distinctive text inside the existing sibling item, never on the parent clause.
Never include manual numbering such as (b), 1.2, or bullets in insert_text.
Use replace_clause_block only for a true full-clause rewrite.
If signature fields must change along with other text edits, include replace_signature_block as one edit in the same JSON plan; the backend will apply it as a separate batch.
If the target is ambiguous or unsafe, return unsupported_or_ambiguous with a short blocked_reason.`;

async function planDocxEditsWithTechnicalCall(params: {
    documentId: string;
    userRequest: string;
    requestedEdits: EditInput[];
    db: ReturnType<typeof createServerSupabase>;
    model: string;
    apiKeys?: import("./llm").UserApiKeys;
    technicalPrompt?: string;
}): Promise<{ edits: EditInput[]; diagnostics: Record<string, unknown> }> {
    const current = await loadCurrentVersionBytes(params.documentId, params.db);
    if (!current) {
        return {
            edits: [],
            diagnostics: { blocked_reason: "Could not load document bytes." },
        };
    }
    const preview = await buildDocxStructuralPreview(current.bytes, {
        edits: params.requestedEdits,
        maxParagraphs: 90,
    });
    const customPrompt = (params.technicalPrompt ?? "").trim().slice(0, 4000);
    logDocxTwoPass("technical_call_start", {
        documentId: params.documentId,
        model: params.model,
        requestedOperations: params.requestedEdits.map(
            (edit) => edit.operation ?? "replace",
        ),
        userRequestChars: params.userRequest.length,
        previewParagraphs: preview.paragraphs.length,
        previewTables: preview.tables.length,
        customPromptChars: customPrompt.length,
    });
    const systemPrompt = `${DEFAULT_DOCX_TECHNICAL_PROMPT}${
        customPrompt ? `\n\nAdditional user technical preferences:\n${customPrompt}` : ""
    }`;
    const user = JSON.stringify(
        {
            task: "Convert the user's DOCX edit intent into one safe technical edit plan.",
            user_request: params.userRequest,
            initial_model_edits: params.requestedEdits,
            structural_preview: preview,
            allowed_intents: [
                "small_replace",
                "insert_sibling_list_item",
                "replace_clause_block",
                "replace_signature_block",
                "insert_plain_paragraph_after",
                "unsupported_or_ambiguous",
            ],
            allowed_operations: [
                "replace",
                "insert_after",
                "insert_list_item_after",
                "replace_clause_block",
                "replace_signature_block",
                "unsupported_or_ambiguous",
            ],
            output_schema: {
                intent: "one allowed intent",
                edits: "array of edit_document edits, empty if unsupported",
                blocked_reason: "required when unsupported_or_ambiguous",
            },
        },
        null,
        2,
    );
    logDocxTwoPass("technical_call_budget", {
        documentId: params.documentId,
        systemPromptChars: systemPrompt.length,
        userPayloadChars: user.length,
        initialModelEditsChars: roughCharCount(params.requestedEdits),
        structuralPreviewChars: roughCharCount(preview),
    });
    const raw = await completeText({
        model: params.model,
        systemPrompt,
        user,
        maxTokens: 1800,
        apiKeys: params.apiKeys,
    });
    const parsed = extractJsonObject(raw);
    logDocxTwoPass("technical_call_response", {
        documentId: params.documentId,
        rawChars: raw.length,
        parsed: !!parsed,
        rawPreview: raw.slice(0, 600),
    });
    const intent = String(parsed?.intent ?? "");
    const blockedReason = String(parsed?.blocked_reason ?? "").trim();
    const rawEdits = Array.isArray(parsed?.edits) ? parsed.edits : [];
    if (intent === "unsupported_or_ambiguous" || rawEdits.length === 0) {
        logDocxTwoPass("blocked", {
            documentId: params.documentId,
            intent,
            reason:
                blockedReason ||
                "The DOCX technical planner could not identify a safe edit.",
        });
        return {
            edits: [],
            diagnostics: {
                intent,
                blocked_reason:
                    blockedReason ||
                    "The DOCX technical planner could not identify a safe edit.",
            },
        };
    }
    const edits = (rawEdits as Record<string, unknown>[]).map(normalizeEditInput);
    if (intent === "insert_sibling_list_item") {
        const hasListInsert = edits.some(
            (edit) => edit.operation === "insert_list_item_after",
        );
        const hasUnsafeClauseRewrite = edits.some(
            (edit) => edit.operation === "replace_clause_block",
        );
        if (hasListInsert && !hasUnsafeClauseRewrite) {
            return {
                edits,
                diagnostics: {
                    intent,
                    operations: edits.map((edit) => edit.operation ?? "replace"),
                    blocked_reason: blockedReason || undefined,
                },
            };
        }
        logDocxTwoPass("blocked", {
            documentId: params.documentId,
            intent,
            reason:
                "insert_sibling_list_item requires insert_list_item_after and must not use replace_clause_block",
            operations: edits.map((edit) => edit.operation ?? "replace"),
        });
        return {
            edits: [],
            diagnostics: {
                intent,
                blocked_reason:
                    "Inserting a sibling list item must use insert_list_item_after and must not use replace_clause_block.",
            },
        };
    }
    return {
        edits,
        diagnostics: {
            intent,
            operations: edits.map((edit) => edit.operation ?? "replace"),
            blocked_reason: blockedReason || undefined,
        },
    };
}

export async function runToolCalls(
    toolCalls: ToolCall[],
    docStore: DocStore,
    userId: string,
    db: ReturnType<typeof createServerSupabase>,
    write: (s: string) => void,
    userEmail?: string | null,
    workflowStore?: WorkflowStore,
    tabularStore?: TabularCellStore,
    docIndex?: DocIndex,
    turnEditState?: TurnEditState,
    turnReadState?: TurnReadState,
    projectId?: string | null,
    structuredDocx = true,
    docxEditMode: DocxEditMode = "standard",
    docxTechnicalPrompt?: string,
    latestUserMessage = "",
    model = DEFAULT_MAIN_MODEL,
    apiKeys?: import("./llm").UserApiKeys,
): Promise<{
    toolResults: unknown[];
    docsRead: { filename: string; document_id?: string }[];
    docsFound: { filename: string; query: string; total_matches: number }[];
    docsCreated: DocCreatedResult[];
    docsReplicated: DocReplicatedResult[];
    workflowsApplied: {
        workflow_id: string;
        title: string;
        workflow_type?: "assistant" | "flow";
    }[];
    docsEdited: DocEditedResult[];
}> {
    const toolResults: unknown[] = [];
    const docsRead: { filename: string; document_id?: string }[] = [];
    const docsFound: {
        filename: string;
        query: string;
        total_matches: number;
    }[] = [];
    const docsCreated: DocCreatedResult[] = [];
    const docsReplicated: DocReplicatedResult[] = [];
    const workflowsApplied: {
        workflow_id: string;
        title: string;
        workflow_type?: "assistant" | "flow";
    }[] = [];
    const docsEdited: DocEditedResult[] = [];

    console.info("[tool-budget] batch_start", {
        calls: toolCalls.map((tc) => tc.function.name),
        callCount: toolCalls.length,
        argumentChars: toolCalls.reduce(
            (sum, tc) => sum + (tc.function.arguments?.length ?? 0),
            0,
        ),
    });

    for (const tc of toolCalls) {
        let args: Record<string, unknown> = {};
        try {
            args = JSON.parse(tc.function.arguments || "{}");
        } catch {
            /* ignore */
        }

        if (tc.function.name === "read_document") {
            const rawDocId = args.doc_id as string;
            const docId =
                resolveDocLabel(rawDocId, docStore, docIndex) ?? rawDocId;
            const { content, alreadyRead } = await readDocumentContent(
                docId,
                docStore,
                write,
                docIndex,
                db,
                { turnReadState },
            );
            const filename = docStore.get(docId)?.filename;
            const documentId = docIndex?.[docId]?.document_id;
            if (filename && !alreadyRead)
                docsRead.push({ filename, document_id: documentId });
            const resultContent = filename
                ? alreadyRead
                    ? content
                    : `${citationReminder(docId, filename)}\n\n${content}`
                : content;
            console.info("[tool-budget] read_document_result", {
                docId,
                filename,
                documentId,
                alreadyRead,
                returnedChars: resultContent.length,
                rawContentChars: content.length,
            });
            toolResults.push({
                role: "tool",
                tool_call_id: tc.id,
                content: resultContent,
            });
        } else if (tc.function.name === "find_in_document") {
            const rawDocId = args.doc_id as string;
            const docId =
                resolveDocLabel(rawDocId, docStore, docIndex) ?? rawDocId;
            const query = (args.query as string) ?? "";
            const maxResults =
                typeof args.max_results === "number"
                    ? args.max_results
                    : undefined;
            const contextChars =
                typeof args.context_chars === "number"
                    ? args.context_chars
                    : undefined;
            const content = await findInDocumentContent({
                docLabel: docId,
                query,
                maxResults,
                contextChars,
                docStore,
                write,
                docIndex,
                db,
            });
            const filename = docStore.get(docId)?.filename;
            if (filename) {
                let totalMatches = 0;
                try {
                    const parsed = JSON.parse(content) as {
                        total_matches?: number;
                    };
                    totalMatches = parsed.total_matches ?? 0;
                } catch {
                    /* ignore — still record the find attempt */
                }
                docsFound.push({
                    filename,
                    query,
                    total_matches: totalMatches,
                });
                console.info("[tool-budget] find_in_document_result", {
                    docId,
                    filename,
                    queryChars: query.length,
                    totalMatches,
                    returnedChars: content.length,
                });
            }
            toolResults.push({ role: "tool", tool_call_id: tc.id, content });
        } else if (tc.function.name === "list_documents") {
            const list = Array.from(docStore.entries()).map(
                ([doc_id, info]) => ({
                    doc_id,
                    filename: info.filename,
                    file_type: info.file_type,
                }),
            );
            toolResults.push({
                role: "tool",
                tool_call_id: tc.id,
                content: JSON.stringify(list),
            });
        } else if (tc.function.name === "fetch_documents") {
            const rawDocIds = (args.doc_ids as string[]) ?? [];
            const docIds = rawDocIds.map(
                (id) => resolveDocLabel(id, docStore, docIndex) ?? id,
            );
            const parts: string[] = [];
            for (const docId of docIds) {
                const { content, alreadyRead } = await readDocumentContent(
                    docId,
                    docStore,
                    write,
                    docIndex,
                    db,
                    { turnReadState },
                );
                const filename = docStore.get(docId)?.filename ?? docId;
                parts.push(
                    alreadyRead
                        ? `--- ${filename} (${docId}) ---\n${content}`
                        : `--- ${filename} (${docId}) ---\n${citationReminder(docId, filename)}\n\n${content}`,
                );
                if (docStore.get(docId) && !alreadyRead) {
                    const documentId = docIndex?.[docId]?.document_id;
                    docsRead.push({ filename, document_id: documentId });
                }
            }
            toolResults.push({
                role: "tool",
                tool_call_id: tc.id,
                content: parts.join("\n\n"),
            });
            console.info("[tool-budget] fetch_documents_result", {
                requestedDocs: docIds.length,
                returnedChars: parts.join("\n\n").length,
            });
        } else if (tc.function.name === "list_workflows") {
            const list = workflowStore
                ? Array.from(workflowStore.entries()).map(([id, w]) => ({
                      id,
                      title: w.title,
                  }))
                : [];
            toolResults.push({
                role: "tool",
                tool_call_id: tc.id,
                content: JSON.stringify(list),
            });
        } else if (tc.function.name === "read_workflow") {
            const wfId = args.workflow_id as string;
            const wf = workflowStore?.get(wfId);
            if (wf) {
                write(
                    `data: ${JSON.stringify({ type: "workflow_applied", workflow_id: wfId, title: wf.title, workflow_type: "assistant" })}\n\n`,
                );
                workflowsApplied.push({
                    workflow_id: wfId,
                    title: wf.title,
                    workflow_type: "assistant",
                });
            }
            toolResults.push({
                role: "tool",
                tool_call_id: tc.id,
                content: wf ? wf.prompt_md : `Workflow '${wfId}' not found.`,
            });
        } else if (tc.function.name === "list_canvas_workflows") {
            const workflows = await listCanvasWorkflowsForUser(
                userId,
                userEmail,
                db,
            );
            toolResults.push({
                role: "tool",
                tool_call_id: tc.id,
                content: JSON.stringify(workflows),
            });
        } else if (tc.function.name === "run_canvas_workflow") {
            const workflowId = String(args.workflow_id ?? "").trim();
            const wf = workflowId
                ? await loadCanvasWorkflowForUser(
                      workflowId,
                      userId,
                      userEmail,
                      db,
                  )
                : null;
            if (!wf || !isCanvasFlowConfigV1(wf.flow_config)) {
                toolResults.push({
                    role: "tool",
                    tool_call_id: tc.id,
                    content: `Canvas workflow '${workflowId}' not found or invalid.`,
                });
                continue;
            }

            const rawDocIds = Array.isArray(args.doc_ids)
                ? (args.doc_ids as unknown[])
                      .map((id) => String(id ?? "").trim())
                      .filter(Boolean)
                : [];
            const selectedDocLabels =
                rawDocIds.length > 0 ? rawDocIds : Object.keys(docStore);
            const docParts: string[] = [];
            const workflowRunDocumentIds: string[] = [];
            for (const rawDocId of selectedDocLabels) {
                const docId =
                    resolveDocLabel(rawDocId, docStore, docIndex) ?? rawDocId;
                if (!docStore.has(docId)) continue;
                const { content, alreadyRead } = await readDocumentContent(
                    docId,
                    docStore,
                    write,
                    docIndex,
                    db,
                    { turnReadState },
                );
                const filename = docStore.get(docId)?.filename ?? docId;
                const indexedDocumentId = docIndex?.[docId]?.document_id;
                if (indexedDocumentId) {
                    workflowRunDocumentIds.push(indexedDocumentId);
                }
                docParts.push(`--- ${filename} ---\n\n${content}`);
                if (!alreadyRead) {
                    docsRead.push({
                        filename,
                        document_id: docIndex?.[docId]?.document_id,
                    });
                }
            }

            const needsDocuments = wf.flow_config.steps.some(
                (step) => step.type === "documents",
            );
            if (needsDocuments && docParts.length === 0) {
                toolResults.push({
                    role: "tool",
                    tool_call_id: tc.id,
                    content:
                        "This Canvas workflow requires documents, but no readable documents are available in the current chat.",
                });
                continue;
            }

            const inputs: Record<string, string> = {
                documents: docParts.join("\n\n"),
            };
            const selection =
                typeof args.selection === "string" ? args.selection.trim() : "";
            if (selection) {
                inputs.selection = selection;
                inputs.analyse = selection;
                inputs.user_selection = selection;
            }
            for (const [key, value] of Object.entries(args)) {
                const name = normalizeCanvasVarName(key);
                if (!name || typeof value !== "string") continue;
                inputs[name] = value;
            }

            const openaiApiKey =
                apiKeys?.openai?.trim() || process.env.OPENAI_API_KEY?.trim() || "";
            write(
                `data: ${JSON.stringify({ type: "workflow_applied", workflow_id: wf.id, title: wf.title, workflow_type: "flow" })}\n\n`,
            );
            workflowsApplied.push({
                workflow_id: wf.id,
                title: wf.title,
                workflow_type: "flow",
            });
            const shouldGenerateDocx = userExplicitlyDeclinesCanvasDocx(
                latestUserMessage,
            )
                ? false
                : args.generate_docx === true ||
                  canvasWorkflowRequestsDocx(
                      wf.flow_config,
                      latestUserMessage,
                  );
            const workflowRunInputs = {
                document_ids: Array.from(new Set(workflowRunDocumentIds)),
                project_id: projectId ?? null,
                launched_from: "chat",
                generate_docx: shouldGenerateDocx,
                variables: inputs,
            };
            let workflowRunId: string | null = null;
            const { data: createdRun, error: createRunError } = await db
                .from("workflow_runs")
                .insert({
                    workflow_id: wf.id,
                    user_id: userId,
                    project_id: projectId ?? null,
                    model: "pipelex:$writing-factual-cheap",
                    status: "running",
                    inputs: workflowRunInputs,
                    outputs: {},
                })
                .select("id")
                .single();
            if (createRunError || !createdRun?.id) {
                console.warn("[chat-canvas-run] create_failed", {
                    workflow_id: wf.id,
                    user_id: userId,
                    error: createRunError?.message,
                });
            } else {
                workflowRunId = createdRun.id as string;
            }

            let executed: Awaited<
                ReturnType<typeof executePipelexCanvasWorkflow>
            >;
            try {
                executed = await executePipelexCanvasWorkflow({
                    db,
                    userId,
                    userEmail,
                    projectId: projectId ?? null,
                    workflowId: wf.id,
                    workflowTitle: wf.title,
                    flow: wf.flow_config,
                    inputs,
                    openaiApiKey,
                    generateDocx: shouldGenerateDocx,
                    docxTemplate: await loadDocxAnalysisTemplate(
                        db,
                        userId,
                        wf.flow_config.docx_template_id,
                    ),
                    runId: workflowRunId ?? undefined,
                    onEvent: (event) => {
                        write(`data: ${JSON.stringify(event)}\n\n`);
                    },
                });
            } catch (error) {
                if (workflowRunId) {
                    await db
                        .from("workflow_runs")
                        .update({
                            status: "failed",
                            outputs: {
                                error:
                                    error instanceof Error
                                        ? error.message
                                        : String(error),
                            },
                            updated_at: new Date().toISOString(),
                        })
                        .eq("id", workflowRunId)
                        .eq("user_id", userId);
                }
                throw error;
            }
            if (workflowRunId) {
                await db
                    .from("workflow_runs")
                    .update({
                        status: "completed",
                        outputs: executed.outputs,
                        updated_at: new Date().toISOString(),
                    })
                    .eq("id", workflowRunId)
                    .eq("user_id", userId);
            }
            if (executed.docx) {
                docsCreated.push({
                    filename: executed.docx.filename,
                    download_url: executed.docx.download_url,
                    document_id: executed.docx.document_id,
                    version_id: executed.docx.version_id,
                    version_number: executed.docx.version_number,
                });
                write(
                    `data: ${JSON.stringify({ type: "doc_created", ...executed.docx })}\n\n`,
                );
            }
            toolResults.push({
                role: "tool",
                tool_call_id: tc.id,
                content: JSON.stringify({
                    workflow_id: wf.id,
                    title: wf.title,
                    final: executed.finalText,
                    docx: executed.docx,
                    html: executed.html,
                }),
            });
        } else if (tc.function.name === "read_table_cells" && tabularStore) {
            const colIndices = args.col_indices as number[] | undefined;
            const rowIndices = args.row_indices as number[] | undefined;

            const filteredCols = colIndices?.length
                ? tabularStore.columns.filter((_, i) => colIndices.includes(i))
                : tabularStore.columns;
            const filteredDocs = rowIndices?.length
                ? tabularStore.documents.filter((_, i) =>
                      rowIndices.includes(i),
                  )
                : tabularStore.documents;

            const label = `${filteredCols.length} ${filteredCols.length === 1 ? "column" : "columns"} × ${filteredDocs.length} ${filteredDocs.length === 1 ? "row" : "rows"}`;
            write(
                `data: ${JSON.stringify({ type: "doc_read_start", filename: label })}\n\n`,
            );

            const lines: string[] = [];
            for (const col of filteredCols) {
                const colPos = tabularStore.columns.findIndex(
                    (c) => c.index === col.index,
                );
                for (const doc of filteredDocs) {
                    const rowPos = tabularStore.documents.findIndex(
                        (d) => d.id === doc.id,
                    );
                    const cell = tabularStore.cells.get(
                        `${col.index}:${doc.id}`,
                    );
                    lines.push(
                        `[COL:${colPos} "${col.name}" | ROW:${rowPos} "${doc.filename}"]`,
                    );
                    if (cell?.summary) {
                        lines.push(`Summary: ${cell.summary}`);
                        if (cell.flag) lines.push(`Flag: ${cell.flag}`);
                        if (cell.reasoning)
                            lines.push(`Reasoning: ${cell.reasoning}`);
                    } else {
                        lines.push(`(not yet generated)`);
                    }
                    lines.push("");
                }
            }

            write(
                `data: ${JSON.stringify({ type: "doc_read", filename: label })}\n\n`,
            );
            docsRead.push({ filename: label });
            toolResults.push({
                role: "tool",
                tool_call_id: tc.id,
                content: lines.join("\n") || "No cells found.",
            });
        } else if (tc.function.name === "edit_document" && docIndex) {
            const rawDocId = args.doc_id as string;
            const editsRaw = args.edits as unknown[] | undefined;
            const docId =
                resolveDocLabel(rawDocId, docStore, docIndex) ?? rawDocId;
            const docInfo = docStore.get(docId);
            const indexed = docIndex?.[docId];

            const emitEditError = (
                filename: string,
                documentId: string,
                error: string,
            ) => {
                // Surface the failure as a failed "Edited" block in the UI
                // (start → done-with-error) so it matches the shape the
                // success/late-failure paths already use.
                write(
                    `data: ${JSON.stringify({
                        type: "doc_edited_start",
                        filename,
                    })}\n\n`,
                );
                write(
                    `data: ${JSON.stringify({
                        type: "doc_edited",
                        filename,
                        document_id: documentId,
                        version_id: "",
                        download_url: "",
                        annotations: [],
                        error,
                    })}\n\n`,
                );
            };

            if (!docInfo || !indexed) {
                const err = `Document '${docId}' not found in this chat's attachments.`;
                emitEditError(docId, indexed?.document_id ?? "", err);
                toolResults.push({
                    role: "tool",
                    tool_call_id: tc.id,
                    content: JSON.stringify({ error: err }),
                });
            } else if (!Array.isArray(editsRaw) || editsRaw.length === 0) {
                const err = "edits array is required and must not be empty.";
                emitEditError(docInfo.filename, indexed.document_id, err);
                toolResults.push({
                    role: "tool",
                    tool_call_id: tc.id,
                    content: JSON.stringify({ error: err }),
                });
            } else if (docInfo.file_type !== "docx") {
                const err = "edit_document only supports .docx files.";
                emitEditError(docInfo.filename, indexed.document_id, err);
                toolResults.push({
                    role: "tool",
                    tool_call_id: tc.id,
                    content: JSON.stringify({ error: err }),
                });
            } else if (
                docxEditMode === "two_pass" &&
                turnEditState?.has(indexed.document_id)
            ) {
                const existing = turnEditState.get(indexed.document_id)!;
                const err =
                    "This DOCX was already edited successfully in this assistant turn. Do not call edit_document again; read the current version and summarize the applied changes.";
                console.warn("[edit_document] duplicate edit blocked", {
                    documentId: indexed.document_id,
                    filename: docInfo.filename,
                    docxEditMode,
                    versionId: existing.versionId,
                    versionNumber: existing.versionNumber,
                });
                toolResults.push({
                    role: "tool",
                    tool_call_id: tc.id,
                    content: JSON.stringify({
                        ok: false,
                        error: err,
                        already_edited: true,
                        document_id: indexed.document_id,
                        version_id: existing.versionId,
                        version_number: existing.versionNumber,
                    }),
                });
            } else {
                write(
                    `data: ${JSON.stringify({
                        type: "doc_edited_start",
                        filename: docInfo.filename,
                    })}\n\n`,
                );
                let edits: EditInput[] = (
                    editsRaw as Record<string, unknown>[]
                ).map(normalizeEditInput);
                let twoPassDiagnostics: Record<string, unknown> | undefined;
                console.info("[edit_document] mode", {
                    documentId: indexed.document_id,
                    filename: docInfo.filename,
                    docxEditMode,
                    initialOperations: edits.map(
                        (edit) => edit.operation ?? "replace",
                    ),
                });
                if (docxEditMode === "two_pass") {
                    try {
                        const planned = await planDocxEditsWithTechnicalCall({
                            documentId: indexed.document_id,
                            userRequest: latestUserMessage,
                            requestedEdits: edits,
                            db,
                            model,
                            apiKeys,
                            technicalPrompt: docxTechnicalPrompt,
                        });
                        edits = planned.edits;
                        twoPassDiagnostics = planned.diagnostics;
                        logDocxTwoPass("technical_plan_selected", {
                            documentId: indexed.document_id,
                            filename: docInfo.filename,
                            finalOperations: edits.map(
                                (edit) => edit.operation ?? "replace",
                            ),
                            ...twoPassDiagnostics,
                        });
                    } catch (error) {
                        const err =
                            error instanceof Error ? error.message : String(error);
                        console.warn("[edit_document] two_pass planning failed", {
                            documentId: indexed.document_id,
                            error: err,
                        });
                        edits = [];
                        twoPassDiagnostics = {
                            blocked_reason: `DOCX two-pass technical planning failed: ${err}`,
                        };
                    }
                }
                if (docxEditMode === "two_pass" && edits.length === 0) {
                    const err =
                        typeof twoPassDiagnostics?.blocked_reason === "string"
                            ? twoPassDiagnostics.blocked_reason
                            : "DOCX two-pass technical planning blocked this edit.";
                    logDocxTwoPass("blocked_before_apply", {
                        documentId: indexed.document_id,
                        filename: docInfo.filename,
                        reason: err,
                    });
                    write(
                        `data: ${JSON.stringify({
                            type: "doc_edited",
                            filename: docInfo.filename,
                            document_id: indexed.document_id,
                            version_id: "",
                            download_url: "",
                            annotations: [],
                            error: err,
                        })}\n\n`,
                    );
                    toolResults.push({
                        role: "tool",
                        tool_call_id: tc.id,
                        content: JSON.stringify({
                            ok: false,
                            error: err,
                            docx_edit_mode: docxEditMode,
                            two_pass: twoPassDiagnostics,
                        }),
                    });
                    continue;
                }
                const hasStructuralEdit = edits.some(
                    (edit) =>
                        edit.operation === "replace_signature_block" ||
                        edit.operation === "replace_clause_block" ||
                        edit.operation === "insert_list_item_after",
                );
                const reuseVersion = hasStructuralEdit
                    ? undefined
                    : turnEditState?.get(indexed.document_id);
                const result = await runEditDocument({
                    documentId: indexed.document_id,
                    userId,
                    edits,
                    db,
                    reuseVersion,
                });
                console.info("[edit_document] result", {
                    documentId: indexed.document_id,
                    filename: docInfo.filename,
                    docxEditMode,
                    ok: result.ok,
                    operations: edits.map((edit) => edit.operation ?? "replace"),
                    twoPassIntent: twoPassDiagnostics?.intent,
                    twoPassBlockedReason: twoPassDiagnostics?.blocked_reason,
                    editStrategy: result.ok ? result.edit_strategy : undefined,
                    plannerDecision: result.ok ? result.planner_decision : undefined,
                    error: result.ok ? undefined : result.error,
                });

                if (result.ok) {
                    for (const key of Array.from(turnReadState?.keys() ?? [])) {
                        if (key.startsWith(`${indexed.document_id}:`)) {
                            turnReadState?.delete(key);
                        }
                    }
                    turnEditState?.set(indexed.document_id, {
                        versionId: result.version_id,
                        versionNumber: result.version_number,
                        storagePath: result.storage_path,
                    });
                    // Keep the chat-local doc label pointed at the latest
                    // edited version so any follow-up read_document call in
                    // the same assistant turn reads and cites the same bytes.
                    if (docIndex[docId]) {
                        docIndex[docId] = {
                            ...docIndex[docId],
                            version_id: result.version_id,
                            version_number: result.version_number,
                        };
                    }
                    const currentDocStore = docStore.get(docId);
                    if (currentDocStore) {
                        docStore.set(docId, {
                            ...currentDocStore,
                            storage_path: result.storage_path,
                        });
                    }
                    const payload: DocEditedResult = {
                        filename: docInfo.filename,
                        document_id: indexed.document_id,
                        version_id: result.version_id,
                        version_number: result.version_number,
                        download_url: result.download_url,
                        annotations: result.annotations,
                        structural_edit: result.structural_edit,
                        edit_strategy: result.edit_strategy,
                        planner_decision: result.planner_decision,
                        redline_stats: result.redline_stats,
                        blocked_reason: result.blocked_reason,
                    };
                    docsEdited.push(payload);
                    write(
                        `data: ${JSON.stringify({
                            type: "doc_edited",
                            ...payload,
                        })}\n\n`,
                    );
                    toolResults.push({
                        role: "tool",
                        tool_call_id: tc.id,
                        content: JSON.stringify({
                            ok: true,
                            doc_id: docId,
                            document_id: indexed.document_id,
                            version_id: result.version_id,
                            version_number: result.version_number,
                            applied: result.annotations.length,
                            structural_edit: result.structural_edit,
                            edit_strategy: result.edit_strategy,
                            planner_decision: result.planner_decision,
                            redline_stats: result.redline_stats,
                            docx_edit_mode: docxEditMode,
                            two_pass: twoPassDiagnostics,
                            errors: result.errors,
                        }),
                    });
                } else {
                    write(
                        `data: ${JSON.stringify({
                            type: "doc_edited",
                            filename: docInfo.filename,
                            document_id: indexed.document_id,
                            version_id: "",
                            download_url: "",
                            annotations: [],
                            error: result.error,
                        })}\n\n`,
                    );
                    toolResults.push({
                        role: "tool",
                        tool_call_id: tc.id,
                        content: JSON.stringify({
                            ok: false,
                            error: result.error,
                        }),
                    });
                }
            }
        } else if (tc.function.name === "replicate_document" && docIndex) {
            const rawDocId = args.doc_id as string;
            const requestedFilename =
                typeof args.new_filename === "string" &&
                args.new_filename.trim()
                    ? args.new_filename.trim()
                    : null;
            const requestedCount =
                typeof args.count === "number" && Number.isFinite(args.count)
                    ? Math.max(1, Math.min(20, Math.floor(args.count)))
                    : 1;
            const sourceLabel =
                resolveDocLabel(rawDocId, docStore, docIndex) ?? rawDocId;
            const sourceInfo = docStore.get(sourceLabel);
            const sourceIndexed = docIndex[sourceLabel];
            const sourceFilename = sourceInfo?.filename ?? rawDocId;

            write(
                `data: ${JSON.stringify({
                    type: "doc_replicate_start",
                    filename: sourceFilename,
                    count: requestedCount,
                })}\n\n`,
            );

            const fail = (error: string) => {
                write(
                    `data: ${JSON.stringify({
                        type: "doc_replicated",
                        filename: sourceFilename,
                        count: requestedCount,
                        copies: [],
                        error,
                    })}\n\n`,
                );
                toolResults.push({
                    role: "tool",
                    tool_call_id: tc.id,
                    content: JSON.stringify({ ok: false, error }),
                });
            };

            if (!sourceInfo || !sourceIndexed) {
                fail(`Document '${rawDocId}' not found in this project.`);
            } else if (!projectId) {
                fail("replicate_document is only available in project chats.");
            } else {
                try {
                    // Pull the active version once — every copy gets the
                    // same starting bytes (with any accepted tracked
                    // changes rolled in), no point re-fetching per copy.
                    const active = await loadActiveVersion(
                        sourceIndexed.document_id,
                        db,
                    );
                    const sourcePath =
                        active?.storage_path ?? sourceInfo.storage_path;
                    const sourcePdfPath = active?.pdf_storage_path ?? null;
                    const raw = await downloadFile(sourcePath);
                    const pdfBytes = sourcePdfPath
                        ? await downloadFile(sourcePdfPath)
                        : null;
                    if (!raw) {
                        fail(
                            "Could not read the source document's bytes from storage.",
                        );
                    } else {
                        // Build N filenames. With count=1 keep the
                        // pre-existing "(copy)" suffix; with count>1 use
                        // numbered "(1)", "(2)" suffixes.
                        const srcExt =
                            sourceInfo.filename.match(/\.[^./\\]+$/)?.[0] ?? "";
                        const baseStem = (() => {
                            if (requestedFilename) {
                                return requestedFilename.replace(
                                    /\.[^./\\]+$/,
                                    "",
                                );
                            }
                            return sourceInfo.filename.replace(
                                /\.[^./\\]+$/,
                                "",
                            );
                        })();
                        const filenames: string[] = [];
                        for (let n = 1; n <= requestedCount; n++) {
                            const suffix =
                                requestedCount === 1
                                    ? requestedFilename
                                        ? ""
                                        : " (copy)"
                                    : ` (${n})`;
                            filenames.push(`${baseStem}${suffix}${srcExt}`);
                        }

                        // Bulk insert N documents in one round-trip.
                        const docRows = filenames.map((fn) => ({
                            project_id: projectId,
                            user_id: userId,
                            filename: fn,
                            file_type: sourceInfo.file_type,
                            size_bytes: raw.byteLength,
                            status: "ready",
                        }));
                        const { data: insertedDocs, error: docErr } = await db
                            .from("documents")
                            .insert(docRows)
                            .select("id, filename");
                        if (
                            docErr ||
                            !insertedDocs ||
                            insertedDocs.length === 0
                        ) {
                            fail(
                                `Failed to record replicated documents: ${docErr?.message ?? "unknown"}`,
                            );
                        } else {
                            // Preserve the request order so each row pairs
                            // with the right filename. Supabase returns
                            // inserted rows in the same order as the
                            // payload.
                            const newDocs = insertedDocs as {
                                id: string;
                                filename: string;
                            }[];
                            const contentType =
                                sourceInfo.file_type === "pdf"
                                    ? "application/pdf"
                                    : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

                            // Parallel uploads: the doc bytes (and PDF
                            // rendition if any) for every new copy.
                            const uploadJobs: Promise<unknown>[] = [];
                            const newKeys: string[] = [];
                            const newPdfKeys: (string | null)[] = [];
                            for (const d of newDocs) {
                                const key = storageKey(
                                    userId,
                                    d.id,
                                    d.filename,
                                );
                                newKeys.push(key);
                                uploadJobs.push(
                                    uploadFile(key, raw, contentType),
                                );
                                if (pdfBytes) {
                                    const pdfKey = convertedPdfKey(
                                        userId,
                                        d.id,
                                    );
                                    newPdfKeys.push(pdfKey);
                                    uploadJobs.push(
                                        uploadFile(
                                            pdfKey,
                                            pdfBytes,
                                            "application/pdf",
                                        ),
                                    );
                                } else {
                                    newPdfKeys.push(null);
                                }
                            }
                            await Promise.all(uploadJobs);

                            // Bulk insert N versions in one round-trip.
                            const versionRows = newDocs.map((d, idx) => ({
                                document_id: d.id,
                                storage_path: newKeys[idx],
                                pdf_storage_path: newPdfKeys[idx],
                                source: "upload",
                                version_number: 1,
                                display_name: d.filename,
                            }));
                            const { data: insertedVersions, error: verErr } =
                                await db
                                    .from("document_versions")
                                    .insert(versionRows)
                                    .select("id, document_id");
                            if (
                                verErr ||
                                !insertedVersions ||
                                insertedVersions.length !== newDocs.length
                            ) {
                                fail(
                                    `Failed to record replicated document versions: ${verErr?.message ?? "unknown"}`,
                                );
                            } else {
                                const versionByDocId = new Map<
                                    string,
                                    string
                                >();
                                for (const v of insertedVersions as {
                                    id: string;
                                    document_id: string;
                                }[]) {
                                    versionByDocId.set(v.document_id, v.id);
                                }

                                // current_version_id has to be a per-row
                                // value, so a single UPDATE statement
                                // can't cover all N. Fan out in parallel
                                // instead of sequential awaits.
                                await Promise.all(
                                    newDocs.map((d) =>
                                        db
                                            .from("documents")
                                            .update({
                                                current_version_id:
                                                    versionByDocId.get(d.id),
                                            })
                                            .eq("id", d.id),
                                    ),
                                );

                                // Register every copy under a fresh doc-N
                                // slug so the model can edit/read any of
                                // them in the same turn.
                                const existingLabels = new Set(
                                    Object.keys(docIndex),
                                );
                                let nextLabelIdx = 0;
                                const copies: {
                                    new_filename: string;
                                    document_id: string;
                                    version_id: string;
                                }[] = [];
                                const toolPayloadCopies: {
                                    doc_id: string;
                                    document_id: string;
                                    version_id: string;
                                    filename: string;
                                    download_url: string;
                                }[] = [];
                                for (let idx = 0; idx < newDocs.length; idx++) {
                                    const d = newDocs[idx];
                                    const newKey = newKeys[idx];
                                    const versionId = versionByDocId.get(d.id);
                                    if (!versionId) continue;
                                    while (
                                        existingLabels.has(
                                            `doc-${nextLabelIdx}`,
                                        )
                                    )
                                        nextLabelIdx++;
                                    const slug = `doc-${nextLabelIdx}`;
                                    existingLabels.add(slug);
                                    docIndex[slug] = {
                                        document_id: d.id,
                                        filename: d.filename,
                                    };
                                    docStore.set(slug, {
                                        storage_path: newKey,
                                        file_type: sourceInfo.file_type,
                                        filename: d.filename,
                                    });
                                    copies.push({
                                        new_filename: d.filename,
                                        document_id: d.id,
                                        version_id: versionId,
                                    });
                                    toolPayloadCopies.push({
                                        doc_id: slug,
                                        document_id: d.id,
                                        version_id: versionId,
                                        filename: d.filename,
                                        download_url: buildDownloadUrl(
                                            newKey,
                                            d.filename,
                                        ),
                                    });
                                }

                                write(
                                    `data: ${JSON.stringify({
                                        type: "doc_replicated",
                                        filename: sourceFilename,
                                        count: copies.length,
                                        copies,
                                    })}\n\n`,
                                );
                                docsReplicated.push({
                                    filename: sourceFilename,
                                    count: copies.length,
                                    copies,
                                });
                                toolResults.push({
                                    role: "tool",
                                    tool_call_id: tc.id,
                                    content: JSON.stringify({
                                        ok: true,
                                        count: copies.length,
                                        copies: toolPayloadCopies,
                                    }),
                                });
                            }
                        }
                    }
                } catch (e) {
                    fail(`replicate_document failed: ${String(e)}`);
                }
            }
        } else if (tc.function.name === "generate_docx") {
            const title = args.title as string;
            const landscape = !!args.landscape;
            const signatureRequired =
                structuredDocx &&
                (args.signature_required === true ||
                    (args.signature_required !== false &&
                        documentKindUsuallyNeedsSignature(args.document_kind)));
            const signatureLanguage = normalizeSignatureLanguage(
                args.signature_language,
            );
            const signatureParties = normalizeSignatureParties(
                args.signature_parties,
            );
            console.log(
                `[generate_docx] title="${title}" landscape=${landscape} structured_docx=${structuredDocx} signature=${signatureRequired} signature_language=${signatureLanguage} args.landscape=${args.landscape}`,
            );
            const previewFilename = `${
                title
                    .replace(/[^a-zA-Z0-9 _-]/g, "")
                    .trim()
                    .slice(0, 64) || "document"
            }.docx`;
            write(
                `data: ${JSON.stringify({ type: "doc_created_start", filename: previewFilename })}\n\n`,
            );
            const result = await generateDocx(
                title,
                args.sections as unknown[],
                userId,
                db,
                {
                    landscape,
                    projectId: projectId ?? null,
                    signatureRequired,
                    signatureLanguage,
                    signatureParties,
                },
            );
            let newDocLabel: string | null = null;
            if ("filename" in result && "download_url" in result) {
                const dlFilename = result.filename as string;
                const dlUrl = result.download_url as string;
                const documentId = (result as { document_id?: string })
                    .document_id;
                const versionId = (result as { version_id?: string })
                    .version_id;
                const versionNumber =
                    (result as { version_number?: number }).version_number ??
                    null;
                const storagePath = (result as { storage_path?: string })
                    .storage_path;

                // Register the generated doc in the chat context so
                // edit_document (and read_document / find_in_document)
                // can act on it within the same assistant turn. New label
                // is the next free `doc-N` index. Subsequent turns pick
                // it up via the normal attachment/project doc query.
                if (documentId && storagePath && docIndex) {
                    const existingLabels = new Set(Object.keys(docIndex));
                    let i = 0;
                    while (existingLabels.has(`doc-${i}`)) i++;
                    newDocLabel = `doc-${i}`;
                    docIndex[newDocLabel] = {
                        document_id: documentId,
                        filename: dlFilename,
                    };
                    docStore.set(newDocLabel, {
                        storage_path: storagePath,
                        file_type: "docx",
                        filename: dlFilename,
                    });
                }

                write(
                    `data: ${JSON.stringify({
                        type: "doc_created",
                        filename: dlFilename,
                        download_url: dlUrl,
                        document_id: documentId,
                        version_id: versionId,
                        version_number: versionNumber,
                    })}\n\n`,
                );
                docsCreated.push({
                    filename: dlFilename,
                    download_url: dlUrl,
                    document_id: documentId,
                    version_id: versionId,
                    version_number: versionNumber,
                });
            } else {
                write(
                    `data: ${JSON.stringify({ type: "doc_created", filename: previewFilename, download_url: "" })}\n\n`,
                );
            }
            // Surface the chat-local doc label in the tool result so the
            // model can pass it as `doc_id` to edit_document / read_document
            // / find_in_document in the same turn. Without this the model
            // only sees the DB UUID, which isn't valid as a doc_id anchor.
            const { download_url, storage_path, ...safeToolResult } =
                result as Record<string, unknown>;
            const toolResultPayload = newDocLabel
                ? {
                      ...safeToolResult,
                      doc_id: newDocLabel,
                      next_required_action: `Before writing your final response, call read_document with doc_id "${newDocLabel}". Describe and cite the generated document using doc_id "${newDocLabel}", not the source/template document.`,
                  }
                : safeToolResult;
            toolResults.push({
                role: "tool",
                tool_call_id: tc.id,
                content: JSON.stringify(toolResultPayload),
            });
        }
    }

    console.info("[tool-budget] batch_result", {
        calls: toolCalls.map((tc) => tc.function.name),
        resultCount: toolResults.length,
        returnedChars: toolResults.reduce<number>(
            (sum, result) =>
                sum +
                roughCharCount((result as { content?: unknown }).content ?? ""),
            0,
        ),
        docsRead: docsRead.length,
        docsFound: docsFound.length,
        docsEdited: docsEdited.length,
        docsCreated: docsCreated.length,
    });

    return {
        toolResults,
        docsRead,
        docsFound,
        docsCreated,
        docsReplicated,
        workflowsApplied,
        docsEdited,
    };
}

// ---------------------------------------------------------------------------
// Citation parsing
// ---------------------------------------------------------------------------

const CITATIONS_BLOCK_RE = /<CITATIONS>\s*([\s\S]*?)\s*<\/CITATIONS>/;
const CITATIONS_OPEN_TAG = "<CITATIONS>";

function parseCitations(text: string): ParsedCitation[] {
    const match = text.match(CITATIONS_BLOCK_RE);
    if (!match) return [];
    try {
        const raw = JSON.parse(match[1]);
        if (!Array.isArray(raw)) return [];
        return raw
            .map(normalizeCitation)
            .filter((c): c is ParsedCitation => c !== null);
    } catch {
        return [];
    }
}

// ---------------------------------------------------------------------------
// LLM streaming loop
// ---------------------------------------------------------------------------

export type EditAnnotation = {
    kind: "edit";
    edit_id: string;
    document_id: string;
    version_id: string;
    version_number?: number | null;
    change_id: string;
    del_w_id?: string;
    ins_w_id?: string;
    deleted_text: string;
    inserted_text: string;
    context_before: string;
    context_after: string;
    reason?: string;
    status: "pending" | "accepted" | "rejected";
};

type AssistantEvent =
    | { type: "reasoning"; text: string }
    | { type: "doc_read"; filename: string; document_id?: string }
    | {
          type: "doc_find";
          filename: string;
          query: string;
          total_matches: number;
      }
    | {
          type: "doc_created";
          filename: string;
          download_url: string;
          document_id?: string;
          version_id?: string;
          version_number?: number | null;
      }
    | { type: "doc_download"; filename: string; download_url: string }
    | {
          type: "doc_replicated";
          /** Source document being copied. */
          filename: string;
          count: number;
          copies: {
              new_filename: string;
              document_id: string;
              version_id: string;
          }[];
      }
    | {
          type: "workflow_applied";
          workflow_id: string;
          title: string;
          workflow_type?: "assistant" | "flow";
      }
    | {
          type: "doc_edited";
          filename: string;
          document_id: string;
          version_id: string;
          /** Per-document monotonic Vn; null if backend couldn't determine it. */
          version_number: number | null;
          download_url: string;
          annotations: EditAnnotation[];
          structural_edit?: {
              type: "structural_edit";
              label: string;
              reason?: string;
          };
          edit_strategy?: string;
          planner_decision?: string;
          redline_stats?: {
              insertions: number;
              deletions: number;
              modifications: number;
          };
          blocked_reason?: string;
      }
    | { type: "content"; text: string };

export async function runLLMStream(params: {
    apiMessages: unknown[];
    docStore: DocStore;
    docIndex: DocIndex;
    userId: string;
    userEmail?: string | null;
    db: ReturnType<typeof createServerSupabase>;
    write: (s: string) => void;
    extraTools?: unknown[];
    workflowStore?: WorkflowStore;
    tabularStore?: TabularCellStore;
    buildCitations?: (fullText: string) => unknown[];
    model?: string;
    apiKeys?: import("./llm").UserApiKeys;
    structuredDocx?: boolean;
    docxEditMode?: DocxEditMode;
    docxTechnicalPrompt?: string;
    docxRouterEnabled?: boolean;
    docxRouterCharLimit?: number;
    docxRouterModelMode?: DocxRouterModelMode;
    docxRouterModel?: string | null;
    docxRouterSurface?: "chat" | "project_chat";
    /**
     * If set, generate_docx will attach created docs to this project so
     * they appear in the project sidebar. Leave null for general chats —
     * generated docs still get persisted, but as standalone documents.
     */
    projectId?: string | null;
}): Promise<{ fullText: string; events: AssistantEvent[] }> {
    const {
        apiMessages,
        docStore,
        docIndex,
        userId,
        userEmail,
        db,
        write,
        extraTools,
        workflowStore,
        tabularStore,
        buildCitations,
        model,
        apiKeys,
        structuredDocx = true,
        docxEditMode = "standard",
        docxTechnicalPrompt,
        docxRouterEnabled = true,
        docxRouterCharLimit = 2000,
        docxRouterModelMode = "same",
        docxRouterModel,
        docxRouterSurface,
        projectId,
    } = params;
    const runId = `chat_${Date.now().toString(36)}_${Math.random()
        .toString(36)
        .slice(2, 8)}`;
    const baseActiveTools = extraTools?.length
        ? [...TOOLS, ...WORKFLOW_TOOLS, ...extraTools]
        : [...TOOLS, ...WORKFLOW_TOOLS];

    // Extract system prompt; pass remaining turns to the adapter as
    // plain user/assistant messages.
    const rawMsgs = apiMessages as { role: string; content: string | null }[];
    const systemPrompt =
        rawMsgs[0]?.role === "system" ? (rawMsgs[0].content ?? "") : "";
    const chatMessages: LlmMessage[] = rawMsgs
        .filter((m) => m.role !== "system")
        .map((m) => ({
            role: m.role === "assistant" ? "assistant" : "user",
            content: m.content ?? "",
        }));

    const events: AssistantEvent[] = [];
    // One assistant turn produces at most one document_versions row per
    // edited doc. `runToolCalls` fires once per tool-call batch; the model
    // may emit multiple batches in a single turn, so this map persists
    // across batches to let subsequent edit_document calls overwrite the
    // turn's existing version instead of creating a new one.
    const turnEditState: TurnEditState = new Map();
    const turnReadState: TurnReadState = new Map();
    let fullText = "";
    let iterText = "";
    let iterVisibleText = "";
    let iterReasoning = "";
    let visibleTailBuffer = "";
    let citationsOpenSeen = false;

    const streamVisibleContent = (delta: string) => {
        if (!delta) return;
        if (citationsOpenSeen) return;

        const combined = visibleTailBuffer + delta;
        const markerIdx = combined.indexOf(CITATIONS_OPEN_TAG);
        if (markerIdx >= 0) {
            const visible = combined.slice(0, markerIdx);
            if (visible) {
                iterVisibleText += visible;
                write(
                    `data: ${JSON.stringify({ type: "content_delta", text: visible })}\n\n`,
                );
            }
            visibleTailBuffer = "";
            citationsOpenSeen = true;
            return;
        }

        const keep = Math.min(CITATIONS_OPEN_TAG.length - 1, combined.length);
        const visible = combined.slice(0, combined.length - keep);
        visibleTailBuffer = combined.slice(combined.length - keep);
        if (visible) {
            iterVisibleText += visible;
            write(
                `data: ${JSON.stringify({ type: "content_delta", text: visible })}\n\n`,
            );
        }
    };

    const flushVisibleTail = () => {
        if (citationsOpenSeen || !visibleTailBuffer) {
            visibleTailBuffer = "";
            return;
        }
        iterVisibleText += visibleTailBuffer;
        write(
            `data: ${JSON.stringify({ type: "content_delta", text: visibleTailBuffer })}\n\n`,
        );
        visibleTailBuffer = "";
    };

    const flushText = () => {
        if (!iterText) return;
        fullText += iterText;
        flushVisibleTail();
        if (iterVisibleText) {
            events.push({ type: "content", text: iterVisibleText });
        }
        iterText = "";
        iterVisibleText = "";
        visibleTailBuffer = "";
        citationsOpenSeen = false;
    };

    const selectedModel = resolveModel(model, DEFAULT_MAIN_MODEL);
    const latestUserMessage =
        chatMessages
            .slice()
            .reverse()
            .find((message) => message.role === "user")?.content ?? "";
    const normalizedRouterLimit =
        Number.isFinite(docxRouterCharLimit) && docxRouterCharLimit > 0
            ? Math.min(Math.floor(docxRouterCharLimit), 100_000)
            : 2000;
    const routerModel =
        docxRouterModelMode === "custom" && docxRouterModel
            ? resolveModel(docxRouterModel, selectedModel)
            : selectedModel;
    const docxToolRoute = await routeDocxTools({
        runId,
        enabled: docxRouterEnabled,
        charLimit: normalizedRouterLimit,
        routerModel,
        selectedModel,
        latestUserMessage,
        docStore,
        surface: docxRouterSurface ?? (projectId ? "project_chat" : "chat"),
        apiKeys,
    });
    const activeTools = filterDocxTools(
        baseActiveTools,
        docxToolRoute.mode,
    ) as OpenAIToolSchema[];
    const toolSchemaCharsBefore = toolSchemaChars(baseActiveTools);
    const toolSchemaCharsAfter = toolSchemaChars(activeTools);

    diagnosticLog("token-budget:tool_pruning", {
        runId,
        mode: docxToolRoute.mode,
        rawMode: docxToolRoute.rawMode,
        reason: docxToolRoute.reason,
        fallbackReason: docxToolRoute.fallbackReason,
        routerCalled: docxToolRoute.called,
        toolNamesBefore: baseActiveTools.map(toolName).filter(Boolean),
        toolNamesAfter: activeTools.map(toolName).filter(Boolean),
        toolSchemaCharsBefore,
        toolSchemaCharsAfter,
        estimatedSavedChars: Math.max(
            0,
            toolSchemaCharsBefore - toolSchemaCharsAfter,
        ),
    });

    diagnosticLog("token-budget:stream_start", {
        runId,
        model: selectedModel,
        systemPromptChars: systemPrompt.length,
        messageChars: chatMessages.reduce(
            (sum, message) => sum + message.content.length,
            0,
        ),
        messageCount: chatMessages.length,
        toolSchemaChars: toolSchemaCharsAfter,
        toolCount: activeTools.length,
        structuredDocx,
        docxEditMode,
        docxTechnicalPromptChars: (docxTechnicalPrompt ?? "").length,
        docxRouterEnabled,
        docxRouterCharLimit: normalizedRouterLimit,
        docxRouterModelMode,
        docxRouterModel: routerModel,
    });

    await streamChatWithTools({
        model: selectedModel,
        systemPrompt,
        messages: chatMessages,
        tools: activeTools as OpenAIToolSchema[],
        maxIterations: 10,
        apiKeys,
        enableThinking: true,
        callbacks: {
            onContentDelta: (delta) => {
                iterText += delta;
                streamVisibleContent(delta);
            },
            onReasoningDelta: (delta) => {
                iterReasoning += delta;
                write(
                    `data: ${JSON.stringify({ type: "reasoning_delta", text: delta })}\n\n`,
                );
            },
            onReasoningBlockEnd: () => {
                if (!iterReasoning) return;
                events.push({ type: "reasoning", text: iterReasoning });
                write(
                    `data: ${JSON.stringify({ type: "reasoning_block_end" })}\n\n`,
                );
                iterReasoning = "";
            },
            // Fires after Claude's turn ends with stop_reason=tool_use, before
            // the tool actually runs. Flushes any buffered assistant text so
            // it's emitted in chronological order, then signals the client so
            // it can open a fresh PreResponseWrapper (shows "Working…") while
            // the tool executes — avoids the dead gap between message_stop
            // and the first tool-specific event.
            onToolCallStart: (call) => {
                flushText();
                write(
                    `data: ${JSON.stringify({
                        type: "tool_call_start",
                        name: call.name,
                    })}\n\n`,
                );
            },
        },
        runTools: async (calls) => {
            // Emit any text the model produced before this tool turn so the
            // UI sees it before the tool results stream in.
            flushText();

            const toolCalls: ToolCall[] = calls.map((c) => ({
                id: c.id,
                function: {
                    name: c.name,
                    arguments: JSON.stringify(c.input),
                },
            }));
            const {
                toolResults,
                docsRead,
                docsFound,
                docsCreated,
                docsReplicated,
                workflowsApplied,
                docsEdited,
            } = await runToolCalls(
                toolCalls,
                docStore,
                userId,
                db,
                write,
                userEmail,
                workflowStore,
                tabularStore,
                docIndex,
                turnEditState,
                turnReadState,
                projectId,
                structuredDocx,
                docxEditMode,
                docxTechnicalPrompt,
                latestUserMessage,
                selectedModel,
                apiKeys,
            );
            for (const r of docsRead) {
                events.push({
                    type: "doc_read",
                    filename: r.filename,
                    document_id: r.document_id,
                });
            }
            for (const f of docsFound) {
                events.push({
                    type: "doc_find",
                    filename: f.filename,
                    query: f.query,
                    total_matches: f.total_matches,
                });
            }
            for (const dl of docsCreated) {
                events.push({
                    type: "doc_created",
                    filename: dl.filename,
                    download_url: dl.download_url,
                    document_id: dl.document_id,
                    version_id: dl.version_id,
                    version_number: dl.version_number ?? null,
                });
            }
            for (const r of docsReplicated) {
                events.push({
                    type: "doc_replicated",
                    filename: r.filename,
                    count: r.count,
                    copies: r.copies,
                });
            }
            for (const wf of workflowsApplied) {
                events.push({
                    type: "workflow_applied",
                    workflow_id: wf.workflow_id,
                    title: wf.title,
                    workflow_type: wf.workflow_type,
                });
            }
            for (const e of docsEdited) {
                events.push({
                    type: "doc_edited",
                    filename: e.filename,
                    document_id: e.document_id,
                    version_id: e.version_id,
                    version_number: e.version_number,
                    download_url: e.download_url,
                    annotations: e.annotations,
                });
            }

            // Index alignment would break if any tool branch skips its
            // push (unhandled tool name, disabled store, guard failure).
            // Each tool_result already carries its tool_call_id, so key off
            // that directly — and fall back to an error result for any
            // tool_use that didn't produce one, so Claude's next request
            // has a tool_result for every tool_use it sent.
            const resultByCallId = new Map<string, string>();
            for (const r of toolResults) {
                const row = r as { tool_call_id: string; content?: unknown };
                resultByCallId.set(row.tool_call_id, String(row.content ?? ""));
            }
            return toolCalls.map((c) => ({
                tool_use_id: c.id,
                content:
                    resultByCallId.get(c.id) ??
                    JSON.stringify({
                        error: `Tool '${c.function.name}' is not available.`,
                    }),
            }));
        },
    });

    flushText();

    // Parse and emit citations from <CITATIONS> block
    const citations = buildCitations
        ? buildCitations(fullText)
        : parseCitations(fullText).map((c) => {
              const docInfo = resolveDoc(c.doc_id, docIndex);
              return {
                  ref: c.ref,
                  doc_id: c.doc_id,
                  document_id: docInfo?.document_id,
                  version_id: docInfo?.version_id ?? null,
                  version_number: docInfo?.version_number ?? null,
                  filename: docInfo?.filename ?? c.doc_id,
                  page: c.page,
                  quote: c.quote,
              };
          });
    write(`data: ${JSON.stringify({ type: "citations", citations })}\n\n`);
    write("data: [DONE]\n\n");

    return { fullText, events };
}

// ---------------------------------------------------------------------------
// Annotation extraction (for DB save)
// ---------------------------------------------------------------------------

export function extractAnnotations(
    fullText: string,
    docIndex: DocIndex,
    events?: ({ type: string } & Record<string, unknown>[]) | unknown[],
): unknown[] {
    const out: unknown[] = parseCitations(fullText).map((c) => {
        const docInfo = resolveDoc(c.doc_id, docIndex);
        return {
            type: "citation_data",
            ref: c.ref,
            doc_id: c.doc_id,
            document_id: docInfo?.document_id,
            version_id: docInfo?.version_id ?? null,
            version_number: docInfo?.version_number ?? null,
            filename: docInfo?.filename ?? c.doc_id,
            page: c.page,
            quote: c.quote,
        };
    });
    if (Array.isArray(events)) {
        for (const ev of events as {
            type?: string;
            annotations?: EditAnnotation[];
        }[]) {
            if (ev?.type === "doc_edited" && Array.isArray(ev.annotations)) {
                for (const a of ev.annotations)
                    out.push({ ...a, type: "edit_data" });
            }
        }
    }
    return out;
}

// ---------------------------------------------------------------------------
// Document context builder (from message file attachments)
// ---------------------------------------------------------------------------

export async function buildDocContext(
    messages: ChatMessage[],
    userId: string,
    db: ReturnType<typeof createServerSupabase>,
    chatId?: string | null,
): Promise<{
    docIndex: DocIndex;
    docStore: DocStore;
    priorAssistantContent?: unknown;
}> {
    const docIndex: DocIndex = {};
    const docStore: DocStore = new Map();
    let priorAssistantContent: unknown;

    const documentIds = new Set<string>();
    for (const m of messages) {
        for (const f of m.files ?? []) {
            if (f.document_id) documentIds.add(f.document_id);
        }
    }

    // Also pull in document_ids from prior assistant events in this chat —
    // generated docs (generate_docx) and tracked-change edits (edit_document)
    // aren't attached to user messages as files, so they only live in the
    // assistant's `doc_created` / `doc_edited` events. Without this sweep
    // the model loses access to generated docs after the turn that created
    // them, and can't call edit_document / read_document on them.
    if (chatId) {
        const { data: rows } = await db
            .from("chat_messages")
            .select("content, created_at")
            .eq("chat_id", chatId)
            .eq("role", "assistant")
            .order("created_at", { ascending: false });
        priorAssistantContent = (rows?.[0] as { content?: unknown } | undefined)
            ?.content;
        for (const row of rows ?? []) {
            const content = (row as { content?: unknown }).content;
            if (!Array.isArray(content)) continue;
            for (const ev of content as Record<string, unknown>[]) {
                if (
                    (ev?.type === "doc_created" || ev?.type === "doc_edited") &&
                    typeof ev.document_id === "string"
                ) {
                    documentIds.add(ev.document_id);
                }
            }
        }
    }

    const ids = [...documentIds];
    if (ids.length > 0) {
        const { data: docs } = await db
            .from("documents")
            .select("id, filename, file_type, current_version_id, status")
            .in("id", ids)
            .eq("user_id", userId)
            .eq("status", "ready");

        const docList = (docs ?? []) as unknown as {
            id: string;
            filename: string;
            file_type: string;
            current_version_id?: string | null;
            active_version_number?: number | null;
            storage_path?: string | null;
        }[];
        await attachActiveVersionPaths(db, docList);
        for (let i = 0; i < docList.length; i++) {
            const doc = docList[i];
            if (!doc.storage_path) continue;
            const docLabel = `doc-${i}`;
            docIndex[docLabel] = {
                document_id: doc.id,
                filename: doc.filename,
                version_id: doc.current_version_id ?? null,
                version_number: doc.active_version_number ?? null,
            };
            docStore.set(docLabel, {
                storage_path: doc.storage_path,
                file_type: doc.file_type,
                filename: doc.filename,
            });
        }
    }

    console.log(
        "[buildDocContext] available docs:",
        Object.entries(docIndex).map(([label, info]) => ({
            label,
            filename: info.filename,
            document_id: info.document_id,
        })),
    );
    return { docIndex, docStore, priorAssistantContent };
}

export async function buildProjectDocContext(
    projectId: string,
    _userId: string,
    db: ReturnType<typeof createServerSupabase>,
): Promise<{
    docIndex: DocIndex;
    docStore: DocStore;
    folderPaths: Map<string, string>;
}> {
    const docIndex: DocIndex = {};
    const docStore: DocStore = new Map();

    const [{ data: docs }, { data: folders }] = await Promise.all([
        db
            .from("documents")
            .select(
                "id, filename, file_type, current_version_id, status, folder_id",
            )
            .eq("project_id", projectId)
            .eq("status", "ready")
            .order("created_at", { ascending: true }),
        db
            .from("project_subfolders")
            .select("id, name, parent_folder_id")
            .eq("project_id", projectId),
    ]);
    const docList = (docs ?? []) as unknown as {
        id: string;
        filename: string;
        file_type: string;
        current_version_id?: string | null;
        active_version_number?: number | null;
        folder_id?: string | null;
        storage_path?: string | null;
    }[];
    await attachActiveVersionPaths(db, docList);

    // Build folder id → full path map
    const folderMap = new Map<
        string,
        { name: string; parent_folder_id: string | null }
    >();
    for (const f of folders ?? [])
        folderMap.set(f.id, {
            name: f.name,
            parent_folder_id: f.parent_folder_id,
        });

    function resolvePath(folderId: string | null): string {
        if (!folderId) return "";
        const parts: string[] = [];
        let cur: string | null = folderId;
        while (cur) {
            const f = folderMap.get(cur);
            if (!f) break;
            parts.unshift(f.name);
            cur = f.parent_folder_id;
        }
        return parts.join(" / ");
    }

    const folderPaths = new Map<string, string>(); // doc label → folder path

    for (let i = 0; i < docList.length; i++) {
        const doc = docList[i];
        if (!doc.storage_path) continue;
        const docLabel = `doc-${i}`;
        docIndex[docLabel] = {
            document_id: doc.id,
            filename: doc.filename,
            version_id: doc.current_version_id ?? null,
            version_number: doc.active_version_number ?? null,
        };
        docStore.set(docLabel, {
            storage_path: doc.storage_path,
            file_type: doc.file_type,
            filename: doc.filename,
        });
        const path = resolvePath(doc.folder_id ?? null);
        if (path) folderPaths.set(docLabel, path);
    }

    console.log(
        "[buildProjectDocContext] available docs:",
        Object.entries(docIndex).map(([label, info]) => ({
            label,
            filename: info.filename,
            document_id: info.document_id,
            folder: folderPaths.get(label) ?? null,
        })),
    );
    return { docIndex, docStore, folderPaths };
}

export async function buildWorkflowStore(
    userId: string,
    userEmail: string | null | undefined,
    db: ReturnType<typeof createServerSupabase>,
): Promise<WorkflowStore> {
    const { BUILTIN_WORKFLOWS } = await import("./builtinWorkflows");
    const store: WorkflowStore = new Map();
    const normalizedUserEmail = (userEmail ?? "").trim().toLowerCase();

    // Seed built-ins first
    for (const wf of BUILTIN_WORKFLOWS) {
        store.set(wf.id, { title: wf.title, prompt_md: wf.prompt_md });
    }

    // These lookups are independent; fetch them together to avoid serial DB round trips.
    const [{ data: workflows }, { data: shares }] = await Promise.all([
        db
            .from("workflows")
            .select("id, title, prompt_md")
            .eq("user_id", userId)
            .eq("type", "assistant"),
        normalizedUserEmail
            ? db
                  .from("workflow_shares")
                  .select("workflow_id")
                  .eq("shared_with_email", normalizedUserEmail)
            : Promise.resolve({ data: [] }),
    ]);
    for (const wf of workflows ?? []) {
        if (wf.prompt_md) {
            store.set(wf.id, { title: wf.title, prompt_md: wf.prompt_md });
        }
    }

    // Shared assistant workflows must also be readable by workflow tools.
    if (normalizedUserEmail) {
        const sharedIds = [
            ...new Set((shares ?? []).map((share) => share.workflow_id)),
        ];
        if (sharedIds.length > 0) {
            const { data: sharedWorkflows } = await db
                .from("workflows")
                .select("id, title, prompt_md")
                .in("id", sharedIds)
                .eq("type", "assistant");
            for (const wf of sharedWorkflows ?? []) {
                if (wf.prompt_md) {
                    store.set(wf.id, {
                        title: wf.title,
                        prompt_md: wf.prompt_md,
                    });
                }
            }
        }
    }
    return store;
}
