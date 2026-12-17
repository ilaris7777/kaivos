# Tasapainotus ja pelattavuus 0.42

Lähtötilanne: julkaisu 0.41 (84426b6), SAVE_VERSION 25, GEN_VERSION 7, 905 testiä. Tallennusversio ei muutu: tilan rakenne pysyy samana.

## Mitä mitattiin

- **Talousbotti** `tools/econ-bot.mjs`: 30 siementä × 6 botin persoonaa, kartat Manner (koodi 3) ja Saaristo (koodi 2). Botti sai uudet rivit:
  - arkkurahan osuus 30 minuutin ja tunnin kohdalla, holvien osuus siitä
  - kaivoksen oma raha
  - tapahtumamalli (`--EVENTS=1`): botti kävelee käynnissä olevaan tapahtumaan, pelaa 6 min, kaivaa 80 % teema-arvosta tason oikean suunnitelman mukaan (`themeCells`), myy bonuksella ja avaa palkintoarkun
  - holvirahan kerroin `VAULT_MUL` mitä-jos-kokeisiin
  
  Oletuksena tapahtumat ovat pois päältä, jotta K7-hyväksyntätaulukko pysyy vertailukelpoisena.
- **Tapahtumien kannattavuus**, `/tmp/evratio.mjs`: tapahtuman tuotto (40 siemenen kaikki tapahtumat) jaettuna kotikaivoksen tulolla, joka menetetään tapahtumassa vietettynä aikana (7 min × botin mediaanitulo sillä hetkellä).
- **Rahanielu**: kaikkien päivityslinjojen yhteishinta (`upgradeTable`).
- **Syvyyskäyrä**: GEN 7 -kaivokset (640 × 400 m, 4 siementä, kaikki avattu), ilman vyöhykkeitä ja kaikilla viidellä vyöhykkeellä. Mitattiin, miten kunkin harvinaisuuden solut jakautuvat syvyyksille.
- **Ilmasto**: `data/heat.js`-käyrä syvyyden mukaan.
- **Pakollisten mineraalien sääntö**: `tools/mapv2-sim.mjs`.

## Löydökset (ennen muutoksia)

| Mittari | Manner | Saaristo |
|---|---|---|
| Raha 1 h, ei tapahtumia | 25 639 $ | 15 374 $ (−40 %) |
| josta arkkuja | 13 077 $ (52 %) | 3 300 $ (21 %) |
| josta holveja (hylätty kaivos) | 9 167 $ | 0 $ |
| Kaivoksen oma raha 1 h | 13 040 $ | 12 047 $ (−8 %) |
| Arkkujen osuus 30 min | 56 % | 0 % |
| Raha 1 h, tapahtumia jahtaava botti | 35 228 $ | 32 581 $ |
| Tapahtumien osuus 1 h | **61 %** | **86 %** |
| Raha 3 h, ei tapahtumia | 192 963 $ | 140 211 $ (−27 %) |

