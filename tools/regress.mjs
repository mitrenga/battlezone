#!/usr/bin/env node
/**
 * regress — the fingerprints of the screens (METHODOLOGY: regress, not
 * match — there is no original to sit on, only yesterday's build).
 *
 * Each screen is built under Node on the stand-in application of the
 * vector platform (svision/tools/headlessApp.mjs), drawn once through the
 * headless layout, and its markup — the SVG elements the browser layout
 * would put into the <svg>, one per line — is compared with the reference
 * in tools/regress/<screen>.svg. The report is the number of elements and
 * the number of lines that differ; the exit code is the total of the
 * differences.
 *
 * Screens: `menu` (MenuModel); `logo` (BootModel: frame 96 of the logo
 * sequence of the attract, the logo half way up over the horizon with the
 * copyright); the game screens run the worker's program
 * headless (GameWorker, seed $C0DE, the ROM data in data/) for a number
 * of ticks with a scripted input and draw the last frame through
 * MainModel: `scene` (the first frame of a game), `drive` (64 ticks:
 * forward, a pivot, forward — the world moves, BZ-M4), `debris` (tick 30:
 * the first enemy shot at tick 15, its pieces in the air, score 1 000)
 * and `battle` (tick 328: the second tank has just killed the player —
 * the crack, the bounce, BZ-M5); the BZ-M6 screens start from a state the
 * script's `setup` puts the game into (there is no script short enough to
 * reach them by play): `missile` (the idle timeout brings a missile at
 * tick 1, tick 40: it has swooped in low), `supertank` (the sixth missile
 * has come and gone: a supertank ahead, tick 24), `saucer` (2 000 points,
 * a saucer put ahead and shot at tick 1: dying bright at tick 24, score
 * 7 000), `volcano` (heading $60: the crater in view, its rocks at tick
 * 40), `initials` (7 000 points and the last life lost: the initials
 * screen at tick 40 after the lever and a typed letter, "BZ-") and
 * `table` (the same with a player name: the high score table with the
 * new entry). The scripts are in SCRIPTS below.
 *
 * Two more fingerprints are text, not markup (BZ-M7): `sounds` is the log
 * of the sounds the frames of the `battle` script start (tick and names,
 * the engine only when its rev changes), `samples` is every sample the
 * sound board renders (app/soundBoard.js: the POKEY sequencer over the ROM
 * tables, the discrete shell and explosion) at 44 100 Hz as its length,
 * its peak and a hash of the 16-bit PCM — deterministic, so a change in
 * the board, the chip or the sequencer shows up as a difference.
 *
 * usage: node tools/regress.mjs [screen ...]        compare with the references
 *        node tools/regress.mjs --update [screen]   rewrite the reference(s)
 *        node tools/regress.mjs --print screen      print the markup
 *        node tools/regress.mjs --svg screen        print a stand-alone SVG document (rsvg-convert makes a PNG)
 *        node tools/regress.mjs --state screen      print the frame state of a game screen (JSON)
 */
import '../app/svision/tools/nodeEnv.mjs';   // must come first: the import headers read window.srcVersion
import fs from 'node:fs';
import path from 'node:path';

const { headlessVectorApp } = await import('../app/svision/tools/headlessApp.mjs');
const { appPlatform } = await import('../app/appPlatform.js');
const { AtariVectorFont } = await import('../app/svision/js/platform/vector/atari/atariVectorFont.js');
const { MenuModel } = await import('../app/menuModel.js');
const { BootModel } = await import('../app/bootModel.js');
const { MainModel } = await import('../app/mainModel.js');
const { GameWorker } = await import('../app/gameWorker.js');
const { SoundBoard } = await import('../app/soundBoard.js');

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const args = process.argv.slice(2);
const flags = args.filter((a) => a.startsWith('--'));
let screens = args.filter((a) => !a.startsWith('--') && a != '-v');
if (screens.length == 0) {
  screens = ['menu', 'logo', 'scene', 'drive', 'debris', 'battle', 'missile', 'supertank', 'saucer', 'volcano', 'initials', 'table', 'sounds', 'samples'];
}
const TEXT_SCREENS = ['sounds', 'samples'];
const LOGO_FRAME = 96;                // the frame of the `logo` screen

const json = (file) => JSON.parse(fs.readFileSync(path.join(root, 'data', file+'.json'), 'utf8'));
const data = {global: json('global'), background: json('background'), hud: json('hud'), font: json('font'), shapes: json('shapes'), tables: json('tables')};

