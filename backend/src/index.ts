import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { readFile } from "node:fs/promises";
import { chatRouter } from "./routes/chat";
import { projectsRouter } from "./routes/projects";
import { projectChatRouter } from "./routes/projectChat";
import { documentsRouter } from "./routes/documents";
import { tabularRouter } from "./routes/tabular";
import { workflowsRouter } from "./routes/workflows";
import { userRouter } from "./routes/user";
import { downloadsRouter } from "./routes/downloads";
import { workflowRunsRouter } from "./routes/workflowRuns";
import { automationsRouter } from "./routes/automations";
import { projectNotesRouter } from "./routes/projectNotes";
import { docxAnalysisTemplatesRouter } from "./routes/docxAnalysisTemplates";
import { atelierRouter } from "./routes/atelier";

const app = express();
const portValue = Number(process.env.PORT ?? 3001);
if (!Number.isInteger(portValue) || portValue < 1 || portValue > 65535) {
  throw new Error(`Invalid PORT value: ${process.env.PORT}`);
}
const PORT = portValue;
const isProduction = process.env.NODE_ENV === "production";
const hostedStartupStatusFile = process.env.MIKE_HOSTED_STARTUP_STATUS_FILE;

async function hostedStartupStatus(): Promise<string> {
  if (!hostedStartupStatusFile) return "ready";
  try {
    return (await readFile(hostedStartupStatusFile, "utf8")).trim();
  } catch {
    return "pending";
  }
}

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function minutes(value: number): number {
  return value * 60 * 1000;
}

function hours(value: number): number {
  return minutes(value * 60);
}

function originFromHost(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    return new URL(value.includes("://") ? value : `https://${value}`).origin;
  } catch {
    return undefined;
  }
}

function makeLimiter(options: {
  windowMs: number;
  max: number;
  message?: string;
}) {
  return rateLimit({
    windowMs: options.windowMs,
    max: options.max,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => req.method === "OPTIONS",
    message: {
      detail:
        options.message ?? "Too many requests. Please try again later.",
    },
  });
}

const generalLimiter = makeLimiter({
  windowMs: minutes(envInt("RATE_LIMIT_GENERAL_WINDOW_MINUTES", 15)),
  max: envInt("RATE_LIMIT_GENERAL_MAX", 300),
});

const chatLimiter = makeLimiter({
  windowMs: minutes(envInt("RATE_LIMIT_CHAT_WINDOW_MINUTES", 15)),
  max: envInt("RATE_LIMIT_CHAT_MAX", 30),
  message: "Too many chat requests. Please try again later.",
});

const chatCreateLimiter = makeLimiter({
  windowMs: minutes(envInt("RATE_LIMIT_CHAT_CREATE_WINDOW_MINUTES", 15)),
  max: envInt("RATE_LIMIT_CHAT_CREATE_MAX", 60),
});

const uploadLimiter = makeLimiter({
  windowMs: hours(envInt("RATE_LIMIT_UPLOAD_WINDOW_HOURS", 1)),
  max: envInt("RATE_LIMIT_UPLOAD_MAX", 50),
  message: "Too many upload requests. Please try again later.",
});

app.disable("x-powered-by");
app.set("trust proxy", envInt("TRUST_PROXY_HOPS", 1));

app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    hsts: isProduction
      ? {
          maxAge: 15552000,
          includeSubDomains: true,
        }
      : false,
    referrerPolicy: { policy: "no-referrer" },
  }),
);

app.use(
  cors({
    origin: (origin, cb) => {
      // Allow typical local dev origins (localhost vs 127.0.0.1) plus any
      // explicit FRONTEND_URL override. If origin is undefined (same-origin
      // or non-browser clients), allow it.
      if (!origin) return cb(null, true);
      const explicit = process.env.FRONTEND_URL;
      const allowed = new Set<string>([
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        ...[
          explicit,
          originFromHost(process.env.VERCEL_URL),
          originFromHost(process.env.VERCEL_PROJECT_PRODUCTION_URL),
        ].filter((value): value is string => Boolean(value)),
      ]);
      if (allowed.has(origin)) return cb(null, true);
      return cb(new Error(`CORS: origin not allowed: ${origin}`));
    },
    credentials: true,
  }),
);

const apiPathPrefix = process.env.API_PATH_PREFIX?.replace(/\/+$/, "");
if (apiPathPrefix) {
  app.use((req, _res, next) => {
    if (req.url === apiPathPrefix) {
      req.url = "/";
    } else if (req.url.startsWith(`${apiPathPrefix}/`)) {
      req.url = req.url.slice(apiPathPrefix.length);
    }
    next();
  });
}

app.use(async (req, res, next) => {
  if (
    !hostedStartupStatusFile ||
    req.path === "/health" ||
    req.method === "OPTIONS"
  ) {
    return next();
  }

  const deadline = Date.now() + 55_000;
  while (Date.now() < deadline) {
    const status = await hostedStartupStatus();
    if (status === "ready") return next();
    if (status === "failed") {
      return res
        .status(503)
        .json({ detail: "API database initialization failed" });
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  return res
    .status(503)
    .json({ detail: "API is still initializing; retry shortly" });
});

app.use(generalLimiter);

app.use(express.json({ limit: "50mb" }));

app.post("/chat", chatLimiter);
app.post("/projects/:projectId/chat", chatLimiter);
app.post("/tabular-review/:reviewId/chat", chatLimiter);
app.post("/tabular-review/:reviewId/generate", chatLimiter);
app.post("/chat/create", chatCreateLimiter);
app.post("/chat/:chatId/generate-title", chatCreateLimiter);
app.post("/single-documents", uploadLimiter);
app.post("/single-documents/:documentId/versions", uploadLimiter);
app.post("/projects/:projectId/documents", uploadLimiter);
app.post("/automations", uploadLimiter);

app.use("/chat", chatRouter);
app.use("/projects/:projectId/notes", projectNotesRouter);
app.use("/projects", projectsRouter);
app.use("/projects/:projectId/chat", projectChatRouter);
app.use("/single-documents", documentsRouter);
app.use("/tabular-review", tabularRouter);
app.use("/workflows", workflowsRouter);
app.use("/user", userRouter);
app.use("/users", userRouter);
app.use("/download", downloadsRouter);
app.use("/automations", automationsRouter);
app.use("/docx-analysis-templates", docxAnalysisTemplatesRouter);
app.use("/atelier", atelierRouter);
app.use("/", workflowRunsRouter);

app.get("/health", async (_req, res) => {
  const ready = (await hostedStartupStatus()) === "ready";
  res.status(ready ? 200 : 503).json({ ok: ready, ready });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Mike backend listening on 0.0.0.0:${PORT}`);
});
