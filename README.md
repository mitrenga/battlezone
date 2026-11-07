# battlezone

A remake of **Battlezone** (Atari, 1980) for the browser, on the
[svision](https://github.com/mitrenga/svision) library and its vector (SVG)
platform: the first-person tank battle drawn as lines of the original's
shapes through a model of the Analog Vector Generator, the world projected
by an integer model of the math box, and the game a routine-by-routine port
of the original program run in a worker at the machine's frame rate, under
the cabinet's red and green cellophane.

**Work in progress** (2026-11): the game plays — the obstacles, the enemy
tank with the original's AI, the supertank, the missile, the saucer, the
volcano, shells, collisions, the radar, the cracked windshield, the end of
the game with the initials and the high score table as on the machine, and
the sound of the board (POKEY effects and the discrete circuits). Settings,
an installable web app and the match against the vector RAM of MAME are
still to come. Not deployed yet.

## Running

`index.php` through `app/svision/php/main.php`: copy
`config/config.php.sample` to `config/config.php`; with `$devMode = true`
the sources in `app/` are served as they are, for a deploy build a bundle
with `svtool build` (`app/svision/tools/svtool help`). `app/svision` is a
symlink to a checkout of svision next to this project. The database
(`config/createDB.sql`) is optional: without it the high score is 0 and
the hall of fame is empty.

Controls: W/S and I/K are the two levers, the arrows the simplified scheme
(forward, back, turn), Space fires, Escape leaves; a gamepad's cross and
buttons do the same; on a touch screen the halves of the picture are the
levers and the red strip fires. N mutes the sound.

The ROMs and the original sources the remake was made from are not in the
repository. `data/` holds the shapes, the font, the pictures and the tables
converted from the ROM by the tools in `tools/`, `stl/` the enemies' shapes
as printable wireframes; `tools/regress.mjs` keeps fingerprints of the
screens and the sounds.

## Licence

CC BY-NC-SA 4.0 — see [LICENSE.md](LICENSE.md).
