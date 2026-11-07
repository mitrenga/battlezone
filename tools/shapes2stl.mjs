#!/usr/bin/env node
/**
 * shapes2stl — the vector shapes of the ROM (data/shapes.json, the output
 * of rom2vectors) as STL solids for printing: the tank, the supertank, the
 * missile, the saucer, or any shape by name.
 *
 * usage: node tools/shapes2stl.mjs [--out stl] [--scale 0.05] [--rod 0.2]
 *                                  [--xz 0.5] [--ascii] [model|shape ...]
 *
 * Phase 1 (2026-09-16): a wireframe — every vertex is a small cube and every
 * `draw` of the drawing code a square rod between two vertices. No faces
 * yet; the `dot` commands (the missile's exhaust splashes) are skipped.
 *
 * Units: the ROM stores Y x4 and X/Z x8 (doubled for the math box), so
 * X and Z are halved (--xz 0.5) to get the same units as Y; --scale then
 * turns those units into millimetres (0.05 -> the slow tank is ~57 mm
 * long). --rod is the half-width of a rod / cube in millimetres: 0.2 makes
 * hairlines 0.4 mm wide, one extrusion of a common nozzle.
 * A model may add edges of its own (MODELS, third element; none so far).
 *
 * Axes: STL x = ROM X (left), y = ROM Z (ahead), z = ROM Y (up), so the
 * model stands on the print bed the way it stands on the battlefield.
 *
 * The shape helpers (MODELS, shape, edgesOf) are exported for tools/makeicon.mjs.
 *
 * Models are compositions the game draws at one origin (game.js
 * `rotate()`): the slow tank = body + rear and front treads (phase 0) +
 * the radar antenna at the hinge (the body's last vertex); the supertank,
 * the missile and the saucer are single shapes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHAPES = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/shapes.json'), 'utf8')).shapes;

/**
 * The printable models: parts = [shape name, offset {z, x, y} in ROM units,
 * extra edges [a, b] the ROM does not draw but the solid needs].
 */
export const MODELS = {
  tank: [
    ['slowTank'],
    ['rearTread0'],
    ['frontTread0'],
    ['radarAntenna', hinge('slowTank')]
  ],
  supertank: [['supertank']],   // the barrel's missing edge is patched in rom2vectors (notes 10.26)
  missile: [['missile']],
  saucer: [['saucer']]
};

/** The hinge of the antenna: the body's last vertex, Z/X only (the antenna's Y is its own). */
function hinge(name) {
  const v = shape(name).vertices.at(-1);
  return { z: v.z, x: v.x, y: 0 };
}

export function shape(name) {
  const s = SHAPES.find(s => s.name === name);
  if (!s) throw new Error(`unknown shape ${name}`);
  return s;
}

/**
 * Walks the drawing code: `centreMove`/`move` set the pen, `draw` adds an
 * edge from the pen to the vertex, `dot` a point.
 * @returns {{edges: number[][], dots: number[]}} vertex indices; edges deduplicated
 */
export function edgesOf(s) {
  const seen = new Set();
  const edges = [];
  const dots = [];
  let pen = 0;
  for (const c of s.code) {
    switch (c.cmdName) {
      case 'centreMove':
      case 'move':
        pen = c.vertex;
        break;
      case 'draw': {
        const a = Math.min(pen, c.vertex), b = Math.max(pen, c.vertex);
        if (a !== b && !seen.has(a * 64 + b)) {
          seen.add(a * 64 + b);
          edges.push([pen, c.vertex]);
        }
        pen = c.vertex;
        break;
      }
      case 'dot':
        dots.push(c.vertex);
        break;
    }
  }
  return { edges, dots };
}

// --- geometry ---------------------------------------------------------------

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => Math.hypot(a[0], a[1], a[2]);
const norm = a => mul(a, 1 / len(a));

/**
 * A box from its 8 corners: p[0..3] the near cap (counter-clockwise seen
 * from outside the cap), p[4..7] the far cap (same order, shifted along the
 * axis). Emits 12 triangles with outward normals.
 */
function box(p, tris) {
  const quad = (a, b, c, d) => { tris.push([p[a], p[b], p[c]]); tris.push([p[a], p[c], p[d]]); };
  quad(0, 3, 2, 1);     // near cap (faces backwards)
  quad(4, 5, 6, 7);     // far cap
  quad(0, 1, 5, 4);
  quad(1, 2, 6, 5);
  quad(2, 3, 7, 6);
  quad(3, 0, 4, 7);
}

