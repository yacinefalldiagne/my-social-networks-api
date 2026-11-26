import { openDatabase, seedDatabase } from "../src/db.js";

const db = openDatabase();
try {
  seedDatabase(db);
  const counts = Object.fromEntries(["users", "social_groups", "events", "discussion_threads", "albums", "polls", "ticket_types", "tickets", "shopping_items", "carpools"].map((table) => [table, db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count]));
  console.log("Données de démonstration prêtes :", counts);
} finally {
  db.close();
}
