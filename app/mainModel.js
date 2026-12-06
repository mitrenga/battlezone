const { AbstractModel } = await import('./svision/js/abstractModel.js?ver='+window.srcVersion);
const { ModuleWorker } = await import('./svision/js/moduleWorker.js?ver='+window.srcVersion);
const { VectorEntity } = await import('./svision/js/platform/vector/vectorEntity.js?ver='+window.srcVersion);
const { VectorTextEntity } = await import('./svision/js/platform/vector/vectorTextEntity.js?ver='+window.srcVersion);
const { AVG } = await import('./svision/js/platform/vector/atari/avg.js?ver='+window.srcVersion);
const { GameWorker } = await import('./gameWorker.js?ver='+window.srcVersion);
const { VectorNoticeEntity } = await import('./svision/js/platform/vector/vectorNoticeEntity.js?ver='+window.srcVersion);
const { VectorDevModeEntity } = await import('./svision/js/platform/vector/vectorDevModeEntity.js?ver='+window.srcVersion);
// begin code

/**
 * The game screen. The game runs in the worker (gameWorker.js, glued out
 * of its modules by svision's ModuleWorker) at the original's frame rate
 * and sends the segments of every frame; this model draws them white
 * under the cabinet's cellophane (appPlatform.js), routes the controls
 * to the worker and reacts to the end of the game. The attract mode is the
 * same game with the autopilot and the cycle with the high score table
 * (BZ-M8 adds the logo).
 *
 * The end of a game (BZ-M6) is the machine's own sequence, played by the
 * game itself: the demo with GAME OVER, the initials when the score makes
 * the table and no player name is set, the table, then `gameOverDone`
 * brings the menu back. The score goes to the server as soon as its name
 * is known (`gameOver` with a name, or `initials`); an Escape during the
 * initials saves what was entered. On the initials screen the keyboard's
 * letters and digits set the letter and Enter takes it, besides the right
 * lever and the fire button of the original.
 *
 * Controls (GAME-DESIGN chap. 5): two levers — the keyboard has both
 * schemes at once, the lever keys (W/S, I/K) and the simplified arrows
 * (forward/back/turn), Space fires; the gamepad's digital cross is the
 * simplified scheme, its buttons fire (the analogue sticks as levers
 * come with the settings screen, BZ-M8); a touch below the red strip is
 * a lever slider on its half of the screen (drag up = forward, down =
 * back, from where the finger landed), a touch in the red strip fires.
 *
 * Escape returns to the menu; losing the window's focus pauses the game
 * behind a notice.
 *
 * Sound (BZ-M7): the game opens the buses of `audioManager.js` here (the
 * menu never does, R-024) — unless it is the attract mode, which the
 * original plays with the sound enable bit off (notes 7.4). The frames'
 * `sounds` go through `playSounds`, which keeps the rules of the board
 * (notes 7.6): a bus is a channel, a new sound cuts the old; the loops of
 * channel 1 (the merp, the saucer) only start when the channel is free;
 * the engine runs from the first frame and revs with the levers. The
 * mute key (SOUNDS in the settings, N) mutes everything.
 */
export class MainModel extends AbstractModel {

  /** the modules the worker is glued from, in dependency order (also config/compile.json `standalone`) */
  static get WORKER_SOURCES() {
    return [
      'svision/js/platform/vector/atari/avg.js',
      'svision/js/platform/vector/atari/mathbox.js',
      'trig.js',
      'game.js',
      'battlefield.js',
      'gameWorker.js'
    ];
  } // WORKER_SOURCES

  /** the touch sliders: this many desktop units of drag for a lever position */
  static get SLIDER_THROW() { return 40; }

  /**
   * @param {GameApp} app
   * @param {boolean} attract - The attract mode: no player, returns to the menu on its own.
   */
  constructor(app, attract) {
    super(app);
    this.id = 'MainModel';
    this.attract = attract;
    this.sceneEntity = null;
    this.fpsEntity = null;
    this.ready = false;
    this.frame = null;              // the last frame message
    this.drawnTick = -1;
    this.gameOver = false;
    this.fps = {loops: 0, ticks: 0, messageDraws: 0, loopDraws: 0, since: false, lastTick: false};
    this.touches = {};              // identifier -> {lever: 'left'|'right'|false, y0, value} | {fire: true}
    this.levers = {left: 0, right: 0, fire: false};
    this.engineRev = -1;            // the engine's rev bit as last sent, -1 = not yet
    this.pokey1Loop = false;        // the loop playing on channel 1 (blocked, saucer), or false
    this.screen = 'game';           // the screen of the last frame: 'game', 'initials', 'table'
    this.initials = false;          // the initials of the last frame, {letters, index}
    this.pendingScore = false;      // a score waiting for its initials, or false
  } // constructor

