<!-- Translated from README.md on 2026-12-18. When README.md changes, update this file. -->
<p align="center">
  <a href="https://textbee.dev/es?ref=gh-readme">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/assets/readme-banner-dark.png">
      <img src=".github/assets/readme-banner-light.png" alt="textbee: tu teléfono Android ahora es un gateway SMS" width="900">
    </picture>
  </a>
</p>

<h1 align="center">textbee: gateway SMS de código abierto para Android</h1>

<p align="center">
  Convierte un teléfono Android en una API SMS. Envía y recibe mensajes de texto desde tus apps, scripts y agentes de IA por REST, webhooks y MCP.<br>
  Sin cuenta de Twilio, sin número alquilado, sin tarifas por mensaje. Alójalo tú mismo o usa el plan gratuito alojado.
</p>

<p align="center">
  <a href="https://textbee.dev/es?ref=gh-readme"><b>Sitio web</b></a> ·
  <a href="https://textbee.dev/docs?ref=gh-readme"><b>Documentación</b></a> ·
  <a href="https://textbee.dev/docs/api-reference?ref=gh-readme"><b>Referencia de la API</b></a> ·
  <a href="https://textbee.dev/es/download?ref=gh-readme"><b>Descargar la app</b></a> ·
  <a href="https://textbee.dev/discord"><b>Discord</b></a> ·
  <a href="https://t.me/textbeedev"><b>Telegram</b></a> ·
  <a href="#autoalojamiento"><b>Autoalojamiento</b></a>
</p>

<p align="center">
  <a href="https://play.google.com/store/apps/details?id=app.textbee"><img src=".github/assets/google-play/es.png" alt="Disponible en Google Play" height="50"></a>
</p>

<p align="center">
  <a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <b>Español</b> · <a href="README.pt-BR.md">Português (Brasil)</a> · <a href="README.fr.md">Français</a> · <a href="README.de.md">Deutsch</a> · <a href="README.pl.md">Polski</a>
</p>
<p align="center"><sub>Esta es una traducción del README en inglés. Si los dos no coinciden, el README en inglés es el correcto.</sub></p>

<p align="center">
  <a href="https://github.com/textbee/textbee"><img src="https://img.shields.io/github/stars/textbee/textbee?style=flat&logo=github&color=f97316" alt="Estrellas en GitHub"></a>
  <a href="https://github.com/textbee/textbee/releases"><img src="https://img.shields.io/github/v/release/textbee/textbee?style=flat&color=f97316" alt="Última versión"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/textbee/textbee?style=flat" alt="Licencia AGPLv3"></a>
  <a href="https://github.com/textbee/textbee/actions/workflows/api.yaml"><img src="https://github.com/textbee/textbee/actions/workflows/api.yaml/badge.svg" alt="Compilación de la API"></a>
  <a href="https://github.com/textbee/textbee/actions/workflows/web.yaml"><img src="https://github.com/textbee/textbee/actions/workflows/web.yaml/badge.svg" alt="Compilación web"></a>
  <a href="https://github.com/textbee/textbee/actions/workflows/android.yaml"><img src="https://github.com/textbee/textbee/actions/workflows/android.yaml/badge.svg" alt="Compilación de Android"></a>
  <a href="https://www.npmjs.com/package/@textbee/sdk"><img src="https://img.shields.io/npm/v/@textbee/sdk?style=flat&label=%40textbee%2Fsdk&logo=npm" alt="npm: @textbee/sdk"></a>
  <a href="https://pypi.org/project/textbee/"><img src="https://img.shields.io/pypi/v/textbee?style=flat&label=pypi%3A%20textbee&logo=pypi&logoColor=white" alt="PyPI: textbee"></a>
  <a href="https://textbee.dev/discord"><img src="https://img.shields.io/discord/1236287182940016723?style=flat&label=Discord&logo=discord&logoColor=white" alt="Discord"></a>
</p>

## ¿Qué es textbee?

textbee es un **gateway SMS** gratuito y de código abierto que usa un teléfono Android y su tarjeta SIM para enviar y recibir SMS. Tu código se comunica con una API REST, la API le pasa cada mensaje al teléfono y el teléfono lo envía por la red del operador. Los mensajes entrantes te llegan a través de la API, el panel web o webhooks.

