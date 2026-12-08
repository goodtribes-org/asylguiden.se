# Databasmigreringar för konton och bokmärken

> Senast kontrollerad mot koden: 2026-12-08 (#82, #33, #37, #41)

Frontendens egen databas (användarkonton, inloggningar, sparade sidor,
stegprogress och erfarenhetsrapporter) styrs av Prisma,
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

## Sparade sidor och stegprogress (#33)

Migreringen `20261202195619_saved_items_step_progress` skapar `SavedItem` och
`StepProgress` och kopierar varje rad i `Bookmark` till `SavedItem`. `Bookmark`
**finns kvar** och raderas först i en senare migrering.

Gamla bokmärken pekar på Strapis numeriska rad-id, inte på `documentId`. Det går
inte att översätta i SQL, så raden kopieras med `documentId` tomt och det gamla
id:t i `legacyArticleId`. Appen slår upp `documentId` i Strapi nästa gång
användaren öppnar sina sparade sidor (`frontend/src/lib/saved-items.ts`). Är
Strapi nere händer ingenting och det görs om nästa gång. Ett bokmärke vars
artikel inte längre finns hoppas över och loggas som
`[saved-items] skipped N legacy bookmark(s) …` — utan användar- eller artikel-id.

Innan migreringen som raderar `Bookmark` skrivs: kontrollera hur många rader i
`SavedItem` som fortfarande har `documentId` tomt. De tillhör användare som inte
har varit inne sedan, eller artiklar som är borta; besluta om de ska raderas.

Progressdata är känslig (den visar var i asylprocessen någon är). Den loggas
aldrig, lagrar ingen fritext (bara steg-`key` som finns i guiden) och bara datum,
inte klockslag. Användaren raderar allt under *Profil → Mina vägar*.

## Erfarenhetsrapporter (#37)

Migreringen `20261207120000_step_reports` skapar en ny, tom tabell, `StepReport`:
en rad per användare och guidesteg med fasta svarsval (tid, kontorets ort, tolk,
stämde informationen). Ingen fritext — "behövde du något som inte stod i guiden?"
skickas som ett community-tips till modereringskön och sparas inte här. Bara
månaden sparas (`reportedMonth`, alltid den 1:a), aldrig datum eller klockslag.

Raderna loggas aldrig och visas bara sammanräknade över ett minimiantal
([Community tips → Erfarenhetsrapporter](../community-tips.md#experience-reports-37)).
Användaren raderar sina under *Profil → Mina vägar*, med samma knapp som
progressen; raderas kontot försvinner de med det (`ON DELETE CASCADE`).

## Användningsstatistik (#41)

Migreringen `20261208120000_usage_stat` skapar en ny, tom tabell, `UsageStat`:
räknare per vecka, typ, språk och guide/steg/ämne. Inga rader per besök, ingen
koppling till `User`, ingen text. Se
[Användningsstatistik och nollträffsrapport](anvandningsstatistik.md).
