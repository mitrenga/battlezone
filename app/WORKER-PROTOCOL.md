# Protokol model ↔ worker (R-007, tvar z princeofpersia)

Worker je `app/gameWorker.js` slepený za běhu z ES modulů (`svision/js/moduleWorker.js`:
seznam v `MainModel.WORKER_SOURCES`, tytéž soubory v `config/compile.json`
`standalone`). Stejná třída `GameWorker` se importuje pod Node do nástrojů
(`tools/regress.mjs`, `tools/matchvectors.mjs`) — bez časovače, snímek po
snímku přes `tick`.

Tick = **1 herní snímek originálu = 16 NMI = 16·12·4096/12 096 000 s ≈ 65,0 ms**
(notes 1; pevný krok, akumulátor podle `performance.now()`, po probuzení
záložky se nedohání víc než 8 snímků). Obraz se posílá po každé dávce ticků
(poslední snímek); `tick` v headless režimu ho pošle vždy, i se stavem.

## model → worker

| zpráva | význam |
|---|---|
| `{id:'init', seed, data, attract, hiScore, hiScores?, playerName?, dip?, headless?, setup?}` | `seed` = seed mulberry32 (`GameWorker.seededSource`, bajtový zdroj náhody za POKEY RANDOM, notes 9.9; sopka má druhý proud z téhož seedu, `Game.volcano`); `data` = `{background, hud, font, shapes, tables}` z `data/*.json`; `attract` = demo s autopilotem; `hiScores` = `[{score, name}]` síň slávy serveru (tabulka HS stroje, doplněná na 10 položek výchozím seznamem z ROM), bez ní jen `hiScore`; `playerName` = jméno hráče (prázdné = při kvalifikaci se zadávají iniciály); `dip` = DSW0 (výchozí tovární `$15`); `headless` = bez hodin, jen `tick`; `setup(game)` = jen nástroje, stav před prvním tikem. Hra začíná hned (`Game.start`) |
| `{id:'controls', action, value}` | stav jedné akce: `leftForward/leftBack/rightForward/rightBack` (páky), `forward/back/left/right` (zjednodušené schéma, worker je skládá do poloh pák podle `MTAB` pozpátku, notes 8.2), `fire` |
| `{id:'levers', left, right, fire}` | přímo polohy pák −1/0/1 a tlačítko (dotykové slidery, nástroje); přebíjí `controls` |
| `{id:'letter', key}` | obrazovka iniciál: písmeno/číslice z klávesnice nastaví aktuální písmeno, `'Enter'` ho potvrdí jako fire (zkratka remaku; pravá páka a fire fungují jako na stroji) |
| `{id:'pause'}` / `{id:'continue'}` | hodiny běží, snímky ne |
| `{id:'reset'}` | zastaví a zahodí hru |
| `{id:'tick'}` | headless: přesně jeden snímek + `frame` |

## worker → model

| zpráva | význam |
|---|---|
| `{id:'frame', tick, score, lives, gameOver, screen, initials, sounds[], notify[], segments: Float32Array, state?}` | `segments` = úsečky snímku po pěticích `x1, y1, x2, y2, intensity` v jednotkách AVG (střed (0,0), y nahoru; `GameWorker.unpack`), model je dá `AVG.appendTo`; `sounds` = jména zvuků, které snímek spustil (notes 7; `MainModel.playSounds` je mapuje na sběrnice `audioManager.js`): `ping`, `warning`, `life`, `1812` (POKEY kan. 2, resp. oba), `boing` (kan. 1, nepodmíněně), `blocked` (kan. 1, smyčka „merp", jen je-li kanál volný; posílá se každý snímek nárazu), `shellPlayer`/`shellEnemy` (diskrétní výstřel hlasitý/tichý), `explosionLoud`/`explosionSoft` (`$FF` hlasitá / `$70` tichá), `engineHigh`/`engineLow` (každý snímek: bit otáček motoru), `missile:N` (hlasitost bzučení rakety 0–15, jen když nepřítel je raketa), `saucer` (smyčka kan. 1, talíř v pohledu), `disint` (smyčka, talíř zhasíná) / `disintHit` (nepodmíněně, zásah talíře), `explosionMissile` (`$FF` tichá, raketa zabila hráče), `explosionSaucer` (`$A0`), `engineOff` (konec hry: stroj je v attractu, motor zhasne); v attractu (i po konci hry) hra zvuky neposílá, kromě obrazovky iniciál (notes 7.4); `screen` = `'game'` / `'initials'` / `'table'`, `initials` = `{letters, index}` na obrazovce iniciál; `notify` = zprávy níže, které worker po snímku pošle; `state` jen headless: celý stav snímku pro `Battlefield` (`heading`, `bounce`, `objects` = seznam v pohledu, `crack`, `crosshair`, `radar`, `messages`, …) |
| `{id:'gameOver', score, name, qualified}` | po prasklinách poslední smrti (`CKSCOR`): `name` = jméno hráče (model skóre hned uloží), `false` = skóre se kvalifikovalo a stroj se ptá na iniciály; `qualified` = dostalo se do tabulky. Hra běží dál jako demo stroje (GAME OVER, pak tabulka) |
| `{id:'initials', name}` | iniciály zadané (nebo timeout 1 024 snímků); model uloží skóre s nimi |
| `{id:'gameOverDone'}` | tabulka HS dohrála (127 snímků): worker přestal tikat, model se vrátí do menu |

Plán dalších zpráv: `inputScript` v `init` (testFlight, R-009).
