# 8800 Blue Lick — Optimization Plan (Phase 6+)

> **Goal:** walking never gets you stuck, and the game feels smooth everywhere: 60 fps on a mid-range
> phone at Low, no hitches when you turn or walk into a new room, and a fast first frame.
>
> The build plan ([PLAN.md](PLAN.md)) is finished: M1–M3 have shipped. This plan follows on from it. Every task has
> a **Done when** check that a machine can verify, and starts from the numbers measured below.

---

## Contents

1. [Baseline (measured 2026-12-02)](#1-baseline-measured-2026-12-02)
2. [Why you get stuck](#2-why-you-get-stuck)
3. [Approach](#3-approach)
4. [Status board](#4-status-board)
5. [Tasks](#5-tasks)
6. [Decisions for the human](#6-decisions-for-the-human)
7. [Risks and fallbacks](#7-risks-and-fallbacks)

---

## 1. Baseline (measured 2026-12-02)

These were measured in node against `game/public/data/house.gltf` and `sweeps.json`, using the real `createBody` from
`game/src/player/collision.js` at 60 Hz. Task O1 turns these probes into committed scripts so the numbers can be rerun.

### Collision

| Metric | Value |
|--------|-------|
| Same-floor neighbour sweeps < 8 m apart, walked straight at the target (both directions) | **922 walks** |
| …blocked before arriving (2.5× the walk time + 1 s) | **202 (22 %)** |
| …of those, ending with the feet **> 10 cm above the floor they started on** (climbed onto scanned clutter or furniture, then wedged) | **115 (57 % of blocked)** |
| …fully trapped (can't move 0.5 m in **any** of 16 directions in 1 s) | **3** |
| …can move in only 1–3 of 16 directions | 4 |
| Sweep standing spots where the capsule already **overlaps the mesh** by 2–20 cm (places where the camera tripod physically stood) | **34 / 163** |
| Distinct stuck spots (blocked endpoints, clustered within 0.6 m) | 73. The worst ones are (5.33, 0.31, 3.44) ×12, (−0.09, 3.30, 3.42) ×9 and (−9.21, 1.21, 2.08) ×8 |
| `body.step` cost per 60 Hz frame (node, this container) | **0.20 ms avg, 12 ms worst** |

Mesh connectivity: one component of 115,171 triangles plus 27 small ones (274 triangles in total). **Floating debris
isn't the problem**: the trouble is clutter and noise that's attached to the floors and walls.

### Rendering and loading

| Metric | Value |
|--------|-------|
| Draw calls if everything is in view | **352**: 13 atlas materials × 3 m cells (`render/chunks.js`). The median chunk has 189 triangles, and **116 chunks have < 100 triangles** |
| Opaque draw order | three.js sorts by `material.id` **before** depth (`painterSortStable`). With 13 projection materials, the house is only drawn front to back *within* each atlas, so early-Z rejection mostly doesn't happen |
| Projection fragment cost | Up to 4 slots × (pano cube + depth cube) samples, `DoubleSide`, MSAA on, DPR up to 2 |
| Per-frame CPU | Sweep selector at 10 Hz: about 20 candidates × 1 BVH ray each. A new sweep renders a 6-face depth cube of the whole house in one frame |
| `house.bin` | **6.6 MB** raw: float32 positions, normals and UVs plus uint32 indices. Normals aren't used at runtime (`MeshBasicMaterial`, and the projection shader derives its normal from `dFdx`/`dFdy`) |
| Load order | `init()` awaits `initTiles()` (sweeps + calibration JSON) **before** it starts fetching the house. Chunking runs on the main thread at load |
| JS bundle | 716 KB (`assets/index-*.js`) |
| Perf tests | **None.** No test covers frame time, draw calls or load time |

---

## 2. Why you get stuck

1. **Collision uses the raw scan mesh.** Sofas, beds, piles of stuff, ragged door frames and floor bumps are all solid
   triangles to the capsule.
2. **Step-up is 0.3 m**, so the player can climb onto low furniture and clutter (57 % of blocked walks end above the
   floor). Up there, the 1.5 m capsule catches on shelves, walls and other junk.
3. **Push-out is per triangle and order-dependent** (`resolve()`: 5 sequential iterations). In concave corners formed
   by noisy geometry, the pushes fight each other and the capsule wedges or jitters.
4. **The scan intrudes into known free space**: 34 tripod spots overlap the mesh, and doorways narrowed by noise are
   tight for a 0.25 m radius.

Tweaking the capsule won't fix this, because the input geometry is the problem. The fix is a **separate,
cleaned collision model built offline**.

---

## 3. Approach

### 3.1 Walkmap: a cleaned 2.5D collision model (replaces the capsule-vs-mesh body)

A new tool, `tools/build-walkmap.mjs`, turns the mesh into a **layered height field**, like a small Recast
written by hand. We don't use the WASM library: the house is small, a hand-written version stays deterministic, and it
adds no dependency.

```mermaid
flowchart LR
  M[house.gltf + BVH] --> V[Sample on a 5 cm grid:<br/>down-rays → floor spans per layer<br/>body band → obstacle occupancy]
  S[sweeps.json:<br/>tripod spots + neighbour lines<br/>= known free space] --> C
  V --> C[Clean:<br/>drop clutter below the band, remove specks,<br/>carve tripod discs, keep doorways ≥ min width,<br/>tag stairs]
  C --> F[Flood fill from the sweeps<br/>→ reachable cells only]
  F --> D[Signed distance field<br/>per layer, smoothed]
  D --> O[game/public/data/walkmap.bin<br/>int16 heights + int16 SDF + flags]
```

- **Floor spans:** for each cell, every walkable surface (normal close to up), so the stairs and the upper floor can
  overlap the ground floor. A span belongs to a layer, and the stairs connect the layers.
- **Obstacles:** a cell is blocked if geometry fills the **body band**, from `walk.clearM` (above clutter) up to head
  height, beyond a coverage threshold. Small clutter below the band doesn't block. Nothing is ever climbable except
  spans tagged as stairs or real steps (Δh ≤ `walk.stepM` between neighbouring walkable cells).
- **Known free space:** a disc around every aligned tripod spot is forced free. Neighbour-sweep lines that already
  run through walkable cells are kept open at the player's width.
- **SDF:** per-layer distance to the nearest blocked or unwalkable cell, smoothed so the walls feel like rounded
  surfaces with no corners to wedge in.
- **Reproducible:** integer grid maths, fixed traversal order and integer outputs (heights in mm, SDF in mm), so a
  rerun gives byte-identical output (CLAUDE.md rule).

**Runtime walker** (`game/src/player/walker.js`): the player is a circle of radius `r` on the current layer.
- Move: sample the SDF bilinearly at the target. If it's less than `r`, push out along the SDF gradient, then slide
  (project the remaining motion onto the tangent). That takes 2 iterations and costs O(1). There are no triangle loops
  and nothing depends on order.
- Height: the feet follow the layer's height field, smoothed over the footprint, so stair noses feel like a ramp.
  Gravity applies only where the walkmap says there is a drop.
- Layer switch: in stair cells, take the layer whose height is closest to the feet.
- Unstuck guarantee: if the circle ever starts inside the SDF (teleport, respawn, settings change), it moves to
  the nearest free cell along the gradient. **There's no state in which no direction moves you.**
- The BVH stays, but only for rays (sweep line of sight, depth cubes). The capsule body is kept as a fallback
  behind `CONFIG.walk.engine = 'capsule' | 'walkmap'` until O5 deletes it.

### 3.2 Rendering

1. **One material, fewer and bigger draws.** Pack the 13 atlases into one texture *array* (a layer per atlas) with a
   per-vertex layer index. Then a single projection material and a single meshtex material draw every chunk, and
   chunks merge across atlases, giving about 40–60 draws instead of 352. With one `material.id`, three.js sorts the
   chunks front to back, so early-Z works.
2. **Depth pre-pass** for the projection mode: a depth-only pass first, then the projection shader with `depthFunc
   EQUAL`, so each pixel runs the expensive 4-slot shader once.
3. **Precomputed visibility (PVS)** from the walkmap: for each 1 m walk cell, which chunks can be seen, and which
   sweeps have a clear line of sight. Frustum ∩ PVS culling, and the selector gets its candidates with no runtime rays.
   This house is a maze, so culling should remove most of it.
4. **Frame pacing:** time-sliced depth cubes (one face per frame) and texture uploads within a per-frame budget, plus
   adaptive render scale (DPR steps by measured frame time) and per-preset MSAA/DPR caps.

### 3.3 Loading

- Pre-chunk offline. Quantize positions (int16 per chunk) and UVs (uint16), drop normals, use uint16 indices per
  chunk. Target: `house.bin` ≤ 2.5 MB raw.
- Fetch the house, sweeps and walkmap in parallel. Build the BVH in a worker (or ship it serialized if that measures
  smaller than rebuilding).

### 3.4 How we measure (CI is software GL)

Absolute fps from SwiftShader means nothing, so CI asserts **deterministic proxies**: draw calls, triangles
submitted, programs, shaded-fragment counts (an overdraw counting pass into a float target), bytes fetched before
`ready`, main-thread long tasks during a scripted walk, and collision metrics in node. Wall-clock numbers from software
GL are reported but never gated, except existing `@serial` latency tests. A real-GPU benchmark
(`npm run bench`, Chrome with hardware GL) is for humans and is optional.

---

## 4. Status board

Status: `todo` · `done` · `blocked (reason)`. **Next task** = the first `todo` row whose dependencies are `done`.
There are two independent tracks after O1: **collision (O2–O5)** and **rendering (O6–O9)**. They can run in parallel.

| ID | Task | Depends on | Status |
|----|------|------------|--------|
| O1 | Baseline: walk probe + render/load metrics as committed, rerunnable checks | — | done |
| O2 | Walkmap builder: layered height field + obstacles + flood fill (no cleanup yet) | O1 | done |
| O3 | Walkmap cleanup: clutter band, tripod carving, doorway width, stairs, SDF | O2 | done |
| O4 | Runtime walker on the walkmap (SDF slide, height follow, layers) behind `walk.engine` | O3 | done |
| O5 | Switch default to walkmap; respawn/spawn/fall guard on the walkmap; delete the capsule body | O4 | done |
| O6 | Single-material mesh: atlas texture array + offline pre-chunking + quantized `house.bin` | O1 | done |
| O7 | Depth pre-pass + overdraw metric | O6 | done |
| O8 | Precomputed visibility: chunk PVS + sweep candidates per walk cell | O3, O6 | done |
| O9 | Frame pacing: time-sliced depth cubes/uploads, adaptive render scale, per-preset DPR/MSAA | O7 | done |
| O10 | Load path: parallel fetches, BVH off the main thread, bundle trim | O6 | done |
| O11 | Rebuild the site, update PLAN/README facts, optional device check | O5, O8, O9, O10 | done |

```mermaid
flowchart LR
  O1[O1 Baseline] --> O2[O2 Walkmap builder]
  O2 --> O3[O3 Cleanup + SDF]
  O3 --> O4[O4 Walker]
  O4 --> O5[O5 Switch + delete capsule]
  O1 --> O6[O6 One material + quantize]
  O6 --> O7[O7 Depth pre-pass]
  O7 --> O9[O9 Frame pacing]
  O3 --> O8[O8 PVS]
  O6 --> O8
  O6 --> O10[O10 Load path]
  O5 --> O11[O11 Ship]
  O8 --> O11
  O9 --> O11
  O10 --> O11
  classDef col fill:#dff5e1,stroke:#2e7d32;
  classDef ren fill:#e3f0ff,stroke:#1565c0;
  class O2,O3,O4,O5 col;
  class O6,O7,O8,O9 ren;
```

---

## 5. Tasks

General rules for every task: tunables go in `game/src/config.js` (new `walk` and `perf` sections). New thresholds go
in `game/test/thresholds.json` under the task id (they may only be tightened). Generated files are byte-reproducible.
Anything touching input or layout passes e2e on `desktop` and `mobile`.

### O1 — Baseline as committed checks

**Steps**
1. `tools/probe-walk.mjs`: the 922-walk probe from §1 (straight walks between same-floor neighbours < 8 m), plus the
   trap test (at every blocked endpoint, 16 directions × 1 s), the "raised above floor" count, tripod-spot
   overlap and `step` timing. Writes `tools/out/walk-report.json` and prints a one-line summary. It takes the engine
   as an argument (`--engine capsule|walkmap`), so O4/O5 can reuse it.
2. A `random-trap` mode: 2,000 seeded random floor positions (a down-ray hit within 3 m of a random aligned sweep, same floor) × 16 pushes. Counts trapped
   states and states with the feet > 5 cm above the local floor.
3. `game/test/e2e/O1-perf.spec.js` (`@desktop`): at 3 fixed poses (sweep 0, an upstairs sweep, the stair landing)
   in `mode=projection`, records `renderer.info.render.calls`, `.triangles`, `info.programs.length` and texture
   count. Over a scripted 20 s walk it records PerformanceObserver long tasks (> 50 ms) and the bytes fetched before
   `ready` (Resource Timing). Writes `test-results/perf.json`.
4. Commit the baseline numbers in `thresholds.json` as `"O1": { … }` **report-only** values (later tasks tighten
   them into gates).

**Done when**
- Rerunning the probe gives the §1 numbers ± 1 (it's deterministic).
- `perf.json` is produced in CI and the draw-call baseline is ≈ 352 or less in view, recorded per pose.

**Result (2026-12-02).** `cd tools && node probe-walk.mjs [--engine capsule] [--mode walks|random-trap|all]` (about 1 min
for `walks`, 7 min for `all`) reads the shipped `game/public/data/sweeps.json`: 922 walks, 202 blocked, 114 raised, 3 trapped,
5 with 1–3 free directions, 74 stuck spots, 34/163 tripod overlaps, `step` 0.15 ms avg. Random trap (seed 1, 2,000
states): 73 trapped, 293 with feet > 5 cm above the local floor. These are in `thresholds.json` → `O1.probe`
(report-only). `perf.json` (desktop, software GL): draw calls 81 / 21 / 169 at sweeps 0 / 20 (upstairs) / 17 (stairs); 3
programs; 24.5 MB in 250 requests before `ready`; 121 long tasks over the 20 s walk (SwiftShader, informational).

### O2 — Walkmap builder (raw)

**Steps**
1. `tools/build-walkmap.mjs` → `game/public/data/walkmap.bin` + `walkmap.json` (header: origin, cell size, layer
   count, dimensions, byte offsets). Cell = `walk.cellM` (default 0.05 m).
2. Per cell: down-rays from above each floor (and from just under each walkable span) to collect walkable spans
   (normal·up ≥ cos `maxSlopeDeg`), assigned to layers by height. Body-band occupancy from horizontal and vertical
   sample rays or a BVH box test per cell column.
3. Flood fill from all aligned sweeps' floor positions across walkable, unblocked neighbours with |Δh| ≤ `walk.stepM`.
   Unreached cells are marked unwalkable.
4. A review image `tools/out/walkmap-L<k>.png` per layer (walkable / blocked / stairs / unreached, with the sweeps drawn
   on top). It's for humans and isn't committed.
5. Unit tests: reproducibility (two runs give an identical SHA-256), the header matches the data, and every aligned sweep's
   floor position lands on a walkable cell of the right layer.

**Done when**
- The output is byte-identical across runs. Build time < 60 s in node.
- ≥ 160 / 163 sweep floor positions are walkable before cleanup (the rest are listed in the PR).

### O3 — Walkmap cleanup + SDF

**Steps**
1. **Clutter band:** occupancy only counts geometry between `walk.clearM` (start: 0.35 m) and head height
   (`walk.headM`, 1.8 m). Sweep the value and report its effect on the probe.
2. **Specks:** blocked islands < `walk.minBlockCells` become free, and free holes < `walk.minHoleCells` become blocked.
3. **Tripod carving:** a disc of `walk.tripodFreeM` (0.35 m) around every aligned sweep is forced free on its
   layer.
4. **Doorways:** where two neighbour sweeps' straight line crosses only walkable cells in the raw map, a corridor of
   width 2·(r + 2 cm) along that line is kept free (this only removes noise that narrowed an opening that's really
   there).
5. **Stairs:** cells whose spans step by more than 5 cm in a consistent direction between two layers are tagged
   `STAIRS`. Only stairs (and real level changes ≤ `walk.stepM` = 0.2 m) are climbable.
6. **SDF:** per layer, two-pass exact Euclidean distance transform (integer, so it's deterministic). Light
   smoothing. Stored as int16 mm, clamped at 2 m.

**Done when**
- 163 / 163 sweep floor positions are walkable with SDF ≥ r + 5 cm.
- In the raw map, every pair of same-floor neighbours < 8 m apart that's connected is connected after cleanup
  (cleanup never closes a route).
- The wall check from P2.2(a) holds on the SDF: a known wall is still ≤ 0.3 m from a cell with SDF < r.
- Reproducible output and review PNGs, linked in the PR.

**Result (done):** walkmap format v2 adds an `sdf` int16 mm section per layer and the STAIRS / LEDGE / CARVED flags; a
staircase is on both layers (same span, same height), so a walker switches layer on STAIRS cells by `floorIndexAt(feet)`.
163/163 sweeps walkable with SDF ≥ r + 5 cm (min 312 mm, sweep 122's ~54° stair included). 437/437 raw-connected
same-floor neighbour pairs (< 8 m) stay connected; 363 are connected with SDF ≥ r all the way (raw map: 127). Wall stops on
the SDF: 0.28–0.29 m. Extra rules found along the way (in the tool header): mesh seams and pinholes are filled, sloped
non-stair surfaces rising > `stepM` are piles (not walkable unless a raw-connected neighbour pair needs one), and the 249
raw layer conflicts are resolved by tripod disc → STAIRS → lowest. Build ≈ 5 s.

### O4 — Runtime walker

**Steps**
1. `game/src/player/walker.js` with the same interface as `createBody` (`feet`, `vy`, `onGround`, `step`, `set`,
   `floorIndex`), so `controller.js` doesn't change apart from choosing the engine (`CONFIG.walk.engine`).
2. Movement: SDF push-out + tangent slide (≤ 2 iterations), stairs via the height field (smoothed over the
   footprint), gravity only over real drops, and layer switching on stairs. Feet below the height field snap up.
3. Load `walkmap.bin` in `main.js` in parallel with the house. The BVH is still built for rays.
4. Unit tests: the existing P2.2 suite (walls, idle drift, stairs 16→19) passes on the walker, and the probe runs with
   `--engine walkmap`.

**Done when** (all with `--engine walkmap`; metric changed by the human on 2026-12-02: straight lines conflict with solid
furniture (decision 1))
- Path walks (`probe-walk.mjs --mode paths`): for every same-floor neighbour pair < 8 m (922 directed walks), an A* path on
  the walker's grid (WALKABLE, SDF ≥ the walker's radius, 8-connected, |Δh| ≤ stepM, stair layer links), driven by the real
  walker at walkSpeed. **Walks with a map path that don't arrive = 0**. Pairs with no map path ≤ O3's count of pairs
  closed at radius r (74), each one listed in the walk report.
- **Raised = 0** in path walks, straight walks and random-trap. A step is raised if the feet end more than 0.10 m above
  the walkmap floor under the footprint on the body's layer.
- `random-trap` (starts on WALKABLE cells): 0 trapped.
- Straight-line walks and off-map teleports: reported, not gated.
- Stair path 16→19 passes the P2.2 thresholds. Wall stop distance stays within P2.2's 0.2–0.3 m.
- `step` ≤ **0.03 ms avg, ≤ 1 ms worst** (baseline 0.20 / 12).
- e2e P2.2/P2.3/P2.4 pass on `desktop` and `mobile` with `walk.engine = 'walkmap'`.

**Result (done):** `player/walker.js` + `player/walkmap.js`, `?walk=walkmap` (the default stays 'capsule' until O5).
- **Radius:** the circle is player.radius − `walk.sdfBiasM` (0.04 m). The SDF measures to the obstacle cell's edge: at the
  full radius walls stopped 0.28–0.30 m away; now they stop 0.24–0.26 m away, like the capsule.
- **Stairs:** on cells both layers share, the walker uses the larger of the two SDFs.
- **Teleports:** a teleport without room goes to the nearest cell of the sweep-connected free region and stands on its
  floor. Climbing costs 10× dropping.
- **Path walks:** 878 / 922 arrive, 0 fail. 44 walks (22 pairs) have no map path at r = 210 mm, all of them in O3's
  `closedAtRadius` list.
- **Raised:** 0 in path walks, straight walks and random-trap.
- **random-trap:** 2000 states, 0 trapped.
- **Straight walks (report):** capsule 195 / 922 blocked, walkmap 166. Every one of the 166 lines crosses furniture, a
  wall, a drop or a passage narrower than r.
- **Off-map teleports (report):** 639 / 2000 start off the walkable map. 0 end trapped, 2 end > 5 cm above the hit.
- **`step`:** 0.0004 ms avg; the capsule takes 0.17. It doesn't allocate (110 KB of heap over 1 M steps). 2–9 of the
  5 M timed steps exceed 1 ms, as many as the hypervisor steal ticks in the same run; the capsule has 1,115 of 424 k.
- **P2.2 on the walker:** walls stop 0.238–0.259 m away, stairs 16→19 take 2.1 s.
- **e2e:** P2.2/P2.3/P2.4 pass under both engines on desktop, mobile and mobile-landscape.
- **Walk report:** [`O4-walk-report.md`](O4-walk-report.md) lists the pairs without a map path and the straight-line walks.

### O5 — Switch over

**Steps**
1. Default `walk.engine = 'walkmap'`. Respawn, fall guard and spawn use the walkmap (nearest walkable cell, not the
   nearest sweep's floor).
2. Delete `createBody`'s capsule code and its tests, and replace them with walker tests. `buildCollisionGeometry` stays
   for the BVH.
3. Tighten the O1 report values into gates in `thresholds.json` (blocked rate, trapped, raised, step time).

**Done when**
- The full `npm run check` passes. The probe numbers in CI match O4's.
- There's no remaining import of the capsule body.

**Result (done):**
- `CONFIG.walk.engine = 'walkmap'`; `?walk=` and the capsule engine are gone (`createBody` deleted from `collision.js`, which keeps
  `buildCollisionGeometry`, `createBVH` and `floorIndexAt`; the probe has no `--engine` option). If `walkmap.json` fails to load the
  game warns and walks without collision.
- **Respawn / fall guard:** `controller.respawn()` calls the walker's `set()` at the current position: with no room there (wall,
  furniture) the walker's unstuck move takes the nearest walkable cell, below the floor the feet snap up. The nearest sweep isn't
  involved. The spawn at sweep 0 (and `teleportToSweep`) already went through `set()`.
- **Tests:** the capsule-only tests are deleted; P2.2 runs on the walker only, plus `set()` far below the floor and into a wall;
  `O5-respawn.test.js` covers the controller. The e2e specs P2.2/P2.3/P2.4 no longer loop over engines.
- **Gates** (`thresholds.json` `O5`, checked in `O4-walker.test.js` from the same probe run): path walks failed 0, raised 0
  (paths, straight, random-trap), trapped 0 (straight, random-trap, off-map), `step` average ≤ 0.03 ms. The worst-case step is
  reported, not gated: it is hypervisor noise (O4). Straight-line blocked counts stay report-only (furniture is solid).

### O6 — One material, offline chunks, smaller `house.bin`

**Steps**
1. The tools build the **atlas texture array** source list and **pre-chunk** the mesh (cells across all atlases,
   `render.chunkM` retuned, with a minimum triangle count per chunk by merging neighbours). Output a quantized
   `house.bin` with no normals: int16 positions per chunk (offset + scale), uint16 UVs, a uint8 atlas layer per vertex
   and uint16 indices per chunk.
2. The runtime assembles the 13 atlases into one `DataArrayTexture` (or `CompressedArrayTexture` later) per preset
   resolution. The meshtex material and the projection material each become **one** material, and the projection
   shader samples `meshMap` by layer.
3. Delete the runtime `chunkMesh` pass (the chunks arrive ready).
4. The glTF stays loadable by the existing tests, or the tests switch to a small `_house.js` reader for the new
   format, with P1.2's mesh sanity thresholds unchanged.

**Done when**
- Draw calls at the 3 O1 poses are **≤ 25 % of baseline**. `info.programs` doesn't grow.
- `house.bin` ≤ **2.5 MB** raw.
- P4.x pixel/SSIM tests pass unchanged (the image is the same).
- Reproducible output.

**Result (done):** the mesh is `data/house.json` + `data/house.bin` (format: `game/src/render/houseFormat.js`, built by
`tools/build-house.mjs`; `house.gltf` is gone). Node code reads it with `game/test/unit/_house.js` (`loadHouseGeometry()`
still returns merged world-space float32 positions + uint32 index). Draw calls 81 / 21 / 169 → 7 / 2 / 9, programs 3 → 3,
`house.bin` 6,599,316 → 2,363,252 bytes. Positions and UVs sit on the DAM's own grids, so the quantization is lossless.

### O7 — Depth pre-pass + overdraw metric

**Steps**
1. Debug-only overdraw counter: render with a shader that adds 1 per shaded fragment into a float target, then read it
   back to get the **shaded fragments / pixels** for the main pass. Deterministic in SwiftShader.
2. Projection mode: a depth-only pass over the same chunks (cheap shader), then the projection pass with `depthFunc:
   EqualDepth` and depth writes off. Toggle: `CONFIG.perf.depthPrepass` (on for all presets unless measured worse).

**Done when**
- The main-pass overdraw factor at the O1 poses is **≤ 1.05** (it's reported before and after).
- P4.x image tests pass unchanged (no z-fighting from `EQUAL`: both passes use the same vertex shader).

**Result (done):** `game/src/render/depthPrepass.js`, toggle `CONFIG.perf.depthPrepass` (on). `render()` draws the house
depth-only (a material over the meshtex shaders, so it shares that program: programs stay 3), then the projection pass
with `EqualDepth` and depth writes off. The projection material's depth state is switched only for that pass, so depth
cubes and calibration renders are untouched. Two traps: a `Color` background forces a clear (depth too) even with
`autoClear` off, so the main pass runs with the background suppressed; and `projection.vert.glsl` now declares
`invariant gl_Position` so different programs over it give bit-identical depths. Overdraw counter:
`__game.projection.overdraw({ prepass })` (debug only; shaded fragments / covered pixels, float target, blend ONE+ONE).
At the O1 poses, overdraw 1.867 / 1.000 / 2.711 → 1.0001 / 1.000 / 1.000; draw calls 7 / 2 / 9 → 14 / 4 / 18 (depth +
main pass); frames with and without the pre-pass are pixel-identical (`O7-prepass.spec.js`).

### O8 — Precomputed visibility

**Steps**
1. Offline, per 1 m walk cell (walkmap layers): which chunks are visible (rays from the eye height in the cell to
   chunk sample points, conservatively dilated by one cell) and which sweeps have line of sight. Output
   `game/public/data/pvs.bin` (bitsets, reproducible).
2. Runtime: the visible set = frustum ∩ PVS of the player's cell. The selector takes its candidates and LOS from the
   PVS (no `raycastFirst` per tick), with the existing score and hysteresis unchanged.
3. Depth cubes render only the PVS of the sweep's own cell.

**Done when**
- Draw calls and triangles at the O1 poses are reported, and the triangles submitted drop **≥ 50 %** vs O6.
- No popping: a scripted walk at 5 cm steps along the O1 path compares the image with and without PVS. Every frame
  must have SSIM ≥ 0.995 against frustum-only (the PVS is conservative).
- P4.2 selector tests pass, and the selector does 0 BVH rays per tick.
- *Human change (2026-12-03, option a):* the "0 BVH rays per tick" goal is dropped. The selector keeps exact BVH rays for
  line of sight only (one per candidate per tick, gated by `O8.selectorRaysPerTickMax`), because precomputed line of sight
  can't match P4.2's exact rays at doorway knife edges. P4.2 stays unchanged and passes. The PVS does everything else:
  triangle culling, depth cubes, and extra selector candidates.

**Result (done):** `tools/build-pvs.mjs` → `data/pvs.json` + `pvs.bin` (format: `game/src/render/pvsFormat.js`,
113 KB, ≈ 3 min on 4 workers). Rows are *walk cells*: the connected walkable parts of each 1 m square per layer (a wall
through a square splits it; the runtime recomputes the components from the walkmap, so no label map ships). Visibility is
per **1 m cluster of triangles inside each chunk** (845 clusters; the runtime recomputes them from house.bin's integer
grid): a cluster is visible if a ray from an eye point reaches one of its sample points, or a forward ray (2000
directions from every point of a 0.2 m grid of the cell) hits it first; then dilated by one cell along the walk graph.
Runtime (`render/pvs.js`): frustum ∩ PVS per cluster; each chunk draws from a dynamic index holding only its visible
clusters (rewritten only when that set changes), so draw calls never grow. Depth cubes cull to their sweep's cell (no
frustum). `?pvs=0` / `__game.pvs.setEnabled(false)` = frustum only. Frozen frames now load the walkmap too (the PVS needs it).
- **Triangles at the O1 poses** (both passes of the pre-pass), frustum only → frustum ∩ PVS: sweep0 118,596 → 55,766
  (0.470), upstairs 40,484 → 4,340 (0.107), stairs 157,726 → 32,776 (0.208). Draw calls 14 / 4 / 18 → 14 / 2 / 8.
- **Conservative:** from every sweep camera, 15 of 649,499 dense-ray hits land in a cluster outside the row (gate
  0.01 %). **No popping:** the 5 cm-step walk along the O1 path (671 frames, `@slow`, ≈ 10 min) against a `?pvs=0` page:
  worst SSIM 0.99888 (gate 0.995), 367 frames pixel-identical. Before the forward rays it was 0.974 (a doorway view).
- **Selector:** candidates = nearest, 2-ring, active, plus the cell's PVS candidates; line of sight = one exact BVH ray per
  candidate (human change above). Worst 52 rays per tick over a 1,620-tick sweep-to-sweep walk; P4.2 passes unchanged.
- **Why the 0-rays goal was dropped:** P4.2's "behind a wall" eyes sit 55 % between neighbouring sweeps, mostly *in
  doorways*, and the truth is an exact ray with a 5 cm margin. Per-cell line of sight can't match that (a 1 m cell sees a
  sweep from one side of a jamb and not the other), and per-sweep horizon tables (128–256 azimuths, 7–12 elevation bands,
  8/16-bit, minimum or centre ray, up to ≈ 1 MB) failed 1–10 of the 160 cases, never 0. Pruning rays to the cell's PVS
  candidates also broke exactness, so every candidate gets its ray.

### O9 — Frame pacing

**Steps**
1. Depth cubes: one face per frame (the slot fades in once all 6 are done). Tile/atlas uploads go through a per-frame
   byte budget (`perf.uploadBytesPerFrame`).
2. Adaptive render scale: an EMA of frame time. Step DPR down (to `perf.minScale`) when it's over budget for 1 s, and
   back up after 3 s under. It's bounded per preset (`perf.maxDpr`: Low 1.5, Medium 2, High 2). MSAA is off on Low,
   with no replacement (§6).
3. Still render-on-demand: an idle view renders nothing (the existing behaviour stays tested).
4. Hide shader-compile stalls (added 2026-12-02, moved from O10): use `KHR_parallel_shader_compile` where available and keep
   the start overlay / first frame until the programs are linked. Report the remaining program-link long tasks per §3.4.

**Done when**
- Scripted 20 s walk in `mode=projection` with new sweeps entering: **0 long tasks > 50 ms** after `ready` in the
  `desktop-serial` project (`@serial`), and no single frame's main-thread work > `perf.frameBudgetMs`.
- Idle for 5 s renders 0 frames.
- P4.5's 2k-latency threshold doesn't regress.

**Result (blocked, 2026-12-03):** everything below is in, and every Done-when item passes except that the walk's 0-long-task
gate holds only on a fast run of the software-GL machine.
- Why the long tasks are GPU time: headless SwiftShader composites in software, so every frame that draws the canvas reads
  it back (`Commit → GLES2::ReadPixels → WaitForCmd`) and the main thread waits for *all* GPU work queued in that frame.
- `render/pacer.js`: one per-frame scheduler. Texture uploads (tile cubes, atlas tiles) go through a queue of at most
  `perf.uploadBytesPerFrame` (4 MB; Low 2 MB) and `perf.uploadSliceMs` per frame, needed 1k first, 2k next, prefetch last;
  cancelled uploads cost nothing. It accounts every frame's main-thread work (game loop + pacer, by rAF timestamp).
- Depth cubes (`render/depthCubes.js`): `request()` renders at most one face per frame, and a face is split into slices of
  ≤ `perf.depthTrisPerFrame` (10k) triangles (software GL is vertex-bound, so fewer pixels don't help). The blend slot
  fades in once all six faces are done. Queued cubes the blender no longer wants are dropped.
- GPU storage is allocated before `ready`, not in play (a fresh 2k cube = a 45 ms GPU frame, its first upload clears it):
  spare tile cubes up to the budget (1 × 2k + 1k), depth targets up to their LRU budget, the detail atlas array; then
  recycled (an evicted / aborted cube's storage goes to the next cube of its size). The detail atlas uploads its own mip
  chain (tiles scaled down above 512 px, the 512 px atlas below) instead of `generateMipmap` (330 ms for 2k), and three's
  `generateMipmap` of the empty storage at init is off. Tile JPEGs are decoded one at a time in the worker (a burst took
  every core from the software rasterizer).
- `render/adaptiveScale.js`: frame-time EMA; levels lean (minScale without the O7 pre-pass, which doubles the vertex work)
  → minScale … 1; over `perf.frameBudgetMs` (20) for 1 s → step down, under for 3 s → step up, steps sized by the predicted
  frame time (∝ pixels); a level left over budget isn't re-entered for `scaleRetryMs`. Walking starts lean. Pixel ratio
  capped by `perf.maxDpr` (Low 1.5, Medium/High 2). MSAA off on Low (`perf.msaa`), no replacement (§6). `?adaptive=0` = fixed.
- Render-on-demand kept; renders from outside the loop (teleport, resize, settings) are coalesced into the loop's frame.
- Shader stalls: three uses `KHR_parallel_shader_compile` where it exists (compileAsync, frames held meanwhile). SwiftShader
  lacks it: there a fence after the compile commands is polled until the GPU process caught up, then every program is used
  once before `ready` (a scissored pixel with a panorama and a depth cube in every slot: software GL also builds its
  sampling code per bound texture format on first use). Remaining link stalls before `ready`: 2–4 long tasks, the worst
  ~300–540 ms of native time (reported in `test-results/perf-pacing.json`, not gated). None after `ready`.
- Measured (`O9-pacing.spec.js`, desktop-serial, 320×180, High): long tasks > 50 ms after `ready` in the 20 s walk
  **140 → 0** on a fast run (p95 frame interval 33 ms); worst frame main-thread work **9.5–16 ms** (budget 20); idle 5 s =
  **0 frames**; depth cube = 6 faces in 46 frames, ≤ 1 per frame; P4.5 2k latency max **707 ms** (≤ 1500), Low 72/75 MB.
- **Blocked on:** when the VM runs 2–3× slower (seen in about half the runs here, p95 interval 50 ms), 6–13 long tasks of
  50–66 ms remain, all at the two spots of the walk where ~115k triangles are in view. There the lean main pass alone costs
  21–24 ms of GPU time on a fast run (timed with a 1-pixel readPixels sync at sweep 17, 160×90), so no pacing can keep that frame under 50 ms;
  cutting the triangles is O8 (PVS, ≥ 50 % fewer). Re-run the walk after O8 lands.
- **Re-measured after merging O8 (2026-12-03):** depth cubes now draw their own copy of the chunks (shared vertex buffers,
  own index buffers and PVS culler), so a cube sliced over frames doesn't re-cull the game frame's chunks. Main frames
  are much cheaper (5–9 draws), but the gate still fails: 9 walk runs gave 0, 1, 0, 1, 2, 2, 1, 1, 3 long tasks of 50–83 ms
  (p95 frame interval 33 ms, i.e. a fast run), and the worst frame's main-thread work reached 19.7 / 22.2 ms in two runs
  (budget 20). The long tasks are native GPU waits on frames with a depth slice and an upload or two, several of them at
  the walk's teleport moments, where O8's culler rewrites and re-uploads many chunk index buffers in one frame. A 2 MB
  upload budget (1–2 per run) and 5k-triangle depth slices (1–3 per run, worst frame work 23.2 ms) didn't help, so both
  stay at 4 MB / 10k (the values P4.5 was verified with: 2k max 707 ms). Gate not loosened; status stays blocked.
- **Culler fix (owner decision b, 2026-12-03):** `render/pvs.js` now sorts each chunk's triangles by cluster once at load,
  so a cell change copies whole runs of visible clusters (native copies) instead of testing every triangle; ?pvs=0 draws
  the same sorted order, so on/off still match. O8's gates pass with it (triangles 0.47 at sweep 0, walk SSIM worst
  0.99896, P4.2), and O7 / P4.1–P4.4 pass. Measured before the change, a cell change cost ≤ 2.6 ms of JS and ~0.5–3.5 ms
  of GPU per frame, so spreading rewrites over frames was not needed. It didn't fix the gate: 6 walk runs gave 2, 8, 3, 2,
  3, 2 long tasks of 50–98 ms (p95 frame interval 33 ms), and the worst frame's main-thread work was 14–24 ms (60 ms in
  one run). A CPU profile of the worst frames puts the main-thread time in tile uploads: `texSubImage2D` blocking 5–15 ms
  and `ImageBitmap.close` 2–3 ms (the GPU process is behind). The scripted walk teleports to a new sweep every second,
  so each second starts a new 2k upgrade (96 MB): ~2.7 GB of uploads in 20 s.
- **Delayed 2k upgrade (human-approved, owner decision option 1, 2026-12-03):** the streamer starts a 2k upgrade only
  after the #1 sweep has held `streaming.upgradeDwellMs` (raised 100 → 300 ms) *and* the camera hasn't moved for
  `streaming.stillMs` (150 ms); the speculative 1k prefetch waits for the same, and the pacer's background uploads
  (priority ≥ 2: the detail atlas, prefetches) run only while the player stands still. An upgrade in flight is still
  aborted when the #1 sweep changes. Walk uploads: 2.7 GB → ~0.76 GB. P4.5: 2k reached on 20/20 arrivals, max 853 ms,
  median 684 ms (≤ 1500). Walk gate, 6 runs: 0, 0, 2, 2, 1, 1 long tasks of 53–66 ms at no fixed moment; worst frame work
  11.8–19.3 ms, 32 ms in one run. Still not reliable on this VM, so the status stays blocked; the remaining per-second
  load is the walk's four new 1k cubes per teleport (~96 MB of uploads per second) plus depth-cube slices.
- **Human change (owner decision, 2026-12-03): the walk's long-task count and worst-frame main-thread time are
  report-only under SwiftShader / software GL**, like the other wall-clock numbers (§3.4). They are printed against their
  targets (`O9.longTasksAfterReadyMax` 0, `perf.frameBudgetMs` 20; thresholds unchanged, since they may only tighten) and
  kept here: 6 walk runs gave 0, 0, 2, 2, 1, 1 long tasks (53–66 ms) against a baseline of 140, and uploads fell from
  2.7 GB to 0.76 GB per walk. Still enforced: every frame's uploads ≤ the byte budget, P4.5, idle 0 frames, one depth face
  per frame, MSAA off on Low, the maxDpr caps. The delayed 2k upgrade and the cluster-sorted culler stay. **Status: done.**

### O10 — Load path

**Steps**
1. `init()` fetches sweeps, calibration, house and walkmap concurrently. Building the BVH moves to a worker (or the BVH
   is serialized offline if that measures smaller than rebuilding it).
2. Check the bundle: named three imports where tree-shaking helps, and lazy-load debug and calibration code (some
   already is).

**Done when**
- Bytes fetched before `ready` are **≤ 60 % of the O1 baseline**.
- Main-thread long tasks during load: none > 200 ms (reported for the rest).
- Bundle size is reported and doesn't grow.

*Changed by the human on 2026-12-02: shader-link stalls under SwiftShader are native GPU time, not gated per §3.4; moved to O9.
The gate is the JS self-time of each load long task (≤ `O10.loadLongTaskJsMsMax`, 200 ms); the full durations are reported.*

**Result (done):** `init()` requests sweeps, calibration, the house (json, bin), the walkmap (O4) and the spawns at once. The collision BVH is built in three-mesh-bvh's own bundled worker script
(`player/bvhAsync.js`; a serialized BVH would be 2.57 MB, 1.18 roots + 1.39 index, against a 74 ms rebuild in node, so
it loses). The 512 px whole atlases gate `ready`; the full-resolution tiles stream into a second array after it and replace
the first (`__game.detail`; frozen test frames wait for it, Low never starts it). The touch / joystick / gyro / start-overlay
code is a lazy chunk that desktop never loads.
- **Bytes before `ready`** (O1 method: dev server, desktop = 2k tiles): baseline 24.5 MB / 250 requests, 19.5 MB at the start of O10
  (after O6), now **11.8 MB / 59 requests = 48 %** of the baseline (gate: 60 %). 7.9 MB of that is the unminified dev
  JS (three.js 6 MB), the same in the baseline; the shipped site fetches about 3.7 MB (house 2.4 + atlases 0.65 + JS 0.63).
- **Main-thread long tasks before `ready`** (SwiftShader): was 9 including one of 5.5 s; now 5 to 6, 2 to 4 of them over 200 ms.
  A CPU profile shows these as native time: the two shader links (~540 and ~720 ms; `KHR_parallel_shader_compile` is missing, so
  three links synchronously) and the first software-GL draw. Those are not gated (moved to O9, see the card note). The gate is the
  **JS self-time inside each long task: worst 74 ms** (limit 200). The first-sweep tile upload was the one real JS cost
  (318 ms in one task); batches are now uploaded in `perf.uploadSliceMs` slices that yield in between.
  `test-results/perf-load.json` lists every load long task, its JS self-time and the phase marks (`o10:*`).
- **Bundle:** entry chunk 631,904 → 627,998 B (−3.9 KB); the BVH worker script is a separate 138,471 B classic script that only
  the worker loads, and the `touchSetup` chunk is 5,675 B. Named three imports gain nothing: the namespace is only used with
  static member access, and the bundle already has no geometry / animation classes.

### O11 — Ship

`cd game && npm run build`, commit the root build, and update PLAN.md §2 facts (mesh format, collision) and the
README. Optional: a 5-minute real-device check (walk the whole ground floor on a phone and note any spot where the
walk feels sticky). It doesn't block anything.

**Result (done):** root build regenerated from main with `npm run build` (new hashed entry chunks, `data/pvs.*` added). PLAN.md §2 has a
"what the game ships now" block and the README summarizes the architecture. The optional real-device check is left for the human.

---

## 6. Decisions (made by the human, 2026-12-02)

1. **Furniture blocks you.** Walls, banisters and anything that fills the body band (≥ `walk.clearM` = 0.35 m up to
   head height) are solid, so beds, sofas and tables block. **Nothing is climbable** except stairs and real steps, and
   floor clutter below 0.35 m is ignored.
2. **No antialiasing on Low** once MSAA is off (O9). Don't add FXAA unless the human asks for it.

---

## 7. Risks and fallbacks

| Risk | Fallback |
|------|----------|
| 5 cm grid misses thin railings, or lets the player squeeze through banister gaps | Rasterize the band occupancy with a dilation of one cell. Add hand-placed blockers in `tools/walkmap-overrides.json` (reviewed, reproducible) |
| Stair tagging is wrong on the scanned stairs | Seed stairs from sweeps 16–19 (the P2.2 stair path) and grow the region. Override file as above |
| Doorway carving opens a hole through a real wall | Carve only along neighbour lines whose raw-map cells are all walkable (the scan already shows a gap). Review PNGs in the PR |
| Texture arrays aren't available or are too big on some phones | Low keeps 512 px layers (13 × 1 MB, as today). WebGL2 is already required by the projection shader |
| Depth pre-pass costs more than it saves on tile-based mobile GPUs | Toggle per preset (`perf.depthPrepass`). The front-to-back sort from O6 already gives most of the early-Z win |
| PVS too coarse, so things pop at cell edges | Dilate visibility by one cell and sample more eye heights. The SSIM no-pop test in O8 catches it |
