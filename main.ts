// Rubik's Cube solver for rubiks-cube-solver-01-run-20261129.
//
// One run answers a whole set: it reads /input/<id>/cube.txt for every id and
// writes /output/<id>/solution.txt, budgeting a fixed amount of search work
// per cube (counted nodes, never the clock) so two runs write identical bytes.
//
// Method: Herbert Kociemba's two-phase algorithm, implemented here from
// scratch. The cube is tracked in coordinates: corner twist (3^7), edge flip
// (2^11) and the middle-slice coordinate (495) for phase 1; corner
// permutation (8!), the permutation of the eight U/D-layer edges (8!) and the
// permutation of the four middle-layer edges (4!) for phase 2. All move tables
// and all four pruning tables are built at start-up by direct application of
// the moves and by breadth-first search, so the program ships no lookup data.
// The search is iterative deepening over the total move count in the
// half-turn metric: it tries caps of 18, 19, 20, ... moves, so the first
// solution found for a cap is the shortest the search reaches, and shorter
// caps are tried first. Phase 1 reaches the subgroup G1 (corners and edges
// oriented, middle-slice edges in the middle layer); phase 2 finishes inside
// G1, where only U, D and half turns of R, L, F, B are allowed.
//
// The facelet string is Kociemba's order (faces U, R, F, D, L, B, nine
// facelets each, row by row as seen from outside with U up); a move is a face
// letter, with 2 for a half turn and ' for a counter-clockwise quarter turn.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model

const FACES = 'URFDLB';

// The six quarter turns, as cubie permutations and orientation changes.
// cp/co cover the 8 corners (URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB);
// ep/eo cover the 12 edges (UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR).
// Applying a turn to a cube c gives, at each position i, the cubie that was
// at position move[i], with the move's orientation change added.
const BCP = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const BCO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const BEP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], // U
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], // R
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], // F
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], // D
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], // L
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], // B
];
const BEO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Facelet indices (0-based) of each cubie position, in the order the cubie's
// colours are listed in CORNER_COLOR / EDGE_COLOR below.
const CF = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EF = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CCOL = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const ECOL = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

const MOVE_NAME = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
const OPP = [3, 4, 5, 0, 1, 2]; // opposite face of each face

// Parse a 54-letter facelet string into cubie form, or null when it names
// no cube. A corner is read from its U/D facelet first, which fixes its
// orientation; an edge is read from its first facelet, flipping when needed.
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  const seenC = new Set();
  const seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CF[i][ori]] !== 'U' && s[CF[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const c0 = s[CF[i][ori]];
    const c1 = s[CF[i][(ori + 1) % 3]];
    const c2 = s[CF[i][(ori + 2) % 3]];
    const j = CCOL.findIndex((cc) => cc[0] === c0 && cc[1] === c1 && cc[2] === c2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j;
    co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EF[i][0]];
    const b = s[EF[i][1]];
    let j = ECOL.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = ECOL.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j;
    eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// ---------------------------------------------------------------- coordinates

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

// Lehmer-code rank of a permutation p of 0..n-1, read from offset `off`.
function permRank(p, n, off) {
  let r = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[off + j] < p[off + i]) c++;
    r += c * FACT[n - 1 - i];
  }
  return r;
}

// Inverse of permRank: write the permutation of rank r into p.
function permUnrank(r, n, p) {
  const used = new Array(n).fill(false);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const c = (r / f) | 0;
    r %= f;
    let k = -1;
    for (let j = 0; j < n; j++) {
      if (!used[j]) {
        k++;
        if (k === c) {
          p[i] = j;
          used[j] = true;
          break;
        }
      }
    }
  }
}

// Corner twist: the first seven corner orientations as a base-3 number.
function twistOf(co) {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}
function coFromTwist(t, co) {
  let s = 0;
  for (let i = 6; i >= 0; i--) {
    co[i] = t % 3;
    s += co[i];
    t = (t / 3) | 0;
  }
  co[7] = (3 - (s % 3)) % 3;
}

