# Spezifikation: Browser-Chat

## Zweck

Eine browserbasierte Chat-Anwendung, mit der registrierte Benutzer private
Einzelgespräche in Echtzeit führen können. Diese Spezifikation beschreibt den
aktuellen MVP-Umfang und hält fest, woran die Kernabläufe erkennbar sind.

## Nutzer und Hauptabläufe

- **Gast:** kann ein Konto erstellen oder sich anmelden.
- **Angemeldeter Benutzer:** kann andere registrierte Benutzer auswählen, private
  Nachrichten senden und empfangen, Systemmeldungen erhalten sowie sich abmelden.
- **Admin:** hat zusätzlich eine Oberfläche, um Systemmeldungen an verbundene
  Benutzer zu senden.

### Registrierung und Anmeldung

1. Ein Gast wählt „Registrieren“ oder „Anmelden“.
2. Er gibt Benutzername und Passwort ein.
3. Bei erfolgreicher Registrierung wird ein eindeutiger Benutzer angelegt und
   eine Sitzung gestartet. Bei erfolgreicher Anmeldung wird eine Sitzung
   gestartet.
4. Bei ungültigen Eingaben oder falschen Zugangsdaten wird eine verständliche
   Fehlermeldung angezeigt.
5. „Abmelden“ beendet die Sitzung und zeigt wieder die Anmeldeansicht.
6. Sobald ein neu registriertes Konto seine erste Chat-Verbindung herstellt,
   erscheint es ohne Neuladen in den Sidebars der bereits verbundenen Nutzer.
   Anmeldungen bestehender Konten lösen keine neue Benutzerankündigung aus.

### Einzelchat

1. Nach der Anmeldung sieht der Benutzer eine Liste der übrigen Konten.
2. Durch Auswahl eines Kontos wird der zugehörige Gesprächsverlauf geladen.
3. Eine gesendete Nachricht wird dauerhaft gespeichert und in Echtzeit an
   verbundene Chat-Clients von Absender und Empfänger übertragen.
4. Ist der Empfänger gerade nicht im betreffenden Gespräch, wird die Nachricht
   beim späteren Öffnen des Chats aus dem Verlauf geladen.
5. Nachrichten enthalten Text und Sendezeit; leere Nachrichten und Nachrichten
   über 2.000 Zeichen werden abgewiesen.

### Server-Broadcasts

1. Ein Admin öffnet „Broadcast“ und verfasst eine Nachricht.
2. Der Admin wählt, ob sie nur an aktuell verbundene Benutzer oder auch an
   Benutzer gesendet werden soll, die sich später anmelden.
3. Verbundene Benutzer sehen den Broadcast als Systemmeldung, unabhängig davon,
   welche Unterhaltung gerade geöffnet ist.
4. Dauerhafte Broadcasts bleiben für jeden Benutzer ungelesen, bis dieser
   „Gelesen“ auswählt. Sie werden bei der Anmeldung bzw. beim Laden der App
   erneut abgerufen.
5. Ein temporärer Broadcast wird nicht gespeichert und erreicht nur zum
   Sendezeitpunkt verbundene Benutzer.

### Benutzerverwaltung durch Admins

1. Ein Admin kann in der Admin-Oberfläche ein oder mehrere Benutzerkonten
   auswählen und das Löschen bestätigen.
2. Das eigene Konto und andere Admin-Konten sind geschützt und können über
   diese Funktion nicht gelöscht werden.
3. Beim Löschen werden Konto, Sitzungen, private Nachrichten und vom Benutzer
   verfasste dauerhafte Broadcasts samt Gelesen-Status dauerhaft entfernt.
4. Aktive Sitzungen des gelöschten Kontos werden getrennt; andere verbundene
   Benutzer erhalten eine aktualisierte Benutzerliste.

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
- **FR-09 Adminrolle:** Adminrechte werden in PostgreSQL pro Konto gespeichert.
  Der Server prüft die Berechtigung vor dem Versand. Das erste Admin-Konto wird
  über `INITIAL_ADMIN_USERNAME` initialisiert.
- **FR-10 Broadcast:** Ein Admin kann eine Text-Systemmeldung mit maximal
  2.000 Zeichen an alle aktuell verbundenen Benutzer senden.
- **FR-11 Zustellungsmodus:** Ein Broadcast kann temporär (nur online) oder
  dauerhaft (auch für spätere Anmeldungen) versendet werden.
- **FR-12 Gelesen-Status:** Dauerhafte Broadcasts werden pro Benutzer als
  ungelesen geführt und bleiben sichtbar, bis der Benutzer sie als gelesen
  markiert.
- **FR-13 Benutzerlöschung:** Admins können ausgewählte Konten löschen. Der
  Server schützt das eigene Konto sowie andere Admins und entfernt in einer
  Transaktion alle Sitzungen, privaten Nachrichten, eigenen Broadcasts und
  zugehörigen Lesestatus. Aktive Verbindungen werden getrennt.
