#!/usr/bin/env node
/**
 * matchvectors — compares a frame of the remake with a dump of the
 * original's vector RAM (the acceptance test of BZ-M3 and BZ-M4,
 * METHODOLOGY: match). The dump is the 4 KiB of `$2000-$2FFF` as MAME's
 * debugger saves it (`save vram.bin,2000,1000` while the game is stopped
 * in a frame); it is run through the same AVG interpreter the game draws
 * with, over the ROM set of sources/rom/bzone, from AVG address 0 (word 0
 * is the JMPL to the active buffer), and the segments it produces are
 * matched against ours.
 *
 * Ours come one of two ways: from a state file (`state.json`, the fields
 * of Battlefield.emptyState(): the heading, the view list, the HUD —
 * describing what the dump shows), or from the game itself run headless
 * for N ticks with a scripted input (`--script inputs.json`: `{seed,
 * ticks, steps: [[ticks, {left, right, fire}], ...]}`), which is the
 * BZ-M4 criterion — the display list after N ticks with a given input
 * against MAME's.
 *
 * A segment matches when both of its ends lie within `tolerance` units of
 * the other's (either direction) and the intensities agree; the report is
 * the number of segments on each side and the number left unmatched, the
 * exit code that number.
 *
 * usage: node tools/matchvectors.mjs <vram.bin> [state.json] [--script inputs.json] [--tolerance 1] [--svg out.svg] [-v]
 *        node tools/matchvectors.mjs --dump-only <vram.bin> --svg out.svg   only draw the dump
 */
import '../app/svision/tools/nodeEnv.mjs';
import fs from 'node:fs';
import path from 'node:path';

const { AVG } = await import('../app/svision/js/platform/vector/atari/avg.js');
const { VectorDisplayList } = await import('../app/svision/js/platform/vector/vectorDisplayList.js');
const { Battlefield } = await import('../app/battlefield.js');
const { GameWorker } = await import('../app/gameWorker.js');

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i+1] : def; };
const valued = ['--tolerance', '--svg', '--script'];
const files = args.filter((a, i) => !a.startsWith('-') && !valued.includes(args[i-1]));
if (files.length == 0) {
  console.error('usage: node tools/matchvectors.mjs <vram.bin> [state.json] [--script inputs.json] [--tolerance 1] [--svg out.svg] [-v]');
  process.exit(2);
}
const tolerance = parseFloat(opt('--tolerance', '1'));
const verbose = args.includes('-v');

// -------------------------------------------------- the dump through the AVG
const spec = JSON.parse(fs.readFileSync(path.join(root, 'tools/rom2vectors.spec.json'), 'utf8'));
const memory = new Uint8Array(0x10000);
for (const rom of spec.roms) {
  memory.set(fs.readFileSync(path.join(root, 'tools', spec.romDir, rom.file)), parseInt(rom.address, 16));
}
const dump = fs.readFileSync(files[0]);
memory.set(dump.subarray(0, 0x1000), 0x2000);
const avg = new AVG((a) => memory[0x2000+(a & 0x1FFF)]);
avg.run(0);
const reference = avg.segments;
console.log(`dump: ${dump.length} bytes, ${avg.steps} AVG instructions, ${reference.length} segments, ${avg.windows.length} window changes${avg.halted ? '' : ', NO HALT'}`);

// ------------------------------------------------------------ our frame
let ours = [];
if (!args.includes('--dump-only')) {
  const json = (file) => JSON.parse(fs.readFileSync(path.join(root, 'data', file+'.json'), 'utf8'));
  const data = {background: json('background'), hud: json('hud'), font: json('font'), shapes: json('shapes'), tables: json('tables')};
  const scriptFile = opt('--script', false);
  if (scriptFile) {
    const script = JSON.parse(fs.readFileSync(scriptFile, 'utf8'));
    let last = null;
    const worker = new GameWorker((msg) => { if (msg.id == 'frame') last = msg; });
    worker.handleMessage({id: 'init', seed: script.seed || 0xC0DE, data: data, attract: !!script.attract, hiScore: script.hiScore || 0, dip: script.dip, headless: true});
    const steps = (script.steps || []).slice();
    let remaining = steps.length ? steps[0][0] : 0;
    for (let tick = 0; tick < script.ticks; tick++) {
      if (steps.length && remaining == 0) {
        steps.shift();
        remaining = steps.length ? steps[0][0] : 0;
      }
      let levers = {left: 0, right: 0, fire: false};
      if (steps.length) {
        levers = Object.assign(levers, steps[0][1]);
        remaining--;
      }
      worker.handleMessage({id: 'levers', left: levers.left, right: levers.right, fire: levers.fire});
      worker.handleMessage({id: 'tick'});
    }
    ours = GameWorker.unpack(last.segments);
    console.log(`game: ${script.ticks} ticks, seed ${script.seed || 0xC0DE}, ${ours.length} segments`);
  } else {
    const battlefield = new Battlefield(data);
    const state = files[1] ? Object.assign(Battlefield.emptyState(), JSON.parse(fs.readFileSync(files[1], 'utf8'))) : Battlefield.emptyState();
    ours = battlefield.frame(state);
  }

  const same = (a, b) => {
    const near = (x1, y1, x2, y2) => Math.abs(x1-x2) <= tolerance && Math.abs(y1-y2) <= tolerance;
    return a.intensity == b.intensity && ((near(a.x1, a.y1, b.x1, b.y1) && near(a.x2, a.y2, b.x2, b.y2)) || (near(a.x1, a.y1, b.x2, b.y2) && near(a.x2, a.y2, b.x1, b.y1)));
  };
  const used = new Array(ours.length).fill(false);
  let unmatched = 0;
  reference.forEach((r, i) => {
    const j = ours.findIndex((o, k) => !used[k] && same(r, o));
    if (j < 0) {
      unmatched++;
      if (verbose) console.log(`  dump only: #${i} (${r.x1},${r.y1})-(${r.x2},${r.y2}) i${r.intensity}`);
    } else {
      used[j] = true;
    }
  });
  ours.forEach((o, k) => {
    if (!used[k]) {
      unmatched++;
      if (verbose) console.log(`  ours only: #${k} (${o.x1.toFixed(1)},${o.y1.toFixed(1)})-(${o.x2.toFixed(1)},${o.y2.toFixed(1)}) i${o.intensity}`);
    }
  });
  console.log(`matchvectors: dump ${reference.length} segments, ours ${ours.length}, ${unmatched} unmatched (tolerance ${tolerance})`);
  process.exitCode = unmatched;
}

// ------------------------------------------------------------- a look
const svgFile = opt('--svg', false);
if (svgFile) {
  const list = new VectorDisplayList();
  AVG.appendTo(list, reference, 512, 384, {color: '#40ff40', strokeWidth: 1.5});
  AVG.appendTo(list, ours, 512, 384, {color: '#ff4040', strokeWidth: 1});
  fs.writeFileSync(svgFile, list.toSVG({width: 1024, height: 768, background: '#000000'}));
  console.log(`${svgFile}: the dump green, ours red`);
}
