# Spezifikation: Browser-Chat

## Zweck

Eine browserbasierte Chat-Anwendung, mit der registrierte Benutzer private
Einzelgespräche in Echtzeit führen können. Diese Spezifikation beschreibt den
aktuellen MVP-Umfang und hält fest, woran die Kernabläufe erkennbar sind.

## Nutzer und Hauptabläufe

- **Gast:** kann ein Konto erstellen oder sich anmelden.
- **Angemeldeter Benutzer:** kann andere registrierte Benutzer auswählen, private
  Nachrichten senden und empfangen sowie sich abmelden.

### Registrierung und Anmeldung

1. Ein Gast wählt „Registrieren“ oder „Anmelden“.
2. Er gibt Benutzername und Passwort ein.
3. Bei erfolgreicher Registrierung wird ein eindeutiger Benutzer angelegt und
   eine Sitzung gestartet. Bei erfolgreicher Anmeldung wird eine Sitzung
   gestartet.
4. Bei ungültigen Eingaben oder falschen Zugangsdaten wird eine verständliche
   Fehlermeldung angezeigt.
5. „Abmelden“ beendet die Sitzung und zeigt wieder die Anmeldeansicht.

### Einzelchat

1. Nach der Anmeldung sieht der Benutzer eine Liste der übrigen Konten.
2. Durch Auswahl eines Kontos wird der zugehörige Gesprächsverlauf geladen.
3. Eine gesendete Nachricht wird dauerhaft gespeichert und in Echtzeit an
   verbundene Chat-Clients von Absender und Empfänger übertragen.
4. Ist der Empfänger gerade nicht im betreffenden Gespräch, wird die Nachricht
   beim späteren Öffnen des Chats aus dem Verlauf geladen.
5. Nachrichten enthalten Text und Sendezeit; leere Nachrichten und Nachrichten
   über 2.000 Zeichen werden abgewiesen.

## Funktionale Anforderungen

- **FR-01 Konten:** Benutzernamen sind nach Entfernen äußerer Leerzeichen
  2–30 Zeichen lang und ohne Beachtung der Groß-/Kleinschreibung eindeutig.
- **FR-02 Passwörter:** Passwörter sind mindestens 6 Zeichen lang und werden
  gehasht gespeichert, niemals im Klartext.
- **FR-03 Sitzungen:** Registrierung und Anmeldung erzeugen eine Sitzung.
  Abmeldung macht sie ungültig.
- **FR-04 Benutzerliste:** Angemeldete Benutzer sehen alle anderen registrierten
  Benutzer, jedoch nicht sich selbst.
- **FR-05 Private Nachrichten:** Nur angemeldete Benutzer können Nachrichten
  senden oder Gesprächsverläufe abrufen.
- **FR-06 Echtzeit:** Bei aktiver WebSocket-Verbindung erhält der Absender eine
  Bestätigung in Form der Nachricht und der Empfänger das Nachrichtenereignis.
- **FR-07 Verlauf:** Nachrichten bleiben nach Neustart des Servers erhalten
  und werden chronologisch angezeigt.
- **FR-08 Oberfläche:** Oberfläche und Meldungen sind auf Deutsch. Die
  Chatansicht passt sich an schmale Browserfenster an.

## Daten und Speicherung

- SQLite-Datenbankdatei: `.data/chat.sqlite`.
- `users`: Benutzer-ID, eindeutiger Benutzername und Passwort-Hash.
- `sessions`: Hash des Sitzungstokens und zugehörige Benutzer-ID.
- `messages`: Nachrichten-ID, Absender, Empfänger, Text und Sendezeit.
- Vorhandene Daten aus `.data/chat.json` werden bei der ersten Initialisierung
  einmalig in SQLite importiert.
- Die Datenbankdatei enthält Konten, Sitzungstoken-Hashes und Nachrichten und
  darf nicht in ein öffentliches Repository gelangen.

## Schnittstellen

### HTTP-API

| Methode und Pfad | Zweck | Zugriff |
| --- | --- | --- |
| `POST /api/auth/register` | Konto anlegen und Sitzung beginnen | Öffentlich |
| `POST /api/auth/login` | Anmelden | Öffentlich |
| `POST /api/auth/logout` | Sitzung beenden | Sitzung erforderlich |
| `GET /api/auth/me` | Aktuellen Benutzer ermitteln | Sitzung erforderlich |
| `GET /api/users` | Andere Benutzer auflisten | Sitzung erforderlich |
| `GET /api/messages?user=<id>` | Gesprächsverlauf laden | Sitzung erforderlich |
| `POST /api/messages` | Nachricht per HTTP senden | Sitzung erforderlich |

Die aktuelle Oberfläche sendet Nachrichten über WebSocket. Der HTTP-Endpunkt
`POST /api/messages` bleibt als API-Pfad vorhanden.

### WebSocket

- Pfad: `/ws`; beim Verbindungsaufbau wird ein gültiger Sitzungstoken benötigt.
- Client-Ereignis: `{ "type": "send_message", "recipientId": "...", "text": "..." }`
- Server-Ereignis: `{ "type": "message", "message": { ... } }`
- Fehler werden als Ereignis mit `type: "error"` und einer Meldung übertragen.
- Ungültige oder nicht authentifizierte Verbindungen werden abgewiesen.

## Nicht-funktionale Anforderungen

- Konten- und Nachrichtendaten bleiben in der lokalen SQLite-Datei erhalten.
- Passwörter werden mit bcrypt gehasht; Sitzungstoken werden in SQLite nur als
  SHA-256-Hash persistiert.
- Datenbankabfragen verwenden parametrisierte SQL-Anweisungen.
- Die Anwendung benötigt eine Node.js-Version mit eingebautem `node:sqlite`;
  Entwicklung und Build wurden mit Node.js 24 geprüft.

## Abnahmekriterien für den MVP

1. Ein neues Konto kann registriert werden und erscheint nach erneutem Start
   weiterhin in der Benutzerliste.
2. Ein doppelter Benutzername (auch mit abweichender Groß-/Kleinschreibung)
   wird abgewiesen.
3. Ein Benutzer kann sich abmelden und danach nicht mehr mit der alten Sitzung
   auf geschützte Funktionen zugreifen.
4. Zwei angemeldete Browser können einen Einzelchat führen; bei geöffneter
   Unterhaltung erscheint eine Nachricht beim Empfänger ohne Neuladen.
5. Eine Nachricht bleibt erhalten und ist nach erneutem Laden des Verlaufs
   vorhanden.
6. Nicht angemeldete Zugriffe auf Benutzerliste, Verlauf und WebSocket-Senden
   werden abgewiesen.
7. TypeScript-Prüfung und Produktions-Build laufen erfolgreich.

## Abgrenzung des aktuellen MVP

Nicht spezifiziert bzw. nicht Teil des aktuellen Umfangs sind Gruppen-Chats,
Anhänge, Lesebestätigungen, Tippindikatoren, Online-Präsenz, Passwort-
Wiederherstellung, E-Mail-Verifizierung, administrative Werkzeuge,
Mehrserver-Betrieb und Produktions-Deployment.
