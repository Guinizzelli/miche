import { describe, expect, it, vi } from "vitest";
import { getPipelexRuntimeStatus } from "../pipelex.runtime";

describe("getPipelexRuntimeStatus", () => {
  it("keeps the optional runtime disabled by default without probing", async () => {
    const probe = vi.fn();
    await expect(getPipelexRuntimeStatus({}, probe)).resolves.toEqual({
      enabled: false,
      state: "disabled",
      version: null,
      detail: "Pipelex is optional and has not been enabled for this deployment.",
    });
    expect(probe).not.toHaveBeenCalled();
  });

  it("uses the configured executable and reports its version when enabled", async () => {
    const probe = vi.fn().mockResolvedValue("Pipelex v0.29.0");
    await expect(
      getPipelexRuntimeStatus({ PIPELEX_ENABLED: "true", PIPELEX_BIN: "C:/bin/pipelex" }, probe),
    ).resolves.toMatchObject({ enabled: true, state: "ready", version: "v0.29.0" });
    expect(probe).toHaveBeenCalledWith("C:/bin/pipelex");
  });

  it("returns a safe unavailable status when the executable cannot start", async () => {
    const probe = vi.fn().mockRejectedValue(new Error("private path detail"));
    const status = await getPipelexRuntimeStatus({ PIPELEX_ENABLED: "true" }, probe);
    expect(status).toMatchObject({ enabled: true, state: "unavailable", version: null });
    expect(status.detail).not.toContain("private path detail");
  });
});
