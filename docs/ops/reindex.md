# Bygg om sökindexet

> Senast kontrollerad mot koden: 2026-12-02 (`main` @ b478e24, #78)

## Hur sökningen hålls i synk

Allt sökbart — artiklar, guider, guidernas steg, begrepp, myndigheter och vanliga
frågor — ligger i **ett** Meilisearch-index, `content`. Indexets inställningar är
kod (`backend/src/search/documents.ts`); ingenting ska klickas i Meilisearch.

Normalt behöver ingen göra något:

- **Vid varje publicering, ändring och avpublicering** uppdateras indexet direkt.
  Bara publicerat innehåll är sökbart.
- **Vid varje start** av backend indexeras innehållstyper som saknas i indexet
  (t.ex. efter en tom volym), inställningarna återställs om de avviker från koden,
  och dokument vars innehåll inte längre är publicerat tas bort.

Utvecklardetaljer finns i [`backend/README.md`](../../backend/README.md#search-index-meilisearch).

## När behövs en ombyggnad?

| Symptom | Åtgärd |
|---|---|
| Publicerat innehåll hittas inte i sökningen | Ombyggnad |
| Borttaget eller avpublicerat innehåll syns fortfarande i sökningen | Ombyggnad (den tar bort dokument för innehåll som inte är publicerat). Hjälper inte det: `--fresh` |
| Koden för hur innehåll blir sökdokument (`documents.ts`) har ändrats | Ombyggnad — befintliga dokument har annars kvar sin gamla form |
| Meilisearch-volymen har tömts eller bytts | Ombyggnad med `--fresh` (start av backend täcker oftast detta, men gör det för säkerhets skull) |
| Sajten säger "Sökningen fungerar inte just nu" | **Inte** en ombyggnad — Meilisearch nås inte. Kalla på ops |

## Kommandot

```bash
# i katalogen backend/ (eller i backend-containern)
npm run search:reindex              # lägg in allt publicerat innehåll på nytt
npm run search:reindex -- --fresh   # radera indexet först, bygg sedan upp det
```

Det körs **där backend körs, med samma miljö** (databas och Meilisearch-adress
och nyckel). Det startar Strapi utan webbserver, bygger om, väntar tills
Meilisearch är klar och avslutar.

- **Lokalt med `docker compose`:** `docker compose exec strapi npm run search:reindex`
- **Lokalt utan Docker** (backend körs med `npm run dev:backend`): från repo-roten
  `npm run search:reindex --workspace=backend`, med samma miljövariabler som backend.
- **Produktion:** ops kör kommandot inne i den körande backend-containern. Be om
  det i stället för att försöka själv ([När man kallar på ops](nar-kalla-ops.md)),
  och skriv om det ska vara med `--fresh`.

## Förväntat resultat

Lyckad körning, sist i utskriften:

```
[search] reindex done: <antal> document(s) in the index
```

och avslutningskod 0. Rimligt antal ≈ publicerade poster × språk, plus ett dokument
per steg i varje publicerad guide.

Misslyckad körning avslutas med kod 1 och en av:

- `[search] <n> Meilisearch task(s) failed — see above` — enskilda dokument
  avvisades; felen står ovanför.
- `[search] reindex failed: <meddelande>` — oftast att Meilisearch inte nås eller
  att nyckeln är fel.

## Var försiktig med `--fresh`

`--fresh` raderar indexet innan det byggs upp igen. Under tiden — sekunder till
minuter, beroende på mängden innehåll — ger sökningen på sajten tomma eller
ofullständiga svar. Använd det när borttaget innehåll måste bort ur sökningen,
inte som standard.

## Inte samma sak som en uppgradering

En uppgradering av Meilisearch (#18) är en ändring av tillståndsbärande
infrastruktur med egen runbook och kräver godkännande. Den här sidan gäller bara
att bygga om indexet i den version som redan körs.
