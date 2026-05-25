import { spawn } from "child_process";
import { mkdtemp, readFile, rm, writeFile } from "fs/promises";
import os from "os";
import path from "path";

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
].filter((value): value is string => !!value?.trim());

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await readFile(filePath);
    return true;
  } catch {
    return false;
  }
}

async function findChromeExecutable(): Promise<string> {
  for (const candidate of CHROME_CANDIDATES) {
    if (await fileExists(candidate)) return candidate;
  }
  throw new Error("HTML to PDF: Chrome/Edge executable not found. Set CHROME_PATH or install Chrome/Edge.");
}

function fileUrl(filePath: string): string {
  return `file:///${filePath.replace(/\\/g, "/").replace(/^\/+/, "")}`;
}

export async function htmlToPdfBuffer(html: string): Promise<Buffer> {
  const chrome = await findChromeExecutable();
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "mike-html-pdf-"));
  const htmlPath = path.join(tmpDir, "input.html");
  const pdfPath = path.join(tmpDir, "output.pdf");

  try {
    await writeFile(htmlPath, html, "utf8");
    await new Promise<void>((resolve, reject) => {
      const child = spawn(chrome, [
        "--headless=new",
        "--no-sandbox",
        "--disable-gpu",
        "--disable-gpu-compositing",
        "--disable-gpu-sandbox",
        "--disable-dev-shm-usage",
        "--disable-features=VizDisplayCompositor",
        "--disable-extensions",
        "--no-first-run",
        "--no-default-browser-check",
        "--print-to-pdf-no-header",
        "--no-pdf-header-footer",
        `--print-to-pdf=${pdfPath}`,
        fileUrl(htmlPath),
      ], {
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });

      let stderr = "";
      const timeout = setTimeout(() => {
        child.kill();
        reject(new Error("HTML to PDF: Chrome conversion timed out."));
      }, 45_000);

      child.stderr.on("data", (chunk) => {
        stderr += Buffer.from(chunk).toString("utf8");
      });
      child.on("error", (error) => {
        clearTimeout(timeout);
        reject(error);
      });
      child.on("exit", (code) => {
        clearTimeout(timeout);
        if (code === 0) {
          resolve();
        } else {
          reject(new Error(stderr.trim() || `HTML to PDF: Chrome exited with code ${code}.`));
        }
      });
    });
    return await readFile(pdfPath);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
}

export async function htmlToPngBuffer(html: string, options?: { width?: number; height?: number }): Promise<Buffer> {
  const chrome = await findChromeExecutable();
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "mike-html-png-"));
  const htmlPath = path.join(tmpDir, "input.html");
  const pngPath = path.join(tmpDir, "preview.png");
  const width = options?.width ?? 1100;
  const height = options?.height ?? 1500;

  try {
    await writeFile(htmlPath, html, "utf8");
    await new Promise<void>((resolve, reject) => {
      const child = spawn(chrome, [
        "--headless=new",
        "--no-sandbox",
        "--disable-gpu",
        "--disable-gpu-compositing",
        "--disable-gpu-sandbox",
        "--disable-dev-shm-usage",
        "--disable-features=VizDisplayCompositor",
        "--disable-extensions",
        "--no-first-run",
        "--no-default-browser-check",
        `--window-size=${width},${height}`,
        `--screenshot=${pngPath}`,
        fileUrl(htmlPath),
      ], {
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });

      let stderr = "";
      const timeout = setTimeout(() => {
        child.kill();
        reject(new Error("HTML screenshot: Chrome capture timed out."));
      }, 45_000);

      child.stderr.on("data", (chunk) => {
        stderr += Buffer.from(chunk).toString("utf8");
      });
      child.on("error", (error) => {
        clearTimeout(timeout);
        reject(error);
      });
      child.on("exit", (code) => {
        clearTimeout(timeout);
        if (code === 0) {
          resolve();
        } else {
          reject(new Error(stderr.trim() || `HTML screenshot: Chrome exited with code ${code}.`));
        }
      });
    });
    return await readFile(pngPath);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
}
