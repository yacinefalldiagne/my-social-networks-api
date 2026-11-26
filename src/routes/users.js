import { Router } from "express";
import { z } from "zod";
import { fail, idParam, idSchema, optionalText, parse, requireRow, sendData, text, timestamp, updateColumns } from "../http.js";

const createSchema = z.object({
  firstName: text(100),
  lastName: text(100),
  email: z.string().trim().email().max(254).transform((email) => email.toLowerCase()),
  phone: optionalText(40),
  bio: optionalText(1000),
  avatarUrl: z.string().url().nullable().optional(),
}).strict();
const updateSchema = createSchema.partial().refine((value) => Object.keys(value).length > 0, "Au moins un champ doit être fourni.");
const columns = { firstName: "first_name", lastName: "last_name", email: "email", phone: "phone", bio: "bio", avatarUrl: "avatar_url" };

export function userRoutes(db) {
  const router = Router();
  const getUser = (id) => requireRow(db.prepare("SELECT * FROM users WHERE id = ?").get(id), "Utilisateur");

  router.get("/", (_req, res) => sendData(res, db.prepare("SELECT * FROM users ORDER BY id").all()));
  router.post("/", (req, res) => {
    const input = parse(createSchema, req.body);
    const createdAt = timestamp();
    const result = db.prepare(`INSERT INTO users (first_name, last_name, email, phone, bio, avatar_url, created_at, updated_at) VALUES (@firstName, @lastName, @email, @phone, @bio, @avatarUrl, @createdAt, @createdAt)`).run({ ...input, createdAt, phone: input.phone ?? null, bio: input.bio ?? null, avatarUrl: input.avatarUrl ?? null });
    return sendData(res, getUser(Number(result.lastInsertRowid)), 201);
  });
  router.get("/:id", (req, res) => sendData(res, getUser(idParam(req.params.id))));
  router.put("/:id", (req, res) => {
    const id = idParam(req.params.id);
    getUser(id);
    const input = parse(updateSchema, req.body);
    updateColumns(db, "users", id, input, columns);
    return sendData(res, getUser(id));
  });
  router.delete("/:id", (req, res) => {
    const id = idParam(req.params.id);
    getUser(id);
    const soleAdmin = db.prepare(`SELECT gm.group_id FROM group_members gm WHERE gm.user_id = ? AND gm.role = 'admin' AND (SELECT COUNT(*) FROM group_members others WHERE others.group_id = gm.group_id AND others.role = 'admin') = 1 LIMIT 1`).get(id);
    if (soleAdmin) fail(409, "LAST_GROUP_ADMIN", "Transférez l'administration du groupe avant de supprimer cet utilisateur.");
    const soleOrganizer = db.prepare(`SELECT ep.event_id FROM event_people ep WHERE ep.user_id = ? AND ep.role = 'organizer' AND (SELECT COUNT(*) FROM event_people others WHERE others.event_id = ep.event_id AND others.role = 'organizer') = 1 LIMIT 1`).get(id);
    if (soleOrganizer) fail(409, "LAST_EVENT_ORGANIZER", "Ajoutez un autre organisateur avant de supprimer cet utilisateur.");
    const authored = db.prepare("SELECT 1 FROM albums WHERE created_by_id = ? UNION SELECT 1 FROM polls WHERE created_by_id = ? LIMIT 1").get(id, id);
    if (authored) fail(409, "AUTHORED_RESOURCES", "Transférez ou supprimez les albums et sondages créés par cet utilisateur avant sa suppression.");
    db.prepare("DELETE FROM users WHERE id = ?").run(id);
    return res.status(204).end();
  });
  return router;
}
