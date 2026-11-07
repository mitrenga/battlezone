#!/usr/bin/env node
/**
 * rom2tables — extracts the game tables of Battlezone from the ROM set into
 * data/tables.json: the sine table, the arctangent table, the 21 obstacles,
 * the debris velocities, the collision radii, the bonus and missile
 * thresholds. The spec (rom2tables.spec.json) says where each table is
 * and how it is typed; this only reads bytes. The game logic
 * (app/game.js, app/trig.js) uses nothing but this file for the numbers
 * of the original — no table is retyped by hand.
 *
 * usage: node tools/rom2tables.mjs [tools/rom2tables.spec.json]
 */
import fs from 'node:fs';
import path from 'node:path';

const specFile = process.argv[2] || path.join(path.dirname(new URL(import.meta.url).pathname), 'rom2tables.spec.json');
const specDir = path.dirname(path.resolve(specFile));
const spec = JSON.parse(fs.readFileSync(specFile, 'utf8'));
const hex = (s) => parseInt(s, 16);

const memory = new Uint8Array(0x10000);
for (const rom of spec.roms) {
  memory.set(fs.readFileSync(path.join(specDir, spec.romDir, rom.file)), hex(rom.address));
}

const readers = {
  uint8: (a) => memory[a],
  int8: (a) => (memory[a] << 24) >> 24,
  uint16: (a) => memory[a] | (memory[a+1] << 8),
  int16: (a) => ((memory[a] | (memory[a+1] << 8)) << 16) >> 16
};
const sizes = {uint8: 1, int8: 1, uint16: 2, int16: 2};

const out = {note: spec.note, tables: {}};
for (const name of Object.keys(spec.tables)) {
  const t = spec.tables[name];
  const values = [];
  let a = hex(t.address);
  for (let i = 0; i < t.count; i++, a += sizes[t.type]) {
    values.push(readers[t.type](a));
  }
  out.tables[name] = {address: '0x'+t.address.toLowerCase(), note: t.note, values: values};
}

// the obstacles as records, the way the game walks them (type, facing, z, x)
const types = out.tables.obstacleTypes.values;
const obstacles = [];
for (let i = 0; i < 21; i++) {
  if (types[i*2] == 0xFF) {
    break;
  }
  obstacles.push({type: types[i*2], angle: types[i*2+1], z: out.tables.obstacleZ.values[i], x: out.tables.obstacleX.values[i]});
}
out.obstacles = obstacles;

const outFile = path.join(specDir, spec.output);
fs.writeFileSync(outFile, JSON.stringify(out));
console.log(`${path.relative(process.cwd(), outFile)}: ${Object.keys(out.tables).length} tables, ${obstacles.length} obstacles`);
