# 8800 Blue Lick — Walkable 3D Version: Build Plan

> **Goal:** a browser game where you walk freely through the real scanned geometry of the house
> (WASD to move, mouse to look). The walls show the original panorama photos projected onto the mesh,
> so it looks like the current tour but you can go anywhere instead of jumping between dots.
>
> **Platforms:** desktop (WASD + mouse look) **and** phones/tablets: turn the phone to look around
> (gyroscope), use a joystick at the bottom centre of the screen to walk, and install it to the home
> screen as a web app.
>
> **How it will be built:** entirely by coding agents. Every task below has exact inputs, outputs and
> a **Done when** check that a machine can verify. Agents: read [`/CLAUDE.md`](../../CLAUDE.md) first.

---

## Contents

0. [Running this plan with agents (for the human)](#0-running-this-plan-with-agents-for-the-human)
1. [Status board](#1-status-board)
2. [What we already have](#2-what-we-already-have)
3. [System overview](#3-system-overview)
4. [Key concepts](#4-key-concepts)
5. [Repository layout](#5-repository-layout-target)
6. [Phases and tasks](#6-phases-and-tasks)
7. [Verification harness](#7-verification-harness)
8. [Risks and fallbacks](#8-risks-and-fallbacks)
9. [Reference: data formats](#9-reference-data-formats)
10. [Appendix A — Optional human device check](#appendix-a--optional-human-device-check-non-blocking)

---

## 0. Running this plan with agents (for the human)

### 0.1 Session loop: one task → one branch → one PR

**One task per session, one PR per task, squash-merged automatically when CI passes.** `main` is
always the latest working version and holds the current status board. Each session starts fresh
from it, so no long-lived branch is needed. A fresh session also costs far less than one long
session that keeps re-reading its growing history.

```mermaid
flowchart LR
  H[You: start a new session<br/>model from the status board] -->|prompt below| A[Agent: checks open PRs,<br/>reads CLAUDE.md + one task card]
  A --> W[Works on the session branch<br/>from main; runs checks]
  W -->|green| P[Opens PR: code + status 'done'<br/>enables auto-merge]
  W -->|stuck| B[Opens PR: status 'blocked' + reason<br/>enables auto-merge]
  P --> CI{GitHub CI}
  B --> CI
  CI -->|pass| M[Squash-merged into main<br/>branch auto-deleted]
  CI -->|fail| F[PR stays open<br/>next session fixes it first]
  M --> H
  F --> H
```

**Prompt for every session** (copy and paste):

> Follow CLAUDE.md. Do the next task on the status board, then open a PR to `main` and enable auto-merge.

Cloud sessions get their own branch automatically. That branch is the task branch, so there's nothing
to name or clean up: the repo deletes it when the PR merges.

**Sequential by default.** The status board on `main` only changes when a PR merges, so start the next
session after the previous PR has merged (usually a few minutes after the session ends). To run two
sessions in parallel, give each one an explicit task from different tracks, e.g. "Do P2.4" and "Do P3.1".

**Your manual steps:**
1. Start sessions and pick the model shown in the task's **Model** column.
2. If a task merges as `blocked`, start one retry on the next model up (S → S+ → O). If Opus is blocked too, read the reason. It usually needs a decision from you.
3. **Until P0.3 (CI) has merged**, there's no required check, so you merge the first PRs (P0.1–P0.3) yourself after skimming them.
4. *(Optional)* the 5-minute phone check in Appendix A.

### 0.1a One-time GitHub setup (about 5 minutes, after P0.3 merges)

- [ ] **Settings → General → Pull Requests:** enable *Allow auto-merge*; allow **only** *Allow squash merging*; keep *Automatically delete head branches* on.
- [ ] **Settings → Rules → Rulesets → New branch ruleset**, targeting `main`:
  - *Require a pull request before merging*, **required approvals: 0** (any approval requirement makes auto-merge wait for you).
  - *Require status checks to pass*: add the `ci` check; tick *Require branches to be up to date*.
  - *Block force pushes*.
- [ ] **Settings → Pages:** keep it deploying from `main` / root. The game is served at the site root (it was `/play/` until the Matterport viewer was removed). Every green merge deploys.
- [ ] If an agent reports it can't push `.github/workflows/ci.yml` or can't enable auto-merge, the Claude GitHub App lacks that permission. Commit the workflow file yourself, or press *Enable auto-merge* on the PR page.

### 0.2 Which model to use

The rule: **use the cheapest model that passes the task's acceptance checks, and only escalate when a
task comes back `blocked`.** The checks catch weak work, so a cheaper model can't silently ship a
broken task. The worst case is a wasted session, followed by a retry one tier up.

| Tier | Use for | Tasks |
|------|---------|-------|
| **S: Sonnet 5.5, medium effort** (default) | Well-specified glue, UI, tests, build config | P0.1, P0.3, P1.2, P1.3, P2.1, P2.3, P2.4, P3.1, P4.2, P5.1, P5.2, P5.3 |
| **S+: Sonnet 5.5, high effort** | Fiddly but well-understood: binary decoding, collision, quaternion maths, GL texture uploads, service workers | P0.2, P1.1, P2.2, P2.5, P3.2, P4.5, P5.5 |
| **O: Opus 5.5, medium effort** | Open-ended graphics debugging where the cause of a bad image has to be reasoned out | P3.3, P4.1, P4.3, P4.4, P5.4 |

- **Haiku isn't recommended.** Every task involves a run → look at screenshot → fix loop in a large
  codebase, and a failed Haiku session followed by a retry usually costs more than one Sonnet session.
- **About two-thirds of the tasks are Sonnet-tier**, and only 4 required tasks need Opus. That's the
  biggest saving compared with running everything on Opus.
- **Effort matters as much as the model.** Raise it only for the S+ tasks. Medium is enough for the rest.

### 0.3 Keeping token use down

The rules agents follow are in `CLAUDE.md` → *Token economy*. The main ones:

- Read the status board plus **one** task card, not this whole file (~13k tokens).
- Never list the tile folders (21k files) or open `showcase.js` (4 MB) except for the cited line ranges.
- Use terse test output (`--reporter=line`, tail of the output) and run only the current task's tests while iterating (`npm run check:quick -- P2.4`). Run the full suite once before committing.
- Look at 1–2 small screenshots per task, not dozens.

---

## 1. Status board

Agents update their row **inside the task's PR**, so it lands on `main` when the PR merges.
Status values: `todo` · `done` · `blocked (reason)`. **Next task** = the first `todo`
row whose **Depends on** tasks are all `done`. Optional rows are skipped unless a human asks for them.
**Model** is the suggested session model and effort (§0.2): **S** = Sonnet 5.5 medium,
**S+** = Sonnet 5.5 high, **O** = Opus 5.5 medium.

| ID | Task | Depends on | Model | Status |
|----|------|------------|-------|--------|
| P0.1 | Scaffold `game/` (Vite + three.js) and `tools/` | — | S | done |
| P0.2 | Verification harness (Playwright desktop + mobile projects, screenshots, `npm test`) | P0.1 | S+ | done |
| P0.3 | CI: GitHub Actions workflow (`ci` check) | P0.2 | S | done |
| P1.1 | DAM decoder → `house.gltf` (+ shared `coords.mjs`) | P0.3 | S+ | done |
| P1.2 | Mesh sanity tests against sweep data | P1.1 | S | done |
| P1.3 | Textured mesh viewer with an orbit camera | P1.1 | S | done |
| P2.1 | Input layer + desktop controls (pointer-lock look, WASD; no collision) | P1.3 | S | done |
| P2.2 | Capsule collision, gravity, steps (BVH) | P2.1, P1.2 | S+ | done |
| P2.3 | Spawn point, respawn, floor-fall guard | P2.2 | S | done |
| P2.4 | Touch controls: bottom-centre joystick + drag-to-look | P2.1 | S | done |
| P2.5 | Gyro look (DeviceOrientation) + iOS permission flow | P2.4 | S+ | done |
| P3.1 | Sweep manifest (`sweeps.json`) | P1.1 | S | done |
| P3.2 | Runtime cube-map tile loader + LRU cache | P3.1, P1.3 | S+ | done |
| P3.3 | Tile order + orientation calibration (automated search) | P3.2 | O | done |
| P4.1 | Single-sweep projection material (harden the P3.3 prototype) | P3.3 | O | done |
| P4.2 | Sweep selection (choose the best N each frame) | P4.1, P2.2 | S | done |
| P4.3 | Depth cube maps + occlusion test | P4.2 | O | done |
| P4.4 | Multi-sweep blending + fallback to mesh texture | P4.3 | O | done |
| P4.5 | Resolution streaming (1k → 2k) + memory budget | P4.4 | S+ | done |
| P5.1 | ~~HUD: minimap, floor indicator, help overlay~~ *(dropped by the human: no HUD)* | P2.3, P2.5 | S | done |
| P5.2 | Settings + device-aware quality presets (mobile defaults to Low) | P4.5, P2.5 | S | done |
| P5.3 | Production build into `/play/`, ready for Pages | P5.1, P5.2 | S | done |
| P5.5 | Installable web app: manifest, icons, service worker, install prompt | P5.3 | S+ | done |
| P5.4 | *(optional)* Offline bake fallback (single high-res atlas) | P4.4 | O | todo |

```mermaid
flowchart LR
  P01[P0.1 Scaffold] --> P02[P0.2 Harness]
  P02 --> P03[P0.3 CI]
  P03 --> P11[P1.1 DAM → glTF]
  P11 --> P12[P1.2 Mesh tests]
  P11 --> P13[P1.3 Viewer]
  P13 --> P21[P2.1 FPS controls]
  P21 --> P22[P2.2 Collision]
  P12 --> P22
  P22 --> P23[P2.3 Spawn/guard]
  P21 --> P24[P2.4 Touch joystick]
  P24 --> P25[P2.5 Gyro look]
  P11 --> P31[P3.1 Manifest]
  P31 --> P32[P3.2 Tile loader]
  P13 --> P32
  P32 --> P33[P3.3 Calibration]
  P33 --> P41[P4.1 Projection material]
  P41 --> P42[P4.2 Sweep selection]
  P22 -->|BVH raycasts| P42
  P42 --> P43[P4.3 Occlusion]
  P43 --> P44[P4.4 Blending]
  P44 --> P45[P4.5 Streaming]
  P23 --> P51[P5.1 HUD]
  P25 --> P51
  P45 --> P52[P5.2 Settings/presets]
  P25 --> P52
  P51 --> P53[P5.3 Build]
  P52 --> P53
  P53 --> P55[P5.5 Installable PWA]

  classDef m1 fill:#dff5e1,stroke:#2e7d32;
  classDef m2 fill:#e3f0ff,stroke:#1565c0;
  class P21,P22,P23,P24,P25 m1;
  class P41,P42,P43,P44,P45 m2;
```

**Milestones**

| Milestone | Reached after | What you get |
|-----------|---------------|--------------|
| 🟢 **M1 — Walkable** ✅ reached | P2.5 | Walk around the real house geometry with the blurry baked texture, on desktop and on a phone. |
| 🔵 **M2 — Photoreal** | P4.4 | Panorama photos projected onto the walls as you walk. |
| 🚀 **M3 — Shipped** | P5.5 | Live on GitHub Pages next to the existing archive, installable on phones. |

---

## 2. What we already have

Everything needed is already in the repo. No modelling and no new downloads.

| Asset | Path (under `cdn-1.matterport.com/models/709b8dd7998744d1aff8be33291d4854/assets/~/`) | Notes |
|-------|------|-------|
| Mesh | `da1a5ccd99d044f586788232864f0004_50k.dam` | 3.9 MB, **115,743 triangles** (measured by P1.1; the `50k` in the name is misleading), protobuf. Schema below. |
| Mesh textures (high) | `…_50k_texture_jpg_high/*.jpg` | 260 files = 13 materials × 20 tiles of 512 px: a tile pyramid per atlas (1024 px 2×2, 2048 px 4×4). See §9.2. |
| Mesh textures (low) | `…_50k_texture_jpg_low/*.jpg` | 26 files = 13 materials × the whole atlas at 256 px (`<name>.jpg`) and 512 px (`<name>.1.jpg`). |
| Panorama tiles | `tiles/<sweepUuidNoDashes>/{512,1k,2k}_face{0-5}_{x}_{y}.jpg` | 171 sweeps × 126 tiles. A 512 px tile grid: 1×1 at 512, 2×2 at 1k, 4×4 at 2k. |
| Sweep poses | `my.matterport.com/api/v2/models/BGMifUnvLxQ/sweeps` | JSON array of 171 entries: `position`, `floor_position`, `rotation` (quaternion), `floor_index`, `neighbors`, `alignment_type`. |
| Reference code | `static.matterport.com/showcase/3.1.10.4-0-ga56ce8cdd/js/showcase.js`, removed from the tree with the viewer; read it with `git show ea93f91b:<path>` | Matterport's own decoder and shaders. Line numbers below. |

**Measured facts (all checked against the files)**

- Tile folder name = `sweep_uuid` with the dashes removed. All 171 match.
- **Z is up.** Median camera height above the floor is **1.32 m**. Floor 0 is at z ≈ 0.00 and floor 1 at z ≈ 2.92.
- Floor 0 has 104 sweeps and floor 1 has 67. 163 are `aligned` and 8 are `unaligned` (those 8 get excluded).
- Sweep extents: x −19.5…11.9, y −6.8…15.8, z 1.3…4.7 (metres).

**What the game ships now (after the optimization phase, details in [OPTIMIZATION.md](OPTIMIZATION.md))**

- **Mesh:** `data/house.json` + `house.bin` (`render/houseFormat.js`, built by `tools/build-house.mjs`): quantized positions/UVs on the
  DAM's own grids (lossless), pre-chunked, one material over a texture array. 7 / 2 / 9 draw calls at the O1 poses (was 81 / 21 / 169);
  `house.bin` 2.36 MB (was 6.6 MB). The Matterport textures are the source only; `house.gltf` is gone.
- **Collision:** offline `tools/build-walkmap.mjs` → `data/walkmap.bin` + `walkmap.json` (5 cm height field per floor layer, SDF, stair/ledge flags).
  The runtime walker (`player/walker.js`) slides on the SDF and follows the height field; the capsule body is deleted. Furniture blocks;
  only stairs and real steps are climbable. `step` costs 0.0004 ms. The collision BVH still serves ray queries (`collision.js`), built in a worker.
- **Visibility:** offline `tools/build-pvs.mjs` → `data/pvs.json` + `pvs.bin` (1 m walk cells × 845 triangle clusters, plus sweep candidates).
  Runtime draws frustum ∩ PVS: at the O1 poses 0.47 / 0.11 / 0.21 of the frustum-only triangles, with no visible popping (SSIM ≥ 0.995).
  `?pvs=0` turns it off. A depth pre-pass (`CONFIG.perf.depthPrepass`) takes overdraw to ≈ 1.0.
- **Frame pacing / streaming:** `render/pacer.js` queues texture uploads under a per-frame byte and time budget (4 MB; Low 2 MB), depth cubes
  render one face (≤ 10k triangles) per frame, GPU storage is allocated before `ready`, and render scale adapts per preset.
  Load fetches run in parallel; the 512 px atlases gate `ready` and full-resolution tiles stream in after it (Low never starts that).
  The shipped site fetches about 3.7 MB before `ready`. Under software GL the walk's long-task counts are report-only.

**Reference code in `showcase.js`**

| Line | What's there |
|------|--------------|
| ~125959–126140 | DAM protobuf reader (`binary_mesh`, `chunk_simple`, `chunk_quantized`, …) |
| ~125946 | Projection **vertex** shader (`pano0Position`, `pano0Matrix`, `x *= -1`) |
| ~125948 | Projection **fragment** shader (`textureCube(pano0Map, …)`, two-pano `progress` blend) |
| ~48270–48280 | Where `pano0Matrix` / `pano0Position` uniforms are set from the sweep pose |
| ~55490–55507 | Tile URL builder (`tiles/<id>/<res>_face<n>_<x>_<y>.jpg`) |

---

## 3. System overview

Two halves. A small **offline pipeline** runs once and turns Matterport's formats into web-friendly ones.
The **runtime** is a three.js app that loads those files and streams panorama tiles directly from the
existing archive folders, so the game adds only a few MB to the repo.

```mermaid
flowchart TB
  subgraph ARCHIVE["Existing archive (read-only)"]
    DAM[(50k.dam<br/>mesh)]
    TEX[(texture_jpg_high<br/>260 JPGs)]
    SW[(api/v2/.../sweeps<br/>171 poses)]
    TILES[(tiles/&lt;sweep&gt;/<br/>512/1k/2k cube tiles)]
  end

  subgraph TOOLS["Offline pipeline — tools/ (run once, Node)"]
    D2G[dam2gltf.mjs]
    MAN[build-manifest.mjs]
    CAL[calibrate-orientation.mjs]
  end

  subgraph GEN["Generated, committed — game/public/data/"]
    GLTF[(house.gltf + house.bin<br/>refs original JPGs)]
    SJ[(sweeps.json)]
    CJ[(calibration.json)]
  end

  subgraph INPUTS["Input sources"]
    KB[Keyboard + mouse<br/>pointer lock]
    JOY[Touch joystick<br/>bottom centre]
    DRAG[Touch drag-to-look]
    GYRO[Gyroscope<br/>DeviceOrientation]
  end

  subgraph RUNTIME["Runtime — game/src (browser)"]
    MIX[Input mixer<br/>→ move + look intents]
    SWK[Service worker<br/>app shell + tile cache]
    LOAD[Asset loader]
    BVH[Collision BVH]
    CTRL[FPS controller]
    SEL[Sweep selector]
    TL[Tile loader + LRU]
    DEP[Depth cube maps]
    MAT[Projection material]
    R[WebGL2 renderer]
  end

  DAM --> D2G --> GLTF
  TEX -.URI refs.-> GLTF
  SW --> MAN --> SJ
  SJ --> CAL --> CJ
  GLTF --> LOAD
  SJ --> LOAD
  CJ --> LOAD
  KB --> MIX
  JOY --> MIX
  DRAG --> MIX
  GYRO --> MIX
  MIX --> CTRL
  LOAD --> BVH --> CTRL
  CTRL -->|player pos| SEL
  SEL -->|active sweeps| TL
  TILES -->|fetch on demand| SWK --> TL
  SEL --> DEP
  TL -->|samplerCube| MAT
  DEP -->|samplerCube depth| MAT
  LOAD -->|mesh + baked tex| MAT
  MAT --> R
  CTRL -->|camera| R
```

### One frame at runtime

```mermaid
sequenceDiagram
  autonumber
  participant In as Input mixer (keys/mouse/touch/gyro)
  participant C as FPS controller
  participant B as BVH
  participant S as Sweep selector
  participant T as Tile loader
  participant D as Depth cache
  participant M as Projection material
  participant G as GPU

  In->>C: intents (move vector, run, look delta or absolute orientation)
  C->>B: capsule sweep (move + gravity)
  B-->>C: resolved position
  C->>S: player position + floor
  S->>S: score candidates (distance, line of sight, floor)
  S->>T: request top N (async, non-blocking)
  S->>D: ensure depth cube for each active sweep
  T-->>M: ready cube maps (1k, then 2k for the nearest)
  D-->>M: depth cube maps
  S->>M: uniforms: positions, matrices, weights
  M->>G: draw mesh (one pass)
```

---

## 4. Key concepts

### 4.1 Coordinate frames

Matterport uses **Z-up**. three.js uses **Y-up**. Convert **once**, in the tools, so runtime code only
ever sees three.js coordinates.

```
Matterport (x, y, z)  →  three.js (x, z, −y)
quaternion (x, y, z, w) → rotate by the same basis change: q' = B · q · B⁻¹, B = rotation −90° about X
```

```mermaid
flowchart LR
  A["Matterport<br/>Z-up, metres"] -->|"tools/ convert once<br/>(x, y, z) → (x, z, −y)"| B["three.js world<br/>Y-up, metres"]
  B --> C["Sweep local frame<br/>= world · inverse(sweep rotation) · calibration"]
  C --> D["Cube map lookup direction"]
```

The cube **face order and orientation** of the tiles (which face is up, which is front, and whether
any axis is mirrored; note the `x *= -1.0` in Matterport's shader) is **not hand-derived**. Task
**P3.3** finds it automatically and saves it to `calibration.json`. Result: tile face → GL face map
`[+Y, +Z, +X, −Z, −X, −Y]` (Matterport's `mapFaceToCubemapFace`), and lookup
`d = R_y(−90°) · inverse(sweep quat) · (p − sweepPos)`, then `d.x = −d.x` (`projection.winner` in `calibration.json`).

### 4.2 Projection mapping (the core trick)

Every sweep is a 360° photo taken from a known point. To colour a point **P** on the mesh using sweep
**S**, take the direction from S's camera to P, rotate it into the sweep's local frame, and sample the
cube map in that direction. Seen from S's exact position, the result matches the photo perfectly. A
short distance away it's still very convincing, because the mesh supplies the parallax.

```
                 sweep S (camera, 1.32 m above floor)
                    ●
                   /|\
        dir = P−S /  |  \
                 /   |   \
   ─────────────P────┼────Q──────  wall (mesh)
                     |
   Colour(P) = cube_S( R_S⁻¹ · normalize(P − S) )
```

**Occlusion.** If something blocks the line from S to P, sampling S paints the wrong thing on P
("ghosting"). We stop this the same way shadow mapping does: render a **depth cube map** from each
active sweep once, then use S for P only if `|P − S| ≤ depth_S(dir) + bias`.

### 4.3 Choosing colours per fragment

```mermaid
flowchart TD
  F[Fragment P on mesh] --> L{For each active sweep i<br/>sorted by weight}
  L --> V{Visible from sweep i?<br/>depth test}
  V -- no --> L
  V -- yes --> W["accumulate colour_i × w_i<br/>w_i = f(distance to player,<br/>angle at P, fade-in progress)"]
  W --> L
  L -- done --> Z{total weight > ε?}
  Z -- yes --> O1[normalised pano colour]
  Z -- no --> O2[baked mesh texture<br/>fallback]
```

### 4.4 Why the default eye height is 1.32 m

Projection is exact at the scanner's height and drifts as you move away from it. Putting the player's
eye at the median scanner height (1.32 m, configurable) keeps the image as close to the real photos as
possible. A real person's eye height (~1.6 m) is available as a setting.

### 4.5 Memory budget

An uncompressed RGBA cube map takes `6 × size² × 4` bytes: **25 MB at 1k** and **100 MB at 2k**. We
can't hold 171 of them. The LRU cache in P3.2 enforces a per-preset budget, and P5.2 picks the
preset from the device.

| Preset | Default on | Active sweeps (N) | Cube maps held | Texture budget | Depth cubes |
|--------|-----------|-------------------|----------------|----------------|-------------|
| High | Desktop with a dedicated GPU | 4 | 1 × 2k + 8 × 1k | ~300 MB | 256², half-float |
| Medium | Other desktops, iPad | 3 | 1 × 2k + 6 × 1k | ~200 MB | 256², half-float |
| Low | **Phones** | 2 | 3 × 1k (no 2k) | **~75 MB** | 128², RGBA8-packed |

P4.5 learned the Cube-maps-held column the hard way: when the player jumps, the N newcomers load at 1k while the N
leavers still fade out (300 ms, longer on a slow frame), so 2N × 1k + the 2k must fit or the 2k upgrade is refused
(High at 225 MB measured 5 of 20 arrivals never reaching 2k). Pinned textures (everything the renderer uses) are never
evicted; budget pressure on a needed 1k drops the 2k first.

Phones get **Low**, because iOS Safari kills tabs that use a few hundred MB of GPU memory. KTX2/Basis
compression is a later optimisation, and the most useful one for mobile (about 4–6× smaller on the GPU).

### 4.6 Input model (desktop + mobile)

The controller never reads the keyboard, mouse, touch or gyro directly. Every source writes **intents**
into one **input mixer**, and the controller only consumes intents. That makes the mobile controls an
additional input source, not a fork of the game, and lets tests inject intents directly.

```mermaid
flowchart LR
  subgraph Desktop
    K[WASD / Shift]
    M[Mouse movement<br/>pointer lock]
  end
  subgraph Mobile
    J[Joystick<br/>bottom centre]
    D[Drag anywhere else]
    G[Gyro<br/>DeviceOrientation]
  end
  subgraph Mixer["Input mixer (intents)"]
    MV["move: vec2 in −1..1<br/>run: 0..1"]
    LD["lookDelta: yaw, pitch (rad)"]
    AO["absOrientation: quaternion<br/>+ yawOffset"]
  end
  K --> MV
  J --> MV
  M --> LD
  D -->|gyro off| LD
  D -->|gyro on| AO
  G --> AO
  MV --> CTRL[Controller]
  LD --> CTRL
  AO --> CTRL
```

- **Movement is relative to the camera's heading.** The joystick's "up" means "walk the way I'm facing" (yaw only, never pitch).
- **Gyro look:** the camera orientation = the device orientation quaternion (adjusted for screen rotation), with `yawOffset` applied first. Dragging on the screen while the gyro is on adjusts `yawOffset`, so a player sitting on a couch can turn around without spinning in their chair. Pitch comes from the gyro alone.
- **No gyro** (permission denied, desktop browser, or toggled off): dragging rotates yaw and pitch directly, like the mouse.
- **Multi-touch:** each touch is assigned to the joystick or to looking by where it **starts**, and keeps that role until it ends. Walking and looking work at the same time with two thumbs.

**Mobile screen layout (portrait and landscape)**

```
┌────────────────────────────────────────┐
│ [≡]                        [🧭 gyro ●] │  ← top corners: menu, gyro on/off
│                              [minimap] │
│                                        │
│        drag anywhere here to look      │
│        (or just turn the phone)        │
│                                        │
│                                        │
│               ╭────────╮               │
│               │   ◯    │  ← joystick   │  bottom centre, ~120 px across,
│               ╰────────╯               │  above env(safe-area-inset-bottom)
└────────────────────────────────────────┘
```

The joystick is **analog**: push distance sets speed, and pushing past 85 % of the radius runs. It's
a fixed base with a knob that follows the thumb, clamped to the base radius, and springs back on
release. It only shows on touch devices (`(pointer: coarse)` or the first `touchstart`).

### 4.7 Mobile constraints that shape the design

| Constraint | Consequence in the plan |
|------------|-------------------------|
| iOS 13+ requires `DeviceOrientationEvent.requestPermission()` **called from a tap** | A "Tap to start" overlay that also asks for gyro permission (P2.5) |
| Gyro and service workers need **HTTPS** | GitHub Pages is HTTPS. For the local phone dev server, use `vite --host` with `@vitejs/plugin-basic-ssl` |
| Small GPU memory budgets | Low preset (§4.5) |
| Some GPUs can't render to float textures | Depth cubes fall back to distance packed into RGBA8 (P4.3) |
| Browser gestures (scroll, pinch-zoom, pull-to-refresh, double-tap zoom) | `touch-action: none` on the canvas, `overscroll-behavior: none`, a viewport with `user-scalable=no` |
| Notches and home indicators | `viewport-fit=cover`, and HUD and joystick placed using `env(safe-area-inset-*)` |
| Rotating the screen | Handle `screen.orientation.angle` in the gyro maths, resize on `resize` / `orientationchange`, don't lock the orientation |
| Install flow differs: Android shows a prompt, iOS uses Share → Add to Home Screen | Android: an Install button driven by `beforeinstallprompt`. iOS Safari: a one-time hint (P5.5) |

---

## 5. Repository layout (target)

```
house-tour/
├── CLAUDE.md                     ← agent operating rules (read first)
├── .github/workflows/ci.yml      ← the `ci` check required on main (P0.3)
├── docs/3d-game/PLAN.md          ← this file
├── index.html, assets/, data/, icons/, sw.js, manifest.webmanifest  ← production build output (served by Pages at the site root)
├── play/index.html               ← redirect from the old /play/ URL to the root
├── my.matterport.com/api/ …      ← archive data: sweeps JSON + thumbnail (READ-ONLY)
├── cdn-1.matterport.com/ …       ← archive data: mesh, textures, tiles (READ-ONLY)
├── tools/                        ← offline pipeline (Node 22, ESM)
│   ├── package.json
│   ├── lib/paths.mjs             ← single source of truth for archive paths
│   ├── lib/coords.mjs            ← Z-up → Y-up for positions + quaternions (used by every tool/test)
│   ├── out/                      ← reports, gitignored
│   ├── lib/protobuf-reader.mjs   ← minimal varint/packed reader (no deps)
│   ├── dam2gltf.mjs
│   ├── build-manifest.mjs
│   ├── calibrate-orientation.mjs
│   └── test/*.test.mjs           ← node:test
├── game/                         ← runtime app (Vite + three.js)
│   ├── package.json
│   ├── vite.config.js            ← base: './', outDir: '..' (the repo root), emptyOutDir: false
│   ├── vite-plugins/serveArchive.js  ← dev only: serves the archive folders at /
│   ├── vite-plugins/emitSW.js    ← build: writes sw.js (site root) with the precache list
│   ├── index.html
│   ├── public/data/              ← generated by tools/, committed
│   │   ├── house.gltf, house.bin
│   │   ├── sweeps.json
│   │   └── calibration.json
│   ├── public/manifest.webmanifest
│   ├── public/icons/             ← generated from the tour thumbnail (P5.5)
│   ├── src/
│   │   ├── main.js
│   │   ├── config.js             ← all tunables in one place
│   │   ├── debug.js              ← URL-param driven test hooks
│   │   ├── world/loadHouse.js
│   │   ├── input/mixer.js        ← intents: move, run, lookDelta, absOrientation
│   │   ├── input/keyboardMouse.js
│   │   ├── input/touch.js        ← joystick + drag-to-look, touch-id routing
│   │   ├── input/gyro.js         ← DeviceOrientation → quaternion, permission
│   │   ├── player/controller.js
│   │   ├── player/collision.js
│   │   ├── sweeps/manifest.js
│   │   ├── sweeps/selector.js
│   │   ├── sweeps/tileLoader.js
│   │   ├── sweeps/depthCubes.js
│   │   ├── render/projectionMaterial.js
│   │   ├── render/shaders/projection.{vert,frag}.glsl
│   │   ├── ui/hud.js
│   │   ├── ui/joystick.js        ← DOM/CSS joystick, bottom centre
│   │   ├── ui/startOverlay.js    ← "Tap to start" + permission + install hint
│   │   └── pwa/registerSW.js
│   ├── src/sw.js                 ← service worker source (emitted unhashed as sw.js at the site root)
│   └── test/
│       ├── unit/*.test.js        ← vitest
│       └── e2e/*.spec.js         ← Playwright (screenshots + metrics)
```

**How archive URLs resolve.** Runtime code builds every archive URL as
`new URL('./cdn-1.matterport.com/…', document.baseURI)`. glTF image URIs are `../cdn-1.matterport.com/…`,
relative to `data/house.gltf`. (Until the game moved to the site root they were `../` and `../../`, from `/play/`.)

| Where | Page URL | `./cdn-1…` resolves to | Served by |
|-------|----------|-------------------------|-----------|
| Pages / `http-server .` | `/<repo>/` | `/<repo>/cdn-1…` | the real archive folder |
| Vite dev | `/` (root of `game/`) | `/cdn-1…` | `serveArchive` plugin (maps `/cdn-1.matterport.com` and `/my.matterport.com` to the repo root) |

`server.fs.allow` alone is **not** enough. It only covers `/@fs/` paths, which is why the plugin is needed.

---

## 6. Phases and tasks

Each task card has the same shape: **Goal · Inputs · Outputs · Steps · Done when**.
"Done when" items are the acceptance criteria. Every one must be checkable by a command or a
screenshot assertion in the harness (section 7).

---

### Phase 0 — Foundations

#### P0.1 Scaffold
- **Goal:** empty but runnable `game/` and `tools/` projects.
- **Outputs:** `game/package.json` (three, three-mesh-bvh, vite, vitest, `@playwright/test` **pinned to `1.63.0`**, the version pre-installed with Chromium in the cloud environment), `tools/package.json`, `vite.config.js`, `vite-plugins/serveArchive.js`, a `game/index.html` that renders a spinning cube, committed `package-lock.json` files, and `.gitignore` entries for `node_modules/`, `test-results/` and `tools/out/`.
- **Steps:**
  1. `npm create vite@latest`-style layout by hand (vanilla JS, no framework). Pin exact versions.
  2. `vite.config.js`: `base: './'`, `build.outDir: '../play'`, `build.emptyOutDir: true` (Vite won't empty a folder outside its root without it), plus the `serveArchive` dev plugin (§5).
  3. Add npm scripts: `dev`, `build`, `test` (vitest), `test:e2e` (playwright, `--reporter=line`), `check` (= test + test:e2e), and `check:quick` (= vitest + playwright, both filtered by the task ID passed as an argument, e.g. `npm run check:quick -- P2.4`). Name each test after its task ID so the filter works.
- **Done when:** `cd game && npm ci && npm run build` succeeds; the e2e smoke test sees a non-black canvas; in dev, `fetch('../my.matterport.com/api/v2/models/BGMifUnvLxQ/sweeps')` from the page returns 171 sweeps.

#### P0.2 Verification harness
- **Goal:** let agents *see* the game and assert on it without a human.
- **Outputs:** `game/src/debug.js`, `game/test/e2e/helpers.js`, `game/test/e2e/smoke.spec.js`.
- **Steps:**
  1. `debug.js` reads URL params: `?cam=x,y,z&yaw=deg&pitch=deg&fov=deg&mode=<meshtex|projection|skybox|depth|normals>&sweep=<index>&freeze=1&w=640&h=480`. `freeze=1` disables input and animation so frames are deterministic.
  2. Expose `window.__game = { ready: Promise, stats(), setCamera(), getPlayer(), teleportToSweep(i) }`.
  3. Helpers: `shot(page, params) → PNG buffer`, `ssim(a, b)`, `meanLuma(png)`, `nonBlackRatio(png)`. Use `pngjs` + `ssim.js` or `pixelmatch`.
  4. Playwright config with **two projects**, both Chromium with `--use-gl=angle --use-angle=swiftshader` and trace off. (Chromium is pre-installed in the cloud environment; don't run `playwright install`.)
     - `desktop`: 1280×720, `deviceScaleFactor: 1`.
     - `mobile`: `devices['Pixel 7']` (`hasTouch`, `isMobile`, real DPR) plus a landscape variant. Tests can be tagged `@desktop` / `@mobile`. Untagged tests run on both. `@portrait` = skip the landscape project (orientation can't matter); keep landscape for layout, joystick placement and screen-angle tests.
  5. Mobile helpers:
     - `touch(page, points[])`: multi-touch start/move/end through CDP `Input.dispatchTouchEvent`. `page.touchscreen` only does taps.
     - `gyro(page, {alpha, beta, gamma}, screenAngle=0)`: dispatches synthetic `deviceorientation` events. A debug param `?gyro=fake` makes `gyro.js` skip the permission step and accept these events.
     - Emulated "mobile" Chromium still has desktop GPU features. Fallback paths get debug params that force them (`?depthFormat=rgba8`, `?quality=low`) so e2e tests can cover them.
  6. Save every screenshot to `game/test-results/<project>/` (gitignored) so an agent can open them with its image reader.
- **Done when:** `npm run test:e2e` passes the smoke test on both projects and writes `desktop/smoke.png` and `mobile/smoke.png`.

#### P0.3 CI workflow
- **Goal:** GitHub re-runs the checks on every PR, so nothing reaches `main` on an agent's word alone.
- **Outputs:** `.github/workflows/ci.yml` with a single job named **`ci`** (the ruleset requires this exact name).
- **Steps:**
  1. Triggers: `pull_request` targeting `main`, plus `workflow_dispatch`. Set `concurrency: ci-${{ github.ref }}` with `cancel-in-progress: true`.
  2. Checkout: `actions/checkout` with `sparse-checkout` covering only what the tests read (`game/`, `tools/`, `docs/`, `my.matterport.com/api/`, the `.dam` and `texture_jpg_*` folders, and the tile folders listed in a committed `tools/ci-sweeps.txt`: the 5 calibration sweeps plus the sweeps the e2e tests visit). Don't check out the whole 0.8 GB archive.
  3. `actions/setup-node` (Node 22, npm cache), then `npm ci` in `game/` and `tools/`.
  4. Unlike the cloud sessions, CI **must** install the browser: `npx playwright install --with-deps chromium`, at the pinned 1.63.0.
  5. Run `cd tools && npm test`, then `cd game && npm run check:ci`, a new script: unit tests + e2e on both projects, with `--grep-invert @slow`. Tag tests that take > 30 s with `@slow`. Agents still run them locally.
  6. On failure, upload `game/test-results/` as an artifact (7-day retention) so the next session can look at the screenshots.
  7. Add a CI badge to the README.
- **Done when:** a PR containing this workflow shows a green `ci` check in under 10 minutes. A deliberately failing test pushed in a throwaway commit turns it red; revert that commit before finishing. The PR description lists the settings from §0.1a for the human.
- **Result (P0.3):** `ci.yml`, `check:ci` (vitest + all Playwright projects, including `mobile-landscape`, `--grep-invert @slow`) and `tools/ci-sweeps.txt` are in. Learned along the way:
  - Tiles live at `cdn-1.matterport.com/models/709b8dd7998744d1aff8be33291d4854/assets/~/tiles/<sweep_uuid_no_dashes>/`. The `~` is a literal folder name, and the `.dam`, `*_texture_jpg_*` and `pan/low` folders sit beside it. The sparse-checkout patterns depend on this layout.
  - The sweeps JSON is a bare array of objects keyed `sweep_uuid` (dashed), not `{sweeps: [...]}`.
  - `tools/ci-sweeps.txt` holds the first 5 aligned sweeps as **placeholders**. P3.3 must replace them with the real calibration sweeps, and any task whose e2e tests visit a sweep must append it (P3.2 added sweeps 0–10, 20, 21) (one dash-less uuid per line).
  - Not verified before the PR opened: the first green `ci` run (< 10 min) and the red-on-failure check. Whoever merges should confirm the first run, and if the sparse checkout misses a file, fix the patterns in `ci.yml`.
- **Note:** if the push of `.github/workflows/` is refused for lack of permission, still open the PR without it, put the file content in the PR description, and set the status to `blocked (needs human to commit workflow file)`.

---

### Phase 1 — Geometry

#### P1.1 DAM decoder → glTF
- **Goal:** convert `50k.dam` into `game/public/data/house.gltf` + `house.bin`.
- **Inputs:** the `.dam` file; schema in §9.1; reference reader at `showcase.js` ~125959.
- **Steps:**
  1. `tools/lib/protobuf-reader.mjs`: varint, zigzag svarint, fixed32 float, length-delimited, packed float / varint / svarint. ~100 lines, no dependencies.
  2. Decode `binary_mesh` → `chunk[]` (simple) and `quantized_chunk[]`. Support both even if the file only uses one, and log which one it uses.
  3. Quantized: `pos = translation + quantization * int`. UVs: `uv = quantization * int` (check against `showcase.js`).
  4. Write `tools/lib/coords.mjs` (`mpToThreePos`, `mpToThreeQuat`, §4.1) with unit tests. Convert positions Z-up → Y-up with it. Every later tool and test imports it, so there's only ever one conversion. Fix triangle winding if the conversion mirrors anything (it shouldn't: it's a pure rotation).
  5. Group chunks by `material_name`, one glTF primitive per material. Map each `material_name` to its texture JPG in `texture_jpg_high/` and write the image `uri` as `../../cdn-1.matterport.com/…`, **relative to the served location** `play/data/house.gltf` (§5). Don't copy the JPGs. Write the mapping rule you found into §9.2 of this plan.
  6. Compute normals. Write the vertex count, triangle count and bounding box to stdout as JSON.
- **Outputs:** `house.gltf`, `house.bin`, `tools/out/dam-report.json`.
- **Done when:** `node tools/dam2gltf.mjs` is idempotent (byte-identical output on rerun); the glTF passes `gltf-validator` with 0 errors (run it with external-resource checks off, then separately assert in a test that every image URI, resolved against `<repo>/play/data/`, exists on disk); the triangle count is within the `P1.1.triangles` range in `game/test/thresholds.json` (100k–130k; widened by the human from 40k–60k because the file has 115,743 despite its `50k` name. The full mesh is kept, not decimated: 115k tris is cheap for WebGL even on phones, and decimation would hurt UV seams, collision and occlusion accuracy).

#### P1.2 Mesh sanity tests
- **Goal:** prove the mesh and the sweep poses share one coordinate frame.
- **Steps (node:test, using three.js + three-mesh-bvh in Node; convert raw sweeps with `tools/lib/coords.mjs`):**
  1. Every aligned sweep position lies inside the mesh bounding box (after both are converted).
  2. A downward ray from each aligned sweep hits the mesh within **0.15 m** of that sweep's `floor_position`, for ≥ 90 % of sweeps.
  3. Rays cast in 26 directions from each sweep hit something within 25 m for ≥ 95 % of rays (we're inside a closed house).
- **Done when:** all three pass. If (2) fails by a constant offset, fix the conversion. Don't loosen the threshold.

#### P1.3 Textured mesh viewer
- **Goal:** look at the house to confirm the textures map correctly.
- **Steps:** load the glTF and add `OrbitControls` for `mode=meshtex`. Use unlit `MeshBasicMaterial` with the baked map, since the photos already contain the lighting.
- **Done when:** e2e screenshots from sweeps 0, 50 and 120 (camera at the sweep position, 4 yaws each) all have `nonBlackRatio > 0.9`. Save them as `p1-sweep{n}-yaw{d}.png`.

---

### Phase 2 — Walkable (🟢 M1)

#### P2.1 Input layer + desktop controls
- **Goal:** build the input mixer (§4.6) and the first input source: click to capture the mouse, mouse to look, WASD to move, Shift to run, Esc to release.
- **Steps:**
  1. `input/mixer.js` exposes `{ move: Vector2, run: number 0..1, consumeLookDelta(): {yaw, pitch}, absOrientation: Quaternion|null, yawOffset }`. Each source writes into it, and the controller only reads from it.
  2. `input/keyboardMouse.js`: pointer lock on canvas click (desktop only), with deltas × sensitivity added to `lookDelta`.
  3. `player/controller.js`: a hand-written velocity integrator (accelerate/damp, walk 1.6 m/s, run 3.2 m/s, eye height from `config.js`, default 1.32 m). Clamp pitch to ±89°. Keep frame-rate-independent `dt`, capped at 50 ms. When `absOrientation` is set, it overrides yaw/pitch integration (used in P2.5).
- **Done when:** a unit test feeds scripted **intents** into the mixer (move = (0,1) at 60 fps) and asserts the **steady-state speed** (measured over 1 s, after a 0.5 s ramp-up) is 1.6 ± 0.05 m/s in the facing direction, and 3.2 ± 0.1 m/s with `run = 1`. A unit test confirms that `move` with yaw = 90° moves along the expected world axis. The `@desktop` e2e test simulates key presses and sees the camera position change.

#### P2.2 Collision
- **Goal:** no walking through walls; gravity works; stairs work.
- **Steps:** build a `MeshBVH` over the merged geometry. Do a capsule-vs-BVH sweep (follow the three-mesh-bvh "character movement" example): radius 0.25 m, height 1.5 m, step-up 0.30 m, gravity 9.8 m/s², max slope 50°. Run sub-steps if the move per frame exceeds the radius.
- **Player floor index:** 0 if the feet are below the midpoint between the floor heights (y < 1.46 m in three.js coordinates), otherwise 1. Put this in `config.js` as the floor heights `[0, 2.92]`.
- **Done when:** unit tests confirm (a) walking into a known wall for 3 s ends no further than 0.3 m from the wall; (b) the player standing at sweep 0's floor point stays put for 5 s; (c) a scripted walk up the staircase changes the player's floor index from 0 to 1. **Find the staircase from the data**: neighbouring sweeps with different `floor_index`. Record the sweep pair used in the test file.

- **Learned (P2.2):** the scanned stairs are a smooth ~40° ramp with local ~70° noses, so a per-triangle slope test blocks them. Ground is judged over the capsule footprint (5 rays), walkable contacts are lifted straight up (no sliding on ramps), and step-up is raise→move→lower-to-contact. Stairs used: sweeps 16→17→18→19 (17 is `floor_index` 0, neighbour 18 is 1). The old `player.startPos` was inside the staircase, so it moved to sweep 2 (real spawn: P2.3).

#### P2.3 Spawn and guards
- **Steps:** spawn at sweep 0's `floor_position` facing its yaw. If the player falls 3 m below the lowest floor, teleport them to the nearest sweep. `R` key = return to the nearest sweep.
- **Done when:** an e2e test teleports below the floor and asserts recovery within 1 s.

#### P2.4 Touch controls: joystick + drag-to-look
- **Goal:** walk and look on a phone with two thumbs (layout in §4.6).
- **Steps:**
  1. `ui/joystick.js`: a DOM element (not WebGL) fixed at the bottom centre: `left: 50%; transform: translateX(-50%); bottom: calc(24px + env(safe-area-inset-bottom))`. Base 120 px across, knob 52 px, both semi-transparent, sized in CSS px so they look the same on every DPR. Shown only on touch devices.
  2. `input/touch.js`: use Pointer Events (`pointerType === 'touch'`), with `setPointerCapture` and touch-id routing (a touch that **starts** inside the joystick's hit area, the base radius + 24 px, belongs to the joystick; any other touch is look). Joystick → `move` (normalised; 10 % dead zone; past 85 % → `run = 1`). Look-drag → `lookDelta` (sensitivity in `config.js`, default 0.25°/px), or → `yawOffset` when the gyro is on.
  3. Viewport: `width=device-width, initial-scale=1, viewport-fit=cover, user-scalable=no`. Canvas `touch-action: none`. Body `overscroll-behavior: none; user-select: none; -webkit-touch-callout: none`.
  4. Pointer lock isn't requested on touch devices. A "Tap to start" overlay (`ui/startOverlay.js`) starts the game. P2.5 adds the gyro permission request to that same tap.
- **Done when (`@mobile` e2e):**
  - In portrait and landscape screenshots, the joystick's centre is within 2 px of the horizontal centre and its bottom edge is ≥ 16 px above the viewport bottom. Saved as `mobile/p2.4-portrait.png` and `mobile/p2.4-landscape.png`.
  - Holding the knob at the top edge gives a steady-state forward speed of 3.2 ± 0.2 m/s (run). Half deflection gives 1.6 ± 0.2 m/s. Measure after a 0.5 s ramp-up, as in P2.1.
  - Dragging 200 px horizontally outside the joystick changes yaw by 50 ± 5°.
  - Two simultaneous touches (joystick + look) both take effect in the same second.
  - The page doesn't scroll or zoom (`window.scrollY === 0` and `visualViewport.scale === 1` after the gestures).
  - The joystick isn't in the DOM (or is `display: none`) in the `@desktop` project.

#### P2.5 Gyro look
- **Goal:** look around by moving the phone.
- **Steps:**
  1. `input/gyro.js`: listen to `deviceorientation` and convert `alpha/beta/gamma` (degrees, ZXY intrinsic order) plus `screen.orientation.angle` to a quaternion, using the standard formula from the old three.js `DeviceOrientationControls` (removed from three.js core; reimplement it in about 30 lines). Then rotate −90° about X so "phone upright" means "looking at the horizon". Smooth with a slerp (factor from `config.js`, default 0.35/frame) to remove jitter.
  2. Prefer `deviceorientation` (relative). It doesn't need the compass and won't jump near metal. When the gyro turns on, capture the current yaw as `yawOffset` so the view doesn't snap.
  3. Permission: if `typeof DeviceOrientationEvent.requestPermission === 'function'` (iOS), call it **inside the "Tap to start" handler**. If it's denied, unavailable, or no event arrives within 1 s of starting, fall back to drag-to-look and show a dismissible toast saying so.
  4. A gyro toggle button in the top-right HUD corner, remembered in `localStorage` (wrapped in try/catch). Default **on** for touch devices that report gyro events.
- **Done when (`@mobile` e2e with `?gyro=fake`):**
  - Dispatching `beta = 90` (phone upright) gives pitch 0 ± 2°. `beta = 135` gives pitch +45 ± 3° (looking up).
  - A change in `alpha` of +90° changes yaw by +90 ± 3°, also with `screenAngle = 90` (landscape) using the correct axes.
  - A 200 px drag while the gyro is on changes `yawOffset`, and the next gyro event keeps that offset.
  - With the gyro off, `deviceorientation` events have no effect.
  - A unit test of the quaternion maths covers the four screen angles (0/90/180/270) against hand-computed expected values.
- Then update the status board: **M1 reached.**

---

### Phase 3 — Panoramas

#### P3.1 Sweep manifest
- **Note (from P2.3):** `game/public/data/spawns.json` (made by `tools/gen-spawns.mjs`, Y-up eye/floor/yaw for the 163 aligned sweeps) already exists for spawn/fall recovery. Fold it into `sweeps.json` and delete it, or keep it generated from the same code. Its `yawDeg` is a first guess (forward = quat applied to -Z); P3.3 calibration may correct it.
- **Outcome:** `tools/gen-sweeps.mjs` writes `sweeps.json`; `spawns.json` is kept (still generated by `gen-spawns.mjs`) since runtime spawn code reads it. `tools/test/P3.1-sweeps.test.mjs` checks every tile folder locally and only the `ci-sweeps.txt` folders when `CI` is set (CI sparse-checkout).
- **Goal:** `game/public/data/sweeps.json`, so runtime code never touches raw Matterport JSON.
- **Schema:**
  ```json
  { "version": 1, "eyeHeightMedian": 1.32,
    "sweeps": [ { "i": 0, "id": "02a80ff3…", "tileDir": "02a80ff31d6e…",
                  "pos": [x,y,z], "floor": [x,y,z], "quat": [x,y,z,w],
                  "floorIndex": 0, "room": 2, "neighbors": [1,2,9] } ] }
  ```
  Positions and quaternions are already converted to Y-up. Exclude `unaligned` sweeps, but keep the original `i` so neighbour indices stay valid.
- **Done when:** a node test confirms there are 163 entries, all `tileDir` folders exist, and every folder has 126 tiles.

#### P3.2 Tile loader + LRU
- **Goal:** `await tileLoader.get(sweepIndex, '1k' | '2k') → THREE.CubeTexture`, built on the GPU from tiles.
- **Steps:**
  1. Allocate an empty cube texture of the target size. Fetch tiles with `createImageBitmap` and upload each into its face region with `texSubImage2D` (or render each tile into a `WebGLCubeRenderTarget` face). No CPU-side stitching.
  2. Map face index → three.js cube face using `calibration.json` (P3.3): `faceMap` and `tileOrder` (done in P3.3).
  3. LRU cache keyed by `(sweep, res)` with a byte budget (default 225 MB, §4.5). Call `dispose()` on eviction. Deduplicate concurrent requests. Use `AbortController` for requests the selector no longer needs.
  4. A `tools/stitch-debug.mjs` script (using sharp) writes stitched faces / an equirectangular PNG for one sweep, **for debugging only**.
- **Done when:** unit tests check LRU eviction order and the byte accounting. An e2e test loads 10 sweeps in sequence, asserts `stats().textureBytes ≤ budget`, and `mode=skybox&sweep=0` renders a screenshot with `nonBlackRatio > 0.95`.

#### P3.3 Tile order + orientation calibration (automated)
- **Goal:** find, by search rather than guesswork, (a) how the 512 px tiles assemble into each face and (b) the transform from a world direction to a cube-map lookup direction.
- **Why automated:** the baked mesh texture (P1.3) is already correct in world space. The correct
  projection convention is whichever one makes the projection look most like `mode=meshtex`.
- **Steps:**
  1. **Tile order within a face (Node + sharp, no GPU):** for 5 sweeps, assemble every 2k face under the 8 options (x/y vs y/x × flip x × flip y). Score each by the colour discontinuity along internal tile seams (lower is better). Store the winner in `calibration.json` as `tileOrder`. Done when the winner's seam error is ≤ 0.5 × the runner-up's.
  2. **Prototype projection material:** create `render/projectionMaterial.js` v0. It takes one sweep, does no occlusion, and exposes the convention as uniforms (a `mat3` cube rotation, an X-mirror flag, quaternion vs inverse), so switching candidates never recompiles the shader. Wire it to `mode=projection`. P4.1 hardens this same file later.
  3. **Candidates:** the 24 rotations of a cube (this covers both "which tile face is up" and yaw), × X-mirror on/off, × quaternion vs inverse quaternion = **96**. Try Matterport's apparent order first (face0 = up, face5 = down; see the `x *= -1.0` in `showcase.js` ~125946).
  4. **Scoring:** use one page session; don't reload per candidate. For 5 well-spread sweeps × 4 yaws, render meshtex once and each candidate's projection into a 320×240 render target. Read the pixels back with `readRenderTargetPixels` and score by mean SSIM, computed in the page or in Node from the returned arrays.
  5. Write the winner to `calibration.json` with its score and the runner-up's score.
- **Done when:** the tile-order criterion above passes; the winner's mean SSIM is ≥ 0.15 above the runner-up's and ≥ 0.5 absolute; side-by-side PNGs of winner vs meshtex are saved in `test-results/calibration/`. If the gap is smaller, record the result as **blocked** with the scores. Don't guess.
- **Result (P3.3):** tile file (x, y) = (column, row), no flips (seam ratio 0.156). Projection winner #20 = X mirrored,
  inverse sweep quaternion, then a 90° turn about Y (`cubeRot` in `calibration.json`): SSIM 0.500 vs runner-up 0.183
  (gap 0.317) with 2k panoramas (1k gave 0.491). Matterport's literal shader convention (#0) ranks 79/96, so its
  internal world frame is a 90° yaw away from ours. The absolute margin is thin; the gap is the robust signal.
  The first attempt was blocked by a **P1.1 bug fixed in the same PR**: each material image in `_texture_jpg_high/`
  is only tile 0 of a 512 px tile pyramid (`''`, `.1`–`.3` = 1024 px 2×2; `.4`–`.19` = 2048 px 4×4, column-major), and
  DAM UVs need V flipped for glTF. house.gltf now points at the whole 512 px atlas in `_texture_jpg_low/<name>.1.jpg`
  and lists the tiles in material `extras.atlas`; `render/meshAtlas.js` assembles 2k (desktop) / 1k (phones) at runtime.
  Before the fix every candidate scored 0.07–0.23.
- **For P5.2:** the mesh atlases count toward GPU memory too. Desktop 2k ≈ 13 × 16 MB (+ mips). Phones keep the
  512 px atlases (≈ 13 × 1 MB) so the Low preset's ~75 MB panorama budget holds; a 1k mesh level (13 × 4 MB) exists if
  the preset table makes room for it.

---

### Phase 4 — Photoreal (🔵 M2)

#### P4.1 Single-sweep projection material
- **Goal:** turn the P3.3 prototype into the production `ShaderMaterial`. Bake the calibration in as constants, arrange the uniforms as arrays sized by the preset's N (ready for P4.2–P4.4), and move the GLSL to `render/shaders/`. Port the idea of Matterport's shader (`showcase.js` ~125946/125948), not its code.
- **Uniforms:** `panoMap[N]`, `panoPos[N]`, `panoMat[N]` (world → sweep-local, including calibration), `meshMap`. Texture units: N panos + N depth cubes + 1 ≤ 9, well inside the 16 that WebGL2 guarantees on every device.
- **Done when:** from each of the 5 calibration sweeps, `mode=projection` vs `mode=skybox` (the raw panorama at the same pose) has SSIM ≥ 0.85. This proves the projection is exact at the sweep centre.
- **Result (P4.1):** SSIM min 0.9967, mean 0.9993 (5 sweeps × yaws 0/180, 640×480, 1k). GLSL in
  `render/shaders/projection.{vert,frag}.glsl`; `PANO_SLOTS` is replaced by N in JS (three only unrolls literal loop
  bounds, and GLSL ES 3.00 indexes sampler arrays only with constants). N = `CONFIG.projection.slots[preset]`
  (low 2 / medium 3 / high 4). Extra uniform `panoWeight[N]` (0 = slot off; no active slot → `meshMap`). One
  `ShaderMaterial` per mesh texture (`proj.materialFor(meshtexMat)`), all sharing the pano uniform objects and one
  program. The calibration is baked as `CALIBRATION` (a unit test pins it to `calibration.json`); `setConvention`
  still overrides it for the P3.3 search. `mode=skybox` now turns three's background by the sweep pose
  (`scene.backgroundRotation` = (C·R(q⁻¹))ᵀ, since three already mirrors X for a CubeTexture).
  Debug hook for later tasks: `__game.projection.showSweep(i, {yaw, pitch})`.

#### P4.2 Sweep selection
- **Goal:** each frame, choose up to **N** active sweeps for the player's position. N comes from the quality preset (4 / 3 / 2, §4.5). Running the selector at 10 Hz instead of every frame is fine.
- **Score** (lower is better): `distance + 2.0 m × (blocked line of sight) + 5.0 m × (different floor)`. Check line of sight with a BVH raycast from the sweep to the player's eye. Only consider the nearest sweep's neighbours and their neighbours, plus the 8 nearest by distance (cheap).
- **Hysteresis:** a new sweep replaces an active one only if its score is better by ≥ 0.3 m, so the selection doesn't flicker.
- **Done when:** unit tests confirm (a) standing exactly on sweep k makes k rank #1; (b) walking a straight line between two sweeps causes ≤ 2 changes to the active set; (c) a sweep on the other side of a wall is never #1.

#### P4.3 Depth cube maps + occlusion
- **Goal:** stop the photo from one room being painted through walls into the next.
- **Steps:** for each active sweep, render the mesh once into a 256² `WebGLCubeRenderTarget` (128² on the Low preset), storing **linear distance** from the sweep (not NDC depth) in a half-float colour attachment. If `EXT_color_buffer_half_float` / `EXT_color_buffer_float` isn't available (common on mobile), pack the distance into RGBA8 instead (`packDepthToRGBA` style, with distance / 32 m). Unit-test that the fallback matches the float path to within 1 cm in the 0–20 m range. Cache these in their own small LRU. In the shader: `visible = length(P − S) <= sampleDepth(dir) + bias`, with bias = 0.05 m + 0.02 × distance.
- **Done when:** a test scene with a known doorway (pick it from the data) shows no "photo of the far room on the near wall". Measured as: SSIM between `mode=projection` and `mode=meshtex` from 10 off-sweep positions (halfway between neighbours) improves by ≥ 0.05 over P4.1 with occlusion turned off. The same e2e test with `?depthFormat=rgba8` reaches the same SSIM to within 0.01.
- **Result:** `src/render/depthCubes.js` (+ `shaders/distance.glsl`, `depth.frag.glsl`); projection shader slots carry `panoDepth[i]`, uniform `occlusion`. Doorways = neighbouring sweeps in different `room`s, 1.2–3.5 m apart; camera at the midpoint, selector's N=4 sweeps, equal weights. Mean SSIM vs meshtex: off 0.547 → on 0.686 (+0.139); RGBA8 0.686. Cube render targets are sampled with the plain world direction (no x flip, unlike CubeTextures). Debug: `?occlusion=0`, `__game.projection.showAt(pos, {yaw})`.

#### P4.4 Blending + fallback
- **Goal:** smooth results between sweeps and nothing missing anywhere.
- **Per-fragment weight:** `w_i = visible_i × fade_i × 1 / (ε + |player − S_i|²) × max(0, dot(n_P, normalize(S_i − P)))^0.5`. The `fade_i` term animates 0 → 1 over 300 ms when a sweep becomes active.
- **Fallback:** if `Σw < ε`, use `meshMap`. Mix in the mesh texture only on fragments no sweep can see.
- **Done when:** a 5 s scripted walk between 3 sweeps records frames at 10 fps. No two consecutive frames differ by more than a mean absolute luma delta of 12/255 (no popping), and no frame has a pure-black pixel ratio above 0.5 %. **M2 reached.**
- **Result:** `src/render/blender.js` owns the N slots: newcomers take a free slot once loaded and fade in over 300 ms; leavers fade out and only then free the slot. JS writes `fade × (1/(ε+d²))` (normalised to the strongest slot); the shader multiplies visibility and the facing term (flat normal from `dFdx/dFdy`, turned toward the viewer); the mesh texture enters with the fixed weight `fallbackEps` = 1e-3, so it shows only where Σw ≈ 0. `?mode=projection` without `freeze` blends live while walking (selector at 10 Hz); plain play stays meshtex until P5.2 makes it the default. Walk = 0 → 13 → 77 (first straight same-floor chain into another room), 51 frames, 9 sweeps blended. **Metric note:** the raw consecutive-frame delta can't meet 12/255 for any renderer: walking alone moves 20–40/255 per frame (measured with the mesh texture on the same walk). So the test measures **pop** = frame f−1's blend vs frame f's blend at frame f's pose: 2.35/255 (equal weights without fades, the P4.3 setup, gives 8.6 → threshold tightened to 6), and **excess** = raw delta minus the meshtex delta: 10.0/255 ≤ 12 (raw max 35.9). Max black 0.028 %.

#### P4.5 Resolution streaming
- **Goal:** sharp up close within the memory budget.
- **Steps:** load every active sweep at 1k first and upgrade the #1 sweep to 2k. Downgrade or evict on budget pressure. Prefetch the 1k cubes of the #1 sweep's neighbours when idle.
- **Done when:** a 60 s scripted tour through 20 sweeps keeps `stats().textureBytes ≤ budget` the whole time, ends with zero un-disposed textures (`renderer.info.memory.textures` returns to its baseline), and the #1 sweep reaches 2k within 1.5 s of arrival on the local dev server. Run the same tour on the `@mobile` project with `?quality=low`: textures stay ≤ 75 MB, no 2k request is ever made, and the WebGL context is never lost (`webglcontextlost` never fires).

- **Follow-up (landed with the P5.1 PR):** in CI the 2k latency was 2.3–3.6 s (passed once at 1470 ms). Cause: under software GL every frame's compositor commit does a `ReadPixels` that waits for the GPU (~50–100 ms per frame, since the whole house was drawn with no culling), so the main thread was blocked about 80% of the tour. Each tile also needed three main-thread turns (fetch, body, decode), each queued behind a frame. Fixes: tiles are fetched and decoded in a worker (`sweeps/tileWorker.js`, bitmaps sent back in batches), and the house mesh is split into 3 m chunks per floor (`render/chunks.js`, `CONFIG.render.chunkM`) so frustum culling works. Locally with 2 of 4 CPUs busy: max 2255 → 942 ms, median 1030 → 140 ms.

---

### Phase 5 — Polish and ship (🚀 M3)

| ID | Task | Done when |
|----|------|-----------|
| P5.1 | **Dropped (human decision):** no HUD, minimap or help overlay. A built version cost enough per frame under software GL to push P4.5's 2k-upgrade latency past 1.5 s in CI; the human decided the game doesn't need it. Nothing to build; later tasks must not assume a HUD exists | — |
| P5.2 | Settings panel (look sensitivity for mouse / touch, FOV 60–100, eye height 1.32/1.6, gyro on/off + smoothing, quality Low/Med/High → budget + N) saved in `localStorage` (try/catch). **Automatic preset:** touch device or `deviceMemory ≤ 4` → Low. iPad / no dedicated GPU (`WEBGL_debug_renderer_info` hint) → Medium. Otherwise High. A `?quality=` param overrides it | unit: settings round-trip and preset detection for a table of fake user agents / GPU strings; e2e: changing FOV changes the projection matrix; `@mobile` starts on Low |
| P5.3 | *(Superseded after P5.5: the build now goes to the repo root, the Matterport viewer is gone and `/play/` redirects to `/`; the size check covers the build files at the root.)* `npm run build` → `/play/` (commit the build output; Pages has no build step). Add a "▶ Walk around in 3D" link to the README. Leave the root `index.html` redirect alone, since it redirects instantly and a link there would never be seen. Going live happens when this PR auto-merges into `main` (§0.1). Pages serves the repo root over HTTPS, which the gyro and service worker require | `play/index.html` loads from a static server rooted at the repo (`npx http-server .`) with no 404s in the console, on both projects; the `play/` folder is < 20 MB |
| P5.5 | **Installable web app** (card below) | see card |
| P5.4 | *(optional)* `tools/bake-atlas.mjs`: render the projection into a new 8k texture atlas over the mesh UVs, offline, using headless Chromium. Provide a `?quality=baked` mode for weak GPUs and older phones | SSIM of baked vs live projection at 10 sweeps ≥ 0.8 |

#### P5.5 Installable web app (PWA)
- **Goal:** "Add to Home Screen" on Android and iOS opens the game full-screen, like a native app, with a proper icon and name.
- **Steps:**
  1. **Icons:** `tools/make-icons.mjs` (sharp) crops the tour thumbnail `my.matterport.com/api/v1/player/models/BGMifUnvLxQ/thumb` (2560×1440 WebP) to a square and writes `icons/icon-192.png`, `icon-512.png`, `icon-maskable-512.png` (content inside the central 80 % safe zone, solid background) and `apple-touch-icon-180.png`. The output must be byte-identical when rerun.
  2. **`manifest.webmanifest`:** `name` "8800 Blue Lick — Walkthrough", `short_name` "Blue Lick", `start_url: "./"`, `scope: "./"`, `display: "fullscreen"` with `display_override: ["fullscreen", "standalone"]`, `orientation: "any"`, `background_color` / `theme_color` (dark), plus all icons with `purpose`. Link it from `index.html`.
  3. **iOS tags** (iOS ignores parts of the manifest): `<link rel="apple-touch-icon">`, `<meta name="apple-mobile-web-app-capable" content="yes">`, `<meta name="mobile-web-app-capable" content="yes">`, `<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">`, `<meta name="apple-mobile-web-app-title" content="Blue Lick">`, `theme-color`.
  4. **Service worker (`src/sw.js`, hand-written, no Workbox needed):**
     - *Emitting:* the `vite-plugins/emitSW.js` plugin uses the `generateBundle` hook to write `play/sw.js` **unhashed**, with the list of hashed bundle files and a build version injected. Register it only in production builds (`import.meta.env.PROD`). Never register it in dev, where a stale SW would mask code changes.
     - *Precache* the app shell: the built JS/CSS/HTML, `house.gltf`/`.bin`, `sweeps.json`, `calibration.json`, the icons and the low-res mesh textures. That's about 10 MB.
     - *Runtime cache* (cache-first) for panorama tiles and high-res mesh textures under `../cdn-1.matterport.com/`, capped at a **number of entries** (about 3000 tiles, roughly 150 MB) with oldest-first eviction. A SW controls requests from its pages even when the URL is outside its scope, so the tile cache works from `/play/`.
     - **Never** precache all the panoramas (811 MB).
     - Versioned cache names. On `activate`, delete old caches. `skipWaiting` only after the user taps "Update available → Reload".
  5. **Install UI:** on Android/Chromium, catch `beforeinstallprompt` and show an "Install" button in the menu. On iOS Safari (not already standalone: `navigator.standalone !== true`), show a one-time hint: "Tap Share → Add to Home Screen". Hide all install UI when running from the home screen (`matchMedia('(display-mode: standalone), (display-mode: fullscreen)')`).
  6. **When running installed:** request fullscreen on the start tap where supported (Android). Make sure the "Tap to start" overlay still asks for gyro permission (iOS asks again for each home-screen app).
- **Done when (e2e against the production build from `npx http-server .`):**
  - The manifest is fetched and parsed. Required fields are present. Every icon URL returns 200 with the declared size (read with pngjs). There's at least one `maskable` icon.
  - `navigator.serviceWorker.ready` resolves and `navigator.serviceWorker.controller` is set after one reload.
  - **Offline shell:** after one online visit to sweep 0, `context.setOffline(true)` + reload still renders the game (non-black canvas ≥ 0.9) at sweep 0. Tiles for visited sweeps come from the cache.
  - The tile cache never grows past its entry cap during a 30-sweep scripted tour.
  - Deploying a new build with a changed version shows the "Update available" toast and doesn't reload by itself.
  - `@mobile`: emulating `display-mode: standalone` hides all install UI. A Safari iOS user agent without standalone shows the Add-to-Home-Screen hint exactly once.
  - *(Lighthouse removed its PWA category in v12, so these checks replace it.)*

---

## 7. Verification harness

Agents can't play the game, so the game has to be **observable** through URL parameters, a JS API
and screenshots.

```mermaid
flowchart LR
  A[Agent] -->|npm run check| T[vitest + Playwright<br/>desktop + mobile projects]
  T -->|URL params<br/>cam, yaw, mode, sweep, freeze, gyro=fake| G[game in headless Chromium<br/>SwiftShader WebGL]
  T -->|CDP touch events<br/>synthetic deviceorientation| G
  G -->|window.__game.stats| T
  G -->|PNG frames| T
  T -->|SSIM / luma / non-black metrics| R{thresholds}
  R -- pass --> OK[open PR → CI → auto-merge]
  R -- fail --> I[agent opens PNGs in test-results/<br/>and iterates]
```

**Render modes** (`?mode=`):

| mode | Shows | Used for |
|------|-------|----------|
| `meshtex` | Mesh with baked texture, unlit | Ground truth in world space (calibration, regressions) |
| `skybox` | Raw cube map of `sweep` drawn as a skybox | Ground truth for the photo at the sweep centre |
| `projection` | The game's real material | What we ship |
| `depth` | Depth cube of `sweep` as greyscale | Debugging occlusion |
| `normals` | Normals as RGB | Debugging geometry |
| `weights` | Per-fragment sweep weights, false-coloured | Debugging blending |

**Extra URL params for input and fallback testing:** `?gyro=fake` (no permission step; accept synthetic events),
`?input=touch|desktop` (force the input mode regardless of device), `?quality=low|medium|high`,
`?depthFormat=rgba8` (force the mobile depth fallback).

**Commands:** while iterating, `npm run check:quick -- <taskId>` runs only that task's tests. Before
committing, `npm run check` runs everything. Both use `--reporter=line`. Pipe long output through
`tail -40` rather than reading it all.

**Rules**
- Untagged e2e tests run on **both** the `desktop` and `mobile` projects. A feature that touches input, HUD or layout isn't done until it passes on both.
- Every task adds at least one automated check. Thresholds live in `game/test/thresholds.json`, never inline, and **may only be tightened**.
- Screenshots used in assertions are 640×480 at `deviceScaleFactor: 1`, with `freeze=1`.
- Before marking a task done, the agent opens at least one of its screenshots and looks at it.

---

## 8. Risks and fallbacks

| Risk | Signal | Fallback |
|------|--------|----------|
| Cube-face convention can't be found | P3.3 SSIM gap < 0.15 | Read `showcase.js` ~48270 to see how `pano0Matrix` is built and replicate it exactly; widen the candidate set |
| Mesh is too rough for collision (holes, spikes) | P2.2 tests fail at specific spots | Generate a simplified collision mesh: voxelise at 5 cm, then marching cubes, then decimate. Keep render and collision meshes separate |
| SwiftShader too slow for e2e tests | Tests > 10 min | Lower the test resolution to 320×240, set N = 2 in tests, render a single frame per assertion |
| GPU memory on laptops / phones | WebGL context lost; iOS reloads the tab | Low preset (75 MB, N = 2, 1k only). On `webglcontextlost`, drop one preset level and restore the session at the same position. P5.4 baked mode as a last resort |
| Gyro permission denied or no gyro | No `deviceorientation` events within 1 s | Drag-to-look fallback plus a toast; the gyro toggle is shown greyed out |
| Gyro drift / sudden jumps | View slowly rotates or snaps | Use relative `deviceorientation` (not absolute/compass), slerp smoothing, drag to re-centre `yawOffset` |
| CI stalls under software GL (SwiftShader) | `newContext` / screenshot timeouts, missed 1 s budgets right after `ready` | `ready` only after every texture is uploaded (`initTexture` + `compileAsync`) and a frame is presented; render only when the view changes (gyro included); input-only e2e may run at `deviceScaleFactor: 1` |
| Emulated touch/gyro passes but real phones misbehave | Bug reports from real devices | Optional human device check (Appendix A). Add a regression e2e test for every real-device bug |
| Service worker serves a stale build | Old version after deploy | Versioned caches, an "Update available" toast, and network-first for `index.html` |
| Cache fills phone storage | `QuotaExceededError` | Entry cap on the tile cache. Catch quota errors and clear the tile cache (never the shell) |
| Projection smears far from sweeps | Visible stretching in big rooms | Raise weight falloff; lower eye height towards 1.32 m; P5.4 baked mode |
| Repo size | Generated data > 20 MB | Never copy archive images; reference them by URL. KTX2 only if it replaces something |
| GitHub Pages site limit (1 GB published) | The archive is already ~0.8 GB | The game adds < 20 MB (checked in P5.3). Never duplicate the tiles |
| Pages' default Jekyll build skips any path segment ending in `~`, i.e. all of `cdn-1…/assets/~/` (found after P5.3 went live: every texture and tile 404'd) | Certain without the fix | Root `.nojekyll` (committed, checked by the P5.3 e2e test). Never remove it |
| Two sessions pick the same task, or PRs conflict on the status board | Duplicate PRs; "branch out of date" | Sequential by default; explicit task IDs for parallel runs (§0.1). On conflict: merge `origin/main` into the task branch, re-run checks, push |
| A PR's CI fails after the session ended | Open PR that isn't merging | The next session fixes open PRs before starting new work (CLAUDE.md step 1) |
| A cheaper model ships subtly wrong work | Later tasks fail on earlier output | Acceptance checks are the guard. The later task marks itself `blocked` naming the earlier task, and that task is redone one model tier up |

---

## 9. Reference: data formats

### 9.1 DAM protobuf schema
Reconstructed from `showcase.js` ~125959–126140. Field numbers are exact.

```proto
message binary_mesh {
  repeated chunk_simple    chunk           = 1;
  repeated chunk_quantized quantized_chunk = 2;
}
message vertices_simple  { repeated float xyz = 1 [packed]; repeated float uv = 2 [packed]; }
message faces_simple     { repeated uint32 faces = 1 [packed]; }          // varint
message chunk_simple {
  vertices_simple vertices      = 1;
  faces_simple    faces         = 2;
  string          chunk_name    = 3;
  string          material_name = 4;
}
message vertices_quantized {
  float  quantization = 1;
  repeated float  translation = 2 [packed];
  repeated sint32 x = 3 [packed]; repeated sint32 y = 4 [packed]; repeated sint32 z = 5 [packed];
}
message uv_quantized {
  string name = 1; float quantization = 2;
  repeated sint32 u = 3 [packed]; repeated sint32 v = 4 [packed];
}
message faces_compressed { repeated sint32 faces = 1 [packed]; }  // defined but unused by chunk_quantized
message chunk_quantized {
  string             chunk_name    = 1;
  string             material_name = 2;
  vertices_quantized vertices      = 3;
  repeated uv_quantized uvs        = 4;
  faces_simple       faces         = 5;
}
```

The file starts `0a de 8c 01 0a d2 71 …`: field 1 (`chunk`, simple), so expect `chunk_simple`.

### 9.2 Material → texture mapping
*P1.1, corrected in P3.3.* Each chunk's `material_name` is a file name (`<prefix>_NNN.jpg`, NNN = 000…012, 13 materials).
In `texture_jpg_high/`, that file is **not the whole texture**: it is tile 0 of a 512 px tile pyramid for the material's
atlas. Suffixes `''`, `.1`, `.2`, `.3` = the 1024 px level (2 × 2 tiles); `.4` … `.19` = the 2048 px level (4 × 4 tiles).
Both levels are column-major: tile k sits at column ⌊k / n⌋, row k mod n. (Found by matching every tile against the whole
atlas in `texture_jpg_low/`: errors 1.5–7.6 / 255 vs ~50 for unrelated images.) `texture_jpg_low/<name>.jpg` and
`<name>.1.jpg` are the whole atlas at 256 and 512 px.
DAM UVs have V up from the bottom (Matterport loads textures with three.js' default `flipY`), so `dam2gltf` writes
`1 − v`. Check: `tools/lib/uv-continuity.mjs` (texture-seam colour error 24.7 vs 63.4 with V mirrored).
`house.gltf` images point at `../../<archive>/<prefix>_texture_jpg_low/<name>.1.jpg` (correct on its own), and each
material's `extras.atlas` lists the `1k` / `2k` tiles; `game/src/render/meshAtlas.js` assembles them at runtime
(desktop 2k ≈ 13 × 16 MB GPU; phones keep the 512 px atlases ≈ 13 × 1 MB, `CONFIG.meshTexture`).
Mesh facts: 115,743 triangles (not ~50k as the file name suggests); UVs unquantized floats; only simple chunks.

### 9.3 Tile naming
`tiles/<sweepUuidNoDashes>/<res>_face<f>_<x>_<y>.jpg`, with `res ∈ {512, 1k, 2k}` and 512 px tiles.
`face ∈ 0..5`. The mapping to ±X/±Y/±Z is decided by P3.3 and stored in `calibration.json` (`faceMap`). Within a face,
tile `x` is the column and `y` the row, no flips (`tileOrder`, seam ratio 0.156).

### 9.4 Glossary
- **Sweep**: one scanner position, which gives one 360° panorama.
- **Projection mapping**: colouring the mesh by casting a sweep's panorama onto it from the sweep's position.
- **Active set**: the N sweeps currently bound to the shader.
- **BVH**: bounding volume hierarchy, which makes raycasts and collision against ~115k triangles fast.
- **Intent**: an input-agnostic request from the player (move vector, run, look delta, absolute orientation) produced by any input source.
- **PWA**: progressive web app, a website with a manifest and service worker that can be installed to the home screen and run full-screen and offline.

---

## Appendix A — Optional human device check (non-blocking)

Agents verify everything through emulation. If a human has 5 minutes and a phone after M1 and M3,
open `https://<pages-url>/` and tick these off. File any failure as an issue with a screenshot,
and the next agent turns it into an e2e regression test.

- [ ] iPhone (Safari): "Tap to start" asks for motion permission; turning the phone turns the view; joystick walks
- [ ] Android (Chrome): gyro works without a prompt; the Install button appears; the installed app opens full-screen
- [ ] Rotate portrait ↔ landscape mid-walk: the view stays upright and the joystick stays bottom-centre
- [ ] Two thumbs: walk and drag-look at the same time
- [ ] Installed app, airplane mode: opens and shows already-visited rooms
