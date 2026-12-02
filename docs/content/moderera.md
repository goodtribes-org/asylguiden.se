# Moderera community-tips

> Senast kontrollerad mot koden: 2026-12-02 (#38)

> Community-tips (#35) och modereringskön (#36). Teknisk bakgrund, behörigheter
> och beslut: [community-tips.md](../community-tips.md).

## Vad ett community-tips är

Den som redan gått igenom en process vet saker ingen myndighetssida skriver: att
kön är kortast på tisdagar, att ett kontor har tolk men inte ett annat. Ett tips
kopplas till en guide, ett steg eller ett begrepp, skickas in av en inloggad
användare och **publiceras aldrig utan att en moderator godkänt det**.

Tips är alltid märkta *"Andra i samma situation berättar"* (status `community`) och
visas skilt från det officiella innehållet — varje tips bär märkningen själv, även i
sökningen (#38).

## Så här gör du i Strapi

1. **Content Manager → Community tip.** Listan visar tipsets text, status, guide,
   steg, språk, om det har anmälts, och när det kom in — äldst först. Lägg till
   filtret *moderationStatus är pending* och bokmärk sidan: det är kön.
2. Öppna ett tips. Läs **hela** texten. Personnummer, ärendenummer, telefonnummer,
   e-post och gatuadresser har redan maskerats vid inskick (`[personnummer]` …),
   men **namn hittas inte automatiskt** — utgå från att något kan ha missats.
3. **Godkänn = Publicera.** Status sätts då till `approved`, märkningen förblir
   *Andra i samma situation berättar*, och tipset syns på guidesidan och i sökningen.
4. **Avslå** = sätt `moderationStatus` till `rejected`, skriv skälet i
   `moderationNote` och spara. Var tipset publicerat avpubliceras det samtidigt.
5. `submittedByUserId` är en pseudonym: samma värde = samma person. Den går inte
   att koppla till en e-postadress härifrån, och ska inte behöva det.

## Godkänn när

- Tipset är en **erfarenhet**, inte en regel: "Jag fick tid snabbare när jag ringde
  på morgonen", inte "Man måste ringa före 9".
- Det **inte motsäger** myndighetens egen information. Gör det det — se nedan.
- Det **inte innehåller personuppgifter** — varken skribentens eller någon annans
  (dossiernummer, personnummer, handläggarens namn, adress, telefonnummer).
- Det håller sig till guiden, steget eller begreppet det är kopplat till.

## Avslå när

- Det innehåller personuppgifter. Avslå hellre än att redigera bort dem — skribenten
  varnades redan vid inskick, och en moderator som börjar redigera i andras texter
  ändrar vad de sagt.
- Det ger råd som kan kosta någon en rättighet eller en tidsfrist ("Strunta i
  brevet, de skickar ett nytt").
- Det är reklam, en tjänst mot betalning, eller pekar läsaren till en
  mellanhand.
- Det är kränkande, eller pekar ut en person, en handläggare eller en grupp.

Är du osäker: avslå inte, men godkänn inte heller. Lämna det i kön och fråga.

## Motivera alltid

Skriv en **intern anteckning** vid varje beslut, även godkännanden: vad du bedömde
och varför. Anteckningen visas inte för läsare. Den gör att nästa moderator kan
fatta samma beslut i samma läge, och att ett beslut kan omprövas.

## Ett godkänt tips blir aldrig `verified`

Ett tips är en människas erfarenhet. Godkännandet betyder *"det här är lämpligt
att visa"*, inte *"det här stämmer"*. Status förblir `community` för alltid.

**Om ett tips avslöjar att guiden är fel** — till exempel att ett dokument inte
längre krävs — är det en signal till redaktionen, inte en rättelse i sig.
Kontrollera mot myndigheten och följ [Rätta fel information](korrigering.md).
Tipset rättar ingenting själv.

## Anmälda tips

Inloggade läsare kan anmäla ett publicerat tips. Det **avpubliceras direkt**, får
status `pending` och `lastReportedAt` sätts — det ligger alltså i kön igen. Bedöm
det på nytt med samma regler som ovan, och publicera igen om anmälan var fel.
