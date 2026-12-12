# Dokumentation för asylguiden.se

> Senast kontrollerad mot koden: 2026-12-08 (`main` @ 58acce4, #42, #41)

Den här katalogen är till för de som **förvaltar** sajten — redaktörer, volontärer
och den som har driftansvar en vanlig tisdag. Den är inte en kodmanual: där koden
förklarar sig själv hänvisar vi dit, och där ett redaktionellt beslut behövs står
beslutet och skälet här, inte i en kommentar någonstans.

## Var börjar jag?

**Jag skriver eller granskar innehåll** → börja med [Skapa en guide](content/skapa-guide.md).
Läs sedan [Rätta fel information](content/korrigering.md) — det är den viktigaste
sidan i hela samlingen.

**Jag har driftansvar** → börja med [När man kallar på ops](ops/nar-kalla-ops.md).
Den säger vad du får och inte får göra själv, innan du hinner göra något av det.

## Innehållsdrift (för redaktörer)

| Sida | När du behöver den |
|---|---|
| [Skapa en guide](content/skapa-guide.md) | Du ska beskriva en process steg för steg |
| [Verifiera innehåll](content/verifiera.md) | Du ska kontrollera en guide, en myndighet eller ett begrepp mot källan |
| [Rätta fel information](content/korrigering.md) | Något som är publicerat visar sig vara fel |
| [Granska översättningar](content/granska-oversattning.md) | Du ska granska en språkversion |
| [Begrepp, FAQ och akutmeddelande](content/ovrigt-innehall.md) | Du ska förklara ett ord, svara på en vanlig fråga eller nå alla läsare snabbt |
| [Moderera community-tips](content/moderera.md) | Det finns tips i kön, eller ett tips har anmälts |

## Systemdrift

| Sida | När du behöver den |
|---|---|
| [När man kallar på ops](ops/nar-kalla-ops.md) | **Läs först.** Vem gör vad, och vad du inte ska försöka laga |
| [Lägg till ett land](ops/lagg-till-land.md) | Sajten ska täcka ett land till |
| [Lägg till en källa i collectorn](ops/ny-kalla.md) | En ny statistikkälla eller myndighetssida ska hämtas automatiskt |
| [Bygg om sökindexet](ops/reindex.md) | Sökningen saknar innehåll eller visar borttaget innehåll |
| [Innehållsjobb](ops/innehallsjobb.md) | Kön för översättning och indexering som publiceringar fyller, och kontraktet för den som bygger konsumenten |
| [Översättningsworkern](ops/oversattning.md) | Maskinöversättningen ska slås på, kostar för mycket, eller ett jobb står som `failed` |
| [När en collector fallerar](ops/collector-fel.md) | Ett schemalagt hämtjobb har misslyckats |
| [Databasmigreringar](ops/databasmigrering.md) | Konto-/bokmärkesdatabasen ska ändras, eller frontend loggar `[db-migrate] ERROR:` |
| [Chatten: integritet och missbruksskydd](ops/chatt-integritet.md) | Vad chatten sparar och loggar, gränserna, statistiken över avböjda svar och akutämnen |
| [Användningsstatistik och nollträffsrapport](ops/anvandningsstatistik.md) | Vilka guider och steg som läses, vilka sökningar som inte hittar något — underlag för innehållsprioritering |
| [Mätvärden: var man tittar](ops/matvarden.md) | Något verkar fel: chattkostnad, nollträffar, en collector som tystnat, innehåll som väntar på granskning |

## Bakgrund

- [Beslutslogg](beslutslogg.md) — varför systemet ser ut som det gör, och vilka
  alternativ som valdes bort.
- [Tillgänglighet och låg bandbredd](accessibility-performance.md) — mål och mätningar (#40).
- [`backend/README.md`](../backend/README.md) — seedning, migrationer och sökindex för utvecklare.

## Så håller vi dokumentationen sann

Varje sida har en rad **"Senast kontrollerad mot koden"** med datum och den
commit eller issue den stämdes av mot. Det är samma idé som `lastVerifiedAt` på
innehållet: ett datum som säger när en människa senast jämförde texten med
verkligheten.

- **Ändrar du något som en sida beskriver, uppdatera sidan i samma pull request.**
  Dokumentationen ligger i repot, inte i en wiki, just för att den ska granskas
  tillsammans med ändringen. En wiki driver isär från koden utan att någon märker det.
- **Har du gått igenom en sida och den stämmer, uppdatera datumet.** En sida som
  inte setts över på ett år ska synas som det.
- Beskriver en sida något som **inte finns än**, står det tydligt överst. Skriv
  aldrig om planerade funktioner i presens.
