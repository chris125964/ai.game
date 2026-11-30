import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export type User = {
  id: string;
  username: string;
  passwordHash: string;
};

export type Message = {
  id: string;
  senderId: string;
  recipientId: string;
  text: string;
  createdAt: string;
};

type LegacyDatabase = {
  users?: User[];
  messages?: Message[];
  sessions?: { tokenHash: string; userId: string }[];
};

type StoredUser = {
  id: string;
  username: string;
  password_hash: string;
};

type StoredMessage = {
  id: string;
  sender_id: string;
  recipient_id: string;
  text: string;
  created_at: string;
};

const dataDirectory = path.join(process.cwd(), ".data");
const databasePath = path.join(dataDirectory, "chat.sqlite");
let database: DatabaseSync | undefined;

function migrateLegacyData(connection: DatabaseSync) {
  const migration = connection
    .prepare("SELECT value FROM app_meta WHERE key = ?")
    .get("json_import_v1");
  if (migration) return;

  const legacyPath = path.join(dataDirectory, "chat.json");
  const legacy: LegacyDatabase = fs.existsSync(legacyPath)
    ? (JSON.parse(fs.readFileSync(legacyPath, "utf8")) as LegacyDatabase)
    : {};

  connection.exec("BEGIN");
  try {
    const insertUser = connection.prepare(
      "INSERT OR IGNORE INTO users (id, username, password_hash) VALUES (?, ?, ?)",
    );
    for (const user of legacy.users || []) {
      insertUser.run(user.id, user.username, user.passwordHash);
    }

    const insertSession = connection.prepare(
      "INSERT OR IGNORE INTO sessions (token_hash, user_id) SELECT ?, ? WHERE EXISTS (SELECT 1 FROM users WHERE id = ?)",
    );
    for (const session of legacy.sessions || []) {
      insertSession.run(session.tokenHash, session.userId, session.userId);
    }

    const insertMessage = connection.prepare(
      "INSERT OR IGNORE INTO messages (id, sender_id, recipient_id, text, created_at) VALUES (?, ?, ?, ?, ?)",
    );
    for (const message of legacy.messages || []) {
      insertMessage.run(
        message.id,
        message.senderId,
        message.recipientId,
        message.text,
        message.createdAt,
      );
    }

    connection.prepare("INSERT INTO app_meta (key, value) VALUES (?, ?)").run(
      "json_import_v1",
      new Date().toISOString(),
    );
    connection.exec("COMMIT");
  } catch (error) {
    connection.exec("ROLLBACK");
    throw error;
  }
}

function getDatabase() {
  if (database) return database;

  fs.mkdirSync(dataDirectory, { recursive: true });
  const connection = new DatabaseSync(databasePath);
  connection.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL COLLATE NOCASE UNIQUE,
      password_hash TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      sender_id TEXT NOT NULL,
      recipient_id TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
  migrateLegacyData(connection);
  database = connection;
  return connection;
}

export function listUsers(currentUserId: string) {
  return getDatabase()
    .prepare("SELECT id, username FROM users WHERE id != ? ORDER BY username")
    .all(currentUserId) as { id: string; username: string }[];
}

export async function registerUser(username: string, password: string) {
  const normalizedUsername = username.trim();
  if (normalizedUsername.length < 2 || normalizedUsername.length > 30) {
    throw new Error("Der Benutzername muss zwischen 2 und 30 Zeichen lang sein.");
  }
  if (password.length < 6) {
    throw new Error("Das Passwort muss mindestens 6 Zeichen lang sein.");
  }

  const connection = getDatabase();
  if (
    connection
      .prepare("SELECT 1 FROM users WHERE username = ?")
      .get(normalizedUsername)
  ) {
    throw new Error("Dieser Benutzername ist bereits vergeben.");
  }

  const user: User = {
    id: crypto.randomUUID(),
    username: normalizedUsername,
    passwordHash: await bcrypt.hash(password, 12),
  };
  try {
    connection
      .prepare("INSERT INTO users (id, username, password_hash) VALUES (?, ?, ?)")
      .run(user.id, user.username, user.passwordHash);
  } catch (error) {
    if (error instanceof Error && error.message.includes("UNIQUE constraint failed: users.username")) {
      throw new Error("Dieser Benutzername ist bereits vergeben.");
    }
    throw error;
  }
  return createSession(user.id);
}

export async function loginUser(username: string, password: string) {
  const user = getDatabase()
    .prepare("SELECT id, username, password_hash FROM users WHERE username = ?")
    .get(username.trim()) as StoredUser | undefined;
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    throw new Error("Benutzername oder Passwort ist falsch.");
  }
  return createSession(user.id);
}

function createSession(userId: string) {
  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  getDatabase()
    .prepare("INSERT INTO sessions (token_hash, user_id) VALUES (?, ?)")
    .run(tokenHash, userId);
  return { token, user: getPublicUser(userId) };
}

export function getPublicUser(userId: string) {
  const user = getDatabase()
    .prepare("SELECT id, username FROM users WHERE id = ?")
    .get(userId) as { id: string; username: string } | undefined;
  return user || null;
}

export function getUserId(token: string | undefined) {
  if (!token) return undefined;
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const session = getDatabase()
    .prepare("SELECT user_id FROM sessions WHERE token_hash = ?")
    .get(tokenHash) as { user_id: string } | undefined;
  return session?.user_id;
}

export function getTokenFromCookie(cookieHeader: string | null) {
  const match = cookieHeader?.match(/(?:^|;\s*)chat_session=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : undefined;
}

export function deleteSession(token: string | undefined) {
  if (!token) return;
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  getDatabase().prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
}

export function getConversation(userId: string, otherUserId: string) {
  const messages = getDatabase()
    .prepare(`
      SELECT id, sender_id, recipient_id, text, created_at
      FROM messages
      WHERE (sender_id = ? AND recipient_id = ?)
         OR (sender_id = ? AND recipient_id = ?)
      ORDER BY created_at
    `)
    .all(userId, otherUserId, otherUserId, userId) as StoredMessage[];
  return messages.map((message) => ({
    id: message.id,
    senderId: message.sender_id,
    recipientId: message.recipient_id,
    text: message.text,
    createdAt: message.created_at,
  }));
}

export function addMessage(senderId: string, recipientId: string, text: string) {
  const normalizedText = text.trim();
  if (!normalizedText || normalizedText.length > 2000) {
    throw new Error("Die Nachricht muss zwischen 1 und 2000 Zeichen lang sein.");
  }
  if (!getPublicUser(recipientId)) {
    throw new Error("Empfänger wurde nicht gefunden.");
  }

  const message: Message = {
    id: crypto.randomUUID(),
    senderId,
    recipientId,
    text: normalizedText,
    createdAt: new Date().toISOString(),
  };
  getDatabase()
    .prepare(
      "INSERT INTO messages (id, sender_id, recipient_id, text, created_at) VALUES (?, ?, ?, ?, ?)",
    )
    .run(message.id, message.senderId, message.recipientId, message.text, message.createdAt);
  return message;
}
