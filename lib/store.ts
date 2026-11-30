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

export type Broadcast = {
  id: string;
  senderId: string;
  senderUsername: string;
  text: string;
  createdAt: string;
  persistent: boolean;
};

export type PublicUser = {
  id: string;
  username: string;
  isAdmin: boolean;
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

type StoredBroadcast = {
  id: string;
  sender_id: string;
  sender_username: string;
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
      password_hash TEXT NOT NULL,
      is_admin INTEGER NOT NULL DEFAULT 0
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
  const userColumns = connection.prepare("PRAGMA table_info(users)").all() as { name: string }[];
  if (!userColumns.some((column) => column.name === "is_admin")) {
    connection.exec("ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0");
  }
  connection.exec(`
    CREATE TABLE IF NOT EXISTS broadcasts (
      id TEXT PRIMARY KEY,
      sender_id TEXT NOT NULL REFERENCES users(id),
      text TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS broadcast_reads (
      broadcast_id TEXT NOT NULL REFERENCES broadcasts(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      read_at TEXT NOT NULL,
      PRIMARY KEY (broadcast_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS pending_user_announcements (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE
    );
  `);
  migrateLegacyData(connection);
  const initialAdminUsername = process.env.INITIAL_ADMIN_USERNAME?.trim();
  if (initialAdminUsername) {
    connection.prepare("UPDATE users SET is_admin = 1 WHERE username = ?").run(initialAdminUsername);
  }
  database = connection;
  return connection;
}

export function listUsers(currentUserId: string) {
  const users = getDatabase()
    .prepare("SELECT id, username, is_admin FROM users WHERE id != ? ORDER BY username")
    .all(currentUserId) as { id: string; username: string; is_admin: number }[];
  return users.map((user) => ({
    id: user.id,
    username: user.username,
    isAdmin: user.is_admin === 1,
  }));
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
      .prepare("INSERT INTO users (id, username, password_hash, is_admin) VALUES (?, ?, ?, 0)")
      .run(user.id, user.username, user.passwordHash);
  } catch (error) {
    if (error instanceof Error && error.message.includes("UNIQUE constraint failed: users.username")) {
      throw new Error("Dieser Benutzername ist bereits vergeben.");
    }
    throw error;
  }
  const initialAdminUsername = process.env.INITIAL_ADMIN_USERNAME?.trim();
  if (initialAdminUsername && initialAdminUsername.toLowerCase() === normalizedUsername.toLowerCase()) {
    connection.prepare("UPDATE users SET is_admin = 1 WHERE id = ?").run(user.id);
  }
  const session = createSession(user.id);
  connection.prepare("INSERT INTO pending_user_announcements (user_id) VALUES (?)").run(user.id);
  return session;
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

export function getPublicUser(userId: string): PublicUser | null {
  const user = getDatabase()
    .prepare("SELECT id, username, is_admin FROM users WHERE id = ?")
    .get(userId) as { id: string; username: string; is_admin: number } | undefined;
  return user ? { id: user.id, username: user.username, isAdmin: user.is_admin === 1 } : null;
}

export function consumePendingUserAnnouncement(userId: string): PublicUser | null {
  const connection = getDatabase();
  connection.exec("BEGIN IMMEDIATE");
  try {
    const user = connection
      .prepare(`
        SELECT u.id, u.username, u.is_admin
        FROM users u
        JOIN pending_user_announcements p ON p.user_id = u.id
        WHERE u.id = ?
      `)
      .get(userId) as { id: string; username: string; is_admin: number } | undefined;
    if (user) {
      connection
        .prepare("DELETE FROM pending_user_announcements WHERE user_id = ?")
        .run(userId);
    }
    connection.exec("COMMIT");
    return user
      ? { id: user.id, username: user.username, isAdmin: user.is_admin === 1 }
      : null;
  } catch (error) {
    connection.exec("ROLLBACK");
    throw error;
  }
}

export function isAdmin(userId: string) {
  const user = getDatabase()
    .prepare("SELECT is_admin FROM users WHERE id = ?")
    .get(userId) as { is_admin: number } | undefined;
  return user?.is_admin === 1;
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

export function createBroadcast(senderId: string, text: string, persistent: boolean): Broadcast {
  if (!isAdmin(senderId)) {
    throw new Error("Nur Admins dürfen Broadcasts senden.");
  }
  const normalizedText = text.trim();
  if (!normalizedText || normalizedText.length > 2000) {
    throw new Error("Die Broadcast-Nachricht muss zwischen 1 und 2000 Zeichen lang sein.");
  }
  if (typeof persistent !== "boolean") {
    throw new Error("Der Speichermodus des Broadcasts ist ungültig.");
  }

  const sender = getPublicUser(senderId);
  if (!sender) throw new Error("Admin-Konto wurde nicht gefunden.");

  const broadcast: Broadcast = {
    id: crypto.randomUUID(),
    senderId,
    senderUsername: sender.username,
    text: normalizedText,
    createdAt: new Date().toISOString(),
    persistent,
  };
  if (persistent) {
    getDatabase()
      .prepare("INSERT INTO broadcasts (id, sender_id, text, created_at) VALUES (?, ?, ?, ?)")
      .run(broadcast.id, broadcast.senderId, broadcast.text, broadcast.createdAt);
  }
  return broadcast;
}

export function getUnreadBroadcasts(userId: string): Broadcast[] {
  const rows = getDatabase()
    .prepare(`
      SELECT b.id, b.sender_id, u.username AS sender_username, b.text, b.created_at
      FROM broadcasts b
      JOIN users u ON u.id = b.sender_id
      LEFT JOIN broadcast_reads r
        ON r.broadcast_id = b.id AND r.user_id = ?
      WHERE r.broadcast_id IS NULL
      ORDER BY b.created_at
    `)
    .all(userId) as StoredBroadcast[];
  return rows.map((row) => ({
    id: row.id,
    senderId: row.sender_id,
    senderUsername: row.sender_username,
    text: row.text,
    createdAt: row.created_at,
    persistent: true,
  }));
}

export function markBroadcastRead(userId: string, broadcastId: string) {
  const connection = getDatabase();
  const broadcastExists = connection
    .prepare("SELECT 1 FROM broadcasts WHERE id = ?")
    .get(broadcastId);
  if (!broadcastExists) return false;

  connection
    .prepare(`
      INSERT OR IGNORE INTO broadcast_reads (broadcast_id, user_id, read_at)
      VALUES (?, ?, ?)
    `)
    .run(broadcastId, userId, new Date().toISOString());
  return true;
}

export function deleteUsers(requesterId: string, userIds: string[]) {
  if (!isAdmin(requesterId)) {
    throw new Error("Nur Admins dürfen Benutzer löschen.");
  }
  const uniqueUserIds = [...new Set(userIds)];
  if (uniqueUserIds.length === 0 || uniqueUserIds.some((id) => !id)) {
    throw new Error("Wähle mindestens einen Benutzer zum Löschen aus.");
  }
  if (uniqueUserIds.includes(requesterId)) {
    throw new Error("Du kannst dein eigenes Konto nicht löschen.");
  }

  const connection = getDatabase();
  const placeholders = uniqueUserIds.map(() => "?").join(", ");
  connection.exec("BEGIN IMMEDIATE");
  try {
    const targets = connection
      .prepare(`SELECT id, is_admin FROM users WHERE id IN (${placeholders})`)
      .all(...uniqueUserIds) as { id: string; is_admin: number }[];
    if (targets.length !== uniqueUserIds.length) {
      throw new Error("Mindestens ein ausgewählter Benutzer wurde nicht gefunden.");
    }
    if (targets.some((target) => target.is_admin === 1)) {
      throw new Error("Admin-Konten sind vor dem Löschen geschützt.");
    }

    connection
      .prepare(`DELETE FROM messages WHERE sender_id IN (${placeholders}) OR recipient_id IN (${placeholders})`)
      .run(...uniqueUserIds, ...uniqueUserIds);
    connection
      .prepare(`DELETE FROM broadcasts WHERE sender_id IN (${placeholders})`)
      .run(...uniqueUserIds);
    connection
      .prepare(`DELETE FROM users WHERE id IN (${placeholders})`)
      .run(...uniqueUserIds);
    connection.exec("COMMIT");
    return uniqueUserIds;
  } catch (error) {
    connection.exec("ROLLBACK");
    throw error;
  }
}
