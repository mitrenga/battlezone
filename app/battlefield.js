const { AVG } = await import('./svision/js/platform/vector/atari/avg.js?ver='+window.srcVersion);
const { MathBox } = await import('./svision/js/platform/vector/atari/mathbox.js?ver='+window.srcVersion);
const { Trig } = await import('./trig.js?ver='+window.srcVersion);
// begin code

/**
 * The picture of one frame of Battlezone, composed from the vector data of
 * the ROM (data/background.json, hud.json, font.json, shapes.json,
 * tables.json — tools/rom2vectors.mjs, rom2tables.mjs) the way the
 * original's display code composes it (sources/docs/disasm_notes.md 5, 6
 * and 3.4): the background by the player's heading, the objects of the
 * view list projected through the math box into the playfield window
 * (`PNTPUT` + `DRAW`), the HUD — radar, crosshair, messages, lives, score
 * — in the full-screen window, or the crack of the windshield in the
 * playfield window; the rocks of the volcano as dots over the mountains
 * (`MOUNTS`), the dying saucer at its own intensity (`D.SBRT`); and the
 * two screens of the end of a game, the initials (`HISCRE`) and the high
 * score table (`DISTBL`), which have no world, only texts. No DOM — the
 * same code runs in the worker, in the game and in the tools (regress,
 * matchvectors).
 *
 * Everything is in AVG screen units: CNTR = (0, 0), x -512..+511, y up
 * -384..+383 (notes 2.1). `frame(state)` returns the segments
 * `{x1, y1, x2, y2, intensity}` of the picture; `AVG.appendTo` puts them
 * into a display list of the vector platform. The state is what
 * {@link Game} returns from a tick (`emptyState()` names the fields).
 *
 * The projection is the math box's (BZ-M4): -cos θ, sin θ of the
 * object's facing relative to the heading, `$11` per vertex for the
 * screen X (negated), `$14` for the screen Y, N = 10, so the screen is
 * 1024·X/Z with the integer rounding of the 2901s.
 */
export class Battlefield {

  /** the playfield window, the 3D world (notes 2.2) */
  static get PLAYFIELD() { return {left: -508, bottom: -508, right: 508, top: 192}; }
  /** the full-screen window: radar, score, texts */
  static get FULL_SCREEN() { return {left: -508, bottom: -508, right: 508, top: 508}; }

  /**
   * @param {Object} data - `{background, hud, font, shapes, tables}` as the tools wrote them.
   */
  constructor(data) {
    this.background = data.background;
    this.hud = data.hud;
    this.font = data.font;
    this.shapes = data.shapes;
    this.trig = new Trig(data.tables);
    this.mb = new MathBox();
    this.mb.setDivideSteps(10);
  } // constructor

  /**
   * A state with nothing in it: heading 0, no objects, score 0, 3 lives.
   * The fields are those Game.tick() fills.
   * @returns {Object}
   */
  static emptyState() {
    return {
      heading: 0,             // 9-bit heading of the player (512 = a turn, left is positive)
      bounce: 0,              // the bounce of the horizon (notes 3.4), 0..255
      objects: [],            // the view list: [{type, angle, z, x}], z ahead and x left in view units (int16), angle 8-bit
      pieceHeights: [0, 0, 0, 0, 0, 0, 0, 0],   // the heights of the debris (types $10..$15 by type & 7) and the missile (6)
      crack: 0,               // the windshield crack counter: parts 0..crack/2-1 are drawn, the HUD stays in the playfield window
      crosshair: false,       // false (blinked off), 'plain', 'target'
      radar: false,           // false (not drawn), or {sweep: {dx, dy}, blip: false|{x, y, intensity}}
      messages: [],           // strings of the top left: 'ENEMY IN RANGE', 'ENEMY TO' + 'LEFT'|'RIGHT'|'REAR', 'MOTION BLOCKED BY OBJECT'
      lives: 3,
      score: 0,
      hiScore: 0,
      gameOver: false,        // 'GAME OVER' in the middle
      pressStart: false,      // 'PRESS START' under it (blinks)
      copyright: false,       // the copyright line of the attract mode
      logo: false,            // the BATTLEZONE logo of the attract (`MAC:BATTLE`): false, or {y, z} of its centre in view units
      hud: true,              // false leaves out the HUD (the boot screen: the logo over the horizon only)
      screen: 'game',         // 'game'; 'initials' or 'table': no world, the texts of HISCRE / DISTBL
      saucerIntensity: false, // the dying saucer's intensity (0..15) in place of the distance fade
      volcano: [],            // the rocks in flight: [{x, y, intensity}], AVG units
      initials: false,        // {letters: 'A--', index}
      hiScores: false,        // [{score, name}] x 10
      bonus: false            // the bonus threshold in thousands (BCD byte), or false
    };
  } // emptyState

