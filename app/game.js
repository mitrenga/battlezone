const { MathBox } = await import('./svision/js/platform/vector/atari/mathbox.js?ver='+window.srcVersion);
const { Trig } = await import('./trig.js?ver='+window.srcVersion);
// begin code

/**
 * The game of Battlezone — the 6502 program's main loop rewritten routine
 * by routine from BZONE.MAC (sources/asm; the rules in
 * sources/docs/disasm_notes.md, cited as "notes N"): the player's tank
 * and its shell, the enemy tank with its AI and shell, the 21 obstacles,
 * the collisions through the math box's octagonal distance, the debris of
 * a destroyed tank, the radar, the crosshair, the messages, the score and
 * the lives. One `tick()` is one game frame of the original (16 NMI,
 * 64 ms): first the "draw" half of `MAC:MAIN` — the counters, the view
 * list (`ROTATE`), the HUD state (`DRADAR`, `TRACK`, the crack
 * sequence `WNSHLD`) — then the "update" half after `FINISH`: four
 * steps of shell collision and movement (`COLCHK`, `SHUPDT`), the enemy
 * (`ROBOT`), the bounce (`BOUND`), the player (`MOTION`). What the frame
 * shows is the state after the previous tick's update, as on the board.
 *
 * All arithmetic is 8- and 16-bit integer with the original's wrap-around
 * (positions live on a 65536 x 65536 torus, notes 3.1); the math box is
 * {@link MathBox}, the trigonometry {@link Trig}, the numbers of the ROM
 * come from data/tables.json. The randomness — the original reads the
 * POKEY noise register (notes 9.9) — is a substitutable byte source
 * (`options.random`, METHODOLOGY), and the 246 Hz interrupt counter the
 * program uses as a coin flip (`$INTCT`) is modelled as 16 x tick plus a
 * random phase, since the original read it at an unpredictable moment of
 * the frame.
 *
 * BZ-M6 completes the program: the missile (`BUZBOM`, `R2D3CK`), the
 * saucer (`SAUCMV`, `SAUCHK`), the supertank (`TR7CHK`), the volcano's
 * rocks (`VOLCNO` — decoration drawn from its own random stream, see
 * `volcano()`), the freeze of the 100 000 bonus (`SUPER`), and the end of a
 * game as the machine plays it: the attract demo with GAME OVER, the check
 * against the high score table (`CKSCOR`), the initials screen (`HISCRE`,
 * `LETCHK`) and the table (`DISTBL`). The table is the ten entries the
 * model hands over (the server's hall of fame padded with the power-on
 * list of the ROM); a known player name skips the initials. Not here: the
 * logo and the attract cycle with it (BZ-M8).
 *
 * The tick returns the frame as {@link Battlefield} draws it — a plain
 * object with the heading, the view list, the HUD — and the sounds the
 * frame started (names for BZ-M7).
 */
export class Game {

  /** the DIP switches DSW0 as the factory set them: 3 lives, missile from 10 000, bonus 15 000 + 100 000, English (notes 1.4) */
  static get DIP_FACTORY() { return 0x15; }

  /**
   * @param {Object} tables - data/tables.json (rom2tables).
   * @param {Object} options - `random` (a function returning a byte 0..255), `attract` (boolean), `dip` (DSW0 byte), `hiScore` (points).
   */
  constructor(tables, options) {
    this.tables = tables;
    this.trig = new Trig(tables);
    this.mb = new MathBox();
    this.random = options.random;
    this.dip = options.dip === undefined ? Game.DIP_FACTORY : options.dip;
    this.obstacles = tables.obstacles;
    this.shellRadius = tables.tables.shellRadius.values;
    this.unitRadius = tables.tables.unitRadius.values;
    this.bonusTable = tables.tables.bonusLife.values;
    this.missileLevel = tables.tables.missileLevel.values;
    this.debrisVZ = tables.tables.debrisVZ.values;
    this.debrisVX = tables.tables.debrisVX.values;
    this.debrisVY = tables.tables.debrisVY.values;
    this.decorRandom = options.decorRandom || options.random;
    this.playerName = options.playerName || '';
    this.hiScores = Game.hiScoreTable(options.hiScores, options.hiScore, tables.tables.hiScoreInitials.values);
    this.stimer = 0;              // STIMER: the saucer's timer (not reset by a start)
    this.saucerZ = 0;             // SAPOSX, SAPOSY: the saucer's position (the low bytes survive a start)
    this.saucerX = 0;
    this.rocks = [];              // the volcano's five rocks: {ttl, vx, vy, xlo, xhi, ylo, yhi}
    for (var i = 0; i < 5; i++) {
      this.rocks.push({ttl: 0, vx: 0, vy: 0, xlo: 0, xhi: 0, ylo: 0, yhi: 0});
    }

    this.start(!!options.attract);
  } // constructor

  /**
   * A unit — the player (`X = 0` of the original) or the enemy (`X = 2`):
   * the position, the 8-bit facing (plus the extra bit for the player),
   * the collision flag, the shell.
   */
  static newUnit() {
    return {
      z: 0, x: 0,               // TPOSX, TPOSY: int16, world (a torus)
      angle: 0,                 // TANGLE: 0..255
      langle: 0,                // LANGLE: 0 or $80, the player's extra bit
      colflg: 0,                // COLFLG: $20 when hit
      firect: 0,                // FIRECT: $7F..1 the shell's range, $80.. its explosion, 0 none
      shellZ: 0, shellX: 0,     // SHELLX, SHELLY
      shellVZ: 0, shellVX: 0,   // SINCX, SINCY
      shellViewZHi: 0,          // the view Z high byte of the shell's last view-list entry (the explosion's scale reads the slot)
      hitsLo: 0, hitsHi: 0,     // HITS: BCD score in thousands
      trdctr: 0                 // TRDCTR: the tread animation counter
    };
  } // newUnit

  /**
   * Power-on / start of a game (`MAC:NMI` on START, notes 8.3): the
   * player at the origin facing +Z, a new enemy, the lives from the DIP.
   * @param {boolean} attract - The attract mode: the autopilot, no lives.
   */
  start(attract) {
    this.attract = attract;
    this.tick_ = 0;
    this.frame = 0;               // FRAME
    this.intct = 0;               // $INTCT, see the class comment
    this.timeout = 0;             // TIMOUT
    this.ftimer = 0;              // FTIMER: frames since the enemy appeared, saturates at $FF
    this.action = 0;              // ACTION: the enemy's move counter
    this.state = 0;               // STATE: bit 0 retreating, bit 1 its turn, bit 7 attacking
    this.rgoal = 0;               // RGOAL: the enemy's target facing
    this.skill = 0;               // SKILL: the close firing angle, toggles $14/2/$10/2 (notes 9.3; RAM at power-on = 0)
    this.rangle = 0;              // RANGLE: the enemy's antenna
    this.sangle = 0;              // SANGLE: the radar sweep
    this.blip = 0;                // BLIP: the blip's brightness timer
    this.tdist = 0;               // TDIST: distance to the enemy, high byte
    this.pturn = 0;               // PTURN: |angle to the enemy - heading|
    this.save2 = 0;               // the signed version of it (LEFT/RIGHT)
    this.eirnge = 0;              // EIRNGE: the warning has sounded
    this.objcol = 0;              // OBJCOL: the player stands in an obstacle
    this.bounce = 0;              // BOUNCE: the horizon's bounce
    this.crack = 0;               // CRACK: the windshield crack sequence
    this.gover = 0;               // GOVER: bit 0 game over, bit 7 the initials screen
    this.dsplay = 0;              // DSPLAY: bit 7 the high score table
    this.lives = attract ? 0 : (this.dip & 3)+2;
    this.missile = false;         // R2D3FL
    this.missileCount = 0xFF;     // NOR2D3: $FF until the first missile
    this.objcol2 = 0;             // OBJCOL+2: the missile stands in an obstacle
    this.oldrnd = 0;              // OLDRND
    this.superBonus = 0;          // SUPER: frames of the freeze left (the 1812 plays)
    this.saucer = 0;              // SAUCER: 0 none, 1 alive, $81 alive and in view
    this.scolfg = 0;              // SCOLFG: the saucer's death, $40 down to 0
    this.scangl = 0;              // SCANGL: the saucer's facing
    this.sint = 0;                // SINT: the intensity of the dying saucer (high nibble)
    this.sincZ = 0;               // SAINCX, SAINCY: the saucer's velocity
    this.sincX = 0;
    this.letr = 0;                // LETR: which initial is entered
    this.ltimer = 0;              // LTIMER: the lever's repeat
    this.letters = [0x16, 0x4C, 0x4C];   // STINTL: the initials as letter codes
    this.fireOld = false;         // OLSTAT: the fire button of the last frame (the edge)
    this.typed = null;            // a letter typed on the keyboard (the remake's shortcut)
    this.fanfare = 0;             // frames until the 1812 of the high score ends (HISCRE's explosion)
    this.entry = -1;              // the index of the player's entry in the table, -1 none
    this.ended = false;           // CKSCOR has run: a death in the demo after it just respawns
    this.notify = [];             // messages for the model: gameOver, initials, gameOverDone
    this.pieces = [];             // the debris: {z, x, height, vy, angle}, six of them
    this.pieceHeights = [0, 0, 0, 0, 0, 0, 0, 0];   // EXPOSZ by (type & 7): the debris and the missile height
    this.units = [Game.newUnit(), Game.newUnit()];
    // the start clears only the high bytes of the player's position (notes
    // 8.3); the low bytes hold what the attract left — here a random byte
    // each, which also keeps the player off the exact multiples of $8000
    // where the math box's absolute value of a difference fails (MAME too)
    this.units[0].z = this.random();
    this.units[0].x = this.random();
    this.sounds = [];
    this.gameOver = false;
    this.controls = {left: 0, right: 0, fire: false};
    this.createTank();
  } // start