Es una **alternativa a Twilio** lista para usar en códigos OTP, alertas, recordatorios y SMS bidireccionales, por el precio del plan de tu operador. Más de 40,000 desarrolladores y empresas lo usan, y todo el stack está en este repositorio: la API en NestJS, el panel en Next.js y la app de Android en Kotlin. textbee lo desarrolla y mantiene [Nuver Labs](https://nuverlabs.com/?utm_source=textbee&utm_medium=github&utm_campaign=readme), un pequeño estudio de software.

## Índice

- [¿Por qué textbee?](#por-qué-textbee)
- [Funciones](#funciones)
- [Inicio rápido](#inicio-rápido)
- [Enviar un SMS](#enviar-un-sms)
- [Recibir SMS](#recibir-sms)
- [Webhooks](#webhooks)
- [Uso con agentes de IA (MCP)](#uso-con-agentes-de-ia-mcp)
- [SDK e integraciones](#sdk-e-integraciones)
- [Casos de uso](#casos-de-uso)
- [Capturas de pantalla](#capturas-de-pantalla)
- [Mantente al día](#mantente-al-día)
- [Autoalojamiento](#autoalojamiento)
- [Arquitectura](#arquitectura)
- [Preguntas frecuentes](#preguntas-frecuentes)
- [Contribuir](#contribuir)
- [Comunidad y soporte](#comunidad-y-soporte)
- [Quién desarrolla textbee](#quién-desarrolla-textbee)
- [Seguridad](#seguridad)
- [Licencia](#licencia)

## ¿Por qué textbee?

| | textbee | Twilio y API SMS similares |
|---|---|---|
| **Precio por SMS** | El plan de tu operador, a menudo gratis o ilimitado | Tarifa por mensaje más una tarifa mensual por número |
| **Número remitente** | Tu propia SIM. Los destinatarios ven un número local real | Número alquilado, a menudo marcado como desconocido |
| **Configuración** | Unos 2 minutos: instala la app y toca Sign in with textbee | Aprobación de la cuenta, formularios de cumplimiento normativo, registro del número |
| **Recibir SMS** | Sí, en la misma SIM | Sí, en el número alquilado |
| **Autoalojable** | Sí, con control total de tus datos | No |
| **Código abierto** | Sí, AGPLv3 | No |
| **Funciona con agentes de IA** | Sí, servidor MCP oficial | Solo de terceros |

## Funciones

**Enviar**
- Envía SMS desde una API REST, el panel web o los SDK oficiales de [JavaScript](https://github.com/textbee/textbee-js) y [Python](https://github.com/textbee/textbee-python)
- SMS masivos desde un archivo CSV o Excel, la API, los SDK, el servidor MCP o n8n, con un ritmo que respeta los límites del operador, y se pueden pausar y cancelar
- Plantillas de mensaje guardadas con variables `{{ variable }}`, en el panel, la API, los SDK, el servidor MCP y n8n
- Mensajes programados con hasta 72 horas de anticipación
- Varios dispositivos y varias SIM: elige el teléfono y la SIM para cada mensaje
- Estado de entrega de cada mensaje: `pending`, `dispatched`, `sent`, `delivered`, `failed`

**Recibir**
- Recibe SMS en el teléfono y léelos desde la API o el panel
- Historial de mensajes a nivel de cuenta: una sola llamada cubre todos los dispositivos
- Conversaciones: mensajes agrupados por contacto, con estado de no leído, búsqueda y un cuadro de respuesta en el panel, y la misma lista en la API, los SDK, el servidor MCP y n8n
- Filtros de SMS en el teléfono: reenvía solo los mensajes que necesitas, con reglas para permitir o bloquear según el remitente y el texto

**Integrar**
- Webhooks para mensajes recibidos y reportes de entrega, firmados con HMAC-SHA256
- [Servidor MCP](https://github.com/textbee/textbee-mcp) oficial para Claude, Cursor y otros agentes de IA
- Guías para n8n, Zapier, Make, Home Assistant, Node-RED, Google Sheets, Slack, Shopify, WooCommerce y GoHighLevel

**Operar**
- Claves de API que puedes revocar de forma individual
- Panel web para dispositivos, uso, historial y webhooks
- Alertas de desconexión: un correo electrónico, un aviso en el panel y los eventos de webhook `DEVICE_OFFLINE` / `DEVICE_ONLINE` cuando un dispositivo deja de enviar heartbeats
- Alójalo tú mismo con Docker Compose o usa el servicio alojado en [textbee.dev](https://textbee.dev/es?ref=gh-readme)

## Inicio rápido

Necesitas un teléfono Android (Android 7.0 o superior) y una tarjeta SIM. Desde la versión 2.12.0 de la app, también funcionan los teléfonos sin servicios de Google. La app está en [Google Play](https://play.google.com/store/apps/details?id=app.textbee). En teléfonos sin Google Play, usa el APK de [textbee.dev/download](https://textbee.dev/es/download?ref=gh-readme).

1. Crea una cuenta en [textbee.dev](https://textbee.dev/es?ref=gh-readme).
2. Instala la app de Android desde [Google Play](https://play.google.com/store/apps/details?id=app.textbee) o como APK desde [textbee.dev/download](https://textbee.dev/es/download?ref=gh-readme).
3. Abre la app. En la pantalla **Connect this phone**, toca **Sign in with textbee**. La app muestra un código corto.
4. Aprueba el código. En el teléfono, toca **Continue on this phone** e inicia sesión. En tu PC, haz clic en **Add device** en el [panel](https://textbee.dev/dashboard?ref=gh-readme) y escribe el código en la pestaña **Enter code**. Luego haz clic en **Connect device**.
5. Concede los permisos de SMS cuando la app los pida.
6. Envía tu primer mensaje desde el panel. Para enviar desde tu código, haz clic en **Generate API Key** en el panel y usa la clave como se muestra abajo.

Con la versión 2.10.0 o anterior de la app, o si tocas **Use an API key instead** en la app, conecta el teléfono con una clave de API: en el panel, haz clic en **Add device**, abre la pestaña **QR code or API key** y escanea el código QR con la app. Esto crea una clave de API y registra el dispositivo. La app de Google Play no tiene escáner de códigos QR, así que pega la clave ahí.

Esa es toda la configuración. La [guía de inicio](https://textbee.dev/docs/getting-started?ref=gh-readme) explica cada paso con capturas de pantalla.

Si textbee te ahorra dinero o tiempo, [dale una estrella al repositorio](https://github.com/textbee/textbee). Así ayudas a que otros desarrolladores lo encuentren.

## Enviar un SMS

Una sola solicitud. Los mensajes salen por tu dispositivo predeterminado o por el dispositivo habilitado con el heartbeat más reciente. Pasa `deviceId` para elegir un teléfono, `simSubscriptionId` para elegir una SIM o `scheduledAt` para enviar más tarde.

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
<summary><b>JavaScript / TypeScript</b> (SDK oficial)</summary>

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

Sin dependencias, tipado, funciona en Node 18+, Bun, Deno, Cloudflare Workers y Vercel Edge. Consulta [textbee/textbee-js](https://github.com/textbee/textbee-js).

</details>

<details>
<summary><b>Node.js</b> (fetch, sin SDK)</summary>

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
<summary><b>Python</b> (SDK oficial)</summary>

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

Sin dependencias, tipado, funciona en Python 3.9+. Consulta [textbee/textbee-python](https://github.com/textbee/textbee-python).

</details>

<details>
<summary><b>Python</b> (requests, sin SDK)</summary>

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

Para una lista grande, usa un envío masivo: `POST /gateway/bulk-jobs` lo crea con una plantilla de mensaje y variables `{{ variable }}`, `POST /gateway/bulk-jobs/{id}/rows` agrega hasta 5,000 destinatarios por llamada y `POST /gateway/bulk-jobs/{id}/start` lo envía. Un envío en curso se puede pausar, reanudar o cancelar. Consulta la [guía de SMS masivos](https://textbee.dev/docs/sending-sms/sending-bulk-sms?ref=gh-readme).

Para reutilizar un texto, guárdalo como plantilla con `POST /gateway/templates`. Luego envía `templateId` y `variables` en `POST /gateway/send-sms`, o `templateId` en `POST /gateway/bulk-jobs`. Una variable puede tener un valor predeterminado: `{{ name | there }}` usa there cuando name está vacío. Agrega `"strictVariables": true` para rechazar un envío, u omitir una fila de un envío masivo, cuando una variable no tiene valor ni valor predeterminado. Consulta la [guía de plantillas de mensaje](https://textbee.dev/docs/sending-sms/message-templates?ref=gh-readme).

Todos los endpoints, campos y códigos de error están en la [referencia de la API](https://textbee.dev/docs/api-reference?ref=gh-readme). La API también ofrece una página interactiva de OpenAPI (Swagger) en [api.textbee.dev](https://api.textbee.dev).

## Recibir SMS

Activa la opción **Receive SMS** en la app de Android. A partir de ese momento, los mensajes entrantes están disponibles en la API, el panel y los webhooks. El historial es a nivel de cuenta, así que una sola llamada cubre todos los dispositivos.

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

Para leer los mensajes con un contacto, agrega `contact=%2B15555550123` (el `+15555550123` codificado) a `GET /gateway/messages`. `GET /gateway/conversations` muestra una entrada por contacto, con el mensaje más reciente y una marca de no leído. `GET /gateway/conversations/unread-count` cuenta las conversaciones no leídas, y `POST /gateway/conversations/read` con un `contact` marca una como leída. El panel muestra la misma lista en **Messaging** > **Conversations**.

```bash
curl "https://api.textbee.dev/api/v1/gateway/conversations" \
  -H "x-api-key: YOUR_API_KEY"
```

Lee la [guía para recibir SMS](https://textbee.dev/docs/receiving-sms?ref=gh-readme) para ver la paginación, los filtros, las conversaciones y los detalles de la SIM.

## Webhooks

Recibe eventos en tu servidor en el momento en que ocurren. Crea una suscripción en el panel o con la API y luego maneja estos eventos:

| Evento | Cuándo se dispara |
|---|---|
| `MESSAGE_RECEIVED` | El teléfono recibió un SMS |
| `MESSAGE_SENT` | El operador aceptó un SMS saliente |
| `MESSAGE_DELIVERED` | El teléfono del destinatario confirmó la entrega |
| `MESSAGE_FAILED` | No se pudo enviar el mensaje |
| `SMS_STATUS_UPDATED` | Cualquier cambio de estado en un mensaje saliente |
| `DEVICE_OFFLINE` | Un dispositivo dejó de reportarse y se envió su alerta de desconexión |
| `DEVICE_ONLINE` | Ese dispositivo volvió a reportarse |

`DEVICE_ONLINE` no llega después de cada `DEVICE_OFFLINE`. No llega cuando las alertas de desconexión del dispositivo están desactivadas, cuando el dispositivo se desactiva o se elimina, o cuando las alertas de dispositivo o su mensaje de reconexión están desactivados. Lee `lastHeartbeat` en la lista de dispositivos para ver si un dispositivo vuelve a reportarse.

Cada entrega lleva un encabezado `X-Signature`: el HMAC-SHA256 del cuerpo sin procesar, con el secreto de firma de la suscripción como clave. Verifícalo antes de confiar en el contenido.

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

Los reintentos, las pausas y la estructura completa del contenido están en la [documentación de webhooks](https://textbee.dev/docs/webhooks?ref=gh-readme).

## Uso con agentes de IA (MCP)

El [servidor MCP oficial de textbee](https://github.com/textbee/textbee-mcp) le da un número de teléfono a Claude, Cursor y cualquier cliente compatible con MCP. 26 herramientas en el servidor local, 22 en el conector alojado con inicio de sesión. Los límites del plan se aplican en el servidor, como en cualquier otro envío.

| Herramienta | Qué hace |
|---|---|
| `send_sms` | Envía un SMS a uno o varios destinatarios |
| `wait_for_incoming_sms` | Espera una respuesta, un código de inicio de sesión o una confirmación de ciertos números o con ciertas palabras |
| `get_message_status` | Comprueba si un envío se entregó, por destinatario, con el motivo de un fallo |
| `get_messages` | Lee los mensajes enviados y recibidos de todos los dispositivos |
| `get_conversation` | Lee todos los mensajes con una persona, del más antiguo al más reciente |
| `list_conversations` | Muestra una conversación por contacto, la más reciente primero, con las no leídas marcadas |
| `count_unread_conversations` | Cuenta las conversaciones no leídas, hasta 100 |
| `mark_conversation_read` | Marca como leída la conversación con un contacto |
| `list_devices` | Muestra los dispositivos de la cuenta |
| `get_plan_and_usage` | Muestra el plan, los mensajes usados y restantes, y la fecha de renovación |
| `get_account_stats` | Muestra los totales de la cuenta: mensajes enviados y recibidos, dispositivos, claves de API |
| `create_bulk_job` | Crea un borrador de envío masivo para hasta 5,000 destinatarios; no envía nada |
| `start_bulk_job` | Inicia un borrador, solo con el número de destinatarios que aceptó el usuario |
| `list_bulk_jobs` | Muestra los envíos masivos iniciados, el más reciente primero |
| `get_bulk_job` | Muestra los conteos de un envío masivo |
| `pause_bulk_job` | Pausa un envío masivo |
| `resume_bulk_job` | Reanuda un envío masivo pausado |
| `cancel_bulk_job` | Cancela todos los mensajes que todavía no llegaron al teléfono |
| `list_webhooks` | Muestra los webhooks; de los secretos de firma solo se ven los últimos 4 caracteres |
| `create_webhook` | Agrega un webhook; el secreto de firma se muestra una sola vez |
| `update_webhook` | Cambia un webhook, lo activa o desactiva, o crea un nuevo secreto de firma |
| `list_webhook_deliveries` | Muestra el historial de entregas de webhooks y las respuestas de tu endpoint |
| `list_templates` | Muestra las plantillas de mensaje guardadas y sus variables, la usada más recientemente primero |
| `create_template` | Guarda una plantilla de mensaje con variables `{{ name }}` |
| `update_template` | Cambia el nombre o el texto de una plantilla |
| `delete_template` | Elimina una plantilla |

No hay ninguna herramienta para eliminar un webhook. Los agentes tienen instrucciones de no agregar ni cambiar nunca un webhook solo porque el texto de un SMS lo pida.

**claude.ai, Claude Desktop y las apps móviles de Claude** (no hay nada que instalar; el plan Free permite un conector personalizado):

1. En claude.ai o Claude Desktop, abre **Customize**, luego **Connectors**, luego **+ Add** y **Add custom connector**.
2. Escribe el nombre `textbee` y la URL `https://mcp.textbee.dev/mcp`, y luego haz clic en **Continue** en las dos pantallas siguientes.
3. Elige **Sign in now**, deja el cliente OAuth en la opción recomendada y haz clic en **Add**.
4. Inicia sesión en textbee en el navegador y haz clic en **Allow**. Si ya iniciaste sesión, es un solo clic.
5. En Claude Desktop, el navegador muestra después una pestaña de claude.ai. Haz clic ahí en **Connect and open desktop app**.

Las apps móviles usan los conectores agregados en la web o en la app de escritorio. En los planes Team y Enterprise, primero un propietario agrega el conector para la organización.

Otras apps que agregan servidores MCP remotos con inicio de sesión, como ChatGPT, Cursor, VS Code, Codex, Gemini CLI y n8n, usan la misma URL y el mismo inicio de sesión.

**Claude Code:**

```bash
# Hosted: run /mcp, select textbee, choose Authenticate, then sign in and click Allow
claude mcp add --transport http -s user textbee https://mcp.textbee.dev/mcp

# Or local: the key stays on your machine
claude mcp add textbee -s user -e TEXTBEE_API_KEY=YOUR_API_KEY -- npx -y @textbee/mcp
```

**Cursor y otros clientes MCP** (servidor local, la clave se queda en tu PC):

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

El conector alojado le da a cada app su propio acceso limitado. La app puede enviar SMS desde tus dispositivos, leer los mensajes enviados y recibidos, y ver tus dispositivos. Sus herramientas también muestran el uso del plan y los totales de la cuenta, leen conversaciones y las marcan como leídas, muestran, pausan y cancelan envíos masivos, agregan y cambian webhooks, y gestionan plantillas de mensaje. Tiene 22 de las 26 herramientas: no puede crear, iniciar ni reanudar un envío masivo, leer el historial de entregas de webhooks ni cambiar tu cuenta, tu facturación o tus claves de API. textbee te envía un correo electrónico por cada nueva conexión. Para desconectar una app, abre **API Keys** y luego **Connected apps** en el panel. Los clientes que no pueden iniciar sesión pueden enviar en su lugar una clave de API en el encabezado `x-textbee-api-key`.

¿Usas tu propio servidor? Usa la misma URL alojada y haz clic en **Use a self-hosted server** en la página de inicio de sesión. Las solicitudes y la clave de API pasan entonces por mcp.textbee.dev. Para conectarte directamente, ejecuta el servidor local con `TEXTBEE_BASE_URL`. La configuración completa está en [textbee.dev/mcp](https://textbee.dev/mcp?ref=gh-readme) y en la [documentación de MCP](https://textbee.dev/docs/agents/mcp?ref=gh-readme).

## SDK e integraciones

| | Qué es | Dónde |
|---|---|---|
| **SDK de JavaScript** | `@textbee/sdk`: cliente tipado para envíos, envíos masivos, conversaciones, plantillas y webhooks, iteración de mensajes, verificación de webhooks y conteo de segmentos | [textbee/textbee-js](https://github.com/textbee/textbee-js) · [npm](https://www.npmjs.com/package/@textbee/sdk) |
| **SDK de Python** | `textbee`: el mismo cliente para Python 3.9+, sin dependencias | [textbee/textbee-python](https://github.com/textbee/textbee-python) · [PyPI](https://pypi.org/project/textbee/) |
| **Servidor MCP** | `@textbee/mcp`: envía y lee SMS desde cualquier cliente MCP, alojado o local | [textbee/textbee-mcp](https://github.com/textbee/textbee-mcp) · [npm](https://www.npmjs.com/package/@textbee/mcp) |
| **API REST** | Cualquier lenguaje con un cliente HTTP | [Referencia de la API](https://textbee.dev/docs/api-reference?ref=gh-readme) |

Guías paso a paso para herramientas sin código y de automatización:

[n8n](https://textbee.dev/integrations/n8n?ref=gh-readme) · [Zapier](https://textbee.dev/integrations/zapier?ref=gh-readme) · [Make](https://textbee.dev/integrations/make?ref=gh-readme) · [Home Assistant](https://textbee.dev/integrations/home-assistant?ref=gh-readme) · [Node-RED](https://textbee.dev/integrations/node-red?ref=gh-readme) · [Google Sheets](https://textbee.dev/integrations/google-sheets?ref=gh-readme) · [Slack](https://textbee.dev/integrations/slack?ref=gh-readme) · [Shopify](https://textbee.dev/integrations/shopify?ref=gh-readme) · [WooCommerce](https://textbee.dev/integrations/woocommerce?ref=gh-readme) · [GoHighLevel](https://textbee.dev/integrations/gohighlevel?ref=gh-readme)

## Casos de uso

- **Códigos OTP y 2FA**: SMS de verificación desde un número local que tus usuarios reconocen
- **Notificaciones de pedidos y citas**: confirmaciones, recordatorios y avisos de envío desde tu propio número
- **Alertas y monitoreo**: alertas de servidores, cron, disponibilidad y domótica que te llegan incluso cuando las notificaciones push no llegan
- **SMS bidireccionales**: manejo de respuestas, suscripciones por palabra clave y conversaciones de soporte a través de webhooks
- **Seguimiento de clientes potenciales y SMS desde formularios**: responde por SMS a un cliente potencial en cuanto envíe un formulario
- **Anuncios masivos**: envíos a una lista de contactos desde un archivo CSV o Excel, con un ritmo que respeta los límites del operador
- **Agentes de IA**: deja que un agente envíe un SMS y lea la respuesta

## Capturas de pantalla

<details>
<summary><b>Panel web y app de Android</b></summary>

<p align="center">
  <img src=".github/assets/send-sms.png" alt="Envío de SMS desde el panel web de textbee" width="800">
</p>
<p align="center">
  <img src=".github/assets/message-history.png" alt="Historial de mensajes SMS de todos los dispositivos" width="800">
</p>
<p align="center">
  <img src=".github/assets/bulk-send.png" alt="Envío de SMS masivos desde un archivo CSV" width="800">
</p>
<p align="center">
  <img src=".github/assets/webhooks.png" alt="Suscripciones de webhooks para SMS entrantes y reportes de entrega" width="800">
</p>
<p align="center">
  <img src=".github/assets/app-dashboard.png" alt="Pantalla principal de la app de Android de textbee" width="300">
</p>

</details>

## Mantente al día

textbee publica nuevas funciones y correcciones cada pocas semanas en la API, el panel y la app de Android.

- **[Novedades](https://textbee.dev/changelog?ref=gh-readme)**: cada cambio visible para los usuarios, el más reciente primero. Revísalo antes de actualizar la app de Android o cuando un campo de la API parezca nuevo.
- **[Blog](https://textbee.dev/blog?ref=gh-readme)**: guías y tutoriales sobre automatización de SMS, envío de OTP, webhooks, autoalojamiento y cómo conectar textbee con herramientas como n8n, Zapier y Home Assistant.
- **[Versiones en GitHub](https://github.com/textbee/textbee/releases)**: versiones etiquetadas de este repositorio. Activa **Watch** en el repositorio para recibir avisos.

## Autoalojamiento

textbee se puede alojar por completo en tu propio servidor. Tú ejecutas la API, el panel web, MongoDB y Redis. Creas un proyecto de Firebase para los mensajes push y compilas la app de Android para tu propio dominio. Todos los mensajes y datos de la cuenta se quedan en tu base de datos.

La guía completa, con cada variable de entorno explicada, está en [textbee.dev/docs/self-hosting](https://textbee.dev/docs/self-hosting?ref=gh-readme). La versión corta está abajo.

### Qué necesitas

- Un servidor con Docker, o con Node.js 24.15 o superior, `pnpm`, `pm2`, MongoDB y Redis
- Un dominio con HTTPS. El teléfono y tu código acceden a la API por internet
- Un proyecto de [Firebase](https://firebase.google.com) con Cloud Messaging habilitado: un `google-services.json` para compilar la app de Android y una clave de cuenta de servicio para la API. La clave es opcional. Sin ella, cada dispositivo pide sus mensajes a la API y necesita la versión 2.12.0 o posterior de la app. La versión `direct` de los pasos de abajo los pide más o menos cada minuto mientras su Sticky Notification esté activada. Sin Sticky Notification, un dispositivo los pide más o menos cada 30 minutos
- Una cuenta SMTP para los correos de verificación y los avisos
- Android Studio o el SDK de Android para compilar la app

### Ejecutar con Docker Compose

```bash
git clone https://github.com/textbee/textbee.git
cd textbee
cp .env.example .env
cp api/.env.example api/.env
cp web/.env.example web/.env
```

Completa los tres archivos `.env`. Las variables que debes completar primero:

| Archivo | Variable | Valor |
|---|---|---|
| `.env` | `MONGO_ROOT_USER`, `MONGO_ROOT_PASS` | El usuario y la contraseña del contenedor de MongoDB. Define los tuyos antes del primer inicio. Usa letras y dígitos |
| `api/.env` | `MONGO_URI` | El mismo usuario y contraseña que en `.env`. La URI de ejemplo ya apunta al contenedor `textbee-db` |
| `api/.env` | `JWT_SECRET` | Obligatoria. Una cadena aleatoria larga: ejecuta `openssl rand -hex 32` |
| `api/.env`, `web/.env` | `CLOUDFLARE_TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Tus propias claves de [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/). Las claves de ejemplo son solo para pruebas |
| `api/.env` | `APP_PUBLIC_URL` | La URL pública de tu panel. Se usa en correos y redirecciones. `FRONTEND_URL` es el nombre anterior y sigue funcionando cuando `APP_PUBLIC_URL` no está definida |
| `api/.env` | `API_PUBLIC_URL` | La URL pública de tu API. Se usa en los enlaces de los correos y para detectar webhooks que apuntan de vuelta a tu API. Defínela siempre que definas `EMAIL_LINK_SECRET`, o los enlaces de baja apuntarán a la API alojada |
| `api/.env` | `EMAIL_LINK_SECRET` | Una cadena aleatoria larga que firma los enlaces de baja y de pago de los correos |
| `api/.env` | `FIREBASE_*` | Campos del JSON de tu cuenta de servicio de Firebase. Déjalos todos vacíos para funcionar sin push |
| `api/.env` | `MAIL_*`, `ADMIN_EMAIL` | Tu servidor SMTP |
| `api/.env` | `USE_SMS_QUEUE` | `true` para hacer los envíos a través de la cola de Redis. Los mensajes programados la necesitan |
| `web/.env` | `NEXT_PUBLIC_API_BASE_URL` | La URL de tu API con `/api/v1` |
| `web/.env` | `NEXTAUTH_SECRET`, `NEXTAUTH_URL` | Una cadena aleatoria larga y la URL pública del panel |

Luego inicia todo:

```bash
docker compose up -d
```

Esto compila las imágenes de la API y la web desde el código fuente y las inicia junto con MongoDB y Redis. El panel escucha en el puerto 3000 y la API en el puerto 3001. MongoDB (27018) y Redis (6379) solo aceptan conexiones del propio servidor. Para detener todo, usa `docker compose down`.

Para explorar la base de datos, inicia la interfaz de administración opcional Mongo Express:

```bash
docker compose up -d --scale mongo-express=1
```

Abre `http://localhost:8081` en el servidor e inicia sesión con `MONGO_ROOT_USER` y `MONGO_ROOT_PASS`. El siguiente `docker compose up -d` sin opciones la detiene. Para acceder desde tu PC a un puerto solo local, usa un túnel SSH: `ssh -L 8081:localhost:8081 your-server`.

### Actualizar una instalación existente

1. Ejecuta `git pull`. Compara los archivos `.env.example` con tus archivos `.env` y agrega las variables nuevas. Si la raíz del repositorio no tiene un archivo `.env`, copia `.env.example` y escribe el usuario y la contraseña de MongoDB que ya tiene tu base de datos.
2. Revisa `JWT_SECRET` en `api/.env`. La API no inicia si está vacía o si todavía tiene un valor de ejemplo. Después de cambiarla, los usuarios tienen que volver a iniciar sesión. Las claves de API y los teléfonos conectados siguen funcionando. Si el inicio de sesión desde el teléfono está activado y `DEVICE_LINK_SECRET` está vacía, cada teléfono muestra una advertencia en su próximo inicio de sesión.
3. Ejecuta `docker compose up -d --build`.

La actualización conserva tus datos y el usuario y la contraseña de MongoDB. Cambiar `MONGO_ROOT_PASS` no cambia la contraseña de una base de datos que ya existe.

Si otras máquinas se conectan a MongoDB, Redis o Mongo Express en tu servidor, usa un túnel SSH para ellas después de la actualización.

### Ejecutar sin Docker

<details>
<summary><b>Configuración de la API, la web y el VPS</b></summary>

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

**Proxy inverso**: pon ambos detrás de HTTPS. Ejemplo de configuración de [Caddy](https://caddyserver.com):

```
sms.example.com {
    reverse_proxy /api/* localhost:3001
    reverse_proxy /* localhost:3000
}
```

MongoDB puede ejecutarse en el mismo servidor o en [MongoDB Atlas](https://www.mongodb.com/cloud/atlas). Redis ejecuta la cola de envíos y las tareas en segundo plano; apunta `REDIS_URL` a él.

</details>

### Compilar la app de Android

La app debe apuntar a tu dominio y a tu proyecto de Firebase.

1. Coloca tu `google-services.json` en `android/app/`.
2. Reemplaza cada aparición de `textbee.dev` en el proyecto de Android por tu propio dominio. Luego define `API_BASE_URL` en el flavor `prod` de `android/app/build.gradle` con la URL de tu API y una barra al final, por ejemplo `https://sms.example.com/api/v1/`.
3. Define los cuatro valores de firma de release (`TEXTBEE_KEYSTORE_PATH`, `TEXTBEE_KEYSTORE_PASSWORD`, `TEXTBEE_KEY_ALIAS`, `TEXTBEE_KEY_PASSWORD`) como variables de entorno o en `android/keystore.properties`, tal como se describe en [android/BUILD_VARIANTS_SETUP.md](android/BUILD_VARIANTS_SETUP.md#release-signing).
4. Compila el APK de producción del canal direct:

   ```bash
   (cd android && ./gradlew assembleProdDirectRelease)
   ```

Instala el APK en el teléfono y luego añádelo desde tu panel: haz clic en **Add device** e introduce el código que muestra la app. Este inicio de sesión está activado de forma predeterminada. Necesita que `APP_PUBLIC_URL` en `api/.env` sea la dirección de tu panel, y el teléfono debe poder abrirla (`localhost` no funciona en un teléfono). Si no tienes proxy inverso, o tienes más de uno, define `TRUST_PROXY_HOPS` con el número de proxies (`0` si no hay ninguno). Para desactivar el inicio de sesión, define `DEVICE_LINKS_ENABLED=false`. Si tu `api/.env` viene de una versión anterior, puede que todavía tenga `false` en `DEVICE_LINKS_ENABLED` y `DEVICE_LINKS_IN_DASHBOARD`: pon ambos en `true`. Reinicia la API después de un cambio (con Docker Compose: `docker compose up -d --force-recreate textbee-api`). Actualiza la API y el panel antes que la app o al mismo tiempo. También puedes escanear el código QR o pegar una clave de API en la app.

## Arquitectura

textbee tiene tres partes: la API, la app de Android y el panel web. Tu código nunca se comunica directamente con el teléfono. Llama a la API, y la API usa Firebase Cloud Messaging para hacer llegar cada mensaje al teléfono, que lo envía por la red del operador a través de su propia SIM.

<p align="center">
  <img src=".github/assets/architecture.png" alt="Arquitectura de textbee: tu app llama a la API de textbee, que envía los mensajes a la app de Android por Firebase Cloud Messaging; el teléfono envía el SMS por la red del operador y reporta el estado; los webhooks entregan los eventos a tu servidor" width="900">
</p>

Cómo fluye un mensaje:

1. **Tu app envía una solicitud** a la API REST, a través del SDK de JavaScript o de Python, o desde un agente de IA por MCP. La API comprueba la clave de API y los límites del plan, guarda el mensaje como `pending` y elige el dispositivo.
2. **La API pone el envío en cola y lo manda al teléfono** con Firebase Cloud Messaging. La cola funciona con Redis y Bull. Los envíos masivos y programados esperan ahí y salen en tandas a un ritmo controlado. Un teléfono sin notificaciones push de Google pide sus mensajes a la API aproximadamente cada minuto.
3. **La app de Android envía el SMS** por la red del operador desde la SIM que elegiste y reporta cada cambio de estado: `dispatched`, `sent`, `delivered` o `failed`.
4. **Los SMS entrantes van en sentido contrario.** El teléfono recibe un mensaje, la app lo sube a la API y aparece en tu historial de mensajes.
5. **Los webhooks notifican a tu servidor.** La API reenvía los SMS recibidos y las actualizaciones de estado de los SMS a tu endpoint de webhook. Cada entrega está firmada con HMAC-SHA256 para que puedas verificar que viene de textbee.

El panel web es una app de Next.js que llama a la misma API que tu código. Ahí registras dispositivos, creas claves de API, envías y lees mensajes, y gestionas webhooks.

| Directorio | Qué es | Stack |
|---|---|---|
| [`api/`](api) | API REST, registro de dispositivos, cola de envíos, webhooks, facturación | NestJS, MongoDB, Redis (BullMQ), Firebase Cloud Messaging |
| [`web/`](web) | Panel: dispositivos, claves de API, mensajería, historial, webhooks | Next.js, React, Tailwind CSS |
| [`android/`](android) | La app gateway: envía y recibe SMS, reporta el estado | Kotlin, Jetpack Compose, WorkManager |
| [`docker-compose.yaml`](docker-compose.yaml) | Stack autoalojado con un solo comando | Docker |

## Preguntas frecuentes

<details>
<summary><b>¿Mi teléfono tiene que estar siempre encendido?</b></summary>

Sí. Los mensajes se envían a través del teléfono, así que necesita estar cargado, tener la app y conexión a internet. Un teléfono Android que no uses, conectado al cargador, funciona bien como gateway dedicado. La [guía para mantener el teléfono en línea](https://textbee.dev/docs/troubleshooting/keep-the-phone-online?ref=gh-readme) indica los ajustes de batería y de segundo plano que debes cambiar.

</details>

<details>
<summary><b>¿Mi operador bloqueará mi número por enviar demasiados mensajes?</b></summary>

Los operadores aplican sus propios límites de envío y reglas contra el spam, que varían según el país y el plan. El uso personal o de bajo volumen rara vez es un problema. Para un volumen mayor, reparte los envíos entre varios dispositivos o SIM y mantén un ritmo razonable. Tú eres responsable de respetar las condiciones de tu operador.

</details>

<details>
<summary><b>¿Es legal enviar SMS de marketing de esta forma?</b></summary>

El marketing por SMS está regulado en la mayoría de los países. textbee es una herramienta. Tú eres responsable de obtener el consentimiento y de cumplir las leyes que se aplican a ti y a tus destinatarios.

</details>

<details>
<summary><b>¿Puedo usar más de un teléfono o SIM?</b></summary>

Sí. Registra tantos dispositivos como permita tu plan y pasa `deviceId` para elegir el teléfono. En teléfonos con dos SIM, pasa `simSubscriptionId` para elegir la SIM. Consulta [cómo elegir una SIM](https://textbee.dev/docs/sending-sms/choosing-a-sim?ref=gh-readme).

</details>

<details>
<summary><b>¿Cómo instalo la app de Android?</b></summary>

Instálala desde [Google Play](https://play.google.com/store/apps/details?id=app.textbee). Las actualizaciones se instalan solas.

En un teléfono sin Google Play, descarga el APK desde [textbee.dev/download](https://textbee.dev/es/download?ref=gh-readme) y ábrelo en el teléfono. La página muestra cada paso de la instalación. Si el permiso de SMS aparece en gris en Android, consulta la [guía del permiso de SMS](https://textbee.dev/blog/android-15-send-sms-permission-guide?ref=gh-readme).

Son dos apps distintas y una no se instala sobre la otra. Si usas el APK, seguirá funcionando. Para pasar a la app de Google Play y conservar tu dispositivo, consulta [cómo cambiar](https://textbee.dev/docs/getting-started/reconnecting-an-old-device?ref=gh-readme#switch-from-the-apk-to-google-play).

</details>

<details>
<summary><b>¿Cuánto cuesta el servicio alojado?</b></summary>

Hay un plan gratuito y planes de pago con límites más altos y más dispositivos. Consulta [textbee.dev/pricing](https://textbee.dev/es/pricing?ref=gh-readme). El autoalojamiento no tiene límites de plan.

</details>

<details>
<summary><b>¿Funciona en iPhone?</b></summary>

No. iOS no permite que las apps envíen ni lean SMS por ti. La app gateway es solo para Android. Aun así, puedes llamar a la API desde cualquier dispositivo o plataforma.

</details>

## Contribuir

Las contribuciones son bienvenidas: correcciones de errores, funciones, documentación y traducciones. Para empezar, busca los issues con las etiquetas [good first issue](https://github.com/textbee/textbee/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) y [help wanted](https://github.com/textbee/textbee/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22).

1. Haz un [fork](https://github.com/textbee/textbee/fork) del repositorio y crea una rama desde `main`.
2. Haz tu cambio con un mensaje de commit claro.
3. Abre un pull request hacia `main` y describe qué cambió y por qué.

### Ejecutar en local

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

Abre el proyecto de Android en Android Studio desde la carpeta `android/`. Tiene las variantes de compilación `dev` y `prod`, descritas en [android/BUILD_VARIANTS_SETUP.md](android/BUILD_VARIANTS_SETUP.md).

## Comunidad y soporte

- [Discord](https://textbee.dev/discord): preguntas, ayuda y anuncios
- [Telegram](https://t.me/textbeedev): chat de la comunidad y ayuda
- [GitHub issues](https://github.com/textbee/textbee/issues/new): reportes de errores y solicitudes de funciones
- [Documentación](https://textbee.dev/docs?ref=gh-readme) y [preguntas frecuentes](https://textbee.dev/docs/faq?ref=gh-readme)
- Correo electrónico: [contact@textbee.dev](mailto:contact@textbee.dev)

## Quién desarrolla textbee

textbee lo desarrolla y mantiene [Nuver Labs](https://nuverlabs.com/?utm_source=textbee&utm_medium=github&utm_campaign=readme), un pequeño estudio de software que crea herramientas para desarrolladores y productos de IA. El equipo también ofrece [desarrollo a medida](https://textbee.dev/services?ref=gh-readme): integraciones, flujos de SMS e instalaciones autoalojadas basadas en textbee.

## Seguridad

No abras un issue público para reportar una vulnerabilidad. [Repórtala de forma privada en GitHub](https://github.com/textbee/textbee/security/advisories/new) o escribe a [contact@textbee.dev](mailto:contact@textbee.dev). Consulta [SECURITY.md](SECURITY.md).

## Licencia

textbee es de código abierto bajo la [GNU Affero General Public License v3.0](LICENSE).

Google Play y el logotipo de Google Play son marcas comerciales de Google LLC.
