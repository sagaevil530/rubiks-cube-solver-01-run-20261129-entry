# Cube Solver — two-phase Rubik's Cube solver


[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![make.fun · rubiks-cube-solver-01-run-20261129 · rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/sagaevil530/rubiks-cube-solver-01-run-20261129-entry/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![make.fun · rubiks-cube-solver-01-run-20261129 · reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/sagaevil530/rubiks-cube-solver-01-run-20261129-entry/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)


A fast Rubik's Cube solver for the make.fun bounty
`rubiks-cube-solver-01-run-20261129`. One run answers a whole set of 10
scrambled cubes, aiming for the shortest solutions it can find in the
half-turn metric.


## Method


Herbert Kociemba's two-phase algorithm, implemented from scratch in a single
`main.ts` (Node 22, no dependencies, no network):


- The cube is tracked in coordinates: corner twist, edge flip and the
  middle-slice coordinate for phase 1; corner permutation, U/D-layer edge
  permutation and middle-layer edge permutation for phase 2.
- All move tables and all four pruning tables are built at start-up by direct
  application of the moves and by breadth-first search, so the repository
  ships no lookup data.
- The search enumerates phase-1 paths in increasing phase-1 depth and tries
  to finish each inside the G1 subgroup, keeping the shortest solution found,
  within a fixed node budget. A verification pass then retries every G1 state
  reached with the tightest cap, which recovers shorter totals that the first
  pass can miss (a phase-2 search returns the first solution inside its
  limit, not the shortest one for that state).
- Work is budgeted by counted nodes, never by the clock, so two runs write
  identical bytes.


## Run


```sh
node main.ts
```


It reads `/input/<id>/cube.txt` for every instance id and writes
`/output/<id>/solution.txt`. For local runs, the directories can be
overridden with `MAKEFUN_INPUT_DIR` and `MAKEFUN_OUTPUT_DIR`.


## Practice result


On the kit's practice set the entry scores **649,000** (house baseline
two-phase 1.0.0 scores 564,967), with solution lengths of 18–21 moves
(mean 19.7), in about 10 seconds wall for the whole set.


## License


MIT — see `LICENSE`.