  // ---------------------------------------------------------------- helpers

  static int16(v) {
    return (v << 16) >> 16;
  } // int16

  static int8(v) {
    return (v << 24) >> 24;
  } // int8

  /** The high byte of an int16 as the 6502 held it, 0..255. */
  static hi(v) {
    return (v >> 8) & 0xFF;
  } // hi

  /**
   * The score of a unit in points: the two BCD bytes of thousands.
   */
  static score(unit) {
    var bcd = (b) => (b >> 4)*10+(b & 0x0F);
    return (bcd(unit.hitsHi)*100+bcd(unit.hitsLo))*1000;
  } // score

  /** Adds a BCD amount to a unit's score (`SED ADC`). */
  static addScore(unit, amount) {
    var lo = (unit.hitsLo & 0x0F)+(amount & 0x0F);
    var carry = 0;
    if (lo > 9) {
      lo += 6;
    }
    var hi = (unit.hitsLo >> 4)+(amount >> 4)+(lo > 0x0F ? 1 : 0);
    lo &= 0x0F;
    if (hi > 9) {
      hi += 6;
      carry = 1;
    }
    unit.hitsLo = ((hi & 0x0F) << 4) | lo;
    if (carry) {
      var h = unit.hitsHi;
      var hl = (h & 0x0F)+1;
      if (hl > 9) {
        hl += 6;
      }
      var hh = (h >> 4)+(hl > 0x0F ? 1 : 0);
      if (hh > 9) {
        hh += 6;
      }
      unit.hitsHi = ((hh & 0x0F) << 4) | (hl & 0x0F);
    }
  } // addScore

  /** `SED ADC` of two BCD bytes, the carry dropped. */
  static bcdAdd8(a, b) {
    var lo = (a & 0x0F)+(b & 0x0F);
    if (lo > 9) {
      lo += 6;
    }
    var hi = (a >> 4)+(b >> 4)+(lo > 0x0F ? 1 : 0);
    if (hi > 9) {
      hi += 6;
    }
    return ((hi & 0x0F) << 4) | (lo & 0x0F);
  } // bcdAdd8

  /** The letter codes of the font (`strings.html`): code/2 indexes the code list. */
  static get LETTER_CODES() { return ' 0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ -'; }

  /**
   * The high score table of the machine (`HSCTBL`, `INITLS`): ten entries
   * `{score, name}` from best down — the entries handed over (the server's
   * hall of fame), or the single high score, padded with the power-on list
   * of the ROM (ten times 5 000 with its initials, notes 1.3).
   * @param {Array|undefined} entries
   * @param {number|undefined} hiScore
   * @param {number[]} initials - The 30 letter codes of the ROM.
   * @returns {Array}
   */
  static hiScoreTable(entries, hiScore, initials) {
    var table = (entries || []).map((e) => ({score: Math.max(0, Math.floor(e.score || 0)), name: String(e.name || '')}));
    if (!entries && hiScore > 0) {
      table.push({score: Math.floor(hiScore), name: ''});
    }
    for (var i = 0; i < 10; i++) {
      var name = '';
      for (var k = 0; k < 3; k++) {
        name += Game.LETTER_CODES[initials[i*3+k] >> 1] || ' ';
      }
      table.push({score: 5000, name: name.replace(/\s+$/, '')});
    }
    table.sort((a, b) => b.score-a.score);
    return table.slice(0, 10);
  } // hiScoreTable

  /** The initials as text (`STINTL` letter codes; `-` is the empty slot). */
  static lettersText(letters) {
    return letters.map((c) => Game.LETTER_CODES[c >> 1] || ' ').join('');
  } // lettersText

  /** The top of the table: what INFO shows as HIGH SCORE. */
  get hiScore() {
    return this.hiScores[0].score;
  } // hiScore

  /**
   * A sound the frame starts. The attract mode has the sound enable bit
   * off (notes 7.4) except while the initials are entered, so its sounds
   * are dropped here.
   */
  sound(name) {
    if (this.attract && !(this.gover & 0x80)) {
      return;
    }
    this.sounds.push(name);
  } // sound

  // ---------------------------------------------------------------- the tick

  /**
   * One game frame: the picture of the state as it is, then the update
   * (the original draws first and moves after `FINISH`).
   * @param {Object} controls - `{left: -1|0|1, right: -1|0|1, fire: boolean}`: the two levers and the button.
   * @returns {Object} The frame state for Battlefield plus `sounds`.
   */
  tick(controls) {
    this.controls = controls;
    if (controls.typed) {
      this.typed = controls.typed;                // one keyboard letter (or Enter) for the initials
    }
    this.sounds = [];
    this.tick_++;
    this.intct = ((this.tick_ << 4) | (this.random() & 0x0F)) & 0xFF;

    var frame = this.drawPhase();
    this.updatePhase();
    frame.sounds = this.sounds;
    frame.notify = this.notify;
    this.notify = [];
    return frame;
  } // tick

  /**
   * `MAC:MAIN` up to `FINISH`: the frame counter, the view list, the HUD.
   * @returns {Object} The frame state.
   */
  drawPhase() {
    var p = this.units[0], e = this.units[1];
    var f = {
      tick: this.tick_,
      heading: ((p.angle << 1) | (p.langle >> 7)) & 0x1FF,
      bounce: this.bounce,
      objects: [],
      pieceHeights: this.pieceHeights.slice(),
      crack: 0,
      crosshair: false,
      radar: false,
      messages: [],
      lives: this.lives,
      score: Game.score(p),
      hiScore: this.hiScore,
      gameOver: false,
      pressStart: false,
      copyright: !this.attract ? false : true,
      attract: this.attract,
      done: false,            // the end of the game's sequence: the worker stops
      screen: 'game',         // 'game', 'initials' (HISCRE) or 'table' (DISTBL)
      saucerIntensity: false, // the dying saucer's intensity instead of the distance fade
      volcano: [],            // the rocks in flight: [{x, y, intensity}] from the crater, when the crater is in view
      initials: false,        // the initials screen: {letters: 'A--', index}
      hiScores: false,        // the table screen: the ten entries
      bonus: false            // the table screen: the bonus threshold in thousands, or false
    };
    if (this.gameOver) {
      f.done = true;          // the sequence is over; the frame stays until the model leaves
      return f;
    }
    this.volcano();

    // INC FRAME; every 256th frame INC TIMOUT and the carry says TIMOUT >= 4
    this.frame = (this.frame+1) & 0xFF;
    var timedOut = false;
    if (this.frame == 0) {
      this.timeout = (this.timeout+1) & 0xFF;
      timedOut = this.timeout >= 4;
    }
    if (this.gover & 0x80) {
      return this.initialsScreen(f);              // BIGWND; JMP HISCRE
    }
    if (this.attract && this.crack == 0) {
      // the attract: the timer toggles the demo and the high score table (a
      // tank is created at each toggle); a finished game ends when its table goes
      if (timedOut) {
        this.createTank();
        this.dsplay ^= 0x80;
        this.timeout = 3;
        this.frame = this.dsplay;
        if (!(this.dsplay & 0x80)) {
          // LOGO: BZ-M8
          if (this.gover) {
            this.gameOver = true;
            this.notify.push({id: 'gameOverDone'});
            f.done = true;
            return f;
          }
        }
      }
      if (this.dsplay & 0x80) {
        return this.tableScreen(f);               // BIGWND; JMP DISTBL
      }
    } else if (timedOut && !this.missile) {
      this.createMissile();                       // R2D3CK: the tank left alive too long
    }

    // DEC ACTION; FTIMER++ saturating
    this.action = (this.action-1) & 0xFF;
    if (this.ftimer != 0xFF) {
      this.ftimer++;
    }
    this.mb.setDivideSteps(10);                   // LDA I,10. / STA DIVCYC

    f.objects = this.rotate();
    f.volcano = this.volcanoDots();
    if (this.scolfg) {
      f.saucerIntensity = this.sint >> 4;
    }

    if (this.crack) {
      f.crack = this.crack;
      this.windshield();
    } else {
      f.radar = this.radar(f);
      // TRACK -> PTURN: how far the player has to turn to face the enemy
      var t = this.trig.track(this.mb, e.z, e.x, p.z, p.x);
      var d = Game.int8((t.angle ^ 0x80)-p.angle);
      this.save2 = d;
      this.pturn = d < 0 ? (-d) & 0xFF : d;
      // the crosshair: the target variant within 2 steps, blinking while the player's shell flies
      if (p.firect == 0 || (this.intct & 0x20)) {
        f.crosshair = this.pturn < 2 ? 'target' : 'plain';
      }
      // the messages
      if (e.colflg == 0) {
        if ((this.frame & 2) && this.pturn >= 22) {
          f.messages.push('ENEMY TO');
          f.messages.push(this.pturn > 0x6B ? 'REAR' : (this.save2 >= 0 ? 'LEFT' : 'RIGHT'));
        }
      }
      if (this.objcol && (this.frame & 4) == 0) {
        f.messages.push('MOTION BLOCKED BY OBJECT');
      }
    }

    // B.END: INFO (the lives, the score) is drawn by Battlefield from the state; GAME OVER
    f.lives = this.attract ? 0 : this.lives;
    if (this.gover && this.crack == 0) {
      f.gameOver = true;
      f.pressStart = (this.intct & 0x40) != 0;
    }
    return f;
  } // drawPhase

