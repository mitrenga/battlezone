const { AbstractModel } = await import('./svision/js/abstractModel.js?ver='+window.srcVersion);
const { VectorTextEntity } = await import('./svision/js/platform/vector/vectorTextEntity.js?ver='+window.srcVersion);
const { VectorMenuEntity } = await import('./svision/js/platform/vector/vectorMenuEntity.js?ver='+window.srcVersion);
const { LogoTitleEntity } = await import('./logoTitleEntity.js?ver='+window.srcVersion);
const { VectorVolumeEntity } = await import('./svision/js/platform/vector/vectorVolumeEntity.js?ver='+window.srcVersion);
const { VectorNameEntity } = await import('./svision/js/platform/vector/vectorNameEntity.js?ver='+window.srcVersion);
const { VectorHallOfFameEntity } = await import('./svision/js/platform/vector/vectorHallOfFameEntity.js?ver='+window.srcVersion);
const { VectorNoticeEntity } = await import('./svision/js/platform/vector/vectorNoticeEntity.js?ver='+window.srcVersion);
const { VectorDevModeEntity } = await import('./svision/js/platform/vector/vectorDevModeEntity.js?ver='+window.srcVersion);
// begin code

/**
 * Main menu (GAME-DESIGN chap. 3): the structure of Manic Miner — START GAME,
 * PLAYER NAME, HALL OF FAME, SOUNDS, SETTINGS, ABOUT GAME — drawn as
 * vectors: the title, the menu rows as VectorTextEntity
 * polylines between the brackets of VectorMenuEntity and the version
 * (the copyright is in ABOUT GAME). Nothing from canvas2D/ (R-031 point 5).
 *
 * The menu never opens the audio buses (R-024): `init` closes them all, and
 * START GAME asks for the browser's gesture first (a notice; Escape means
 * not now) when the input manager has none fresh enough. There is no
 * ATTRACT MODE row (dropped 2026-09-15): the attract's logo sequence is
 * the boot, the demo game is not replayed.
 * SOUNDS opens the volume dialog of the vector platform (BZ-M7); there is
 * no MUSIC row, the original has none.
 *
 * START GAME opens the game (MainModel); PLAYER NAME opens
 * the name dialog of the vector platform (an empty name is allowed: the
 * game then asks for the initials the way the machine does), HALL OF FAME
 * the server's list (BZ-M6); SETTINGS (BZ-M8) shows a notice naming the
 * milestone that brings it. The whole screen has a fingerprint under Node
 * (tools/regress.mjs).
 */
export class MenuModel extends AbstractModel {

  /** the text title (without the ROM data): its top and the height of its capitals, shared with BootModel */
  static get TITLE_Y() { return 48; }
  static get TITLE_SIZE() { return 72; }
  static get TITLE_COLOR() { return '#ff4040'; }     // the red of the strip over the radar
  /** the credit up the left edge: the text of Bobby Bearing, the capital height, the column's width and its distance from the edges */
  static get CREDIT() { return {text: 'REMAKE BY L. MITRENGA\nCC BY-NC-SA 4.0', size: 21, width: 54, x: 12, y: 64}; }
  /** the logo title (with the ROM data): its box and the copyright line under it, both inside the red strip of the cabinet (the top 20 %, 154) */
  static get LOGO_BOX() { return {x: 112, y: 14, width: 800, height: 100}; }
  static get COPYRIGHT_LINE() { return {y: 124, size: 18, text: '©℗ ATARI 1980'}; }

  /**
   * The title as it stands over the menu: the ROM's logo in perspective
   * (LogoTitleEntity) when the ROM data is here, else the text — BootModel
   * makes the same text one without the data and glides it into this
   * place, so the two screens meet without a jump.
   * @param {AbstractEntity} parentEntity - The desktop.
   * @param {number} y - The top of the text title.
   * @param {string} title
   * @returns {VectorEntity}
   */
  static newTitleEntity(parentEntity, y, title) {
    var model = parentEntity.model;
    var data = model.app.gameData();
    if (data.background && data.hud && data.font && data.shapes && data.tables) {
      var b = MenuModel.LOGO_BOX;
      return new LogoTitleEntity(parentEntity, b.x, b.y, b.width, b.height, MenuModel.TITLE_COLOR, data);
    }
    // the menu font (AtariVectorFont), like the rows
    return new VectorTextEntity(parentEntity, 0, y, model.desktopWidth, MenuModel.TITLE_SIZE, MenuModel.TITLE_COLOR, false, title, {font: model.app.fonts.vector, size: MenuModel.TITLE_SIZE, spacing: 0.5, align: 'center'});
  } // newTitleEntity

