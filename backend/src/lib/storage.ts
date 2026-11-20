/**
 * Private Supabase Storage utilities for Mike document management.
 * The server key is used only by the API; callers must authorize users before
 * accessing user-scoped storage keys.
 */

import { createServerSupabase } from "./supabase";

const BUCKET = process.env.SUPABASE_STORAGE_BUCKET ?? "miche-files";

export const storageEnabled = Boolean(
  process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY,
);

// ---------------------------------------------------------------------------
// Upload
// ---------------------------------------------------------------------------

export async function uploadFile(
  key: string,
  content: ArrayBuffer,
  contentType: string,
): Promise<void> {
  const { error } = await createServerSupabase()
    .storage.from(BUCKET)
    .upload(key, Buffer.from(content), { contentType, upsert: true });
  if (error) throw error;
}

// ---------------------------------------------------------------------------
// Download
// ---------------------------------------------------------------------------

export async function downloadFile(key: string): Promise<ArrayBuffer | null> {
  if (!storageEnabled) return null;
  try {
    const { data, error } = await createServerSupabase()
      .storage.from(BUCKET)
      .download(key);
    if (error || !data) return null;
    const bytes = await data.arrayBuffer();
    return bytes;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Delete
// ---------------------------------------------------------------------------

export async function deleteFile(key: string): Promise<void> {
  if (!storageEnabled) return;
  const { error } = await createServerSupabase()
    .storage.from(BUCKET)
    .remove([key]);
  if (error) throw error;
}

// ---------------------------------------------------------------------------
// Signed URL (temporary access to a private object)
// ---------------------------------------------------------------------------

export async function getSignedUrl(
  key: string,
  expiresIn = 3600,
  downloadFilename?: string,
  disposition: "inline" | "attachment" = "attachment",
): Promise<string | null> {
  if (!storageEnabled) return null;
  try {
    const options =
      disposition === "attachment" && downloadFilename
        ? { download: normalizeDownloadFilename(downloadFilename) }
        : undefined;
    const { data, error } = await createServerSupabase()
      .storage.from(BUCKET)
      .createSignedUrl(key, expiresIn, options);
    if (error || !data?.signedUrl) return null;
    return data.signedUrl;
  } catch {
    return null;
  }
}

export function normalizeDownloadFilename(name: string): string {
  const trimmed = name.trim();
  const base = trimmed || "download";
  return base.replace(/[\x00-\x1F\x7F]/g, "_").replace(/[\\/]/g, "_");
}

export function sanitizeDispositionFilename(name: string): string {
  return normalizeDownloadFilename(name)
    .replace(/["\\]/g, "_")
    .replace(/[^\x20-\x7E]/g, "_");
}

export function encodeRFC5987(str: string): string {
  return encodeURIComponent(str).replace(
    /['()*]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
  );
}

export function buildContentDisposition(
  kind: "inline" | "attachment",
  filename: string,
): string {
  const normalized = normalizeDownloadFilename(filename);
  return `${kind}; filename="${sanitizeDispositionFilename(normalized)}"; filename*=UTF-8''${encodeRFC5987(normalized)}`;
}

// ---------------------------------------------------------------------------
// Storage key helpers
// ---------------------------------------------------------------------------

export function storageKey(
  userId: string,
  docId: string,
  filename: string,
): string {
  return `documents/${userId}/${docId}/source${storageExtension(filename, ".bin")}`;
}

export function pdfStorageKey(
  userId: string,
  docId: string,
  stem: string,
): string {
  return `documents/${userId}/${docId}/${stem}.pdf`;
}

export function generatedDocKey(
  userId: string,
  docId: string,
  filename: string,
): string {
  return `generated/${userId}/${docId}/generated${storageExtension(filename, ".docx")}`;
}

export function automationTemplateKey(
  userId: string,
  automationId: string,
  filename: string,
): string {
  return `automations/${userId}/${automationId}/template${storageExtension(filename, ".docx")}`;
}

export function automationOutputKey(
  userId: string,
  documentId: string,
  filename: string,
): string {
  return `generated/${userId}/${documentId}/automation${storageExtension(filename, ".docx")}`;
}

export function projectNoteTypstKey(
  userId: string,
  projectId: string,
  noteId: string,
): string {
  return `project-notes/${userId}/${projectId}/${noteId}/note.typ`;
}

export function projectNotePdfKey(
  userId: string,
  projectId: string,
  noteId: string,
): string {
  return `project-notes/${userId}/${projectId}/${noteId}/note.pdf`;
}

export function versionStorageKey(
  userId: string,
  docId: string,
  versionSlug: string,
  filename: string,
): string {
  return `documents/${userId}/${docId}/versions/${versionSlug}${storageExtension(filename, ".bin")}`;
}

function storageExtension(filename: string, fallback: string): string {
  const lastDot = filename.lastIndexOf(".");
  if (lastDot < 0) return fallback;
  const ext = filename.slice(lastDot).toLowerCase();
  return /^\.[a-z0-9]{1,16}$/.test(ext) ? ext : fallback;
}
