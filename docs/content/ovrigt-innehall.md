# Begrepp, FAQ och akutmeddelande

> Senast kontrollerad mot koden: 2026-12-02 (`main` @ b478e24, #79)

## Begrepp

Ett **begrepp** (innehållstypen Concept) förklarar ett ord läsaren kommer att möta
hos myndigheterna: personnummer, LMA-kort, BankID. Begrepp visas på en egen sida,
i ordlistan (`/<språk>/<land>/concepts`), och **automatiskt i löptext**: första
gången ordet förekommer på en sida markeras det och läsaren kan öppna en kort
förklaring.

| Fält | Vad du skriver |
|---|---|
| **term** | Ordet som myndigheten skriver det: "LMA-kort" |
| **shortDefinition** | En mening. Visas i ordlistan och i förklaringen i löptext |
| **explanation** | Den längre förklaringen på begreppets egen sida |
| **whyYouNeedIt** | Varför läsaren behöver det — vad man inte kan göra utan |
| **aliases** | Andra sätt att skriva ordet, som en lista: `["lma", "lma kort"]` |
| **relatedConcepts** | Andra begrepp som hänger ihop med det här |
| **country** | Landet begreppet gäller |
| **provenance** | Källa och status, som för guider ([Verifiera innehåll](verifiera.md)) |

**`aliases` gör mer än det ser ut.** Sökningen delar inte upp ord: den som söker
"bank id" hittar "BankID" bara för att "bank id" står i *aliases*. Markeringen i
löptext hittar bara hela ord — "personnumret" markeras inte om bara "personnummer"
finns. Lägg till böjda former och vanliga felstavningar som läsare faktiskt
använder, **per språk**: varje språkversion har sina egna *aliases*.

Fem svenska begrepp finns förberedda och publicerade, med status
*needs-review* — de behöver verifieras som allt annat innehåll.

## Vanliga frågor (FAQ)

En **FAQ** är en fråga och ett svar, sorterade efter livsområde (*category*) och
fältet *sortOrder* (lägre tal först). Sidan finns på `/<språk>/<land>/faq`.

Fältet **country** är frivilligt. En fråga med ett land visas bara för det landet,
på FAQ-sidan och i sökningen. En fråga **utan** land hör till Sverige — samma regel
som för äldre innehåll — och visas alltså inte för andra länder.

Ett svar som innehåller en tid, en avgift eller ett krav håller samma källkrav som
en guide, även om FAQ saknar ett *provenance*-avsnitt. Skriv källan i svaret.

## Akutmeddelande

Ett **akutmeddelande** är en banderoll överst på varje sida, för det som alla
läsare behöver veta nu: en regel som ändrats över en natt, ett kontor som stängt,
en störning hos en myndighet.

Det finns på två ställen, med samma fält:

- **Content Manager → Country → (landet) → emergencyBanner** — gäller bara det
  landet. Använd det här för allt som handlar om ett lands myndigheter eller regler.
- **Content Manager → Homepage → emergencyBanner** — gäller alla länder som
  **inte** har ett eget aktivt meddelande.

Har ett land ett aktivt meddelande visas det i stället för det på Homepage, även om
landets meddelande bara finns på svenska och Homepage-meddelandet finns på läsarens
språk. Landets nödnummer (fältet *emergencyNumbers* på Country) visas i
meddelandet och i sidfoten.

| Fält | Vad det gör |
|---|---|
| **isActive** | Strömbrytaren. Meddelandet syns bara när den är på |
| **message** | Texten. Kort — en eller två meningar |
| **linkUrl** | Frivillig länk: en sida på sajten (`/sv/se/guides/…`) eller en `https://`-adress |
| **linkText** | Länkens text. Utan den visas adressen |

Så fungerar det:

- **Det publiceras direkt.** Varken Homepage eller Country har utkastläge — sparar du med
  *isActive* på, syns meddelandet inom ungefär en minut. Skriv klart texten
  först, slå på *isActive* sist.
- **Varje språk har sitt eget meddelande.** Saknar ett språk ett aktivt
  meddelande visas det **svenska** i stället, tydligt märkt med vilket språk det är
  på. Det är avsiktligt: de som läser minst svenska behöver det mest. Skriv alltså
  alltid det svenska meddelandet, och översätt när du kan.
- **Läsaren kan stänga det**, men bara tills webbläsaren stängs. Nästa
  gång — eller så fort texten ändras — visas det igen.
- **Sidor utan land** (inloggning, profil, bokmärken) visar Sveriges meddelande
  och nödnummer.
- **Stäng av det** (*isActive* av) när det inte längre gäller, i alla språk du
  slagit på det i. Ett inaktuellt akutmeddelande lär läsarna att ignorera nästa.
