# ARCHIVE of 8800 Blue Lick Rd.
[![ci](https://github.com/sleepdriftersleepdrifter/house-tour/actions/workflows/ci.yml/badge.svg)](https://github.com/sleepdriftersleepdrifter/house-tour/actions/workflows/ci.yml)

This was really, really shittily and quickly thrown together with bandaid fixes. <br>
No longer do you need flashpoint. <br>
This is a mostly fully functional version of the silly maze house famous for its bathtub for some reason.

## Desperately in need of someone who knows what they're doing lol

## Walkable 3D version
The GitHub Pages site opens straight into the 3D walkthrough. The original Matterport viewer has been removed
(it is still in the git history, up to commit `ea93f91b`). Old `/play/` links redirect to the site root.

We're turning this into a free-roam 3D walkthrough (WASD + mouse look) on the real scanned geometry, with the original panoramas projection-mapped onto the walls.
See the plan, diagrams and status board in **[docs/3d-game/PLAN.md](docs/3d-game/PLAN.md)**. The next phase (collision fixes and performance) is in **[docs/3d-game/OPTIMIZATION.md](docs/3d-game/OPTIMIZATION.md)**. Agents start with [CLAUDE.md](CLAUDE.md).

### How it works now
Quantized, pre-chunked mesh (`house.bin`, one texture array) with a precomputed visibility set (PVS) per walk cell. Collision is an offline
walkmap (height field + SDF) with a small runtime walker. Panoramas stream under a per-frame upload budget. The built site is committed at the repo
root (`cd game && npm run build`). Details: [docs/3d-game/PLAN.md](docs/3d-game/PLAN.md) §2.