1. **Saariston ja Mantereen ero johtuu lähes kokonaan arkuista.** Kaivoksen oma tulo tunnin kohdalla on lähes sama (−8 %). Mantereella hylättyjä kaivoksia on 9,4 ja muinaisia karttoja 14,3 tuhatta kuljettavaa ruutua kohti. Saaristossa vastaavat luvut ovat 4,8 ja 6,3, ja maata on alkuun vähemmän. Tiheydet tulevat jäädytetyistä generaattoreista (mapv2.js / islands.js).
2. **Arkut olivat liian hallitsevia Mantereella**: 52 % ensimmäisen tunnin rahasta ja 56 % puolen tunnin kohdalla. Yksi holvi oli noin 4 800 $, mikä vastaa 19 minuutin tuloa 30 minuutin kohdalla. Holvit selittivät myös Mantereen p10/mediaani-hylkäyksen (0,68): tulos riippui paljon siitä, osuiko holvi lähelle.
3. **Tapahtumat olivat alussa ylivoimaisia.** Tapahtuma tuottaa noin 6,4 k$ riippumatta siitä, missä vaiheessa peliä ollaan (teema 2,5–5 k$ × 1,5 bonus + palkinto 1,9–2,6 k$). Ensimmäisessä 20 minuutin jaksossa se on **8 kertaa** se tulo, jonka pelaaja menettää käyttämällä ajan tapahtumaan. Toisessa jaksossa kerroin on 3,5 ja tunnin jälkeen noin 1. Tapahtumat alkavat heti jaksosta 0, joten uusi pelaaja voisi rahoittaa alkunsa lähes pelkillä tapahtumilla.
4. **Rahanielu riittää**, joten aiempi huoli rahan kasautumisesta on vanhentunut:
   - Päivityslinjojen hinnat yhteensä ovat noin **9,1 M$**: päälinjat 6,05 M$, työkalulinjat 2,98 M$ ja Mestaripaja 99 k$.
   - Lisäksi työkalut ja mittarit maksavat 44,5 k$.
   - Päälinjojen tasot 16–20 maksavat noin 115 k$, tasot 21–30 noin 537 k$ ja tasot 31–50 noin 5,4 M$.
   - Botti on ansainnut 3 tunnissa noin 180 k$ ja tienaa silloin noin 1 400 $/min. Nielua riittää siis kymmeniksi tunneiksi.
   - Mestaripaja (Timanttikärki yhteensä 48 k$) ja kiila (800 $ + linjat 74 k$) mahtuvat käyrälle eivätkä nouse päätuloksi, koska ne ovat kuluja eivätkä tuloja.
5. **Syvyyskäyrä toimii periaatteella "harvinaisempi = syvemmällä".** Yli 50 metrin syvyydellä on:

   | Harvinaisuus | Osuus yli 50 m:n solusta | Keskisyvyys |
   |---|---|---|
   | Common | 10,6 % | 200 m |
   | Uncommon | 5,6 % | 226 m |
   | Rare | 0,3 % | 262 m |
   | Epic | 0 % | 244 m |
   | Legendary | 0 % | 280 m |

   Poikkeuksia ovat biomien pintamineraalit: suotammi (54 % alle 60 m:n), opaali (aavikon 30–120 m:n vyöhyke) ja tunturien scheeliitti (17 %). Ne ovat teemoja, eivät vikoja.

   Karttakasvatukset ovat pieniä. GEN 6+ -kokoelmabonus on enintään +25 % määrää (COLLECTION.cap 0,25).
6. **Ilmasto hidastaa reilusti.**
   - Kotikaivoksessa on kuuma taso L1 100 m:ssä, L3 200 m:ssä (työkalu 0,25× täydellä mittarilla, mittari täyttyy 25 s:ssa) ja L5 400 m:ssä (0,09×, 10 s).
   - Tulivuorivyöhyke on noin 1,33 kertaa kuumempi.
   - Suojavarusteita saa vain kartalta: arkuista, varustekätköistä ja kiertävältä kauppiaalta. Kaupassa niitä ei myydä.
   - Ei muutoksia.
7. **Repusta ei voinut pudottaa tavaroita.** Puun myyntiä ei voi edelleenkään (sopimus: "wood & rope never sold"); se jätettiin ennalleen.

## Muutokset

