# Verifiera innehåll

> Senast kontrollerad mot koden: 2026-12-08 (#38, #37, #16, #17, #14)

Att verifiera är en **redaktionell metod, inte en knapp**. Du jämför det vi skriver
med vad källan säger i dag, och intygar med ditt namn och ett datum att de stämmer
överens. Gäller guider, myndigheter, begrepp och artiklar — allt som har ett
*provenance*-avsnitt.

## Vad fälten betyder

Varje sådan post har ett **provenance**-avsnitt:

| Fält | Betydelse |
|---|---|
| **verificationStatus** | Hur mycket läsaren kan lita på texten. Se tabellen nedan. |
| **lastVerifiedAt** | **När en människa senast kontrollerade texten mot källan.** |
| **verifiedBy** | Vem som gjorde det |
| **sourceAuthority** / **sourceUrl** | Vilken myndighet och vilken sida källan är |
| **legalDisclaimer** | Frivillig ansvarsfriskrivning, per språk |

`lastVerifiedAt` betyder **mänsklig kontroll och ingenting annat**. Ingen automatisk
process — collectorn, en framtida översättning, ett skript — får någonsin skriva i
det fältet. Hela systemet för att upptäcka inaktuellt innehåll bygger på att datumet
betyder *"en människa tittade då"*. Sätts det av en maskin går det inte längre att
skilja kontrollerat innehåll från innehåll som bara rörts nyligen.

Status och vad läsaren ser på sidan:

| verificationStatus | Etikett på sajten | När den används |
|---|---|---|
| `verified` | Kontrollerad mot källan | En människa har kontrollerat texten mot källan |
| `needs-review` | Behöver kontrolleras | Standard för allt nytt. Även när något kan ha blivit inaktuellt |
| `community` | Andra i samma situation berättar | Tips från användare, inte från en myndighet (#35) |
| `machine-draft` | Maskinellt sammanställd från myndighetens sida, inte granskad (Maskinöversatt, inte granskad när språkversionen har `machineTranslated`) | Guideutkast som collectorn har läst ut ur en myndighetssida (#14, se [Skapa en guide](skapa-guide.md#guideutkast-från-collectorn-machine-draft)). Ska aldrig publiceras med den statusen. Används inte för översättningar: att en språkversion är maskinöversatt bärs per språk av fälten `machineTranslated`/`humanReviewed` (#16, se [Granska översättningar](granska-oversattning.md)) — samma etikett visas då som notis |

Etiketten ser likadan ut överallt — guide-, begrepps- och artikelsidor, sökresultat och tips
(`TrustBadge`, #38): ikon, färg, kantlinje och text, aldrig bara färg. Under
etiketten förklaras vad statusen betyder, på läsarens språk.

Datumet visas bredvid etiketten. Saknas det står det **"Inte kontrollerad"** — ett
tomt datum får aldrig se ut som ett kontrollerat. Står det `verified` men datumet
saknas visas posten som **"Behöver kontrolleras"**: en grön stämpel utan datum är
värre än ingen stämpel.

## Statusen gäller alla språk samtidigt

`provenance` delas av **alla språkversioner** av en post. Sätter du `verified` på
den svenska guiden visas "Kontrollerad mot källan" även på den arabiska och den engelska.

Sätt därför bara `verified` när **varje publicerad språkversion** säger samma sak
som källan — eller avpublicera språkversioner du inte kunnat kontrollera. Om
en språkversion är maskinöversatt och om den är granskad markeras per språk med
`machineTranslated`/`humanReviewed` (se [Granska översättningar](granska-oversattning.md)).

## Vad du faktiskt kontrollerar

Öppna källan (`sourceUrl`) och posten bredvid varandra. Gå igenom:

1. **Källan finns och är rätt sida.** Myndigheter byter adresser. En länk som leder
   till en startsida eller en 404 räknas inte — hitta den nya sidan och uppdatera
   `sourceUrl`.
2. **Ordningen.** Gör man stegen i den ordning guiden säger? Stämmer
   *prerequisiteSteps*?
3. **Krav och dokument.** Varje *requiredDocuments*-rad — krävs den fortfarande?
   Har något tillkommit?
4. **Tider och kostnader.** Jämför *estimatedTime*, *estimatedTotalTime* och *cost*
   med vad myndigheten anger i dag. Handläggningstider ändras oftare än något annat.
5. **Varje varning** (*warningNote*). Står myndigheten fortfarande bakom den?
6. **Kontaktuppgifter** på myndigheten: telefonnummer, adresser, öppettider, tolk.
   Hämtade från myndighetens egen sida — aldrig från en sökmotor eller ett
   kataloguppslag.
7. **Länkar** (*actionUrl*): leder de till rätt e-tjänst eller bokningssida?
8. **Varje publicerad språkversion** (se varningen ovan).

## När allt stämmer

1. Sätt **verificationStatus** till `verified`.
2. Sätt **lastVerifiedAt** till dagens datum.
3. Skriv ditt namn i **verifiedBy**.
4. Spara och publicera.

**Hittar du ett fel** — gör inte bara om fältet. Följ [Rätta fel information](korrigering.md),
som också tar hand om språkversionerna.

**Kan du inte avgöra** — lämna `needs-review` och skriv vad du var osäker på till
den som ansvarar för innehållet. Ett ärligt `needs-review` är bättre än ett
gissat `verified`.

## Hur ofta

**Gå igenom processguider minst en gång per kvartal** (90 dagar), och oftare inom
områden där regler är under förändring. Bevakningen nedan påminner dig, men den
ersätter inte genomgången: den ser bara det som står på källsidan.

## Granskningslistan

Admin → Content Manager → **Review item** är listan över allt som behöver en
människas blick (#17). Den äldsta flaggan står först — det finns ingen statistik över
hur mycket varje sida används, så listan sorteras på hur länge flaggan stått i
stället för på en påhittad viktighetsordning.

Varje rad har ett skäl (`reason`). De är olika arbetsuppgifter:

| `reason` | Betyder | Vad du gör |
|---|---|---|
| `never-verified` | Ingen människa har någonsin kontrollerat posten (`lastVerifiedAt` saknas) | En första verifiering enligt metoden ovan |
| `stale` | Kontrollerad, men för länge sedan. `detail` visar hur många dagar och tröskeln | Kontrollera mot källan igen och sätt nytt datum |
| `source-changed` | Källsidan har ändrats sedan förra kontrollen | Öppna **Source check** för adressen: `previousText` och `text` visar texten före och efter. Avgör om ändringen påverkar posten |
| `source-unreachable` | Källsidan gick inte att hämta två gånger i rad (`detail` har HTTP-status) | Hitta den nya sidan, uppdatera `sourceUrl` — en 404 hos en myndighet är ofta det viktigaste tecknet på att något ändrats |
| `machine-draft` | Reserverad. Collectorns guideutkast (#14) skapar inga sådana rader än — de syns som `never-verified` | — |

**`never-verified` är inte `stale`.** Nytt innehåll står som `needs-review` från
början, så utan den skillnaden skulle listan bara säga "allt behöver granskas".
`never-verified` betyder att jobbet aldrig har gjorts; `stale` att det gjorts men
behöver göras om.

`source-changed`, `source-unreachable` och `stale` flyttar en `verified` post till
`needs-review` — det är den enda statusändring en automatisk process får göra.
`lastVerifiedAt` och `verifiedBy` rörs aldrig.

**När du är klar:** verifiera posten som vanligt (status, datum, namn) och sätt
`resolvedAt` på raden. `stale` och `never-verified` stängs av sig själva nästa
körning när `lastVerifiedAt` är satt och färskt. Kommer villkoret tillbaka — sidan
ändras igen, datumet blir för gammalt — öppnas raden igen med ett nytt `flaggedAt`.

Trösklarna för `stale` är, i dagar: guider 90, myndigheter 90, begrepp 365;
artiklar ingår inte. Bara guidernas värde är beslutat — de andra är platshållare
tills ett produktbeslut finns. De ändras med miljövariablerna
`FRESHNESS_MAX_AGE_DAYS_GUIDE`, `…_AUTHORITY`, `…_CONCEPT` och `…_ARTICLE`
(0 = typen kontrolleras inte).

Jobbet som fyller listan är byggt men **inte schemalagt i produktion än**
([När en collector fallerar](../ops/collector-fel.md#bevakning-av-källsidor-17)).
Tills det är det kan listan vara tom eller gammal — gå då på kvartalsregeln ovan.

**Läsarnas signal (#37).** Inloggade som gjort ett steg kan svara på om guiden
stämde. När minst fem av dem, sedan månaden efter senaste verifieringen, svarat
*nej* på samma steg flyttas en `verified` guide till `needs-review`. Varför står i
guidens fält **User report signals**: per steg hur många som svarat *nej* av hur
många. Det är en uppmaning att kontrollera steget mot källan, inte ett bevis för
att det är fel — läsare kan ha missförstått, eller ha haft ett ovanligt ärende.
Stämmer guiden: sätt `verified` och `lastVerifiedAt` som vanligt. Rapporter från
samma månad som din verifiering räknas inte igen.
