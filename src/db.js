import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const now = () => new Date().toISOString();

export function openDatabase(filename = process.env.DATABASE_PATH || path.join(projectRoot, "data", "social-networks.sqlite")) {
  if (filename !== ":memory:") fs.mkdirSync(path.dirname(path.resolve(filename)), { recursive: true });
  const db = new Database(filename);
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  if (filename !== ":memory:") db.pragma("journal_mode = WAL");
  initializeDatabase(db);
  return db;
}

export function initializeDatabase(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      first_name TEXT NOT NULL,
      last_name TEXT NOT NULL,
      email TEXT NOT NULL COLLATE NOCASE UNIQUE,
      phone TEXT,
      bio TEXT,
      avatar_url TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS social_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      icon_url TEXT,
      cover_photo_url TEXT,
      visibility TEXT NOT NULL CHECK (visibility IN ('public', 'private', 'secret')),
      members_can_post INTEGER NOT NULL DEFAULT 1 CHECK (members_can_post IN (0, 1)),
      members_can_create_events INTEGER NOT NULL DEFAULT 0 CHECK (members_can_create_events IN (0, 1)),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS group_members (
      group_id INTEGER NOT NULL REFERENCES social_groups(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('admin', 'member')),
      joined_at TEXT NOT NULL,
      PRIMARY KEY (group_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS group_members_user_idx ON group_members(user_id, group_id);

    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      start_at TEXT NOT NULL,
      end_at TEXT NOT NULL,
      venue TEXT NOT NULL,
      cover_photo_url TEXT,
      visibility TEXT NOT NULL CHECK (visibility IN ('public', 'private')),
      group_id INTEGER REFERENCES social_groups(id) ON DELETE SET NULL,
      shopping_list_enabled INTEGER NOT NULL DEFAULT 0 CHECK (shopping_list_enabled IN (0, 1)),
      carpool_enabled INTEGER NOT NULL DEFAULT 0 CHECK (carpool_enabled IN (0, 1)),
      external_sharing_enabled INTEGER NOT NULL DEFAULT 0 CHECK (external_sharing_enabled IN (0, 1)),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      CHECK (end_at > start_at)
    );

    CREATE TABLE IF NOT EXISTS event_people (
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('organizer', 'participant')),
      joined_at TEXT NOT NULL,
      PRIMARY KEY (event_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS event_people_user_idx ON event_people(user_id, event_id);

    CREATE TABLE IF NOT EXISTS discussion_threads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      group_id INTEGER REFERENCES social_groups(id) ON DELETE CASCADE,
      event_id INTEGER REFERENCES events(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      CHECK ((group_id IS NOT NULL AND event_id IS NULL) OR (group_id IS NULL AND event_id IS NOT NULL))
    );

    CREATE TABLE IF NOT EXISTS thread_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      thread_id INTEGER NOT NULL REFERENCES discussion_threads(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS messages_thread_idx ON thread_messages(thread_id, created_at);

    CREATE TABLE IF NOT EXISTS message_comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      message_id INTEGER NOT NULL REFERENCES thread_messages(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS albums (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      created_by_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS photos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      album_id INTEGER NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      url TEXT NOT NULL,
      caption TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS photo_comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      photo_id INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS polls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      created_by_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      title TEXT NOT NULL,
      ends_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS poll_questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      poll_id INTEGER NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
      prompt TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS poll_options (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      question_id INTEGER NOT NULL REFERENCES poll_questions(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS poll_answers (
      question_id INTEGER NOT NULL REFERENCES poll_questions(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      option_id INTEGER NOT NULL REFERENCES poll_options(id) ON DELETE CASCADE,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (question_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS ticket_types (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      price REAL NOT NULL CHECK (price >= 0),
      quantity INTEGER NOT NULL CHECK (quantity >= 0),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      ticket_type_id INTEGER NOT NULL REFERENCES ticket_types(id) ON DELETE RESTRICT,
      first_name TEXT NOT NULL,
      last_name TEXT NOT NULL,
      email TEXT NOT NULL COLLATE NOCASE,
      address TEXT NOT NULL,
      purchased_at TEXT NOT NULL,
      UNIQUE (event_id, email)
    );
    CREATE INDEX IF NOT EXISTS tickets_type_idx ON tickets(ticket_type_id);

    CREATE TABLE IF NOT EXISTS shopping_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL COLLATE NOCASE,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      arrival_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (event_id, name)
    );

    CREATE TABLE IF NOT EXISTS carpools (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      start_location TEXT NOT NULL,
      departure_at TEXT NOT NULL,
      price REAL NOT NULL CHECK (price >= 0),
      seats_available INTEGER NOT NULL CHECK (seats_available > 0),
      max_detour_minutes INTEGER NOT NULL CHECK (max_detour_minutes >= 0),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS carpools_event_idx ON carpools(event_id);
  `);
  const eventColumns = db.prepare("PRAGMA table_info(events)").all().map(({ name }) => name);
  if (!eventColumns.includes("external_sharing_enabled")) {
    db.exec("ALTER TABLE events ADD COLUMN external_sharing_enabled INTEGER NOT NULL DEFAULT 0 CHECK (external_sharing_enabled IN (0, 1))");
  }
}

export function seedDatabase(db) {
  if (db.prepare("SELECT COUNT(*) AS count FROM users").get().count > 0) return;
  const timestamp = now();
  const seed = db.transaction(() => {
    const addUser = db.prepare(`INSERT INTO users (first_name, last_name, email, phone, bio, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`);
    const users = [
      ["Camille", "Martin", "camille@example.test", "+33142000001", "Organisatrice et passionnée d'événements."],
      ["Alex", "Bernard", "alex@example.test", "+33142000002", "Aime réunir la communauté."],
      ["Léa", "Petit", "lea@example.test", "+33142000003", "Photographe amateur."],
      ["Noah", "Robert", "noah@example.test", "+33142000004", "Membre de la communauté."],
    ];
    for (const user of users) addUser.run(...user, timestamp, timestamp);

    const groupId = Number(db.prepare(`INSERT INTO social_groups (name, description, visibility, members_can_post, members_can_create_events, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`).run("Les créatifs de Paris", "Rencontres, ateliers et événements entre créatifs.", "public", 1, 1, timestamp, timestamp).lastInsertRowid);
    const addMember = db.prepare("INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)");
    addMember.run(groupId, 1, "admin", timestamp);
    addMember.run(groupId, 2, "admin", timestamp);
    addMember.run(groupId, 3, "member", timestamp);
    addMember.run(groupId, 4, "member", timestamp);

    const eventId = Number(db.prepare(`INSERT INTO events (name, description, start_at, end_at, venue, visibility, group_id, shopping_list_enabled, carpool_enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run("Atelier créatif du samedi", "Une journée de rencontres et de création collective.", "2027-06-12T09:00:00.000Z", "2027-06-12T17:00:00.000Z", "12 rue de la Paix, Paris", "public", groupId, 1, 1, timestamp, timestamp).lastInsertRowid);
    const addPerson = db.prepare("INSERT INTO event_people (event_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)");
    addPerson.run(eventId, 1, "organizer", timestamp);
    addPerson.run(eventId, 2, "organizer", timestamp);
    addPerson.run(eventId, 3, "participant", timestamp);
    addPerson.run(eventId, 4, "participant", timestamp);

    const groupThreadId = Number(db.prepare("INSERT INTO discussion_threads (name, group_id, created_at, updated_at) VALUES (?, ?, ?, ?)").run("Discussion générale", groupId, timestamp, timestamp).lastInsertRowid);
    const eventThreadId = Number(db.prepare("INSERT INTO discussion_threads (name, event_id, created_at, updated_at) VALUES (?, ?, ?, ?)").run("Infos pratiques", eventId, timestamp, timestamp).lastInsertRowid);
    const messageId = Number(db.prepare("INSERT INTO thread_messages (thread_id, user_id, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(groupThreadId, 1, "Bienvenue dans le groupe !", timestamp, timestamp).lastInsertRowid);
    db.prepare("INSERT INTO message_comments (message_id, user_id, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(messageId, 3, "Merci pour l'accueil.", timestamp, timestamp);

    const albumId = Number(db.prepare("INSERT INTO albums (event_id, name, description, created_by_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run(eventId, "Souvenirs", "Les photos de la journée.", 1, timestamp, timestamp).lastInsertRowid);
    const photoId = Number(db.prepare("INSERT INTO photos (album_id, user_id, url, caption, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run(albumId, 3, "https://images.example.test/atelier.jpg", "Le matériel est prêt.", timestamp, timestamp).lastInsertRowid);
    db.prepare("INSERT INTO photo_comments (photo_id, user_id, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(photoId, 4, "Hâte d'y être !", timestamp, timestamp);

    const pollId = Number(db.prepare("INSERT INTO polls (event_id, created_by_id, title, ends_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run(eventId, 1, "Quel atelier vous tente le plus ?", "2027-06-10T20:00:00.000Z", timestamp, timestamp).lastInsertRowid);
    const questionId = Number(db.prepare("INSERT INTO poll_questions (poll_id, prompt, position) VALUES (?, ?, ?)").run(pollId, "Choisissez une activité", 0).lastInsertRowid);
    db.prepare("INSERT INTO poll_options (question_id, label, position) VALUES (?, ?, ?)").run(questionId, "Sérigraphie", 0);
    db.prepare("INSERT INTO poll_options (question_id, label, position) VALUES (?, ?, ?)").run(questionId, "Poterie", 1);

    const ticketTypeId = Number(db.prepare("INSERT INTO ticket_types (event_id, name, price, quantity, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run(eventId, "Entrée standard", 12.5, 100, timestamp, timestamp).lastInsertRowid);
    db.prepare("INSERT INTO tickets (event_id, ticket_type_id, first_name, last_name, email, address, purchased_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(eventId, ticketTypeId, "Sam", "Demo", "sam@example.test", "10 rue Exemple, Paris", timestamp);
    db.prepare("INSERT INTO shopping_items (event_id, user_id, name, quantity, arrival_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(eventId, 3, "Gobelets réutilisables", 20, "2027-06-12T09:30:00.000Z", timestamp, timestamp);
    db.prepare("INSERT INTO carpools (event_id, user_id, start_location, departure_at, price, seats_available, max_detour_minutes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(eventId, 4, "Gare de Lyon, Paris", "2027-06-12T08:00:00.000Z", 5, 3, 30, timestamp, timestamp);

    return { groupThreadId, eventThreadId, pollId };
  });
  seed();
}
