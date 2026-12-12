# Översättningsworkern

> Senast kontrollerad mot koden: 2026-12-12 (#15)

`translator/` översätter publicerat svenskt innehåll till andra språk med Claude
(Message Batches API) och skriver resultatet till Strapi som **utkast**. Den
konsumerar `translate`-jobben i [kön](innehallsjobb.md) och publicerar aldrig
något själv. Varför den ser ut som den gör: [beslutslogg 28](../beslutslogg.md#28-översättningsworkern-cronjob-message-batches-och-bara-utkast).

**Den är avstängd** (`translator.enabled: false` i `chart/values.yaml`). Med den
inställningen renderas ingenting, och kön fylls som förut utan att något händer.

## Vad den gör

En körning (CronJob, var 15:e minut):

1. **Hämtar klara batchar.** För varje batch som ett jobb pekar på
   (`claimed_by = translator:batch:<id>`): har den slutat, läses resultaten och
   varje språkversion skrivs som utkast. Jobbet blir `done`, går tillbaka till
   `pending` med backoff, eller blir `failed`.
2. **Skickar en ny batch.** Tar upp till `TRANSLATOR_MAX_JOBS` väntande jobb,
   läser den publicerade svenska versionen och skickar en batch med en request
   per dokument och målspråk.

En batch tar minuter till timmar (högst 24 h). Det är därför det är en CronJob:
ingen pod står och väntar, och läget mellan körningarna finns i kön.

**Vad som skrivs**, per målspråk, som utkast:

| Typ | Översätts | Kopieras ordagrant |
|---|---|---|
| guide | `title`, `summary`, `estimatedTotalTime` | `slug` |
| concept | `shortDefinition`, `explanation`, `whyYouNeedIt` | `term`, `slug`, `aliases` |
| authority | `whatTheyDo` | `name`, `slug` |
| article | `title`, `summary`, `content` | `slug`, `sourceUrl`, `sourceOrganization` |

Plus `machineTranslated: true` och `humanReviewed: false`. Länkadresser, kodblock
och bilder rörs inte; rubriker, listor, fetstil och länkar behåller sin struktur.

**Guidernas steg översätts inte.** `steps` är inte lokaliserat i schemat — samma
steg visas på alla språk — så det finns ingen språkversion att skriva till. Det
kräver en schemaändring (se beslut 28). Inte heller relationer (land, kategori,
taggar) sätts på den nya språkversionen; redaktören sätter dem innan publicering.

**Vad den aldrig gör:**

- publicerar (inget `status=published`; publiceringen är en människas beslut)
- skriver över en språkversion där `humanReviewed` är ikryssat, eller som finns
  utan `machineTranslated` (handskriven) — den hoppas över och loggas som
  `locale_skipped`
- skriver `humanReviewed: true`, `provenance`, `lastVerifiedAt` eller
  `verificationStatus`
- loggar innehållstext eller svar från API:t

Rättas svenskan och publiceras igen översätts maskinöversättningarna om — som
**utkast**. Den publicerade språkversionen ligger kvar tills en redaktör
publicerar det nya utkastet eller avpublicerar språket (se
[Rätta fel information](../content/korrigering.md#4-ta-hand-om-språkversionerna)).
En granskad språkversion översätts inte om alls.

## Slå på den

Det här är ops-uppgifter; utvecklaren har ingen klusteråtkomst.

### 1. Strapi-token

Skapa i Strapi admin (*Settings → API Tokens → Create new API Token*) en token av
typen **Custom**, utan utgångsdatum eller med ett som någon bevakar, med **bara**:

| Typ | Rättigheter |
|---|---|
| Guide, Concept, Authority, Article | `find`, `findOne`, `update` |

Inte `create` eller `delete` — en ny språkversion skapas med `update`
(`PUT …?locale=en`). Strapi 5 har ingen separat publiceringsrättighet för
API-tokens: `update` skulle tekniskt kunna publicera med `?status=published`,
vilket workern aldrig skickar. `find` på Authority och Concept behövs också för
termlistan.

### 2. Nycklar i `asylguiden-secret`

| Nyckel | Vad |
|---|---|
| `TRANSLATOR_STRAPI_API_TOKEN` | Token från steg 1. **Ny.** |
| `ANTHROPIC_API_KEY` | Finns redan om chatten (#25) är på. Vill ni se översättningens kostnad separat: lägg en egen nyckel under ett annat namn och peka `translator.secretKeys.anthropicApiKey` på det. |
| `DATABASE_USERNAME`, `DATABASE_PASSWORD` | Finns redan (backendens). Workern läser och skriver bara `content_jobs`. |

Workern läser nycklarna en och en (`secretKeyRef`), inte hela secreten.

### 3. Torrkörning

I `chart/values.yaml`:

```yaml
translator:
  enabled: true
  dryRun: true
```

I torrkörning anropas inte Anthropic (nyckeln monteras inte ens), kön ändras inte
och ingenting skrivs. Loggen visar per jobb hur många enheter och requests det
skulle bli, och en sammanfattning `dry_run_done` med `requests`, `userChars` och
`systemChars` — underlag för kostnaden nedan.

### 4. Skarp körning, lite i taget

```yaml
translator:
  enabled: true
  dryRun: false
  env:
    TRANSLATOR_MAX_JOBS: "10"   # standard i values.yaml
```

Låt första batchen vara omkring tio dokument. Läs `result`-raderna (tokens,
`cacheReadTokens`) och öppna några utkast i admin innan `TRANSLATOR_MAX_JOBS`
höjs.

**Innehåll som publicerades innan kön fanns ligger inte i kön** (se
[Innehållsjobb](innehallsjobb.md)): publicera det igen för att få det översatt.

### Fler språk

`TRANSLATOR_TARGET_LOCALES` är `en` — den engelska pivoten (beslut 1). Övriga
språk är samma jobb: `en,ar,fa,ti,so,uk`. Varje språk översätts **från
svenskan**, inte från engelskan, och är en request till per dokument. Ett nytt
språk i listan ändrar jobbets `source_hash`, så redan översatta dokument
översätts för det språket nästa gång de publiceras.

## Kostnad

Modellen är `claude-sonnet-5-5` (`TRANSLATOR_MODEL`) med `effort: low`. Batch
kostar hälften av standardpris: omkring **1 USD per miljon tokens in och 5 USD per
miljon ut**. Systemprompten med termlistan (cirka 600 tokens) cachas med 1 h TTL
och kostar därefter en bråkdel.

En grov uppskattning, **att mäta, inte att lita på**: en artikel på 1 000 ord är
ungefär 2 500 tokens in och 3 000 ut (svaret är JSON och tänkandet räknas som
output) — runt **2 cent per dokument och språk**. 500 dokument till engelska ≈ 10
USD. Alla sex språk ≈ sex gånger så mycket, och mer för skrifter som tokeniseras
tungt (tigrinja, arabiska, persiska).

Mät på torrkörningen och den första skarpa batchen: summan i `run_done.usage`
(`inputTokens`, `outputTokens`, `thinkingTokens`, `cacheReadTokens`). Är
`cacheReadTokens` noll på alla resultat cachas inte systemprompten — den är under
512 tokens eller varierar mellan requests.

## Loggen

En JSON-rad per händelse, med `service: translator`. Aldrig text.

| `event` | Betyder |
|---|---|
| `batch_submitted` | Batch skapad: `batchId`, jobb, antal requests |
| `batch_pending` | Batchen arbetar fortfarande |
| `result` | Ett resultat: `locale`, `outcome` (`ok`/`retry`/`fail`), `reason`, `usage` |
| `locale_written` | Utkast skrivet |
| `locale_skipped` | Språket hoppades över (`human_owned`) |
| `job_skipped` | Inget att översätta (`unchanged`, `human_owned`, `empty`) |
| `job_superseded` | Publicerades igen under batchen; svaret kastades |
| `run_done` | Summering för körningen |

## När något går fel

- **Jobb i `failed`**: läs `last_error` i kön.
  - `en:refusal:<kategori>` — modellen avböjde texten. Det körs inte om (samma
    text ger samma svar, och reservmodeller går inte att använda i batch). Någon
    översätter den språkversionen för hand.
  - `en:max_tokens` — dokumentet är för långt för `TRANSLATOR_MAX_TOKENS`. Höj den,
    eller dela upp innehållet.
  - `… (after N attempts)` — upprepade tillfälliga fel (`expired`,
    `errored:overloaded_error`, `strapi_write:5xx`, `unit_mismatch`).
  - `strapi_write:403` — tokenen saknar `update` på typen.
  Publicera svenskan igen för att köra om ett jobb.
- **Workern startar inte**: `Invalid configuration` i loggen räknar upp vilka
  variabler som saknas (namnen, aldrig värdena).
- **Pausa**: `translator.suspend: true`. Pågående batchar tas om hand när den slås
  på igen (inom 29 dagar, så länge API:t sparar resultaten).

Läs kön (som ops):

```sql
SELECT status, last_error, count(*) FROM content_jobs
WHERE job_type = 'translate' GROUP BY 1, 2;
```
