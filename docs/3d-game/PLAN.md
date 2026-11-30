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

## 1. Status board

Agents update this table in the same commit that finishes a task.
Status values: `todo` · `in progress` · `done` · `blocked (reason)`

| ID | Task | Status |
|----|------|--------|
| P0.1 | Scaffold `game/` (Vite + three.js) and `tools/` | todo |
| P0.2 | Verification harness (Playwright desktop + mobile projects, screenshots, `npm test`) | todo |
| P1.1 | DAM decoder → `house.gltf` | todo |
| P1.2 | Mesh sanity tests against sweep data | todo |
| P1.3 | Textured mesh viewer with an orbit camera | todo |
| P2.1 | Input layer + desktop controls (pointer-lock look, WASD; no collision) | todo |
| P2.2 | Capsule collision, gravity, steps (BVH) | todo |
| P2.3 | Spawn point, respawn, floor-fall guard | todo |
| P2.4 | Touch controls: bottom-centre joystick + drag-to-look | todo |
| P2.5 | Gyro look (DeviceOrientation) + iOS permission flow | todo |
| P3.1 | Sweep manifest (`sweeps.json`) | todo |
| P3.2 | Runtime cube-map tile loader + LRU cache | todo |
| P3.3 | Orientation calibration (automated search) | todo |
| P4.1 | Single-sweep projection material | todo |
| P4.2 | Sweep selection (choose the best N each frame) | todo |
| P4.3 | Depth cube maps + occlusion test | todo |
| P4.4 | Multi-sweep blending + fallback to mesh texture | todo |
| P4.5 | Resolution streaming (1k → 2k) + memory budget | todo |
| P5.1 | HUD: minimap, floor indicator, help overlay | todo |
| P5.2 | Settings + device-aware quality presets (mobile defaults to Low) | todo |
| P5.3 | Production build + GitHub Pages deploy at `/play/` | todo |
| P5.5 | Installable web app: manifest, icons, service worker, install prompt | todo |
| P5.4 | *(optional)* Offline bake fallback (single high-res atlas) | todo |

```mermaid
flowchart LR
  P01[P0.1 Scaffold] --> P02[P0.2 Harness]
  P02 --> P11[P1.1 DAM → glTF]
  P11 --> P12[P1.2 Mesh tests]
  P11 --> P13[P1.3 Viewer]
  P13 --> P21[P2.1 FPS controls]
  P21 --> P22[P2.2 Collision]
  P22 --> P23[P2.3 Spawn/guard]
  P21 --> P24[P2.4 Touch joystick]
  P24 --> P25[P2.5 Gyro look]
  P02 --> P31[P3.1 Manifest]
  P31 --> P32[P3.2 Tile loader]
  P32 --> P33[P3.3 Orientation calib]
  P13 --> P33
  P33 --> P41[P4.1 Single-sweep projection]
  P41 --> P42[P4.2 Sweep selection]
  P42 --> P43[P4.3 Occlusion]
  P43 --> P44[P4.4 Blending]
  P44 --> P45[P4.5 Streaming]
  P23 --> P5[P5.1–P5.3 Polish + deploy]
  P25 --> P5
  P45 --> P5
  P5 --> P55[P5.5 Installable PWA]

  classDef m1 fill:#dff5e1,stroke:#2e7d32;
  classDef m2 fill:#e3f0ff,stroke:#1565c0;
  class P21,P22,P23,P24,P25 m1;
  class P41,P42,P43,P44,P45 m2;
```

**Milestones**

| Milestone | Reached after | What you get |
|-----------|---------------|--------------|
| 🟢 **M1 — Walkable** | P2.5 | Walk around the real house geometry with the blurry baked texture, on desktop and on a phone. |
| 🔵 **M2 — Photoreal** | P4.4 | Panorama photos projected onto the walls as you walk. |
| 🚀 **M3 — Shipped** | P5.5 | Live on GitHub Pages next to the existing archive, installable on phones. |

---

## 2. What we already have

Everything needed is already in the repo. No modelling and no new downloads.

