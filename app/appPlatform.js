const { VectorPlatform } = await import('./svision/js/platform/vector/vectorPlatform.js?ver='+window.srcVersion);
// begin code

/**
 * The XY monitor of Battlezone: the AVG addresses a 1024x768 space
 * (sources/docs/disasm_notes.md 2.1: x -512..+511, y -384..+383 around
 * CNTR, 4:3, landscape). The desktop is that space in model units with the
 * origin at the top left. The cellophane of the cabinet multiplies the
 * picture: the red strip over the radar, the green field below it — the
 * bands of MAME's bzone.lay (red 1.0/0.125/0.125 over the top 20 %, green
 * 0.125/1.0/0.125 below; the notes' 25 % from the clip window is the
 * other reading, undecided). Black around the screen, at least 16 model
 * units of it (1.5 % of the width) on every side — the minimal border is in
 * the desktop's units, like on the raster platforms, not in per cent.
 */
export function appPlatform() {
  return new VectorPlatform({
    width: 1024,
    height: 768,
    defaultColor: false,
    border: {minimal: 16, defaultColor: '#000000'},
    background: '#000000',
    overlay: {
      bands: [
        {x: 0, y: 0, width: 1024, height: 154, color: '#ff2020'},
        {x: 0, y: 154, width: 1024, height: 614, color: '#20ff20'}
      ]
    }
  });
} // appPlatform
