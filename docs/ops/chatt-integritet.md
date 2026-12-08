# Chatten: integritet och missbruksskydd

> Senast kontrollerad mot koden: 2026-12-08 (#29, #39, #26)

Vad chatten (`/api/chat`) sparar, loggar och begränsar, och hur man läser
statistiken. Beslutet och skälen står i [beslutsloggen, #20](../beslutslogg.md).
Den publika texten för läsarna är `/<språk>/privacy` (`privacy.*` i
`frontend/messages/*.json`) — **ändras något här, ändra texten där i samma PR.**

## Vad som sparas

| Var | Vad | Hur länge |
|---|---|---|
| Läsarens webbläsare (`sessionStorage`, nyckeln `asylguiden.chat.v1`) | Samtalet | Tills fliken stängs eller läsaren trycker "Radera min historik" |
| Läsarens webbläsare (kakan `chat_sid`, HttpOnly, bara `/api/chat`) | Ett slumpat id för rate limiting | Tills webbläsaren stängs |
| Frontend-poddens minne | Rate limit-räknare per session och IP, tokenförbrukning per konversation | Tills räknaren fyllts på igen (minuter), högst 6 timmar för token-taket, eller till omstart |
| Frontendens databas, tabellen `ChatStat` | Antal per dygn, typ och kategori | Tills någon tar bort raderna |
| Loggarna (`[chat] {"event":"chat_call",…}`) | Metadata per anrop, aldrig text | Klustrets loggretention |
| Loggarna (`[chat] {"event":"chat_tool_call",…}`, #26) | Per verktygsanrop: verktygets namn, `ok`/`error`, träffantal, latens — aldrig argumenten | Klustrets loggretention |
| Anthropic | Meddelandena, för att besvara dem, och kunskapsbasens svar på verktygsanropen | Enligt Anthropics villkor för API-kunder |

Samtalen sparas **inte** hos oss. Det finns alltså inget att radera eller lämna ut
på servern.

## Kunskapsbasen (#26)

Med `MCP_URL` och `MCP_TOKEN` satta (båda server-side, token ur secreten) hämtar
chatten fakta via den interna MCP-tjänsten. Modellen fyller verktygens argument,
ofta med läsarens egna ord; de går bara till MCP-tjänsten inne i klustret, som
inte heller loggar dem (`mcp/README.md`). `chat_call`-raden får då också
`apiCalls`, `toolCalls` och `toolCapReached`. Saknas någon av variablerna har
chatten inga verktyg (som före #26). `"outcome":"knowledge_unavailable"` betyder
att MCP är konfigurerad men inte svarar — läsaren fick ett fel, inget svar.

## Gränserna

Satta i `frontend/src/lib/chat/protection.ts`:

| Gräns | Nyckel | Skur | Sedan | Varför |
|---|---|---|---|---|
| Session | `chat_sid`-kakan | 8 frågor | 4 per minut | Den egentliga gränsen för normal användning |
| IP | första `X-Forwarded-For` | 60 | 30 per minut | Generös: ett boende eller mobilnät delar adress |
| Ny session per IP | anrop utan kaka | 20 | 6 per minut | En webbläsare skickar kakan från andra frågan; många anrop utan kaka är ett skript |
| Token-tak | session + `conversationId` | 150 000 | — | Ett samtals kostnad. `CHAT_CONVERSATION_TOKEN_BUDGET` ändrar det |

- Tokens räknas på svarets faktiska `usage`: okachad input, cache-skrivningar och
  output fullt, cache-läsningar till en tiondel (de kostar en tiondel).
- En blockering är `429` med `Retry-After`; läsaren ska se "vänta en stund", aldrig
  "du är avstängd". Token-taket ger `429 conversation_limit` och läsaren erbjuds ett
  nytt samtal. Ett anrop från en annan webbplats (fel `Origin`) får `403`.
- **Gränserna gäller per pod.** Med tre repliker får en läsare upp till tre gånger
  så mycket, och en omstart nollställer allt. Det är medvetet: delat tillstånd
  kräver Redis, och det är en infrastrukturändring som ska godkännas för sig.
- I loggen syns en blockering som `"outcome":"limited"` med `"limit"` =
  `session`, `ip`, `new_session`, `origin` eller `conversation_budget`. Många
  `ip` från vanlig trafik betyder att IP-gränsen är för snäv för ett delat nät.

## Statistiken

Tabellen `ChatStat` räknas upp av routen:

- `kind = 'refusal'`, `category` = API:ts avböjningskategori — frågor där
  modellen (och reservmodellen) avböjde.
- `kind = 'emergency_topic'`, `category` = `violence`, `self_harm`,
  `trafficking` eller `medical` — meddelanden som innehåller ett ord ur listan i
  `frontend/src/lib/chat/topics.ts`. Listan är ett nyckelordsfilter och
  **underräknar**: indirekta formuleringar fångas inte. Termerna på andra språk än
  svenska och engelska är inte granskade av modersmålstalare.

```sql
SELECT "day", "kind", "category", "count"
FROM "ChatStat"
WHERE "day" >= CURRENT_DATE - 30
ORDER BY "day" DESC, "kind", "count" DESC;
```

Tabellen innehåller aldrig text, språk, land eller tid finare än dygn. Lägg inte
till sådana kolumner utan ett nytt beslut i beslutsloggen.

Anrop, latens, tokens, cache-träffkvot och kostnad per dygn räknas ur loggraderna —
se [Mätvärden](matvarden.md#chatten).

## Kontrollera att ingen text loggas

Testerna i `frontend/src/lib/chat/handler.test.ts` och `log.test.ts` skickar unika
strängar och personnummer genom routen (svar, avböjning, fel mitt i strömmen, fel
före strömmen, blockering) och kontrollerar att de inte finns i loggutdata. Vill
du kontrollera i drift: ställ en fråga med en unik fras och sök efter den i
frontend-poddens logg — den ska inte finnas där.
