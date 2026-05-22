import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { createServerSupabase } from "../lib/supabase";
import {
    buildProjectDocContext,
    buildMessages,
    buildWorkflowStore,
    enrichWithPriorEvents,
    extractAnnotations,
    normalizeSystemPromptLanguage,
    runLLMStream,
    PROJECT_EXTRA_TOOLS,
    type ChatMessage,
} from "../lib/chatTools";
import { getUserApiKeys } from "../lib/userSettings";
import { checkProjectAccess } from "../lib/access";

const PROJECT_SYSTEM_PROMPT_EXTRA = `CONTEXTE PROJET :
Tu travailles dans un dossier projet qui contient une collection de documents juridiques organisés par l'utilisateur pour un même dossier. Les questions de l'utilisateur feront généralement référence à un ou plusieurs documents de ce projet : ton rôle est d'identifier les bons fichiers sur lesquels travailler. Utilise list_documents pour voir les documents disponibles, puis fetch_documents / read_document pour récupérer les documents nécessaires avant de répondre.

Un document peut être affiché dans le panneau latéral de l'utilisateur ; lorsqu'il est fourni, traite-le comme un indice du sujet probable de la demande, mais ne suppose PAS qu'il s'agit du seul document concerné ou du document définitif. Si la demande peut viser d'autres fichiers du projet, identifie-les et lis-les aussi. Privilégie une couverture pertinente des documents du projet plutôt qu'une lecture trop étroite du seul document affiché.

RÉPLICATION D'UN DOCUMENT :
Lorsque l'utilisateur veut utiliser un document existant du projet comme point de départ pour un nouveau fichier (par exemple "utilise cette NDA comme template", "fais-moi une copie du SOW pour que je puisse l'éditer", "duplique ceci et adapte-le pour la société X"), appelle l'outil replicate_document avec le doc_id source. Cela crée une copie octet par octet comme nouveau document de projet, retourne un nouveau slug doc_id et affiche une carte de téléchargement/ouverture dans l'interface. Appelle ensuite edit_document sur le slug retourné pour appliquer les changements demandés — n'appelle PAS generate_docx lorsque l'utilisateur veut clairement préserver la structure et la mise en forme du document existant.`;

const PROJECT_SYSTEM_PROMPT_EXTRA_EN = `PROJECT CONTEXT:
You are operating within a project folder that contains a collection of legal documents the user has organised for a single matter. The user's questions will usually refer to one or more documents in this project — your job is to identify the relevant files to work on. Use list_documents to see what is available, then fetch_documents / read_document to retrieve any documents you need before answering.

A document may currently be displayed in the user's side panel; when provided, treat it as context for the user's likely focus, but do NOT assume it is the only or definitive document the user is asking about. If the request could apply to other files in the project, identify and read those as well. Prefer coverage across the relevant project documents over an over-narrow reading of only the displayed one.

REPLICATING A DOCUMENT:
When the user wants to use an existing project document as a starting point for a new file (for example "use this NDA as a template", "make me a copy of the SOW so I can edit it", "duplicate this and adapt it for company X"), call replicate_document with the source doc_id. This creates a byte-for-byte copy as a new project document, returns a fresh doc_id slug, and shows a download/open card in the UI. Then call edit_document on the returned slug to make the requested changes — do NOT call generate_docx when the user clearly wants the existing document's structure and formatting preserved.`;

export const projectChatRouter = Router({ mergeParams: true });