1. **Tapahtumien alkuramppi** (`EVENT.RAMP = [0.25, 0.4, 0.6]`, `js/map/data/events.js`). Kolmen ensimmäisen 20 minuutin jakson eli ensimmäisen pelitunnin tapahtumat ovat pienempiä. Kerroin pienentää tason teemamineraaleja (`themeCells` / `generateEvent({ scale })`) ja palkintoarkun rahaa (`lootFor({ scale })`).
   - Jakson 3 tapahtumat ovat täysikokoisia.
   - Jalokivet ja varusteet eivät muutu.
   - Kerroin johdetaan peliajan jaksosta, joten se on deterministinen eikä riipu tallennuksesta. Moninpelissä kaikki asiakkaat näkevät saman.
   - `scale = 1` tuottaa tavulleen saman tason kuin ennen, joten EVENT_GEN_VERSION pysyy arvossa 1.
   - Karttakortti kertoo: "Pelin ensimmäiset tapahtumat ovat pienempiä: tämä on 25 % täydestä".

   Tuoton suhde menetettyyn kotikaivoksen tuloon:

   | Jakso (peliaika) | Manner ennen → jälkeen | Saaristo ennen → jälkeen |
   |---|---|---|
   | 0 (0–20 min) | 8,1 → **2,0** | 7,5 → **1,9** |
   | 1 (20–40 min) | 3,5 → **1,4** | 3,9 → **1,6** |
   | 2 (40–60 min) | 1,8 → **1,1** | 2,0 → **1,2** |
   | 3+ | 1,1 / 0,9 / 0,7 (ennallaan) | 1,3 / 1,1 / 0,9 (ennallaan) |

   Tapahtuma kannattaa siis edelleen alussa, noin 1,5–2-kertaisesti, mutta ei enää 4–8-kertaisesti.

2. **Holvin raha 2 000–6 000 → 1 200–3 600 $** (×0,6) ennen etäisyys- ja laatukertoimia (`TREASURE.abandoned`, `js/mine/data/features.js`). Kaukaiset holvit maksavat edelleen enemmän: 36 ruudun päässä ×2. Jalokivet, 25 %:n reliikkimahdollisuus ja T3-varuste ≥ 16 ruudun päästä pysyvät ennallaan.

3. **Pudota-nappi** jokaisella reppurivillä (`dropItem`, `dropNeedsConfirm`; `js/mine/model/backpack.js` ja `js/mine/ui/inventory.js`).
   - Täytekivi (graniitti, kalkkikivi, multa jne.) ja alle 50 $:n pinot putoavat heti.
   - Arvokkaampi pino kysyy varmistuksen: nappi muuttuu 3 sekunnin ajaksi muotoon "Varmasti?".
   - Pudotettu tavara häviää. Kaivokseen ei synny kasaa, eikä tilan rakenne muutu.

### Botti ennen → jälkeen (30 siementä)

| | Manner ennen | Manner jälkeen | Saaristo ennen | Saaristo jälkeen |
|---|---|---|---|---|
| Raha 1 h (ei tapahtumia) | 25 639 | 22 396 | 15 374 | 14 731 |
| Saaristo / Manner 1 h | | | 0,60 | **0,66** |
| Arkkujen osuus 1 h | 52 % | **43 %** | 21 % | 19 % |
| Holvit 1 h | 9 167 | 5 340 | 0 | 0 |
| Raha 3 h (ei tapahtumia) | 192 963 | 179 221 | 140 211 | 128 534 |
| Raha 1 h, tapahtumajahtaaja | 35 228 | 20 350 | 32 581 | 16 169 |
| Tapahtumien osuus 1 h, jahtaaja | 61 % | 43 % | 86 % | 74 % |
| p10 / mediaani 1 h (ei tapahtumia) | 0,68 | 0,65 | 0,76 | 0,76 |

- Tapahtumajahtaajan osuus on yhä suuri. Syy on botin lyhytnäköinen sääntö: se pelaa jokaisen tapahtuman, jonka tuotto ylittää hetkellisen tulon. Samalla jää kaivamatta päivitysmineraaleja, joten botin oma kaivostulo putoaa noin puoleen (13 k → 5,7 k).
- Kolmen tunnin rahassa jahtaaja häviää botille, joka ei pelaa tapahtumia (154 k vs. 179 k Mantereella). Kunnollinen pelaaja ei siis jahtaa kaikkea.
- Tuottosuhdetaulukko on tässä luotettavampi mittari.
- K7-hyväksynnässä Mantereen p10/mediaani-hylkäys (0,68 → 0,65) on vanha. Sen aiheuttaa holvien ja muinaisten karttojen tiheyden vaihtelu jäädytetyssä generaattorissa.
- Saariston kaikki K7-rivit ovat ennallaan: ensimmäinen silta on varaa rakentaa noin 22,8 min kohdalla ja rakennetaan noin 34,3 min kohdalla, ja Harvinainen löytyy 100 %:lla.

