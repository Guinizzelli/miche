import { describe, expect, it, vi } from "vitest";
import { validatePipelexBundle } from "../pipelex.runner";

const readyStatus = vi.fn().mockResolvedValue({
  enabled: true,
  state: "ready",
  version: "0.29.0",
  detail: null,
});

describe("validatePipelexBundle", () => {
  it("runs the validator with an isolated temp bundle and cleans the path from logs", async () => {
    const run = vi.fn(async (_command: string, args: string[]) => ({
      stdout: "Validation succeeded",
      stderr: `checked ${args[2]}`,
    }));
    const result = await validatePipelexBundle(
      'domain = "mike_canvas"',
      { PIPELEX_ENABLED: "true", PIPELEX_BIN: "C:/bin/pipelex" },
      run,
      readyStatus,
    );

    expect(result).toMatchObject({ ok: true, stdout: "Validation succeeded" });
    expect(result.stderr).toMatch(/checked <bundle>[\\/]workflow\.mthds/);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0][0]).toBe("C:/bin/pipelex");
    expect(run.mock.calls[0][1]?.slice(0, 2)).toEqual(["validate", "bundle"]);
  });

  it("returns validation output without leaking the temporary directory", async () => {
    const run = vi.fn(async (_command: string, args: string[]) => {
      throw Object.assign(new Error(`Pipelex exited with code 1 for ${args[2]}`), {
        stdout: "",
        stderr: `invalid bundle at ${args[2]}`,
      });
    });
    const result = await validatePipelexBundle("bad", {}, run, readyStatus);

    expect(result.ok).toBe(false);
    expect(result.stderr).toMatch(/invalid bundle at <bundle>[\\/]workflow\.mthds/);
    expect(result.detail).not.toContain("mike-pipelex-");
  });

  it("rejects oversized bundles before probing or executing Pipelex", async () => {
    const statusCheck = vi.fn();
    const run = vi.fn();
    const result = await validatePipelexBundle("x".repeat(1024 * 1024 + 1), {}, run, statusCheck);
    expect(result).toMatchObject({ ok: false, detail: "The MTHDS bundle exceeds the 1 MB limit." });
    expect(statusCheck).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it("does not run validation while the runtime is disabled", async () => {
    const run = vi.fn();
    const statusCheck = vi.fn().mockResolvedValue({
      enabled: false,
      state: "disabled",
      version: null,
      detail: "Pipelex is optional and has not been enabled for this deployment.",
    });
    const result = await validatePipelexBundle("bundle", {}, run, statusCheck);
    expect(result.ok).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });
});
