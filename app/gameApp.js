const { Version } = await import('./version.js?ver='+window.srcVersion);
const { AbstractApp } = await import('./svision/js/abstractApp.js?ver='+window.srcVersion);
const { AtariVectorFont } = await import('./svision/js/platform/vector/atari/atariVectorFont.js?ver='+window.srcVersion);
const { BootModel } = await import('./bootModel.js?ver='+window.srcVersion);
const { MenuModel } = await import('./menuModel.js?ver='+window.srcVersion);
const { MainModel } = await import('./mainModel.js?ver='+window.srcVersion);
const { VectorNoticeEntity } = await import('./svision/js/platform/vector/vectorNoticeEntity.js?ver='+window.srcVersion);
const { AudioManager } = await import('./audioManager.js?ver='+window.srcVersion);
const { Tool } = await import('./svision/js/tool.js?ver='+window.srcVersion);
// begin code

/**
 * Battlezone application shell (BZ-M2 skeleton). The structure follows the
 * Manic Miner kernel: LoadingModel (BootModel) -> MenuModel -> MainModel
 * (the game). There is no GameOverModel: the end of a game — GAME OVER,
 * the initials, the high score table — is the machine's own program, played
 * by the game in the worker (BZ-M6); MainModel saves the score
 * (`saveScore`) and comes back to the menu. Built on the vector platform
 * from the start (R-031): no canvas, no raster fonts, no helper screen of
 * canvas2D/.
 *
 * The game worker is built by MainModel (BZ-M4) and kept on `this.worker`;
 * the sound is `audioManager.js` over `soundBoard.js` (BZ-M7), opened by
 * MainModel and never by the menu (R-024). The hall of fame (`hallOfFame`,
 * the ten best of the server, one per name) comes with appData.db and after
 * every saved game; the game's high score table starts from it. Not here
 * yet: the settings (BZ-M8).
 */
export class GameApp extends AbstractApp {

  constructor(platform, importPath, wsURL, devModeName, appIconSprite) {
    super(platform, 'bodyApp', importPath, wsURL);

    this.version = Version;
    this.title = 'BATTLEZONE';
    this.copyright = '© 2026 L. MITRENGA, CC BY-NC-SA 4.0';
    this.devModeName = devModeName;
    this.appIconSprite = appIconSprite;

    this.audioManager = new AudioManager(this);
    this.muted = {sounds: false};      // no music bus: the original has none

    // the vector font of the menu and the dialogs: the glyphs of Atari's vector ROMs plus the
    // remakes' punctuation and lower case, one table shared with Asteroids (R-063)
    this.fonts = {
      vector: new AtariVectorFont()
    };

    // the tank: two levers (GAME-DESIGN chap. 5). The keyboard has both
    // schemes at once — the lever keys and the simplified
    // forward/back/left/right, which MainModel folds into lever positions
    // (BZ-M4); the touch sliders are MainModel's own zones until the
    // settings screen (BZ-M8)
    this.controlsOptions = {
      keyboard: {
        device: 'keyboard',
        keys: [
          {action: 'leftForward', label: 'LEFT LEVER FORWARD'},
          {action: 'leftBack', label: 'LEFT LEVER BACK'},
          {action: 'rightForward', label: 'RIGHT LEVER FORWARD'},
          {action: 'rightBack', label: 'RIGHT LEVER BACK'},
          {action: 'forward', label: 'FORWARD'},
          {action: 'back', label: 'BACK'},
          {action: 'left', label: 'TURN LEFT'},
          {action: 'right', label: 'TURN RIGHT'},
          {action: 'fire', label: 'FIRE'},
          {action: 'sounds', label: 'MUTE SOUNDS'}
        ]
      },
      mouse: {
        device: 'mouse',
        keys: [
          {action: 'fire', label: 'FIRE'}
        ]
      },
      gamepads: {
        device: 'gamepads',
        keys: [
          {action: 'forward', label: 'FORWARD', eventKey: 'GamepadUp'},
          {action: 'back', label: 'BACK', eventKey: 'GamepadDown'},
          {action: 'left', label: 'TURN LEFT', eventKey: 'GamepadLeft'},
          {action: 'right', label: 'TURN RIGHT', eventKey: 'GamepadRight'},
          {action: 'fire', label: 'FIRE', eventKey: 'GamepadJump'},
          {action: 'up', label: 'MENU UP', eventKey: 'GamepadUp'},
          {action: 'down', label: 'MENU DOWN', eventKey: 'GamepadDown'},
          {action: 'ok', label: 'OK', eventKey: 'GamepadOK'},
          {action: 'exit', label: 'EXIT', eventKey: 'GamepadExit'}
        ]
      },
      touchscreen: {
        device: 'touchscreen',
        types: {
          keys: ['sliders'],
          // two vertical sliders (the levers) on the halves of the screen and
          // the red strip as the fire button — MainModel.touchControl
          sliders: {}
        },
        icons: {}
      }
    };

    this.controls = {
      keyboard: this.getControls('keyboard'),
      mouse: this.getControls('mouse'),
      touchscreen: this.getControls('touchscreen'),
      gamepads: this.getControls('gamepads')
    };

    this.attract = false;
    this.lives = 3;
    this.score = 0;
    this.hiScore = false;
    this.hallOfFame = [];              // [{name, score}] from best down, the server's ten
    this.playerName = Tool.readCookie('playerName', '');
    this.globalData = false;
    this.id = 'GameApp';
    this.fetchDataId = '';
    this.setModel('LoadingModel');
    this.loadAppData();
  } // constructor

