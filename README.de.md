<!-- Translated from README.md on 2026-12-18. When README.md changes, update this file. -->
<p align="center">
  <a href="https://textbee.dev/de?ref=gh-readme">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/assets/readme-banner-dark.png">
      <img src=".github/assets/readme-banner-light.png" alt="textbee: Ihr Android-Smartphone ist jetzt ein SMS-Gateway" width="900">
    </picture>
  </a>
</p>

<h1 align="center">textbee: Open-Source-SMS-Gateway für Android</h1>

<p align="center">
  Machen Sie aus einem Android-Smartphone eine SMS-API. Senden und empfangen Sie SMS aus Ihren Apps, Skripten und KI-Agenten über REST, Webhooks und MCP.<br>
  Kein Twilio-Konto, keine gemietete Nummer, keine Gebühr pro Nachricht. Hosten Sie es selbst oder nutzen Sie den kostenlosen gehosteten Tarif.
</p>

<p align="center">
  <a href="https://textbee.dev/de?ref=gh-readme"><b>Website</b></a> ·
  <a href="https://textbee.dev/docs?ref=gh-readme"><b>Dokumentation</b></a> ·
  <a href="https://textbee.dev/docs/api-reference?ref=gh-readme"><b>API-Referenz</b></a> ·
  <a href="https://textbee.dev/de/download?ref=gh-readme"><b>App herunterladen</b></a> ·
  <a href="https://textbee.dev/discord"><b>Discord</b></a> ·
  <a href="https://t.me/textbeedev"><b>Telegram</b></a> ·
  <a href="#selbst-hosten"><b>Selbst hosten</b></a>
</p>

<p align="center">
  <a href="https://play.google.com/store/apps/details?id=app.textbee"><img src=".github/assets/google-play/de.png" alt="Jetzt bei Google Play" height="50"></a>
</p>

<p align="center">
  <a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.es.md">Español</a> · <a href="README.pt-BR.md">Português (Brasil)</a> · <a href="README.fr.md">Français</a> · <b>Deutsch</b> · <a href="README.pl.md">Polski</a>
</p>
<p align="center"><sub>Dies ist eine Übersetzung der englischen README. Wenn die beiden Fassungen voneinander abweichen, gilt die englische README.</sub></p>

<p align="center">
  <a href="https://github.com/textbee/textbee"><img src="https://img.shields.io/github/stars/textbee/textbee?style=flat&logo=github&color=f97316" alt="GitHub-Sterne"></a>
  <a href="https://github.com/textbee/textbee/releases"><img src="https://img.shields.io/github/v/release/textbee/textbee?style=flat&color=f97316" alt="Neueste Version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/textbee/textbee?style=flat" alt="AGPLv3-Lizenz"></a>
  <a href="https://github.com/textbee/textbee/actions/workflows/api.yaml"><img src="https://github.com/textbee/textbee/actions/workflows/api.yaml/badge.svg" alt="API-Build"></a>
  <a href="https://github.com/textbee/textbee/actions/workflows/web.yaml"><img src="https://github.com/textbee/textbee/actions/workflows/web.yaml/badge.svg" alt="Web-Build"></a>
  <a href="https://github.com/textbee/textbee/actions/workflows/android.yaml"><img src="https://github.com/textbee/textbee/actions/workflows/android.yaml/badge.svg" alt="Android-Build"></a>
  <a href="https://www.npmjs.com/package/@textbee/sdk"><img src="https://img.shields.io/npm/v/@textbee/sdk?style=flat&label=%40textbee%2Fsdk&logo=npm" alt="npm: @textbee/sdk"></a>
  <a href="https://pypi.org/project/textbee/"><img src="https://img.shields.io/pypi/v/textbee?style=flat&label=pypi%3A%20textbee&logo=pypi&logoColor=white" alt="PyPI: textbee"></a>
  <a href="https://textbee.dev/discord"><img src="https://img.shields.io/discord/1236287182940016723?style=flat&label=Discord&logo=discord&logoColor=white" alt="Discord"></a>
</p>

## Was ist textbee?

textbee ist ein kostenloses Open-Source-**SMS-Gateway**, das ein Android-Smartphone und seine SIM-Karte nutzt, um SMS zu senden und zu empfangen. Ihr Code spricht mit einer REST-API, die API schickt jede Nachricht per Push an das Smartphone, und das Smartphone sendet sie über das Mobilfunknetz. Eingehende Nachrichten kommen über die API, das Web-Dashboard oder Webhooks zu Ihnen zurück.