| Asset | Path (under `cdn-1.matterport.com/models/709b8dd7998744d1aff8be33291d4854/assets/~/`) | Notes |
|-------|------|-------|
| Mesh | `da1a5ccd99d044f586788232864f0004_50k.dam` | 3.9 MB, ~50k triangles, protobuf. Schema below. |
| Mesh textures (high) | `…_50k_texture_jpg_high/*.jpg` | 260 files, baked onto the mesh UVs. Blurry but correct in world space. |
| Mesh textures (low) | `…_50k_texture_jpg_low/*.jpg` | 26 files. |
| Panorama tiles | `tiles/<sweepUuidNoDashes>/{512,1k,2k}_face{0-5}_{x}_{y}.jpg` | 171 sweeps × 126 tiles. A 512 px tile grid: 1×1 at 512, 2×2 at 1k, 4×4 at 2k. |
| Sweep poses | `my.matterport.com/api/v2/models/BGMifUnvLxQ/sweeps` | JSON array of 171 entries: `position`, `floor_position`, `rotation` (quaternion), `floor_index`, `neighbors`, `alignment_type`. |
| Reference code | `static.matterport.com/showcase/3.1.10.4-0-ga56ce8cdd/js/showcase.js` | Matterport's own decoder and shaders. Line numbers below. |

**Measured facts (all checked against the files)**

