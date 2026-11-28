// file: src/studio/render/__tests__/shading-alignment.test.ts
//
// The cloth sampled under a print must shade the SAME spot of the print. Once,
// sharp's blur returned 3 channels that were read as 1: only the top third of
// the cloth was used, stretched over the whole print, with stripes.
import assert from "node:assert/strict";
import sharp from "sharp";
import { applyFabricShading } from "../fabric-shading";
import { runSuite } from "./test-harness";

export async function runAll() {
  return runSuite("shading-alignment", {
    async "a shadow on the lower half of the cloth darkens the lower half of the print, without stripes"() {
      const cloth = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><rect width="120" height="120" fill="#c8c8c8"/><rect y="60" width="120" height="60" fill="#8c8c8c"/></svg>')).png().toBuffer();
      const art = await sharp({ create: { width: 120, height: 120, channels: 4, background: "#808080" } }).png().toBuffer();
      const { data, info } = await sharp(await applyFabricShading(art, cloth)).raw().toBuffer({ resolveWithObject: true });
      const at = (y: number) => data[(y * info.width + 60) * info.channels];
      assert.ok(at(20) - at(100) > 20, `top ${at(20)} should be clearly lighter than bottom ${at(100)}`);
      for (let y = 8; y < 40; y++) assert.ok(Math.abs(at(y) - at(y + 1)) <= 2, `stripe at row ${y}`);
    },
  });
}