/**
 * The input scripts of the game screens: `[ticks, {left, right, fire,
 * letter}]` steps, the levers -1/0/1, `letter` a key typed at the step's
 * first tick; `setup(game)` puts the game into a state before the first
 * tick, `playerName` is the name the game is told.
 */
const lastLife = (game) => { game.units[0].colflg = 0x20; game.crack = 2; game.lives = 0; game.gover = 1; };
const saucerAhead = (game) => { game.saucer = 1; game.saucerZ = game.units[0].z+0x1800; game.saucerX = game.units[0].x; game.stimer = 60; game.sincZ = 0; game.sincX = 0; };
const SCRIPTS = {
  scene: {ticks: 1, steps: []},
  drive: {ticks: 64, steps: [[24, {left: 1, right: 1}], [16, {left: 1, right: -1}], [24, {left: 1, right: 1}]]},
  debris: {ticks: 30, steps: [[1, {left: 1, right: -1}], [1, {fire: true}], [28, {}]]},
  battle: {ticks: 328, steps: [[1, {left: 1, right: -1}], [1, {fire: true}], [326, {}]]},
  missile: {ticks: 40, steps: [], setup: (game) => { game.timeout = 3; game.frame = 0xFF; }},
  supertank: {ticks: 24, steps: [], setup: (game) => { game.missileCount = 5; game.createTank(); }},
  saucer: {ticks: 24, steps: [[1, {}], [1, {fire: true}], [22, {}]], setup: (game) => { game.units[0].hitsLo = 0x02; saucerAhead(game); }},
  volcano: {ticks: 40, steps: [], setup: (game) => { game.units[0].angle = 0x60; }},
  initials: {ticks: 40, steps: [[20, {}], [5, {right: 1}], [5, {}], [1, {fire: true}], [3, {}], [1, {letter: 'Z'}], [5, {}]], setup: (game) => { game.units[0].hitsLo = 0x07; lastLife(game); }},
  table: {ticks: 40, steps: [], playerName: 'PLAYER', setup: (game) => { game.units[0].hitsLo = 0x07; lastLife(game); }}
};

/**
 * The application as GameApp sets it up, minus the browser; the font of the
 * menu is AtariVectorFont as in the game.
 */
function makeApp() {
  return headlessVectorApp(appPlatform(), 1024, 768, {
    version: '0000.00.00',            // fixed: the fingerprint must not move with the version
    title: 'BATTLEZONE',
    copyright: '© 2026 L. MITRENGA, CC BY-NC-SA 4.0',
    playerName: 'PLAYER',
    hiScore: 12340,
    devModeName: false,
    globalData: data.global,
    fonts: {vector: new AtariVectorFont()},
    gameData: () => data,
    gameSeed: () => 0xC0DE
  });
} // makeApp

/**
 * Runs the game headless through a script and returns the last frame message.
 * @param {Object} script
 * @returns {Object}
 */
function runGame(script, log) {
  let last = null;
  const worker = new GameWorker((msg) => {
    if (msg.id == 'frame') {
      last = msg;
      if (log && msg.sounds.length) {
        log.push({tick: msg.tick, sounds: msg.sounds});
      }
    }
  });
  worker.handleMessage({id: 'init', seed: 0xC0DE, data: data, attract: false, hiScore: 12340, headless: true, playerName: script.playerName || '', setup: script.setup});
  let levers = {left: 0, right: 0, fire: false};
  let tick = 0;
  const steps = script.steps.slice();
  let remaining = steps.length ? steps[0][0] : 0;
  while (tick < script.ticks) {
    if (steps.length && remaining == 0) {
      steps.shift();
      remaining = steps.length ? steps[0][0] : 0;
    }
    if (steps.length) {
      levers = Object.assign({left: 0, right: 0, fire: false}, steps[0][1]);
      if (steps[0][1].letter && remaining == steps[0][0]) {
        worker.handleMessage({id: 'letter', key: steps[0][1].letter});
      }
      remaining--;
    } else {
      levers = {left: 0, right: 0, fire: false};
    }
    worker.handleMessage({id: 'levers', left: levers.left, right: levers.right, fire: levers.fire});
    worker.handleMessage({id: 'tick'});
    tick++;
  }
  return last;
} // runGame

/**
 * One frame of a screen as markup lines.
 */