  /**
   * The segments of one frame.
   * @param {Object} state - See emptyState().
   * @returns {Array}
   */
  frame(state) {
    var segments = [];
    var playfield = Battlefield.PLAYFIELD;
    if (state.screen == 'initials' || state.screen == 'table') {
      Battlefield.clipInto(segments, this.screenSegments(state), Battlefield.FULL_SCREEN);
      return segments;
    }
    Battlefield.clipInto(segments, this.backgroundSegments(state), playfield);
    (state.volcano || []).forEach((r) => {
      Battlefield.clipInto(segments, [{x1: r.x, y1: r.y, x2: r.x, y2: r.y, intensity: r.intensity}], playfield);
    });
    if (state.copyright) {
      var c = this.hud.layout.texts['(C)(P) ATARI 1980'];
      Battlefield.clipInto(segments, this.textSegments('©℗ ATARI 1980', c.x, c.y, 1), playfield);
    }
    state.objects.forEach((o) => {
      Battlefield.clipInto(segments, this.objectSegments(o, state), playfield);
    });
    if (state.logo) {
      // the logo is appended to the view list, so it comes after every object
      var logoState = Battlefield.logoState(state);
      Battlefield.logoObjects(state).forEach((o) => {
        Battlefield.clipInto(segments, this.objectSegments(o, logoState), playfield);
      });
    }
    if (state.hud === false) {
      return segments;
    }
    var hudWindow = Battlefield.FULL_SCREEN;
    if (state.crack) {
      // the crack replaces the radar and the crosshair; the window stays the playfield
      hudWindow = playfield;
      Battlefield.clipInto(segments, this.crackSegments(state.crack), playfield);
    }
    Battlefield.clipInto(segments, this.hudSegments(state), hudWindow);
    return segments;
  } // frame

  /** the three pieces of the logo (`LOGOBJ`, vertex tables $76D5/$774E/$77CD): Ba, ttle, Zone */
  static get LOGO_TYPES() { return [0x17, 0x1E, 0x1F]; }
  /** where the logo starts (`BATINT`): the centre 1024 below the ground, 1024 ahead */
  static get LOGO_START() { return {y: -1024, z: 1024}; }
  /** the rise and the recession per frame (`MAC:BATTLE`, `ShowLogo` $52FB..$5316) */
  static get LOGO_STEP() { return {y: 8, z: 64}; }
  /** Zone is left out below this height ($FCB0: it would start behind the viewer) */
  static get LOGO_ZONE_FROM() { return -848; }
  /** the sequence ends when the centre reaches this height (`LOGOZ+1 >= 2`) */
  static get LOGO_END() { return 512; }
  /** the intensity of the logo, `sauc_log_inten` = $F0 whatever the distance */
  static get LOGO_INTENSITY() { return 15; }

  /**
   * The logo after `n` frames of the sequence: false once it is over.
   * @param {number} n - 0 for the first frame.
   * @returns {Object|false} `{y, z}`
   */
  static logoAt(n) {
    var y = Battlefield.LOGO_START.y+Battlefield.LOGO_STEP.y*n;
    if (n < 0 || y >= Battlefield.LOGO_END) {
      return false;
    }
    return {y: y, z: Battlefield.LOGO_START.z+Battlefield.LOGO_STEP.z*n};
  } // logoAt

  /**
   * The view-list entries of the logo (`ShowLogo`): straight ahead
   * (x = 0), at the logo's distance, facing as the player does; Zone only
   * once the centre is high enough.
   * @param {Object} state
   * @returns {Array} `[{type, angle, z, x}]`
   */
  static logoObjects(state) {
    var angle = (state.heading >> 1) & 0xFF;
    var types = Battlefield.LOGO_TYPES.slice(0, state.logo.y >= Battlefield.LOGO_ZONE_FROM ? 3 : 2);
    return types.map((type) => ({type: type, angle: angle, z: state.logo.z, x: 0}));
  } // logoObjects

