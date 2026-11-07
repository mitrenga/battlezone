const { AbstractAudioManager } = await import('./svision/js/audio/abstractAudioManager.js?ver='+window.srcVersion);
const { AudioSampleHandler } = await import('./svision/js/audio/audioSampleHandler.js?ver='+window.srcVersion);
const { AudioOscillatorHandler } = await import('./svision/js/audio/audioOscillatorHandler.js?ver='+window.srcVersion);
const { Tool } = await import('./svision/js/tool.js?ver='+window.srcVersion);
const { SoundBoard } = await import('./soundBoard.js?ver='+window.srcVersion);
// begin code

/**
 * The sound of the cabinet (notes 7), one bus per path of the board that
 * plays on its own:
 *   pokey1     POKEY channel 1: boing, the merp of a blocked tank, the saucer, its hit, the 1812
 *   pokey2     POKEY channel 2: the radar ping, the warning, the extra life, the 1812's second voice
 *   shell      the discrete shell, loud (the player's) or soft (the enemy's)
 *   explosion  the discrete explosion, by length and loudness
 *   engine     the 555 and its counters (EngineInstrument of svision), revved by the levers
 *   missile    the buzz of POKEY channels 3 and 4, its volume by distance (BZ-M6)
 * The first four play samples the SoundBoard renders once at the context's
 * rate (deterministic, the same under Node), the last two are live scores
 * of the oscillator handler. All follow the one user level, SOUNDS
 * (`audioBusSoundsLevel`); the game has no music. A bus that plays one
 * sample at a time is the channel of the original: a new sound cuts the
 * old (notes 7.6, "last SNDON wins"); the model keeps the priority rules
 * of channel 1.
 */
var EFFECT_BUSES = ['pokey1', 'pokey2', 'shell', 'explosion', 'engine', 'missile'];

export class AudioManager extends AbstractAudioManager {

  /**
   * @param {GameApp} app
   */
  constructor(app) {
    super(app);
    this.id = 'AudioManager';
    this.volume = {};
    this.volume.sounds = Math.min(10, Math.max(0, Math.round(Number(Tool.readCookie('audioBusSoundsLevel', 7)))));
    this.latencyHint = 'interactive';
    this.board = null;
    /** the rendered samples by name, and the rate they were made at */
    this.samples = {};
    this.samplesRate = 0;
  } // constructor

  static get effectBuses() {
    return EFFECT_BUSES;
  } // effectBuses

  /**
   * The board over the ROM tables — once the data is here.
   * @returns {SoundBoard|null}
   */
  soundBoard() {
    if (this.board === null) {
      var data = this.app.gameData();
      if (data.tables && data.tables.tables && data.tables.tables.soundData) {
        this.board = new SoundBoard(data.tables.tables);
      }
    }
    return this.board;
  } // soundBoard

  /**
   * Renders every sample at the context's rate, once per rate.
   */
  renderSamples() {
    var rate = this.getSampleRate();
    if (this.samplesRate === rate) {
      return;
    }
    var board = this.soundBoard();
    if (board === null) {
      return;
    }
    this.samples = board.renderAll(rate);
    this.samplesRate = rate;
  } // renderSamples

  /**
   * The missile buzz's level at the volume nibble the game writes.
   * @param {number} v - 0..15
   * @returns {number}
   */
  missileVolume(v) {
    return SoundBoard.missileVolume(v);
  } // missileVolume

  createAudioHandler(bus, options) {
    if (bus == 'engine' || bus == 'missile') {
      return new AudioOscillatorHandler(this.app);
    }
    return new AudioSampleHandler(this.app);
  } // createAudioHandler

  /**
   * The level's factor: the same curve as the other games.
   * @param {number} volume - 0..10
   * @returns {number}
   */
  volumeFactor(volume) {
    var levels = [0, 0.005, 0.01, 0.02, 0.04, 0.07, 0.1, 0.14, 0.18, 0.23, 0.29];
    return levels[volume]/levels[10];
  } // volumeFactor

  openBus(bus, options) {
    super.openBus(bus, options);
    this.refreshVolume(bus);
    this.muteBus(bus, ('muted' in options) ? options.muted : false);
    if (bus in this.buses && this.buses[bus].id == 'AudioSampleHandler') {
      this.renderSamples();
    }
  } // openBus

  refreshVolume(bus) {
    var handler = this.buses[bus];
    if (handler === undefined) {
      return;
    }
    handler.setBusVolume(this.volumeFactor(this.volume.sounds));
  } // refreshVolume

  /**
   * Muting `sounds` mutes every bus (there is nothing else).
   */
  muteBus(bus, muted) {
    if (bus === 'sounds') {
      EFFECT_BUSES.forEach((b) => super.muteBus(b, muted));
      return;
    }
    super.muteBus(bus, muted);
  } // muteBus

  audioData(bus, sound, options) {
    var data = super.audioData(bus, sound, options);
    if (data !== false) {
      return data;
    }
    switch (bus) {
      case 'engine':
        return SoundBoard.engineScore();
      case 'missile':
        return SoundBoard.missileScore();
    }
    this.renderSamples();
    if (sound in this.samples) {
      if (bus in this.audioDataCache) {
        this.audioDataCache[bus][sound] = this.samples[sound];
      }
      return this.samples[sound];
    }
    return false;
  } // audioData

} // AudioManager