  /**
   * `MAC:MAIN` after `FINISH`: the shells, the enemy, the bounce, the player.
   */
  updatePhase() {
    if (this.gameOver || (this.gover & 0x80) || (this.dsplay & 0x80)) {
      return;                                     // HISCRE and DISTBL end with FINISH: nothing moves
    }
    if (this.superBonus) {
      // SUPER: the world stands while the 1812 plays; then a loud explosion
      this.superBonus--;
      if (this.superBonus == 0) {
        this.sound('explosionLoud');
      }
      return;
    }
    for (var i = 0; i < 4; i++) {
      this.collisions();
      this.moveShells();
    }
    if (this.missile || this.isSupertank()) {
      this.quickCheck();
    }
    this.robot();
    this.saucerMove();
    if (this.bounce) {
      this.bounce >>= 1;                        // BOUND
    }
    this.motion();
    // the loops of channel 1 the interrupt asks for every frame (notes 7.6): the
    // dying saucer, the blocked tank (in motion()), the saucer in view
    if (this.scolfg) {
      this.sound('disint');
    }
    if (this.saucer & 0x80) {
      this.sound('saucer');
    }
  } // updatePhase

  // ------------------------------------------------------------ the view list

  /** `MAC:TR7CHK` — a supertank when 5 <= missileCount < $80: from the sixth missile of the game. */
  isSupertank() {
    return this.missileCount < 0x80 && this.missileCount >= 5;
  } // isSupertank

  /**
   * `MAC:ROTATE` — the view transformation of everything and the list of
   * what is in view, in drawing order: the enemy (or its debris) with its
   * treads and antenna, the shells, the obstacles (notes 3.4 A).
   * @returns {Array} `[{type, angle, z, x}]` in view units (z ahead, x left).
   */
  rotate() {
    var p = this.units[0], e = this.units[1];
    var list = [];
    var division = p.langle >> 7;
    var msin = Game.int16(-this.trig.sin9(p.angle, division));
    var cos = this.trig.cos9(p.angle, division);
    this.mb.setView(cos, msin, p.z, p.x);

    // LOGO: BZ-M8
    if (e.colflg != 0) {
      this.explode(list);
    } else {
      var type = this.missile ? 0x16 : (this.isSupertank() ? 0x21 : 0x02);
      var v = this.rotatePoint(e.z, e.x);
      if (v) {
        list.push({type: type, angle: e.angle, z: v.z, x: v.x});
        if (this.missile) {
          list.push({type: 0x24+(e.trdctr & 7), angle: e.angle, z: v.z, x: v.x});
        } else if (!this.isSupertank()) {
          // the treads: front or rear by the side we see, four phases
          var rel = ((e.angle-p.angle+0x40) & 0xFF);
          var base = (rel & 0x80) ? 8 : 4;
          list.push({type: base+(e.trdctr & 3), angle: e.angle, z: v.z, x: v.x});
          // the radar antenna at the hinge: -2 cos, +2 sin of the relative facing (high bytes)
          var theta = (p.angle-e.angle) & 0xFF;
          var ch = Game.int8(Game.hi(this.trig.cos(theta)));
          var sh = Game.int8(Game.hi(this.trig.sin(theta)));
          list.push({type: 0x0D, angle: this.rangle, z: Game.int16(v.z-2*ch), x: Game.int16(v.x+2*sh)});
        }
      }
    }

    // the shells: the enemy's first, then the player's
    for (var i = 1; i >= 0; i--) {
      var u = this.units[i];
      if (u.firect == 0) {
        continue;
      }
      var entry = {type: 3, angle: u.angle, z: 0, x: 0};
      if (u.firect & 0x80) {
        u.firect = (u.firect+0x0F) & 0xFF;
        if (!(u.firect & 0x80)) {
          u.firect = 0;                           // the explosion is over
          continue;
        }
        entry.type = 0x0E;
        entry.angle = ((u.firect ^ 0xFF)+u.shellViewZHi) & 0xFF;   // the scale: ~state + the slot's view Z high byte
      }
      var s = this.rotatePoint(u.shellZ, u.shellX);
      if (s) {
        entry.z = s.z;
        entry.x = s.x;
        u.shellViewZHi = Game.hi(s.z);
        list.push(entry);
      }
    }

    // the saucer: in the list when in view; the flag remembers it for the sound
    if (this.saucer) {
      var sv = this.rotatePoint(this.saucerZ, this.saucerX);
      if (sv) {
        list.push({type: 0x20, angle: this.scangl, z: sv.z, x: sv.x});
        this.saucer = 0x81;
      } else {
        this.saucer = 1;
      }
    }

    // the obstacles
    for (var k = 0; k < this.obstacles.length; k++) {
      var o = this.obstacles[k];
      var w = this.rotatePoint(o.z, o.x);
      if (w) {
        list.push({type: o.type, angle: o.angle, z: w.z, x: w.x});
      }
    }
    return list;
  } // rotate

  /**
   * `MAC:ROTPNT` — one point through the math box and the selection: not
   * behind, not too close (Z < $400), not too far (Z >= $7B00), |X| < Z.
   * @returns {{z: number, x: number}|false} The doubled view coordinates (int16), or false when out of view.
   */
  rotatePoint(z, x) {
    var r = this.mb.rotatePoint(z, x);
    var rz = r.z;
    if (rz < 0) {
      return false;
    }
    var vz = Game.int16(rz << 1);
    if (vz < 0) {
      return false;
    }
    var zhi = Game.hi(vz);
    if ((zhi >> 2) == 0 || zhi >= 0x7B) {
      return false;
    }
    var vx = Game.int16(r.x << 1);
    var ax = vx < 0 ? (-vx) & 0xFFFF : vx;        // 16-bit absolute, unsigned compare
    if (ax >= (vz & 0xFFFF)) {
      return false;
    }
    return {z: vz, x: vx};
  } // rotatePoint

  /**
   * `MAC:EXPLDE` — the six pieces of the destroyed enemy: moved, dropped
   * by gravity, spun, put into the view list; when the last one is under
   * the ground the collision flag clears and a new enemy comes (`ROBCHK`).
   * @param {Array} list
   */
  explode(list) {
    for (var i = 5; i >= 0; i--) {
      var pc = this.pieces[i];
      if (Game.hi(pc.height) & 0x80) {
        continue;                                 // under the ground: skipped, not drawn
      }
      pc.z = Game.int16(pc.z+this.debrisVZ[i]);
      pc.x = Game.int16(pc.x+this.debrisVX[i]);
      var dy = Game.int16(Game.int8(pc.vy)*4);
      var sum = (pc.height & 0xFFFF)+(dy & 0xFFFF);
      var carry = sum > 0xFFFF ? 1 : 0;           // the carry of the 16-bit add, which ADC GRAVTY sees
      pc.height = Game.int16(sum);
      var vy = Game.int8(pc.vy);
      if (vy >= 0) {
        pc.vy = (vy-4+carry) & 0xFF;
      } else if ((pc.vy & 0xFF) >= 0x85) {
        pc.vy = (vy-4+1) & 0xFF;                  // the carry of CMP #$85 is set: -3 a frame
      }
      var step = i*8+3;
      pc.angle = (i & 1) ? (pc.angle-step) & 0xFF : (pc.angle+step) & 0xFF;
      var type = 0x10+i+(this.missile ? 8 : 0);
      if (type == 0x13 && this.isSupertank()) {
        type = 0x14;
      }
      this.pieceHeights[type & 7] = pc.height;
      var v = this.rotatePoint(pc.z, pc.x);
      if (v) {
        list.push({type: type, angle: pc.angle, z: v.z, x: v.x});
      }
    }
    var done = this.pieces.every((pc) => (Game.hi(pc.height) & 0x80) != 0);
    if (done) {
      this.units[1].colflg = 0;
      this.robotCheck();
    }
  } // explode

