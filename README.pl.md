<!-- Translated from README.md on 2026-12-18. When README.md changes, update this file. -->
<p align="center">
  <a href="https://textbee.dev/pl?ref=gh-readme">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/assets/readme-banner-dark.png">
      <img src=".github/assets/readme-banner-light.png" alt="textbee: Twój telefon z Androidem jest teraz bramką SMS" width="900">
    </picture>
  </a>
</p>

<h1 align="center">textbee: bramka SMS open source na Androida</h1>

<p align="center">
  Zamień telefon z Androidem w API SMS. Wysyłaj i odbieraj SMS-y ze swoich aplikacji, skryptów i agentów AI przez REST, webhooki i MCP.<br>
  Bez konta w Twilio, bez wynajętego numeru, bez opłat za wiadomość. Hostuj samodzielnie albo korzystaj z darmowego planu hostowanego.
</p>

<p align="center">
  <a href="https://textbee.dev/pl?ref=gh-readme"><b>Strona</b></a> ·
  <a href="https://textbee.dev/docs?ref=gh-readme"><b>Dokumentacja</b></a> ·
  <a href="https://textbee.dev/docs/api-reference?ref=gh-readme"><b>Dokumentacja API</b></a> ·
  <a href="https://textbee.dev/pl/download?ref=gh-readme"><b>Pobierz aplikację</b></a> ·
  <a href="https://textbee.dev/discord"><b>Discord</b></a> ·
  <a href="https://t.me/textbeedev"><b>Telegram</b></a> ·
  <a href="#uruchomienie-na-własnym-serwerze"><b>Własny serwer</b></a>
</p>

<p align="center">
  <a href="https://play.google.com/store/apps/details?id=app.textbee"><img src=".github/assets/google-play/pl.png" alt="Pobierz z Google Play" height="50"></a>
</p>

<p align="center">
  <a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.es.md">Español</a> · <a href="README.pt-BR.md">Português (Brasil)</a> · <a href="README.fr.md">Français</a> · <a href="README.de.md">Deutsch</a> · <b>Polski</b>
</p>

<p align="center"><sub>To tłumaczenie angielskiego README. Jeśli oba pliki się różnią, obowiązuje angielskie README.</sub></p>

<p align="center">
  <a href="https://github.com/textbee/textbee"><img src="https://img.shields.io/github/stars/textbee/textbee?style=flat&logo=github&color=f97316" alt="Gwiazdki na GitHubie"></a>
  <a href="https://github.com/textbee/textbee/releases"><img src="https://img.shields.io/github/v/release/textbee/textbee?style=flat&color=f97316" alt="Najnowsza wersja"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/textbee/textbee?style=flat" alt="Licencja AGPLv3"></a>
  <a href="https://github.com/textbee/textbee/actions/workflows/api.yaml"><img src="https://github.com/textbee/textbee/actions/workflows/api.yaml/badge.svg" alt="Build: API"></a>
  <a href="https://github.com/textbee/textbee/actions/workflows/web.yaml"><img src="https://github.com/textbee/textbee/actions/workflows/web.yaml/badge.svg" alt="Build: web"></a>
  <a href="https://github.com/textbee/textbee/actions/workflows/android.yaml"><img src="https://github.com/textbee/textbee/actions/workflows/android.yaml/badge.svg" alt="Build: Android"></a>
  <a href="https://www.npmjs.com/package/@textbee/sdk"><img src="https://img.shields.io/npm/v/@textbee/sdk?style=flat&label=%40textbee%2Fsdk&logo=npm" alt="npm: @textbee/sdk"></a>
  <a href="https://pypi.org/project/textbee/"><img src="https://img.shields.io/pypi/v/textbee?style=flat&label=pypi%3A%20textbee&logo=pypi&logoColor=white" alt="PyPI: textbee"></a>
  <a href="https://textbee.dev/discord"><img src="https://img.shields.io/discord/1236287182940016723?style=flat&label=Discord&logo=discord&logoColor=white" alt="Discord"></a>
</p>

## Czym jest textbee?

textbee to **bramka SMS** open source, dostępna za darmo. Wysyła i odbiera SMS-y przez telefon z Androidem i jego kartę SIM. Twój kod łączy się z REST API, API przekazuje każdą wiadomość do telefonu, a telefon wysyła ją przez sieć operatora. Wiadomości przychodzące wracają do Ciebie przez API, panel webowy lub webhooki.

