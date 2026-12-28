<!-- Translated from README.md on 2026-12-18. When README.md changes, update this file. -->
<p align="center">
  <a href="https://textbee.dev/fr?ref=gh-readme">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/assets/readme-banner-dark.png">
      <img src=".github/assets/readme-banner-light.png" alt="textbee : votre téléphone Android devient une passerelle SMS" width="900">
    </picture>
  </a>
</p>

<h1 align="center">textbee : passerelle SMS Android open source</h1>

<p align="center">
  Transformez un téléphone Android en API SMS. Envoyez et recevez des SMS depuis vos apps, vos scripts et vos agents IA via REST, webhooks et MCP.<br>
  Pas de compte Twilio, pas de numéro loué, pas de frais par message. Auto-hébergez-le ou utilisez l’offre hébergée gratuite.
</p>

<p align="center">
  <a href="https://textbee.dev/fr?ref=gh-readme"><b>Site web</b></a> ·
  <a href="https://textbee.dev/docs?ref=gh-readme"><b>Documentation</b></a> ·
  <a href="https://textbee.dev/docs/api-reference?ref=gh-readme"><b>Référence de l’API</b></a> ·
  <a href="https://textbee.dev/fr/download?ref=gh-readme"><b>Télécharger l’app</b></a> ·
  <a href="https://textbee.dev/discord"><b>Discord</b></a> ·
  <a href="https://t.me/textbeedev"><b>Telegram</b></a> ·
  <a href="#auto-hébergement"><b>Auto-hébergement</b></a>
</p>

<p align="center">
  <a href="https://play.google.com/store/apps/details?id=app.textbee"><img src=".github/assets/google-play/fr.png" alt="Disponible sur Google Play" height="50"></a>
</p>

<p align="center">
  <a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.es.md">Español</a> · <a href="README.pt-BR.md">Português (Brasil)</a> · <b>Français</b> · <a href="README.de.md">Deutsch</a> · <a href="README.pl.md">Polski</a>
</p>

<p align="center"><sub>Ceci est une traduction du README en anglais. En cas de différence, le README en anglais fait foi.</sub></p>

<p align="center">
  <a href="https://github.com/textbee/textbee"><img src="https://img.shields.io/github/stars/textbee/textbee?style=flat&logo=github&color=f97316" alt="Étoiles GitHub"></a>
  <a href="https://github.com/textbee/textbee/releases"><img src="https://img.shields.io/github/v/release/textbee/textbee?style=flat&color=f97316" alt="Dernière version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/textbee/textbee?style=flat" alt="Licence AGPLv3"></a>
  <a href="https://github.com/textbee/textbee/actions/workflows/api.yaml"><img src="https://github.com/textbee/textbee/actions/workflows/api.yaml/badge.svg" alt="Build de l’API"></a>
  <a href="https://github.com/textbee/textbee/actions/workflows/web.yaml"><img src="https://github.com/textbee/textbee/actions/workflows/web.yaml/badge.svg" alt="Build web"></a>
  <a href="https://github.com/textbee/textbee/actions/workflows/android.yaml"><img src="https://github.com/textbee/textbee/actions/workflows/android.yaml/badge.svg" alt="Build Android"></a>
  <a href="https://www.npmjs.com/package/@textbee/sdk"><img src="https://img.shields.io/npm/v/@textbee/sdk?style=flat&label=%40textbee%2Fsdk&logo=npm" alt="npm : @textbee/sdk"></a>
  <a href="https://pypi.org/project/textbee/"><img src="https://img.shields.io/pypi/v/textbee?style=flat&label=pypi%3A%20textbee&logo=pypi&logoColor=white" alt="PyPI : textbee"></a>
  <a href="https://textbee.dev/discord"><img src="https://img.shields.io/discord/1236287182940016723?style=flat&label=Discord&logo=discord&logoColor=white" alt="Discord"></a>
</p>

## Qu’est-ce que textbee ?

textbee est une **passerelle SMS** gratuite et open source qui utilise un téléphone Android et sa carte SIM pour envoyer et recevoir des SMS. Votre code appelle une API REST, l’API transmet chaque message au téléphone, et le téléphone l’envoie sur le réseau de l’opérateur. Les messages entrants vous reviennent par l’API, le tableau de bord web ou les webhooks.

