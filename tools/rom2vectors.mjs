#!/usr/bin/env node
/**
 * rom2vectors — extracts the vector data of Battlezone from the ROM set into
 * JSON: the background (horizon, the eight mountain segments), the HUD
 * pieces (crosshairs, radar ring, tank icon, cracks, shot explosion), the
 * font (glyphs as strokes in the AbstractVectorFont format) and the 44 object
 * shapes (vertex tables and drawing code). The AVG subroutines are run
 * through the same interpreter the game draws with
 * (svision platform/vector/atari/avg.js), so what lands in the JSON is what
 * the vector generator would have drawn — in screen units at scale B = 1,
 * relative to the beam position at the call.
 *
 * usage: node tools/rom2vectors.mjs [tools/rom2vectors.spec.json]
 *
 * The spec: the ROM files and where they load, and the addresses of every
 * table (all from sources/docs/disasm_notes.md 4-6 and the disassembly).
 */
import '../app/svision/tools/nodeEnv.mjs';
import fs from 'node:fs';
import path from 'node:path';

const { AVG } = await import('../app/svision/js/platform/vector/atari/avg.js');

const specFile = process.argv[2] || path.join(path.dirname(new URL(import.meta.url).pathname), 'rom2vectors.spec.json');
const specDir = path.dirname(path.resolve(specFile));
const spec = JSON.parse(fs.readFileSync(specFile, 'utf8'));
const hex = (s) => parseInt(s, 16);

// ------------------------------------------------------------- the memory
const memory = new Uint8Array(0x10000);
for (const rom of spec.roms) {
  const data = fs.readFileSync(path.join(specDir, spec.romDir, rom.file));
  memory.set(data, hex(rom.address));
}
const AVG_BASE = hex(spec.avgBase);                   // CPU address of AVG address 0
const avg = () => new AVG((a) => memory[AVG_BASE+(a & 0x1FFF)]);
const word = (a) => memory[a] | (memory[a+1] << 8);
const int16 = (a) => { const v = word(a); return v & 0x8000 ? v-0x10000 : v; };

/**
 * Runs one AVG subroutine at a CPU address from the origin and returns its
 * segments and where the beam ended.
 */
function subroutine(cpuAddress, scaleB) {
  const a = avg();
  a.scaleB = scaleB === undefined ? 1 : scaleB;
  a.run(cpuAddress-AVG_BASE);
  return {segments: a.segments.map(round), end: {x: r3(a.x), y: r3(a.y)}, steps: a.steps};
} // subroutine

const r3 = (v) => Math.round(v*1000)/1000;
const round = (s) => ({x1: r3(s.x1), y1: r3(s.y1), x2: r3(s.x2), y2: r3(s.y2), intensity: s.intensity});

const out = {};

// ----------------------------------------------------------- background
{
  const b = spec.background;
  const horizon = subroutine(hex(b.horizon));
  const table = hex(b.mountainsTable);
  const mountains = [];
  for (let i = 0; i < 8; i++) {
    const w = word(table+i*2);                        // JSRL
    const target = AVG_BASE+(w & 0x1FFF)*2;
    mountains.push(Object.assign({address: '0x'+target.toString(16)}, subroutine(target)));
  }
  out[b.output] = {
    note: 'Horizon and the eight mountain segments (disasm_notes 5): each segment advances the beam by +512, 8 x 512 = 4096 = 360 degrees. Segments are in screen units (scale B=1) relative to the beam at the call; y up.',
    horizon: horizon,
    mountains: mountains
  };
}

// ------------------------------------------------------------------ HUD
{
  const h = spec.hud;
  const hud = {note: 'HUD pieces (disasm_notes 6), screen units at B=1 relative to the beam at the call, y up. Positions of the texts and the radar centre come from the notes.', pieces: {}};
  for (const name of Object.keys(h.pieces)) {
    const p = h.pieces[name];
    if (p.table) {
      const parts = [];
      for (let i = 0; i < p.count; i++) {
        const w = word(hex(p.table)+i*2);
        const target = AVG_BASE+(w & 0x1FFF)*2;
        parts.push(Object.assign({address: '0x'+target.toString(16)}, subroutine(target, p.scaleB)));
      }
      hud.pieces[name] = {note: p.note, parts: parts};
    } else {
      hud.pieces[name] = Object.assign({note: p.note}, subroutine(hex(p.address), p.scaleB));
    }
  }
  hud.layout = h.layout;
  out[h.output] = hud;
}