  init() {
    super.init();

    this.desktopEntity.bkColor = false;
    var w = this.desktopWidth, h = this.desktopHeight;

    // the picture: white under the cellophane. Not clipped to the desktop:
    // the AVG clips to its windows itself, and a line on the very edge of the
    // screen keeps its full width
    this.sceneEntity = new VectorEntity(this.desktopEntity, 0, 0, w, h, '#ffffff', false);
    this.sceneEntity.clipsList = false;
    this.desktopEntity.addEntity(this.sceneEntity);

    if (this.app.devModeName !== false) {
      // off the glass (layer 'top'), so the yellow stays yellow under the cellophane
      this.fpsEntity = new VectorTextEntity(this.desktopEntity, w-200, h-24, 190, 12, VectorDevModeEntity.COLOR, false, '', {size: 12, align: 'right', intensity: 8});
      this.fpsEntity.layer = 'top';
      this.desktopEntity.addEntity(this.fpsEntity);
      this.desktopEntity.addEntity(new VectorDevModeEntity(this.desktopEntity));
    }

    var data = this.app.gameData();
    if (!(data.background && data.hud && data.font && data.shapes && data.tables)) {
      this.desktopEntity.addEntity(new VectorTextEntity(this.desktopEntity, 0, h/2-14, w, 28, '#ffffff', false, 'NO ROM DATA - RUN ROM2VECTORS AND ROM2TABLES', {size: 28, align: 'center'}));
      return;
    }
    this.app.inputEventsManager.sendEventsActiveKeys('Press');
    this.openAudio();
    this.startWorker(data);
  } // init

  shutdown() {
    super.shutdown();
    this.sendWorkerMessage({id: 'reset'});
    this.sendEvent(0, {id: 'stopAllAudioBuses'});
  } // shutdown

  // ------------------------------------------------------------------- sound

  /**
   * Whether this game makes a sound: not the attract mode, and there is a
   * manager (the stand-in application of the tools has none).
   * @returns {boolean}
   */
  hasAudio() {
    return !this.attract && !!this.app.audioManager;
  } // hasAudio

  /**
   * Opens the buses and starts the engine (the motor enable bit is on for
   * the whole game, notes 7.4) and the missile's buzz, silent until a
   * missile comes.
   */
  openAudio() {
    if (!this.hasAudio()) {
      return;
    }
    this.app.audioManager.constructor.effectBuses.forEach((bus) => {
      this.sendEvent(0, {id: 'openAudioBus', bus: bus, options: {muted: this.app.muted.sounds}});
    });
    this.startEngine();
  } // openAudio

  /**
   * Starts the engine's and the missile's live scores; the rev is sent
   * again with the next frame.
   */
  startEngine() {
    this.engineRev = -1;
    this.sendEvent(0, {id: 'playSound', bus: 'engine', sound: 'engine', options: false});
    this.sendEvent(0, {id: 'playSound', bus: 'missile', sound: 'missile', options: false});
  } // startEngine

