"use client";

import { FormEvent, useEffect, useRef, useState } from "react";

type PublicUser = { id: string; username: string; isAdmin: boolean };
type Message = {
  id: string;
  senderId: string;
  recipientId: string;
  text: string;
  createdAt: string;
};
type Broadcast = {
  id: string;
  senderId: string;
  senderUsername: string;
  text: string;
  createdAt: string;
  persistent: boolean;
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
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [messageText, setMessageText] = useState("");
  const [messageError, setMessageError] = useState("");
  const [showAdminPanel, setShowAdminPanel] = useState(false);
  const [broadcastText, setBroadcastText] = useState("");
  const [broadcastPersistent, setBroadcastPersistent] = useState(false);
  const [broadcastError, setBroadcastError] = useState("");
  const [broadcastStatus, setBroadcastStatus] = useState("");
  const [deleteUserError, setDeleteUserError] = useState("");
  const [deleteUserStatus, setDeleteUserStatus] = useState("");
  const [unreadBroadcasts, setUnreadBroadcasts] = useState<Broadcast[]>([]);
  const [liveBroadcast, setLiveBroadcast] = useState<Broadcast | null>(null);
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

    void fetch("/api/broadcasts")
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Broadcasts konnten nicht geladen werden.");
        setUnreadBroadcasts((current) => {
          const combined = [...current, ...data.broadcasts] as Broadcast[];
          return combined.filter(
            (broadcast, index) => combined.findIndex((item) => item.id === broadcast.id) === index,
          );
        });
      })
      .catch((error: unknown) => {
        setBroadcastError(error instanceof Error ? error.message : "Broadcasts konnten nicht geladen werden.");
      });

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
      } else if (payload.type === "broadcast") {
        const broadcast = payload.broadcast as Broadcast;
        if (broadcast.persistent) {
          setUnreadBroadcasts((current) =>
            current.some((item) => item.id === broadcast.id) ? current : [...current, broadcast],
          );
        } else {
          setLiveBroadcast(broadcast);
        }
      } else if (payload.type === "broadcast_sent") {
        setBroadcastStatus(`An ${payload.recipientCount} verbundene Benutzer gesendet.`);
      } else if (payload.type === "broadcast_error") {
        setBroadcastError(payload.error);
      } else if (payload.type === "user_deleted" && typeof payload.userId === "string") {
        setUsers((current) => current.filter((listedUser) => listedUser.id !== payload.userId));
        setSelectedUserIds((current) => current.filter((id) => id !== payload.userId));
        setUnreadBroadcasts((current) =>
          current.filter((broadcast) => broadcast.senderId !== payload.userId),
        );
        if (selectedUserRef.current?.id === payload.userId) {
          setSelectedUser(null);
          setMessages([]);
        }
      } else if (payload.type === "users_deleted" && Array.isArray(payload.deletedUserIds)) {
        const deletedIds = payload.deletedUserIds as string[];
        setUsers((current) => current.filter((listedUser) => !deletedIds.includes(listedUser.id)));
        setSelectedUserIds([]);
        setDeleteUserError("");
        setDeleteUserStatus(`${deletedIds.length} Benutzer gelöscht.`);
        setUnreadBroadcasts((current) =>
          current.filter((broadcast) => !deletedIds.includes(broadcast.senderId)),
        );
        if (selectedUserRef.current && deletedIds.includes(selectedUserRef.current.id)) {
          setSelectedUser(null);
          setMessages([]);
        }
      } else if (payload.type === "user_delete_error") {
        setDeleteUserError(payload.error);
        setDeleteUserStatus("");
      } else if (payload.type === "account_deleted") {
        sessionStorage.removeItem("chat_token");
        setUser(null);
        setSelectedUser(null);
        setUsers([]);
        setUnreadBroadcasts([]);
        setLiveBroadcast(null);
      } else if (
        payload.type === "user_registered" &&
        typeof payload.user?.id === "string" &&
        typeof payload.user?.username === "string" &&
        typeof payload.user?.isAdmin === "boolean"
      ) {
        const newUser = payload.user as PublicUser;
        setUsers((current) =>
          current.some((listedUser) => listedUser.id === newUser.id)
            ? current
            : [...current, newUser].sort((a, b) => a.username.localeCompare(b.username)),
        );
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

  useEffect(() => {
    if (!liveBroadcast) return;
    const timeout = window.setTimeout(() => setLiveBroadcast(null), 12000);
    return () => window.clearTimeout(timeout);
  }, [liveBroadcast]);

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
    setUnreadBroadcasts([]);
    setLiveBroadcast(null);
    setShowAdminPanel(false);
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

  async function sendBroadcast(event: FormEvent) {
    event.preventDefault();
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      setBroadcastError("Keine Verbindung zum Chatserver. Bitte lade die Seite neu.");
      return;
    }

    setBroadcastError("");
    setBroadcastStatus("");
    socket.send(JSON.stringify({
      type: "send_broadcast",
      text: broadcastText,
      persistent: broadcastPersistent,
    }));
    setBroadcastText("");
  }

  function deleteSelectedUsers() {
    if (selectedUserIds.length === 0) return;
    const names = users
      .filter((listedUser) => selectedUserIds.includes(listedUser.id))
      .map((listedUser) => listedUser.username);
    if (!window.confirm(`Diese Konten und ihre Nachrichten dauerhaft löschen?\n\n${names.join("\n")}`)) {
      return;
    }

    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      setDeleteUserError("Keine Verbindung zum Chatserver. Bitte lade die Seite neu.");
      return;
    }
    setDeleteUserError("");
    setDeleteUserStatus("Löschen läuft …");
    socket.send(JSON.stringify({ type: "delete_users", userIds: selectedUserIds }));
  }

  async function markBroadcastRead(broadcastId: string) {
    try {
      const response = await fetch("/api/broadcasts/read", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ broadcastId }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Broadcast konnte nicht als gelesen markiert werden.");
      }
      setUnreadBroadcasts((current) => current.filter((broadcast) => broadcast.id !== broadcastId));
      setBroadcastError("");
    } catch (error) {
      setBroadcastError(
        error instanceof Error ? error.message : "Broadcast konnte nicht als gelesen markiert werden.",
      );
    }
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
      {(unreadBroadcasts.length > 0 || liveBroadcast || (broadcastError && !showAdminPanel)) && (
        <aside className="broadcast-notices" aria-live="polite" aria-label="Systemmeldungen">
          {liveBroadcast && (
            <article className="broadcast-notice">
              <strong>Broadcast von {liveBroadcast.senderUsername}</strong>
              <p>{liveBroadcast.text}</p>
            </article>
          )}
          {unreadBroadcasts.map((broadcast) => (
            <article className="broadcast-notice persistent" key={broadcast.id}>
              <div>
                <strong>Systemmeldung</strong>
                <small>Von {broadcast.senderUsername}</small>
              </div>
              <p>{broadcast.text}</p>
              <button type="button" onClick={() => void markBroadcastRead(broadcast.id)}>
                Gelesen
              </button>
            </article>
          ))}
          {broadcastError && !showAdminPanel && (
            <article className="broadcast-notice error" role="alert">
              <p>{broadcastError}</p>
              <button type="button" onClick={() => setBroadcastError("")}>Schließen</button>
            </article>
          )}
        </aside>
      )}
      <aside className="sidebar">
        <header>
          <div className="profile">
            <div className="avatar">{user.username.slice(0, 1).toUpperCase()}</div>
            <div>
              <strong>{user.username}</strong>
              <small>{socketStatus}</small>
            </div>
          </div>
          <div className="sidebar-actions">
            {user.isAdmin && (
              <button
                className="admin-button"
                onClick={() => setShowAdminPanel((open) => !open)}
                type="button"
              >
                {showAdminPanel ? "Chat" : "Broadcast"}
              </button>
            )}
            <button className="logout-button" onClick={logout} type="button">Abmelden</button>
          </div>
        </header>
        <div className="user-list">
          <p className="section-title">Nachrichten</p>
          {users.map((chatUser) => (
            <button
              key={chatUser.id}
              className={`user-row ${selectedUser?.id === chatUser.id ? "active" : ""}`}
              onClick={() => {
                setSelectedUser(chatUser);
                setShowAdminPanel(false);
              }}
            >
              <div className="avatar small">{chatUser.username.slice(0, 1).toUpperCase()}</div>
              <span>{chatUser.username}</span>
            </button>
          ))}
          {users.length === 0 && <p className="empty">Noch keine anderen Benutzer.</p>}
        </div>
      </aside>

      <section className="conversation">
        {showAdminPanel && user.isAdmin ? (
          <section className="admin-panel">
            <h2>Broadcast senden</h2>
            <p>Die Nachricht wird an alle aktuell verbundenen Benutzer gesendet.</p>
            <form onSubmit={sendBroadcast}>
              <label htmlFor="broadcast-message">Nachricht</label>
              <textarea
                id="broadcast-message"
                value={broadcastText}
                onChange={(event) => setBroadcastText(event.target.value)}
                maxLength={2000}
                required
              />
              <label htmlFor="broadcast-persistence">Zustellung</label>
              <select
                id="broadcast-persistence"
                value={broadcastPersistent ? "persistent" : "online"}
                onChange={(event) => setBroadcastPersistent(event.target.value === "persistent")}
              >
                <option value="online">Nur an aktuell verbundene Benutzer</option>
                <option value="persistent">Auch später angemeldeten Benutzern anzeigen</option>
              </select>
              {broadcastError && <p className="error">{broadcastError}</p>}
              {broadcastStatus && <p className="success">{broadcastStatus}</p>}
              <button className="primary" type="submit" disabled={!broadcastText.trim()}>
                Broadcast senden
              </button>
            </form>
            <section className="admin-user-management">
              <h3>Benutzer löschen</h3>
              <p>Konten, private Nachrichten und eigene Broadcasts werden dauerhaft gelöscht.</p>
              <div className="delete-user-list">
                {users.map((listedUser) => (
                  <label className="delete-user-option" key={listedUser.id}>
                    <input
                      type="checkbox"
                      checked={selectedUserIds.includes(listedUser.id)}
                      disabled={listedUser.isAdmin}
                      onChange={() => {
                        setSelectedUserIds((current) =>
                          current.includes(listedUser.id)
                            ? current.filter((id) => id !== listedUser.id)
                            : [...current, listedUser.id],
                        );
                        setDeleteUserError("");
                        setDeleteUserStatus("");
                      }}
                    />
                    <span>{listedUser.username}</span>
                    {listedUser.isAdmin && <small>Admin-Konto geschützt</small>}
                  </label>
                ))}
                {users.length === 0 && <p className="empty">Keine Benutzer zum Löschen vorhanden.</p>}
              </div>
              {deleteUserError && <p className="error">{deleteUserError}</p>}
              {deleteUserStatus && <p className="success">{deleteUserStatus}</p>}
              <button
                className="danger-button"
                type="button"
                onClick={deleteSelectedUsers}
                disabled={selectedUserIds.length === 0}
              >
                Ausgewählte Benutzer löschen
              </button>
            </section>
          </section>
        ) : selectedUser ? (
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