  // ------------------------------------------------------------------ the HUD

  /**
   * `MAC:DRADAR` — the sweep, the blip, the range, the warning.
   * @param {Object} f - The frame state (for the ENEMY IN RANGE message).
   * @returns {Object} `{sweep: {dx, dy}, blip: false|{x, y, intensity}}`
   */
  radar(f) {
    var p = this.units[0], e = this.units[1];
    this.sangle = (this.sangle+0x0B) & 0xFF;
    var radar = {
      sweep: {dx: Game.int8(Game.hi(this.trig.sin(this.sangle))) >> 1, dy: Game.int8(Game.hi(this.trig.cos(this.sangle))) >> 1},
      blip: false
    };
    if (e.colflg != 0) {
      if (this.missile) {
        this.sound('missile:0');                  // exploding: the missile's buzz silent
      }
      return radar;                               // exploding: no blip
    }
    var t = this.trig.track(this.mb, e.z, e.x, p.z, p.x);
    var rel = (p.angle-(t.angle ^ 0x80)) & 0xFF;  // GARBAG: the enemy's angle relative to the heading
    var d = Game.int8(this.sangle-rel);
    if (d >= 0 && d < 0x0C) {
      this.blip = 0xF0;                           // the sweep passes the enemy
    }
    var dist = this.mb.length(t.dx, t.dz);
    this.tdist = Game.hi(dist);
    if (this.missile) {
      // the missile's buzz: AUDC3 = AUDC4 = ((tdist >> 3) & $0F) ^ $AF, silent from $80 (notes 7.3)
      this.sound('missile:'+(this.tdist >= 0x80 ? 0 : (((this.tdist >> 3) & 0x0F) ^ 0x0F)));
    }
    if (this.tdist >= 0x80) {
      this.eirnge = 0;                            // out of range
      if (this.missile) {
        // a missile that got away: another one at once, or a tank once the timer says so
        if (this.timeout >= 4) {
          this.createTank();
        } else {
          this.createMissile();
        }
      }
    } else {
      if (this.blip == 0) {
        return radar;                             // the sweep has not reached it yet: nothing more
      }
      if (this.blip >= 0xF0) {
        this.sound('ping');
      }
      var b = this.mb.radarBlip(this.trig.sin(rel), this.trig.cos(rel), 0, 316, this.tdist);
      radar.blip = {x: b.x, y: b.y, intensity: (this.blip & 0xE0) >> 4};
      if (this.frame & 2) {
        f.messages.push('ENEMY IN RANGE');        // the game, or the attract without the logo
      }
      if (this.eirnge == 0) {
        this.eirnge = 1;
        this.sound('warning');
      }
    }
    if (this.blip != 0) {
      this.blip = (this.blip-8) & 0xFF;           // DR.BLP
    }
    return radar;
  } // radar

  /**
   * `MAC:WNSHLD` — the crack sequence after the player's death: parts
   * 0..crack/2-1 are drawn (Battlefield), the counter runs 2, 4 .. 34;
   * at 34 (and no shell of the player's in the air) the player respawns —
   * or the game is over.
   */
  windshield() {
    var p = this.units[0];
    if (this.crack <= 32) {
      this.crack += 2;
      return;
    }
    if (p.firect != 0) {
      return;                                     // let the last shell land (it may still score)
    }
    this.crack = 0;
    this.state = 0;
    p.colflg = 0;
    this.ftimer = 0;
    if (this.gover && !this.ended) {
      // the machine is back in its attract mode: silent, the autopilot drives on
      this.attract = true;
      this.objcol = 0;
      this.sounds.push('engineOff');
      this.ended = true;
      this.checkScore();
      return;
    }
    // (a death of the autopilot in the demo after the game: the original would run
    // CKSCOR again on the same score — here the demo just goes on)
    this.action = 0x30;
    this.rgoal = this.random();
    var zlo = this.random(), xlo = this.random();
    do {
      p.z = Game.int16(((this.random() & 0x3F) << 8) | zlo);
      p.x = Game.int16((this.random() << 8) | xlo);
    } while (this.unitCollision(0).hit);
    this.objcol = 0;
    this.eirnge = 0;
    p.angle = this.random();
    if (this.missile) {
      this.createTank();                          // a missile killed him: a tank for sure
    } else if (this.units[1].colflg == 0) {
      this.robotCheck();                          // the enemy is moved in front of him
    }
  } // windshield

  // -------------------------------------------------------------- collisions

  /**
   * `MAC:COLCHK` — each shell in the air against the other unit
   * (`SHRTCK`), the saucer (BZ-M6) and the obstacles; the enemy's shell
   * first.
   */
  collisions() {
    for (var i = 1; i >= 0; i--) {
      var u = this.units[i];
      if (u.firect == 0 || (u.firect & 0x80)) {
        continue;
      }
      if (this.crack == 0 && this.gover) {
        continue;                                 // game over: only while the crack still runs
      }
      if (this.shellHitsUnit(i, 1-i)) {
        continue;
      }
      if (this.saucerCheck(i)) {
        continue;
      }
      for (var k = 0; k < this.obstacles.length; k++) {
        var o = this.obstacles[k];
        var dist = this.mb.distance(u.shellZ, u.shellX, o.z, o.x);
        var q = dist >> 2;                        // CMP #$80 / ROR twice: the arithmetic shift
        if ((q >> 8) != 0) {
          continue;                               // too far (or negative)
        }
        if (this.shellRadius[o.type] < (q & 0xFF)) {
          continue;
        }
        u.firect = 0xA0;                          // the shell explodes at the obstacle
        this.sound('explosionSoft');
        break;
      }
    }
  } // collisions

  /**
   * `MAC:SHRTCK` — the shell of unit `shooter` against unit `target`:
   * within R = 56 + 1.5·a of distance/4, a from the facings' difference
   * (notes 9.7). A hit sets the target's flag, scores, explodes the
   * shell, starts the debris.
   * @param {number} shooter - 0 player, 1 enemy
   * @param {number} target
   * @returns {boolean} A hit.
   */
  shellHitsUnit(shooter, target) {
    var s = this.units[shooter], t = this.units[target];
    if (t.colflg != 0) {
      return false;
    }
    var dist = this.mb.distance(s.shellZ, s.shellX, t.z, t.x);
    if (dist < 0) {
      return false;
    }
    var q = dist >> 2;
    if ((q >> 8) != 0) {
      return false;                               // >= $400
    }
    q &= 0xFF;
    if (this.missile) {
      // the missile is hit only when it flies low (under TOP = $200)
      if ((this.pieceHeights[6] & 0xFFFF) >= 0x200) {
        return false;
      }
    }
    var a = Game.int8((s.angle-t.angle) << 1);
    if (a < 0) {
      a = (-a) & 0xFF;
    }
    a >>= 2;
    if (this.missile) {
      a = (a+0x18) & 0xFF;
    } else {
      a >>= 1;
    }
    var r = (a+(a >> 1)+0x38) & 0xFF;
    if (r < q) {
      return false;
    }
    // a hit
    t.colflg = 0x20;
    this.timeout = 0;
    if (target == 0) {
      this.crack = 2;
      this.bounce = 0xFF;
      if (!this.attract) {
        this.lives = (this.lives-1) & 0xFF;
        if (this.lives == 0) {
          this.gover = 1;
        }
      }
    }
    var oldLo = s.hitsLo, oldHi = s.hitsHi;
    var points = 1;
    if (shooter == 0) {
      points = this.missile ? 2 : (this.isSupertank() ? 3 : 1);
    }
    Game.addScore(s, points);
    if (shooter == 0) {
      this.newLife(oldLo, oldHi);
    }
    s.firect = 0x80;                              // the shell explodes
    this.sound(target == 0 ? 'explosionLoud' : 'explosionSoft');
    if (shooter == 0) {
      this.initDebris();
    }
    return true;
  } // shellHitsUnit

  /**
   * `MAC:NEWLIF` — a life at the bonus threshold of the DIP (old <= T <
   * new, BCD), and at 100 000 (BZ-M6: the 1812 and the freeze).
   */
  newLife(oldLo, oldHi) {
    var p = this.units[0];
    var threshold = this.bonusTable[(this.dip >> 4) & 3];
    if (threshold == 0) {
      return;
    }
    if (p.hitsHi != 0) {
      if (oldHi == 0) {
        this.gover = 0;
        this.lives = (this.lives+1) & 0xFF;
        // SUPER: the world freezes until channel 1 is idle again — the 1812 is
        // 13 notes of 48 NMI = 624 NMI = 39 frames, then one more frame
        this.superBonus = 40;
        this.sound('1812');
      }
      return;
    }
    if (threshold < oldLo || threshold >= p.hitsLo) {
      return;
    }
    this.lives = (this.lives+1) & 0xFF;
    this.gover = 0;
    this.sound('life');
  } // newLife

