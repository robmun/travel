# Travelmap Robert

- `index.html`: de pagina (opmaak, code en het ontgrendelscherm).
- De data is versleuteld. In deze (openbare) repo staan alleen `data.enc` en `keys.json`.
  De leesbare `data.js` staat in `.gitignore` en mag NOOIT gecommit worden.
  Ook persoonlijke data (plekken, reizen, `MANUAL`) hoort in `data.js`, niet in `index.html`.
- Werken met de data: `tools/travelcrypt.py` met de wachtwoordzin in `TRAVEL_PW`
  (vraag die aan Robert, schrijf hem nergens op in de repo).
  - Data bijwerken: `decrypt` → `data.js` aanpassen → `encrypt`.
  - Wachtwoordzin wijzigen: `passwd NIEUW`. Hoofdsleutel vervangen: `rotate NIEUW` (onthouden sleutels vervallen).
- Deellinks staan in een APARTE repo `robmun/travel-shares` (map `s/`), zodat het token in de browser
  nooit de site kan aanpassen. Robert maakt ze met de knop in de pagina (fine-grained token, alleen
  travel-shares, Contents read/write, 90 dagen). Elke deellink is een eigen versleutelde kopie van
  (een deel van) de data (`s/<id>.enc`, sleutel alleen in de link) + `s/<id>.json` met vervaldatum en
  `meta` (label + deelsleutel, versleuteld met de hoofdsleutel). Nooit de hoofdsleutel in een deellink.
  Viewers lezen via raw.githubusercontent.com. Verlopen links: opgeruimd door de pagina zelf en door de
  workflow in travel-shares (met keepalive tegen uitschakelen na 60 dagen).
- Bibliotheken en kaartbeelden staan zelf in `lib/` en `img/`; beide pagina's hebben een CSP die
  alleen de eigen site, GitHub (API/raw), Google Fonts en kaarttegels (Esri, PDOK, OpenFreeMap) toestaat.
  Geen externe scripts toevoegen; nieuwe bronnen ook in de CSP zetten.
- Kaartinstellingen (⚙ onder Weergave, opgeslagen in localStorage `tm-settings`): kaartstijl
  OpenFreeMap (standaard, MapLibre CSP-build + `lib/ofm-*.json` met Nederlandse namen; valt bij storing
  automatisch terug op Esri) of Esri (klassiek); PDOK-luchtfoto's binnen Nederland bij Satelliet; weer aan/uit.
  "Terug naar de oude instellingen" zet alles op Esri, geen luchtfoto, geen weer.
- Herstelpunt: branch `herstelpunt-26.12.7` = versie vóór OpenFreeMap/PDOK/weer.
- Weer: `tools/weather.py` haalt per reisdag het weer op bij Open-Meteo (archief) en zet `const WEATHER`
  in data.js (daarna `encrypt`). Nooit live vanuit de browser ophalen (privacy).
- `globe.html`: 3D-wereldbol (three.js 0.160 via jsdelivr), gebruikt dezelfde sleutel (`tm-key`) en `data.enc`.
  Ondergronden: kaart (world-atlas 50m + `geo-lakes-rivers.json`, Natural Earth, publiek domein),
  satelliet en nacht (NASA-beelden uit het three-globe-pakket op jsdelivr). Bevat geen persoonlijke data.
  Link vanuit de travelmap krijgt `?v=VERSION` tegen oude cache; `index.html?zoek=Naam` opent een zoekopdracht.
- Versienummer staat in `index.html` als `const VERSION = "JJ.MM.N"`.
  Verhoog het bij elke wijziging: JJ = jaar, MM = maand, N = volgnummer binnen die maand
  (begint weer bij 1 in een nieuwe maand). Bijvoorbeeld 26.10.1 → 26.10.2 → 26.11.1.
- De datum "Foto's t/m" wordt automatisch berekend uit de laatste fotodatum in de data.
