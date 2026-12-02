# O4 walk report

Generated with `node tools/probe-walk.mjs --engine walkmap` on the committed walkmap. The walker's circle is r = 210 mm
(player.radius − walk.sdfBiasM).

## Path walks (the O4 gate)

For each same-floor neighbour pair < 8 m, in both directions, the probe plans an A* path on the walker's grid: WALKABLE cells
with SDF ≥ r, 8-connected without corner cutting, |Δh| ≤ stepM, and stair layer links. The real walker then drives the path
at walkSpeed, steering at a waypoint 0.4 m ahead.

- Walks: 922.
- Arrived: 878.
- Have a map path but did not arrive (walker failures): 0.
- No map path: 44 walks, 22 pairs.
- Raised (feet > 0.10 m above the walkmap floor under the footprint at any step): 0.

Every pair without a map path is in O3's `stats.routes.closedAtRadius` list (74 pairs at r = 250 mm), so this is map
connectivity at the player's width, not the walker. Most are on the split-level upper floor around sweeps 123–136.

| pair | d (m) | floor y (m) |
|---|---|---|
| 23–25 | 6.0 | 2.92 / 2.91 |
| 24–25 | 3.0 | 2.92 / 2.91 |
| 57–58 | 1.6 | 2.92 / 2.92 |
| 59–60 | 1.3 | 3.17 / 2.42 |
| 123–131 | 5.6 | 2.35 / 2.58 |
| 123–132 | 4.8 | 2.35 / 2.59 |
| 124–126 | 4.2 | 2.59 / 2.40 |
| 124–131 | 4.7 | 2.59 / 2.58 |
| 124–132 | 3.8 | 2.59 / 2.59 |
| 125–126 | 2.1 | 2.58 / 2.40 |
| 126–127 | 2.3 | 2.40 / 2.58 |
| 126–133 | 5.9 | 2.40 / 2.60 |
| 127–132 | 6.7 | 2.58 / 2.59 |
| 128–131 | 2.7 | 2.59 / 2.58 |
| 128–132 | 1.8 | 2.59 / 2.59 |
| 129–131 | 2.5 | 2.58 / 2.58 |
| 129–132 | 3.5 | 2.58 / 2.59 |
| 130–131 | 2.0 | 2.58 / 2.58 |
| 130–132 | 4.0 | 2.58 / 2.59 |
| 131–133 | 5.8 | 2.58 / 2.60 |
| 131–136 | 5.1 | 2.58 / 2.75 |
| 132–136 | 3.1 | 2.59 / 2.75 |

## Straight-line walks (report only)

The O1 probe steers in a straight line. With furniture solid (decision 1), many of these lines run into furniture.