/** A square rod of half-width r from a to b. */
function rod(a, b, r, tris) {
  const axis = norm(sub(b, a));
  const ref = Math.abs(axis[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const u = mul(norm(cross(axis, ref)), r);
  const v = mul(norm(cross(axis, u)), r);
  const cap = c => [add(add(c, u), v), add(sub(c, u), v), sub(sub(c, u), v), sub(add(c, u), v)];
  // the near cap seen from outside (looking along +axis from behind) is the reverse of the far cap
  const near = cap(a), far = cap(b);
  box([...near, ...far], tris);
}

/** A cube of half-width r centred at c. */
function cube(c, r, tris) {
  rod(sub(c, [0, 0, r]), add(c, [0, 0, r]), r, tris);
}

// --- STL --------------------------------------------------------------------

function normalOf([a, b, c]) {
  const n = cross(sub(b, a), sub(c, a));
  const l = len(n);
  return l > 0 ? mul(n, 1 / l) : [0, 0, 0];
}

function stlBinary(tris, name) {
  const buf = Buffer.alloc(84 + tris.length * 50);
  buf.write(name.slice(0, 79), 0, 'latin1');
  buf.writeUInt32LE(tris.length, 80);
  let o = 84;
  for (const t of tris) {
    for (const f of [normalOf(t), ...t]) {
      for (const x of f) { buf.writeFloatLE(x, o); o += 4; }
    }
    buf.writeUInt16LE(0, o); o += 2;
  }
  return buf;
}

function stlAscii(tris, name) {
  const v = p => p.map(x => x.toFixed(4)).join(' ');
  const out = [`solid ${name}`];
  for (const t of tris) {
    out.push(`  facet normal ${v(normalOf(t))}`, '    outer loop');
    for (const p of t) out.push(`      vertex ${v(p)}`);
    out.push('    endloop', '  endfacet');
  }
  out.push(`endsolid ${name}`, '');
  return out.join('\n');
}

// --- main -------------------------------------------------------------------
// (only when run as a script; tools/makeicon.mjs imports the shape helpers above)

function parseArgs(argv) {
  const opt = { out: 'stl', scale: 0.05, rod: 0.2, xz: 0.5, ascii: false, names: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out') opt.out = argv[++i];
    else if (a === '--scale') opt.scale = Number(argv[++i]);
    else if (a === '--rod') opt.rod = Number(argv[++i]);
    else if (a === '--xz') opt.xz = Number(argv[++i]);
    else if (a === '--ascii') opt.ascii = true;
    else if (a.startsWith('--')) throw new Error(`unknown option ${a}`);
    else opt.names.push(a);
  }
  return opt;
}

/** ROM vertex + offset -> STL millimetres. */
function toStl(v, off, opt) {
  return [(v.x + off.x) * opt.xz * opt.scale, (v.z + off.z) * opt.xz * opt.scale, (v.y + off.y) * opt.scale];
}

function build(parts, opt) {
  const tris = [];
  let nVertices = 0, nEdges = 0;
  for (const [name, off, extra = []] of parts) {
    const s = shape(name);
    const pts = s.vertices.map(v => toStl(v, off || { z: 0, x: 0, y: 0 }, opt));
    const edges = edgesOf(s).edges.concat(extra);
    const used = new Set(edges.flat());
    for (const i of used) cube(pts[i], opt.rod, tris);
    for (const [a, b] of edges) rod(pts[a], pts[b], opt.rod, tris);
    nVertices += used.size;
    nEdges += edges.length;
  }
  return { tris, nVertices, nEdges };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
const opt = parseArgs(process.argv.slice(2));
const names = opt.names.length ? opt.names : Object.keys(MODELS);
const outDir = path.resolve(ROOT, opt.out);
fs.mkdirSync(outDir, { recursive: true });

console.log('model'.padEnd(16), 'vertices'.padStart(8), 'edges'.padStart(6), 'triangles'.padStart(9), '  size mm (x y z)');
for (const name of names) {
  const parts = MODELS[name] || [[name]];
  const { tris, nVertices, nEdges } = build(parts, opt);
  const file = path.join(outDir, `${name}.stl`);
  fs.writeFileSync(file, opt.ascii ? stlAscii(tris, name) : stlBinary(tris, name));
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const t of tris) for (const p of t) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
  const size = hi.map((h, k) => (h - lo[k]).toFixed(1)).join(' x ');
  console.log(name.padEnd(16), String(nVertices).padStart(8), String(nEdges).padStart(6), String(tris.length).padStart(9), '  ' + size);
}
}
