# Granska översättningar

> Senast kontrollerad mot koden: 2026-12-02 (#38)

## Läget i dag

- Sajtens **gränssnitt** (menyer, knappar) finns på sju språk: svenska, engelska,
  arabiska, persiska, tigrinja, somaliska och ukrainska.
- **Innehåll** (guider, begrepp, myndigheter, artiklar) kan i dag bara skrivas på
  **svenska, engelska och arabiska** — de tre språk som är registrerade i Strapi.
  Persiska, tigrinja, somaliska och ukrainska läggs till som innehållsspråk i #16.
- **Maskinöversättning finns inte än** (#15/#16). Alla språkversioner som finns
  i dag är skrivna eller inklistrade för hand i adminpanelen.
- Det finns **inget granskningsfält per språk än**. Fältet `humanReviewed` som
  #15/#16 beskriver finns inte i datamodellen. Statusen `verificationStatus`
  delas av alla språkversioner (se [Verifiera innehåll](verifiera.md#statusen-gäller-alla-språk-samtidigt)).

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
4. Hittar du ett sakfel: rätta det mot den svenska texten, eller avpublicera
   språkversionen tills någon som kan språket gjort det.

Är **du** inte säker på språket — publicera inte. En opublicerad språkversion
betyder att läsaren inte får någon sida på sitt språk; en felaktig betyder att de
följer fel instruktion med full tillit.

## När maskinöversättning och granskningsfält finns (planerat, #15/#16)

> Det här avsnittet beskriver hur det **är tänkt** att fungera. Uppdatera det när
> #15/#16 är byggda.

- Maskinöversatt innehåll märks `machine-draft` och visas för läsaren som
  "Maskinöversatt, inte granskad", med en förklaring av vad det innebär.
- Granskning markeras **per språk, inte per dokument.** Att engelskan är granskad
  gör inte somaliskan granskad. Varje språkversion har sitt eget
  granskningsfält, och du sätter bara det för det språk du faktiskt läst.
- Granska bara språk du kan läsa väl. Granskning är ett intygande, inte en
  genomläsning.
- Rättas källtexten blir maskinöversättningarna inaktuella. De rättas inte för
  hand utan översätts om (se [Rätta fel information](korrigering.md#4-ta-hand-om-språkversionerna)).
