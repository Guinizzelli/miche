import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { getPipelexRuntimeStatus } from "./pipelex.runtime";

const execFileAsync = promisify(execFile);
const MAX_METHOD_BYTES = 1024 * 1024;
const VALIDATION_TIMEOUT_MS = 90_000;
const MAX_OUTPUT_BYTES = 1024 * 1024;

export type PipelexValidationResult = {
  ok: boolean;
  stdout: string;
  stderr: string;
  detail: string | null;
  runtime_state?: "disabled" | "unavailable";
};

type ProcessResult = { stdout?: string; stderr?: string };
type Execute = (
  command: string,
  args: string[],
  options: { timeout: number; windowsHide: boolean; maxBuffer: number },
) => Promise<ProcessResult>;

async function execute(
  command: string,
  args: string[],
  options: { timeout: number; windowsHide: boolean; maxBuffer: number },
): Promise<ProcessResult> {
  try {
    const result = await execFileAsync(command, args, options);
    return { stdout: result.stdout, stderr: result.stderr };
  } catch (error) {
    const processError = error as Error & { stdout?: string; stderr?: string };
    Object.assign(processError, {
      stdout: processError.stdout ?? "",
      stderr: processError.stderr ?? "",
    });
    throw processError;
  }
}

function cleanOutput(value: unknown, temporaryPath: string): string {
  return typeof value === "string"
    ? value.replaceAll(temporaryPath, "<bundle>").slice(0, MAX_OUTPUT_BYTES)
    : "";
}

export async function validatePipelexBundle(
  method: string,
  env: NodeJS.ProcessEnv = process.env,
  run: Execute = execute,
  statusCheck: typeof getPipelexRuntimeStatus = getPipelexRuntimeStatus,
): Promise<PipelexValidationResult> {
  if (Buffer.byteLength(method, "utf8") > MAX_METHOD_BYTES) {
    return { ok: false, stdout: "", stderr: "", detail: "The MTHDS bundle exceeds the 1 MB limit." };
  }

  const status = await statusCheck(env, async (command) => {
    const result = await run(command, ["--version"], {
      timeout: 2500,
      windowsHide: true,
      maxBuffer: 4096,
    });
    return `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  });
  if (status.state !== "ready") {
    return {
      ok: false,
      stdout: "",
      stderr: "",
      detail: status.detail ?? "Pipelex is unavailable.",
      runtime_state: status.state,
    };
  }

  const command = env.PIPELEX_BIN?.trim() || "pipelex";
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "mike-pipelex-"));
  const methodPath = path.join(temporaryDirectory, "workflow.mthds");
  try {
    await writeFile(methodPath, method, { encoding: "utf8", mode: 0o600 });
    try {
      const result = await run(command, ["validate", "bundle", methodPath], {
        timeout: VALIDATION_TIMEOUT_MS,
        windowsHide: true,
        maxBuffer: MAX_OUTPUT_BYTES,
      });
      return {
        ok: true,
        stdout: cleanOutput(result.stdout, temporaryDirectory),
        stderr: cleanOutput(result.stderr, temporaryDirectory),
        detail: null,
      };
    } catch (error) {
      const processError = error as Error & { stdout?: string; stderr?: string };
      return {
        ok: false,
        stdout: cleanOutput(processError.stdout, temporaryDirectory),
        stderr: cleanOutput(processError.stderr, temporaryDirectory),
        detail: cleanOutput(processError.message, temporaryDirectory),
      };
    }
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}