  /**
   * `MAC:EXINIT` — the six pieces start at the enemy's position with
   * the ROM's upward speeds and random orientations.
   */
  initDebris() {
    var e = this.units[1];
    this.pieces = [];
    for (var i = 0; i < 6; i++) {
      this.pieces.push({z: e.z, x: e.x, height: 0, vy: this.debrisVY[i], angle: this.random()});
    }
    for (var k = 0; k < 6; k++) {
      this.pieceHeights[k] = 0;
    }
  } // initDebris

  /**
   * `MAC:QWIKCK` — the player's shell against a fast enemy (the missile,
   * the supertank) once more every frame.
   * @returns {boolean} A hit.
   */
  quickCheck() {
    var p = this.units[0];
    if (p.firect != 0 && !(p.firect & 0x80)) {
      return this.shellHitsUnit(0, 1);
    }
    return false;
  } // quickCheck

  /**
   * `MAC:SAUCHK` — the shell of a unit against the saucer: alive, not dying,
   * within $90 of distance/4. A hit starts the saucer's death, explodes the
   * shell; the player's shell scores 5 000 (the enemy's nothing, notes 9.1).
   * @param {number} shooter - 0 player, 1 enemy
   * @returns {boolean} A hit (the shell is done for this step).
   */
  saucerCheck(shooter) {
    if (this.saucer == 0 || this.scolfg != 0) {
      return false;
    }
    var u = this.units[shooter];
    var dist = this.mb.distance(u.shellZ, u.shellX, this.saucerZ, this.saucerX);
    var q = dist >> 2;                            // CMP #$80 / ROR twice: the arithmetic shift
    if ((q >> 8) != 0 || (q & 0xFF) > 0x90) {
      return false;
    }
    this.scolfg = 0x40;
    this.sound('disintHit');
    u.firect = 0xA0;
    if (shooter == 0) {
      // EXPCNT gets $A0 only through the player's index; the loud bit lands in an unused cell
      this.sound('explosionSaucer');
      var p = this.units[0];
      var oldLo = p.hitsLo, oldHi = p.hitsHi;
      Game.addScore(p, 5);
      this.newLife(oldLo, oldHi);
    }
    return true;
  } // saucerCheck

  /**
   * `MAC:SHUPDT` — the shells fly: one step of their velocity, the range down.
   */
  moveShells() {
    for (var i = 1; i >= 0; i--) {
      var u = this.units[i];
      if (u.firect == 0 || (u.firect & 0x80)) {
        continue;
      }
      u.firect--;
      u.shellZ = Game.int16(u.shellZ+u.shellVZ);
      u.shellX = Game.int16(u.shellX+u.shellVX);
    }
  } // moveShells

  /**
   * `MAC:OBJOBJ` — a unit against the obstacles and the other unit:
   * the player within $480 of any obstacle, the enemy within the type's
   * radius; the units within 5 (high byte) of each other.
   * @param {number} index - 0 player, 1 enemy
   * @returns {{hit: boolean, unit: boolean}} `unit` when the collision is with the other unit.
   */
  unitCollision(index) {
    var u = this.units[index];
    for (var k = 0; k < this.obstacles.length; k++) {
      var o = this.obstacles[k];
      var dist = this.mb.distance(u.z, u.x, o.z, o.x) & 0xFFFF;
      if (index == 0) {
        if (dist <= 0x480) {
          return {hit: true, unit: false};
        }
      } else {
        if (this.missile) {
          var d15 = dist+(dist >> 1);             // 3/2 of the distance; an overflow means no collision
          if (d15 > 0xFFFF) {
            continue;
          }
          dist = d15;
        }
        if (dist <= this.unitRadius[o.type]) {
          return {hit: true, unit: false};
        }
      }
    }
    if (this.units[0].colflg == 0 && this.units[1].colflg == 0) {
      var other = this.units[1-index];
      var dd = this.mb.distance(u.z, u.x, other.z, other.x);
      var limit = this.missile ? 3 : 5;
      if (Game.hi(dd) <= limit) {
        return {hit: true, unit: true};
      }
    }
    return {hit: false, unit: false};
  } // unitCollision

  // ------------------------------------------------------------------ enemy

  /**
   * `MAC:ROBCHK` — a new enemy: a missile when the score allows (100 000, or
   * the DIP's level) and the coin says so ("FUDGE POKEY RANDOMNESS": bit 0
   * of the random byte XOR the previous one), else a tank.
   */
  robotCheck() {
    var p = this.units[0];
    if (this.gover) {
      this.createTank();
      return;
    }
    var missileAllowed = p.hitsHi != 0 || p.hitsLo >= this.missileLevel[(this.dip >> 2) & 3];
    if (missileAllowed) {
      var r = this.random();
      var flip = (r ^ this.oldrnd) & 1;
      this.oldrnd = r;
      if (flip) {
        this.timeout = 2;                         // a shorter wait before the idle timeout
        this.createMissile();
        return;
      }
    }
    this.createTank();
  } // robotCheck

  /**
   * `MAC:R2D3CK` — a missile: counted (the sixth makes the tanks super),
   * at height `STARTZ` = $1800, in attack state, facing the player, up to
   * ±21 degrees ($0F) from the player's heading at the full distance. The
   * buzz's pitch (`CHAN3F/4F`) is the sound board's. Neither the collision
   * flag nor the move counter is touched (the original does not either).
   */
  createMissile() {
    this.missileCount = (this.missileCount+1) & 0xFF;
    this.pieceHeights[6] = 0x1800;
    this.state = 0x80;
    this.missile = true;
    this.objcol2 = 0;
    this.placeEnemy(this.random() & 0x0F);
  } // createMissile

  /**
   * `MAC:TANKCK` + `ROB1` — a tank appears at 3/4 of the sine radius
   * (about 24 575 units, half of it with a coin) at an angle from the
   * player's heading limited by a mask that grows with the player's lead
   * (notes 9.2). The mask sequence is `SEC / ROL` of $0F: $1F, $3F, $7F
   * (the disassembly's comment says $1E/$3C/$78, the code says
   * otherwise).
   */
  createTank() {
    var p = this.units[0], e = this.units[1];
    this.rgoal = this.random();
    this.missile = false;
    e.colflg = 0;
    this.action = 1;
    this.timeout = 1;
    var mask = 0x0F;
    if (!this.attract) {
      var d;
      if (p.hitsHi != 0) {
        d = 7;
      } else {
        d = p.hitsLo-e.hitsLo;                    // the BCD bytes, subtracted in binary
        if (d < 0 || d == 0) {
          d = 0;
        } else if (d >= 7) {
          d = 7;
        }
      }
      var n = d >> 1;
      for (var i = 0; i < n; i++) {
        mask = ((mask << 1) | 1) & 0xFF;
      }
    }
    this.placeEnemy(mask);
  } // createTank

  /**
   * `MAC:ROB1` — the placement: angle = heading + (random & mask), negated
   * with the interrupt counter's bit 6; the offset 3/4·(cos, sin), halved
   * for a tank with a coin.
   * @param {number} mask
   */
  placeEnemy(mask) {
    var p = this.units[0], e = this.units[1];
    var a = this.random() & mask;
    if (!(this.intct & 0x40)) {
      a ^= 0xFF;
    }
    a = (a+p.angle) & 0xFF;
    var c = this.trig.cos(a);
    var zoff = Game.int16(c-(c >> 2));
    var halve = false;
    if (!this.missile) {
      halve = (this.random() & 1) != 0;
      if (halve) {
        zoff = zoff >> 1;
      }
    }
    var s = this.trig.sin(a);
    var xoff = Game.int16(s-(s >> 2));
    if (!this.missile && halve) {
      xoff = xoff >> 1;
    }
    e.z = Game.int16(p.z+zoff);
    e.x = Game.int16(p.x+xoff);
    if (this.missile) {
      var t = this.trig.track(this.mb, e.z, e.x, p.z, p.x);
      e.angle = t.angle;
      this.rgoal = t.angle;
    }
    this.eirnge = 0;
    this.ftimer = 0;
  } // placeEnemy

  /**
   * `MAC:M.SET` — the step of a unit: 3/4 of the high bytes of cos and
   * sin of its facing, sign-extended (`(h >> 1) + (h >> 2)`).
   * @param {number} angle
   * @returns {{dz: number, dx: number}}
   */
  moveDelta(angle) {
    var sh = Game.int8(Game.hi(this.trig.sin(angle)));
    var ch = Game.int8(Game.hi(this.trig.cos(angle)));
    return {dz: (ch >> 1)+(ch >> 2), dx: (sh >> 1)+(sh >> 2)};
  } // moveDelta

