import { spawn } from "node:child_process";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  ...(process.platform === "win32"
    ? [
        "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
        "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
        "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
        "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
      ]
    : ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"]),
].filter((value): value is string => !!value?.trim());

async function findChromeExecutable(): Promise<string> {
  for (const candidate of CHROME_CANDIDATES) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      // Try the next configured or platform-default browser path.
    }
  }
  throw new Error("HTML to PDF: Chrome/Edge executable not found. Set CHROME_PATH or install Chromium.");
}

async function runChrome(args: string[], failureLabel: string): Promise<void> {
  const chrome = await findChromeExecutable();
  await new Promise<void>((resolve, reject) => {
    const child = spawn(chrome, args, {
      windowsHide: true,
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error(`${failureLabel}: Chromium timed out.`));
    }, 45_000);
    child.stderr.on("data", (chunk) => {
      stderr = `${stderr}${Buffer.from(chunk).toString("utf8")}`.slice(-12_000);
    });
    child.on("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.on("exit", (code) => {
      clearTimeout(timeout);
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `${failureLabel}: Chromium exited with code ${code}.`));
    });
  });
}

async function renderToTempFile(
  html: string,
  outputName: string,
  browserArgs: (outputPath: string, inputUrl: string) => string[],
): Promise<Buffer> {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "mike-html-render-"));
  const htmlPath = path.join(tmpDir, "input.html");
  const outputPath = path.join(tmpDir, outputName);
  try {
    await writeFile(htmlPath, html, "utf8");
    await runChrome(
      [
        "--headless=new",
        "--no-sandbox",
        "--disable-gpu",
        "--disable-dev-shm-usage",
        "--disable-extensions",
        "--disable-background-networking",
        "--host-resolver-rules=MAP * ~NOTFOUND",
        "--no-first-run",
        "--no-default-browser-check",
        ...browserArgs(outputPath, pathToFileURL(htmlPath).href),
      ],
      outputName.endsWith(".pdf") ? "HTML to PDF" : "HTML screenshot",
    );
    return await readFile(outputPath);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
}

export function htmlToPdfBuffer(html: string): Promise<Buffer> {
  return renderToTempFile(html, "output.pdf", (outputPath, inputUrl) => [
    "--print-to-pdf-no-header",
    "--no-pdf-header-footer",
    "--run-all-compositor-stages-before-draw",
    "--virtual-time-budget=3000",
    `--print-to-pdf=${outputPath}`,
    inputUrl,
  ]);
}

export function htmlToPngBuffer(
  html: string,
  options?: { width?: number; height?: number },
): Promise<Buffer> {
  const width = Math.max(320, Math.min(2400, Math.round(options?.width ?? 1100)));
  const height = Math.max(320, Math.min(3200, Math.round(options?.height ?? 1500)));
  return renderToTempFile(html, "preview.png", (outputPath, inputUrl) => [
    `--window-size=${width},${height}`,
    `--screenshot=${outputPath}`,
    inputUrl,
  ]);
}
