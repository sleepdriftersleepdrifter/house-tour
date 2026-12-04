// All tunables live here.
export const CONFIG = {
  debug: { defaultWidth: 0, defaultHeight: 0 },
  // Mesh texture atlases (P1.1; O6: one texture array, a layer per atlas) assembled at runtime from the archive's 512 px
  // tiles: '2k' = 13 × 16 MB on the GPU, '1k' = 13 × 4 MB. null = the archive's own 512 px whole atlases (13 × 1 MB):
  // phones / quality=low, so the mesh stays out of the Low preset's ~75 MB panorama budget (P5.2 owns the preset table).
  meshTexture: { low: null, medium: '1k', high: '2k' },
  viewer: { houseUrl: './data/house.json', startPos: [-3.4, 15, -5.6], startTarget: [-3.4, 0, -5.7] },
  input: {
    mouseSensitivity: 0.0022, // rad per pixel
    touchLookDegPerPx: 0.25,
    joystick: { basePx: 120, knobPx: 52, bottomPx: 24, hitPadPx: 24, deadZone: 0.1, runAt: 0.85 },
    // Gyro look (P2.5): smoothing = slerp factor per frame; no event within noEventMs of starting -> drag-to-look fallback;
    // minRenderRad = smallest camera turn that triggers a re-render.
    gyro: { smoothing: 0.35, noEventMs: 1000, storageKey: 'house-tour.gyro', minRenderRad: 2e-5 },
  },
  ui: { toastMs: 8000 },
  // Installable app (P5.5). tileCacheMaxEntries caps the service worker's runtime cache of panorama tiles and high-res
  // mesh textures (~50 KB each, so ~150 MB), evicted oldest first. updateCheckMs = how often an open page asks for a new sw.js.
  pwa: { tileCacheMaxEntries: 3000, updateCheckMs: 3600000, iosHintKey: 'house-tour.iosHintSeen', iosHintMs: 15000 },
  player: {
    // Sweep 2: open floor with a clear run toward -Z (the old spot was inside the staircase).
    spawnsUrl: './data/spawns.json', fallRescueM: 3, // fall guard: feet this far below the lowest floor -> nearest sweep
    // Start in the big top-floor living room: sweep 127 facing startYawDeg (startPos is the pose before spawns.json loads).
    startSweep: 127, startYawDeg: -81,
    startPos: [-14.81, 3.90, -6.95], walkSpeed: 1.6, runSpeed: 3.2, accel: 10, maxDt: 0.05, maxPitchDeg: 89,
    // Player body (P2.2). Feet-up circle, walker.js; the camera sits camera.eyeHeight above the feet.
    radius: 0.25, height: 1.5, stepUp: 0.3, gravity: 9.8, terminalVelocity: 20, maxSlopeDeg: 50,
    floorHeights: [0, 2.92], // floor index = nearest below the midpoint rule (y < 1.46 -> 0)
  },
  // Walkmap (OPTIMIZATION §3.1, built offline by tools/build-walkmap.mjs into data/walkmap.{bin,json}).
  // cellM = grid cell; a span is walkable if its normal is within maxSlopeDeg of up; neighbours connect if |Δh| <= stepM;
  // a span is blocked if geometry fills the body band [clearM, headM] above it; hits closer than mergeM are one surface;
  // a sweep's floor position seeds the flood fill from the span within seedTolM of it.
  // Cleanup (O3): no-floor seams up to crackMaxCells wide and pinholes up to pinholeMaxCells are filled; ramp components sloped stairMinSlopeDeg..stairMaxSlopeDeg rising >= stairMinRiseM, about
  // stairMinWidthM wide, with agreeing directions (stairDirMin) are STAIRS, grown by stairGrowM; blocked specks < minBlockCells are freed, walkable islands without a sweep
  // < minHoleCells dropped; a tripodFreeM disc per sweep and a (player.radius + doorMarginM) corridor along open neighbour
  // lines are kept free; the SDF is clamped at sdfClampM; a sweep is reported ok if its SDF >= radius + sweepSdfMarginM.
  walk: { cellM: 0.05, maxSlopeDeg: 50, stepM: 0.2, clearM: 0.35, headM: 1.8, mergeM: 0.05, seedTolM: 0.15,
    stairMinSlopeDeg: 25, stairMaxSlopeDeg: 60, stairMinRiseM: 0.4, stairMinWidthM: 0.5, stairDirMin: 0.8, stairGrowM: 0.4,
    crackMaxCells: 2, pinholeMaxCells: 4, minBlockCells: 4, minHoleCells: 40, tripodFreeM: 0.35, doorMarginM: 0.02, sdfClampM: 2, sweepSdfMarginM: 0.05,
    // Runtime walker (O4, player/walker.js; the only collision engine since O5).
    // pushIters = SDF push-outs per move; feet height = mean of the height field at the centre and 4 points footprintM away;
    // on the ground the feet follow the floor down by up to snapDownM per substep (more = a fall under gravity); height
    // samples further than heightTolM from the feet's floor are ignored; moves are split into substeps ≤ maxSubstepM; a
    // teleport without room to move goes to the nearest cell of the sweep-connected free region with SDF ≥ r + unstuckMarginM
    // within unstuckSearchM (cost = distance + unstuckUpCost × climb or unstuckDownCost × drop). The walker's circle is player.radius − sdfBiasM: the SDF measures to
    // the obstacle cell's edge, up to a cell before the surface (measured: walls stop 0.28–0.30 m away at the full radius,
    // the capsule 0.24–0.26 m), so the bias keeps the capsule's clearance.
    engine: 'walkmap', sdfBiasM: 0.04, url: './data/walkmap.json', pushIters: 2, footprintM: 0.12, snapDownM: 0.25, heightTolM: 0.3, maxSubstepM: 0.1,
    unstuckSearchM: 3, unstuckMarginM: 0.02, unstuckUpCost: 10, unstuckDownCost: 1 },
  // Panorama tiles (P3.2). baseUrl is relative to the page: the archive sits next to the build at the site root (and at the
  // dev server root). './' not '../': on a Pages project site '../' would leave /<repo>/.
  sweepsUrl: './data/sweeps.json',
  calibrationUrl: './data/calibration.json', // tile order, face map and projection convention (P3.3)
  tiles: { baseUrl: './cdn-1.matterport.com/models/709b8dd7998744d1aff8be33291d4854/assets/~/tiles/', budgetMB: 300, // default = High (4 active + 4 fading-out 1k cubes + one 2k)
    // Per quality preset (P4.5; P5.2 owns the final table): GPU bytes for panorama cubes (1k = 24 MB, 2k = 96 MB) and
    // the largest resolution ever requested. Low (phones) = 3 × 1k, never a 2k request.
    budgetMBByPreset: { low: 75, medium: 200, high: 300 }, maxRes: { low: '1k', medium: '2k', high: '2k' } },
  // Resolution streaming (P4.5): the #1 sweep must stay #1 this long before its 2k upgrade starts; the #1 sweep's
  // neighbours are prefetched at 1k once it has been #1 for prefetchIdleMs and nothing is loading.
  // O9 (human-approved, 2026-12-03): the 2k upgrade also waits until the camera hasn't moved for stillMs, and the dwell was
  // raised from 100 ms: walking through sweeps started (and aborted) a 96 MB upload per sweep.
  streaming: { upgradeDwellMs: 300, stillMs: 150, prefetchIdleMs: 400, retryMs: 250 },
  // Projection-convention search (P3.3): render size, yaws per sweep, vertical FOV, tile resolution.
  calibration: { w: 320, h: 240, yaws: [0, 90, 180, 270], fov: 75, res: '2k' },
  // Projection material (P4.1): sweeps projected at once (N) per quality preset. Texture units used = N panos + N depth
  // cubes (P4.3) + 1 mesh texture, so N <= 4 keeps it <= 9 of the 16 WebGL2 guarantees. P5.2 owns the preset table.
  projection: { slots: { low: 2, medium: 3, high: 4 } },
  // Depth cube maps + occlusion (P4.3): face size per preset, depth-pass near plane, RGBA8 packing range, the shader's
  // visibility bias (biasM + biasPerM x distance) and the depth-cube LRU budget (~4.5 MB per 256² float cube).
  depth: { size: { low: 128, medium: 256, high: 256 }, near: 0.05, rangeM: 32, biasM: 0.05, biasPerM: 0.02, lruMB: 48 },
  // Sweep selection (P4.2): score = distance + blockedM if the line of sight is blocked + otherFloorM on another floor;
  // a newcomer must beat the active sweep it replaces by hysteresisM; hz = selector rate in the render loop.
  selection: { blockedM: 2.0, otherFloorM: 5.0, hysteresisM: 0.3, nearestExtra: 8, hz: 10, losEpsM: 0.05 },
  // Blending (P4.4): fade-in/out time of a sweep entering/leaving the active set, ε of the 1/(ε + d²) distance term (m²),
  // exponent of the facing term, and the mesh texture's fixed weight (it only shows where no sweep sees the surface).
  blend: { fadeMs: 300, distEpsM2: 0.1, normalPow: 0.5, fallbackEps: 1e-3 },
  // Spatial chunks of the house mesh, built offline by tools/build-house.mjs (O6): cells of chunkM metres on X/Z (one set
  // per floor, split at player.floorHeights), across all atlases (one material); a cell with fewer than chunkMinTris
  // triangles is merged into the same-floor cell that keeps the merged bounding box smallest. Rerun the tool after a change.
  render: { chunkM: 7, chunkMinTris: 3000 },
  // Precomputed visibility (O8; tools/build-pvs.mjs -> data/pvs.{json,bin}, format in render/pvsFormat.js). Walk cells =
  // connected walkable parts of cellMm squares on the walkmap grid; chunk triangles grouped in clusters of clusterMm. A
  // cluster is visible from a walk cell if a ray from one of its eye points (eyeHeights above the floor) reaches one of its
  // samples (the samplesPerCluster largest triangles' centroids plus as many spread over the rest) to within rayEpsM, or
  // one of forwardRays rays from each line-of-sight eye point hits it first; then dilated by one cell. Candidate sweeps of
  // a cell: a clear ray to an eye point or a losGridMm grid point of it. An eye off the walk cells snaps to the nearest
  // walkable walkmap cell within snapMm. enabled: cull with it (?pvs=0: frustum only). Rerun the tool after changing
  // anything but enabled/url.
  pvs: { url: 'data/pvs.json', enabled: true, cellMm: 1000, clusterMm: 1000, samplesPerCluster: 12, forwardRays: 2000,
    rayEpsM: 0.02, eyeHeights: [1.32, 1.6], losGridMm: 200, snapMm: 300 },
  // Performance (O7+). depthPrepass: in mode=projection, draw the house depth-only first, then the projection pass with
  // depthFunc EQUAL, so the projection shader runs once per pixel (render/depthPrepass.js). On for every preset.
  // detailDelayMs: how long after `ready` the full-resolution mesh atlas starts streaming in (O10).
  // uploadSliceMs: a decoded tile batch is uploaded in slices of this many ms, yielding between them (sweeps/tileLoader.js).
  // O9 frame pacing (render/pacer.js, render/adaptiveScale.js). uploadBytesPerFrame: texture bytes (panorama + atlas tiles,
  // 1 MB each) uploaded per frame, per preset; the queue also stops after uploadSliceMs of a frame. frameBudgetMs: the frame
  // time target of the adaptive render scale (EMA weight emaAlpha; over it for scaleDownAfterMs of rendering -> one
  // scaleStep down, to minScale; under it for scaleUpAfterMs -> one step up; a level left for being over budget is not
  // re-entered for scaleRetryMs of rendering) and the per-frame main-thread work budget.
  // maxDpr caps the pixel ratio per preset. MSAA is off on Low (no replacement: OPTIMIZATION §6). reserve2k: spare 2k cubes
  // allocated before `ready` where 2k is used, then 1k spares up to the tile budget; depth cubes likewise fill their LRU
  // (sweeps/tileLoader.js and render/depthCubes.js recycle storage instead of reallocating it). depthTrisPerFrame: a
  // depth-cube face is drawn over several frames in slices of at most this many triangles (one face per frame at most).
  perf: { depthPrepass: true, detailDelayMs: 2500, uploadSliceMs: 8,
    uploadBytesPerFrame: { low: 2097152, medium: 4194304, high: 4194304 },
    frameBudgetMs: 20, emaAlpha: 0.1, scaleDownAfterMs: 1000, scaleUpAfterMs: 3000, scaleRetryMs: 30000, minScale: 0.5, scaleStep: 0.125,
    maxDpr: { low: 1.5, medium: 2, high: 2 }, msaa: { low: false, medium: true, high: true },
    reserve2k: 1, depthTrisPerFrame: 10000 },
  camera: { fov: 60, near: 0.1, far: 100, eyeHeight: 1.32 },
  // Settings (P5.2): defaults, slider ranges and the automatic quality preset's detection rules.
  settings: {
    storageKey: 'house-tour.settings',
    defaults: { mouseSens: 1, touchSens: 1, fov: 60, eyeHeight: 1.32, gyroSmoothing: 0.35, quality: 'auto' },
    range: { mouseSens: [0.25, 3], touchSens: [0.25, 3], fov: [60, 100], gyroSmoothing: [0.05, 1] },
    eyeHeights: [1.32, 1.6],
    // touch device or deviceMemory <= lowMemoryGB -> Low; iPad or an integrated / mobile GPU string -> Medium; else High.
    // Software renderers (SwiftShader, llvmpipe) are deliberately not in the list: they are CI / VM paths, not weak GPUs.
    lowMemoryGB: 4,
    integratedGpuRe: 'Intel|UHD|Iris|Mali|Adreno|PowerVR|Radeon(?:\\(TM\\))?(?: R\\d| Vega \\d+ Graphics| Graphics)|Microsoft Basic',
  },
};
