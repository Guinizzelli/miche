import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

type PipelexFlowConfig = {
  version: 1;
  steps: PipelexFlowStep[];
};

type PipelexFlowStep =
  | { id: string; type: "documents"; title?: string; next_step_id?: string; config?: Record<string, unknown> }
  | { id: string; type: "note"; title?: string; config?: Record<string, unknown> }
  | { id: string; type: "selection"; title?: string; next_step_id?: string; config?: { prompt?: string; choices?: string[]; var?: string } & Record<string, unknown> }
  | { id: string; type: "condition"; title?: string; config?: { var?: string; equals?: string; if_true_step_id?: string; if_false_step_id?: string } & Record<string, unknown> }
  | { id: string; type: "switch"; title?: string; config?: { var?: string; cases?: { value?: string; step_id?: string }[]; default_step_id?: string } & Record<string, unknown> }
  | { id: string; type: "prompt"; title?: string; next_step_id?: string; config?: { prompt_md?: string; output_var?: string; model?: string } & Record<string, unknown> }
  | { id: string; type: "response"; title?: string; next_step_id?: string; config?: { source_var?: string } & Record<string, unknown> };

type PipelexRunResult = {
  finalText: string;
  outputDir: string;
  methodPath: string;
};

type PipelexMapResult = {
  ok: boolean;
  method: string;
  methodPath: string;
  stdout: string;
  stderr: string;
  error?: string;
};

type PipelexCommandLog = {
  command: string;
  args: string[];
  cwd: string;
  stdout: string;
  stderr: string;
};

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function sanitizeIdentifier(raw: string, fallback: string): string {
  let value = raw.trim().replace(/[^A-Za-z0-9_]+/g, "_").replace(/_+/g, "_").replace(/^_+|_+$/g, "");
  if (!value) value = fallback;
  if (/^\d/.test(value)) value = `v_${value}`;
  return value.slice(0, 64);
}

function tomlString(value: string): string {
  return JSON.stringify(value);
}

function multilineToml(value: string): string {
  return `"""\n${value.replaceAll('"""', '\\"\\"\\"')}\n"""`;
}

function referencedTemplateVars(template: string): Set<string> {
  const normalized = template.replaceAll("\\r\\n", "\n").replaceAll("\\n", "\n");
  const vars = new Set<string>();
  for (const match of normalized.matchAll(/{{\s*([A-Za-z0-9_-]{1,64})\s*}}/g)) {
    vars.add(match[1]);
  }
  return vars;
}

function mikeTemplateToPipelex(template: string): string {
  const normalized = template.replaceAll("\\r\\n", "\n").replaceAll("\\n", "\n");
  return normalized.replace(/{{\s*([A-Za-z0-9_-]{1,64})\s*}}/g, (_match, name: string) => `\n@${name}\n`);
}

