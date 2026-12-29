# Mer detaljerte landskap i Fjell

**Første leveranse er en flytur rundt Stetind og Trollveggen der berghyller, sprekker og snøkanter følger samme form.** Vi beholder WebGL 2, Kartverkets høyder og dagens byggeanimasjon. Den første leveransen bruker bare data som allerede følger med Fjell.

## Hva flygeren faktisk ser

Jeg beregnet avstanden fra cockpit til nærmeste terrengpunkt i synsfeltet gjennom én runde på 110 sekunder. Tabellen gir startpunkter for å velge sammenlignbare bilder før og etter hver endring.

| Fjell | Minste avstand i synsfeltet | Tid i runden | Hva vi skal se etter |
|---|---:|---:|---|
| Stetind | ca. 270 m | 61,5 s | Granitt, sprekker og skygger i skrått lys |
| Trollveggen | ca. 200 m | 47,5 s | Bratte vegger, hyller og snøkanter |
| Jiehkkevárri | ca. 180 m | 20,5 s | Sammenhengende snøflater og bart berg |
| Innerdalstårnet | ca. 250 m | 96 s | Overgang fra dal til fjell. Prøv også skog ved 3,5 s |
| Hornelen | ca. 305 m | 107 s | Stup mot fjord og eventuell modell av overheng |
| Sørvær | ca. 295 m | 48,5 s | Lav tregrense, små øyer og strandlinje |

