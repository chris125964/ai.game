import { createServer, type IncomingMessage } from "node:http";
import next from "next";
import { parse } from "node:url";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import {
  addMessage,
  consumePendingUserAnnouncement,
  createBroadcast,
  deleteUsers,
  getUserId,
  type PublicUser,
} from "./lib/store";

const dev = process.env.NODE_ENV !== "production";
const hostname = "0.0.0.0";
const port = Number(process.env.PORT || 3000);
const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

async function main() {
  await app.prepare();

  const wss = new WebSocketServer({ noServer: true });
  const sockets = new Map<string, Set<WebSocket>>();

  function addSocket(userId: string, socket: WebSocket) {
    const userSockets = sockets.get(userId) || new Set<WebSocket>();
    userSockets.add(socket);
    sockets.set(userId, userSockets);
  }

  function removeSocket(userId: string, socket: WebSocket) {
    const userSockets = sockets.get(userId);
    userSockets?.delete(socket);
    if (userSockets?.size === 0) sockets.delete(userId);
  }

  function broadcastMessage(senderId: string, recipientId: string, message: unknown) {
    for (const userId of new Set([senderId, recipientId])) {
      for (const socket of sockets.get(userId) || []) {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: "message", message }));
        }
      }
    }
  }

  function broadcastToConnectedUsers(broadcast: unknown) {
    let recipientCount = 0;
    for (const [userId, userSockets] of sockets) {
      const activeSockets = [...userSockets].filter((socket) => socket.readyState === WebSocket.OPEN);
      if (activeSockets.length === 0) continue;
      recipientCount += 1;
      for (const socket of activeSockets) {
        socket.send(JSON.stringify({ type: "broadcast", broadcast }));
      }
    }
    return recipientCount;
  }

  function disconnectDeletedUsers(userIds: string[]) {
    for (const userId of userIds) {
      for (const socket of sockets.get(userId) || []) {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: "account_deleted" }));
          socket.close(4001, "Konto gelöscht");
        }
      }
    }
  }

  function notifyUserDeleted(userIds: string[]) {
    for (const [userId, userSockets] of sockets) {
      if (userIds.includes(userId)) continue;
      for (const socket of userSockets) {
        if (socket.readyState === WebSocket.OPEN) {
          for (const deletedUserId of userIds) {
            socket.send(JSON.stringify({ type: "user_deleted", userId: deletedUserId }));
          }
        }
      }
    }
  }

  function announceNewUser(newUser: PublicUser) {
    for (const [userId, userSockets] of sockets) {
      if (userId === newUser.id) continue;
      for (const socket of userSockets) {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: "user_registered", user: newUser }));
        }
      }
    }
  }

  const server = createServer((request, response) => {
    const parsedUrl = parse(request.url || "/", true);
    void handle(request, response, parsedUrl);
  });

  async function handleMessage(userId: string, webSocket: WebSocket, data: WebSocket.RawData) {
    let isBroadcastRequest = false;
    let isUserDeleteRequest = false;
    try {
      const payload: unknown = JSON.parse(data.toString());
      if (typeof payload !== "object" || payload === null || !("type" in payload)) {
        throw new Error("Ungültige Nachrichtenanfrage.");
      }
      isBroadcastRequest = payload.type === "send_broadcast";
      isUserDeleteRequest = payload.type === "delete_users";

      if (
        payload.type === "send_message" &&
        "recipientId" in payload &&
        typeof payload.recipientId === "string" &&
        "text" in payload &&
        typeof payload.text === "string"
      ) {
        const message = await addMessage(userId, payload.recipientId, payload.text);
        broadcastMessage(userId, payload.recipientId, message);
        return;
      }

      if (
        payload.type === "send_broadcast" &&
        "text" in payload &&
        typeof payload.text === "string" &&
        "persistent" in payload &&
        typeof payload.persistent === "boolean"
      ) {
        const broadcast = await createBroadcast(userId, payload.text, payload.persistent);
        const recipientCount = broadcastToConnectedUsers(broadcast);
        webSocket.send(JSON.stringify({ type: "broadcast_sent", recipientCount }));
        return;
      }

      if (
        payload.type === "delete_users" &&
        "userIds" in payload &&
        Array.isArray(payload.userIds) &&
        payload.userIds.every((targetId) => typeof targetId === "string")
      ) {
        const deletedUserIds = await deleteUsers(userId, payload.userIds);
        disconnectDeletedUsers(deletedUserIds);
        notifyUserDeleted(deletedUserIds);
        webSocket.send(JSON.stringify({ type: "users_deleted", deletedUserIds }));
        return;
      }

      throw new Error("Ungültige Nachrichtenanfrage.");
    } catch (error) {
      if (webSocket.readyState === WebSocket.OPEN) {
        webSocket.send(
          JSON.stringify({
            type: isBroadcastRequest
              ? "broadcast_error"
              : isUserDeleteRequest
                ? "user_delete_error"
                : "error",
            error: error instanceof Error ? error.message : "Nachricht konnte nicht gesendet werden.",
          }),
        );
      }
    }
  }

  async function handleUpgrade(
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ) {
    const { pathname, query } = parse(request.url || "/", true);
    if (pathname !== "/ws") {
      app.getUpgradeHandler()(request, socket, head);
      return;
    }

    const token = typeof query.token === "string" ? query.token : "";
    let userId: string | undefined;
    try {
      userId = await getUserId(token);
    } catch (error) {
      console.error("Failed to authenticate a WebSocket connection.", error);
      socket.destroy();
      return;
    }
    if (!userId) {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (webSocket) => {
      addSocket(userId, webSocket);
      webSocket.on("close", () => removeSocket(userId, webSocket));
      webSocket.send(JSON.stringify({ type: "connected", userId }));
      void consumePendingUserAnnouncement(userId)
        .then((newUser) => {
          if (newUser) announceNewUser(newUser);
        })
        .catch((error: unknown) => {
          console.error("Failed to announce a newly registered user.", error);
          if (webSocket.readyState === WebSocket.OPEN) {
            webSocket.send(
              JSON.stringify({
                type: "error",
                error: "Der neue Benutzer konnte nicht in der Sidebar angekündigt werden.",
              }),
            );
          }
        });
      webSocket.on("message", (data) => {
        void handleMessage(userId, webSocket, data);
      });
    });
  }

  server.on("upgrade", (request, socket, head) => {
    void handleUpgrade(request, socket, head).catch((error: unknown) => {
      console.error("Failed to handle a WebSocket upgrade.", error);
      socket.destroy();
    });
  });

  server.listen(port, hostname, () => {
    console.log(`Chat läuft unter http://${hostname}:${port}`);
  });
}

void main();
