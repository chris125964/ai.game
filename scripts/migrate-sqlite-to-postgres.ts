import { loadEnvConfig } from "@next/env";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { PoolClient } from "pg";
import { getPool, initializeDatabase } from "../lib/store";

loadEnvConfig(process.cwd());

type SqliteUser = {
  id: string;
  username: string;
  password_hash: string;
  is_admin: number;
};

type SqliteSession = {
  token_hash: string;
  user_id: string;
};

type SqliteMessage = {
  id: string;
  sender_id: string;
  recipient_id: string;
  text: string;
  created_at: string;
};

type SqliteBroadcast = {
  id: string;
  sender_id: string;
  text: string;
  created_at: string;
};

type SqliteBroadcastRead = {
  broadcast_id: string;
  user_id: string;
  read_at: string;
};

type SqliteAnnouncement = {
  user_id: string;
};

async function main() {
  const sqlitePath = path.join(process.cwd(), ".data", "chat.sqlite");
  if (!process.env.DATABASE_URL?.trim()) {
    throw new Error("DATABASE_URL muss auf die PostgreSQL-Zieldatenbank zeigen.");
  }
  if (!fs.existsSync(sqlitePath)) {
    throw new Error(`SQLite-Datenbank nicht gefunden: ${sqlitePath}`);
  }

  let sqlite: DatabaseSync | undefined;
  let client: PoolClient | undefined;
  let poolInitialized = false;
  try {
    sqlite = new DatabaseSync(sqlitePath);
    const users = sqlite
      .prepare("SELECT id, username, password_hash, is_admin FROM users")
      .all() as SqliteUser[];
    const sessions = sqlite
      .prepare("SELECT token_hash, user_id FROM sessions")
      .all() as SqliteSession[];
    const messages = sqlite
      .prepare("SELECT id, sender_id, recipient_id, text, created_at FROM messages")
      .all() as SqliteMessage[];
    const broadcasts = sqlite
      .prepare("SELECT id, sender_id, text, created_at FROM broadcasts")
      .all() as SqliteBroadcast[];
    const broadcastReads = sqlite
      .prepare("SELECT broadcast_id, user_id, read_at FROM broadcast_reads")
      .all() as SqliteBroadcastRead[];
    const announcements = sqlite
      .prepare("SELECT user_id FROM pending_user_announcements")
      .all() as SqliteAnnouncement[];

    const connection = getPool();
    poolInitialized = true;
    await initializeDatabase();
    client = await connection.connect();
    await client.query("BEGIN");
    for (const user of users) {
      await client.query(
        `INSERT INTO users (id, username, password_hash, is_admin)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (id) DO NOTHING`,
        [user.id, user.username, user.password_hash, user.is_admin === 1],
      );
    }
    for (const session of sessions) {
      await client.query(
        `INSERT INTO sessions (token_hash, user_id) VALUES ($1, $2)
         ON CONFLICT (token_hash) DO NOTHING`,
        [session.token_hash, session.user_id],
      );
    }
    for (const message of messages) {
      await client.query(
        `INSERT INTO messages (id, sender_id, recipient_id, text, created_at)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (id) DO NOTHING`,
        [
          message.id,
          message.sender_id,
          message.recipient_id,
          message.text,
          message.created_at,
        ],
      );
    }
    for (const broadcast of broadcasts) {
      await client.query(
        `INSERT INTO broadcasts (id, sender_id, text, created_at)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (id) DO NOTHING`,
        [broadcast.id, broadcast.sender_id, broadcast.text, broadcast.created_at],
      );
    }
    for (const read of broadcastReads) {
      await client.query(
        `INSERT INTO broadcast_reads (broadcast_id, user_id, read_at)
         VALUES ($1, $2, $3)
         ON CONFLICT (broadcast_id, user_id) DO NOTHING`,
        [read.broadcast_id, read.user_id, read.read_at],
      );
    }
    for (const announcement of announcements) {
      await client.query(
        `INSERT INTO pending_user_announcements (user_id) VALUES ($1)
         ON CONFLICT (user_id) DO NOTHING`,
        [announcement.user_id],
      );
    }
    const initialAdminUsername = process.env.INITIAL_ADMIN_USERNAME?.trim();
    if (initialAdminUsername) {
      await client.query(
        "UPDATE users SET is_admin = TRUE WHERE LOWER(username) = LOWER($1)",
        [initialAdminUsername],
      );
    }
    await client.query("COMMIT");
    console.log(
      `SQLite-Daten übernommen: ${users.length} Benutzer, ${messages.length} Nachrichten, ${broadcasts.length} Broadcasts.`,
    );
  } catch (error) {
    if (client) await client.query("ROLLBACK");
    throw error;
  } finally {
    client?.release();
    sqlite?.close();
    if (poolInitialized) await getPool().end();
  }
}

void main().catch((error: unknown) => {
  console.error("SQLite-zu-PostgreSQL-Migration fehlgeschlagen.", error);
  process.exitCode = 1;
});
