# Skapa en guide

> Senast kontrollerad mot koden: 2026-12-15 (#42, #14, #114)

En **guide** beskriver en väg genom en process: gå hit först, ta med det här, gå
sedan dit. Den visas som en karta med numrerade steg. Allt görs i Strapis
administrationsgränssnitt (adminpanelen) — du behöver inte röra någon kod.

## Innan du börjar

- **Ha källan öppen.** Varje uppgift i guiden ska gå att visa på myndighetens egen
  sida. Kan du inte hitta den där, skriv den inte.
- **Skriv på svenska först.** Svenska är källspråket; de andra språkversionerna
  utgår från den svenska texten (se [Granska översättningar](granska-oversattning.md)).
- **Kolla att myndigheterna finns.** Steg kopplas till en *myndighet*
  (innehållstypen Authority). Sex vanliga svenska myndigheter finns förberedda
  som utkast — utan telefonnummer, med flit. Saknas en, skapa den först och
  fyll i kontaktuppgifter bara från myndighetens egen webbplats.
- **Kontor syns för läsarna** (#114). Myndighetens *offices* (adress, stad,
  öppettider) listas på kontorssidan `/sv/se/offices`, som går att filtrera på stad
  och myndighet, och varje steg med en myndighet som har kontor länkar dit. Fyll i
  **address** och **city**: utan dem visas ingen vägbeskrivning. Länken byggs bara
  av adressen — ingen karta bäddas in.

## Steg för steg i adminpanelen

1. Gå till **Content Manager → Guide → Create new entry**. Kontrollera att
   språkväljaren uppe till höger står på **Svenska (sv)**.
2. Fyll i guidens fält:

| Fält | Vad du skriver | Krav |
|---|---|---|
| **title** | Det läsaren vill få gjort, i klartext: "Skaffa personnummer" | Obligatoriskt |
| **slug** | Fylls i automatiskt från titeln. Blir en del av adressen: `/sv/se/guides/skaffa-personnummer` | Obligatoriskt. **Ändra inte efter publicering** — gamla länkar slutar fungera |
| **summary** | En eller två meningar om vad guiden hjälper till med. Visas i sökresultat | Obligatoriskt |
| **country** | Landet guiden gäller | Obligatoriskt |
| **category** | Det livsområde guiden hör till (Boende, Arbete och inkomst, …) | Rekommenderat — styr navigering och sökfilter |
| **estimatedTotalTime** | Total tid, som ett spann: "4–12 veckor" | Frivilligt |
| **prerequisites** | Andra guider som måste vara klara innan den här kan börja | Frivilligt |
| **steps** | Stegen — se nedan | |
| **provenance** | Varifrån informationen kommer — se nedan | Obligatoriskt |

3. Lägg till stegen (**steps → Add an entry**) i den ordning läsaren ska göra dem.
   **Ordningen i listan är ordningen på sajten** — det finns inget nummerfält.
4. Fyll i **provenance**: välj källmyndighet (*sourceAuthority*), klistra in
   länken till sidan du hämtat uppgifterna från (*sourceUrl*). Låt
   *verificationStatus* stå kvar på **needs-review** tills guiden är verifierad
   (se [Verifiera innehåll](verifiera.md)).
5. **Save** sparar ett utkast. Utkast syns inte på sajten och inte i sökningen.
6. Låt någon annan läsa guiden mot källan. Först därefter: **Publish**.

## Hur ett bra steg ser ut

Ett steg är **en sak läsaren gör**, hos **en** myndighet. Är det två besök, är det två steg.

| Fält | Vad du skriver |
|---|---|
| **key** | Ett kort, fast id för steget, med små bokstäver och bindestreck: `boka-besok`. Läsaren ser det aldrig, men andra steg pekar på det. **Ändra det inte i efterhand**, och använd **samma key i alla språkversioner** (se nedan). |
| **title** | Börja med ett verb: "Boka och gå på besök hos Skatteverket" |
| **description** | Vad läsaren ska göra och vad som händer sedan. Korta meningar. |
| **authority** | Myndigheten steget görs hos |
| **requiredDocuments** | Varje dokument som ska tas med: *label* (vad), *description* (vid behov), *whereToGetIt* (var man får tag i det) |
| **prerequisiteSteps** | Vilka steg som måste vara klara först, som en lista med deras *key*: `["samla-dokument"]` |
| **estimatedTime** | Ett spann, inte ett exakt tal: "2–4 veckor" |
| **cost** | "Gratis" eller beloppet, så som myndigheten anger det |
| **actionUrl** | Direktlänk till där läsaren gör saken (bokning, e-tjänst) |
| **warningNote** | Se nästa avsnitt |

**Skriv ett spann, inte ett löfte.** "2–8 veckor" är sant oftare än "6 veckor", och
den som väntat sju veckor ska inte tro att något har gått fel.

**Skriv inte om myndighetens regler med egna ord när de är juridiska.** Läsaren
måste kunna jämföra med myndighetens formulering. Förklara gärna *vad* det betyder
i praktiken — men lämna själva kravet nära originalet.

## `warningNote` — "gör inte X innan Y"

Varningen är det fält där ett fel kostar mest. Den visas framträdande i steget,
med en varningsikon, och läsare som skummar läser den även när de hoppar över
resten.

**Använd den för** sådant som kan kosta läsaren en rättighet, en tidsfrist eller
pengar om det görs i fel ordning: "Lämna inte in X innan du fått Y — då måste du
börja om." "Svara inom tre veckor, annars avskrivs ärendet."

**Använd den inte för** allmänna tips eller "bra att veta". En guide där varje steg
varnar läses som en där inget gör det. Är du osäker, låt bli.

**Samma källkrav som telefonnummer och adresser.** En varning måste gå att visa på
myndighetens sida, precis som en kontaktuppgift. En varning ingen myndighet står
bakom kan få läsaren att avstå från något de har rätt till. Kan du inte belägga
den, skriv i stället en uppmaning att kontrollera: *"Kraven ändras ibland.
Kontrollera alltid aktuell information hos Skatteverket innan du bokar besök."*

## Efter publicering

- Guiden syns på `/<språk>/<land>/guides/<slug>` inom någon minut (sajten
  hämtar om innehåll ungefär en gång per minut) och blir sökbar direkt.
- Det finns i dag **ingen listsida över alla guider** — läsare hittar dem via
  sökningen och via länkar. Länka därför till guiden där den hör hemma.
- Andra språkversioner skapas inte automatiskt än. Se
  [Granska översättningar](granska-oversattning.md).

## Stegen i andra språk

Stegen är **per språk** (beslutslogg 29): varje språkversion av guiden har sina
egna steg, och en ändring i de svenska stegen ändrar inte stegen på engelska eller
arabiska. Det betyder att stegtexten går att översätta — och att en rättning måste
göras i varje språk (se [Rätta fel information](korrigering.md#4-ta-hand-om-språkversionerna)).

Strukturen ska ändå vara **samma som på svenska** i varje språkversion:

- samma steg, i samma ordning, med samma **key** — läsarens avbockade steg,
  erfarenhetsrapporter och tips hänger på stegets key, inte på språket;
- samma **authority**, **prerequisiteSteps** och **actionUrl**.

Översätt bara texten: *title*, *description*, *warningNote*, *estimatedTime*,
*cost* och dokumentens text. När du skapar en ny språkversion i adminpanelen,
fyll den från svenskan ("Fill in from another locale") så att stegen kommer med.
En språkversion utan egna steg visar de svenska stegen, märkta som svenska.

## Guideutkast från collectorn (`machine-draft`)

Collectorn `migrationsverket-guides` (#14) läser fliken *Så går det till* på några
av Migrationsverkets sidor och skapar **utkast** till guider. Ett sådant utkast:

- är alltid ett **utkast** — collectorn kan inte publicera, och syns inte på sajten
  eller i sökningen;
- har `verificationStatus` = **machine-draft** och *sourceUrl* = exakt den sida
  texten kommer från;
- har slug som börjar med `migrationsverket-`, och titeln som den står på sidan
  (ibland kort, som "Anställd" — skriv om den);
- har stegen i sidans ordning, med sidans rubriker och text, länkar, och
  dokumentkrav **bara** där sidan listar dem efter "ta med", "bifoga" eller
  "lämna in". Varje steg pekar på steget före i *prerequisiteSteps*;
- saknar med flit *warningNote*, *cost* och *estimatedTime* — de går inte att läsa
  ut säkert. Lägg till dem själv om källan anger dem.

Det är **råmaterial, inte en guide**. Texten är myndighetens egen, ordagrant — inte
omskriven för läsaren och inte kontrollerad.

**Så tar du över ett utkast:**

1. Öppna utkastet och källsidan (*sourceUrl*) bredvid varandra.
2. Byt *verificationStatus* till **needs-review** och spara — **det första du gör**.
   Från och med nu rör collectorn inte guiden: den hoppar över varje guide som inte
   längre är `machine-draft`, och varje guide som har en publicerad version.
3. Arbeta igenom guiden som vilken guide som helst (avsnitten ovan): skriv om
   titeln och sammanfattningen, korta stegen, kontrollera dokumentkraven.
4. Verifiera och publicera som vanligt. **Publicera aldrig en guide som fortfarande
   står som `machine-draft`.**

Så länge utkastet står kvar som `machine-draft` skriver nästa körning över det med
sidans aktuella text — ändringar du gjort utan att byta status försvinner.

**Hitta utkasten:** de står i guidelistan som utkast. Om adminpanelens filter går
att sätta på *provenance → verificationStatus* är inte kontrollerat — fält i en
komponent brukar inte gå att filtrera på där. Det som fungerar: utkasten har inget
*lastVerifiedAt*, så källbevakningen (#17) lägger upp dem i
[granskningslistan](verifiera.md#granskningslistan) som `never-verified` när den
körs. Vem som granskar utkasten är inte bestämt än.

## Exempel

En komplett exempelguide, **Skaffa personnummer**, finns som utkast i adminpanelen.
Den visar alla fält i bruk: fyra steg, två myndigheter, dokument som ska tas med,
steg som beror på varandra och en varning. Den är ett utkast med flit —
stegen är inte kontrollerade mot Skatteverket — så använd den som mall för
*formen*, inte som källa för *innehållet*.
