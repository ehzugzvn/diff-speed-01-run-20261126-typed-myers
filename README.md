# Typed-array Myers — diff two texts faster

[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/ehzugzvn/diff-speed-01-run-20261126-typed-myers/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/ehzugzvn/diff-speed-01-run-20261126-typed-myers/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

An entry for [diff-speed-01-run-20261126 on make.fun](https://make.fun/bounty/diff-speed-01-run-20261126): a dependency-free ES module (`solve.js`) that returns makefun-diff 1.0.0's exact patch JSON string for two texts, driven by `main.ts` (Node 22).

## How it works

- Lines are split after every `\n` only (`\r` stays part of its line; a last line without `\n` is a line too), then interned to integer ids with one shared `Map`, so every snake compare is an int compare.
- The common prefix is kept, then the common suffix of what is left.
- Between them, Myers's greedy search runs from the first lines: furthest-x per diagonal, deletion preferred over insertion on ties, never past either end, no edge-diagonal pruning, snakes followed as far as they go; the first path to both ends wins.
- The V-array is one flat `Int32Array` holding the full history (row `d` starts at `d*d`, diagonal `k` at offset `k+d`); backtracking is a plain walk over stored V, so no object is allocated per search step.
- The patch is built with array push + join, exactly per the spec: header `makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I`, hunks `@ os ol ns nl`, deletions before insertions in each change run, ≤3 kept lines before/after, runs ≤6 kept lines apart share a hunk, a no-newline line written with one plus a `%` line, identical texts the header alone.

## Verification

- Practice set 4/4 byte-identical to the kit's expected answers, and 24/24 fresh cases generated from other seeds byte-identical to the baseline vendor `diffPatch`.
- Local timing (same machine, median of 7 runs per practice case, null control netted out): ~135 ms/case vs ~332 ms/case for the baseline — about 2.5× faster.