  getControls(device) {
    var result = {};

    switch (device) {
      case 'keyboard':
        result = {leftForward: 'W', leftBack: 'S', rightForward: 'I', rightBack: 'K', forward: 'ArrowUp', back: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', fire: ' ', sounds: 'N'};
        break;
      case 'mouse':
        result = {enable: false, fire: 'Mouse1'};
        break;
      case 'touchscreen':
        result = {supported: false, type: 'sliders'};
        break;
      case 'gamepads':
        result = {supported: false, devices: {}};
        break;
    }

    switch (device) {
      case 'keyboard':
      case 'mouse':
      case 'touchscreen':
        var cfgString = Tool.readCookie(device, false);
        if (cfgString !== false) {
          try {
            var cfg = JSON.parse(cfgString);
            Object.keys(cfg).forEach((item) => {
              result[item] = cfg[item];
              if (device == 'touchscreen' && !(result[item] in this.controlsOptions.touchscreen.types)) {
                result[item] = this.controlsOptions.touchscreen.types.keys[0];
              }
            });
          } catch (error) {
            console.error(error.message);
          }
        }
        break;
      case 'gamepads':
        var devicesString = Tool.readCookie('gamepads', false);
        if (devicesString !== false) {
          try {
            var devices = JSON.parse(devicesString);
          } catch (error) {
            console.error(error.message);
          } finally {
            if (Array.isArray(devices)) {
              devices.forEach((id) => {
                var deviceString = Tool.readCookie(id, false);
                if (deviceString !== false) {
                  try {
                    var device = JSON.parse(deviceString);
                  } catch (error) {
                    console.error(error.message);
                  } finally {
                    result.devices[id] = device;
                  }
                }
              });
            }
          }
        }
        break;
    }
    return result;
  } // getControls

  setModel(model) {
    if (model == 'MenuModel' && this.globalData === false) {
      // the fetch may still be pending or has failed: as a last resort try the
      // data cached in localStorage before bothering the user
      if (!this.loadGlobalDataFromStorage()) {
        this.showErrorMessage('Game data could not be loaded.', 'retry');
        return;
      }
    }
    var needResizeApp = false;
    var selectionItem = 0;
    if (this.model) {
      if (this.model.id == 'MainModel' && this.attract) {
        selectionItem = 6;
      }
      this.model.shutdown();
      needResizeApp = true;
    }
    switch (model) {
      case 'LoadingModel':
        this.model = new BootModel(this);
        break;
      case 'MenuModel':
        this.model = new MenuModel(this, selectionItem);
        break;
      case 'MainModel':
        this.model = new MainModel(this, this.attract);
        break;
    } // switch
    this.model.init();
    if (needResizeApp) {
      this.resizeApp();
    }
  } // setModel

  startGame(attract) {
    this.attract = attract;
    this.score = 0;
    this.lives = 3;
    this.setModel('MainModel');
  } // startGame

  applyGlobalData(global) {
    this.globalData = global;
  } // applyGlobalData

  /**
   * A finished game into the hall of fame (saveGame.db): the name and the
   * score; the answer refreshes the high score and the ten best. Nothing
   * is sent without a name or a score, or offline.
   * @param {string} name - The player's name or the initials entered.
   * @param {number} score
   */
  saveScore(name, score) {
    name = String(name || '').trim();
    if (!name || !(score > 0)) {
      return;
    }
    var receiver = {
      id: this.id+'Save',
      fetchDataId: '',
      setData: (data) => {
        if (data.data.hiScore) {
          this.hiScore = data.data.hiScore;
        }
        if (Array.isArray(data.data.hallOfFame) && data.data.hallOfFame.length) {
          this.hallOfFame = data.data.hallOfFame;
        }
      },
      errorData: (error) => console.error(error.message ? error.message : error)
    };
    receiver.fetchDataId = this.fetchData('saveGame.db', false, {name: name, score: score}, receiver);
  } // saveScore

  /**
   * The seed of the game's randomness (METHODOLOGY): the clock, or in dev
   * mode a pinned one (`?devSeed=49374`, `Tool.devParam`, R-058) so a run
   * can be repeated.
   * @returns {number} uint32
   */
  gameSeed() {
    var pinned = Number(Tool.devParam('devSeed', 0));
    if (Number.isFinite(pinned) && pinned > 0) {
      return pinned >>> 0;
    }
    return Date.now() >>> 0;
  } // gameSeed

  /**
   * The ROM-derived data (data/background.json, hud.json, font.json,
   * shapes.json, tables.json) delivered by appData.db and cached in
   * localStorage by setGlobalData().
   * @returns {Object} `{background, hud, font, shapes, tables}`, null where missing.
   */
  gameData() {
    var result = {background: null, hud: null, font: null, shapes: null, tables: null};
    Object.keys(result).forEach((key) => {
      var stored = localStorage.getItem(window.appPrefix+'.'+key);
      if (stored !== null) {
        try {
          result[key] = JSON.parse(stored);
        } catch (error) {
          console.error(error.message);
        }
      }
    });
    return result;
  } // gameData

  setGlobalData(data) {
    this.applyGlobalData(data.data.global);

    var files = {};
    Object.keys(data.data).forEach((key) => {
      if (key == 'hiScore') {
        this.hiScore = data.data[key];
      } else if (key == 'hallOfFame') {
        this.hallOfFame = Array.isArray(data.data[key]) ? data.data[key] : [];
      } else if (key != 'global') {
        files[key] = data.data[key];
      }
    });
    // global goes last; a full localStorage is cleared and tried once more
    // (R-062)
    this.saveAppDataToStorage(files, data.data.global);
  } // setGlobalData

  // Load the application data: from the server when online (which also refreshes
  // localStorage), or rehydrate the global data from localStorage when offline.
  loadAppData() {
    if (navigator.onLine) {
      this.fetchDataId = this.fetchData('appData.db', false, {}, this, 2000);
    } else {
      this.loadGlobalDataFromStorage();
    }
  } // loadAppData

  loadGlobalDataFromStorage() {
    var stored = localStorage.getItem(window.appPrefix+'.global');
    if (stored !== null) {
      try {
        this.applyGlobalData(JSON.parse(stored));
        return true;
      } catch (error) {
        console.error(error.message);
      }
    }
    return false;
  } // loadGlobalDataFromStorage

  setData(data) {
    this.setGlobalData(data);
    // a boot still showing the title switches to the logo sequence at once
    if (this.model && this.model.id == 'BootModel') {
      this.model.dataArrived();
    }
  } // setData

  errorData(error) {
    if (!this.loadGlobalDataFromStorage()) {
      console.error(error.message ? error.message : error);
      return;
    }
    // resume a boot that already gave up waiting for this response
    if (this.model && this.model.id == 'BootModel'
        && !this.model.events.some((queued) => queued.id == 'setMenuModel')
        && !this.model.desktopEntity.modalEntity) {
      this.setModel('MenuModel');
    }
  } // errorData

  /**
   * A notice with the error over the current screen. `retry` asks the boot
   * to load the data again when the notice closes; `restart` reloads the page.
   * @param {string} message
   * @param {string} action - 'retry' | 'restart' | 'ignore'
   */
  showErrorMessage(message, action) {
    var topModalEntity = this.model.desktopEntity.topModalEntity();
    var continueEvent = false;
    if (action == 'retry') {
      continueEvent = {id: 'retryLoadAppData'};
    } else if (action == 'restart') {
      continueEvent = {id: 'reloadApp'};
    }
    var w = this.model.desktopWidth, h = this.model.desktopHeight;
    topModalEntity.addModalEntity(new VectorNoticeEntity(topModalEntity,
      -topModalEntity.absoluteX()+(w-640)/2, -topModalEntity.absoluteY()+(h-260)/2, 640, 260,
      'ERROR', [String(message).toUpperCase()], continueEvent, '#ff4040'));
  } // showErrorMessage

} // GameApp
