/**
 * Draws a guilloché rosette (the woven line pattern on banknotes) from a 32-byte hash.
 * The same hash always gives the same drawing, and a one-byte change upstream of the hash
 * gives a completely different one, so people can compare keys and signatures by eye.
 *
 * SigilPassSBT.sol draws the same rosette onchain, so everything here is whole-number
 * arithmetic with a fixed sine table. Change one side and the other has to follow: the
 * tests on both sides pin the finished card to the same hash.
 */
const TAU = Math.PI * 2;

/** Points per curve, which is also the number of steps in one turn of the sine table. */
const STEPS = 240;
const SINE = Array.from({ length: STEPS }, (_, i) => Math.round(10000 * Math.sin((i / STEPS) * TAU)));
const sine = (step) => SINE[step % STEPS];

/**
 * Three rings, outermost first. Each ring is one closed curve repeated at `copies` even
 * turns. The copy counts are prime and never divide the lobe count, so copies can't land
 * on top of each other.
 */
const RINGS = [
  { radius: 760, swing: 200, copies: 13, lobes: 8, lobeRange: 8, cross: 3, crossRange: 5 },
  { radius: 440, swing: 190, copies: 11, lobes: 6, lobeRange: 5, cross: 2, crossRange: 4 },
  { radius: 160, swing: 130, copies: 7, lobes: 4, lobeRange: 5, cross: 2, crossRange: 3 },
];

function hashBytes(hex) {
  const clean = String(hex || "").replace(/^0x/i, "").padEnd(64, "0").slice(0, 64);
  return Array.from({ length: 32 }, (_, i) => parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0);
}

/** Turn of copy `j`, in hundredths of a degree rounded down, as SVG wants it: "27.69". */
export function turnOf(j, copies) {
  const hundredths = Math.floor((j * 36000) / copies);
  return `${Math.floor(hundredths / 100)}.${String(hundredths % 100).padStart(2, "0")}`;
}

/** The three rings for a hash, in a 2000 x 2000 space centred on zero. */
export function sigilRings(hash) {
  const bytes = hashBytes(hash);
  return RINGS.map((ring, i) => {
    const b = bytes.slice(i * 8);
    let lobes = ring.lobes + (b[0] % ring.lobeRange);
    if (lobes >= ring.copies) lobes += 1;
    const cross = ring.cross + (b[1] % ring.crossRange);
    const mix = 150 + Math.floor((b[2] * 700) / 255);
    const phase = b[3] % STEPS;
    const points = [];
    for (let k = 0; k < STEPS; k++) {
      const r =
        ring.radius * 1e7 +
        ring.swing * (mix * sine(lobes * k + phase) + (1000 - mix) * sine(cross * k));
      points.push(`${Math.trunc((r * sine(k + 60)) / 1e11)} ${Math.trunc((r * sine(k)) / 1e11)}`);
    }
    return { d: `M${points.join(" ")}Z`, lobes, copies: ring.copies };
  });
}

/**
 * Curves and turns to draw. Small sizes keep a few evenly spread copies of the same
 * curves, because the full set would fill in solid.
 */
export function sigilBands(hash, fine = true) {
  return sigilRings(hash).map(({ d, lobes, copies }, i) => {
    const all = Array.from({ length: copies }, (_, j) => j);
    if (fine) return { d, turns: all.map((j) => turnOf(j, copies)) };
    const keep = [2, 2, 1][i];
    const wanted = Array.from({ length: keep }, (_, q) => Math.round((q * copies) / keep));
    const kept = wanted.map((slot) => all.find((j) => (j * lobes) % copies === slot));
    return { d, turns: kept.map((j) => turnOf(j, copies)) };
  });
}

/** Horizontal wave lines used as the printed background on the opening screen. */
export function wavePaths({ width = 1600, height = 640, lines = 34 } = {}) {
  const steps = 120;
  return Array.from({ length: lines }, (_, i) => {
    const base = (i / (lines - 1)) * height;
    const phase = i * 0.21;
    let d = "";
    for (let s = 0; s <= steps; s++) {
      const x = (s / steps) * width;
      const u = s / steps;
      const y =
        base + 30 * Math.sin(u * TAU * 2.2 + phase) + 16 * Math.sin(u * TAU * 5.1 - phase * 1.7);
      d += `${s ? "L" : "M"}${x.toFixed(0)} ${y.toFixed(1)}`;
    }
    return d;
  });
}
