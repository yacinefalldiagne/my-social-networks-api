import express from "express";
import helmet from "helmet";
import { HttpError } from "./http.js";
import { createApiRouter } from "./routes/index.js";

export function createApp(db) {
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(express.json({ limit: "1mb" }));

  app.get("/", (_req, res) => res.json({
    name: "My Social Networks API",
    version: "2.0.0",
    description: "API REST événementielle documentée dans postman/My-Social-Networks-API.postman_collection.json.",
    health: "/health",
    api: "/api/v1",
  }));

  app.get("/health", (_req, res) => {
    try {
      const result = db.prepare("SELECT 1 AS ok").get();
      res.json({ status: result.ok === 1 ? "ok" : "error", database: "sqlite" });
    } catch {
      res.status(503).json({ status: "error", database: "unavailable" });
    }
  });

  app.use("/api/v1", createApiRouter(db));
  app.use((_req, res) => res.status(404).json({ error: { code: "NOT_FOUND", message: "Route introuvable." } }));
  app.use((error, _req, res, _next) => {
    if (error instanceof HttpError) {
      return res.status(error.status).json({ error: { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) } });
    }
    if (error?.code?.startsWith("SQLITE_CONSTRAINT")) {
      const conflict = error.code === "SQLITE_CONSTRAINT_UNIQUE" || error.code === "SQLITE_CONSTRAINT_PRIMARYKEY";
      return res.status(conflict ? 409 : 400).json({
        error: {
          code: conflict ? "CONFLICT" : "CONSTRAINT_VIOLATION",
          message: conflict ? "Cette ressource existe déjà ou entre en conflit avec une règle métier." : "La requête viole une contrainte de données.",
        },
      });
    }
    if (error?.type === "entity.parse.failed") {
      return res.status(400).json({ error: { code: "INVALID_JSON", message: "Le corps JSON est invalide." } });
    }
    console.error("[api] unexpected error", error);
    return res.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Une erreur interne est survenue." } });
  });
  return app;
}