export function compileFlowToMthds(flow: PipelexFlowConfig, title = "Mike Canvas Pipelex Run"): string {
  const steps = flow.steps.filter((step) => step.type !== "note");
  const byId = new Map(steps.map((step) => [step.id, step]));
  const promptSteps = steps.filter((step): step is Extract<PipelexFlowStep, { type: "prompt" }> => step.type === "prompt");
  if (!promptSteps.length) throw new Error("Pipelex mode requires at least one Prompt step.");

  const usesDocuments = steps.some((step) => step.type === "documents");
  const selectionVars = new Map<string, string>();
  for (const step of steps) {
    if (step.type === "selection") {
      const varName = asString(step.config?.var) ?? "selection";
      selectionVars.set(varName, "UserSelection");
    }
  }

  const switchSteps = steps.filter((step): step is Extract<PipelexFlowStep, { type: "switch" }> => step.type === "switch");
  const mainStep = switchSteps[0] ?? promptSteps[0];
  const mainPipe = sanitizeIdentifier(mainStep.id, "main");
  const lines: string[] = [
    'domain      = "mike_canvas"',
    `description = ${tomlString(title)}`,
    `main_pipe   = ${tomlString(mainPipe)}`,
    "",
    "[concept]",
    'DocumentText  = "Plain text extracted from one or more Mike documents"',
    'UserSelection = "A user selection captured before workflow execution"',
    'CanvasResult  = "The final text result produced by a Canvas prompt"',
    "",
    "[pipe]",
    "",
  ];

  for (const step of switchSteps) {
    const pipeId = sanitizeIdentifier(step.id, "router");
    const varName = asString(step.config?.var) ?? "selection";
    const safeVar = sanitizeIdentifier(varName, "selection");
    const cases = step.config?.cases ?? [];
    if (!cases.length) throw new Error(`Switch "${step.title ?? step.id}" has no cases.`);

    const inputs = [
      ...(usesDocuments ? ['documents = "DocumentText"'] : []),
      `${safeVar} = "UserSelection"`,
    ];
    lines.push(
      `[pipe.${pipeId}]`,
      'type                = "PipeCondition"',
      `description         = ${tomlString(step.title ?? "Route Canvas execution")}`,
      `inputs              = { ${inputs.join(", ")} }`,
      'output              = "CanvasResult"',
      `expression_template = "{{ ${safeVar} }}"`,
    );
    const defaultTarget = asString(step.config?.default_step_id);
    if (defaultTarget) lines.push(`default_outcome     = ${tomlString(sanitizeIdentifier(defaultTarget, defaultTarget))}`);
    lines.push("", `[pipe.${pipeId}.outcomes]`);
    for (const item of cases) {
      const value = asString(item.value);
      const target = asString(item.step_id);
      if (!value || !target || !byId.has(target)) {
        throw new Error(`Switch "${step.title ?? step.id}" points to an invalid target.`);
      }
      lines.push(`${tomlString(value)} = ${tomlString(sanitizeIdentifier(target, target))}`);
    }
    lines.push("");
  }

  for (const step of promptSteps) {
    const pipeId = sanitizeIdentifier(step.id, "prompt");
    const prompt = asString(step.config?.prompt_md);
    if (!prompt) throw new Error(`Prompt "${step.title ?? step.id}" is empty.`);
    const refs = referencedTemplateVars(prompt);
    const inputs: string[] = [];
    if (usesDocuments && refs.has("documents")) inputs.push('documents = "DocumentText"');
    for (const varName of selectionVars.keys()) {
      if (refs.has(varName)) inputs.push(`${sanitizeIdentifier(varName, "selection")} = "UserSelection"`);
    }

    lines.push(
      `[pipe.${pipeId}]`,
      'type = "PipeLLM"',
      `description = ${tomlString(step.title ?? "Canvas prompt")}`,
      `inputs = { ${inputs.join(", ")} }`,
      'output = "CanvasResult"',
      'model = "$writing-factual-cheap"',
      `prompt = ${multilineToml(mikeTemplateToPipelex(prompt))}`,
      "",
    );
  }

  return `${lines.join("\n").trimEnd()}\n`;
}

function pipelexPocRoot(): string {
  return process.env.PIPELEX_CANVAS_POC_DIR ?? path.resolve(process.cwd(), "..", "..", "pipelex-canvas-poc");
}

function pipelexExe(root: string): string {
  return process.env.PIPELEX_CLI_PATH ?? path.join(root, ".venv", "Scripts", "pipelex.exe");
}

async function runCommand(params: {
  command: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
}): Promise<PipelexCommandLog> {
  return new Promise((resolve, reject) => {
    console.info("[pipelex-canvas] command_start", {
      command: params.command,
      args: params.args,
      cwd: params.cwd,
    });
    const child = spawn(params.command, params.args, {
      cwd: params.cwd,
      env: params.env,
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      const log = {
        command: params.command,
        args: params.args,
        cwd: params.cwd,
        stdout,
        stderr,
      };
      if (code === 0) {
        console.info("[pipelex-canvas] command_success", {
          command: params.command,
          args: params.args,
          stdout_tail: stdout.slice(-1000),
          stderr_tail: stderr.slice(-1000),
        });
        resolve(log);
      } else {
        console.error("[pipelex-canvas] command_failed", {
          command: params.command,
          args: params.args,
          code,
          stdout_tail: stdout.slice(-2000),
          stderr_tail: stderr.slice(-2000),
        });
        reject(new Error(`${params.command} ${params.args.join(" ")} failed with code ${code}\n${stderr || stdout}`));
      }
    });
  });
}

