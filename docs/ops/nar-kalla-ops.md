# När man kallar på ops

> Senast kontrollerad mot koden: 2026-12-15 (`main` @ 815d4bc, #112)

## Regeln

**Utvecklare och redaktörer har ingen åtkomst till produktionsklustret och ska inte
försöka laga det.** Det gäller klustret, kubeconfig, Kubernetes-manifest,
ingress, domännamn och certifikat. Går något fel där: beskriv vad du ser och kalla
på ops (den driftansvariga människan). Försök inte runt det.

Skälet är inte formalitet. Driftmiljön förvaltas från ett separat manifest-repo
som ArgoCD håller i synk med klustret; en manuell ändring i klustret skrivs antingen
över utan förvarning eller blir kvar osynligt och förvirrar nästa felsökning. Det
har hänt här: alla collector-jobb pausades för hand i klustret, och ingen kunde se
det i repot förrän det deklarerades i `chart/values.yaml`.

## Hur en ändring når produktion

1. Ändringen görs i det här repot, i en pull request mot `main`.
2. CI bygger backend, frontend och collector (`.github/workflows/docker-image.yml`).
3. Vid merge till `main` publiceras nya images, och `deploy.yaml` uppdaterar
   manifest-repot. ArgoCD rullar ut därifrån.

Du behöver alltså aldrig röra klustret för att få ut en kodändring. Följ
pipelinen till ett resultat innan du går vidare.

### Kontrollera att den nya versionen faktiskt körs

En grön pipeline och sidor som svarar 200 bevisar inte att utrullningen gick igenom:
de gamla poddarna fortsätter svara om de nya inte kan starta (det hände 2026-12-09–14,
då varje image-hämtning misslyckades i flera dagar utan att någon märkte det). Varje
tjänst rapporterar därför vilken commit den byggdes från (#112):

```bash
curl -s https://asylguiden.se/api/version           # frontend
curl -s https://content.asylguiden.se/api/version   # backend (Strapi)
```

Svaret är `{"commit":"<sha>","builtAt":"<tid>"}`. När utrullningen är klar ska
`commit` vara merge-committens SHA på `main`. Visar den fortfarande en äldre commit
en stund efter att deploy-körningen blev grön: kalla på ops. MCP-servern har samma
uppgift under `version` i sin hälsokontroll (`/healthz`), som bara nås inifrån klustret.
`commit` är `dev` i allt som inte byggts av CI.

## Vad du gör själv

| Situation | Du gör |
|---|---|
| Fel innehåll på sajten | Rättar i adminpanelen — [Rätta fel information](../content/korrigering.md) |
| Bugg i koden | Pull request |
| En collector ska pausas eller återstartas | Pull request som ändrar `collector.suspended` i `chart/values.yaml` |
| Felsöka en collector | Kör den lokalt — [När en collector fallerar](collector-fel.md) |
| Sökindexet ska byggas om lokalt | [Bygg om sökindexet](reindex.md) |

## Vad ops gör

| Situation | Ops gör |
|---|---|
| Pipelinen eller utrullningen fallerar (`deploy.yaml`, ArgoCD) | Felsöker och rullar ut |
| Sajten, adminpanelen eller sökningen svarar inte | Felsöker i klustret |
| Loggar från produktion behövs (collector-jobb, backend) | Hämtar dem åt dig |
| Sökindexet i produktion ska byggas om | Kör ombyggnaden i backend-podden — [Bygg om sökindexet](reindex.md) |
| Hemligheter (API-nycklar, lösenord) ska skapas eller bytas | Hanterar dem; de ligger aldrig i git |
| Frontend loggar `[db-migrate] ERROR:` vid start | Jämför databasen med baslinjen och rättar — [Databasmigreringar](databasmigrering.md) |
| Infrastrukturändringar (se nedan) | Granskar och godkänner |

## Infrastrukturändringar kräver godkännande

Att lägga till eller byta en tjänst, en databas, en cache, en volym, ett nytt
schemalagt jobb eller en ny komponent i Helm-chartet, eller att ändra
`docker-compose`-topologin, är **inte** en vanlig kodändring. Det ska valideras som en
större plan och godkännas uttryckligen innan något skrivs. Domännamn och ingress
ändras inte från det här repot alls.

## Vad du skriver när du kallar på ops

- Vad du ser, och när det började (tidpunkt med tidszon).
- Vilken del: sajten, adminpanelen, sökningen, ett collector-jobb (namn), pipelinen (länk till körningen).
- Vad du redan har kontrollerat, och vad du **inte** har gjort.
- Klistra aldrig in hemligheter, tokens eller lösenord i ett ärende eller en chatt.
