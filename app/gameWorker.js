const { Game } = await import('./game.js?ver='+window.srcVersion);
const { Battlefield } = await import('./battlefield.js?ver='+window.srcVersion);
// begin code

/**
 * The game program of the worker. It is glued at run time out of this
 * module and the ones it imports (svision `ModuleWorker`, the list in
 * `MainModel.WORKER_SOURCES`), ticks at the original's frame rate — one
 * tick every 16 NMI, 1000/(246.09/16) ms (notes 1) — runs the game
 * ({@link Game}) and composes the frame ({@link Battlefield}) into the
 * segments the model draws. The same class runs under Node for the tools:
 * `new GameWorker(post)` with `handleMessage()` and `tick()`, no timers
 * (app/WORKER-PROTOCOL.md).
 *
 * The clock is an accumulator over `performance.now()`: as many ticks as
 * the wall clock owes, at most 8 after a sleep, then the last frame is
 * posted (the original redraws the same list 2.67 times a frame; here the
 * model keeps it until the next one). The randomness is the seeded
 * mulberry32 of METHODOLOGY with the seed of the `init` message — the
 * tools pass a fixed one, the game the clock; the volcano's rocks draw on
 * a second stream from the same seed (Game.volcano).
 *
 * The end of a game (BZ-M6) is played out by the game itself — the demo
 * with GAME OVER, the initials, the table — and reported as messages:
 * `gameOver` (the score, the name when known), `initials` (the letters
 * entered) and `gameOverDone` (the sequence is over, the worker stops).
 */
export class GameWorker {

  /** one game frame: 16 NMI at 3 kHz/12 (notes 1) */
  static get TICK_MS() { return 16*12*4096/12096000*1000; }

  /**
   * @param {Function} post - Sends a message to the model (`postMessage`).
   */
  constructor(post) {
    this.post = post;
    this.data = null;
    this.game = null;
    this.battlefield = null;
    this.seed = 0;
    this.controls = {left: 0, right: 0, fire: false};
    this.typed = null;              // a letter for the initials, sent with the next tick
    this.actions = {leftForward: false, leftBack: false, rightForward: false, rightBack: false, forward: false, back: false, left: false, right: false, fire: false};
    this.running = false;
    this.paused = false;
    this.timer = null;
    this.lastTime = 0;
    this.accumulator = 0;
    this.frame = null;
    this.headless = false;
  } // constructor

  /**
   * mulberry32 as a byte source: `seededSource(seed)()` is 0..255.
   * @param {number} seed
   * @returns {Function}
   */
  static seededSource(seed) {
    var a = seed >>> 0;
    return function() {
      a = (a+0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t+Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 8) & 0xFF;
    };
  } // seededSource

  /**
   * A message from the model (or a tool).
   * @param {Object} msg
   */
  handleMessage(msg) {
    switch (msg.id) {
      case 'init':
        // the ROM data, the seed, the mode; the game starts at once
        this.data = msg.data;
        this.seed = msg.seed >>> 0;
        this.headless = !!msg.headless;
        this.battlefield = new Battlefield(this.data);
        this.game = new Game(this.data.tables, {
          random: GameWorker.seededSource(this.seed),
          decorRandom: GameWorker.seededSource((this.seed ^ 0x5A5A5A5A) >>> 0),
          attract: !!msg.attract,
          dip: msg.dip,
          hiScore: msg.hiScore || 0,
          hiScores: msg.hiScores,
          playerName: msg.playerName || ''
        });
        if (typeof msg.setup === 'function') {
          msg.setup(this.game);                   // the tools: a state to start from
        }
        this.frame = null;
        if (!this.headless) {
          this.start();
        }
        break;
      case 'controls':
        if (msg.action in this.actions) {
          this.actions[msg.action] = !!msg.value;
          this.controls = GameWorker.levers(this.actions);
        }
        break;
      case 'levers':
        // the raw levers (touch sliders, tools): -1, 0, 1 each
        this.controls = {left: msg.left | 0, right: msg.right | 0, fire: !!msg.fire};
        break;
      case 'letter':
        // a keyboard letter (A-Z, 0-9, space) or 'Enter' for the initials screen
        this.typed = msg.key;
        break;
      case 'pause':
        this.paused = true;
        break;
      case 'continue':
        this.paused = false;
        break;
      case 'reset':
        this.stop();
        this.game = null;
        break;
      case 'tick':
        // headless: exactly one frame, posted
        if (this.game) {
          this.tick();
          this.postFrame();
        }
        break;
    }
  } // handleMessage