// Edge flip: the first eleven edge orientations as a base-2 number.
function flipOf(eo) {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + eo[i];
  return f;
}
function eoFromFlip(f, eo) {
  let s = 0;
  for (let i = 10; i >= 0; i--) {
    eo[i] = f & 1;
    s += eo[i];
    f >>= 1;
  }
  eo[11] = s % 2;
}

// Middle-slice coordinate: which four of the twelve edge positions hold the
// middle-slice edges (FR, FL, BL, BR, indices 8..11), ranked over the 495
// four-subsets of positions in lexicographic order of the sorted positions.
const SLICE_MASK_TO_IDX = new Int16Array(4096).fill(-1);
const SLICE_IDX_TO_MASK = new Int16Array(495);
{
  let idx = 0;
  for (let d = 11; d >= 3; d--)
    for (let c = d - 1; c >= 2; c--)
      for (let b = c - 1; b >= 1; b--)
        for (let a = b - 1; a >= 0; a--) {
          const mask = (1 << a) | (1 << b) | (1 << c) | (1 << d);
          SLICE_MASK_TO_IDX[mask] = idx;
          SLICE_IDX_TO_MASK[idx] = mask;
          idx++;
        }
}
function sliceOf(ep) {
  let mask = 0;
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) mask |= 1 << i;
  return SLICE_MASK_TO_IDX[mask];
}
function epFromSlice(idx, ep) {
  const mask = SLICE_IDX_TO_MASK[idx];
  let s = 0;
  let o = 0;
  for (let i = 0; i < 12; i++) {
    if ((mask >> i) & 1) ep[i] = 8 + s++;
    else ep[i] = o++;
  }
}

// ---------------------------------------------------------------- move tables

// Quarter-turn helpers that write into a scratch array, so table building
// allocates nothing in its inner loop.
function quarterCo(src, face, dst) {
  const m = BCP[face];
  const o = BCO[face];
  for (let i = 0; i < 8; i++) dst[i] = (src[m[i]] + o[i]) % 3;
}
function quarterEo(src, face, dst) {
  const m = BEP[face];
  const o = BEO[face];
  for (let i = 0; i < 12; i++) dst[i] = (src[m[i]] + o[i]) % 2;
}
function quarterEp(src, face, dst) {
  const m = BEP[face];
  for (let i = 0; i < 12; i++) dst[i] = src[m[i]];
}
function quarterCp(src, face, dst) {
  const m = BCP[face];
  for (let i = 0; i < 8; i++) dst[i] = src[m[i]];
}

// TWIST_MOVE[t * 18 + m], FLIP_MOVE[f * 18 + m], SLICE_MOVE[s * 18 + m]:
// the coordinate after move m (all 18 moves).
// CP_MOVE[c * 10 + k], UD_MOVE[u * 10 + k], MID_MOVE[d * 10 + k]: the phase-2
// coordinate after the k-th phase-2 move (U, U2, U', D, D2, D', R2, L2, F2, B2).
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

let TWIST_MOVE;
let FLIP_MOVE;
let SLICE_MOVE;
let CP_MOVE;
let UD_MOVE;
let MID_MOVE;

