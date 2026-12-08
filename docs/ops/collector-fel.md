# När en collector fallerar

> Senast kontrollerad mot koden: 2026-12-08 (#39, #17)

## Först: det är inte bråttom

Collectorn skriver bara när hämtningen och valideringen lyckats. En misslyckad
körning lämnar **förra veckans artikel orörd** — sajten visar senaste goda data,
inte trasig data. Det är därför valideringen finns. Du har tid att göra rätt.

## Så ser ett fel ut

I produktion kör varje källa som ett eget schemalagt jobb (måndagar, UTC, se
`collector.schedules` i `chart/values.yaml`) med `--once --collector=<namn>`. Ett
fel ger ett **misslyckat jobb** (avslutningskod 1). Loggarna är JSON-rader; `level`
40 är varning, 50 är fel.

Du har ingen åtkomst till klustret. **Be ops om loggarna** för jobbet — ange
källans namn och datum ([När man kallar på ops](nar-kalla-ops.md)).

## Läs felet

Leta efter raden med `"msg":"Fatal error"`. Fältet `kind` säger vilket slags fel det är:

| `kind` | Betyder | Försökte igen? | Åtgärd |
|---|---|---|---|
| `validation` | Källan svarade, men svaret har inte längre den form vi förväntar oss. `issues` säger vilket fält och hur | **Nej** | Kodändring i källans `schema.ts`/`transform.ts` |
| `scrape` | En webbsida svarade, men inget gick att tolka — sidan har byggts om. `context` har URL och vad som hittades | **Nej** | Kodändring i källans skrapare |
| `error` | Allt annat: nätverk, timeout, HTTP-fel, eller att Strapi inte gick att skriva till | Ja, 3 försök (hämtning) | Se nedan |

Varje körning, lyckad eller inte, avslutas med en rad `"event":"collector_run"`
med `outcome`, `failureKind` (samma värden som `kind`), antal skapade och
uppdaterade artiklar och `latencyMs` ([Mätvärden](matvarden.md#collectorn)).

Före `Fatal error` står för valideringsfel också en rad
`Upstream response failed validation, not retrying` med samma detaljer.

Andra rader du kan se:

| Logg | Betyder |
|---|---|
| `Retrying after error` (varning) | Ett tillfälligt fel; försöker igen efter 1 s och sedan 2 s. Ofarligt om körningen sedan lyckas |
| `Country not found in Strapi, article will have no country` (varning) | Landet saknas eller hittades inte. Artikeln skrivs ändå; den svenska sajten visar artiklar utan land |
| `Invalid configuration` | En miljövariabel saknas, oftast Strapi-token. **Ops** |
| `Unknown collector for this country` / `Unknown country` | Fel argument till jobbet. Raden listar alla giltiga kombinationer |
| `Collector failed` | Samma fel som ovan, men i läget där alla källor körs i följd (lokalt eller i `docker-compose`). Där fortsätter övriga källor, och processen avslutas med kod 0 |
| `Could not record collector run in Strapi` (varning) | Körningen gick inte att skriva till **Collector run** i Strapi. `status` 403: collectorns token saknar rätt till typen — **ops**. Själva körningen påverkas inte |

För `kind: error`: står det `401` eller `403` från Strapi är token fel eller har
bytts — **ops**. Står det `ECONNREFUSED` eller timeout mot Strapi är backend nere —
**ops**. Är det källans adress som svarar `404` har källan flyttat — kodändring.

## Har källan kört?

Du behöver inte loggarna för att se *om* en källa kört: Strapi-admin → Content
Manager → **Collector run** har en rad per källa och land med `lastSuccessAt`,
`lastFailureAt`, `lastFailureKind` och `consecutiveFailures`. Ett gammalt
`lastSuccessAt` utan fel betyder att jobbet inte startar alls — det är ett
**ops**-ärende, inte ett kodfel ([Mätvärden](matvarden.md#collectorn)).

## Varför valideringsfel inte görs om

Ett valideringsfel betyder att källan har **ändrat format**. Att fråga samma adress
igen ger samma svar. Att försöka igen skulle bara skjuta upp felet med hela
väntetiden och skriva tre missvisande rader om "tillfälligt fel" för något som
egentligen är en enda formatändring hos källan. Samma sak gäller en skrapad sida
som byggts om.

Det omvända är lika viktigt: **gör inte valideringen mildare för att få jobbet
grönt.** Ett standardvärde på ett fält som försvunnit gör ett formatbyte till en
artikel som påstår att ingen sökte asyl det året. Ett rött jobb är bättre än en
felaktig siffra på sajten.

## Gör så här

1. **Be ops om loggen** för det misslyckade jobbet.
2. **Klassa felet** med tabellerna ovan.
3. **Återskapa det lokalt** (ingen klusteråtkomst behövs; källorna är publika):

   ```bash
   cd collector
   NODE_ENV=production STRAPI_URL=http://localhost:1337 STRAPI_API_TOKEN=<lokal token> \
     npx tsx src/index.ts --once --collector=<namn>
   ```

   Utan lokal Strapi går hämtning och validering ändå att se: valideringsfel kommer
   före skrivningen. `NODE_ENV=production` ger JSON-loggar som i drift — se [Lägg till en källa](ny-kalla.md#5-testa-lokalt).
4. **Rätta i kod**, i en pull request. Verifiera fältnamnen mot ett riktigt svar
   från källan.
5. **Går det inte att rätta snart** (källan har slutat publicera, eller kräver ett
   nytt val av källa): pausa jobbet genom att lägga källan i `collector.suspended`
   i `chart/values.yaml`, i en pull request, med en kommentar om varför. Pausa och
   återstarta **aldrig** jobb direkt i klustret — ändringen syns inte i repot och
   blir kvar osynligt.
6. När källan fungerar igen: ta bort den ur `collector.suspended` i en pull request.

## Pausade i dag

Enligt `chart/values.yaml`, med skälen där:

- `frontex` — pekar mot en nedlagd portal; en ny källa behöver väljas.
- `migrationsverket` och `migrationsverket-excel` — Migrationsverket har pausat sin
  asylstatistik, och den skrapade sidan finns inte längre efter en omstrukturering.

## Bevakning av källsidor (#17)

Jobbet `freshness` (`collector/src/freshness/run.ts`) kontrollerar sidorna vårt
innehåll hänvisar till. Det upptäcker när en källsida **ändrats** eller **inte går
att nå** — inte när en datakälla fallerar, det gör de vanliga jobben.

**Det är inte schemalagt i produktion än.** Ett CronJob är en ändring i
`chart/values.yaml` som väntar på godkännande ([beslut 25](../beslutslogg.md)).
Det körs i `docker-compose` (dagligen 05:00) och för hand:

```bash
cd collector
NODE_ENV=production STRAPI_URL=http://localhost:1337 STRAPI_API_TOKEN=<lokal token> \
  npx tsx src/index.ts --once --collector=freshness
```

Collectorns token behöver `sources`, `sourceResult` och `recomputeStaleness` på
**Review item** (utöver det collectorn redan har). Saknas de svarar Strapi 403 och
jobbet fallerar med `Strapi GET /api/review-items/sources failed with HTTP 403` — **ops**.

Vad jobbet gör, per källadress (en gång per adress, oavsett hur många språk som
hänvisar till den — bara den svenska versionen läses):

| `outcome` | Betyder |
|---|---|
| `first-seen` | Första lyckade hämtningen. Sidans text sparas som jämförelsegrund. Ingen flagga |
| `unchanged` | Ingen ändring, eller en ändring under tröskeln (40 tecken). Jämförelsegrunden behålls |
| `changed` | Huvudtexten har ändrats. Innehållet som hänvisar hit får en **Review item** `source-changed`, och `verified` blir `needs-review` |
| `unreachable` | 404, 410, timeout eller serverfel efter tre försök. Flaggas som `source-unreachable` först **andra** gången i rad |
| `disallowed` | robots.txt förbjuder oss att hämta sidan. Ingen flagga |
| `excluded` | Hämtas inte: en statistik-API (SCB, UNHCR, Eurostat — svaret ändras per definition) eller en adress som inte går att anropa. Skälet står i `reason` |

Loggraderna heter `Source checked` (en per adress, med URL, `outcome`, HTTP-status
och början av hashen — aldrig sidans text) och `Freshness check finished` med antal
per `outcome` och `kind`. Resultatet per adress finns i admin under **Source check**.

**Alla sidor `unreachable`** i samma körning ger `kind: scrape` och ett misslyckat
jobb: att alla myndigheter går ner samtidigt är osannolikt, att vårt eget nät eller
DNS är trasigt är troligt — **ops**. En enstaka `unreachable` är däremot inget
driftfel: det är innehållet som pekar på en sida som flyttat, och det hamnar i
granskningslistan ([Verifiera innehåll](../content/verifiera.md#granskningslistan)).

Jobbet sätter aldrig `verified` och rör aldrig `lastVerifiedAt`.
