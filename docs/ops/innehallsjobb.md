# Innehållsjobb: kön för översättning och indexering

> Senast kontrollerad mot koden: 2026-12-12 (#12, #16, #15)

När en guide, ett begrepp, en myndighet eller en artikel publiceras, avpubliceras
eller raderas skriver backenden en rad i tabellen `content_jobs` i Strapis egen
Postgres. Raden är en beställning — "översätt det här", "bygg embedding för det
här", "ta bort det här igen". `translate`-jobben utförs av
[översättningsworkern](oversattning.md) (#15) — **när den är påslagen**; den är
avstängd tills ops slår på den. `index`/`deindex` har ingen konsument än (#19).
Tills dess fylls kön och ingenting händer; sajten påverkas inte.

Den vanliga sökningen berörs inte av kön. Den hålls i synk direkt av
`backend/src/search/sync.ts` ([Bygg om sökindexet](reindex.md)), också när
något avpubliceras.

## Vad som läggs i kön

| Händelse | Jobb per berörd locale |
|---|---|
| Publicera (knappen i admin, massanpublicering, `?status=published` i API:t) | `index`, och `translate` **bara för `sv`** |
| Avpublicera | `deindex`; väntande `translate`/`index` för samma locale avbryts (`cancelled`) |
| Radera | som avpublicera, för varje locale som raderades |
| Spara utkast | ingenting |

`translate` bara för källspråket (beslutslogg 1): översättaren sprider själv till
övriga språk. Annars skulle en publicering på tre språk ge nio översättningar, och
att publicera en maskinöversättning skulle beställa en översättning av den.

Typerna står i `JOB_CONTENT_TYPES` i `backend/src/jobs/hooks.ts`. Community-tips
är medvetet inte med: tipsen är användartext där personuppgifter bara delvis
maskeras, och att skicka dem till en översättningsmodell är ett eget beslut.

## Tabellen

En rad per `(document_id, locale, job_type)` — databasen upprätthåller det med ett
unikt index. Publiceras samma dokument igen läggs ingen ny rad till: den befintliga
sätts tillbaka till `pending` med ny `requested_at`, och `attempts`, `last_error`
och `run_after` nollställs. Det gäller också ett jobb som har misslyckats — att
publicera igen är att köra om det.

| Kolumn | Betyder |
|---|---|
| `status` | `pending`, `running`, `done`, `failed` eller `cancelled` |
| `attempts`, `last_error` | Antal försök och senaste felet. **Aldrig innehållstext** i `last_error` |
| `requested_at` | När jobbet senast beställdes |
| `run_after` | Tidigast när jobbet får tas (backoff). Tomt = nu |
| `claimed_at`, `claimed_by` | Vem som arbetar med jobbet just nu |
| `completed_at` | När det senast blev klart |
| `source_hash` | Hash av källan som senast behandlades, så att en oförändrad ompublicering kan hoppas över utan att betala för en ny översättning |
| `content_type` | Strapi-typen, t.ex. `api::guide.guide` |

## Kontrakt för den som bygger konsumenten

Översättningens konsument är byggd: en CronJob, se [Översättningsworkern](oversattning.md)
och beslutslogg 28. Embeddings-konsumenten (#19) är inte byggd. **Hur en ny
konsument körs — en CronJob, en egen worker eller inne i Strapi-processen — är en
infrastrukturfråga som ska godkännas för sig**
([När man kallar på ops](nar-kalla-ops.md)). Oavsett form gäller:

1. **Ta jobb atomärt.** `UPDATE … SET status = 'running', claimed_at = now(),
   claimed_by = <id>, attempts = attempts + 1 WHERE id IN (SELECT id FROM
   content_jobs WHERE status = 'pending' AND (run_after IS NULL OR run_after <=
   now()) ORDER BY requested_at LIMIT n FOR UPDATE SKIP LOCKED) RETURNING *`.
   Kom ihåg `requested_at` för varje jobb du tog.
2. **Läs innehållet när du kör, inte ur raden.** Raden har bara id:n. Kontrollera
   att dokumentet fortfarande är publicerat i den locale det gäller innan du
   skriver något — det kan ha avpublicerats under tiden.
3. **Avsluta villkorat.** Sätt `done` (och `completed_at`, `source_hash`) bara om
   `requested_at` är oförändrat; har det flyttats publicerades innehållet igen
   under körningen, och jobbet ska tillbaka till `pending`. Rensa alltid
   `claimed_at`/`claimed_by`.
4. **Fel:** `pending` med `run_after` i framtiden (backoff), eller `failed` efter
   ett fast antal försök. Felklass och kort meddelande i `last_error` — aldrig
   innehållet eller ett API-svar som kan citera det.
5. **Hängda jobb:** ett jobb som är `running` med `claimed_at` äldre än en
   lease-tid får tas igen.
6. **Skriv översättningsstatusen per språk** (#16). En översättning skrivs med
   `machineTranslated: true, humanReviewed: false` på målspråkets version. När
   svenskan översätts om ska `humanReviewed` nollställas (`false`) för varje
   målspråk som skrivs över. **Skriv aldrig `humanReviewed: true`** — det sätts
   bara av en människa. Översättningsworkern skriver dessutom aldrig över en
   språkversion där `humanReviewed` är sant, eller som är handskriven (saknar
   `machineTranslated`) — beslutslogg 28. Rör inte `provenance` (delad mellan språken) och aldrig
   `lastVerifiedAt`.
7. **Guidens steg är per språk** (beslutslogg 29). Bygg målspråkets steg från den
   svenska versionens struktur, varje gång: samma antal steg i samma ordning,
   och `key`, `authority`, `prerequisiteSteps`, `actionUrl` och dokumentlistan
   kopierade som de är. Översätt bara text (`title`, `description`,
   `warningNote`, `estimatedTime`, `cost`, dokumentens text). Ett steg vars key
   saknas eller skiljer sig bryter läsarnas framsteg och rapporter för det
   steget. Samma regel som för resten av posten: bara utkast, och aldrig en
   språkversion med `humanReviewed: true`.
8. **Inget befintligt innehåll ligger i kön.** Bara det som publiceras efter att
   #12 driftsattes. Den första körningen behöver en egen genomgång av allt
   publicerat.

## Rensning

Tabellen växer inte med varje publicering, eftersom raden för samma nyckel
återanvänds: den har högst en rad per dokument, locale och jobbtyp. Den
innehåller bara id:n, locale och tider — inget innehåll, inga personuppgifter.

- Rader för **raderade** dokument tas bort av konsumenten när dess `deindex` är
  klart. Det är den enda rensningen som behövs.
- Ingen tidsbaserad rensning av `done`-rader: en borttagen rad är också en
  borttagen `source_hash`, och nästa ompublicering skulle då betala för en
  översättning i onödan.

## Felsökning

- Backendens logg skriver `[jobs] could not queue …` om en rad inte kunde
  skrivas. Publiceringen gick ändå igenom; publicera igen för att lägga jobbet i
  kön.
- Läs kön (som ops, mot Strapis databas):
  `SELECT job_type, status, count(*) FROM content_jobs GROUP BY 1, 2;`
