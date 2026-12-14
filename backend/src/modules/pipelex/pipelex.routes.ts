import { Router } from "express";
import { requireAuth } from "../../middleware/auth";
import { asyncRoute, routerErrorHandler } from "../../middleware/asyncRoute";
import { getPipelexRuntimeStatus } from "./pipelex.runtime";
import { validatePipelexBundle } from "./pipelex.runner";

export const pipelexRouter = Router();

pipelexRouter.get("/status", requireAuth, asyncRoute(async (_req, res) => {
  res.json(await getPipelexRuntimeStatus());
}));

pipelexRouter.post("/validate", requireAuth, asyncRoute(async (req, res) => {
  if (typeof req.body?.method !== "string" || !req.body.method.trim()) {
    return void res.status(400).json({ detail: "method must be a non-empty MTHDS string" });
  }
  const result = await validatePipelexBundle(req.body.method);
  if (result.runtime_state === "disabled") {
    return void res.status(409).json(result);
  }
  if (result.runtime_state === "unavailable") {
    return void res.status(503).json(result);
  }
  res.status(result.ok ? 200 : 422).json(result);
}));

pipelexRouter.use(routerErrorHandler("[pipelex]"));
