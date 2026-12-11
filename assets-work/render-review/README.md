# Render review (development only — nothing is stored in the app or DB)

`npm run test:render` (compiles) → `node assets-work/render-review/run.mjs` (60 renders, ~3 min) → `node assets-work/render-review/sheets.mjs`.
Outputs: `results.json` (metrics), `sheets/<PLACEMENT>_before_after.png` (BEFORE = flat composite without shading, AFTER = current pipeline), `out/*` crops, `artworks/*` test artworks.
Matrix: FITTED white/black × FULL_FRONT, CENTER_FRONT, LEFT_CHEST, RIGHT_CHEST, FULL_BACK × 5 artworks (transparent logo, white background, thin lines, dark, light); OVERSIZED white/black with the transparent logo.
Fabric (Essentials / Signature / Heavyweight) is not an input of the renderer, so it cannot change the image; it is not part of the matrix.