async function readPipelexFinalText(outputRoot: string): Promise<string> {
  const entries = await readdir(outputRoot, { withFileTypes: true });
  const outputDirs = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const latestOutputDir = outputDirs.length
    ? path.join(outputRoot, outputDirs[outputDirs.length - 1])
    : outputRoot;
  const mainStuffPath = path.join(latestOutputDir, "main_stuff.json");
  const raw = await readFile(mainStuffPath, "utf8");
  const parsed = JSON.parse(raw) as { text?: unknown };
  return typeof parsed.text === "string" ? parsed.text : raw;
}

export async function runFlowWithPipelex(params: {
  flow: PipelexFlowConfig;
  title?: string;
  inputs: Record<string, string>;
  openaiApiKey: string;
  dryRun?: boolean;
}): Promise<PipelexRunResult> {
  const root = pipelexPocRoot();
  const cli = pipelexExe(root);
  const workDir = path.join(os.tmpdir(), `mike-pipelex-${randomUUID()}`);
  const outputDir = path.join(workDir, "results");
  const methodPath = path.join(workDir, "workflow.mthds");
  const inputsPath = path.join(workDir, "inputs.json");

  await mkdir(outputDir, { recursive: true });
  await writeFile(methodPath, compileFlowToMthds(params.flow, params.title), "utf8");
  await writeFile(inputsPath, JSON.stringify(params.inputs, null, 2), "utf8");

  console.info("[pipelex-canvas] run_start", {
    root,
    cli,
    workDir,
    outputDir,
    methodPath,
    input_keys: Object.keys(params.inputs),
    dry_run: params.dryRun === true,
  });

  const env = {
    ...process.env,
    PYTHONUTF8: "1",
    DO_NOT_TRACK: "1",
    OPENAI_API_KEY: params.openaiApiKey,
  };

  try {
    await runCommand({ command: cli, args: ["validate", "bundle", methodPath], cwd: root, env });
    await runCommand({
      command: cli,
      args: [
        "run",
        "bundle",
        methodPath,
        "--inputs",
        inputsPath,
        ...(params.dryRun ? ["--dry-run"] : []),
        "--output-dir",
        outputDir,
      ],
      cwd: root,
      env,
    });

    return {
      finalText: await readPipelexFinalText(outputDir),
      outputDir,
      methodPath,
    };
  } catch (error) {
    console.error("[pipelex-canvas] run_failed", {
      workDir,
      message: error instanceof Error ? error.message : String(error),
    });
    await rm(workDir, { recursive: true, force: true });
    throw error;
  }
}

export async function mapFlowWithPipelex(params: {
  flow: PipelexFlowConfig;
  title?: string;
}): Promise<PipelexMapResult> {
  const root = pipelexPocRoot();
  const cli = pipelexExe(root);
  const workDir = path.join(os.tmpdir(), `mike-pipelex-map-${randomUUID()}`);
  const methodPath = path.join(workDir, "workflow.mthds");
  const method = compileFlowToMthds(params.flow, params.title);

  await mkdir(workDir, { recursive: true });
  await writeFile(methodPath, method, "utf8");

  const env = {
    ...process.env,
    PYTHONUTF8: "1",
    DO_NOT_TRACK: "1",
    OPENAI_API_KEY: process.env.OPENAI_API_KEY?.trim() || "dummy-for-validation",
  };

  console.info("[pipelex-canvas] map_start", {
    root,
    cli,
    workDir,
    methodPath,
    step_count: params.flow.steps.length,
  });

  try {
    const validation = await runCommand({
      command: cli,
      args: ["validate", "bundle", methodPath],
      cwd: root,
      env,
    });
    return {
      ok: true,
      method,
      methodPath,
      stdout: validation.stdout,
      stderr: validation.stderr,
    };
  } catch (error) {
    return {
      ok: false,
      method,
      methodPath,
      stdout: "",
      stderr: "",
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
