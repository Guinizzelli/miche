import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  checkProjectAccess: vi.fn(),
  can: vi.fn(),
  resolveUserChatSelection: vi.fn(),
  getEffectiveApiKeys: vi.fn(),
  completeTextWithUsage: vi.fn(),
}));

vi.mock("../../lib/access", () => ({ checkProjectAccess: mocks.checkProjectAccess }));
vi.mock("../../lib/permissions", () => ({ can: mocks.can }));
vi.mock("../user/user.service", () => ({ resolveUserChatSelection: mocks.resolveUserChatSelection }));
vi.mock("../../lib/providerCredentials", () => ({ getEffectiveApiKeys: mocks.getEffectiveApiKeys }));
vi.mock("../../lib/llm", () => ({ completeTextWithUsage: mocks.completeTextWithUsage }));

import type { Db } from "../../lib/dbq/types";
import { createProjectStyleDraftV0 } from "./projects.styleDrafts";

const projectId = "00000000-0000-4000-8000-000000000001";

function mockDb() {
  const insert = vi.fn().mockResolvedValue({ error: null });
  const db = { from: vi.fn(() => ({ insert })) } as unknown as Db;
  return { db, insert };
}

describe("create V0 draft", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.checkProjectAccess.mockResolvedValue({ ok: true, projectRole: "owner", project: { org_id: "org-1" } });
    mocks.can.mockReturnValue(true);
    mocks.resolveUserChatSelection.mockResolvedValue({ ok: true, selectedModel: "openai/gpt-5.4-mini" });
    mocks.getEffectiveApiKeys.mockResolvedValue({});
  });

  it("copies an existing draft exactly and makes no model-selection or provider call", async () => {
    const { db, insert } = mockDb();
    const input = "\r\n  brouillon intact 😀\n\n";
    const result = await createProjectStyleDraftV0(db, {
      projectId, userId: "user-1", mode: "draft", input,
    });

    expect(result).toMatchObject({ ok: true, data: { status: "completed", original_input: input, v0_text: input, model_id: null, raw_result: null } });
    expect(mocks.resolveUserChatSelection).not.toHaveBeenCalled();
    expect(mocks.getEffectiveApiKeys).not.toHaveBeenCalled();
    expect(mocks.completeTextWithUsage).not.toHaveBeenCalled();
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ original_input: input, v0_text: input, model_id: null }));
  });

  it("makes one semantic call for instruction mode and persists the original brief", async () => {
    const { db, insert } = mockDb();
    mocks.completeTextWithUsage.mockResolvedValue({
      text: JSON.stringify({ text: "Premier jet.", content_constraints: ["court"], uncertainties: [] }),
      usage: { inputTokens: 21, outputTokens: 9 },
    });
    const input = "Rédige un texte bref.";
    const result = await createProjectStyleDraftV0(db, {
      projectId, userId: "user-1", mode: "instruction", input,
    });

    expect(result).toMatchObject({ ok: true, data: { status: "completed", original_input: input, v0_text: "Premier jet.", content_constraints: ["court"] } });
    expect(mocks.completeTextWithUsage).toHaveBeenCalledTimes(1);
    expect(mocks.completeTextWithUsage.mock.calls[0][0].user).toContain(input);
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ original_input: input, model_id: "openai/gpt-5.4-mini" }));
  });
});
