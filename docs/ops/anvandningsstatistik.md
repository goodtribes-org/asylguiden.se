# Användningsstatistik och nollträffsrapport

> Senast kontrollerad mot koden: 2026-12-08 (#41)

Vad sajten räknar om hur den används, och hur man tar fram underlag för
innehållsprioritering — framför allt **vilka sökningar som inte hittar något**.
Beslutet och de bortvalda alternativen står i [beslutsloggen, #21](../beslutslogg.md).
Den publika texten för läsarna är `/<språk>/privacy` (`privacy.usage*` i
`frontend/messages/*.json`) — **ändras något här, ändra texten där i samma PR.**

## Vad som räknas

Allt ligger i tabellen `UsageStat` i frontendens databas: **en räknare** per
vecka (måndagen, UTC), typ, språk, `subject` och `detail`. Inga rader per besök.

| `kind` | Räknas när | `subject` | `detail` | Var i koden |
|---|---|---|---|---|
| `guide_view` | En guidesida öppnas | guidens `documentId` | — | `components/guides/GuideUsageBeacon.tsx` → `/api/analytics` |
| `step_view` | Ett guidesteg passerar mitten av skärmen (en gång per sidvisning) | guidens `documentId` | stegets `key` | samma |
| `search` | Sökresultatsidan visar en sökning (sida 1) | — | — | `app/[locale]/[country]/search/page.tsx` |
| `search_zero` | …och den hittade ingenting | livsområdets slug, `uncategorized` eller `withheld` | — | samma, `lib/analytics.ts` |

- **`withheld`**: sökningen innehöll något som liknar ett personnummer,
  ärendenummer, telefonnummer eller en adress (`lib/pii.ts`). Den räknas, men
  kategoriseras inte alls.
- **Livsområde**: läsarens valda filter, annars ett ord i frågan som börjar som
  ett ord (minst fyra tecken) i ett livsområdes namn på det språket —
  "arbetstillstånd" hamnar under *Arbete*. Det är ett nyckelordsfilter och
  **underräknar**; en stor `uncategorized` betyder inte att ämnet saknas, bara att
  vi inte vet vilket det är.
- Sökrutans snabbförslag (medan man skriver) räknas inte, bara inskickade sökningar.
- Inget räknas från en webbläsare med Do-Not-Track eller Global Privacy Control,
  och inte vid prefetch.

**Aldrig lagrat:** söktext, IP-adress, user agent, kakor, användar-, sessions-
eller besöks-id, tid finare än vecka. Insamlingsvägen läser inte ens sessionen.
Lägg inte till sådana kolumner utan ett nytt beslut i beslutsloggen. Chattens
statistik ligger i `ChatStat` ([Chatten: integritet](chatt-integritet.md)).

## Rapporterna

Körs av ops mot frontendens databas (se [När man kallar på ops](nar-kalla-ops.md));
resultatet lämnas till redaktionen. **Regel för allt som visas: minst 10 i varje
cell.** Mindre celler slås ihop eller visas inte, och visa aldrig en summa bredvid
en uppdelning där en cell saknas — då går den att räkna fram genom subtraktion
(samma regel som erfarenhetsrapporterna, beslut 19).

### Nollträffar senaste fyra veckorna, per språk och ämne

Det viktigaste underlaget: här saknas innehåll.

```sql
WITH z AS (
  SELECT "locale", "subject", SUM("count") AS n
  FROM "UsageStat"
  WHERE "kind" = 'search_zero' AND "week" >= date_trunc('week', CURRENT_DATE)::date - 28
  GROUP BY 1, 2
)
SELECT "locale",
       CASE WHEN n >= 10 THEN "subject" ELSE '(övriga, under 10 var)' END AS amne,
       SUM(n) AS nolltraffar
FROM z
GROUP BY 1, 2
HAVING SUM(n) >= 10
ORDER BY 1, 3 DESC;
```

### Andel sökningar utan träff, per språk

```sql
SELECT "locale",
       SUM("count") FILTER (WHERE "kind" = 'search') AS sokningar,
       SUM("count") FILTER (WHERE "kind" = 'search_zero') AS nolltraffar,
       ROUND(100.0 * SUM("count") FILTER (WHERE "kind" = 'search_zero')
             / NULLIF(SUM("count") FILTER (WHERE "kind" = 'search'), 0)) AS procent
FROM "UsageStat"
WHERE "kind" IN ('search', 'search_zero') AND "week" >= date_trunc('week', CURRENT_DATE)::date - 28
GROUP BY 1
HAVING SUM("count") FILTER (WHERE "kind" = 'search_zero') >= 10
ORDER BY 4 DESC;
```

### Mest lästa guider, och var läsarna slutar

```sql
-- Guider, alla språk, senaste fyra veckorna
SELECT "subject" AS guide_document_id, SUM("count") AS visningar
FROM "UsageStat"
WHERE "kind" = 'guide_view' AND "week" >= date_trunc('week', CURRENT_DATE)::date - 28
GROUP BY 1 HAVING SUM("count") >= 10
ORDER BY 2 DESC;

-- Steg i en guide: hur ofta varje steg visas, jämfört med guiden
SELECT "detail" AS steg, SUM("count") AS visningar
FROM "UsageStat"
WHERE "kind" = 'step_view' AND "subject" = '<documentId>'
  AND "week" >= date_trunc('week', CURRENT_DATE)::date - 28
GROUP BY 1 HAVING SUM("count") >= 10
ORDER BY 2 DESC;
```

Guiden heter `documentId` i Strapis admin (sök på det i innehållslistan). Ett
steg som visas hälften så ofta som steget före är där läsarna slutar — det säger
per steg vad som händer, utan att någon enskild läsares väg finns sparad.

## Rensning

Räknarna innehåller inget om någon person, så det finns ingen retention-tid att
hålla. Vill man ändå rensa gammalt:

```sql
DELETE FROM "UsageStat" WHERE "week" < CURRENT_DATE - 730;
```

## Kontrollera att ingen söktext sparas

`frontend/src/lib/analytics.test.ts` skickar en unik fras och frågor med
personnummer och ärendenummer genom kategoriseringen och kontrollerar att inget
av texten hamnar i det som räknas, och granskar `/api/analytics` efter `auth()`,
kakor, IP och user agent. I drift: sök på en unik fras som inte ger träff, och
kör

```sql
SELECT * FROM "UsageStat" WHERE "subject" ILIKE '%<frasen>%' OR "detail" ILIKE '%<frasen>%';
```

— det ska ge noll rader.
