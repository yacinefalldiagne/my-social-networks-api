import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.js";
import { openDatabase, seedDatabase } from "../src/db.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const runId = Date.now();
const folders = new Map();
const collectionVars = [
  { key: "baseUrl", value: "http://localhost:3000/api/v1", type: "string" },
  { key: "testUserId", value: "", type: "string" },
  { key: "testGroupId", value: "", type: "string" },
  { key: "testEventId", value: "", type: "string" },
  { key: "testThreadId", value: "", type: "string" },
  { key: "testMessageId", value: "", type: "string" },
  { key: "testCommentId", value: "", type: "string" },
  { key: "testAlbumId", value: "", type: "string" },
  { key: "testPhotoId", value: "", type: "string" },
  { key: "testPhotoCommentId", value: "", type: "string" },
  { key: "testPollId", value: "", type: "string" },
  { key: "testQuestionId", value: "", type: "string" },
  { key: "testQuestion2Id", value: "", type: "string" },
  { key: "testOptionId", value: "", type: "string" },
  { key: "testExtraOptionId", value: "", type: "string" },
  { key: "testQuestion2OptionId", value: "", type: "string" },
  { key: "testTicketTypeId", value: "", type: "string" },
  { key: "testTicketId", value: "", type: "string" },
  { key: "testShoppingItemId", value: "", type: "string" },
  { key: "testCarpoolId", value: "", type: "string" },
  { key: "ticketBuyerEmail", value: `postman-${runId}@example.test`, type: "string" },
];

function folder(name) {
  if (!folders.has(name)) folders.set(name, []);
  return folders.get(name);
}

function pathTemplate(pathname) {
  return pathname
    .replace(/\/users\/\d+(?=\/|\?|$)/, "/users/{{testUserId}}")
    .replace(/\/groups\/\d+(?=\/|\?|$)/, "/groups/{{testGroupId}}")
    .replace(/\/events\/\d+(?=\/|\?|$)/, "/events/{{testEventId}}")
    .replace(/\/threads\/\d+(?=\/|\?|$)/, "/threads/{{testThreadId}}")
    .replace(/\/messages\/\d+(?=\/|\?|$)/, "/messages/{{testMessageId}}")
    .replace(/\/comments\/\d+(?=\/|\?|$)/, "/comments/{{testCommentId}}")
    .replace(/\/albums\/\d+(?=\/|\?|$)/, "/albums/{{testAlbumId}}")
    .replace(/\/photos\/\d+(?=\/|\?|$)/, "/photos/{{testPhotoId}}")
    .replace(/\/photo-comments\/\d+(?=\/|\?|$)/, "/photo-comments/{{testPhotoCommentId}}")
    .replace(/\/polls\/\d+(?=\/|\?|$)/, "/polls/{{testPollId}}")
    .replace(/\/poll-questions\/\d+(?=\/|\?|$)/, "/poll-questions/{{testQuestionId}}")
    .replace(/\/poll-options\/\d+(?=\/|\?|$)/, "/poll-options/{{testOptionId}}")
    .replace(/\/ticket-types\/\d+(?=\/|\?|$)/, "/ticket-types/{{testTicketTypeId}}")
    .replace(/\/tickets\/\d+(?=\/|\?|$)/, "/tickets/{{testTicketId}}")
    .replace(/\/shopping-items\/\d+(?=\/|\?|$)/, "/shopping-items/{{testShoppingItemId}}")
    .replace(/\/carpools\/\d+(?=\/|\?|$)/, "/carpools/{{testCarpoolId}}");
}

function captureScript(capture) {
  const captures = typeof capture === "string" ? { [capture]: "data.id" } : capture;
  return [
    "pm.test('Réponse 2xx', () => pm.expect(pm.response.code).to.be.within(200, 299));",
    ...Object.entries(captures ?? {}).map(([variable, expression]) => `pm.collectionVariables.set('${variable}', pm.response.json().${expression.startsWith("data.") ? expression : `data.${expression}`});`),
  ];
}

