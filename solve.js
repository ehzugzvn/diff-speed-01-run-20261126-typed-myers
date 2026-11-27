// diff-speed-01 V1 "Typed-array Myers": a dependency-free reimplementation of
// makefun-diff 1.0.0's patch, byte-identical by construction.
//
// The spec (kit baseline vendor/makefun-diff/index.js header): lines are cut after
// every "\n" only ("\r" stays part of its line; a last line without "\n" is a line
// too); the longest common prefix is kept, then the longest common suffix of what
// is left; between them Myers's greedy search runs from the first lines, furthest-x
// per diagonal, DELETION preferred over insertion on ties, never past either end,
// no edge-diagonal pruning, snakes followed as far as they go, first path to both
// ends wins; the patch header is "makefun-diff/1 old=N new=M hunks=H deleted=D
// inserted=I", hunks "@ os ol ns nl", deletions before insertions in each change
// run, <=3 kept lines before/after, runs <=6 kept lines apart share a hunk, a
// no-newline line is written with one plus a "%" line, identical texts are the
// header alone.
//
// Speed shape: lines are interned to integer ids (one Map, one pass per text),
// so every snake compare is an int compare; the V-array is one flat Int32Array
// holding the FULL history (row d starts at d*d, diagonal k at offset k+d),
// so backtracking is a plain walk over stored V and no object is allocated per
// search step; the patch is built with array push + join.

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** The ids of a text's lines, from one shared Map so equal lines share an id. */
function internLines(lines, map) {
  const ids = new Int32Array(lines.length);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let id = map.get(line);
    if (id === undefined) {
      id = map.size;
      map.set(line, id);
    }
    ids[i] = id;
  }
  return ids;
}

/**
 * The edit runs of the middle slices A[a0..a1) into B[b0..b1): [{kind, count}],
 * by the header's rule. Prefix/suffix trimming is done by the caller.
 */
function editRuns(A, B, a0, a1, b0, b1) {
  const n = a1 - a0;
  const m = b1 - b0;
  if (n === 0 && m === 0) return [];
  // V-history in counts: V[d][k] is the old lines consumed after the snake;
  // -1 means the diagonal is unreachable (a real count is never below 0).
  // Row d starts at V[d*d], diagonal k at offset k+d.
  let cap = 6144;
  let V = new Int32Array((cap + 1) * (cap + 1));
  const grow = (d) => {
    while (cap < d) cap = (cap * 3) >> 1;
    const next = new Int32Array((cap + 1) * (cap + 1));
    next.set(V.subarray(0, d * d));
    V = next;
  };

  // d = 0: the snake from (0, 0) on diagonal 0.
  let px = 0;
  let py = 0;
  while (px < n && py < m && A[a0 + px] === B[b0 + py]) {
    px++;
    py++;
  }
  V[0] = px;
  let D = 0;
  let kFinal = 0;
  if (!(px >= n && py >= m)) {
    outer: for (let d = 1; ; d++) {
      if (d > cap) grow(d);
      const rowBase = d * d + d; // V[rowBase + k] is V[d][k]
      // V[prevBase + k] is V[d-1][k+1], V[prevBase + k - 2] is V[d-1][k-1].
      const prevBase = (d - 1) * (d - 1) + d;
      // k = -d: only the insertion from diagonal -d+1 can reach it.
      let carried = V[prevBase - d];
      if (carried >= 0 && carried + d <= m) {
        let qx = carried;
        let qy = qx + d;
        while (qx < n && qy < m && A[a0 + qx] === B[b0 + qy]) {
          qx++;
          qy++;
        }
        V[rowBase - d] = qx;
        if (qx >= n && qy >= m) {
          D = d;
          kFinal = -d;
          break outer;
        }
      } else V[rowBase - d] = -1;
      // Interior diagonals: both neighbours exist, and the insertion source
      // of this k is the deletion source of k+2, so it is carried, not re-read.
      for (let k = -d + 2; k <= d - 2; k += 2) {
        const xDel = carried;
        const xIns = V[prevBase + k];
        carried = xIns;
        const canDel = xDel >= 0 && xDel < n;
        const canIns = xIns >= 0 && xIns - k <= m;
        if (!canDel && !canIns) {
          V[rowBase + k] = -1;
          continue;
        }
        // Further into the old text wins; the deletion wins a tie. In counts
        // the deletion's furthest point is xDel, the insertion's xIns - 1
        // (the insertion consumes no old line); a deletion consumes one more
        // old line, an insertion none, before the snake.
        const byDel = canDel ? xDel : -2;
        const byIns = canIns ? xIns - 1 : -2;
        let qx;
        if (byDel >= byIns) qx = xDel + 1;
        else qx = xIns;
        let qy = qx - k;
        while (qx < n && qy < m && A[a0 + qx] === B[b0 + qy]) {
          qx++;
          qy++;
        }
        V[rowBase + k] = qx;
        if (qx >= n && qy >= m) {
          D = d;
          kFinal = k;
          break outer;
        }
      }
      // k = d: only the deletion from diagonal d-1 can reach it.
      if (carried >= 0 && carried < n) {
        let qx = carried + 1;
        let qy = qx - d;
        while (qx < n && qy < m && A[a0 + qx] === B[b0 + qy]) {
          qx++;
          qy++;
        }
        V[rowBase + d] = qx;
        if (qx >= n && qy >= m) {
          D = d;
          kFinal = d;
          break outer;
        }
      } else V[rowBase + d] = -1;
    }
  }

  // Backtrack the stored V, from (D, kFinal) to (0, 0). At step d the edit is
  // the one the forward rule would pick from the (d-1) row, and the keeps are
  // the snake from that edit's point to V[d][k] (all in counts consumed).
  const rev = [];
  let k = kFinal;
  let cx = V[D * D + kFinal + D];
  for (let d = D; d >= 1; d--) {
    const prevBase = (d - 1) * (d - 1) + d;
    const xDel = k - 1 >= -(d - 1) ? V[prevBase + k - 2] : -1;
    const xIns = k + 1 <= d - 1 ? V[prevBase + k] : -1;
    const canDel = xDel >= 0 && xDel < n;
    const canIns = xIns >= 0 && xIns - k <= m;
    const byDel = canDel ? xDel : -2;
    const byIns = canIns ? xIns - 1 : -2;
    let preCount;
    let prevK;
    let kind;
    if (byDel >= byIns) {
      preCount = xDel + 1;
      prevK = k - 1;
      kind = DELETE;
    } else {
      preCount = xIns;
      prevK = k + 1;
      kind = INSERT;
    }
    const snake = cx - preCount;
    if (snake > 0) rev.push([KEEP, snake]);
    rev.push([kind, 1]);
    cx = kind === DELETE ? xDel : xIns;
    k = prevK;
  }
  if (cx > 0) rev.push([KEEP, cx]);
  // Reverse and coalesce consecutive runs of one kind.
  const runs = [];
  for (let i = rev.length - 1; i >= 0; i--) {
    const [kind, count] = rev[i];
    const last = runs.length > 0 ? runs[runs.length - 1] : undefined;
    if (last !== undefined && last[0] === kind) last[1] += count;
    else runs.push([kind, count]);
  }
  return runs;
}

