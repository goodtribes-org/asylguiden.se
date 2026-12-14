# Granska översättningar

> Senast kontrollerad mot koden: 2026-12-14 (#16, #15)

## Läget i dag

- Sajtens **gränssnitt** (menyer, knappar) finns på sju språk: svenska, engelska,
  arabiska, persiska, tigrinja, somaliska och ukrainska.
- **Innehåll** (guider, begrepp, myndigheter, artiklar) kan skrivas på alla
  **sju språk** — de är registrerade i Strapi av koden vid start (beslutslogg 8).
  Vilka språk ett land faktiskt erbjuder för innehåll styrs av landets
  `contentLocales`, som är ett redaktionellt beslut.
- **Den automatiska maskinöversättningen är byggd men avstängd** (#15,
  [Översättningsworkern](../ops/oversattning.md)). Tills ops slår på den är alla
  språkversioner skrivna eller inklistrade för hand i adminpanelen.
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
   - **Guidens steg** (per språk sedan beslutslogg 29): samma steg i samma
     ordning som på svenska, med samma *key*, *authority* och
     *prerequisiteSteps* — bara texten ska skilja.
4. Hittar du ett sakfel: rätta det mot den svenska texten, eller avpublicera
   språkversionen tills någon som kan språket gjort det.

Är **du** inte säker på språket — publicera inte. En opublicerad språkversion
betyder att läsaren inte får någon sida på sitt språk; en felaktig betyder att de
följer fel instruktion med full tillit.

## När den automatiska översättningen är påslagen (#15)

- Workern skriver översättningen som **utkast** med `machineTranslated` ikryssat
  och `humanReviewed` urkryssat. Den publicerar aldrig: du läser utkastet och
  publicerar.
- **Land, kategori, taggar och andra relationer** kopieras från svenskan till samma
  dokument på ditt språk. Finns kategorin, taggen eller myndigheten inte på ditt språk
  är fältet tomt — skapa den språkversionen eller sätt fältet själv innan du
  publicerar. Det workern inte satte fyller den nästa gång, om den finns då; det du
  satt ändrar den aldrig.
- Först engelska; fler språk när ops lägger till dem.
- **Guidens steg översätts** (beslutslogg 30): samma steg som på svenska, med samma
  *key*, ordning, *prerequisiteSteps*, länk och dokumentlista, och översatt text.
  Kontrollera särskilt *warningNote* och dokumentens namn. Stegets myndighet är
  tom om myndigheten inte finns på ditt språk. Nästa gång svenskan publiceras byggs
  stegen om från svenskan — rättar du ett steg i ett maskinöversatt utkast, kryssa i
  `humanReviewed` så att det inte skrivs över.
- När svenskan publiceras igen översätts maskinöversättningarna om, också som
  utkast. Den publicerade språkversionen ligger kvar tills du publicerar det nya
  utkastet eller avpublicerar språket.
- **En språkversion du har granskat (`humanReviewed`) skrivs aldrig över**, inte
  heller en handskriven (utan `machineTranslated`). Ändras svenskan måste du
  själv rätta den eller avpublicera den (se [Rätta fel information](korrigering.md#4-ta-hand-om-språkversionerna)).
  Vill du ha en ny maskinöversättning i stället: kryssa ur `humanReviewed`,
  spara, och publicera svenskan igen.
