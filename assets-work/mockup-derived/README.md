# Derived mockup base images (experiment — NOT in use)

Originals: `public/images/*.png` — never modified (SHA-256 in `original-checksums/sha256.txt`, re-verified by `compare.mjs`).
Nothing in the app references this folder.

- `analyze.mjs` — measures banding / edge fringe on the originals → `analysis/report.json`
- `clean.mjs`   — writes cleaned copies → `cleaned/` (+ `analysis/clean-report.json`)
- `compare.mjs` — comparison sheets → `comparisons/*_comparison.png`, checks → `analysis/verification-report.json`

Re-run: `node assets-work/mockup-derived/clean.mjs && node assets-work/mockup-derived/compare.mjs`

## What was found (originals)
| Image | Banding | White halo on hair | Jagged / stray edge |
|---|---|---|---|
| TGFM White (front) | – | yes (heavy) | stray rectangular nub on left shoulder, stair-stepped hair cut-out |
| TGFM Black (front) | – | slight | soft but uneven edge |
| Oversized White (front) | – | yes (heavy) | stair-stepped hair cut-out |
| Oversized Black (front) | – | yes (heavy) | stair-stepped hair cut-out |
| TGFM White Back | **yes** (strongest) | – | alpha ~254 haze over ~20% of image |
| Oversized White Back | **yes** | – | same alpha haze |
| TGFM Black Back | **yes** | – | same alpha haze |
| Oversized Black Back | **yes** | – | same alpha haze |

## What the cleanup does (deterministic, no AI, only the photo's own pixels)
- Fronts: bright unsaturated leftover-background pixels touching the outline are made transparent (white garments: only above the shoulder line); edge/hidden pixels take the colour of the solid hair next to them; the alpha edge is softened ~1–2px; a stray shoulder nub is removed.
- Backs: per-row brightness offset shared by the whole garment width (the horizontal stripes) is subtracted (max 6 levels); alpha 240–254 snapped to 255.
- Not changed: dimensions, garment shape, colour, lighting, fabric grain, camera angle, model.
