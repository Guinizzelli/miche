import { describe, expect, it, vi } from "vitest";

const { generateDocx } = vi.hoisted(() => ({
  generateDocx: vi.fn(),
}));

vi.mock("../tools/documentOps", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../tools/documentOps")>()),
  generateDocx: (...args: unknown[]) => generateDocx(...args),
}));

import { UserFacingError } from "../../../../lib/userFacingError";
import { runToolCalls } from "../tools/toolDispatcher";

describe("generate_docx failure handling", () => {
  it("surfaces a safe retry message instead of registering an empty document", async () => {
    generateDocx.mockResolvedValueOnce({
      error: "Failed to record generated document: database unavailable",
    });
    const writes: string[] = [];

    await expect(
      runToolCalls(
        [
          {
            id: "docx-call",
            function: {
              name: "generate_docx",
              arguments: JSON.stringify({ title: "Research Agreement", sections: [] }),
            },
          },
        ],
        new Map(),
        "user-1",
        {} as never,
        (event) => writes.push(event),
      ),
    ).rejects.toMatchObject({
      constructor: UserFacingError,
      message: "Mike couldn't create the Word document. Please try again.",
    });

    expect(writes.join("")).toContain('"type":"doc_created_start"');
    expect(writes.join("")).not.toContain('"type":"doc_created"');
  });
});
