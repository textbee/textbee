<!-- Translated from README.md on 2026-12-18. When README.md changes, update this file. -->
<p align="center">
  <a href="https://textbee.dev?ref=gh-readme">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/assets/readme-banner-dark.png">
      <img src=".github/assets/readme-banner-light.png" alt="textbee：你的 Android 手机现在就是短信网关" width="900">
    </picture>
  </a>
</p>

<h1 align="center">textbee：开源 Android 短信网关</h1>

<p align="center">
  把 Android 手机变成短信 API。你的应用、脚本和 AI 智能体可以通过 REST、Webhook 和 MCP 收发短信。<br>
  无需 Twilio 账号，无需租用号码，没有按条计费。可以自托管，也可以使用免费的托管套餐。
</p>

<p align="center">
  <a href="https://textbee.dev?ref=gh-readme"><b>官网</b></a> ·
  <a href="https://textbee.dev/docs?ref=gh-readme"><b>文档</b></a> ·
  <a href="https://textbee.dev/docs/api-reference?ref=gh-readme"><b>API 参考</b></a> ·
  <a href="https://textbee.dev/download?ref=gh-readme"><b>下载应用</b></a> ·
  <a href="https://textbee.dev/discord"><b>Discord</b></a> ·
  <a href="https://t.me/textbeedev"><b>Telegram</b></a> ·
  <a href="#自托管"><b>自托管</b></a>
</p>

<p align="center">
  <a href="https://play.google.com/store/apps/details?id=app.textbee"><img src=".github/assets/google-play/zh-CN.png" alt="去商店下载 Google Play" height="50"></a>
</p>

<p align="center">
  <a href="README.md">English</a> · <b>简体中文</b> · <a href="README.es.md">Español</a> · <a href="README.pt-BR.md">Português (Brasil)</a> · <a href="README.fr.md">Français</a> · <a href="README.de.md">Deutsch</a> · <a href="README.pl.md">Polski</a>
</p>
<p align="center"><sub>本文是英文 README 的翻译。如两者内容不一致，以英文 README 为准。</sub></p>

<p align="center">
  <a href="https://github.com/textbee/textbee"><img src="https://img.shields.io/github/stars/textbee/textbee?style=flat&logo=github&color=f97316" alt="GitHub Star 数"></a>
  <a href="https://github.com/textbee/textbee/releases"><img src="https://img.shields.io/github/v/release/textbee/textbee?style=flat&color=f97316" alt="最新版本"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/textbee/textbee?style=flat" alt="AGPLv3 许可证"></a>
  <a href="https://github.com/textbee/textbee/actions/workflows/api.yaml"><img src="https://github.com/textbee/textbee/actions/workflows/api.yaml/badge.svg" alt="API 构建"></a>
  <a href="https://github.com/textbee/textbee/actions/workflows/web.yaml"><img src="https://github.com/textbee/textbee/actions/workflows/web.yaml/badge.svg" alt="Web 构建"></a>
  <a href="https://github.com/textbee/textbee/actions/workflows/android.yaml"><img src="https://github.com/textbee/textbee/actions/workflows/android.yaml/badge.svg" alt="Android 构建"></a>
  <a href="https://www.npmjs.com/package/@textbee/sdk"><img src="https://img.shields.io/npm/v/@textbee/sdk?style=flat&label=%40textbee%2Fsdk&logo=npm" alt="npm: @textbee/sdk"></a>
  <a href="https://pypi.org/project/textbee/"><img src="https://img.shields.io/pypi/v/textbee?style=flat&label=pypi%3A%20textbee&logo=pypi&logoColor=white" alt="PyPI: textbee"></a>
  <a href="https://textbee.dev/discord"><img src="https://img.shields.io/discord/1236287182940016723?style=flat&label=Discord&logo=discord&logoColor=white" alt="Discord"></a>
</p>

## 什么是 textbee？

textbee 是一个免费、开源的**短信网关**，它使用 Android 手机和手机里的 SIM 卡收发短信。你的代码调用 REST API，API 把每条消息推送到手机，手机再通过运营商网络发出短信。收到的短信可以通过 API、Web 仪表盘或 Webhook 获取。

