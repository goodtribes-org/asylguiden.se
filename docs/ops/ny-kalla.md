# Lägg till en källa i collectorn

> Senast kontrollerad mot koden: 2026-12-08 (#39)

Collectorn (`collector/`) hämtar statistik från myndigheter och organisationer och
skriver den som artiklar i Strapi. Den här sidan är för utvecklaren som ska lägga
till en källa. Följ ett befintligt exempel: `collector/src/collectors/unhcr/` är
det enklaste.

## Filerna

En källa är en katalog `collector/src/collectors/<namn>/` med fyra delar:

| Fil | Ansvar |
|---|---|
| `schema.ts` | Ett Zod-schema för svaret från källan |
| `client.ts` | Hämtar data och validerar den mot schemat, inuti `withRetry` |
| `transform.ts` | Gör om datan till en `ArticlePayload` (`collector/src/strapi/types.ts`) |
| `index.ts` | `run<Namn>()`: hämta → transformera → `upsertArticle(payload, country)` |

## 1. Schemat: strikt där det räknas

- **Strikt på fälten `transform.ts` läser**, tillåtande med resten (Zod ignorerar
  okända fält). Byter källan namn på ett fält ska det smälla i valideringen — inte
  bli en artikel full av nollor.
- **Inga standardvärden för obligatoriska fält.** `?? []` eller `.default(0)` på
  något som borde finnas gör ett formatbyte till en artikel som påstår att ingen
  sökte asyl. Ett fel är bättre än en felaktig siffra.
- Kontrollera fältnamnen **mot ett riktigt svar**, inte mot dokumentationen.
  UNHCR-schemat har en kommentar om varför: dokumenterade namn och faktiska namn skilde sig.

## 2. Klienten

- Validera med `schema.parse(...)` **inuti** `withRetry(...)` (`collector/src/utils/retry.ts`).
  `withRetry` försöker igen vid nätverks- och HTTP-fel men **inte** vid
  valideringsfel (`ZodError`) eller `ScrapeError` — se [När en collector fallerar](collector-fel.md).
- Skrapar du en webbsida: kasta `ScrapeError` (`collector/src/utils/errors.ts`) med
  URL och vad som hittades när sidan svarar men inget går att tolka. Respektera
  `robots.txt` och hastighetsgränser med `isAllowed` och `limiterFor` i
  `collector/src/utils/robots.ts`, och identifiera dig med `USER_AGENT`
  (`collector/src/utils/user-agent.ts`).

## 3. Transformen och `sourceUrl`

**`sourceUrl` är dedupliceringsnyckeln.** `upsertArticle` slår upp en befintlig
artikel på `sourceUrl` + språk och uppdaterar den; hittas ingen skapas en ny.
Därför:

- Samma dataperiod måste alltid ge **samma** `sourceUrl`, och olika perioder
  **olika**. För API:er utan en egen adress per datapunkt: bygg den med
  `buildSyntheticSourceUrl(bas, { period, … })` (`collector/src/utils/slug.ts`), som
  sorterar parametrarna.
- **Ändra aldrig formatet på en befintlig källas `sourceUrl`.** Varje gammal
  artikel får då en dubblett vid nästa körning.
- Lägg perioden i titeln ("… 2026K1 – SCB"). Slug skapas från titeln om du inte sätter en.
- Collectorn skriver svenska och artikeln sparas på `sv` om du inte anger `locale`.
- Skriv inte landets namn hårdkodat i texten om källan är gemensam för flera länder.

Ett datasets-API (inte en webbsida) ska också läggas till i `DATASET_API_HOSTS` i
`collector/src/freshness/classify.ts`, så att den kommande källbevakningen (#17)
inte larmar varje gång siffrorna uppdateras.

## 4. Registrera källan

I `collector/src/index.ts`, i rätt register:

| Register | När |
|---|---|
| `SHARED_COLLECTORS` | Källan tar en landskod och fungerar för alla länder (som UNHCR) |
| `COUNTRY_COLLECTORS[<land>]` | Källan är ett lands egen myndighet (som SCB) |
| `GLOBAL_COLLECTORS` | Källan har ingen landsdimension och körs en gång (som Frontex) |

Lägg också till ett schema i `SCHEDULES` längre ned i samma fil. Den används när
collectorn körs som en långlivad process i `docker-compose`.

## 5. Testa lokalt

```bash
cd collector
NODE_ENV=production STRAPI_URL=http://localhost:1337 STRAPI_API_TOKEN=<lokal token> \
  npx tsx src/index.ts --once --collector=<namn> --country=se
```

- Collectorn läser bara miljövariabler, ingen `.env`-fil. `STRAPI_API_TOKEN` krävs;
  utan den avslutas processen direkt med `Invalid configuration`.
- `NODE_ENV=production` ger JSON-loggar, som i drift. Utan det blir loggarna
  färgad text via `pino-pretty` (en devDependency sedan #39).
- Token skapas i din **lokala** Strapi-admin (*Settings → API Tokens*). Använd
  aldrig en token från produktion. En token av typen *Custom* behöver, utöver
  artiklar och länder, `find`, `create` och `update` på **Collector run**.
- Varje körning skriver en rad i **Collector run** i admin (`lastSuccessAt`,
  antal skapade/uppdaterade). Källor som läggs i registret i `src/index.ts` följs
  upp automatiskt — se [Mätvärden](matvarden.md#collectorn).
- Ett okänt namn skriver ut alla giltiga `--country`/`--collector`-kombinationer.
- Kör två gånger och kontrollera i adminpanelen att den andra körningen
  **uppdaterade** artikeln i stället för att skapa en till.
- `npm run build:collector` från repo-roten ska gå igenom (det är vad CI kör).

## 6. Schemaläggning i produktion

Varje källa i `collector.schedules` i `chart/values.yaml` blir ett CronJob som
kör `--once --collector=<namn>`. Att lägga till en rad där skapar ett nytt
schemalagt jobb i klustret, vilket är en infrastrukturändring och ska godkännas
([När man kallar på ops](nar-kalla-ops.md)). Jobbet använder samma
hemligheter som de befintliga jobben; de hanteras av ops och ligger inte i git.

Lägg en ny källa i `collector.suspended` tills den har kört rent lokalt mot riktig
data. Ett jobb som misslyckas varje vecka lär folk att ignorera larm.
