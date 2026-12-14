# Granska översättningar

> Senast kontrollerad mot koden: 2026-12-08 (#16)

## Läget i dag

- Sajtens **gränssnitt** (menyer, knappar) finns på sju språk: svenska, engelska,
  arabiska, persiska, tigrinja, somaliska och ukrainska.
- **Innehåll** (guider, begrepp, myndigheter, artiklar) kan skrivas på alla
  **sju språk** — de är registrerade i Strapi av koden vid start (beslutslogg 8).
  Vilka språk ett land faktiskt erbjuder för innehåll styrs av landets
  `contentLocales`, som är ett redaktionellt beslut.
- **Den automatiska maskinöversättningen finns inte än** (#15/#16). Alla
  språkversioner som finns i dag är skrivna eller inklistrade för hand i
  adminpanelen.
- **Granskningsfälten per språk finns** (#16). Guider, begrepp, myndigheter och
  artiklar har två fält som gäller **bara den språkversion du har öppen**:
  - `machineTranslated` — den här språkversionen är maskinöversatt. Kryssa i det
    om du klistrar in en maskinöversättning för hand.
  - `humanReviewed` — någon som kan språket har läst den här språkversionen mot
    den svenska.

  Är `machineTranslated` ikryssat och `humanReviewed` inte det visar sajten en
  notis under rubriken: "Maskinöversatt, inte granskad", med en förklaring. Den
  syns också som etikett på sökträffen.
- `verificationStatus` delas fortfarande av alla språkversioner (se
  [Verifiera innehåll](verifiera.md#statusen-gäller-alla-språk-samtidigt)) och
  säger ingenting om översättningen.

## Markera en språkversion som granskad

1. Öppna posten och byt till språket i språkväljaren uppe till höger.
2. Granska enligt stegen nedan.
3. Kryssa i `humanReviewed` **bara i den språkversionen**, spara och publicera den.
   Fältet är per språk: att persiskan är granskad gör inte somaliskan granskad.
4. Kryssa aldrig i `humanReviewed` för ett språk du inte själv kan läsa väl.
   Granskning är ett intygande, inte en genomläsning.

## Så granskar du en språkversion i dag

1. Öppna posten och byt språk i språkväljaren uppe till höger.
2. Läs den **mot den svenska texten**, inte bara för sig. En flytande översättning
   kan fortfarande säga fel sak.
3. Kontrollera särskilt:
   - **Siffror**: tider, belopp, åldersgränser, antal dagar.
   - **Varningar** (*warningNote*): har "inte" eller "innan" överlevt? En
     omvänd varning är värre än ingen.
   - **Myndighetsnamn och begrepp** (Migrationsverket, personnummer, LMA-kort):
     de ska stå som på svenska eller med den etablerade benämningen, inte fritt
     översatta — läsaren ska känna igen ordet på blanketten.
   - **Länkar**: leder till samma sida som i den svenska versionen.
   - **Guidens steg** (per språk sedan beslutslogg 28): samma steg i samma
     ordning som på svenska, med samma *key*, *authority* och
     *prerequisiteSteps* — bara texten ska skilja.
4. Hittar du ett sakfel: rätta det mot den svenska texten, eller avpublicera
   språkversionen tills någon som kan språket gjort det.

Är **du** inte säker på språket — publicera inte. En opublicerad språkversion
betyder att läsaren inte får någon sida på sitt språk; en felaktig betyder att de
följer fel instruktion med full tillit.

## När den automatiska översättningen finns (planerat, #15/#16)

> Det här avsnittet beskriver hur det **är tänkt** att fungera. Uppdatera det när
> översättningsworkern är byggd.

- Workern skriver översättningen med `machineTranslated` ikryssat och
  `humanReviewed` urkryssat, så notisen syns tills någon har granskat.
- Rättas källtexten blir maskinöversättningarna inaktuella. De rättas inte för
  hand utan översätts om (se [Rätta fel information](korrigering.md#4-ta-hand-om-språkversionerna)),
  och då kryssas `humanReviewed` ur igen för det språket.
