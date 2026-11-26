import { Router } from "express";
import { z } from "zod";
import { fail, idParam, idSchema, isGroupAdmin, parse, requireEventParticipant, requireGroupMember, requireRow, sendData, text, timestamp } from "../http.js";

const threadSchema = z.object({ name: text(160), groupId: idSchema.optional(), eventId: idSchema.optional(), createdById: idSchema }).strict().refine((value) => Boolean(value.groupId) !== Boolean(value.eventId), { message: "Un fil doit être lié à un groupe ou à un événement, jamais aux deux." });
const contentSchema = z.object({ userId: idSchema, content: text(5000) }).strict();
const updateContentSchema = z.object({ userId: idSchema, content: text(5000) }).strict();

export function discussionRoutes(db) {
  const router = Router();
  const getThread = (id) => requireRow(db.prepare("SELECT * FROM discussion_threads WHERE id = ?").get(id), "Fil de discussion");
  const getMessage = (id) => requireRow(db.prepare("SELECT * FROM thread_messages WHERE id = ?").get(id), "Message");
  const assertThreadMember = (thread, userId) => {
    if (thread.group_id !== null) requireGroupMember(db, thread.group_id, userId);
    else requireEventParticipant(db, thread.event_id, userId);
  };
  const assertCanPost = (thread, userId) => {
    assertThreadMember(thread, userId);
    if (thread.group_id !== null) {
      const group = db.prepare("SELECT members_can_post FROM social_groups WHERE id = ?").get(thread.group_id);
      if (!group.members_can_post && !isGroupAdmin(db, thread.group_id, userId)) fail(403, "GROUP_POSTING_DISABLED", "Les membres ne sont pas autorisés à publier dans ce groupe.");
    }
  };

  router.get("/threads", (_req, res) => sendData(res, db.prepare(`SELECT t.*, (SELECT COUNT(*) FROM thread_messages m WHERE m.thread_id = t.id) AS message_count FROM discussion_threads t ORDER BY t.id`).all()));
  router.post("/threads", (req, res) => {
    const input = parse(threadSchema, req.body);
    const threadContext = { group_id: input.groupId ?? null, event_id: input.eventId ?? null };
    assertThreadMember(threadContext, input.createdById);
    const createdAt = timestamp();
    const result = db.prepare("INSERT INTO discussion_threads (name, group_id, event_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(input.name, input.groupId ?? null, input.eventId ?? null, createdAt, createdAt);
    return sendData(res, getThread(Number(result.lastInsertRowid)), 201);
  });
  router.get("/threads/:id", (req, res) => {
    const id = idParam(req.params.id);
    const thread = getThread(id);
    const messages = db.prepare("SELECT * FROM thread_messages WHERE thread_id = ? ORDER BY created_at, id").all(id).map((message) => ({
      ...message,
      comments: db.prepare("SELECT * FROM message_comments WHERE message_id = ? ORDER BY created_at, id").all(message.id),
    }));
    return sendData(res, { ...thread, messages });
  });
  router.put("/threads/:id", (req, res) => {
    const id = idParam(req.params.id);
    const thread = getThread(id);
    const input = parse(z.object({ name: text(160), userId: idSchema }).strict(), req.body);
    assertThreadMember(thread, input.userId);
    db.prepare("UPDATE discussion_threads SET name = ?, updated_at = ? WHERE id = ?").run(input.name, timestamp(), id);
    return sendData(res, getThread(id));
  });
  router.delete("/threads/:id", (req, res) => {
    const id = idParam(req.params.id);
    const thread = getThread(id);
    const userId = idParam(req.query.userId, "userId");
    assertThreadMember(thread, userId);
    if (thread.group_id !== null && !isGroupAdmin(db, thread.group_id, userId)) fail(403, "ADMIN_REQUIRED", "Seuls les administrateurs peuvent supprimer le fil du groupe.");
    if (thread.event_id !== null && !db.prepare("SELECT 1 FROM event_people WHERE event_id = ? AND user_id = ? AND role = 'organizer'").get(thread.event_id, userId)) fail(403, "ORGANIZER_REQUIRED", "Seuls les organisateurs peuvent supprimer le fil de l'événement.");
    db.prepare("DELETE FROM discussion_threads WHERE id = ?").run(id);
    return res.status(204).end();
  });

  router.get("/threads/:id/messages", (req, res) => {
    const id = idParam(req.params.id);
    getThread(id);
    return sendData(res, db.prepare("SELECT * FROM thread_messages WHERE thread_id = ? ORDER BY created_at, id").all(id));
  });
  router.post("/threads/:id/messages", (req, res) => {
    const threadId = idParam(req.params.id);
    const thread = getThread(threadId);
    const input = parse(contentSchema, req.body);
    assertCanPost(thread, input.userId);
    const createdAt = timestamp();
    const result = db.prepare("INSERT INTO thread_messages (thread_id, user_id, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(threadId, input.userId, input.content, createdAt, createdAt);
    return sendData(res, getMessage(Number(result.lastInsertRowid)), 201);
  });
  router.put("/messages/:id", (req, res) => {
    const id = idParam(req.params.id);
    const message = getMessage(id);
    const thread = getThread(message.thread_id);
    const input = parse(updateContentSchema, req.body);
    if (input.userId !== message.user_id) fail(403, "AUTHOR_REQUIRED", "Seul l'auteur peut modifier ce message.");
    assertCanPost(thread, input.userId);
    db.prepare("UPDATE thread_messages SET content = ?, updated_at = ? WHERE id = ?").run(input.content, timestamp(), id);
    return sendData(res, getMessage(id));
  });
  router.delete("/messages/:id", (req, res) => {
    const id = idParam(req.params.id);
    const message = getMessage(id);
    const thread = getThread(message.thread_id);
    const userId = idParam(req.query.userId, "userId");
    if (userId !== message.user_id) fail(403, "AUTHOR_REQUIRED", "Seul l'auteur peut supprimer ce message.");
    assertCanPost(thread, userId);
    db.prepare("DELETE FROM thread_messages WHERE id = ?").run(id);
    return res.status(204).end();
  });

  router.get("/messages/:id/comments", (req, res) => {
    const message = getMessage(idParam(req.params.id));
    return sendData(res, db.prepare("SELECT * FROM message_comments WHERE message_id = ? ORDER BY created_at, id").all(message.id));
  });
  router.post("/messages/:id/comments", (req, res) => {
    const message = getMessage(idParam(req.params.id));
    const thread = getThread(message.thread_id);
    const input = parse(contentSchema, req.body);
    assertCanPost(thread, input.userId);
    const createdAt = timestamp();
    const result = db.prepare("INSERT INTO message_comments (message_id, user_id, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(message.id, input.userId, input.content, createdAt, createdAt);
    return sendData(res, db.prepare("SELECT * FROM message_comments WHERE id = ?").get(Number(result.lastInsertRowid)), 201);
  });
  router.put("/comments/:id", (req, res) => {
    const id = idParam(req.params.id);
    const comment = requireRow(db.prepare("SELECT * FROM message_comments WHERE id = ?").get(id), "Commentaire");
    const message = getMessage(comment.message_id);
    const thread = getThread(message.thread_id);
    const input = parse(updateContentSchema, req.body);
    if (input.userId !== comment.user_id) fail(403, "AUTHOR_REQUIRED", "Seul l'auteur peut modifier ce commentaire.");
    assertCanPost(thread, input.userId);
    db.prepare("UPDATE message_comments SET content = ?, updated_at = ? WHERE id = ?").run(input.content, timestamp(), id);
    return sendData(res, db.prepare("SELECT * FROM message_comments WHERE id = ?").get(id));
  });
  router.delete("/comments/:id", (req, res) => {
    const id = idParam(req.params.id);
    const comment = requireRow(db.prepare("SELECT * FROM message_comments WHERE id = ?").get(id), "Commentaire");
    const message = getMessage(comment.message_id);
    const thread = getThread(message.thread_id);
    const userId = idParam(req.query.userId, "userId");
    if (userId !== comment.user_id) fail(403, "AUTHOR_REQUIRED", "Seul l'auteur peut supprimer ce commentaire.");
    assertCanPost(thread, userId);
    db.prepare("DELETE FROM message_comments WHERE id = ?").run(id);
    return res.status(204).end();
  });
  return router;
}