  /**
   * The two levers from the actions: the lever keys directly, the
   * simplified scheme (forward/back/left/right) through the table of
   * `MTAB` read backwards — forward = both forward, left = pivot left,
   * forward + left = the right lever alone (notes 8.2).
   * @param {Object} a - The action states.
   * @returns {{left: number, right: number, fire: boolean}}
   */
  static levers(a) {
    var left = (a.leftForward ? 1 : 0)-(a.leftBack ? 1 : 0);
    var right = (a.rightForward ? 1 : 0)-(a.rightBack ? 1 : 0);
    if (left == 0 && right == 0) {
      var fwd = (a.forward ? 1 : 0)-(a.back ? 1 : 0);
      var turn = (a.left ? 1 : 0)-(a.right ? 1 : 0);     // +1 left
      if (fwd != 0 && turn == 0) {
        left = right = fwd;
      } else if (fwd == 0 && turn != 0) {
        left = -turn;
        right = turn;
      } else if (fwd != 0) {
        // turning while moving: one lever in the middle
        if (turn > 0) {
          left = fwd > 0 ? 0 : fwd;
          right = fwd > 0 ? fwd : 0;
        } else {
          left = fwd > 0 ? fwd : 0;
          right = fwd > 0 ? 0 : fwd;
        }
      }
    }
    return {left: left, right: right, fire: !!a.fire};
  } // levers

  /**
   * One game frame.
   */
  tick() {
    var controls = this.controls;
    if (this.typed !== null) {
      controls = Object.assign({typed: this.typed}, controls);
      this.typed = null;
    }
    var state = this.game.tick(controls);
    var segments = this.battlefield.frame(state);
    this.frame = {
      id: 'frame',
      tick: state.tick,
      score: state.score,
      lives: state.lives,
      gameOver: !!state.done,
      screen: state.screen,
      initials: state.initials,
      sounds: state.sounds,
      notify: state.notify,
      segments: GameWorker.pack(segments),
      state: this.headless ? state : undefined
    };
  } // tick

  /**
   * The segments as one Float32Array: x1, y1, x2, y2, intensity each.
   * @param {Array} segments
   * @returns {Float32Array}
   */
  static pack(segments) {
    var a = new Float32Array(segments.length*5);
    for (var i = 0, j = 0; i < segments.length; i++, j += 5) {
      var s = segments[i];
      a[j] = s.x1;
      a[j+1] = s.y1;
      a[j+2] = s.x2;
      a[j+3] = s.y2;
      a[j+4] = s.intensity;
    }
    return a;
  } // pack

  /**
   * The segments back from the array.
   * @param {Float32Array} a
   * @returns {Array}
   */
  static unpack(a) {
    var out = [];
    for (var j = 0; j < a.length; j += 5) {
      out.push({x1: a[j], y1: a[j+1], x2: a[j+2], y2: a[j+3], intensity: a[j+4]});
    }
    return out;
  } // unpack

  postFrame() {
    if (!this.frame) {
      return;
    }
    var f = this.frame;
    this.frame = null;
    this.post(f);
    (f.notify || []).forEach((m) => this.post(m));
    if (f.gameOver && !this.headless && this.running) {
      this.stop();
    }
  } // postFrame

  // -------------------------------------------------------------------- clock

  start() {
    this.running = true;
    this.lastTime = 0;
    this.accumulator = 0;
    this.tick();
    this.postFrame();
    this.loop();
  } // start

  stop() {
    this.running = false;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  } // stop

  /**
   * The fixed-step loop: as many frames as the wall clock owes, then sleep
   * until the next one is due. A pause stops the frames, not the clock.
   */
  loop() {
    if (!this.running) {
      return;
    }
    var now = performance.now();
    if (this.lastTime) {
      this.accumulator += now-this.lastTime;
    }
    this.lastTime = now;
    if (this.paused) {
      this.accumulator = 0;
    } else {
      var frames = 0;
      while (this.accumulator >= GameWorker.TICK_MS && frames < 8 && this.running) {
        this.tick();
        this.accumulator -= GameWorker.TICK_MS;
        frames++;
      }
      if (frames === 8) {
        this.accumulator = 0;   // the tab was asleep: do not catch up
      }
      this.postFrame();
    }
    var self = this;
    this.timer = setTimeout(function() { self.loop(); }, Math.max(1, GameWorker.TICK_MS-this.accumulator));
  } // loop

} // GameWorker

// In the worker the program wires itself up; under Node (the tools) and on
// the main thread (should anyone import this) it stays a class.
if (typeof self !== 'undefined' && typeof self.postMessage === 'function' && typeof self.document === 'undefined') {
  var gameWorker = new GameWorker(function(msg) { self.postMessage(msg); });
  self.onmessage = function(event) { gameWorker.handleMessage(event.data); };
}