Anslagene bygger på [flybanen](../web/app.js#L1814) og punktene i `site/<fjell>/terrain.png` ved revisjon `de49006`. Jeg tok prøver hvert halve sekund med standard blikkretning, 16:9 og 62° vertikalt synsfelt. Beregningen ser bort fra terreng som skjuler andre punkter, instrumentpanelet og interpolasjon mellom punkter. Bekreft utsnittene med opptak før de blir faste testbilder.

Ved 1080p dekker én meter omtrent tre piksler midt i bildet på 300 meters avstand. Det gir høyere prioritet til store bruddflater, snøkanter og trekroner enn til enkeltstrå.

## Første leveranse

### 1. Lag sammenlignbare opptak

- [x] Ta referansebilder og korte klipp av Stetind og Trollveggen i kart, cockpit og følgekamera. Ta med sommer, vinter og en gjennomspilling av byggeanimasjonen.
- [x] Utvid [opptaksverktøyet](../tools/record.mjs) med et eksplisitt årstidsvalg. Vent på valgt satellittbilde og fjernterreng. La opptaket feile tydelig dersom feil årstid ble lastet. Test også reservevisningen uten satellitt.
- [x] Mål ytelsen i vanlig nettleser før endringer. Registrer maskin, oppløsning, kvalitetsnivå, bildetid og tid til første flybilde. Bruk samme runde og lys ved neste måling.

Bruk samme utsnitt for begge versjoner. Bytt mellom `--season summer` og `--season winter`. Utelat valget for å teste reservevisningen hvis satellittbildet mangler.

```sh
node tools/record.mjs --web site --page stetind/ --season winter --width 1280 --height 720 \
  --flight pilot --from 61.5 --still /tmp/stetind-vinter.jpg
```

### 2. Gi berget en form som også snøen kan bruke

- [x] Flytt beregningen av sprekkene i [nærterrengshaderen](../web/app.js#L375) foran [snøberegningen](../web/app.js#L413). Skill bergformen fra hvor mye av berget som allerede er dekket av snø. Det fjerner en sirkulær avhengighet.
- [x] Bruk eksisterende treplansprojeksjon og [detaljtekstur](../web/app.js#L779). Lag store, vinklede bruddflater, mindre blokker og fin ruhet i terrengfaste koordinater. Forskyv sprekkene mellom lagene slik at lange, rette rutenett brytes opp.
- [x] La samme lokale høyde og helning styre lys, mørke fuger og hvilke flater som kan holde på snø. Ton ut hver detalj når den blir mindre enn en piksel. Behold dagens enklere behandling av kart, fjernterreng og terrengskygge.

**Godkjent når** bergveggen har lesbare flater i både sol og skygge, mønsteret sitter stille under flyging, og fjellets silhuett og målte høyder er uendret.

### 3. Knytt snøen til berget

- [x] Behold Sentinel-2 som grunnlag for snøens utbredelse i sommer- og vintervisning. Juster bare grensene der snø og bart berg møtes. I reservevisningen bruker vi dagens høyde, helning, skygge og søkk.
- [x] La snøen fylle fordypninger og samle seg på slake hyller. La bratte bruddflater stikke gjennom. Bruk mykere overganger på avstand og behold vann- og ismaskene.
- [x] Sammenlign de samme klippene fra trinn 1. Sjekk særlig at små sprekker ikke blir til svarte streker gjennom dyp snø, og at snøen ligger i ro når sollyset endres.

### Resultater fra trinn 1–3

Flyvisningen lager én ekstra tekstur på 512 × 512 piksler når den starter. Inkludert mipnivåene krever den omtrent 1,33 MiB i RGBA8. To størrelser bruddflater gir helning, høyde og sprekker. Det samme mønsteret styrer lys og snøkant. Detaljene er beregnede. Høydekartet, silhuetten og datagrunnlaget er uendret.

**Bilder og klipp.** Sammenligningen med `de49006` omfatter 12 stillbilder og 6 klipp per versjon. Hvert fjell har sommer- og vinterbilder i kart, cockpit og følgekamera. Cockpit bruker tidene i tabellen over. Følgekameraet viser Stetind ved 86,5 s og Trollveggen ved 98 s. Flyklippene varer i tre sekunder rundt disse tidspunktene, med følgekamera om sommeren og cockpit om vinteren. De fire kartbildene og begge byggeanimasjonene var identiske før og etter.

**Lys og snø.** I en midlertidig testversjon tegnet vi snødekke, is og vann direkte i hver sin fargekanal. Sammenligning av samme utsnitt med morgensol, dagslys og kveldssol ga null endrede piksler for begge fjellene, både sommer, vinter og uten satellittbilde. Opptak med valgt årstid feilet som forventet ved manglende lokalt eller regionalt satellittbilde.

**Ytelse.** Målingene på MacBook Pro med M3 Pro brukte cockpit i kveldslys. Ved fast kvalitet tok vi 220 prøver per runde, med et halvt sekund mellom posisjonene på flybanen, etter oppvarming. Tabellen viser medianen av 95-prosentilene fra tre runder med full oppløsning og detaljgrad. Tegnetiden inkluderer venting på grafikkortet og lesing av én piksel.

| Test ved fast kvalitet | Bildeintervall før → etter | Tegnetid før → etter |
|---|---:|---:|
| Chrome 159, 1280 × 720, Stetind vinter | 16,8 → 16,7 ms | 13,8 → 13,3 ms |
| Chrome 159, 1280 × 720, Trollveggen sommer | 16,7 → 16,7 ms | 13,4 → 13,5 ms |
| Safari 26.5, 804 × 1428, Stetind vinter i iPhone 16 Pro-simulator | 18 → 18 ms | 9 → 9 ms |

Målingene ble tatt parvis for å begrense variasjon mellom kjøringer. Med automatisk kvalitet kjørte vi i tillegg tre hele runder à 110 sekunder rundt Stetind i Chrome uten å vente aktivt på grafikkortet. Bildeintervallet ved 95-prosentilen var 16,7 ms i alle rundene før og etter. Oppløsningen var 100 % med kantutjevning, full geometri og vanlig lysberegning hele tiden.

**Oppstart.** En etterfølgende optimalisering av oppstarten ga byteidentiske teksturer og beholdt samme shader. Ved tre vekslende starter per versjon i Safari-simulatoren gikk median tid fra klikk til første flybilde fra 92 til 136 ms. Den ekstra teksturen lages bare ved første flytur på siden. Første kjøring med kald hurtigbuffer kan ta vesentlig lenger tid. En fysisk mobil gjenstår før mobilmålet kan bekreftes.

**Sluttkontroll.** Etter oppstartsoptimaliseringen målte vi første flybilde til 173 ms for Stetind og 143 ms for Trollveggen i Chrome med aktiv venting på grafikkortet. Bildeintervallet ved 95-prosentilen holdt seg på 16,7 ms for begge fjellene. Tegnetiden varierte mer, særlig på Trollveggen der tre nye runder ga 15,2 ms mot 13,5 ms i den parvise testen.

## Andre leveranse

### 4. Steinur og vegetasjon nær flyet

- [x] Bruk [konkaviteten som allerede bakes](../tools/bake.py#L195), helning og høydeforskjell oppover i bakken til å skille ur under stup fra bart sva. Begynn med lys og struktur på bakken.
- [x] Prøv større steinblokker som gjenbruker samme 3D-modell med ulik størrelse, form og rotasjon. Plasser dem i klynger på faste steder, senk dem delvis ned i bakken og utelukk vann, bratte flater og dyp snø.
- [x] Bruk samme trekant og rutenett som den viste bakken, også når [grovere geometri](../web/app.js#L1274) er aktiv. Prøv lave busker og gresstuer der de faktisk synes. Behold bare objekter som gir synlig forskjell i bevegelse. Slå av de minste i lett modus.

### 5. Sammenhengende skog på avstand

- [x] La [enkelttrærne](../web/app.js#L998) og bakken bruke samme skogdekke, tregrense og helningsregler. Kontroller at trær står på bakken også etter bytte av terrengoppløsning.
- [x] Bland enkelttrær gradvis over i grupper og et sammenhengende lag med trekroner, fargevariasjon og skygger. Tilpass overgangen til den kortere tegnerekkevidden på mobil.
- [x] Test Innerdalstårnet og Sørvær. Skogen skal beholde tetthet gjennom kameraendringer, uten synlige ringer rundt flyet, trær på vann eller et grønt belte på snaufjellet.

### Resultater fra trinn 4–5

[Fordelingen av skog, ur og kratt](../web/app.js#L886) beregnes én gang ved første flytur. For ur sammenligner vi lokal helning med stigningen 100 og 250 meter oppover. Konkavitet og ujevn fordeling av blokkene bryter opp sammenhengende felt. Plasseringene er beregnede og sier ikke hvor det faktisk ligger en stein eller står et tre.

[Trær og steiner](../web/app.js#L1199) bruker et fast rutenett med 8 m mellom cellene. Ett objekt kan stå i hver celle. Lys og skygge på [det sammenhengende skogdekket](../web/app.js#L478) følger grupper av trekroner. Enkelttrær tones ut mot ca. 1 040 m på stor skjerm og 630 m på liten skjerm og i lett modus. Småvegetasjonen forsvinner i lett modus. De to nye teksturene med mipnivåer tar ca. 5,1 MiB ved 2 000 × 1 500 høydepunkter. De krever ingen nye nedlastinger.

**Kontroll av terrenget.** Vi sammenlignet høydene fra grafikkortet med en separat beregning på de samme trekantene ved 10 000 posisjoner per fjell, nettleser og detaljnivå. Testen omfattet Innerdalstårnet og Sørvær i Chrome og i Safari på en iPhone 16 Pro-simulator. Største avvik i de 80 000 sammenligningene var 1,6 mm i modellen. Dette måler samsvar med terrengnettet, ikke presisjonen i Kartverkets data.

**Gjenta bildesjekken.** Bruk følgekamera ved 3,5 s på Innerdalstårnet for skogen, 14,5 s på Stetind for steinur og 100–103 s på Sørvær for kratt og lave trær. Sammenlign sommer og vinter ved 54,5 s på Innerdalstårnet. I en test som merket 3D-objekter med egne farger, dekket steinblokkene 12 225 piksler om sommeren og 824 om vinteren i det utsnittet ved 1 280 × 720 uten kantutjevning.

```sh
node tools/record.mjs --page innerdalstarnet/ --season summer --flight follow \
  --from 3.5 --width 1280 --height 720 --still /tmp/innerdalen.jpg
```

**Ytelse.** Samme metode ved fast kvalitet som for trinn 1–3, med sommer og revisjon `29ddb2c` som referanse. Tabellen viser bildeintervallet i millisekunder ved 95-prosentilen, med medianen av tre runder per måling.

| Flyrute | Chrome 159 på M3 Pro, før → etter | Safari 26.5 i simulator, før → etter |
|---|---:|---:|
| Innerdalstårnet | 16,7 → 16,8 | 17 → 18 |
| Sørvær | 16,8 → 16,8 | 18 → 18 |
| Trollveggen | 16,7 → 16,7 | Ikke målt |

Ved fast kvalitet var økningen under 10 % på disse rutene. På Trollveggen varierte tegnetiden mer enn bildeintervallet. Da vi kjørte gammel og ny versjon rett etter hverandre, var tegnetiden ved 95-prosentilen henholdsvis 10,3 og 10,7 ms.

Med automatisk kvalitet beholdt Chrome full oppløsning, kantutjevning og fint terreng i tre hele runder på Innerdalstårnet. Bildeintervallet ved 95-prosentilen gikk fra 16,7 til 16,8 ms. Vi registrerte også 32 intervaller på ca. 33 ms i løpet av fem sekunder mens en annen grafikkprøve kjørte på samme maskin.

Første flybilde tok lenger tid på den første turen med nye shadere. For Innerdalstårnet brukte Chrome 485 ms og Safari-simulatoren 1 049 ms. Ved neste fjell var begge under 160 ms. Oppstart varierer med hurtigbuffer og måles separat fra flyging. Ytelsen på fysisk mobil er fortsatt ukjent.

## Neste leveranse

### 6. Pilot for målte overheng på Hornelen

- [ ] Undersøk dekning, punkttetthet, koordinatsystem, høydegrunnlag og bruksvilkår for rå laserpunkter fra én avgrenset vegg. Dagens høydekart lagrer bare én høyde per sted. Mangler det målinger av overhenget, beholder vi eksisterende terreng der.
- [ ] Lag en separat, valgfri byggejobb som produserer små 3D-fliser med flere detaljnivåer. Registrer filversjoner og kilder i [byggeprosessen](../tools/build.py#L130). Last kun synlige fliser nær kameraet.
- [ ] Tilpass skjøten mot høydekartet og del berg- og snøberegningen med resten av fjellet. Skjul underlaget først når flisen er klar. Kontroller skygge, flyklarering, vannlinje og oppførsel ved manglende filer.
- [ ] Sammenlign med dagens Hornelen fra faktisk flyrute. Utvid til Trollveggen bare dersom silhuetten blir tydelig bedre og datamengden er forsvarlig.

## Kontroll før hver leveranse

| Kontroll | Foreslått godkjenningskrav |
|---|---|
| Ytelse | Tre sammenlignbare runder etter oppvarming på Mac og mobil. Ved lik oppløsning og kvalitet skal 95-prosentilen for bildetid øke høyst 10 % i flymodus. Kartet skal beholde dagens kvalitet. |
| Automatisk kvalitet | Sammenlign også med [vanlig kvalitetstilpasning](../web/app.js#L1361) aktiv. Kontroller at forbedringen ikke skjules av lavere oppløsning eller tidligere overgang til lett modus. |
| Stabilitet | Ingen flimring, flytende objekter, synlige skjøter eller nye shaderfeil i Chrome og Safari. Test også bytte av årstid og morgen, dag og kveld. |
| Databruk | Første leveranse krever ingen nye terrengfiler. Senere valgfrie data skal kunne utebli uten å stoppe kart eller flyging. |
| Bygg | Kjør `node --check web/app.js`, `node --check tools/record.mjs` og `.venv/bin/python tools/build.py --pages`. Sjekk inn oppdatert `site/` sammen med kildekoden. Verifiser at nytt bygg gir samme resultat. |

Bruk `?fps` til å finne flaskehalser. Måleren venter aktivt på grafikkortet, så mål også vanlige bildeintervaller uten måleren. Opptaksverktøyet lager sammenlignbare bilder, men måler ikke ytelse i sanntid.

## Tekniske referanser

- [KitAlps](https://kitalps.vercel.app/) og [den undersøkte shaderkoden](https://kitalps.vercel.app/assets/index-CN2HOmpK.js) viser materialer i flere skalaer, plassering av ur og overgangen mellom trær og skogdekke.
- Open Snow beskriver [berg og snø](https://github.com/EduardoFazolo/open-snow/blob/ba1a510267c4354222913285ff77849ae04bade4/src/terrain-view.js#L181-L223), [trær](https://github.com/EduardoFazolo/open-snow/blob/ba1a510267c4354222913285ff77849ae04bade4/docs/TREES.md) og [egne flater for stup](https://github.com/EduardoFazolo/open-snow/blob/ba1a510267c4354222913285ff77849ae04bade4/docs/WALLS.md). Vi kan implementere prinsippene i Fjells eksisterende WebGL-kode.