  /**
   * @param {GameApp} app
   * @param {number} selectionItem - The row selected at start.
   */
  constructor(app, selectionItem) {
    super(app);
    this.id = 'MenuModel';

    this.menuItems = [
      {t1: 'START GAME', event: {id: 'startGame'}},
      {t1: 'PLAYER NAME', event: {id: 'setPlayerName'}},
      {t1: 'HALL OF FAME', event: {id: 'showHallOfFame'}},
      {t1: 'SOUNDS', event: {id: 'setSounds'}},
      {t1: 'SETTINGS', event: {id: 'setSettings'}},
      {t1: 'ABOUT GAME', event: {id: 'showAbout'}}
    ];
    this.color = '#40ff40';           // the green of the cabinet's cellophane over the playfield
    this.titleColor = MenuModel.TITLE_COLOR;
    this.menuOptions = {
      font: this.app.fonts.vector,
      size: 28,
      spacing: 0.25,                 // grid units of AtariVectorFont (8 x 12; the ROM's own unit is twice that)
      leftMargin: 0,
      rightMargin: 0,
      topMargin: 0,
      itemHeight: 40,
      itemPitch: 52,
      t2Width: 240,
      textColor: this.color,
      intensity: 9,
      selectionIntensity: 15,
      bracketWidth: 16,
      selection: selectionItem || 0
    };
    // where a notice of the menu sits
    this.notice = {x: 192, y: 160, width: 640, height: 300};

    this.titleEntity = null;
    this.menuEntity = null;
    this.versionEntity = null;
    this.newVersionAvailable = false;
  } // constructor

  init() {
    super.init();

    this.desktopEntity.bkColor = false;
    var w = this.desktopWidth, h = this.desktopHeight;

    // the menu is silent (R-024); the stand-in application of the tools has no manager
    if (this.app.audioManager) {
      this.sendEvent(0, {id: 'closeAllAudioBuses'});
    }

    this.titleEntity = MenuModel.newTitleEntity(this.desktopEntity, MenuModel.TITLE_Y, this.app.title);
    this.desktopEntity.addEntity(this.titleEntity);
    if (this.titleEntity instanceof LogoTitleEntity) {
      // the original's copyright under the logo, as in its attract
      var c = MenuModel.COPYRIGHT_LINE;
      this.desktopEntity.addEntity(new VectorTextEntity(this.desktopEntity, 0, c.y, w, c.size, this.titleColor, false, c.text, {font: this.app.fonts.vector, size: c.size, spacing: 0.5, align: 'center', intensity: 10}));
    }

    this.menuEntity = new VectorMenuEntity(this.desktopEntity, 192, 308, 640, 8*52, false, this.menuOptions, this, this.getMenuData);   // 28 (a row's capital) lower since 2026-11-07, the credit along
    this.desktopEntity.addEntity(this.menuEntity);

    this.versionEntity = new VectorTextEntity(this.desktopEntity, w-320, h-116, 300, 18, this.color, false, 'V'+this.app.version, {font: this.app.fonts.vector, size: 18, align: 'right', intensity: 8});
    // the credit up the left edge (the text of Bobby Bearing): three quarters of the menu's size, the menu's stroke, dim; it starts
    // level with the bottom edge of the ABOUT GAME text and runs upwards
    var c = MenuModel.CREDIT, m = this.menuOptions;
    var aboutBottom = this.menuEntity.y+this.menuEntity.rowY(this.menuItems.findIndex(i => i.t1 == 'ABOUT GAME'))+(m.itemHeight-m.size)/2+m.size;
    this.desktopEntity.addEntity(new VectorTextEntity(this.desktopEntity, c.x, c.y, c.width, aboutBottom-c.y, this.color, false, c.text, {font: this.app.fonts.vector, size: c.size, strokeWidth: m.size/10, lineSpacing: 4, align: 'left', intensity: 7, rotation: 90}));
    this.desktopEntity.addEntity(this.versionEntity);
    this.checkServerVersion();
    if (this.app.devModeName !== false) {
      this.desktopEntity.addEntity(new VectorDevModeEntity(this.desktopEntity));
    }
  } // init

  /**
   * Asks the server for its version; a newer one turns the version line
   * into UPGRADE !, which reloads the application when chosen.
   */
  checkServerVersion() {
    // a dedicated receiver, so the request does not clash with the model's own fetch
    var receiver = {
      id: this.id+'Version',
      fetchDataId: '',
      setData: (data) => {
        if (data.data.version && data.data.version !== 'unknown' && data.data.version !== this.app.version) {
          this.newVersionAvailable = true;
          this.versionEntity.setText('UPGRADE !');
          this.versionEntity.setPenColor(this.titleColor);
          this.versionEntity.setIntensity(15);
        }
      },
      errorData: () => {}
    };
    receiver.fetchDataId = this.app.fetchData('version.db', false, {}, receiver);
  } // checkServerVersion