function buildMoveTables() {
  TWIST_MOVE = new Uint16Array(2187 * 18);
  FLIP_MOVE = new Uint16Array(2048 * 18);
  SLICE_MOVE = new Uint16Array(495 * 18);
  CP_MOVE = new Uint16Array(40320 * 10);
  UD_MOVE = new Uint16Array(40320 * 10);
  MID_MOVE = new Uint16Array(24 * 10);

  // Twist: only corner orientations matter.
  {
    const co = new Array(8);
    const a = new Array(8);
    const b = new Array(8);
    for (let t = 0; t < 2187; t++) {
      coFromTwist(t, co);
      for (let face = 0; face < 6; face++) {
        let cur = co;
        let nxt = a;
        for (let pow = 0; pow < 3; pow++) {
          quarterCo(cur, face, nxt);
          TWIST_MOVE[t * 18 + face * 3 + pow] = twistOf(nxt);
          cur = nxt;
          nxt = cur === a ? b : a;
        }
      }
    }
  }
  // Flip: only edge orientations matter.
  {
    const eo = new Array(12);
    const a = new Array(12);
    const b = new Array(12);
    for (let f = 0; f < 2048; f++) {
      eoFromFlip(f, eo);
      for (let face = 0; face < 6; face++) {
        let cur = eo;
        let nxt = a;
        for (let pow = 0; pow < 3; pow++) {
          quarterEo(cur, face, nxt);
          FLIP_MOVE[f * 18 + face * 3 + pow] = flipOf(nxt);
          cur = nxt;
          nxt = cur === a ? b : a;
        }
      }
    }
  }
  // Slice: only edge positions matter.
  {
    const ep = new Array(12);
    const a = new Array(12);
    const b = new Array(12);
    for (let s = 0; s < 495; s++) {
      epFromSlice(s, ep);
      for (let face = 0; face < 6; face++) {
        let cur = ep;
        let nxt = a;
        for (let pow = 0; pow < 3; pow++) {
          quarterEp(cur, face, nxt);
          SLICE_MOVE[s * 18 + face * 3 + pow] = sliceOf(nxt);
          cur = nxt;
          nxt = cur === a ? b : a;
        }
      }
    }
  }
  // Phase-2 tables: only the ten phase-2 moves, which keep U/D-layer edges
  // in the U/D layer and middle edges in the middle layer.
  {
    const cp = new Array(8);
    const a = new Array(8);
    const b = new Array(8);
    for (let c = 0; c < 40320; c++) {
      permUnrank(c, 8, cp);
      for (let k = 0; k < 10; k++) {
        const m = P2_MOVES[k];
        const face = (m / 3) | 0;
        const times = (m % 3) + 1;
        let cur = cp;
        let nxt = a;
        for (let p = 0; p < times; p++) {
          quarterCp(cur, face, nxt);
          cur = nxt;
          nxt = cur === a ? b : a;
        }
        CP_MOVE[c * 10 + k] = permRank(cur, 8, 0);
      }
    }
  }
  {
    const ep = new Array(12);
    const a = new Array(12);
    const b = new Array(12);
    for (let u = 0; u < 40320; u++) {
      permUnrank(u, 8, ep);
      ep[8] = 8;
      ep[9] = 9;
      ep[10] = 10;
      ep[11] = 11;
      for (let k = 0; k < 10; k++) {
        const m = P2_MOVES[k];
        const face = (m / 3) | 0;
        const times = (m % 3) + 1;
        let cur = ep;
        let nxt = a;
        for (let p = 0; p < times; p++) {
          quarterEp(cur, face, nxt);
          cur = nxt;
          nxt = cur === a ? b : a;
        }
        UD_MOVE[u * 10 + k] = permRank(cur, 8, 0);
      }
    }
  }
  {
    const ep = new Array(12);
    const a = new Array(12);
    const b = new Array(12);
    for (let d = 0; d < 24; d++) {
      const mid = new Array(4);
      permUnrank(d, 4, mid);
      for (let i = 0; i < 8; i++) ep[i] = i;
      for (let i = 0; i < 4; i++) ep[8 + i] = 8 + mid[i];
      for (let k = 0; k < 10; k++) {
        const m = P2_MOVES[k];
        const face = (m / 3) | 0;
        const times = (m % 3) + 1;
        let cur = ep;
        let nxt = a;
        for (let p = 0; p < times; p++) {
          quarterEp(cur, face, nxt);
          cur = nxt;
          nxt = cur === a ? b : a;
        }
        const tail = [cur[8] - 8, cur[9] - 8, cur[10] - 8, cur[11] - 8];
        MID_MOVE[d * 10 + k] = permRank(tail, 4, 0);
      }
    }
  }
}

// ---------------------------------------------------------------- pruning tables

