import { Router } from "express";
import { z } from "zod";
import { fail, idParam, idSchema, isGroupAdmin, parse, requireGroup, requireUser, sendData, text, timestamp } from "../http.js";

const createSchema = z.object({
  name: text(160),
  description: z.string().trim().max(5000).default(""),
  iconUrl: z.string().url().nullable().optional(),
  coverPhotoUrl: z.string().url().nullable().optional(),
  visibility: z.enum(["public", "private", "secret"]),
  membersCanPost: z.boolean().default(true),
  membersCanCreateEvents: z.boolean().default(false),
  adminIds: z.array(idSchema).min(1),
  memberIds: z.array(idSchema).default([]),
}).strict();
const updateSchema = z.object({
  name: text(160).optional(),
  description: z.string().trim().max(5000).optional(),
  iconUrl: z.string().url().nullable().optional(),
  coverPhotoUrl: z.string().url().nullable().optional(),
  visibility: z.enum(["public", "private", "secret"]).optional(),
  membersCanPost: z.boolean().optional(),
  membersCanCreateEvents: z.boolean().optional(),
  adminIds: z.array(idSchema).min(1).optional(),
  memberIds: z.array(idSchema).optional(),
}).strict().refine((value) => Object.keys(value).length > 0, "Au moins un champ doit être fourni.");
const columns = { name: "name", description: "description", iconUrl: "icon_url", coverPhotoUrl: "cover_photo_url", visibility: "visibility", membersCanPost: "members_can_post", membersCanCreateEvents: "members_can_create_events" };

export function groupRoutes(db) {
  const router = Router();
  const detail = (id) => {
    const group = requireGroup(db, id);
    const memberships = db.prepare("SELECT user_id, role, joined_at FROM group_members WHERE group_id = ? ORDER BY role, user_id").all(id);
    return { ...group, members: memberships.map((item) => ({ userId: item.user_id, role: item.role, joinedAt: item.joined_at })), adminIds: memberships.filter((item) => item.role === "admin").map((item) => item.user_id) };
  };
  const saveMembers = (groupId, memberIds, adminIds) => {
    const allIds = [...new Set([...memberIds, ...adminIds])];
    allIds.forEach((userId) => requireUser(db, userId));
    const transaction = db.transaction(() => {
      db.prepare("DELETE FROM group_members WHERE group_id = ?").run(groupId);
      const add = db.prepare("INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)");
      for (const userId of allIds) add.run(groupId, userId, adminIds.includes(userId) ? "admin" : "member", timestamp());
    });
    transaction();
  };

  router.get("/", (_req, res) => sendData(res, db.prepare("SELECT * FROM social_groups ORDER BY id").all().map((group) => detail(group.id))));
  router.post("/", (req, res) => {
    const input = parse(createSchema, req.body);
    [...new Set([...input.memberIds, ...input.adminIds])].forEach((userId) => requireUser(db, userId));
    const timestampNow = timestamp();
    const result = db.prepare(`INSERT INTO social_groups (name, description, icon_url, cover_photo_url, visibility, members_can_post, members_can_create_events, created_at, updated_at) VALUES (@name, @description, @iconUrl, @coverPhotoUrl, @visibility, @membersCanPost, @membersCanCreateEvents, @createdAt, @createdAt)`).run({
      ...input, iconUrl: input.iconUrl ?? null, coverPhotoUrl: input.coverPhotoUrl ?? null, membersCanPost: Number(input.membersCanPost), membersCanCreateEvents: Number(input.membersCanCreateEvents), createdAt: timestampNow,
    });
    const id = Number(result.lastInsertRowid);
    saveMembers(id, input.memberIds, input.adminIds);
    return sendData(res, detail(id), 201);
  });
  router.get("/:id", (req, res) => sendData(res, detail(idParam(req.params.id))));
  router.put("/:id", (req, res) => {
    const id = idParam(req.params.id);
    const group = detail(id);
    const input = parse(updateSchema, req.body);
    const { adminIds, memberIds, ...fields } = input;
    const update = Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, typeof value === "boolean" ? Number(value) : value]));
    if (Object.keys(update).length) {
      const values = Object.entries(update);
      const assignments = values.map(([key]) => `${columns[key]} = ?`).concat("updated_at = ?");
      db.prepare(`UPDATE social_groups SET ${assignments.join(", ")} WHERE id = ?`).run(...values.map(([, value]) => value), timestamp(), id);
    }
    if (adminIds !== undefined || memberIds !== undefined) {
      const currentMembers = group.members.map(({ userId }) => userId);
      const currentAdmins = group.adminIds;
      saveMembers(id, memberIds ?? currentMembers, adminIds ?? currentAdmins);
    }
    return sendData(res, detail(id));
  });
  router.delete("/:id", (req, res) => {
    const id = idParam(req.params.id);
    detail(id);
    const linkedEvents = db.prepare("SELECT 1 FROM events WHERE group_id = ? LIMIT 1").get(id);
    if (linkedEvents) fail(409, "GROUP_HAS_EVENTS", "Détachez ou supprimez les événements liés avant de supprimer ce groupe.");
    db.prepare("DELETE FROM social_groups WHERE id = ?").run(id);
    return res.status(204).end();
  });
  router.get("/:id/members", (req, res) => sendData(res, detail(idParam(req.params.id)).members));
  router.post("/:id/members", (req, res) => {
    const groupId = idParam(req.params.id);
    const group = detail(groupId);
    const input = parse(z.object({ userId: idSchema, role: z.enum(["admin", "member"]).default("member") }).strict(), req.body);
    requireUser(db, input.userId);
    db.prepare("INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)").run(groupId, input.userId, input.role, timestamp());
    return sendData(res, detail(groupId), 201);
  });
  router.delete("/:id/members/:userId", (req, res) => {
    const groupId = idParam(req.params.id);
    const userId = idParam(req.params.userId, "userId");
    detail(groupId);
    requireUser(db, userId);
    const member = db.prepare("SELECT role FROM group_members WHERE group_id = ? AND user_id = ?").get(groupId, userId);
    if (!member) fail(404, "NOT_FOUND", "Ce membre n'appartient pas au groupe.");
    if (member.role === "admin" && db.prepare("SELECT COUNT(*) AS count FROM group_members WHERE group_id = ? AND role = 'admin'").get(groupId).count === 1) fail(409, "LAST_GROUP_ADMIN", "Le groupe doit conserver au moins un administrateur.");
    db.prepare("DELETE FROM group_members WHERE group_id = ? AND user_id = ?").run(groupId, userId);
    return res.status(204).end();
  });
  return router;
}
