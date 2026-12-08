# asylguiden.se

Praktisk vägledning för människor på flykt, i det land de kommit till: vilka
myndigheter man ska till, i vilken ordning, och vad man ska ta med.

## Dokumentation

**[`docs/`](docs/README.md)** — för redaktörer och driftansvariga:

- [Skapa en guide](docs/content/skapa-guide.md) · [Verifiera innehåll](docs/content/verifiera.md) · [Rätta fel information](docs/content/korrigering.md)
- [När man kallar på ops](docs/ops/nar-kalla-ops.md) · [Lägg till ett land](docs/ops/lagg-till-land.md) · [När en collector fallerar](docs/ops/collector-fel.md)
- [Beslutslogg](docs/beslutslogg.md)

## Delar

| Katalog | Vad | Stack |
|---|---|---|
| `frontend/` | Sajten | Next.js, next-intl |
| `backend/` | Innehåll och adminpanel | Strapi 5, PostgreSQL, Meilisearch — se [`backend/README.md`](backend/README.md) |
| `collector/` | Hämtar statistik från myndigheter till Strapi | Node, Zod |
| `chart/` | Helm-chart för driftsättning | — |

## Kom igång lokalt

```bash
npm ci
npm run dev:services     # PostgreSQL och Meilisearch i Docker
npm run dev:backend      # Strapi på http://localhost:1337
npm run dev:frontend     # sajten på http://localhost:3000
```

Utgå från `.env.example` och `backend/.env.example` och fyll i lokala värden. Hemligheter för driftmiljön ligger
aldrig i git.

CI bygger Docker-images för backend, collector och frontend och kör
`npm run check:messages --workspace=frontend`. Samma byggen lokalt:
`npm run build:backend`, `npm run build:collector`, `npm run build:frontend`.
