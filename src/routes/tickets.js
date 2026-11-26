import { Router } from "express";
import { z } from "zod";
import { fail, idParam, idSchema, parse, requireEvent, requireEventOrganizer, requireRow, sendData, text, timestamp } from "../http.js";

const typeSchema = z.object({ eventId: idSchema, createdById: idSchema, name: text(120), price: z.number().finite().min(0), quantity: z.number().int().min(0) }).strict();
const typeUpdateSchema = z.object({ name: text(120).optional(), price: z.number().finite().min(0).optional(), quantity: z.number().int().min(0).optional(), userId: idSchema }).strict().refine(({ name, price, quantity }) => name !== undefined || price !== undefined || quantity !== undefined);
const purchaseSchema = z.object({ ticketTypeId: idSchema, firstName: text(100), lastName: text(100), email: z.string().trim().email().max(254).transform((email) => email.toLowerCase()), address: text(500) }).strict();
const buyerUpdateSchema = z.object({ firstName: text(100).optional(), lastName: text(100).optional(), email: z.string().trim().email().max(254).transform((email) => email.toLowerCase()).optional(), address: text(500).optional() }).strict().refine((value) => Object.keys(value).length > 0);

export function ticketRoutes(db) {
  const router = Router();
  const getType = (id) => requireRow(db.prepare("SELECT * FROM ticket_types WHERE id = ?").get(id), "Type de billet");
  const getTicket = (id) => requireRow(db.prepare("SELECT * FROM tickets WHERE id = ?").get(id), "Billet");

  router.get("/ticket-types", (req, res) => {
    const eventId = req.query.eventId ? idParam(req.query.eventId, "eventId") : null;
    const types = eventId ? db.prepare("SELECT * FROM ticket_types WHERE event_id = ? ORDER BY id").all(eventId) : db.prepare("SELECT * FROM ticket_types ORDER BY id").all();
    return sendData(res, types.map((type) => ({ ...type, sold: db.prepare("SELECT COUNT(*) AS count FROM tickets WHERE ticket_type_id = ?").get(type.id).count })));
  });
  router.post("/ticket-types", (req, res) => {
    const input = parse(typeSchema, req.body);
    const event = requireEvent(db, input.eventId);
    if (event.visibility !== "public") fail(409, "TICKETS_REQUIRE_PUBLIC_EVENT", "La billetterie est disponible uniquement pour les événements publics.");
    requireEventOrganizer(db, input.eventId, input.createdById);
    const createdAt = timestamp();
    const result = db.prepare("INSERT INTO ticket_types (event_id, name, price, quantity, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run(input.eventId, input.name, input.price, input.quantity, createdAt, createdAt);
    return sendData(res, getType(Number(result.lastInsertRowid)), 201);
  });
  router.get("/ticket-types/:id", (req, res) => sendData(res, getType(idParam(req.params.id))));
  router.put("/ticket-types/:id", (req, res) => {
    const id = idParam(req.params.id);
    const type = getType(id);
    const input = parse(typeUpdateSchema, req.body);
    requireEventOrganizer(db, type.event_id, input.userId);
    const sold = db.prepare("SELECT COUNT(*) AS count FROM tickets WHERE ticket_type_id = ?").get(id).count;
    if (input.quantity !== undefined && input.quantity < sold) fail(409, "CAPACITY_BELOW_SOLD", "La capacité ne peut pas être inférieure au nombre de billets déjà vendus.");
    const fields = Object.entries({ name: input.name, price: input.price, quantity: input.quantity }).filter(([, value]) => value !== undefined);
    db.prepare(`UPDATE ticket_types SET ${fields.map(([key]) => `${key} = ?`).join(", ")}, updated_at = ? WHERE id = ?`).run(...fields.map(([, value]) => value), timestamp(), id);
    return sendData(res, getType(id));
  });
  router.delete("/ticket-types/:id", (req, res) => {
    const id = idParam(req.params.id);
    const type = getType(id);
    const userId = idParam(req.query.userId, "userId");
    requireEventOrganizer(db, type.event_id, userId);
    if (db.prepare("SELECT 1 FROM tickets WHERE ticket_type_id = ? LIMIT 1").get(id)) fail(409, "TICKET_TYPE_HAS_SALES", "Un type de billet vendu ne peut pas être supprimé.");
    db.prepare("DELETE FROM ticket_types WHERE id = ?").run(id);
    return res.status(204).end();
  });

  router.get("/events/:eventId/tickets", (req, res) => {
    const eventId = idParam(req.params.eventId, "eventId");
    requireEvent(db, eventId);
    return sendData(res, db.prepare("SELECT * FROM tickets WHERE event_id = ? ORDER BY id").all(eventId));
  });
  router.post("/events/:eventId/tickets", (req, res) => {
    const eventId = idParam(req.params.eventId, "eventId");
    const event = requireEvent(db, eventId);
    if (event.visibility !== "public") fail(409, "TICKETS_REQUIRE_PUBLIC_EVENT", "La billetterie est disponible uniquement pour les événements publics.");
    const input = parse(purchaseSchema, req.body);
    const type = getType(input.ticketTypeId);
    if (type.event_id !== eventId) fail(400, "TICKET_EVENT_MISMATCH", "Ce type de billet n'appartient pas à cet événement.");
    const purchase = db.transaction(() => {
      const sold = db.prepare("SELECT COUNT(*) AS count FROM tickets WHERE ticket_type_id = ?").get(type.id).count;
      if (sold >= type.quantity) fail(409, "TICKET_CAPACITY_REACHED", "Tous les billets de ce type ont été vendus.");
      if (db.prepare("SELECT 1 FROM tickets WHERE event_id = ? AND email = ? COLLATE NOCASE").get(eventId, input.email)) fail(409, "ONE_TICKET_PER_PERSON", "Chaque personne ne peut obtenir qu'un seul billet pour cet événement.");
      return db.prepare("INSERT INTO tickets (event_id, ticket_type_id, first_name, last_name, email, address, purchased_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(eventId, type.id, input.firstName, input.lastName, input.email, input.address, timestamp());
    });
    const result = purchase();
    return sendData(res, getTicket(Number(result.lastInsertRowid)), 201);
  });
  router.get("/tickets/:id", (req, res) => sendData(res, getTicket(idParam(req.params.id))));
  router.put("/tickets/:id", (req, res) => {
    const id = idParam(req.params.id);
    getTicket(id);
    const input = parse(buyerUpdateSchema, req.body);
    const entries = Object.entries(input);
    const columns = { firstName: "first_name", lastName: "last_name", email: "email", address: "address" };
    db.prepare(`UPDATE tickets SET ${entries.map(([key]) => `${columns[key]} = ?`).join(", ")} WHERE id = ?`).run(...entries.map(([, value]) => value), id);
    return sendData(res, getTicket(id));
  });
  router.delete("/tickets/:id", (req, res) => {
    const id = idParam(req.params.id);
    getTicket(id);
    db.prepare("DELETE FROM tickets WHERE id = ?").run(id);
    return res.status(204).end();
  });
  return router;
}
