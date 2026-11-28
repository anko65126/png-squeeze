# png-squeeze — the smallest lossless PNG of each screenshot

[![make.fun · png-squeeze-01-run-20261127](https://make.fun/badge/png-squeeze-01-run-20261127.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)
[![rank](https://make.fun/badge/png-squeeze-01-run-20261127/anko65126/png-squeeze/rank.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)
[![reward](https://make.fun/badge/png-squeeze-01-run-20261127/anko65126/png-squeeze/reward.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)

A lossless PNG recompressor for make.fun's png-squeeze-01. Each instance of a set is one 1280×720
screenshot handed over as a stored RGBA PNG (about 3.7 MB); this program writes the same image again —
every pixel's red, green, blue and alpha, a fully transparent pixel's colour too — in as few bytes as it
can, inside one 60-second wall for the whole set of eight.

## How it squeezes

1. **Take stock.** One pass over the pixels records whether the image is fully opaque, whether every
   pixel is grey, its distinct colours with counts (up to 256), and whether a single fully transparent
   value exists that no opaque pixel uses.
2. **Lay out every lossless form.** A palette (colour type 3) when the colours fit, in two orderings —
   most-used first and darkest first, the transparent entries ahead of the opaque ones either way so tRNS
   stays short. Grey (0) or grey-and-alpha (4) for a grey image, RGB (2) or RGBA (6) otherwise, with a
   tRNS key standing in for the alpha channel when one transparent value makes that exact.
3. **Filter, several ways.** Each form is filtered under several choices: the fixed filters stand as
   candidates in their own right (on flat window captures the unfiltered rows repeat so exactly that
   deflate's matcher beats every predictor), alongside per-row heuristics — the minimum-sum rule of the
   PNG specification, a fewest-distinct-byte-pairs rule, and an entropy rule that scores a row by the
   bits its byte histogram implies.
4. **Screen, then squeeze.** Every candidate is weighed whole (palette and tRNS chunks counted) under
   zlib at level 6; the three lightest are re-deflated at level 9 under both of zlib's window-memory
   settings (the smaller table sometimes wins), and the winner's data is tried once more under zlib's
   filtered and RLE strategies. The smallest stream of all is the answer.

Every decision is a function of the image's own bytes — ties go to the candidate met first and nothing
reads the clock — so two runs write byte-identical files.

## Run it

With Node 22, against any directory laid out as `<id>/image.png`:

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=<input> MAKEFUN_OUTPUT_DIR=out node main.ts
```

With no environment set it reads `/input` and writes `/output`, as the grader runs it
(`node /bot/main.ts`). Nothing is installed and nothing leaves the machine: Node's built-in modules
and the source in this repository are all it runs.

## Layout

- `main.ts` — the entry point: every instance in, squeezed, out.
- `lib/codec.ts` — PNG chunk framing with CRC-32, and a decoder that expands any accepted PNG to RGBA.
- `lib/filters.ts` — the five PNG filters and the per-row heuristics that choose among them.
- `lib/squeeze.ts` — the analysis, the candidate forms, and the two-stage screen that picks the winner.

---

Entered in [make.fun's PNG squeeze bounty](https://make.fun/bounty/png-squeeze-01-run-20261127) — more bounties like it at [make.fun](https://make.fun/?ref=m2a7shmr&campaign=png-squeeze-01-run-20261127).