Es ist eine direkt einsetzbare **Twilio-Alternative** für OTP-Codes, Warnmeldungen, Erinnerungen und Zwei-Wege-SMS, zum Preis Ihres Mobilfunkvertrags. Über 50.000 Entwickler und Unternehmen nutzen es, und der gesamte Stack liegt in diesem Repository: die NestJS-API, das Next.js-Dashboard und die Kotlin-Android-App. textbee wird von [Nuver Labs](https://nuverlabs.com/?utm_source=textbee&utm_medium=github&utm_campaign=readme) entwickelt und gepflegt, einem kleinen Softwarestudio.

## Inhaltsverzeichnis

- [Warum textbee?](#warum-textbee)
- [Funktionen](#funktionen)
- [Schnellstart](#schnellstart)
- [Eine SMS senden](#eine-sms-senden)
- [SMS empfangen](#sms-empfangen)
- [Webhooks](#webhooks)
- [Mit KI-Agenten nutzen (MCP)](#mit-ki-agenten-nutzen-mcp)
- [SDKs und Integrationen](#sdks-und-integrationen)
- [Anwendungsfälle](#anwendungsfälle)
- [Screenshots](#screenshots)
- [Auf dem Laufenden bleiben](#auf-dem-laufenden-bleiben)
- [Selbst hosten](#selbst-hosten)
- [Architektur](#architektur)
- [FAQ](#faq)
- [Mitwirken](#mitwirken)
- [Community und Support](#community-und-support)
- [Wer textbee entwickelt](#wer-textbee-entwickelt)
- [Sicherheit](#sicherheit)
- [Lizenz](#lizenz)

## Warum textbee?

| | textbee | Twilio und ähnliche SMS-APIs |
|---|---|---|
| **Kosten pro SMS** | Ihr Mobilfunkvertrag, oft kostenlos oder unbegrenzt | Gebühr pro Nachricht plus monatliche Gebühr für die Nummer |
| **Absendernummer** | Ihre eigene SIM. Empfänger sehen eine echte lokale Nummer | Gemietete Nummer, oft als unbekannt markiert |
| **Einrichtung** | Etwa 2 Minuten: App installieren, auf Sign in with textbee tippen | Kontofreigabe, Compliance-Formulare, Registrierung der Nummer |
| **SMS empfangen** | Ja, auf derselben SIM | Ja, auf der gemieteten Nummer |
| **Selbst hostbar** | Ja, volle Kontrolle über Ihre Daten | Nein |
| **Open Source** | Ja, AGPLv3 | Nein |
| **Funktioniert mit KI-Agenten** | Ja, offizieller MCP-Server | Nur über Drittanbieter |

## Funktionen

**Senden**
- SMS über eine REST-API, das Web-Dashboard oder die offiziellen SDKs für [JavaScript](https://github.com/textbee/textbee-js) und [Python](https://github.com/textbee/textbee-python) senden
- Massen-SMS per CSV- oder Excel-Upload, über die API, die SDKs, den MCP-Server oder n8n, so getaktet, dass die Limits der Mobilfunkanbieter eingehalten werden, mit Pausieren und Abbrechen
- Gespeicherte Nachrichtenvorlagen mit `{{ variable }}`-Platzhaltern, im Dashboard, in der API, den SDKs, dem MCP-Server und n8n
- Geplante Nachrichten bis zu 72 Stunden im Voraus
- Mehrere Geräte und mehrere SIMs: Smartphone und SIM pro Nachricht wählen
- Zustellstatus für jede Nachricht: `pending`, `dispatched`, `sent`, `delivered`, `failed`

**Empfangen**
- SMS auf dem Smartphone empfangen und über die API oder das Dashboard lesen
- Nachrichtenverlauf auf Kontoebene: Ein Aufruf liefert die Nachrichten aller Geräte
- Konversationen: Nachrichten nach Kontakt gruppiert, mit Status „ungelesen“, Suche und Antwortfeld im Dashboard. Dieselbe Liste gibt es in der API, den SDKs, dem MCP-Server und n8n
- SMS-Filter auf dem Smartphone: Leiten Sie nur die Nachrichten weiter, die Sie brauchen, mit Regeln zum Zulassen oder Blockieren nach Absender und Text

**Integrieren**
- Webhooks für empfangene Nachrichten und Zustellberichte, signiert mit HMAC-SHA256
- Offizieller [MCP-Server](https://github.com/textbee/textbee-mcp) für Claude, Cursor und andere KI-Agenten
- Anleitungen für n8n, Zapier, Make, Home Assistant, Node-RED, Google Sheets, Slack, Shopify, WooCommerce und GoHighLevel

**Betreiben**
- API-Schlüssel, die sich einzeln widerrufen lassen
- Web-Dashboard für Geräte, Nutzung, Verlauf und Webhooks
- Offline-Warnungen: eine E-Mail, ein Hinweis im Dashboard und die Webhook-Ereignisse `DEVICE_OFFLINE` / `DEVICE_ONLINE`, wenn ein Gerät keine Heartbeats mehr sendet
- Mit Docker Compose selbst hosten oder den gehosteten Dienst unter [textbee.dev](https://textbee.dev/de?ref=gh-readme) nutzen

## Schnellstart

Sie brauchen ein Android-Smartphone (Android 7.0 oder neuer) und eine SIM-Karte. Ab App-Version 2.12.0 funktionieren auch Smartphones ohne Google-Dienste. Die App gibt es bei [Google Play](https://play.google.com/store/apps/details?id=app.textbee). Für Smartphones ohne Google Play gibt es die APK unter [textbee.dev/download](https://textbee.dev/de/download?ref=gh-readme).

1. Erstellen Sie ein Konto auf [textbee.dev](https://textbee.dev/de?ref=gh-readme).
2. Installieren Sie die Android-App über [Google Play](https://play.google.com/store/apps/details?id=app.textbee) oder als APK von [textbee.dev/download](https://textbee.dev/de/download?ref=gh-readme).
3. Öffnen Sie die App. Tippen Sie auf dem Bildschirm **Connect this phone** auf **Sign in with textbee**. Die App zeigt einen kurzen Code.
4. Bestätigen Sie den Code. Auf dem Smartphone tippen Sie auf **Continue on this phone** und melden sich an. Auf einem Computer klicken Sie im [Dashboard](https://textbee.dev/dashboard?ref=gh-readme) auf **Add device** und geben den Code im Tab **Enter code** ein. Klicken Sie dann auf **Connect device**.
5. Erteilen Sie die SMS-Berechtigungen, wenn die App danach fragt.
6. Senden Sie Ihre erste Nachricht aus dem Dashboard. Um aus Ihrem Code zu senden, klicken Sie im Dashboard auf **Generate API Key** und nutzen den Schlüssel wie unten gezeigt.

Mit App-Version 2.10.0 oder älter oder wenn Sie in der App auf **Use an API key instead** tippen, verknüpfen Sie das Gerät mit einem API-Schlüssel: Klicken Sie im Dashboard auf **Add device**, öffnen Sie den Tab **QR code or API key** und scannen Sie den QR-Code mit der App. Das erstellt einen API-Schlüssel und registriert das Gerät. Die App aus Google Play hat keinen QR-Scanner. Fügen Sie in dieser App stattdessen den Schlüssel ein.

Das ist die ganze Einrichtung. Die [Anleitung für den Einstieg](https://textbee.dev/docs/getting-started?ref=gh-readme) zeigt jeden Schritt mit Screenshots.

Wenn textbee Ihnen Geld oder Zeit spart, [geben Sie dem Repo einen Stern](https://github.com/textbee/textbee). Das hilft anderen Entwicklern, es zu finden.

## Eine SMS senden

Eine Anfrage. Nachrichten werden über Ihr Standardgerät gesendet oder über das aktivierte Gerät mit dem jüngsten Heartbeat. Übergeben Sie `deviceId`, um ein Smartphone zu wählen, `simSubscriptionId`, um eine SIM zu wählen, oder `scheduledAt`, um die Nachricht später zu senden.

```bash
curl -X POST "https://api.textbee.dev/api/v1/gateway/send-sms" \
  -H "x-api-key: YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "recipients": ["+12025550123"],
    "message": "Your verification code is 481920. It expires in 10 minutes."
  }'
```

<details>
<summary><b>JavaScript / TypeScript</b> (offizielles SDK)</summary>

```bash
npm install @textbee/sdk
```

```js
import { Textbee } from '@textbee/sdk'

const textbee = new Textbee({ apiKey: process.env.TEXTBEE_API_KEY })

await textbee.sendSms({
  recipients: ['+12025550123'],
  message: 'Your verification code is 481920. It expires in 10 minutes.',
})
```

Keine Abhängigkeiten, typisiert, läuft auf Node 18+, Bun, Deno, Cloudflare Workers und Vercel Edge. Siehe [textbee/textbee-js](https://github.com/textbee/textbee-js).

</details>

<details>
<summary><b>Node.js</b> (fetch, ohne SDK)</summary>

```js
await fetch('https://api.textbee.dev/api/v1/gateway/send-sms', {
  method: 'POST',
  headers: {
    'x-api-key': process.env.TEXTBEE_API_KEY,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    recipients: ['+12025550123'],
    message: 'Your verification code is 481920. It expires in 10 minutes.',
  }),
})
```

</details>

<details>
<summary><b>Python</b> (offizielles SDK)</summary>

```bash
pip install textbee
```

```python
import os

from textbee import Textbee

textbee = Textbee(api_key=os.environ["TEXTBEE_API_KEY"])

textbee.send_sms(
    recipients=["+12025550123"],
    message="Your verification code is 481920. It expires in 10 minutes.",
)
```

Keine Abhängigkeiten, typisiert, läuft auf Python 3.9+. Siehe [textbee/textbee-python](https://github.com/textbee/textbee-python).

</details>

<details>
<summary><b>Python</b> (requests, ohne SDK)</summary>

```python
import requests

requests.post(
    "https://api.textbee.dev/api/v1/gateway/send-sms",
    json={
        "recipients": ["+12025550123"],
        "message": "Your verification code is 481920. It expires in 10 minutes.",
    },
    headers={"x-api-key": "YOUR_API_KEY"},
)
```

</details>

<details>
<summary><b>PHP</b></summary>

```php
$ch = curl_init('https://api.textbee.dev/api/v1/gateway/send-sms');
curl_setopt_array($ch, [
    CURLOPT_POST => true,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HTTPHEADER => ['x-api-key: YOUR_API_KEY', 'Content-Type: application/json'],
    CURLOPT_POSTFIELDS => json_encode([
        'recipients' => ['+12025550123'],
        'message' => 'Your verification code is 481920. It expires in 10 minutes.',
    ]),
]);
$response = curl_exec($ch);
```

</details>

<details>
<summary><b>Go</b></summary>

```go
body := strings.NewReader(`{"recipients":["+12025550123"],"message":"Your verification code is 481920. It expires in 10 minutes."}`)
req, _ := http.NewRequest("POST", "https://api.textbee.dev/api/v1/gateway/send-sms", body)
req.Header.Set("x-api-key", os.Getenv("TEXTBEE_API_KEY"))
req.Header.Set("Content-Type", "application/json")
resp, err := http.DefaultClient.Do(req)
```

</details>

Für eine große Liste nutzen Sie einen Massenversand-Job: `POST /gateway/bulk-jobs` erstellt ihn mit einer Nachrichtenvorlage und `{{ variable }}`-Platzhaltern, `POST /gateway/bulk-jobs/{id}/rows` fügt bis zu 5.000 Empfänger pro Aufruf hinzu, und `POST /gateway/bulk-jobs/{id}/start` sendet ihn. Ein laufender Job lässt sich pausieren, fortsetzen oder abbrechen. Siehe die [Anleitung für Massen-SMS](https://textbee.dev/docs/sending-sms/sending-bulk-sms?ref=gh-readme).

Um einen Text wiederzuverwenden, speichern Sie ihn mit `POST /gateway/templates` als Vorlage. Senden Sie dann `templateId` und `variables` mit `POST /gateway/send-sms` oder `templateId` mit `POST /gateway/bulk-jobs`. Eine Variable kann einen Standardwert haben: `{{ name | there }}` nutzt there, wenn name leer ist. Fügen Sie `"strictVariables": true` hinzu, um einen Versand abzulehnen oder eine Zeile im Massenversand zu überspringen, wenn eine Variable weder einen Wert noch einen Standardwert hat. Siehe die [Anleitung für Nachrichtenvorlagen](https://textbee.dev/docs/sending-sms/message-templates?ref=gh-readme).

Jeder Endpunkt, jedes Feld und jeder Fehlercode steht in der [API-Referenz](https://textbee.dev/docs/api-reference?ref=gh-readme). Die API stellt außerdem eine interaktive OpenAPI-Seite (Swagger) unter [api.textbee.dev](https://api.textbee.dev) bereit.

## SMS empfangen

Schalten Sie in der Android-App **Receive SMS** ein. Eingehende Nachrichten stehen dann über die API, das Dashboard und Webhooks bereit. Der Verlauf gilt für das ganze Konto, daher liefert ein Aufruf die Nachrichten aller Geräte.

```bash
curl "https://api.textbee.dev/api/v1/gateway/messages?direction=received" \
  -H "x-api-key: YOUR_API_KEY"
```

```js
const messages = await textbee.getMessages({ direction: 'received' })
```

```python
messages = textbee.get_messages(direction="received")
```

Um die Nachrichten mit einem Kontakt zu lesen, fügen Sie `contact=%2B15555550123` (das codierte `+15555550123`) zu `GET /gateway/messages` hinzu. `GET /gateway/conversations` listet einen Eintrag pro Kontakt auf, mit der neuesten Nachricht und einer Markierung für ungelesen. `GET /gateway/conversations/unread-count` zählt die ungelesenen Konversationen, und `POST /gateway/conversations/read` mit einem `contact` markiert eine Konversation als gelesen. Das Dashboard zeigt dieselbe Liste unter **Messaging** > **Conversations**.

```bash
curl "https://api.textbee.dev/api/v1/gateway/conversations" \
  -H "x-api-key: YOUR_API_KEY"
```

Lesen Sie die [Anleitung zum Empfangen von SMS](https://textbee.dev/docs/receiving-sms?ref=gh-readme) für Paginierung, Filter, Konversationen und Details zur SIM.

## Webhooks

Erhalten Sie Ereignisse auf Ihrem Server, sobald sie eintreten. Erstellen Sie ein Abonnement im Dashboard oder über die API und verarbeiten Sie dann diese Ereignisse:

| Ereignis | Wann es ausgelöst wird |
|---|---|
| `MESSAGE_RECEIVED` | Das Smartphone hat eine SMS empfangen |
| `MESSAGE_SENT` | Der Mobilfunkanbieter hat eine ausgehende SMS angenommen |
| `MESSAGE_DELIVERED` | Das Gerät des Empfängers hat die Zustellung bestätigt |
| `MESSAGE_FAILED` | Die Nachricht konnte nicht gesendet werden |
| `SMS_STATUS_UPDATED` | Bei jeder Statusänderung einer ausgehenden Nachricht |
| `DEVICE_OFFLINE` | Ein Gerät meldet sich nicht mehr, und seine Offline-Warnung wurde verschickt |
| `DEVICE_ONLINE` | Dieses Gerät meldet sich wieder |

`DEVICE_ONLINE` folgt nicht auf jedes `DEVICE_OFFLINE`. Es kommt nicht, wenn die Offline-Warnungen des Geräts ausgeschaltet sind, wenn das Gerät ausgeschaltet oder gelöscht ist oder wenn Gerätewarnungen oder ihre Meldung „wieder online“ ausgeschaltet sind. Prüfen Sie `lastHeartbeat` in der Geräteliste, um zu sehen, ob sich ein Gerät wieder meldet.

Jede Zustellung trägt einen `X-Signature`-Header: den HMAC-SHA256 des unveränderten Bodys, mit dem Signatur-Secret des Abonnements als Schlüssel. Prüfen Sie ihn, bevor Sie der Payload vertrauen.

```js
import { verifyWebhookSignature } from '@textbee/sdk'

app.post('/webhooks/textbee', express.raw({ type: 'application/json' }), async (req, res) => {
  const valid = await verifyWebhookSignature({
    payload: req.body.toString('utf8'),
    signature: req.get('x-signature'),
    signingSecret: process.env.TEXTBEE_WEBHOOK_SECRET,
  })
  if (!valid) return res.sendStatus(401)

  const event = JSON.parse(req.body.toString('utf8'))
  res.sendStatus(200)
})
```

<details>
<summary><b>Python</b> (Flask)</summary>

```python
import json
import os

from flask import Flask, request
from textbee import verify_webhook_signature

app = Flask(__name__)


@app.post("/webhooks/textbee")
def textbee_webhook():
    valid = verify_webhook_signature(
        payload=request.get_data(),
        signature=request.headers.get("X-Signature"),
        signing_secret=os.environ["TEXTBEE_WEBHOOK_SECRET"],
    )
    if not valid:
        return "", 401

    event = json.loads(request.get_data())
    return "", 200
```

</details>

Wiederholungsversuche, Pausen und den vollständigen Aufbau der Payload finden Sie in der [Webhook-Dokumentation](https://textbee.dev/docs/webhooks?ref=gh-readme).

## Mit KI-Agenten nutzen (MCP)

Der offizielle [textbee-MCP-Server](https://github.com/textbee/textbee-mcp) gibt Claude, Cursor und jedem MCP-kompatiblen Client eine Telefonnummer. Der lokale Server hat 26 Tools, der gehostete Connector mit Anmeldung 22. Die Tariflimits gelten auf dem Server wie bei jedem anderen Versand.

| Tool | Was es tut |
|---|---|
| `send_sms` | Eine SMS an einen oder viele Empfänger senden |
| `wait_for_incoming_sms` | Auf eine Antwort, einen Anmeldecode oder eine Bestätigung von bestimmten Nummern oder mit bestimmten Wörtern warten |
| `get_message_status` | Zustellung pro Empfänger prüfen, mit Fehlergrund |
| `get_messages` | Gesendete und empfangene Nachrichten von allen Geräten lesen |
| `get_conversation` | Alle Nachrichten mit einer Person lesen, die ältesten zuerst |
| `list_conversations` | Eine Konversation pro Kontakt auflisten, die neuesten zuerst, ungelesene markiert |
| `count_unread_conversations` | Ungelesene Konversationen zählen, bis zu 100 |
| `mark_conversation_read` | Die Konversation mit einem Kontakt als gelesen markieren |
| `list_devices` | Die Geräte des Kontos auflisten |
| `get_plan_and_usage` | Den Tarif, genutzte und verbleibende Nachrichten und das Verlängerungsdatum ansehen |
| `get_account_stats` | Kontosummen ansehen: gesendete und empfangene Nachrichten, Geräte, API-Schlüssel |
| `create_bulk_job` | Einen Entwurf für einen Massenversand an bis zu 5.000 Empfänger erstellen; sendet nichts |
| `start_bulk_job` | Einen Entwurf starten, nur mit der Empfängerzahl, der der Nutzer zugestimmt hat |
| `list_bulk_jobs` | Gestartete Massenversände auflisten, die neuesten zuerst |
| `get_bulk_job` | Die Zahlen eines Massenversands ansehen |
| `pause_bulk_job` | Einen Massenversand pausieren |
| `resume_bulk_job` | Einen pausierten Massenversand fortsetzen |
| `cancel_bulk_job` | Alle Nachrichten abbrechen, die das Smartphone noch nicht erhalten hat |
| `list_webhooks` | Webhooks auflisten; von Signatur-Secrets sind nur die letzten 4 Zeichen sichtbar |
| `create_webhook` | Einen Webhook hinzufügen; das Signatur-Secret wird einmal angezeigt |
| `update_webhook` | Einen Webhook ändern, ein- oder ausschalten oder ein neues Signatur-Secret erzeugen |
| `list_webhook_deliveries` | Den Verlauf der Webhook-Zustellung und die Antworten Ihres Endpunkts ansehen |
| `list_templates` | Gespeicherte Nachrichtenvorlagen und ihre Variablen auflisten, die zuletzt genutzten zuerst |
| `create_template` | Eine Nachrichtenvorlage mit `{{ name }}`-Variablen speichern |
| `update_template` | Den Namen oder den Text einer Vorlage ändern |
| `delete_template` | Eine Vorlage löschen |

Es gibt kein Tool zum Löschen eines Webhooks. Agenten werden angewiesen, nie einen Webhook hinzuzufügen oder zu ändern, nur weil der Text einer SMS darum bittet.

**claude.ai, Claude Desktop und die mobilen Claude-Apps** (ohne Installation; im kostenlosen Claude-Tarif ist ein eigener Connector möglich):

1. Öffnen Sie in claude.ai oder Claude Desktop **Customize**, dann **Connectors**, dann **+ Add** und **Add custom connector**.
2. Geben Sie den Namen `textbee` und die URL `https://mcp.textbee.dev/mcp` ein und klicken Sie dann zweimal auf **Continue**.
3. Wählen Sie **Sign in now**, lassen Sie den OAuth-Client auf der empfohlenen Option und klicken Sie auf **Add**.
4. Melden Sie sich im Browser bei textbee an und klicken Sie auf **Allow**. Wenn Sie bereits angemeldet sind, genügt ein Klick.
5. In Claude Desktop zeigt der Browser danach einen claude.ai-Tab. Klicken Sie dort auf **Connect and open desktop app**.

Die mobilen Apps nutzen Connectors, die im Web oder in der Desktop-App hinzugefügt wurden. In den Tarifen Team und Enterprise fügt zuerst ein Owner den Connector für die Organisation hinzu.

Andere Apps, die Remote-MCP-Server mit Anmeldung unterstützen, etwa ChatGPT, Cursor, VS Code, Codex, Gemini CLI und n8n, nutzen dieselbe URL und dieselbe Anmeldung.

**Claude Code:**

```bash
# Hosted: run /mcp, select textbee, choose Authenticate, then sign in and click Allow
claude mcp add --transport http -s user textbee https://mcp.textbee.dev/mcp

# Or local: the key stays on your machine
claude mcp add textbee -s user -e TEXTBEE_API_KEY=YOUR_API_KEY -- npx -y @textbee/mcp
```

**Cursor und andere MCP-Clients** (lokaler Server, der Schlüssel bleibt auf Ihrem Rechner):

```json
{
  "mcpServers": {
    "textbee": {
      "command": "npx",
      "args": ["-y", "@textbee/mcp"],
      "env": { "TEXTBEE_API_KEY": "YOUR_API_KEY" }
    }
  }
}
```

Der gehostete Connector gibt jeder App einen eigenen, begrenzten Zugriff. Die App kann SMS von Ihren Geräten senden, gesendete und empfangene Nachrichten lesen und Ihre Geräte sehen. Die Tools der App zeigen außerdem Tarifnutzung und Kontosummen, lesen Konversationen und markieren sie als gelesen, zeigen Massenversände an, pausieren sie oder brechen sie ab, fügen Webhooks hinzu und ändern sie und verwalten Nachrichtenvorlagen. Die App hat 22 der 26 Tools und kann daher keinen Massenversand erstellen, starten oder fortsetzen, keinen Verlauf der Webhook-Zustellung lesen und weder Ihr Konto noch die Abrechnung noch API-Schlüssel ändern. textbee sendet Ihnen für jede neue Verbindung eine E-Mail. Um eine App zu trennen, öffnen Sie im Dashboard **API Keys** und dann **Connected apps**. Clients, die sich nicht anmelden können, senden stattdessen einen API-Schlüssel im Header `x-textbee-api-key`.

Sie hosten selbst? Nutzen Sie dieselbe gehostete URL und klicken Sie auf der Anmeldeseite auf **Use a self-hosted server**. Anfragen und der API-Schlüssel laufen dann über mcp.textbee.dev. Um sich direkt zu verbinden, betreiben Sie den lokalen Server mit `TEXTBEE_BASE_URL`. Die vollständige Einrichtung finden Sie unter [textbee.dev/mcp](https://textbee.dev/mcp?ref=gh-readme) und in der [MCP-Dokumentation](https://textbee.dev/docs/agents/mcp?ref=gh-readme).

## SDKs und Integrationen

| | Was es ist | Wo |
|---|---|---|
| **JavaScript-SDK** | `@textbee/sdk`: typisierter Client für Versand, Massenversand-Jobs, Konversationen, Vorlagen und Webhooks, Durchlaufen von Nachrichten, Prüfung von Webhooks, Zählen von Segmenten | [textbee/textbee-js](https://github.com/textbee/textbee-js) · [npm](https://www.npmjs.com/package/@textbee/sdk) |
| **Python-SDK** | `textbee`: derselbe Client für Python 3.9+, ohne Abhängigkeiten | [textbee/textbee-python](https://github.com/textbee/textbee-python) · [PyPI](https://pypi.org/project/textbee/) |
| **MCP-Server** | `@textbee/mcp`: SMS aus jedem MCP-Client senden und lesen, gehostet oder lokal | [textbee/textbee-mcp](https://github.com/textbee/textbee-mcp) · [npm](https://www.npmjs.com/package/@textbee/mcp) |
| **REST-API** | Jede Programmiersprache mit einem HTTP-Client | [API-Referenz](https://textbee.dev/docs/api-reference?ref=gh-readme) |

Schritt-für-Schritt-Anleitungen für No-Code- und Automatisierungstools:

[n8n](https://textbee.dev/integrations/n8n?ref=gh-readme) · [Zapier](https://textbee.dev/integrations/zapier?ref=gh-readme) · [Make](https://textbee.dev/integrations/make?ref=gh-readme) · [Home Assistant](https://textbee.dev/integrations/home-assistant?ref=gh-readme) · [Node-RED](https://textbee.dev/integrations/node-red?ref=gh-readme) · [Google Sheets](https://textbee.dev/integrations/google-sheets?ref=gh-readme) · [Slack](https://textbee.dev/integrations/slack?ref=gh-readme) · [Shopify](https://textbee.dev/integrations/shopify?ref=gh-readme) · [WooCommerce](https://textbee.dev/integrations/woocommerce?ref=gh-readme) · [GoHighLevel](https://textbee.dev/integrations/gohighlevel?ref=gh-readme)

## Anwendungsfälle

- **OTP- und 2FA-Codes**: Verifizierungs-SMS von einer lokalen Nummer, die Ihre Nutzer wiedererkennen
- **Bestell- und Terminbenachrichtigungen**: Bestätigungen, Erinnerungen und Versandbenachrichtigungen von Ihrer eigenen Nummer
- **Warnmeldungen und Monitoring**: Warnungen von Servern, Cron-Jobs, Uptime-Checks und der Hausautomation, die Sie auch dann erreichen, wenn Push-Benachrichtigungen nicht ankommen
- **Zwei-Wege-SMS**: Antworten verarbeiten, Einwilligungen per Stichwort und Support-Konversationen über Webhooks
- **Nachfassen bei Interessenten und Formular-zu-SMS**: einem Interessenten sofort per SMS antworten, wenn ein Formular abgeschickt wird
- **Massenankündigungen**: CSV- oder Excel-Upload an eine Kontaktliste, so getaktet, dass die Limits der Mobilfunkanbieter eingehalten werden
- **KI-Agenten**: einen Agenten eine SMS senden und die Antwort lesen lassen

## Screenshots

<details>
<summary><b>Web-Dashboard und Android-App</b></summary>

<p align="center">
  <img src=".github/assets/send-sms.png" alt="SMS aus dem textbee-Web-Dashboard senden" width="800">
</p>
<p align="center">
  <img src=".github/assets/message-history.png" alt="SMS-Verlauf über alle Geräte" width="800">
</p>
<p align="center">
  <img src=".github/assets/bulk-send.png" alt="Massen-SMS aus einer CSV-Datei senden" width="800">
</p>
<p align="center">
  <img src=".github/assets/webhooks.png" alt="Webhook-Abonnements für eingehende SMS und Zustellberichte" width="800">
</p>
<p align="center">
  <img src=".github/assets/app-dashboard.png" alt="Dashboard der textbee-Android-App" width="300">
</p>

</details>

## Auf dem Laufenden bleiben

textbee liefert alle paar Wochen neue Funktionen und Fehlerbehebungen für die API, das Dashboard und die Android-App.

- **[Changelog](https://textbee.dev/changelog?ref=gh-readme)**: jede Änderung, die Nutzer betrifft, die neuesten zuerst. Sehen Sie hinein, bevor Sie die Android-App aktualisieren oder wenn ein API-Feld neu aussieht.
- **[Blog](https://textbee.dev/blog?ref=gh-readme)**: Anleitungen und Tutorials zu SMS-Automatisierung, OTP-Zustellung, Webhooks, Selbsthosten und zur Anbindung von textbee an Tools wie n8n, Zapier und Home Assistant.
- **[GitHub-Releases](https://github.com/textbee/textbee/releases)**: getaggte Versionen dieses Repositorys. Beobachten Sie das Repo, um benachrichtigt zu werden.

## Selbst hosten

textbee lässt sich vollständig selbst hosten. Sie betreiben die API, das Web-Dashboard, MongoDB und Redis. Sie erstellen ein Firebase-Projekt für Push-Nachrichten und bauen die Android-App für Ihre eigene Domain. Alle Nachrichten und Kontodaten bleiben in Ihrer Datenbank.

Die vollständige Anleitung, mit einer Erklärung jeder Umgebungsvariable, finden Sie unter [textbee.dev/docs/self-hosting](https://textbee.dev/docs/self-hosting?ref=gh-readme). Die Kurzfassung steht unten.

### Was Sie brauchen

- Einen Server mit Docker oder mit Node.js 24.15 oder neuer, `pnpm`, `pm2`, MongoDB und Redis
- Eine Domain mit HTTPS. Das Smartphone und Ihr Code erreichen die API über das Internet
- Ein [Firebase](https://firebase.google.com)-Projekt mit aktiviertem Cloud Messaging: eine `google-services.json`, um die Android-App zu bauen, und einen Dienstkonto-Schlüssel für die API. Der Schlüssel ist optional. Ohne ihn fragt jedes Gerät die API nach seinen Nachrichten und braucht die App-Version 2.12.0 oder neuer. Der `direct`-Build aus den Schritten unten fragt etwa jede Minute, solange seine Sticky Notification eingeschaltet ist. Ohne Sticky Notification fragt ein Gerät etwa alle 30 Minuten
- Ein SMTP-Konto für Bestätigungs-E-Mails und Hinweise
- Android Studio oder das Android SDK, um die App zu bauen

### Mit Docker Compose ausführen

```bash
git clone https://github.com/textbee/textbee.git
cd textbee
cp .env.example .env
cp api/.env.example api/.env
cp web/.env.example web/.env
```

Füllen Sie die drei `.env`-Dateien aus. Auf diese Werte kommt es zuerst an:

| Datei | Variable | Wert |
|---|---|---|
| `.env` | `MONGO_ROOT_USER`, `MONGO_ROOT_PASS` | Die Zugangsdaten des MongoDB-Containers. Legen Sie vor dem ersten Start eigene fest. Verwenden Sie Buchstaben und Ziffern |
| `api/.env` | `MONGO_URI` | Derselbe Benutzer und dasselbe Passwort wie in `.env`. Die Beispiel-URI zeigt bereits auf den Container `textbee-db` |
| `api/.env` | `JWT_SECRET` | Pflicht. Eine lange Zufallszeichenfolge: Führen Sie `openssl rand -hex 32` aus |
| `api/.env`, `web/.env` | `CLOUDFLARE_TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Ihre eigenen Schlüssel für [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/). Die Beispielschlüssel sind nur zum Testen |
| `api/.env` | `APP_PUBLIC_URL` | Die öffentliche URL Ihres Dashboards. Wird in E-Mails und Weiterleitungen genutzt. `FRONTEND_URL` ist der ältere Name und funktioniert weiterhin, wenn `APP_PUBLIC_URL` nicht gesetzt ist |
| `api/.env` | `API_PUBLIC_URL` | Die öffentliche URL Ihrer API. Wird in Links in E-Mails genutzt und um Webhooks zu erkennen, die zurück auf Ihre API zeigen. Setzen Sie sie immer, wenn `EMAIL_LINK_SECRET` gesetzt ist, sonst zeigen Abmeldelinks auf die gehostete API |
| `api/.env` | `EMAIL_LINK_SECRET` | Eine lange Zufallszeichenfolge, die Abmelde- und Checkout-Links in E-Mails signiert |
| `api/.env` | `FIREBASE_*` | Felder aus der JSON-Datei Ihres Firebase-Dienstkontos. Lassen Sie alle leer, um ohne Push zu arbeiten |
| `api/.env` | `MAIL_*`, `ADMIN_EMAIL` | Ihr SMTP-Server |
| `api/.env` | `USE_SMS_QUEUE` | `true`, um den Versand über die Redis-Warteschlange laufen zu lassen. Geplante Nachrichten brauchen das |
| `web/.env` | `NEXT_PUBLIC_API_BASE_URL` | Ihre API-URL mit `/api/v1` |
| `web/.env` | `NEXTAUTH_SECRET`, `NEXTAUTH_URL` | Eine lange Zufallszeichenfolge und die öffentliche URL des Dashboards |

Starten Sie dann alles:

```bash
docker compose up -d
```

Das baut die Images für API und Web aus dem Quellcode und startet sie zusammen mit MongoDB und Redis. Das Dashboard lauscht auf Port 3000 und die API auf Port 3001. MongoDB (27018) und Redis (6379) nehmen nur Verbindungen vom Server selbst an. Stoppen Sie alles mit `docker compose down`.

Um die Datenbank zu durchsuchen, starten Sie die optionale Admin-Oberfläche Mongo Express:

```bash
docker compose up -d --scale mongo-express=1
```

Öffnen Sie `http://localhost:8081` auf dem Server und melden Sie sich mit `MONGO_ROOT_USER` und `MONGO_ROOT_PASS` an. Das nächste `docker compose up -d` ohne Zusatzoptionen stoppt sie. Um von Ihrem Computer aus auf einen nur lokal erreichbaren Port zuzugreifen, nutzen Sie einen SSH-Tunnel: `ssh -L 8081:localhost:8081 your-server`.

### Bestehende Installation aktualisieren

1. Führen Sie `git pull` aus. Vergleichen Sie die `.env.example`-Dateien mit Ihren `.env`-Dateien und ergänzen Sie neue Variablen. Wenn das Hauptverzeichnis des Repositorys keine `.env`-Datei hat, kopieren Sie `.env.example` und tragen Sie die MongoDB-Zugangsdaten ein, die Ihre Datenbank bereits hat.
2. Prüfen Sie `JWT_SECRET` in `api/.env`. Die API startet nicht, wenn der Wert leer ist oder noch ein Beispielwert ist. Nachdem Sie ihn geändert haben, müssen sich die Nutzer neu anmelden. API-Schlüssel und verknüpfte Smartphones funktionieren weiter. Wenn die Anmeldung per Smartphone aktiv ist und `DEVICE_LINK_SECRET` leer ist, zeigt jedes Smartphone bei seiner nächsten Anmeldung eine Warnung.
3. Führen Sie `docker compose up -d --build` aus.

Die Aktualisierung behält Ihre Daten und Ihre MongoDB-Zugangsdaten. Ein geändertes `MONGO_ROOT_PASS` ändert nicht das Passwort einer Datenbank, die bereits existiert.

Wenn sich andere Rechner mit MongoDB, Redis oder Mongo Express auf Ihrem Server verbinden, nutzen Sie für sie nach der Aktualisierung einen SSH-Tunnel.

### Ohne Docker ausführen

<details>
<summary><b>Einrichtung von API, Web und VPS</b></summary>

**API** (`api/`):

```bash
cd api
cp .env.example .env   # then fill it in
pnpm install
pnpm build
pm2 start dist/main.js --name textbee-api
```

**Web** (`web/`):

```bash
cd web
cp .env.example .env   # then fill it in
pnpm install
pnpm build
pm2 start pnpm --name textbee-web -- start
```

**Reverse-Proxy**: Betreiben Sie beide hinter einem HTTPS-Reverse-Proxy. Beispielkonfiguration für [Caddy](https://caddyserver.com):

```
sms.example.com {
    reverse_proxy /api/* localhost:3001
    reverse_proxy /* localhost:3000
}
```

MongoDB kann auf demselben Server oder auf [MongoDB Atlas](https://www.mongodb.com/cloud/atlas) laufen. Über Redis laufen die Sendewarteschlange und Hintergrundjobs. Lassen Sie `REDIS_URL` darauf zeigen.

</details>

### Android-App bauen

Die App muss auf Ihre Domain und Ihr Firebase-Projekt zeigen.

1. Legen Sie Ihre `google-services.json` in `android/app/` ab.
2. Ersetzen Sie jedes Vorkommen von `textbee.dev` im Android-Projekt durch Ihre eigene Domain. Setzen Sie dann `API_BASE_URL` im Flavor `prod` in `android/app/build.gradle` auf Ihre API-URL mit abschließendem Schrägstrich, zum Beispiel `https://sms.example.com/api/v1/`.
3. Legen Sie die vier Signierwerte für Releases (`TEXTBEE_KEYSTORE_PATH`, `TEXTBEE_KEYSTORE_PASSWORD`, `TEXTBEE_KEY_ALIAS`, `TEXTBEE_KEY_PASSWORD`) als Umgebungsvariablen oder in `android/keystore.properties` fest, wie in [android/BUILD_VARIANTS_SETUP.md](android/BUILD_VARIANTS_SETUP.md#release-signing) beschrieben.
4. Bauen Sie die Produktions-APK für den Direct-Kanal:

   ```bash
   (cd android && ./gradlew assembleProdDirectRelease)
   ```

Installieren Sie die APK auf dem Smartphone und fügen Sie es dann in Ihrem Dashboard hinzu: Klicken Sie auf **Add device** und geben Sie den Code ein, den die App anzeigt. Diese Anmeldung ist standardmäßig eingeschaltet. `APP_PUBLIC_URL` in `api/.env` muss die Adresse Ihres Dashboards sein, und das Smartphone muss diese Adresse öffnen können (`localhost` funktioniert auf einem Smartphone nicht). Wenn Sie keinen oder mehr als einen Reverse-Proxy haben, setzen Sie `TRUST_PROXY_HOPS` auf die Anzahl der Proxys (`0`, wenn es keinen gibt). Um die Anmeldung auszuschalten, setzen Sie `DEVICE_LINKS_ENABLED=false`. Stammt Ihre `api/.env` aus einer älteren Version, kann dort bei `DEVICE_LINKS_ENABLED` und `DEVICE_LINKS_IN_DASHBOARD` noch `false` stehen: Setzen Sie beide auf `true`. Starten Sie die API nach einer Änderung neu (mit Docker Compose: `docker compose up -d --force-recreate textbee-api`). Aktualisieren Sie die API und das Dashboard vor der App oder zusammen mit ihr. Sie können auch den QR-Code scannen oder in der App einen API-Schlüssel einfügen.

## Architektur

textbee hat drei Teile: die API, die Android-App und das Web-Dashboard. Ihr Code spricht nie direkt mit dem Smartphone. Er ruft die API auf, und die API nutzt Firebase Cloud Messaging, um jede Nachricht per Push an das Smartphone zu schicken, das sie über seine eigene SIM im Mobilfunknetz sendet.

<p align="center">
  <img src=".github/assets/architecture.png" alt="textbee-Architektur: Ihre App ruft die textbee-API auf, die Nachrichten über Firebase Cloud Messaging an die Android-App schickt; das Smartphone sendet die SMS über das Mobilfunknetz und meldet den Status zurück; Webhooks liefern Ereignisse an Ihren Server" width="900">
</p>

So läuft eine Nachricht durch das System:

1. **Ihre App sendet eine Anfrage** an die REST-API, über das JavaScript- oder Python-SDK oder von einem KI-Agenten über MCP. Die API prüft den API-Schlüssel und die Tariflimits, speichert die Nachricht als `pending` und wählt das Gerät.
2. **Die API stellt den Versand in die Warteschlange und schickt ihn per Push an das Smartphone**, mit Firebase Cloud Messaging. Die Warteschlange läuft auf Redis und Bull. Massenversände und geplante Nachrichten warten dort und werden in getakteten Wellen freigegeben. Ein Smartphone ohne Google-Push fragt selbst etwa jede Minute bei der API nach Nachrichten.
3. **Die Android-App sendet die SMS** über das Mobilfunknetz von der gewählten SIM und meldet jede Statusänderung zurück: `dispatched`, `sent`, `delivered` oder `failed`.
4. **Eingehende SMS nehmen den umgekehrten Weg.** Das Smartphone empfängt eine Nachricht, die App lädt sie zur API hoch, und sie erscheint in Ihrem Nachrichtenverlauf.
5. **Webhooks benachrichtigen Ihren Server.** Die API leitet empfangene SMS und Statusänderungen von SMS an Ihren Webhook-Endpunkt weiter. Jede Zustellung ist mit HMAC-SHA256 signiert, damit Sie prüfen können, dass sie von textbee kommt.

Das Web-Dashboard ist eine Next.js-App, die dieselbe API aufruft wie Ihr Code. Dort registrieren Sie Geräte, erstellen API-Schlüssel, senden und lesen Nachrichten und verwalten Webhooks.

| Verzeichnis | Was es ist | Stack |
|---|---|---|
| [`api/`](api) | REST-API, Geräteregistrierung, Sendewarteschlange, Webhooks, Abrechnung | NestJS, MongoDB, Redis (BullMQ), Firebase Cloud Messaging |
| [`web/`](web) | Dashboard: Geräte, API-Schlüssel, Nachrichten, Verlauf, Webhooks | Next.js, React, Tailwind CSS |
| [`android/`](android) | Die Gateway-App: sendet und empfängt SMS, meldet den Status | Kotlin, Jetpack Compose, WorkManager |
| [`docker-compose.yaml`](docker-compose.yaml) | Selbst gehosteter Stack mit einem Befehl | Docker |

## FAQ

<details>
<summary><b>Muss mein Smartphone eingeschaltet bleiben?</b></summary>

Ja. Nachrichten werden über das Smartphone gesendet, es braucht also Strom, die App und eine Internetverbindung. Ein Android-Ersatzgerät am Ladegerät eignet sich gut als dediziertes Gateway. Die [Anleitung, um das Smartphone online zu halten](https://textbee.dev/docs/troubleshooting/keep-the-phone-online?ref=gh-readme), nennt die Akku- und Hintergrundeinstellungen, die Sie ändern sollten.

</details>

<details>
<summary><b>Sperrt mein Mobilfunkanbieter meine Nummer, wenn ich zu viele Nachrichten sende?</b></summary>

Mobilfunkanbieter haben eigene Ratenlimits und Anti-Spam-Regeln, die je nach Land und Vertrag unterschiedlich sind. Private Nutzung und geringe Mengen sind selten ein Problem. Bei größeren Mengen verteilen Sie den Versand auf mehrere Geräte oder SIMs und halten die Raten in einem vernünftigen Rahmen. Sie sind dafür verantwortlich, die Bedingungen Ihres Mobilfunkanbieters einzuhalten.

</details>

<details>
<summary><b>Ist es legal, auf diese Weise Werbe-SMS zu senden?</b></summary>

SMS-Marketing ist in den meisten Ländern reguliert. textbee ist ein Werkzeug. Sie sind dafür verantwortlich, die Einwilligung einzuholen und die Gesetze einzuhalten, die für Sie und Ihre Empfänger gelten.

</details>

<details>
<summary><b>Kann ich mehr als ein Smartphone oder eine SIM nutzen?</b></summary>

Ja. Registrieren Sie so viele Geräte, wie Ihr Tarif erlaubt, und übergeben Sie `deviceId`, um das Smartphone zu wählen. Bei Dual-SIM-Smartphones übergeben Sie `simSubscriptionId`, um die SIM zu wählen. Siehe [Eine SIM wählen](https://textbee.dev/docs/sending-sms/choosing-a-sim?ref=gh-readme).

</details>

<details>
<summary><b>Wie installiere ich die Android-App?</b></summary>

Installieren Sie die App über [Google Play](https://play.google.com/store/apps/details?id=app.textbee). Updates werden automatisch installiert.

Auf einem Smartphone ohne Google Play laden Sie die APK von [textbee.dev/download](https://textbee.dev/de/download?ref=gh-readme) herunter und öffnen sie auf dem Smartphone. Die Seite zeigt jeden Installationsschritt. Wenn Android die SMS-Berechtigung ausgraut, lesen Sie die [Anleitung zur SMS-Berechtigung](https://textbee.dev/blog/android-15-send-sms-permission-guide?ref=gh-readme).

Es sind zwei getrennte Apps, daher ersetzt die eine die andere bei der Installation nicht. Wenn Sie die APK nutzen, funktioniert sie weiter. Wie Sie zur App aus Google Play wechseln und Ihr Gerät behalten, steht in der [Anleitung zum Wechsel](https://textbee.dev/docs/getting-started/reconnecting-an-old-device?ref=gh-readme#switch-from-the-apk-to-google-play).

</details>

<details>
<summary><b>Was kostet der gehostete Dienst?</b></summary>

Es gibt einen kostenlosen Tarif und kostenpflichtige Tarife mit höheren Limits und mehr Geräten. Siehe [textbee.dev/pricing](https://textbee.dev/de/pricing?ref=gh-readme). Beim Selbsthosten gibt es keine Tariflimits.

</details>

<details>
<summary><b>Funktioniert es auf dem iPhone?</b></summary>

Nein. iOS erlaubt Apps nicht, in Ihrem Namen SMS zu senden oder zu lesen. Die Gateway-App gibt es nur für Android. Die API können Sie trotzdem von jedem Gerät und jeder Plattform aus aufrufen.

</details>

## Mitwirken

Beiträge sind willkommen: Fehlerbehebungen, Funktionen, Dokumentation und Übersetzungen. Suchen Sie für den Einstieg nach [good first issues](https://github.com/textbee/textbee/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) und [help wanted](https://github.com/textbee/textbee/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22).

1. [Forken](https://github.com/textbee/textbee/fork) Sie das Repo und erstellen Sie einen Branch von `main`.
2. Nehmen Sie Ihre Änderung mit einer klaren Commit-Nachricht vor.
3. Öffnen Sie einen Pull Request gegen `main` und beschreiben Sie, was sich geändert hat und warum.

### Lokal ausführen

```bash
# API (needs MongoDB; the Docker Compose file starts one)
(cd api && cp .env.example .env)
# Set JWT_SECRET in api/.env. For the Docker Compose MongoDB, also change
# textbee-db:27017 to localhost:27018 in MONGO_URI. Then:
(cd api && pnpm install && pnpm start:dev)

# Web dashboard
(cd web && cp .env.example .env && pnpm install && pnpm dev)

# Tests
(cd api && pnpm test)
(cd web && pnpm test)
```

Öffnen Sie das Android-Projekt in Android Studio aus dem Ordner `android/`. Es hat die Build-Varianten `dev` und `prod`, beschrieben in [android/BUILD_VARIANTS_SETUP.md](android/BUILD_VARIANTS_SETUP.md).

## Community und Support

- [Discord](https://textbee.dev/discord): Fragen, Hilfe und Ankündigungen
- [Telegram](https://t.me/textbeedev): Community-Chat und Hilfe
- [GitHub-Issues](https://github.com/textbee/textbee/issues/new): Fehlerberichte und Funktionswünsche
- [Dokumentation](https://textbee.dev/docs?ref=gh-readme) und [FAQ](https://textbee.dev/docs/faq?ref=gh-readme)
- E-Mail: [contact@textbee.dev](mailto:contact@textbee.dev)

## Wer textbee entwickelt

textbee wird von [Nuver Labs](https://nuverlabs.com/?utm_source=textbee&utm_medium=github&utm_campaign=readme) entwickelt und gepflegt, einem kleinen Softwarestudio, das Entwicklertools und KI-Produkte baut. Das Team bietet auch [individuelle Entwicklung](https://textbee.dev/services?ref=gh-readme) an: Integrationen, SMS-Workflows und selbst gehostete Installationen auf Basis von textbee.

## Sicherheit

Eröffnen Sie für eine Sicherheitslücke kein öffentliches Issue. [Melden Sie sie vertraulich auf GitHub](https://github.com/textbee/textbee/security/advisories/new) oder per E-Mail an [contact@textbee.dev](mailto:contact@textbee.dev). Siehe [SECURITY.md](SECURITY.md).

## Lizenz

textbee ist Open Source unter der [GNU Affero General Public License v3.0](LICENSE).

Google Play und das Google Play-Logo sind Marken von Google LLC.
