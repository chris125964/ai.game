import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import { Pool, type PoolClient } from "pg";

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

type UserRow = {
  id: string;
  username: string;
  is_admin: boolean;
};

type MessageRow = {
  id: string;
  sender_id: string;
  recipient_id: string;
  text: string;
  created_at: string;
};

type BroadcastRow = {
  id: string;
  sender_id: string;
  sender_username: string;
  text: string;
  created_at: string;
};

let pool: Pool | undefined;
let schemaPromise: Promise<void> | undefined;

export function getPool() {
  if (pool) return pool;

  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error("DATABASE_URL muss auf eine PostgreSQL-Datenbank zeigen.");
  }

  pool = new Pool({ connectionString });
  pool.on("error", (error) => {
    console.error("Unexpected PostgreSQL pool error.", error);
  });
  return pool;
}

export async function initializeDatabase() {
  const connection = getPool();
  schemaPromise ??= (async () => {
    await connection.query(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        is_admin BOOLEAN NOT NULL DEFAULT FALSE
      );
      CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_key
        ON users (LOWER(username));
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

    const initialAdminUsername = process.env.INITIAL_ADMIN_USERNAME?.trim();
    if (initialAdminUsername) {
      await connection.query(
        "UPDATE users SET is_admin = TRUE WHERE LOWER(username) = LOWER($1)",
        [initialAdminUsername],
      );
    }
  })().catch((error: unknown) => {
    schemaPromise = undefined;
    throw error;
  });
  await schemaPromise;
  return connection;
}

function isUsernameConflict(error: unknown) {
  if (typeof error !== "object" || error === null || !("constraint" in error)) return false;
  return error.constraint === "users_username_lower_key";
}

function publicUser(user: UserRow): PublicUser {
  return { id: user.id, username: user.username, isAdmin: user.is_admin };
}

function toMessage(message: MessageRow): Message {
  return {
    id: message.id,
    senderId: message.sender_id,
    recipientId: message.recipient_id,
    text: message.text,
    createdAt: message.created_at,
  };
}

export async function listUsers(currentUserId: string) {
  const connection = await initializeDatabase();
  const result = await connection.query<UserRow>(
    "SELECT id, username, is_admin FROM users WHERE id <> $1 ORDER BY username",
    [currentUserId],
  );
  return result.rows.map(publicUser);
}

