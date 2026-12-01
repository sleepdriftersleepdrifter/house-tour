# Agent guide — house-tour

This repo is an offline archive of a Matterport tour of 8800 Blue Lick Rd. We are building a
walkable 3D version of it (desktop + mobile + installable) **entirely with coding agents**.
The plan, task cards and status board are in [`docs/3d-game/PLAN.md`](docs/3d-game/PLAN.md).

## Workflow: one task → one branch → one PR
Work on the branch your session was given (it starts from `main`). Never push to `main` directly.

1. **Open PRs first.** List open PRs into `main` (GitHub MCP `list_pull_requests`). If one from an earlier
   task is open with failing checks or conflicts, your job this session is to fix *that* PR: check out its
   branch, fix it, push, and stop. Don't start new work while a task PR is stuck.
2. Read **only** PLAN.md §1 (status board): `sed -n '/^## 1. Status board/,/^```mermaid/p' docs/3d-game/PLAN.md`.
   The next task is the first `todo` row whose **Depends on** tasks are all `done`, unless the human named a
   task. Skip *(optional)* rows. If nothing is eligible, report that and stop.
   **Model gate (do this before any other work on the task).** Look up the task's **Model** column
   (PLAN §0.2: **S** = `claude-sonnet-5-5` medium, **S+** = `claude-sonnet-5-5` high,
   **O** = `claude-opus-5-5` medium). Then call `get_session` (claude-code-remote MCP, no `session_id`) and
   compare `session_context.model` / `external_metadata.last_served_model` and `session_context.effort_level`
   to that tier. If either differs, **stop immediately**: make no edits, and tell the human which task, the
   required tier, and what the session is actually running. Never continue on a "close enough" model.
   A retry of a `blocked` task runs one tier up (S → S+ → O). If the human named the task, still use its
   Model column. Work that isn't a PLAN task (docs, CLAUDE.md, PR fixes) uses S.
3. Read only that task's card (`grep -n '^#### P2.4' docs/3d-game/PLAN.md`, then read from that line to
   the next `####`) plus the § sections the card cites. P5.1–P5.4 have no `####` card. Their card is
   their row in the Phase 5 table (`grep -n '^| P5.2' docs/3d-game/PLAN.md`). Don't read the whole plan.
4. Do the **Steps**. Meet **every** item under **Done when**.
5. Iterate with `cd game && npm run check:quick -- <taskId>`. Before pushing, run the full
   `npm run check` (and `cd tools && npm test` if you touched `tools/`). Everything must be green.
6. Open **1–2** screenshots the task produced (`game/test-results/<project>/`) and look at them.
7. In the same branch, set the task's status to `done`. If you learned something that changes the plan
   (e.g. §9.2, a risk, a threshold you tightened), update the plan too.
8. Commit as `P<id>: <summary>` and push. If `main` moved meanwhile, `git merge origin/main`, re-run the
   checks, and push again.
9. Open a PR to `main` titled `P<id>: <task name>`. The body has: what changed, the Done-when results
   (numbers), and the screenshots you looked at. Enable **auto-merge (squash)** on it. Then stop; don't
   start a second task. If enabling auto-merge fails, say so in your final message.

**Blocked?** Still open a PR: set the status to `blocked (<one line: what failed, the numbers, what you
tried>)` and include any useful partial work only if all checks still pass (otherwise just the status
change). Enable auto-merge and stop. Don't loosen an acceptance check to get green. If the cause is an
earlier task's output, name that task in the reason.

## Hard rules
- **The archive is read-only:** `my.matterport.com/`, `cdn-1.matterport.com/`, `static.matterport.com/`,
  root `index.html`. Don't edit, move or copy their files. Reference them by relative URL (PLAN §5).
- Never push to `main`; everything lands through a PR that passes the `ci` check.
- Don't edit `.github/workflows/ci.yml` to make a failing check pass. Fix the code.
- Convert Matterport Z-up → three.js Y-up **only** via `tools/lib/coords.mjs`. Runtime code never sees Z-up data.
- All tunables go in `game/src/config.js`. All test thresholds go in `game/test/thresholds.json`, and they may only be tightened.
- Pin exact dependency versions and commit the lockfiles. No frameworks (plain JS + three.js).
  `@playwright/test` stays at **1.63.0** to match the pre-installed Chromium; don't run `playwright install`
  in cloud sessions (the CI workflow is the one place that installs it).
  Launch with `--use-gl=angle --use-angle=swiftshader` and trace off.
- Generated files in `game/public/data/` and `game/public/icons/` are committed and must be reproducible:
  rerunning the tool gives byte-identical output.
- **Desktop and mobile are both first-class.** Input goes through `game/src/input/mixer.js`; the
  controller never reads DOM events directly. Anything touching input, HUD or layout must pass e2e on
  both the `desktop` and `mobile` Playwright projects. Keep the bottom-centre joystick area clear.
  The `mobile-landscape` project runs only layout-dependent tests: tag a test `@portrait` when screen orientation
  can't change its result (skipped on landscape), `@desktop` when the viewport doesn't matter at all (e.g. fixed-size
  render checks). Untagged and `@mobile` tests run on every project that matches. Tag a wall-clock latency test `@serial`: it runs
  only in the `desktop-serial` project, after all other projects, so nothing competes for the CPU while it times.
  (`check:quick` passes `--no-deps`, so it runs just the matching tests.)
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