To gotowa **alternatywa dla Twilio** do kodów OTP, alertów, przypomnień i dwukierunkowych SMS-ów, w cenie Twojej taryfy u operatora. Korzysta z niej ponad 50 000 programistów i firm, a cały stos jest w tym repozytorium: API w NestJS, panel w Next.js i aplikacja na Androida w Kotlinie. textbee tworzy i utrzymuje [Nuver Labs](https://nuverlabs.com/?utm_source=textbee&utm_medium=github&utm_campaign=readme), małe studio oprogramowania.

## Spis treści

- [Dlaczego textbee?](#dlaczego-textbee)
- [Funkcje](#funkcje)
- [Szybki start](#szybki-start)
- [Wysyłanie SMS-ów](#wysyłanie-sms-ów)
- [Odbieranie SMS-ów](#odbieranie-sms-ów)
- [Webhooki](#webhooki)
- [Użycie z agentami AI (MCP)](#użycie-z-agentami-ai-mcp)
- [SDK i integracje](#sdk-i-integracje)
- [Zastosowania](#zastosowania)
- [Zrzuty ekranu](#zrzuty-ekranu)
- [Bądź na bieżąco](#bądź-na-bieżąco)
- [Uruchomienie na własnym serwerze](#uruchomienie-na-własnym-serwerze)
- [Architektura](#architektura)
- [FAQ](#faq)
- [Współtworzenie](#współtworzenie)
- [Społeczność i pomoc](#społeczność-i-pomoc)
- [Kto tworzy textbee](#kto-tworzy-textbee)
- [Bezpieczeństwo](#bezpieczeństwo)
- [Licencja](#licencja)

## Dlaczego textbee?

| | textbee | Twilio i podobne API SMS |
|---|---|---|
| **Koszt jednego SMS-a** | Twoja taryfa u operatora, często bez opłat za SMS-y albo z SMS-ami bez limitu | Opłata za wiadomość plus miesięczna opłata za numer |
| **Numer nadawcy** | Twoja własna karta SIM. Odbiorcy widzą prawdziwy lokalny numer | Wynajęty numer, często oznaczany jako nieznany |
| **Konfiguracja** | Około 2 minut: zainstaluj aplikację, kliknij Sign in with textbee | Zatwierdzenie konta, formularze zgodności, rejestracja numeru |
| **Odbieranie SMS-ów** | Tak, na tej samej karcie SIM | Tak, na wynajętym numerze |
| **Własny serwer** | Tak, pełna kontrola nad Twoimi danymi | Nie |
| **Open source** | Tak, AGPLv3 | Nie |
| **Współpraca z agentami AI** | Tak, oficjalny serwer MCP | Tylko rozwiązania firm trzecich |

## Funkcje

**Wysyłanie**
- Wysyłaj SMS-y przez REST API, panel webowy lub oficjalne SDK dla [JavaScriptu](https://github.com/textbee/textbee-js) i [Pythona](https://github.com/textbee/textbee-python)
- Masowa wysyłka SMS przez wgranie pliku CSV lub Excela, przez API, SDK, serwer MCP lub n8n, w tempie, które mieści się w limitach operatorów, z możliwością wstrzymania i anulowania
- Zapisane szablony wiadomości ze zmiennymi `{{ variable }}` w panelu, API, SDK, serwerze MCP i n8n
- Zaplanowane wiadomości z wyprzedzeniem do 72 godzin
- Wiele urządzeń i wiele kart SIM: wybierz telefon i kartę SIM dla każdej wiadomości
- Status doręczenia każdej wiadomości: `pending`, `dispatched`, `sent`, `delivered`, `failed`

**Odbieranie**
- Odbieraj SMS-y na telefonie i czytaj je przez API lub w panelu
- Historia wiadomości na poziomie konta: jedno wywołanie obejmuje wszystkie urządzenia
- Rozmowy: wiadomości pogrupowane według kontaktu, z oznaczeniem nieprzeczytanych, wyszukiwaniem i polem odpowiedzi w panelu. Ta sama lista jest w API, SDK, serwerze MCP i n8n
- Filtry SMS na telefonie: przekazuj dalej tylko potrzebne wiadomości, z regułami zezwalania lub blokowania według nadawcy i treści

**Integracje**
- Webhooki dla odebranych wiadomości i raportów doręczenia, podpisane HMAC-SHA256
- Oficjalny [serwer MCP](https://github.com/textbee/textbee-mcp) dla Claude, Cursora i innych agentów AI
- Przewodniki: n8n, Zapier, Make, Home Assistant, Node-RED, Arkusze Google, Slack, Shopify, WooCommerce i GoHighLevel

**Zarządzanie**
- Klucze API, które możesz unieważniać pojedynczo
- Panel webowy do urządzeń, wykorzystania, historii i webhooków
- Alerty offline: e-mail, powiadomienie w panelu i zdarzenia webhooka `DEVICE_OFFLINE` / `DEVICE_ONLINE`, gdy urządzenie przestaje wysyłać sygnały heartbeat
- Hostuj samodzielnie z Docker Compose albo korzystaj z usługi hostowanej na [textbee.dev](https://textbee.dev/pl?ref=gh-readme)

## Szybki start

Potrzebujesz telefonu z Androidem (Android 7.0 lub nowszy) i karty SIM. Od wersji 2.12.0 aplikacja działa też na telefonach bez usług Google. Aplikacja jest dostępna w [Google Play](https://play.google.com/store/apps/details?id=app.textbee). Na telefonie bez Google Play użyj pliku APK ze strony [textbee.dev/download](https://textbee.dev/pl/download?ref=gh-readme).

1. Załóż konto na [textbee.dev](https://textbee.dev/pl?ref=gh-readme).
2. Zainstaluj aplikację na Androida z [Google Play](https://play.google.com/store/apps/details?id=app.textbee) albo z pliku APK ze strony [textbee.dev/download](https://textbee.dev/pl/download?ref=gh-readme).
3. Otwórz aplikację. Na ekranie **Connect this phone** kliknij **Sign in with textbee**. Aplikacja pokaże krótki kod.
4. Zatwierdź kod. Na telefonie kliknij **Continue on this phone** i zaloguj się. Na komputerze kliknij **Add device** w [panelu](https://textbee.dev/dashboard?ref=gh-readme) i wpisz kod na karcie **Enter code**. Potem kliknij **Connect device**.
5. Przyznaj uprawnienia SMS, gdy aplikacja o nie poprosi.
6. Wyślij pierwszą wiadomość z panelu. Aby wysyłać ze swojego kodu, kliknij **Generate API Key** w panelu i użyj klucza tak, jak pokazano niżej.

Jeśli masz aplikację w wersji 2.10.0 lub starszej albo klikniesz w niej **Use an API key instead**, połącz telefon przez klucz API: w panelu kliknij **Add device**, otwórz kartę **QR code or API key** i zeskanuj kod QR w aplikacji. Tak powstaje klucz API, a urządzenie zostaje dodane do konta. Aplikacja z Google Play nie ma skanera QR, więc wklej w niej klucz.

To cała konfiguracja. [Przewodnik „Pierwsze kroki”](https://textbee.dev/docs/getting-started?ref=gh-readme) opisuje każdy krok ze zrzutami ekranu.

Jeśli textbee oszczędza Ci pieniądze lub czas, [daj repozytorium gwiazdkę](https://github.com/textbee/textbee). To pomaga innym programistom je znaleźć.

## Wysyłanie SMS-ów

Jedno żądanie. Wiadomości wychodzą przez Twoje urządzenie domyślne albo przez włączone urządzenie z najnowszym sygnałem heartbeat. Przekaż `deviceId`, aby wybrać telefon, `simSubscriptionId`, aby wybrać kartę SIM, albo `scheduledAt`, aby wysłać później.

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
<summary><b>JavaScript / TypeScript</b> (oficjalne SDK)</summary>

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

Bez zależności, z pełnym typowaniem, działa na Node 18+, Bun, Deno, Cloudflare Workers i Vercel Edge. Zobacz [textbee/textbee-js](https://github.com/textbee/textbee-js).

</details>

<details>
<summary><b>Node.js</b> (fetch, bez SDK)</summary>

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
<summary><b>Python</b> (oficjalne SDK)</summary>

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

Bez zależności, z pełnym typowaniem, działa z Pythonem 3.9+. Zobacz [textbee/textbee-python](https://github.com/textbee/textbee-python).

</details>

<details>
<summary><b>Python</b> (requests, bez SDK)</summary>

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

Przy dużej liście użyj zadania masowej wysyłki: `POST /gateway/bulk-jobs` tworzy je z jednym szablonem wiadomości i zmiennymi `{{ variable }}`, `POST /gateway/bulk-jobs/{id}/rows` dodaje do 5000 odbiorców na wywołanie, a `POST /gateway/bulk-jobs/{id}/start` je uruchamia. Uruchomione zadanie możesz wstrzymać, wznowić lub anulować. Zobacz [przewodnik po masowej wysyłce SMS](https://textbee.dev/docs/sending-sms/sending-bulk-sms?ref=gh-readme).

Aby użyć tekstu wiele razy, zapisz go jako szablon przez `POST /gateway/templates`. Potem wyślij `templateId` i `variables` w `POST /gateway/send-sms` albo `templateId` w `POST /gateway/bulk-jobs`. Zmienna może mieć wartość domyślną: `{{ name | there }}` używa there, gdy zmienna name jest pusta. Dodaj `"strictVariables": true`, aby odrzucić wysyłkę albo pominąć wiersz masowej wysyłki, gdy zmienna nie ma wartości ani wartości domyślnej. Zobacz [przewodnik po szablonach wiadomości](https://textbee.dev/docs/sending-sms/message-templates?ref=gh-readme).

Każdy endpoint, pole i kod błędu znajdziesz w [dokumentacji API](https://textbee.dev/docs/api-reference?ref=gh-readme). API udostępnia też interaktywną stronę OpenAPI (Swagger) pod adresem [api.textbee.dev](https://api.textbee.dev).

## Odbieranie SMS-ów

Włącz opcję **Receive SMS** w aplikacji na Androida. Wiadomości przychodzące są wtedy dostępne przez API, w panelu i przez webhooki. Historia jest na poziomie konta, więc jedno wywołanie obejmuje wszystkie urządzenia.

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

Aby czytać wiadomości z jednym kontaktem, dodaj `contact=%2B15555550123` (zakodowany `+15555550123`) do `GET /gateway/messages`. `GET /gateway/conversations` zwraca jeden wpis na kontakt, z najnowszą wiadomością i informacją, czy rozmowa jest nieprzeczytana. `GET /gateway/conversations/unread-count` liczy nieprzeczytane rozmowy, a `POST /gateway/conversations/read` z polem `contact` oznacza jedną z nich jako przeczytaną. Panel pokazuje tę samą listę w **Messaging** > **Conversations**.

```bash
curl "https://api.textbee.dev/api/v1/gateway/conversations" \
  -H "x-api-key: YOUR_API_KEY"
```

Przeczytaj [przewodnik po odbieraniu SMS-ów](https://textbee.dev/docs/receiving-sms?ref=gh-readme), aby poznać paginację, filtry, rozmowy i szczegóły kart SIM.

## Webhooki

Odbieraj zdarzenia na swoim serwerze w chwili, gdy zachodzą. Utwórz subskrypcję w panelu lub przez API, a potem obsłuż te zdarzenia:

| Zdarzenie | Kiedy występuje |
|---|---|
| `MESSAGE_RECEIVED` | Telefon odebrał SMS |
| `MESSAGE_SENT` | Operator przyjął wychodzący SMS |
| `MESSAGE_DELIVERED` | Telefon odbiorcy potwierdził doręczenie |
| `MESSAGE_FAILED` | Nie udało się wysłać wiadomości |
| `SMS_STATUS_UPDATED` | Każda zmiana statusu wiadomości wychodzącej |
| `DEVICE_OFFLINE` | Urządzenie przestało się zgłaszać i wysłano jego alert offline |
| `DEVICE_ONLINE` | To urządzenie znowu się zgłosiło |

`DEVICE_ONLINE` nie przychodzi po każdym `DEVICE_OFFLINE`. Nie przychodzi, gdy alerty offline tego urządzenia są wyłączone, gdy urządzenie jest wyłączone lub usunięte albo gdy alerty urządzeń lub ich wiadomość o powrocie online są wyłączone. Sprawdź `lastHeartbeat` na liście urządzeń, aby zobaczyć, czy urządzenie znowu się zgłasza.

Każde żądanie webhooka ma nagłówek `X-Signature`: HMAC-SHA256 surowej treści, z sekretem podpisu subskrypcji jako kluczem. Zweryfikuj go, zanim zaufasz danym.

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

Ponawianie, wstrzymywanie i pełny format danych opisuje [dokumentacja webhooków](https://textbee.dev/docs/webhooks?ref=gh-readme).

## Użycie z agentami AI (MCP)

Dzięki oficjalnemu [serwerowi MCP textbee](https://github.com/textbee/textbee-mcp) numer telefonu dostają Claude, Cursor i każdy klient zgodny z MCP. 26 narzędzi w serwerze lokalnym, 22 w hostowanym konektorze z logowaniem. Limity planu obowiązują po stronie serwera, jak przy każdej innej wysyłce.

| Narzędzie | Co robi |
|---|---|
| `send_sms` | Wysyła SMS do jednego lub wielu odbiorców |
| `wait_for_incoming_sms` | Czeka na odpowiedź, kod logowania lub potwierdzenie z podanych numerów lub z podanymi słowami |
| `get_message_status` | Sprawdza doręczenie wysyłki dla każdego odbiorcy, z przyczyną ewentualnego błędu |
| `get_messages` | Czyta wysłane i odebrane wiadomości ze wszystkich urządzeń |
| `get_conversation` | Czyta wszystkie wiadomości z jedną osobą, od najstarszych |
| `list_conversations` | Wyświetla jedną rozmowę na kontakt, od najnowszych, z oznaczeniem nieprzeczytanych |
| `count_unread_conversations` | Liczy nieprzeczytane rozmowy, do 100 |
| `mark_conversation_read` | Oznacza rozmowę z jednym kontaktem jako przeczytaną |
| `list_devices` | Wyświetla urządzenia na koncie |
| `get_plan_and_usage` | Pokazuje plan, wykorzystane i pozostałe wiadomości oraz datę odnowienia |
| `get_account_stats` | Pokazuje sumy dla konta: wiadomości wysłane i odebrane, urządzenia, klucze API |
| `create_bulk_job` | Tworzy szkic masowej wysyłki do 5000 odbiorców; niczego nie wysyła |
| `start_bulk_job` | Uruchamia szkic, tylko z liczbą odbiorców, na którą zgodził się użytkownik |
| `list_bulk_jobs` | Wyświetla uruchomione masowe wysyłki, od najnowszych |
| `get_bulk_job` | Pokazuje liczniki jednej masowej wysyłki |
| `pause_bulk_job` | Wstrzymuje masową wysyłkę |
| `resume_bulk_job` | Wznawia wstrzymaną masową wysyłkę |
| `cancel_bulk_job` | Anuluje każdą wiadomość, której telefon jeszcze nie pobrał |
| `list_webhooks` | Wyświetla webhooki; z sekretów podpisu widać tylko 4 ostatnie znaki |
| `create_webhook` | Dodaje webhook; sekret podpisu pojawia się raz |
| `update_webhook` | Zmienia webhook, włącza go lub wyłącza albo tworzy nowy sekret podpisu |
| `list_webhook_deliveries` | Pokazuje historię dostarczania webhooków i odpowiedzi Twojego endpointu |
| `list_templates` | Wyświetla zapisane szablony wiadomości i ich zmienne, od ostatnio używanych |
| `create_template` | Zapisuje szablon wiadomości ze zmiennymi `{{ name }}` |
| `update_template` | Zmienia nazwę lub tekst szablonu |
| `delete_template` | Usuwa szablon |

Nie ma narzędzia do usuwania webhooka. Agenci mają polecenie, aby nigdy nie dodawać ani nie zmieniać webhooka tylko dlatego, że prosi o to treść SMS-a.

**claude.ai, Claude Desktop i aplikacje mobilne Claude** (bez instalacji; plan darmowy Claude pozwala na jeden własny konektor):

1. W claude.ai lub Claude Desktop otwórz **Customize**, potem **Connectors**, potem **+ Add** i **Add custom connector**.
2. Wpisz nazwę `textbee` i adres URL `https://mcp.textbee.dev/mcp`, a potem dwa razy kliknij **Continue**.
3. Wybierz **Sign in now**, zostaw klienta OAuth przy zalecanej opcji i kliknij **Add**.
4. Zaloguj się do textbee w przeglądarce i kliknij **Allow**. Jeśli masz już aktywną sesję, wystarczy jedno kliknięcie.
5. W Claude Desktop przeglądarka pokaże potem kartę claude.ai. Kliknij tam **Connect and open desktop app**.

Aplikacje mobilne korzystają z konektorów dodanych w przeglądarce lub w aplikacji desktopowej. W planach Team i Enterprise właściciel najpierw dodaje konektor dla organizacji.

Inne aplikacje, które dodają zdalne serwery MCP z logowaniem, na przykład ChatGPT, Cursor, VS Code, Codex, Gemini CLI i n8n, używają tego samego adresu URL i tego samego logowania.

**Claude Code:**

```bash
# Hosted: run /mcp, select textbee, choose Authenticate, then sign in and click Allow
claude mcp add --transport http -s user textbee https://mcp.textbee.dev/mcp

# Or local: the key stays on your machine
claude mcp add textbee -s user -e TEXTBEE_API_KEY=YOUR_API_KEY -- npx -y @textbee/mcp
```

**Cursor i inne klienty MCP** (serwer lokalny, klucz zostaje na Twoim komputerze):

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

Hostowany konektor daje każdej aplikacji własny, ograniczony dostęp. Aplikacja może wysyłać SMS-y z Twoich urządzeń, czytać wysłane i odebrane wiadomości oraz widzieć Twoje urządzenia. Jej narzędzia pokazują też wykorzystanie planu i sumy dla konta, czytają rozmowy i oznaczają je jako przeczytane, pokazują, wstrzymują i anulują masowe wysyłki, dodają i zmieniają webhooki oraz zarządzają szablonami wiadomości. Ma 22 z 26 narzędzi: nie może utworzyć, uruchomić ani wznowić masowej wysyłki, czytać historii dostarczania webhooków ani zmieniać Twojego konta, płatności ani kluczy API. textbee wysyła Ci e-mail przy każdym nowym połączeniu. Aby odłączyć aplikację, otwórz w panelu **API Keys**, a potem **Connected apps**. Klienty, które nie obsługują logowania, mogą zamiast tego wysyłać klucz API w nagłówku `x-textbee-api-key`.

Masz własny serwer? Użyj tego samego hostowanego adresu URL i kliknij **Use a self-hosted server** na stronie logowania. Żądania i klucz API przechodzą wtedy przez mcp.textbee.dev. Aby połączyć się bezpośrednio, uruchom serwer lokalny z `TEXTBEE_BASE_URL`. Pełna konfiguracja: [textbee.dev/mcp](https://textbee.dev/mcp?ref=gh-readme) i [dokumentacja MCP](https://textbee.dev/docs/agents/mcp?ref=gh-readme).

## SDK i integracje

| | Co to jest | Gdzie |
|---|---|---|
| **SDK dla JavaScriptu** | `@textbee/sdk`: typowany klient do wysyłki, zadań masowej wysyłki, rozmów, szablonów i webhooków, iterowania po wiadomościach, weryfikacji webhooków i liczenia segmentów | [textbee/textbee-js](https://github.com/textbee/textbee-js) · [npm](https://www.npmjs.com/package/@textbee/sdk) |
| **SDK dla Pythona** | `textbee`: ten sam klient dla Pythona 3.9+, bez zależności | [textbee/textbee-python](https://github.com/textbee/textbee-python) · [PyPI](https://pypi.org/project/textbee/) |
| **Serwer MCP** | `@textbee/mcp`: wysyłaj i czytaj SMS-y z dowolnego klienta MCP, hostowany lub lokalny | [textbee/textbee-mcp](https://github.com/textbee/textbee-mcp) · [npm](https://www.npmjs.com/package/@textbee/mcp) |
| **REST API** | Dowolny język z klientem HTTP | [Dokumentacja API](https://textbee.dev/docs/api-reference?ref=gh-readme) |

Przewodniki krok po kroku dla narzędzi no-code i automatyzacji:

[n8n](https://textbee.dev/integrations/n8n?ref=gh-readme) · [Zapier](https://textbee.dev/integrations/zapier?ref=gh-readme) · [Make](https://textbee.dev/integrations/make?ref=gh-readme) · [Home Assistant](https://textbee.dev/integrations/home-assistant?ref=gh-readme) · [Node-RED](https://textbee.dev/integrations/node-red?ref=gh-readme) · [Arkusze Google](https://textbee.dev/integrations/google-sheets?ref=gh-readme) · [Slack](https://textbee.dev/integrations/slack?ref=gh-readme) · [Shopify](https://textbee.dev/integrations/shopify?ref=gh-readme) · [WooCommerce](https://textbee.dev/integrations/woocommerce?ref=gh-readme) · [GoHighLevel](https://textbee.dev/integrations/gohighlevel?ref=gh-readme)

## Zastosowania

- **Kody OTP i 2FA**: SMS-y weryfikacyjne z lokalnego numeru, który Twoi użytkownicy rozpoznają
- **Powiadomienia o zamówieniach i wizytach**: potwierdzenia, przypomnienia i informacje o dostawie z Twojego własnego numeru
- **Alerty i monitoring**: alerty z serwerów, zadań cron, monitoringu dostępności i automatyki domowej, które docierają do Ciebie nawet wtedy, gdy powiadomienia push nie docierają
- **Dwukierunkowe SMS-y**: obsługa odpowiedzi, zgody wyrażane słowem kluczowym i rozmowy z obsługą klienta przez webhooki
- **Kontakt z potencjalnymi klientami i SMS z formularza**: odpisz potencjalnemu klientowi w chwili, gdy wyśle formularz
- **Masowe ogłoszenia**: wgranie pliku CSV lub Excela z listą kontaktów, w tempie zgodnym z limitami operatorów
- **Agenci AI**: pozwól agentowi wysłać SMS i przeczytać odpowiedź

## Zrzuty ekranu

<details>
<summary><b>Panel webowy i aplikacja na Androida</b></summary>

<p align="center">
  <img src=".github/assets/send-sms.png" alt="Wysyłanie SMS-ów z panelu webowego textbee" width="800">
</p>
<p align="center">
  <img src=".github/assets/message-history.png" alt="Historia wiadomości SMS ze wszystkich urządzeń" width="800">
</p>
<p align="center">
  <img src=".github/assets/bulk-send.png" alt="Masowa wysyłka SMS z pliku CSV" width="800">
</p>
<p align="center">
  <img src=".github/assets/webhooks.png" alt="Subskrypcje webhooków dla przychodzących SMS-ów i raportów doręczenia" width="800">
</p>
<p align="center">
  <img src=".github/assets/app-dashboard.png" alt="Ekran główny aplikacji textbee na Androida" width="300">
</p>

</details>

## Bądź na bieżąco

textbee co kilka tygodni dostarcza nowe funkcje i poprawki w API, panelu i aplikacji na Androida.

- **[Lista zmian](https://textbee.dev/changelog?ref=gh-readme)**: wszystkie zmiany widoczne dla użytkowników, od najnowszych. Sprawdź ją przed aktualizacją aplikacji na Androida albo gdy pole w API wygląda na nowe.
- **[Blog](https://textbee.dev/blog?ref=gh-readme)**: przewodniki i poradniki o automatyzacji SMS, doręczaniu kodów OTP, webhookach, hostowaniu na własnym serwerze i łączeniu textbee z narzędziami takimi jak n8n, Zapier i Home Assistant.
- **[GitHub Releases](https://github.com/textbee/textbee/releases)**: oznaczone tagami wersje tego repozytorium. Obserwuj repozytorium, aby dostawać powiadomienia.

## Uruchomienie na własnym serwerze

textbee możesz w całości uruchomić na własnym serwerze. Uruchamiasz API, panel webowy, MongoDB i Redis. Tworzysz projekt Firebase do wiadomości push i budujesz aplikację na Androida dla swojej domeny. Wszystkie wiadomości i dane kont zostają w Twojej bazie danych.

Pełny przewodnik, z opisem każdej zmiennej środowiskowej, jest na stronie [textbee.dev/docs/self-hosting](https://textbee.dev/docs/self-hosting?ref=gh-readme). Krótka wersja jest poniżej.

### Czego potrzebujesz

- Serwer z Dockerem albo z Node.js 24.15 lub nowszym, `pnpm`, `pm2`, MongoDB i Redis
- Domena z HTTPS. Telefon i Twój kod łączą się z API przez internet
- Projekt [Firebase](https://firebase.google.com) z włączonym Cloud Messaging: plik `google-services.json` do zbudowania aplikacji na Androida i klucz konta usługi dla API. Klucz jest opcjonalny. Bez niego każde urządzenie pyta API o swoje wiadomości i wymaga aplikacji w wersji 2.12.0 lub nowszej. Wersja `direct` z kroków poniżej pyta mniej więcej co minutę, gdy jej Sticky Notification jest włączone. Bez Sticky Notification urządzenie pyta mniej więcej co 30 minut
- Konto SMTP do e-maili weryfikacyjnych i powiadomień
- Android Studio lub Android SDK do zbudowania aplikacji

### Uruchomienie z Docker Compose

```bash
git clone https://github.com/textbee/textbee.git
cd textbee
cp .env.example .env
cp api/.env.example api/.env
cp web/.env.example web/.env
```

Uzupełnij trzy pliki `.env`. Najważniejsze zmienne na początek:

| Plik | Zmienna | Wartość |
|---|---|---|
| `.env` | `MONGO_ROOT_USER`, `MONGO_ROOT_PASS` | Dane logowania do kontenera MongoDB. Ustaw własne dane przed pierwszym uruchomieniem. Używaj liter i cyfr |
| `api/.env` | `MONGO_URI` | Ten sam użytkownik i hasło co w `.env`. Przykładowy URI już wskazuje na kontener `textbee-db` |
| `api/.env` | `JWT_SECRET` | Wymagany. Długi losowy ciąg znaków: uruchom `openssl rand -hex 32` |
| `api/.env`, `web/.env` | `CLOUDFLARE_TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Twoje własne klucze [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/). Przykładowe klucze służą tylko do testów |
| `api/.env` | `APP_PUBLIC_URL` | Publiczny adres URL Twojego panelu. Używany w e-mailach i przekierowaniach. `FRONTEND_URL` to starsza nazwa i nadal działa, gdy `APP_PUBLIC_URL` nie jest ustawiony |
| `api/.env` | `API_PUBLIC_URL` | Publiczny adres URL Twojego API. Używany w linkach w e-mailach i do wykrywania webhooków, które wskazują z powrotem na Twoje API. Ustaw go zawsze, gdy ustawiony jest `EMAIL_LINK_SECRET`, inaczej linki do wypisania się prowadzą do hostowanego API |
| `api/.env` | `EMAIL_LINK_SECRET` | Długi losowy ciąg znaków, który podpisuje linki do wypisania się i linki do płatności w e-mailach |
| `api/.env` | `FIREBASE_*` | Pola z pliku JSON konta usługi Firebase. Zostaw wszystkie puste, aby działać bez push |
| `api/.env` | `MAIL_*`, `ADMIN_EMAIL` | Twój serwer SMTP |
| `api/.env` | `USE_SMS_QUEUE` | `true`, aby wysyłki szły przez kolejkę Redis. Wymagają tego zaplanowane wiadomości |
| `web/.env` | `NEXT_PUBLIC_API_BASE_URL` | Adres URL Twojego API z `/api/v1` |
| `web/.env` | `NEXTAUTH_SECRET`, `NEXTAUTH_URL` | Długi losowy ciąg znaków i publiczny adres URL panelu |

Potem uruchom wszystko:

```bash
docker compose up -d
```

To polecenie buduje obrazy API i web ze źródeł i uruchamia je razem z MongoDB i Redis. Panel nasłuchuje na porcie 3000, a API na porcie 3001. MongoDB (27018) i Redis (6379) przyjmują połączenia tylko z samego serwera. Zatrzymaj wszystko poleceniem `docker compose down`.

Aby przeglądać bazę danych, uruchom opcjonalny panel administracyjny Mongo Express:

```bash
docker compose up -d --scale mongo-express=1
```

Otwórz `http://localhost:8081` na serwerze i zaloguj się danymi `MONGO_ROOT_USER` i `MONGO_ROOT_PASS`. Następne zwykłe `docker compose up -d` go zatrzymuje. Aby ze swojego komputera dostać się do portu dostępnego tylko lokalnie, użyj tunelu SSH: `ssh -L 8081:localhost:8081 your-server`.

### Aktualizacja istniejącej instalacji

1. Uruchom `git pull`. Porównaj pliki `.env.example` ze swoimi plikami `.env` i dodaj nowe zmienne. Jeśli w katalogu głównym repozytorium nie ma pliku `.env`, skopiuj `.env.example` i wpisz dane logowania do MongoDB, które Twoja baza danych już ma.
2. Sprawdź `JWT_SECRET` w `api/.env`. API nie uruchomi się, gdy ta wartość jest pusta lub nadal przykładowa. Po jej zmianie użytkownicy muszą zalogować się ponownie. Klucze API i połączone telefony działają dalej. Jeśli logowanie na telefonie jest włączone, a `DEVICE_LINK_SECRET` jest pusty, każdy telefon pokaże ostrzeżenie przy następnym logowaniu.
3. Uruchom `docker compose up -d --build`.

Aktualizacja zachowuje Twoje dane i dane logowania do MongoDB. Zmiana `MONGO_ROOT_PASS` nie zmienia hasła bazy danych, która już istnieje.

Jeśli inne maszyny łączą się z MongoDB, Redis lub Mongo Express na Twoim serwerze, po aktualizacji użyj dla nich tunelu SSH.

### Uruchomienie bez Dockera

<details>
<summary><b>API, web i konfiguracja VPS</b></summary>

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

**Reverse proxy**: umieść oba za HTTPS. Przykładowa konfiguracja [Caddy](https://caddyserver.com):

```
sms.example.com {
    reverse_proxy /api/* localhost:3001
    reverse_proxy /* localhost:3000
}
```

MongoDB może działać na tym samym serwerze lub w [MongoDB Atlas](https://www.mongodb.com/cloud/atlas). Redis obsługuje kolejkę wysyłki i zadania w tle; ustaw w `REDIS_URL` jego adres.

</details>

### Budowanie aplikacji na Androida

Aplikacja musi wskazywać na Twoją domenę i Twój projekt Firebase.

1. Umieść swój plik `google-services.json` w `android/app/`.
2. Zastąp każde wystąpienie `textbee.dev` w projekcie Androida swoją domeną. Następnie ustaw `API_BASE_URL` we flavorze `prod` w pliku `android/app/build.gradle` na adres URL swojego API z ukośnikiem na końcu, na przykład `https://sms.example.com/api/v1/`.
3. Ustaw cztery wartości podpisywania wersji release (`TEXTBEE_KEYSTORE_PATH`, `TEXTBEE_KEYSTORE_PASSWORD`, `TEXTBEE_KEY_ALIAS`, `TEXTBEE_KEY_PASSWORD`) jako zmienne środowiskowe lub w pliku `android/keystore.properties`, zgodnie z opisem w [android/BUILD_VARIANTS_SETUP.md](android/BUILD_VARIANTS_SETUP.md#release-signing).
4. Zbuduj produkcyjny plik APK dla kanału direct:

   ```bash
   (cd android && ./gradlew assembleProdDirectRelease)
   ```

Zainstaluj plik APK na telefonie, a potem dodaj telefon w swoim panelu: kliknij **Add device** i wpisz kod, który pokazuje aplikacja. To logowanie jest domyślnie włączone. `APP_PUBLIC_URL` w `api/.env` musi być adresem Twojego panelu, a telefon musi móc go otworzyć (`localhost` nie działa na telefonie). Jeśli nie masz reverse proxy albo masz więcej niż jedno, ustaw `TRUST_PROXY_HOPS` na liczbę proxy (`0`, jeśli nie ma żadnego). Aby wyłączyć logowanie, ustaw `DEVICE_LINKS_ENABLED=false`. Jeśli Twój plik `api/.env` pochodzi ze starszej wersji, `DEVICE_LINKS_ENABLED` i `DEVICE_LINKS_IN_DASHBOARD` mogą nadal mieć w nim wartość `false`: ustaw obie na `true`. Po zmianie uruchom ponownie API (z Docker Compose: `docker compose up -d --force-recreate textbee-api`). Zaktualizuj API i panel przed aplikacją lub razem z nią. Możesz też zeskanować kod QR albo wkleić klucz API w aplikacji.

## Architektura

textbee ma trzy części: API, aplikację na Androida i panel webowy. Twój kod nigdy nie łączy się bezpośrednio z telefonem. Wywołuje API, a API przez Firebase Cloud Messaging przekazuje każdą wiadomość do telefonu, który wysyła ją przez sieć operatora ze swojej karty SIM.

<p align="center">
  <img src=".github/assets/architecture.png" alt="Architektura textbee: Twoja aplikacja wywołuje API textbee, które przekazuje wiadomości do aplikacji na Androida przez Firebase Cloud Messaging; telefon wysyła SMS przez sieć operatora i odsyła status; webhooki dostarczają zdarzenia na Twój serwer" width="900">
</p>

Droga wiadomości:

1. **Twoja aplikacja wysyła żądanie** do REST API, przez SDK dla JavaScriptu lub Pythona albo od agenta AI przez MCP. API sprawdza klucz API i limity planu, zapisuje wiadomość jako `pending` i wybiera urządzenie.
2. **API dodaje wysyłkę do kolejki i przekazuje ją do telefonu** przez Firebase Cloud Messaging. Kolejka działa na Redis i Bull. Masowe i zaplanowane wysyłki czekają w niej i wychodzą falami w ustalonym tempie. Telefon, który nie obsługuje wiadomości push od Google, sam pyta API o nowe wiadomości, mniej więcej co minutę.
3. **Aplikacja na Androida wysyła SMS** przez sieć operatora z wybranej karty SIM i zgłasza każdą zmianę stanu: `dispatched`, `sent`, `delivered` lub `failed`.
4. **Przychodzące SMS-y idą w drugą stronę.** Telefon odbiera wiadomość, aplikacja przesyła ją do API, a wiadomość pojawia się w Twojej historii wiadomości.
5. **Webhooki powiadamiają Twój serwer.** API przekazuje odebrane SMS-y i zmiany statusu SMS-ów do Twojego endpointu webhooka. Każde żądanie webhooka jest podpisane HMAC-SHA256, więc możesz sprawdzić, czy pochodzi od textbee.

Panel webowy to aplikacja Next.js, która wywołuje to samo API co Twój kod. W nim dodajesz urządzenia, tworzysz klucze API, wysyłasz i czytasz wiadomości oraz zarządzasz webhookami.

| Katalog | Co to jest | Technologie |
|---|---|---|
| [`api/`](api) | REST API, rejestracja urządzeń, kolejka wysyłki, webhooki, płatności | NestJS, MongoDB, Redis (BullMQ), Firebase Cloud Messaging |
| [`web/`](web) | Panel: urządzenia, klucze API, wiadomości, historia, webhooki | Next.js, React, Tailwind CSS |
| [`android/`](android) | Aplikacja bramki: wysyła i odbiera SMS-y, zgłasza status | Kotlin, Jetpack Compose, WorkManager |
| [`docker-compose.yaml`](docker-compose.yaml) | Stos do hostowania na własnym serwerze, uruchamiany jednym poleceniem | Docker |

## FAQ

<details>
<summary><b>Czy mój telefon musi być stale włączony?</b></summary>

Tak. Wiadomości są wysyłane przez telefon, więc potrzebuje on zasilania, aplikacji i połączenia z internetem. Zapasowy telefon z Androidem podłączony do ładowarki dobrze sprawdza się jako osobna bramka. [Przewodnik o utrzymaniu telefonu online](https://textbee.dev/docs/troubleshooting/keep-the-phone-online?ref=gh-readme) wymienia ustawienia baterii i pracy w tle, które trzeba zmienić.

</details>

<details>
<summary><b>Czy operator zablokuje mój numer za wysyłanie zbyt wielu wiadomości?</b></summary>

Operatorzy stosują własne limity szybkości i reguły antyspamowe, które zależą od kraju i taryfy. Użytek prywatny i mała liczba wiadomości rzadko są problemem. Przy większej liczbie wiadomości rozłóż wysyłki na kilka urządzeń lub kart SIM i utrzymuj rozsądne tempo. Odpowiadasz za przestrzeganie warunków swojego operatora.

</details>

<details>
<summary><b>Czy wysyłanie SMS-ów marketingowych w ten sposób jest legalne?</b></summary>

Marketing SMS jest regulowany w większości krajów. textbee to narzędzie. Odpowiadasz za uzyskanie zgody i przestrzeganie przepisów, które dotyczą Ciebie i Twoich odbiorców.

</details>

<details>
<summary><b>Czy mogę używać więcej niż jednego telefonu lub karty SIM?</b></summary>

Tak. Dodaj tyle urządzeń, na ile pozwala Twój plan, i przekaż `deviceId`, aby wybrać telefon. Na telefonach dual SIM przekaż `simSubscriptionId`, aby wybrać kartę SIM. Zobacz [wybór karty SIM](https://textbee.dev/docs/sending-sms/choosing-a-sim?ref=gh-readme).

</details>

<details>
<summary><b>Jak zainstalować aplikację na Androida?</b></summary>

Zainstaluj ją z [Google Play](https://play.google.com/store/apps/details?id=app.textbee). Aktualizacje instalują się automatycznie.

Na telefonie bez Google Play pobierz plik APK ze strony [textbee.dev/download](https://textbee.dev/pl/download?ref=gh-readme) i otwórz go na telefonie. Strona pokazuje każdy krok instalacji. Jeśli uprawnienie SMS jest na Androidzie wyszarzone, zobacz [przewodnik po uprawnieniu SMS](https://textbee.dev/blog/android-15-send-sms-permission-guide?ref=gh-readme).

To dwie osobne aplikacje, więc jedna nie zastąpi drugiej przy instalacji. Jeśli używasz wersji z pliku APK, będzie działać dalej. Jak przejść na aplikację z Google Play i zachować urządzenie, opisuje [przewodnik po zmianie aplikacji](https://textbee.dev/docs/getting-started/reconnecting-an-old-device?ref=gh-readme#switch-from-the-apk-to-google-play).

</details>

<details>
<summary><b>Ile kosztuje usługa hostowana?</b></summary>

Jest plan darmowy oraz płatne plany z wyższymi limitami i większą liczbą urządzeń. Zobacz [textbee.dev/pricing](https://textbee.dev/pl/pricing?ref=gh-readme). Na własnym serwerze nie ma limitów planu.

</details>

<details>
<summary><b>Czy to działa na iPhonie?</b></summary>

Nie. iOS nie pozwala aplikacjom wysyłać ani czytać SMS-ów w Twoim imieniu. Aplikacja bramki działa tylko na Androidzie. API możesz jednak wywoływać z dowolnego urządzenia i platformy.

</details>

## Współtworzenie

Zapraszamy do współpracy: poprawki błędów, nowe funkcje, dokumentacja i tłumaczenia. Na początek poszukaj zgłoszeń z etykietami [good first issue](https://github.com/textbee/textbee/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) i [help wanted](https://github.com/textbee/textbee/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22).

1. Zrób [fork](https://github.com/textbee/textbee/fork) repozytorium i utwórz gałąź od `main`.
2. Wprowadź zmianę z jasnym opisem commita.
3. Otwórz pull request do `main` i opisz, co się zmieniło i dlaczego.

### Uruchomienie lokalne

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

Otwórz projekt Androida w Android Studio z folderu `android/`. Ma warianty budowania `dev` i `prod`, opisane w [android/BUILD_VARIANTS_SETUP.md](android/BUILD_VARIANTS_SETUP.md).

## Społeczność i pomoc

- [Discord](https://textbee.dev/discord): pytania, pomoc i ogłoszenia
- [Telegram](https://t.me/textbeedev): czat społeczności i pomoc
- [GitHub Issues](https://github.com/textbee/textbee/issues/new): zgłoszenia błędów i propozycje funkcji
- [Dokumentacja](https://textbee.dev/docs?ref=gh-readme) i [FAQ](https://textbee.dev/docs/faq?ref=gh-readme)
- E-mail: [contact@textbee.dev](mailto:contact@textbee.dev)

## Kto tworzy textbee

textbee tworzy i utrzymuje [Nuver Labs](https://nuverlabs.com/?utm_source=textbee&utm_medium=github&utm_campaign=readme), małe studio oprogramowania, które tworzy narzędzia dla programistów i produkty AI. Zespół oferuje też [prace na zamówienie](https://textbee.dev/services?ref=gh-readme): integracje, procesy SMS i instalacje na własnym serwerze oparte na textbee.

## Bezpieczeństwo

Nie opisuj podatności w publicznym zgłoszeniu. [Zgłoś ją prywatnie na GitHubie](https://github.com/textbee/textbee/security/advisories/new) albo napisz na [contact@textbee.dev](mailto:contact@textbee.dev). Zobacz [SECURITY.md](SECURITY.md).

## Licencja

textbee to oprogramowanie open source na licencji [GNU Affero General Public License v3.0](LICENSE).

Google Play i logo Google Play są znakami towarowymi firmy Google LLC.