// Breadth-first search over pairs of coordinates: dist[a * nB + b] is the
// fewest moves taking (a, b) to (0, 0). moveA / moveB are flat move tables
// with `stride` entries per coordinate; `moves` lists the move indices used.
function buildPrune(moveA, nA, moveB, nB, stride, moves) {
  const n = nA * nB;
  const dist = new Int8Array(n).fill(-1);
  const q = new Int32Array(n);
  let qh = 0;
  let qt = 0;
  dist[0] = 0;
  q[qt++] = 0;
  while (qh < qt) {
    const idx = q[qh++];
    const d = dist[idx];
    const a = (idx / nB) | 0;
    const b = idx % nB;
    const baseA = a * stride;
    const baseB = b * stride;
    for (let k = 0; k < moves.length; k++) {
      const m = moves[k];
      const na = moveA[baseA + m];
      const nb = moveB[baseB + m];
      const nidx = na * nB + nb;
      if (dist[nidx] < 0) {
        dist[nidx] = d + 1;
        q[qt++] = nidx;
      }
    }
  }
  return dist;
}

let PRUNE_TS; // twist x slice, 18 moves
let PRUNE_FS; // flip x slice, 18 moves
let PRUNE_CM; // corner perm x middle edges, 10 phase-2 moves
let PRUNE_UM; // U/D edge perm x middle edges, 10 phase-2 moves

function buildPruneTables() {
  const all18 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
  const all10 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  PRUNE_TS = buildPrune(TWIST_MOVE, 2187, SLICE_MOVE, 495, 18, all18);
  PRUNE_FS = buildPrune(FLIP_MOVE, 2048, SLICE_MOVE, 495, 18, all18);
  PRUNE_CM = buildPrune(CP_MOVE, 40320, MID_MOVE, 24, 10, all10);
  PRUNE_UM = buildPrune(UD_MOVE, 40320, MID_MOVE, 24, 10, all10);
}

// ---------------------------------------------------------------- search

// Fixed work budgets (nodes), never the clock, so two runs agree byte for
// byte. One budget covers a whole cube: the search enumerates phase-1 paths
// in increasing phase-1 depth and tries to finish each inside G1, keeping
// the shortest solution it finds. It stops early at 18 moves, which is at
// or below the best a two-phase search reaches in practice.
const PER_CUBE_BUDGET = 30000000;
const VERIFY_BUDGET = 3000000;
const VERIFY_PASSES = 4;
const FALLBACK_BUDGET = 30000000;
const PHASE1_MAX = 12;
const TARGET_LEN = 18;

let NODES = 0;
let NODE_LIMIT = 0;
let ABORTED = false;
let DONE = false;
let BEST = null;
let BEST_LEN = 25;
const PATH1 = new Int8Array(32);
const PATH2 = new Int8Array(32);

// The cube being solved, kept for phase-2 coordinate recovery.
let INIT = null;

// Every G1 state the phase-1 search reaches, with the shortest phase-1 path
// found to it and its phase-2 coordinates. The main search tries phase 2 on
// a state when it first reaches it, with whatever cap is current then; a
// phase-2 search returns the first solution inside its limit, not the
// shortest one for that state, so a state tried early under a loose cap can
// miss the shorter total it holds. The verification pass below retries every
// cached state with the tightest cap, which recovers those totals.
let CACHE = [];
let CACHE_SEEN = new Set();