  /**
   * The state the logo pieces are projected with: their height goes the
   * way of the missile's and the debris' (`ypos_by_type` entries 6 and 7,
   * types $17/$1E/$1F & 7).
   */
  static logoState(state) {
    var heights = (state.pieceHeights || [0, 0, 0, 0, 0, 0, 0, 0]).slice();
    heights[6] = state.logo.y;
    heights[7] = state.logo.y;
    return Object.assign({}, state, {pieceHeights: heights});
  } // logoState

  /**
   * Clips segments to a window and appends the visible parts.
   */
  static clipInto(target, segments, window) {
    segments.forEach((s) => {
      var c = AVG.clip(s.x1, s.y1, s.x2, s.y2, window);
      if (c) {
        c.intensity = s.intensity;
        target.push(c);
      }
    });
  } // clipInto

  /**
   * The horizon and the three mountain segments in view (notes 5):
   * `f = angle16 >> 4`, `dx = (f & $1FF) | $200`, the horizon 1536 to the
   * left of it, then segments `7 - (hi >> 5)`, +1, +2, each +512.
   * @param {Object} state
   * @returns {Array}
   */
  backgroundSegments(state) {
    var heading = state.heading & 0x1FF;
    var f = (heading << 7) >> 4;                       // TANGLE:LANGLE = heading << 7
    var dx = (f & 0x1FF) | 0x200;
    var dy = -((state.bounce || 0) >> 4);
    var out = [];
    var h = this.background.horizon;
    var x = dx, y = dy;
    out = out.concat(AVG.translate(h.segments, x, y));
    x += h.end.x;
    y += h.end.y;
    var k = 7-((heading >> 1) >> 5);
    for (var i = 0; i < 3; i++) {
      var m = this.background.mountains[(k+i) & 7];
      out = out.concat(AVG.translate(m.segments, x, y));
      x += m.end.x;
      y += m.end.y;
    }
    return out;
  } // backgroundSegments

  /**
   * One object drawn through its ROM code (notes 4): the vertices
   * transformed by the object's facing relative to the heading and
   * projected by the math box (`PNTPUT`), then the drawing code walked
   * (`DRAW`) — centre move, intensity, move, draw, dot, the shell
   * explosion picture at a scale. The intensity fades with the distance
   * (SBRITE - Z hi & $F0, at least $30); the logo's is fixed
   * (`DrwSetIntens`: `sauc_log_inten`).
   * @param {Object} o - `{type, angle, z, x}`: a view-list entry (int16 view units, 8-bit facing).
   * @param {Object} state
   * @returns {Array}
   */
  objectSegments(o, state) {
    var shape = this.shapes.shapes[o.type];
    if (!shape || shape.vertices.length == 0) {
      return [];
    }
    var heading = (state.heading >> 1) & 0xFF;
    var theta = ((heading-o.angle) & 0xFF) ^ 0x80;
    var sin = this.trig.sin(theta);
    var mcos = Trig.int16(-this.trig.cos(theta));
    this.mb.setModel(mcos, sin, o.z, o.x);
    var dque = (o.z >> 8) & 0xF0;
    var logo = Battlefield.LOGO_TYPES.includes(o.type);
    var bounce = state.bounce || 0;
    var heights = state.pieceHeights || [0, 0, 0, 0, 0, 0, 0, 0];
    var n = Math.min(shape.vertices.length, 26);
    var screen = [];
    for (var i = 0; i < n; i++) {
      var v = shape.vertices[i];
      var y = v.y;
      if (o.type & 0x10) {
        y = Trig.int16(y+heights[o.type & 7]);
      }
      if (bounce) {
        y = Trig.int16(y-bounce);
      }
      var pr = this.mb.projectVertex(v.z, v.x, y);
      screen.push({x: pr.x, y: pr.y});
    }
    var out = [];
    // ttle and Zone have no SBRITE of their own: on the AVG the STAT of Ba
    // ($F0) carries over, so the whole logo starts at its intensity
    var intensity = logo ? Battlefield.LOGO_INTENSITY : 10;
    var beam = {x: 0, y: 0};
    for (var k = 0; k < shape.code.length; k++) {
      var entry = shape.code[k];
      var p = screen[entry.vertex] || beam;
      switch (entry.cmd) {
        case 0:               // a dot at the vertex
          out.push({x1: p.x, y1: p.y, x2: p.x, y2: p.y, intensity: intensity});
          beam = p;
          break;
        case 1:               // SBRITE: the intensity, faded by the distance; the logo's fixed, the dying saucer's its own
          if (logo) {
            intensity = Battlefield.LOGO_INTENSITY;
            break;
          }
          if (o.type == 0x20 && state.saucerIntensity !== false && state.saucerIntensity !== undefined) {
            intensity = state.saucerIntensity;
            break;
          }
          var value = (entry.intensity << 4)-dque;
          if (value < 0x30) {
            value = 0x30;
          }
          intensity = value >> 4;
          break;
        case 2:               // move dark
        case 3:               // CNTR + move dark
          beam = p;
          break;
        case 4:               // draw
          out.push({x1: beam.x, y1: beam.y, x2: p.x, y2: p.y, intensity: intensity});
          beam = p;
          break;
        case 5:               // the shot explosion picture at the scale in the facing byte
          out = out.concat(this.explosionSegments(o.angle, beam));
          break;
        case 6:               // nop
          break;
      }
    }
    return out;
  } // objectSegments

