# Lägg till ett land

> Senast kontrollerad mot koden: 2026-12-02 (`main` @ b478e24, #79)

Sajten är byggd för flera länder — adresserna är `/<språk>/<land>/…`, till exempel
`/so/se/guides/…` för somaliska i Sverige — men bara Sverige (`se`) har innehåll i
dag. Den här sidan är ordningen för land nummer två. **Ordningen spelar roll**:
varje steg förutsätter det föregående.

Längst ner finns [kända luckor](#kända-luckor). Läs dem innan du lovar ett datum.

## 1. Bestäm språken

För landet behöver du bestämma:

- **defaultLocale** — innehållets källspråk i landet (för Sverige `sv`).
- **contentLocales** — vilka språk innehållet ska finnas på.

Språk finns på **två ställen som inte känner till varandra**:

| Var | Vad det styr | Hur det ändras |
|---|---|---|
| `frontend/src/i18n/routing.ts` + `frontend/messages/<språk>.json` | Sajtens adresser och gränssnittstexter | Pull request. `npm run check:messages --workspace=frontend` kontrollerar att alla språkfiler har samma nycklar |
| Strapis språkinställningar (i databasen) | Vilka språk innehåll kan **skrivas** på | Se nedan |

**Fällan:** att lägga till ett språk i `routing.ts` gör ingenting i Strapi. Strapi
håller sina språk i databasen, inte i repot. Innehåll kan inte sparas på ett språk
Strapi inte har, och sökningen filtrerar på språk — så innehåll på fel språk finns
men syns inte.

I dag har gränssnittet sju språk (sv, en, ar, fa, ti, so, uk) men Strapi bara tre
(sv, en, ar).

**Så lägger du till ett språk i Strapi:** lägg till det i listan `LOCALES` i
`backend/src/index.ts` (pull request). Backend skapar då språket vid start i
**varje** miljö — lokalt, test och produktion — och rör aldrig språk som redan finns.
Att i stället klicka till språket under *Settings → Internationalization* i en
adminpanel fungerar, men bara i den miljön; nästa miljö saknar det och ingen märker
det förrän innehåll försvinner.

## 2. Skapa landet i Strapi

I adminpanelen: **Content Manager → Country → Create new entry**.

- Skapa landet med språkväljaren på **Svenska (sv)**. Sajten och collectorn slår
  upp länder på svenska; ett land som bara finns på ett annat språk hittas inte.
- **code**: landskoden med två små bokstäver (ISO 3166-1), t.ex. `no`. Den blir en
  del av alla adresser och kan inte ändras utan att länkar går sönder.
- **name**, **defaultLocale**, **contentLocales** (lista, t.ex. `["nb", "en", "ar"]`).
- **emergencyNumbers**: landets nödnummer och stödlinjer. De visas i sidfoten på
  varje sida i landet, och i akutmeddelandet när ett sådant är på. *label* och
  *description* skrivs på det språk landet skapades på (svenska); fältet är
  gemensamt för alla språkversioner.
- **emergencyBanner** (frivilligt): ett akutmeddelande som bara gäller det här
  landet — se [Akutmeddelande](../content/ovrigt-innehall.md#akutmeddelande).
- **isActive**: **av**. Landet slås på sist, i steg 5.

Landet saknar utkastläge: det finns i API:et så fort det sparats. Det är
*isActive* som avgör om sajten visar det.

> För utvecklare: Sverige skapas av `SEED_COUNTRIES` i `backend/src/index.ts`.
> Vill du att landet ska finnas i alla miljöer, lägg till det där med
> `isActive: false`. Seedningen skapar bara länder som saknas och rör aldrig
> befintliga.

## 3. Skapa innehållet

Myndigheter, guider, begrepp och vanliga frågor (FAQ) skapas som vanligt
([Skapa en guide](../content/skapa-guide.md)) med fältet **country** satt till det
nya landet. För FAQ är fältet frivilligt: en fråga utan land hör till Sverige.

- Ett land som inte är Sverige visar **bara** innehåll som uttryckligen hör till det.
  (Sverige visar dessutom äldre innehåll utan land, från tiden innan landsdimensionen fanns.)
- Sökningen filtrerar på land automatiskt. Ingen omindexering behövs.
- Börja med myndigheterna — stegen i guiderna pekar på dem.

## 4. Collectorn (valfritt)

Statistikkällorna i collectorn är av tre slag:

| Slag | Exempel | För ett nytt land |
|---|---|---|
| Gemensamma | `unhcr`, `eurostat` | Lägg till landet i `COUNTRIES` i `collector/src/countries.ts` (ISO-2, ISO-3, Eurostat-kod och `name`, landets namn på svenska — det står i artiklarnas rubriker och text). Kör sedan med `--country=<kod>` |
| Nationella | `scb`, `migrationsverket` | Ny kod per land — se [Lägg till en källa](ny-kalla.md) |
| Globala | `frontex` | Inget — körs en gång oavsett land |

Collectorn skriver sina artiklar på svenska oavsett land.

## 5. Slå på landet

Sätt **isActive** till på och spara. Inom ungefär en minut:

- landet finns i landväljaren,
- `/<språk>/<kod>/…` visar innehåll i stället för beskedet *"vi täcker inte det här landet än"*.

Sidorna förbyggs vid nästa driftsättning; fram till dess byggs de vid första besöket.

## 6. Kontrollera

- Öppna `/sv/<kod>` och `/<defaultLocale>/<kod>`.
- Sök efter en guide du skapat — den ska komma upp för landet och inte för Sverige.
- Byt land i landväljaren och tillbaka.

## Kända luckor

Luckorna 1–4 från när sidan skrevs (FAQ utan land, akutmeddelande per språk i
stället för per land, nödnummer som inte visades, "Sverige" i collectorns text) är
åtgärdade i #79. Kvar:

1. **De schemalagda jobben kör bara Sverige.** Jobben i `chart/values.yaml`
   (`collector.schedules`) skickar ingen `--country`, och standardlandet är `se`.
   Att schemalägga ett annat land kräver nya jobb i Helm-chartet — en
   infrastrukturändring som ska godkännas ([När man kallar på ops](nar-kalla-ops.md)).
