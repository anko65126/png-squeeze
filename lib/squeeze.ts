// The squeeze itself: given a screenshot's PNG bytes, write the same image back in as few bytes as we can.
//
// The search, in order:
//   1. Read the image as RGBA and take stock of it: is every pixel opaque? is every pixel grey? how many
//      distinct colours does it hold? is there one fully transparent value no opaque pixel uses?
//   2. Lay out every lossless form those answers allow: a palette when the colours fit (two orderings), grey
//      or grey-and-alpha for a grey image, RGB or RGBA otherwise, with a tRNS key standing in for an alpha
//      channel when a single transparent value makes that exact.
//   3. Screen each form under several filter choices with zlib at level 6, weigh the whole file (palette and
//      tRNS chunks counted), and keep the three lightest candidates.
//   4. Re-deflate the finalists at level 9 under both of zlib's window-memory settings (the smaller table
//      sometimes wins: the same data, parsed against a shorter memory, can come out shorter), then try
//      zlib's filtered and RLE strategies on the winner's data, and keep the smallest stream of all.
// Every comparison is on bytes the image itself produced, ties go to the candidate met first, and nothing
// reads the clock: the same screenshot always squeezes to the same file.

import { constants, deflateSync } from 'node:zlib';
import { decodePng, ihdrOf, pngOf } from './codec.ts';
import { filteredData } from './filters.ts';

const SCREEN = { level: 6, memLevel: 8, strategy: constants.Z_DEFAULT_STRATEGY };
const FINALS = [
  { level: 9, memLevel: 8, strategy: constants.Z_DEFAULT_STRATEGY },
  { level: 9, memLevel: 9, strategy: constants.Z_DEFAULT_STRATEGY },
];
// The fixed bytes every answer pays: signature, the IHDR and IEND chunks, and IDAT's own framing.
const FRAME = 8 + 25 + 12 + 12;

/** The image's pixels as 32-bit words (a copy when its bytes do not start on a word boundary). */
function wordsOf(rgba) {
  const at = rgba.byteOffset % 4 === 0 ? rgba : rgba.slice();
  return new Uint32Array(at.buffer, at.byteOffset, at.length >>> 2);
}

/** What an image holds: opaqueness, greyness, and its colours with counts when there are at most 256. */
function analyse(rgba) {
  const n = rgba.length >>> 2;
  const u32 = wordsOf(rgba);
  let opaque = true;
  let grey = true;
  const counts = new Map();
  let many = false;
  for (let i = 0, d = 0; i < n; i++, d += 4) {
    if (rgba[d + 3] !== 255) opaque = false;
    if (rgba[d] !== rgba[d + 1] || rgba[d] !== rgba[d + 2]) grey = false;
    if (!many) {
      const c = u32[i];
      const k = counts.get(c);
      if (k === undefined) {
        if (counts.size === 256) many = true;
        else counts.set(c, 1);
      } else counts.set(c, k + 1);
    }
  }
  const colours = many
    ? null
    : [...counts.keys()].map((word) => {
        const b = new Uint8Array(Uint32Array.of(word).buffer);
        return { rgba: [b[0], b[1], b[2], b[3]], word, count: counts.get(word) };
      });
  return { opaque, grey, colours };
}

/**
 * The one fully transparent value an image may key by tRNS instead of carrying an alpha channel: every
 * non-opaque pixel holds exactly it at alpha 0, and no opaque pixel holds it. Null when there is none.
 */
function transparentKey(rgba, grey) {
  let key = -1;
  for (let d = 0; d < rgba.length; d += 4) {
    const a = rgba[d + 3];
    if (a === 255) continue;
    if (a !== 0) return null;
    const v = grey ? rgba[d] : (rgba[d] << 16) | (rgba[d + 1] << 8) | rgba[d + 2];
    if (key === -1) key = v;
    else if (key !== v) return null;
  }
  if (key === -1) return null;
  for (let d = 0; d < rgba.length; d += 4) {
    if (rgba[d + 3] !== 255) continue;
    const v = grey ? rgba[d] : (rgba[d] << 16) | (rgba[d + 1] << 8) | rgba[d + 2];
    if (v === key) return null;
  }
  return key;
}

/** An image's samples in colour type `ct` (0, 2, 4 or 6), read off its RGBA. */
function samplesOf(rgba, ct) {
  const n = rgba.length >>> 2;
  if (ct === 6) return rgba;
  const ch = ct === 0 ? 1 : ct === 4 ? 2 : 3;
  const out = new Uint8Array(n * ch);
  for (let i = 0, d = 0, s = 0; i < n; i++, d += 4, s += ch) {
    if (ct === 0) out[s] = rgba[d];
    else if (ct === 4) {
      out[s] = rgba[d];
      out[s + 1] = rgba[d + 3];
    } else {
      out[s] = rgba[d];
      out[s + 1] = rgba[d + 1];
      out[s + 2] = rgba[d + 2];
    }
  }
  return out;
}

/**
 * A palette form of the image: {plte, trns, indices}. The entries with alpha under 255 come first, by alpha,
 * so tRNS stops right after them and names every one; the opaque entries follow in the order `order` asks
 * for: 'count' puts the most-used first, 'luminance' the darkest first.
 */