它是即插即用的 **Twilio 替代方案**，适用于验证码、告警、提醒和双向短信，成本只是你的运营商套餐费用。已有超过 50,000 名开发者和企业在使用。完整的技术栈都在这个仓库里：NestJS API、Next.js 仪表盘和 Kotlin Android 应用。textbee 由小型软件工作室 [Nuver Labs](https://nuverlabs.com/?utm_source=textbee&utm_medium=github&utm_campaign=readme) 开发和维护。

## 目录

- [为什么选择 textbee？](#为什么选择-textbee)
- [功能](#功能)
- [快速开始](#快速开始)
- [发送短信](#发送短信)
- [接收短信](#接收短信)
- [Webhook](#webhook)
- [在 AI 智能体中使用（MCP）](#在-ai-智能体中使用mcp)
- [SDK 与集成](#sdk-与集成)
- [使用场景](#使用场景)
- [截图](#截图)
- [获取最新动态](#获取最新动态)
- [自托管](#自托管)
- [架构](#架构)
- [常见问题](#常见问题)
- [参与贡献](#参与贡献)
- [社区与支持](#社区与支持)
- [谁在开发 textbee](#谁在开发-textbee)
- [安全](#安全)
- [许可证](#许可证)

## 为什么选择 textbee？

| | textbee | Twilio 等短信 API |
|---|---|---|
| **每条短信费用** | 你的运营商套餐，通常免费或不限量 | 按条计费，另收每月号码费 |
| **发送号码** | 你自己的 SIM 卡。收件人看到的是真实的本地号码 | 租用号码，常被标记为未知号码 |
| **配置** | 约 2 分钟：安装应用，点击 Sign in with textbee | 账号审核、合规表单、号码注册 |
| **接收短信** | 支持，使用同一张 SIM 卡 | 支持，使用租用号码 |
| **可自托管** | 支持，数据完全由你掌控 | 不支持 |
| **开源** | 是，AGPLv3 | 否 |
| **支持 AI 智能体** | 支持，提供官方 MCP 服务器 | 仅限第三方 |

## 功能

**发送**
- 通过 REST API、Web 仪表盘或官方 [JavaScript](https://github.com/textbee/textbee-js) 和 [Python](https://github.com/textbee/textbee-python) SDK 发送短信
- 批量短信：可通过上传 CSV 或 Excel、API、SDK、MCP 服务器或 n8n 发送，自动控制发送节奏以符合运营商限制，支持暂停和取消
- 消息模板：保存常用文本，支持 `{{ variable }}` 占位符，可在仪表盘、API、SDK、MCP 服务器和 n8n 中使用
- 定时发送，最多可提前 72 小时
- 多设备和多 SIM 卡：每条消息都可以选择手机和 SIM 卡
- 每条消息都有送达状态：`pending`、`dispatched`、`sent`、`delivered`、`failed`

**接收**
- 在手机上接收短信，并通过 API 或仪表盘读取
- 账号级消息历史：一次调用即可获取所有设备的消息
- 会话：按联系人分组的消息，在仪表盘中有未读状态、搜索和回复框，API、SDK、MCP 服务器和 n8n 中也有同样的列表
- 手机端短信过滤：只转发你需要的消息，可按发件人和内容设置允许或屏蔽规则

**集成**
- Webhook：推送收到的消息和送达报告，使用 HMAC-SHA256 签名
- 官方 [MCP 服务器](https://github.com/textbee/textbee-mcp)，支持 Claude、Cursor 和其他 AI 智能体
- n8n、Zapier、Make、Home Assistant、Node-RED、Google Sheets、Slack、Shopify、WooCommerce 和 GoHighLevel 的使用指南

**运维**
- API 密钥，可逐个撤销
- Web 仪表盘，管理设备、用量、历史记录和 Webhook
- 离线告警：设备停止发送心跳时，你会收到一封邮件和一条仪表盘通知，并触发 `DEVICE_OFFLINE` / `DEVICE_ONLINE` Webhook 事件
- 使用 Docker Compose 自托管，或使用 [textbee.dev](https://textbee.dev?ref=gh-readme) 上的托管服务

## 快速开始

你需要一台 Android 手机（Android 7.0 或更高版本）和一张 SIM 卡。从应用 2.12.0 版本起，没有 Google 服务的手机也可以使用。应用已上架 [Google Play](https://play.google.com/store/apps/details?id=app.textbee)。没有 Google Play 的手机请使用 [textbee.dev/download](https://textbee.dev/download?ref=gh-readme) 上的 APK 安装包。

1. 在 [textbee.dev](https://textbee.dev?ref=gh-readme) 注册账号。
2. 从 [Google Play](https://play.google.com/store/apps/details?id=app.textbee) 安装 Android 应用，或从 [textbee.dev/download](https://textbee.dev/download?ref=gh-readme) 下载 APK 安装。
3. 打开应用。在 **Connect this phone** 页面点击 **Sign in with textbee**。应用会显示一个简短的代码。
4. 批准这个代码。在手机上点击 **Continue on this phone** 并登录。在电脑上，打开[仪表盘](https://textbee.dev/dashboard?ref=gh-readme)，点击 **Add device**，在 **Enter code** 标签页输入代码，然后点击 **Connect device**。
5. 应用请求短信权限时，授予权限。
6. 在仪表盘发送第一条消息。要从代码发送，在仪表盘点击 **Generate API Key**，然后按下面的示例使用这个密钥。

如果应用是 2.10.0 或更早的版本，或者你在应用中点击了 **Use an API key instead**，请用 API 密钥连接：在仪表盘点击 **Add device**，打开 **QR code or API key** 标签页，然后用应用扫描二维码。这一步会创建 API 密钥并注册设备。Google Play 版应用没有扫码功能，请在应用中粘贴密钥。

配置到此完成。[入门指南](https://textbee.dev/docs/getting-started?ref=gh-readme)用截图讲解了每一步。

如果 textbee 帮你省了钱或省了时间，请[给仓库点个 Star](https://github.com/textbee/textbee)。这能帮助其他开发者找到它。

## 发送短信

只需一个请求。消息通过你的默认设备发出，或通过心跳时间最近的已启用设备发出。传入 `deviceId` 可选择手机，传入 `simSubscriptionId` 可选择 SIM 卡，传入 `scheduledAt` 可稍后发送。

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
<summary><b>JavaScript / TypeScript</b>（官方 SDK）</summary>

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

零依赖，自带类型定义，支持 Node 18+、Bun、Deno、Cloudflare Workers 和 Vercel Edge。详见 [textbee/textbee-js](https://github.com/textbee/textbee-js)。

</details>

<details>
<summary><b>Node.js</b>（fetch，不使用 SDK）</summary>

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
<summary><b>Python</b>（官方 SDK）</summary>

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

零依赖，带类型提示，支持 Python 3.9+。详见 [textbee/textbee-python](https://github.com/textbee/textbee-python)。

</details>

<details>
<summary><b>Python</b>（requests，不使用 SDK）</summary>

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

收件人较多时，请使用批量任务：`POST /gateway/bulk-jobs` 用一个消息模板和 `{{ variable }}` 占位符创建任务，`POST /gateway/bulk-jobs/{id}/rows` 每次调用最多添加 5,000 个收件人，`POST /gateway/bulk-jobs/{id}/start` 开始发送。运行中的任务可以暂停、继续或取消。详见[批量短信指南](https://textbee.dev/docs/sending-sms/sending-bulk-sms?ref=gh-readme)。

要重复使用一段文本，用 `POST /gateway/templates` 把它保存为模板。然后在 `POST /gateway/send-sms` 中传入 `templateId` 和 `variables`，或在 `POST /gateway/bulk-jobs` 中传入 `templateId`。变量可以有默认值：`{{ name | there }}` 在 name 为空时使用 there。加上 `"strictVariables": true` 后，如果某个变量既没有值也没有默认值，单条发送会被拒绝，批量任务会跳过该行。详见[消息模板指南](https://textbee.dev/docs/sending-sms/message-templates?ref=gh-readme)。

每个端点、字段和错误码都在 [API 参考](https://textbee.dev/docs/api-reference?ref=gh-readme)中。API 还在 [api.textbee.dev](https://api.textbee.dev) 提供交互式 OpenAPI（Swagger）页面。

## 接收短信

在 Android 应用中开启 **Receive SMS**。之后，收到的消息可以通过 API、仪表盘和 Webhook 获取。历史记录是账号级的，一次调用即可获取所有设备的消息。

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

要读取与某个联系人的消息，在 `GET /gateway/messages` 中加上 `contact=%2B15555550123`（即编码后的 `+15555550123`）。`GET /gateway/conversations` 为每个联系人列出一条记录，包含最新消息和未读标记。`GET /gateway/conversations/unread-count` 统计未读会话数，`POST /gateway/conversations/read` 加上 `contact` 可把一个会话标记为已读。仪表盘在 **Messaging** > **Conversations** 下显示同样的列表。

```bash
curl "https://api.textbee.dev/api/v1/gateway/conversations" \
  -H "x-api-key: YOUR_API_KEY"
```

阅读[接收短信指南](https://textbee.dev/docs/receiving-sms?ref=gh-readme)，了解分页、过滤、会话和 SIM 卡的详细信息。

## Webhook

事件一发生，你的服务器就能收到。在仪表盘或通过 API 创建订阅，然后处理以下事件：

| 事件 | 触发时机 |
|---|---|
| `MESSAGE_RECEIVED` | 手机收到一条短信 |
| `MESSAGE_SENT` | 运营商接受了一条发出的短信 |
| `MESSAGE_DELIVERED` | 收件人的手机确认已送达 |
| `MESSAGE_FAILED` | 消息无法发送 |
| `SMS_STATUS_UPDATED` | 发出的消息有任何状态变化 |
| `DEVICE_OFFLINE` | 设备停止上报，并且已发出离线告警 |
| `DEVICE_ONLINE` | 该设备恢复上报 |

`DEVICE_ONLINE` 不会跟在每个 `DEVICE_OFFLINE` 之后。以下情况不会发送它：该设备的离线告警已关闭；设备已停用或删除；设备告警或恢复在线通知已关闭。查看设备列表中的 `lastHeartbeat`，可以判断设备是否恢复上报。

每次推送都带有 `X-Signature` 请求头：它是原始请求体的 HMAC-SHA256 值，密钥是该订阅的签名密钥。在信任 payload 内容之前，先验证签名。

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
<summary><b>Python</b>（Flask）</summary>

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

重试、暂停和完整的 payload 结构见 [Webhook 文档](https://textbee.dev/docs/webhooks?ref=gh-readme)。

## 在 AI 智能体中使用（MCP）

官方 [textbee MCP 服务器](https://github.com/textbee/textbee-mcp)让 Claude、Cursor 和任何兼容 MCP 的客户端拥有一个电话号码。本地服务器有 26 个工具，需要登录的托管连接器有 22 个。套餐限制在服务端生效，和其他发送方式一样。

| 工具 | 作用 |
|---|---|
| `send_sms` | 向一个或多个收件人发送短信 |
| `wait_for_incoming_sms` | 等待指定号码发来或包含指定词语的回复、登录验证码或确认消息 |
| `get_message_status` | 按收件人检查发送是否已送达，并给出失败原因 |
| `get_messages` | 读取所有设备上已发送和已收到的消息 |
| `get_conversation` | 读取与某个人的全部消息，最早的在前 |
| `list_conversations` | 每个联系人列出一个会话，最新的在前，并标出未读会话 |
| `count_unread_conversations` | 统计未读会话数，最多 100 |
| `mark_conversation_read` | 把与某个联系人的会话标记为已读 |
| `list_devices` | 列出账号中的设备 |
| `get_plan_and_usage` | 查看套餐、已用和剩余消息数以及续费日期 |
| `get_account_stats` | 查看账号总数：已发送和已收到的消息、设备、API 密钥 |
| `create_bulk_job` | 创建最多 5,000 个收件人的批量发送草稿；不会发送任何消息 |
| `start_bulk_job` | 启动草稿，收件人数必须与用户同意的数量一致 |
| `list_bulk_jobs` | 列出已启动的批量发送，最新的在前 |
| `get_bulk_job` | 查看一次批量发送的各项计数 |
| `pause_bulk_job` | 暂停批量发送 |
| `resume_bulk_job` | 继续已暂停的批量发送 |
| `cancel_bulk_job` | 取消手机尚未收到的所有消息 |
| `list_webhooks` | 列出 Webhook；签名密钥只显示最后 4 个字符 |
| `create_webhook` | 添加 Webhook；签名密钥只显示一次 |
| `update_webhook` | 修改 Webhook、开启或关闭它，或生成新的签名密钥 |
| `list_webhook_deliveries` | 查看 Webhook 推送历史和你的端点返回的响应 |
| `list_templates` | 列出已保存的消息模板及其变量，最近使用的在前 |
| `create_template` | 保存带有 `{{ name }}` 变量的消息模板 |
| `update_template` | 修改模板的名称或内容 |
| `delete_template` | 删除模板 |

没有删除 Webhook 的工具。智能体会收到明确指示：不得因为短信里的要求而添加或修改 Webhook。

**claude.ai、Claude Desktop 和 Claude 移动应用**（无需安装；Claude 免费版可以添加一个自定义连接器）：

1. 在 claude.ai 或 Claude Desktop 中依次打开 **Customize**、**Connectors**，然后点击 **+ Add** 和 **Add custom connector**。
2. 输入名称 `textbee` 和 URL `https://mcp.textbee.dev/mcp`，然后点击两次 **Continue**。
3. 选择 **Sign in now**，OAuth 客户端保持推荐选项，然后点击 **Add**。
4. 在浏览器中登录 textbee，然后点击 **Allow**。如果你已经登录，只需点击一次。
5. 在 Claude Desktop 中，浏览器随后会显示一个 claude.ai 标签页。在那里点击 **Connect and open desktop app**。

移动应用使用在网页版或桌面版中添加的连接器。在 Team 和 Enterprise 套餐中，需要由所有者先为组织添加连接器。

ChatGPT、Cursor、VS Code、Codex、Gemini CLI 和 n8n 等支持远程 MCP 服务器登录的应用，也使用同一个 URL，登录方式相同。

**Claude Code：**

```bash
# Hosted: run /mcp, select textbee, choose Authenticate, then sign in and click Allow
claude mcp add --transport http -s user textbee https://mcp.textbee.dev/mcp

# Or local: the key stays on your machine
claude mcp add textbee -s user -e TEXTBEE_API_KEY=YOUR_API_KEY -- npx -y @textbee/mcp
```

**Cursor 和其他 MCP 客户端**（本地服务器，密钥保留在你的机器上）：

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

托管连接器为每个应用提供独立的受限权限。应用可以从你的设备发送短信，读取已发送和已收到的消息，并查看你的设备。它的工具还可以显示套餐用量和账号总数，读取会话并标记为已读，查看、暂停和取消批量发送，添加和修改 Webhook，以及管理消息模板。它只能使用 26 个工具中的 22 个：它不能创建、启动或继续批量发送，不能读取 Webhook 推送历史，也不能修改你的账号、账单或 API 密钥。每次有新应用连接，textbee 都会发邮件通知你。要断开某个应用，在仪表盘中打开 **API Keys**，然后打开 **Connected apps**。无法登录的客户端可以改为在 `x-textbee-api-key` 请求头中发送 API 密钥。

如果你自托管 textbee，使用同一个托管 URL，并在登录页面点击 **Use a self-hosted server**。这时请求和 API 密钥会经过 mcp.textbee.dev。要直接连接，请使用 `TEXTBEE_BASE_URL` 运行本地服务器。完整配置见 [textbee.dev/mcp](https://textbee.dev/mcp?ref=gh-readme) 和 [MCP 文档](https://textbee.dev/docs/agents/mcp?ref=gh-readme)。

## SDK 与集成

| | 说明 | 位置 |
|---|---|---|
| **JavaScript SDK** | `@textbee/sdk`：带类型定义的客户端，支持发送、批量任务、会话、模板和 Webhook、消息遍历、Webhook 验证、分段计数 | [textbee/textbee-js](https://github.com/textbee/textbee-js) · [npm](https://www.npmjs.com/package/@textbee/sdk) |
| **Python SDK** | `textbee`：适用于 Python 3.9+ 的同款客户端，零依赖 | [textbee/textbee-python](https://github.com/textbee/textbee-python) · [PyPI](https://pypi.org/project/textbee/) |
| **MCP 服务器** | `@textbee/mcp`：从任何 MCP 客户端收发短信，支持托管或本地运行 | [textbee/textbee-mcp](https://github.com/textbee/textbee-mcp) · [npm](https://www.npmjs.com/package/@textbee/mcp) |
| **REST API** | 任何带 HTTP 客户端的语言 | [API 参考](https://textbee.dev/docs/api-reference?ref=gh-readme) |

无代码和自动化工具的分步指南：

[n8n](https://textbee.dev/integrations/n8n?ref=gh-readme) · [Zapier](https://textbee.dev/integrations/zapier?ref=gh-readme) · [Make](https://textbee.dev/integrations/make?ref=gh-readme) · [Home Assistant](https://textbee.dev/integrations/home-assistant?ref=gh-readme) · [Node-RED](https://textbee.dev/integrations/node-red?ref=gh-readme) · [Google Sheets](https://textbee.dev/integrations/google-sheets?ref=gh-readme) · [Slack](https://textbee.dev/integrations/slack?ref=gh-readme) · [Shopify](https://textbee.dev/integrations/shopify?ref=gh-readme) · [WooCommerce](https://textbee.dev/integrations/woocommerce?ref=gh-readme) · [GoHighLevel](https://textbee.dev/integrations/gohighlevel?ref=gh-readme)

## 使用场景

- **验证码和双因素认证（2FA）**：从用户熟悉的本地号码发送验证短信
- **订单和预约通知**：用你自己的号码发送确认、提醒和物流更新
- **告警和监控**：服务器、定时任务、可用性和智能家居告警，即使推送通知失效也能送达
- **双向短信**：通过 Webhook 处理回复、关键词订阅和客服对话
- **销售线索跟进和表单转短信**：表单一提交，就给潜在客户回短信
- **批量公告**：上传 CSV 或 Excel 发送给联系人列表，自动控制节奏以遵守运营商限制
- **AI 智能体**：让智能体发送短信并读取回复

## 截图

<details>
<summary><b>Web 仪表盘和 Android 应用</b></summary>

<p align="center">
  <img src=".github/assets/send-sms.png" alt="在 textbee Web 仪表盘发送短信" width="800">
</p>
<p align="center">
  <img src=".github/assets/message-history.png" alt="所有设备的短信历史记录" width="800">
</p>
<p align="center">
  <img src=".github/assets/bulk-send.png" alt="从 CSV 文件批量发送短信" width="800">
</p>
<p align="center">
  <img src=".github/assets/webhooks.png" alt="用于接收短信和送达报告的 Webhook 订阅" width="800">
</p>
<p align="center">
  <img src=".github/assets/app-dashboard.png" alt="textbee Android 应用主界面" width="300">
</p>

</details>

## 获取最新动态

textbee 每隔几周就会为 API、仪表盘和 Android 应用发布新功能和修复。

- **[更新日志](https://textbee.dev/changelog?ref=gh-readme)**：所有面向用户的变更，最新的在前。在更新 Android 应用之前，或看到某个 API 字段像是新加的时候，先查看这里。
- **[博客](https://textbee.dev/blog?ref=gh-readme)**：关于短信自动化、验证码发送、Webhook、自托管，以及把 textbee 接入 n8n、Zapier 和 Home Assistant 等工具的指南和教程。
- **[GitHub Releases](https://github.com/textbee/textbee/releases)**：这个仓库的版本标签。Watch 这个仓库即可收到通知。

## 自托管

textbee 可以完全自托管。你需要运行 API、Web 仪表盘、MongoDB 和 Redis，创建一个用于推送消息的 Firebase 项目，并为你自己的域名构建 Android 应用。所有消息和账号数据都保存在你的数据库中。

完整指南见 [textbee.dev/docs/self-hosting](https://textbee.dev/docs/self-hosting?ref=gh-readme)，其中解释了每个环境变量。下面是简要版本。

### 准备工作

- 一台装有 Docker 的服务器，或者装有 Node.js 24.15 或更高版本、`pnpm`、`pm2`、MongoDB 和 Redis 的服务器
- 一个启用 HTTPS 的域名。手机和你的代码通过互联网访问 API
- 一个启用了 Cloud Messaging 的 [Firebase](https://firebase.google.com) 项目：构建 Android 应用需要 `google-services.json`，API 需要服务账号密钥。密钥是可选的。没有密钥时，每台设备向 API 查询自己的消息，并且需要 2.12.0 或更高版本的应用。按下面步骤构建的 `direct` 版本在 Sticky Notification 开启时大约每分钟查询一次。没有 Sticky Notification 时，设备大约每 30 分钟查询一次
- 一个 SMTP 账号，用于验证邮件和通知
- Android Studio 或 Android SDK，用于构建应用

### 使用 Docker Compose 运行

```bash
git clone https://github.com/textbee/textbee.git
cd textbee
cp .env.example .env
cp api/.env.example api/.env
cp web/.env.example web/.env
```

填写这三个 `.env` 文件。最先需要关注的变量：

| 文件 | 变量 | 值 |
|---|---|---|
| `.env` | `MONGO_ROOT_USER`、`MONGO_ROOT_PASS` | MongoDB 容器的登录信息。首次启动前设置你自己的值。只使用字母和数字 |
| `api/.env` | `MONGO_URI` | 与 `.env` 中相同的用户名和密码。示例 URI 已经指向 `textbee-db` 容器 |
| `api/.env` | `JWT_SECRET` | 必填。一个较长的随机字符串：运行 `openssl rand -hex 32` 生成 |
| `api/.env`、`web/.env` | `CLOUDFLARE_TURNSTILE_SECRET_KEY`、`NEXT_PUBLIC_TURNSTILE_SITE_KEY` | 你自己的 [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/) 密钥。示例密钥仅用于测试 |
| `api/.env` | `APP_PUBLIC_URL` | 你的仪表盘的公开 URL。用于邮件和重定向。`FRONTEND_URL` 是旧名称，在未设置 `APP_PUBLIC_URL` 时仍然有效 |
| `api/.env` | `API_PUBLIC_URL` | 你的 API 的公开 URL。用于邮件链接，也用于识别指回你自己 API 的 Webhook。只要设置了 `EMAIL_LINK_SECRET`，就要设置它，否则退订链接会指向托管 API |
| `api/.env` | `EMAIL_LINK_SECRET` | 一个较长的随机字符串，用于签名邮件中的退订链接和结账链接 |
| `api/.env` | `FIREBASE_*` | 来自 Firebase 服务账号 JSON 的字段。全部留空则不使用推送 |
| `api/.env` | `MAIL_*`、`ADMIN_EMAIL` | 你的 SMTP 服务器 |
| `api/.env` | `USE_SMS_QUEUE` | 设为 `true` 时通过 Redis 队列发送。定时消息需要开启它 |
| `web/.env` | `NEXT_PUBLIC_API_BASE_URL` | 你的 API URL，带 `/api/v1` |
| `web/.env` | `NEXTAUTH_SECRET`、`NEXTAUTH_URL` | 一个较长的随机字符串，以及仪表盘的公开 URL |

然后启动所有服务：

```bash
docker compose up -d
```

这会从源码构建 API 和 Web 镜像，并与 MongoDB 和 Redis 一起启动。仪表盘监听 3000 端口，API 监听 3001 端口。MongoDB（27018）和 Redis（6379）只接受来自服务器本机的连接。使用 `docker compose down` 停止。

要浏览数据库，可以启动可选的 Mongo Express 管理界面：

```bash
docker compose up -d --scale mongo-express=1
```

在服务器上打开 `http://localhost:8081`，用 `MONGO_ROOT_USER` 和 `MONGO_ROOT_PASS` 登录。下次运行普通的 `docker compose up -d` 时，它会停止。要从你的电脑访问仅限本机的端口，请使用 SSH 隧道：`ssh -L 8081:localhost:8081 your-server`。

### 更新现有部署

1. 运行 `git pull`。对比 `.env.example` 文件和你的 `.env` 文件，补上新变量。如果仓库根目录没有 `.env` 文件，复制 `.env.example`，并填入数据库现有的 MongoDB 登录信息。
2. 检查 `api/.env` 中的 `JWT_SECRET`。如果它为空或仍是示例值，API 不会启动。修改它之后，用户需要重新登录。API 密钥和已连接的手机继续正常工作。如果开启了手机登录而 `DEVICE_LINK_SECRET` 为空，每台手机在下次登录时会显示警告。
3. 运行 `docker compose up -d --build`。

更新会保留你的数据和 MongoDB 登录信息。修改 `MONGO_ROOT_PASS` 不会改变已有数据库的密码。

如果其他机器连接你服务器上的 MongoDB、Redis 或 Mongo Express，更新后请让它们通过 SSH 隧道连接。

### 不使用 Docker 运行

<details>
<summary><b>API、Web 和 VPS 配置</b></summary>

**API**（`api/`）：

```bash
cd api
cp .env.example .env   # then fill it in
pnpm install
pnpm build
pm2 start dist/main.js --name textbee-api
```

**Web**（`web/`）：

```bash
cd web
cp .env.example .env   # then fill it in
pnpm install
pnpm build
pm2 start pnpm --name textbee-web -- start
```

**反向代理**：把两者都放在 HTTPS 后面。[Caddy](https://caddyserver.com) 配置示例：

```
sms.example.com {
    reverse_proxy /api/* localhost:3001
    reverse_proxy /* localhost:3000
}
```

MongoDB 可以运行在同一台服务器上，也可以使用 [MongoDB Atlas](https://www.mongodb.com/cloud/atlas)。Redis 用于发送队列和后台任务；把 `REDIS_URL` 指向它。

</details>

### 构建 Android 应用

应用必须指向你的域名和你的 Firebase 项目。

1. 把你的 `google-services.json` 放到 `android/app/`。
2. 把 Android 项目中所有的 `textbee.dev` 替换为你自己的域名。然后在 `android/app/build.gradle` 的 `prod` flavor 中，把 `API_BASE_URL` 设置为你的 API 地址，并以斜杠结尾，例如 `https://sms.example.com/api/v1/`。
3. 按 [android/BUILD_VARIANTS_SETUP.md](android/BUILD_VARIANTS_SETUP.md#release-signing) 的说明，将四个 release 签名值（`TEXTBEE_KEYSTORE_PATH`、`TEXTBEE_KEYSTORE_PASSWORD`、`TEXTBEE_KEY_ALIAS`、`TEXTBEE_KEY_PASSWORD`）设置为环境变量，或写入 `android/keystore.properties`。
4. 构建 direct 渠道的生产版 APK：

   ```bash
   (cd android && ./gradlew assembleProdDirectRelease)
   ```

在手机上安装 APK，然后在你的仪表盘中添加它：点击 **Add device**，输入应用显示的代码。此登录方式默认开启。`api/.env` 中的 `APP_PUBLIC_URL` 必须是你的仪表盘地址，并且手机能够打开该地址（`localhost` 在手机上无法使用）。如果没有反向代理，或有多个反向代理，请将 `TRUST_PROXY_HOPS` 设为代理的数量（没有代理时为 `0`）。要关闭此登录方式，请设置 `DEVICE_LINKS_ENABLED=false`。如果你的 `api/.env` 来自旧版本，其中的 `DEVICE_LINKS_ENABLED` 和 `DEVICE_LINKS_IN_DASHBOARD` 可能仍为 `false`：请将两者都改为 `true`。修改后请重启 API（使用 Docker Compose 时：`docker compose up -d --force-recreate textbee-api`）。请先更新 API 和仪表盘，或与应用同时更新。你也可以在应用中扫描二维码或粘贴 API 密钥。

## 架构

textbee 由三部分组成：API、Android 应用和 Web 仪表盘。你的代码从不直接与手机通信。它调用 API，API 通过 Firebase Cloud Messaging 把每条消息推送到手机，手机再用自己的 SIM 卡通过运营商网络发出短信。

<p align="center">
  <img src=".github/assets/architecture.png" alt="textbee 架构：你的应用调用 textbee API，API 通过 Firebase Cloud Messaging 把消息推送到 Android 应用；手机通过运营商网络发送短信并回报状态；Webhook 把事件推送到你的服务器" width="900">
</p>

一条消息的流转过程：

1. **你的应用发送请求**：调用 REST API，或通过 JavaScript 或 Python SDK，或由 AI 智能体通过 MCP 发起。API 检查 API 密钥和套餐限制，把消息存为 `pending`，并选择设备。
2. **API 把发送任务放入队列，并推送到手机**：使用 Firebase Cloud Messaging。队列运行在 Redis 和 Bull 上。批量发送和定时发送在队列中等待，按节奏分批放出。无法使用 Google 推送的手机会主动向 API 获取待发送的消息，大约每分钟一次。
3. **Android 应用发送短信**：从你选择的 SIM 卡通过运营商网络发出，并回报每次状态变化：`dispatched`、`sent`、`delivered` 或 `failed`。
4. **收到的短信走相反的方向。** 手机收到消息，应用把它上传到 API，然后它出现在你的消息历史中。
5. **Webhook 通知你的服务器。** API 把收到的短信和短信状态更新转发到你的 Webhook 端点。每次推送都使用 HMAC-SHA256 签名，你可以验证它确实来自 textbee。

Web 仪表盘是一个 Next.js 应用，它和你的代码调用的是同一套 API。你可以在仪表盘中注册设备、创建 API 密钥、发送和读取消息，以及管理 Webhook。

| 目录 | 说明 | 技术栈 |
|---|---|---|
| [`api/`](api) | REST API、设备注册、发送队列、Webhook、计费 | NestJS、MongoDB、Redis（BullMQ）、Firebase Cloud Messaging |
| [`web/`](web) | 仪表盘：设备、API 密钥、消息、历史记录、Webhook | Next.js、React、Tailwind CSS |
| [`android/`](android) | 网关应用：收发短信，回报状态 | Kotlin、Jetpack Compose、WorkManager |
| [`docker-compose.yaml`](docker-compose.yaml) | 一条命令启动的自托管技术栈 | Docker |

## 常见问题

<details>
<summary><b>手机需要一直开着吗？</b></summary>

需要。消息通过手机发送，所以手机需要保持通电、运行应用并联网。一台插着充电器的闲置 Android 手机很适合作为专用网关。[保持手机在线指南](https://textbee.dev/docs/troubleshooting/keep-the-phone-online?ref=gh-readme)列出了需要修改的电池和后台设置。

</details>

<details>
<summary><b>发送太多消息，运营商会封我的号码吗？</b></summary>

运营商有自己的频率限制和反垃圾规则，因国家和套餐而异。个人使用和低发送量很少出问题。发送量较大时，把发送分散到多台设备或多张 SIM 卡上，并保持合理的频率。你需要自行确保遵守运营商的条款。

</details>

<details>
<summary><b>用这种方式发送营销短信合法吗？</b></summary>

大多数国家都对短信营销有监管。textbee 是一个工具。你需要自行获取收件人同意，并遵守适用于你和收件人的法律。

</details>

<details>
<summary><b>可以使用多台手机或多张 SIM 卡吗？</b></summary>

可以。在套餐允许的范围内注册任意数量的设备，并传入 `deviceId` 选择手机。在双卡手机上，传入 `simSubscriptionId` 选择 SIM 卡。详见[选择 SIM 卡](https://textbee.dev/docs/sending-sms/choosing-a-sim?ref=gh-readme)。

</details>

<details>
<summary><b>如何安装 Android 应用？</b></summary>

从 [Google Play](https://play.google.com/store/apps/details?id=app.textbee) 安装，之后应用会自动更新。

如果手机没有 Google Play，请从 [textbee.dev/download](https://textbee.dev/download?ref=gh-readme) 下载 APK，然后在手机上打开它。下载页面列出了每个安装步骤。如果 Android 把短信权限显示为灰色，请查看[短信权限指南](https://textbee.dev/blog/android-15-send-sms-permission-guide?ref=gh-readme)。

这是两个独立的应用，不能互相覆盖安装。如果你在用 APK 版，它会继续正常工作。想换成 Google Play 版并保留原来的设备，请查看[切换步骤](https://textbee.dev/docs/getting-started/reconnecting-an-old-device?ref=gh-readme#switch-from-the-apk-to-google-play)。

</details>

<details>
<summary><b>托管服务收费多少？</b></summary>

有免费套餐，也有限额更高、设备更多的付费套餐。详见 [textbee.dev/pricing](https://textbee.dev/pricing?ref=gh-readme)。自托管没有套餐限制。

</details>

<details>
<summary><b>支持 iPhone 吗？</b></summary>

不支持。iOS 不允许应用代你发送或读取短信。网关应用只支持 Android。不过你仍然可以从任何设备或平台调用 API。

</details>

## 参与贡献

欢迎贡献：修复 bug、新功能、文档和翻译。可以从 [good first issues](https://github.com/textbee/textbee/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) 和 [help wanted](https://github.com/textbee/textbee/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22) 开始。

1. [Fork](https://github.com/textbee/textbee/fork) 这个仓库，并从 `main` 创建一个分支。
2. 完成修改，写清楚提交信息。
3. 向 `main` 提交 Pull Request，说明改了什么以及为什么改。

### 在本地运行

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

在 Android Studio 中打开 `android/` 文件夹中的 Android 项目。它有 `dev` 和 `prod` 两个构建变体，说明见 [android/BUILD_VARIANTS_SETUP.md](android/BUILD_VARIANTS_SETUP.md)。

## 社区与支持

- [Discord](https://textbee.dev/discord)：提问、求助和公告
- [Telegram](https://t.me/textbeedev)：社区聊天和求助
- [GitHub Issues](https://github.com/textbee/textbee/issues/new)：bug 报告和功能请求
- [文档](https://textbee.dev/docs?ref=gh-readme)和[常见问题](https://textbee.dev/docs/faq?ref=gh-readme)
- 邮箱：[contact@textbee.dev](mailto:contact@textbee.dev)

## 谁在开发 textbee

textbee 由 [Nuver Labs](https://nuverlabs.com/?utm_source=textbee&utm_medium=github&utm_campaign=readme) 开发和维护，这是一家制作开发者工具和 AI 产品的小型软件工作室。团队也提供[定制开发](https://textbee.dev/services?ref=gh-readme)服务：基于 textbee 的集成、短信工作流和自托管部署。

## 安全

不要为安全漏洞创建公开 issue。请[在 GitHub 上私下报告](https://github.com/textbee/textbee/security/advisories/new)，或发邮件到 [contact@textbee.dev](mailto:contact@textbee.dev)。详见 [SECURITY.md](SECURITY.md)。

## 许可证

textbee 基于 [GNU Affero General Public License v3.0](LICENSE) 开源。

Google Play 和 Google Play 徽标是 Google LLC 的商标。
