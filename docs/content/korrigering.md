# Rätta fel information

> Senast kontrollerad mot koden: 2026-12-12 (`main` @ c0cf3a9, #42, #15)

**Det här är den viktigaste sidan i dokumentationen.** Det vanliga fallet är inte en
dramatisk juridisk ändring utan något vardagligt: guiden säger 12 veckor,
myndigheten säger nu 26. Någon som litar på oss planerar efter det vi skriver.
För den här målgruppen är fel information farligare än ingen information — den kan
kosta en tidsfrist, pengar eller ett avslag.

Felet finns sällan på bara ett ställe. Det finns i den svenska texten, i varje
språkversion, i sökindexet och kanske i en varning. Den här sidan går igenom alla.

## 1. Bedöm hur bråttom det är (fem minuter)

Fråga: **kan någon förlora något om de följer texten som den står i dag?**
En rättighet, en tidsfrist, pengar, ett besök i onödan?

- **Ja** → gör steg 2 *först*, rätta sedan.
- **Nej** (en stavning, en omformulering, en tid som ändrats marginellt) → gå direkt till steg 3.

## 2. Stoppa skadan

Välj det som går fortast och räcker:

- **Sätt `verificationStatus` till `needs-review`** och publicera. Sidan visar då
  "Behöver kontrolleras" och uppmanar läsaren att följa länken till källan.
  Statusen gäller alla språkversioner på en gång.
- **Avpublicera** (*Unpublish*) om texten aktivt leder fel — till exempel en
  varning som säger motsatsen till vad som gäller. Avpublicera **varje
  språkversion** som innehåller felet; i Strapi publiceras och avpubliceras varje
  språk för sig. Sidan försvinner, och posten tas bort ur sökningen automatiskt.
- **Påverkar felet många** (en regel har ändrats över en natt) → lägg dessutom upp ett
  [akutmeddelande](ovrigt-innehall.md#akutmeddelande).

Ändringar syns på sajten inom ungefär en minut.

## 3. Rätta källtexten

1. Öppna posten på **svenska (sv)**. Svenska är alltid källan.
2. Rätta felet mot myndighetens egen sida. Uppdatera **sourceUrl** om källan har
   flyttat.
3. Gå igenom resten av posten med [checklistan i Verifiera innehåll](verifiera.md#vad-du-faktiskt-kontrollerar).
   Ett fel kommer sällan ensamt: har handläggningstiden ändrats kan dokumentkraven
   också ha gjort det.
4. Ändra **inte** *slug* eller ett stegs *key*. Det bryter länkar och
   stegens beroenden av varandra.

## 4. Ta hand om språkversionerna

Det här är steget som glöms, och det som gör mest skada när det glöms: den svenska
texten är rätt, men den arabiska säger fortfarande 12 veckor — och det är just de
som läser minst svenska som inte kan jämföra.

**Regel: ingen språkversion får säga något som källtexten inte längre säger.**

För **varje** språkversion av posten (byt språk i språkväljaren uppe till höger):

- **Kan du — eller någon du litar på — rätta den nu?** Rätta, publicera.
  En guides **steg** är per språk (beslutslogg 29): att du rättat ett steg på
  svenska har inte ändrat steget i någon annan språkversion. Kontrollera stegen
  också, inte bara titel och sammanfattning.
- **Annars: avpublicera just den språkversionen** tills den är rättad. Läsaren
  får då ingen sida på sitt språk i stället för en felaktig. Det är bättre.

Lämna aldrig en gammal översättning publicerad "tills vidare".

**Maskinöversättningar** (#15, när workern är påslagen): en maskinöversatt version
ska **inte överleva en rättning av källtexten**. Rätta inte i maskinöversättningen
för hand — avpublicera den; när du publicerar den rättade svenskan översätts den
om, som utkast, och du publicerar utkastet efter att ha läst det. Annars glider
språkversionerna isär från källan, en handrättning i taget. En **granskad**
språkversion (`humanReviewed`) översätts aldrig om automatiskt — den rättar du
själv, eller avpublicerar ([Granska översättningar](granska-oversattning.md)).

## 5. Sätt rätt status

- Har du kontrollerat **hela** posten och **varje publicerad språkversion** mot
  källan: `verificationStatus` = `verified`, `lastVerifiedAt` = i dag,
  `verifiedBy` = ditt namn.
- Annars: låt `needs-review` stå kvar. Det är ett ärligt besked till läsaren.

## 6. Felet finns kanske på fler ställen

- **Sök på sajten** efter samma uppgift (siffran, myndighetens namn, dokumentets
  namn). Samma tid eller samma krav står ofta i flera guider, i ett begrepp eller i
  en vanlig fråga (FAQ).
- **Myndighetsuppgifter** (telefon, adress) finns på myndighetsposten och delas av
  alla guider som pekar på den — rätta där, en gång.

## 7. Anteckna vad du gjorde

Skriv kort i ett ärende (GitHub-issue i det här repot, eller där redaktionen
håller sina ärenden): vad som var fel, vad som gäller nu, källan, vilka
språkversioner som rättades och vilka som avpublicerades. Nästa person som
undrar varför arabiskan saknas behöver kunna hitta svaret.

## Statistikartiklar från collectorn

Artiklar som collectorn skapat (statistik från SCB, UNHCR, Eurostat m.fl.)
**ska inte rättas i adminpanelen.** Collectorn skriver över titel,
sammanfattning och innehåll nästa gång den kör, och din rättning försvinner utan
spår.

Är en sådan artikel fel: **avpublicera den** och be en utvecklare titta på
källan eller på hur collectorn tolkar den (se [När en collector fallerar](../ops/collector-fel.md)).
Kontrollera efter collectorns nästa körning (måndagar) att artikeln fortfarande är
avpublicerad och inte har ändrats tillbaka.