  /**
   * `MTNS:EXPIC` through `SCAL B = 1 + (s >> 6), L = (s & $3F) << 1` at
   * the beam (notes 6): the piece was extracted at B = 1, so its
   * coordinates scale by 2^(1-B)·(256-L)/256.
   * @param {number} s - The scale byte.
   * @param {Object} beam - Where the beam stands.
   * @returns {Array}
   */
  explosionSegments(s, beam) {
    var b = ((s & 0xC0) >> 6)+1;
    var l = (s & 0x3F) << 1;
    var f = Math.pow(2, 1-b)*(256-l)/256;
    return this.hud.pieces.shotExplosion.segments.map((g) => ({
      x1: beam.x+g.x1*f, y1: beam.y+g.y1*f, x2: beam.x+g.x2*f, y2: beam.y+g.y2*f, intensity: g.intensity
    }));
  } // explosionSegments

  /**
   * The windshield cracks: parts 0..crack/2-1 (notes 6).
   * @param {number} crack
   * @returns {Array}
   */
  crackSegments(crack) {
    var out = [];
    var parts = this.hud.pieces.cracks.parts;
    var n = Math.min(parts.length, crack >> 1);
    for (var i = 0; i < n; i++) {
      out = out.concat(parts[i].segments);
    }
    return out;
  } // crackSegments

  /**
   * The HUD (notes 6): the crosshair, the radar ring, the sweep, the blip,
   * the lives, the score lines, the messages, GAME OVER.
   * @param {Object} state
   * @returns {Array}
   */
  hudSegments(state) {
    var out = [];
    var p = this.hud.pieces;
    var layout = this.hud.layout;
    var rc = layout.radarCentre;

    if (state.radar) {
      // the ring's code centres the beam itself: the piece is absolute
      out = out.concat(p.radarRing.segments);
      // the sweep: from the centre, (sin, cos)/2 of the angle — clockwise from 12 o'clock
      out.push({x1: rc.x, y1: rc.y, x2: rc.x+state.radar.sweep.dx, y2: rc.y+state.radar.sweep.dy, intensity: 10});
      if (state.radar.blip) {
        var b = state.radar.blip;
        out.push({x1: b.x, y1: b.y, x2: b.x, y2: b.y, intensity: b.intensity});
      }
    }
    if (state.crosshair) {
      out = out.concat(state.crosshair == 'target' ? p.crosshairTarget.segments : p.crosshair.segments);
    }

    state.messages.forEach((m, i) => {
      var t = layout.texts[m];
      if (t) {
        out = out.concat(this.textSegments(m, t.x, t.y, t.half ? 0.5 : 1));
      } else if (m == 'LEFT' || m == 'RIGHT' || m == 'REAR') {
        // after 'ENEMY TO', on the same line
        var e = layout.texts['ENEMY TO'];
        out = out.concat(this.textSegments(m, e.x+this.font.metrics.advance*9, e.y, 1));
      }
    });

    out = out.concat(this.infoSegments(state));

    if (state.gameOver) {
      var g = layout.texts['GAME OVER'];
      out = out.concat(this.textSegments('GAME OVER', g.x, g.y, 1));
      if (state.pressStart) {
        var ps = layout.texts['PRESS START'];
        out = out.concat(this.textSegments('PRESS START', ps.x, ps.y, 1));
      }
    }
    return out;
  } // hudSegments

