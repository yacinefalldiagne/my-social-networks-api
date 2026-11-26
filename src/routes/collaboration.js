import { Router } from "express";
import { z } from "zod";
import { fail, idParam, idSchema, parse, requireEvent, requireEventParticipant, requireRow, sendData, text, timestamp, updateColumns } from "../http.js";

const itemSchema = z.object({ userId: idSchema, name: text(160), quantity: z.number().int().positive(), arrivalAt: z.string().datetime({ offset: true }) }).strict();
const itemUpdateSchema = z.object({ userId: idSchema, name: text(160).optional(), quantity: z.number().int().positive().optional(), arrivalAt: z.string().datetime({ offset: true }).optional() }).strict().refine(({ name, quantity, arrivalAt }) => name !== undefined || quantity !== undefined || arrivalAt !== undefined);
const rideSchema = z.object({ userId: idSchema, startLocation: text(300), departureAt: z.string().datetime({ offset: true }), price: z.number().finite().min(0), seatsAvailable: z.number().int().positive(), maxDetourMinutes: z.number().int().min(0) }).strict();
const rideUpdateSchema = z.object({ userId: idSchema, startLocation: text(300).optional(), departureAt: z.string().datetime({ offset: true }).optional(), price: z.number().finite().min(0).optional(), seatsAvailable: z.number().int().positive().optional(), maxDetourMinutes: z.number().int().min(0).optional() }).strict().refine(({ startLocation, departureAt, price, seatsAvailable, maxDetourMinutes }) => [startLocation, departureAt, price, seatsAvailable, maxDetourMinutes].some((value) => value !== undefined));

export function collaborationRoutes(db) {
  const router = Router();
  const getItem = (id) => requireRow(db.prepare("SELECT * FROM shopping_items WHERE id = ?").get(id), "Article de la liste");
  const getRide = (id) => requireRow(db.prepare("SELECT * FROM carpools WHERE id = ?").get(id), "Trajet de covoiturage");
  const checkFeature = (eventId, column, featureName) => {
    const event = requireEvent(db, eventId);
    if (!event[column]) fail(409, "EVENT_FEATURE_DISABLED", `La fonctionnalité ${featureName} n'est pas activée pour cet événement.`);
  };

  router.get("/events/:eventId/shopping-items", (req, res) => {
    const eventId = idParam(req.params.eventId, "eventId");
    checkFeature(eventId, "shopping_list_enabled", "liste de courses");
    return sendData(res, db.prepare("SELECT * FROM shopping_items WHERE event_id = ? ORDER BY id").all(eventId));
  });
  router.post("/events/:eventId/shopping-items", (req, res) => {
    const eventId = idParam(req.params.eventId, "eventId");
    checkFeature(eventId, "shopping_list_enabled", "liste de courses");
    const input = parse(itemSchema, req.body);
    requireEventParticipant(db, eventId, input.userId);
    const createdAt = timestamp();
    const result = db.prepare("INSERT INTO shopping_items (event_id, user_id, name, quantity, arrival_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(eventId, input.userId, input.name, input.quantity, input.arrivalAt, createdAt, createdAt);
    return sendData(res, getItem(Number(result.lastInsertRowid)), 201);
  });
  router.get("/shopping-items/:id", (req, res) => sendData(res, getItem(idParam(req.params.id))));
  router.put("/shopping-items/:id", (req, res) => {
    const id = idParam(req.params.id);
    const item = getItem(id);
    const input = parse(itemUpdateSchema, req.body);
    if (input.userId !== item.user_id) fail(403, "AUTHOR_REQUIRED", "Seul le membre qui a ajouté l'article peut le modifier.");
    requireEventParticipant(db, item.event_id, input.userId);
    const { userId: _userId, ...fields } = input;
    updateColumns(db, "shopping_items", id, fields, { name: "name", quantity: "quantity", arrivalAt: "arrival_at" });
    return sendData(res, getItem(id));
  });
  router.delete("/shopping-items/:id", (req, res) => {
    const id = idParam(req.params.id);
    const item = getItem(id);
    const userId = idParam(req.query.userId, "userId");
    if (item.user_id !== userId) fail(403, "AUTHOR_REQUIRED", "Seul le membre qui a ajouté l'article peut le supprimer.");
    requireEventParticipant(db, item.event_id, userId);
    db.prepare("DELETE FROM shopping_items WHERE id = ?").run(id);
    return res.status(204).end();
  });

  router.get("/events/:eventId/carpools", (req, res) => {
    const eventId = idParam(req.params.eventId, "eventId");
    checkFeature(eventId, "carpool_enabled", "covoiturage");
    return sendData(res, db.prepare("SELECT * FROM carpools WHERE event_id = ? ORDER BY departure_at").all(eventId));
  });
  router.post("/events/:eventId/carpools", (req, res) => {
    const eventId = idParam(req.params.eventId, "eventId");
    checkFeature(eventId, "carpool_enabled", "covoiturage");
    const input = parse(rideSchema, req.body);
    requireEventParticipant(db, eventId, input.userId);
    const createdAt = timestamp();
    const result = db.prepare("INSERT INTO carpools (event_id, user_id, start_location, departure_at, price, seats_available, max_detour_minutes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(eventId, input.userId, input.startLocation, input.departureAt, input.price, input.seatsAvailable, input.maxDetourMinutes, createdAt, createdAt);
    return sendData(res, getRide(Number(result.lastInsertRowid)), 201);
  });
  router.get("/carpools/:id", (req, res) => sendData(res, getRide(idParam(req.params.id))));
  router.put("/carpools/:id", (req, res) => {
    const id = idParam(req.params.id);
    const ride = getRide(id);
    const input = parse(rideUpdateSchema, req.body);
    if (input.userId !== ride.user_id) fail(403, "AUTHOR_REQUIRED", "Seul le conducteur peut modifier cette annonce.");
    requireEventParticipant(db, ride.event_id, input.userId);
    const { userId: _userId, ...fields } = input;
    updateColumns(db, "carpools", id, fields, { startLocation: "start_location", departureAt: "departure_at", price: "price", seatsAvailable: "seats_available", maxDetourMinutes: "max_detour_minutes" });
    return sendData(res, getRide(id));
  });
  router.delete("/carpools/:id", (req, res) => {
    const id = idParam(req.params.id);
    const ride = getRide(id);
    const userId = idParam(req.query.userId, "userId");
    if (ride.user_id !== userId) fail(403, "AUTHOR_REQUIRED", "Seul le conducteur peut supprimer cette annonce.");
    requireEventParticipant(db, ride.event_id, userId);
    db.prepare("DELETE FROM carpools WHERE id = ?").run(id);
    return res.status(204).end();
  });
  return router;
}
