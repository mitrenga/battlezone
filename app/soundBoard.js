const { POKEY } = await import('./svision/js/audio/chip/pokey.js?ver='+window.srcVersion);
const { LFSRNoise, Clock, Lowpass, Highpass, GatedRC, SwitchedGainLowpass, mixerWeights } = await import('./svision/js/audio/chip/discrete.js?ver='+window.srcVersion);
const { PCMSample } = await import('./svision/js/audio/pcmSample.js?ver='+window.srcVersion);
// begin code

/**
 * The sound board of Battlezone (notes 7), as samples: the POKEY's two
 * channels driven by the sequencer of `BZSOUN.MAC` over the tables of the
 * ROM (`data/tables.json`: `soundPointers`, `soundControl`, `soundData`),
 * and the discrete board of `bzone_a.cpp` — the shell and the explosion as
 * an LFSR's noise chopped under an RC envelope through an op-amp low-pass
 * with a loud and a soft gain. Every sound the program could start is
 * rendered once, deterministically (the LFSR starts from zero, no
 * `Math.random`), into a `PCMSample` the audio manager plays through an
 * `AudioSampleHandler`; the engine and the missile's buzz, which the game
 * moves every frame, are scores for the `AudioOscillatorHandler` (the
 * `EngineInstrument` of svision) and only their descriptors are here.
 *
 * No DOM: `tools/regress.mjs` fingerprints the samples under Node and
 * `tools/rendersounds.mjs` writes them out as WAV for the A/B against MAME.
 *
 * Levels: the final mixer of the board (`bzone_a.cpp` `bzone_final_mixer_desc`:
 * shell 100 kΩ, explosion 100 kΩ, engine 33 kΩ + 33/4, POKEY 330 kΩ, 22 kΩ to
 * ground) gives the ratio of the four; `MIX_GAIN` sets the whole against
 * full scale. The POKEY's pin had 10 kΩ / 15 nF (MAME `set_output_rc`), a
 * low-pass at 1.06 kHz. What is a guess is marked ★ and is for the A/B by ear.
 */
export class SoundBoard {

  /** the NMI: 12.096 MHz / 12 / 4096 (notes 1) */
  static get NMI_HZ() { return 12096000/(12*4096); }
  /** the POKEY's clock: 12.096 MHz / 8 */
  static get POKEY_CLOCK() { return 12096000/8; }
  /** the LFSR's clock: 12 kHz / 2 (notes 7.5) */
  static get NOISE_CLOCK() { return 6000; }
  /** ★ the whole mix against full scale (volts of the final node to 1.0): the loud explosion peaks near 0.9 */
  static get MIX_GAIN() { return 1.7; }
  /** ★ the POKEY over its mixer weight: by the netlist it sits 36 dB under the explosion; four times that keeps the ping audible under the engine */
  static get POKEY_LEVEL() { return 4; }
  /** the op-amp's supply on the board */
  static get OP_AMP_SUPPLY() { return 22; }
  /** ★ the coupling capacitor into the amplifier: a DC block at 15 Hz */
  static get COUPLING_TAU() { return 1/(2*Math.PI*15); }

  /** `SNDON` bits (notes 7.3) */
  static get EFFECTS() {
    return {ping: 0x01, boing: 0x02, blocked: 0x04, life: 0x08, warning: 0x10, disint: 0x20, saucer: 0x40, super: 0x80};
  } // EFFECTS

