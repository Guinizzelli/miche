import { afterEach, describe, expect, it, vi } from "vitest";
import type { Db } from "../../../lib/supabase";
import { scriptedDb } from "../../../__tests__/helpers/scriptedDb";

const storage = vi.hoisted(() => ({
  deleteFile: vi.fn(),
  uploadFile: vi.fn(),
}));
const lifecycle = vi.hoisted(() => ({
  createDocumentVersion: vi.fn(),
}));

vi.mock("../../../lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/storage")>()),
  ...storage,
}));
vi.mock("../documents.lifecycle", () => lifecycle);

import { createGeneratedDocument } from "../documents.generated";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("generated document persistence", () => {
  it("stores the file and creates its active version through the document lifecycle", async () => {
    vi.stubEnv("DOWNLOAD_SIGNING_SECRET", "test-signing-secret");
    storage.uploadFile.mockResolvedValue(undefined);
    lifecycle.createDocumentVersion.mockResolvedValue({
      data: { id: "version-1", version_number: 1 },
      error: null,
    });
    const fake = scriptedDb([{ table: "documents", op: "insert" }]);
    const content = Buffer.from("<h1>Test</h1>");

    const result = await createGeneratedDocument({
      db: fake.db,
      userId: "user-1",
      projectId: "project-1",
      title: "Note HTML",
      extension: "html",
      contentType: "text/html; charset=utf-8",
      content,
    });

    expect(result).toMatchObject({
      filename: "Note HTML.html",
      document_id: expect.any(String),
      version_id: "version-1",
      version_number: 1,
      download_url: expect.stringMatching(/^\/download\//),
    });
    expect(fake.calls[0].payload).toMatchObject({
      id: result.document_id,
      project_id: "project-1",
      filename: "Note HTML.html",
      file_type: "html",
      user_id: "user-1",
      size_bytes: content.byteLength,
      status: "ready",
    });
    expect(storage.uploadFile).toHaveBeenCalledOnce();
    expect(lifecycle.createDocumentVersion).toHaveBeenCalledWith(
      fake.db,
      expect.objectContaining({
        document_id: result.document_id,
        source: "generated",
        filename: "Note HTML.html",
        file_type: "html",
        size_bytes: content.byteLength,
      }),
    );
    expect(fake.calls.some((call) => call.table === "document_versions")).toBe(false);
    fake.done();
  });

  it("removes the document row and stored bytes when version creation fails", async () => {
    storage.uploadFile.mockResolvedValue(undefined);
    storage.deleteFile.mockResolvedValue(undefined);
    lifecycle.createDocumentVersion.mockResolvedValue({
      data: null,
      error: { message: "version write failed" },
    });
    const fake = scriptedDb([
      { table: "documents", op: "insert" },
      { table: "documents", op: "delete" },
    ]);

    await expect(createGeneratedDocument({
      db: fake.db as Db,
      userId: "user-1",
      projectId: null,
      title: "Note",
      extension: "docx",
      contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      content: Buffer.from("docx"),
    })).rejects.toThrow("version write failed");

    const createdId = (fake.calls[0].payload as { id: string }).id;
    expect(fake.calls[1].filters).toContainEqual(["eq", "id", createdId]);
    expect(storage.deleteFile).toHaveBeenCalledOnce();
    fake.done();
  });
});