function paletteForm(rgba, colours, order) {
  const lum = (c) => 299 * c.rgba[0] + 587 * c.rgba[1] + 114 * c.rgba[2];
  const entries = [...colours].sort((x, y) => {
    const tx = x.rgba[3] === 255 ? 1 : 0;
    const ty = y.rgba[3] === 255 ? 1 : 0;
    if (tx !== ty) return tx - ty;
    if (tx === 0 && x.rgba[3] !== y.rgba[3]) return x.rgba[3] - y.rgba[3];
    if (order === 'luminance') return lum(x) - lum(y) || x.word - y.word;
    return y.count - x.count || x.word - y.word;
  });
  const index = new Map(entries.map((c, i) => [c.word, i]));
  const plte = new Uint8Array(entries.length * 3);
  let transparent = 0;
  entries.forEach((c, i) => {
    plte[i * 3] = c.rgba[0];
    plte[i * 3 + 1] = c.rgba[1];
    plte[i * 3 + 2] = c.rgba[2];
    if (c.rgba[3] !== 255) transparent = i + 1;
  });
  const trns = transparent === 0 ? null : Uint8Array.from(entries.slice(0, transparent), (c) => c.rgba[3]);
  const u32 = wordsOf(rgba);
  const indices = new Uint8Array(u32.length);
  for (let i = 0; i < u32.length; i++) indices[i] = index.get(u32[i]);
  return { plte, trns, indices };
}

/** The forms an image can be written in: each {colourType, bpp, samples, plte, trns, choices}. */
function formsOf(rgba) {
  const { opaque, grey, colours } = analyse(rgba);
  const forms = [];
  if (colours !== null) {
    for (const order of ['count', 'luminance']) {
      const p = paletteForm(rgba, colours, order);
      forms.push({ colourType: 3, bpp: 1, samples: p.indices, plte: p.plte, trns: p.trns, choices: [0, 'minsum', 'entropy'] });
    }
    if (!grey) return forms;
  }
  const key = opaque ? null : transparentKey(rgba, grey);
  let ct;
  let trns = null;
  if (grey) {
    ct = opaque || key !== null ? 0 : 4;
    if (key !== null) trns = Uint8Array.of(0, key);
  } else {
    ct = opaque || key !== null ? 2 : 6;
    if (key !== null) trns = Uint8Array.of(0, key >>> 16, 0, (key >>> 8) & 0xff, 0, key & 0xff);
  }
  const bpp = { 0: 1, 2: 3, 4: 2, 6: 4 }[ct];
  // The fixed filters stand as candidates in their own right, not only inside the heuristics: on a capture
  // of flat windows the unfiltered rows repeat so exactly that deflate's matcher beats every predictor,
  // and a heuristic that scores rows one at a time cannot see that.
  forms.push({ colourType: ct, bpp, samples: samplesOf(rgba, ct), plte: null, trns, choices: [0, 1, 2, 4, 'minsum', 'pairs', 'entropy'] });
  return forms;
}

/** The bytes a form's PLTE and tRNS chunks add to its file, framing included. */
const chunkBytes = (form) => (form.plte === null ? 0 : 12 + form.plte.length) + (form.trns === null ? 0 : 12 + form.trns.length);

/** The PNG of an image written in `form`, its IDAT holding the zlib stream `idat`. */
function pngOfForm(width, height, form, idat) {
  const chunks = [['IHDR', ihdrOf(width, height, form.colourType)]];
  if (form.plte !== null) chunks.push(['PLTE', form.plte]);
  if (form.trns !== null) chunks.push(['tRNS', form.trns]);
  chunks.push(['IDAT', idat]);
  chunks.push(['IEND', new Uint8Array(0)]);
  return pngOf(chunks);
}

/** The smallest PNG of the screenshot held in `bytes` that the search above finds. */
export function squeeze(bytes) {
  const { width, height, rgba } = decodePng(bytes);
  // Screen: every form under every one of its filter choices, weighed whole at level 6.
  const screened = [];
  for (const form of formsOf(rgba)) {
    const extra = chunkBytes(form);
    for (const choice of form.choices) {
      const data = filteredData(form.samples, width, height, form.bpp, choice);
      const bytesAtScreen = deflateSync(data, SCREEN).length + extra + FRAME;
      screened.push({ form, data, bytesAtScreen });
    }
  }
  screened.sort((a, b) => a.bytesAtScreen - b.bytesAtScreen);
  // Finals: the three lightest, re-deflated at level 9 under each window-memory setting.
  let best = null;
  const weigh = (form, data, stream) => {
    const total = stream.length + chunkBytes(form) + FRAME;
    if (best === null || total < best.total) best = { form, data, stream, total };
  };
  for (const cand of screened.slice(0, 3)) {
    for (const opts of FINALS) weigh(cand.form, cand.data, deflateSync(cand.data, opts));
  }
  // The winner's data once more under zlib's other strategies, at both memory settings; the form and the
  // data never change here, only the stream, so `best.data` is safe to keep reading while `best` improves.
  for (const memLevel of [8, 9]) {
    for (const strategy of [constants.Z_FILTERED, constants.Z_RLE]) {
      weigh(best.form, best.data, deflateSync(best.data, { level: 9, memLevel, strategy }));
    }
  }
  return pngOfForm(width, height, best.form, new Uint8Array(best.stream.buffer, best.stream.byteOffset, best.stream.length));
}