  /**
   * The sounds a frame started (WORKER-PROTOCOL.md), onto the buses.
   * @param {string[]} names
   */
  playSounds(names) {
    if (!this.hasAudio()) {
      return;
    }
    var am = this.app.audioManager;
    var has = {};
    var missile = -1;
    names.forEach((name) => {
      if (name.substring(0, 8) == 'missile:') {
        missile = parseInt(name.substring(8), 10);
      } else {
        has[name] = true;
      }
    });
    var play = (bus, sound, options) => this.sendEvent(0, {id: 'playSound', bus: bus, sound: sound, options: options || false});

    // the engine: the rev bit, only when it changes; off for good when the game
    // ends (the machine is in its attract, notes 7.4); the buzz: its volume by distance
    if (has.engineOff) {
      this.sendEvent(0, {id: 'stopAudioBus', bus: 'engine'});
      this.sendEvent(0, {id: 'stopAudioBus', bus: 'missile'});
      this.engineRev = -1;
    }
    var rev = has.engineHigh ? 1 : (has.engineLow ? 0 : -1);
    if (rev >= 0 && rev != this.engineRev) {
      this.engineRev = rev;
      am.controlSound('engine', 'engine', 'rev', rev);
    }
    if (missile >= 0) {
      am.controlSound('missile', 'buzz', 'volume', am.missileVolume(missile));
    }

    // the discrete shell and explosion: one circuit each, a new trigger restarts it
    if (has.shellPlayer) {
      play('shell', 'shellLoud');
    } else if (has.shellEnemy) {
      play('shell', 'shellSoft');
    }
    if (has.explosionLoud) {
      play('explosion', 'explosionLoud');
    } else if (has.explosionMissile) {
      play('explosion', 'explosionMissile');
    } else if (has.explosionSaucer) {
      play('explosion', 'explosionSaucer');
    } else if (has.explosionSoft) {
      play('explosion', 'explosionSoft');
    }

    // POKEY: the 1812 takes both channels; channel 2's sounds and the
    // unconditional triggers of channel 1 cut whatever plays there
    if (has['1812']) {
      play('pokey1', '1812');
      play('pokey2', '1812b');
      this.pokey1Loop = false;
    } else if (has.life) {
      play('pokey2', 'life');
    } else if (has.warning) {
      play('pokey2', 'warning');
    } else if (has.ping) {
      play('pokey2', 'ping');
    }
    if (has.boing) {
      play('pokey1', 'boing');
      this.pokey1Loop = false;
    }
    if (has.disintHit) {
      play('pokey1', 'disint');
      this.pokey1Loop = false;
    }
    // the loops of channel 1, by priority, only when the channel is free
    // (notes 7.6); a loop no longer asked for stops
    var loop = has.disint ? 'disint' : (has.blocked ? 'blocked' : (has.saucer ? 'saucer' : false));
    if (loop) {
      if (!am.busIsPlaying('pokey1')) {
        play('pokey1', loop, {repeat: true});
        this.pokey1Loop = loop;
      }
    } else if (this.pokey1Loop) {
      this.sendEvent(0, {id: 'stopAudioBus', bus: 'pokey1'});
      this.pokey1Loop = false;
    }
  } // playSounds

  // ------------------------------------------------------------------ worker

  /**
   * Glues the worker from its modules and starts it; the worker is kept on
   * the app so a later game does not build it again.
   * @param {Object} data - The ROM data.
   */
  startWorker(data) {
    var init = () => {
      this.ready = true;
      this.sendWorkerMessage({id: 'init', seed: this.app.gameSeed(), data: data, attract: this.attract, hiScore: this.app.hiScore || 0,
        hiScores: this.app.hallOfFame && this.app.hallOfFame.length ? this.app.hallOfFame : undefined, playerName: this.app.playerName || ''});
    };
    if (this.app.worker) {
      this.app.worker.onmessage = (event) => this.handleWorkerMessage(event);
      init();
      return;
    }
    ModuleWorker.create(this.app, MainModel.WORKER_SOURCES).then((worker) => {
      this.app.worker = worker;
      worker.onmessage = (event) => this.handleWorkerMessage(event);
      worker.onerror = (event) => this.app.showErrorMessage('game worker: '+event.message, 'restart');
      init();
    }).catch((error) => this.app.showErrorMessage(error.message, 'restart'));
  } // startWorker

  sendWorkerMessage(event) {
    if (this.app.worker && this.ready) {
      this.app.worker.postMessage(event);
    }
  } // sendWorkerMessage

  handleWorkerMessage(event) {
    var data = event.data;
    switch (data.id) {
      case 'frame':
        this.frame = data;
        if (this.fps.lastTick !== false && data.tick > this.fps.lastTick) {
          this.fps.ticks += data.tick-this.fps.lastTick;
        }
        this.fps.lastTick = data.tick;
        this.app.score = data.score;
        this.screen = data.screen || 'game';
        this.initials = data.initials || false;
        if (data.sounds.length) {
          this.sendEvent(0, {id: 'gameSounds', sounds: data.sounds});
        }
        break;
      case 'gameOver':
        // the last crack is over: the score is known, its name maybe
        this.gameOver = true;
        this.app.score = data.score;
        if (!this.attract) {
          if (data.name) {
            this.app.saveScore(data.name, data.score);
          } else if (data.name === false) {
            this.pendingScore = data.score;       // the initials are being asked for
          }
        }
        break;
      case 'initials':
        if (this.pendingScore !== false) {
          this.app.saveScore(data.name, this.pendingScore);
          this.pendingScore = false;
        }
        break;
      case 'gameOverDone':
        this.sendEvent(0, {id: 'exitGame'});
        break;
    }
  } // handleWorkerMessage

