import { describe, expect, it } from "vitest";
import type { Db } from "../../lib/dbq/types";
import {
  createProjectStyleExtractionRun,
  styleExtractionClaimAction,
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

  it("claims queued work once, defers active duplicates, and makes stale work reclaimable", () => {
    const now = Date.parse("2026-11-25T12:00:00.000Z");
    expect(styleExtractionClaimAction("queued", null, now)).toBe("claim_queued");
    expect(styleExtractionClaimAction("running", "2026-11-25T11:59:00.000Z", now)).toBe("defer");
    expect(styleExtractionClaimAction("running", "2026-11-25T11:49:59.000Z", now)).toBe("claim_stale");
    expect(styleExtractionClaimAction("completed", "2026-11-25T11:00:00.000Z", now)).toBe("skip");
    expect(styleExtractionClaimAction("failed", null, now)).toBe("skip");
  });
});
