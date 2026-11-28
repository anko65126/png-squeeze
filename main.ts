// png-squeeze: squeeze each screenshot of a set into the smallest lossless PNG we can write.
//
// Every instance under the input directory holds one screenshot as a stored RGBA PNG; the answer for it is
// the same image again — every pixel's red, green, blue and alpha, a fully transparent pixel's colour too —
// in as few bytes as the search in lib/squeeze.ts can manage: colour-type reduction and palettes first,
// per-row filter heuristics next, and a two-stage zlib screen to pick the winner. Every choice is made on
// the image's own bytes, never on the clock, so two runs of this program write byte-identical answers.
//
// Local run on the kit's practice set:
//   mkdir -p out && MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { squeeze } from './lib/squeeze.ts';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const answer = squeeze(new Uint8Array(readFileSync(join(I, id, 'image.png'))));
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'image.png'), answer);
}