  /** `MAC:M.FOR` — one step forward. */
  moveForward(u, scale) {
    var d = this.moveDelta(u.angle);
    u.z = Game.int16(u.z+d.dz*(scale || 1));
    u.x = Game.int16(u.x+d.dx*(scale || 1));
  } // moveForward

  /** `MAC:M.REV` — one step back. */
  moveBack(u) {
    var d = this.moveDelta(u.angle);
    u.z = Game.int16(u.z-d.dz);
    u.x = Game.int16(u.x-d.dx);
  } // moveBack

  /** `MAC:ITANGL` — one step of rotation to the left (1/512 for the player, 1/256 for the enemy). */
  rotateLeft(u) {
    if (u === this.units[0]) {
      var l = u.langle+0x80;
      u.langle = l & 0xFF;
      u.angle = (u.angle+(l >> 8)) & 0xFF;
    } else {
      u.angle = (u.angle+1) & 0xFF;
    }
  } // rotateLeft

  /** `MAC:DTANGL` — one step to the right. */
  rotateRight(u) {
    if (u === this.units[0]) {
      var l = u.langle-0x80;
      u.langle = l & 0xFF;
      u.angle = (u.angle-(l < 0 ? 1 : 0)) & 0xFF;
    } else {
      u.angle = (u.angle-1) & 0xFF;
    }
  } // rotateRight

  /**
   * `MAC:ROBOT` — the enemy tank's frame: the antenna turns; retreating
   * after a collision; a decision when the move counter runs out; else
   * the steering towards the goal with the shots and the advance
   * (notes 9.3). The missile (`BUZBOM`) is BZ-M6.
   */
  robot() {
    var p = this.units[0], e = this.units[1];
    if (e.colflg != 0) {
      return;
    }
    if (this.missile) {
      this.buzzBomb();
      return;
    }
    var oldZ = e.z, oldX = e.x;                   // SAVEIT
    this.rangle = (this.rangle+0x0B) & 0xFF;
    if (this.state & 1) {
      // backing away from a collision, turning as bit 1 says, no collision test
      this.moveBack(e);
      if (this.state & 2) {
        this.rotateLeft(e);
      } else {
        this.rotateRight(e);
      }
      e.trdctr = (e.trdctr-1) & 0xFF;
      if (this.action == 0) {
        this.state &= 0xFC;
        this.rgoal = e.angle;
        this.action = 0x34;
      }
      return;
    }
    if (this.action == 0) {
      this.decide();
      return;
    }
    var delta = Game.int8(e.angle-this.rgoal);
    var adelta = delta < 0 ? (-delta) & 0xFF : delta;
    var super_ = this.isSupertank();
    if (adelta >= this.skill) {
      // a pivot: two steps (four for the supertank), a shot after each
      var steps = super_ ? 4 : 2;
      for (var i = 0; i < steps; i++) {
        if (delta < 0) {
          this.rotateLeft(e);
        } else {
          this.rotateRight(e);
        }
        this.fireIt();
      }
      return;
    }
    if (delta != 0) {
      if (delta < 0) {
        this.rotateLeft(e);
      } else {
        this.rotateRight(e);
      }
    }
    this.fireIt();
    // the distance to the player: TEMP1/TEMP2 as TRACK left them
    var t = this.trig.track(this.mb, e.z, e.x, p.z, p.x);
    var dist = Game.hi(this.mb.length(t.dz, t.dx));
    if (dist < (super_ ? 8 : 5)) {
      return;                                     // close enough: stand
    }
    var d = this.moveDelta(e.angle);
    if (super_) {
      d.dz <<= 1;
      d.dx <<= 1;
    }
    e.z = Game.int16(e.z+d.dz);
    e.x = Game.int16(e.x+d.dx);
    var c = this.unitCollision(1);
    if (!c.hit) {
      e.trdctr = (e.trdctr+1) & 0xFF;
      if (e.angle == this.rgoal) {
        e.z = Game.int16(e.z+d.dz);
        e.x = Game.int16(e.x+d.dx);
        c = this.unitCollision(1);
        if (!c.hit) {
          return;
        }
      } else {
        return;
      }
    }
    // a collision: back out; an obstacle starts the retreat
    if (!this.attract) {
      if (!c.unit) {
        this.state |= (this.random() & 2) | 1;
        this.action = 0x30;
      }
    } else {
      this.state |= c.unit ? 0xFF : 0;            // the attract branch ORs the result byte as it is
      this.action = 0x30;
    }
    e.z = oldZ;
    e.x = oldX;
  } // robot

  /**
   * `MAC:R.40$` — the decision: attract → Mild; after 16 s of life, a
   * coin, or 100 000 → Hard; else by the lead: equal → Medium, behind →
   * Mild, ahead → Hard.
   */
  decide() {
    var p = this.units[0], e = this.units[1];
    if (this.attract) {
      this.decideRandom();
      return;
    }
    if (this.ftimer == 0xFF || !(this.random() & 1) || p.hitsHi != 0) {
      this.decideAttack();
      return;
    }
    var d = p.hitsLo-e.hitsLo;
    if (d == 0) {
      // R.EVAD: one in eight retreats, else 90 degrees aside
      if ((this.intct & 7) == 0) {
        this.state |= 1;
      } else {
        this.state = 0;
        this.rgoal = this.trig.track(this.mb, e.z, e.x, p.z, p.x).angle ^ 0x40;
      }
      this.action = 0x40;
    } else if (d < 0) {
      this.decideRandom();
    } else {
      this.decideAttack();
    }
  } // decide

  /** `MAC:R.RAND` — Mild: the goal wanders by a random 0..31. */
  decideRandom() {
    var r = this.random() & 0x1F;
    if (this.intct & 0x80) {
      this.rgoal = (r+this.rgoal) & 0xFF;
    } else {
      this.rgoal = (r-this.rgoal-1) & 0xFF;       // SBC with the carry clear
    }
    this.state = 0;
    this.react(0);
  } // decideRandom

  /** `MAC:R.ATCK` — Hard: the goal is the player. */
  decideAttack() {
    var p = this.units[0], e = this.units[1];
    this.rgoal = this.trig.track(this.mb, e.z, e.x, p.z, p.x).angle;
    this.state = 0x80;
    this.react(0x80);
  } // decideAttack

  /**
   * `MAC:REACT` — the move counter (4 for an attack, $40 otherwise) and
   * the close firing angle, which alternates between $14/$10 and 2.
   * @param {number} a - The accumulator on entry: the state byte.
   */
  react(a) {
    if (this.attract) {
      this.action = 0x30;
      this.skill = 0x14;
      return;
    }
    if (a >= 5) {
      this.action = 4;
    } else {
      this.action = 0x40;                         // (5 - a - 1) << 4 with a = 0
    }
    if (this.skill & 0x80) {
      this.skill = 0x14;
    } else {
      var s = 10-this.skill;
      this.skill = ((s < 0 ? 1 : s) << 1) & 0xFF;
    }
  } // react

  /**
   * `MAC:FIREIT` — the enemy shoots when it has been alive 2 s, when the
   * rookie rules allow (under 2 000 points: the player must face it
   * within 45 degrees and be nearer than 9 216), when its facing is
   * within 0..1 of the angle to the player, when its shell is free and
   * the player alive.
   */
  fireIt() {
    var p = this.units[0], e = this.units[1];
    if (this.ftimer < 0x20) {
      return;
    }
    if (this.ftimer != 0xFF && p.hitsHi == 0 && (p.hitsLo >> 1) == 0) {
      if (this.pturn >= 0x20 || this.tdist >= 0x24) {
        return;
      }
    }
    var t = this.trig.track(this.mb, e.z, e.x, p.z, p.x);
    var d = Game.int8(t.angle-e.angle);
    if (d < 0) {
      d = ((d ^ 0xFF)+2) & 0xFF;                  // -d + 1: never 0 or 1
    }
    if (d >= 2) {
      return;
    }
    if (e.firect != 0 || p.colflg != 0) {
      return;
    }
    e.firect = 0x7F;
    this.sound('shellEnemy');
    e.shellVZ = this.trig.cos(e.angle) >> 7;
    e.shellVX = this.trig.sin(e.angle) >> 7;
    e.shellZ = e.z;
    e.shellX = e.x;
  } // fireIt