  /**
   * A score still waiting for its initials when the player leaves: what was
   * entered goes in (the machine keeps it too, on its timeout).
   */
  savePendingScore() {
    if (this.pendingScore === false) {
      return;
    }
    var name = this.initials ? String(this.initials.letters).replace(/-/g, ' ').trim() : '';
    this.app.saveScore(name, this.pendingScore);
    this.pendingScore = false;
  } // savePendingScore

  /**
   * Puts the last frame into the scene's display list, once per frame.
   */
  drawFrame() {
    if (!this.frame || this.frame.tick == this.drawnTick) {
      return;
    }
    this.drawnTick = this.frame.tick;
    var l = this.sceneEntity.list;
    l.clear();
    AVG.appendTo(l, GameWorker.unpack(this.frame.segments), this.desktopWidth/2, this.desktopHeight/2, {strokeWidth: 1.5});
  } // drawFrame

  // ---------------------------------------------------------------- controls

  /**
   * A key of the keyboard or gamepad mapped to a game action.
   * @param {string} key
   * @returns {string|false}
   */
  actionOfKey(key) {
    var k = key.length == 1 ? key.toUpperCase() : key;
    var kb = this.app.controls.keyboard;
    var actions = ['leftForward', 'leftBack', 'rightForward', 'rightBack', 'forward', 'back', 'left', 'right', 'fire'];
    for (var i = 0; i < actions.length; i++) {
      if (kb[actions[i]] === k) {
        return actions[i];
      }
    }
    switch (key) {
      case 'GamepadUp': return 'forward';
      case 'GamepadDown': return 'back';
      case 'GamepadLeft': return 'left';
      case 'GamepadRight': return 'right';
      case 'GamepadJump':
      case 'GamepadOK': return 'fire';
    }
    return false;
  } // actionOfKey

  /**
   * The lever of a touch: the left half of the screen below the red
   * strip is the left lever, the right half the right one, the strip
   * fires.
   * @param {Object} event - With x, y in desktop units.
   * @returns {Object}
   */
  touchControl(event) {
    var strip = this.app.platform.options.overlay ? this.app.platform.options.overlay.bands[0].height : this.desktopHeight/5;
    if (event.y < strip) {
      return {fire: true};
    }
    return {lever: event.x < this.desktopWidth/2 ? 'left' : 'right', y0: event.y, value: 0};
  } // touchControl

  /**
   * Sends the levers as the touches set them.
   */
  sendLevers() {
    var left = 0, right = 0, fire = false;
    Object.keys(this.touches).forEach((id) => {
      var t = this.touches[id];
      if (t.fire) {
        fire = true;
      } else if (t.lever == 'left') {
        left = t.value;
      } else {
        right = t.value;
      }
    });
    if (left != this.levers.left || right != this.levers.right || fire != this.levers.fire) {
      this.levers = {left: left, right: right, fire: fire};
      this.sendWorkerMessage({id: 'levers', left: left, right: right, fire: fire});
    }
  } // sendLevers

