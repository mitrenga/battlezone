const { AbstractModel } = await import('./svision/js/abstractModel.js?ver='+window.srcVersion);
const { VectorEntity } = await import('./svision/js/platform/vector/vectorEntity.js?ver='+window.srcVersion);
const { AVG } = await import('./svision/js/platform/vector/atari/avg.js?ver='+window.srcVersion);
const { Battlefield } = await import('./battlefield.js?ver='+window.srcVersion);
const { GameWorker } = await import('./gameWorker.js?ver='+window.srcVersion);
// begin code

/**
 * Boot model — the counterpart of svision's ZXResetModel on the vector
 * monitor. With the ROM data at hand (localStorage, from an earlier run or
 * once appData.db has answered) it plays the logo sequence of the original's
 * attract (`MAC:BATTLE`, notes 9.11): the three-piece BATTLEZONE logo rises
 * from under the ground straight ahead and recedes into the distance over
 * the horizon, with the copyright line under it, 192 frames of the game's
 * tick (about 12.5 s); then the menu. Enter, space, a click or a tap skip
 * to the menu. The picture is composed by {@link Battlefield} — the same
 * code as the game's — with no HUD (`state.hud = false`).
 *
 * Without the data (the first run, before the server answers) the screen
 * stays black; when the data arrives in time the logo starts at once
 * (GameApp.setData -> dataArrived), otherwise the boot hands over to the
 * menu after a short wait.
 *
 * The handover to the menu is the event `setMenuModel`, queued with a delay;
 * GameApp.errorData looks for it in the queue to know that the boot is still
 * on its way to the menu (the same contract as ZXResetModel).
 */
export class BootModel extends AbstractModel {

  /** the frames of the logo sequence: (512 - -1024) / 8 (`BATTLE`, `BATINT`) */
  static get LOGO_FRAMES() { return (Battlefield.LOGO_END-Battlefield.LOGO_START.y)/Battlefield.LOGO_STEP.y; }

  /**
   * @param {GameApp} app
   */
  constructor(app) {
    super(app);
    this.id = 'BootModel';
    this.waiting = true;            // black screen, waiting for the data; false once the logo runs or the menu is queued
    this.battlefield = null;        // the logo sequence, when the ROM data is here
    this.sceneEntity = null;
    this.logoStart = false;         // timestamp of the sequence's first frame, or false
    this.logoFrame = -1;            // the frame drawn last
  } // constructor

  init() {
    super.init();

    this.desktopEntity.bkColor = false;

    if (this.startLogo()) {
      return;
    }

    // black screen; without the data by then, the menu
    this.sendEvent(1200, {id: 'dataTimeout'});
  } // init

  /**
   * Starts the logo sequence when the ROM data is at hand: the scene entity
   * (white under the cellophane, as in MainModel) and the handover to the
   * menu queued for the end of the sequence.
   * @returns {boolean} True when the sequence runs.
   */
  startLogo() {
    var data = this.app.gameData();
    if (!(data.background && data.hud && data.font && data.shapes && data.tables)) {
      return false;
    }
    var w = this.desktopWidth, h = this.desktopHeight;
    this.battlefield = new Battlefield(data);
    this.sceneEntity = new VectorEntity(this.desktopEntity, 0, 0, w, h, '#ffffff', false);
    this.sceneEntity.clipsList = false;
    this.desktopEntity.addEntity(this.sceneEntity);
    this.logoStart = false;
    this.logoFrame = -1;
    this.waiting = false;
    this.sendEvent(Math.ceil(BootModel.LOGO_FRAMES*GameWorker.TICK_MS), {id: 'setMenuModel'});
    return true;
  } // startLogo

  /**
   * The state of one frame of the sequence.
   * @param {number} n - The frame, 0..LOGO_FRAMES-1.
   * @returns {Object}
   */
  logoState(n) {
    var state = Battlefield.emptyState();
    state.copyright = true;
    state.hud = false;
    state.logo = Battlefield.logoAt(n);
    return state;
  } // logoState

  /**
   * Draws frame `n` of the sequence, once.
   */
  drawLogo(n) {
    if (n == this.logoFrame) {
      return;
    }
    this.logoFrame = n;
    var l = this.sceneEntity.list;
    l.clear();
    AVG.appendTo(l, this.battlefield.frame(this.logoState(n)), this.desktopWidth/2, this.desktopHeight/2, {strokeWidth: 1.5});
  } // drawLogo

  /**
   * Called by GameApp.setData the moment appData has arrived: while the boot
   * is still waiting on the black screen, the logo starts at once rather
   * than after `dataTimeout`. Once the menu is queued nothing changes.
   */
  dataArrived() {
    if (!this.waiting) {
      return;
    }
    if (this.startLogo()) {
      this.cancelEvent('dataTimeout');
    }
  } // dataArrived

  handleEvent(event) {
    if (super.handleEvent(event)) {
      return true;
    }
    switch (event.id) {
      case 'dataTimeout':
        // the data may have arrived meanwhile: the logo; otherwise the menu
        if (!this.startLogo()) {
          this.waiting = false;
          this.sendEvent(0, {id: 'setMenuModel'});
        }
        return true;
      case 'setMenuModel':
        // not before the application data has come or failed
        // (AbstractApp.appDataPending): on a slow line the boot stays
        if (this.app.appDataPending()) {
          this.sendEvent(100, {id: 'setMenuModel'});
          return true;
        }
        this.app.setModel('MenuModel');
        return true;
      case 'retryLoadAppData':
        // sent by the error notice's ENTER: reload the application data and
        // retry the menu handover once the request is over (setMenuModel
        // waits for it; offline there is none and the app falls back to
        // storage at once)
        this.app.loadAppData();
        this.sendEvent(0, {id: 'setMenuModel'});
        return true;
      case 'keyPress':
        if (this.battlefield) {
          switch (event.key) {
            case 'Enter':
            case ' ':
            case 'Escape':
            case 'GamepadOK':
            case 'Mouse1':
            case 'Touch':
              // skips the sequence
              this.app.setModel('MenuModel');
              return true;
          }
        }
        break;
    }
    return false;
  } // handleEvent

  loopModel(timestamp) {
    super.loopModel(timestamp);
    if (this.battlefield) {
      if (this.logoStart === false) {
        this.logoStart = timestamp;
      }
      var n = Math.floor((timestamp-this.logoStart)/GameWorker.TICK_MS);
      this.drawLogo(Math.min(n, BootModel.LOGO_FRAMES-1));
    }
    this.drawModel();
  } // loopModel

} // BootModel