  /**
   * Every sample the board renders, by the name the audio manager plays:
   * the POKEY effects on their channel (the 1812 on both, as two samples
   * for the two buses), the shell loud (the player's) and soft (the
   * enemy's), the explosions by the counter the program loads (notes 7.4):
   * `$FF` loud when the player is hit, `$70` soft for a tank or an obstacle
   * hit, `$FF` soft for the missile, `$A0` for the saucer.
   */
  static get SAMPLES() {
    return {
      ping:             {kind: 'pokey', effect: 'ping', channel: 1},
      warning:          {kind: 'pokey', effect: 'warning', channel: 1},
      life:             {kind: 'pokey', effect: 'life', channel: 1},
      '1812b':          {kind: 'pokey', effect: 'super', channel: 1},
      boing:            {kind: 'pokey', effect: 'boing', channel: 0},
      blocked:          {kind: 'pokey', effect: 'blocked', channel: 0},
      disint:           {kind: 'pokey', effect: 'disint', channel: 0},
      saucer:           {kind: 'pokey', effect: 'saucer', channel: 0},
      '1812':           {kind: 'pokey', effect: 'super', channel: 0},
      shellLoud:        {kind: 'shell', loud: true},
      shellSoft:        {kind: 'shell', loud: false},
      explosionLoud:    {kind: 'explosion', ticks: 0xFF, loud: true},
      explosionSoft:    {kind: 'explosion', ticks: 0x70, loud: false},
      explosionMissile: {kind: 'explosion', ticks: 0xFF, loud: false},
      explosionSaucer:  {kind: 'explosion', ticks: 0xA0, loud: false}
    };
  } // SAMPLES

  /**
   * The final mixer's weights against full scale: shell, explosion, engine,
   * POKEY (`bzone_final_mixer_desc`).
   * @returns {number[]}
   */
  static get WEIGHTS() {
    return mixerWeights([100000, 100000, 33000+33000/4, 330000], 22000).map((w) => w*SoundBoard.MIX_GAIN);
  } // WEIGHTS

  /**
   * @param {Object} tables - `data/tables.json` `.tables`.
   */
  constructor(tables) {
    this.id = 'SoundBoard';
    this.sequencer = new SoundSequencer(tables);
    this.weights = SoundBoard.WEIGHTS;
  } // constructor

  /**
   * The gain of the missile's buzz at a POKEY volume: channels 3 and 4 both
   * at `v` of the chip's 60, at the POKEY's place in the mix.
   * @param {number} v - The volume nibble the game writes, 0..15.
   * @returns {number} The instrument's volume control.
   */
  static missileVolume(v) {
    return 2*v/60*5*SoundBoard.WEIGHTS[3]*SoundBoard.POKEY_LEVEL;
  } // missileVolume

  /**
   * One sample by name.
   * @param {string} name - A key of `SAMPLES`.
   * @param {number} sampleRate
   * @returns {PCMSample}
   */
  render(name, sampleRate) {
    var spec = SoundBoard.SAMPLES[name];
    if (!spec) {
      throw new Error('SoundBoard: no sample '+name);
    }
    switch (spec.kind) {
      case 'pokey':
        return this.renderEffect(SoundBoard.EFFECTS[spec.effect], spec.channel, sampleRate);
      case 'shell':
        return this.renderShell(spec.loud, sampleRate);
      case 'explosion':
        return this.renderExplosion(spec.ticks, spec.loud, sampleRate);
    }
    return null;
  } // render

  /**
   * All of them.
   * @param {number} sampleRate
   * @returns {Object} By name.
   */
  renderAll(sampleRate) {
    var out = {};
    Object.keys(SoundBoard.SAMPLES).forEach((name) => {
      out[name] = this.render(name, sampleRate);
    });
    return out;
  } // renderAll

  /**
   * A POKEY effect: the sequencer's register stream, one write of the four
   * registers every NMI, through the chip at the board's clock; only the
   * channel asked for sounds (the other's volume is 0), so the 1812 splits
   * into the two buses. The pin's RC and the mixer's weight follow.
   * @param {number} bit - The `SNDON` bit.
   * @param {number} channel - 0 or 1.
   * @param {number} sampleRate
   * @returns {PCMSample}
   */
  renderEffect(bit, channel, sampleRate) {
    var stream = this.sequencer.render(bit);
    var chip = new POKEY(SoundBoard.POKEY_CLOCK, sampleRate);
    var samplesPerTick = sampleRate/SoundBoard.NMI_HZ;
    var total = Math.ceil(stream.ticks*samplesPerTick);
    var out = new Float32Array(total);
    var rc = new Lowpass(10000*15e-9, 1/sampleRate);
    var at = 0, owed = 0;
    for (var t = 0; t < stream.ticks; t++) {
      var r = t*4;
      var f1 = stream.registers[r], c1 = stream.registers[r+1], f2 = stream.registers[r+2], c2 = stream.registers[r+3];
      chip.write(0, f1);
      chip.write(1, channel == 0 ? c1 : (c1 & 0xF0));
      chip.write(2, f2);
      chip.write(3, channel == 1 ? c2 : (c2 & 0xF0));
      chip.write(8, stream.audctl);
      owed += samplesPerTick;
      var count = Math.min(Math.floor(owed), total-at);
      owed -= count;
      chip.render(out, at, count);
      at += count;
    }
    // the chip's full scale is 5 V at the mixer; the pin's RC, then the weight
    var k = 5*this.weights[3]*SoundBoard.POKEY_LEVEL;
    for (var i = 0; i < total; i++) {
      out[i] = rc.step(out[i])*k;
    }
    return new PCMSample(out, sampleRate);
  } // renderEffect