  getMenuData(self, key, row) {
    switch (key) {

      case 'numberOfItems':
        return self.menuItems.length;

      case 't2':
        switch (row) {
          case 1:
            return self.app.playerName;
          case 3:
            return self.app.audioManager ? VectorVolumeEntity.levelText(self.app.audioManager.volume.sounds) : '';
        }
        break;

      default:
        if (key in self.menuItems[row]) {
          return self.menuItems[row][key];
        }
        break;

    }
    return '';
  } // getMenuData

  /**
   * Opens a notice over the menu.
   * @param {string} title
   * @param {string[]} lines
   * @param {Object|false} [continueEvent] - Sent to the model when the notice closes.
   * @param {Object} [options] - VectorNoticeEntity's options (`escapeCancels`, `hint`); `offsetY` moves the box.
   */
  openNotice(title, lines, continueEvent, options) {
    var n = this.notice;
    // the box grows with the text (title band 76, a line every 34, "PRESS ENTER" band 64); a taller
    // box sits lower, its top moves down by half the growth
    var height = Math.max(n.height, 76+lines.length*34+64);
    var y = n.y+((height-n.height) >> 1)+((options && options.offsetY) || 0);
    this.desktopEntity.addModalEntity(new VectorNoticeEntity(this.desktopEntity, n.x, y, n.width, height, title, lines, continueEvent || false, this.color, undefined, options));
  } // openNotice

  /**
   * The browser's gesture for audio before the game: the notice asks for
   * Enter, a click or a tap (which the input manager records as the
   * gesture) and then sends `continueEvent`; Escape closes it without.
   * @param {string} continueEvent - The event's id.
   * @returns {boolean} True when the notice was opened, false when no gesture is needed.
   */
  waitForAudioGesture(continueEvent) {
    if (!this.app.audioManager || !this.app.inputEventsManager.needEventForAudio()) {
      return false;
    }
    this.openNotice('SOUND', ['THE BROWSER STARTS THE AUDIO', 'ONLY AFTER A KEY OR A TAP'], {id: continueEvent}, {escapeCancels: true, hint: 'PRESS ENTER - ESC FOR SILENCE'});
    return true;
  } // waitForAudioGesture

  handleEvent(event) {
    if (super.handleEvent(event)) {
      return true;
    }

    switch (event.id) {
      case 'startGame':
        if (this.waitForAudioGesture('startGame2')) {
          return true;
        }
      case 'startGame2':
        this.app.startGame(false);
        return true;

      case 'setPlayerName':
        var nn = this.notice;
        this.desktopEntity.addModalEntity(new VectorNameEntity(this.desktopEntity, nn.x, nn.y, nn.width, nn.height,
          {title: 'PLAYER NAME', prompt: 'ENTER YOUR NAME - EMPTY FOR INITIALS', color: this.color, font: this.app.fonts.vector, maxLength: 12}));
        return true;

      case 'showHallOfFame':
        var nh = this.notice;
        this.desktopEntity.addModalEntity(new VectorHallOfFameEntity(this.desktopEntity, nh.x, 160, nh.width, 500,
          {title: 'HALL OF FAME', color: this.color, font: this.app.fonts.vector}));
        return true;

      case 'setSounds':
        var n = this.notice;
        // two menu rows (and 10 units) lower than the notices
        this.desktopEntity.addModalEntity(new VectorVolumeEntity(this.desktopEntity, n.x, n.y+114, n.width, n.height, 'sounds', 'audioBusSoundsLevel', 'explosionLoud',
          {title: 'SOUNDS VOLUME', color: this.color, font: this.app.fonts.vector, sampleBus: 'explosion'}));
        return true;

      case 'setSettings':
        this.openNotice('SETTINGS', ['NOT IN THIS BUILD', 'COMES WITH BZ-M8']);
        return true;

      case 'showAbout':
        // one menu row (and a unit) lower than the other notices
        this.openNotice('ABOUT GAME', ['BATTLEZONE', 'ORIGINAL BY ATARI 1980', 'REMAKE ON SVISION', 'VECTOR PLATFORM'].concat(this.app.copyright.split(', ')), false, {offsetY: 54});
        return true;

      case 'keyRelease':
        // the version line is a button: a click or a tap on it upgrades
        if ((event.key == 'Mouse1' || event.key == 'Touch') && this.newVersionAvailable && this.versionEntity.pointOnEntity(event)) {
          this.app.upgradeApp();
          return true;
        }
        break;
    }

    return false;
  } // handleEvent

  loopModel(timestamp) {
    super.loopModel(timestamp);

    if (this.desktopEntity.modalEntity) {
      this.desktopEntity.modalEntity.loopEntity(timestamp);
    } else if (this.menuEntity) {
      this.menuEntity.loopEntity(timestamp);
    }

    this.drawModel();
  } // loopModel

} // MenuModel
