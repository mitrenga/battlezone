#!/usr/bin/env node
/**
 * makeicon — images/app-icon.svg from the supertank of the ROM: the same
 * edges as stl/supertank.stl (tools/shapes2stl.mjs), seen from the front
 * right and a little above, drawn as green lines (the game's green,
 * appPlatform.js) on dark grey. The PNG set is then rasterized with
 * `cd images && ../app/svision/tools/make-app-icons`.
 *
 * usage: node tools/makeicon.mjs [--yaw 38] [--pitch 22] [--fov 40]
 *                                [--stroke 12] [--fill 0.82] [--dy -0.1] [--out images/app-icon.svg]
 *
 * --yaw: degrees the tank is turned from facing the camera (0 = front on,
 * 90 = side on); --pitch: degrees of the camera above the horizontal;
 * --fov: vertical field of view in degrees (0 = orthographic); --stroke:
 * line width in the 1024 px canvas; --fill: the model's extent as a
 * fraction of the canvas; --dy: vertical shift as a fraction of the canvas
 * (negative = up).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODELS, shape, edgesOf } from './shapes2stl.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SIZE = 1024;
const BACKGROUND = '#525252';
const GREEN = '#20ff20';

const opt = { yaw: 38, pitch: 22, fov: 40, stroke: 12, fill: 0.82, dy: -0.1, out: 'images/app-icon.svg' };
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const key = argv[i].replace(/^--/, '');
  if (!(key in opt)) throw new Error(`unknown option ${argv[i]}`);
  opt[key] = key === 'out' ? argv[++i] : Number(argv[++i]);
}

// the model: ROM units, X/Z halved like the STL; x right, y up, z ahead (the barrel points to +z)
const segments = [];
for (const [name, off] of MODELS.supertank) {
  const s = shape(name);
  const o = off || { z: 0, x: 0, y: 0 };
  const pts = s.vertices.map(v => [(v.x + o.x) / 2, v.y + o.y, (v.z + o.z) / 2]);
  for (const [a, b] of edgesOf(s).edges) segments.push([pts[a], pts[b]]);
}

// the camera: turn the tank by yaw around y (its front swings to the camera's right),
// tilt by pitch around x (the camera above), then look along -z
const rad = d => d * Math.PI / 180;
const cy = Math.cos(rad(opt.yaw)), sy = Math.sin(rad(opt.yaw));
const cp = Math.cos(rad(opt.pitch)), sp = Math.sin(rad(opt.pitch));
function view([x, y, z]) {
  const vx = x * cy + z * sy;
  const vz = -x * sy + z * cy;                      // ahead of the tank now toward +vz ... the camera is on +z
  const vy = y * cp - vz * sp;
  const vd = y * sp + vz * cp;                      // depth toward the camera
  return [vx, vy, vd];
}
const pts3 = segments.flat().map(view);
const centre = [0, 1, 2].map(k => (Math.min(...pts3.map(p => p[k])) + Math.max(...pts3.map(p => p[k]))) / 2);
const radius = Math.max(...pts3.map(p => Math.hypot(p[0] - centre[0], p[1] - centre[1], p[2] - centre[2])));

// perspective: the camera at distance D on +depth, focal length so that the sphere of the model fills `fill`
const D = opt.fov > 0 ? radius / Math.sin(rad(opt.fov) / 2) : Infinity;
function project([x, y, d]) {
  const k = opt.fov > 0 ? D / (D - (d - centre[2])) : 1;
  return [(x - centre[0]) * k, (y - centre[1]) * k];
}
const pts2 = pts3.map(project);
const ext = Math.max(...pts2.map(p => Math.max(Math.abs(p[0]), Math.abs(p[1]))));
const scale = (SIZE * opt.fill / 2) / ext;
const sx = x => (SIZE / 2 + x * scale).toFixed(1);
const sy2 = y => (SIZE / 2 + SIZE * opt.dy - y * scale).toFixed(1);

const lines = [];
for (let i = 0; i < pts2.length; i += 2) {
  const [a, b] = [pts2[i], pts2[i + 1]];
  lines.push(`    <line x1="${sx(a[0])}" y1="${sy2(a[1])}" x2="${sx(b[0])}" y2="${sy2(b[1])}"/>`);
}
const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">
  <!-- tools/makeicon.mjs: the supertank of the ROM (MAC:TR7TBL/TR7OBJ), yaw ${opt.yaw}, pitch ${opt.pitch}, fov ${opt.fov}, dy ${opt.dy} -->
  <rect width="${SIZE}" height="${SIZE}" fill="${BACKGROUND}"/>
  <g stroke="${GREEN}" stroke-width="${opt.stroke}" stroke-linecap="round" stroke-linejoin="round" fill="none">
${lines.join('\n')}
  </g>
</svg>
`;
const target = path.resolve(ROOT, opt.out);
fs.writeFileSync(target, svg);
console.log(`${path.relative(process.cwd(), target)}: ${lines.length} lines, yaw ${opt.yaw}, pitch ${opt.pitch}, fov ${opt.fov}`);
