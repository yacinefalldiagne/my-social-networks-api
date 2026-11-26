import { Router } from "express";
import { z } from "zod";
import { fail, idParam, idSchema, parse, requireEvent, requireEventOrganizer, requireEventParticipant, requireRow, sendData, text, timestamp, updateColumns } from "../http.js";

const albumSchema = z.object({ eventId: idSchema, name: text(160), description: z.string().trim().max(3000).default(""), createdById: idSchema }).strict();
const albumUpdateSchema = z.object({ name: text(160).optional(), description: z.string().trim().max(3000).optional() }).strict().refine((value) => Object.keys(value).length > 0);
const photoSchema = z.object({ userId: idSchema, url: z.string().url(), caption: z.string().trim().max(1000).default("") }).strict();
const photoUpdateSchema = z.object({ url: z.string().url().optional(), caption: z.string().trim().max(1000).optional() }).strict().refine((value) => Object.keys(value).length > 0);
const commentSchema = z.object({ userId: idSchema, content: text(2000) }).strict();
const columns = { name: "name", description: "description" };

export function albumRoutes(db) {
  const router = Router();
  const getAlbum = (id) => requireRow(db.prepare("SELECT * FROM albums WHERE id = ?").get(id), "Album");
  const getPhoto = (id) => requireRow(db.prepare("SELECT * FROM photos WHERE id = ?").get(id), "Photo");
  const eventForAlbum = (albumId) => getAlbum(albumId).event_id;

  router.get("/albums", (_req, res) => sendData(res, db.prepare("SELECT * FROM albums ORDER BY id").all()));
  router.post("/albums", (req, res) => {
    const input = parse(albumSchema, req.body);
    requireEvent(db, input.eventId);
    requireEventOrganizer(db, input.eventId, input.createdById);
    const createdAt = timestamp();
    const result = db.prepare("INSERT INTO albums (event_id, name, description, created_by_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run(input.eventId, input.name, input.description, input.createdById, createdAt, createdAt);
    return sendData(res, getAlbum(Number(result.lastInsertRowid)), 201);
  });
  router.get("/albums/:id", (req, res) => {
    const album = getAlbum(idParam(req.params.id));
    return sendData(res, { ...album, photos: db.prepare("SELECT * FROM photos WHERE album_id = ? ORDER BY created_at, id").all(album.id) });
  });
  router.put("/albums/:id", (req, res) => {
    const id = idParam(req.params.id);
    const album = getAlbum(id);
    const input = parse(z.object({ ...albumUpdateSchema.shape, userId: idSchema }).strict(), req.body);
    requireEventOrganizer(db, album.event_id, input.userId);
    const { userId: _userId, ...fields } = input;
    updateColumns(db, "albums", id, fields, columns);
    return sendData(res, getAlbum(id));
  });
  router.delete("/albums/:id", (req, res) => {
    const id = idParam(req.params.id);
    const album = getAlbum(id);
    const userId = idParam(req.query.userId, "userId");
    requireEventOrganizer(db, album.event_id, userId);
    db.prepare("DELETE FROM albums WHERE id = ?").run(id);
    return res.status(204).end();
  });

  router.get("/albums/:id/photos", (req, res) => {
    const album = getAlbum(idParam(req.params.id));
    return sendData(res, db.prepare("SELECT * FROM photos WHERE album_id = ? ORDER BY created_at, id").all(album.id));
  });
  router.post("/albums/:id/photos", (req, res) => {
    const album = getAlbum(idParam(req.params.id));
    const input = parse(photoSchema, req.body);
    requireEventParticipant(db, album.event_id, input.userId);
    const createdAt = timestamp();
    const result = db.prepare("INSERT INTO photos (album_id, user_id, url, caption, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run(album.id, input.userId, input.url, input.caption, createdAt, createdAt);
    return sendData(res, getPhoto(Number(result.lastInsertRowid)), 201);
  });
  router.put("/photos/:id", (req, res) => {
    const id = idParam(req.params.id);
    const photo = getPhoto(id);
    const input = parse(z.object({ ...photoUpdateSchema.shape, userId: idSchema }).strict(), req.body);
    if (photo.user_id !== input.userId) fail(403, "AUTHOR_REQUIRED", "Seul l'auteur peut modifier cette photo.");
    requireEventParticipant(db, eventForAlbum(photo.album_id), input.userId);
    const { userId: _userId, ...fields } = input;
    updateColumns(db, "photos", id, fields, { url: "url", caption: "caption" });
    return sendData(res, getPhoto(id));
  });
  router.delete("/photos/:id", (req, res) => {
    const id = idParam(req.params.id);
    const photo = getPhoto(id);
    const userId = idParam(req.query.userId, "userId");
    if (photo.user_id !== userId) fail(403, "AUTHOR_REQUIRED", "Seul l'auteur peut supprimer cette photo.");
    requireEventParticipant(db, eventForAlbum(photo.album_id), userId);
    db.prepare("DELETE FROM photos WHERE id = ?").run(id);
    return res.status(204).end();
  });
  router.get("/photos/:id/comments", (req, res) => {
    const photo = getPhoto(idParam(req.params.id));
    return sendData(res, db.prepare("SELECT * FROM photo_comments WHERE photo_id = ? ORDER BY created_at, id").all(photo.id));
  });
  router.post("/photos/:id/comments", (req, res) => {
    const photo = getPhoto(idParam(req.params.id));
    const input = parse(commentSchema, req.body);
    requireEventParticipant(db, eventForAlbum(photo.album_id), input.userId);
    const createdAt = timestamp();
    const result = db.prepare("INSERT INTO photo_comments (photo_id, user_id, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(photo.id, input.userId, input.content, createdAt, createdAt);
    return sendData(res, db.prepare("SELECT * FROM photo_comments WHERE id = ?").get(Number(result.lastInsertRowid)), 201);
  });
  router.put("/photo-comments/:id", (req, res) => {
    const id = idParam(req.params.id);
    const comment = requireRow(db.prepare("SELECT * FROM photo_comments WHERE id = ?").get(id), "Commentaire photo");
    const input = parse(z.object({ userId: idSchema, content: text(2000) }).strict(), req.body);
    if (comment.user_id !== input.userId) fail(403, "AUTHOR_REQUIRED", "Seul l'auteur peut modifier ce commentaire.");
    const photo = getPhoto(comment.photo_id);
    requireEventParticipant(db, eventForAlbum(photo.album_id), input.userId);
    db.prepare("UPDATE photo_comments SET content = ?, updated_at = ? WHERE id = ?").run(input.content, timestamp(), id);
    return sendData(res, db.prepare("SELECT * FROM photo_comments WHERE id = ?").get(id));
  });
  router.delete("/photo-comments/:id", (req, res) => {
    const id = idParam(req.params.id);
    const comment = requireRow(db.prepare("SELECT * FROM photo_comments WHERE id = ?").get(id), "Commentaire photo");
    const userId = idParam(req.query.userId, "userId");
    if (comment.user_id !== userId) fail(403, "AUTHOR_REQUIRED", "Seul l'auteur peut supprimer ce commentaire.");
    const photo = getPhoto(comment.photo_id);
    requireEventParticipant(db, eventForAlbum(photo.album_id), userId);
    db.prepare("DELETE FROM photo_comments WHERE id = ?").run(id);
    return res.status(204).end();
  });
  return router;
}