  /**
   * The noise source of the board: the 16-bit LFSR at 6 kHz with two
   * divide-by-two outputs — the shell's from the register's output bit, the
   * explosion's from a NAND of bits 11–14 (sparser edges, a rougher noise).
   * @param {number} sampleRate
   * @returns {Object} `{step()}` advancing one sample; then `.shell` and `.explosion` are the two noise bits.
   */
  static noise(sampleRate) {
    var lfsr = new LFSRNoise(16, [3, 14], true, 15);
    var clock = new Clock(SoundBoard.NOISE_CLOCK, 1/sampleRate);
    var source = {lfsr: lfsr, shell: 0, explosion: 0, lastOut: 0, lastNand: 1};
    source.step = function() {
      var edges = clock.step();
      for (var e = 0; e < edges; e++) {
        var out = lfsr.step();
        if (out && !this.lastOut) {
          this.shell ^= 1;                              // J5 pin 8: toggles on the rising edge
        }
        this.lastOut = out;
        var bits = (lfsr.register >> 11) & 0x0F;
        var nand = bits == 0x0F ? 0 : 1;              // J4 pin 8
        if (nand && !this.lastNand) {
          this.explosion ^= 1;                          // J5 pin 6
        }
        this.lastNand = nand;
      }
    };
    return source;
  } // noise

  /**
   * The gate-and-filter of the shell or the explosion: the RC circuit under
   * the trigger, the op-amp low-pass with the loud/soft gain (the same
   * resistors on both: 33 k, 10 k, 22 k, 1 k, 330 k, 4.7 nF).
   * @param {number} c - The RC circuit's capacitor: 4.7 µF (shell), 10 µF (explosion).
   * @param {number} sampleRate
   * @returns {{gate: GatedRC, filter: SwitchedGainLowpass}}
   */
  static voice(c, sampleRate) {
    var dt = 1/sampleRate;
    return {
      gate: new GatedRC(22000+1000, c, 5, dt),
      filter: new SwitchedGainLowpass({r1: 33000, r2: 10000, r3: 22000, r4: 1000, r5: 330000}, 4.7e-9, SoundBoard.OP_AMP_SUPPLY, dt)
    };
  } // voice

  /**
   * A discrete voice rendered: the trigger held `ticks` NMI, then the tail
   * until the envelope has gone (five time constants), through the mixer's
   * weight and the coupling capacitor.
   * @param {string} which - 'shell' | 'explosion'
   * @param {number} ticks - NMI ticks the trigger bit is on.
   * @param {boolean} loud - The gain switch.
   * @param {number} sampleRate
   * @returns {PCMSample}
   */
  renderVoice(which, ticks, loud, sampleRate) {
    var c = which == 'shell' ? 4.7e-6 : 10e-6;
    var tail = 5*23000*c;
    var trigger = Math.round(ticks/SoundBoard.NMI_HZ*sampleRate);
    var total = trigger+Math.round(tail*sampleRate);
    var out = new Float32Array(total);
    var noise = SoundBoard.noise(sampleRate);
    var voice = SoundBoard.voice(c, sampleRate);
    var coupling = new Highpass(SoundBoard.COUPLING_TAU, 1/sampleRate);
    var k = this.weights[which == 'shell' ? 0 : 1];
    for (var i = 0; i < total; i++) {
      noise.step();
      var v = voice.gate.step(i < trigger ? 1 : 0, which == 'shell' ? noise.shell : noise.explosion);
      out[i] = coupling.step(voice.filter.step(loud, v)*k);
    }
    return new PCMSample(out, sampleRate);
  } // renderVoice