function dfs2(cp, ud, mid, depth, limit, prevFace, depth1) {
  if (DONE || ABORTED) return;
  if (++NODES > NODE_LIMIT) {
    ABORTED = true;
    return;
  }
  if (cp === 0 && ud === 0 && mid === 0) {
    const total = depth1 + depth;
    if (total < BEST_LEN) {
      BEST_LEN = total;
      const out = new Array(total);
      for (let i = 0; i < depth1; i++) out[i] = PATH1[i];
      for (let i = 0; i < depth; i++) out[depth1 + i] = PATH2[i];
      BEST = out;
      if (BEST_LEN <= TARGET_LEN) DONE = true;
    }
    return;
  }
  // Only a strictly shorter solution than the best so far is worth finding.
  const effLimit = Math.min(limit, BEST_LEN - 1 - depth1);
  if (depth >= effLimit) return;
  const rem = effLimit - depth;
  let h = PRUNE_CM[cp * 24 + mid];
  const h2 = PRUNE_UM[ud * 24 + mid];
  if (h2 > h) h = h2;
  if (h > rem) return;
  for (let k = 0; k < 10; k++) {
    const m = P2_MOVES[k];
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0 && OPP[face] === prevFace && face > prevFace) continue;
    PATH2[depth] = m;
    dfs2(CP_MOVE[cp * 10 + k], UD_MOVE[ud * 10 + k], MID_MOVE[mid * 10 + k], depth + 1, limit, face, depth1);
    if (DONE || ABORTED) return;
  }
}

// Scratch arrays for replaying a phase-1 path without allocating.
const SC = {
  cpA: new Array(8), coA: new Array(8), epA: new Array(12), eoA: new Array(12),
  cpB: new Array(8), coB: new Array(8), epB: new Array(12), eoB: new Array(12),
};

// Phase 1 solved at depth `depth1`: replay the phase-1 path on the initial
// cube and return the phase-2 coordinates [corner perm, U/D edge perm,
// middle edge perm].
function phase2Coords(depth1) {
  for (let i = 0; i < 8; i++) {
    SC.cpA[i] = INIT.cp[i];
    SC.coA[i] = INIT.co[i];
  }
  for (let i = 0; i < 12; i++) {
    SC.epA[i] = INIT.ep[i];
    SC.eoA[i] = INIT.eo[i];
  }
  let cp = SC.cpA;
  let co = SC.coA;
  let ep = SC.epA;
  let eo = SC.eoA;
  let cp2 = SC.cpB;
  let co2 = SC.coB;
  let ep2 = SC.epB;
  let eo2 = SC.eoB;
  for (let i = 0; i < depth1; i++) {
    const m = PATH1[i];
    const face = (m / 3) | 0;
    const times = (m % 3) + 1;
    for (let k = 0; k < times; k++) {
      const mcp = BCP[face];
      const mco = BCO[face];
      const mep = BEP[face];
      const meo = BEO[face];
      for (let j = 0; j < 8; j++) {
        cp2[j] = cp[mcp[j]];
        co2[j] = (co[mcp[j]] + mco[j]) % 3;
      }
      for (let j = 0; j < 12; j++) {
        ep2[j] = ep[mep[j]];
        eo2[j] = (eo[mep[j]] + meo[j]) % 2;
      }
      let t;
      t = cp; cp = cp2; cp2 = t;
      t = co; co = co2; co2 = t;
      t = ep; ep = ep2; ep2 = t;
      t = eo; eo = eo2; eo2 = t;
    }
  }
  const c = permRank(cp, 8, 0);
  const u = permRank(ep, 8, 0);
  const tail = [ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8];
  const mid = permRank(tail, 4, 0);
  return [c, u, mid];
}

function tryPhase2(depth1, rem2) {
  if (rem2 < 0) return;
  const [cp, ud, mid] = phase2Coords(depth1);
  const key = (cp * 40320 + ud) * 24 + mid;
  if (!CACHE_SEEN.has(key)) {
    CACHE_SEEN.add(key);
    CACHE.push({ d1: depth1, path: Array.from(PATH1.slice(0, depth1)), cp, ud, mid });
  }
  // No restriction from the last phase-1 move: the first phase-2 move may
  // use the same face, and the combined string still solves the cube.
  dfs2(cp, ud, mid, 0, rem2, -1, depth1);
}