Generated from the committed walkmap and `tools/probe-walk.mjs`'s rules (straight steering at walkSpeed, arrive within 0.35 m,
timeout 2.5 × d / v + 1 s). Walker circle r = 210 mm (player.radius − walk.sdfBiasM).
Columns: min SDF (mm) on the straight line between the two sweep floor points (the larger of the layers at the walk's height);
the stretches of the line inside an obstacle (SDF < 0, metres from the start); the highest mesh surface in those stretches above
the walk's floor (a down-ray from 1.85 m); the class; and what the capsule body does on the same walk.

### Summary (166 of 922 walks)

- furniture on the line (top 0.3–1.7 m): 131
-   …of which the capsule passes: 43
- drop / low edge on the line (LEDGE or no floor): 6
- passage narrower than the walker (SDF < r): 10
- wall/tall obstacle on the line: 19

When the capsule passes a furniture walk it does so by climbing onto it (sweep 9→10: the capsule's feet rise to 0.51 m over a
0.45 m seat), which decision 1 forbids.

### Walks

| walk | d (m) | min SDF (mm) | in obstacle (m) | top (m) | class | capsule |
|---|---|---|---|---|---|---|
| 0→9 | 7.5 | -9999 | 2.33–2.35, 6.23–6.43 | 0.47 | furniture on the line (top 0.3–1.7 m) | passes |
| 0→103 | 7.8 | -9999 | 2.75–2.78, 3.53–4.90, 5.90–6.63 | 1.12 | furniture on the line (top 0.3–1.7 m) | blocked |
| 9→0 | 7.5 | -9999 | 1.03–1.23, 5.10–5.13 | 0.47 | furniture on the line (top 0.3–1.7 m) | blocked |
| 9→10 | 2.0 | -9999 | 0.38–1.30 | 1.04 | furniture on the line (top 0.3–1.7 m) | passes |
| 9→11 | 3.1 | -9999 | 0.38–1.55, 1.65–1.73 | 1.03 | furniture on the line (top 0.3–1.7 m) | passes |
| 9→14 | 5.5 | -9999 | 1.05–1.23 | 0.10 | drop / low edge on the line (LEDGE or no floor) | blocked |
| 10→9 | 2.0 | -9999 | 0.73–1.63 | 1.04 | furniture on the line (top 0.3–1.7 m) | passes |
| 10→14 | 4.3 | -9999 | 1.18–3.15, 3.90–3.93 | 1.17 | furniture on the line (top 0.3–1.7 m) | blocked |
| 11→9 | 3.1 | -9999 | 1.40–1.48, 1.58–2.75 | 1.03 | furniture on the line (top 0.3–1.7 m) | passes |
| 11→14 | 3.6 | -9999 | 1.28–2.65, 2.90–3.20 | 1.34 | furniture on the line (top 0.3–1.7 m) | blocked |
| 14→9 | 5.5 | -9999 | 4.28–4.45 | 0.10 | drop / low edge on the line (LEDGE or no floor) | blocked |
| 14→10 | 4.3 | -9999 | 0.40–0.43, 1.20–3.15 | 1.17 | furniture on the line (top 0.3–1.7 m) | blocked |
| 14→11 | 3.6 | -9999 | 0.38–0.68, 0.90–2.30 | 1.34 | furniture on the line (top 0.3–1.7 m) | blocked |
| 18→20 | 2.1 | -9999 | 0.78–0.78, 0.83–1.20 | 1.09 | furniture on the line (top 0.3–1.7 m) | blocked |
| 19→20 | 0.9 | 122 | — | — | passage narrower than the walker (SDF < r) | blocked |
| 19→21 | 3.2 | 163 | — | — | passage narrower than the walker (SDF < r) | blocked |
| 19→22 | 6.4 | 173 | — | — | passage narrower than the walker (SDF < r) | blocked |
| 20→18 | 2.1 | -9999 | 0.90–1.28, 1.33–1.33 | 1.09 | furniture on the line (top 0.3–1.7 m) | blocked |
| 20→19 | 0.9 | 122 | — | — | passage narrower than the walker (SDF < r) | passes |
| 21→19 | 3.2 | 164 | — | — | passage narrower than the walker (SDF < r) | blocked |
| 22→19 | 6.4 | 172 | — | — | passage narrower than the walker (SDF < r) | blocked |
| 23→25 | 6.0 | 73 | — | — | passage narrower than the walker (SDF < r) | blocked |
| 24→25 | 3.0 | 61 | — | — | passage narrower than the walker (SDF < r) | blocked |
| 25→23 | 6.0 | 72 | — | — | passage narrower than the walker (SDF < r) | blocked |
| 25→24 | 3.0 | 62 | — | — | passage narrower than the walker (SDF < r) | blocked |
| 39→70 | 1.4 | -9999 | 0.48–0.80 | 1.21 | furniture on the line (top 0.3–1.7 m) | blocked |
| 41→47 | 3.6 | -9999 | 0.40–1.43, 2.78–3.23 | 0.86 | furniture on the line (top 0.3–1.7 m) | blocked |
| 41→48 | 4.2 | -9999 | 0.38–2.63, 2.68–2.83, 3.00–3.23 | 1.84 | wall/tall obstacle on the line | passes |
| 41→49 | 5.4 | -9999 | 0.38–2.40 | 1.24 | furniture on the line (top 0.3–1.7 m) | passes |
| 43→39 | 1.9 | -9999 | 0.80–0.98, 1.07–1.07 | 1.03 | furniture on the line (top 0.3–1.7 m) | blocked |
| 44→39 | 3.1 | -9999 | 1.88–2.55 | 1.03 | furniture on the line (top 0.3–1.7 m) | blocked |
| 47→41 | 3.6 | -9999 | 0.38–0.83, 2.18–3.20 | 0.86 | furniture on the line (top 0.3–1.7 m) | passes |
| 49→47 | 2.2 | -9999 | 0.65–1.65 | 1.83 | wall/tall obstacle on the line | blocked |
| 50→56 | 5.1 | -9999 | 1.93–2.82 | 1.78 | wall/tall obstacle on the line | blocked |
| 57→58 | 1.6 | -6 | 0.43–0.43 | 0.00 | drop / low edge on the line (LEDGE or no floor) | blocked |
| 58→57 | 1.6 | -1 | 1.18–1.20 | 0.00 | drop / low edge on the line (LEDGE or no floor) | passes |
| 59→60 | 1.3 | -9999 | 0.68–0.72 | -0.13 | drop / low edge on the line (LEDGE or no floor) | passes |
| 60→59 | 1.3 | -9999 | 0.60–0.68 | -0.12 | drop / low edge on the line (LEDGE or no floor) | passes |
| 62→66 | 2.4 | -9999 | 0.88–1.30, 1.40–1.50, 1.55–1.55 | 0.61 | furniture on the line (top 0.3–1.7 m) | passes |
| 63→66 | 5.5 | -9999 | 1.90–4.88 | 0.91 | furniture on the line (top 0.3–1.7 m) | passes |
| 65→66 | 1.6 | -19 | 0.45–0.48 | 0.34 | furniture on the line (top 0.3–1.7 m) | passes |
| 66→62 | 2.4 | -9999 | 0.95–1.00, 1.15–1.55 | 0.60 | furniture on the line (top 0.3–1.7 m) | passes |
| 66→63 | 5.5 | -9999 | 0.60–3.55 | 0.91 | furniture on the line (top 0.3–1.7 m) | passes |
| 66→65 | 1.6 | -19 | 1.15–1.15 | 0.33 | furniture on the line (top 0.3–1.7 m) | passes |
| 68→92 | 6.3 | -9999 | 0.73–0.73, 0.78–3.80 | 1.85 | wall/tall obstacle on the line | blocked |
| 68→93 | 3.6 | -9999 | 0.90–0.90, 0.95–3.03 | 1.85 | wall/tall obstacle on the line | blocked |
| 70→39 | 1.4 | -9999 | 0.60–0.93 | 1.21 | furniture on the line (top 0.3–1.7 m) | blocked |
| 73→78 | 7.5 | -9999 | 0.55–3.35, 4.55–7.10 | 1.81 | wall/tall obstacle on the line | blocked |
| 74→78 | 6.4 | -9999 | 3.80–6.00 | 1.81 | wall/tall obstacle on the line | blocked |
| 75→78 | 5.5 | -9999 | 2.53–5.08 | 1.73 | wall/tall obstacle on the line | blocked |
| 75→94 | 6.1 | -220 | 4.03–4.98 | 1.63 | furniture on the line (top 0.3–1.7 m) | passes |
| 77→96 | 1.7 | -9999 | 0.40–1.25 | 1.04 | furniture on the line (top 0.3–1.7 m) | blocked |
| 78→73 | 7.5 | -9999 | 0.45–3.00, 4.17–6.98 | 1.82 | wall/tall obstacle on the line | blocked |
| 78→74 | 6.4 | -9999 | 0.45–2.65 | 1.74 | wall/tall obstacle on the line | blocked |
| 78→75 | 5.5 | -9999 | 0.45–3.00 | 1.76 | wall/tall obstacle on the line | blocked |
| 78→96 | 3.3 | -9999 | 1.13–2.68 | 1.15 | furniture on the line (top 0.3–1.7 m) | blocked |
| 78→97 | 4.4 | -9999 | 1.23–1.40, 1.55–2.85 | 1.14 | furniture on the line (top 0.3–1.7 m) | blocked |
| 79→96 | 4.6 | -9999 | 2.40–3.93 | 1.14 | furniture on the line (top 0.3–1.7 m) | blocked |
| 79→97 | 5.7 | -9999 | 2.43–4.17 | 1.14 | furniture on the line (top 0.3–1.7 m) | blocked |
| 86→97 | 7.1 | -9999 | 3.78–5.58 | 1.14 | furniture on the line (top 0.3–1.7 m) | blocked |
| 89→92 | 1.9 | -9999 | 0.45–1.43 | 1.20 | furniture on the line (top 0.3–1.7 m) | blocked |
| 92→89 | 1.9 | -9999 | 0.53–1.50 | 1.20 | furniture on the line (top 0.3–1.7 m) | blocked |
| 94→96 | 2.5 | -9999 | 0.38–1.73 | 1.14 | furniture on the line (top 0.3–1.7 m) | blocked |
| 94→97 | 3.6 | -9999 | 0.38–1.92 | 1.14 | furniture on the line (top 0.3–1.7 m) | blocked |
| 95→13 | 4.7 | -9999 | 1.40–3.10, 3.18–3.23, 3.28–3.33 | 1.14 | furniture on the line (top 0.3–1.7 m) | passes |
| 96→77 | 1.7 | -9999 | 0.45–1.30 | 1.05 | furniture on the line (top 0.3–1.7 m) | blocked |
| 96→78 | 3.3 | -9999 | 0.63–2.18 | 1.14 | furniture on the line (top 0.3–1.7 m) | passes |
| 96→79 | 4.6 | -9999 | 0.65–2.20 | 1.14 | furniture on the line (top 0.3–1.7 m) | blocked |
| 96→94 | 2.5 | -9999 | 0.80–2.13 | 1.14 | furniture on the line (top 0.3–1.7 m) | passes |
| 97→78 | 4.4 | -9999 | 1.53–2.83, 2.98–3.15 | 1.14 | furniture on the line (top 0.3–1.7 m) | blocked |
| 97→79 | 5.7 | -9999 | 1.50–3.25 | 1.14 | furniture on the line (top 0.3–1.7 m) | blocked |
| 97→86 | 7.1 | -9999 | 1.50–3.28 | 1.14 | furniture on the line (top 0.3–1.7 m) | blocked |
| 97→94 | 3.6 | -9999 | 1.70–3.23 | 1.14 | furniture on the line (top 0.3–1.7 m) | blocked |
| 102→107 | 4.3 | -9999 | 1.15–1.23, 2.78–3.88 | 0.85 | furniture on the line (top 0.3–1.7 m) | blocked |
| 102→112 | 4.8 | -9999 | 0.85–1.45, 2.78–3.83 | 1.85 | wall/tall obstacle on the line | blocked |
| 105→107 | 3.0 | -9999 | 1.33–2.55 | 0.83 | furniture on the line (top 0.3–1.7 m) | blocked |
| 105→112 | 3.6 | -9999 | 1.53–2.68 | 0.80 | furniture on the line (top 0.3–1.7 m) | blocked |
| 106→109 | 4.5 | -9999 | 0.73–1.65, 3.10–3.17 | 0.86 | furniture on the line (top 0.3–1.7 m) | passes |
| 106→111 | 4.3 | -9999 | 2.38–2.43, 2.78–2.80, 3.00–3.65 | 0.70 | furniture on the line (top 0.3–1.7 m) | blocked |
| 106→153 | 3.5 | -9999 | 2.20–2.33 | 0.77 | furniture on the line (top 0.3–1.7 m) | blocked |
| 107→102 | 4.3 | -9999 | 0.40–1.53, 3.08–3.15 | 0.85 | furniture on the line (top 0.3–1.7 m) | blocked |
| 107→105 | 3.0 | -9999 | 0.43–1.65 | 0.83 | furniture on the line (top 0.3–1.7 m) | blocked |
| 107→110 | 3.7 | -9999 | 0.40–2.83 | 1.16 | furniture on the line (top 0.3–1.7 m) | blocked |
| 108→111 | 3.1 | -9999 | 1.03–2.73 | 1.20 | furniture on the line (top 0.3–1.7 m) | blocked |
| 108→153 | 7.0 | -9999 | 1.90–2.58, 3.03–4.28, 5.63–5.70, 6.40–6.40, 6.45–6.60 | 1.84 | wall/tall obstacle on the line | blocked |
| 109→111 | 2.7 | -9999 | 1.30–2.33 | 1.18 | furniture on the line (top 0.3–1.7 m) | blocked |
| 110→107 | 3.7 | -9999 | 0.83–3.25 | 1.16 | furniture on the line (top 0.3–1.7 m) | blocked |
| 111→106 | 4.3 | -9999 | 0.63–1.28, 1.48–1.50, 1.85–1.90 | 0.70 | furniture on the line (top 0.3–1.7 m) | blocked |
| 111→108 | 3.1 | -9999 | 0.38–2.08 | 1.20 | furniture on the line (top 0.3–1.7 m) | passes |
| 111→112 | 2.5 | -40 | 0.65–1.13 | 0.67 | furniture on the line (top 0.3–1.7 m) | blocked |
| 112→102 | 4.8 | -9999 | 0.98–2.02, 3.35–3.95 | 1.85 | wall/tall obstacle on the line | blocked |
| 112→105 | 3.6 | -9999 | 0.90–2.05 | 0.80 | furniture on the line (top 0.3–1.7 m) | blocked |
| 112→109 | 3.3 | -9999 | 0.45–2.20 | 1.21 | furniture on the line (top 0.3–1.7 m) | blocked |
| 112→111 | 2.5 | -40 | 0.90–0.90, 1.40–1.88 | 0.67 | furniture on the line (top 0.3–1.7 m) | blocked |
| 112→113 | 4.4 | -9999 | 0.45–2.18 | 1.26 | furniture on the line (top 0.3–1.7 m) | blocked |
| 116→117 | 2.2 | -9999 | 0.45–0.78 | 0.40 | furniture on the line (top 0.3–1.7 m) | passes |
| 117→116 | 2.2 | -9999 | 1.45–1.75 | 0.40 | furniture on the line (top 0.3–1.7 m) | blocked |
| 123→131 | 5.6 | -9999 | 3.78–4.03, 4.08–4.60, 5.03–5.15 | 0.51 | furniture on the line (top 0.3–1.7 m) | blocked |
| 123→132 | 4.8 | -9999 | 3.35–4.42 | 1.13 | furniture on the line (top 0.3–1.7 m) | blocked |
| 124→126 | 4.2 | -9999 | 2.75–3.75 | 0.61 | furniture on the line (top 0.3–1.7 m) | passes |
| 124→127 | 3.4 | -266 | 0.78–1.65 | 1.17 | furniture on the line (top 0.3–1.7 m) | blocked |
| 124→131 | 4.7 | -9999 | 3.20–3.68, 4.20–4.20 | 0.45 | furniture on the line (top 0.3–1.7 m) | blocked |
| 124→132 | 3.8 | -9999 | 2.38–3.45 | 1.06 | furniture on the line (top 0.3–1.7 m) | blocked |
| 125→126 | 2.1 | -9999 | 0.98–1.75 | 0.51 | furniture on the line (top 0.3–1.7 m) | passes |
| 126→124 | 4.2 | -9999 | 0.40–1.43 | 0.62 | furniture on the line (top 0.3–1.7 m) | passes |
| 126→125 | 2.1 | -9999 | 0.38–1.15 | 0.51 | furniture on the line (top 0.3–1.7 m) | passes |
| 126→127 | 2.3 | -9999 | 0.48–1.53 | 0.52 | furniture on the line (top 0.3–1.7 m) | passes |
| 126→133 | 5.9 | -9999 | 0.40–1.35, 3.08–3.50 | 1.22 | furniture on the line (top 0.3–1.7 m) | passes |
| 127→126 | 2.3 | -9999 | 0.80–1.85 | 0.52 | furniture on the line (top 0.3–1.7 m) | passes |
| 127→132 | 6.7 | -480 | 5.25–6.33 | 1.05 | furniture on the line (top 0.3–1.7 m) | blocked |
| 128→131 | 2.7 | -9999 | 0.40–0.68, 0.97–1.52 | 1.02 | furniture on the line (top 0.3–1.7 m) | blocked |
| 128→132 | 1.8 | -446 | 0.40–1.45 | 0.82 | furniture on the line (top 0.3–1.7 m) | blocked |
| 128→135 | 5.6 | -9999 | 1.88–2.50, 3.73–4.38 | 1.28 | furniture on the line (top 0.3–1.7 m) | blocked |
| 129→131 | 2.5 | -9999 | 0.48–2.10 | 0.73 | furniture on the line (top 0.3–1.7 m) | blocked |
| 129→132 | 3.5 | -9999 | 0.60–3.10 | 1.01 | furniture on the line (top 0.3–1.7 m) | blocked |
| 130→124 | 5.7 | -9999 | 0.83–2.45 | 0.91 | furniture on the line (top 0.3–1.7 m) | blocked |
| 130→128 | 4.0 | -9999 | 0.83–3.05 | 1.03 | furniture on the line (top 0.3–1.7 m) | passes |
| 130→131 | 2.0 | -9999 | 1.00–1.45 | 0.97 | furniture on the line (top 0.3–1.7 m) | passes |
| 130→132 | 4.0 | -9999 | 0.88–1.45 | 0.51 | furniture on the line (top 0.3–1.7 m) | passes |
| 131→123 | 5.6 | -9999 | 0.45–0.58, 1.00–1.53, 1.58–1.83 | 0.51 | furniture on the line (top 0.3–1.7 m) | blocked |
| 131→124 | 4.7 | -9999 | 0.47–0.47, 1.03–1.50 | 0.45 | furniture on the line (top 0.3–1.7 m) | blocked |
| 131→128 | 2.7 | -9999 | 1.13–1.68, 1.98–2.25 | 1.02 | furniture on the line (top 0.3–1.7 m) | blocked |
| 131→129 | 2.5 | -9999 | 0.40–2.05 | 0.73 | furniture on the line (top 0.3–1.7 m) | blocked |
| 131→130 | 2.0 | -9999 | 0.55–1.00 | 0.98 | furniture on the line (top 0.3–1.7 m) | passes |
| 131→133 | 5.8 | -9999 | 1.23–2.40, 4.55–5.13 | 1.25 | furniture on the line (top 0.3–1.7 m) | blocked |
| 131→136 | 5.1 | -9999 | 2.87–3.75, 3.93–4.73 | 1.71 | wall/tall obstacle on the line | blocked |
| 132→123 | 4.8 | -9999 | 0.38–1.45 | 1.13 | furniture on the line (top 0.3–1.7 m) | blocked |
| 132→124 | 3.8 | -9999 | 0.38–1.45 | 1.06 | furniture on the line (top 0.3–1.7 m) | blocked |
| 132→127 | 6.7 | -481 | 0.40–1.48 | 1.05 | furniture on the line (top 0.3–1.7 m) | blocked |
| 132→128 | 1.8 | -446 | 0.40–1.45 | 0.82 | furniture on the line (top 0.3–1.7 m) | blocked |
| 132→129 | 3.5 | -9999 | 0.43–2.93 | 1.01 | furniture on the line (top 0.3–1.7 m) | passes |
| 132→130 | 4.0 | -9999 | 2.53–3.10 | 0.51 | furniture on the line (top 0.3–1.7 m) | passes |
| 132→136 | 3.1 | -9999 | 0.80–2.73 | 1.72 | wall/tall obstacle on the line | blocked |
| 133→126 | 5.9 | -9999 | 2.35–2.78, 4.50–5.48 | 1.25 | furniture on the line (top 0.3–1.7 m) | passes |
| 133→131 | 5.8 | -9999 | 0.65–1.23, 3.38–4.55 | 1.25 | furniture on the line (top 0.3–1.7 m) | blocked |
| 133→135 | 2.5 | -9999 | 0.55–1.20 | 0.90 | furniture on the line (top 0.3–1.7 m) | passes |
| 135→128 | 5.6 | -9999 | 1.23–1.88, 3.10–3.75 | 1.28 | furniture on the line (top 0.3–1.7 m) | blocked |
| 135→133 | 2.5 | -9999 | 1.25–1.93 | 0.90 | furniture on the line (top 0.3–1.7 m) | blocked |
| 136→131 | 5.1 | -9999 | 0.38–1.18, 1.35–2.23 | 1.69 | furniture on the line (top 0.3–1.7 m) | blocked |
| 136→132 | 3.1 | -9999 | 0.38–2.30 | 1.76 | wall/tall obstacle on the line | blocked |
| 136→137 | 3.3 | -9999 | 0.80–1.20, 1.28–1.82 | 1.03 | furniture on the line (top 0.3–1.7 m) | passes |
| 137→136 | 3.3 | -9999 | 1.43–1.98, 2.08–2.48 | 1.02 | furniture on the line (top 0.3–1.7 m) | passes |
| 137→138 | 4.2 | -9999 | 1.40–3.43 | 0.83 | furniture on the line (top 0.3–1.7 m) | blocked |
| 138→137 | 4.2 | -9999 | 0.75–2.80 | 0.83 | furniture on the line (top 0.3–1.7 m) | blocked |
| 151→109 | 5.7 | -9999 | 0.78–1.50, 3.87–4.53 | 1.84 | wall/tall obstacle on the line | passes |
| 151→153 | 2.1 | -9999 | 0.78–0.85, 1.63–1.73 | 1.00 | furniture on the line (top 0.3–1.7 m) | blocked |
| 152→153 | 1.4 | -9999 | 0.55–0.98 | 1.00 | furniture on the line (top 0.3–1.7 m) | blocked |
| 152→154 | 2.7 | -9999 | 0.40–1.03 | 1.11 | furniture on the line (top 0.3–1.7 m) | blocked |
| 152→155 | 3.9 | -9999 | 0.40–1.03 | 1.11 | furniture on the line (top 0.3–1.7 m) | blocked |
| 153→106 | 3.5 | -9999 | 1.18–1.30 | 0.77 | furniture on the line (top 0.3–1.7 m) | blocked |
| 153→108 | 7.0 | -9999 | 0.38–0.53, 0.60–0.60, 1.28–1.35, 2.70–3.95, 4.40–5.08 | 1.84 | wall/tall obstacle on the line | blocked |
| 153→151 | 2.1 | -9999 | 0.38–0.50, 1.27–1.35 | 0.98 | furniture on the line (top 0.3–1.7 m) | blocked |
| 153→152 | 1.4 | -9999 | 0.38–0.80 | 1.00 | furniture on the line (top 0.3–1.7 m) | blocked |
| 153→162 | 2.7 | -9999 | 0.38–1.18 | 1.03 | furniture on the line (top 0.3–1.7 m) | blocked |
| 154→152 | 2.7 | -9999 | 1.70–2.33 | 1.11 | furniture on the line (top 0.3–1.7 m) | blocked |
| 154→160 | 3.7 | -9999 | 1.33–2.75 | 0.75 | furniture on the line (top 0.3–1.7 m) | blocked |
| 155→152 | 3.9 | -9999 | 2.90–3.53 | 1.11 | furniture on the line (top 0.3–1.7 m) | blocked |
| 156→161 | 6.3 | -9999 | 0.75–3.37, 3.60–4.98 | 1.04 | furniture on the line (top 0.3–1.7 m) | blocked |
| 157→162 | 6.0 | -9999 | 0.55–1.62, 1.82–1.88, 1.97–1.97, 2.38–3.10, 3.25–5.28 | 1.21 | furniture on the line (top 0.3–1.7 m) | blocked |
| 158→162 | 7.5 | -9999 | 1.10–1.78, 2.95–3.15, 4.95–6.08, 6.13–6.70 | 1.01 | furniture on the line (top 0.3–1.7 m) | blocked |
| 159→162 | 5.0 | -9999 | 2.33–4.17 | 1.01 | furniture on the line (top 0.3–1.7 m) | blocked |
| 160→154 | 3.7 | -9999 | 0.95–2.40 | 0.77 | furniture on the line (top 0.3–1.7 m) | blocked |
| 160→158 | 4.6 | -9999 | 0.60–1.78, 2.63–2.75, 2.88–3.55 | 1.06 | furniture on the line (top 0.3–1.7 m) | blocked |
| 161→156 | 6.3 | -9999 | 1.33–2.70, 2.93–5.55 | 1.02 | furniture on the line (top 0.3–1.7 m) | blocked |
| 161→158 | 6.6 | -9999 | 2.73–3.53, 4.38–4.88, 4.93–5.60 | 1.08 | furniture on the line (top 0.3–1.7 m) | blocked |
| 162→153 | 2.7 | -9999 | 1.48–2.30 | 1.03 | furniture on the line (top 0.3–1.7 m) | blocked |
