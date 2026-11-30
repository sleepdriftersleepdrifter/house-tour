# Agent guide — house-tour

This repo is an offline archive of a Matterport tour of 8800 Blue Lick Rd. We are building a
walkable 3D version of it (desktop + mobile + installable) **entirely with coding agents**.
The plan, task cards and status board are in [`docs/3d-game/PLAN.md`](docs/3d-game/PLAN.md).

## Workflow — exactly one task per session
1. Get onto the integration branch you were told to use (normally `3d-game`):
   `git fetch origin && (git checkout -B 3d-game origin/3d-game || git checkout -B 3d-game origin/main)`.
   If the remote branch doesn't exist, it was auto-deleted after a merge into `main`; recreating it from
   `origin/main` is expected. Push with `git push -u origin 3d-game`. The status board on this branch is the source of truth.
2. Read **only** PLAN.md §1 (status board): `sed -n '/^## 1. Status board/,/^```mermaid/p' docs/3d-game/PLAN.md`.
   The next task is the first `todo` row whose **Depends on** tasks are all `done`. Skip *(optional)* rows.
   If nothing is eligible (everything is done or blocked), report that and stop.
3. Read only that task's card (`grep -n '^#### P2.4' docs/3d-game/PLAN.md`, then read from that line to
   the next `####`) plus the § sections the card cites. P5.1–P5.4 have no `####` card. Their card is
   their row in the Phase 5 table (`grep -n '^| P5.2' docs/3d-game/PLAN.md`). Don't read the whole plan.
4. Set the task to `in progress` and commit that on its own.
5. Do the **Steps**. Meet **every** item under **Done when**.
6. Iterate with `cd game && npm run check:quick -- <taskId>`. Before committing, run the full
   `npm run check` (and `cd tools && npm test` if you touched `tools/`). Everything must be green.
7. Open **1–2** screenshots the task produced (`game/test-results/<project>/`) and look at them.
8. Mark the task `done`. If you learned something that changes the plan (e.g. §9.2, a risk, a
   threshold you tightened), update the plan in the same commit.
9. Commit as `P<id>: <summary>`, push, and stop. Don't start a second task.

**Blocked?** Set the status to `blocked (<one line: what failed, the numbers, what you tried>)`, commit,
push, and stop. Don't loosen an acceptance check to get green. If the cause is an earlier task's
output, name that task in the reason.

## Hard rules
- **The archive is read-only:** `my.matterport.com/`, `cdn-1.matterport.com/`, `static.matterport.com/`,
  root `index.html`. Don't edit, move or copy their files. Reference them by relative URL (PLAN §5).
- Never push to `main`. Going live is a human merge.
- Convert Matterport Z-up → three.js Y-up **only** via `tools/lib/coords.mjs`. Runtime code never sees Z-up data.
- All tunables go in `game/src/config.js`. All test thresholds go in `game/test/thresholds.json`, and they may only be tightened.
- Pin exact dependency versions and commit the lockfiles. No frameworks (plain JS + three.js).
  `@playwright/test` stays at **1.63.0** to match the pre-installed Chromium; don't run `playwright install`.
  Launch with `--use-gl=angle --use-angle=swiftshader` and trace off.
- Generated files in `game/public/data/` and `game/public/icons/` are committed and must be reproducible:
  rerunning the tool gives byte-identical output.
- **Desktop and mobile are both first-class.** Input goes through `game/src/input/mixer.js`; the
  controller never reads DOM events directly. Anything touching input, HUD or layout must pass e2e on
  both the `desktop` and `mobile` Playwright projects. Keep the bottom-centre joystick area clear.
- Phones get the Low quality preset (≤ 75 MB of textures). Never make a 2k tile request on Low.
- The service worker is production-only and must never precache the panorama tiles. Cache them at
  runtime with an entry cap.

## Token economy (these files are huge; your context isn't)
- **Never** run `find`, `ls -R`, `tree` or a recursive glob over `cdn-1.matterport.com/`. It holds 21,841
  files. Use `tools/lib/paths.mjs`, or `ls` one specific folder piped through `head`.
- **Never** open `showcase.js` (4 MB) or `showcase_original.js` whole. Use `sed -n 'START,ENDp'` on the
  line ranges cited in PLAN §2, or `grep -n` for one identifier, with output cut by `cut -c1-300`.
- Don't print binary or large data files (`.dam`, `.bin`, `house.gltf`, the sweeps JSON). Inspect them
  with small `node -e` / `python3 -c` one-liners that print summaries.
- Don't read `play/`, `node_modules/` or lockfiles.
- Test output: use `--reporter=line` and `| tail -40`. On failure, rerun only the failing test.
- Screenshots: view at most 1–2 per iteration at 640×480 or smaller. Prefer the numeric metrics.
- Don't re-read files you just wrote. Don't paste large code into chat. Keep the final report to a few lines.

## Useful facts
- Sweeps: `my.matterport.com/api/v2/models/BGMifUnvLxQ/sweeps` (171, 163 aligned).
- Tile folder = `sweep_uuid` without dashes.
- Camera height ≈ 1.32 m above the floor. Floors at z ≈ 0 and z ≈ 2.92 (Matterport frame).
- Matterport's own DAM reader and projection shaders: `static.matterport.com/showcase/3.1.10.4-0-ga56ce8cdd/js/showcase.js`
  around lines 125946–126140 and 48270.