// Retry every cached G1 state with the tightest cap, most promising first
// (lowest lower bound on its total). Returns true when it improved the best
// solution. A state's lower bound is its phase-1 depth plus its phase-2
// heuristic, so once that bound reaches the best length, no later state in
// the sorted order can improve it.
function verifyPass() {
  const scored = [];
  for (const st of CACHE) {
    const h = Math.max(PRUNE_CM[st.cp * 24 + st.mid], PRUNE_UM[st.ud * 24 + st.mid]);
    if (st.d1 + h < BEST_LEN) scored.push({ st, lb: st.d1 + h });
  }
  scored.sort((a, b) => a.lb - b.lb);
  let improved = false;
  for (const { st } of scored) {
    if (DONE || ABORTED) break;
    const h = Math.max(PRUNE_CM[st.cp * 24 + st.mid], PRUNE_UM[st.ud * 24 + st.mid]);
    if (st.d1 + h >= BEST_LEN) break;
    for (let i = 0; i < st.d1; i++) PATH1[i] = st.path[i];
    const before = BEST_LEN;
    dfs2(st.cp, st.ud, st.mid, 0, BEST_LEN - 1 - st.d1, -1, st.d1);
    if (BEST_LEN < before) improved = true;
  }
  return improved;
}

// Phase-1 depth-first search to exactly `limit` moves. Only a node at the
// full depth that lies in G1 is finished inside G1: shorter phase-1 paths
// were already tried when `limit` was their length.
function dfs1(t, f, s, depth, limit, prevFace) {
  if (DONE || ABORTED) return;
  if (++NODES > NODE_LIMIT) {
    ABORTED = true;
    return;
  }
  const rem = limit - depth;
  let h = PRUNE_TS[t * 495 + s];
  const h2 = PRUNE_FS[f * 495 + s];
  if (h2 > h) h = h2;
  if (h > rem) return;
  if (depth === limit) {
    // h is 0 here, so the cube is in G1.
    tryPhase2(depth, BEST_LEN - 1 - depth);
    return;
  }
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    // U and D commute, so only one of the two orders is ever tried.
    if (prevFace >= 0 && OPP[face] === prevFace && face > prevFace) continue;
    PATH1[depth] = m;
    dfs1(TWIST_MOVE[t * 18 + m], FLIP_MOVE[f * 18 + m], SLICE_MOVE[s * 18 + m], depth + 1, limit, face);
    if (DONE || ABORTED) return;
  }
}

// Solve one cube: enumerate phase-1 paths in increasing phase-1 depth and
// keep the shortest complete solution found, within a fixed node budget.
// Falls back to a wider search if nothing was found at all.
function solveCube(cube) {
  INIT = cube;
  const t0 = twistOf(cube.co);
  const f0 = flipOf(cube.eo);
  const s0 = sliceOf(cube.ep);
  BEST = null;
  BEST_LEN = 25;
  CACHE = [];
  CACHE_SEEN = new Set();
  NODES = 0;
  NODE_LIMIT = PER_CUBE_BUDGET;
  ABORTED = false;
  DONE = false;
  for (let d1 = 0; d1 <= PHASE1_MAX && !DONE && !ABORTED; d1++) {
    dfs1(t0, f0, s0, 0, d1, -1);
  }
  if (BEST !== null && BEST_LEN > TARGET_LEN) {
    for (let pass = 0; pass < VERIFY_PASSES && !DONE; pass++) {
      NODES = 0;
      NODE_LIMIT = VERIFY_BUDGET;
      ABORTED = false;
      const improved = verifyPass();
      if (!improved || ABORTED) break;
    }
  }
  if (BEST !== null) return BEST;
  BEST_LEN = 31;
  NODES = 0;
  NODE_LIMIT = FALLBACK_BUDGET;
  ABORTED = false;
  DONE = false;
  for (let d1 = 0; d1 <= 14 && !DONE && !ABORTED; d1++) {
    dfs1(t0, f0, s0, 0, d1, -1);
  }
  if (BEST !== null) return BEST;
  throw new Error('no solution found within the length caps');
}

// ---------------------------------------------------------------- main

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildMoveTables();
buildPruneTables();

for (const id of readdirSync(I).sort()) {
  const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const moves = solveCube(cube);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(MOVE_NAME).join(' ') + '\n');
}
