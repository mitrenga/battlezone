const { VectorEntity } = await import('./svision/js/platform/vector/vectorEntity.js?ver='+window.srcVersion);
const { AVG } = await import('./svision/js/platform/vector/atari/avg.js?ver='+window.srcVersion);
const { Battlefield } = await import('./battlefield.js?ver='+window.srcVersion);
// begin code

/**
 * The BATTLEZONE logo of the ROM in perspective as the title of the menu:
 * the three pieces (`$17/$1E/$1F`) projected by {@link Battlefield} the way
 * the attract's logo sequence shows them, frozen at one frame of it, and
 * scaled to fit the entity's box — the logo alone, no horizon, no
 * mountains, no copyright. Drawn in the pen colour (the red of the menu's
 * title) at the logo's full intensity.
 *
 * Needs the ROM data (background, hud, font, shapes, tables); the caller
 * checks it and falls back to the text title without it (MenuModel.newTitleEntity).
 */
export class LogoTitleEntity extends VectorEntity {

  /** the frame of the sequence the title freezes: the logo over the horizon, Zone in full */
  static get FRAME() { return 96; }

  /**
   * @param {AbstractEntity} parentEntity
   * @param {number} x
   * @param {number} y
   * @param {number} width
   * @param {number} height
   * @param {string} color
   * @param {Object} data - The ROM data as GameApp.gameData() returns it.
   */
  constructor(parentEntity, x, y, width, height, color, data) {
    super(parentEntity, x, y, width, height, color, false);
    this.id = 'LogoTitleEntity';
    this.data = data;
    this.clipsList = false;
  } // constructor

  /**
   * The segments of the logo in AVG units at the frozen frame.
   * @param {Battlefield} battlefield
   * @returns {Array}
   */
  static logoSegments(battlefield) {
    var state = Battlefield.emptyState();
    state.logo = Battlefield.logoAt(LogoTitleEntity.FRAME);
    var logoState = Battlefield.logoState(state);
    var out = [];
    Battlefield.logoObjects(state).forEach((o) => {
      out = out.concat(battlefield.objectSegments(o, logoState));
    });
    return out;
  } // logoSegments

  init() {
    super.init();
    var segments = LogoTitleEntity.logoSegments(new Battlefield(this.data));
    if (segments.length == 0) {
      return;
    }
    // fit the logo's box into the entity's, centred
    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    segments.forEach((s) => {
      minX = Math.min(minX, s.x1, s.x2);
      maxX = Math.max(maxX, s.x1, s.x2);
      minY = Math.min(minY, s.y1, s.y2);
      maxY = Math.max(maxY, s.y1, s.y2);
    });
    var scale = Math.min(this.width/(maxX-minX), this.height/(maxY-minY));
    var cx = (minX+maxX)/2, cy = (minY+maxY)/2;
    var scaled = segments.map((s) => ({
      x1: (s.x1-cx)*scale, y1: (s.y1-cy)*scale, x2: (s.x2-cx)*scale, y2: (s.y2-cy)*scale, intensity: s.intensity
    }));
    AVG.appendTo(this.list, scaled, this.width/2, this.height/2, {strokeWidth: 2});
  } // init

} // LogoTitleEntity