  handleEvent(event) {
    if (super.handleEvent(event)) {
      return true;
    }
    switch (event.id) {
      case 'gameSounds':
        this.playSounds(event.sounds);
        return true;

      case 'blurWindow':
        this.pauseGame();
        return true;

      case 'continueGame':
        this.sendWorkerMessage({id: 'continue'});
        if (this.hasAudio()) {
          this.sendEvent(0, {id: 'continueAllAudioBuses'});
          this.startEngine();
        }
        return true;

      case 'errorAudioBus':
        this.app.showErrorMessage(event.error, 'ignore');
        return true;

      case 'keyPress':
        if (event.key == 'Escape' || event.key == 'GamepadExit') {
          this.sendEvent(0, {id: 'exitGame'});
          return true;
        }
        if (event.key == 'Touch') {
          this.touches[event.identifier] = this.touchControl(event);
          // bound to an entity, so the input manager reports the touch's moves
          this.app.inputEventsManager.touchesMap[event.identifier] = this.sceneEntity;
          this.sendLevers();
          return true;
        }
        if (event.key == 'RetryTouch') {
          return true;
        }
        var k = event.key.length == 1 ? event.key.toUpperCase() : event.key;
        if (k == this.app.controls.keyboard.sounds && this.app.audioManager) {
          this.app.muted.sounds = !this.app.muted.sounds;
          this.sendEvent(0, {id: 'muteAudioBus', bus: 'sounds', muted: this.app.muted.sounds});
          return true;
        }
        if (this.screen == 'initials' && (k == 'Enter' || (k.length == 1 && /[A-Z0-9]/.test(k)))) {
          this.sendWorkerMessage({id: 'letter', key: k});
          return true;
        }
        var action = this.actionOfKey(event.key);
        if (action) {
          this.sendWorkerMessage({id: 'controls', action: action, value: true});
          return true;
        }
        break;

      case 'keyMove':
        if (event.key == 'Touch' && (event.identifier in this.touches)) {
          var t = this.touches[event.identifier];
          if (!t.fire) {
            var d = t.y0-event.y;                  // up is forward
            t.value = d > MainModel.SLIDER_THROW ? 1 : (d < -MainModel.SLIDER_THROW ? -1 : 0);
            this.sendLevers();
          }
          return true;
        }
        break;

      case 'keyRelease':
        if (event.key == 'Touch') {
          delete this.touches[event.identifier];
          this.sendLevers();
          return true;
        }
        if (event.key == 'RetryTouch') {
          this.touches = {};
          this.sendLevers();
          return true;
        }
        var released = this.actionOfKey(event.key);
        if (released) {
          this.sendWorkerMessage({id: 'controls', action: released, value: false});
          return true;
        }
        break;

      case 'exitGame':
        this.savePendingScore();
        this.app.setModel('MenuModel');
        return true;
    }
    return false;
  } // handleEvent

  /**
   * Pauses the worker behind a notice; Enter continues.
   */
  pauseGame() {
    if (this.desktopEntity.modalEntity || this.gameOver || !this.ready) {
      return;
    }
    this.sendWorkerMessage({id: 'pause'});
    if (this.hasAudio()) {
      // the samples stop with the buses; the engine's live score would hum on
      this.sendEvent(0, {id: 'pauseAllAudioBuses'});
      this.sendEvent(0, {id: 'stopAudioBus', bus: 'engine'});
      this.sendEvent(0, {id: 'stopAudioBus', bus: 'missile'});
      this.pokey1Loop = false;
    }
    var w = this.desktopWidth, h = this.desktopHeight;
    this.desktopEntity.addModalEntity(new VectorNoticeEntity(this.desktopEntity, (w-480)/2, (h-200)/2, 480, 200, 'PAUSED', ['THE GAME WAITS'], {id: 'continueGame'}, '#ffffff'));
  } // pauseGame

  /**
   * Dev-mode indicator (R-045) "loops/ticks/message draws/loop draws FPS",
   * all a second: passes of the display loop (requestAnimationFrame), ticks
   * of the worker's world, pictures drawn on a worker message and pictures
   * drawn by the loop (the game tick is a fixed 15.6 Hz).
   */
  updateFps(timestamp) {
    if (!this.fpsEntity) {
      return;
    }
    this.fps.loops++;
    if (this.fps.since === false) {
      this.fps.since = timestamp;
      return;
    }
    var elapsed = timestamp-this.fps.since;
    if (elapsed >= 1000) {
      this.fpsEntity.setText(Math.round(this.fps.loops*1000/elapsed)+'/'+Math.round(this.fps.ticks*10000/elapsed)/10+'/'+Math.round(this.fps.messageDraws*1000/elapsed)+'/'+Math.round(this.fps.loopDraws*1000/elapsed)+' FPS');
      this.fps.loops = 0;
      this.fps.ticks = 0;
      this.fps.messageDraws = 0;
      this.fps.loopDraws = 0;
      this.fps.since = timestamp;
    }
  } // updateFps

  loopModel(timestamp) {
    super.loopModel(timestamp);
    if (this.desktopEntity.modalEntity) {
      this.desktopEntity.modalEntity.loopEntity(timestamp);
    }
    this.drawFrame();
    this.updateFps(timestamp);
    this.fps.loopDraws++;
    this.drawModel();
  } // loopModel

} // MainModel
