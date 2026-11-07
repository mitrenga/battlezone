#!/usr/bin/env node
/**
 * rendersounds — every sound of the board (app/soundBoard.js: the POKEY
 * effects of the ROM's sequencer tables, the discrete shell and explosion)
 * as 16-bit WAV files, for the A/B against MAME by ear (BZ-M7): the same
 * code renders them in the browser, so what is heard here is what the
 * game plays, before the user's volume.
 *
 * usage: node tools/rendersounds.mjs [--rate 44100] [--out tools/sounds] [name ...]
 *
 * Prints a table of the files: name, seconds, peak; the names are the
 * keys of SoundBoard.SAMPLES. The engine and the missile's buzz are live
 * scores of the oscillator handler and are not rendered here.
 */
import '../app/svision/tools/nodeEnv.mjs';   // must come first: the import headers read window.srcVersion
import fs from 'node:fs';
import path from 'node:path';

const { SoundBoard } = await import('../app/soundBoard.js');

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(name);
  return at >= 0 && at+1 < args.length ? args[at+1] : fallback;
};
const rate = parseInt(option('--rate', '44100'), 10);
const out = path.resolve(root, option('--out', 'tools/sounds'));
const names = args.filter((a, i) => !a.startsWith('--') && (i == 0 || !['--rate', '--out'].includes(args[i-1])));

const tables = JSON.parse(fs.readFileSync(path.join(root, 'data', 'tables.json'), 'utf8')).tables;
if (!tables.soundData) {
  console.log('data/tables.json has no sound tables: run node tools/rom2tables.mjs');
  process.exit(2);
}
const board = new SoundBoard(tables);
const wanted = names.length ? names : Object.keys(SoundBoard.SAMPLES);
fs.mkdirSync(out, {recursive: true});
for (const name of wanted) {
  if (!(name in SoundBoard.SAMPLES)) {
    console.log(`unknown sound: ${name} (${Object.keys(SoundBoard.SAMPLES).join(', ')})`);
    process.exit(2);
  }
  const sample = board.render(name, rate);
  let peak = 0;
  for (let i = 0; i < sample.samples.length; i++) {
    peak = Math.max(peak, Math.abs(sample.samples[i]));
  }
  const file = path.join(out, name+'.wav');
  fs.writeFileSync(file, sample.toWAV(16));
  console.log(`${name.padEnd(18)} ${sample.duration.toFixed(3).padStart(6)} s  peak ${peak.toFixed(3)}  ${path.relative(process.cwd(), file)}`);
}