- **FR-14 Live-Benutzerliste:** Die erste WebSocket-Verbindung eines neu
  registrierten Kontos kündigt den Benutzer bei allen bereits verbundenen
  Nutzern an. Die Sidebar wird ohne Neuladen aktualisiert; erneute Logins lösen
  keine zweite Ankündigung aus.

## Daten und Speicherung

- PostgreSQL-Verbindung: Umgebungsvariable `DATABASE_URL`.
- `users`: Benutzer-ID, eindeutiger Benutzername und Passwort-Hash.
- `sessions`: Hash des Sitzungstokens und zugehörige Benutzer-ID.
- `messages`: Nachrichten-ID, Absender, Empfänger, Text und Sendezeit.
- `users.is_admin`: gespeicherte Adminrolle.
- `broadcasts`: dauerhaft gespeicherte Broadcasts und Absender.
- `broadcast_reads`: Gelesen-Status je Broadcast und Benutzer.
- `pending_user_announcements`: einmalige, beim ersten WebSocket-Connect
  konsumierte Registrierungsankündigung.
- Vorhandene SQLite-Daten aus `.data/chat.sqlite` können mit
  `npm run migrate:postgres` einmalig in PostgreSQL übernommen werden.
- Zugangsdaten stehen ausschließlich in Umgebungsvariablen und dürfen nicht in
  ein öffentliches Repository gelangen.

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
| `GET /api/broadcasts` | Ungelesene dauerhafte Broadcasts abrufen | Sitzung erforderlich |
| `POST /api/broadcasts/read` | Dauerhaften Broadcast als gelesen markieren | Sitzung erforderlich |

Die aktuelle Oberfläche sendet Nachrichten über WebSocket. Der HTTP-Endpunkt
`POST /api/messages` bleibt als API-Pfad vorhanden.

### WebSocket

- Pfad: `/ws`; beim Verbindungsaufbau wird ein gültiger Sitzungstoken benötigt.
- Client-Ereignis: `{ "type": "send_message", "recipientId": "...", "text": "..." }`
- Admin-Client-Ereignis: `{ "type": "send_broadcast", "text": "...", "persistent": true }`
- Server-Ereignis: `{ "type": "message", "message": { ... } }`
- Broadcast-Ereignis: `{ "type": "broadcast", "broadcast": { ... } }`
- Versandbestätigung: `{ "type": "broadcast_sent", "recipientCount": 3 }`
- Fehler werden als Ereignis mit `type: "error"` und einer Meldung übertragen.
- Unberechtigte Broadcast-Versuche werden mit `type: "broadcast_error"` abgewiesen.
- Ungültige oder nicht authentifizierte Verbindungen werden abgewiesen.

## Nicht-funktionale Anforderungen

- Konten- und Nachrichtendaten bleiben in PostgreSQL erhalten.
- Passwörter werden mit bcrypt gehasht; Sitzungstoken werden in PostgreSQL nur als
  SHA-256-Hash persistiert.
- Datenbankabfragen verwenden parametrisierte SQL-Anweisungen.
- Broadcast-Berechtigungen werden serverseitig kontrolliert; die Admin-Oberfläche
  allein gilt nicht als Zugriffsschutz.
- `INITIAL_ADMIN_USERNAME` vergibt beim Start bzw. bei Registrierung des
  passenden Benutzers Adminrechte. Das Recht bleibt in PostgreSQL gespeichert,
  auch wenn die Variable danach entfernt wird.
- Die Anwendung und die SQLite-Migration benötigen Node.js 24; Entwicklung und
  Build wurden mit Node.js 24 geprüft.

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
8. Ein Admin kann einen temporären Broadcast senden; verbundene Benutzer sehen
   ihn als Systemmeldung, neue bzw. später angemeldete Benutzer erhalten ihn
   nicht nachträglich.
9. Ein dauerhafter Broadcast wird auch nach einem Serverneustart als ungelesen
   angezeigt und verschwindet für einen Benutzer erst nach „Gelesen“.
10. Ein Nicht-Admin kann auch über eine manipulierte WebSocket-Anfrage keinen
    Broadcast auslösen.
11. Ein Admin kann mehrere normale Benutzer auswählen und nach Bestätigung
    löschen; deren Sitzungen werden ungültig und Nachrichten sowie eigene
    Broadcasts sind entfernt.
12. Weder der anfragende Admin noch ein anderes Admin-Konto kann über den
    Löschablauf entfernt werden; ein Nicht-Admin kann keine Benutzer löschen.
13. Bei einer neuen Registrierung wird der Benutzer nach seiner ersten
    WebSocket-Verbindung sofort in den Sidebars bereits verbundener Nutzer
    ergänzt; ein späterer Login erzeugt keinen doppelten Eintrag.

## Abgrenzung des aktuellen MVP

Nicht spezifiziert bzw. nicht Teil des aktuellen Umfangs sind Gruppen-Chats,
Anhänge, Lesebestätigungen für private Nachrichten, Tippindikatoren,
Online-Präsenz, Passwort-Wiederherstellung, E-Mail-Verifizierung, eine
Oberfläche zur Verwaltung weiterer Adminrollen, Mehrserver-Betrieb und
Produktions-Deployment.