- Tile folder name = `sweep_uuid` with the dashes removed. All 171 match.
- **Z is up.** Median camera height above the floor is **1.32 m**. Floor 0 is at z ≈ 0.00 and floor 1 at z ≈ 2.92.
- Floor 0 has 104 sweeps and floor 1 has 67. 163 are `aligned` and 8 are `unaligned` (those 8 get excluded).
- Sweep extents: x −19.5…11.9, y −6.8…15.8, z 1.3…4.7 (metres).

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
**P3.3** finds it automatically and saves it to `calibration.json`.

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
| High | Desktop with a dedicated GPU | 4 | 1 × 2k + 5 × 1k | ~225 MB | 256², half-float |
| Medium | Other desktops, iPad | 3 | 1 × 2k + 3 × 1k | ~175 MB | 256², half-float |
| Low | **Phones** | 2 | 3 × 1k (no 2k) | **~75 MB** | 128², RGBA8-packed |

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
├── docs/3d-game/PLAN.md          ← this file
├── index.html                    ← existing redirect (unchanged)
├── my.matterport.com/ …          ← existing archive (READ-ONLY)
├── cdn-1.matterport.com/ …       ← existing archive (READ-ONLY)
├── static.matterport.com/ …      ← existing archive (READ-ONLY)
├── tools/                        ← offline pipeline (Node 22, ESM)
│   ├── package.json
│   ├── lib/paths.mjs             ← single source of truth for archive paths
│   ├── lib/protobuf-reader.mjs   ← minimal varint/packed reader (no deps)
│   ├── dam2gltf.mjs
│   ├── build-manifest.mjs
│   ├── calibrate-orientation.mjs
│   └── test/*.test.mjs           ← node:test
├── game/                         ← runtime app (Vite + three.js)
│   ├── package.json
│   ├── vite.config.js            ← base: './', outDir: '../play'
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
│   ├── src/sw.js                 ← service worker (built to play/sw.js)
│   └── test/
│       ├── unit/*.test.js        ← vitest
│       └── e2e/*.spec.js         ← Playwright (screenshots + metrics)
└── play/                         ← production build output (P5.3), served by Pages
```

Archive files are referenced at runtime through relative URLs (`../cdn-1.matterport.com/…`). That
works both from Vite's dev server (configure `server.fs.allow: ['..']`) and from GitHub Pages, which
serves the repo root.

---

## 6. Phases and tasks

Each task card has the same shape: **Goal · Inputs · Outputs · Steps · Done when**.
"Done when" items are the acceptance criteria. Every one must be checkable by a command or a
screenshot assertion in the harness (section 7).

---

### Phase 0 — Foundations

#### P0.1 Scaffold
- **Goal:** empty but runnable `game/` and `tools/` projects.
- **Outputs:** `game/package.json` (three, three-mesh-bvh, vite, vitest, @playwright/test), `tools/package.json`, `vite.config.js`, a `game/index.html` that renders a spinning cube, and `.gitignore` entries for `node_modules/` and `test-results/`.
- **Steps:**
  1. `npm create vite@latest`-style layout by hand (vanilla JS, no framework). Pin exact versions.
  2. `vite.config.js`: `base: './'`, `build.outDir: '../play'`, `server.fs.allow: ['..']`.
  3. Add npm scripts: `dev`, `build`, `test` (vitest), `test:e2e` (playwright), `check` (= test + test:e2e).
- **Done when:** `cd game && npm ci && npm run build` succeeds, and the e2e smoke test sees a non-black canvas.

#### P0.2 Verification harness
- **Goal:** let agents *see* the game and assert on it without a human.
- **Outputs:** `game/src/debug.js`, `game/test/e2e/helpers.js`, `game/test/e2e/smoke.spec.js`.
- **Steps:**
  1. `debug.js` reads URL params: `?cam=x,y,z&yaw=deg&pitch=deg&fov=deg&mode=<meshtex|projection|skybox|depth|normals>&sweep=<index>&freeze=1&w=640&h=480`. `freeze=1` disables input and animation so frames are deterministic.
  2. Expose `window.__game = { ready: Promise, stats(), setCamera(), getPlayer(), teleportToSweep(i) }`.
  3. Helpers: `shot(page, params) → PNG buffer`, `ssim(a, b)`, `meanLuma(png)`, `nonBlackRatio(png)`. Use `pngjs` + `ssim.js` or `pixelmatch`.
  4. Playwright config with **two projects**, both Chromium with `--use-gl=angle --use-angle=swiftshader` and trace off. (Chromium is pre-installed in the cloud environment; don't run `playwright install`.)
     - `desktop`: 1280×720, `deviceScaleFactor: 1`.
     - `mobile`: `devices['Pixel 7']` (`hasTouch`, `isMobile`, real DPR) plus a landscape variant. Tests can be tagged `@desktop` / `@mobile`. Untagged tests run on both.
  5. Mobile helpers:
     - `touch(page, points[])`: multi-touch start/move/end through CDP `Input.dispatchTouchEvent`. `page.touchscreen` only does taps.
     - `gyro(page, {alpha, beta, gamma}, screenAngle=0)`: dispatches synthetic `deviceorientation` events. A debug param `?gyro=fake` makes `gyro.js` skip the permission step and accept these events.
  6. Save every screenshot to `game/test-results/<project>/` (gitignored) so an agent can open them with its image reader.
- **Done when:** `npm run test:e2e` passes the smoke test on both projects and writes `desktop/smoke.png` and `mobile/smoke.png`.

---

### Phase 1 — Geometry

#### P1.1 DAM decoder → glTF
- **Goal:** convert `50k.dam` into `game/public/data/house.gltf` + `house.bin`.
- **Inputs:** the `.dam` file; schema in §9.1; reference reader at `showcase.js` ~125959.
- **Steps:**
  1. `tools/lib/protobuf-reader.mjs`: varint, zigzag svarint, fixed32 float, length-delimited, packed float / varint / svarint. ~100 lines, no dependencies.
  2. Decode `binary_mesh` → `chunk[]` (simple) and `quantized_chunk[]`. Support both even if the file only uses one, and log which one it uses.
  3. Quantized: `pos = translation + quantization * int`. UVs: `uv = quantization * int` (check against `showcase.js`).
  4. Convert positions Z-up → Y-up (§4.1). Fix triangle winding if the conversion mirrors anything (it shouldn't: it's a pure rotation).
  5. Group chunks by `material_name`, one glTF primitive per material. Map each `material_name` to its texture JPG in `texture_jpg_high/` and write the image `uri` as a **relative path into the archive** (don't copy the JPGs). Write the mapping rule you found into §9.2 of this plan.
  6. Compute normals. Write the vertex count, triangle count and bounding box to stdout as JSON.
- **Outputs:** `house.gltf`, `house.bin`, `tools/out/dam-report.json`.
- **Done when:** `node tools/dam2gltf.mjs` is idempotent (byte-identical output on rerun); the glTF passes `gltf-validator` with 0 errors; the triangle count is within 40k–60k.

#### P1.2 Mesh sanity tests
- **Goal:** prove the mesh and the sweep poses share one coordinate frame.
- **Steps (node:test, using three.js + three-mesh-bvh in Node):**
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
- **Done when:** a unit test feeds scripted **intents** into the mixer (move = (0,1) for 1 s at 60 fps) and asserts the displacement is 1.6 ± 0.1 m in the facing direction. A unit test confirms that `move` with yaw = 90° moves along the expected world axis. The `@desktop` e2e test simulates key presses and sees the camera position change.

#### P2.2 Collision
- **Goal:** no walking through walls; gravity works; stairs work.
- **Steps:** build a `MeshBVH` over the merged geometry. Do a capsule-vs-BVH sweep (follow the three-mesh-bvh "character movement" example): radius 0.25 m, height 1.5 m, step-up 0.30 m, gravity 9.8 m/s², max slope 50°. Run sub-steps if the move per frame exceeds the radius.
- **Done when:** unit tests confirm (a) walking into a known wall for 3 s ends no further than 0.3 m from the wall; (b) the player standing at sweep 0's floor point stays put for 5 s; (c) a scripted walk up the staircase changes `floor_index` from 0 to 1. **Find the staircase from the data**: neighbouring sweeps with different `floor_index`. Record the sweep pair used in the test file.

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
  - Holding the knob at the top edge for 1 s moves the player 3.2 ± 0.3 m forward (run). Holding it at half deflection moves them about 1.6 m.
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
  2. Map face index → three.js cube face using `calibration.json` (P3.3). Until that file exists, use the identity mapping.
  3. LRU cache keyed by `(sweep, res)` with a byte budget (default 225 MB, §4.5). Call `dispose()` on eviction. Deduplicate concurrent requests. Use `AbortController` for requests the selector no longer needs.
  4. A `tools/stitch-debug.mjs` script (using sharp) writes stitched faces / an equirectangular PNG for one sweep, **for debugging only**.
- **Done when:** unit tests check LRU eviction order and the byte accounting. An e2e test loads 10 sweeps in sequence, asserts `stats().textureBytes ≤ budget`, and `mode=skybox&sweep=0` renders a screenshot with `nonBlackRatio > 0.95`.

#### P3.3 Orientation calibration (automated)
- **Goal:** find, by search rather than guesswork, the transform from a world direction to a cube-map lookup direction.
- **Why automated:** the baked mesh texture (P1.3) is already correct in world space. The correct
  projection convention is whichever one makes `mode=projection` look most like `mode=meshtex`.
- **Steps:**
  1. Candidate set: the 6 face permutations implied by Matterport's face order (try face0 = +Y up and face5 = −Y down first), × 4 yaw rotations about Y, × mirror on/off for X, × quaternion vs inverse-quaternion. That's 48–192 candidates in total.
  2. For 5 well-spread sweeps × 4 yaws, render `mode=projection&sweep=i` (single sweep, no occlusion) and `mode=meshtex` from the sweep position at 320×240. Score each candidate by mean SSIM.
  3. Write the winner to `calibration.json` with its score and the runner-up's score.
- **Done when:** the winner's mean SSIM is ≥ 0.15 above the runner-up's and ≥ 0.5 absolute. Save side-by-side images of winner vs meshtex in `test-results/calibration/`. If the gap is smaller, record the result as **blocked** with the scores. Don't guess.

---

### Phase 4 — Photoreal (🔵 M2)

#### P4.1 Single-sweep projection material
- **Goal:** a `ShaderMaterial` that projects one sweep onto the mesh. Port the idea of Matterport's shader (`showcase.js` ~125946/125948), not its code.
- **Uniforms:** `panoMap[0]`, `panoPos[0]`, `panoMat[0]` (world → sweep-local, including calibration), `meshMap`.
- **Done when:** from each of the 5 calibration sweeps, `mode=projection` vs `mode=skybox` (the raw panorama at the same pose) has SSIM ≥ 0.85. This proves the projection is exact at the sweep centre.

#### P4.2 Sweep selection
- **Goal:** each frame, choose up to **N = 4** active sweeps for the player's position.
- **Score** (lower is better): `distance + 2.0 m × (blocked line of sight) + 5.0 m × (different floor)`. Check line of sight with a BVH raycast from the sweep to the player's eye. Only consider the nearest sweep's neighbours and their neighbours, plus the 8 nearest by distance (cheap).
- **Hysteresis:** a new sweep replaces an active one only if its score is better by ≥ 0.3 m, so the selection doesn't flicker.
- **Done when:** unit tests confirm (a) standing exactly on sweep k makes k rank #1; (b) walking a straight line between two sweeps causes ≤ 2 changes to the active set; (c) a sweep on the other side of a wall is never #1.

#### P4.3 Depth cube maps + occlusion
- **Goal:** stop the photo from one room being painted through walls into the next.
- **Steps:** for each active sweep, render the mesh once into a 256² `WebGLCubeRenderTarget` (128² on the Low preset), storing **linear distance** from the sweep (not NDC depth) in a half-float colour attachment. If `EXT_color_buffer_half_float` / `EXT_color_buffer_float` isn't available (common on mobile), pack the distance into RGBA8 instead (`packDepthToRGBA` style, with distance / 32 m). Unit-test that the fallback matches the float path to within 1 cm in the 0–20 m range. Cache these in their own small LRU. In the shader: `visible = length(P − S) <= sampleDepth(dir) + bias`, with bias = 0.05 m + 0.02 × distance.
- **Done when:** a test scene with a known doorway (pick it from the data) shows no "photo of the far room on the near wall". Measured as: SSIM between `mode=projection` and `mode=meshtex` from 10 off-sweep positions (halfway between neighbours) improves by ≥ 0.05 over P4.1 with occlusion turned off.

#### P4.4 Blending + fallback
- **Goal:** smooth results between sweeps and nothing missing anywhere.
- **Per-fragment weight:** `w_i = visible_i × fade_i × 1 / (ε + |player − S_i|²) × max(0, dot(n_P, normalize(S_i − P)))^0.5`. The `fade_i` term animates 0 → 1 over 300 ms when a sweep becomes active.
- **Fallback:** if `Σw < ε`, use `meshMap`. Mix in the mesh texture only on fragments no sweep can see.
- **Done when:** a 5 s scripted walk between 3 sweeps records frames at 10 fps. No two consecutive frames differ by more than a mean absolute luma delta of 12/255 (no popping), and no frame has a pure-black pixel ratio above 0.5 %. **M2 reached.**

#### P4.5 Resolution streaming
- **Goal:** sharp up close within the memory budget.
- **Steps:** load every active sweep at 1k first and upgrade the #1 sweep to 2k. Downgrade or evict on budget pressure. Prefetch the 1k cubes of the #1 sweep's neighbours when idle.
- **Done when:** a 60 s scripted tour through 20 sweeps keeps `stats().textureBytes ≤ budget` the whole time, ends with zero un-disposed textures (`renderer.info.memory.textures` returns to its baseline), and the #1 sweep reaches 2k within 1.5 s of arrival on the local dev server. Run the same tour on the `@mobile` project with `?quality=low`: textures stay ≤ 75 MB, no 2k request is ever made, and the WebGL context is never lost (`webglcontextlost` never fires).

---

### Phase 5 — Polish and ship (🚀 M3)

| ID | Task | Done when |
|----|------|-----------|
| P5.1 | HUD: top-down minimap (floor-sliced mesh outline + sweep dots + player arrow), current floor, help text that depends on the device: desktop "click to play / WASD / Shift / R / Esc", touch "joystick to walk / turn phone or drag to look". On phones, the minimap collapses to a small button so it doesn't cover the view, and nothing overlaps the joystick | e2e on both projects: the HUD shows up in screenshots; the minimap arrow moves with the player; `@mobile`: no HUD element's bounding box intersects the joystick's |
| P5.2 | Settings panel (look sensitivity for mouse / touch, FOV 60–100, eye height 1.32/1.6, gyro on/off + smoothing, quality Low/Med/High → budget + N) saved in `localStorage` (try/catch). **Automatic preset:** touch device or `deviceMemory ≤ 4` → Low. iPad / no dedicated GPU (`WEBGL_debug_renderer_info` hint) → Medium. Otherwise High. A `?quality=` param overrides it | unit: settings round-trip and preset detection for a table of fake user agents / GPU strings; e2e: changing FOV changes the projection matrix; `@mobile` starts on Low |
| P5.3 | `npm run build` → `/play/`. Add a "▶ Walk around in 3D" link on the existing redirect page or in the README. Pages serves the repo root over HTTPS, which the gyro and service worker require | `play/index.html` loads from a static server rooted at the repo (`npx http-server .`) with no 404s in the console, on both projects |
| P5.5 | **Installable web app** (card below) | see card |
| P5.4 | *(optional)* `tools/bake-atlas.mjs`: render the projection into a new 8k texture atlas over the mesh UVs, offline, using headless Chromium. Provide a `?quality=baked` mode for weak GPUs and older phones | SSIM of baked vs live projection at 10 sweeps ≥ 0.8 |

#### P5.5 Installable web app (PWA)
- **Goal:** "Add to Home Screen" on Android and iOS opens the game full-screen, like a native app, with a proper icon and name.
- **Steps:**
  1. **Icons:** `tools/make-icons.mjs` (sharp) crops the tour thumbnail `my.matterport.com/api/v1/player/models/BGMifUnvLxQ/thumb` (2560×1440 WebP) to a square and writes `icons/icon-192.png`, `icon-512.png`, `icon-maskable-512.png` (content inside the central 80 % safe zone, solid background) and `apple-touch-icon-180.png`. The output must be byte-identical when rerun.
  2. **`manifest.webmanifest`:** `name` "8800 Blue Lick — Walkthrough", `short_name` "Blue Lick", `start_url: "./"`, `scope: "./"`, `display: "fullscreen"` with `display_override: ["fullscreen", "standalone"]`, `orientation: "any"`, `background_color` / `theme_color` (dark), plus all icons with `purpose`. Link it from `index.html`.
  3. **iOS tags** (iOS ignores parts of the manifest): `<link rel="apple-touch-icon">`, `<meta name="apple-mobile-web-app-capable" content="yes">`, `<meta name="mobile-web-app-capable" content="yes">`, `<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">`, `<meta name="apple-mobile-web-app-title" content="Blue Lick">`, `theme-color`.
  4. **Service worker (`src/sw.js`, hand-written, no Workbox needed):**
     - *Precache* the app shell: the built JS/CSS/HTML (the Vite build writes a hashed file list the SW imports), `house.gltf`/`.bin`, `sweeps.json`, `calibration.json`, the icons and the low-res mesh textures. That's about 10 MB.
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
  R -- pass --> OK[commit + update status board]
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

**Extra URL params for input testing:** `?gyro=fake` (no permission step; accept synthetic events),
`?input=touch|desktop` (force the input mode regardless of device), `?quality=low|medium|high`.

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
| Emulated touch/gyro passes but real phones misbehave | Bug reports from real devices | Optional human device check (Appendix A). Add a regression e2e test for every real-device bug |
| Service worker serves a stale build | Old version after deploy | Versioned caches, an "Update available" toast, and network-first for `index.html` |
| Cache fills phone storage | `QuotaExceededError` | Entry cap on the tile cache. Catch quota errors and clear the tile cache (never the shell) |
| Projection smears far from sweeps | Visible stretching in big rooms | Raise weight falloff; lower eye height towards 1.32 m; P5.4 baked mode |
| Repo size | Generated data > 20 MB | Never copy archive images; reference them by URL. KTX2 only if it replaces something |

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
*To be filled in by P1.1* (e.g. `material_name` "…_000" → `texture_jpg_high/…_50k_000.jpg`; the `.N.jpg` files
are likely sub-tiles or mip levels. Document what they turn out to be).

### 9.3 Tile naming
`tiles/<sweepUuidNoDashes>/<res>_face<f>_<x>_<y>.jpg`, with `res ∈ {512, 1k, 2k}` and 512 px tiles.
`face ∈ 0..5`. The mapping to ±X/±Y/±Z is decided by P3.3 and stored in `calibration.json`.

### 9.4 Glossary
- **Sweep**: one scanner position, which gives one 360° panorama.
- **Projection mapping**: colouring the mesh by casting a sweep's panorama onto it from the sweep's position.
- **Active set**: the N sweeps currently bound to the shader.
- **BVH**: bounding volume hierarchy, which makes raycasts and collision against 50k triangles fast.
- **Intent**: an input-agnostic request from the player (move vector, run, look delta, absolute orientation) produced by any input source.
- **PWA**: progressive web app, a website with a manifest and service worker that can be installed to the home screen and run full-screen and offline.

---

## Appendix A — Optional human device check (non-blocking)

Agents verify everything through emulation. If a human has 5 minutes and a phone after M1 and M3,
open `https://<pages-url>/play/` and tick these off. File any failure as an issue with a screenshot,
and the next agent turns it into an e2e regression test.

- [ ] iPhone (Safari): "Tap to start" asks for motion permission; turning the phone turns the view; joystick walks
- [ ] Android (Chrome): gyro works without a prompt; the Install button appears; the installed app opens full-screen
- [ ] Rotate portrait ↔ landscape mid-walk: the view stays upright and the joystick stays bottom-centre
- [ ] Two thumbs: walk and drag-look at the same time
- [ ] Installed app, airplane mode: opens and shows already-visited rooms
