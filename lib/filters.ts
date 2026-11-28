// Row filtering for png-squeeze: PNG's five filters, and the per-row heuristics that choose among them.
// A fixed choice applies one filter to every row; a heuristic scores each row's five filtered forms and
// keeps the cheapest per row. Every score is a function of the row's bytes alone, so the choice a row gets
// never depends on the clock or the machine: two runs filter identically.

import { paeth } from './codec.ts';

/** Row `cur` (stride samples, `bpp` bytes a pixel, `prev` the unfiltered row above or null) under filter `type`. */
export function filterRow(type, cur, prev, bpp, out) {
  const n = cur.length;
  if (type === 0) out.set(cur);
  else if (type === 1) for (let i = 0; i < n; i++) out[i] = cur[i] - (i >= bpp ? cur[i - bpp] : 0);
  else if (type === 2) for (let i = 0; i < n; i++) out[i] = cur[i] - (prev === null ? 0 : prev[i]);
  else if (type === 3) for (let i = 0; i < n; i++) out[i] = cur[i] - (((i >= bpp ? cur[i - bpp] : 0) + (prev === null ? 0 : prev[i])) >> 1);
  else {
    for (let i = 0; i < n; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0;
      const b = prev === null ? 0 : prev[i];
      const c = prev !== null && i >= bpp ? prev[i - bpp] : 0;
      out[i] = cur[i] - paeth(a, b, c);
    }
  }
}

/** The minimum-sum cost of a filtered row: its bytes read as signed values, absolute, summed (PNG spec 12.8). */
function signedSum(row) {
  let s = 0;
  for (let i = 0; i < row.length; i++) {
    const v = row[i];
    s += v < 128 ? v : 256 - v;
  }
  return s;
}

// c * log2(c) for the entropy score, tabulated once: a row's histogram counts never exceed its length.
const CLOG = new Float64Array(8192);
for (let c = 1; c < CLOG.length; c++) CLOG[c] = c * Math.log2(c);

/**
 * The entropy cost of a filtered row: the bits its byte histogram implies, N log2 N - sum(c log2 c), up to a
 * constant. A row whose bytes pile onto few values costs little; a spread row costs much. Deflate also
 * exploits repeats, so this is a screen, not a verdict.
 */
function entropyCost(row, hist) {
  hist.fill(0);
  for (let i = 0; i < row.length; i++) hist[row[i]]++;
  let s = 0;
  for (let v = 0; v < 256; v++) s += CLOG[hist[v]];
  return row.length * Math.log2(row.length) - s;
}

/** The pairs cost of a filtered row: how many distinct neighbouring byte pairs it holds. */
function pairsCost(row, seen, stamp) {
  let n = 0;
  for (let i = 1; i < row.length; i++) {
    const pair = (row[i - 1] << 8) | row[i];
    if (seen[pair] !== stamp) {
      seen[pair] = stamp;
      n++;
    }
  }
  return n;
}

const COSTS = {
  minsum: (row) => signedSum(row),
  entropy: (row, scratch) => entropyCost(row, scratch.hist),
  pairs: (row, scratch) => pairsCost(row, scratch.seen, ++scratch.stamp),
};

/**
 * The raw stream of an image of `samples` (height rows of width x bpp), each row behind its filter byte.
 * `choice` is a filter type 0-4 for every row, or 'minsum', 'entropy' or 'pairs': each row then takes the
 * filter whose filtered form scores least under that heuristic, the lower type on a tie.
 */
export function filteredData(samples, width, height, bpp, choice) {
  const stride = width * bpp;
  const raw = new Uint8Array(height * (stride + 1));
  if (typeof choice === 'number') {
    for (let y = 0; y < height; y++) {
      const at = y * (stride + 1);
      raw[at] = choice;
      filterRow(choice, samples.subarray(y * stride, (y + 1) * stride), y === 0 ? null : samples.subarray((y - 1) * stride, y * stride), bpp, raw.subarray(at + 1, at + 1 + stride));
    }
    return raw;
  }
  const cost = COSTS[choice];
  const scratch = { hist: new Int32Array(256), seen: new Uint32Array(65536), stamp: 0 };
  const trial = Array.from({ length: 5 }, () => new Uint8Array(stride));
  for (let y = 0; y < height; y++) {
    const cur = samples.subarray(y * stride, (y + 1) * stride);
    const prev = y === 0 ? null : samples.subarray((y - 1) * stride, y * stride);
    let type = 0;
    let best = Infinity;
    for (let t = 0; t < 5; t++) {
      filterRow(t, cur, prev, bpp, trial[t]);
      const c = cost(trial[t], scratch);
      if (c < best) {
        best = c;
        type = t;
      }
    }
    const at = y * (stride + 1);
    raw[at] = type;
    raw.set(trial[type], at + 1);
  }
  return raw;
}