  /**
   * `MAC:INFO` — the lives, one icon each, the beam left where the icon's
   * code leaves it; the score lines 'SCORE     000' and 'HIGH SCORE
   * 000' (half size), the digits in place of the zeros.
   * @param {Object} state
   * @returns {Array}
   */
  infoSegments(state) {
    var out = [];
    var p = this.hud.pieces;
    var layout = this.hud.layout;
    var lx = layout.lives.x, ly = layout.lives.y;
    for (var i = 0; i < state.lives; i++) {
      out = out.concat(AVG.translate(p.tankIcon.segments, lx, ly));
      lx += p.tankIcon.end.x;
      ly += p.tankIcon.end.y;
    }
    out = out.concat(this.textSegments(Battlefield.scoreText('SCORE     000', state.score), layout.texts['SCORE'].x, layout.texts['SCORE'].y, 1));
    out = out.concat(this.textSegments(Battlefield.scoreText('HIGH SCORE      000', state.hiScore), layout.texts['HIGH SCORE'].x, layout.texts['HIGH SCORE'].y, 0.5));
    return out;
  } // infoSegments

  /**
   * The screens without a world (notes 9.11): the initials — INFO, GREAT
   * SCORE with ENTER YOUR INITIALS after it, the two instructions, the
   * three letters at (−72, −72); the table — INFO, HIGH SCORES, a row per
   * entry from (−128, +120) every −40: four digits with the zeros blanked,
   * '000 ', the name, a blank and the tank icon from 100 000; the bonus
   * line when the DIP has one.
   * @param {Object} state
   * @returns {Array}
   */
  screenSegments(state) {
    var out = this.infoSegments(state);
    var layout = this.hud.layout;
    var texts = layout.texts;
    var line = (key, text) => this.textSegments(text === undefined ? key : text, texts[key].x, texts[key].y, texts[key].half ? 0.5 : 1);
    if (state.screen == 'initials') {
      out = out.concat(line('GREAT SCORE'), line('ENTER YOUR INITIALS'), line('CHANGE LETTER WITH RIGHT HAND CONTROLLER'), line('SELECT LETTER WITH FIRE BUTTON'));
      if (state.initials) {
        out = out.concat(this.textSegments(state.initials.letters, layout.initials.x, layout.initials.y, 1));
      }
      return out;
    }
    out = out.concat(line('HIGH SCORES'));
    var rows = layout.hiScoreRows;
    var advance = this.font.metrics.advance;
    (state.hiScores || []).forEach((e, i) => {
      if (!e.score) {
        return;                                   // the table ends at an empty entry
      }
      var y = rows.y+i*rows.pitch;
      var thousands = String(Math.floor(e.score/1000)).slice(-4);
      var text = thousands.padStart(4, ' ')+'000 '+String(e.name || '').toUpperCase();
      out = out.concat(this.textSegments(text, rows.x, y, 1));
      if (e.score >= 100000) {
        out = out.concat(AVG.translate(this.hud.pieces.tankIcon.segments, rows.x+advance*(text.length+1), y));
      }
    });
    if (state.bonus !== false && state.bonus !== undefined) {
      var b = state.bonus;
      var digits = ((b >> 4) & 0x0F)+''+(b & 0x0F);
      out = out.concat(line('BONUS TANK AT ', 'BONUS TANK AT '+digits+'000 AND 100000'));
    }
    return out;
  } // screenSegments

  /**
   * Puts a score into the '000' slot of a string: BCD digits with the
   * leading zeros suppressed, the last '0' always shown.
   */
  static scoreText(template, score) {
    var m = /^(.*?\S)(\s+000)$/.exec(template);
    if (!m) {
      return template;
    }
    var digits = String(Math.max(0, Math.floor(score)));
    var width = m[2].length-1;                         // the field: the gap after the label and the zeros
    return m[1]+' '+digits.padStart(width, ' ').substring(Math.max(0, digits.length-width));
  } // scoreText

  /**
   * A text of the ROM font: glyph segments cell by cell, advance 24 at
   * scale 1.
   * @param {string} text
   * @param {number} x - Left of the first cell (AVG units).
   * @param {number} y - The baseline.
   * @param {number} scale - 1, or 0.5 for the half-size strings.
   * @returns {Array}
   */
  textSegments(text, x, y, scale) {
    var out = [];
    var advance = this.font.metrics.advance*scale;
    for (var i = 0; i < text.length; i++) {
      var g = this.font.raw[text[i]] || this.font.raw[' '];
      g.segments.forEach((s) => {
        out.push({x1: x+s.x1*scale, y1: y+s.y1*scale, x2: x+s.x2*scale, y2: y+s.y2*scale, intensity: s.intensity});
      });
      x += advance;
    }
    return out;
  } // textSegments

} // Battlefield
