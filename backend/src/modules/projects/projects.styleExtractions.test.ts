import { describe, expect, it } from "vitest";
import type { Db } from "../../lib/dbq/types";
import {
  createProjectStyleExtractionRun,
  styleExtractionRunStatus,
} from "./projects.styleExtractions";

describe("project style extraction edge cases", () => {
  it("does not present a run without result rows as completed", () => {
    expect(styleExtractionRunStatus({ queued: 0, running: 0, completed: 0, failed: 0 })).toBe("failed");
  });

  it("rejects malformed project and document identifiers before database access", async () => {
    const result = await createProjectStyleExtractionRun({} as Db, {
      projectId: "not-a-uuid",
      userId: "user",
      documentIds: ["also-not-a-uuid"],
      axes: ["vanilla"],
    });

    expect(result).toMatchObject({ ok: false, kind: "validation" });
  });
});
