import { createApp } from "./app.js";
import { openDatabase, seedDatabase } from "./db.js";

const port = Number(process.env.PORT || 3000);
const db = openDatabase();
seedDatabase(db);
const app = createApp(db);

const server = app.listen(port, "0.0.0.0", () => {
  console.log(`My Social Networks API listening on port ${port}`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
