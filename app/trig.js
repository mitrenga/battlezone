// begin code

/**
 * The trigonometry of the 6502 program (sources/docs/disasm_notes.md 3.2):
 * the 65-word first-quadrant sine table of the ROM (data/tables.json,
 * `rom2tables`), the 8-bit `SIN`/`COS` with the quadrant folding of
 * `MAC:SIN1`, the 9-bit `SINXTR`/`COSXTR` that interpolate one extra
 * division (`XTRAP`), and the arctangent of `MAC:TRACK` through the
 * math box's divide and the 256-byte `ARCTAN` table. Every value is an
 * int16 or a byte the way the program held it; nothing is a float.
 *
 * Angles: 8 bits = a turn (256), 0 looks along +Z, +X is to the left,
 * the angle grows to the left (notes 3.1).
 */
export class Trig {

  /**
   * @param {Object} tables - `data/tables.json` as rom2tables wrote it.
   */
  constructor(tables) {
    this.sinTable = tables.tables.sin.values;      // 65 x uint16, 32768*sin(n*90/64)
    this.arctan = tables.tables.arctan.values;     // 256 bytes, 0..$20
  } // constructor

  /** Wraps to a signed 16-bit value. */
  static int16(v) {
    return (v << 16) >> 16;
  } // int16

  /** Wraps to a signed 8-bit value. */
  static int8(v) {
    return (v << 24) >> 24;
  } // int8

  /**
   * `MAC:SIN1` — the sine of an angle in 0..$7F (the first half turn).
   * @param {number} a - 0..127
   * @returns {number} int16
   */
  sinHalf(a) {
    if (a >= 0x41) {
      a = ((a ^ 0x7F)+1) & 0xFF;                   // sin(90 + a) = sin(90 - a)
    }
    return Trig.int16(this.sinTable[a]);
  } // sinHalf

  /**
   * `MAC:SIN` — the sine of an 8-bit angle, 1.15.
   * @param {number} a - 0..255
   * @returns {number} int16
   */
  sin(a) {
    a &= 0xFF;
    if (a & 0x80) {
      return Trig.int16(-this.sinHalf(a & 0x7F));
    }
    return this.sinHalf(a);
  } // sin

  /**
   * `MAC:COS` — cos(a) = sin(a + $40).
   * @param {number} a - 0..255
   * @returns {number} int16
   */
  cos(a) {
    return this.sin((a+0x40) & 0xFF);
  } // cos

  /**
   * `MAC:XTRAP` — half way between f(a) and f(a + 1) when the extra
   * division bit is set: f(a) + ((f(a + 1) - f(a)) >> 1), 16-bit.
   */
  extrapolate(f, a, division) {
    var v = f.call(this, a);
    if (!(division & 1)) {
      return v;
    }
    var next = f.call(this, (a+1) & 0xFF);
    var diff = Trig.int16(next-v) >> 1;            // arithmetic: CMP #$80 / ROR / ROR
    return Trig.int16(v+diff);
  } // extrapolate

  /**
   * `MAC:SINXTR` — the 9-bit sine: the angle's high byte and its extra bit.
   * @param {number} a - 0..255
   * @param {number} division - 0 or 1 (bit 7 of LANGLE)
   * @returns {number} int16
   */
  sin9(a, division) {
    return this.extrapolate(this.sin, a & 0xFF, division);
  } // sin9

  /**
   * `MAC:COSXTR` — the 9-bit cosine.
   * @param {number} a
   * @param {number} division
   * @returns {number} int16
   */
  cos9(a, division) {
    return this.extrapolate(this.cos, a & 0xFF, division);
  } // cos9

  /**
   * `MAC:TRACK` — the 8-bit angle from a unit at (fromZ, fromX) to a point
   * at (toZ, toX): the octant from the absolute differences, the ratio of
   * the smaller to the larger through the math box (N = 10, so the
   * quotient is 1024·min/max and its top byte after >> 2 indexes the
   * table), the arctangent table, the quadrant fix-up of `TTAB`. Equal
   * differences give exactly 45 degrees ($20).
   * @param {MathBox} mb - The math box (its N must be 10, as the game keeps it).
   * @param {number} fromZ - int16
   * @param {number} fromX - int16
   * @param {number} toZ - int16
   * @param {number} toX - int16
   * @returns {{angle: number, dz: number, dx: number}} The angle (0..255) and the absolute differences (`TEMP2`, `TEMP1` of the original, int16).
   */
  track(mb, fromZ, fromX, toZ, toX) {
    var quadrant = 0;
    var dz = Trig.int16(toZ-fromZ);                // MAC TEMP1 first: his X (forward) minus ours
    if (dz < 0) {
      dz = Trig.int16(-dz);
      quadrant = 1;                                // Z < 0: quadrant 2 or 3
    }
    var dx = Trig.int16(toX-fromX);                // MAC TEMP1 second: the side
    if (dx < 0) {
      dx = Trig.int16(-dx);
      quadrant = quadrant ? 2 : 3;
    }
    var angle;
    var udz = dz & 0xFFFF, udx = dx & 0xFFFF;      // the 6502 compares them unsigned
    if (udx == udz) {
      angle = 0x20;                                // 45 degrees
    } else if (udx > udz) {
      // |X| > |Z|: 90 degrees minus arctan(Z/X)
      var q = mb.ratio(dz, 0, dx);
      angle = (0x40-this.arctan[(q >> 2) & 0xFF]) & 0xFF;
    } else {
      var q2 = mb.ratio(dx, 0, dz);
      angle = this.arctan[(q2 >> 2) & 0xFF];
    }
    switch (quadrant) {
      case 1:                                      // T.1: negate, then ^ $80
        angle = ((-angle) & 0xFF) ^ 0x80;
        break;
      case 2:                                      // T.2: ^ $80
        angle ^= 0x80;
        break;
      case 3:                                      // T.3: negate
        angle = (-angle) & 0xFF;
        break;
    }
    return {angle: angle & 0xFF, dz: dz, dx: dx};
  } // track

} // Trig
