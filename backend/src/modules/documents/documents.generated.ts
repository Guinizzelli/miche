import crypto from "node:crypto";
import { buildDownloadUrl } from "../../lib/downloadTokens";
import { deleteFile, generatedDocKey, uploadFile } from "../../lib/storage";
import type { Db } from "../../lib/supabase";
import { createDocumentVersion } from "./documents.lifecycle";

function safeFilename(title: string, extension: string): string {
  const stem = title.replace(/[^a-zA-Z0-9 _-]/g, "").trim().slice(0, 80) || "rendu-canvas";
  const suffix = `.${extension}`;
  return stem.toLowerCase().endsWith(suffix) ? stem : `${stem}${suffix}`;
}

/** Persist generated output through the same document-version transaction as uploads. */
export async function createGeneratedDocument(params: {
  db: Db;
  userId: string;
  projectId: string | null;
  title: string;
  extension: "html" | "docx";
  contentType: string;
  content: Buffer;
}): Promise<{ filename: string; document_id: string; version_id: string; version_number: number; download_url: string }> {
  const filename = safeFilename(params.title, params.extension);
  const documentId = crypto.randomUUID();
  const storagePath = generatedDocKey(params.userId, documentId.replaceAll("-", ""), filename);
  await uploadFile(storagePath, params.content.buffer.slice(params.content.byteOffset, params.content.byteOffset + params.content.byteLength) as ArrayBuffer, params.contentType);

  let documentCreated = false;
  try {
    const { error } = await params.db.from("documents").insert({
      id: documentId,
      project_id: params.projectId,
      filename,
      file_type: params.extension,
      user_id: params.userId,
      size_bytes: params.content.byteLength,
      status: "ready",
    });
    if (error) throw new Error(error.message || "Failed to create generated document.");
    documentCreated = true;

    const { data: version, error: versionError } = await createDocumentVersion(params.db, {
      document_id: documentId,
      storage_path: storagePath,
      source: "generated",
      filename,
      file_type: params.extension,
      size_bytes: params.content.byteLength,
    });
    if (versionError || !version) throw new Error(versionError?.message || "Failed to create generated document version.");

    return {
      filename,
      document_id: documentId,
      version_id: version.id,
      version_number: version.version_number,
      download_url: buildDownloadUrl(storagePath, filename),
    };
  } catch (error) {
    if (documentCreated) await params.db.from("documents").delete().eq("id", documentId);
    await deleteFile(storagePath).catch(() => undefined);
    throw error;
  }
}