  /**
   * `MAC:BUZBOM` — the missile's frame, in place of `ROBOT` (notes 9.4):
   * the exhaust picture cycles; while it stands in an obstacle low down it
   * rises $100 a frame; the goal turns so it never attacks from behind
   * (within 90 degrees of the player's heading: ±2 a frame) and follows
   * the angle to the player (0: nothing; 1..2: −1; ≥ 3: −2; −1..−3: +2;
   * ≤ −4: +1 — the code, not the disassembly's comment); far away it weaves
   * (`goal ± (frame & $1F)`, the side from frame bit 3) unless it is the
   * first missile of the game or the score has brought the threshold down
   * to the distance; it flies (cos, sin) >> 6 a frame and sinks $100 a
   * frame when free. A low collision with the player kills both; with an
   * obstacle the move is undone and the rise begins; high up obstacles are
   * flown over.
   */
  buzzBomb() {
    var p = this.units[0], e = this.units[1];
    e.trdctr = (e.trdctr+1) & 0xFF;
    var height = this.pieceHeights[6] & 0xFFFF;
    var low = height <= 0x200;                    // TOP >= height
    if (low && this.objcol2) {
      this.pieceHeights[6] = Game.int16(height+0x100);
      return;
    }
    // INSURE NO BACK ATTACKS
    var t = Game.int8(p.angle-this.rgoal);
    var at = t < 0 ? (-t) & 0xFF : t;
    if (at < 0x40) {
      this.rgoal = (this.rgoal+(t >= 0 ? -2 : 2)) & 0xFF;
    } else {
      var a = this.trig.track(this.mb, e.z, e.x, p.z, p.x).angle;
      var d = Game.int8(this.rgoal-a);
      if (d > 0) {
        this.rgoal = (this.rgoal-(d >= 3 ? 2 : 1)) & 0xFF;
      } else if (d < 0) {
        this.rgoal = (this.rgoal+(d >= -3 ? 2 : 1)) & 0xFF;
      }
    }
    // the weave
    var angle = this.rgoal;
    if (this.missileCount != 0) {
      var threshold;
      if (p.hitsHi != 0) {
        threshold = 8;
      } else {
        // BCD(MISLVL + $25) minus the score's low byte in binary (the "BUG?" of the disassembly)
        threshold = (Game.bcdAdd8(this.missileLevel[(this.dip >> 2) & 3], 0x25)-p.hitsLo) & 0xFF;
        if ((threshold & 0x80) || threshold < 8) {
          threshold = 8;
        }
      }
      if (threshold < this.tdist) {
        var amp = this.frame & 0x1F;
        angle = ((this.frame & 8) ? this.rgoal-amp : this.rgoal+amp) & 0xFF;
      }
    }
    e.angle = angle;
    var dz = this.trig.cos(angle) >> 6;
    var dx = this.trig.sin(angle) >> 6;
    var oldZ = e.z, oldX = e.x;
    e.z = Game.int16(e.z+dz);
    e.x = Game.int16(e.x+dx);
    if (this.quickCheck()) {
      return;                                     // blown up on the way
    }
    var c = this.unitCollision(1);
    if (!c.hit) {
      this.objcol2 = 0;
      if (height != 0) {
        this.pieceHeights[6] = Game.int16(height-0x100);
      }
      return;
    }
    if (!low) {
      return;                                     // high enough: over it
    }
    if (c.unit) {
      // BLOW'M BOTH UP: the crack, the bounce, a point for the enemy, the
      // debris of the missile, a soft explosion, a life
      p.colflg = 0x20;
      e.colflg = 0x20;
      this.crack = 2;
      this.bounce = 0xFF;
      Game.addScore(e, 1);
      this.sound('missile:0');
      this.initDebris();
      this.sound('explosionMissile');
      if (!this.attract) {
        this.lives = (this.lives-1) & 0xFF;
        if (this.lives == 0) {
          this.gover = 1;
        }
      }
      return;
    }
    e.z = oldZ;
    e.x = oldX;
    this.objcol2 = 1;
  } // buzzBomb

  // ------------------------------------------------------------------ saucer

  /**
   * `MAC:SAUCMV` — the saucer (notes 9.5): dying, its intensity swells and
   * fades over 32 frames, then a random wait; alive, it spins +8 a frame
   * and moves by its velocity while its timer runs, then draws a new
   * velocity (two signed random bytes) and timer (a random byte halved);
   * absent, it waits for the timer once the score has reached 2 000 and
   * appears at a random absolute position (the high bytes random, the low
   * bytes as they were).
   */
  saucerMove() {
    var p = this.units[0];
    if (this.scolfg) {
      var a = this.scolfg;
      if (a >= 0x30) {
        a = (0x60-a) & 0xFF;
      }
      this.sint = ((a+8) << 2) & 0xF0;
      this.scolfg = (this.scolfg-2) & 0xFF;
      if (this.scolfg == 0) {
        this.stimer = this.random();
        this.saucer = 0;
      }
      return;
    }
    if (this.saucer) {
      this.scangl = (this.scangl+8) & 0xFF;
      if (this.stimer) {
        this.saucerZ = Game.int16(this.saucerZ+this.sincZ);
        this.saucerX = Game.int16(this.saucerX+this.sincX);
        this.stimer--;
        return;
      }
      this.saucerMotion();
      return;
    }
    if ((p.hitsLo >> 1) == 0) {
      return;                                     // the score's low byte under $02: too low
    }
    if (this.stimer) {
      this.stimer--;
      return;
    }
    this.saucerZ = Game.int16((this.random() << 8) | (this.saucerZ & 0xFF));
    this.saucerX = Game.int16((this.random() << 8) | (this.saucerX & 0xFF));
    this.saucer = 1;
    this.saucerMotion();
  } // saucerMove

  /** `SAUCMV 30$` — a new velocity and timer for the saucer. */
  saucerMotion() {
    this.sincZ = Game.int8(this.random());
    this.sincX = Game.int8(this.random());
    this.stimer = this.random() >> 1;
  } // saucerMotion

  // ----------------------------------------------------------------- volcano

  /**
   * `MAC:VOLCNO` — the five rocks of the volcano, moved before every frame
   * (notes 5): a free slot starts one with a chance of 1 in 8 (life $1F,
   * a horizontal speed of 1..4 plus the carry on entry — set from `LSR
   * SYNC` for the first rock of a frame, else the carry the last moved
   * rock's X add left — negated by one's complement for the left, a
   * vertical speed 5..12); a live one falls by gravity, dies under −94 or
   * when its life runs out. The bytes are kept as the 6502 keeps them: the
   * ground test reads the new low byte with the old high byte and its
   * compare feeds the high byte's carry. Pure decoration — the original
   * reads the same random register, whose sequence is not reproducible
   * anyway (notes 9.9) — so it draws on `decorRandom`, and the game's own
   * stream is left as it was.
   */
  volcano() {
    var r = this.decorRandom;
    var carry = 1;                                // LSR SYNC left it set
    for (var i = 4; i >= 0; i--) {
      var k = this.rocks[i];
      if (k.ttl == 0) {
        if (r() & 7) {
          continue;
        }
        k.ttl = 0x1F;
        var vx = ((r() & 3)+1+carry) & 0xFF;     // ADC #1 with the carry as it stands, then clear
        carry = 0;
        if (r() & 0x40) {
          vx ^= 0xFF;
        }
        k.vx = vx;
        k.vy = ((r() & 7)+5) & 0xFF;
        k.xlo = k.xhi = k.ylo = k.yhi = 0;
        continue;
      }
      k.ttl--;
      if (k.ttl == 0) {
        k.xlo = k.xhi = k.ylo = k.yhi = 0;
        continue;
      }
      k.vy = (k.vy-1) & 0xFF;
      var vy = k.vy, hiY = (vy & 0x80) ? 0xFF : 0;
      var sum = k.ylo+vy;
      var c = sum > 0xFF ? 1 : 0;
      k.ylo = sum & 0xFF;
      if (k.yhi & 0x80) {
        if (k.ylo < 0xA2) {
          k.ttl = 0;                              // under the ground
          k.xlo = k.xhi = k.ylo = k.yhi = 0;
          continue;
        }
        c = 1;                                    // the CMP left the carry set
      }
      k.yhi = (k.yhi+hiY+c) & 0xFF;
      var vx2 = k.vx, hiX = (vx2 & 0x80) ? 0xFF : 0;
      sum = k.xlo+vx2;
      c = sum > 0xFF ? 1 : 0;
      k.xlo = sum & 0xFF;
      sum = k.xhi+hiX+c;
      carry = sum > 0xFF ? 1 : 0;
      k.xhi = sum & 0xFF;
    }
  } // volcano

  /**
   * `MAC:MOUNTS` — the rocks as dots from the crater, when the crater is in
   * view ($39 <= facing < $88): the crater at (heading·8 − $605, 94 −
   * bounce/16), each rock at its offset with the intensity `(ttl << 3) &
   * $E0`.
   * @returns {Array} `[{x, y, intensity}]`
   */
  volcanoDots() {
    var p = this.units[0];
    if (p.angle < 0x39 || p.angle >= 0x88) {
      return [];
    }
    var heading = ((p.angle << 1) | (p.langle >> 7)) & 0x1FF;
    var x0 = heading*8-0x605;
    var y0 = 94-(this.bounce >> 4);
    var out = [];
    this.rocks.forEach((k) => {
      if (k.ttl) {
        out.push({x: x0+Game.int16((k.xhi << 8) | k.xlo), y: y0+Game.int16((k.yhi << 8) | k.ylo), intensity: ((k.ttl << 3) & 0xE0) >> 4});
      }
    });
    return out;
  } // volcanoDots