  /**
   * The shell: the trigger bit on for four NMI (`cnon_ctr = 5`, notes 7.4).
   * @param {boolean} loud - The player's (bit 3 set) or the enemy's.
   * @param {number} sampleRate
   * @returns {PCMSample}
   */
  renderShell(loud, sampleRate) {
    return this.renderVoice('shell', 4, loud, sampleRate);
  } // renderShell

  /**
   * The explosion: the trigger bit on for `expl_ctr` NMI (notes 7.4).
   * @param {number} ticks - `$70`, `$A0` or `$FF`.
   * @param {boolean} loud - Bit 1.
   * @param {number} sampleRate
   * @returns {PCMSample}
   */
  renderExplosion(ticks, loud, sampleRate) {
    return this.renderVoice('explosion', ticks, loud, sampleRate);
  } // renderExplosion

  /**
   * The engine as a score for the oscillator handler: the 555 (R10 100 kΩ,
   * R11 at MAME's default 40 % of its 10–75 kΩ range, C11 15 nF) at the two
   * control voltages of the rev switch — 4.12 V idle, 2.5 V revving, with
   * Vcc 5 V: 353 Hz and 833 Hz —, the counters F4 (4→15) and F5 (6→15), the
   * control voltage's RC (100 kΩ, 22 kΩ, 10 µF, a diode: 0.18 s up, 1.0 s
   * down), the mixing capacitor (4 × 33 kΩ into 0.47 µF: 41 Hz, ★ as a
   * biquad of Q 0.5 at 71 Hz). One note that lasts.
   * @returns {Object} The score.
   */
  static engineScore() {
    return {
      tempo: 120,
      volume: 1.0,
      defaultDuration: 1,
      instruments: {
        engine: {
          class: 'EngineInstrument',
          clock: {idle: 353, rev: 833},
          glide: {up: 0.18, down: 1.0},
          dividers: [{min: 4, max: 15}, {min: 6, max: 15}],
          attack: 0.2,
          filter: {type: 'lowpass', freq: 71, Q: 0.5},
          gain: 0.45
        }
      },
      tracks: [{instrument: 'engine', pattern: [[{tick: 0, pitch: 100, dur: 1}]]}],
      repeat: false
    };
  } // engineScore

  /**
   * The missile's buzz (notes 7.3): POKEY channels 3 and 4 at `AUDF3 = $FF`,
   * `AUDF4 = $FE` — 105.5 and 105.9 Hz, beating at 0.4 Hz — whose volume
   * the game sets every frame from the distance (`control('volume')`).
   * Starts silent. BZ-M6 brings the missile.
   * @returns {Object} The score.
   */
  static missileScore() {
    var f = SoundBoard.POKEY_CLOCK/28/2;
    return {
      tempo: 120,
      volume: 1.0,
      defaultDuration: 1,
      instruments: {
        buzz: {
          class: 'OscillatorInstrument',
          osc: [{type: 'square'}, {type: 'square', detune: 1200*Math.log2((f/255)/(f/256)), gain: 1}],
          filter: {type: 'lowpass', freq: 1061, Q: 0.5},
          env: {attack: 0.01, decay: 0.01, sustain: 1.0, release: 0.05},
          gain: 1.0,
          level: 0.0
        }
      },
      tracks: [{instrument: 'buzz', pattern: [[{tick: 0, pitch: f/256, dur: 100000}]]}],
      repeat: false
    };
  } // missileScore

} // SoundBoard

/**
 * `BZSOUN.MAC` — the four-stream sequencer of the POKEY effects (Rich
 * Adam's from Tube Chase, notes 7.2): `SNDON` points the streams of an
 * effect at their chunks, `MODSND` runs every NMI and writes the four
 * registers (AUDF1, AUDC1, AUDF2, AUDC2; the stream index is the register
 * offset). A chunk is four bytes: the start value, the ticks a step lasts,
 * the signed step, the number of steps; a chunk with 0 ticks ends the stream
 * and the register gets the idle value from then on. Transcribed routine by
 * routine over the bytes of the ROM (`data/tables.json`).
 */
