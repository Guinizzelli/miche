import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type PipelexRuntimeStatus = {
  enabled: boolean;
  state: "disabled" | "ready" | "unavailable";
  version: string | null;
  detail: string | null;
};

type Probe = (command: string) => Promise<string>;

async function probeVersion(command: string): Promise<string> {
  const result = await execFileAsync(command, ["--version"], {
    timeout: 2500,
    windowsHide: true,
    maxBuffer: 4096,
  });
  return `${result.stdout}\n${result.stderr}`.trim();
}

export async function getPipelexRuntimeStatus(
  env: NodeJS.ProcessEnv = process.env,
  probe: Probe = probeVersion,
): Promise<PipelexRuntimeStatus> {
  const enabled = env.PIPELEX_ENABLED?.trim().toLowerCase() === "true";
  if (!enabled) {
    return {
      enabled: false,
      state: "disabled",
      version: null,
      detail: "Pipelex is optional and has not been enabled for this deployment.",
    };
  }

  const command = env.PIPELEX_BIN?.trim() || "pipelex";
  try {
    const output = await probe(command);
    const version =
      output.match(/\bv?\d+\.\d+(?:\.\d+)?(?:[-+][\w.-]+)?\b/i)?.[0] ||
      output.slice(0, 120) ||
      "Available";
    return { enabled: true, state: "ready", version, detail: null };
  } catch {
    return {
      enabled: true,
      state: "unavailable",
      version: null,
      detail: "Pipelex is enabled, but its CLI could not be started. Check PIPELEX_BIN and the runtime installation.",
    };
  }
}