// POST /projects/:projectId/chat — streaming
projectChatRouter.post("/", requireAuth, async (req, res) => {
    const userId = res.locals.userId as string;
    const userEmail = res.locals.userEmail as string | undefined;
    const { projectId } = req.params;
    const {
        messages,
        chat_id,
        model,
        displayed_doc,
        attached_documents,
        system_prompt_language,
        structured_docx,
        docx_edit_mode,
        docx_technical_prompt,
        docx_router_enabled,
        docx_router_char_limit,
        docx_router_model_mode,
        docx_router_model,
    } = req.body as {
            messages: ChatMessage[];
            chat_id?: string;
            model?: string;
            displayed_doc?: { filename: string; document_id: string };
            attached_documents?: { filename: string; document_id: string }[];
            system_prompt_language?: unknown;
            structured_docx?: unknown;
            docx_edit_mode?: unknown;
            docx_technical_prompt?: unknown;
            docx_router_enabled?: unknown;
            docx_router_char_limit?: unknown;
            docx_router_model_mode?: unknown;
            docx_router_model?: unknown;
        };
    const systemPromptLanguage =
        normalizeSystemPromptLanguage(system_prompt_language);
    const structuredDocx = structured_docx !== false;
    const docxEditMode =
        docx_edit_mode === "two_pass" ? "two_pass" : "standard";
    const docxTechnicalPrompt =
        typeof docx_technical_prompt === "string"
            ? docx_technical_prompt
            : undefined;
    const docxRouterEnabled = docx_router_enabled !== false;
    const docxRouterCharLimit =
        typeof docx_router_char_limit === "number"
            ? docx_router_char_limit
            : undefined;
    const docxRouterModelMode =
        docx_router_model_mode === "custom" ? "custom" : "same";
    const docxRouterModel =
        typeof docx_router_model === "string" ? docx_router_model : undefined;

    const db = createServerSupabase();

    // Verify the user has access to the project (owner or shared member).
    const projectAccess = await checkProjectAccess(
        projectId,
        userId,
        userEmail,
        db,
    );
    if (!projectAccess.ok)
        return void res.status(404).json({ detail: "Project not found" });

    let chatId = chat_id ?? null;
    let chatTitle: string | null = null;

    if (chatId) {
        const { data: existing } = await db
            .from("chats")
            .select("id, title, project_id")
            .eq("id", chatId)
            .single();
        const canUse = !!existing && existing.project_id === projectId;
        if (!canUse) chatId = null;
        else chatTitle = existing!.title;
    }

    if (!chatId) {
        const { data: newChat, error } = await db
            .from("chats")
            .insert({ user_id: userId, project_id: projectId })
            .select("id, title")
            .single();
        if (error || !newChat)
            return void res
                .status(500)
                .json({ detail: "Failed to create chat" });
        chatId = newChat.id as string;
        chatTitle = newChat.title;
    }

    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    if (lastUser) {
        await db.from("chat_messages").insert({
            chat_id: chatId,
            role: "user",
            content: lastUser.content,
            files: lastUser.files ?? null,
            workflow: lastUser.workflow ?? null,
        });
    }

    const { docIndex, docStore, folderPaths } = await buildProjectDocContext(
        projectId,
        userId,
        db,
    );
    const docAvailability = Object.entries(docIndex).map(([doc_id, info]) => ({
        doc_id,
        filename: info.filename,
        folder_path: folderPaths.get(doc_id),
    }));

    const enrichedMessages = await enrichWithPriorEvents(
        messages,
        chatId,
        db,
        docIndex,
    );
    const messagesForLLM: ChatMessage[] = displayed_doc
        ? enrichedMessages.map((m, i) => {
              if (i !== enrichedMessages.length - 1 || m.role !== "user")
                  return m;
              return {
                  ...m,
                  content: `${m.content}\n\ndisplayed_doc: ${displayed_doc.filename}, displayed_doc_id: ${displayed_doc.document_id}`,
              };
          })
        : enrichedMessages;

    // The user-attached docs for this turn (dragged into / picked from
    // the chat input) come in as a request-level field. Surface them in
    // the system prompt with the current-turn doc_id slugs so the model
    // knows which docs the user is highlighting *now*, distinct from
    // the broader project doc list.
    let systemPromptExtra =
        systemPromptLanguage === "en"
            ? PROJECT_SYSTEM_PROMPT_EXTRA_EN
            : PROJECT_SYSTEM_PROMPT_EXTRA;
    if (attached_documents?.length) {
        const slugByDocumentId = new Map<string, string>();
        for (const [slug, info] of Object.entries(docIndex)) {
            if (info.document_id)
                slugByDocumentId.set(info.document_id, slug);
        }
        const lines = attached_documents.map((d) => {
            const slug = slugByDocumentId.get(d.document_id);
            return slug ? `- ${slug}: ${d.filename}` : `- ${d.filename}`;
        });
        systemPromptExtra +=
            systemPromptLanguage === "en"
                ? `\n\nUSER-ATTACHED DOCUMENTS FOR THIS TURN:\nThe user has attached the following document(s) directly to their latest message. Treat these as the primary focus of the request unless the message clearly says otherwise.\n${lines.join("\n")}`
                : `\n\nDOCUMENTS ATTACHÉS PAR L'UTILISATEUR POUR CE TOUR :\nL'utilisateur a attaché les documents suivants directement à son dernier message. Traite-les comme le sujet principal de la demande, sauf si son message indique clairement autre chose.\n${lines.join("\n")}`;
    }

    const apiMessages = buildMessages(
        messagesForLLM,
        docAvailability,
        systemPromptExtra,
        systemPromptLanguage,
        undefined,
        structuredDocx,
    );

    const workflowStore = await buildWorkflowStore(userId, userEmail, db);

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();

    const write = (line: string) => res.write(line);

    const apiKeys = await getUserApiKeys(userId, db);

    try {
        write(`data: ${JSON.stringify({ type: "chat_id", chatId })}\n\n`);

        const { fullText, events } = await runLLMStream({
            apiMessages,
            docStore,
            docIndex,
            userId,
            userEmail,
            db,
            write,
            extraTools: PROJECT_EXTRA_TOOLS,
            workflowStore,
            model,
            apiKeys,
            structuredDocx,
            docxEditMode,
            docxTechnicalPrompt,
            docxRouterEnabled,
            docxRouterCharLimit,
            docxRouterModelMode,
            docxRouterModel,
            docxRouterSurface: "project_chat",
            projectId,
        });

        const annotations = extractAnnotations(fullText, docIndex, events);
        await db.from("chat_messages").insert({
            chat_id: chatId,
            role: "assistant",
            content: events.length ? events : null,
            annotations: annotations.length ? annotations : null,
        });

        if (!chatTitle && lastUser?.content) {
            await db
                .from("chats")
                .update({ title: lastUser.content.slice(0, 120) })
                .eq("id", chatId);
        }
    } catch (err) {
        console.error("[project-chat/stream] error:", err);
        try {
            write(
                `data: ${JSON.stringify({ type: "error", message: "Stream error" })}\n\n`,
            );
            write("data: [DONE]\n\n");
        } catch {
            /* ignore */
        }
    } finally {
        res.end();
    }
});
