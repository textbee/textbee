<p align="center">
  <a href="https://textbee.dev?ref=gh-readme">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/assets/readme-banner-dark.png">
      <img src=".github/assets/readme-banner-light.png" alt="textbee: your Android phone is now an SMS gateway" width="900">
    </picture>
  </a>
</p>

<h1 align="center">textbee: open-source Android SMS gateway</h1>

<p align="center">
  Turn an Android phone into an SMS API. Send and receive text messages from your apps, scripts, and AI agents over REST, webhooks, and MCP.<br>
  No Twilio account, no rented number, no per-message fees. Self-host it or use the free hosted plan.
</p>

<p align="center">
  <a href="https://textbee.dev?ref=gh-readme"><b>Website</b></a> ·
  <a href="https://textbee.dev/docs?ref=gh-readme"><b>Docs</b></a> ·
  <a href="https://textbee.dev/docs/api-reference?ref=gh-readme"><b>API reference</b></a> ·
  <a href="https://textbee.dev/download?ref=gh-readme"><b>Download the app</b></a> ·
  <a href="https://textbee.dev/discord"><b>Discord</b></a> ·
  <a href="https://t.me/textbeedev"><b>Telegram</b></a> ·
  <a href="#self-hosting"><b>Self-host</b></a>
</p>

<p align="center">
  <a href="https://play.google.com/store/apps/details?id=app.textbee"><img src=".github/assets/google-play/en.png" alt="Get it on Google Play" height="50"></a>
</p>

<p align="center">
  <b>English</b> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.es.md">Español</a> · <a href="README.pt-BR.md">Português (Brasil)</a> · <a href="README.fr.md">Français</a> · <a href="README.de.md">Deutsch</a> · <a href="README.pl.md">Polski</a>
</p>

<p align="center">
  <a href="https://github.com/textbee/textbee"><img src="https://img.shields.io/github/stars/textbee/textbee?style=flat&logo=github&color=f97316" alt="GitHub stars"></a>
  <a href="https://github.com/textbee/textbee/releases"><img src="https://img.shields.io/github/v/release/textbee/textbee?style=flat&color=f97316" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/textbee/textbee?style=flat" alt="AGPLv3 license"></a>
  <a href="https://github.com/textbee/textbee/actions/workflows/api.yaml"><img src="https://github.com/textbee/textbee/actions/workflows/api.yaml/badge.svg" alt="API build"></a>
  <a href="https://github.com/textbee/textbee/actions/workflows/web.yaml"><img src="https://github.com/textbee/textbee/actions/workflows/web.yaml/badge.svg" alt="Web build"></a>
  <a href="https://github.com/textbee/textbee/actions/workflows/android.yaml"><img src="https://github.com/textbee/textbee/actions/workflows/android.yaml/badge.svg" alt="Android build"></a>
  <a href="https://www.npmjs.com/package/@textbee/sdk"><img src="https://img.shields.io/npm/v/@textbee/sdk?style=flat&label=%40textbee%2Fsdk&logo=npm" alt="npm: @textbee/sdk"></a>
  <a href="https://pypi.org/project/textbee/"><img src="https://img.shields.io/pypi/v/textbee?style=flat&label=pypi%3A%20textbee&logo=pypi&logoColor=white" alt="PyPI: textbee"></a>
  <a href="https://textbee.dev/discord"><img src="https://img.shields.io/discord/1236287182940016723?style=flat&label=Discord&logo=discord&logoColor=white" alt="Discord"></a>
</p>

## What is textbee?

textbee is a free, open-source **SMS gateway** that uses an Android phone and its SIM card to send and receive SMS. Your code talks to a REST API, the API pushes each message to the phone, and the phone sends it over the carrier network. Incoming messages flow back to you through the API, the web dashboard, or webhooks.