async function run() {
  const db = openDatabase(":memory:");
  seedDatabase(db);
  const app = createApp(db);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  let count = 0;

  async function record(group, method, pathName, body, { template, capture, requestBody, preRequest } = {}) {
    const headers = body ? { "content-type": "application/json" } : {};
    const response = await fetch(`${origin}/api/v1${pathName}`, {
      method,
      headers,
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const textBody = await response.text();
    let parsed;
    if (textBody) {
      try { parsed = JSON.parse(textBody); } catch { parsed = { raw: textBody }; }
    }
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`${method} ${pathName} a répondu ${response.status}: ${textBody}`);
    }
    const requestUrl = `{{baseUrl}}${template ?? pathTemplate(pathName)}`;
    const request = {
      name: `${method} ${pathName}`,
      request: {
        method,
        header: body ? [{ key: "Content-Type", value: "application/json" }] : [],
        url: { raw: requestUrl },
        ...(body ? { body: { mode: "raw", raw: JSON.stringify(requestBody ?? body, null, 2), options: { raw: { language: "json" } } } } : {}),
        ...(preRequest ? { event: [{ listen: "prerequest", script: { type: "text/javascript", exec: preRequest } }] } : {}),
      },
      response: [{
        name: `${response.status} ${response.statusText || "No Content"}`,
        originalRequest: {
          method,
          header: body ? [{ key: "Content-Type", value: "application/json" }] : [],
          url: { raw: requestUrl },
          ...(body ? { body: { mode: "raw", raw: JSON.stringify(requestBody ?? body, null, 2) } } : {}),
        },
        status: response.statusText || "No Content",
        code: response.status,
        _postman_previewlanguage: "json",
        header: [{ key: "Content-Type", value: response.headers.get("content-type") ?? "" }],
        body: textBody ? JSON.stringify(parsed, null, 2) : "",
      }],
      event: [{ listen: "test", script: { type: "text/javascript", exec: captureScript(capture) } }],
    };
    folder(group).push(request);
    count += 1;
    return parsed?.data;
  }

  try {
    await record("Démarrage", "GET", "/", undefined, { template: "/" });

    await record("Utilisateurs", "GET", "/users");
    const user = await record("Utilisateurs", "POST", "/users", {
      firstName: "Postman", lastName: "Demo", email: `postman-user-${runId}@example.test`, phone: "+33140000000", bio: "Compte de démonstration",
    }, { capture: "testUserId" });
    await record("Utilisateurs", "GET", `/users/${user.id}`);
    await record("Utilisateurs", "PUT", `/users/${user.id}`, { bio: "Profil mis à jour par Postman" });

    await record("Groupes", "GET", "/groups");
    const group = await record("Groupes", "POST", "/groups", {
      name: "Groupe Postman", description: "Groupe créé par le générateur.", visibility: "public", membersCanPost: true,
      membersCanCreateEvents: true, adminIds: [1], memberIds: [3],
    }, { capture: "testGroupId" });
    await record("Groupes", "GET", `/groups/${group.id}`);
    await record("Groupes", "GET", `/groups/${group.id}/members`);
    await record("Groupes", "POST", `/groups/${group.id}/members`, { userId: 4, role: "member" });
    await record("Groupes", "PUT", `/groups/${group.id}`, { description: "Description mise à jour." });
    await record("Groupes", "DELETE", `/groups/${group.id}/members/4`);
    await record("Groupes", "DELETE", `/groups/${group.id}`);

    await record("Événements", "GET", "/events");
    const event = await record("Événements", "POST", "/events", {
      name: "Événement Postman", description: "Événement créé par le générateur.", startAt: "2027-07-10T10:00:00.000Z",
      endAt: "2027-07-10T12:00:00.000Z", venue: "Paris", visibility: "public", organizerIds: [1], participantIds: [3],
      createdById: 1, groupId: 1, inviteGroupMembers: true, shoppingListEnabled: true, carpoolEnabled: true, externalSharingEnabled: true,
    }, { capture: "testEventId" });
    await record("Événements", "GET", `/events/${event.id}`);
    await record("Événements", "GET", `/events/${event.id}/participants`);
    await record("Événements", "POST", `/events/${event.id}/participants`, { userId: user.id, role: "participant" }, { requestBody: { userId: "{{testUserId}}", role: "participant" } });
    await record("Événements", "DELETE", `/events/${event.id}/participants/${user.id}`, undefined, { template: `/events/{{testEventId}}/participants/{{testUserId}}` });
    await record("Événements", "PUT", `/events/${event.id}`, { name: "Événement Postman mis à jour" });

    await record("Discussions", "GET", "/threads");
    const thread = await record("Discussions", "POST", "/threads", { name: "Fil Postman", eventId: event.id, createdById: 3 }, { capture: "testThreadId", requestBody: { name: "Fil Postman", eventId: "{{testEventId}}", createdById: 3 } });
    await record("Discussions", "GET", `/threads/${thread.id}`);
    await record("Discussions", "GET", `/threads/${thread.id}/messages`);
    const message = await record("Discussions", "POST", `/threads/${thread.id}/messages`, { userId: 3, content: "Premier message." }, { capture: "testMessageId" });
    await record("Discussions", "PUT", `/messages/${message.id}`, { userId: 3, content: "Message modifié." });
    await record("Discussions", "GET", `/messages/${message.id}/comments`);
    const comment = await record("Discussions", "POST", `/messages/${message.id}/comments`, { userId: 4, content: "Commentaire de test." }, { capture: "testCommentId" });
    await record("Discussions", "PUT", `/comments/${comment.id}`, { userId: 4, content: "Commentaire modifié." });
    await record("Discussions", "DELETE", `/comments/${comment.id}?userId=4`);
    await record("Discussions", "DELETE", `/messages/${message.id}?userId=3`);
    await record("Discussions", "PUT", `/threads/${thread.id}`, { name: "Fil modifié", userId: 3 });
    await record("Discussions", "DELETE", `/threads/${thread.id}?userId=1`);

    await record("Albums photo", "GET", "/albums");
    const album = await record("Albums photo", "POST", "/albums", { eventId: event.id, name: "Album Postman", description: "Photos de démonstration.", createdById: 1 }, { capture: "testAlbumId", requestBody: { eventId: "{{testEventId}}", name: "Album Postman", description: "Photos de démonstration.", createdById: 1 } });
    await record("Albums photo", "GET", `/albums/${album.id}`);
    await record("Albums photo", "PUT", `/albums/${album.id}`, { name: "Album modifié", userId: 1 });
    await record("Albums photo", "GET", `/albums/${album.id}/photos`);
    const photo = await record("Albums photo", "POST", `/albums/${album.id}/photos`, { userId: 3, url: "https://images.example.test/postman.jpg", caption: "Photo de démonstration." }, { capture: "testPhotoId" });
    await record("Albums photo", "PUT", `/photos/${photo.id}`, { userId: 3, caption: "Légende mise à jour." });
    await record("Albums photo", "GET", `/photos/${photo.id}/comments`);
    const photoComment = await record("Albums photo", "POST", `/photos/${photo.id}/comments`, { userId: 4, content: "Belle photo !" }, { capture: "testPhotoCommentId" });
    await record("Albums photo", "PUT", `/photo-comments/${photoComment.id}`, { userId: 4, content: "Très belle photo !" });
    await record("Albums photo", "DELETE", `/photo-comments/${photoComment.id}?userId=4`);
    await record("Albums photo", "DELETE", `/photos/${photo.id}?userId=3`);
    await record("Albums photo", "DELETE", `/albums/${album.id}?userId=1`);

    await record("Sondages", "GET", `/polls?eventId=${event.id}`, undefined, { template: "/polls?eventId={{testEventId}}" });
    const poll = await record("Sondages", "POST", "/polls", {
      eventId: event.id, createdById: 1, title: "Sondage Postman", endsAt: "2027-06-10T20:00:00.000Z",
      questions: [{ prompt: "Quel atelier ?", options: ["Sérigraphie", "Poterie"] }],
    }, { capture: { testPollId: "id", testQuestionId: "questions[0].id", testOptionId: "questions[0].options[0].id" }, requestBody: {
      eventId: "{{testEventId}}", createdById: 1, title: "Sondage Postman", endsAt: "2027-06-10T20:00:00.000Z",
      questions: [{ prompt: "Quel atelier ?", options: ["Sérigraphie", "Poterie"] }],
    } });
    const questionId = poll.questions[0].id;
    const optionId = poll.questions[0].options[0].id;
    await record("Sondages", "GET", `/polls/${poll.id}`);
    await record("Sondages", "PUT", `/polls/${poll.id}`, { userId: 1, title: "Sondage mis à jour" });
    const secondQuestion = await record("Sondages", "POST", `/polls/${poll.id}/questions`, { userId: 1, prompt: "Quel horaire ?", options: ["Matin", "Après-midi"] }, { capture: { testQuestion2Id: "questions[1].id", testQuestion2OptionId: "questions[1].options[0].id" }, requestBody: { userId: 1, prompt: "Quel horaire ?", options: ["Matin", "Après-midi"] } });
    const secondQuestionId = secondQuestion.questions[1].id;
    const moreOptions = await record("Sondages", "POST", `/poll-questions/${questionId}/options`, { userId: 1, label: "Gravure" }, { template: "/poll-questions/{{testQuestionId}}/options", capture: { testExtraOptionId: "questions[0].options[2].id" } });
    const extraOptionId = moreOptions.questions[0].options[2].id;
    await record("Sondages", "PUT", `/poll-options/${extraOptionId}`, { userId: 1, label: "Gravure sur bois" }, { template: "/poll-options/{{testExtraOptionId}}" });
    await record("Sondages", "DELETE", `/poll-options/${extraOptionId}?userId=1`, undefined, { template: "/poll-options/{{testExtraOptionId}}?userId=1" });
    await record("Sondages", "PUT", `/poll-questions/${secondQuestionId}`, { userId: 1, prompt: "À quelle heure ?" }, { template: "/poll-questions/{{testQuestion2Id}}" });
    const questionOptions = poll.questions[0].options;
    await record("Sondages", "POST", `/polls/${poll.id}/votes`, { userId: 3, answers: [
      { questionId, optionId: questionOptions[0].id },
      { questionId: secondQuestionId, optionId: secondQuestion.questions[1].options[0].id },
    ] }, { requestBody: { userId: 3, answers: [
      { questionId: "{{testQuestionId}}", optionId: "{{testOptionId}}" },
      { questionId: "{{testQuestion2Id}}", optionId: "{{testQuestion2OptionId}}" },
    ] } });
    await record("Sondages", "GET", `/polls/${poll.id}/votes?userId=3`);
    await record("Sondages", "DELETE", `/polls/${poll.id}/votes/3`);
    await record("Sondages", "DELETE", `/poll-questions/${secondQuestionId}?userId=1`, undefined, { template: "/poll-questions/{{testQuestion2Id}}?userId=1" });
    await record("Sondages", "DELETE", `/polls/${poll.id}?userId=1`);

    await record("Billetterie", "GET", `/ticket-types?eventId=${event.id}`, undefined, { template: "/ticket-types?eventId={{testEventId}}" });
    const ticketType = await record("Billetterie", "POST", "/ticket-types", { eventId: event.id, createdById: 1, name: "Billet Postman", price: 9.5, quantity: 2 }, { capture: "testTicketTypeId", requestBody: { eventId: "{{testEventId}}", createdById: 1, name: "Billet Postman", price: 9.5, quantity: 2 } });
    await record("Billetterie", "GET", `/ticket-types/${ticketType.id}`);
    await record("Billetterie", "PUT", `/ticket-types/${ticketType.id}`, { userId: 1, quantity: 3 });
    await record("Billetterie", "GET", `/events/${event.id}/tickets`);
    const ticket = await record("Billetterie", "POST", `/events/${event.id}/tickets`, {
      ticketTypeId: ticketType.id, firstName: "Postman", lastName: "Acheteur", email: `postman-ticket-${runId}@example.test`, address: "10 rue de la Paix, Paris",
    }, { capture: "testTicketId", requestBody: { ticketTypeId: "{{testTicketTypeId}}", firstName: "Postman", lastName: "Acheteur", email: "{{ticketBuyerEmail}}", address: "10 rue de la Paix, Paris" } });
    await record("Billetterie", "GET", `/tickets/${ticket.id}`);
    await record("Billetterie", "PUT", `/tickets/${ticket.id}`, { firstName: "Postman", address: "12 rue de la Paix, Paris" });
    await record("Billetterie", "DELETE", `/tickets/${ticket.id}`);
    await record("Billetterie", "DELETE", `/ticket-types/${ticketType.id}?userId=1`);

    await record("Shopping list", "GET", `/events/${event.id}/shopping-items`);
    const item = await record("Shopping list", "POST", `/events/${event.id}/shopping-items`, { userId: 3, name: `Serviettes ${runId}`, quantity: 12, arrivalAt: "2027-06-12T10:00:00.000Z" }, { capture: "testShoppingItemId" });
    await record("Shopping list", "GET", `/shopping-items/${item.id}`);
    await record("Shopping list", "PUT", `/shopping-items/${item.id}`, { userId: 3, quantity: 15 });
    await record("Shopping list", "DELETE", `/shopping-items/${item.id}?userId=3`);

    await record("Covoiturage", "GET", `/events/${event.id}/carpools`);
    const carpool = await record("Covoiturage", "POST", `/events/${event.id}/carpools`, { userId: 3, startLocation: "Montréal, Paris", departureAt: "2027-06-12T08:00:00.000Z", price: 5, seatsAvailable: 3, maxDetourMinutes: 30 }, { capture: "testCarpoolId" });
    await record("Covoiturage", "GET", `/carpools/${carpool.id}`);
    await record("Covoiturage", "PUT", `/carpools/${carpool.id}`, { userId: 3, seatsAvailable: 2 });
    await record("Covoiturage", "DELETE", `/carpools/${carpool.id}?userId=3`);
    await record("Événements", "DELETE", `/events/${event.id}`);
    await record("Utilisateurs", "DELETE", `/users/${user.id}`);

    const collection = {
      info: {
        name: "My Social Networks API v2.0.0",
        description: "Collection générée en appelant réellement chaque endpoint sur une instance Express isolée avec SQLite en mémoire. Les réponses ci-dessous sont capturées à l'exécution, pas simulées.\n\nRègles principales : email utilisateur unique ; au moins un organisateur par événement et un administrateur par groupe ; un fil concerne un seul groupe ou événement ; membres/participants requis pour publier ; un seul choix par question ; événements publics uniquement pour la billetterie ; un billet par email et par événement ; capacité vérifiée dans une transaction ; articles de shopping uniques par événement ; covoiturage et liste conditionnés à leur activation.\n\nPour les ressources temporaires, exécutez les requêtes dans l'ordre. Les IDs des réponses POST sont mémorisés dans les variables de collection.",
        schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
      },
      item: [...folders.entries()].map(([name, items]) => ({ name, item: items })),
      variable: collectionVars,
    };
    const outputDir = path.join(root, "postman");
    await fs.mkdir(outputDir, { recursive: true });
    const outputPath = path.join(outputDir, "My-Social-Networks-API.postman_collection.json");
    await fs.writeFile(outputPath, `${JSON.stringify(collection, null, 2)}\n`, "utf8");
    console.log(`Collection Postman générée : ${path.relative(root, outputPath)}`);
    console.log(`${count} requêtes exécutées sur l'API réelle ; ${count} exemples de réponse capturés.`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
}

run().catch((error) => {
  console.error("Échec de génération Postman :", error);
  process.exitCode = 1;
});
