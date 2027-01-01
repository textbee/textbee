<!-- Translated from README.md on 2026-12-18. When README.md changes, update this file. -->
<p align="center">
  <a href="https://textbee.dev/pt?ref=gh-readme">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/assets/readme-banner-dark.png">
      <img src=".github/assets/readme-banner-light.png" alt="textbee: seu celular Android agora é um gateway SMS" width="900">
    </picture>
  </a>
</p>

<h1 align="center">textbee: gateway SMS de código aberto para Android</h1>

<p align="center">
  Transforme um celular Android em uma API de SMS. Envie e receba mensagens de texto pelos seus apps, scripts e agentes de IA via REST, webhooks e MCP.<br>
  Sem conta na Twilio, sem número alugado, sem taxa por mensagem. Hospede você mesmo ou use a versão hospedada, com plano gratuito.
</p>

<p align="center">
  <a href="https://textbee.dev/pt?ref=gh-readme"><b>Site</b></a> ·
  <a href="https://textbee.dev/docs?ref=gh-readme"><b>Documentação</b></a> ·
  <a href="https://textbee.dev/docs/api-reference?ref=gh-readme"><b>Referência da API</b></a> ·
  <a href="https://textbee.dev/pt/download?ref=gh-readme"><b>Baixar o app</b></a> ·
  <a href="https://textbee.dev/discord"><b>Discord</b></a> ·
  <a href="https://t.me/textbeedev"><b>Telegram</b></a> ·
  <a href="#hospedagem-própria"><b>Hospedagem própria</b></a>
</p>

<p align="center">
  <a href="https://play.google.com/store/apps/details?id=app.textbee"><img src=".github/assets/google-play/pt-BR.png" alt="Disponível no Google Play" height="50"></a>
</p>

<p align="center">
  <a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.es.md">Español</a> · <b>Português (Brasil)</b> · <a href="README.fr.md">Français</a> · <a href="README.de.md">Deutsch</a> · <a href="README.pl.md">Polski</a>
</p>
<p align="center"><sub>Esta é uma tradução do README em inglês. Se os dois forem diferentes, o README em inglês é o correto.</sub></p>

<p align="center">
  <a href="https://github.com/textbee/textbee"><img src="https://img.shields.io/github/stars/textbee/textbee?style=flat&logo=github&color=f97316" alt="Estrelas no GitHub"></a>
  <a href="https://github.com/textbee/textbee/releases"><img src="https://img.shields.io/github/v/release/textbee/textbee?style=flat&color=f97316" alt="Versão mais recente"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/textbee/textbee?style=flat" alt="Licença AGPLv3"></a>
  <a href="https://github.com/textbee/textbee/actions/workflows/api.yaml"><img src="https://github.com/textbee/textbee/actions/workflows/api.yaml/badge.svg" alt="Build da API"></a>
  <a href="https://github.com/textbee/textbee/actions/workflows/web.yaml"><img src="https://github.com/textbee/textbee/actions/workflows/web.yaml/badge.svg" alt="Build do painel web"></a>
  <a href="https://github.com/textbee/textbee/actions/workflows/android.yaml"><img src="https://github.com/textbee/textbee/actions/workflows/android.yaml/badge.svg" alt="Build do Android"></a>
  <a href="https://www.npmjs.com/package/@textbee/sdk"><img src="https://img.shields.io/npm/v/@textbee/sdk?style=flat&label=%40textbee%2Fsdk&logo=npm" alt="npm: @textbee/sdk"></a>
  <a href="https://pypi.org/project/textbee/"><img src="https://img.shields.io/pypi/v/textbee?style=flat&label=pypi%3A%20textbee&logo=pypi&logoColor=white" alt="PyPI: textbee"></a>
  <a href="https://textbee.dev/discord"><img src="https://img.shields.io/discord/1236287182940016723?style=flat&label=Discord&logo=discord&logoColor=white" alt="Discord"></a>
</p>

## O que é o textbee?

O textbee é um **gateway SMS** gratuito e de código aberto que usa um celular Android e o cartão SIM dele para enviar e receber SMS. Seu código se comunica com uma API REST, a API envia cada mensagem para o celular, e o celular a envia pela rede da operadora. As mensagens recebidas voltam para você pela API, pelo painel web ou por webhooks.