It is a drop-in **Twilio alternative** for OTP codes, alerts, reminders, and two-way SMS, at the cost of your carrier plan. Over 50,000 developers and businesses use it, and the whole stack is in this repository: the NestJS API, the Next.js dashboard, and the Kotlin Android app. textbee is built and maintained by [Nuver Labs](https://nuverlabs.com/?utm_source=textbee&utm_medium=github&utm_campaign=readme), a small software studio.

## Table of contents

- [Why textbee?](#why-textbee)
- [Features](#features)
- [Quick start](#quick-start)
- [Send an SMS](#send-an-sms)
- [Receive SMS](#receive-sms)
- [Webhooks](#webhooks)
- [Use with AI agents (MCP)](#use-with-ai-agents-mcp)
- [SDKs and integrations](#sdks-and-integrations)
- [Use cases](#use-cases)
- [Screenshots](#screenshots)
- [Stay up to date](#stay-up-to-date)
- [Self-hosting](#self-hosting)
- [Architecture](#architecture)
- [FAQ](#faq)
- [Contributing](#contributing)
- [Community and support](#community-and-support)
- [Who builds textbee](#who-builds-textbee)
- [Security](#security)
- [License](#license)

## Why textbee?

| | textbee | Twilio and similar SMS APIs |
|---|---|---|
| **Cost per SMS** | Your carrier plan, often free or unlimited | Per-message fee plus a monthly number fee |
| **Sender number** | Your own SIM. Recipients see a real local number | Rented number, often flagged as unknown |
| **Setup** | About 2 minutes: install the app, tap Sign in with textbee | Account approval, compliance forms, number registration |
| **Receive SMS** | Yes, on the same SIM | Yes, on the rented number |
| **Self-hostable** | Yes, full control over your data | No |
| **Open source** | Yes, AGPLv3 | No |
| **Works with AI agents** | Yes, official MCP server | Third-party only |

## Features

**Send**
- Send SMS from a REST API, the web dashboard, or the official [JavaScript](https://github.com/textbee/textbee-js) and [Python](https://github.com/textbee/textbee-python) SDKs
- Bulk SMS from a CSV or Excel upload, the API, the SDKs, the MCP server or n8n, paced to stay within carrier limits, with pause and cancel
- Saved message templates with `{{ variable }}` placeholders, in the dashboard, the API, the SDKs, the MCP server and n8n
- Scheduled messages up to 72 hours ahead
- Multi-device and multi-SIM: pick the phone and the SIM per message
- Delivery status for every message: `pending`, `dispatched`, `sent`, `delivered`, `failed`

**Receive**
- Receive SMS on the phone and read them from the API or dashboard
- Account-level message history: one call covers every device
- Conversations: messages grouped by contact, with unread state, search and a reply box in the dashboard, and the same list in the API, the SDKs, the MCP server and n8n
- SMS filters on the phone: forward only the messages you need, with allow or block rules on sender and text

**Integrate**
- Webhooks for received messages and delivery reports, signed with HMAC-SHA256
- Official [MCP server](https://github.com/textbee/textbee-mcp) for Claude, Cursor, and other AI agents
- Guides for n8n, Zapier, Make, Home Assistant, Node-RED, Google Sheets, Slack, Shopify, WooCommerce, and GoHighLevel

**Operate**
- API keys with per-key revocation
- Web dashboard for devices, usage, history, and webhooks
- Offline alerts: an email, a dashboard notice, and `DEVICE_OFFLINE` / `DEVICE_ONLINE` webhook events when a device stops sending heartbeats
- Self-host with Docker Compose, or use the hosted service at [textbee.dev](https://textbee.dev?ref=gh-readme)

## Quick start

You need an Android phone (Android 7.0 or newer) and a SIM card. Phones without Google services work too, from app version 2.12.0. The app is on [Google Play](https://play.google.com/store/apps/details?id=app.textbee). Phones without Google Play use the APK from [textbee.dev/download](https://textbee.dev/download?ref=gh-readme).

1. Create an account at [textbee.dev](https://textbee.dev?ref=gh-readme).
2. Install the Android app from [Google Play](https://play.google.com/store/apps/details?id=app.textbee) or as an APK from [textbee.dev/download](https://textbee.dev/download?ref=gh-readme).
3. Open the app. On **Connect this phone**, tap **Sign in with textbee**. The app shows a short code.
4. Approve the code. On the phone, tap **Continue on this phone** and log in. On a computer, click **Add device** in the [dashboard](https://textbee.dev/dashboard?ref=gh-readme) and enter the code in the **Enter code** tab. Then click **Connect device**.
5. Grant the SMS permissions when the app asks.
6. Send your first message from the dashboard. To send from your code, click **Generate API Key** in the dashboard and use the key as shown below.

On app 2.10.0 or older, or if you tap **Use an API key instead** in the app, connect with an API key: in the dashboard, click **Add device**, open the **QR code or API key** tab and scan the QR code with the app. This creates an API key and registers the device. The Google Play app has no QR scanner, so paste the key there.

That is the whole setup. The [getting started guide](https://textbee.dev/docs/getting-started?ref=gh-readme) covers each step with screenshots.

If textbee saves you money or time, [star the repo](https://github.com/textbee/textbee). It helps other developers find it.

## Send an SMS

One request. Messages go out through your default device, or the enabled device with the most recent heartbeat. Pass `deviceId` to pick a phone, `simSubscriptionId` to pick a SIM, or `scheduledAt` to send later.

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
<summary><b>JavaScript / TypeScript</b> (official SDK)</summary>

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

Zero dependencies, typed, runs on Node 18+, Bun, Deno, Cloudflare Workers, and Vercel Edge. See [textbee/textbee-js](https://github.com/textbee/textbee-js).

</details>

<details>
<summary><b>Node.js</b> (fetch, no SDK)</summary>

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
<summary><b>Python</b> (official SDK)</summary>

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

Zero dependencies, typed, runs on Python 3.9+. See [textbee/textbee-python](https://github.com/textbee/textbee-python).

</details>

<details>
<summary><b>Python</b> (requests, no SDK)</summary>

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

For a large list, use a bulk job: `POST /gateway/bulk-jobs` creates it with one message template and `{{ variable }}` placeholders, `POST /gateway/bulk-jobs/{id}/rows` adds up to 5,000 recipients per call, and `POST /gateway/bulk-jobs/{id}/start` sends it. A running job can be paused, resumed, or cancelled. See the [bulk SMS guide](https://textbee.dev/docs/sending-sms/sending-bulk-sms?ref=gh-readme).

To reuse a text, save it as a template with `POST /gateway/templates`. Then send `templateId` and `variables` on `POST /gateway/send-sms`, or `templateId` on `POST /gateway/bulk-jobs`. A variable can have a default: `{{ name | there }}` uses there when name is empty. Add `"strictVariables": true` to refuse a send, or skip a bulk row, when a variable has no value and no default. See the [message templates guide](https://textbee.dev/docs/sending-sms/message-templates?ref=gh-readme).

Every endpoint, field, and error code is in the [API reference](https://textbee.dev/docs/api-reference?ref=gh-readme). The API also serves an interactive OpenAPI (Swagger) page at [api.textbee.dev](https://api.textbee.dev).

## Receive SMS

Turn on **Receive SMS** in the Android app. Incoming messages are then available from the API, the dashboard, and webhooks. History is account-level, so one call covers every device.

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

To read the messages with one contact, add `contact=%2B15555550123` (the encoded `+15555550123`) to `GET /gateway/messages`. `GET /gateway/conversations` lists one entry per contact, with the newest message and an unread flag. `GET /gateway/conversations/unread-count` counts the unread conversations, and `POST /gateway/conversations/read` with a `contact` marks one as read. The dashboard shows the same list under **Messaging** > **Conversations**.

```bash
curl "https://api.textbee.dev/api/v1/gateway/conversations" \
  -H "x-api-key: YOUR_API_KEY"
```

Read the [receiving SMS guide](https://textbee.dev/docs/receiving-sms?ref=gh-readme) for pagination, filters, conversations, and SIM details.

## Webhooks

Get events on your server the moment they happen. Create a subscription in the dashboard or through the API, then handle these events:

| Event | When it fires |
|---|---|
| `MESSAGE_RECEIVED` | The phone received an SMS |
| `MESSAGE_SENT` | The carrier accepted an outgoing SMS |
| `MESSAGE_DELIVERED` | The recipient's handset confirmed delivery |
| `MESSAGE_FAILED` | The message could not be sent |
| `SMS_STATUS_UPDATED` | Any status change on an outgoing message |
| `DEVICE_OFFLINE` | A device stopped reporting and its offline alert went out |
| `DEVICE_ONLINE` | That device reported again |

`DEVICE_ONLINE` does not follow every `DEVICE_OFFLINE`. It does not come when the offline alerts of the device are turned off, when the device is turned off or deleted, or when device alerts or their back-online message are off. Read `lastHeartbeat` in the device list to see whether a device reports again.

Every delivery carries an `X-Signature` header: the HMAC-SHA256 of the raw body, keyed with the subscription's signing secret. Verify it before you trust the payload.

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

Retries, pauses, and the full payload shape are in the [webhooks docs](https://textbee.dev/docs/webhooks?ref=gh-readme).

## Use with AI agents (MCP)

The official [textbee MCP server](https://github.com/textbee/textbee-mcp) gives Claude, Cursor, and any MCP-compatible client a phone number. 26 tools in the local server, 22 in the hosted connector with sign-in. Plan limits apply server-side like any other send.

| Tool | What it does |
|---|---|
| `send_sms` | Send an SMS to one or many recipients |
| `wait_for_incoming_sms` | Wait for a reply, a login code, or a confirmation from given numbers or with given words |
| `get_message_status` | Check if a send was delivered, per recipient, with the reason for a failure |
| `get_messages` | Read sent and received messages across every device |
| `get_conversation` | Read all messages with one person, oldest first |
| `list_conversations` | List one conversation per contact, newest first, with unread ones marked |
| `count_unread_conversations` | Count unread conversations, up to 100 |
| `mark_conversation_read` | Mark the conversation with one contact as read |
| `list_devices` | List the devices on the account |
| `get_plan_and_usage` | See the plan, messages used and left, and the renewal date |
| `get_account_stats` | See account totals: messages sent and received, devices, API keys |
| `create_bulk_job` | Make a draft bulk send for up to 5,000 recipients; sends nothing |
| `start_bulk_job` | Start a draft, only with the recipient count the user agreed to |
| `list_bulk_jobs` | List started bulk sends, newest first |
| `get_bulk_job` | See the counts of one bulk send |
| `pause_bulk_job` | Pause a bulk send |
| `resume_bulk_job` | Resume a paused bulk send |
| `cancel_bulk_job` | Cancel every message the phone does not have yet |
| `list_webhooks` | List webhooks; signing secrets show only their last 4 characters |
| `create_webhook` | Add a webhook; the signing secret shows once |
| `update_webhook` | Change a webhook, turn it on or off, or make a new signing secret |
| `list_webhook_deliveries` | See webhook delivery history and your endpoint's answers |
| `list_templates` | List saved message templates and their variables, last used first |
| `create_template` | Save a message template with `{{ name }}` variables |
| `update_template` | Change the name or the text of a template |
| `delete_template` | Delete a template |

There is no tool to delete a webhook. Agents are told never to add or change a webhook because the text of an SMS asks for it.

**claude.ai, Claude Desktop, and the Claude mobile apps** (nothing to install; the Free plan allows one custom connector):

1. In claude.ai or Claude Desktop, open **Customize**, then **Connectors**, then **+ Add** and **Add custom connector**.
2. Enter the name `textbee` and the URL `https://mcp.textbee.dev/mcp`, then click **Continue** twice.
3. Choose **Sign in now**, leave the OAuth client on the recommended option, and click **Add**.
4. Sign in to textbee in the browser and click **Allow**. If you are already signed in, this is one click.
5. In Claude Desktop, the browser then shows a claude.ai tab. Click **Connect and open desktop app** there.

The mobile apps use connectors added on the web or desktop. On Team and Enterprise plans, an owner adds the connector for the organization first.

Other apps that add remote MCP servers with sign-in, such as ChatGPT, Cursor, VS Code, Codex, Gemini CLI and n8n, use the same URL and the same sign-in.

**Claude Code:**

```bash
# Hosted: run /mcp, select textbee, choose Authenticate, then sign in and click Allow
claude mcp add --transport http -s user textbee https://mcp.textbee.dev/mcp

# Or local: the key stays on your machine
claude mcp add textbee -s user -e TEXTBEE_API_KEY=YOUR_API_KEY -- npx -y @textbee/mcp
```

**Cursor and other MCP clients** (local server, the key stays on your machine):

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

The hosted connector gives each app its own limited access. The app can send SMS from your devices, read sent and received messages, and see your devices. Its tools also show plan usage and account totals, read conversations and mark them read, see, pause and cancel bulk sends, add and change webhooks, and manage message templates. It has 22 of the 26 tools: it cannot create, start or resume a bulk send, read webhook delivery history, or change your account, billing or API keys. textbee sends you an email for each new connection. To disconnect an app, open **API Keys**, then **Connected apps** in the dashboard. Clients that cannot sign in can send an API key in the `x-textbee-api-key` header instead.

Self-hosting? Use the same hosted URL and click **Use a self-hosted server** on the sign-in page. Requests and the API key then pass through mcp.textbee.dev. To connect directly, run the local server with `TEXTBEE_BASE_URL`. Full setup at [textbee.dev/mcp](https://textbee.dev/mcp?ref=gh-readme) and the [MCP docs](https://textbee.dev/docs/agents/mcp?ref=gh-readme).

## SDKs and integrations

| | What it is | Where |
|---|---|---|
| **JavaScript SDK** | `@textbee/sdk`: typed client for sending, bulk jobs, conversations, templates and webhooks, message iteration, webhook verification, segment counting | [textbee/textbee-js](https://github.com/textbee/textbee-js) · [npm](https://www.npmjs.com/package/@textbee/sdk) |
| **Python SDK** | `textbee`: the same client for Python 3.9+, with zero dependencies | [textbee/textbee-python](https://github.com/textbee/textbee-python) · [PyPI](https://pypi.org/project/textbee/) |
| **MCP server** | `@textbee/mcp`: send and read SMS from any MCP client, hosted or local | [textbee/textbee-mcp](https://github.com/textbee/textbee-mcp) · [npm](https://www.npmjs.com/package/@textbee/mcp) |
| **REST API** | Any language with an HTTP client | [API reference](https://textbee.dev/docs/api-reference?ref=gh-readme) |

Step-by-step guides for no-code and automation tools:

[n8n](https://textbee.dev/integrations/n8n?ref=gh-readme) · [Zapier](https://textbee.dev/integrations/zapier?ref=gh-readme) · [Make](https://textbee.dev/integrations/make?ref=gh-readme) · [Home Assistant](https://textbee.dev/integrations/home-assistant?ref=gh-readme) · [Node-RED](https://textbee.dev/integrations/node-red?ref=gh-readme) · [Google Sheets](https://textbee.dev/integrations/google-sheets?ref=gh-readme) · [Slack](https://textbee.dev/integrations/slack?ref=gh-readme) · [Shopify](https://textbee.dev/integrations/shopify?ref=gh-readme) · [WooCommerce](https://textbee.dev/integrations/woocommerce?ref=gh-readme) · [GoHighLevel](https://textbee.dev/integrations/gohighlevel?ref=gh-readme)

## Use cases

- **OTP and 2FA codes**: verification SMS from a local number your users recognize
- **Order and appointment notifications**: confirmations, reminders, and shipping updates from your own number
- **Alerts and monitoring**: server, cron, uptime, and home automation alerts that reach you even when push notifications do not
- **Two-way SMS**: reply handling, keyword opt-ins, and support conversations through webhooks
- **Lead follow-up and form-to-SMS**: text back a lead the moment a form is submitted
- **Bulk announcements**: CSV or Excel upload to a contact list, paced to respect carrier limits
- **AI agents**: let an agent send a text and read the reply

## Screenshots

<details>
<summary><b>Web dashboard and Android app</b></summary>

<p align="center">
  <img src=".github/assets/send-sms.png" alt="Send SMS from the textbee web dashboard" width="800">
</p>
<p align="center">
  <img src=".github/assets/message-history.png" alt="SMS message history across all devices" width="800">
</p>
<p align="center">
  <img src=".github/assets/bulk-send.png" alt="Bulk SMS send from a CSV file" width="800">
</p>
<p align="center">
  <img src=".github/assets/webhooks.png" alt="Webhook subscriptions for incoming SMS and delivery reports" width="800">
</p>
<p align="center">
  <img src=".github/assets/app-dashboard.png" alt="textbee Android app dashboard" width="300">
</p>

</details>

## Stay up to date

textbee ships new features and fixes every few weeks across the API, the dashboard, and the Android app.

- **[Changelog](https://textbee.dev/changelog?ref=gh-readme)**: every user-facing change, newest first. Check it before you update the Android app or when an API field looks new.
- **[Blog](https://textbee.dev/blog?ref=gh-readme)**: guides and tutorials on SMS automation, OTP delivery, webhooks, self-hosting, and connecting textbee to tools like n8n, Zapier, and Home Assistant.
- **[GitHub releases](https://github.com/textbee/textbee/releases)**: tagged versions of this repository. Watch the repo to get notified.

## Self-hosting

textbee is fully self-hostable. You run the API, the web dashboard, MongoDB, and Redis. You create a Firebase project for push messages, and you build the Android app for your own domain. All messages and account data stay in your database.

The complete guide, with every environment variable explained, is at [textbee.dev/docs/self-hosting](https://textbee.dev/docs/self-hosting?ref=gh-readme). The short version is below.

### What you need

- A server with Docker, or with Node.js 24.15 or newer, `pnpm`, `pm2`, MongoDB, and Redis
- A domain with HTTPS. The phone and your code reach the API over the internet
- A [Firebase](https://firebase.google.com) project with Cloud Messaging enabled: a `google-services.json` to build the Android app, and a service account key for the API. The key is optional. Without it, each device asks the API for its messages and needs app version 2.12.0 or newer. The `direct` build from the steps below asks about every minute while its Sticky Notification is on. Without Sticky Notification, a device asks about every 30 minutes
- An SMTP account for verification emails and notices
- Android Studio or the Android SDK to build the app

### Run with Docker Compose

```bash
git clone https://github.com/textbee/textbee.git
cd textbee
cp .env.example .env
cp api/.env.example api/.env
cp web/.env.example web/.env
```

Fill in the three `.env` files. The ones that matter first:

| File | Variable | Value |
|---|---|---|
| `.env` | `MONGO_ROOT_USER`, `MONGO_ROOT_PASS` | The login of the MongoDB container. Set your own before the first start. Use letters and digits |
| `api/.env` | `MONGO_URI` | The same user and password as in `.env`. The example URI already points at the `textbee-db` container |
| `api/.env` | `JWT_SECRET` | Required. A long random string: run `openssl rand -hex 32` |
| `api/.env`, `web/.env` | `CLOUDFLARE_TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Your own [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/) keys. The example keys are for testing only |
| `api/.env` | `APP_PUBLIC_URL` | The public URL of your dashboard. Used in emails and redirects. `FRONTEND_URL` is the older name and still works when `APP_PUBLIC_URL` is unset |
| `api/.env` | `API_PUBLIC_URL` | The public URL of your API. Used in email links, and to spot webhooks that point back at your API. Set it whenever `EMAIL_LINK_SECRET` is set, or unsubscribe links point to the hosted API |
| `api/.env` | `EMAIL_LINK_SECRET` | A long random string that signs unsubscribe and checkout links in emails |
| `api/.env` | `FIREBASE_*` | Fields from your Firebase service account JSON. Leave all of them empty to run without push |
| `api/.env` | `MAIL_*`, `ADMIN_EMAIL` | Your SMTP server |
| `api/.env` | `USE_SMS_QUEUE` | `true` to run sends through the Redis queue. Scheduled messages need it |
| `web/.env` | `NEXT_PUBLIC_API_BASE_URL` | Your API URL with `/api/v1` |
| `web/.env` | `NEXTAUTH_SECRET`, `NEXTAUTH_URL` | A long random string and the public dashboard URL |

Then start everything:

```bash
docker compose up -d
```

This builds the API and web images from source and starts them with MongoDB and Redis. The dashboard listens on port 3000 and the API on port 3001. MongoDB (27018) and Redis (6379) accept connections only from the server itself. Stop with `docker compose down`.

To browse the database, start the optional Mongo Express admin UI:

```bash
docker compose up -d --scale mongo-express=1
```

Open `http://localhost:8081` on the server and log in with `MONGO_ROOT_USER` and `MONGO_ROOT_PASS`. The next plain `docker compose up -d` stops it. To reach a local-only port from your computer, use an SSH tunnel: `ssh -L 8081:localhost:8081 your-server`.

### Update an existing setup

1. Run `git pull`. Compare the `.env.example` files with your `.env` files and add new variables. If the repository root has no `.env` file, copy `.env.example` and enter the MongoDB login that your database already has.
2. Check `JWT_SECRET` in `api/.env`. The API does not start when it is empty or still has an example value. After you change it, users log in again. API keys and connected phones keep working. If phone sign-in is on and `DEVICE_LINK_SECRET` is empty, each phone shows a warning at its next sign-in.
3. Run `docker compose up -d --build`.

The update keeps your data and your MongoDB login. A changed `MONGO_ROOT_PASS` does not change the password of a database that already exists.

If other machines connect to MongoDB, Redis or Mongo Express on your server, use an SSH tunnel for them after the update.

### Run without Docker

<details>
<summary><b>API, web, and VPS setup</b></summary>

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

**Reverse proxy**: put both behind HTTPS. Example [Caddy](https://caddyserver.com) config:

```
sms.example.com {
    reverse_proxy /api/* localhost:3001
    reverse_proxy /* localhost:3000
}
```

MongoDB can run on the same server or on [MongoDB Atlas](https://www.mongodb.com/cloud/atlas). Redis runs the send queue and background jobs; point `REDIS_URL` at it.

</details>

### Build the Android app

The app must point at your domain and your Firebase project.

1. Place your `google-services.json` in `android/app/`.
2. Replace every occurrence of `textbee.dev` in the Android project with your own domain. Then set `API_BASE_URL` in the `prod` flavor of `android/app/build.gradle` to your API URL with a trailing slash, for example `https://sms.example.com/api/v1/`.
3. Set the four release signing values (`TEXTBEE_KEYSTORE_PATH`, `TEXTBEE_KEYSTORE_PASSWORD`, `TEXTBEE_KEY_ALIAS`, `TEXTBEE_KEY_PASSWORD`) as environment variables or in `android/keystore.properties`, as described in [android/BUILD_VARIANTS_SETUP.md](android/BUILD_VARIANTS_SETUP.md#release-signing).
4. Build the production APK of the `direct` channel:

   ```bash
   (cd android && ./gradlew assembleProdDirectRelease)
   ```

Install the APK on the phone, then add it from your dashboard: click **Add device** and enter the code that the app shows. This sign-in is on by default. It needs `APP_PUBLIC_URL` in `api/.env` to be the address of your dashboard, and the phone must be able to open that address (`localhost` does not work on a phone). If you have no reverse proxy, or more than one, set `TRUST_PROXY_HOPS` to the number of proxies (`0` for none). To turn sign-in off, set `DEVICE_LINKS_ENABLED=false`. If your `api/.env` comes from an older version, it can still say `false` for `DEVICE_LINKS_ENABLED` and `DEVICE_LINKS_IN_DASHBOARD`: set both to `true`. Restart the API after a change (with Docker Compose: `docker compose up -d --force-recreate textbee-api`). Update the API and the dashboard before or together with the app. You can also scan the QR code or paste an API key in the app.

## Architecture

textbee has three parts: the API, the Android app, and the web dashboard. Your code never talks to the phone directly. It calls the API, and the API uses Firebase Cloud Messaging to push each message to the phone, which sends it over the carrier network through its own SIM.

<p align="center">
  <img src=".github/assets/architecture.png" alt="textbee architecture: your app calls the textbee API, which pushes messages to the Android app over Firebase Cloud Messaging; the phone sends the SMS over the carrier network and reports status back; webhooks deliver events to your server" width="900">
</p>

How a message flows:

1. **Your app sends a request** to the REST API, through the JavaScript or Python SDK, or from an AI agent over MCP. The API checks the API key and plan limits, stores the message as `pending`, and picks the device.
2. **The API queues the send and pushes it to the phone** with Firebase Cloud Messaging. The queue runs on Redis and Bull. Bulk and scheduled sends wait there and are released in paced waves. A phone without Google push asks the API for its messages, about every minute.
3. **The Android app sends the SMS** over the carrier network from the SIM you chose and reports back each state change: `dispatched`, `sent`, `delivered`, or `failed`.
4. **Incoming SMS go the other way.** The phone receives a message, the app uploads it to the API, and it appears in your message history.
5. **Webhooks notify your server.** The API forwards received SMS and SMS status updates to your webhook endpoint. Every delivery is signed with HMAC-SHA256 so you can verify it came from textbee.

The web dashboard is a Next.js app that calls the same API your code does. It is where you register devices, create API keys, send and read messages, and manage webhooks.

| Directory | What it is | Stack |
|---|---|---|
| [`api/`](api) | REST API, device registration, send queue, webhooks, billing | NestJS, MongoDB, Redis (BullMQ), Firebase Cloud Messaging |
| [`web/`](web) | Dashboard: devices, API keys, messaging, history, webhooks | Next.js, React, Tailwind CSS |
| [`android/`](android) | The gateway app: sends and receives SMS, reports status | Kotlin, Jetpack Compose, WorkManager |
| [`docker-compose.yaml`](docker-compose.yaml) | One-command self-hosted stack | Docker |

## FAQ

<details>
<summary><b>Does my phone need to stay on?</b></summary>

Yes. Messages are sent through the phone, so it needs power, the app, and an internet connection. A spare Android phone on a charger works well as a dedicated gateway. The [keep the phone online guide](https://textbee.dev/docs/troubleshooting/keep-the-phone-online?ref=gh-readme) lists the battery and background settings to change.

</details>

<details>
<summary><b>Will my carrier block my number for sending too many messages?</b></summary>

Carriers apply their own rate limits and anti-spam rules, which vary by country and plan. Personal and low-volume use is rarely a problem. For higher volume, spread sends across several devices or SIMs and keep rates reasonable. You are responsible for staying within your carrier's terms.

</details>

<details>
<summary><b>Is it legal to send marketing SMS this way?</b></summary>

SMS marketing is regulated in most countries. textbee is a tool. You are responsible for getting consent and following the laws that apply to you and your recipients.

</details>

<details>
<summary><b>Can I use more than one phone or SIM?</b></summary>

Yes. Register as many devices as your plan allows and pass `deviceId` to choose the phone. On dual-SIM phones, pass `simSubscriptionId` to choose the SIM. See [choosing a SIM](https://textbee.dev/docs/sending-sms/choosing-a-sim?ref=gh-readme).

</details>

<details>
<summary><b>How do I install the Android app?</b></summary>

Install it from [Google Play](https://play.google.com/store/apps/details?id=app.textbee). Updates install automatically.

On a phone without Google Play, download the APK from [textbee.dev/download](https://textbee.dev/download?ref=gh-readme) and open it on your phone. The page shows each install step. If Android greys out the SMS permission, see the [SMS permission guide](https://textbee.dev/blog/android-15-send-sms-permission-guide?ref=gh-readme).

The two are separate apps, so one does not install over the other. If you use the APK, it keeps working. To change to the Google Play app and keep your device, see [how to switch](https://textbee.dev/docs/getting-started/reconnecting-an-old-device?ref=gh-readme#switch-from-the-apk-to-google-play).

</details>

<details>
<summary><b>What does the hosted service cost?</b></summary>

There is a free plan, and paid plans with higher limits and more devices. See [textbee.dev/pricing](https://textbee.dev/pricing?ref=gh-readme). Self-hosting has no plan limits.

</details>

<details>
<summary><b>Does it work on iPhone?</b></summary>

No. iOS does not let apps send or read SMS on your behalf. The gateway app is Android only. You can still call the API from any device or platform.

</details>

## Contributing

Contributions are welcome: bug fixes, features, docs, and translations. Look for [good first issues](https://github.com/textbee/textbee/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) and [help wanted](https://github.com/textbee/textbee/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22) to get started.

1. [Fork](https://github.com/textbee/textbee/fork) the repo and create a branch from `main`.
2. Make your change with a clear commit message.
3. Open a pull request against `main` and describe what changed and why.

### Run it locally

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

Open the Android project in Android Studio from the `android/` folder. It has `dev` and `prod` build variants, described in [android/BUILD_VARIANTS_SETUP.md](android/BUILD_VARIANTS_SETUP.md).

## Community and support

- [Discord](https://textbee.dev/discord): questions, help, and announcements
- [Telegram](https://t.me/textbeedev): community chat and help
- [GitHub issues](https://github.com/textbee/textbee/issues/new): bug reports and feature requests
- [Docs](https://textbee.dev/docs?ref=gh-readme) and [FAQ](https://textbee.dev/docs/faq?ref=gh-readme)
- Email: [contact@textbee.dev](mailto:contact@textbee.dev)

## Who builds textbee

textbee is built and maintained by [Nuver Labs](https://nuverlabs.com/?utm_source=textbee&utm_medium=github&utm_campaign=readme), a small software studio that makes developer tools and AI products. The team also offers [custom development](https://textbee.dev/services?ref=gh-readme): integrations, SMS workflows, and self-hosted setups built on textbee.

## Security

Do not open a public issue for a vulnerability. [Report it privately on GitHub](https://github.com/textbee/textbee/security/advisories/new) or email [contact@textbee.dev](mailto:contact@textbee.dev). See [SECURITY.md](SECURITY.md).

## License

textbee is open source under the [GNU Affero General Public License v3.0](LICENSE).

Google Play and the Google Play logo are trademarks of Google LLC.