export class SoundSequencer {

  /**
   * @param {Object} tables - `data/tables.json` `.tables`.
   */
  constructor(tables) {
    this.id = 'SoundSequencer';
    this.pointers = tables.soundPointers.values;
    this.audcv = tables.soundControl.values[0];
    this.idle = tables.soundControl.values[1];
    this.data = tables.soundData.values;
    this.point = [0, 0, 0, 0];
    this.current = [0, 0, 0, 0];
    this.frames = [0, 0, 0, 0];
    this.count = [0, 0, 0, 0];
  } // constructor

  /**
   * `SNDON`: the effect's row of the pointer table; a stream with a
   * non-zero pointer is (re)started — a dummy frame, so the first `MODSND`
   * loads its first chunk.
   * @param {number} bit - The effect, one bit.
   */
  start(bit) {
    var row = 0;
    while (row < 8 && !((bit >> row) & 1)) {
      row++;
    }
    for (var x = 0; x < 4; x++) {
      var pointer = this.pointers[row*4+x];
      if (pointer != 0) {
        this.point[x] = pointer;
        this.frames[x] = 1;
        this.count[x] = 1;
      }
    }
  } // start

  /**
   * `MODSND`: one NMI — the four register values.
   * @returns {number[]} `[AUDF1, AUDC1, AUDF2, AUDC2]`
   */
  tick() {
    var regs = [0, 0, 0, 0];
    var d = this.data;
    for (var x = 3; x >= 0; x--) {
      if (this.frames[x] == 0) {                        // 15$: idle
        this.current[x] = this.idle;
        regs[x] = this.idle;
        this.point[x] = 0;
        continue;
      }
      this.frames[x]--;
      if (this.frames[x] != 0) {                        // 30$
        regs[x] = this.current[x];
        continue;
      }
      var y = this.point[x];
      if (y == 0) {
        regs[x] = this.current[x];
        continue;
      }
      this.count[x]--;
      if (this.count[x] != 0) {                         // 20$: the next step of the chunk
        this.frames[x] = d[y-4+1];
        this.current[x] = (this.current[x]+d[y-4+2]) & 0xFF;
        regs[x] = this.current[x];
        continue;
      }
      this.current[x] = d[y];                           // the next chunk
      this.frames[x] = d[y+1];
      if (this.frames[x] != 0) {                        // 17$
        this.count[x] = d[y+3];
        this.point[x] = y+4;
        regs[x] = this.current[x];
        continue;
      }
      this.point[x] = 0;                                // the stream ends
      if (x != 0) {
        regs[x] = this.current[x];
        continue;
      }
      this.current[x] = this.idle;                      // 15$ for stream 0
      regs[x] = this.idle;
    }
    return regs;
  } // tick

  /**
   * Whether every stream is idle.
   * @returns {boolean}
   */
  idleAll() {
    return this.frames[0] == 0 && this.frames[1] == 0 && this.frames[2] == 0 && this.frames[3] == 0;
  } // idleAll

  /**
   * An effect from `SNDON` to silence: the register values of every NMI,
   * including the tick that writes the idle value after the last stream
   * ends.
   * @param {number} bit - The effect.
   * @returns {{ticks: number, registers: Uint8Array, audctl: number}} Four bytes a tick.
   */
  render(bit) {
    this.point = [0, 0, 0, 0];
    this.current = [0, 0, 0, 0];
    this.frames = [0, 0, 0, 0];
    this.count = [0, 0, 0, 0];
    this.start(bit);
    var out = [];
    var ticks = 0;
    while (ticks < 4096) {
      var regs = this.tick();
      out.push(regs[0], regs[1], regs[2], regs[3]);
      ticks++;
      if (this.idleAll()) {
        break;
      }
    }
    return {ticks: ticks, registers: Uint8Array.from(out), audctl: this.audcv};
  } // render

} // SoundSequencer