export async function registerUser(username: string, password: string) {
  const normalizedUsername = username.trim();
  if (normalizedUsername.length < 2 || normalizedUsername.length > 30) {
    throw new Error("Der Benutzername muss zwischen 2 und 30 Zeichen lang sein.");
  }
  if (password.length < 6) {
    throw new Error("Das Passwort muss mindestens 6 Zeichen lang sein.");
  }

  const connection = await initializeDatabase();
  const initialAdminUsername = process.env.INITIAL_ADMIN_USERNAME?.trim();
  const isAdmin =
    !!initialAdminUsername &&
    initialAdminUsername.toLowerCase() === normalizedUsername.toLowerCase();
  const user: User = {
    id: crypto.randomUUID(),
    username: normalizedUsername,
    passwordHash: await bcrypt.hash(password, 12),
  };
  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const client = await connection.connect();

  try {
    await client.query("BEGIN");
    const existing = await client.query(
      "SELECT 1 FROM users WHERE LOWER(username) = LOWER($1)",
      [normalizedUsername],
    );
    if (existing.rowCount) throw new Error("Dieser Benutzername ist bereits vergeben.");

    await client.query(
      "INSERT INTO users (id, username, password_hash, is_admin) VALUES ($1, $2, $3, $4)",
      [user.id, user.username, user.passwordHash, isAdmin],
    );
    await client.query("INSERT INTO sessions (token_hash, user_id) VALUES ($1, $2)", [
      tokenHash,
      user.id,
    ]);
    await client.query("INSERT INTO pending_user_announcements (user_id) VALUES ($1)", [user.id]);
    await client.query("COMMIT");
    return {
      token,
      user: { id: user.id, username: user.username, isAdmin },
    };
  } catch (error) {
    await client.query("ROLLBACK");
    if (isUsernameConflict(error)) {
      throw new Error("Dieser Benutzername ist bereits vergeben.");
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function loginUser(username: string, password: string) {
  const connection = await initializeDatabase();
  const result = await connection.query<UserRow & { password_hash: string }>(
    "SELECT id, username, password_hash, is_admin FROM users WHERE LOWER(username) = LOWER($1)",
    [username.trim()],
  );
  const user = result.rows[0];
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    throw new Error("Benutzername oder Passwort ist falsch.");
  }

  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  await connection.query("INSERT INTO sessions (token_hash, user_id) VALUES ($1, $2)", [
    tokenHash,
    user.id,
  ]);
  return { token, user: publicUser(user) };
}

export async function getPublicUser(userId: string): Promise<PublicUser | null> {
  const connection = await initializeDatabase();
  const result = await connection.query<UserRow>(
    "SELECT id, username, is_admin FROM users WHERE id = $1",
    [userId],
  );
  return result.rows[0] ? publicUser(result.rows[0]) : null;
}

export async function consumePendingUserAnnouncement(userId: string) {
  const connection = await initializeDatabase();
  const client = await connection.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query<UserRow>(
      `SELECT u.id, u.username, u.is_admin
       FROM users u
       JOIN pending_user_announcements p ON p.user_id = u.id
       WHERE u.id = $1
       FOR UPDATE OF p`,
      [userId],
    );
    if (result.rows[0]) {
      await client.query("DELETE FROM pending_user_announcements WHERE user_id = $1", [userId]);
    }
    await client.query("COMMIT");
    return result.rows[0] ? publicUser(result.rows[0]) : null;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function getUserId(token: string | undefined) {
  if (!token) return undefined;
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const connection = await initializeDatabase();
  const result = await connection.query<{ user_id: string }>(
    "SELECT user_id FROM sessions WHERE token_hash = $1",
    [tokenHash],
  );
  return result.rows[0]?.user_id;
}

export function getTokenFromCookie(cookieHeader: string | null) {
  const match = cookieHeader?.match(/(?:^|;\s*)chat_session=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : undefined;
}

export async function deleteSession(token: string | undefined) {
  if (!token) return;
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const connection = await initializeDatabase();
  await connection.query("DELETE FROM sessions WHERE token_hash = $1", [tokenHash]);
}

export async function getConversation(userId: string, otherUserId: string) {
  const connection = await initializeDatabase();
  const result = await connection.query<MessageRow>(
    `SELECT id, sender_id, recipient_id, text, created_at
     FROM messages
     WHERE (sender_id = $1 AND recipient_id = $2)
        OR (sender_id = $2 AND recipient_id = $1)
     ORDER BY created_at`,
    [userId, otherUserId],
  );
  return result.rows.map(toMessage);
}

export async function addMessage(senderId: string, recipientId: string, text: string) {
  const normalizedText = text.trim();
  if (!normalizedText || normalizedText.length > 2000) {
    throw new Error("Die Nachricht muss zwischen 1 und 2000 Zeichen lang sein.");
  }

  const connection = await initializeDatabase();
  const recipient = await connection.query("SELECT 1 FROM users WHERE id = $1", [recipientId]);
  if (!recipient.rowCount) throw new Error("Empfänger wurde nicht gefunden.");

  const message: Message = {
    id: crypto.randomUUID(),
    senderId,
    recipientId,
    text: normalizedText,
    createdAt: new Date().toISOString(),
  };
  await connection.query(
    "INSERT INTO messages (id, sender_id, recipient_id, text, created_at) VALUES ($1, $2, $3, $4, $5)",
    [message.id, message.senderId, message.recipientId, message.text, message.createdAt],
  );
  return message;
}

export async function createBroadcast(
  senderId: string,
  text: string,
  persistent: boolean,
): Promise<Broadcast> {
  const normalizedText = text.trim();
  if (!normalizedText || normalizedText.length > 2000) {
    throw new Error("Die Broadcast-Nachricht muss zwischen 1 und 2000 Zeichen lang sein.");
  }
  if (typeof persistent !== "boolean") {
    throw new Error("Der Speichermodus des Broadcasts ist ungültig.");
  }

  const connection = await initializeDatabase();
  const senderResult = await connection.query<UserRow>(
    "SELECT id, username, is_admin FROM users WHERE id = $1",
    [senderId],
  );
  const sender = senderResult.rows[0];
  if (!sender || !sender.is_admin) {
    throw new Error("Nur Admins dürfen Broadcasts senden.");
  }

  const broadcast: Broadcast = {
    id: crypto.randomUUID(),
    senderId,
    senderUsername: sender.username,
    text: normalizedText,
    createdAt: new Date().toISOString(),
    persistent,
  };
  if (persistent) {
    await connection.query(
      "INSERT INTO broadcasts (id, sender_id, text, created_at) VALUES ($1, $2, $3, $4)",
      [broadcast.id, broadcast.senderId, broadcast.text, broadcast.createdAt],
    );
  }
  return broadcast;
}

export async function getUnreadBroadcasts(userId: string) {
  const connection = await initializeDatabase();
  const result = await connection.query<BroadcastRow>(
    `SELECT b.id, b.sender_id, u.username AS sender_username, b.text, b.created_at
     FROM broadcasts b
     JOIN users u ON u.id = b.sender_id
     LEFT JOIN broadcast_reads r
       ON r.broadcast_id = b.id AND r.user_id = $1
     WHERE r.broadcast_id IS NULL
     ORDER BY b.created_at`,
    [userId],
  );
  return result.rows.map((row) => ({
    id: row.id,
    senderId: row.sender_id,
    senderUsername: row.sender_username,
    text: row.text,
    createdAt: row.created_at,
    persistent: true,
  }));
}

export async function markBroadcastRead(userId: string, broadcastId: string) {
  const connection = await initializeDatabase();
  const broadcastExists = await connection.query("SELECT 1 FROM broadcasts WHERE id = $1", [
    broadcastId,
  ]);
  if (!broadcastExists.rowCount) return false;

  await connection.query(
    `INSERT INTO broadcast_reads (broadcast_id, user_id, read_at)
     VALUES ($1, $2, $3)
     ON CONFLICT (broadcast_id, user_id) DO NOTHING`,
    [broadcastId, userId, new Date().toISOString()],
  );
  return true;
}

export async function isAdmin(userId: string) {
  const connection = await initializeDatabase();
  const result = await connection.query<{ is_admin: boolean }>(
    "SELECT is_admin FROM users WHERE id = $1",
    [userId],
  );
  return result.rows[0]?.is_admin === true;
}

export async function deleteUsers(requesterId: string, userIds: string[]) {
  const uniqueUserIds = [...new Set(userIds)];
  if (uniqueUserIds.length === 0 || uniqueUserIds.some((id) => !id)) {
    throw new Error("Wähle mindestens einen Benutzer zum Löschen aus.");
  }
  if (uniqueUserIds.includes(requesterId)) {
    throw new Error("Du kannst dein eigenes Konto nicht löschen.");
  }

  const connection = await initializeDatabase();
  const client: PoolClient = await connection.connect();
  try {
    await client.query("BEGIN");
    const requester = await client.query<{ is_admin: boolean }>(
      "SELECT is_admin FROM users WHERE id = $1 FOR UPDATE",
      [requesterId],
    );
    if (requester.rows[0]?.is_admin !== true) {
      throw new Error("Nur Admins dürfen Benutzer löschen.");
    }

    const targets = await client.query<{ id: string; is_admin: boolean }>(
      "SELECT id, is_admin FROM users WHERE id = ANY($1::text[]) FOR UPDATE",
      [uniqueUserIds],
    );
    if (targets.rows.length !== uniqueUserIds.length) {
      throw new Error("Mindestens ein ausgewählter Benutzer wurde nicht gefunden.");
    }
    if (targets.rows.some((target) => target.is_admin)) {
      throw new Error("Admin-Konten sind vor dem Löschen geschützt.");
    }

    await client.query(
      "DELETE FROM messages WHERE sender_id = ANY($1::text[]) OR recipient_id = ANY($1::text[])",
      [uniqueUserIds],
    );
    await client.query("DELETE FROM broadcasts WHERE sender_id = ANY($1::text[])", [uniqueUserIds]);
    await client.query("DELETE FROM users WHERE id = ANY($1::text[])", [uniqueUserIds]);
    await client.query("COMMIT");
    return uniqueUserIds;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
