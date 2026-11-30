"use client";

import { FormEvent, useEffect, useRef, useState } from "react";

type PublicUser = { id: string; username: string };
type Message = {
  id: string;
  senderId: string;
  recipientId: string;
  text: string;
  createdAt: string;
};

export default function Home() {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [selectedUser, setSelectedUser] = useState<PublicUser | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [messageText, setMessageText] = useState("");
  const [messageError, setMessageError] = useState("");
  const [socketStatus, setSocketStatus] = useState("Getrennt");
  const socketRef = useRef<WebSocket | null>(null);
  const selectedUserRef = useRef<PublicUser | null>(null);

  useEffect(() => {
    selectedUserRef.current = selectedUser;
  }, [selectedUser]);

  async function loadSession() {
    try {
      const response = await fetch("/api/auth/me");
      const data = await response.json();
      setUser(data.user);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadSession();
  }, []);

  useEffect(() => {
    if (!user) return;

    void fetch("/api/users")
      .then((response) => response.json())
      .then((data) => setUsers(data.users || []));

    const token = sessionStorage.getItem("chat_token");
    if (!token) return;

    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(`${protocol}//${window.location.host}/ws?token=${token}`);
    socketRef.current = socket;
    socket.onopen = () => setSocketStatus("Verbunden");
    socket.onclose = () => setSocketStatus("Getrennt");
    socket.onerror = () => setSocketStatus("Fehler");
    socket.onmessage = (event) => {
      const payload = JSON.parse(event.data);
      if (payload.type === "message") {
        const otherUserId = selectedUserRef.current?.id;
        if (
          !otherUserId ||
          (payload.message.senderId !== otherUserId && payload.message.recipientId !== otherUserId)
        ) {
          return;
        }
        setMessages((current) => {
          if (current.some((message) => message.id === payload.message.id)) return current;
          return [...current, payload.message];
        });
      } else if (payload.type === "error") {
        setMessageError(payload.error);
      }
    };

    return () => socket.close();
  }, [user]);

  useEffect(() => {
    if (!selectedUser) return;
    void fetch(`/api/messages?user=${encodeURIComponent(selectedUser.id)}`)
      .then((response) => response.json())
      .then((data) => setMessages(data.messages || []));
  }, [selectedUser]);

  async function submitAuth(event: FormEvent) {
    event.preventDefault();
    setAuthError("");
    const response = await fetch(`/api/auth/${authMode}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const data = await response.json();
    if (!response.ok) {
      setAuthError(data.error || "Anmeldung fehlgeschlagen.");
      return;
    }
    sessionStorage.setItem("chat_token", data.token);
    setUser(data.user);
  }

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    sessionStorage.removeItem("chat_token");
    socketRef.current?.close();
    setUser(null);
    setSelectedUser(null);
  }

  async function sendMessage(event: FormEvent) {
    event.preventDefault();
    if (!selectedUser || !messageText.trim()) return;
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      setMessageError("Keine Verbindung zum Chatserver. Bitte lade die Seite neu.");
      return;
    }
    setMessageError("");
    socket.send(JSON.stringify({
      type: "send_message",
      recipientId: selectedUser.id,
      text: messageText,
    }));
    setMessageText("");
  }

  if (loading) {
    return <main className="screen loading">Laden…</main>;
  }

  if (!user) {
    return (
      <main className="screen auth-screen">
        <section className="auth-card">
          <div className="brand">
            <div className="brand-mark">C</div>
            <div>
              <h1>Chat</h1>
              <p>Mit Freunden in Kontakt bleiben</p>
            </div>
          </div>
          <div className="auth-tabs">
            <button
              className={authMode === "login" ? "active" : ""}
              onClick={() => setAuthMode("login")}
            >
              Anmelden
            </button>
            <button
              className={authMode === "register" ? "active" : ""}
              onClick={() => setAuthMode("register")}
            >
              Registrieren
            </button>
          </div>
          <form onSubmit={submitAuth}>
            <label>
              Benutzername
              <input value={username} onChange={(event) => setUsername(event.target.value)} required />
            </label>
            <label>
              Passwort
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
            </label>
            {authError && <p className="error">{authError}</p>}
            <button className="primary" type="submit">
              {authMode === "login" ? "Anmelden" : "Konto erstellen"}
            </button>
          </form>
        </section>
      </main>
    );
  }

  return (
    <main className="chat-layout">
      <aside className="sidebar">
        <header>
          <div className="profile">
            <div className="avatar">{user.username.slice(0, 1).toUpperCase()}</div>
            <div>
              <strong>{user.username}</strong>
              <small>{socketStatus}</small>
            </div>
          </div>
          <button className="logout-button" onClick={logout} type="button">Abmelden</button>
        </header>
        <div className="user-list">
          <p className="section-title">Nachrichten</p>
          {users.map((chatUser) => (
            <button
              key={chatUser.id}
              className={`user-row ${selectedUser?.id === chatUser.id ? "active" : ""}`}
              onClick={() => setSelectedUser(chatUser)}
            >
              <div className="avatar small">{chatUser.username.slice(0, 1).toUpperCase()}</div>
              <span>{chatUser.username}</span>
            </button>
          ))}
          {users.length === 0 && <p className="empty">Noch keine anderen Benutzer.</p>}
        </div>
      </aside>

      <section className="conversation">
        {selectedUser ? (
          <>
            <header className="conversation-header">
              <div className="avatar">{selectedUser.username.slice(0, 1).toUpperCase()}</div>
              <div>
                <strong>{selectedUser.username}</strong>
                <small>Privater Chat</small>
              </div>
            </header>
            <div className="messages">
              {messages.map((message) => (
                <div
                  key={message.id}
                  className={`message ${message.senderId === user.id ? "outgoing" : "incoming"}`}
                >
                  <p>{message.text}</p>
                  <time>
                    {new Date(message.createdAt).toLocaleTimeString("de-DE", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </time>
                </div>
              ))}
              {messages.length === 0 && (
                <p className="empty-conversation">Noch keine Nachrichten. Sag Hallo!</p>
              )}
            </div>
            <form className="composer" onSubmit={sendMessage}>
              <input
                value={messageText}
                onChange={(event) => setMessageText(event.target.value)}
                placeholder="Nachricht schreiben…"
                maxLength={2000}
              />
              <button type="submit" disabled={!messageText.trim()}>Senden</button>
              {messageError && <p className="error message-error">{messageError}</p>}
            </form>
          </>
        ) : (
          <div className="no-selection">
            <div className="brand-mark">C</div>
            <h2>Wähle eine Unterhaltung</h2>
            <p>Links einen Benutzer auswählen, um einen privaten Chat zu starten.</p>
          </div>
        )}
      </section>
    </main>
  );
}
