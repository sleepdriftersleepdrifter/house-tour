# Agent guide — house-tour

This repo is an offline archive of a Matterport tour of 8800 Blue Lick Rd. We are building a
walkable 3D version of it **entirely with coding agents**. The plan, task list and status board are in
[`docs/3d-game/PLAN.md`](docs/3d-game/PLAN.md).

## Workflow (every session)
1. Read `docs/3d-game/PLAN.md` §1 (status board). Pick the **first `todo` task whose dependencies are `done`**.
2. Set it to `in progress` in the status board and commit that change on its own.
3. Do the task's **Steps**. Meet **every** item under **Done when**.
4. Run `cd game && npm run check` (and `cd tools && npm test` if you touched `tools/`). All green.
5. Open at least one screenshot the task produced (in `game/test-results/`) and look at it.
6. Mark the task `done` in the status board. If you learned something that changes the plan, update
   the plan in the same commit (e.g. §9.2, thresholds, risks).
7. Commit with message `P<id>: <summary>` and push.

If you are blocked, set the status to `blocked (<one-line reason + numbers>)`, commit, and stop. Don't
work around a failing acceptance check by loosening it.

## Hard rules
- **The archive is read-only:** `my.matterport.com/`, `cdn-1.matterport.com/`, `static.matterport.com/`,
  root `index.html`. Don't edit, move or copy their images. Reference them by relative URL.
  (Exception: P5.3 may add one link to the root `index.html`.)
- Convert Matterport Z-up → three.js Y-up **only in `tools/`**. Runtime code never sees Z-up data.
- All tunables go in `game/src/config.js`. All test thresholds go in `game/test/thresholds.json`, and they may only be tightened.
- Pin exact dependency versions. No frameworks (plain JS + three.js).
- Generated files in `game/public/data/` are committed and must be reproducible: rerunning the tool gives byte-identical output.
- **Desktop and mobile are both first-class.** Input goes through `game/src/input/mixer.js`; the
  controller never reads DOM events directly. Anything touching input, HUD or layout must pass e2e on
  both the `desktop` and `mobile` Playwright projects. Keep the bottom-centre joystick area clear.
- Phones get the Low quality preset (≤ 75 MB of textures). Never make a 2k tile request on Low.
- The service worker must never precache the panorama tiles. Cache them at runtime with an entry cap.
- Headless Chromium is pre-installed. Don't run `playwright install`. Launch with
  `--use-gl=angle --use-angle=swiftshader` and pass `--trace off`.

## Useful facts
- Sweeps: `my.matterport.com/api/v2/models/BGMifUnvLxQ/sweeps` (171, 163 aligned).
- Tile folder = `sweep_uuid` without dashes.
- Camera height ≈ 1.32 m above the floor. Floors at z ≈ 0 and z ≈ 2.92 (Matterport frame).
- Matterport's own DAM reader and projection shaders: `static.matterport.com/showcase/3.1.10.4-0-ga56ce8cdd/js/showcase.js`
  around lines 125946–126140 and 48270.
