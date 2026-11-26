import { Router } from "express";
import { z } from "zod";
import { fail, idParam, idSchema, isGroupAdmin, isGroupMember, parse, requireEvent, requireGroup, requireUser, sendData, text, timestamp } from "../http.js";

const createSchema = z.object({
  name: text(200),
  description: z.string().trim().max(10000).default(""),
  startAt: z.string().datetime({ offset: true }),
  endAt: z.string().datetime({ offset: true }),
  venue: text(500),
  coverPhotoUrl: z.string().url().nullable().optional(),
  visibility: z.enum(["public", "private"]),
  organizerIds: z.array(idSchema).min(1),
  participantIds: z.array(idSchema).default([]),
  createdById: idSchema,
  groupId: idSchema.nullable().optional(),
  inviteGroupMembers: z.boolean().default(false),
  shoppingListEnabled: z.boolean().default(false),
  carpoolEnabled: z.boolean().default(false),
  externalSharingEnabled: z.boolean().default(false),
}).strict().refine((value) => new Date(value.endAt) > new Date(value.startAt), { path: ["endAt"], message: "La date de fin doit être postérieure à la date de début." }).refine((value) => value.organizerIds.includes(value.createdById), { path: ["createdById"], message: "Le créateur doit être l'un des organisateurs." });
const updateSchema = z.object({
  name: text(200).optional(),
  description: z.string().trim().max(10000).optional(),
  startAt: z.string().datetime({ offset: true }).optional(),
  endAt: z.string().datetime({ offset: true }).optional(),
  venue: text(500).optional(),
  coverPhotoUrl: z.string().url().nullable().optional(),
  visibility: z.enum(["public", "private"]).optional(),
  organizerIds: z.array(idSchema).min(1).optional(),
  participantIds: z.array(idSchema).optional(),
  groupId: idSchema.nullable().optional(),
  shoppingListEnabled: z.boolean().optional(),
  carpoolEnabled: z.boolean().optional(),
  externalSharingEnabled: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, "Au moins un champ doit être fourni.");
const columns = { name: "name", description: "description", startAt: "start_at", endAt: "end_at", venue: "venue", coverPhotoUrl: "cover_photo_url", visibility: "visibility", groupId: "group_id", shoppingListEnabled: "shopping_list_enabled", carpoolEnabled: "carpool_enabled", externalSharingEnabled: "external_sharing_enabled" };

export function eventRoutes(db) {
  const router = Router();
  const detail = (id) => {
    const event = requireEvent(db, id);
    const people = db.prepare("SELECT user_id, role FROM event_people WHERE event_id = ? ORDER BY role, user_id").all(id);
    return {
      ...event,
      shopping_list_enabled: Boolean(event.shopping_list_enabled),
      carpool_enabled: Boolean(event.carpool_enabled),
      external_sharing_enabled: Boolean(event.external_sharing_enabled),
      can_share_externally: Boolean(event.visibility === "public" && event.group_id !== null && requireGroup(db, event.group_id).visibility === "public"),
      organizer_ids: people.filter((person) => person.role === "organizer").map((person) => person.user_id),
      participant_ids: people.filter((person) => person.role === "participant").map((person) => person.user_id),
    };
  };
  const setPeople = (eventId, organizers, participants) => {
    const uniqueOrganizers = [...new Set(organizers)];
    const uniqueParticipants = [...new Set(participants)].filter((id) => !uniqueOrganizers.includes(id));
    [...uniqueOrganizers, ...uniqueParticipants].forEach((userId) => requireUser(db, userId));
    const transaction = db.transaction(() => {
      db.prepare("DELETE FROM event_people WHERE event_id = ?").run(eventId);
      const add = db.prepare("INSERT INTO event_people (event_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)");
      for (const userId of uniqueOrganizers) add.run(eventId, userId, "organizer", timestamp());
      for (const userId of uniqueParticipants) add.run(eventId, userId, "participant", timestamp());
    });
    transaction();
  };

  router.get("/", (_req, res) => sendData(res, db.prepare("SELECT id FROM events ORDER BY id").all().map(({ id }) => detail(id))));
  router.post("/", (req, res) => {
    const input = parse(createSchema, req.body);
    const organizerIds = [...new Set(input.organizerIds)];
    if (!organizerIds.includes(input.createdById)) fail(400, "CREATOR_MUST_ORGANIZE", "Le créateur doit être l'un des organisateurs.");
    let groupMembers = [];
    if (input.groupId !== undefined && input.groupId !== null) {
      requireGroup(db, input.groupId);
      if (!isGroupMember(db, input.groupId, input.createdById)) fail(403, "GROUP_MEMBERSHIP_REQUIRED", "Le créateur doit être membre du groupe associé.");
      if (!db.prepare("SELECT members_can_create_events FROM social_groups WHERE id = ?").get(input.groupId).members_can_create_events && !isGroupAdmin(db, input.groupId, input.createdById)) {
        fail(403, "GROUP_EVENT_CREATION_DISABLED", "Seuls les administrateurs peuvent créer un événement dans ce groupe.");
      }
      if (input.inviteGroupMembers) groupMembers = db.prepare("SELECT user_id FROM group_members WHERE group_id = ?").all(input.groupId).map(({ user_id }) => user_id);
    }
    if (input.externalSharingEnabled && (input.visibility !== "public" || input.groupId == null || requireGroup(db, input.groupId).visibility !== "public")) {
      fail(400, "EXTERNAL_SHARING_REQUIRES_PUBLIC_GROUP_EVENT", "Le partage externe nécessite un événement public associé à un groupe public.");
    }
    [...new Set([...organizerIds, ...input.participantIds, ...groupMembers])].forEach((userId) => requireUser(db, userId));
    const createdAt = timestamp();
    const result = db.prepare(`INSERT INTO events (name, description, start_at, end_at, venue, cover_photo_url, visibility, group_id, shopping_list_enabled, carpool_enabled, external_sharing_enabled, created_at, updated_at) VALUES (@name, @description, @startAt, @endAt, @venue, @coverPhotoUrl, @visibility, @groupId, @shoppingListEnabled, @carpoolEnabled, @externalSharingEnabled, @createdAt, @createdAt)`).run({
      ...input,
      coverPhotoUrl: input.coverPhotoUrl ?? null,
      groupId: input.groupId ?? null,
      shoppingListEnabled: Number(input.shoppingListEnabled),
      carpoolEnabled: Number(input.carpoolEnabled),
      externalSharingEnabled: Number(input.externalSharingEnabled),
      createdAt,
    });
    const eventId = Number(result.lastInsertRowid);
    setPeople(eventId, organizerIds, [...input.participantIds, ...groupMembers]);
    return sendData(res, detail(eventId), 201);
  });
  router.get("/:id", (req, res) => sendData(res, detail(idParam(req.params.id))));
  router.put("/:id", (req, res) => {
    const id = idParam(req.params.id);
    const current = detail(id);
    const input = parse(updateSchema, req.body);
    const startAt = input.startAt ?? current.start_at;
    const endAt = input.endAt ?? current.end_at;
    if (new Date(endAt) <= new Date(startAt)) fail(400, "INVALID_EVENT_DATES", "La date de fin doit être postérieure à la date de début.");
    const { organizerIds, participantIds, ...fields } = input;
    const mappedFields = Object.fromEntries(Object.entries(fields).map(([key, value]) => [columns[key], typeof value === "boolean" ? Number(value) : value]));
    const externalSharingEnabled = input.externalSharingEnabled ?? current.external_sharing_enabled;
    const groupId = input.groupId ?? current.group_id;
    const visibility = input.visibility ?? current.visibility;
    if (externalSharingEnabled && (visibility !== "public" || groupId == null || requireGroup(db, groupId).visibility !== "public")) {
      fail(409, "EXTERNAL_SHARING_REQUIRES_PUBLIC_GROUP_EVENT", "Le partage externe nécessite un événement public associé à un groupe public.");
    }
    const entries = Object.entries(mappedFields);
    if (entries.length) {
      db.prepare(`UPDATE events SET ${entries.map(([column]) => `${column} = ?`).join(", ")}, updated_at = ? WHERE id = ?`).run(...entries.map(([, value]) => value), timestamp(), id);
    }
    if (organizerIds !== undefined || participantIds !== undefined) {
      setPeople(id, organizerIds ?? current.organizer_ids, participantIds ?? current.participant_ids);
    }
    return sendData(res, detail(id));
  });
  router.delete("/:id", (req, res) => {
    const id = idParam(req.params.id);
    requireEvent(db, id);
    db.prepare("DELETE FROM events WHERE id = ?").run(id);
    return res.status(204).end();
  });
  router.get("/:id/participants", (req, res) => {
    const eventId = idParam(req.params.id);
    requireEvent(db, eventId);
    return sendData(res, db.prepare(`SELECT u.id, u.first_name, u.last_name, u.email, ep.role, ep.joined_at FROM event_people ep JOIN users u ON u.id = ep.user_id WHERE ep.event_id = ? ORDER BY ep.role, u.id`).all(eventId));
  });
  router.post("/:id/participants", (req, res) => {
    const eventId = idParam(req.params.id);
    const event = detail(eventId);
    const input = parse(z.object({ userId: idSchema, role: z.enum(["organizer", "participant"]).default("participant") }).strict(), req.body);
    requireUser(db, input.userId);
    if (input.role === "organizer" && !event.organizer_ids.includes(input.userId)) {
      db.prepare("INSERT INTO event_people (event_id, user_id, role, joined_at) VALUES (?, ?, 'organizer', ?)").run(eventId, input.userId, timestamp());
    } else if (input.role === "participant") {
      db.prepare("INSERT INTO event_people (event_id, user_id, role, joined_at) VALUES (?, ?, 'participant', ?)").run(eventId, input.userId, timestamp());
    }
    return sendData(res, detail(eventId), 201);
  });
  router.delete("/:id/participants/:userId", (req, res) => {
    const eventId = idParam(req.params.id);
    const userId = idParam(req.params.userId, "userId");
    const event = detail(eventId);
    if (event.organizer_ids.includes(userId) && event.organizer_ids.length === 1) fail(409, "LAST_EVENT_ORGANIZER", "L'événement doit conserver au moins un organisateur.");
    const result = db.prepare("DELETE FROM event_people WHERE event_id = ? AND user_id = ?").run(eventId, userId);
    if (!result.changes) fail(404, "NOT_FOUND", "Ce participant ne figure pas dans l'événement.");
    return res.status(204).end();
  });
  return router;
}