C’est une **alternative à Twilio** prête à l’emploi pour les codes OTP, les alertes, les rappels et les SMS bidirectionnels, au prix de votre forfait mobile. Plus de 50 000 développeurs et entreprises l’utilisent, et toute la pile est dans ce dépôt : l’API NestJS, le tableau de bord Next.js et l’app Android en Kotlin. textbee est développé et maintenu par [Nuver Labs](https://nuverlabs.com/?utm_source=textbee&utm_medium=github&utm_campaign=readme), un petit studio logiciel.

## Table des matières

- [Pourquoi textbee ?](#pourquoi-textbee)
- [Fonctionnalités](#fonctionnalités)
- [Démarrage rapide](#démarrage-rapide)
- [Envoyer un SMS](#envoyer-un-sms)
- [Recevoir des SMS](#recevoir-des-sms)
- [Webhooks](#webhooks)
- [Utilisation avec des agents IA (MCP)](#utilisation-avec-des-agents-ia-mcp)
- [SDK et intégrations](#sdk-et-intégrations)
- [Cas d’usage](#cas-dusage)
- [Captures d’écran](#captures-décran)
- [Suivre les nouveautés](#suivre-les-nouveautés)
- [Auto-hébergement](#auto-hébergement)
- [Architecture](#architecture)
- [FAQ](#faq)
- [Contribuer](#contribuer)
- [Communauté et support](#communauté-et-support)
- [Qui développe textbee](#qui-développe-textbee)
- [Sécurité](#sécurité)
- [Licence](#licence)

## Pourquoi textbee ?

| | textbee | Twilio et les API SMS similaires |
|---|---|---|
| **Coût par SMS** | Votre forfait mobile, souvent gratuit ou illimité | Frais par message plus un abonnement mensuel pour le numéro |
| **Numéro d’expéditeur** | Votre propre SIM. Les destinataires voient un vrai numéro local | Numéro loué, souvent signalé comme inconnu |
| **Mise en place** | Environ 2 minutes : installez l’app, appuyez sur Sign in with textbee | Validation du compte, formulaires de conformité, enregistrement du numéro |
| **Réception de SMS** | Oui, sur la même SIM | Oui, sur le numéro loué |
| **Auto-hébergeable** | Oui, avec un contrôle total sur vos données | Non |
| **Open source** | Oui, AGPLv3 | Non |
| **Compatible avec les agents IA** | Oui, serveur MCP officiel | Uniquement via des tiers |

## Fonctionnalités

**Envoi**
- Envoyez des SMS depuis une API REST, le tableau de bord web ou les SDK officiels [JavaScript](https://github.com/textbee/textbee-js) et [Python](https://github.com/textbee/textbee-python)
- SMS en masse à partir d’un fichier CSV ou Excel, de l’API, des SDK, du serveur MCP ou de n8n, à un rythme adapté aux limites des opérateurs, avec mise en pause et annulation possibles
- Modèles de message enregistrés avec des variables `{{ variable }}`, dans le tableau de bord, l’API, les SDK, le serveur MCP et n8n
- Messages programmés jusqu’à 72 heures à l’avance
- Plusieurs appareils et plusieurs SIM : choisissez le téléphone et la SIM pour chaque message
- Statut de remise pour chaque message : `pending`, `dispatched`, `sent`, `delivered`, `failed`

**Réception**
- Recevez des SMS sur le téléphone et lisez-les depuis l’API ou le tableau de bord
- Historique des messages au niveau du compte : un seul appel couvre tous les appareils
- Conversations : les messages regroupés par contact, avec l’état non lu, la recherche et une zone de réponse dans le tableau de bord, et la même liste dans l’API, les SDK, le serveur MCP et n8n
- Filtres SMS sur le téléphone : transférez uniquement les messages utiles, avec des règles d’autorisation ou de blocage sur l’expéditeur et le texte

**Intégration**
- Webhooks pour les messages reçus et les accusés de réception, signés avec HMAC-SHA256
- [Serveur MCP](https://github.com/textbee/textbee-mcp) officiel pour Claude, Cursor et d’autres agents IA
- Guides pour n8n, Zapier, Make, Home Assistant, Node-RED, Google Sheets, Slack, Shopify, WooCommerce et GoHighLevel

**Exploitation**
- Clés API révocables une par une
- Tableau de bord web pour les appareils, l’utilisation, l’historique et les webhooks
- Alertes hors ligne : un e-mail, un avis dans le tableau de bord et les événements webhook `DEVICE_OFFLINE` / `DEVICE_ONLINE` quand un appareil n’envoie plus de signal de présence
- Auto-hébergez avec Docker Compose, ou utilisez le service hébergé sur [textbee.dev](https://textbee.dev/fr?ref=gh-readme)

## Démarrage rapide

Il vous faut un téléphone Android (Android 7.0 ou une version ultérieure) et une carte SIM. À partir de la version 2.12.0 de l’app, les téléphones sans services Google fonctionnent aussi. L’app est disponible sur [Google Play](https://play.google.com/store/apps/details?id=app.textbee). Pour les téléphones sans Google Play, l’APK est sur [textbee.dev/download](https://textbee.dev/fr/download?ref=gh-readme).

1. Créez un compte sur [textbee.dev](https://textbee.dev/fr?ref=gh-readme).
2. Installez l’app Android depuis [Google Play](https://play.google.com/store/apps/details?id=app.textbee) ou avec l’APK de [textbee.dev/download](https://textbee.dev/fr/download?ref=gh-readme).
3. Ouvrez l’app. Sur l’écran **Connect this phone**, appuyez sur **Sign in with textbee**. L’app affiche un code court.
4. Validez le code. Sur le téléphone, appuyez sur **Continue on this phone** et connectez-vous. Sur un ordinateur, cliquez sur **Add device** dans le [tableau de bord](https://textbee.dev/dashboard?ref=gh-readme) et saisissez le code dans l’onglet **Enter code**. Cliquez ensuite sur **Connect device**.
5. Accordez les autorisations SMS quand l’app les demande.
6. Envoyez votre premier message depuis le tableau de bord. Pour envoyer depuis votre code, cliquez sur **Generate API Key** dans le tableau de bord et utilisez la clé comme ci-dessous.

Avec l’app 2.10.0 ou une version antérieure, ou si vous appuyez sur **Use an API key instead** dans l’app, connectez-vous avec une clé API : dans le tableau de bord, cliquez sur **Add device**, ouvrez l’onglet **QR code or API key** et scannez le code QR avec l’app. Cela crée une clé API et associe l’appareil. L’app de Google Play n’a pas de scanner QR : collez-y la clé.

La configuration est terminée. Le [guide de démarrage](https://textbee.dev/docs/getting-started?ref=gh-readme) détaille chaque étape avec des captures d’écran.

Si textbee vous fait économiser de l’argent ou gagner du temps, [ajoutez une étoile au dépôt](https://github.com/textbee/textbee). Cela aide d’autres développeurs à le trouver.

## Envoyer un SMS

Une seule requête. Les messages partent depuis votre appareil par défaut, ou depuis l’appareil activé dont le dernier signal de présence est le plus récent. Passez `deviceId` pour choisir un téléphone, `simSubscriptionId` pour choisir une SIM, ou `scheduledAt` pour envoyer plus tard.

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
<summary><b>JavaScript / TypeScript</b> (SDK officiel)</summary>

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

Sans dépendance, typé, compatible avec Node 18+, Bun, Deno, Cloudflare Workers et Vercel Edge. Voir [textbee/textbee-js](https://github.com/textbee/textbee-js).

</details>

<details>
<summary><b>Node.js</b> (fetch, sans SDK)</summary>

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
<summary><b>Python</b> (SDK officiel)</summary>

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

Sans dépendance, typé, compatible avec Python 3.9+. Voir [textbee/textbee-python](https://github.com/textbee/textbee-python).

</details>

<details>
<summary><b>Python</b> (requests, sans SDK)</summary>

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

Pour une longue liste, utilisez un envoi groupé : `POST /gateway/bulk-jobs` le crée avec un seul modèle de message et des variables `{{ variable }}`, `POST /gateway/bulk-jobs/{id}/rows` ajoute jusqu’à 5 000 destinataires par appel, et `POST /gateway/bulk-jobs/{id}/start` lance l’envoi. Un envoi groupé en cours peut être mis en pause, repris ou annulé. Voir le [guide des SMS en masse](https://textbee.dev/docs/sending-sms/sending-bulk-sms?ref=gh-readme).

Pour réutiliser un texte, enregistrez-le comme modèle avec `POST /gateway/templates`. Envoyez ensuite `templateId` et `variables` avec `POST /gateway/send-sms`, ou `templateId` avec `POST /gateway/bulk-jobs`. Une variable peut avoir une valeur par défaut : `{{ name | there }}` utilise there quand name est vide. Ajoutez `"strictVariables": true` pour refuser un envoi, ou ignorer une ligne d’un envoi groupé, quand une variable n’a ni valeur ni valeur par défaut. Voir le [guide des modèles de message](https://textbee.dev/docs/sending-sms/message-templates?ref=gh-readme).

Chaque endpoint, champ et code d’erreur figure dans la [référence de l’API](https://textbee.dev/docs/api-reference?ref=gh-readme). L’API propose aussi une page OpenAPI (Swagger) interactive sur [api.textbee.dev](https://api.textbee.dev).

## Recevoir des SMS

Activez **Receive SMS** dans l’app Android. Les messages entrants sont alors disponibles dans l’API, le tableau de bord et les webhooks. L’historique est au niveau du compte : un seul appel couvre tous les appareils.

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

Pour lire les messages échangés avec un contact, ajoutez `contact=%2B15555550123` (le numéro `+15555550123` encodé) à `GET /gateway/messages`. `GET /gateway/conversations` liste une entrée par contact, avec le message le plus récent et un indicateur non lu. `GET /gateway/conversations/unread-count` compte les conversations non lues, et `POST /gateway/conversations/read` avec un `contact` en marque une comme lue. Le tableau de bord affiche la même liste sous **Messaging** > **Conversations**.

```bash
curl "https://api.textbee.dev/api/v1/gateway/conversations" \
  -H "x-api-key: YOUR_API_KEY"
```

Lisez le [guide de réception des SMS](https://textbee.dev/docs/receiving-sms?ref=gh-readme) pour la pagination, les filtres, les conversations et les détails sur les SIM.

## Webhooks

Recevez les événements sur votre serveur dès qu’ils se produisent. Créez un abonnement dans le tableau de bord ou via l’API, puis traitez ces événements :

| Événement | Quand il est déclenché |
|---|---|
| `MESSAGE_RECEIVED` | Le téléphone a reçu un SMS |
| `MESSAGE_SENT` | L’opérateur a accepté un SMS sortant |
| `MESSAGE_DELIVERED` | Le téléphone du destinataire a confirmé la remise du message |
| `MESSAGE_FAILED` | Le message n’a pas pu être envoyé |
| `SMS_STATUS_UPDATED` | Tout changement de statut d’un message sortant |
| `DEVICE_OFFLINE` | Un appareil ne se signale plus et son alerte hors ligne a été envoyée |
| `DEVICE_ONLINE` | Cet appareil se signale de nouveau |

`DEVICE_ONLINE` ne suit pas chaque `DEVICE_OFFLINE`. Il n’arrive pas quand les alertes hors ligne de l’appareil sont désactivées, quand l’appareil est désactivé ou supprimé, ou quand les alertes d’appareil ou leur message de retour en ligne sont désactivés. Lisez `lastHeartbeat` dans la liste des appareils pour savoir si un appareil se signale de nouveau.

Chaque envoi contient un en-tête `X-Signature` : le HMAC-SHA256 du corps brut, calculé avec le secret de signature de l’abonnement. Vérifiez-le avant de faire confiance au contenu.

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

Les nouvelles tentatives, les pauses et la structure complète du contenu sont décrites dans la [documentation des webhooks](https://textbee.dev/docs/webhooks?ref=gh-readme).

## Utilisation avec des agents IA (MCP)

Le [serveur MCP textbee](https://github.com/textbee/textbee-mcp) officiel donne un numéro de téléphone à Claude, à Cursor et à tout client compatible MCP. Le serveur local propose 26 outils, le connecteur hébergé avec connexion en propose 22. Les limites de l’offre s’appliquent côté serveur, comme pour tout autre envoi.

| Outil | Ce qu’il fait |
|---|---|
| `send_sms` | Envoyer un SMS à un ou plusieurs destinataires |
| `wait_for_incoming_sms` | Attendre une réponse, un code de connexion ou une confirmation provenant de certains numéros ou contenant certains mots |
| `get_message_status` | Vérifier si un envoi a été remis, par destinataire, avec la raison d’un échec |
| `get_messages` | Lire les messages envoyés et reçus sur tous les appareils |
| `get_conversation` | Lire tous les messages échangés avec une personne, du plus ancien au plus récent |
| `list_conversations` | Lister une conversation par contact, de la plus récente à la plus ancienne, en marquant les non lues |
| `count_unread_conversations` | Compter les conversations non lues, jusqu’à 100 |
| `mark_conversation_read` | Marquer comme lue la conversation avec un contact |
| `list_devices` | Lister les appareils du compte |
| `get_plan_and_usage` | Voir l’offre, les messages utilisés et restants, et la date de renouvellement |
| `get_account_stats` | Voir les totaux du compte : messages envoyés et reçus, appareils, clés API |
| `create_bulk_job` | Créer un brouillon d’envoi groupé pour 5 000 destinataires maximum, sans rien envoyer |
| `start_bulk_job` | Lancer un brouillon, uniquement avec le nombre de destinataires validé par l’utilisateur |
| `list_bulk_jobs` | Lister les envois groupés lancés, du plus récent au plus ancien |
| `get_bulk_job` | Voir les compteurs d’un envoi groupé |
| `pause_bulk_job` | Mettre en pause un envoi groupé |
| `resume_bulk_job` | Reprendre un envoi groupé en pause |
| `cancel_bulk_job` | Annuler tous les messages que le téléphone n’a pas encore reçus |
| `list_webhooks` | Lister les webhooks ; seuls les 4 derniers caractères des secrets de signature sont affichés |
| `create_webhook` | Ajouter un webhook ; le secret de signature s’affiche une seule fois |
| `update_webhook` | Modifier un webhook, l’activer ou le désactiver, ou créer un nouveau secret de signature |
| `list_webhook_deliveries` | Voir l’historique d’envoi des webhooks et les réponses de votre endpoint |
| `list_templates` | Lister les modèles de message enregistrés et leurs variables, du plus récemment utilisé au moins récent |
| `create_template` | Enregistrer un modèle de message avec des variables `{{ name }}` |
| `update_template` | Modifier le nom ou le texte d’un modèle |
| `delete_template` | Supprimer un modèle |

Il n’existe aucun outil pour supprimer un webhook. Les agents ont pour consigne de ne jamais ajouter ni modifier un webhook simplement parce qu’un SMS le demande.

**claude.ai, Claude Desktop et les apps mobiles Claude** (rien à installer ; l’offre gratuite de Claude permet d’ajouter un connecteur personnalisé) :

1. Dans claude.ai ou Claude Desktop, ouvrez **Customize**, puis **Connectors**, puis **+ Add** et **Add custom connector**.
2. Saisissez le nom `textbee` et l’URL `https://mcp.textbee.dev/mcp`, puis cliquez sur **Continue**, puis de nouveau sur **Continue**.
3. Choisissez **Sign in now**, laissez le client OAuth sur l’option recommandée et cliquez sur **Add**.
4. Connectez-vous à textbee dans le navigateur et cliquez sur **Allow**. Si vous êtes déjà connecté, il suffit d’un clic.
5. Dans Claude Desktop, le navigateur affiche ensuite un onglet claude.ai. Cliquez sur **Connect and open desktop app** dans cet onglet.

Les apps mobiles utilisent les connecteurs ajoutés sur le web ou dans l’app de bureau. Avec les offres Team et Enterprise, un propriétaire doit d’abord ajouter le connecteur pour l’organisation.

Les autres apps qui ajoutent des serveurs MCP distants avec connexion, comme ChatGPT, Cursor, VS Code, Codex, Gemini CLI et n8n, utilisent la même URL et la même connexion.

**Claude Code :**

```bash
# Hosted: run /mcp, select textbee, choose Authenticate, then sign in and click Allow
claude mcp add --transport http -s user textbee https://mcp.textbee.dev/mcp

# Or local: the key stays on your machine
claude mcp add textbee -s user -e TEXTBEE_API_KEY=YOUR_API_KEY -- npx -y @textbee/mcp
```

**Cursor et les autres clients MCP** (serveur local, la clé reste sur votre machine) :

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

Le connecteur hébergé donne à chaque app son propre accès limité. L’app peut envoyer des SMS depuis vos appareils, lire les messages envoyés et reçus, et voir vos appareils. Ses outils affichent aussi l’utilisation de l’offre et les totaux du compte, lisent les conversations et les marquent comme lues, affichent, mettent en pause et annulent les envois groupés, ajoutent et modifient des webhooks, et gèrent les modèles de message. Il dispose de 22 des 26 outils : il ne peut pas créer, lancer ni reprendre un envoi groupé, lire l’historique d’envoi des webhooks, ni modifier votre compte, votre facturation ou vos clés API. textbee vous envoie un e-mail pour chaque nouvelle connexion. Pour déconnecter une app, ouvrez **API Keys**, puis **Connected apps** dans le tableau de bord. Les clients qui ne peuvent pas se connecter peuvent envoyer une clé API dans l’en-tête `x-textbee-api-key` à la place.

Vous auto-hébergez textbee ? Utilisez la même URL hébergée et cliquez sur **Use a self-hosted server** sur la page de connexion. Les requêtes et la clé API passent alors par mcp.textbee.dev. Pour une connexion directe, lancez le serveur local avec `TEXTBEE_BASE_URL`. La configuration complète est sur [textbee.dev/mcp](https://textbee.dev/mcp?ref=gh-readme) et dans la [documentation MCP](https://textbee.dev/docs/agents/mcp?ref=gh-readme).

## SDK et intégrations

| | Description | Où |
|---|---|---|
| **SDK JavaScript** | `@textbee/sdk` : client typé pour l’envoi, les envois groupés, les conversations, les modèles et les webhooks, l’itération sur les messages, la vérification des webhooks et le comptage des segments | [textbee/textbee-js](https://github.com/textbee/textbee-js) · [npm](https://www.npmjs.com/package/@textbee/sdk) |
| **SDK Python** | `textbee` : le même client pour Python 3.9+, sans aucune dépendance | [textbee/textbee-python](https://github.com/textbee/textbee-python) · [PyPI](https://pypi.org/project/textbee/) |
| **Serveur MCP** | `@textbee/mcp` : envoyez et lisez des SMS depuis n’importe quel client MCP, hébergé ou local | [textbee/textbee-mcp](https://github.com/textbee/textbee-mcp) · [npm](https://www.npmjs.com/package/@textbee/mcp) |
| **API REST** | N’importe quel langage avec un client HTTP | [Référence de l’API](https://textbee.dev/docs/api-reference?ref=gh-readme) |

Guides pas à pas pour les outils no-code et d’automatisation :

[n8n](https://textbee.dev/integrations/n8n?ref=gh-readme) · [Zapier](https://textbee.dev/integrations/zapier?ref=gh-readme) · [Make](https://textbee.dev/integrations/make?ref=gh-readme) · [Home Assistant](https://textbee.dev/integrations/home-assistant?ref=gh-readme) · [Node-RED](https://textbee.dev/integrations/node-red?ref=gh-readme) · [Google Sheets](https://textbee.dev/integrations/google-sheets?ref=gh-readme) · [Slack](https://textbee.dev/integrations/slack?ref=gh-readme) · [Shopify](https://textbee.dev/integrations/shopify?ref=gh-readme) · [WooCommerce](https://textbee.dev/integrations/woocommerce?ref=gh-readme) · [GoHighLevel](https://textbee.dev/integrations/gohighlevel?ref=gh-readme)

## Cas d’usage

- **Codes OTP et 2FA** : SMS de vérification depuis un numéro local que vos utilisateurs reconnaissent
- **Notifications de commande et de rendez-vous** : confirmations, rappels et suivi d’expédition depuis votre propre numéro
- **Alertes et supervision** : alertes de serveur, de tâches cron, de disponibilité et de domotique qui vous parviennent même quand les notifications push n’arrivent pas
- **SMS bidirectionnels** : traitement des réponses, inscriptions par mot-clé et conversations de support via les webhooks
- **Relance de prospects et SMS après formulaire** : envoyez un SMS à un prospect dès qu’il valide un formulaire
- **Annonces en masse** : import CSV ou Excel vers une liste de contacts, avec un rythme qui respecte les limites des opérateurs
- **Agents IA** : laissez un agent envoyer un SMS et lire la réponse

## Captures d’écran

<details>
<summary><b>Tableau de bord web et app Android</b></summary>

<p align="center">
  <img src=".github/assets/send-sms.png" alt="Envoi de SMS depuis le tableau de bord web textbee" width="800">
</p>
<p align="center">
  <img src=".github/assets/message-history.png" alt="Historique des SMS de tous les appareils" width="800">
</p>
<p align="center">
  <img src=".github/assets/bulk-send.png" alt="Envoi de SMS en masse depuis un fichier CSV" width="800">
</p>
<p align="center">
  <img src=".github/assets/webhooks.png" alt="Abonnements webhook pour les SMS entrants et les accusés de réception" width="800">
</p>
<p align="center">
  <img src=".github/assets/app-dashboard.png" alt="Écran principal de l’application Android textbee" width="300">
</p>

</details>

## Suivre les nouveautés

textbee publie régulièrement, à quelques semaines d’intervalle, de nouvelles fonctionnalités et des correctifs pour l’API, le tableau de bord et l’app Android.

- **[Journal des modifications](https://textbee.dev/changelog?ref=gh-readme)** : chaque changement visible par les utilisateurs, du plus récent au plus ancien. Consultez-le avant de mettre à jour l’app Android ou quand un champ de l’API vous semble nouveau.
- **[Blog](https://textbee.dev/blog?ref=gh-readme)** : guides et tutoriels sur l’automatisation des SMS, la remise des codes OTP, les webhooks, l’auto-hébergement et la connexion de textbee à des outils comme n8n, Zapier et Home Assistant.
- **[Versions GitHub](https://github.com/textbee/textbee/releases)** : les versions publiées de ce dépôt. Suivez le dépôt (Watch) pour être notifié.

## Auto-hébergement

textbee est entièrement auto-hébergeable. Vous exécutez l’API, le tableau de bord web, MongoDB et Redis. Vous créez un projet Firebase pour les messages push, et vous compilez l’app Android pour votre propre domaine. Tous les messages et les données de compte restent dans votre base de données.

Le guide complet, avec l’explication de chaque variable d’environnement, est sur [textbee.dev/docs/self-hosting](https://textbee.dev/docs/self-hosting?ref=gh-readme). En voici la version courte.

### Prérequis

- Un serveur avec Docker, ou avec Node.js 24.15 ou une version ultérieure, `pnpm`, `pm2`, MongoDB et Redis
- Un domaine en HTTPS. Le téléphone et votre code joignent l’API par Internet
- Un projet [Firebase](https://firebase.google.com) avec Cloud Messaging activé : un fichier `google-services.json` pour compiler l’app Android et une clé de compte de service pour l’API. La clé est facultative. Sans elle, chaque appareil demande ses messages à l’API et a besoin de la version 2.12.0 de l’app ou d’une version plus récente. La version `direct` des étapes ci-dessous les demande environ toutes les minutes tant que sa Sticky Notification est activée. Sans Sticky Notification, un appareil les demande environ toutes les 30 minutes
- Un compte SMTP pour les e-mails de vérification et les avis
- Android Studio ou le SDK Android pour compiler l’app

### Lancer avec Docker Compose

```bash
git clone https://github.com/textbee/textbee.git
cd textbee
cp .env.example .env
cp api/.env.example api/.env
cp web/.env.example web/.env
```

Remplissez les trois fichiers `.env`. Les variables à renseigner en priorité :

| Fichier | Variable | Valeur |
|---|---|---|
| `.env` | `MONGO_ROOT_USER`, `MONGO_ROOT_PASS` | Les identifiants du conteneur MongoDB. Définissez les vôtres avant le premier démarrage. Utilisez des lettres et des chiffres |
| `api/.env` | `MONGO_URI` | Le même utilisateur et le même mot de passe que dans `.env`. L’URI d’exemple pointe déjà vers le conteneur `textbee-db` |
| `api/.env` | `JWT_SECRET` | Obligatoire. Une longue chaîne aléatoire : exécutez `openssl rand -hex 32` |
| `api/.env`, `web/.env` | `CLOUDFLARE_TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Vos propres clés [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/). Les clés d’exemple servent uniquement aux tests |
| `api/.env` | `APP_PUBLIC_URL` | L’URL publique de votre tableau de bord. Utilisée dans les e-mails et les redirections. `FRONTEND_URL` est l’ancien nom et fonctionne encore quand `APP_PUBLIC_URL` n’est pas défini |
| `api/.env` | `API_PUBLIC_URL` | L’URL publique de votre API. Utilisée dans les liens des e-mails et pour repérer les webhooks qui pointent vers votre propre API. Définissez-la dès que `EMAIL_LINK_SECRET` est défini, sinon les liens de désinscription pointent vers l’API hébergée |
| `api/.env` | `EMAIL_LINK_SECRET` | Une longue chaîne aléatoire qui signe les liens de désinscription et de paiement dans les e-mails |
| `api/.env` | `FIREBASE_*` | Les champs du JSON de votre compte de service Firebase. Laissez-les tous vides pour fonctionner sans push |
| `api/.env` | `MAIL_*`, `ADMIN_EMAIL` | Votre serveur SMTP |
| `api/.env` | `USE_SMS_QUEUE` | `true` pour faire passer les envois par la file Redis. Les messages programmés en ont besoin |
| `web/.env` | `NEXT_PUBLIC_API_BASE_URL` | L’URL de votre API avec `/api/v1` |
| `web/.env` | `NEXTAUTH_SECRET`, `NEXTAUTH_URL` | Une longue chaîne aléatoire et l’URL publique du tableau de bord |

Démarrez ensuite l’ensemble :

```bash
docker compose up -d
```

Cette commande construit les images de l’API et du web à partir des sources et les démarre avec MongoDB et Redis. Le tableau de bord écoute sur le port 3000 et l’API sur le port 3001. MongoDB (27018) et Redis (6379) n’acceptent que les connexions venant du serveur lui-même. Arrêtez le tout avec `docker compose down`.

Pour parcourir la base de données, démarrez l’interface d’administration facultative Mongo Express :

```bash
docker compose up -d --scale mongo-express=1
```

Ouvrez `http://localhost:8081` sur le serveur et connectez-vous avec `MONGO_ROOT_USER` et `MONGO_ROOT_PASS`. Le prochain `docker compose up -d` sans option l’arrête. Pour joindre un port réservé au serveur depuis votre ordinateur, utilisez un tunnel SSH : `ssh -L 8081:localhost:8081 your-server`.

### Mettre à jour une installation existante

1. Exécutez `git pull`. Comparez les fichiers `.env.example` avec vos fichiers `.env` et ajoutez les nouvelles variables. Si la racine du dépôt n’a pas de fichier `.env`, copiez `.env.example` et saisissez les identifiants MongoDB de votre base de données existante.
2. Vérifiez `JWT_SECRET` dans `api/.env`. L’API ne démarre pas quand cette valeur est vide ou contient encore une valeur d’exemple. Après un changement, les utilisateurs doivent se reconnecter. Les clés API et les téléphones connectés continuent de fonctionner. Si la connexion depuis le téléphone est activée et que `DEVICE_LINK_SECRET` est vide, chaque téléphone affiche un avertissement à sa prochaine connexion.
3. Exécutez `docker compose up -d --build`.

La mise à jour conserve vos données et vos identifiants MongoDB. Changer `MONGO_ROOT_PASS` ne change pas le mot de passe d’une base de données qui existe déjà.

Si d’autres machines se connectent à MongoDB, Redis ou Mongo Express sur votre serveur, utilisez un tunnel SSH pour elles après la mise à jour.

### Lancer sans Docker

<details>
<summary><b>Configuration de l’API, du web et du VPS</b></summary>

**API** (`api/`) :

```bash
cd api
cp .env.example .env   # then fill it in
pnpm install
pnpm build
pm2 start dist/main.js --name textbee-api
```

**Web** (`web/`) :

```bash
cd web
cp .env.example .env   # then fill it in
pnpm install
pnpm build
pm2 start pnpm --name textbee-web -- start
```

**Proxy inverse** : placez les deux derrière HTTPS. Exemple de configuration [Caddy](https://caddyserver.com) :

```
sms.example.com {
    reverse_proxy /api/* localhost:3001
    reverse_proxy /* localhost:3000
}
```

MongoDB peut tourner sur le même serveur ou sur [MongoDB Atlas](https://www.mongodb.com/cloud/atlas). Redis fait tourner la file d’envoi et les tâches en arrière-plan ; faites pointer `REDIS_URL` vers lui.

</details>

### Compiler l’app Android

L’app doit pointer vers votre domaine et votre projet Firebase.

1. Placez votre `google-services.json` dans `android/app/`.
2. Remplacez chaque occurrence de `textbee.dev` dans le projet Android par votre propre domaine. Définissez ensuite `API_BASE_URL` dans le flavor `prod` de `android/app/build.gradle` avec l’URL de votre API, barre oblique finale comprise, par exemple `https://sms.example.com/api/v1/`.
3. Définissez les quatre valeurs de signature de release (`TEXTBEE_KEYSTORE_PATH`, `TEXTBEE_KEYSTORE_PASSWORD`, `TEXTBEE_KEY_ALIAS`, `TEXTBEE_KEY_PASSWORD`) dans des variables d’environnement ou dans `android/keystore.properties`, comme décrit dans [android/BUILD_VARIANTS_SETUP.md](android/BUILD_VARIANTS_SETUP.md#release-signing).
4. Compilez l’APK de production pour le canal direct :

   ```bash
   (cd android && ./gradlew assembleProdDirectRelease)
   ```

Installez l’APK sur le téléphone, puis ajoutez-le depuis votre tableau de bord : cliquez sur **Add device** et saisissez le code affiché par l’app. Cette connexion est activée par défaut. `APP_PUBLIC_URL` dans `api/.env` doit être l’adresse de votre tableau de bord, et le téléphone doit pouvoir l’ouvrir (`localhost` ne fonctionne pas sur un téléphone). Si vous n’avez pas de proxy inverse, ou si vous en avez plusieurs, indiquez leur nombre dans `TRUST_PROXY_HOPS` (`0` s’il n’y en a pas). Pour désactiver la connexion, définissez `DEVICE_LINKS_ENABLED=false`. Si votre `api/.env` vient d’une version plus ancienne, `DEVICE_LINKS_ENABLED` et `DEVICE_LINKS_IN_DASHBOARD` peuvent encore y être à `false` : mettez les deux à `true`. Redémarrez l’API après une modification (avec Docker Compose : `docker compose up -d --force-recreate textbee-api`). Mettez à jour l’API et le tableau de bord avant l’app, ou en même temps. Vous pouvez aussi scanner le code QR ou coller une clé API dans l’app.

## Architecture

textbee comprend trois parties : l’API, l’app Android et le tableau de bord web. Votre code ne communique jamais directement avec le téléphone. Il appelle l’API, et l’API utilise Firebase Cloud Messaging pour transmettre chaque message au téléphone, qui l’envoie sur le réseau de l’opérateur avec sa propre SIM.

<p align="center">
  <img src=".github/assets/architecture.png" alt="Architecture de textbee : votre app appelle l’API textbee, qui transmet les messages à l’app Android via Firebase Cloud Messaging ; le téléphone envoie le SMS sur le réseau de l’opérateur et renvoie le statut ; les webhooks transmettent les événements à votre serveur" width="900">
</p>

Le parcours d’un message :

1. **Votre app envoie une requête** à l’API REST, via le SDK JavaScript ou Python, ou depuis un agent IA via MCP. L’API vérifie la clé API et les limites de l’offre, enregistre le message avec le statut `pending` et choisit l’appareil.
2. **L’API met l’envoi en file et le transmet au téléphone** avec Firebase Cloud Messaging. La file tourne sur Redis et Bull. Les envois en masse et les envois programmés y attendent et partent par vagues espacées. Un téléphone sans push Google interroge lui-même l’API environ toutes les minutes pour récupérer ses messages.
3. **L’app Android envoie le SMS** sur le réseau de l’opérateur depuis la SIM choisie et signale chaque changement d’état : `dispatched`, `sent`, `delivered` ou `failed`.
4. **Les SMS entrants suivent le chemin inverse.** Le téléphone reçoit un message, l’app l’envoie à l’API, et il apparaît dans votre historique des messages.
5. **Les webhooks préviennent votre serveur.** L’API transmet les SMS reçus et les mises à jour de statut à votre endpoint de webhook. Chaque envoi est signé avec HMAC-SHA256 pour que vous puissiez vérifier qu’il vient de textbee.

Le tableau de bord web est une app Next.js qui appelle la même API que votre code. C’est là que vous associez les appareils, créez les clés API, envoyez et lisez les messages, et gérez les webhooks.

| Dossier | Contenu | Technologies |
|---|---|---|
| [`api/`](api) | API REST, enregistrement des appareils, file d’envoi, webhooks, facturation | NestJS, MongoDB, Redis (BullMQ), Firebase Cloud Messaging |
| [`web/`](web) | Tableau de bord : appareils, clés API, messagerie, historique, webhooks | Next.js, React, Tailwind CSS |
| [`android/`](android) | L’app passerelle : envoie et reçoit des SMS, signale les statuts | Kotlin, Jetpack Compose, WorkManager |
| [`docker-compose.yaml`](docker-compose.yaml) | Pile auto-hébergée en une seule commande | Docker |

## FAQ

<details>
<summary><b>Mon téléphone doit-il rester allumé ?</b></summary>

Oui. Les messages passent par le téléphone : il a besoin de courant, de l’app et d’une connexion Internet. Un téléphone Android inutilisé, branché sur un chargeur, fait une très bonne passerelle dédiée. Le [guide pour garder le téléphone en ligne](https://textbee.dev/docs/troubleshooting/keep-the-phone-online?ref=gh-readme) liste les réglages de batterie et d’arrière-plan à modifier.

</details>

<details>
<summary><b>Mon opérateur va-t-il bloquer mon numéro si j’envoie trop de messages ?</b></summary>

Les opérateurs appliquent leurs propres limites de débit et règles antispam, qui varient selon le pays et le forfait. Un usage personnel ou à faible volume pose rarement problème. Pour un volume plus élevé, répartissez les envois sur plusieurs appareils ou SIM et gardez un rythme raisonnable. Vous êtes responsable du respect des conditions de votre opérateur.

</details>

<details>
<summary><b>Est-il légal d’envoyer des SMS marketing de cette façon ?</b></summary>

Le marketing par SMS est réglementé dans la plupart des pays. textbee est un outil. Vous êtes responsable de l’obtention du consentement et du respect des lois qui s’appliquent à vous et à vos destinataires.

</details>

<details>
<summary><b>Puis-je utiliser plusieurs téléphones ou SIM ?</b></summary>

Oui. Associez autant d’appareils que votre offre le permet et passez `deviceId` pour choisir le téléphone. Sur les téléphones double SIM, passez `simSubscriptionId` pour choisir la SIM. Voir [choisir une SIM](https://textbee.dev/docs/sending-sms/choosing-a-sim?ref=gh-readme).

</details>

<details>
<summary><b>Comment installer l’app Android ?</b></summary>

Installez-la depuis [Google Play](https://play.google.com/store/apps/details?id=app.textbee). Les mises à jour s’installent automatiquement.

Sur un téléphone sans Google Play, téléchargez l’APK sur [textbee.dev/download](https://textbee.dev/fr/download?ref=gh-readme) et ouvrez-le sur le téléphone. La page montre chaque étape de l’installation. Si Android grise l’autorisation SMS, consultez le [guide de l’autorisation SMS](https://textbee.dev/blog/android-15-send-sms-permission-guide?ref=gh-readme).

Ce sont deux apps distinctes : l’une ne s’installe pas par-dessus l’autre. Si vous utilisez l’APK, il continue de fonctionner. Pour passer à l’app de Google Play en gardant votre appareil, consultez [la marche à suivre](https://textbee.dev/docs/getting-started/reconnecting-an-old-device?ref=gh-readme#switch-from-the-apk-to-google-play).

</details>

<details>
<summary><b>Combien coûte le service hébergé ?</b></summary>

Il existe une offre gratuite, et des offres payantes avec des limites plus élevées et plus d’appareils. Voir [textbee.dev/pricing](https://textbee.dev/fr/pricing?ref=gh-readme). En auto-hébergement, aucune limite d’offre ne s’applique.

</details>

<details>
<summary><b>Est-ce que ça marche sur iPhone ?</b></summary>

Non. iOS ne permet pas aux apps d’envoyer ou de lire des SMS à votre place. L’app passerelle existe uniquement sur Android. Vous pouvez quand même appeler l’API depuis n’importe quel appareil ou plateforme.

</details>

## Contribuer

Les contributions sont les bienvenues : corrections de bugs, fonctionnalités, documentation et traductions. Pour commencer, consultez les tickets [good first issue](https://github.com/textbee/textbee/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) et [help wanted](https://github.com/textbee/textbee/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22).

1. Faites un [fork](https://github.com/textbee/textbee/fork) du dépôt et créez une branche à partir de `main`.
2. Faites votre modification avec un message de commit clair.
3. Ouvrez une pull request vers `main` et décrivez ce qui a changé et pourquoi.

### Lancer le projet en local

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

Ouvrez le projet Android dans Android Studio depuis le dossier `android/`. Il a deux variantes de build, `dev` et `prod`, décrites dans [android/BUILD_VARIANTS_SETUP.md](android/BUILD_VARIANTS_SETUP.md).

## Communauté et support

- [Discord](https://textbee.dev/discord) : questions, aide et annonces
- [Telegram](https://t.me/textbeedev) : discussions de la communauté et aide
- [Tickets GitHub](https://github.com/textbee/textbee/issues/new) : signalements de bugs et demandes de fonctionnalités
- [Documentation](https://textbee.dev/docs?ref=gh-readme) et [FAQ](https://textbee.dev/docs/faq?ref=gh-readme)
- E-mail : [contact@textbee.dev](mailto:contact@textbee.dev)

## Qui développe textbee

textbee est développé et maintenu par [Nuver Labs](https://nuverlabs.com/?utm_source=textbee&utm_medium=github&utm_campaign=readme), un petit studio logiciel qui crée des outils pour développeurs et des produits d’IA. L’équipe propose aussi du [développement sur mesure](https://textbee.dev/services?ref=gh-readme) : intégrations, workflows SMS et installations auto-hébergées basées sur textbee.

## Sécurité

N’ouvrez pas de ticket public pour une vulnérabilité. [Signalez-la en privé sur GitHub](https://github.com/textbee/textbee/security/advisories/new) ou écrivez à [contact@textbee.dev](mailto:contact@textbee.dev). Voir [SECURITY.md](SECURITY.md).

## Licence

textbee est open source sous la [GNU Affero General Public License v3.0](LICENSE).

Google Play et le logo Google Play sont des marques de Google LLC.