/** makefun-diff 1.0.0's patch of input.old into input.new. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  // Split once per text, then intern the lines with one shared Map: equal
  // lines share an id, so every snake compare is an int compare.
  const map = new Map();
  const oldLines = splitLines(input.old);
  const newLines = splitLines(input.new);
  const A = internLines(oldLines, map);
  const B = internLines(newLines, map);
  const n = A.length;
  const m = B.length;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && A[prefix] === B[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && A[n - 1 - suffix] === B[m - 1 - suffix]) suffix++;

  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  runs.push(...editRuns(A, B, prefix, n - suffix, prefix, m - suffix));
  if (suffix > 0) runs.push([KEEP, suffix]);

  // The change runs: each a stretch of deletions and insertions between two
  // kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const [kind, count] of runs) {
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let c = changes.length > 0 ? changes[changes.length - 1] : undefined;
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DELETE) {
      c.dels += count;
      o += count;
      deleted += count;
    } else {
      c.ins += count;
      p += count;
      inserted += count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks.length > 0 ? hunks[hunks.length - 1] : undefined;
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  // The patch lines, as the baseline's written(): op + line, and a line that
  // ends its file without a newline is written with one plus a "%" line.
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) pushLine(out, '=', oldLines[at]);
      for (let i = 0; i < c.dels; i++) pushLine(out, '-', oldLines[c.o + i]);
      for (let i = 0; i < c.ins; i++) pushLine(out, '+', newLines[c.p + i]);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) pushLine(out, '=', oldLines[at]);
  }
  return out.join('');
}

/** The text's lines as strings, each with its "\n" (the last one without, when the text does not end in one). */
function splitLines(text) {
  const lines = [];
  const n = text.length;
  let start = 0;
  while (start < n) {
    const nl = text.indexOf('\n', start);
    if (nl === -1) break;
    lines.push(text.slice(start, nl + 1));
    start = nl + 1;
  }
  if (start < n) lines.push(text.slice(start));
  return lines;
}

/** One patch line: op, the line itself, and "\n%\n" when the line had no newline. */
function pushLine(out, op, line) {
  out.push(op, line);
  if (!line.endsWith('\n')) out.push('\n%\n');
}
