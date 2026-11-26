import { z } from "zod";

export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function fail(status, code, message, details) {
  throw new HttpError(status, code, message, details);
}

export function parse(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) {
    fail(400, "VALIDATION_ERROR", "Le corps de la requête ne respecte pas le format attendu.", result.error.issues.map(({ path, message, code }) => ({ path, message, code })));
  }
  return result.data;
}

export const idSchema = z.coerce.number().int().positive();
export const idParam = (value, label = "id") => parse(z.object({ [label]: idSchema }), { [label]: value })[label];
export const isoDate = z.string().datetime({ offset: true });
export const text = (max = 5000) => z.string().trim().min(1).max(max);
export const optionalText = (max = 5000) => z.string().trim().max(max).nullable().optional();
export const bool = z.boolean().default(false);

export function requireRow(row, label = "Ressource") {
  if (!row) fail(404, "NOT_FOUND", `${label} introuvable.`);
  return row;
}

export function requireUser(db, userId) {
  return requireRow(db.prepare("SELECT id FROM users WHERE id = ?").get(userId), "Utilisateur");
}

export function requireEvent(db, eventId) {
  return requireRow(db.prepare("SELECT * FROM events WHERE id = ?").get(eventId), "Événement");
}

export function requireGroup(db, groupId) {
  return requireRow(db.prepare("SELECT * FROM social_groups WHERE id = ?").get(groupId), "Groupe");
}

export function isGroupMember(db, groupId, userId) {
  return Boolean(db.prepare("SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?").get(groupId, userId));
}

export function isGroupAdmin(db, groupId, userId) {
  return Boolean(db.prepare("SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ? AND role = 'admin'").get(groupId, userId));
}

export function isEventOrganizer(db, eventId, userId) {
  return Boolean(db.prepare("SELECT 1 FROM event_people WHERE event_id = ? AND user_id = ? AND role = 'organizer'").get(eventId, userId));
}

export function isEventParticipant(db, eventId, userId) {
  return Boolean(db.prepare("SELECT 1 FROM event_people WHERE event_id = ? AND user_id = ?").get(eventId, userId));
}

export function requireGroupMember(db, groupId, userId) {
  requireUser(db, userId);
  if (!isGroupMember(db, groupId, userId)) fail(403, "FORBIDDEN", "Cette action est réservée aux membres du groupe.");
}

export function requireEventParticipant(db, eventId, userId) {
  requireUser(db, userId);
  if (!isEventParticipant(db, eventId, userId)) fail(403, "FORBIDDEN", "Cette action est réservée aux participants de l'événement.");
}

export function requireEventOrganizer(db, eventId, userId) {
  requireUser(db, userId);
  if (!isEventOrganizer(db, eventId, userId)) fail(403, "FORBIDDEN", "Cette action est réservée aux organisateurs de l'événement.");
}

export function camelize(value) {
  if (Array.isArray(value)) return value.map(camelize);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, nested]) => [key.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase()), camelize(nested)]));
  }
  return value;
}

export function sendData(res, data, status = 200) {
  return res.status(status).json({ data: camelize(data) });
}

export function timestamp() {
  return new Date().toISOString();
}

export function updateColumns(db, table, id, values, columnMap) {
  const entries = Object.entries(values).filter(([, value]) => value !== undefined);
  if (entries.length === 0) return;
  const assignments = entries.map(([key]) => `${columnMap[key]} = ?`);
  assignments.push("updated_at = ?");
  const valuesToSet = entries.map(([key, value]) => value).concat(timestamp(), id);
  const result = db.prepare(`UPDATE ${table} SET ${assignments.join(", ")} WHERE id = ?`).run(...valuesToSet);
  if (result.changes === 0) requireRow(db.prepare(`SELECT id FROM ${table} WHERE id = ?`).get(id));
}

export const commonEntitySchema = {
  name: text(160),
  description: z.string().trim().max(5000).default(""),
};
