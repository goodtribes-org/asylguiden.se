# Beslutslogg

> Senast kontrollerad mot koden: 2026-12-15 (#113 beslut 31; 2026-12-14 #15 beslut 30; 2026-12-12 `main` @ c0cf3a9, #15; tidigare #78, #79, #82, #37, #41, #39, #26, #17, #14)

Varför systemet ser ut som det gör. Varje beslut har **skälet** och de
**alternativ som valdes bort** — ett beslut utan förkastade alternativ går inte att
ompröva, och möjligheten att ompröva är hela poängen med loggen.

Status: **Gäller** = finns i koden. **Planerat** = beslutat, inte byggt.
**Ändrat** = beslutet ändrades under planeringen; det ursprungliga står kvar för att
förklara varför.

Nya beslut läggs till sist. Ändras ett beslut, skriv inte över det — markera det
som ändrat och lägg till det nya.

---

### 1. Svenska är källspråket, engelska är pivot för AI-sökningen

**Planerat** (#15, #16). Översättningen till pivoten är byggd men avstängd (beslut 28).

- **Skäl:** Svenska som källa gör att vi kan återge myndigheternas exakta
  formulering. Engelska som pivot ger bättre träffsäkerhet i semantisk sökning än
  att bädda in svensk text direkt, och en enda pivot att underhålla i stället för
  översättningar mellan alla språkpar.
- **Följdbeslut:** Översättningen till läsarnas språk (fa, ti, so, uk …) görs
  **från svenskan, inte från pivoten** — två översättningar i rad driver isär från
  källan.
- **Bortvalt:** Engelska som källa (tappar myndigheternas ordalydelse);
  bädda in svensk text direkt (sämre träffsäkerhet); översätta mellan alla par (N×N
  att underhålla).

### 2. Hybridsök i Meilisearch i stället för en separat vektordatabas

**Planerat** (#18, #19). I dag körs Meilisearch v1.6 med ren fritextsökning;
v1.6 saknar vektorstöd, så uppgraderingen (#18) kommer först.

- **Skäl:** Ingen ny tjänst, ingen ny volym, ett system att drifta i stället för två.
  Fritext och vektorlikhet rankas i samma fråga.
- **Bortvalt:** Separat vektordatabas — ytterligare en tillståndsbärande tjänst att
  synka, säkerhetskopiera och felsöka, för ett projekt som förvaltas av få.
- **Ändrat under planeringen (#19):** Valet av embedder avgör inte bara vem som bäddar
  in *dokumenten* utan vem som bäddar in *sökfrågan*. Det i sin tur avgör om sökningen
  måste ske på servern. Det är ett arkitekturval, inte en konfigurationsdetalj.

### 3. Ett gemensamt sökindex för allt innehåll

**Gäller** (#20)

- **Skäl:** Ett index (`content`) ger *en* relevansrankad lista över artiklar,
  guider, steg, begrepp, myndigheter och vanliga frågor. Inställningarna är kod, så
  en ny miljö får samma sökning utan att någon klickar.
- **Bortvalt:** Ett index per innehållstyp — träffar från olika index går inte att
  rangordna mot varandra.
- **Konsekvens:** Alla typer måste normaliseras till samma fält (`title`, `summary`,
  `body` …), eftersom Meilisearch viktar fält efter ordning för hela indexet.

### 4. Community-tips är inloggade och modererade

**Gäller** (#35, #36) — detaljer i [community-tips.md](community-tips.md)

- **Skäl:** Erfarenheter från andra är värdefulla, men ett välmenat felaktigt tips kan
  få någon att missa en tidsfrist, och folk skriver omedvetet in personuppgifter i
  fritext. Inloggning ger ansvar och möjlighet att stoppa missbruk; moderering gör att
  ingenting publiceras automatiskt.
- **Bortvalt:** Anonyma bidrag (skräp, ingen uppföljning); omodererad publicering
  (fel och personuppgifter når läsare innan någon sett dem).
- **Ändrat under planeringen (#36):** Att *maskera* personuppgifter innan bidraget når
  modereringskön gör moderatorn blind för vad som faktiskt skrevs och går inte att
  ångra. I stället **varnas användaren** i formuläret innan inskick.
- **Som byggt (#36):** Båda. Användaren **varnas medan hen skriver** — vad som
  hittades och varför det är känsligt — och kan formulera om; inskicket blockeras
  aldrig. Det som ändå finns kvar vid inskick **maskeras innan tipset sparas**
  (`[personnummer]`, `[telefonnummer]` …). Skäl: ett personnummer i databasen är en
  risk även som utkast, och det som maskeras är *formaterade* identifierare som
  inte bär tipsets innebörd. Namn kan inte detekteras och maskeras alltså inte —
  där är moderatorn kontrollen.
- **Publicering är grinden.** Publicera = godkänn (`moderationStatus: approved`
  sätts automatiskt); `pending`/`rejected` avpublicerar. Allt publikt — sidan,
  API:t, sökindexet — läser bara publicerade tips.
- **En anmälan avpublicerar direkt** och lägger tipset i kön igen. Ett felaktigt
  dolt tips går att publicera igen; ett publicerat personnummer går inte att ta
  tillbaka.
- **Bidragsgivaren lagras som pseudonym** (HMAC av användar-id:t), inte som id —
  Strapi-admin ska inte kunna koppla ett tips till en e-postadress. Raderas
  kontot ligger tipsen kvar, anonyma.

### 5. `lastVerifiedAt` betyder mänsklig kontroll

**Gäller** (#10)

- **Skäl:** Bevakningen av inaktuellt innehåll (#17) bygger på att datumet betyder
  "en människa jämförde mot källan då". Om en automatisk process skriver det går
  kontrollerat och nyligen rört innehåll inte att skilja åt.
- **Regel:** Ingen automatisk väg — collector, översättning, bevakning — skriver
  `lastVerifiedAt` eller sätter `verified`. Automatik får bara sätta `needs-review`.
- **Bortvalt:** "Senast uppdaterad" som ersättning (mäter fel sak).

### 6. Seedat innehåll är utkast, och utan telefonnummer

**Gäller**

- **Skäl:** Kontaktuppgifter och processteg är där ett fel kostar läsaren mest. En
  okontrollerad uppgift som seedats av kod ser lika auktoritativ ut som en
  kontrollerad. Därför skapas myndigheter och exempelguiden som **utkast**, med
  `needs-review`, och telefonnummer läggs in av en redaktör mot myndighetens egen sida.
- **Undantag:** De fem förberedda begreppen publiceras direkt, med `needs-review`, så
  att sökning på t.ex. "bank id" fungerar från start.

### 7. Seedning och datafyllnad i `bootstrap()`, inte i migrationer

**Gäller** — detaljer i [`backend/README.md`](../backend/README.md#seeding-and-data-migrations)

- **Skäl:** Strapi kör migrationer *före* `bootstrap()`. En migration som beror på
  seedad data hittar ingenting, gör ingenting — och registreras som körd, så den
  körs aldrig igen.
- **Regler:** Idempotent (körs vid varje start) och kastar aldrig (en backend som
  inte startar är värre än en saknad rad).

### 8. Strapis språk skapas av koden

**Gäller** (`seedLocales` i `backend/src/index.ts`)

- **Skäl:** Strapi håller språk i databasen. En ny miljö startade därför med bara
  `en`, och allt collectorn skrev hamnade där — osynligt för svenska läsare. Att
  seeda språken vid start gör uppsättningen reproducerbar.
- **Bortvalt:** Lägga till språk för hand i varje miljö (glöms, och syns inte förrän
  innehåll saknas).

### 9. Adresser är `/<språk>/<land>/…`, och språk och land är oberoende

**Gäller** (#31, `frontend/src/lib/countries.ts`)

- **Skäl:** Den som läser somaliska i Sverige är `/so/se/…`; inget härleds ur
  något annat. Adressen är sanningen om vilket land en sida visar, så en delad länk
  visar samma land för mottagaren. En cookie används bara för att välja land när
  adressen saknar ett.
- **Bortvalt:** Land i en cookie eller ett konto (en delad länk visar fel land);
  härleda land från språk (somaliska talas i många länder); flaggor i landväljaren
  (flaggor står för stater, och för den här målgruppen är sammanblandningen särskilt olycklig).

### 10. Collectorn validerar allt och försöker inte igen vid formatfel

**Gäller** (#3)

- **Skäl:** En formatändring hos källan ska ge ett fel, inte en artikel full av nollor.
  Att försöka igen ger samma svar och döljer att felet är permanent. Se
  [När en collector fallerar](ops/collector-fel.md).
- **Bortvalt:** Standardvärden för saknade fält (gör ett fel till en felaktig siffra).

### 11. Chattens koppling till innehållet

**Ändrat under planeringen, gäller sedan #26** — se beslut 23 för hur det byggdes

- **Ursprungligt:** Använda en MCP-*connector* som når innehållet.
- **Ändrat:** En connector öppnas från leverantörens egen infrastruktur och når inte en
  tjänst som bara finns inne i klustret. Chattbackenden blir i stället MCP-*klient*.

### 12. Sökindexet hålls i synk av vår egen kod, inte av Meilisearch-pluginets hooks

**Gäller** (#78)

- **Skäl:** Pluginets (`strapi-plugin-meilisearch` 0.13) hooks körs inne i Strapi 5:s
  transaktion, och borttagningen vid avpublicering misslyckas ("Transaction query
  already complete"). Avpublicerat innehåll låg därför kvar i sökningen. Nu stängs
  pluginets hooks av för de sökbara typerna (`backend/src/extensions/meilisearch`)
  och `backend/src/search/sync.ts` synkar varje skrivning *efter* att transaktionen
  är klar: ta bort postens dokument, lägg in det som fortfarande är publicerat. Vid
  varje start tas dokument bort vars post inte längre är publicerad.
  Pluginet används fortfarande för att indexera en hel typ (start, ombyggnad,
  adminsidan), så dokumenten ser likadana ut oavsett väg.
- **Bortvalt:** Byta eller uppgradera pluginet — en beroendeändring som måste
  verifieras mot Strapi 5 och Meilisearch v1.6 för sig. Låta pluginets hooks vara kvar och städa efteråt — två skrivare
  till samma dokument, och felloggar vid varje avpublicering. Skriva om även
  helindexeringen själva — större ändring utan vinst för det här felet.

### 13. Akutmeddelande per land ligger på landet, med Homepage som reserv

**Gäller** (#79)

- **Skäl:** Ett meddelande om ett lands myndigheter är fel information i ett annat
  land. Landets eget meddelande (Country → *emergencyBanner*, per språk) går före det
  på Homepage, även när landets bara finns på svenska: ett meddelande om rätt land
  på fel språk är mer värt än ett på rätt språk som kanske handlar om ett annat land.
  Homepage-meddelandet blir reserven för länder utan eget, så inget befintligt
  innehåll behöver flyttas.
- **Bortvalt:** Göra Homepage-fältet upprepningsbart med ett land per meddelande
  (ändrar ett befintligt fält och kräver att data flyttas); ett land-fält på
  Homepage-komponenten (ett enda meddelande räcker inte för två länder samtidigt).

### 14. Frontendens databas migreras när containern startar

**Gäller** (`frontend/scripts/migrate-on-start.mjs`, [Databasmigreringar](ops/databasmigrering.md))

- **Skäl:** Schemaändringar (personlig checklista #33, erfarenhetsrapporter #37) ska
  nå produktion genom den vanliga pipelinen, utan att någon kör kommandon i klustret.
  Databasen skapades med `db push`, så första migreringen är en baslinje som bara
  markeras som körd när tabellerna stämmer exakt med den. Allt annat lämnas orört
  och loggas, och sajten startar ändå.
- **Bortvalt:** Ett separat migreringsjobb eller en init-container i Helm-chartet
  (infrastrukturändring); att fortsätta med `db push` (ingen historik, och den tar
  bort tabeller den inte känner igen — även Strapis om databasen delas); att låta
  podden krascha vid migreringsfel (tar ner hela sajten för ett fel som bara rör konton).

### 15. Stegprogress lagras på servern, minimalt

**Gäller** (#33, `frontend/prisma/schema.prisma`)

- **Skäl:** Progress ska överleva byte av telefon och rensad webbläsardata, vilket
  för en process över flera månader är den verkliga nyttan. Motprestationen: bara
  guidens `documentId` och stegets `key` (aldrig fritext, och bara nycklar som finns i
  guiden), datum utan klockslag, ingen loggning, ingen analytics, och en synlig
  "radera allt" som tar bort progress och sparade sidor men behåller kontot.
  Sparade sidor och progress pekar på Strapis `documentId`, aldrig på rad-id.
- **Bortvalt:** Bara lokal lagring i webbläsaren (ingen synk mellan enheter);
  att översätta gamla bokmärken i SQL-migreringen (kräver uppslagning i Strapi, och
  en migrering som väntar på Strapi kan fälla starten); att radera `Bookmark` i
  samma migrering som skapar `SavedItem`.

### 16. Chatten: Claude via `@anthropic-ai/sdk`, av utan nyckel, och bara metadata i loggen

**Gäller** (#25)

- **Skäl:** `/api/chat` är en Next-route i frontend (`frontend/src/lib/chat/`), så
  nyckeln stannar på servern (`ANTHROPIC_API_KEY`, aldrig `NEXT_PUBLIC_*`). Utan
  nyckel svarar routen 503 och anropar ingenting — koden kan alltså driftsättas
  innan nyckeln finns. Modellen väljs med `ANTHROPIC_MODEL` (standard
  `claude-sonnet-5-5`). Djupet styrs med `effort: low`, inte genom att stänga av
  tänkandet. Avböjda frågor körs om på en reservmodell i samma anrop
  (`fallbacks: "default"`); avböjer även den får webbläsaren ett eget
  `refusal`-event i stället för en tom bubbla. Loggen har en rad per anrop med
  latens, tokenanvändning, `stop_reason` och modell — **ingen** text ur
  konversationen och inga felmeddelanden från API:t, tills #29 har bestämt vad som
  får loggas.
- **Bortvalt:** Stänga av tänkandet för att spara pengar (synliga interna taggar i
  svaret, och verktygsanrop som blir text för #26). Logga konversationer redan nu
  (loggar går inte att ta tillbaka). Kräva inloggning för chatten — ett
  produktbeslut för #29, inte en bieffekt av den här routen.

### 17. Chattens systemprompt är fryst och guardrails bor på två ställen

**Gäller** (#27, `frontend/src/lib/chat/system-prompt.ts`)

- **Skäl:** Prompt caching är en prefixmatchning, så systemprompten är en enda
  konstant utan datum, id:n, locale eller land; ändringar kräver ny
  `PROMPT_VERSION` och nytt hash i testet. Sidans språk och land skickas som ett
  `role: "system"`-meddelande efter historiken, som användaren inte kan förfalska.
  Modellen får själv bara skriva nödnumret 112; alla andra nummer måste komma
  ordagrant ur ett verktygssvar. En klassificerar-avböjning kan inte promptas bort,
  så den delen av "omdirigera, vägra inte tomt" ligger i UI:t (#28) via
  `refusal`-eventet.
- **Bortvalt:** Interpolera locale/land i systemprompten (ingen cacheträff); köra
  ett live-eval i CI på varje PR (kostar tokens och är icke-deterministiskt —
  fallen och de mekaniska kontrollerna finns i `lib/chat/guardrails.ts` för en
  medvetet startad körning).

### 18. Frågor i sökningen: stoppord och omförsök utan de första orden

**Gäller** (#88) — *numret kan behöva justeras om andra beslut läggs till först.*

- **Skäl:** Meilisearch v1.6 släpper bara ord från *slutet* av en fråga
  (`matchingStrategy: last`), och i en svensk fråga står ämnet sist: "hur får jag
  personnummer" gav ingenting. Två ändringar, mätta mot utvärderingsuppsättningen från
  #21 (recall@5 0,289 → 0,737, MRR 0,281 → 0,684 på det seedade innehållet, ingen
  fråga sämre): svenska och engelska funktionsord som `stopWords` i indexet
  (`backend/src/search/documents.ts`), och ett omförsök utan de första orden när en
  fråga inte gav en enda träff (`frontend/src/lib/search-fallback.ts`). En fråga
  som ger träffar får exakt samma resultat som förut.
- **Bortvalt:** `matchingStrategy: all` med `last` som reserv (förslaget i #88) —
  uppmätt utan effekt: `last` rankar redan dokument som matchar alla ord först, och
  ingen av strategierna släpper det första ordet. Fylla på med sökningar per ord när
  träffarna är färre än en sida — något högre recall men fler orelaterade träffar för
  frågor som redan fungerar. Stoppord för ar/fa/ti/so/uk — behöver granskas av någon
  som talar språket. `frequency` och hybridsökning — kräver Meilisearch-uppgraderingen
  (#18) respektive embeddings (#19).

### 19. Erfarenhetsrapporter: fasta svar, aggregat med minimiantal, fritext via modereringen

**Gäller** (#37, [Community tips → Experience reports](community-tips.md#experience-reports-37))
*Numret kan behöva ändras: öppna PR:er har 17–18 (16 är chatten, redan i `main`).*

- **Skäl:** Strukturerade svar sänker tröskeln och personuppgiftsrisken och går att
  räkna på. Svaren är användardata, inte redaktionellt innehåll, och ligger därför
  i frontendens databas (som progress, beslut 15), ett svar per användare och steg,
  bara månad. Publikt visas bara aggregat med minst 10 rapporter — **samma minimum
  för varje uppdelning som visas**, och ingen uppdelning som går att räkna fram
  genom subtraktion — inom 12 månader, märkta som community-data bredvid den
  officiella uppgiften. Fritextfrågan skickas som ett community-tips (beslut 4),
  så den maskeras och modereras på samma sätt och lagras inte med svaret.
- **Signal till granskning:** minst 5 "nej" på ett steg, räknat från månaden efter
  senaste verifieringen, flyttar en `verified` guide till `needs-review` (det enda
  automatik får sätta, beslut 5) och sparar antalen i guidens privata
  `userReportSignals`, så att redaktören ser varför. `lastVerifiedAt` rörs aldrig.
- **Bortvalt:** Lagra fritexten med svaret (dubbel lagring av personuppgifter och
  ingen redaktör som läser den); kontor som fritext (folk skriver sin egen adress);
  kontorets komponent-id (inte stabilt i Strapi — orten används); att tolka
  guidens `estimatedTime`-text (lokaliserad prosa); att bara visa en egen räknare
  utan att röra statusen (granskningslistan i #17 finns inte än — en räknare ingen
  ser flaggar ingenting).

### 20. Chatten loggar bara metadata, sparar inga samtal och begränsas i appen

**Gäller** (#29, `frontend/src/lib/chat/`, [Chatten: integritet och missbruksskydd](ops/chatt-integritet.md))

Beslutet gäller allt som rör chatten — routen (#25), MCP-verktygsanropen (#22, #26)
och felhanteringen — och fattades innan chatten tar emot publik trafik, eftersom en
logg som redan skrivits inte går att ta tillbaka.

- **Loggning:** en rad per anrop med enbart metadata — utfall, modell, latens,
  tokenanvändning, `stop_reason`, avböjningskategori (API:ts enum), antal turer,
  vilken gräns som slog till, felets klassnamn och request-id. **Aldrig** frågetext,
  historik, svar, systemprompt, API:ts felmeddelanden (de kan citera indata),
  IP-adress, sessions- eller konversations-id. Det gäller även verktygsanrop (#22,
  #26): verktygets namn och utfall får loggas, inte argumenten om de innehåller
  användarens formulering. Loggraden byggs av en sluten lista fält, och varje
  sträng passerar PII-scrubbningen (`lib/pii.ts`) som ett andra skyddsnät — inte som
  skyddet. Ett undantag som tar sig ur handlern fångas i routen och loggas med
  klassnamn, så att Next inte skriver ut felmeddelandet. Loggarna lever så länge
  klustrets loggning sparar dem och kan bara läsas av ops.
- **Lagring:** inga samtal sparas serverside. Webbläsaren skickar hela historiken
  med varje anrop och servern glömmer den när svaret är klart; historiken ligger i
  `sessionStorage` (en flik, borta när fliken stängs). Retention hos oss är alltså
  noll, och "radera min historik" är att tömma den nyckeln (`lib/chat/history.ts`).
  Meddelandena skickas till Anthropic för att besvaras — det står i
  integritetspolicyn (`/<språk>/privacy`) och ska stå vid inmatningsfältet (#28).
- **Missbruksskydd i routen, i processens minne:** per session (en slumpad,
  HttpOnly sessionskaka, snäv gräns), per IP (generös, eftersom boenden och
  mobilnät delar adress) och per IP för anrop utan sessionskaka (ett skript, inte
  ett hushåll). Blockering är alltid en tillfällig `429` med `Retry-After`. Ett
  token-tak per konversation räknas på faktisk `usage`, inte på antal meddelanden.
  Med N repliker gäller gränserna per pod, alltså N gånger så generöst, och en
  omstart nollställer dem.
- **Statistik:** antal avböjda svar och antal meddelanden som rör ett akutämne,
  per dygn och kategori, i tabellen `ChatStat` i frontendens databas. Ingen text,
  inget språk, land, sessions-id eller finare tid än dygn — ett finkornigt "anonymt"
  tal kan peka ut en person i en liten språkgrupp.
- **Skäl:** För den här målgruppen är "vi har inget att lämna ut" ett starkare skydd
  än en retention-policy, och det är gratis att bygga. Fritext går inte att
  scrubba pålitligt (namn, orter och ärendedetaljer har inget format), så det enda
  säkra är att inte logga texten. Gränser i appen kräver ingen ny tjänst.
- **Bortvalt:** Spara samtal serverside med retention (en tabell med känslig
  fritext att skydda, radera och kunna lämna ut — och historik mellan enheter är
  inte värt det här). Logga scrubbad frågetext för felsökning (scrubbningen missar
  namn och adresser). Delat rate limit-tillstånd i Redis (ny tjänst, kräver
  godkännande som infrastrukturändring — ta upp det om replikerna blir många eller
  missbruk faktiskt syns). Rate limiting i Traefik (ingressen rörs inte från det här
  repot, och den kan inte skilja sessioner åt). Strikt per-IP-gräns (stänger ute ett
  helt boende). Kräva inloggning för chatten (en tröskel just för dem som är mest
  osäkra på om det är säkert att fråga).

### 21. Användningsstatistik: egna räknare per vecka, aldrig text, aldrig en identifierare

**Gäller** (#41, `frontend/src/lib/analytics.ts`, [Användningsstatistik och nollträffsrapport](ops/anvandningsstatistik.md))
*Numret kan behöva ändras: öppna PR:er kan ha 21–22.*

Bygger på beslut 20 (samma dataprinciper som chatten) och 19 (minimiantal per
uppdelning).

- **Vad:** fyra räknare i tabellen `UsageStat` i frontendens databas — guide
  öppnad, guidesteg visat (per steg, aldrig som en följd), sökning gjord, sökning
  utan träff — per ISO-vecka och språk. Guider och steg anges med `documentId` och
  stegets `key`. En nollträff räknas under ett livsområde, `uncategorized` eller
  `withheld`. **En räknare, aldrig en rad per händelse** — en tabell med en rad per
  sidvisning är ett spårningsdataset vad kolumnerna än heter.
- **Sökfrågan lagras aldrig.** Den läses i minnet på servern: först `lib/pii.ts`
  (finns ett personnummer, ärendenummer, telefonnummer eller en adress blir ämnet
  `withheld` och frågan kategoriseras inte alls), sedan läsarens valda
  livsområdesfilter, sedan ord som börjar som ett ord i ett livsområdes namn på
  det språket. Annars `uncategorized`.
- **Ingen identifierare:** ingen kaka, inget i `localStorage`, inget fingeravtryck.
  Insamlingsvägen (`/api/analytics`) anropar aldrig `auth()`, läser inga kakor
  (beacon skickas med `credentials: "omit"`), läser aldrig IP eller user agent —
  inte ens för rate limiting, som är en gemensam hink för hela processen. Ett test
  granskar route-filen efter just detta.
- **Do-Not-Track och Global Privacy Control respekteras** i webbläsaren och på
  servern; prefetch räknas inte.
- **Rapporten** visar bara celler med minst 10 och slår ihop resten, som beslut 19.
  Vecka räcker för innehållsprioritering och säger mycket mindre än timme eller dag.
- **Skäl:** Användarna är asylsökande. "Vi har inget att lämna ut" är ett starkare
  skydd än en retention-policy (beslut 20). Det mest värdefulla — vad som saknas —
  går att mäta som antal per ämne utan att spara orden.
- **Bortvalt:** Tredjepartsverktyg, även "integritetsvänliga" (Plausible, Matomo
  Cloud, Umami Cloud) — användarens besök lämnar huset. Egen Matomo/Umami-instans
  (ny tjänst, infrastrukturändring, och den samlar mer än vi behöver). Lagra
  nollträffsfrågan kort, PII-filtrerad (request-outlinens förslag): filtret missar
  namn och orter, så texten kan identifiera; issuen säger "aldrig som rå text".
  Skicka frågan till en modell för kategorisering (frågan lämnar huset). Hashad IP
  för unika besökare (en pseudonym som går att vända i en liten population).
  Dygnsupplösning som `ChatStat` (veckor räcker här, och en enskild guide på ett
  litet språk en enskild dag kan vara en person).
- **Inte gjort än:** chattämnen och chattens nollträffar ur MCP-verktygsanropen —
  chatten har inga verktyg i `main` ännu (#26), och #39 ska äga nollträffsmåttet
  för chatten. När det finns räknas det i samma tabell, inte i en andra.

### 22. Mätvärden: tokens i loggen, körningar i Strapi, larmen som egen ändring

**Gäller** (#39, [Mätvärden: var man tittar](ops/matvarden.md))
*Numret kan behöva ändras: 21 kan vara upptaget av en öppen PR.*

- **Skäl:** Allt mäts med det som redan finns — loggraderna och Strapi — så att
  ingen ny tjänst behövs. Alla loggrader använder samma fältnamn (`event`,
  `latencyMs`, `hits`, `locale`, `collector`, `country`), så att en fråga fungerar
  över chatten, MCP-tjänsten, sökningen och collectorn; MCP:s `durationMs` bytte
  därför namn till `latencyMs`. Chattens kostnad **lagras som tokens och räknas vid
  läsning**: priser ändras, och en logg i kronor går inte att räkna om. Hela
  prompten loggas som `promptTokens` (input + cache-läsning + cache-skrivning),
  eftersom `input_tokens` ensamt bara är den ocachade resten. Collectorns senaste
  körning per källa och land sparas i Strapi-typen `collector-run`: ett jobb som
  aldrig startar loggar ingenting, och klustret sparar bara de tre senaste
  misslyckade jobben, så frånvaro går bara att se i ett beständigt datum. Typen är
  maskintillstånd, inte innehåll — ingen lokalisering, ingen publicering, ingen
  sökindexering, och ingen roll får läsa den som standard.
- **Språk i loggen:** MCP:s `tool_call` och sajtens `search_call` loggar `locale`,
  men bara som ett av sajtens sju språk (allt annat blir `null`). Det är inte
  användarens formulering (beslut 20 gäller texten) och behövs för att se om
  nollträffar ökar i ett språk; en sammanslagen siffra döljer en
  översättningslucka. Chattens `chat_call` och `ChatStat` får fortfarande inget
  språk.
- **Bortvalt:** Logga kostnad i kronor (fel så fort priset ändras). Räkna
  chattstatistik per dygn i `ChatStat` (då ändras vad som sparas om läsarna och
  integritetstexten med det — loggarna räcker för kostnad). Ett
  Prometheus-endpoint på frontend eller Strapi (en ny publik adress; ett
  klusterinternt endpoint hör till larmändringen). Bygga larmen här: de kräver en
  mottagare i klustret (loggaggregering med regler, Alertmanager eller ett
  schemalagt jobb) och är en infrastrukturändring som ska godkännas för sig —
  förslag till trösklar står i [Mätvärden](ops/matvarden.md#larm-som-saknas).

### 23. Chatten är MCP-klient och kör verktygsloopen själv — och kunskapsbasen är valfri

**Gäller** (#26, `frontend/src/lib/chat/mcp.ts`, `knowledge.ts`, `handler.ts`)
*Numret kan behöva ändras om andra beslut läggs till först.*

- **Skäl:** Beslut 11 gäller: MCP-connectorn (`mcp_servers` + `mcp_toolset`, beta
  `mcp-client-2025-11-20`) öppnas från Anthropics infrastruktur och når inte
  `asylguiden-mcp` inne i klustret, och MCP-servern ska inte ha någon ingress (#24).
  `/api/chat` ansluter därför själv till `MCP_URL` med MCP:s TypeScript-SDK,
  deklarerar serverns verktyg som vanliga `tools` och kör loopen: `tool_use` → anropa
  verktyget → skicka tillbaka resultatet, högst `MAX_API_CALLS` anrop per svar, där
  det sista skickas med `tool_choice: none` så att kedjan slutar i ett svar och inte
  tystnar. `pause_turn` återupptas genom att assistentturen skickas tillbaka, utan
  påhittad användartur. Anthropic ser verktygsdefinitioner och -resultat, aldrig
  URL:en eller `MCP_TOKEN`. Verktygslistan hämtas en gång per process (förnyas var
  tionde minut), sorteras på namn och skickas byte-identisk, eftersom `tools`
  ligger först i den cachade prefixen. Tänkandet är fortsatt på och djupet styrs
  med `effort` (beslut 16) — avstängt tänkande kan göra verktygsanrop till text.
  **Valfritt:** utan både `MCP_URL` och `MCP_TOKEN` skickas inga verktyg och chatten
  beter sig som före #26, så koden kan driftsättas innan MCP-tjänsten (#24) finns.
  Är MCP konfigurerad men går inte att nå svarar routen `503` innan något
  API-anrop görs, och ett verktygsanrop som misslyckas går tillbaka till modellen
  som fel (systemprompten säger att den då ska säga att kunskapsbasen inte kan
  nås) — aldrig ett tyst svar ur träningsdata. Källkorten (`sources`-eventet) byggs
  bara ur verktygsresultatens officiella `provenance`, aldrig ur community-tips
  eller svarstexten. Loggning enligt beslut 20: per verktygsanrop namn, status,
  träffantal och latens, aldrig argumenten.
- **Bortvalt:** MCP-connectorn (når inte klustret, och skulle kräva en publik
  ingress för kunskapsbasen bakom enbart en token — och skicka token till
  Anthropic). SDK:ns tool runner (vi behöver styra strömmen, loggningen per anrop,
  källkorten och taket själva). Bygga verktygslistan per locale (nollar
  cacheträffen). Falla tillbaka till att svara utan verktyg när MCP inte nås
  (ett osynligt fel som ser ut som ett faktabaserat svar).

### 24. Publiceringar lägger jobb i en tabell i Strapis Postgres, via Document Service middleware

**Gäller** (#12, `backend/src/jobs/`, [Innehållsjobb](ops/innehallsjobb.md))
*Numret kan behöva ändras: 21 finns i `main`, öppna PR:er kan ha 22–23.*

- **Lager:** Document Service middleware på `publish`, `unpublish` och `delete` —
  plus `create`/`update` med `status: 'published'`, som i Strapi 5.36 publicerar
  internt utan att passera `publish`-middlewaren. Ett vanligt utkastsparande
  lägger ingenting i kön; det är verifierat mot en riktig databas.
- **Kö:** tabellen `content_jobs` i den befintliga Postgres, skapad av en migration
  i `backend/database/migrations/`. Unikt index på `(document_id, locale,
  job_type)` och upsert — databasen bär idempotensen, också vid samtidiga
  publiceringar. Raden skrivs efter commit och utan att redaktörens sparning
  väntar; ett fel loggas med id:n och sväljs.
- **Jobb:** `index` för varje publicerad locale, `translate` bara för `sv`
  (beslut 1), `deindex` vid avpublicering och radering. Den vanliga sökningen
  sköts fortfarande direkt av `search/sync.ts` (#78); kön är för det som kostar —
  översättning och embeddings.
- **Ingen konsument:** hur jobben körs är en infrastrukturfråga och väntar på eget
  godkännande. Tabellen har redan fälten en konsument behöver (`claimed_at`/`claimed_by`,
  `attempts`, `last_error`, `run_after`, `source_hash`), så den ska inte behöva
  migreras om.
- **Bortvalt:** `lifecycles.ts` per typ (Query Engine-händelser per rad: ett
  utkastsparande är också `afterUpdate`, en publicering är en radering plus en
  skapning — kön hade fyllts av utkast); en intern content type (driftdata i
  redaktörernas adminmeny); läs-först-skriv-sen (racar vid samtidiga
  publiceringar); en kötjänst (ny infrastruktur); `translate` för varje locale
  (N × M översättningar, och maskinöversättningar som beställer nya
  översättningar av sig själva); jobb för community-tips (användartext till en
  översättningsmodell är ett eget integritetsbeslut).

### 25. Översättningsstatus är per språk, utanför provenance

**Gäller** (#16, fälten `machineTranslated`/`humanReviewed` på `guide`, `concept`,
`authority` och `article`; [Granska översättningar](content/granska-oversattning.md))
*Numret kan behöva ändras om en annan öppen PR också lägger till beslut 25.*

- **Skäl:** Om en språkversion är maskinöversatt, och om någon som kan språket har
  läst den, är olika för varje språk. Två lokaliserade booleska fält på
  innehållstypen bär det. Sajten visar notisen "Maskinöversatt, inte granskad"
  när `machineTranslated` är sant och `humanReviewed` inte är det. Fälten fungerar
  redan för maskinöversättningar som klistras in för hand, och översättningsworkern
  (#15) får ett färdigt kontrakt ([Innehållsjobb](ops/innehallsjobb.md)): den skriver
  `machineTranslated: true, humanReviewed: false`, aldrig `humanReviewed: true`.
- **Bortvalt:** Fälten i `shared.provenance` — komponenten är `localized: false` på
  alla fyra typerna, och Strapi kan inte lokalisera enskilda fält i en icke-lokaliserad
  komponent; en granskning av engelskan hade markerat somaliskan. `verificationStatus:
  machine-draft` — samma skäl, statusen delas av alla språk. Lokalisera hela
  `provenance` — källa och `lastVerifiedAt` gäller sakinnehållet och ska vara
  gemensamma.

### 26. Källbevakningen: tillstånd i Strapi-typer, collectorn hämtar, Strapi flaggar

**Gäller**, utom schemaläggningen i produktion (#17, `collector/src/freshness/`,
`backend/src/review/`, [Verifiera innehåll](content/verifiera.md#granskningslistan))
*Numret kan behöva ändras om en öppen PR också lagt till beslut 26.*

- **Lagring:** två interna Strapi-typer, `source-check` (en rad per källadress, med
  normaliserad text före och efter senaste ändring) och `review-item`
  (granskningslistan), enligt mönstret från `collector-run` (#39): inte lokaliserade,
  inte publicerade, inte i sökindexet, ingen publik roll. Beslut 24 valde bort en
  intern content type för jobbkön; här är det tvärtom rätt, eftersom collectorn bara
  pratar med Strapi över REST och inte kan skriva en egen tabell, och eftersom
  redaktörerna ska *se* listan och diffen i admin.
- **Arbetsdelning:** collectorn hämtar (den enda hämtvägen: robots.txt med
  jokertecken, `Crawl-delay`, identifierbar user-agent) och jämför; Strapi avgör vad
  det betyder och flyttar `verified` → `needs-review` via samma funktion som
  läsarnas signal (#37, `review/flag.ts`). Strapi tar bara emot resultat för adresser
  som innehållet faktiskt hänvisar till.
- **Fem skäl i listan**, inte en flagga: `source-changed`, `source-unreachable`,
  `stale`, `never-verified` och (reserverat) `machine-draft`. En otillgänglig källa
  hålls isär från en ändrad, och flaggas först andra körningen i rad. "Aldrig
  granskad" hålls isär från "inaktuell", annars fylls listan av allt nytt innehåll.
- **Jämförelsegrunden flyttas bara vid en ändring** över tröskeln, så små ändringar
  inte kan smyga förbi en natt i taget.
- **Trösklar per typ** i miljövariabler med kod-default (guide 90, myndighet 90,
  begrepp 365, artikel 0 = av). Bara guidernas 90 dagar är beslutade; resten är
  platshållare tills ett produktbeslut finns.
- **Sortering:** på flaggans ålder, äldst först. #17 ville sortera på hur mycket
  innehållet används; den datan finns inte per post, och en ärlig proxy är bättre än
  en påhittad relevans.
- **Schemaläggning i produktion väntar** på godkännande: det är en rad i
  `chart/values.yaml` (`collector.schedules.freshness`), alltså infrastruktur. Jobbet
  är registrerat (`--once --collector=freshness`) och schemalagt dagligen i
  `docker-compose`-läget.
- **Bortvalt:** en tabell via migration (collectorn når inte databasen); att köra
  bevakningen inuti Strapi (en andra hämtväg mot myndigheterna); att hasha
  statistik-API:er (ändras varje körning — konstant falsklarm); att jobbet skriver i
  ett eget statusfält i stället för `verificationStatus` (läsaren och chatten ser
  redan `needs-review`, och listan sparar vad som utlöste flaggan, så redaktörens
  beslut försvinner inte spårlöst).

### 27. Guideutkast ur myndighetssidor: bara mallstyrd extraktion, bara Migrationsverket

**Gäller**, utom schemaläggningen i produktion (#14,
`collector/src/collectors/migrationsverket-guides/`, `collector/src/strapi/guides.ts`,
[Skapa en guide](content/skapa-guide.md#guideutkast-från-collectorn-machine-draft))
*Numret kan behöva ändras om en öppen PR också lagt till beslut 27.*

- **Extraktion bara där sidmallen bär strukturen.** Migrationsverkets Sitevision-mall
  har fliken *Så går det till* som `div[role=tabpanel]#sa-gar-det-till` i den
  statiska HTML:en, och där är varje `h2` ett processteg i ordning. Det är den enda
  struktur som läses. Dokumentkrav bara när ett stycke med "ta med/bifoga/lämna in"
  följs direkt av en lista. Ett felaktigt steg ser lika komplett ut som ett rätt, så
  hellre för lite än fel: under två steg, över femton, eller ett steg utan text är ett
  fel, aldrig en tom eller gissad guide.
- **Bara Migrationsverket.** Förstudien (2026-12-08, 2–3 sidor per myndighet)
  hittade ingen maskinläsbar stegstruktur hos Skatteverket (rubrikerna är
  situationer och villkor, inte steg), Försäkringskassan (mest dragspel med
  ersättningstyper) eller Arbetsförmedlingen (en `h2`-följd som ibland är steg och
  ibland teman, utan något i markupen som skiljer dem åt). Att ta med dem kräver ett
  eget beslut.
- **Alltid utkast, alltid `machine-draft`**, och en guide som en redaktör har tagit
  över (annan status, eller en publicerad version) skrivs aldrig över. Nyckeln är
  `provenance.sourceUrl`.
- **`machineTranslated` lämnas `false`.** Utkasten är utvunna ur den svenska
  källan, inte översatta; flaggan från beslut 25 gäller översättning.
- **En hämtväg** (`collector/src/utils/fetch-page.ts`), delad med källbevakningen
  (beslut 26).
- **Öppet:** schemaläggning i produktion (en rad i `chart/values.yaml`, alltså
  infrastruktur), collector-tokenens rättigheter på `guide`/`authority`/`category`,
  vem som granskar utkasten, och etiketten för `machine-draft` — "Maskinöversatt,
  inte granskad" stämmer inte för utvunnen text. Den syns bara om någon publicerar
  utan att byta status.
- **Bortvalt:** att skicka sidtexten till en LLM för extraktion (nytt externt API,
  kräver eget beslut; och en LLM gissar fram struktur där mallen inte har någon);
  fliken *Ansök* (blandar krav, avgifter och steg); att hämta fliksidorna
  `…/flikar/*.html` direkt (förbjudna i `robots.txt`); att låta collectorn skapa
  `review-item`-rader med skälet `machine-draft` (kräver en ny route och nya
  token-rättigheter — utkasten syns redan som `never-verified`).

### 28. Översättningsworkern: CronJob, Message Batches och bara utkast

**Byggt, avstängt** (#15, `translator/`, `chart/templates/translator-cronjob.yaml`,
[Översättningsworkern](ops/oversattning.md)). `translator.enabled: false` — inget
renderas förrän ops slår på den.


- **Form:** en egen workspace och en CronJob (var 15:e minut) som går en runda och
  avslutas: hämta klara batchar, skriv tillbaka, skicka en ny. En batch tar minuter
  till 24 timmar, så en Deployment hade mest stått och väntat. Läget mellan
  körningarna ligger i kön: `claimed_by = translator:batch:<id>` (beslut 24 lade
  redan kolumnerna). Ingen Service, ingen Ingress, inga nya hostnamn.
- **Kön enligt kontraktet** i [Innehållsjobb](ops/innehallsjobb.md): atomärt
  `FOR UPDATE SKIP LOCKED`, avslut villkorat på `claimed_by`, `status` och
  `requested_at`, backoff och `failed` efter ett fast antal försök, `source_hash`
  för att hoppa över oförändrade ompubliceringar. Publiceras dokumentet igen
  medan batchen pågår kastas det gamla svaret. Workern läser kön direkt i Postgres
  (backendens databasanvändare, bara `content_jobs`) och innehållet över Strapis
  REST-API med en egen token.
- **Modellen ser aldrig blockträdet.** Varje rubrik, stycke och listpunkt blir en
  *enhet* vars delar är textnoderna i ordning (också länktexten); modellen
  översätter delarna tillsammans och lämnar lika många tillbaka, och trädet byggs
  om från källan. Struktur, märkning och länkadresser kan inte ändras; ett svar
  med fel antal delar avvisas per dokument. Kod och bilder skickas inte.
- **Modell och kostnad:** `claude-sonnet-5-5` (miljövariabel), `effort: low`,
  tänkandet inte avstängt (samma skäl som beslut 16). Message Batches API (halva
  priset), strukturerad output, systemprompten med termlistan cachad med 1 h TTL.
  Termlistan är myndigheternas namn och begreppens termer ur Strapi plus en fast
  bas, sorterad på kodpunkt så att prompten är byte-identisk.
- **Avböjt är ett utfall, inte ett fel:** `stop_reason` läses före innehållet;
  `refusal` gör jobbet `failed` med kategorin, utan omförsök — `fallbacks` går
  inte att använda i en batch, och samma text ger samma svar.
- **Bara utkast, aldrig över en människa:** språkversionen skrivs som utkast med
  `machineTranslated: true, humanReviewed: false` och publiceras aldrig. *Rättat i
  beslut 30: utkastet kräver `status=draft` på skrivningen — utan den publicerar
  REST-API:t.* En
  version med `humanReviewed` ikryssat, eller som finns utan `machineTranslated`
  (handskriven), skrivs inte över — inte heller när svenskan ändras. Det är
  stramare än [Innehållsjobb](ops/innehallsjobb.md) regel 6 och den tidigare
  planen i [Granska översättningar](content/granska-oversattning.md), som lät
  workern skriva över och kryssa ur `humanReviewed`; ägaren valde att en
  granskning aldrig ska kunna försvinna i en automatisk körning. Följden är att en
  granskad översättning kan bli inaktuell när svenskan rättas — det fångas av
  rättningsrutinen, som redan kräver att varje språkversion gås igenom.
- **Engelska först, övriga språk bakom en inställning:** `TRANSLATOR_TARGET_LOCALES`
  (standard `en`). Fler språk är samma jobb med en request till per dokument och
  språk, alltid från svenskan (beslut 1).
- **Kvar att besluta:** `guide.steps` är en icke-lokaliserad komponent, så stegen
  — guidens huvudinnehåll — delas av alla språk och kan inte översättas utan en
  schemaändring. Relationer (land, kategori) sätts inte på en ny språkversion.
  *Löst i beslut 29 (stegen per språk) och 30 (workern översätter stegen och sätter
  relationerna).*
- **Bortvalt:** en Deployment som pollar (tomgång i timmar); synkrona anrop (dubbla
  priset, och översättning är inte bråttom); att skicka hela blockträdet genom ett
  JSON-schema (stort schema, modellen återger noder den inte ska röra); att
  översätta varje textnod för sig (meningar som delas av fetstil eller en länk
  blir obegripliga); att lagra batchläget i en egen tabell eller på disk (kön har
  redan kolumnerna); `envFrom` på `asylguiden-secret` (den bär `MEILI_MASTER_KEY`
  och frontendens token); att publicera automatiskt.

### 29. Guidens steg är per språk

**Gäller** (`guide.steps` med `localized: true`,
`backend/database/migrations/2026.12.14T00.00.00.unshare-guide-steps.js`,
[Skapa en guide](content/skapa-guide.md#stegen-i-andra-språk),
[Innehållsjobb](ops/innehallsjobb.md#kontrakt-för-den-som-bygger-konsumenten))

- **Skäl:** Med stegen gemensamma för alla språk gick det inte att översätta just den
  text läsaren följer: en arabisk guide hade arabisk titel och svenska steg, och en
  ändring av ett steg på ett språk skrev över stegen på alla andra. Översättningsworkern
  (#15) kunde bara översätta titel, sammanfattning och tid.
- **Strukturen följer svenskan.** Varje språkversion har egna steg men samma *key*,
  ordning, *authority*, *prerequisiteSteps* och *actionUrl* som den svenska. Stegprogress
  (beslut 15), erfarenhetsrapporter (beslut 19), tips och sökdokumentens id hänger på
  stegets key, inte på språket, så de räknas lika på alla språk. Översättningsworkern
  bygger målspråkets steg från den svenska strukturen och översätter bara texten.
- **En språkversion utan egna steg** visar de svenska stegen (sajten märker dem med
  `lang="sv"`, MCP-servern svarar med `stepsLocale: "sv"`), i stället för en guide utan
  väg. Sökindexet faller inte tillbaka: en träff ska vara på det språk den filtreras på.
  Ett steg vars key bara finns på ett språk räknas bara där.
- **Befintliga steg flyttas inte.** Kontrollerat mot Postgres 16 med den byggda Strapi
  och seedade guider på sv och en: medan fältet var gemensamt skrev Strapi redan en egen
  kopia av stegen för varje språks utkast och publicerade rad, och efter bytet behåller
  varje rad sin kopia. Varje språk behåller alltså de steg det visade — för alla utom
  svenskan en kopia av de svenska — och en ändring på svenska når inte längre de andra.
- **Migrationen är ett skydd för ett läge som inte ska finnas:** en stegrad som två
  guiderader pekar på (import, handredigerad databas). Strapi tar bort en rads gamla
  komponenter när den sparas, så en sparning på svenska hade raderat stegen för engelskan
  — och efter bytet kopierar inget tillbaka dem (också det kontrollerat). Migrationen ger
  varje sådan extra länk en egen kopia av steget, med myndighetslänk och dokument.
  Idempotent, en transaktion, loggar bara antal, kastar aldrig. Den beror inte på seedad
  data (beslut 7). Kontroll för hand, ska ge noll rader:
  `SELECT cmp_id FROM guides_cmps WHERE component_type = 'guide.step' GROUP BY cmp_id HAVING count(*) > 1;`
- **Bortvalt:** Lokalisera bara text-fälten inne i steget — Strapi kan inte lokalisera
  fält i en icke-lokaliserad komponent (samma skäl som i beslut 25). Ett eget
  översättningsfält per steg (t.ex. JSON med text per språk) — dubblerar i18n, syns inte i
  adminpanelens språkväljare och skulle läsas av varje konsument för sig. Att låta
  översättningar ha egna keys — då tappar läsaren sina avbockade steg när hen byter språk.

### 30. Översättningsworkern: stegen, relationerna och de delade fälten på en ny språkversion

**Gäller** (#15, `translator/src/content.ts`, `translator/src/strapi.ts`,
[Översättningsworkern](ops/oversattning.md#relationer-och-delade-fält))

- **Stegen byggs om från svenskan vid varje översättning** (kontraktet i
  [Innehållsjobb](ops/innehallsjobb.md) punkt 7): samma antal, ordning, `key`,
  `prerequisiteSteps`, `actionUrl` och dokumentlista. Modellen får bara texten — stegets
  `title`, `description`, `warningNote`, `estimatedTime`, `cost` och dokumentens
  `label`, `description`, `whereToGetIt` — som enheter i samma blockhantering som
  resten (länkadresser, kod och bilder skickas inte).
- **Relationer kopieras från svenskan till målspråkets version av samma dokument**
  (`connect` med `documentId` + `locale`). Strapi 5 behandlar varje relation som
  lokaliserad oavsett schemats `localized: false`, så en ny språkversion börjar utan.
  Gäller land, kategori, taggar, förkunskapsguider, relaterade begrepp och artiklar, och
  stegets myndighet. Finns det relaterade dokumentet inte på målspråket utelämnas länken
  och loggas (`relation_omitted`, bara id:n).
- **Bara där målspråket saknar relationen.** En ny språkversion får alla; en befintlig
  maskinöversättning får bara de som är tomma (t.ex. en kategori som fått en engelsk
  version sedan sist). En relation som redaktören satt eller ändrat på målspråket rörs
  inte, och en ändrad relation på svenska följer inte med automatiskt. Stegets myndighet
  sätts alltid, eftersom stegen byggs om.
- **Utkast på riktigt: `status=draft` på varje skrivning.** Kontrollerat mot den byggda
  Strapi 5.36: REST-API:ts `PUT` utan `status` betyder `published` (core-api
  `getFetchParams`) och publicerar språkversionen direkt efter skrivningen. Det
  kontrakt beslut 28 bygger på ("ingen `status`-parameter, alltså utkast") stämde inte;
  det märktes inte förut eftersom publiceringens validering stoppade varje ny
  språkversion (obligatorisk `provenance`).
- **En ny språkversion får svenska utkastets delade fält.** Icke-lokaliserade fält
  (`provenance`; för myndigheter även kontaktuppgifter och `offices`; för artiklar bild,
  `seo` m.m.) är gemensamma: Strapi kopierar den nya språkversionens värden till alla
  andra språks utkast, och fyller själv bara vanliga kolumner. Ett utkast utan
  `provenance` raderade därför `provenance` på det svenska utkastet (kontrollerat).
  Workern skickar de delade fälten, bara när språket skapas, med värdena från det
  svenska **utkastet**, så att synkningen skriver samma värden tillbaka och en
  opublicerad ändring på svenska inte backas. Vid uppdatering av en befintlig
  språkversion skickas de inte, och då synkar Strapi inget.
- **Pekar svenskans `provenance.sourceAuthority` på en myndighet utan version på
  målspråket skapas språket inte än** (`locale_waiting`, omförsök med
  `shared_link_missing`, till slut `failed`). Länken kan inte sättas, och utan den hade
  synkningen tömt den på det svenska utkastet. Myndigheten behöver en version på
  målspråket först — workern översätter myndigheter med text i `whatTheyDo`, andra får en
  redaktör skapa.
- **Bortvalt:** Kopiera relationerna vid varje översättning (skriver över en redaktörs
  val); kopiera de delade fälten från den publicerade svenska versionen (backar
  opublicerade ändringar på svenskans utkast); skapa språket utan
  `provenance.sourceAuthority` (tömmer länken på svenska); länka till den svenska
  myndigheten från målspråket (Strapi avvisar en relation till fel språk); hoppa över
  relationer helt och låta redaktören sätta dem (det var läget: varje ny språkversion
  behövde land, kategori och taggar för hand innan publicering).

### 31. Offline: egen service worker, allowlist över sparbara sidor

**Gäller** (#113, `frontend/public/sw.js`,
[Tillgänglighet och låg bandbredd](accessibility-performance.md#offline-reading-113))

- **En handskriven service worker, inget bibliotek.** Hela policyn — vad som sparas,
  vad som aldrig sparas — ryms i en fil som går att granska rad för rad. Det väger
  tyngre här än färdiga strategier: felet vi inte får göra är att spara något
  personligt.
- **Bara sidor på en allowlist sparas** (guider, begrepp, artiklar, kategorier, FAQ,
  ett lands startsida, integritetssidan), och bara utan query string. Allt under
  `/api/`, konto-, chatt- och söksidor, RSC-anrop och allt som inte är GET går förbi
  workern. `Cache-Control` används inte som signal: Next.js skickar
  `private, no-store` för varje serverrenderad sida, även för guider som är lika för
  alla. Att sidorna på listan inte läser cookies eller session på servern vaktas av
  `src/lib/offline-cache.test.ts`.
- **Sparade sidor och hashade filer överlever en deploy.** Bara föregående bygges
  offlinesidor rensas. Planen sa "versionerade cacher rensas vid deploy". Vi
  deployar flera gånger i veckan, så det hade tömt läsarens sparade guider varje
  gång. `SCHEMA` i `sw.js` höjs när allt ska rensas.
- **"Mina vägar" görs inte tillgänglig offline.** Den ligger på servern (#33), inte
  lokalt som planen antog, och den är personlig.
- **Bortvalt:** next-pwa. Det är ounderhållet och kräver webpack, och vi bygger med
  Turbopack. Serwist är efterföljaren, men den kopplas in i bygget och behöver
  egen konfiguration för Turbopack. Den lägger till beroenden för något som är
  ~350 rader, och dess färdiga strategier cachar bredare än vi vill. Vi valde
  också bort att lita på `Cache-Control` (se ovan), att förhandsladda alla sju
  språks offlinesidor (sju sidor för en läsare som använder ett språk) och att
  rensa allt vid varje deploy (se ovan).
