import { Router } from "express";
import { sendData } from "../http.js";
import { albumRoutes } from "./albums.js";
import { collaborationRoutes } from "./collaboration.js";
import { discussionRoutes } from "./discussions.js";
import { eventRoutes } from "./events.js";
import { groupRoutes } from "./groups.js";
import { pollRoutes } from "./polls.js";
import { ticketRoutes } from "./tickets.js";
import { userRoutes } from "./users.js";

const resources = [
  "users", "groups", "events", "threads and messages", "albums and photos",
  "polls and votes", "ticket types and tickets", "shopping lists", "carpools",
];

export function createApiRouter(db) {
  const router = Router();
  router.get("/", (_req, res) => sendData(res, { version: "v1", resources }));
  router.use("/users", userRoutes(db));
  router.use("/groups", groupRoutes(db));
  router.use("/events", eventRoutes(db));
  router.use("/", discussionRoutes(db));
  router.use("/", albumRoutes(db));
  router.use("/", pollRoutes(db));
  router.use("/", ticketRoutes(db));
  router.use("/", collaborationRoutes(db));
  return router;
}