  // --------------------------------------------------------------- game over

  /**
   * `MAC:CKSCOR` — after the last crack: does the score beat an entry of
   * the table? Then the entries move down, the score goes in, the loops
   * stop, the 1812 plays and the initials are asked for — unless the
   * player's name is known, which goes straight into the table and on to
   * the table screen. Not good enough: the demo goes on with GAME OVER for
   * 128 frames, then the table (the original waits for its idle timer,
   * about 65 s — shortened here), then the model is told.
   */
  checkScore() {
    var p = this.units[0];
    var score = Game.score(p);
    this.timeout = 0;
    this.dsplay = 0;
    this.entry = -1;
    for (var i = 0; i < 10; i++) {
      if (this.hiScores[i].score < score) {
        this.entry = i;
        break;
      }
    }
    if (this.entry < 0) {
      this.notify.push({id: 'gameOver', score: score, name: this.playerName, qualified: false});
      this.timeout = 3;
      this.frame = 0x81;
      return;
    }
    this.frame = 0;
    this.letr = 0;
    this.objcol = 0;
    this.scolfg = 0;
    this.saucer = 0;
    this.hiScores.splice(this.entry, 0, {score: score, name: this.playerName});
    this.hiScores.length = 10;
    this.ltimer = 4;
    this.letters = [0x16, 0x4C, 0x4C];
    this.fireOld = this.controls.fire;
    this.typed = null;
    this.fanfare = 40;
    if (this.playerName) {
      this.notify.push({id: 'gameOver', score: score, name: this.playerName, qualified: true});
      this.sounds.push('1812');                   // the fanfare for the turkey, even though the attract is silent
      this.initialsDone();
      return;
    }
    this.gover |= 0x80;
    this.sound('1812');
    this.notify.push({id: 'gameOver', score: score, name: false, qualified: true});
  } // checkScore

  /**
   * `MAC:HISCRE` — the initials screen: the timer of 1 024 frames ends it;
   * the 1812 over, a loud explosion once (the "cheap trick" on the enemy's
   * score byte); the score line; the four texts; the right lever changes
   * the letter (`LETCHK`: after 4 frames held, then every 4), a typed
   * letter sets it (the remake's shortcut), the fire button's edge (or
   * Enter) takes it; the third takes them into the table.
   * @param {Object} f - The frame.
   * @returns {Object}
   */
  initialsScreen(f) {
    var e = this.units[1];
    f.screen = 'initials';
    f.lives = 0;
    if (this.timeout >= 4) {
      this.initialsDone();
      f.initials = {letters: Game.lettersText(this.letters), index: this.letr};
      return f;
    }
    if (this.fanfare) {
      this.fanfare--;
      if (this.fanfare == 0 && e.hitsLo != 0) {
        e.hitsLo = 0;
        this.sound('explosionLoud');
      }
    }
    // LETCHK
    var c = this.controls;
    if (c.right == 0) {
      this.ltimer = 4;
    } else {
      this.ltimer = (this.ltimer-1) & 0xFF;
      if (this.ltimer == 0) {
        var code = this.letters[this.letr];
        if (c.right < 0) {
          code -= 2;
          if (code < 0x16) {
            code = 0x4A;
          }
        } else {
          code += 2;
          if (code >= 0x4C) {
            code = 0x16;
          }
        }
        this.letters[this.letr] = code;
        this.ltimer = 4;
      }
    }
    var confirm = c.fire && !this.fireOld;
    this.fireOld = c.fire;
    if (this.typed !== null) {
      var typed = this.typed;
      this.typed = null;
      if (typed == 'Enter') {
        confirm = true;
      } else {
        var index = Game.LETTER_CODES.indexOf(typed, 1);
        if (index > 0 && index <= 37) {
          this.letters[this.letr] = index << 1;
        }
      }
    }
    if (confirm) {
      if (this.letr >= 2) {
        this.initialsDone();
      } else {
        this.letr++;
        this.letters[this.letr] = 0x16;
      }
    }
    f.initials = {letters: Game.lettersText(this.letters), index: this.letr};
    return f;
  } // initialsScreen

  /**
   * `HISCRE 60$` — the initials go into the table's entry and the table
   * screen comes: TIMOUT 3, GOVER 3, DSPLAY $81, FRAME $81 (127 frames).
   */
  initialsDone() {
    if (this.entry >= 0 && !this.hiScores[this.entry].name) {
      var name = Game.lettersText(this.letters).replace(/-/g, ' ').replace(/\s+$/, '');
      this.hiScores[this.entry].name = name;
      this.notify.push({id: 'initials', name: name});
    }
    this.timeout = 3;
    this.gover = 3;
    this.dsplay = 0x81;
    this.frame = 0x81;
  } // initialsDone

  /**
   * `MAC:DISTBL` — the high score table screen: the score line, HIGH
   * SCORES, the ten entries, the bonus line from the DIP.
   * @param {Object} f - The frame.
   * @returns {Object}
   */
  tableScreen(f) {
    f.screen = 'table';
    f.hiScores = this.hiScores.map((e) => ({score: e.score, name: e.name}));
    var threshold = this.bonusTable[(this.dip >> 4) & 3];
    f.bonus = threshold == 0 ? false : Game.bcdAdd8(threshold, 1);
    return f;
  } // tableScreen

  // ----------------------------------------------------------------- player

  /**
   * `MAC:MOTION` — the player's frame: in the attract the autopilot
   * (forward and back by turns, turning after the enemy); in the game
   * the levers through `MTAB`, the obstacle test, the fire button.
   */
  motion() {
    var p = this.units[0], e = this.units[1];
    if (this.attract) {
      // LOGO: BZ-M8
      if (this.crack) {
        return;
      }
      if (this.frame & 0x40) {
        this.moveBack(p);
      } else {
        this.moveForward(p);
      }
      var zhi = Game.hi(e.z);
      if (!(zhi & 0x80)) {
        this.rotateRight(p);
      } else if (zhi & 0x40) {
        this.rotateLeft(p);
      }
      return;
    }
    if (p.colflg != 0) {
      return;
    }
    var oldZ = p.z, oldX = p.x;
    var c = this.controls;
    var moved = true;
    var l = c.left, r = c.right;
    if (l == 1 && r == 1) {                       // M.FF
      this.moveForward(p);
      this.moveForward(p);
      p.trdctr = (p.trdctr+1) & 0xFF;
    } else if (l == -1 && r == -1) {              // M.FR
      this.moveBack(p);
      this.moveBack(p);
      p.trdctr = (p.trdctr-1) & 0xFF;
    } else if (l == 1 && r == -1) {               // M.PR
      this.rotateRight(p);
      this.rotateRight(p);
    } else if (l == -1 && r == 1) {               // M.PL
      this.rotateLeft(p);
      this.rotateLeft(p);
    } else if (l == 1 && r == 0) {                // M.RTF
      this.rotateRight(p);
      this.moveForward(p);
      p.trdctr = (p.trdctr+1) & 0xFF;
    } else if (l == 0 && r == 1) {                // M.LTF
      this.rotateLeft(p);
      this.moveForward(p);
      p.trdctr = (p.trdctr+1) & 0xFF;
    } else if (l == -1 && r == 0) {               // M.LTR
      this.rotateLeft(p);
      this.moveBack(p);
      p.trdctr = (p.trdctr-1) & 0xFF;
    } else if (l == 0 && r == -1) {               // M.RTR
      this.rotateRight(p);
      this.moveBack(p);
      p.trdctr = (p.trdctr-1) & 0xFF;
    } else {                                      // M.STOP
      moved = false;
    }
    if (moved) {
      // M.NEXT (the pivots go through it too): the obstacle test
      if (this.unitCollision(0).hit) {
        p.z = oldZ;
        p.x = oldX;
        if (this.objcol == 0) {
          this.sound('boing');
          this.bounce = 0x3F;
          this.objcol = 1;
        }
      } else {
        this.objcol = 0;
      }
    }
    this.sound(moved ? 'engineHigh' : 'engineLow');
    if (this.objcol) {
      this.sound('blocked');
    }
    // the fire button: level-triggered, one shell at a time
    if (p.firect == 0 && c.fire) {
      p.firect = 0x7F;
      this.sound('shellPlayer');
      var division = p.langle >> 7;
      p.shellVZ = this.trig.cos9(p.angle, division) >> 7;
      p.shellVX = this.trig.sin9(p.angle, division) >> 7;
      p.shellZ = p.z;
      p.shellX = p.x;
    }
  } // motion

} // Game