function render(screen) {
  const app = makeApp();
  let model, frame = null;
  if (screen == 'menu') {
    model = new MenuModel(app, 0);
    app.model = model;
    model.init();
  } else if (screen == 'logo') {
    model = new BootModel(app);
    app.model = model;
    model.init();
    model.resizeModel();
    model.loopModel(0);                 // the first frame sets the clock of the sequence
    model.loopModel(LOGO_FRAME*GameWorker.TICK_MS+1);
    return {app: app, markup: app.layout.markup(), frame: null};
  } else {
    frame = runGame(SCRIPTS[screen]);
    model = new MainModel(app, false);
    app.model = model;
    model.startWorker = () => {};       // no worker under Node: the frame is handed over below
    model.init();
    model.frame = frame;
  }
  model.resizeModel();                // fits the 1024x768 desktop into the pretended element and draws
  model.loopModel(16);                // one frame, as the browser would draw it
  return {app: app, markup: app.layout.markup(), frame: frame};
} // render

/**
 * The log of the sounds of the `battle` script as lines: the tick and the
 * names, the engine only as `engine high` / `engine low` when it changes.
 * @returns {string[]}
 */
function soundsLines() {
  const log = [];
  runGame(SCRIPTS.battle, log);
  const lines = [];
  let engine = '';
  log.forEach((entry) => {
    const names = entry.sounds.filter((n) => n != 'engineHigh' && n != 'engineLow');
    const rev = entry.sounds.includes('engineHigh') ? 'engine high' : (entry.sounds.includes('engineLow') ? 'engine low' : '');
    if (rev && rev != engine) {
      engine = rev;
      names.unshift(rev);
    }
    if (names.length) {
      lines.push(`${entry.tick} ${names.join(' ')}`);
    }
  });
  return lines;
} // soundsLines

/**
 * Every sample of the sound board at 44 100 Hz: name, samples, peak and an
 * FNV-1a hash of the 16-bit PCM.
 * @returns {string[]}
 */
function samplesLines() {
  const board = new SoundBoard(data.tables.tables);
  const all = board.renderAll(44100);
  return Object.keys(all).map((name) => {
    const s = all[name];
    const pcm = s.toSigned16();
    let hash = 0x811C9DC5;
    let peak = 0;
    for (let i = 0; i < pcm.length; i++) {
      hash = Math.imul(hash ^ pcm[i], 0x01000193) >>> 0;
    }
    for (let i = 0; i < s.samples.length; i++) {
      const a = Math.abs(s.samples[i]);
      if (a > peak) {
        peak = a;
      }
    }
    return `${name} ${s.samples.length} ${peak.toFixed(4)} ${hash.toString(16).padStart(8, '0')}`;
  });
} // samplesLines

let total = 0;
for (const screen of screens) {
  if (screen != 'menu' && screen != 'logo' && !SCRIPTS[screen] && !TEXT_SCREENS.includes(screen)) {
    console.log(`unknown screen: ${screen}`);
    process.exit(2);
  }
  const text = TEXT_SCREENS.includes(screen);
  const referenceFile = path.join(root, 'tools/regress', screen+(text ? '.txt' : '.svg'));
  let r, lines;
  if (text) {
    lines = screen == 'sounds' ? soundsLines() : samplesLines();
    r = {markup: lines.join('\n'), frame: null, app: null};
  } else {
    r = render(screen);
    lines = r.markup.split('\n');
  }

  if (flags.includes('--svg')) {
    process.stdout.write(text ? r.markup+'\n' : r.app.layout.toSVG());
    continue;
  }
  if (flags.includes('--print')) {
    process.stdout.write(r.markup+'\n');
    continue;
  }
  if (flags.includes('--state')) {
    process.stdout.write(JSON.stringify(r.frame ? r.frame.state : null, null, 1)+'\n');
    continue;
  }
  if (flags.includes('--update')) {
    fs.mkdirSync(path.dirname(referenceFile), {recursive: true});
    fs.writeFileSync(referenceFile, r.markup+'\n');
    console.log(`${screen}: ${lines.length} ${text ? 'lines' : 'elements'}, reference written to ${path.relative(root, referenceFile)}`);
    continue;
  }
  if (!fs.existsSync(referenceFile)) {
    console.log(`${screen}: ${lines.length} ${text ? 'lines' : 'elements'}, no reference (${path.relative(root, referenceFile)}) — run with --update`);
    total++;
    continue;
  }
  const reference = fs.readFileSync(referenceFile, 'utf8').replace(/\n$/, '').split('\n');
  let differences = Math.abs(lines.length-reference.length);
  const n = Math.min(lines.length, reference.length);
  for (let i = 0; i < n; i++) {
    if (lines[i] !== reference[i]) {
      differences++;
      if (args.includes('-v')) {
        console.log(`  DIFF line ${i+1}:\n    expected ${reference[i]}\n    got      ${lines[i]}`);
      }
    }
  }
  console.log(`${screen}: ${lines.length} ${text ? 'lines' : 'elements'}, ${differences} differences`);
  total += differences;
}
process.exit(total);
