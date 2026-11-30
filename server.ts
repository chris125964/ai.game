import { createServer } from "node:http";
import next from "next";
import { parse } from "node:url";
import { WebSocket, WebSocketServer } from "ws";
import { addMessage, getUserId } from "./lib/store";

const dev = process.env.NODE_ENV !== "production";
const hostname = process.env.HOSTNAME || "0.0.0.0";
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

  const server = createServer((request, response) => {
    const parsedUrl = parse(request.url || "/", true);
    void handle(request, response, parsedUrl);
  });

  server.on("upgrade", (request, socket, head) => {
    const { pathname, query } = parse(request.url || "/", true);
    if (pathname !== "/ws") {
      app.getUpgradeHandler()(request, socket, head);
      return;
    }

    const token = typeof query.token === "string" ? query.token : "";
    const userId = getUserId(token);
    if (!userId) {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (webSocket) => {
      addSocket(userId, webSocket);
      webSocket.on("close", () => removeSocket(userId, webSocket));
      webSocket.send(JSON.stringify({ type: "connected", userId }));
      webSocket.on("message", (data) => {
        try {
          const payload: unknown = JSON.parse(data.toString());
          if (
            typeof payload !== "object" ||
            payload === null ||
            !("type" in payload) ||
            payload.type !== "send_message" ||
            !("recipientId" in payload) ||
            typeof payload.recipientId !== "string" ||
            !("text" in payload) ||
            typeof payload.text !== "string"
          ) {
            throw new Error("Ungültige Nachrichtenanfrage.");
          }

          const message = addMessage(userId, payload.recipientId, payload.text);
          broadcastMessage(userId, payload.recipientId, message);
        } catch (error) {
          if (webSocket.readyState === WebSocket.OPEN) {
            webSocket.send(
              JSON.stringify({
                type: "error",
                error: error instanceof Error ? error.message : "Nachricht konnte nicht gesendet werden.",
              }),
            );
          }
        }
      });
    });
  });

  server.listen(port, hostname, () => {
    console.log(`Chat läuft unter http://${hostname}:${port}`);
  });
}

void main();
