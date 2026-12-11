# Shading / thin-line review (development only — nothing is stored in the app or DB)

`npm run test:render` first (compiles src), then:
- `node assets-work/shading-review/measure.mjs`   — fold depth, fine grain, colour drift per shading setting → `measure.json`
- `node assets-work/shading-review/thin-lines.mjs` — line visibility by final thickness/colour → `thin-lines*.json`, `chip_*.png`
- `node assets-work/shading-review/sheets.mjs`     — evidence sheets → `sheets/`
Every sheet cell is the same size; labels are in their own band above the image.
