import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createApp } from "../src/app.js";
import { openDatabase, seedDatabase } from "../src/db.js";

let db;
let server;
let baseUrl;

async function request(method, path, body) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

function expectStatus(result, expected) {
  assert.equal(result.status, expected, JSON.stringify(result.body));
  return result.body?.data;
}

beforeEach(async () => {
  db = openDatabase(":memory:");
  seedDatabase(db);
  server = createApp(db).listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
});

afterEach(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (db) db.close();
});

describe("API My Social Networks", () => {
  it("sert la santé, les données de départ et le CRUD utilisateur avec email unique", async () => {
    const health = await fetch(`${baseUrl.replace("/api/v1", "")}/health`).then((response) => response.json());
    assert.deepEqual(health, { status: "ok", database: "sqlite" });
    const users = expectStatus(await request("GET", "/users"), 200);
    assert.equal(users.length, 4);

    const created = expectStatus(await request("POST", "/users", { firstName: "Test", lastName: "User", email: "unique@example.test" }), 201);
    assert.equal(created.email, "unique@example.test");
    expectStatus(await request("POST", "/users", { firstName: "Duplicate", lastName: "Email", email: "UNIQUE@example.test" }), 409);
    expectStatus(await request("PUT", `/users/${created.id}`, { bio: "Mise à jour" }), 200);
    expectStatus(await request("GET", `/users/${created.id}`), 200);
    expectStatus(await request("DELETE", `/users/${created.id}`), 204);
    expectStatus(await request("GET", `/users/${created.id}`), 404);
    expectStatus(await request("POST", "/users", { firstName: "Invalid", lastName: "User", email: "nope" }), 400);
  });

  it("garde un administrateur de groupe, contrôle la création d'événement et invite les membres", async () => {
    const noAdmin = await request("POST", "/groups", { name: "Sans admin", visibility: "public", adminIds: [], memberIds: [] });
    expectStatus(noAdmin, 400);
    const group = expectStatus(await request("POST", "/groups", {
      name: "Groupe test", visibility: "private", membersCanPost: true, membersCanCreateEvents: false, adminIds: [1], memberIds: [3],
    }), 201);
    expectStatus(await request("DELETE", `/groups/${group.id}/members/1`), 409);
    expectStatus(await request("POST", "/events", {
      name: "Partage privé interdit", startAt: "2027-08-01T09:00:00.000Z", endAt: "2027-08-01T11:00:00.000Z", venue: "Paris", visibility: "public",
      organizerIds: [1], createdById: 1, groupId: group.id, externalSharingEnabled: true,
    }), 400);
    const denied = await request("POST", "/events", {
      name: "Refusé", startAt: "2027-08-01T09:00:00.000Z", endAt: "2027-08-01T11:00:00.000Z", venue: "Paris", visibility: "private",
      organizerIds: [3], createdById: 3, groupId: group.id,
    });
    expectStatus(denied, 403);
    expectStatus(await request("PUT", `/groups/${group.id}`, { membersCanCreateEvents: true, visibility: "public" }), 200);
    const event = expectStatus(await request("POST", "/events", {
      name: "Événement groupe", startAt: "2027-08-01T09:00:00.000Z", endAt: "2027-08-01T11:00:00.000Z", venue: "Paris", visibility: "public",
      organizerIds: [3], createdById: 3, groupId: group.id, inviteGroupMembers: true, externalSharingEnabled: true,
    }), 201);
    assert.equal(event.externalSharingEnabled, true);
    assert.equal(event.canShareExternally, true);
    assert.deepEqual(event.organizerIds, [3]);
    assert.ok(event.participantIds.includes(1));
    expectStatus(await request("POST", "/events", {
      name: "Dates incorrectes", startAt: "2027-08-01T11:00:00.000Z", endAt: "2027-08-01T09:00:00.000Z", venue: "Paris", visibility: "public", organizerIds: [1], createdById: 1,
    }), 400);
    expectStatus(await request("DELETE", `/events/${event.id}`), 204);
    expectStatus(await request("DELETE", `/groups/${group.id}`), 204);
  });

  it("applique les droits aux fils, messages, commentaires et albums photo", async () => {
    const invalidThread = await request("POST", "/threads", { name: "Ambigu", groupId: 1, eventId: 1, createdById: 1 });
    expectStatus(invalidThread, 400);
    const thread = expectStatus(await request("POST", "/threads", { name: "Fil test", eventId: 1, createdById: 3 }), 201);
    const message = expectStatus(await request("POST", `/threads/${thread.id}/messages`, { userId: 3, content: "Bonjour" }), 201);
    expectStatus(await request("POST", `/threads/${thread.id}/messages`, { userId: 99, content: "Intrus" }), 404);
    expectStatus(await request("PUT", `/messages/${message.id}`, { userId: 4, content: "Modification non autorisée" }), 403);
    const comment = expectStatus(await request("POST", `/messages/${message.id}/comments`, { userId: 4, content: "Commentaire" }), 201);
    expectStatus(await request("PUT", `/comments/${comment.id}`, { userId: 4, content: "Modifié" }), 200);
    expectStatus(await request("DELETE", `/comments/${comment.id}?userId=4`), 204);
    expectStatus(await request("DELETE", `/messages/${message.id}?userId=3`), 204);
    expectStatus(await request("DELETE", `/threads/${thread.id}?userId=1`), 204);

    const album = expectStatus(await request("POST", "/albums", { eventId: 1, name: "Album test", createdById: 1 }), 201);
    const photo = expectStatus(await request("POST", `/albums/${album.id}/photos`, { userId: 3, url: "https://example.test/photo.jpg", caption: "Test" }), 201);
    expectStatus(await request("POST", `/albums/${album.id}/photos`, { userId: 99, url: "https://example.test/invalid.jpg" }), 404);
    const photoComment = expectStatus(await request("POST", `/photos/${photo.id}/comments`, { userId: 4, content: "Belle photo" }), 201);
    expectStatus(await request("DELETE", `/photo-comments/${photoComment.id}?userId=4`), 204);
    expectStatus(await request("DELETE", `/photos/${photo.id}?userId=3`), 204);
    expectStatus(await request("DELETE", `/albums/${album.id}?userId=1`), 204);
  });

  it("force un choix par question, des options valides et un vote par participant", async () => {
    const poll = expectStatus(await request("POST", "/polls", {
      eventId: 1, createdById: 1, title: "Choix", questions: [{ prompt: "Activité", options: ["Poterie", "Dessin"] }],
    }), 201);
    const question = poll.questions[0];
    expectStatus(await request("POST", `/polls/${poll.id}/votes`, {
      userId: 3, answers: [{ questionId: question.id, optionId: question.options[0].id }, { questionId: question.id, optionId: question.options[1].id }],
    }), 400);
    expectStatus(await request("POST", `/polls/${poll.id}/votes`, { userId: 3, answers: [{ questionId: question.id, optionId: 999 }] }), 400);
    const vote = expectStatus(await request("POST", `/polls/${poll.id}/votes`, { userId: 3, answers: [{ questionId: question.id, optionId: question.options[0].id }] }), 200);
    assert.equal(vote.length, 1);
    const changedVote = expectStatus(await request("POST", `/polls/${poll.id}/votes`, { userId: 3, answers: [{ questionId: question.id, optionId: question.options[1].id }] }), 200);
    assert.equal(changedVote.length, 1);
    assert.equal(expectStatus(await request("GET", `/polls/${poll.id}/votes?userId=3`), 200).length, 1);
    expectStatus(await request("DELETE", `/polls/${poll.id}/votes/3`), 204);
    expectStatus(await request("DELETE", `/polls/${poll.id}?userId=1`), 204);
  });

  it("limite la billetterie aux événements publics et protège unicité/capacité", async () => {
    const privateEvent = expectStatus(await request("POST", "/events", {
      name: "Privé", startAt: "2027-09-01T09:00:00.000Z", endAt: "2027-09-01T10:00:00.000Z", venue: "Paris", visibility: "private", organizerIds: [1], createdById: 1,
    }), 201);
    expectStatus(await request("POST", "/ticket-types", { eventId: privateEvent.id, createdById: 1, name: "Standard", price: 5, quantity: 1 }), 409);
    expectStatus(await request("DELETE", `/events/${privateEvent.id}`), 204);

    const ticketType = expectStatus(await request("POST", "/ticket-types", { eventId: 1, createdById: 1, name: "Test limité", price: 10, quantity: 1 }), 201);
    const ticket = expectStatus(await request("POST", "/events/1/tickets", {
      ticketTypeId: ticketType.id, firstName: "Ari", lastName: "Test", email: "buyer@example.test", address: "1 rue Test, Paris",
    }), 201);
    expectStatus(await request("PUT", `/ticket-types/${ticketType.id}`, { userId: 1, quantity: 0 }), 409);
    expectStatus(await request("POST", "/events/1/tickets", {
      ticketTypeId: ticketType.id, firstName: "Autre", lastName: "Personne", email: "other@example.test", address: "2 rue Test, Paris",
    }), 409);
    expectStatus(await request("POST", "/events/1/tickets", {
      ticketTypeId: ticketType.id, firstName: "Ari", lastName: "Test", email: "BUYER@example.test", address: "1 rue Test, Paris",
    }), 409);
    expectStatus(await request("PUT", `/tickets/${ticket.id}`, { address: "3 rue Test, Paris" }), 200);
    expectStatus(await request("DELETE", `/tickets/${ticket.id}`), 204);
    expectStatus(await request("DELETE", `/ticket-types/${ticketType.id}?userId=1`), 204);
  });

  it("conditionne la shopping list et le covoiturage et garde un article unique par événement", async () => {
    const disabled = expectStatus(await request("POST", "/events", {
      name: "Sans options", startAt: "2027-10-01T09:00:00.000Z", endAt: "2027-10-01T10:00:00.000Z", venue: "Paris", visibility: "public", organizerIds: [1], createdById: 1,
    }), 201);
    expectStatus(await request("GET", `/events/${disabled.id}/shopping-items`), 409);
    expectStatus(await request("GET", `/events/${disabled.id}/carpools`), 409);
    expectStatus(await request("DELETE", `/events/${disabled.id}`), 204);

    const item = expectStatus(await request("POST", "/events/1/shopping-items", { userId: 3, name: "Test gobelets", quantity: 8, arrivalAt: "2027-06-12T09:30:00.000Z" }), 201);
    expectStatus(await request("POST", "/events/1/shopping-items", { userId: 4, name: "test GOBELETS", quantity: 2, arrivalAt: "2027-06-12T09:30:00.000Z" }), 409);
    expectStatus(await request("PUT", `/shopping-items/${item.id}`, { userId: 3, quantity: 10 }), 200);
    expectStatus(await request("DELETE", `/shopping-items/${item.id}?userId=3`), 204);

    const ride = expectStatus(await request("POST", "/events/1/carpools", {
      userId: 3, startLocation: "Montréal", departureAt: "2027-06-12T08:00:00.000Z", price: 4, seatsAvailable: 3, maxDetourMinutes: 30,
    }), 201);
    expectStatus(await request("PUT", `/carpools/${ride.id}`, { userId: 4, seatsAvailable: 2 }), 403);
    expectStatus(await request("PUT", `/carpools/${ride.id}`, { userId: 3, seatsAvailable: 2 }), 200);
    expectStatus(await request("DELETE", `/carpools/${ride.id}?userId=3`), 204);
  });

  it("persiste les données dans un vrai fichier SQLite entre deux connexions", async () => {
    const directory = mkdtempSync(path.join(tmpdir(), "social-network-api-"));
    const filename = path.join(directory, "social.sqlite");
    let fileDb;
    let fileServer;
    try {
      fileDb = openDatabase(filename);
      seedDatabase(fileDb);
      fileServer = createApp(fileDb).listen(0, "127.0.0.1");
      await new Promise((resolve, reject) => {
        fileServer.once("listening", resolve);
        fileServer.once("error", reject);
      });
      const response = await fetch(`http://127.0.0.1:${fileServer.address().port}/api/v1/users`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ firstName: "Persisté", lastName: "SQLite", email: "persisted@example.test" }),
      });
      assert.equal(response.status, 201);
      const { data } = await response.json();
      await new Promise((resolve) => fileServer.close(resolve));
      fileServer = null;
      fileDb.close();
      fileDb = null;

      const reopened = openDatabase(filename);
      assert.equal(reopened.prepare("SELECT email FROM users WHERE id = ?").get(data.id).email, "persisted@example.test");
      reopened.close();
    } finally {
      if (fileServer) await new Promise((resolve) => fileServer.close(resolve));
      if (fileDb) fileDb.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
