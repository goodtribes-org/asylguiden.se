# Databasmigreringar för konton och bokmärken

> Senast kontrollerad mot koden: 2026-12-02 (#82)

Frontendens egen databas (användarkonton, inloggningar, bokmärken) styrs av Prisma,
`frontend/prisma/schema.prisma`. Strapis innehåll berörs inte av det här.

## Så når en schemaändring produktion

1. Ändra `schema.prisma` och skapa en migrering mot en **egen, tom** lokal databas:
   `npx prisma migrate dev --name <vad-som-ändras>` i `frontend/`.
   Committa katalogen som skapas under `frontend/prisma/migrations/`.
2. Pull request och merge som vanligt.
3. När den nya frontend-podden startar kör den
   `frontend/scripts/migrate-on-start.mjs` före servern, och den kör
   `prisma migrate deploy`. Ingen behöver röra klustret.

Kör **aldrig** `prisma migrate dev`, `migrate reset` eller `db push` mot en databas
som delas med Strapi: Prisma ser Strapis tabeller som främmande och kan ta bort dem.

## Första migreringen, `0_init`, är en baslinje

Databasen skapades ursprungligen med `prisma db push`, utan migreringshistorik.
`0_init` är schemat precis som det såg ut då. Vid start avgör skriptet, under ett
lås så att flera poddar inte krockar:

| Databasen | Skriptet gör |
|---|---|
| Har historik med `0_init` | `prisma migrate deploy` |
| Har alla fem tabellerna, ingen historik, och de **stämmer exakt** med `0_init` | markerar `0_init` som körd, sedan `migrate deploy` |
| Saknar tabellerna och är tom | `migrate deploy` |
| Saknar tabellerna men har andra tabeller (delad med Strapi) | kör `0_init` i en transaktion, markerar den som körd, sedan `migrate deploy` |
| Har bara några av tabellerna, eller tabeller som avviker från `0_init` | **ändrar ingenting**, loggar ett fel |

"Stämmer exakt" jämförs mot `frontend/prisma/baseline-0_init.json`: kolumner,
typer, standardvärden, index och nycklar för de fem tabellerna.

## När migreringen inte går igenom

Sajten startar ändå — ett migreringsfel ska inte ta ner hela sajten. Felet syns i
frontend-poddens logg med prefixet `[db-migrate] ERROR:`, och vid avvikelse står
exakt vilka kolumner eller index som skiljer sig. Det är ett ops-ärende
([När man kallar på ops](nar-kalla-ops.md)): ops jämför databasen med `0_init`,
rättar den eller markerar baslinjen för hand, och startar om podden.

`SKIP_DB_MIGRATIONS=true` i frontendens miljö hoppar över steget helt.