É uma **alternativa à Twilio** que você pode usar direto no lugar dela para códigos OTP, alertas, lembretes e SMS bidirecional, pelo custo do seu plano de celular. Mais de 50.000 desenvolvedores e empresas usam o textbee, e todo o código está neste repositório: a API em NestJS, o painel em Next.js e o app Android em Kotlin. O textbee é desenvolvido e mantido pela [Nuver Labs](https://nuverlabs.com/?utm_source=textbee&utm_medium=github&utm_campaign=readme), um pequeno estúdio de software.

## Sumário

- [Por que o textbee?](#por-que-o-textbee)
- [Funcionalidades](#funcionalidades)
- [Início rápido](#início-rápido)
- [Enviar um SMS](#enviar-um-sms)
- [Receber SMS](#receber-sms)
- [Webhooks](#webhooks)
- [Uso com agentes de IA (MCP)](#uso-com-agentes-de-ia-mcp)
- [SDKs e integrações](#sdks-e-integrações)
- [Casos de uso](#casos-de-uso)
- [Capturas de tela](#capturas-de-tela)
- [Acompanhe as novidades](#acompanhe-as-novidades)
- [Hospedagem própria](#hospedagem-própria)
- [Arquitetura](#arquitetura)
- [Perguntas frequentes](#perguntas-frequentes)
- [Como contribuir](#como-contribuir)
- [Comunidade e suporte](#comunidade-e-suporte)
- [Quem desenvolve o textbee](#quem-desenvolve-o-textbee)
- [Segurança](#segurança)
- [Licença](#licença)

## Por que o textbee?

| | textbee | Twilio e APIs de SMS parecidas |
|---|---|---|
| **Custo por SMS** | Seu plano de celular, muitas vezes grátis ou ilimitado | Taxa por mensagem mais uma taxa mensal pelo número |
| **Número do remetente** | Seu próprio SIM. Os destinatários veem um número local real | Número alugado, muitas vezes marcado como desconhecido |
| **Configuração** | Cerca de 2 minutos: instale o app e toque em “Sign in with textbee” | Aprovação da conta, formulários de conformidade, registro do número |
| **Receber SMS** | Sim, no mesmo SIM | Sim, no número alugado |
| **Auto-hospedável** | Sim, controle total dos seus dados | Não |
| **Código aberto** | Sim, AGPLv3 | Não |
| **Funciona com agentes de IA** | Sim, servidor MCP oficial | Só de terceiros |

## Funcionalidades

**Enviar**
- Envie SMS por uma API REST, pelo painel web ou pelos SDKs oficiais de [JavaScript](https://github.com/textbee/textbee-js) e de [Python](https://github.com/textbee/textbee-python)
- SMS em massa a partir de upload de CSV ou Excel, da API, dos SDKs, do servidor MCP ou do n8n, em ritmo controlado para respeitar os limites da operadora, com pausa e cancelamento
- Modelos de mensagem salvos com variáveis `{{ variable }}`, no painel, na API, nos SDKs, no servidor MCP e no n8n
- Mensagens agendadas com até 72 horas de antecedência
- Vários dispositivos e vários cartões SIM: escolha o celular e o SIM de cada mensagem
- Status de entrega de cada mensagem: `pending`, `dispatched`, `sent`, `delivered`, `failed`

**Receber**
- Receba SMS no celular e leia as mensagens pela API ou pelo painel
- Histórico de mensagens da conta inteira: uma chamada cobre todos os dispositivos
- Conversas: mensagens agrupadas por contato, com marcação de não lida, busca e campo de resposta no painel, e a mesma lista na API, nos SDKs, no servidor MCP e no n8n
- Filtros de SMS no celular: encaminhe só as mensagens de que você precisa, com regras de permissão ou de bloqueio por remetente e por texto

**Integrar**
- Webhooks para mensagens recebidas e relatórios de entrega, assinados com HMAC-SHA256
- [Servidor MCP](https://github.com/textbee/textbee-mcp) oficial para Claude, Cursor e outros agentes de IA
- Guias para n8n, Zapier, Make, Home Assistant, Node-RED, Google Sheets, Slack, Shopify, WooCommerce e GoHighLevel

**Operar**
- Chaves de API com revogação individual
- Painel web para dispositivos, uso, histórico e webhooks
- Alertas de dispositivo offline: um e-mail, um aviso no painel e os eventos de webhook `DEVICE_OFFLINE` / `DEVICE_ONLINE` quando um dispositivo para de enviar heartbeats
- Hospede você mesmo com Docker Compose, ou use o serviço hospedado em [textbee.dev](https://textbee.dev/pt?ref=gh-readme)

## Início rápido

Você precisa de um celular Android (Android 7.0 ou superior) e de um cartão SIM. A partir da versão 2.12.0 do app, celulares sem os serviços do Google também funcionam. O app está no [Google Play](https://play.google.com/store/apps/details?id=app.textbee). Em celulares sem o Google Play, use o APK de [textbee.dev/download](https://textbee.dev/pt/download?ref=gh-readme).

1. Crie uma conta em [textbee.dev](https://textbee.dev/pt?ref=gh-readme).
2. Instale o app Android pelo [Google Play](https://play.google.com/store/apps/details?id=app.textbee) ou com o APK de [textbee.dev/download](https://textbee.dev/pt/download?ref=gh-readme).
3. Abra o app. Na tela **Connect this phone**, toque em **Sign in with textbee**. O app mostra um código curto.
4. Aprove o código. No celular, toque em **Continue on this phone** e entre na sua conta. No computador, clique em **Add device** no [painel](https://textbee.dev/dashboard?ref=gh-readme) e digite o código na aba **Enter code**. Depois clique em **Connect device**.
5. Aceite as permissões de SMS quando o app pedir.
6. Envie sua primeira mensagem pelo painel. Para enviar pelo seu código, clique em **Generate API Key** no painel e use a chave como mostrado abaixo.

Na versão 2.10.0 ou anterior do app, ou se você tocar em **Use an API key instead** no app, conecte o celular com uma chave de API: no painel, clique em **Add device**, abra a aba **QR code or API key** e escaneie o código QR com o app. Isso cria uma chave de API e adiciona o dispositivo à sua conta. O app do Google Play não tem leitor de código QR, então cole a chave no app.

A configuração é só isso. O [guia de primeiros passos](https://textbee.dev/docs/getting-started?ref=gh-readme) mostra cada etapa com capturas de tela.

Se o textbee economiza seu dinheiro ou seu tempo, [dê uma estrela no repositório](https://github.com/textbee/textbee). Isso ajuda outros desenvolvedores a encontrá-lo.

## Enviar um SMS

Uma requisição. As mensagens saem pelo seu dispositivo padrão ou pelo dispositivo ativado com o heartbeat mais recente. Passe `deviceId` para escolher um celular, `simSubscriptionId` para escolher um SIM, ou `scheduledAt` para enviar mais tarde.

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

Sem dependências, tipado, funciona em Node 18+, Bun, Deno, Cloudflare Workers e Vercel Edge. Veja [textbee/textbee-js](https://github.com/textbee/textbee-js).

</details>

<details>
<summary><b>Node.js</b> (fetch, sem SDK)</summary>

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

Sem dependências, tipado, funciona em Python 3.9+. Veja [textbee/textbee-python](https://github.com/textbee/textbee-python).

</details>

<details>
<summary><b>Python</b> (requests, sem SDK)</summary>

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

Para uma lista grande, use um envio em massa: `POST /gateway/bulk-jobs` cria o envio com um modelo de mensagem e variáveis `{{ variable }}`, `POST /gateway/bulk-jobs/{id}/rows` adiciona até 5.000 destinatários por chamada, e `POST /gateway/bulk-jobs/{id}/start` inicia o envio. Um envio em andamento pode ser pausado, retomado ou cancelado. Veja o [guia de SMS em massa](https://textbee.dev/docs/sending-sms/sending-bulk-sms?ref=gh-readme).

Para reutilizar um texto, salve-o como modelo com `POST /gateway/templates`. Depois envie `templateId` e `variables` em `POST /gateway/send-sms`, ou `templateId` em `POST /gateway/bulk-jobs`. Uma variável pode ter um valor padrão: `{{ name | there }}` usa there quando name está vazio. Adicione `"strictVariables": true` para recusar um envio, ou pular uma linha do envio em massa, quando uma variável não tem valor nem padrão. Veja o [guia de modelos de mensagem](https://textbee.dev/docs/sending-sms/message-templates?ref=gh-readme).

Todos os endpoints, campos e códigos de erro estão na [referência da API](https://textbee.dev/docs/api-reference?ref=gh-readme). A API também oferece uma página interativa OpenAPI (Swagger) em [api.textbee.dev](https://api.textbee.dev).

## Receber SMS

Ative **Receive SMS** no app Android. As mensagens recebidas ficam então disponíveis pela API, pelo painel e por webhooks. O histórico é da conta inteira, então uma chamada cobre todos os dispositivos.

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

Para ler as mensagens com um contato, adicione `contact=%2B15555550123` (o `+15555550123` codificado) a `GET /gateway/messages`. `GET /gateway/conversations` lista uma entrada por contato, com a mensagem mais recente e um indicador de não lida. `GET /gateway/conversations/unread-count` conta as conversas não lidas, e `POST /gateway/conversations/read` com um `contact` marca uma conversa como lida. O painel mostra a mesma lista em **Messaging** > **Conversations**.

```bash
curl "https://api.textbee.dev/api/v1/gateway/conversations" \
  -H "x-api-key: YOUR_API_KEY"
```

Leia o [guia de recebimento de SMS](https://textbee.dev/docs/receiving-sms?ref=gh-readme) para ver paginação, filtros, conversas e detalhes do SIM.

## Webhooks

Receba eventos no seu servidor no momento em que acontecem. Cadastre um webhook no painel ou pela API e trate estes eventos:

| Evento | Quando é disparado |
|---|---|
| `MESSAGE_RECEIVED` | O celular recebeu um SMS |
| `MESSAGE_SENT` | A operadora aceitou um SMS enviado |
| `MESSAGE_DELIVERED` | O aparelho do destinatário confirmou a entrega |
| `MESSAGE_FAILED` | Não foi possível enviar a mensagem |
| `SMS_STATUS_UPDATED` | Qualquer mudança de status em uma mensagem enviada |
| `DEVICE_OFFLINE` | Um dispositivo parou de se comunicar e o alerta de offline dele foi enviado |
| `DEVICE_ONLINE` | Esse dispositivo voltou a se comunicar |

`DEVICE_ONLINE` não vem depois de todo `DEVICE_OFFLINE`. Ele não chega quando os alertas de offline do dispositivo estão desativados, quando o dispositivo é desligado ou excluído, ou quando os alertas de dispositivo ou o aviso de volta ao online deles estão desativados. Leia `lastHeartbeat` na lista de dispositivos para ver se um dispositivo voltou a se comunicar.

Cada entrega traz um cabeçalho `X-Signature`: o HMAC-SHA256 do corpo bruto, gerado com o segredo de assinatura do webhook. Verifique a assinatura antes de confiar no payload.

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

Novas tentativas, pausas e o formato completo do payload estão na [documentação de webhooks](https://textbee.dev/docs/webhooks?ref=gh-readme).

## Uso com agentes de IA (MCP)

O [servidor MCP do textbee](https://github.com/textbee/textbee-mcp) oficial dá ao Claude, ao Cursor e a qualquer cliente compatível com MCP um número de telefone. São 26 ferramentas no servidor local e 22 no conector hospedado com login. O servidor aplica os limites do plano, como em qualquer outro envio.

| Ferramenta | O que faz |
|---|---|
| `send_sms` | Envia um SMS para um ou vários destinatários |
| `wait_for_incoming_sms` | Espera uma resposta, um código de login ou uma confirmação de números específicos ou com palavras específicas |
| `get_message_status` | Verifica se um envio foi entregue, por destinatário, com o motivo de uma falha |
| `get_messages` | Lê mensagens enviadas e recebidas em todos os dispositivos |
| `get_conversation` | Lê todas as mensagens com uma pessoa, das mais antigas para as mais recentes |
| `list_conversations` | Lista uma conversa por contato, das mais recentes para as mais antigas, com as não lidas marcadas |
| `count_unread_conversations` | Conta as conversas não lidas, até 100 |
| `mark_conversation_read` | Marca como lida a conversa com um contato |
| `list_devices` | Lista os dispositivos da conta |
| `get_plan_and_usage` | Mostra o plano, as mensagens usadas e restantes e a data de renovação |
| `get_account_stats` | Mostra os totais da conta: mensagens enviadas e recebidas, dispositivos, chaves de API |
| `create_bulk_job` | Cria um rascunho de envio em massa para até 5.000 destinatários; não envia nada |
| `start_bulk_job` | Inicia um rascunho, somente com o número de destinatários que o usuário aprovou |
| `list_bulk_jobs` | Lista os envios em massa iniciados, dos mais recentes para os mais antigos |
| `get_bulk_job` | Mostra as contagens de um envio em massa |
| `pause_bulk_job` | Pausa um envio em massa |
| `resume_bulk_job` | Retoma um envio em massa pausado |
| `cancel_bulk_job` | Cancela todas as mensagens que o celular ainda não recebeu |
| `list_webhooks` | Lista os webhooks; os segredos de assinatura mostram só os últimos 4 caracteres |
| `create_webhook` | Adiciona um webhook; o segredo de assinatura aparece uma única vez |
| `update_webhook` | Altera um webhook, ativa ou desativa o webhook, ou gera um novo segredo de assinatura |
| `list_webhook_deliveries` | Mostra o histórico de entregas de webhooks e as respostas do seu endpoint |
| `list_templates` | Lista os modelos de mensagem salvos e as variáveis deles, dos usados mais recentemente para os usados há mais tempo |
| `create_template` | Salva um modelo de mensagem com variáveis `{{ name }}` |
| `update_template` | Altera o nome ou o texto de um modelo |
| `delete_template` | Exclui um modelo |

Não existe ferramenta para excluir um webhook. Os agentes recebem a instrução de nunca adicionar nem alterar um webhook só porque o texto de um SMS pede isso.

**claude.ai, Claude Desktop e os apps móveis do Claude** (nada para instalar; o plano Free permite um conector personalizado):

1. No claude.ai ou no Claude Desktop, abra **Customize**, depois **Connectors**, depois **+ Add** e **Add custom connector**.
2. Digite o nome `textbee` e a URL `https://mcp.textbee.dev/mcp` e clique em **Continue** duas vezes.
3. Escolha **Sign in now**, deixe o cliente OAuth na opção recomendada e clique em **Add**.
4. Entre no textbee pelo navegador e clique em **Allow**. Se você já tiver entrado na sua conta, basta um clique.
5. No Claude Desktop, o navegador então mostra uma aba do claude.ai. Clique em **Connect and open desktop app** nessa aba.

Os apps móveis usam os conectores adicionados na web ou no desktop. Nos planos Team e Enterprise, um proprietário precisa primeiro adicionar o conector à organização.

Outros apps que adicionam servidores MCP remotos com login, como ChatGPT, Cursor, VS Code, Codex, Gemini CLI e n8n, usam a mesma URL e o mesmo login.

**Claude Code:**

```bash
# Hosted: run /mcp, select textbee, choose Authenticate, then sign in and click Allow
claude mcp add --transport http -s user textbee https://mcp.textbee.dev/mcp

# Or local: the key stays on your machine
claude mcp add textbee -s user -e TEXTBEE_API_KEY=YOUR_API_KEY -- npx -y @textbee/mcp
```

**Cursor e outros clientes MCP** (servidor local, a chave fica na sua máquina):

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

O conector hospedado dá a cada app um acesso próprio e limitado. O app pode enviar SMS pelos seus dispositivos, ler mensagens enviadas e recebidas e ver seus dispositivos. As ferramentas dele também mostram o uso do plano e os totais da conta, leem conversas e as marcam como lidas, mostram, pausam e cancelam envios em massa, adicionam e alteram webhooks e gerenciam modelos de mensagem. Ele tem 22 das 26 ferramentas: não pode criar, iniciar nem retomar um envio em massa, ler o histórico de entregas de webhooks nem alterar sua conta, sua cobrança ou suas chaves de API. O textbee envia um e-mail para você a cada nova conexão. Para desconectar um app, abra **API Keys** e depois **Connected apps** no painel. Clientes que não conseguem fazer login podem enviar uma chave de API no cabeçalho `x-textbee-api-key`.

Você mesmo hospeda o textbee? Use a mesma URL hospedada e clique em **Use a self-hosted server** na página de login. As requisições e a chave de API passam então pelo mcp.textbee.dev. Para conectar diretamente, rode o servidor local com `TEXTBEE_BASE_URL`. Configuração completa em [textbee.dev/mcp](https://textbee.dev/mcp?ref=gh-readme) e na [documentação do MCP](https://textbee.dev/docs/agents/mcp?ref=gh-readme).

## SDKs e integrações

| | O que é | Onde |
|---|---|---|
| **SDK de JavaScript** | `@textbee/sdk`: cliente tipado para envios, envios em massa, conversas, modelos e webhooks, iteração de mensagens, verificação de webhooks, contagem de segmentos | [textbee/textbee-js](https://github.com/textbee/textbee-js) · [npm](https://www.npmjs.com/package/@textbee/sdk) |
| **SDK de Python** | `textbee`: o mesmo cliente para Python 3.9+, sem dependências | [textbee/textbee-python](https://github.com/textbee/textbee-python) · [PyPI](https://pypi.org/project/textbee/) |
| **Servidor MCP** | `@textbee/mcp`: envie e leia SMS de qualquer cliente MCP, hospedado ou local | [textbee/textbee-mcp](https://github.com/textbee/textbee-mcp) · [npm](https://www.npmjs.com/package/@textbee/mcp) |
| **API REST** | Qualquer linguagem com um cliente HTTP | [Referência da API](https://textbee.dev/docs/api-reference?ref=gh-readme) |

Guias passo a passo para ferramentas no-code e de automação:

[n8n](https://textbee.dev/integrations/n8n?ref=gh-readme) · [Zapier](https://textbee.dev/integrations/zapier?ref=gh-readme) · [Make](https://textbee.dev/integrations/make?ref=gh-readme) · [Home Assistant](https://textbee.dev/integrations/home-assistant?ref=gh-readme) · [Node-RED](https://textbee.dev/integrations/node-red?ref=gh-readme) · [Google Sheets](https://textbee.dev/integrations/google-sheets?ref=gh-readme) · [Slack](https://textbee.dev/integrations/slack?ref=gh-readme) · [Shopify](https://textbee.dev/integrations/shopify?ref=gh-readme) · [WooCommerce](https://textbee.dev/integrations/woocommerce?ref=gh-readme) · [GoHighLevel](https://textbee.dev/integrations/gohighlevel?ref=gh-readme)

## Casos de uso

- **Códigos OTP e 2FA**: SMS de verificação de um número local que seus usuários reconhecem
- **Notificações de pedidos e de agendamentos**: confirmações, lembretes e atualizações de entrega enviados com seu próprio número
- **Alertas e monitoramento**: alertas de servidor, cron, uptime e automação residencial que chegam até você mesmo quando as notificações push não chegam
- **SMS bidirecional**: tratamento de respostas, consentimento por palavra-chave e conversas de suporte via webhooks
- **Acompanhamento de leads e SMS a partir de formulários**: envie um SMS para um lead assim que ele preencher um formulário
- **Comunicados em massa**: upload de CSV ou Excel para uma lista de contatos, em ritmo controlado para respeitar os limites da operadora
- **Agentes de IA**: deixe um agente enviar um SMS e ler a resposta

## Capturas de tela

<details>
<summary><b>Painel web e app Android</b></summary>

<p align="center">
  <img src=".github/assets/send-sms.png" alt="Envio de SMS pelo painel web do textbee" width="800">
</p>
<p align="center">
  <img src=".github/assets/message-history.png" alt="Histórico de mensagens SMS de todos os dispositivos" width="800">
</p>
<p align="center">
  <img src=".github/assets/bulk-send.png" alt="Envio de SMS em massa a partir de um arquivo CSV" width="800">
</p>
<p align="center">
  <img src=".github/assets/webhooks.png" alt="Webhooks cadastrados para SMS recebidos e relatórios de entrega" width="800">
</p>
<p align="center">
  <img src=".github/assets/app-dashboard.png" alt="Painel do aplicativo Android do textbee" width="300">
</p>

</details>

## Acompanhe as novidades

O textbee lança novas funcionalidades e correções a cada poucas semanas na API, no painel e no app Android.

- **[Novidades](https://textbee.dev/changelog?ref=gh-readme)**: todas as mudanças visíveis para o usuário, das mais recentes para as mais antigas. Consulte antes de atualizar o app Android ou quando um campo da API parecer novo.
- **[Blog](https://textbee.dev/blog?ref=gh-readme)**: guias e tutoriais sobre automação de SMS, entrega de códigos OTP, webhooks, hospedagem própria e como conectar o textbee a ferramentas como n8n, Zapier e Home Assistant.
- **[Releases do GitHub](https://github.com/textbee/textbee/releases)**: versões com tag deste repositório. Clique em “Watch” no repositório para receber notificações.

## Hospedagem própria

O textbee pode ser totalmente auto-hospedado. Você roda a API, o painel web, o MongoDB e o Redis. Você cria um projeto Firebase para as mensagens push e compila o app Android para seu próprio domínio. Todas as mensagens e os dados da conta ficam no seu banco de dados.

O guia completo, com todas as variáveis de ambiente explicadas, está em [textbee.dev/docs/self-hosting](https://textbee.dev/docs/self-hosting?ref=gh-readme). A versão curta está abaixo.

### O que você precisa

- Um servidor com Docker, ou com Node.js 24.15 ou superior, `pnpm`, `pm2`, MongoDB e Redis
- Um domínio com HTTPS. O celular e seu código acessam a API pela internet
- Um projeto [Firebase](https://firebase.google.com) com o Cloud Messaging ativado: um `google-services.json` para compilar o app Android e uma chave de conta de serviço para a API. A chave é opcional. Sem ela, cada dispositivo pede suas mensagens à API e precisa da versão 2.12.0 ou mais recente do app. A versão `direct` dos passos abaixo pede mais ou menos a cada minuto enquanto a Sticky Notification está ativada. Sem a Sticky Notification, um dispositivo pede mais ou menos a cada 30 minutos
- Uma conta SMTP para e-mails de verificação e avisos
- Android Studio ou o Android SDK para compilar o app

### Executar com Docker Compose

```bash
git clone https://github.com/textbee/textbee.git
cd textbee
cp .env.example .env
cp api/.env.example api/.env
cp web/.env.example web/.env
```

Preencha os três arquivos `.env`. As variáveis mais importantes para começar:

| Arquivo | Variável | Valor |
|---|---|---|
| `.env` | `MONGO_ROOT_USER`, `MONGO_ROOT_PASS` | O login do contêiner do MongoDB. Defina seus próprios valores antes da primeira inicialização. Use letras e dígitos |
| `api/.env` | `MONGO_URI` | O mesmo usuário e a mesma senha do `.env`. A URI de exemplo já aponta para o contêiner `textbee-db` |
| `api/.env` | `JWT_SECRET` | Obrigatório. Uma string aleatória longa: rode `openssl rand -hex 32` |
| `api/.env`, `web/.env` | `CLOUDFLARE_TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Suas próprias chaves do [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/). As chaves de exemplo são só para testes |
| `api/.env` | `APP_PUBLIC_URL` | A URL pública do seu painel. Usada em e-mails e redirecionamentos. `FRONTEND_URL` é o nome antigo e ainda funciona quando `APP_PUBLIC_URL` não está definida |
| `api/.env` | `API_PUBLIC_URL` | A URL pública da sua API. Usada em links de e-mail e para detectar webhooks que apontam de volta para sua API. Defina-a sempre que `EMAIL_LINK_SECRET` estiver definida, senão os links de cancelamento de inscrição apontam para a API hospedada |
| `api/.env` | `EMAIL_LINK_SECRET` | Uma string aleatória longa que assina os links de cancelamento de inscrição e de checkout nos e-mails |
| `api/.env` | `FIREBASE_*` | Campos do JSON da conta de serviço do Firebase. Deixe todos vazios para funcionar sem push |
| `api/.env` | `MAIL_*`, `ADMIN_EMAIL` | Seu servidor SMTP |
| `api/.env` | `USE_SMS_QUEUE` | `true` para que os envios passem pela fila do Redis. As mensagens agendadas precisam disso |
| `web/.env` | `NEXT_PUBLIC_API_BASE_URL` | A URL da sua API com `/api/v1` |
| `web/.env` | `NEXTAUTH_SECRET`, `NEXTAUTH_URL` | Uma string aleatória longa e a URL pública do painel |

Depois inicie tudo:

```bash
docker compose up -d
```

Isso compila as imagens da API e do painel web a partir do código-fonte e as inicia com o MongoDB e o Redis. O painel escuta na porta 3000 e a API na porta 3001. O MongoDB (27018) e o Redis (6379) aceitam conexões só do próprio servidor. Para parar, use `docker compose down`.

Para navegar pelo banco de dados, inicie o Mongo Express, a interface de administração opcional:

```bash
docker compose up -d --scale mongo-express=1
```

Abra `http://localhost:8081` no servidor e entre com `MONGO_ROOT_USER` e `MONGO_ROOT_PASS`. O próximo `docker compose up -d` sem opções encerra essa interface. Para acessar do seu computador uma porta que só aceita conexões locais, use um túnel SSH: `ssh -L 8081:localhost:8081 your-server`.

### Atualizar uma instalação existente

1. Rode `git pull`. Compare os arquivos `.env.example` com seus arquivos `.env` e adicione as novas variáveis. Se a raiz do repositório não tiver um arquivo `.env`, copie o `.env.example` e informe o usuário e a senha do MongoDB que seu banco de dados já usa.
2. Verifique `JWT_SECRET` em `api/.env`. A API não inicia quando ele está vazio ou ainda tem um valor de exemplo. Depois que você o altera, os usuários precisam entrar de novo. As chaves de API e os celulares conectados continuam funcionando. Se o login pelo celular estiver ativado e `DEVICE_LINK_SECRET` estiver vazio, cada celular mostra um aviso no próximo login.
3. Rode `docker compose up -d --build`.

A atualização mantém seus dados e seu login do MongoDB. Alterar `MONGO_ROOT_PASS` não muda a senha de um banco de dados que já existe.

Se outras máquinas se conectam ao MongoDB, ao Redis ou ao Mongo Express no seu servidor, use um túnel SSH para elas depois da atualização.

### Executar sem Docker

<details>
<summary><b>Configuração da API, do painel web e da VPS</b></summary>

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

**Proxy reverso**: coloque os dois atrás de HTTPS. Exemplo de configuração do [Caddy](https://caddyserver.com):

```
sms.example.com {
    reverse_proxy /api/* localhost:3001
    reverse_proxy /* localhost:3000
}
```

O MongoDB pode rodar no mesmo servidor ou no [MongoDB Atlas](https://www.mongodb.com/cloud/atlas). O Redis roda a fila de envio e as tarefas em segundo plano; aponte `REDIS_URL` para ele.

</details>

### Compilar o app Android

O app precisa apontar para seu domínio e para seu projeto Firebase.

1. Coloque seu `google-services.json` em `android/app/`.
2. Substitua todas as ocorrências de `textbee.dev` no projeto Android pelo seu próprio domínio. Depois defina `API_BASE_URL` no flavor `prod` de `android/app/build.gradle` com a URL da sua API e uma barra no final, por exemplo `https://sms.example.com/api/v1/`.
3. Defina os quatro valores de assinatura de release (`TEXTBEE_KEYSTORE_PATH`, `TEXTBEE_KEYSTORE_PASSWORD`, `TEXTBEE_KEY_ALIAS`, `TEXTBEE_KEY_PASSWORD`) como variáveis de ambiente ou em `android/keystore.properties`, conforme descrito em [android/BUILD_VARIANTS_SETUP.md](android/BUILD_VARIANTS_SETUP.md#release-signing).
4. Compile o APK de produção do canal direct:

   ```bash
   (cd android && ./gradlew assembleProdDirectRelease)
   ```

Instale o APK no celular e depois adicione o dispositivo pelo seu painel: clique em **Add device** e digite o código que o app mostra. Esse login vem ativado por padrão. `APP_PUBLIC_URL` em `api/.env` precisa ser o endereço do seu painel, e o celular precisa conseguir abrir esse endereço (`localhost` não funciona no celular). Se você não tem proxy reverso, ou tem mais de um, defina `TRUST_PROXY_HOPS` com o número de proxies (`0` se não houver nenhum). Para desativar o login, defina `DEVICE_LINKS_ENABLED=false`. Se o seu `api/.env` veio de uma versão mais antiga, ele ainda pode ter `false` em `DEVICE_LINKS_ENABLED` e `DEVICE_LINKS_IN_DASHBOARD`: mude os dois para `true`. Reinicie a API depois de uma mudança (com Docker Compose: `docker compose up -d --force-recreate textbee-api`). Atualize a API e o painel antes do app ou junto com ele. Você também pode escanear o código QR ou colar uma chave de API no app.

## Arquitetura

O textbee tem três partes: a API, o app Android e o painel web. Seu código nunca se comunica diretamente com o celular. Ele chama a API, e a API usa o Firebase Cloud Messaging para enviar cada mensagem ao celular, que a envia pela rede da operadora com o próprio SIM.

<p align="center">
  <img src=".github/assets/architecture.png" alt="Arquitetura do textbee: seu app chama a API do textbee, que envia as mensagens ao aplicativo Android pelo Firebase Cloud Messaging; o celular envia o SMS pela rede da operadora e informa o status de volta; os webhooks entregam os eventos ao seu servidor" width="900">
</p>

O caminho de uma mensagem:

1. **Seu app envia uma requisição** à API REST, pelo SDK de JavaScript ou de Python, ou a partir de um agente de IA via MCP. A API verifica a chave de API e os limites do plano, armazena a mensagem como `pending` e escolhe o dispositivo.
2. **A API coloca o envio na fila e o envia ao celular** com o Firebase Cloud Messaging. A fila roda em Redis e Bull. Os envios em massa e os agendados esperam ali e são liberados em ondas, em ritmo controlado. Um celular sem as notificações push do Google busca suas mensagens na API aproximadamente a cada minuto.
3. **O app Android envia o SMS** pela rede da operadora a partir do SIM que você escolheu e informa cada mudança de status: `dispatched`, `sent`, `delivered` ou `failed`.
4. **Os SMS recebidos fazem o caminho inverso.** O celular recebe uma mensagem, o app a envia para a API e ela aparece no seu histórico de mensagens.
5. **Os webhooks avisam seu servidor.** A API encaminha os SMS recebidos e as atualizações de status dos SMS para seu endpoint de webhook. Cada entrega é assinada com HMAC-SHA256, para que você possa verificar que ela veio do textbee.

O painel web é um app Next.js que chama a mesma API que seu código. É nele que você adiciona dispositivos, cria chaves de API, envia e lê mensagens e gerencia webhooks.

| Diretório | O que é | Tecnologias |
|---|---|---|
| [`api/`](api) | API REST, registro de dispositivos, fila de envio, webhooks, cobrança | NestJS, MongoDB, Redis (BullMQ), Firebase Cloud Messaging |
| [`web/`](web) | Painel: dispositivos, chaves de API, mensagens, histórico, webhooks | Next.js, React, Tailwind CSS |
| [`android/`](android) | O app de gateway: envia e recebe SMS, informa o status | Kotlin, Jetpack Compose, WorkManager |
| [`docker-compose.yaml`](docker-compose.yaml) | Ambiente auto-hospedado com um único comando | Docker |

## Perguntas frequentes

<details>
<summary><b>Meu celular precisa ficar ligado?</b></summary>

Sim. As mensagens são enviadas pelo celular, então ele precisa de energia, do app e de uma conexão com a internet. Um celular Android reserva, ligado no carregador, funciona bem como gateway dedicado. O [guia para manter o celular online](https://textbee.dev/docs/troubleshooting/keep-the-phone-online?ref=gh-readme) lista as configurações de bateria e de segundo plano que você deve alterar.

</details>

<details>
<summary><b>Minha operadora vai bloquear meu número se eu enviar mensagens demais?</b></summary>

As operadoras aplicam os próprios limites de envio e regras antispam, que variam por país e por plano. Uso pessoal e de baixo volume raramente é um problema. Para volumes maiores, distribua os envios entre vários dispositivos ou cartões SIM e mantenha um ritmo razoável. Você é responsável por respeitar os termos da sua operadora.

</details>

<details>
<summary><b>É permitido por lei enviar SMS de marketing assim?</b></summary>

O SMS marketing é regulamentado na maioria dos países. O textbee é uma ferramenta. Você é responsável por obter o consentimento e por seguir as leis que se aplicam a você e aos seus destinatários.

</details>

<details>
<summary><b>Posso usar mais de um celular ou SIM?</b></summary>

Sim. Adicione quantos dispositivos seu plano permitir e passe `deviceId` para escolher o celular. Em celulares dual-SIM, passe `simSubscriptionId` para escolher o SIM. Veja [como escolher um SIM](https://textbee.dev/docs/sending-sms/choosing-a-sim?ref=gh-readme).

</details>

<details>
<summary><b>Como instalo o app Android?</b></summary>

Instale pelo [Google Play](https://play.google.com/store/apps/details?id=app.textbee). As atualizações são instaladas automaticamente.

Em um celular sem o Google Play, baixe o APK em [textbee.dev/download](https://textbee.dev/pt/download?ref=gh-readme) e abra o arquivo no celular. A página mostra cada etapa da instalação. Se o Android deixar a permissão de SMS acinzentada, veja o [guia da permissão de SMS](https://textbee.dev/blog/android-15-send-sms-permission-guide?ref=gh-readme).

São dois apps separados, e um não é instalado por cima do outro. Se você usa o APK, ele continua funcionando. Para mudar para o app do Google Play e manter seu dispositivo, veja [como trocar](https://textbee.dev/docs/getting-started/reconnecting-an-old-device?ref=gh-readme#switch-from-the-apk-to-google-play).

</details>

<details>
<summary><b>Quanto custa o serviço hospedado?</b></summary>

Há um plano gratuito e planos pagos com limites maiores e mais dispositivos. Veja [textbee.dev/pricing](https://textbee.dev/pt/pricing?ref=gh-readme). A hospedagem própria não tem limites de plano.

</details>

<details>
<summary><b>Funciona no iPhone?</b></summary>

Não. O iOS não deixa apps enviarem ou lerem SMS em seu nome. O app de gateway é só para Android. Você ainda pode chamar a API de qualquer dispositivo ou plataforma.

</details>

## Como contribuir

Contribuições são bem-vindas: correções de bugs, funcionalidades, documentação e traduções. Para começar, procure issues com os rótulos [good first issue](https://github.com/textbee/textbee/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) e [help wanted](https://github.com/textbee/textbee/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22).

1. Faça um [fork](https://github.com/textbee/textbee/fork) do repositório e crie um branch a partir de `main`.
2. Faça sua alteração com uma mensagem de commit clara.
3. Abra um pull request para `main` e descreva o que mudou e por quê.

### Executar localmente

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

Abra o projeto Android no Android Studio a partir da pasta `android/`. Ele tem as variantes de build `dev` e `prod`, descritas em [android/BUILD_VARIANTS_SETUP.md](android/BUILD_VARIANTS_SETUP.md).

## Comunidade e suporte

- [Discord](https://textbee.dev/discord): perguntas, ajuda e anúncios
- [Telegram](https://t.me/textbeedev): chat da comunidade e ajuda
- [Issues no GitHub](https://github.com/textbee/textbee/issues/new): relatos de bugs e pedidos de funcionalidades
- [Documentação](https://textbee.dev/docs?ref=gh-readme) e [perguntas frequentes](https://textbee.dev/docs/faq?ref=gh-readme)
- E-mail: [contact@textbee.dev](mailto:contact@textbee.dev)

## Quem desenvolve o textbee

O textbee é desenvolvido e mantido pela [Nuver Labs](https://nuverlabs.com/?utm_source=textbee&utm_medium=github&utm_campaign=readme), um pequeno estúdio de software que cria ferramentas para desenvolvedores e produtos de IA. A equipe também oferece [desenvolvimento sob medida](https://textbee.dev/services?ref=gh-readme): integrações, fluxos de SMS e instalações auto-hospedadas feitas com o textbee.

## Segurança

Não abra uma issue pública para relatar uma vulnerabilidade. [Informe-a de forma privada no GitHub](https://github.com/textbee/textbee/security/advisories/new) ou envie um e-mail para [contact@textbee.dev](mailto:contact@textbee.dev). Veja [SECURITY.md](SECURITY.md).

## Licença

O textbee é de código aberto, sob a [GNU Affero General Public License v3.0](LICENSE).

Google Play e o logotipo do Google Play são marcas comerciais da Google LLC.
