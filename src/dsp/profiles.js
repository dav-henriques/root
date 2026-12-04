// Capture profiles. Values are starting points chosen for robustness, NOT a measured response
// curve of the MPC Sample speaker (Akai publishes only "3 W built-in speaker"). Every number
// marked FIELD should be re-validated with a real iPhone next to a real MPC Sample.

export const PROFILES = {
  mpc: {
    id: 'mpc',
    label: 'MPC Speaker',
    // Small speakers reproduce little below ~150 Hz; content there is mostly room rumble and
    // speaker distortion, so it is excluded from harmonic analysis instead of being filtered out
    // of the signal (nothing is destroyed — the limits only choose which spectral peaks count).
    chromaMinHz: 130, // FIELD
    chromaMaxHz: 5000,
    bandSplitHz: 500,
    gateDb: -58, // FIELD: below this the frame is treated as silence
    lowDb: -46, // FIELD: "signal low" warning
    hotDb: -6,
    onsetMinHz: 120, // FIELD: kick fundamentals barely exist on a 3 W speaker; use the click/body
    onsetMaxHz: 9000,
    chordWindowSec: 1.25,
    keyHalfLifeSec: 60, // loops repeat → accumulate longer
    pitchClarity: 0.86,
    // Fundamentals under this are checked for "missing fundamental" (harmonics present, f0 absent)
    lowFundamentalHz: 140, // FIELD
  },
  general: {
    id: 'general',
    label: 'General',
    chromaMinHz: 50,
    chromaMaxHz: 5000,
    bandSplitHz: 500,
    gateDb: -62,
    lowDb: -50,
    hotDb: -6,
    onsetMinHz: 30,
    onsetMaxHz: 10000,
    chordWindowSec: 1.0,
    keyHalfLifeSec: 40,
    pitchClarity: 0.88,
    lowFundamentalHz: 0,
  },
};

export const getProfile = (id) => PROFILES[id] || PROFILES.mpc;