// ----------------------------------------------------------------- font
{
  const f = spec.font;
  const table = hex(f.table);
  const glyphs = {};
  const raw = {};
  f.codes.forEach((ch, i) => {
    const w = word(table+i*2);
    const target = AVG_BASE+(w & 0x1FFF)*2;
    const g = subroutine(target);
    raw[ch] = {address: '0x'+target.toString(16), segments: g.segments, end: g.end};
    if (ch in glyphs) {
      return;                                          // '0' = 'O', '5' = 'S', two spaces: the first wins
    }
    // AbstractVectorFont glyph: strokes on a grid y down, 0 = top of a capital
    glyphs[ch] = {strokes: g.segments.map((s) => [s.x1, f.cellHeight-s.y1, s.x2, f.cellHeight-s.y2])};
  });
  out[f.output] = {
    note: 'The ROM font (disasm_notes 6): glyph subroutines at '+f.table+', cell '+f.cellWidth+'x'+f.cellHeight+', advance '+f.advance+', drawn with SVEC at intensity 12. Strokes are one segment each, in the AbstractVectorFont grid (y down, baseline at cellHeight).',
    metrics: {width: f.cellWidth, height: f.cellHeight, advance: f.advance, descent: 0},
    intensity: 12,
    glyphs: glyphs,
    raw: raw
  };
}

// --------------------------------------------------------------- shapes
{
  const s = spec.shapes;
  const vertexTable = hex(s.vertexTable), codeTable = hex(s.codeTable);
  const shapes = [];
  for (let i = 0; i < s.count; i++) {
    const va = word(vertexTable+i*2), ca = word(codeTable+i*2);
    const shape = {type: i, name: s.names[i] || '', vertices: [], code: [], vertexAddress: '0x'+va.toString(16), codeAddress: '0x'+ca.toString(16)};
    if (s.empty.indexOf(i) >= 0) {
      shape.name = '(empty)';
      shapes.push(shape);
      continue;
    }
    // byte 0 is the offset of the end of the table: 1 + 6 x vertices
    const count = (memory[va]-1)/6;
    if (count != Math.floor(count)) throw new Error('shape '+i+': odd table length '+memory[va]);
    for (let v = 0; v < count; v++) {
      const a = va+1+v*6;
      shape.vertices.push({z: int16(a), x: int16(a+2), y: int16(a+4)});     // ROM order Z, X, Y (notes 3.4 B.4)
    }
    for (let a = ca; ; a++) {
      const b = memory[a];
      if (b == 0xFF) break;
      const cmd = b & 7, vertex = b >> 3;
      const entry = {cmd: cmd, cmdName: s.commands[cmd]};
      if (cmd == 1) {
        entry.intensity = b >> 4;                      // SBRITE: the intensity nibble
      } else {
        entry.vertex = vertex;
      }
      shape.code.push(entry);
      if (shape.code.length > 400) throw new Error('shape '+i+': code without end');
    }
    shapes.push(shape);
  }
  // the patches: drawing commands the ROM lacks (notes 10.26); inserted before the code entry `at`
  for (const p of s.patches || []) {
    const shape = shapes[p.shape];
    const code = p.code.map(([name, vertex]) => ({cmd: s.commands.indexOf(name), cmdName: name, vertex: vertex}));
    if (code.some(e => e.cmd < 0 || e.vertex >= shape.vertices.length)) throw new Error('patch of shape '+p.shape+': bad command or vertex');
    shape.code.splice(p.at, 0, ...code);
    shape.patched = p.note;
  }
  out[s.output] = {
    note: 'The 44 object shapes (disasm_notes 4): vertex tables (byte 0 = 1 + 6 x count, then int16 in ROM order Z, X, Y; values as stored — .NWORD stores value x4, and X/Z are kept doubled for the math box) and the drawing code (byte VVVVVCCC: vertex index, command).',
    commands: s.commands,
    shapes: shapes
  };
}

// ----------------------------------------------------------------- write
for (const file of Object.keys(out)) {
  const target = path.join(specDir, file);
  fs.mkdirSync(path.dirname(target), {recursive: true});
  fs.writeFileSync(target, JSON.stringify(out[file], null, 1)+'\n');
  const o = out[file];
  const summary = o.mountains ? `${o.mountains.length} mountain segments, ${o.mountains.reduce((n, m) => n+m.segments.length, 0)+o.horizon.segments.length} segments`
    : o.pieces ? `${Object.keys(o.pieces).length} pieces`
    : o.glyphs ? `${Object.keys(o.glyphs).length} glyphs`
    : `${o.shapes.length} shapes, ${o.shapes.reduce((n, x) => n+x.vertices.length, 0)} vertices`;
  console.log(`${path.relative(process.cwd(), target)}: ${summary}`);
}