## Mitä jätettiin ennalleen ja miksi

- **Siltojen hinta (1 500 × 1,4^n)**: mitä-jos-kokeissa hinta ×0,7 tai ×0,5 ei muuttanut tunnin tai kolmen tunnin rahaa (14 731 → 14 731 / 128 534 → 128 615). Botti rakentaa sillan vasta, kun saari on käyty läpi, joten raha ei ole pullonkaula. Hinnan lasku vain siirtäisi kohtaa, jolloin ensimmäiseen siltaan on varaa, ulos K7-ikkunasta (×0,7 → 19,8 min).
- **Aarrekammion raha** (muinainen kartta): se skaalautuu jo syvyyden mukaan (50 m → noin 3,3 k$, 150 m → noin 10 k$) ja on siten sidottu edistymiseen.
- **Mineraalikätköt** (450–4 800 $ annosta kohti, 1–6-tasoiset): ne ovat harvinaisia (3–4 tuhatta ruutua kohti) ja kertakäyttöisiä, eivätkä ne nousseet päätuloksi.
- **Syvyyskäyrä, ilmasto ja kasvatukset**: ne toteuttavat jo käyttäjän toiveet, ks. löydökset 5–6. Syvyyskäyrää ei voisi muuttaa ilman uutta generaattoriversiota.
- **Puun myynti**: sopimuksen mukaan puu on rakennusmateriaali. Pudota-nappi ratkaisee tilaongelman.
- **Täytekiven automaattinen ohitus**: graniittia tarvitaan päivityksiin (Hakun teho porras 1). Kytkin myös muuttaisi asetusten rakennetta. Pudota-nappi on kevyempi korjaus.

## Suositukset seuraavaan generaattori- tai karttaversioon (jäädytetyt tiedostot)

1. **Saariston aarteet:** nosta hylätyn kaivoksen ja muinaisen kartan tiheys saaristossa lähemmäs Mantereen tasoa kuljettavaa ruutua kohti (nyt 4,8 vs. 9,4 ja 6,3 vs. 14,3 tuhatta kohti), tai takaa yksi hylätty kaivos renkaalle 1–2. Tämä poistaisi suurimman osan jäljellä olevasta erosta (−34 % tunnin kohdalla), koska kaivosten tulot ovat jo lähes samat.
2. **Saariston 3 tunnin tulo** (1 121 vs. 1 380 $/min, −19 %): selvitä uudessa saaristoversiossa, johtuuko ero biomipaikkojen myöhäisyydestä (ensimmäinen biomi noin 49 min vs. noin 39 min) vai suonten kertoimesta.
3. **Mantereen tunnin rahan hajonta** (p10/mediaani 0,65): tasaa holvien ja muinaisten karttojen sijoittelu lähietäisyydellä (d 8–14), esimerkiksi enintään yksi kumpaakin renkaalla ja vähintään yksi d ≤ 16.
4. **Botti:** tapahtumapäätökseen kannattaisi lisätä päivitysmineraalien menetys, jolloin "jahtaaja"-luvut olisivat realistisempia.

## Tarkistukset

- `node --test tests/*.test.js`: 911 testiä läpi (905 + 6 uutta, `tests/balance042.test.js`). Kaksi tarkoituksellista fixture-päivitystä:
  - gear7 SNAP2: holvin raha 5 000 → 3 000, samat arvonnat
  - phase5c11: `eventLevelArgs` sisältää nyt kentän `scale`
- `tools/mapv2-sim.mjs`: tarvittavia mineraaleja 53, rikkomuksia 0.
- Selainsavutesti (Playwright, kaivos.test, `/tmp/smoke/smoke42.cjs`):
  - Graniitti putosi yhdellä klikkauksella.
  - Kulta (165 $) vaati kaksi klikkausta.
  - Jakson 0 tapahtuman kortissa näkyy "25 %".
  - Konsolivirheitä ei ollut.
