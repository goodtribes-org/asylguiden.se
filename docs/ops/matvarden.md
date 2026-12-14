# Mätvärden: var man tittar när något är fel

> Senast kontrollerad mot koden: 2026-12-12 (#39, #15)

Vad chatten, MCP-tjänsten, sajtens sökning, collectorn och Strapi berättar om sig
själva, var det står och hur man räknar på det. Beslutet om vad som får loggas står
i [beslutsloggen, #20 och #22](../beslutslogg.md).

**Det finns inga larm än.** Allt nedan är data som går att läsa; ingenting säger
till av sig självt. Larmvägen är en infrastrukturändring som ska godkännas för sig
— se [Larm som saknas](#larm-som-saknas) sist på sidan.

## Två ställen att titta

| Var | Vad | Vem kommer åt det |
|---|---|---|
| **Loggarna** — en JSON-rad per händelse | Chattanrop, verktygsanrop, sökningar, collector-körningar | Ops (be om loggarna, [När man kallar på ops](nar-kalla-ops.md)) |
| **Strapi** — tabeller som går att fråga | Senaste collector-körning per källa och land, innehåll som väntar på granskning | Redaktörer i admin, eller med en API-token |

Loggarna lever så länge klustrets loggning sparar dem. Det som måste gå att svara
på efter längre tid än så — *har SCB kört de senaste två veckorna?* — står därför i
Strapi, inte bara i loggen.

## Samma fältnamn överallt

Alla loggrader har `event` (vad raden är) och använder samma namn för samma sak, så
att en fråga fungerar över tjänsterna:

| Fält | Betyder |
|---|---|
| `event` | `chat_call`, `tool_call`, `search_call`, `collector_run`, `http_request` |
| `latencyMs` | Hur lång tid anropet eller körningen tog, i millisekunder |
| `hits` | Antal träffar. **`hits: 0` är en nollträff** — samma definition i MCP och sajtens sökning |
| `locale` | Språket som efterfrågades, bara som ett av sajtens sju språkkoder |
| `collector`, `country` | Källa och land (collectorn) |
| `outcome` / `status` | Hur det gick |

Ingen rad innehåller frågetext, samtalstext, verktygsargument, IP-adress eller
sessions-id. Det är testat (`*.test.ts` bredvid varje loggfunktion).

## Chatten

En rad per anrop till `/api/chat`, prefixet `[chat]`:

```
[chat] {"event":"chat_call","outcome":"completed","model":"claude-sonnet-5-5","latencyMs":4210,"ttftMs":980,
 "stopReason":"end_turn","inputTokens":310,"outputTokens":420,"cacheReadInputTokens":5200,
 "cacheCreationInputTokens":0,"promptTokens":5510,"toolCalls":0,"turns":3,"budgetExhausted":false,"requestId":"req_…"}
```

| Mätvärde | Räkna så här |
|---|---|
| Anrop per dygn | Antal `chat_call`-rader |
| Latens | `latencyMs` (hela svaret), `ttftMs` (tills första texten syns) |
| `stop_reason`-fördelning | `outcome`: `completed`, `refusal`, `max_tokens`, `limited`, `client_aborted`, `upstream_error`, `internal_error`. **En stigande andel `refusal`** betyder att klassificerarna slår mot legitima frågor |
| Promptens storlek | `promptTokens` = `inputTokens` + `cacheReadInputTokens` + `cacheCreationInputTokens`. **Räkna aldrig på `inputTokens` ensamt** — det är bara den ocachade resten |
| Cache-träffkvot | `cacheReadInputTokens / promptTokens`. Nära noll på många anrop i rad betyder att systemprompten slutat cachas |
| Verktygsanrop per svar | `toolCalls` (blir större än noll först när #26 kopplar in MCP-verktygen) |
| Kostnad | Se nedan |

**Kostnaden räknas när man läser, inte när man loggar.** Priser ändras; en logg med
kronor blir fel och går inte att räkna om, men tokens går alltid att prissätta på
nytt. Med modellens pris per miljon tokens för input (`P_in`) och output (`P_ut`) från
Anthropics prislista:

```
kostnad = ( inputTokens
          + 1,25 × cacheCreationInputTokens     (cache-skrivning, 5 minuters cache)
          + 0,1  × cacheReadInputTokens )       (cache-läsning)
          × P_in / 1 000 000
        + outputTokens × P_ut / 1 000 000
```

Summera per dygn. Tänkande ingår i `outputTokens`: en stigande kostnad utan längre
svar är tänkande, inte pratighet. Rader med `fallback: true` har besvarats av
`servedModel`, som kan ha ett annat pris.

Antal avböjda svar och akutämnen per dygn finns också utan loggarna, i tabellen
`ChatStat` — se [Chatten: integritet och missbruksskydd](chatt-integritet.md#statistiken).

## Retrieval: MCP-verktygen

En rad per verktygsanrop från MCP-tjänsten (`mcp/`, `"service":"mcp"`):

```
{"event":"tool_call","tool":"search_knowledge","status":"ok","hits":0,"locale":"ar","latencyMs":38}
```

- **Nollträffsfrekvens** = andelen `tool_call` med `tool: "search_knowledge"`,
  `status: "ok"` och `hits: 0`. **Dela upp per `locale`**: en siffra som stiger på
  arabiska medan svenskan står still är en översättningslucka, inte ett sökfel.
- Latens: `latencyMs`. Fel: `status: "error"` (meddelandet loggas inte, det kan
  citera frågan).
- `locale` är `sv` när verktyget inte fick något språk (verktygens standard) och
  `null` om värdet inte var ett av sajtens språk.
- Varje HTTP-anrop ger också en `http_request`-rad med `status`, `caller` och `latencyMs`.

## Sajtens sökning

En rad per sökning i `/api/search` (sökrutan och söksidan), prefixet `[search]`:

```
[search] {"event":"search_call","outcome":"ok","locale":"sv","hits":0,"page":1,"latencyMs":21}
```

`hits` är totalen *efter* omförsöket med kortare fråga (#88), så `hits: 0` är en
sökning som inte hittade något alls. Sökrutan söker medan man skriver, så halvskrivna
ord räknas med: följ siffran över tid och per språk, jämför den inte med ett mål.
Det här är samma nollträffssignal som #41 bygger sin analys på — räkna den härifrån,
inte en gång till.

## Collectorn

En rad per körning, efter `Collector finished` eller felet:

```
{"event":"collector_run","collector":"scb","country":"se","outcome":"success","created":0,"updated":1,"latencyMs":5321}
{"event":"collector_run","collector":"unhcr","country":"se","outcome":"failure","failureKind":"validation","created":0,"updated":0,"latencyMs":812}
```

`failureKind` är samma `kind` som i [När en collector fallerar](collector-fel.md).
Valideringsfelens detaljer (`issues`) står på `Fatal error`-raden före.

**Samma uppgifter sparas i Strapi**, i typen **Collector run** (admin → Content
Manager), en rad per källa och land (`key` = `scb:se`, `frontex:global`):

| Fält | Betyder |
|---|---|
| `lastSuccessAt` | **Senaste lyckade körning.** Det här är talet att bevaka |
| `lastRunAt`, `lastOutcome` | Senaste körningen, lyckad eller inte |
| `lastFailureAt`, `lastFailureKind` | Senaste felet och vilket slag |
| `consecutiveFailures` | Misslyckade körningar i rad sedan senaste lyckade |
| `lastCreated`, `lastUpdated` | Artiklar skapade/uppdaterade av senaste lyckade körning |

En collector som **aldrig startar** skriver ingenting — varken loggrad eller rad i
Strapi. Det syns som ett gammalt `lastSuccessAt`, eller som att raden saknas. Det är
därför man bevakar datumet och inte felen. Pausade källor (`collector.suspended` i
`chart/values.yaml`) får förstås också gamla datum.

Med en API-token som får läsa typen:

```
GET /api/collector-runs?sort=lastSuccessAt:asc
```

Går skrivningen till Strapi inte att göra loggas `collector_run_record_failed` med
HTTP-status (oftast `403`: collectorns token saknar rätt till typen — **ops**).
Körningen påverkas inte.

## Innehåll som väntar på granskning

Två frågor mot Strapi, inga loggrader. Med en API-token som får läsa typen
(`guides`, `concepts`, `authorities` — alla med `provenance`):

```
# Antal som väntar på granskning (svaret: meta.pagination.total)
GET /api/guides?filters[provenance][verificationStatus][$eq]=needs-review&status=draft&pagination[pageSize]=1

# Den som verifierades längst bort i tiden
GET /api/guides?filters[provenance][lastVerifiedAt][$notNull]=true&sort=provenance.lastVerifiedAt:asc&status=draft&pagination[pageSize]=1&populate[provenance][fields][0]=lastVerifiedAt
```

`status=draft` tar med opublicerat (i Strapi 5 har även publicerat en utkastrad).
Utan `locale` räknas källspråket. I admin går samma sak att se genom att filtrera
listan på `verificationStatus`. När färskhetsbevakningen (#17) finns ska dess
granskningslista vara källan — räkna inte två gånger.

## Det som inte mäts än

- **Översättningen** (#15) loggar `batch_submitted`, `result` (med tokens) och
  `run_done` per körning — se [Översättningsworkern](oversattning.md#loggen). Den
  samlas inte ihop någonstans än; misslyckade dokument syns som `failed` i kön.
- **Verktygsanrop per samtal**: chatten loggar inget samtals-id (beslut #20), så
  bara per svar (`toolCalls`).

## Larm som saknas

Larmen i #39 är utbrutna till en egen ändring, eftersom de kräver något i klustret
som tar emot data och säger till: det är infrastruktur och ska godkännas först. Det
här är vad den ändringen behöver bestämma:

1. **En kanal som någon läser.** Ett larm som inte når en människa är inget larm.
2. **Ett ställe som läser loggarna** (loggaggregering med regler) för chatt- och
   sökmätvärdena, och **något som läser `collector-runs` i Strapi** — schemalagt —
   för frånvarolarmet.
3. **Trösklar som tål normal variation.** Förslag:

| Larm | Villkor | Varför så |
|---|---|---|
| Collector tyst | `lastSuccessAt` äldre än 15 dygn för en källa som inte är pausad, eller raden saknas | Veckovisa körningar: en missad körning plus marginal. Ett larm varje måndag slutar läsas |
| Collector fallerar | `consecutiveFailures` ≥ 2 | Ett fel kan vara tillfälligt; två i rad är det inte |
| Nollträffar | Andel `hits: 0` per `locale` över 7 dygn mer än 1,5 × föregående 28 dygn | Relativt, per språk, så att små språk inte drunknar |
| Chattkostnad | Dygnskostnad mer än 2 × medianen för senaste 14 dygnen | Skenande kostnad syns före fakturan |
| Avböjningar | Andel `outcome: "refusal"` över 5 % ett dygn | Klassificerare som slår mot legitima frågor |
